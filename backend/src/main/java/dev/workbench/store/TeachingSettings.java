package dev.workbench.store;

import java.util.Arrays;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** InsideAgent 2.2 教学对照开关：只读入口默认关闭，来源采集独立默认关闭；回退不依赖新表。 */
@Component
public class TeachingSettings {
  private volatile boolean enabled;
  private volatile boolean captureOrigins;
  private final Set<String> blindTemplateIds;

  @Autowired
  public TeachingSettings(
      @Value("${teaching.enabled:false}") boolean enabled,
      @Value("${teaching.capture-origins:false}") boolean captureOrigins,
      @Value("${teaching.blind-template-ids:activities-v1}") String blindTemplateIds) {
    this.enabled = enabled;
    this.captureOrigins = captureOrigins;
    this.blindTemplateIds = parseIds(blindTemplateIds);
  }

  public static TeachingSettings defaults() {
    return new TeachingSettings(false, false, "activities-v1");
  }

  private static Set<String> parseIds(String raw) {
    if (raw == null || raw.isBlank()) return Set.of();
    return Arrays.stream(raw.split(","))
        .map(String::strip)
        .filter(value -> !value.isEmpty())
        .collect(Collectors.toUnmodifiableSet());
  }

  public boolean isEnabled() {
    return enabled;
  }

  public void setEnabled(boolean enabled) {
    this.enabled = enabled;
  }

  public boolean isCaptureOrigins() {
    return captureOrigins;
  }

  public void setCaptureOrigins(boolean captureOrigins) {
    this.captureOrigins = captureOrigins;
  }

  /**
   * 只有显式配置为迁移首轮的课程来源且确实持有启动记录时才强制独立作答。课程标识只影响呈现宽严，
   * 绝不参与事实、对照、排序或判分。
   */
  public boolean isBlindFirstFor(String lessonTemplateId, String lessonLaunchId) {
    return lessonTemplateId != null
        && lessonLaunchId != null
        && !lessonLaunchId.isBlank()
        && blindTemplateIds.contains(lessonTemplateId);
  }
}
