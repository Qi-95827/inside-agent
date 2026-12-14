package dev.workbench.framework.tool;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.domain.EventType;
import dev.workbench.domain.ToolKind;
import dev.workbench.domain.WorkspaceVersionConflict;
import dev.workbench.framework.agent.execution.AgentRuntime;
import dev.workbench.framework.trace.GlassboxModels.GatewayCheck;
import dev.workbench.framework.trace.GlassboxModels.ToolCallTrace;
import dev.workbench.framework.trace.SensitiveDataMasker;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Function;

/** 统一检查实例权限、控制调用，并记录结构化结果。 */
public final class ToolGateway {
  private final ObjectMapper json;
  private final AgentRuntime runtime;
  private final AtomicReference<RuntimeException> failure;
  private final ToolRiskPolicy riskPolicy;
  private final SecurityHookPort securityHooks;
  private final WorkspaceSnapshotPort workspaceSnapshots;
  private final String workspaceId;

  public ToolGateway(
      ObjectMapper json, AgentRuntime runtime, AtomicReference<RuntimeException> failure) {
    this(json, runtime, failure, new ConservativeToolRiskPolicy());
  }

  public ToolGateway(
      ObjectMapper json,
      AgentRuntime runtime,
      AtomicReference<RuntimeException> failure,
      ToolRiskPolicy riskPolicy) {
    this(json, runtime, failure, riskPolicy, null, null, null);
  }

  public ToolGateway(
      ObjectMapper json,
      AgentRuntime runtime,
      AtomicReference<RuntimeException> failure,
      ToolRiskPolicy riskPolicy,
      SecurityHookPort securityHooks,
      WorkspaceSnapshotPort workspaceSnapshots,
      String workspaceId) {
    this.json = json;
    this.runtime = runtime;
    this.failure = failure;
    this.riskPolicy = riskPolicy == null ? new ConservativeToolRiskPolicy() : riskPolicy;
    this.securityHooks = securityHooks;
    this.workspaceSnapshots = workspaceSnapshots;
    this.workspaceId = workspaceId;
  }

  /** 显式传入工具实现的服务端契约版本。 */
  public <T> String execute(
      ToolKind kind,
      int version,
      String fingerprint,
      ToolEffect effect,
      String start,
      Function<T, String> summary,
      Callable<T> action) {
    return execute(kind, version, fingerprint, effect, start, summary, () -> {}, action);
  }

  /** 版本由服务端指定；参数验证须无副作用，写动作异常不能推断为没有写入。 */
  public <T> String execute(
      ToolKind kind,
      int toolVersion,
      String fingerprint,
      ToolEffect effect,
      String start,
      Function<T, String> summary,
      Runnable validate,
      Callable<T> action) {
    return execute(kind, toolVersion, fingerprint, effect, start, summary, validate, null, action);
  }

  /**
   * 额外记录这次调用观察到的资源版本，作为只读工作区恢复的证据。
   *
   * <p>版本在动作成功后计算；失败或拒绝的调用不产生版本证据。
   */
  public <T> String execute(
      ToolKind kind,
      int toolVersion,
      String fingerprint,
      ToolEffect effect,
      String start,
      Function<T, String> summary,
      Runnable validate,
      Function<T, String> resourceVersion,
      Callable<T> action) {
    return execute(
        kind,
        toolVersion,
        fingerprint,
        null,
        effect,
        start,
        summary,
        validate,
        resourceVersion,
        null,
        null,
        action);
  }

  /**
   * 带 Gate 5.5 的完整执行入口。
   *
   * <p>{@code argsJson} 只用于风险分级与审批单展示；{@code editedValidate} 和 {@code editedAction} 让“改参放行”重新经过
   * Gate 5 授权交集校验后再执行。
   */
  public <T> String execute(
      ToolKind kind,
      int toolVersion,
      String fingerprint,
      String argsJson,
      ToolEffect effect,
      String start,
      Function<T, String> summary,
      Runnable validate,
      Function<T, String> resourceVersion,
      java.util.function.Consumer<String> editedValidate,
      java.util.function.Function<String, T> editedAction,
      Callable<T> action) {

    return execute(
        kind,
        kind.name(),
        toolVersion,
        fingerprint,
        argsJson,
        effect,
        start,
        summary,
        validate,
        resourceVersion,
        editedValidate,
        editedAction,
        action);
  }

  /** 带明确目标路径的版本（工具名默认取枚举名），供内置写入工具注入真实写入目标。 */
  public <T> String execute(
      ToolKind kind,
      int toolVersion,
      String fingerprint,
      String argsJson,
      ToolEffect effect,
      String start,
      Function<T, String> summary,
      Runnable validate,
      Function<T, String> resourceVersion,
      java.util.function.Consumer<String> editedValidate,
      java.util.function.Function<String, T> editedAction,
      java.util.List<String> targetPaths,
      Callable<T> action) {
    return execute(
        kind,
        kind.name(),
        toolVersion,
        fingerprint,
        argsJson,
        effect,
        start,
        summary,
        validate,
        resourceVersion,
        editedValidate,
        editedAction,
        targetPaths,
        action);
  }

  /** 保留动态注册工具的逻辑名称，供网关证据和风险策略使用。 */
  public <T> String execute(
      ToolKind kind,
      String toolName,
      int toolVersion,
      String fingerprint,
      String argsJson,
      ToolEffect effect,
      String start,
      Function<T, String> summary,
      Runnable validate,
      Function<T, String> resourceVersion,
      java.util.function.Consumer<String> editedValidate,
      java.util.function.Function<String, T> editedAction,
      Callable<T> action) {
    return execute(
        kind,
        toolName,
        toolVersion,
        fingerprint,
        argsJson,
        effect,
        start,
        summary,
        validate,
        resourceVersion,
        editedValidate,
        editedAction,
        java.util.List.of(),
        action);
  }

  /**
   * 带明确目标路径的完整执行入口。
   *
   * <p>风险策略需要真实写入目标才能判断是否命中敏感文件；只靠参数 JSON 文本匹配会被代码正文中的 {@code security} 之类字样误伤，也会漏掉单文件闭包写入。
   */
  public <T> String execute(
      ToolKind kind,
      String toolName,
      int toolVersion,
      String fingerprint,
      String argsJson,
      ToolEffect effect,
      String start,
      Function<T, String> summary,
      Runnable validate,
      Function<T, String> resourceVersion,
      java.util.function.Consumer<String> editedValidate,
      java.util.function.Function<String, T> editedAction,
      java.util.List<String> targetPaths,
      Callable<T> action) {
    return execute(
        kind,
        toolName,
        toolVersion,
        fingerprint,
        argsJson,
        effect,
        start,
        summary,
        null,
        validate,
        resourceVersion,
        editedValidate,
        editedAction,
        targetPaths,
        action);
  }

  /**
   * 参数 Schema 与路径白名单分离的完整入口。
   *
   * <p>{@code scopeValidate} 为 null 表示该工具没有路径参数：此时 PATH_WHITELIST 记为 SKIP，而不是伪造 PASS。
   * 两道校验各自归因：路径越界只记 PATH_WHITELIST DENY，参数类型错误只记 ARGUMENT_SCHEMA DENY。
   */
  public <T> String execute(
      ToolKind kind,
      String toolName,
      int toolVersion,
      String fingerprint,
      String argsJson,
      ToolEffect effect,
      String start,
      Function<T, String> summary,
      Runnable scopeValidate,
      Runnable validate,
      Function<T, String> resourceVersion,
      java.util.function.Consumer<String> editedValidate,
      java.util.function.Function<String, T> editedAction,
      java.util.List<String> targetPaths,
      Callable<T> action) {
    return execute(
        kind,
        toolName,
        toolVersion,
        fingerprint,
        argsJson,
        effect,
        start,
        summary,
        scopeValidate,
        validate,
        resourceVersion,
        editedValidate,
        editedAction,
        targetPaths,
        action,
        ToolRiskLevel.LOW,
        "");
  }

  /**
   * 携带工具来源契约的完整入口。
   *
   * <p>{@code minimumRiskLevel} 来自服务端解析出的 {@link EffectiveToolGrant}：最终风险取
   * {@code max(策略风险, 契约风险)}，因此私有写入无法靠声明降级；{@code specSha256} 供 Gate 5.5 审批复用
   * 逐字比对工具规格，工具升级或改配后旧批准单立即失效。
   */
  public <T> String execute(
      ToolKind kind,
      String toolName,
      int toolVersion,
      String fingerprint,
      String argsJson,
      ToolEffect effect,
      String start,
      Function<T, String> summary,
      Runnable scopeValidate,
      Runnable validate,
      Function<T, String> resourceVersion,
      java.util.function.Consumer<String> editedValidate,
      java.util.function.Function<String, T> editedAction,
      java.util.List<String> targetPaths,
      Callable<T> action,
      ToolRiskLevel minimumRiskLevel,
      String specSha256) {
    return execute(
        kind,
        toolName,
        toolVersion,
        fingerprint,
        argsJson,
        effect,
        start,
        summary,
        scopeValidate,
        validate,
        resourceVersion,
        editedValidate,
        editedAction,
        targetPaths,
        action,
        minimumRiskLevel,
        specSha256,
        null);
  }

  /**
   * 携带写文件回执证据钩子的最终入口。
   *
   * <p>{@code writeEvidence} 只由真实工作区写入工具提供：07/08 必须依据回执显式产出，
   * 绝不凭 {@code effect == WRITE && status == SUCCESS} 泛化判定。
   */
  public <T> String execute(
      ToolKind kind,
      String toolName,
      int toolVersion,
      String fingerprint,
      String argsJson,
      ToolEffect effect,
      String start,
      Function<T, String> summary,
      Runnable scopeValidate,
      Runnable validate,
      Function<T, String> resourceVersion,
      java.util.function.Consumer<String> editedValidate,
      java.util.function.Function<String, T> editedAction,
      java.util.List<String> targetPaths,
      Callable<T> action,
      ToolRiskLevel minimumRiskLevel,
      String specSha256,
      java.util.function.Function<T, java.util.Map<String, Object>> writeEvidence) {
    return execute(
        kind,
        toolName,
        toolVersion,
        fingerprint,
        argsJson,
        effect,
        start,
        summary,
        scopeValidate,
        validate,
        resourceVersion,
        editedValidate,
        editedAction,
        targetPaths,
        action,
        minimumRiskLevel,
        specSha256,
        writeEvidence,
        null,
        null);
  }

  /**
   * 携带显式模型请求引用（{@code requestRef}）与平台执行 ID 回传槽的完整入口。
   *
   * <p>{@code requestRef} 可空（规则动作、缺失边界或歧义）；{@code callIdSink} 在 {@code beforeTool}
   * 成功后立即写入平台生成的 {@code callId}，供上层构造 {@code ToolOrigin}。
   */
  public <T> String execute(
      ToolKind kind,
      String toolName,
      int toolVersion,
      String fingerprint,
      String argsJson,
      ToolEffect effect,
      String start,
      Function<T, String> summary,
      Runnable scopeValidate,
      Runnable validate,
      Function<T, String> resourceVersion,
      java.util.function.Consumer<String> editedValidate,
      java.util.function.Function<String, T> editedAction,
      java.util.List<String> targetPaths,
      Callable<T> action,
      ToolRiskLevel minimumRiskLevel,
      String specSha256,
      java.util.function.Function<T, java.util.Map<String, Object>> writeEvidence,
      dev.workbench.framework.trace.RequestRef requestRef,
      AtomicReference<UUID> callIdSink) {
    if (toolVersion < 1) throw new IllegalArgumentException("工具版本无效。");
    synchronized (runtime) {
      // 同一轮中的后续工具也不能越过此前的受控停止或结果未知状态。
      var stopped = failure.get();
      if (stopped != null) throw stopped;
      boolean actionStarted = false;
      boolean hookRequiresApproval = false;
      var checks = new ArrayList<GatewayCheck>();
      var safeTargetPaths =
          targetPaths == null ? java.util.List.<String>of() : java.util.List.copyOf(targetPaths);
      // 指纹仅用于防循环查重；玻璃盒轨迹只记录实际生效的工具参数 JSON（兼容入口未传参数时显式标记未提供，绝不回退为指纹）。
      String traceArgs =
          argsJson != null && !argsJson.isBlank() ? argsJson : "{\"_argsProvided\":false}";
      try {
        var callId =
            requestRef == null
                ? runtime.beforeTool(kind, toolVersion, fingerprint)
                : runtime.beforeTool(kind, toolVersion, fingerprint, requestRef);
        if (callIdSink != null) callIdSink.set(callId);
        // 前置系统基础守卫：不属于规范 8 门分母，也绝不冒充 04/05。
        addCheck(
            toolName,
            checks,
            gate(
                "BUDGET_AND_LOOP",
                "预算与防循环检查",
                "PASS",
                "总工具限额、单工具限额与重复指纹均在阈值内",
                null));
        // 前置取消/暂停检查真实执行于 01 之前；它属于 8 门分母外的前置守卫，
        // 因此后续路径拒绝时仍保持真实 PASS，不再伪造 SKIP。
        runtime.check();
        addCheck(
            toolName,
            checks,
            gate("CANCEL_STATE", "取消与暂停检查", "PASS", "运行未取消且未挂起", null));
        addCheck(
            toolName,
            checks,
            gate(
                "OWNERSHIP_AND_SCOPE",
                "身份与归属鉴权",
                "PASS",
                "运行实例已通过服务端归属与工作区范围校验",
                evidence(
                    "toolVersion", toolVersion,
                    "effect", effect.name(),
                    "grantedByNode", toolName)));
        addCheck(
            toolName,
            checks,
            gate(
                "TOOL_REGISTRY_GRANT",
                "工具注册与节点权限",
                "PASS",
                toolName + " v" + toolVersion + " 命中本节点授权工具集（" + effect.name() + "）",
                evidence(
                    "toolVersion", toolVersion,
                    "effect", effect.name(),
                    "grantedByNode", toolName)));

        Instant started = Instant.now();
        long nanos = System.nanoTime();
        runtime.event(EventType.TOOL_STARTED, start);
        T data;
        long actionStartedAt = 0;
        // 02 路径沙箱必须位于 03 业务参数契约之前。
        if (scopeValidate == null) {
          addCheck(
              toolName,
              checks,
              gate(
                  "PATH_WHITELIST",
                  "路径白名单与读写隔离",
                  "SKIP",
                  "该工具没有工作区路径参数，路径白名单不适用",
                  evidence("targetPaths", safeTargetPaths, "skipReason", "NO_PATH_PARAM")));
        } else {
          long pathStartedAt = System.nanoTime();
          try {
            scopeValidate.run();
            addCheck(
                toolName,
                checks,
                gate(
                    "PATH_WHITELIST",
                    "路径白名单与读写隔离",
                    "PASS",
                    effect == ToolEffect.WRITE
                        ? "目标路径命中写授权白名单"
                        : "目标路径命中只读授权范围",
                    elapsedMs(pathStartedAt),
                    evidence("targetPaths", safeTargetPaths)));
          } catch (IllegalArgumentException scopeError) {
            addCheck(
                toolName,
                checks,
                gate(
                    "PATH_WHITELIST",
                    "路径白名单与读写隔离",
                    "DENY",
                    scopeError.getMessage() == null
                        ? "路径不在授权范围内"
                        : scopeError.getMessage(),
                    elapsedMs(pathStartedAt),
                    evidence("targetPaths", safeTargetPaths)));
            skipGates(toolName, checks, "DECLARATIVE_SECURITY_HOOK", "ARGUMENT_SCHEMA", "WRITE_BYTE_LIMIT", "CAS_VERSION_GUARD", "RISK_ASSESSMENT", "DYNAMIC_APPROVAL", "ATOMIC_WRITE_COMMIT");
            addCheck(
                toolName,
                checks,
                gate("POST_WRITE_VERIFY", "落盘后校验", "NOT_EXECUTED", "前置路径校验拒绝，动作未开始", null));
            return rejected(
                callId,
                kind,
                toolVersion,
                effect,
                started,
                nanos,
                ToolResult.ErrorCode.INVALID_ARGUMENT,
                "工具路径不在任务授权范围内，未执行动作；请改用已授权文件。",
                traceArgs,
                checks,
                requestRef != null);
          }
        }

        // H1：开关关闭时保持 M2/M3 的 NOT_ENABLED；开启时只执行声明式白名单规则。
        if (securityHooks == null || !securityHooks.enabled()) {
          addCheck(
              toolName,
              checks,
              gate(
                  "DECLARATIVE_SECURITY_HOOK",
                  "声明式安全 Hook",
                  "NOT_ENABLED",
                  "M4 声明式 Hook 未启用",
                  evidence("stage", "pre_tool_call", "enabled", false)));
        } else {
          var hookRequest =
              new SecurityHookRequest(
                  toolName,
                  effect,
                  traceArgs,
                  safeTargetPaths,
                  SecurityHookRequest.Stage.PRE_TOOL_CALL);
          // 真实跨越拦截边界：before 必须在规则求值之前，after 必须在拒绝判定之后。
          String before = workspaceSnapshot();
          var decision = securityHooks.evaluate(hookRequest);
          if (decision.action() == SecurityHookDecision.Action.HARD_DENY) {
            String after = workspaceSnapshot();
            Boolean unchanged =
                before == null || after == null ? null : before.equals(after);
            addCheck(
                toolName,
                checks,
                gate(
                    "DECLARATIVE_SECURITY_HOOK",
                    "声明式安全 Hook",
                    "DENY",
                    decision.reason() == null ? "命中声明式安全规则" : decision.reason(),
                    evidence(
                        "shortCircuitStage", "pre_tool_call",
                        "enabled", true,
                        "ruleId", decision.ruleId(),
                        "ruleSetSha256", decision.ruleSetSha256(),
                        "policyExcerpt", decision.policyExcerpt(),
                        "beforeWorkspaceSha256", before,
                        "afterWorkspaceSha256", after,
                        "snapshotSha256Match", unchanged,
                        "workspaceUnchanged", unchanged)));
            skipGates(
                toolName,
                checks,
                "ARGUMENT_SCHEMA",
                "WRITE_BYTE_LIMIT",
                "CAS_VERSION_GUARD",
                "RISK_ASSESSMENT",
                "DYNAMIC_APPROVAL",
                "ATOMIC_WRITE_COMMIT");
            addCheck(
                toolName,
                checks,
                gate(
                    "POST_WRITE_VERIFY",
                    "落盘后校验",
                    "NOT_EXECUTED",
                    "H1 前置拒绝，动作未开始",
                    null));
            return rejected(
                callId,
                kind,
                toolVersion,
                effect,
                started,
                nanos,
                ToolResult.ErrorCode.SECURITY_HOOK_DENIED,
                "安全 Hook 拒绝执行（规则 "
                    + decision.ruleId()
                    + "）："
                    + (decision.reason() == null ? "命中声明式安全规则。" : decision.reason()),
                traceArgs,
                checks,
                requestRef != null);
          }
          hookRequiresApproval =
              decision.action() == SecurityHookDecision.Action.REQUIRE_APPROVAL;
          addCheck(
              toolName,
              checks,
              gate(
                  "DECLARATIVE_SECURITY_HOOK",
                  "声明式安全 Hook",
                  hookRequiresApproval ? "REQUIRE_APPROVAL" : "PASS",
                  hookRequiresApproval
                      ? (decision.reason() == null ? "规则要求人工审批" : decision.reason())
                      : "未命中阻断规则",
                  evidence(
                      "stage", "pre_tool_call",
                      "enabled", true,
                      "ruleId", decision.ruleId(),
                      "ruleSetSha256", decision.ruleSetSha256(),
                      "policyExcerpt", decision.policyExcerpt(),
                      "matched", decision.matched())));
        }

        // 03 参数 Schema 在 02 与 H1 之后执行。
        long schemaStartedAt = System.nanoTime();
        try {
          validate.run();
          addCheck(
              toolName,
              checks,
              gate(
                  "ARGUMENT_SCHEMA",
                  "参数 Schema 校验",
                  "PASS",
                  "入参格式与约束校验通过",
                  elapsedMs(schemaStartedAt),
                  evidence(
                      "schemaVersion", toolVersion,
                      "writeSetMatched", effect != ToolEffect.WRITE || !safeTargetPaths.isEmpty())));
        } catch (IllegalArgumentException schemaError) {
          addCheck(
              toolName,
              checks,
              gate(
                  "ARGUMENT_SCHEMA",
                  "参数 Schema 校验",
                  "DENY",
                  schemaError.getMessage() == null
                      ? "入参不符合工具声明"
                      : schemaError.getMessage(),
                  elapsedMs(schemaStartedAt),
                  evidence(
                      "schemaVersion", toolVersion,
                      "writeSetMatched", effect != ToolEffect.WRITE || !safeTargetPaths.isEmpty())));
          skipGates(toolName, checks, "WRITE_BYTE_LIMIT", "CAS_VERSION_GUARD", "RISK_ASSESSMENT", "DYNAMIC_APPROVAL", "ATOMIC_WRITE_COMMIT");
          addCheck(
              toolName,
              checks,
              gate("POST_WRITE_VERIFY", "落盘后校验", "NOT_EXECUTED", "参数校验拒绝，动作未开始", null));
          return rejected(
              callId,
              kind,
              toolVersion,
              effect,
              started,
              nanos,
              ToolResult.ErrorCode.INVALID_ARGUMENT,
              "工具输入不符合参数约束，请检查参数后再决定是否重试。",
              traceArgs,
              checks,
              requestRef != null);
        }

        // 04 单次写入字节限额：只针对真实工作区文件写入；只读/非文件写一律不适用。
        if (kind == ToolKind.WORKSPACE_WRITE) {
          long bytesStartedAt = System.nanoTime();
          int actualBytes = contentBytes(argsJson);
          Long bytesMs = elapsedMs(bytesStartedAt);
          if (actualBytes > MAX_WRITE_BYTES) {
            addCheck(
                toolName,
                checks,
                gate(
                    "WRITE_BYTE_LIMIT",
                    "单次写入字节限额",
                    "DENY",
                    "单次写入超过 1,000,000 字节上限",
                    bytesMs,
                    evidence("maxBytes", MAX_WRITE_BYTES, "actualBytes", actualBytes)));
            skipGates(toolName, checks, "CAS_VERSION_GUARD", "RISK_ASSESSMENT", "DYNAMIC_APPROVAL", "ATOMIC_WRITE_COMMIT");
            addCheck(
                toolName,
                checks,
                gate("POST_WRITE_VERIFY", "落盘后校验", "NOT_EXECUTED", "写入限额拒绝，动作未开始", null));
            return rejected(
                callId,
                kind,
                toolVersion,
                effect,
                started,
                nanos,
                ToolResult.ErrorCode.INVALID_ARGUMENT,
                "单次写入超过 1,000,000 字节上限，工具未执行。",
                traceArgs,
                checks,
                requestRef != null);
          }
          addCheck(
              toolName,
              checks,
              gate(
                  "WRITE_BYTE_LIMIT",
                  "单次写入字节限额",
                  "PASS",
                  "单次写入在 1,000,000 字节上限内",
                  bytesMs,
                  evidence("maxBytes", MAX_WRITE_BYTES, "actualBytes", actualBytes)));
        } else {
          addCheck(
              toolName,
              checks,
              gate(
                  "WRITE_BYTE_LIMIT",
                  "单次写入字节限额",
                  "NOT_APPLICABLE",
                  "非工作区文件写入，不适用单次写入字节限额",
                  evidence("maxBytes", MAX_WRITE_BYTES, "reason", "NON_WORKSPACE_WRITE")));
        }

        // 05 只发布唯一真实结论：写入动作成功后用回执里的写入前摘要，冲突时用异常携带的真实磁盘摘要。
        // 动作执行前绝不提前发 PASS，也绝不把期望版本复制成实际版本。
        if (kind != ToolKind.WORKSPACE_WRITE) {
          addCheck(
              toolName,
              checks,
              gate(
                  "CAS_VERSION_GUARD",
                  "CAS 版本守卫",
                  "NOT_APPLICABLE",
                  "非工作区文件写入，不适用 CAS 版本守卫",
                  null,
                  evidence("reason", "NON_WORKSPACE_WRITE")));
        }
        ToolRiskAssessment risk =
            riskPolicy.assess(
                new ToolRiskContext(
                    toolName, effect, argsJson, targetPaths, minimumRiskLevel, specSha256));
        addCheck(
            toolName,
            checks,
            gate(
                "RISK_ASSESSMENT",
                "风险分级",
                risk.level().name(),
                risk.reason(),
                evidence("riskLevel", risk.level().name(), "requiresApproval", risk.requiresApproval())));
        ToolApprovalDecision approval;
        long approvalStartedAt = System.nanoTime();
        boolean approvalRequired = risk.requiresApproval() || hookRequiresApproval;
        if (approvalRequired) {
          String sha = specSha256 == null ? "" : specSha256;
          // 优先透传本次真实 effect 与安全目标路径；旧 Mockito 桩未覆写八参 default 时返回 null，
          // 再回落到四/五/六参分发链，历史测试桩与旧调用方无需同步改造。
          approval =
              runtime.approvalDecision(
                  toolName,
                  toolVersion,
                  argsJson,
                  risk,
                  sha,
                  effect,
                  safeTargetPaths,
                  editedValidate);
          if (approval == null) {
            if (editedValidate == null) {
              approval =
                  sha.isBlank()
                      ? runtime.approvalDecision(toolName, toolVersion, argsJson, risk)
                      : runtime.approvalDecision(toolName, toolVersion, argsJson, risk, sha);
            } else if (sha.isBlank()) {
              approval =
                  runtime.approvalDecision(toolName, toolVersion, argsJson, risk, "", editedValidate);
            } else {
              approval =
                  runtime.approvalDecision(toolName, toolVersion, argsJson, risk, sha, editedValidate);
            }
          }
        } else {
          approval = ToolApprovalDecision.approve();
        }
        Long approvalMs = elapsedMs(approvalStartedAt);
        var approvalEvidence =
            evidence("required", approvalRequired, "edited", approval.edited());
        if (approval.approvalId() != null) {
          approvalEvidence.put("approvalId", approval.approvalId());
          approvalEvidence.put("callId", callId.toString());
        }
        addCheck(
            toolName,
            checks,
            gate(
                "DYNAMIC_APPROVAL",
                "Gate 5.5 动态审批",
                approval.rejected() ? "DENY" : "PASS",
                approval.rejected()
                    ? (approval.reason() == null ? "用户拒绝执行该工具" : approval.reason())
                    : approvalRequired ? "用户已批准高危工具调用" : "风险低于审批阈值",
                approvalMs,
                approvalEvidence));
        if (approval.rejected()) {
          actionStarted = false;
          addCheck(
              toolName,
              checks,
              gate("ATOMIC_WRITE_COMMIT", "原子落盘写入", "NOT_EXECUTED", "人工审批拒绝，动作未开始", null));
          addCheck(
              toolName,
              checks,
              gate("POST_WRITE_VERIFY", "落盘后校验", "NOT_EXECUTED", "人工审批拒绝，动作未开始", null));
          return rejected(
              callId,
              kind,
              toolVersion,
              effect,
              started,
              nanos,
              ToolResult.ErrorCode.APPROVAL_REJECTED,
              approval.reason() == null ? "用户拒绝执行该工具，请调整方案后继续。" : "用户拒绝执行该工具：" + approval.reason(),
              traceArgs,
              checks,
              requestRef != null);
        }
        runtime.check();
        try {
          if (approval.edited()) {
            if (approval.editedArgsJson() != null && !approval.editedArgsJson().isBlank()) {
              traceArgs = approval.editedArgsJson();
            }
            if (editedValidate == null || editedAction == null) {
              addCheck(
                  toolName,
                  checks,
                  gate("ATOMIC_WRITE_COMMIT", "原子落盘写入", "NOT_EXECUTED", "工具不支持改参放行", null));
              addCheck(
                  toolName,
                  checks,
                  gate("POST_WRITE_VERIFY", "落盘后校验", "NOT_EXECUTED", "工具不支持改参放行", null));
              return rejected(
                  callId,
                  kind,
                  toolVersion,
                  effect,
                  started,
                  nanos,
                  ToolResult.ErrorCode.INVALID_ARGUMENT,
                  "当前工具不支持改参放行，请按原参数重新审批。",
                  traceArgs,
                  checks,
                  requestRef != null);
            }
            long editedStartedAt = System.nanoTime();
            try {
              // 执行期 H1 复验：对最终生效参数再跑一次规则，并核对批准时刻的规则集摘要。
              var editedHook =
                  evaluateHook(
                      toolName,
                      approval.editedArgsJson(),
                      effect,
                      targetPathsOf(approval.editedArgsJson(), safeTargetPaths),
                      SecurityHookRequest.Stage.PRE_ACTION);
              if (editedHook != null
                  && editedHook.action() == SecurityHookDecision.Action.HARD_DENY) {
                actionStarted = false;
                var deniedEvidence =
                    evidence(
                        "stage",
                        "pre_action",
                        "ruleId",
                        editedHook.ruleId(),
                        "ruleSetSha256",
                        editedHook.ruleSetSha256(),
                        "shortCircuitStage",
                        "pre_action");
                if (approval.approvalId() != null) {
                  deniedEvidence.put("approvalId", approval.approvalId());
                  deniedEvidence.put("callId", callId.toString());
                }
                addCheck(
                    toolName,
                    checks,
                    gate(
                        "EDITED_ARGS_REVALIDATION",
                        "改参后二次 Gate 5 复验",
                        "DENY",
                        "执行期 H1 命中硬拒绝，动作未开始",
                        elapsedMs(editedStartedAt),
                        deniedEvidence));
                addCheck(
                    toolName,
                    checks,
                    gate(
                        "ATOMIC_WRITE_COMMIT",
                        "原子落盘写入",
                        "NOT_EXECUTED",
                        "执行期 H1 拒绝，动作未开始",
                        null));
                addCheck(
                    toolName,
                    checks,
                    gate(
                        "POST_WRITE_VERIFY",
                        "落盘后校验",
                        "NOT_EXECUTED",
                        "执行期 H1 拒绝，动作未开始",
                        null));
                return rejected(
                    callId,
                    kind,
                    toolVersion,
                    effect,
                    started,
                    nanos,
                    ToolResult.ErrorCode.SECURITY_HOOK_DENIED,
                    "修改后的参数命中安全 Hook 硬拒绝，工具未执行。",
                    traceArgs,
                    checks,
                    requestRef != null);
              }
              if (editedHook != null
                  && editedHook.action() == SecurityHookDecision.Action.REQUIRE_APPROVAL
                  && !hookDigestMatches(approval, editedHook)) {
                actionStarted = false;
                var mismatchEvidence =
                    evidence(
                        "stage",
                        "pre_action",
                        "ruleId",
                        editedHook.ruleId(),
                        "ruleSetSha256",
                        editedHook.ruleSetSha256(),
                        "approvedHookRuleSetSha256",
                        approval.hookRuleSetSha256(),
                        "hookDigestMatched",
                        false);
                if (approval.approvalId() != null) {
                  mismatchEvidence.put("approvalId", approval.approvalId());
                  mismatchEvidence.put("callId", callId.toString());
                }
                addCheck(
                    toolName,
                    checks,
                    gate(
                        "EDITED_ARGS_REVALIDATION",
                        "改参后二次 Gate 5 复验",
                        "DENY",
                        "审批规则集缺失或已热更新，必须重新审批",
                        elapsedMs(editedStartedAt),
                        mismatchEvidence));
                addCheck(
                    toolName,
                    checks,
                    gate(
                        "ATOMIC_WRITE_COMMIT",
                        "原子落盘写入",
                        "NOT_EXECUTED",
                        "规则集摘要失配，动作未开始",
                        null));
                addCheck(
                    toolName,
                    checks,
                    gate(
                        "POST_WRITE_VERIFY",
                        "落盘后校验",
                        "NOT_EXECUTED",
                        "规则集摘要失配，动作未开始",
                        null));
                return rejected(
                    callId,
                    kind,
                    toolVersion,
                    effect,
                    started,
                    nanos,
                    ToolResult.ErrorCode.SECURITY_HOOK_DENIED,
                    "审批时的安全规则集与当前不一致，已拒绝执行；请重新审批。",
                    traceArgs,
                    checks,
                    requestRef != null);
              }
              // 改参放行必须重新经过 Gate 5 的文件/作用域授权交集复验，防止绕过。
              editedValidate.accept(approval.editedArgsJson());
              var editedEvidence = evidence("stage", "pre_action");
              if (editedHook != null) {
                editedEvidence.put("ruleId", editedHook.ruleId());
                editedEvidence.put("ruleSetSha256", editedHook.ruleSetSha256());
              }
              if (approval.approvalId() != null) {
                editedEvidence.put("approvalId", approval.approvalId());
                editedEvidence.put("callId", callId.toString());
              }
              addCheck(
                  toolName,
                  checks,
                  gate(
                      "EDITED_ARGS_REVALIDATION",
                      "改参后二次 Gate 5 复验",
                      "PASS",
                      "修改后的参数仍属于节点授权范围",
                      elapsedMs(editedStartedAt),
                      editedEvidence));
            } catch (IllegalArgumentException invalid) {
              actionStarted = false;
              var editedEvidence = evidence("stage", "pre_action");
              if (approval.approvalId() != null) {
                editedEvidence.put("approvalId", approval.approvalId());
                editedEvidence.put("callId", callId.toString());
              }
              addCheck(
                  toolName,
                  checks,
                  gate(
                      "EDITED_ARGS_REVALIDATION",
                      "改参后二次 Gate 5 复验",
                      "DENY",
                      invalid.getMessage() == null
                          ? "修改后的参数超出授权范围"
                          : invalid.getMessage(),
                      elapsedMs(editedStartedAt),
                      editedEvidence));
              addCheck(
                  toolName,
                  checks,
                  gate("ATOMIC_WRITE_COMMIT", "原子落盘写入", "NOT_EXECUTED", "改参复验拒绝，动作未开始", null));
              addCheck(
                  toolName,
                  checks,
                  gate("POST_WRITE_VERIFY", "落盘后校验", "NOT_EXECUTED", "改参复验拒绝，动作未开始", null));
              return rejected(
                  callId,
                  kind,
                  toolVersion,
                  effect,
                  started,
                  nanos,
                  ToolResult.ErrorCode.INVALID_ARGUMENT,
                  "修改后的参数未通过授权复验，工具未执行。",
                  traceArgs,
                  checks,
                  requestRef != null);
            }
            // 只有复验通过后才允许置位 actionStarted，再进入真实动作。
            actionStartedAt = System.nanoTime();
            actionStarted = true;
            data = editedAction.apply(approval.editedArgsJson());
          } else {
            // 审批唤醒后的执行期 H1 复验：只消费本次 evaluate 返回的决定摘要，绝不回读引擎全局摘要。
            var postApprovalHook =
                evaluateHook(
                    toolName,
                    traceArgs,
                    effect,
                    safeTargetPaths,
                    SecurityHookRequest.Stage.PRE_ACTION);
            if (postApprovalHook != null
                && (postApprovalHook.action() == SecurityHookDecision.Action.HARD_DENY
                    || (postApprovalHook.action() == SecurityHookDecision.Action.REQUIRE_APPROVAL
                        && !hookDigestMatches(approval, postApprovalHook)))) {
              actionStarted = false;
              var postEvidence =
                  evidence(
                      "stage",
                      "pre_action",
                      "ruleId",
                      postApprovalHook.ruleId(),
                      "ruleSetSha256",
                      postApprovalHook.ruleSetSha256(),
                      "approvedHookRuleSetSha256",
                      approval.hookRuleSetSha256(),
                      "hookDigestMatched",
                      hookDigestMatches(approval, postApprovalHook));
              if (approval.approvalId() != null) {
                postEvidence.put("approvalId", approval.approvalId());
                postEvidence.put("callId", callId.toString());
              }
              addCheck(
                  toolName,
                  checks,
                  gate(
                      "EDITED_ARGS_REVALIDATION",
                      "审批后安全复验",
                      "DENY",
                      postApprovalHook.action() == SecurityHookDecision.Action.HARD_DENY
                          ? "审批后规则已变为硬拒绝，动作未开始"
                          : "审批规则集缺失或已热更新，必须重新审批",
                      null,
                      postEvidence));
              addCheck(
                  toolName,
                  checks,
                  gate(
                      "ATOMIC_WRITE_COMMIT",
                      "原子落盘写入",
                      "NOT_EXECUTED",
                      "执行期安全复验拒绝，动作未开始",
                      null));
              addCheck(
                  toolName,
                  checks,
                  gate(
                      "POST_WRITE_VERIFY",
                      "落盘后校验",
                      "NOT_EXECUTED",
                      "执行期安全复验拒绝，动作未开始",
                      null));
              return rejected(
                  callId,
                  kind,
                  toolVersion,
                  effect,
                  started,
                  nanos,
                  ToolResult.ErrorCode.SECURITY_HOOK_DENIED,
                  "审批后的安全规则集已变化，工具未执行；请重新审批。",
                  traceArgs,
                  checks,
                  requestRef != null);
            }
            actionStartedAt = System.nanoTime();
            actionStarted = true;
            data = action.call();
          }
        } catch (WorkspaceVersionConflict e) {
          // 此异常的契约要求在文件替换之前报告版本冲突。
          actionStarted = false;
          if (approval != null && approval.edited()) {
            var editedEvidence = evidence("stage", "execution");
            if (approval.approvalId() != null) {
              editedEvidence.put("approvalId", approval.approvalId());
              editedEvidence.put("callId", callId.toString());
            }
            addCheck(
                toolName,
                checks,
                gate(
                    "EDITED_ARGS_REVALIDATION",
                    "改参后二次 Gate 5 复验",
                    "DENY",
                    "执行期目标文件版本已变化，改参放行被拒绝",
                    actionStartedAt == 0 ? null : elapsedMs(actionStartedAt),
                    editedEvidence));
          }
          addCheck(
              toolName,
              checks,
              new GatewayCheck(
                  "VERSION_GUARD", "文件版本冲突检查", "DENY", "目标文件版本已变化，拒绝覆盖写入"));
          addCheck(
              toolName,
              checks,
              gate(
                  "CAS_VERSION_GUARD",
                  "CAS 版本守卫",
                  "DENY",
                  "目标文件版本已变化，拒绝覆盖写入",
                  null,
                  evidence(
                      "expectedVersion", argValue(traceArgs, "expectedSha256"),
                      "actualVersion", e.actualSha256())));
          addCheck(
              toolName,
              checks,
              gate("ATOMIC_WRITE_COMMIT", "原子落盘写入", "NOT_EXECUTED", "版本冲突，动作未执行", null));
          addCheck(
              toolName,
              checks,
              gate("POST_WRITE_VERIFY", "落盘后校验", "NOT_EXECUTED", "版本冲突，动作未执行", null));
          return rejected(
              callId,
              kind,
              toolVersion,
              effect,
              started,
              nanos,
              ToolResult.ErrorCode.STALE_VERSION,
              "文件版本已变化，请重新读取授权文件后再决定是否修改。",
              traceArgs,
              checks,
              requestRef != null);
        } catch (IllegalArgumentException e) {
          if (effect == ToolEffect.WRITE) throw e;
          addCheck(toolName, checks, 
              new GatewayCheck(
                  "EXECUTION_GUARD",
                  "执行期参数边界校验",
                  "DENY",
                  e.getMessage() == null ? "执行期参数校验未通过" : e.getMessage()));
          return rejected(
              callId,
              kind,
              toolVersion,
              effect,
              started,
              nanos,
              ToolResult.ErrorCode.INVALID_ARGUMENT,
              "工具输入不符合约束，请检查参数和授权范围后再决定是否重试。",
              traceArgs,
              checks,
              requestRef != null);
        }
        Instant finished = Instant.now();
        String value =
            json.writeValueAsString(
                new ToolResult<>(
                    2,
                    callId,
                    kind,
                    toolVersion,
                    ToolResult.Status.SUCCEEDED,
                    effect,
                    started,
                    finished,
                    TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - nanos),
                    data,
                    null));
        String safeSummary = summary.apply(data);
        String observedVersion = resourceVersion == null ? null : resourceVersion.apply(data);
        Long actionMs = actionStartedAt == 0 ? null : elapsedMs(actionStartedAt);
        if (kind == ToolKind.WORKSPACE_WRITE) {
          var receipt = writeEvidence == null ? null : writeEvidence.apply(data);
          String targetPath =
              receipt != null && receipt.get("targetPath") != null
                  ? String.valueOf(receipt.get("targetPath"))
                  : argValue(traceArgs, "path");
          String beforeSha = receipt == null ? null : textValue(receipt.get("beforeSha256"));
          String afterSha = receipt == null ? null : textValue(receipt.get("afterSha256"));
          String beforeVersion =
              receipt != null && receipt.get("beforeResourceVersion") != null
                  ? String.valueOf(receipt.get("beforeResourceVersion"))
                  : encodeVersion(targetPath, beforeSha);
          String afterVersion =
              receipt != null && receipt.get("afterResourceVersion") != null
                  ? String.valueOf(receipt.get("afterResourceVersion"))
                  : encodeVersion(targetPath, afterSha);
          boolean atomicReplace =
              receipt != null && Boolean.TRUE.equals(receipt.get("atomicReplace"));
          boolean postWriteSampled =
              receipt != null && Boolean.TRUE.equals(receipt.get("postWriteSampled"));
          boolean matchesWrittenContent =
              receipt != null && Boolean.TRUE.equals(receipt.get("matchesWrittenContent"));
          String expectedWrittenSha256 =
              receipt == null ? null : textValue(receipt.get("expectedWrittenSha256"));
          String postWriteSampleError =
              receipt == null ? null : textValue(receipt.get("postWriteSampleError"));
          // 05：只有动作成功后回执里的真实写入前摘要才是 actualVersion；缺回执绝不复制期望版本。
          addCheck(
              toolName,
              checks,
              gate(
                  "CAS_VERSION_GUARD",
                  "CAS 版本守卫",
                  beforeSha != null ? "PASS" : "NOT_RECORDED",
                  beforeSha != null
                      ? "写入动作已按真实写入前摘要完成 CAS 复核"
                      : "写入回执未提供真实写入前摘要，CAS 无法记录",
                  null,
                  evidence(
                      "expectedVersion", argValue(traceArgs, "expectedSha256"),
                      "actualVersion", beforeSha)));
          if (receipt != null && atomicReplace && targetPath != null) {
            addCheck(
                toolName,
                checks,
                gate(
                    "ATOMIC_WRITE_COMMIT",
                    "原子落盘写入",
                    "PASS",
                    "工作区文件已通过原子替换落盘",
                    actionMs,
                    evidence(
                        "targetPath", targetPath,
                        "beforeSha256", beforeSha,
                        "beforeResourceVersion", beforeVersion,
                        "afterSha256", afterSha,
                        "afterResourceVersion", afterVersion,
                        "atomicReplace", true,
                        "postWriteSampled", postWriteSampled,
                        "matchesWrittenContent", matchesWrittenContent,
                        "sampleError", postWriteSampleError)));
          } else {
            addCheck(
                toolName,
                checks,
                gate(
                    "ATOMIC_WRITE_COMMIT",
                    "原子落盘写入",
                    "NOT_RECORDED",
                    "缺少原子替换回执（atomicReplace != true），不伪造落盘通过",
                    null,
                    evidence(
                        "targetPath", targetPath,
                        "reason", "MISSING_ATOMIC_RECEIPT")));
          }
          if (receipt != null && postWriteSampled && afterSha != null) {
            // 同次磁盘读取已采样：摘要与本次写入正文一致才 PASS；不一致必须诚实 DENY，绝不冒充通过。
            var postWriteEvidence =
                evidence(
                    "afterResourceVersion", afterVersion,
                    "afterSha256", afterSha,
                    "expectedWrittenSha256", expectedWrittenSha256,
                    "postWriteSampled", true,
                    "matchesWrittenContent", matchesWrittenContent);
            addCheck(
                toolName,
                checks,
                gate(
                    "POST_WRITE_VERIFY",
                    "落盘后校验",
                    matchesWrittenContent ? "PASS" : "DENY",
                    matchesWrittenContent
                        ? "落盘后同次读盘摘要与本次写入内容一致"
                        : "落盘后同次读盘摘要与本次写入内容不一致，可能已被并发改写",
                    null,
                    postWriteEvidence));
          } else {
            addCheck(
                toolName,
                checks,
                gate(
                    "POST_WRITE_VERIFY",
                    "落盘后校验",
                    "NOT_RECORDED",
                    postWriteSampleError != null
                        ? "文件已原子写入，但写后重读失败，无法记录写后校验"
                        : "缺少真实写后重读采样，不伪造校验通过",
                    null,
                    evidence(
                        "afterResourceVersion", afterVersion,
                        "afterSha256", afterSha,
                        "postWriteSampled", postWriteSampled,
                        "sampleError", postWriteSampleError,
                        "reason", "MISSING_POST_WRITE_SAMPLE")));
          }
        } else {
          addCheck(
              toolName,
              checks,
              gate(
                  "ATOMIC_WRITE_COMMIT",
                  "原子落盘写入",
                  "NOT_APPLICABLE",
                  "非工作区文件写入，不适用原子落盘",
                  evidence("reason", "NON_WORKSPACE_WRITE")));
          addCheck(
              toolName,
              checks,
              gate(
                  "POST_WRITE_VERIFY",
                  "落盘后校验",
                  "NOT_APPLICABLE",
                  "非工作区文件写入，不适用落盘后校验",
                  evidence("reason", "NON_WORKSPACE_WRITE")));
        }
        runtime.event(EventType.TOOL_FINISHED, safeSummary);
        if (requestRef != null) runtime.toolResult(callId, safeSummary, observedVersion);
        else if (observedVersion == null) runtime.toolResult(safeSummary);
        else runtime.toolResult(safeSummary, observedVersion);
        recordTrace(callId, traceArgs, checks, value);
        return value;
      } catch (InterruptedException e) {
        Thread.currentThread().interrupt();
        throw recordFailure(effect, actionStarted, new IllegalStateException("工具执行被中断，结果可能未知。", e));
      } catch (RuntimeException e) {
        throw recordFailure(effect, actionStarted, e);
      } catch (JsonProcessingException e) {
        throw recordFailure(effect, actionStarted, new IllegalStateException("工具结果无法序列化。", e));
      } catch (Exception e) {
        throw recordFailure(effect, actionStarted, new IllegalStateException("工具执行失败。", e));
      }
    }
  }

  /**
   * 记录单道安检门判定，并即时推送同一条事实。
   *
   * <p>持久化的 {@code ToolCallTrace} 仍是唯一真相；这里只让正在观看的用户不必等到下一次
   * 轮询才看到关卡点亮。推送失败不影响安全检查本身，因此不参与异常处理。
   *
   * @param toolName 工具逻辑名；风险策略与审计都以它为准。
   * @param checks 本次调用的判定累积表。
   * @param check 刚产生的判定。
   */
  private void addCheck(String toolName, List<GatewayCheck> checks, GatewayCheck check) {
    checks.add(check);
    runtime.toolGateProgress(toolName, check);
  }

  private static final int MAX_WRITE_BYTES = 1_000_000;

  private GatewayCheck gate(
      String gate, String label, String status, String detail, java.util.Map<String, Object> evidence) {
    return new GatewayCheck(gate, label, status, detail, null, evidence);
  }

  /** 真实测量过耗时的门才写 durationMs；未测量/跳过/不适用一律 null。 */
  private GatewayCheck gate(
      String gate,
      String label,
      String status,
      String detail,
      Long durationMs,
      java.util.Map<String, Object> evidence) {
    return new GatewayCheck(gate, label, status, detail, durationMs, evidence);
  }

  private static Long elapsedMs(long startedAtNanos) {
    return TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedAtNanos);
  }

  private static String textValue(Object value) {
    return value == null ? null : String.valueOf(value);
  }

  private static java.util.Map<String, Object> evidence(Object... pairs) {
    var values = new java.util.LinkedHashMap<String, Object>();
    for (int index = 0; index + 1 < pairs.length; index += 2)
      values.put(String.valueOf(pairs[index]), pairs[index + 1]);
    return values;
  }

  private String workspaceSnapshot() {
    if (workspaceSnapshots == null || workspaceId == null || workspaceId.isBlank()) return null;
    try {
      return workspaceSnapshots.snapshot(workspaceId);
    } catch (RuntimeException ignored) {
      return null;
    }
  }

  private SecurityHookDecision evaluateHook(
      String toolName,
      String argsJson,
      ToolEffect effect,
      List<String> paths,
      SecurityHookRequest.Stage stage) {
    if (securityHooks == null || !securityHooks.enabled()) return null;
    return securityHooks.evaluate(new SecurityHookRequest(toolName, effect, argsJson, paths, stage));
  }

  private boolean hookDigestMatches(
      ToolApprovalDecision approval, SecurityHookDecision currentDecision) {
    String approved = approval.hookRuleSetSha256();
    String current = currentDecision == null ? null : currentDecision.ruleSetSha256();
    return approved != null && current != null && approved.equals(current);
  }

  private List<String> targetPathsOf(String argsJson, List<String> fallback) {
    if (json == null || argsJson == null || argsJson.isBlank()) return fallback;
    try {
      var root = json.readTree(argsJson);
      if (root == null || !root.isObject()) return fallback;
      var paths = new ArrayList<String>();
      if (root.path("path").isTextual()) paths.add(root.path("path").asText());
      if (root.path("paths").isArray()) {
        root.path("paths").forEach(item -> {
          if (item.isTextual()) paths.add(item.asText());
        });
      }
      return paths.isEmpty() ? fallback : List.copyOf(paths);
    } catch (JsonProcessingException ignored) {
      return fallback;
    }
  }

  /** 02 拒绝后：H1 与 03–07 显式 SKIP，绝不伪造已执行。 */
  private void skipGates(String toolName, List<GatewayCheck> checks, String... gates) {
    for (String gate : gates)
      addCheck(
          toolName,
          checks,
          gate(
              gate,
              gateLabel(gate),
              "SKIP",
              "上游安全门拒绝，本门未执行",
              evidence("skipReason", "UPSTREAM_DENIED")));
  }

  private static String gateLabel(String gate) {
    return switch (gate) {
      case "DECLARATIVE_SECURITY_HOOK" -> "声明式安全 Hook";
      case "ARGUMENT_SCHEMA" -> "参数 Schema 校验";
      case "WRITE_BYTE_LIMIT" -> "单次写入字节限额";
      case "CAS_VERSION_GUARD" -> "CAS 版本守卫";
      case "RISK_ASSESSMENT" -> "风险分级";
      case "DYNAMIC_APPROVAL" -> "Gate 5.5 动态审批";
      case "ATOMIC_WRITE_COMMIT" -> "原子落盘写入";
      default -> gate;
    };
  }

  private int contentBytes(String argsJson) {
    try {
      var node = json.readTree(argsJson == null ? "{}" : argsJson);
      var content = node.path("content");
      return content.isTextual() ? content.asText().getBytes(java.nio.charset.StandardCharsets.UTF_8).length : 0;
    } catch (JsonProcessingException invalid) {
      return 0;
    }
  }

  private String argValue(String argsJson, String name) {
    try {
      var node = json.readTree(argsJson == null ? "{}" : argsJson);
      return node.path(name).isTextual() ? node.path(name).asText() : null;
    } catch (JsonProcessingException invalid) {
      return null;
    }
  }

  private static String encodeVersion(String path, String sha) {
    if (path == null || sha == null || !sha.matches("[0-9a-fA-F]{64}")) return null;
    try {
      return ResourceVersion.encode(java.util.Map.of(path, sha.toLowerCase(java.util.Locale.ROOT)));
    } catch (RuntimeException invalid) {
      return null;
    }
  }

  private static String versionSha(String encoded) {
    if (encoded == null || encoded.isBlank()) return null;
    try {
      return ResourceVersion.decode(encoded).values().stream().findFirst().orElse(null);
    } catch (RuntimeException invalid) {
      return null;
    }
  }

  private RuntimeException recordFailure(
      ToolEffect effect, boolean actionStarted, RuntimeException error) {
    // 凭据在发送前被撤销属于「确定未发送」：不能包装成写入结果未知，否则真实错误码被吞掉。
    boolean credentialBlocked = false;
    Throwable cursor = error;
    for (int depth = 0; cursor != null && depth < 8; depth++, cursor = cursor.getCause()) {
      if (cursor
          .getClass()
          .getName()
          .equals("dev.workbench.privateagent.PrivateToolSecretService$CredentialVersionRevoked")) {
        credentialBlocked = true;
        break;
      }
      String message = cursor.getMessage();
      if (message != null
          && (message.contains("凭据版本") || message.contains("未发送") || message.contains("已撤销"))) {
        credentialBlocked = true;
        break;
      }
    }
    RuntimeException recorded =
        effect == ToolEffect.WRITE
                && actionStarted
                && !credentialBlocked
                && !(error instanceof UncertainToolEffectException)
            ? new UncertainToolEffectException(error)
            : error;
    failure.set(recorded);
    return recorded;
  }

  private String rejected(
      UUID callId,
      ToolKind kind,
      int toolVersion,
      ToolEffect effect,
      Instant started,
      long nanos,
      ToolResult.ErrorCode code,
      String safeMessage,
      String fingerprint,
      List<GatewayCheck> checks,
      boolean byCallId)
      throws JsonProcessingException {
    var error = new ToolResult.Error(code, safeMessage, true);
    String value =
        json.writeValueAsString(
            new ToolResult<>(
                2,
                callId,
                kind,
                toolVersion,
                ToolResult.Status.REJECTED,
                effect,
                started,
                Instant.now(),
                TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - nanos),
                null,
                error));
    runtime.event(EventType.TOOL_REJECTED, safeMessage);
    if (byCallId) runtime.toolRejected(callId, safeMessage);
    else runtime.toolRejected(safeMessage);
    recordTrace(callId, fingerprint, checks, value);
    return value;
  }

  private void recordTrace(
      UUID callId, String inputArgs, List<GatewayCheck> checks, String fullResult) {
    String rawArgs = inputArgs == null ? "{}" : inputArgs;
    var safeArgs =
        dev.workbench.framework.trace.JsonLeafMasker.maskAndTruncate(
            json, rawArgs, SensitiveDataMasker.DEFAULT_MAX_CHARS);
    var safeResult = SensitiveDataMasker.maskAndTruncate(fullResult);
    String fullMaskedArgs =
        dev.workbench.framework.trace.JsonLeafMasker.maskAndTruncate(json, rawArgs, 8 * 1024 * 1024)
            .text();
    String fullMaskedResult = SensitiveDataMasker.mask(fullResult == null ? "" : fullResult);
    // 05 依赖动作后的真实回执，物理上晚于 06/07 生成；落库前按权威门序重排，保证轨迹顺序不失真。
    var ordered = new java.util.ArrayList<>(checks);
    ordered.sort(java.util.Comparator.comparingInt(item -> canonicalOrder(item.gate())));
    runtime.toolTrace(
        callId,
        new ToolCallTrace(
            safeArgs.text(),
            ordered,
            safeResult.text(),
            safeArgs.truncated() || safeResult.truncated()),
        fullMaskedArgs,
        fullMaskedResult);
  }

  private static int canonicalOrder(String gate) {
    return switch (gate) {
      case "BUDGET_AND_LOOP" -> 0;
      case "CANCEL_STATE" -> 1;
      case "OWNERSHIP_AND_SCOPE" -> 2;
      case "TOOL_REGISTRY_GRANT" -> 3;
      case "PATH_WHITELIST" -> 4;
      case "DECLARATIVE_SECURITY_HOOK" -> 5;
      case "ARGUMENT_SCHEMA" -> 6;
      case "WRITE_BYTE_LIMIT" -> 7;
      case "CAS_VERSION_GUARD" -> 8;
      case "RISK_ASSESSMENT" -> 9;
      case "DYNAMIC_APPROVAL" -> 10;
      case "EDITED_ARGS_REVALIDATION" -> 11;
      case "ATOMIC_WRITE_COMMIT" -> 12;
      case "POST_WRITE_VERIFY" -> 13;
      default -> 14;
    };
  }
}
