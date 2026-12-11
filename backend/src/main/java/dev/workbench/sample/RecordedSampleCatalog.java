package dev.workbench.sample;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.stereotype.Service;

/**
 * 0-Key 可追溯只读录制标本目录。
 *
 * <p>标本来自 `backend/src/main/resources/samples/` 下的脱敏 JSON，只读取 classpath 静态资源：
 * 不写数据库、不创建任务、不发起任何模型或工具外呼。每份标本必须携带 `provenance`（录制时间、
 * 应用提交、采集方式、已启用能力），并诚实声明当前内核尚未交付的 M4 字段为 {@code null} / {@code NOT_ENABLED}。
 *
 * <p>本包只依赖 Jackson 与 {@code dev.workbench.domain}，不依赖 JPA、持久化仓储或执行内核，
 * 因此不会把「只读展示」变成新的业务入口。
 */
@Service
public class RecordedSampleCatalog {
  /** 允许对外暴露的标本标识白名单；未知标识一律 404，不扫描目录猜测。 */
  public static final List<String> SAMPLE_IDS =
      List.of(
          "sample_84f_bubble_sort",
          "sample_79b_path_blocked",
          "sample_79b_hook_blocked");

  private static final String SAMPLE_ROOT = "samples/";

  private final ObjectMapper json;
  private final Map<String, ObjectNode> samples;

  @org.springframework.beans.factory.annotation.Autowired
  public RecordedSampleCatalog(ObjectMapper json) {
    this.json = json;
    this.samples = load();
  }

  /** 列表只返回摘要字段，避免首屏拉取完整事件与文件正文。 */
  public List<ObjectNode> list() {
    List<ObjectNode> summaries = new ArrayList<>(samples.size());
    for (var entry : samples.entrySet()) {
      ObjectNode sample = entry.getValue();
      ObjectNode summary = json.createObjectNode();
      summary.put("sampleId", entry.getKey());
      summary.put("readOnlySample", true);
      summary.put("title", sample.path("title").asText(entry.getKey()));
      summary.put("kind", sample.path("kind").asText(""));
      summary.put("summary", sample.path("summary").asText(""));
      if (sample.has("provenance")) summary.set("provenance", sample.get("provenance"));
      if (sample.has("capabilityStates"))
        summary.set("capabilityStates", sample.get("capabilityStates"));
      summary.put("nodeCount", sample.path("nodes").size());
      summary.put("artifactCount", sample.path("artifacts").size());
      summaries.add(summary);
    }
    return summaries;
  }

  /** 单份标本：附加只读标记，返回深拷贝，调用方修改不会污染缓存。 */
  public ObjectNode get(String sampleId) {
    ObjectNode sample = samples.get(sampleId);
    if (sample == null)
      throw new org.springframework.dao.EmptyResultDataAccessException(1);
    ObjectNode copy = sample.deepCopy();
    copy.put("readOnlySample", true);
    return copy;
  }

  /** 标本内文件柜产物；按 `artifactRef` 精确匹配，不做前缀或模糊匹配。 */
  public Optional<SampleArtifact> artifact(String sampleId, String artifactRef) {
    ObjectNode sample = samples.get(sampleId);
    if (sample == null) return Optional.empty();
    JsonNode artifacts = sample.get("artifacts");
    if (artifacts == null || !artifacts.isObject()) return Optional.empty();
    String key = normalize(artifactRef);
    JsonNode artifact = artifacts.get(key);
    if (artifact == null || !artifact.isObject()) return Optional.empty();
    return Optional.of(
        new SampleArtifact(
            key,
            artifact.path("mediaType").asText("text/plain"),
            artifact.path("sha256").asText(""),
            artifact.path("content").asText("")));
  }

  /** 当前已发布的标本标识；未知标识不参与路由。 */
  public boolean exists(String sampleId) {
    return samples.containsKey(sampleId);
  }

  private Map<String, ObjectNode> load() {
    Map<String, ObjectNode> loaded = new LinkedHashMap<>();
    for (String id : SAMPLE_IDS) {
      try (InputStream stream = open(id)) {
        if (stream == null)
          throw new IllegalStateException("缺少录制标本资源：" + SAMPLE_ROOT + id + ".json");
        JsonNode node = json.readTree(stream);
        if (node == null || !node.isObject())
          throw new IllegalStateException("录制标本必须是 JSON 对象：" + id);
        ObjectNode object = (ObjectNode) node;
        if (!object.has("provenance") || !object.get("provenance").isObject())
          throw new IllegalStateException("录制标本缺少 provenance 元数据：" + id);
        ArrayNode capabilities = (ArrayNode) object.get("provenance").get("enabledCapabilities");
        if (capabilities == null || capabilities.isEmpty())
          throw new IllegalStateException("录制标本必须声明已启用能力：" + id);
        loaded.put(id, object);
      } catch (IOException malformed) {
        throw new IllegalStateException("无法读取录制标本：" + id, malformed);
      }
    }
    return Map.copyOf(loaded);
  }

  private InputStream open(String id) {
    return Thread.currentThread().getContextClassLoader().getResourceAsStream(SAMPLE_ROOT + id + ".json");
  }

  private static String normalize(String artifactRef) {
    if (artifactRef == null) return "";
    String value = artifactRef.strip();
    while (value.startsWith("/")) value = value.substring(1);
    return value;
  }

  /** 只读标本中的文件柜产物。 */
  public record SampleArtifact(
      String artifactRef, String mediaType, String sha256, String content) {}
}
