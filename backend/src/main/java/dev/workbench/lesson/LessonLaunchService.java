package dev.workbench.lesson;

import dev.workbench.domain.ExecutionScope;
import dev.workbench.domain.ExecutionScopeResolver;
import dev.workbench.domain.ModelMode;
import dev.workbench.domain.RunStatus;
import dev.workbench.domain.WorkbenchTime;
import dev.workbench.framework.prompt.PromptResourceLoader;
import dev.workbench.framework.trace.Utf8CodepointChunker;
import dev.workbench.modelconnection.ModelConnectionService;
import dev.workbench.modelconnection.ModelPolicyService;
import dev.workbench.orchestration.CreateTaskRequest;
import dev.workbench.orchestration.RunService;
import dev.workbench.persistence.entity.LessonLaunchEntity;
import dev.workbench.planning.EntryPolicyService;
import dev.workbench.store.LessonLaunchStore;
import dev.workbench.store.RunStateStore;
import dev.workbench.workspace.WorkspaceService;
import jakarta.annotation.PreDestroy;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;

/**
 * A2 真实首课预览、幂等启动状态机、受控隔离小仓初始化与恢复对账服务（02 §1–2）。
 *
 * <p>严格遵循：
 *
 * <ul>
 *   <li>预览 100% 只读，不探测连接、不建仓、不落库；
 *   <li>启动先以 {@code (ownerId, idempotencyKey)} 查重，再签发 {@code RESERVED} 并触发后台初始化；
 *   <li>任何状态迁移均走 {@code WHERE launch_id=? AND status=? AND version=?}，失败亦保留幂等键；
 *   <li>{@code GET /api/lessons/launches/{launchId}} 恒为纯读，绝不推进状态或执行隐藏恢复。
 * </ul>
 */
@Service
public class LessonLaunchService {

  public static final String BUILTIN_DEMO_CONNECTION_ID = "builtin-demo-harness";

  private static final Logger log = LoggerFactory.getLogger(LessonLaunchService.class);
  private static final int LEASE_SECONDS = 30;
  private static final int MAX_IDEMPOTENCY_KEY_LENGTH = 128;

  private final LessonTemplateCatalog catalog;
  private final LessonPreviewTokenService tokens;
  private final LessonLaunchStore launches;
  private final ModelConnectionService connections;
  private final ModelPolicyService policies;
  private final WorkspaceService workspaces;
  private final RunService runs;
  private final RunStateStore runStates;
  private final ExecutionScopeResolver scopes;
  private final Clock clock;
  private final ExecutorService worker;
  private final boolean allowBuiltinDemo;

  /** 测试注入点：仅用于验证“唯一占位竞争 / 建仓后中断 / 成本绑定失败 / 丢 202”边界。 */
  volatile boolean autoStartWorker = true;
  volatile FaultPoint injectedFault = FaultPoint.NONE;

  public enum FaultPoint {
    NONE,
    INTERRUPT_AFTER_WORKSPACE_CREATE,
    FAIL_COST_BIND_ON_RUN_BIND
  }

  @Autowired
  public LessonLaunchService(
      LessonTemplateCatalog catalog,
      LessonPreviewTokenService tokens,
      LessonLaunchStore launches,
      ModelConnectionService connections,
      ModelPolicyService policies,
      WorkspaceService workspaces,
      RunService runs,
      RunStateStore runStates,
      ExecutionScopeResolver scopes,
      @Value("${workbench.lesson.allow-builtin-demo:true}") boolean allowBuiltinDemo) {
    this(
        catalog,
        tokens,
        launches,
        connections,
        policies,
        workspaces,
        runs,
        runStates,
        scopes,
        Clock.systemUTC(),
        Executors.newFixedThreadPool(
            2,
            r -> {
              Thread t = new Thread(r, "lesson-launch-worker");
              t.setDaemon(true);
              return t;
            }),
        allowBuiltinDemo);
  }

  public LessonLaunchService(
      LessonTemplateCatalog catalog,
      LessonPreviewTokenService tokens,
      LessonLaunchStore launches,
      ModelConnectionService connections,
      ModelPolicyService policies,
      WorkspaceService workspaces,
      RunService runs,
      RunStateStore runStates,
      ExecutionScopeResolver scopes) {
    this(catalog, tokens, launches, connections, policies, workspaces, runs, runStates, scopes, true);
  }

  LessonLaunchService(
      LessonTemplateCatalog catalog,
      LessonPreviewTokenService tokens,
      LessonLaunchStore launches,
      ModelConnectionService connections,
      ModelPolicyService policies,
      WorkspaceService workspaces,
      RunService runs,
      RunStateStore runStates,
      ExecutionScopeResolver scopes,
      Clock clock,
      ExecutorService worker) {
    this(
        catalog,
        tokens,
        launches,
        connections,
        policies,
        workspaces,
        runs,
        runStates,
        scopes,
        clock,
        worker,
        true);
  }

  LessonLaunchService(
      LessonTemplateCatalog catalog,
      LessonPreviewTokenService tokens,
      LessonLaunchStore launches,
      ModelConnectionService connections,
      ModelPolicyService policies,
      WorkspaceService workspaces,
      RunService runs,
      RunStateStore runStates,
      ExecutionScopeResolver scopes,
      Clock clock,
      ExecutorService worker,
      boolean allowBuiltinDemo) {
    this.catalog = catalog;
    this.tokens = tokens;
    this.launches = launches;
    this.connections = connections;
    this.policies = policies;
    this.workspaces = workspaces;
    this.runs = runs;
    this.runStates = runStates;
    this.scopes = scopes;
    this.clock = clock == null ? Clock.systemUTC() : clock;
    this.worker = worker;
    this.allowBuiltinDemo = allowBuiltinDemo;
  }

  @PreDestroy
  void shutdownWorker() {
    if (worker != null) worker.shutdownNow();
  }

  public List<LessonDtos.LessonTemplateView> listTemplates(String requestedLocale) {
    String locale = PromptResourceLoader.normalizeLocale(requestedLocale);
    return catalog.all().stream()
        .map(
            spec ->
                new LessonDtos.LessonTemplateView(
                    spec.templateId(),
                    spec.version(),
                    spec.title(locale),
                    spec.summary(locale),
                    spec.goal(locale),
                    new LessonDtos.StarterFileView(
                        spec.starterFile().path(),
                        spec.starterFile().content(),
                        spec.starterFile().sha256()),
                    spec.writeEnabled(),
                    spec.readPaths(),
                    spec.writePaths(),
                    spec.roleScopes(),
                    new LessonDtos.LimitsView(
                        spec.defaultLimits().maxRounds(),
                        spec.defaultLimits().maxTools(),
                        spec.defaultLimits().maxSeconds(),
                        spec.defaultLimits().maxCostMicros()),
                    spec.templateDigest()))
        .toList();
  }

  /**
   * 100% 只读预览（不探测外网、不建仓、不写数据库）：校验用户真实连接、模板、策略与收窄限额后签发限时凭据。
   */
  public LessonDtos.PreviewResponse preview(LessonDtos.PreviewRequest req) {
    if (req == null || req.templateId() == null || req.templateId().isBlank()) {
      throw new LessonDtos.LessonException(422, "INVALID_LESSON_REQUEST", "请选择有效的教学模板。");
    }
    var spec =
        catalog
            .find(req.templateId())
            .orElseThrow(
                () ->
                    new LessonDtos.LessonException(
                        422, "UNKNOWN_TEMPLATE", "未找到指定的教学模板：" + req.templateId()));
    if (req.connectionId() == null || req.connectionId().isBlank()) {
      throw new LessonDtos.LessonException(
          422, "CONNECTION_UNAVAILABLE", "必须显式选择已启用的自有模型连接（BYOK / Ollama）。");
    }
    String locale = PromptResourceLoader.normalizeLocale(req.locale());
    boolean english = PromptResourceLoader.isEnglish(locale);
    String rawConnId = req.connectionId().strip();
    boolean builtinDemo = BUILTIN_DEMO_CONNECTION_ID.equals(rawConnId);
    var conn = resolveUsableConnection(rawConnId, english);
    var limits =
        catalog.resolveNarrowedLimits(
            spec, req.maxRounds(), req.maxTools(), req.maxSeconds(), req.maxCostMicros());

    ExecutionScope scope = scopes.current();
    String connOwner =
        builtinDemo
            ? deriveConnectionOwnerFromScope(scope.ownerScopeKey())
            : connections.currentOwnerId();
    String policyDigest = computePolicyDigest(spec, conn, limits, locale);
    var signed =
        tokens.issue(
            scope.ownerScopeKey(),
            scope.ownerScopeKey(),
            connOwner,
            spec,
            conn.id(),
            policyDigest,
            limits,
            locale);

    boolean isOllama = "OLLAMA".equalsIgnoreCase(conn.providerType());
    String endpointCategory =
        builtinDemo ? "BUILTIN_DEMO_HARNESS" : (isOllama ? "LOCAL_OLLAMA" : "CLOUD_BYOK");
    List<LessonDtos.PreviewStageView> stages = buildPreviewStages(spec, english);
    List<String> outboundCategories =
        builtinDemo
            ? List.of(
                english
                    ? "Zero outbound network calls and zero API cost: executes real local Git workspace, tool gateway CAS, and evidence ledger."
                    : "零外网调用、零 API 费用：通过本机确定性演示引擎驱动真实隔离 Git 小仓、工具网关 CAS 与证据账本。",
                english
                    ? "Personal memory, runtime RAG, and external tools remain disabled"
                    : "默认关闭个人记忆、运行期向量检索与外部网络工具")
            : isOllama
            ? List.of(
                english
                    ? "Local inference only (" + conn.baseUrl() + "): goal & starter file " + spec.fileNameOnly()
                    : "仅本机推理（" + conn.baseUrl() + "）：发送教学目标、系统约束与授权文件内容 " + spec.fileNameOnly(),
                english
                    ? "Personal memory, runtime RAG, and external tools remain disabled"
                    : "默认关闭个人记忆、运行期向量检索与外部网络工具")
            : List.of(
                english
                    ? "Sent to " + conn.providerLabel() + ": lesson goal, system rules & authorized " + spec.fileNameOnly()
                    : "将发往云端服务商 " + conn.providerLabel() + "：教学目标、系统约束及授权文件 " + spec.fileNameOnly(),
                english
                    ? "Personal repositories, other files, memory, and API keys are never sent"
                    : "不发送个人其它仓库、个人记忆或 API Key 原文");

    var costEstimate = buildCostEstimate(conn, limits, english);
    String isolationSummary =
        spec.writeEnabled()
            ? (english
                ? "Isolated Git lesson workspace; editable scope restricted strictly to " + String.join(", ", spec.writePaths())
                : "新建隔离教学 Git 小仓；仅允许修改 " + String.join("、", spec.writePaths()) + "，不访问个人仓库")
            : (english
                ? "Isolated Git lesson workspace; read-only scope (" + String.join(", ", spec.readPaths()) + "), writes blocked"
                : "新建隔离教学 Git 小仓；只读范围（" + String.join("、", spec.readPaths()) + "），禁止任何文件写入");
    String retentionPolicy =
        english
            ? "Runs and evidence follow bounded ledger retention; lesson cleanup is explicit and never triggered by reading."
            : "运行记录与结构化证据按有界账本策略留存；阅读与实验不会修改或清理工作区。";

    return new LessonDtos.PreviewResponse(
        signed.token(),
        signed.expiresAt().toString(),
        spec.templateDigest(),
        spec.templateId(),
        spec.version(),
        spec.goal(locale),
        new LessonDtos.StarterFileView(
            spec.starterFile().path(),
            spec.starterFile().content(),
            spec.starterFile().sha256()),
        spec.readPaths(),
        spec.writePaths(),
        spec.writeEnabled(),
        isolationSummary,
        conn.id(),
        conn.displayName(),
        conn.providerType(),
        conn.providerLabel(),
        conn.modelName(),
        endpointCategory,
        stages,
        true,
        outboundCategories,
        costEstimate,
        new LessonDtos.LimitsView(
            limits.maxRounds(), limits.maxTools(), limits.maxSeconds(), limits.maxCostMicros()),
        retentionPolicy);
  }

  /**
   * 幂等启动首课（02 §1–2）：先查同键历史记录（允许过期令牌找回原结果，不同令牌返回 409 KEY_REUSED），
   * 再验时效、策略摘要与连接，最后短事务占坑 RESERVED 并派发异步初始化。
   */
  public LessonDtos.LaunchView launch(String idempotencyKey, LessonDtos.LaunchRequest req) {
    String cleanKey = validateIdempotencyKey(idempotencyKey);
    if (req == null || req.previewToken() == null || req.previewToken().isBlank()) {
      throw new LessonDtos.LessonException(409, "PREVIEW_STALE", "缺少 previewToken，请先预览确认后再启动。");
    }
    String rawToken = req.previewToken().strip();
    ExecutionScope scope = scopes.current();
    String ownerId = scope.ownerScopeKey();

    var claims = tokens.verifySignatureAndOwner(rawToken, ownerId);
    String requestDigest = tokens.requestDigest(rawToken);

    var existingOpt = launches.findByOwnerAndKey(ownerId, cleanKey);
    if (existingOpt.isPresent()) {
      var existing = existingOpt.get();
      if (!requestDigest.equals(existing.getRequestDigest())) {
        throw new LessonDtos.LessonException(
            409, "KEY_REUSED", "该 Idempotency-Key 已用于不同的启动预览，请更换新的幂等键。");
      }
      return toView(existing);
    }

    if (tokens.isExpired(claims)) {
      throw new LessonDtos.LessonException(
          409, "PREVIEW_STALE", "预览凭据已超过有效期，请重新获取最新预览后再启动。");
    }

    var spec =
        catalog
            .find(claims.templateId())
            .filter(
                s ->
                    s.version().equals(claims.templateVersion())
                        && s.templateDigest().equals(claims.templateDigest()))
            .orElseThrow(
                () ->
                    new LessonDtos.LessonException(
                        409, "PREVIEW_STALE", "教学模板已更新，请重新预览后再启动。"));
    var conn =
        resolveUsableConnection(claims.connectionId(), PromptResourceLoader.isEnglish(claims.locale()));
    var limits =
        new LessonTemplateCatalog.LimitsSnapshot(
            claims.maxRounds(), claims.maxTools(), claims.maxSeconds(), claims.maxCostMicros());
    String currentPolicyDigest = computePolicyDigest(spec, conn, limits, claims.locale());
    if (!currentPolicyDigest.equals(claims.policyDigest())) {
      throw new LessonDtos.LessonException(
          409, "PREVIEW_STALE", "连接配置或有效权限策略自预览后已变化，请重新预览确认。");
    }

    Instant leaseUntil = clock.instant().plusSeconds(LEASE_SECONDS);
    LessonLaunchEntity reserved;
    try {
      reserved =
          launches.reserve(
              new LessonLaunchStore.ReserveRequest(
                  ownerId,
                  cleanKey,
                  requestDigest,
                  spec.templateId(),
                  spec.version(),
                  conn.id(),
                  currentPolicyDigest,
                  limits.maxRounds(),
                  limits.maxTools(),
                  limits.maxSeconds(),
                  limits.maxCostMicros(),
                  claims.locale(),
                  leaseUntil.toString()));
    } catch (RuntimeException ex) {
      if (LessonLaunchStore.isUniqueConflict(ex)) {
        var raced =
            launches
                .findByOwnerAndKey(ownerId, cleanKey)
                .orElseThrow(() -> ex);
        if (!requestDigest.equals(raced.getRequestDigest())) {
          throw new LessonDtos.LessonException(
              409, "KEY_REUSED", "该 Idempotency-Key 已用于不同的启动预览，请更换新的幂等键。");
        }
        return toView(raced);
      }
      throw ex;
    }

    if (autoStartWorker) {
      String launchId = reserved.getLaunchId();
      String connOwner = claims.connectionOwnerId();
      Authentication capturedAuth =
          SecurityContextHolder.getContext() == null
              ? null
              : SecurityContextHolder.getContext().getAuthentication();
      worker.submit(
          () -> {
            var previousContext = SecurityContextHolder.getContext();
            var asyncContext = SecurityContextHolder.createEmptyContext();
            if (capturedAuth != null) asyncContext.setAuthentication(capturedAuth);
            SecurityContextHolder.setContext(asyncContext);
            try {
              initializeAndBind(launchId, connOwner);
            } catch (Throwable ex) {
              log.error("Lesson launch worker failed for launchId={}", launchId, ex);
            } finally {
              if (previousContext != null) SecurityContextHolder.setContext(previousContext);
              else SecurityContextHolder.clearContext();
            }
          });
    }
    return toView(reserved);
  }

  /** 纯读查询（跨归属返回 404，绝不推进状态、不触发工作区恢复或补派发）。 */
  public LessonDtos.LaunchView getLaunch(String launchId) {
    String ownerId = scopes.current().ownerScopeKey();
    var row =
        launches
            .findByLaunchIdAndOwner(launchId, ownerId)
            .orElseThrow(() -> new EmptyResultDataAccessException(1));
    return toView(row);
  }

  public List<LessonDtos.LaunchView> listLaunches() {
    String ownerId = scopes.current().ownerScopeKey();
    return launches.listByOwner(ownerId).stream().map(LessonLaunchService::toView).toList();
  }

  /**
   * 后台初始化与事务绑定主路径（每一步均先通过 CAS 抢占，版本冲突立即重读退出）。
   */
  public void initializeAndBind(String launchId, String explicitConnectionOwnerId) {
    var row = launches.findById(launchId).orElse(null);
    if (row == null) return;
    if (LessonLaunchStore.STATUS_RESERVED.equals(row.getStatus())) {
      row =
          launches
              .claimForInitializing(
                  launchId,
                  LessonLaunchStore.STATUS_RESERVED,
                  row.getVersion(),
                  clock.instant().plusSeconds(LEASE_SECONDS))
              .orElse(null);
      if (row == null) return;
    } else if (!LessonLaunchStore.STATUS_INITIALIZING.equals(row.getStatus())
        && !LessonLaunchStore.STATUS_READY.equals(row.getStatus())) {
      return;
    }

    var spec = catalog.find(row.getTemplateId()).orElse(null);
    if (spec == null) {
      launches.markFailure(
          row.getLaunchId(),
          row.getStatus(),
          row.getVersion(),
          LessonLaunchStore.STATUS_INIT_FAILED,
          row.getWorkspaceId(),
          row.getRunId(),
          "UNKNOWN_TEMPLATE");
      return;
    }

    if (LessonLaunchStore.STATUS_INITIALIZING.equals(row.getStatus())) {
      WorkspaceService.Workspace ws;
      try {
        ws =
            workspaces.createLessonWorkspace(
                row.getLaunchId(),
                row.getOwnerId(),
                spec.starterFile().path(),
                spec.starterFile().content(),
                spec.starterFile().sha256());
      } catch (Exception e) {
        String code =
            workspaces.lessonDirectoryExists(row.getLaunchId(), row.getOwnerId())
                ? "WORKSPACE_NEEDS_ATTENTION"
                : "WORKSPACE_INIT_FAILED";
        String failureStatus =
            "WORKSPACE_NEEDS_ATTENTION".equals(code)
                ? LessonLaunchStore.STATUS_NEEDS_ATTENTION
                : LessonLaunchStore.STATUS_INIT_FAILED;
        launches.markFailure(
            row.getLaunchId(),
            LessonLaunchStore.STATUS_INITIALIZING,
            row.getVersion(),
            failureStatus,
            null,
            null,
            code);
        return;
      }

      if (injectedFault == FaultPoint.INTERRUPT_AFTER_WORKSPACE_CREATE) {
        return;
      }

      row =
          launches
              .markReady(
                  row.getLaunchId(),
                  row.getVersion(),
                  ws.id(),
                  clock.instant().plusSeconds(LEASE_SECONDS))
              .orElse(null);
      if (row == null) return;
    }

    if (LessonLaunchStore.STATUS_READY.equals(row.getStatus())) {
      try {
        if (injectedFault == FaultPoint.FAIL_COST_BIND_ON_RUN_BIND) {
          throw new IllegalStateException("注入成本绑定失败，验证事务原子回滚");
        }
        String connOwner =
            explicitConnectionOwnerId != null
                ? explicitConnectionOwnerId
                : deriveConnectionOwnerFromScope(row.getOwnerId());
        boolean builtinDemo = BUILTIN_DEMO_CONNECTION_ID.equals(row.getConnectionId());
        if (builtinDemo && !allowBuiltinDemo) {
          throw new IllegalStateException("本机内置演示引擎已关闭。");
        }
        var createReq =
            CreateTaskRequest.builder()
                .goal(spec.goal(row.getLocale()))
                .scenario("normal")
                .limits(row.getMaxRounds(), row.getMaxTools(), row.getMaxSeconds())
                .modelMode(builtinDemo ? ModelMode.MOCK.code() : ModelMode.USER.code())
                .workspace(row.getWorkspaceId(), null)
                .writeEnabled(spec.writeEnabled())
                .memoryEnabled(false)
                .entryKind(spec.entryKind())
                .fileScopes(spec.readPaths())
                .workflowTemplate(spec.workflowTemplateId())
                .reviewPlan(false)
                .maxCostMicros(row.getMaxCostMicros())
                .modelConnectionId(builtinDemo ? null : row.getConnectionId())
                .locale(row.getLocale())
                .runtimeRagEnabled(false)
                .build();
        runs.createWithLaunchBinding(
            createReq,
            new LessonLaunchStore.LaunchBinding(
                row.getLaunchId(), row.getVersion(), row.getOwnerId(), connOwner, builtinDemo));
      } catch (LessonLaunchStore.StaleLaunchLeaseException stale) {
        // 租约已过期且其他工作者已接手：当前工作者停止发布
      } catch (Exception fail) {
        launches.markFailure(
            row.getLaunchId(),
            LessonLaunchStore.STATUS_READY,
            row.getVersion(),
            LessonLaunchStore.STATUS_NEEDS_ATTENTION,
            row.getWorkspaceId(),
            null,
            "RUN_CREATE_FAILED");
      }
    }
  }

  /**
   * 后台租约超时对账与恢复：仅恢复可证明归属与一致的工作区；对于已绑定 RUN_BOUND 的运行，
   * 先查调度投递或领取状态，绝不再次 {@code create}，未知副作用一律标 {@code NEEDS_ATTENTION}。
   */
  public int reconcileExpiredLeases() {
    var expired = launches.findExpiredInProgress(clock.instant());
    int handled = 0;
    for (var row : expired) {
      String status = row.getStatus();
      if (LessonLaunchStore.STATUS_INITIALIZING.equals(status)) {
        var spec = catalog.find(row.getTemplateId()).orElse(null);
        if (spec == null) {
          launches.markFailure(
              row.getLaunchId(),
              status,
              row.getVersion(),
              LessonLaunchStore.STATUS_INIT_FAILED,
              row.getWorkspaceId(),
              null,
              "UNKNOWN_TEMPLATE");
          handled++;
          continue;
        }
        Optional<WorkspaceService.Workspace> recoveredWs =
            workspaces.verifyRecoverableLessonWorkspace(
                row.getLaunchId(),
                row.getOwnerId(),
                spec.starterFile().path(),
                spec.starterFile().sha256());
        if (recoveredWs.isPresent()) {
          var ready =
              launches.markReady(
                  row.getLaunchId(),
                  row.getVersion(),
                  recoveredWs.get().id(),
                  clock.instant().plusSeconds(LEASE_SECONDS));
          if (ready.isPresent()) {
            initializeAndBind(row.getLaunchId(), deriveConnectionOwnerFromScope(row.getOwnerId()));
            handled++;
          }
        } else if (workspaces.lessonDirectoryExists(row.getLaunchId(), row.getOwnerId())) {
          launches.markFailure(
              row.getLaunchId(),
              status,
              row.getVersion(),
              LessonLaunchStore.STATUS_NEEDS_ATTENTION,
              row.getWorkspaceId(),
              null,
              "UNVERIFIED_WORKSPACE_STATE");
          handled++;
        } else {
          var reclaimed =
              launches.claimForInitializing(
                  row.getLaunchId(),
                  status,
                  row.getVersion(),
                  clock.instant().plusSeconds(LEASE_SECONDS));
          if (reclaimed.isPresent()) {
            initializeAndBind(row.getLaunchId(), deriveConnectionOwnerFromScope(row.getOwnerId()));
            handled++;
          }
        }
      } else if (LessonLaunchStore.STATUS_READY.equals(status)) {
        var reclaimed =
            launches.claimForInitializing(
                row.getLaunchId(),
                status,
                row.getVersion(),
                clock.instant().plusSeconds(LEASE_SECONDS));
        if (reclaimed.isPresent()) {
          // 直接以 READY 重新进入 bind（若 workspace 已登记则直接补绑 run）
          var refreshed = launches.findById(row.getLaunchId()).orElse(null);
          if (refreshed != null && refreshed.getWorkspaceId() != null) {
            launches.markReady(
                refreshed.getLaunchId(),
                refreshed.getVersion(),
                refreshed.getWorkspaceId(),
                clock.instant().plusSeconds(LEASE_SECONDS));
            initializeAndBind(
                refreshed.getLaunchId(), deriveConnectionOwnerFromScope(refreshed.getOwnerId()));
          }
          handled++;
        }
      } else if (LessonLaunchStore.STATUS_RUN_BOUND.equals(status)
          || LessonLaunchStore.STATUS_RECONCILE.equals(status)) {
        String runId = row.getRunId();
        if (runId == null || runId.isBlank()) {
          launches.markFailure(
              row.getLaunchId(),
              status,
              row.getVersion(),
              LessonLaunchStore.STATUS_NEEDS_ATTENTION,
              row.getWorkspaceId(),
              null,
              "MISSING_RUN_ID");
          handled++;
          continue;
        }
        if (LessonLaunchStore.STATUS_RUN_BOUND.equals(status)) {
          launches.markReconcileByRunId(
              runId, "DISPATCH_ACK_MISSING", clock.instant().plusSeconds(LEASE_SECONDS));
        }
        var snap = runStates.runSnapshot(runId);
        if (snap.status() != RunStatus.PENDING || runs.wasRunDispatched(runId)) {
          launches.markScheduledByRunId(runId);
          handled++;
        } else if (runs.tryIdempotentDispatchPendingRun(runId)) {
          launches.markScheduledByRunId(runId);
          handled++;
        } else {
          var latest = launches.findById(row.getLaunchId()).orElse(row);
          launches.markFailure(
              latest.getLaunchId(),
              latest.getStatus(),
              latest.getVersion(),
              LessonLaunchStore.STATUS_NEEDS_ATTENTION,
              latest.getWorkspaceId(),
              latest.getRunId(),
              "DISPATCH_UNCONFIRMED");
          handled++;
        }
      }
    }
    return handled;
  }

  private ModelConnectionService.ConnectionView resolveUsableConnection(
      String connectionId, boolean english) {
    if (BUILTIN_DEMO_CONNECTION_ID.equals(connectionId)) {
      if (!allowBuiltinDemo) {
        throw new LessonDtos.LessonException(
            422, "CONNECTION_UNAVAILABLE", "本机内置演示引擎已关闭，请选择自有模型连接。");
      }
      return new ModelConnectionService.ConnectionView(
          BUILTIN_DEMO_CONNECTION_ID,
          english ? "Built-in Deterministic Lesson Demo (No Key)" : "本机确定性教学演示模型（免 Key）",
          "BUILTIN_DEMO",
          english ? "Built-in Local Demo" : "本机内置演示引擎",
          null,
          "insideagent-demo-v2",
          null,
          true,
          false,
          0.0,
          0.0,
          "LOCAL",
          "READY",
          null,
          null,
          null,
          null,
          true,
          true,
          english ? "Zero outbound calls, zero API cost." : "零外网调用、零 API 费用。");
    }
    ModelConnectionService.ConnectionView conn;
    try {
      conn = connections.ownedView(connectionId);
    } catch (EmptyResultDataAccessException notOwned) {
      throw new LessonDtos.LessonException(
          422, "CONNECTION_UNAVAILABLE", "所选模型连接不存在或无权使用。");
    }
    if (!conn.enabled()) {
      throw new LessonDtos.LessonException(
          422, "CONNECTION_UNAVAILABLE", "所选模型连接已停用，请先启用或切换可用连接。");
    }
    if (conn.modelName() == null || conn.modelName().isBlank()) {
      throw new LessonDtos.LessonException(
          422, "CONNECTION_UNAVAILABLE", "所选模型连接缺少模型名称，无法启动首课。");
    }
    return conn;
  }

  private String computePolicyDigest(
      LessonTemplateCatalog.TemplateSpec spec,
      ModelConnectionService.ConnectionView conn,
      LessonTemplateCatalog.LimitsSnapshot limits,
      String locale) {
    return Utf8CodepointChunker.sha256Utf8(
        String.join(
            "|",
            spec.templateDigest(),
            conn.id(),
            conn.providerType(),
            conn.baseUrl() == null ? "" : conn.baseUrl(),
            conn.modelName(),
            Boolean.toString(conn.enabled()),
            Integer.toString(EntryPolicyService.POLICY_VERSION),
            Boolean.toString(policies.allowMockRuns()),
            Boolean.toString(spec.writeEnabled()),
            String.join(",", spec.readPaths()),
            String.join(",", spec.writePaths()),
            Integer.toString(limits.maxRounds()),
            Integer.toString(limits.maxTools()),
            Integer.toString(limits.maxSeconds()),
            String.valueOf(limits.maxCostMicros()),
            locale));
  }

  private static List<LessonDtos.PreviewStageView> buildPreviewStages(
      LessonTemplateCatalog.TemplateSpec spec, boolean english) {
    if (spec.writeEnabled()) {
      return List.of(
          new LessonDtos.PreviewStageView(
              "plan",
              english ? "Local Rule Planning" : "本地规则规划",
              "LOCAL_RULE",
              english
                  ? "Assigns analysis (read/search), edit (read/search/write), and review (read-only)."
                  : "按模板划定分析（可读搜）、修改（可读搜写）、审查（只读）三个阶段。"),
          new LessonDtos.PreviewStageView(
              "execute",
              english ? "Real Model Execution (Multi-turn)" : "真实模型多轮执行",
              "MODEL",
              english
                  ? "May run multiple turns and tool calls inside authorized workspace."
                  : "可能在授权小仓内经过多次请求与工具回执后再交付修改。"));
    }
    return List.of(
        new LessonDtos.PreviewStageView(
            "plan",
            english ? "Local Rule Planning" : "本地规则规划",
            "LOCAL_RULE",
            english
                ? "Assigns read-only inspection over authorized file."
                : "仅分配授权只读文件核对与独立总结，不开放写工具。"),
        new LessonDtos.PreviewStageView(
            "execute",
            english ? "Real Model Execution (Multi-turn)" : "真实模型多轮执行",
            "MODEL",
            english
                ? "Observes tool request, file receipt, and subsequent consumption."
                : "真实触发模型请求、文件回执与后续消费对照。"));
  }

  private static LessonDtos.CostEstimateView buildCostEstimate(
      ModelConnectionService.ConnectionView conn,
      LessonTemplateCatalog.LimitsSnapshot limits,
      boolean english) {
    boolean isBuiltinDemo = "BUILTIN_DEMO".equalsIgnoreCase(conn.providerType());
    if (isBuiltinDemo) {
      return new LessonDtos.CostEstimateView(
          true,
          "LOCAL",
          0L,
          0.0,
          0.0,
          english
              ? "Built-in deterministic local demo engine (zero API cost, zero outbound calls)."
              : "本机内置确定性演示引擎（零 API 费用、零外网调用）。");
    }
    boolean isOllama = "OLLAMA".equalsIgnoreCase(conn.providerType());
    if (isOllama) {
      return new LessonDtos.CostEstimateView(
          true,
          "LOCAL",
          0L,
          0.0,
          0.0,
          english
              ? "Local inference via Ollama (no API fee; consumes local CPU/GPU/memory)."
              : "本机 Ollama 推理（无云端 API 费用；会消耗本机算力与内存资源）。");
    }
    if (conn.inputPricePer1m() != null && conn.outputPricePer1m() != null) {
      String currency = conn.currency() == null || conn.currency().isBlank() ? "USD" : conn.currency();
      return new LessonDtos.CostEstimateView(
          true,
          currency,
          limits.maxCostMicros(),
          conn.inputPricePer1m(),
          conn.outputPricePer1m(),
          english
              ? "Multi-turn calls billed by provider (in "
                  + conn.inputPricePer1m()
                  + " / out "
                  + conn.outputPricePer1m()
                  + " per 1M "
                  + currency
                  + "); total varies with turns."
              : "按服务商计费（输入 "
                  + conn.inputPricePer1m()
                  + " / 输出 "
                  + conn.outputPricePer1m()
                  + " 每百万 "
                  + currency
                  + "）；真实轮次不固定，总费用以实际为准。");
    }
    return new LessonDtos.CostEstimateView(
        false,
        conn.currency(),
        limits.maxCostMicros(),
        null,
        null,
        english
            ? "Multi-turn calls possible; unit price not configured, total cost unknown."
            : "可能多轮调用；尚未配置参考单价，总额未知（按服务商实际账单计费）。");
  }

  private static String validateIdempotencyKey(String key) {
    if (key == null || key.isBlank()) {
      throw new LessonDtos.LessonException(
          422, "INVALID_IDEMPOTENCY_KEY", "启动请求必须携带 Idempotency-Key 请求头。");
    }
    String clean = key.strip();
    if (clean.length() > MAX_IDEMPOTENCY_KEY_LENGTH
        || !clean.matches("[A-Za-z0-9._:-]{1,128}")) {
      throw new LessonDtos.LessonException(
          422, "INVALID_IDEMPOTENCY_KEY", "Idempotency-Key 格式无效。");
    }
    return clean;
  }

  private static String deriveConnectionOwnerFromScope(String ownerScopeKey) {
    if (ownerScopeKey == null || ownerScopeKey.isBlank() || "LOCAL".equals(ownerScopeKey)) {
      return "LOCAL";
    }
    if (ownerScopeKey.startsWith("USER_") && ownerScopeKey.length() == 37) {
      String hex = ownerScopeKey.substring(5).toLowerCase(Locale.ROOT);
      return hex.substring(0, 8)
          + "-"
          + hex.substring(8, 12)
          + "-"
          + hex.substring(12, 16)
          + "-"
          + hex.substring(16, 20)
          + "-"
          + hex.substring(20, 32);
    }
    return ownerScopeKey;
  }

  static LessonDtos.LaunchView toView(LessonLaunchEntity row) {
    List<String> actions = new ArrayList<>();
    if (row.getRunId() != null
        && (LessonLaunchStore.STATUS_RUN_BOUND.equals(row.getStatus())
            || LessonLaunchStore.STATUS_SCHEDULED.equals(row.getStatus()))) {
      actions.add("OPEN_RUN");
    } else if (LessonLaunchStore.STATUS_INIT_FAILED.equals(row.getStatus())
        || LessonLaunchStore.STATUS_NEEDS_ATTENTION.equals(row.getStatus())) {
      actions.add("REPREVIEW_NEW_KEY");
    }
    return new LessonDtos.LaunchView(
        row.getLaunchId(),
        row.getTemplateId(),
        row.getStatus(),
        row.getRunId(),
        row.getWorkspaceId(),
        row.getVersion(),
        row.getFailureCode(),
        List.copyOf(actions),
        row.getCreatedAt(),
        row.getUpdatedAt());
  }
}
