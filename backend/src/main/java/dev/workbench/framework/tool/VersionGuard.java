package dev.workbench.framework.tool;

/**
 * 写前版本比较共享纯函数（05 §2 E01）：
 * 由生产文件写入守卫（{@code WorkspaceFileService}）与 B2 纯内存 Dry-Run 实验共同调用，
 * 保证判定逻辑唯一真相源，零 I/O、零副作用。
 */
public final class VersionGuard {
  private VersionGuard() {}

  public enum VersionCompareMode {
    STRICT_MATCH,
    ALLOW_NULL_EXPECTED
  }

  public record VersionCompareResult(
      boolean matched, String decision, String stopAt, String reasonKey) {}

  public static VersionCompareResult compareVersion(
      String expected, String observed, VersionCompareMode mode) {
    if (observed == null || observed.isBlank()) {
      return new VersionCompareResult(false, "CONFLICT", "VERSION_CHECK", "observedMissing");
    }
    if (expected == null || expected.isBlank()) {
      if (mode == VersionCompareMode.ALLOW_NULL_EXPECTED) {
        return new VersionCompareResult(true, "MATCH", null, "noExpectedConstraint");
      }
      return new VersionCompareResult(false, "CONFLICT", "VERSION_CHECK", "expectedMissing");
    }
    if (expected.equals(observed)) {
      return new VersionCompareResult(true, "MATCH", null, "versionMatched");
    }
    return new VersionCompareResult(false, "CONFLICT", "VERSION_CHECK", "expectedDiffers");
  }
}
