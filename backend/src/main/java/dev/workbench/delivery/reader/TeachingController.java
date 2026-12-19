package dev.workbench.delivery.reader;

import dev.workbench.auth.AuthService;
import dev.workbench.delivery.reader.ReaderDtos.ReaderErrorDto;
import dev.workbench.delivery.reader.TeachingDtos.EvaluateDto;
import dev.workbench.delivery.reader.TeachingDtos.FeedbackDto;
import dev.workbench.delivery.reader.TeachingDtos.TeachingCardDto;
import dev.workbench.delivery.reader.TeachingDtos.TeachingPageDto;
import dev.workbench.ownership.OwnershipService;
import dev.workbench.store.EvidenceLedgerService;
import dev.workbench.store.ReaderProjectionStore;
import dev.workbench.store.TeachingSettings;
import jakarta.servlet.http.HttpServletResponse;
import java.util.UUID;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * InsideAgent 2.2 可选教学对照 API。
 *
 * <p>与 2.1 阅读路径并行：默认关闭的独立开关，复用同一认证/归属/CSRF 入口；所有响应 {@code private, no-store}。
 * 只读用例不写成绩、不执行命令、不调用模型；无权、跨运行或不存在的对象统一 404，墓碑 410，过期 409。
 */
@RestController
@RequestMapping("/api/runs/{runId}/reader")
public class TeachingController {
  private final OwnershipService ownership;
  private final ReaderProjectionStore store;
  private final TeachingSettings settings;
  private final TeachingEngine engine;

  public TeachingController(
      OwnershipService ownership,
      ReaderProjectionStore store,
      TeachingSettings settings,
      TeachingEngine engine) {
    this.ownership = ownership;
    this.store = store;
    this.settings = settings;
    this.engine = engine;
  }

  @ModelAttribute
  void applyNoStoreHeader(HttpServletResponse response) {
    response.setHeader(HttpHeaders.CACHE_CONTROL, "private, no-store");
  }

  private void ensureAvailable(String runId) {
    ownership.requireRun(runId);
    if (!store.isReaderEnabled() || !settings.isEnabled()) {
      throw new TeachingUnavailableException("教学对照入口已关闭或不可用。");
    }
  }

  @GetMapping("/teaching")
  public TeachingPageDto page(
      @PathVariable String runId,
      @RequestParam(name = "focus", required = false) String focus,
      @RequestParam(name = "actionId", required = false) String actionId,
      @RequestParam(name = "branchId", required = false) String branchId,
      @RequestParam(name = "mode", required = false) String mode) {
    ensureAvailable(runId);
    return engine.page(runId, focus, actionId, branchId, mode);
  }

  @GetMapping("/teaching/{cardId}")
  public TeachingCardDto card(
      @PathVariable String runId,
      @PathVariable String cardId,
      @RequestParam(name = "snapshotToken", required = false) String snapshotToken,
      @RequestParam(name = "focus", required = false) String focus,
      @RequestParam(name = "actionId", required = false) String actionId,
      @RequestParam(name = "branchId", required = false) String branchId,
      @RequestParam(name = "mode", required = false) String mode) {
    ensureAvailable(runId);
    return engine.card(runId, cardId, snapshotToken, focus, actionId, branchId, mode);
  }

  @PostMapping("/teaching/evaluate")
  public FeedbackDto evaluate(
      @PathVariable String runId,
      @RequestBody(required = false) EvaluateDto request) {
    ensureAvailable(runId);
    return engine.evaluate(runId, request);
  }

  private static final class TeachingUnavailableException extends RuntimeException {
    TeachingUnavailableException(String message) {
      super(message);
    }
  }

  @ExceptionHandler({EmptyResultDataAccessException.class, AuthService.AccessDeniedException.class})
  @ResponseStatus(HttpStatus.NOT_FOUND)
  public ReaderErrorDto handleNotFound() {
    return new ReaderErrorDto(
        "NOT_FOUND", "teaching.error.notFound", false, requestId());
  }

  @ExceptionHandler(EvidenceLedgerService.TombstonedEvidenceException.class)
  @ResponseStatus(HttpStatus.GONE)
  public ReaderErrorDto handleTombstoned() {
    return new ReaderErrorDto("TOMBSTONED", "teaching.error.tombstoned", false, requestId());
  }

  @ExceptionHandler(TeachingEngine.TeachingStaleException.class)
  @ResponseStatus(HttpStatus.CONFLICT)
  public ReaderErrorDto handleStale() {
    return new ReaderErrorDto(
        "TEACHING_STALE", "teaching.error.stale", true, requestId());
  }

  @ExceptionHandler(TeachingEngine.LimitExceededException.class)
  @ResponseStatus(HttpStatus.PAYLOAD_TOO_LARGE)
  public ReaderErrorDto handleLimit() {
    return new ReaderErrorDto(
        "LIMIT_EXCEEDED", "teaching.error.limitExceeded", false, requestId());
  }

  @ExceptionHandler({IllegalArgumentException.class, HttpMessageNotReadableException.class})
  @ResponseStatus(HttpStatus.UNPROCESSABLE_ENTITY)
  public ReaderErrorDto handleInvalid() {
    return new ReaderErrorDto(
        "INVALID_CONDITION", "teaching.error.invalidCondition", false, requestId());
  }

  @ExceptionHandler(TeachingUnavailableException.class)
  @ResponseStatus(HttpStatus.SERVICE_UNAVAILABLE)
  public ReaderErrorDto handleUnavailable() {
    return new ReaderErrorDto(
        "READER_UNAVAILABLE", "teaching.error.unavailable", true, requestId());
  }

  private static String requestId() {
    return "req_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
  }
}
