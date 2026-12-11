package dev.workbench.observability;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

/**
 * 类 Grafana 运行监控看板的只读聚合结果。
 *
 * <p>所有字段均为明确类型，空值用可空包装类型表达；比例字段由服务端统一计算，前端不得自行猜测分母。
 */
public record MonitoringDashboard(
    String range,
    Instant generatedAt,
    Summary summary,
    List<TimeSeriesPoint> timeSeries,
    Distributions distributions,
    Rankings rankings,
    String selectedTaskId,
    String selectedTaskGoal,
    List<TaskOption> taskOptions) {

  /** 当前账号可读任务的筛选选项；按最近活跃排序，不包含任何敏感正文。 */
  public record TaskOption(String taskId, String goal, String latestStatus, long runCount) {}

  /** 顶部 KPI 概览。 */
  public record Summary(
      long totalRuns,
      long completedRuns,
      long deliveredRuns,
      long failedRuns,
      long blockedRuns,
      long anomalyRunCount,
      double successRate,
      Long avgRunDurationMs,
      Long p95RunDurationMs,
      long totalModelCalls,
      long totalInputTokens,
      long totalOutputTokens,
      BigDecimal estimatedCost,
      long totalToolCalls,
      long toolDenyCount,
      double toolDenyRate) {}

  /** 按小时或按天分桶的时序点；无样本均值与无 Token 观测均保持为空，绝不补 0。 */
  public record TimeSeriesPoint(
      String bucketLabel,
      String bucketStart,
      long runCount,
      long successCount,
      long failedCount,
      Long avgDurationMs,
      Long totalTokens) {}

  /** 圆盘 / Donut 图数据。 */
  public record Distributions(
      List<TaskStatusSlice> taskStatusBreakdown,
      List<ModelSlice> modelBreakdown,
      List<ToolSlice> toolBreakdown,
      List<GatewayDenySlice> gatewayDenyBreakdown) {}

  public record TaskStatusSlice(String status, long count, double percent) {}

  public record ModelSlice(
      String model, long calls, long totalTokens, Long avgLatencyMs, long failedCalls) {}

  public record ToolSlice(
      String tool, long calls, long passedCalls, long failedCalls, Long avgDurationMs) {}

  /** 高频拦截安检门；附带首个样本的运行与节点，便于一键跳转排查。 */
  public record GatewayDenySlice(
      String gate, String label, long count, String runId, String nodeId) {}

  /** 细粒度明细与 Top 排行。 */
  public record Rankings(
      List<RecentRun> recentRuns,
      List<SlowNode> slowestNodes,
      List<HighTokenRun> highTokenRuns,
      List<RecentRun> anomalyRuns) {

    /** 旧三参调用保持源码兼容；未提供全窗异常时按空列表处理，由调用方显式补全。 */
    public Rankings(
        List<RecentRun> recentRuns,
        List<SlowNode> slowestNodes,
        List<HighTokenRun> highTokenRuns) {
      this(recentRuns, slowestNodes, highTokenRuns, List.of());
    }
  }

  /** 明细行带上任务标识，供「聚焦此任务」直接收敛到单任务视图。 */
  public record RecentRun(
      String runId,
      String taskId,
      String taskTitle,
      String taskStatus,
      String runStatus,
      String stopCause,
      String model,
      int nodeCount,
      Long durationMs,
      long inputTokens,
      long outputTokens,
      long toolCalls,
      long toolDenies,
      boolean hasAnomaly,
      String createdAt) {}

  public record SlowNode(
      String runId,
      String nodeId,
      String nodeLabel,
      String role,
      String model,
      Long durationMs) {}

  public record HighTokenRun(
      String runId,
      String taskTitle,
      String model,
      long totalTokens,
      long inputTokens,
      long outputTokens) {}
}
