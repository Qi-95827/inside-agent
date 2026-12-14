package dev.workbench.lesson;

import java.util.List;
import java.util.Map;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * A2 真实首课目录、只读预览、幂等启动与纯读启动查询入口（02 §1–2）。
 *
 * <p>严格遵循 Controller 不直接触碰 JPA，不暴露跨归属信息，响应头统一 {@code Cache-Control: no-store}。
 */
@RestController
@RequestMapping("/api/lessons")
public class LessonController {

  private final LessonLaunchService service;

  public LessonController(LessonLaunchService service) {
    this.service = service;
  }

  @GetMapping
  ResponseEntity<List<LessonDtos.LessonTemplateView>> list(
      @RequestParam(required = false) String locale) {
    return ResponseEntity.ok()
        .cacheControl(CacheControl.noStore())
        .body(service.listTemplates(locale));
  }

  @PostMapping("/preview")
  ResponseEntity<LessonDtos.PreviewResponse> preview(
      @RequestBody LessonDtos.PreviewRequest request) {
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.preview(request));
  }

  @PostMapping("/launches")
  ResponseEntity<LessonDtos.LaunchView> launch(
      @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
      @RequestBody(required = false) LessonDtos.LaunchRequest request) {
    return ResponseEntity.status(HttpStatus.ACCEPTED)
        .cacheControl(CacheControl.noStore())
        .body(service.launch(idempotencyKey, request));
  }

  @GetMapping("/launches")
  ResponseEntity<List<LessonDtos.LaunchView>> listLaunches() {
    return ResponseEntity.ok()
        .cacheControl(CacheControl.noStore())
        .body(service.listLaunches());
  }

  @GetMapping("/launches/{launchId}")
  ResponseEntity<LessonDtos.LaunchView> getLaunch(@PathVariable String launchId) {
    return ResponseEntity.ok()
        .cacheControl(CacheControl.noStore())
        .body(service.getLaunch(launchId));
  }

  @ExceptionHandler(LessonDtos.LessonException.class)
  ResponseEntity<Map<String, String>> handleLessonException(LessonDtos.LessonException ex) {
    return ResponseEntity.status(ex.httpStatus())
        .cacheControl(CacheControl.noStore())
        .body(Map.of("errorCode", ex.errorCode(), "message", ex.getMessage()));
  }

  @ExceptionHandler({
    org.springframework.dao.EmptyResultDataAccessException.class,
    dev.workbench.auth.AuthService.AccessDeniedException.class
  })
  ResponseEntity<Map<String, String>> handleNotFound() {
    return ResponseEntity.status(HttpStatus.NOT_FOUND)
        .cacheControl(CacheControl.noStore())
        .body(Map.of("errorCode", "NOT_FOUND", "message", "未找到启动记录。"));
  }
}
