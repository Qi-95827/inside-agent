package dev.workbench.lesson;

import dev.workbench.domain.TaskEntryKind;
import dev.workbench.framework.prompt.PromptResourceLoader;
import dev.workbench.framework.trace.Utf8CodepointChunker;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.stereotype.Component;

/**
 * InsideAgent 2.0 教学课目录（唯一模板真源，严格对齐《首课与验收场景》§1.2 与 §3）。
 *
 * <p>仅内置模板初始单文件、教学目标、只读/可写权限上限与默认保守限额；
 * 绝不含模型答案、录制轨迹或脚本步数预设。
 */
@Component
public class LessonTemplateCatalog {

  public static final String SHIPPING_V1_ID = "shipping-v1";
  public static final String ACTIVITIES_V1_ID = "activities-v1";

  public static final String SHIPPING_STARTER =
      "// Empty cart: 0 yuan. Non-empty cart: 8 yuan.\n"
          + "function shipping(items) {\n"
          + "  return 8;\n"
          + "}\n"
          + "module.exports = { shipping };\n";

  public static final String ACTIVITIES_STARTER =
      "[\n"
          + "  {\"name\":\"晨读\",\"enabled\":true},\n"
          + "  {\"name\":\"夜跑\",\"enabled\":false},\n"
          + "  {\"name\":\"观星\",\"enabled\":true}\n"
          + "]\n";

  public record LimitsSnapshot(
      int maxRounds, int maxTools, int maxSeconds, Long maxCostMicros) {}

  public record StarterFile(String path, String content, String sha256) {}

  public record TemplateSpec(
      String templateId,
      String version,
      String titleZh,
      String titleEn,
      String summaryZh,
      String summaryEn,
      String goalZh,
      String goalEn,
      StarterFile starterFile,
      boolean writeEnabled,
      List<String> readPaths,
      List<String> writePaths,
      String workflowTemplateId,
      TaskEntryKind entryKind,
      Map<String, List<String>> roleScopes,
      LimitsSnapshot defaultLimits,
      String templateDigest) {

    public String title(String locale) {
      return PromptResourceLoader.isEnglish(locale) ? titleEn : titleZh;
    }

    public String summary(String locale) {
      return PromptResourceLoader.isEnglish(locale) ? summaryEn : summaryZh;
    }

    public String goal(String locale) {
      return PromptResourceLoader.isEnglish(locale) ? goalEn : goalZh;
    }

    public String fileNameOnly() {
      return starterFile.path();
    }
  }

  private final Map<String, TemplateSpec> templates;

  public LessonTemplateCatalog() {
    var shipping =
        buildSpec(
            SHIPPING_V1_ID,
            "1",
            "第一课 · 让空购物车免运费",
            "Lesson 1 · Free Shipping for Empty Cart",
            "从真实请求、读取回执到跨轮装配与写前检查，辨别谁请求了文件、谁真正读了文件。",
            "Trace real tool requests, read receipts, cross-turn assembly, and pre-write checks.",
            "让空购物车免运费：当 items 为空数组时 shipping(items) 返回 0，非空仍返回 8，保留函数签名与 CommonJS 导出，仅修改授权文件 shipping.js。",
            "Make empty cart free shipping: return 0 when items is empty and 8 otherwise, preserve shipping(items) and CommonJS export, edit only shipping.js.",
            "shipping.js",
            SHIPPING_STARTER,
            true,
            List.of("shipping.js"),
            List.of("shipping.js"),
            "workspace-change",
            TaskEntryKind.CODE,
            Map.of(
                "ANALYST", List.of("read", "search"),
                "IMPLEMENTER", List.of("read", "search", "write"),
                "REVIEWER", List.of("readonly")),
            new LimitsSnapshot(10, 16, 180, null));

    var activities =
        buildSpec(
            ACTIVITIES_V1_ID,
            "1",
            "迁移练习 · 活动记录只读定位",
            "Transfer · Read-only Activities Inspection",
            "在只读小仓下自行定位请求与读取主体，辨别工具回执、后续输入与最终回答的边界。",
            "Locate tool requests and readers in a read-only workspace and distinguish receipts from answers.",
            "读取授权文件 activities.json，仅列出 enabled 为 true 的活动名称，不要修改任何文件。",
            "Read authorized file activities.json and list only enabled=true activity names without modifying any file.",
            "activities.json",
            ACTIVITIES_STARTER,
            false,
            List.of("activities.json"),
            List.of(),
            "workspace-analysis",
            TaskEntryKind.TEST,
            Map.of(
                "ANALYST", List.of("read", "search"),
                "REVIEWER", List.of("readonly")),
            new LimitsSnapshot(4, 4, 120, null));

    this.templates = Map.of(shipping.templateId(), shipping, activities.templateId(), activities);
  }

  private static TemplateSpec buildSpec(
      String templateId,
      String version,
      String titleZh,
      String titleEn,
      String summaryZh,
      String summaryEn,
      String goalZh,
      String goalEn,
      String filePath,
      String starterContent,
      boolean writeEnabled,
      List<String> readPaths,
      List<String> writePaths,
      String workflowTemplateId,
      TaskEntryKind entryKind,
      Map<String, List<String>> roleScopes,
      LimitsSnapshot defaultLimits) {
    String fileSha = Utf8CodepointChunker.sha256Utf8(starterContent);
    String digestSource =
        String.join(
            "|",
            templateId,
            version,
            filePath,
            fileSha,
            Boolean.toString(writeEnabled),
            String.join(",", readPaths),
            String.join(",", writePaths),
            workflowTemplateId,
            Integer.toString(defaultLimits.maxRounds()),
            Integer.toString(defaultLimits.maxTools()),
            Integer.toString(defaultLimits.maxSeconds()));
    String templateDigest = Utf8CodepointChunker.sha256Utf8(digestSource);
    return new TemplateSpec(
        templateId,
        version,
        titleZh,
        titleEn,
        summaryZh,
        summaryEn,
        goalZh,
        goalEn,
        new StarterFile(filePath, starterContent, fileSha),
        writeEnabled,
        List.copyOf(readPaths),
        List.copyOf(writePaths),
        workflowTemplateId,
        entryKind,
        roleScopes,
        defaultLimits,
        templateDigest);
  }

  public List<TemplateSpec> all() {
    return List.of(templates.get(SHIPPING_V1_ID), templates.get(ACTIVITIES_V1_ID));
  }

  public Optional<TemplateSpec> find(String templateId) {
    if (templateId == null || templateId.isBlank()) return Optional.empty();
    return Optional.ofNullable(templates.get(templateId.strip()));
  }

  /** 按模板默认值只允许收窄、绝不放宽计算有效限额；企图放大时抛出 422。 */
  public LimitsSnapshot resolveNarrowedLimits(
      TemplateSpec spec,
      Integer requestedMaxRounds,
      Integer requestedMaxTools,
      Integer requestedMaxSeconds,
      Long requestedMaxCostMicros) {
    int rounds =
        narrowInt(
            "maxRounds", requestedMaxRounds, spec.defaultLimits().maxRounds(), 1);
    int tools =
        narrowInt("maxTools", requestedMaxTools, spec.defaultLimits().maxTools(), 1);
    int seconds =
        narrowInt(
            "maxSeconds", requestedMaxSeconds, spec.defaultLimits().maxSeconds(), 15);
    Long costMicros = requestedMaxCostMicros;
    if (costMicros != null && costMicros <= 0) {
      throw new LessonDtos.LessonException(
          422, "INVALID_LESSON_LIMIT", "费用上限必须为正整数（微美元/微元）。");
    }
    return new LimitsSnapshot(rounds, tools, seconds, costMicros);
  }

  private static int narrowInt(String field, Integer requested, int cap, int min) {
    if (requested == null) return cap;
    if (requested < min) {
      throw new LessonDtos.LessonException(
          422, "INVALID_LESSON_LIMIT", field + " 不能小于 " + min + "。");
    }
    if (requested > cap) {
      throw new LessonDtos.LessonException(
          422, "INVALID_LESSON_LIMIT", field + " 只允许收窄，不能超过模板上限 " + cap + "。");
    }
    return requested;
  }
}
