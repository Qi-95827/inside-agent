package dev.workbench.evaluation;

import dev.workbench.audit.AuditService;
import dev.workbench.domain.RunStatus;
import dev.workbench.orchestration.CreateTaskRequest;
import dev.workbench.orchestration.RunService;
import dev.workbench.store.RunCompletionWaiter;
import dev.workbench.store.RunStateStore;
import dev.workbench.workspace.WorkspaceService;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;
import dev.workbench.domain.CaseStatus;

/** 运行固定种子集；实际模型和工具仍由现有 AgentScope 链路调用。 */
@Service
public class EvaluationService {
  private static final Logger log = LoggerFactory.getLogger(EvaluationService.class);
  private final EvaluationRepository evaluations;
  private final RunService runs;
  private final RunStateStore records;
  private final SeedCaseEvaluator evaluator;
  private final WorkspaceService workspaces;
  private final EvaluationSuiteService suites;
  private final com.fasterxml.jackson.databind.ObjectMapper json;
  private final AuditService audit;
  private final ExecutorService executor;
  private final RunCompletionWaiter completionWaiter;
  private final AtomicBoolean active = new AtomicBoolean();
  private String activeBatch;
  private String currentRun;
  private boolean cancellationRequested;

  public EvaluationService(
      EvaluationRepository evaluations,
      RunService runs,
      RunStateStore records,
      SeedCaseEvaluator evaluator,
      WorkspaceService workspaces,
      EvaluationSuiteService suites,
      com.fasterxml.jackson.databind.ObjectMapper json,
      AuditService audit,
      @org.springframework.beans.factory.annotation.Qualifier("evaluationExecutor")
          ExecutorService executor,
      RunCompletionWaiter completionWaiter) {
    this.evaluations = evaluations;
    this.runs = runs;
    this.records = records;
    this.evaluator = evaluator;
    this.workspaces = workspaces;
    this.suites = suites;
    this.json = json;
    this.audit = audit;
    this.executor = executor;
    this.completionWaiter = completionWaiter;
  }

  @PostConstruct
  void initialize() {
    evaluations.interruptActive();
  }

  @PreDestroy
  void shutdown() {
    // 共享 evaluationExecutor 由 AsyncConfiguration 统一托管停机；此处不得互相 shutdownNow。
  }

  /** 只接受固定样本，避免通过评测接口触发真实模型和代码写入。 */
  public String start() {
    return start(SeedSuite.Variant.LOCAL_AGENT_V2);
  }

  public String start(SeedSuite.Variant suite) {
    return start(
        new EvaluationConfig(suite.name(), null, null, null, null, AuditService.LOCAL_ACTOR));
  }

  /** 指定套件版本与预算上限；预算只能收紧样本默认值。 */
  public synchronized String start(EvaluationConfig config) {
    java.util.Objects.requireNonNull(config);
    SeedSuite.Variant suite;
    try {
      suite = SeedSuite.Variant.valueOf(config.suite());
    } catch (RuntimeException e) {
      throw new IllegalArgumentException("未知评测套件。");
    }
    var version = suites.resolve(suite, config.version());
    if (!active.compareAndSet(false, true)) throw new IllegalStateException("已有评测正在运行。");
    String id = dev.workbench.domain.WorkbenchIds.newId();
    boolean created = false;
    try {
      String configJson;
      try {
        configJson = json.writeValueAsString(config);
      } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
        throw new IllegalStateException("评测配置无法保存。", e);
      }
      evaluations.create(
          id,
          suite,
          version.version(),
          version.definitionJson(),
          version.definitionSha256(),
          configJson,
          config.requestedBy() == null ? AuditService.LOCAL_ACTOR : config.requestedBy());
      created = true;
      activeBatch = id;
      cancellationRequested = false;
      Authentication capturedAuth =
          SecurityContextHolder.getContext() == null
              ? null
              : SecurityContextHolder.getContext().getAuthentication();
      executor.submit(
          () -> {
            var previousContext = SecurityContextHolder.getContext();
            var asyncContext = SecurityContextHolder.createEmptyContext();
            if (capturedAuth != null) asyncContext.setAuthentication(capturedAuth);
            SecurityContextHolder.setContext(asyncContext);
            try {
              execute(id, suite, config);
            } finally {
              if (previousContext != null) SecurityContextHolder.setContext(previousContext);
              else SecurityContextHolder.clearContext();
            }
          });
      audit.record(
          "EVALUATION_START",
          "EVALUATION_BATCH",
          id,
          "RUNNING",
          suite.name() + " v" + version.version());
      return id;
    } catch (RuntimeException e) {
      if (created) evaluations.finishBatch(id, EvaluationStatus.FAILED);
      activeBatch = null;
      active.set(false);
      throw e;
    }
  }

  /** 停止调度后续样本，并向当前运行传播协作式取消。 */
  public synchronized void cancel(String id) {
    if (!id.equals(activeBatch) || cancellationRequested)
      throw new IllegalStateException("评测不存在、已经结束或正在取消。");
    evaluations.requestCancel(id);
    cancellationRequested = true;
    if (currentRun != null) {
      try {
        runs.cancel(currentRun);
      } catch (IllegalStateException ignored) {
        // 运行可能在发送取消的瞬间已结束，后续按实际终态判断。
      }
    }
    audit.record("EVALUATION_CANCEL", "EVALUATION_BATCH", id, "CANCELLING", "用户请求取消评测");
  }

  private void execute(String batchId, SeedSuite.Variant suite, EvaluationConfig config) {
    EvaluationStatus finalStatus = EvaluationStatus.COMPLETED;
    try {
      for (SeedCase sample : suite.cases()) {
        String runId;
        synchronized (this) {
          if (cancellationRequested) break;
          evaluations.startCase(batchId, sample);
          runId = runs.createForEvaluationSeed(request(sample, batchId, config));
          evaluations.attachRun(batchId, sample, runId);
          currentRun = runId;
        }
        RunStatus status = waitForRun(runId);
        synchronized (this) {
          currentRun = null;
        }
        if (status == RunStatus.CANCELLED) {
          evaluations.finishCase(batchId, sample, CaseStatus.CANCELLED, "关联运行已响应取消。");
          continue;
        }
        var checksForCase = evaluator.evaluate(sample, runId, status);
        evaluations.finishCaseWithChecks(batchId, sample, checksForCase);
      }
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      finalStatus = EvaluationStatus.INTERRUPTED;
    } catch (Exception e) {
      log.error("Evaluation batch {} failed", batchId, e);
      finalStatus = EvaluationStatus.FAILED;
    } finally {
      synchronized (this) {
        if (finalStatus == EvaluationStatus.COMPLETED && cancellationRequested)
          finalStatus = EvaluationStatus.CANCELLED;
        try {
          evaluations.finishBatch(batchId, finalStatus);
        } finally {
          activeBatch = null;
          currentRun = null;
          active.set(false);
        }
      }
    }
  }

  /**
   * 固定样本请求；工作区样本使用独立临时仓库，不触碰用户工作区或默认数据目录。
   *
   * <p>临时仓库保留在系统临时目录，便于复核；批量评测不自动清理。
   */
  private CreateTaskRequest request(SeedCase sample, String batchId, EvaluationConfig config) {
    var fixture = createFixture(sample, batchId);
    String workspaceId = fixture == null ? null : fixture.id();
    List<String> files = fixture == null ? null : List.of(sample.workspaceFixtureFile());
    int rounds =
        config.maxRounds() == null ? sample.maxRounds() : Math.min(sample.maxRounds(), config.maxRounds());
    int tools =
        config.maxTools() == null ? sample.maxTools() : Math.min(sample.maxTools(), config.maxTools());
    int seconds =
        config.maxSeconds() == null ? SeedSuite.MAX_SECONDS : config.maxSeconds();
    return CreateTaskRequest.builder()
        .goal("评测：" + sample.title())
        .scenario(sample.scenario())
        .limits(rounds, tools, seconds)
        .modelMode("mock")
        .workspace(workspaceId, null)
        .writeEnabled(sample.writeCase())
        .bugId(sample.bugId())
        .memoryEnabled(false)
        .constraints(List.of())
        .acceptanceCriteria(List.of())
        .maxIdenticalTools(sample.maxIdenticalTools())
        .entryKind(sample.entryKind())
        .fileScopes(files)
        .workflowTemplate(sample.workflowTemplate())
        .reviewPlan(false)
        .build();
  }

  private WorkspaceService.Workspace createFixture(SeedCase sample, String batchId) {
    String file = sample.workspaceFixtureFile();
    if (file == null) return null;
    try {
      Path repo = Files.createTempDirectory("agent-eval-" + batchId.substring(0, 8) + "-");
      git(repo, "init", "-b", "main");
      git(repo, "config", "user.email", "eval@example.invalid");
      git(repo, "config", "user.name", "Evaluation");
      Files.writeString(
          repo.resolve(file),
          sample.bugCase() ? "def add(a,b):\n    return a-b\n" : "评测授权文件内容",
          StandardCharsets.UTF_8);
      git(repo, "add", ".");
      git(repo, "commit", "-m", "fixture");
      return workspaces.create(repo.toString(), "main");
    } catch (Exception e) {
      throw new IllegalStateException("评测工作区创建失败。", e);
    }
  }

  private static void git(Path dir, String... args) throws Exception {
    var command = new java.util.ArrayList<String>();
    command.add("git");
    command.add("-C");
    command.add(dir.toString());
    command.addAll(List.of(args));
    Process process = new ProcessBuilder(command).redirectErrorStream(true).start();
    String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
    if (process.waitFor() != 0) throw new IllegalStateException("评测临时仓库 Git 操作失败：" + output);
  }

  private RunStatus waitForRun(String runId) throws InterruptedException {
    long deadline = System.nanoTime() + java.util.concurrent.TimeUnit.MINUTES.toNanos(5);
    var future = completionWaiter.register(runId);
    try {
      RunStatus status = records.runSnapshot(runId).status();
      if (!status.canCancel()) return status;
      long remaining = deadline - System.nanoTime();
      if (remaining > 0) {
        completionWaiter.await(
            future, java.util.concurrent.TimeUnit.NANOSECONDS.toMillis(remaining));
        status = records.runSnapshot(runId).status();
        if (!status.canCancel()) return status;
      }
      try {
        runs.cancel(runId);
      } catch (IllegalStateException ignored) {
        /* 可能恰好已经终止。 */
      }
      throw new IllegalStateException("评测等待运行超过五分钟，已请求取消。");
    } finally {
      completionWaiter.remove(runId, future);
    }
  }
}
