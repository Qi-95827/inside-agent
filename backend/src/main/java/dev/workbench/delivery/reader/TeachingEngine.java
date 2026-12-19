package dev.workbench.delivery.reader;

import dev.workbench.delivery.reader.ReaderDtos.SnapshotWatermarkDto;
import dev.workbench.delivery.reader.TeachingDtos.BasisDto;
import dev.workbench.delivery.reader.TeachingDtos.EvaluateDto;
import dev.workbench.delivery.reader.TeachingDtos.FeedbackDto;
import dev.workbench.delivery.reader.TeachingDtos.KeyedDto;
import dev.workbench.delivery.reader.TeachingDtos.MaterialDto;
import dev.workbench.delivery.reader.TeachingDtos.SlotDto;
import dev.workbench.delivery.reader.TeachingDtos.TeachingCardDto;
import dev.workbench.delivery.reader.TeachingDtos.TeachingPageDto;
import dev.workbench.ownership.OwnershipService;
import dev.workbench.store.EvidenceCaptureSettings;
import dev.workbench.store.EvidenceLedgerService;
import dev.workbench.store.ReaderProjectionStore;
import dev.workbench.store.TeachingSettings;
import dev.workbench.store.TeachingSnapshot;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/**
 * 2.2 教学只读用例：鉴权 → 稳定快照 → 纯规则投影 → 令牌认证 → 按需预览/反馈 → 再次核对可见性。
 *
 * <p>整个类不写业务库、不写工作区、不调用模型或任务命令；练习反馈只在内存中计算，不保存成绩。
 */
@Service
public class TeachingEngine {
  static final int MAX_ID = 128;
  static final int MAX_TOKEN = 512;
  private static final int MAX_PREVIEW_CODE_POINTS = 240;

  private final ReaderProjectionStore store;
  private final OwnershipService ownership;
  private final TeachingSettings settings;
  private final TeachingPreviewProvider previews;
  private final TeachingSnapshotTokenService tokens;

  @Autowired
  public TeachingEngine(
      ReaderProjectionStore store,
      OwnershipService ownership,
      TeachingSettings settings,
      EvidenceCaptureSettings capture,
      TeachingPreviewProvider previews) {
    this.store = store;
    this.ownership = ownership;
    this.settings = settings;
    this.previews = previews;
    this.tokens = new TeachingSnapshotTokenService(capture.cursorHmacKey());
  }

  /** 过期/撤回/不可验证的令牌统一返回 409 TEACHING_STALE；不带任何旧答案到新题。 */
  static final class TeachingStaleException extends RuntimeException {
    TeachingStaleException(String message) {
      super(message);
    }
  }

  /** 令牌、标识、计数等输入超出有界长度；控制器映射为 413 LIMIT_EXCEEDED。 */
  public static final class LimitExceededException extends IllegalArgumentException {
    LimitExceededException(String message) {
      super(message);
    }
  }

  public TeachingPageDto page(
      String runId,
      String focusParam,
      String actionIdParam,
      String branchIdParam,
      String modeParam) {
    TeachingGenerator.Focus requestedFocus =
        parseFocus(focusParam, actionIdParam, branchIdParam, true);
    String requestedMode = parseMode(modeParam, true);
    Optional<TeachingSnapshot> loaded = store.loadTeachingSnapshot(runId);
    ownership.requireRun(runId);
    if (loaded.isEmpty()) {
      return unstablePage(requestedFocus, TeachingGenerator.effectiveMode(requestedMode, false));
    }
    TeachingSnapshot snapshot = loaded.get();
    checkTombstonedFocus(snapshot, requestedFocus);
    boolean blind =
        settings.isBlindFirstFor(snapshot.lessonTemplateId(), snapshot.lessonLaunchId());
    var projection = TeachingGenerator.project(snapshot, requestedFocus, requestedMode, blind);
    String token =
        tokens.issue(
            principal(),
            snapshot,
            projection.factFingerprint(),
            requestedFocus,
            projection.effectiveMode());
    var page = projection.page();
    TeachingCardDto primary = page.primary();
    if (primary != null) primary = enrichCard(snapshot, primary);
    var result = copyPage(page, enrichTokenIfPresent(page, token), primary);
    ownership.requireRun(runId);
    return result;
  }

  public TeachingCardDto card(
      String runId,
      String cardId,
      String snapshotToken,
      String focusParam,
      String actionIdParam,
      String branchIdParam,
      String modeParam) {
    requireId(cardId, "cardId");
    if (snapshotToken == null || snapshotToken.isBlank()) {
      throw new IllegalArgumentException("缺少 snapshotToken。");
    }
    requireLength(snapshotToken, MAX_TOKEN, "snapshotToken");
    TeachingGenerator.Focus focus = parseFocus(focusParam, actionIdParam, branchIdParam, true);
    String mode = parseMode(modeParam, true);
    var projection = verifiedProjection(runId, focus, mode, snapshotToken);
    var snapshot = projection.snapshot;
    var candidate = projection.projection.byCardId().get(cardId);
    if (candidate == null) throw new IllegalArgumentException("卡片不属于当前焦点或快照。");
    var card = enrichCard(snapshot, candidate.cardFor(projection.projection.effectiveMode()));
    ownership.requireRun(runId);
    return card;
  }

  public FeedbackDto evaluate(String runId, EvaluateDto request) {
    if (request == null) throw new IllegalArgumentException("缺少作答请求。");
    if (request.snapshotToken() == null || request.snapshotToken().isBlank()) {
      throw new IllegalArgumentException("缺少 snapshotToken。");
    }
    requireLength(request.snapshotToken(), MAX_TOKEN, "snapshotToken");
    requireId(request.cardId(), "cardId");
    requireId(request.promptId(), "promptId");
    if (request.op() == null || !Set.of("ANSWER", "REVEAL").contains(request.op())) {
      throw new IllegalArgumentException("op 只能是 ANSWER 或 REVEAL。");
    }
    if (request.choiceId() != null) requireLength(request.choiceId(), 128, "choiceId");
    if (request.count() != null && request.count().length() > 9) {
      throw new LimitExceededException("count 最长 9 位。");
    }
    if (request.focus() == null) throw new IllegalArgumentException("缺少 focus。");
    TeachingGenerator.Focus focus =
        parseFocus(
            request.focus().kind(), request.focus().actionId(), request.focus().branchId(), false);
    String mode = parseMode(request.mode(), false);
    if ("REVEAL".equals(request.op())
        && ((request.choiceId() != null && !request.choiceId().isEmpty())
            || (request.count() != null && !request.count().isEmpty()))) {
      throw new IllegalArgumentException("REVEAL 不能同时提交 choiceId 或 count。");
    }
    var verified = verifiedProjection(runId, focus, mode, request.snapshotToken());
    var candidate = verified.projection.byCardId().get(request.cardId());
    if (candidate == null
        || candidate.promptPlan() == null
        || !candidate.promptPlan().promptId().equals(request.promptId())) {
      throw new IllegalArgumentException("题目不属于当前快照的可见候选。");
    }
    FeedbackDto feedback =
        TeachingGenerator.evaluate(candidate, request.op(), request.choiceId(), request.count());
    if (feedback.revealedCard() != null) {
      feedback =
          new FeedbackDto(
              feedback.cardId(),
              feedback.promptId(),
              feedback.verdict(),
              feedback.explanation(),
              feedback.highlightBasisIds(),
              feedback.next(),
              enrichCard(verified.snapshot, feedback.revealedCard()));
    }
    ownership.requireRun(runId);
    return feedback;
  }

  private record Verified(
      TeachingSnapshot snapshot, TeachingGenerator.Projection projection, String effectiveMode) {}

  private Verified verifiedProjection(
      String runId, TeachingGenerator.Focus focus, String requestedMode, String snapshotToken) {
    Optional<TeachingSnapshot> loaded = store.loadTeachingSnapshot(runId);
    ownership.requireRun(runId);
    if (loaded.isEmpty()) throw new TeachingStaleException("快照仍在变化，不能判分或读取旧卡。");
    TeachingSnapshot snapshot = loaded.get();
    boolean blind =
        settings.isBlindFirstFor(snapshot.lessonTemplateId(), snapshot.lessonLaunchId());
    TeachingGenerator.Projection projection;
    try {
      projection = TeachingGenerator.project(snapshot, focus, requestedMode, blind);
    } catch (IllegalArgumentException missing) {
      // 继续允许过期的旧卡以 409 清理：先按令牌比较；但无法解析的焦点仍按非法组合处理。
      throw missing;
    }
    String expected =
        tokens.issue(
            principal(), snapshot, projection.factFingerprint(), focus, projection.effectiveMode());
    if (!tokens.matches(snapshotToken, expected)) {
      throw new TeachingStaleException("教学快照或作答条件已过期。");
    }
    return new Verified(snapshot, projection, projection.effectiveMode());
  }

  private String principal() {
    return ownership.scope().ownerScopeKey();
  }

  private TeachingPageDto unstablePage(TeachingGenerator.Focus focus, String mode) {
    // 水位字符串为空表示未知；totalActions 沿用既有 DTO 的 int 形状，置 0 仅作不可用占位，不对外宣称计数。
    return new TeachingPageDto(
        TeachingGenerator.SCHEMA,
        "UNSTABLE",
        focus.dto(),
        mode,
        new SnapshotWatermarkDto("", "", 0),
        null,
        TeachingGenerator.RULE_SET_VERSION,
        null,
        List.of(),
        List.of(),
        new KeyedDto("teaching.notice.unstable", List.of()));
  }

  private static String enrichTokenIfPresent(TeachingPageDto page, String token) {
    return page == null ? null : token;
  }

  private static TeachingGenerator.Focus parseFocus(
      String kindRaw, String actionIdRaw, String branchIdRaw, boolean defaultOutcome) {
    String kind = kindRaw == null ? "" : kindRaw.strip().toUpperCase(Locale.ROOT);
    if (kind.isEmpty() && defaultOutcome) kind = "OUTCOME";
    String actionId = cleanId(actionIdRaw, "actionId");
    String branchId = cleanId(branchIdRaw, "branchId");
    TeachingGenerator.FocusKind focusKind;
    try {
      focusKind = TeachingGenerator.FocusKind.valueOf(kind);
    } catch (IllegalArgumentException invalid) {
      throw new IllegalArgumentException("focus 必须是 OUTCOME、ACTION 或 BRANCH。");
    }
    return switch (focusKind) {
      case OUTCOME -> {
        if (actionId != null || branchId != null) {
          throw new IllegalArgumentException("OUTCOME 不接受 actionId 或 branchId。");
        }
        yield TeachingGenerator.Focus.outcome();
      }
      case ACTION -> {
        if (actionId == null || branchId != null) {
          throw new IllegalArgumentException("ACTION 必须且只能提供 actionId。");
        }
        yield TeachingGenerator.Focus.action(actionId);
      }
      case BRANCH -> {
        if (branchId == null || actionId != null) {
          throw new IllegalArgumentException("BRANCH 必须且只能提供 branchId。");
        }
        yield TeachingGenerator.Focus.branch(branchId);
      }
    };
  }

  private static String parseMode(String raw, boolean defaultGuided) {
    if (raw == null || raw.isBlank()) {
      if (defaultGuided) return "GUIDED";
      throw new IllegalArgumentException("mode 必须是 GUIDED 或 INDEPENDENT。");
    }
    String mode = raw.strip().toUpperCase(Locale.ROOT);
    if (!"GUIDED".equals(mode) && !"INDEPENDENT".equals(mode)) {
      throw new IllegalArgumentException("mode 必须是 GUIDED 或 INDEPENDENT。");
    }
    return mode;
  }

  private static String cleanId(String raw, String field) {
    if (raw == null) return null;
    if (raw.isBlank()) return null;
    requireLength(raw, MAX_ID, field);
    return raw;
  }

  private static void requireId(String value, String field) {
    if (value == null || value.isBlank()) throw new IllegalArgumentException(field + " 不能为空。");
    requireLength(value, MAX_ID, field);
  }

  private static void requireLength(String value, int max, String field) {
    if (value != null && value.length() > max) {
      throw new LimitExceededException(field + " 长度超过限制。");
    }
  }

  private void checkTombstonedFocus(TeachingSnapshot snapshot, TeachingGenerator.Focus focus) {
    if (focus.kind() != TeachingGenerator.FocusKind.ACTION) return;
    String actionId = focus.actionId();
    for (var rec : snapshot.records()) {
      if (!EvidenceLedgerService.STATE_TOMBSTONED.equals(rec.captureState())) continue;
      if ("TOOL_CALL".equals(rec.sourceKind()) || "GATEWAY_SNAPSHOT".equals(rec.sourceKind())) {
        if (actionId.equals("act_tc_" + rec.sourceId())) {
          throw new EvidenceLedgerService.TombstonedEvidenceException("目标动作的证据已被清理。");
        }
      }
      if ("MODEL_CALL".equals(rec.sourceKind())) {
        String prefix = "act_mc_" + rec.sourceId() + "_d" + rec.dispatchOrdinal();
        if (actionId.equals(prefix) || actionId.startsWith(prefix + "_")) {
          throw new EvidenceLedgerService.TombstonedEvidenceException("目标动作的证据已被清理。");
        }
      }
      if ("MODEL_CALL".equals(rec.sourceKind())
          && actionId.equals("act_outcome_" + snapshot.run().id())) {
        throw new EvidenceLedgerService.TombstonedEvidenceException("目标动作的证据已被清理。");
      }
    }
  }

  private TeachingCardDto enrichCard(TeachingSnapshot snapshot, TeachingCardDto card) {
    if (card == null || card.materials().isEmpty()) return card;
    var index = new TeachingEvidenceIndex(snapshot);
    var basesById = new LinkedHashMap<String, BasisDto>();
    for (var basis : card.bases()) basesById.put(basis.id(), basis);
    var changed = false;
    var materials = new ArrayList<MaterialDto>(card.materials().size());
    for (var material : card.materials()) {
      if (material.preview() != null || material.basisIds().isEmpty()) {
        materials.add(material);
        continue;
      }
      KeyedDto preview = null;
      for (var basisId : material.basisIds()) {
        var basis = basesById.get(basisId);
        if (basis == null || basis.anchor() == null || basis.anchor().blockId() == null) continue;
        var anchor = basis.anchor();
        var record = index.record(anchor.recordId(), anchor.revision());
        var block =
            record == null
                ? null
                : index.block(record.recordId(), record.revision(), anchor.blockId());
        if (record == null || block == null) continue;
        try {
          Optional<String> previewText = previews.preview(record, block);
          if (previewText.isPresent() && !previewText.get().isBlank()) {
            String value = TeachingCodec.shortValue(previewText.get(), MAX_PREVIEW_CODE_POINTS);
            preview =
                new KeyedDto(
                    "teaching.preview.excerpt",
                    List.of(new SlotDto("text", "TEXT", value, List.of(basis.id()))));
            break;
          }
        } catch (RuntimeException unavailable) {
          // 预览失败只是省略短值，原记录引用仍可打开。
        }
      }
      if (preview != null) {
        changed = true;
        materials.add(
            new MaterialDto(
                material.id(),
                material.role(),
                material.caption(),
                preview,
                material.basisIds(),
                material.openAs()));
      } else {
        materials.add(material);
      }
    }
    return changed ? copyCardWithMaterials(card, materials) : card;
  }

  private static TeachingPageDto copyPage(
      TeachingPageDto page, String token, TeachingCardDto primary) {
    return new TeachingPageDto(
        page.schema(),
        page.state(),
        page.focus(),
        page.mode(),
        page.watermark(),
        token,
        page.ruleSetVersion(),
        primary,
        page.others(),
        page.related(),
        page.notice());
  }

  private static TeachingCardDto copyCardWithMaterials(
      TeachingCardDto card, List<MaterialDto> materials) {
    return new TeachingCardDto(
        card.cardId(),
        card.ruleKey(),
        card.title(),
        card.anchorActionId(),
        card.ruleVersion(),
        materials,
        card.bases(),
        card.relation(),
        card.dispatch(),
        card.facts(),
        card.limits(),
        card.mechanismKeys(),
        card.occurrenceIds(),
        card.prompt(),
        card.principleKey(),
        card.experiment());
  }
}
