package dev.workbench.lesson;

import java.util.List;
import java.util.Map;

/** A2 首课与教学启动 API 契约（02 §1–2）。 */
public final class LessonDtos {
  private LessonDtos() {}

  public record StarterFileView(String path, String content, String sha256) {}

  public record LimitsView(int maxRounds, int maxTools, int maxSeconds, Long maxCostMicros) {}

  public record LessonTemplateView(
      String templateId,
      String version,
      String title,
      String summary,
      String goal,
      StarterFileView starterFile,
      boolean writeEnabled,
      List<String> readPaths,
      List<String> writePaths,
      Map<String, List<String>> roleScopes,
      LimitsView defaultLimits,
      String templateDigest) {}

  public record PreviewRequest(
      String templateId,
      String connectionId,
      String locale,
      Integer maxRounds,
      Integer maxTools,
      Integer maxSeconds,
      Long maxCostMicros) {}

  public record PreviewStageView(String id, String label, String mode, String note) {}

  public record CostEstimateView(
      boolean known,
      String currency,
      Long upperBoundMicros,
      Double inputPricePer1m,
      Double outputPricePer1m,
      String summary) {}

  public record PreviewResponse(
      String previewToken,
      String expiresAt,
      String templateDigest,
      String templateId,
      String templateVersion,
      String goal,
      StarterFileView starterFile,
      List<String> readPaths,
      List<String> writePaths,
      boolean writeEnabled,
      String isolationSummary,
      String connectionId,
      String connectionDisplayName,
      String providerType,
      String providerLabel,
      String modelName,
      String endpointCategory,
      List<PreviewStageView> stages,
      boolean multiTurnPossible,
      List<String> outboundContentCategories,
      CostEstimateView costRangeOrUnknown,
      LimitsView limits,
      String retentionPolicy) {}

  public record LaunchRequest(String previewToken) {}

  public record LaunchView(
      String launchId,
      String templateId,
      String status,
      String runId,
      String workspaceId,
      int version,
      String failureCode,
      List<String> allowedActions,
      String createdAt,
      String updatedAt) {}

  public static final class LessonException extends RuntimeException {
    private final int httpStatus;
    private final String errorCode;

    public LessonException(int httpStatus, String errorCode, String message) {
      super(message);
      this.httpStatus = httpStatus;
      this.errorCode = errorCode;
    }

    public int httpStatus() {
      return httpStatus;
    }

    public String errorCode() {
      return errorCode;
    }
  }
}
