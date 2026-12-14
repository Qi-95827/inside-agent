package dev.workbench.sample;

import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * InsideAgent 2.0 兼容期 1.x 离线录制标本下线端点。
 *
 * <p>依据 PRD §3.3 与 A15 验收契约：2.0 不再发布 `samples/` 离线录制标本资源或脚本录制流水线。
 * 旧 `/api/samples`、详情及产物路径在通过现有访问控制（{@code AuthenticationFilter}）后，统一返回
 * HTTP 410 Gone 静态下线语义，不读取标本文件、不写库、不提供写能力，也不产生任何模型或工具外呼。
 */
@RestController
@RequestMapping("/api/samples")
public class RecordedSampleController {

  private static ResponseEntity<Map<String, Object>> retiredResponse(String sampleId) {
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("errorCode", "LEGACY_SAMPLES_RETIRED");
    body.put("status", HttpStatus.GONE.value());
    body.put("retiredInVersion", "2.0");
    if (sampleId != null && !sampleId.isBlank()) {
      body.put("sampleId", sampleId);
    }
    body.put(
        "message",
        "InsideAgent 1.x offline recorded samples have been retired in 2.0. "
            + "Connect a real model (BYOK or local Ollama) or view your own run history.");
    return ResponseEntity.status(HttpStatus.GONE)
        .contentType(MediaType.APPLICATION_JSON)
        .cacheControl(CacheControl.noStore())
        .body(body);
  }

  @GetMapping
  ResponseEntity<Map<String, Object>> list() {
    return retiredResponse(null);
  }

  @GetMapping("/{sampleId}")
  ResponseEntity<Map<String, Object>> get(@PathVariable String sampleId) {
    return retiredResponse(sampleId);
  }

  @GetMapping("/{sampleId}/artifacts/{*artifactRef}")
  ResponseEntity<Map<String, Object>> artifact(
      @PathVariable String sampleId, @PathVariable String artifactRef) {
    return retiredResponse(sampleId);
  }
}
