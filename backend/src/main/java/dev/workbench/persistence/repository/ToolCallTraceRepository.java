package dev.workbench.persistence.repository;

import dev.workbench.persistence.entity.ToolCallTraceEntity;
import java.util.Collection;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface ToolCallTraceRepository extends JpaRepository<ToolCallTraceEntity, String> {
  List<ToolCallTraceEntity> findByRunId(String runId);

  /**
   * 教学对照首屏只取网关检查列，不把输入入参或完整结果正文读进内存；其余列由详情按需迟到。
   */
  @Query(
      """
      select t.toolCallId as toolCallId, t.gatewayChecksJson as gatewayChecksJson
      from ToolCallTraceEntity t
      where t.runId = :runId
      order by t.toolCallId asc
      """)
  List<GatewayChecksRow> findGatewayChecksByRunId(@Param("runId") String runId);

  interface GatewayChecksRow {
    String getToolCallId();

    String getGatewayChecksJson();
  }

  /** 单节点下推：只取指定运行内、指定工具调用 ID 的轨迹。 */
  List<ToolCallTraceEntity> findByRunIdAndToolCallIdIn(
      String runId, Collection<String> toolCallIds);

  List<ToolCallTraceEntity> findByRunIdAndRequestRef(String runId, String requestRef);

  List<ToolCallTraceEntity> findByRunIdAndModelCallIdAndRequestRef(
      String runId, String modelCallId, String requestRef);
}
