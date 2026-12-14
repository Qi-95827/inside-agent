package dev.workbench.workspace;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.TestJpa;
import dev.workbench.agent.WorkspaceWriteProbe;
import dev.workbench.domain.EventType;
import dev.workbench.domain.ModelKind;
import dev.workbench.domain.ToolKind;
import dev.workbench.framework.agent.assembly.AgentAssemblySnapshot;
import dev.workbench.framework.agent.execution.AgentRuntime;
import dev.workbench.framework.trace.GlassboxModels;
import dev.workbench.framework.tool.ToolEffect;
import dev.workbench.framework.tool.ToolGateway;
import dev.workbench.framework.tool.ToolRiskLevel;
import dev.workbench.persistence.repository.WorkspaceDeclaredFileRepository;
import dev.workbench.persistence.repository.WorkspaceRepository;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ScriptUtils;

/**
 * B3 尾项生产链路回归：原子替换已成功、写后重读失败时，07 仍 PASS、08 诚实 NOT_RECORDED。
 *
 * <p>通过包级覆写 {@code readAfterAtomicMove} 精准注入重读故障，穿透真实
 * WorkspaceFileService → WorkspaceService.writeWithEvidence → WorkspaceWriteTool → ToolGateway。
 */
class WorkspaceWriteSampleFailureIntegrationTest {
  @TempDir Path temp;

  @Test
  void atomicReplaceSurvivesPostWriteReadFailureWithoutFabricatingVersion() throws Exception {
    Path repo = Files.createDirectory(temp.resolve("repo"));
    git(repo, "init", "-b", "main");
    git(repo, "config", "user.email", "test@example.invalid");
    git(repo, "config", "user.name", "Test");
    Files.writeString(repo.resolve("demo.txt"), "原始内容", StandardCharsets.UTF_8);
    git(repo, "add", "demo.txt");
    git(repo, "commit", "-m", "initial");

    var ds =
        new DriverManagerDataSource(
            "jdbc:h2:mem:" + UUID.randomUUID() + ";DB_CLOSE_DELAY=-1", "sa", "");
    try (var connection = ds.getConnection()) {
      ScriptUtils.executeSqlScript(connection, new ClassPathResource("schema.sql"));
    }
    var jpa = new TestJpa(ds);
    Path worktrees = temp.resolve("worktrees");
    var files =
        new FailingReadAfterMoveFileService(
            jpa.repository(WorkspaceDeclaredFileRepository.class), worktrees);
    var service =
        new WorkspaceService(jpa.repository(WorkspaceRepository.class), files, worktrees);
    var workspace = service.create(repo.toString(), "main");
    var before = service.read(workspace.id(), "demo.txt");

    var outcome =
        service.writeWithEvidence(workspace.id(), "demo.txt", before.sha256(), "第二次内容");
    assertEquals("第二次内容", Files.readString(Path.of(workspace.workspacePath(), "demo.txt")));
    assertNull(outcome.file(), "落盘已发生，但写后重读失败时不得返回虚构正文");
    assertNull(outcome.afterSha256(), "不得拿入参 content 虚构写后摘要");
    assertFalse(outcome.postWriteSampled());
    assertFalse(outcome.matchesWrittenContent());
    assertNotNull(outcome.postWriteSampleError());

    String expected = sha256("第二次内容");
    var spec = WorkspaceWriteProbe.specification(service, workspace.id(), "demo.txt");
    var arguments =
        Map.of("expectedSha256", expected, "content", "第三次内容");
    var json = new ObjectMapper().findAndRegisterModules();
    var runtime = new RecordingRuntime();
    var gateway = new ToolGateway(json, runtime, new java.util.concurrent.atomic.AtomicReference<>());

    String output =
        gateway.execute(
            ToolKind.WORKSPACE_WRITE,
            "write_authorized_file",
            1,
            "fp",
            json.writeValueAsString(arguments),
            ToolEffect.WRITE,
            "开始",
            value -> "摘要",
            () -> {},
            () -> {},
            value -> spec.resourceVersion() == null ? null : spec.resourceVersion().apply(arguments, value),
            null,
            null,
            List.of("demo.txt"),
            () -> {
              try {
                return spec.action().execute(arguments, () -> {});
              } catch (RuntimeException failure) {
                throw failure;
              } catch (Exception failure) {
                throw new IllegalStateException(failure);
              }
            },
            ToolRiskLevel.LOW,
            "",
            value -> receiptFacts((dev.workbench.agent.WorkspaceWriteTool.WriteReceipt) value));

    assertEquals("第三次内容", Files.readString(Path.of(workspace.workspacePath(), "demo.txt")));
    assertEquals("SUCCEEDED", json.readTree(output).path("status").asText());
    assertNull(runtime.observedVersion, "写后重读失败绝不能虚构 resourceVersion");

    var commit = check(runtime, "ATOMIC_WRITE_COMMIT");
    assertEquals("PASS", commit.status(), "原子替换已真实发生，07 必须 PASS");
    assertEquals(true, commit.evidence().get("atomicReplace"));
    assertEquals(sha256("第二次内容"), commit.evidence().get("beforeSha256"));
    assertNull(commit.evidence().get("afterResourceVersion"));
    assertNull(commit.evidence().get("afterSha256"));

    var postWrite = check(runtime, "POST_WRITE_VERIFY");
    assertEquals("NOT_RECORDED", postWrite.status());
    assertNull(postWrite.evidence().get("afterSha256"));
    assertEquals(false, postWrite.evidence().get("postWriteSampled"));
    assertNotNull(postWrite.evidence().get("sampleError"));
  }

  /** 精准故障注入：原子移动成功后，同次重读必然失败。 */
  private static final class FailingReadAfterMoveFileService extends WorkspaceFileService {
    private FailingReadAfterMoveFileService(
        WorkspaceDeclaredFileRepository declaredFileRows, Path workspaceRoot) {
      super(declaredFileRows, workspaceRoot);
    }

    @Override
    WorkspaceService.FileContent readAfterAtomicMove(
        WorkspaceService.Workspace workspace, String relative) {
      throw new IllegalStateException("注入：原子替换后重读失败");
    }
  }

  private static Map<String, Object> receiptFacts(
      dev.workbench.agent.WorkspaceWriteTool.WriteReceipt receipt) {
    var facts = new LinkedHashMap<String, Object>();
    facts.put("targetPath", receipt.targetPath());
    facts.put("beforeSha256", receipt.beforeSha256());
    facts.put("afterSha256", receipt.afterSha256());
    facts.put("atomicReplace", receipt.atomicReplace());
    facts.put("postWriteSampled", receipt.postWriteSampled());
    facts.put("matchesWrittenContent", receipt.matchesWrittenContent());
    facts.put("expectedWrittenSha256", receipt.expectedWrittenSha256());
    facts.put("postWriteSampleError", receipt.postWriteSampleError());
    return facts;
  }

  private static GlassboxModels.GatewayCheck check(RecordingRuntime runtime, String gate) {
    return runtime.trace.gatewayChecks().stream()
        .filter(item -> gate.equals(item.gate()))
        .findFirst()
        .orElseThrow(() -> new AssertionError("缺少门 " + gate + "：" + runtime.trace.gatewayChecks()));
  }

  private static String sha256(String text) throws Exception {
    return java.util.HexFormat.of()
        .formatHex(
            java.security.MessageDigest.getInstance("SHA-256")
                .digest(text.getBytes(StandardCharsets.UTF_8)));
  }

  private static final class RecordingRuntime implements AgentRuntime {
    private GlassboxModels.ToolCallTrace trace;
    private String observedVersion;

    @Override
    public dev.workbench.framework.trace.ModelHandle beforeModel(ModelKind modelName) { return dev.workbench.framework.trace.ModelHandle.UNBOUND; }

    @Override
    public void modelResult(Integer inputTokens, Integer outputTokens) {}

    @Override
    public void assemblyResolved(AgentAssemblySnapshot.Components components) {}

    @Override
    public UUID beforeTool(ToolKind tool, int version, String fingerprint) {
      return UUID.randomUUID();
    }

    @Override
    public void check() {}

    @Override
    public void event(EventType type, String message) {}

    @Override
    public void toolResult(String result) {}

    @Override
    public void toolResult(String result, String resourceVersion) {
      this.observedVersion = resourceVersion;
    }

    @Override
    public void toolRejected(String safeMessage) {}

    @Override
    public void toolTrace(UUID callId, GlassboxModels.ToolCallTrace trace) {
      this.trace = trace;
    }
  }

  private void git(Path dir, String... args) throws Exception {
    var command = new java.util.ArrayList<String>();
    command.add("git");
    command.add("-C");
    command.add(dir.toString());
    command.addAll(java.util.List.of(args));
    Process process = new ProcessBuilder(command).redirectErrorStream(true).start();
    String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
    assertEquals(0, process.waitFor(), output);
  }
}
