package dev.workbench.tool;

import static org.junit.jupiter.api.Assertions.*;

import dev.workbench.app.WorkbenchApplication;
import dev.workbench.framework.trace.GlassboxModels;
import dev.workbench.persistence.entity.ToolApprovalRequestEntity;
import dev.workbench.persistence.repository.ToolApprovalRequestRepository;
import dev.workbench.store.GlassboxTraceStore;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

/**
 * B1：同一运行的复验结论必须按 {@code approvalId} 精确归属，绝不跨审批单串结果。
 *
 * <p>真实 H2 + 真实 {@link GlassboxTraceStore} 落库与读取；同一运行写入 A/B 两张改参审批单，
 * A 先复验 PASS、B 尚未复验，随后 B 执行期 DENY，断言 A 始终只看到自己的 PASS。
 */
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:approval_revalidation_join;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-approval-revalidation"
    })
class ToolApprovalRevalidationIntegrationTest {
  @Autowired ToolApprovalService service;
  @Autowired ToolApprovalRequestRepository approvals;
  @Autowired GlassboxTraceStore traces;

  @Test
  void revalidationStatusIsMatchedByApprovalIdOnly() {
    String runId = java.util.UUID.randomUUID().toString();
    String nodeA = java.util.UUID.randomUUID().toString();
    String nodeB = java.util.UUID.randomUUID().toString();
    String args = "{\"path\":\"demo.txt\",\"expectedSha256\":\"" + "a".repeat(64) + "\"}";
    String editedA = "{\"path\":\"demo.txt\",\"expectedSha256\":\"" + "a".repeat(64) + "\"}";
    String editedB = "{\"path\":\"other.txt\",\"expectedSha256\":\"" + "a".repeat(64) + "\"}";
    var rowA = approvedWithEdits("ap-A", runId, nodeA, args, editedA);
    var rowB = approvedWithEdits("ap-B", runId, nodeB, args, editedB);
    approvals.save(rowA);
    approvals.save(rowB);

    // A 已执行期复验 PASS；B 尚无轨迹。
    traces.recordToolTrace(
        runId,
        "call-A",
        new GlassboxModels.ToolCallTrace(
            "{}",
            List.of(
                new GlassboxModels.GatewayCheck(
                    "EDITED_ARGS_REVALIDATION",
                    "改参后二次 Gate 5 复验",
                    "PASS",
                    "通过",
                    null,
                    Map.of("approvalId", "ap-A"))),
            "{}",
            false));

    var first = service.list(runId);
    assertEquals("PASS", statusOf(first, "ap-A"));
    assertNull(statusOf(first, "ap-B"), "B 不得借用 A 的 PASS");

    // B 执行期 DENY：A 仍 PASS，B 变 DENY。
    traces.recordToolTrace(
        runId,
        "call-B",
        new GlassboxModels.ToolCallTrace(
            "{}",
            List.of(
                new GlassboxModels.GatewayCheck(
                    "EDITED_ARGS_REVALIDATION",
                    "改参后二次 Gate 5 复验",
                    "DENY",
                    "拒绝",
                    null,
                    Map.of("approvalId", "ap-B"))),
            "{}",
            false));

    var second = service.list(runId);
    assertEquals("PASS", statusOf(second, "ap-A"));
    assertEquals("DENY", statusOf(second, "ap-B"));
    assertEquals("PASS", service.find(runId, "ap-A").revalidationStatus());
    assertEquals("DENY", service.find(runId, "ap-B").revalidationStatus());
  }

  private static String statusOf(List<ToolApprovalService.ApprovalView> views, String id) {
    for (var view : views) {
      if (id.equals(view.id())) return view.revalidationStatus();
    }
    throw new AssertionError("缺少审批单：" + id);
  }

  private ToolApprovalRequestEntity approvedWithEdits(
      String id, String runId, String nodeId, String original, String edited) {
    var now = Instant.now();
    var row =
        new ToolApprovalRequestEntity(
            id,
            runId,
            nodeId,
            java.util.UUID.randomUUID().toString(),
            "WORKSPACE_WRITE",
            1,
            original,
            "HIGH",
            "写文件",
            now.toString(),
            now.plusSeconds(600).toString());
    row.decide(
        dev.workbench.framework.tool.ToolApprovalStatus.APPROVED_WITH_EDITED_ARGS,
        "APPROVE_WITH_EDITED_ARGS",
        edited,
        "改参",
        now.toString());
    return row;
  }
}
