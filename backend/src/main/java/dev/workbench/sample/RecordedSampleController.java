package dev.workbench.sample;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 0-Key 只读标本入口。
 *
 * <p>三个端点全部是纯读取：不写库、不创建任务、不触发模型或工具外呼；响应携带
 * {@code readOnlySample: true} 与 {@code provenance}，供前端在冷态首页与 `/runs/sample_*` 直接复用只读视图。
 */
@RestController
@RequestMapping("/api/samples")
public class RecordedSampleController {
  private final RecordedSampleCatalog samples;

  public RecordedSampleController(RecordedSampleCatalog samples) {
    this.samples = samples;
  }

  @GetMapping
  List<ObjectNode> list() {
    return samples.list();
  }

  @GetMapping("/{sampleId}")
  ObjectNode get(@PathVariable String sampleId) {
    return samples.get(sampleId);
  }

  /** 文件柜原文：只返回标本内已脱敏的产物正文，并按声明的内容类型返回。 */
  @GetMapping("/{sampleId}/artifacts/{*artifactRef}")
  ResponseEntity<String> artifact(
      @PathVariable String sampleId, @PathVariable String artifactRef) {
    var artifact =
        samples
            .artifact(sampleId, artifactRef)
            .orElseThrow(() -> new org.springframework.dao.EmptyResultDataAccessException(1));
    MediaType mediaType;
    try {
      mediaType = MediaType.parseMediaType(artifact.mediaType());
    } catch (RuntimeException invalid) {
      mediaType = MediaType.TEXT_PLAIN;
    }
    return ResponseEntity.ok()
        .contentType(mediaType)
        .cacheControl(CacheControl.noStore())
        .body(artifact.content());
  }
}
