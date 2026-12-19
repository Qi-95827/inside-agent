package dev.workbench.delivery.reader;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.auth.AuthService;
import dev.workbench.delivery.reader.ReaderDtos.ActionDetailDto;
import dev.workbench.delivery.reader.ReaderDtos.ActionsPageDto;
import dev.workbench.delivery.reader.ReaderDtos.CompareRequestDto;
import dev.workbench.delivery.reader.ReaderDtos.CompareResponseDto;
import dev.workbench.delivery.reader.ReaderDtos.ExperimentRequestDto;
import dev.workbench.delivery.reader.ReaderDtos.ExperimentResponseDto;
import dev.workbench.delivery.reader.ReaderDtos.ReaderErrorDto;
import dev.workbench.delivery.reader.ReaderDtos.ReaderOverviewDto;
import dev.workbench.delivery.reader.ReaderDtos.RecordContentSliceDto;
import dev.workbench.delivery.reader.ReaderDtos.RecordMetaDto;
import dev.workbench.delivery.reader.ReaderDtos.RelationsRequestDto;
import dev.workbench.delivery.reader.ReaderDtos.RelationsResponseDto;
import dev.workbench.delivery.reader.ReaderDtos.SearchRequestDto;
import dev.workbench.delivery.reader.ReaderDtos.SearchResponseDto;
import dev.workbench.delivery.reader.ReaderExperimentEngine.ExperimentConflictException;
import dev.workbench.delivery.reader.ReaderExperimentEngine.ExperimentUnprocessableException;
import dev.workbench.framework.trace.Utf8CodepointChunker;
import dev.workbench.ownership.OwnershipService;
import dev.workbench.store.EvidenceLedgerService;
import dev.workbench.store.ReaderProjectionStore;
import dev.workbench.store.TeachingSettings;
import jakarta.servlet.http.HttpServletResponse;
import java.util.UUID;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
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
 * InsideAgent 2.0 只读因果阅读与证据反查 API（03 §1–2）。
 *
 * <p>严格只读：不触碰写操作、不触发清理或模型调用、不依赖任何 JPA Repository/Entity， 响应头统一输出 {@code Cache-Control:
 * no-store}，跨用户或无权运行统一返回 404 不泄露存在性。
 */
@RestController
@RequestMapping("/api/runs/{runId}/reader")
public class ReaderController {
  private static final int DEFAULT_PAGE_LIMIT = 50;
  private static final int MAX_PAGE_LIMIT = 200;
  private static final int DEFAULT_CONTENT_BYTES = 64 * 1024;
  private static final int MAX_CONTENT_BYTES = 256 * 1024;

  private final OwnershipService ownership;
  private final ReaderProjectionStore store;
  private final ReaderCursorCodec cursorCodec;
  private final ReaderDecisionTokenService decisionTokens;
  private final TeachingSettings teachingSettings;

  public ReaderController(
      OwnershipService ownership,
      ReaderProjectionStore store,
      ObjectMapper json,
      TeachingSettings teachingSettings) {
    this.ownership = ownership;
    this.store = store;
    this.cursorCodec = new ReaderCursorCodec(json, store.cursorHmacKey());
    this.decisionTokens = new ReaderDecisionTokenService(store.cursorHmacKey());
    this.teachingSettings = teachingSettings;
  }

  @ModelAttribute
  void applyNoStoreHeader(HttpServletResponse response) {
    response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
  }

  private void ensureReaderAvailable(String runId) {
    ownership.requireRun(runId);
    if (!store.isReaderEnabled()) {
      throw new ReaderUnavailableException("阅读器入口已临时关闭，请稍后重试。");
    }
  }

  private String principalKey() {
    return ownership.scope().ownerScopeKey();
  }

  @GetMapping
  public ReaderOverviewDto overview(
      @PathVariable String runId,
      @RequestParam(name = "aroundAction", required = false) String aroundAction,
      @RequestParam(name = "limit", required = false) Integer limit) {
    ensureReaderAvailable(runId);
    int resolvedLimit = normalizeLimit(limit);
    var facts = store.loadFacts(runId);
    return ReaderProjector.projectOverview(
        facts,
        principalKey(),
        cursorCodec,
        decisionTokens,
        aroundAction,
        resolvedLimit,
        teachingSettings.isEnabled());
  }

  @GetMapping("/actions")
  public ActionsPageDto actions(
      @PathVariable String runId,
      @RequestParam(name = "cursor", required = false) String cursor,
      @RequestParam(name = "branch", required = false) String branch,
      @RequestParam(name = "aroundAction", required = false) String aroundAction,
      @RequestParam(name = "limit", required = false) Integer limit) {
    ensureReaderAvailable(runId);
    if (cursor != null && !cursor.isBlank() && aroundAction != null && !aroundAction.isBlank()) {
      throw new UnprocessableConditionException("aroundAction 与 cursor 不能同时传入。");
    }
    int resolvedLimit = normalizeLimit(limit);
    var facts = store.loadFacts(runId);
    return ReaderProjector.projectActionsPage(
        facts, principalKey(), cursorCodec, cursor, branch, aroundAction, resolvedLimit);
  }

  @GetMapping("/actions/{actionId}")
  public ActionDetailDto actionDetail(
      @PathVariable String runId,
      @PathVariable String actionId,
      @RequestParam(name = "revision", required = false) Integer revision,
      @RequestParam(name = "section", required = false) String section,
      @RequestParam(name = "cursor", required = false) String cursor,
      @RequestParam(name = "limit", required = false) Integer limit) {
    ensureReaderAvailable(runId);
    if (revision != null && revision <= 0) {
      throw new UnprocessableConditionException("revision 必须为正整数。");
    }
    int resolvedLimit = normalizeLimit(limit);
    var facts = store.loadFacts(runId);
    try {
      var detail=ReaderProjector.projectActionDetail(
          facts, actionId, section, cursor, resolvedLimit, principalKey(), cursorCodec);
      return section == null ? TeachingProjection.withReadExcerpt(store, runId, detail) : detail;
    } catch (IllegalArgumentException invalid) {
      throw new UnprocessableConditionException(invalid.getMessage());
    }
  }

  @GetMapping("/records/{recordId}")
  public RecordMetaDto recordMeta(
      @PathVariable String runId,
      @PathVariable String recordId,
      @RequestParam(name = "revision") int revision,
      @RequestParam(name = "blockId", required = false) String blockId,
      @RequestParam(name = "path", required = false) String path,
      @RequestParam(name = "cursor", required = false) String cursor) {
    ensureReaderAvailable(runId);
    if (revision <= 0) throw new UnprocessableConditionException("revision 必须为正整数。");
    var rec =
        store
            .findRecord(runId, recordId, revision)
            .orElseThrow(() -> new EmptyResultDataAccessException(1));
    if (EvidenceLedgerService.STATE_TOMBSTONED.equals(rec.captureState())) {
      throw new EvidenceLedgerService.TombstonedEvidenceException("该证据记录已被清理回收。");
    }
    long evVersion = store.currentEvidenceVersion(runId);
    int offset = 0;
    if (cursor != null && !cursor.isBlank()) {
      var decoded =
          cursorCodec.decodeAndVerify(
              cursor,
              "RECORD_BLOCKS",
              principalKey(),
              runId,
              ReaderCursorCodec.filterDigest(recordId, Integer.toString(revision)),
              evVersion);
      offset = (int) Math.max(0L, decoded.position());
    }
    var blocks = store.findBlocks(recordId, revision);
    return ReaderProjector.projectRecordMeta(
        runId, rec, blocks, blockId, principalKey(), cursorCodec, evVersion, offset, DEFAULT_PAGE_LIMIT);
  }

  @GetMapping("/records/{recordId}/content")
  public RecordContentSliceDto recordContent(
      @PathVariable String runId,
      @PathVariable String recordId,
      @RequestParam(name = "revision") int revision,
      @RequestParam(name = "cursor", required = false) String cursor,
      @RequestParam(name = "maxBytes", required = false) Integer maxBytes) {
    ensureReaderAvailable(runId);
    if (revision <= 0) throw new UnprocessableConditionException("revision 必须为正整数。");
    int resolvedMax = maxBytes == null ? DEFAULT_CONTENT_BYTES : maxBytes;
    if (resolvedMax <= 0) {
      throw new UnprocessableConditionException("maxBytes 必须为正整数。");
    }
    if (resolvedMax > MAX_CONTENT_BYTES) {
      throw new PayloadTooLargeException("maxBytes 不得超过 " + MAX_CONTENT_BYTES + " 字节。");
    }
    long evVersion = store.currentEvidenceVersion(runId);
    long startByte = 0L;
    if (cursor != null && !cursor.isBlank()) {
      var decoded =
          cursorCodec.decodeAndVerify(
              cursor,
              "RECORD_CONTENT",
              principalKey(),
              runId,
              ReaderCursorCodec.filterDigest(recordId, Integer.toString(revision)),
              evVersion);
      startByte = decoded.position();
    }
    var slice = store.readContentSlice(runId, recordId, revision, startByte, resolvedMax);
    String next =
        slice.atStoredEnd()
            ? null
            : cursorCodec.encode(
                "RECORD_CONTENT",
                principalKey(),
                runId,
                ReaderCursorCodec.filterDigest(recordId, Integer.toString(revision)),
                evVersion,
                slice.endByte());
    return new RecordContentSliceDto(
        Long.toString(slice.startByte()),
        Long.toString(slice.endByte()),
        slice.text(),
        next,
        slice.coverage(),
        slice.atStoredEnd());
  }

  @PostMapping("/relations")
  public RelationsResponseDto relations(
      @PathVariable String runId, @RequestBody RelationsRequestDto request) {
    ensureReaderAvailable(runId);
    var facts = store.loadFacts(runId);
    try {
      return ReaderProjector.projectRelations(facts, request);
    } catch (IllegalArgumentException invalid) {
      throw new UnprocessableConditionException(invalid.getMessage());
    }
  }

  @PostMapping("/search")
  public SearchResponseDto search(
      @PathVariable String runId, @RequestBody SearchRequestDto request) {
    ensureReaderAvailable(runId);
    if (request == null || request.recordId() == null || request.recordId().isBlank()) {
      throw new UnprocessableConditionException("recordId 不能为空。");
    }
    int rev = request.revision() == null ? 0 : request.revision();
    if (rev <= 0) {
      throw new UnprocessableConditionException("revision 必须为正整数。");
    }
    String literal = request.literal();
    if (literal == null || literal.isEmpty()) {
      throw new UnprocessableConditionException("literal 不能为空。");
    }
    int codepoints = literal.codePointCount(0, literal.length());
    if (codepoints > 256) {
      throw new UnprocessableConditionException("literal 长度不得超过 256 个 Unicode 码点。");
    }
    int resolvedLimit = request.limit() == null ? DEFAULT_PAGE_LIMIT : request.limit();
    if (resolvedLimit <= 0) {
      throw new UnprocessableConditionException("limit 必须为正整数。");
    }
    if (resolvedLimit > 100) {
      throw new PayloadTooLargeException("单批检索命中上限不得超过 100。");
    }
    long evVersion = store.currentEvidenceVersion(runId);
    long startOffset = 0L;
    if (request.cursor() != null && !request.cursor().isBlank()) {
      var decoded =
          cursorCodec.decodeAndVerify(
              request.cursor(),
              "SEARCH",
              principalKey(),
              runId,
              ReaderCursorCodec.filterDigest(
                  request.recordId(),
                  Integer.toString(rev),
                  literal,
                  Integer.toString(resolvedLimit)),
              evVersion);
      startOffset = Math.max(0L, decoded.position());
    }
    var result =
        store.searchRecordLiteral(
            runId, request.recordId(), rev, literal, startOffset, resolvedLimit);
    return ReaderProjector.projectSearchResponse(
        runId,
        request.recordId(),
        rev,
        literal,
        resolvedLimit,
        evVersion,
        principalKey(),
        cursorCodec,
        result);
  }

  @PostMapping("/compare")
  public CompareResponseDto compare(
      @PathVariable String runId, @RequestBody CompareRequestDto request) {
    ensureReaderAvailable(runId);
    var facts = store.loadFacts(runId);
    try {
      return ReaderProjector.projectCompare(
          facts, request, principalKey(), cursorCodec, DEFAULT_PAGE_LIMIT);
    } catch (IllegalArgumentException invalid) {
      throw new UnprocessableConditionException(invalid.getMessage());
    }
  }

  @GetMapping("/mechanisms")
  public MechanismCatalog.RunMechanismIndex mechanisms(
      @PathVariable String runId, @RequestParam(required = false) String locale) {
    ensureReaderAvailable(runId);
    var facts = store.loadFacts(runId);
    return ReaderProjector.projectMechanisms(facts, locale);
  }

  @PostMapping("/experiments")
  public ExperimentResponseDto experiments(
      @PathVariable String runId, @RequestBody ExperimentRequestDto request) {
    ensureReaderAvailable(runId);
    var facts = store.loadFacts(runId);
    return ReaderExperimentEngine.evaluate(facts, request);
  }

  private static int normalizeLimit(Integer limit) {
    int value = limit == null ? DEFAULT_PAGE_LIMIT : limit;
    if (value <= 0 || value > MAX_PAGE_LIMIT) {
      throw new UnprocessableConditionException(
          "limit 必须在 1 到 " + MAX_PAGE_LIMIT + " 之间，实际为: " + value);
    }
    return value;
  }

  private static final class ReaderUnavailableException extends RuntimeException {
    ReaderUnavailableException(String message) {
      super(message);
    }
  }

  private static final class UnprocessableConditionException extends IllegalArgumentException {
    UnprocessableConditionException(String message) {
      super(message);
    }
  }

  private static final class PayloadTooLargeException extends IllegalArgumentException {
    PayloadTooLargeException(String message) {
      super(message);
    }
  }

  @ExceptionHandler({EmptyResultDataAccessException.class, AuthService.AccessDeniedException.class})
  @ResponseStatus(HttpStatus.NOT_FOUND)
  public ReaderErrorDto handleNotFound() {
    // 03 §1：404 统一不可见，避免通过 403 暴露他人运行存在性
    return new ReaderErrorDto("NOT_FOUND", "reader.error.notFound", false, requestId());
  }

  @ExceptionHandler(EvidenceLedgerService.TombstonedEvidenceException.class)
  @ResponseStatus(HttpStatus.GONE)
  public ReaderErrorDto handleTombstoned() {
    return new ReaderErrorDto("TOMBSTONED", "reader.error.tombstoned", false, requestId());
  }

  @ExceptionHandler(ReaderCursorCodec.InvalidCursorException.class)
  @ResponseStatus(HttpStatus.CONFLICT)
  public ReaderErrorDto handleInvalidCursor(ReaderCursorCodec.InvalidCursorException e) {
    return new ReaderErrorDto(e.code(), "reader.error.cursorConflict", true, requestId());
  }

  @ExceptionHandler(ExperimentConflictException.class)
  @ResponseStatus(HttpStatus.CONFLICT)
  public ReaderErrorDto handleExperimentConflict(ExperimentConflictException e) {
    return new ReaderErrorDto(e.code(), "reader.error.experimentConflict", true, requestId());
  }

  @ExceptionHandler(ExperimentUnprocessableException.class)
  @ResponseStatus(HttpStatus.UNPROCESSABLE_ENTITY)
  public ReaderErrorDto handleExperimentUnprocessable(ExperimentUnprocessableException e) {
    return new ReaderErrorDto(e.code(), "reader.error.experimentUnprocessable", false, requestId());
  }

  @ExceptionHandler({
    UnprocessableConditionException.class,
    Utf8CodepointChunker.SliceCannotAdvanceException.class,
    IllegalStateException.class
  })
  @ResponseStatus(HttpStatus.UNPROCESSABLE_ENTITY)
  public ReaderErrorDto handleUnprocessable() {
    return new ReaderErrorDto(
        "INVALID_CONDITION", "reader.error.invalidCondition", false, requestId());
  }

  @ExceptionHandler(PayloadTooLargeException.class)
  @ResponseStatus(HttpStatus.PAYLOAD_TOO_LARGE)
  public ReaderErrorDto handleTooLarge() {
    return new ReaderErrorDto(
        "LIMIT_EXCEEDED", "reader.error.limitExceeded", false, requestId());
  }

  @ExceptionHandler(ReaderUnavailableException.class)
  @ResponseStatus(HttpStatus.SERVICE_UNAVAILABLE)
  public ReaderErrorDto handleUnavailable() {
    return new ReaderErrorDto(
        "READER_UNAVAILABLE", "reader.error.unavailable", true, requestId());
  }

  private static String requestId() {
    return "req_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
  }
}
