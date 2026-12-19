package dev.workbench.delivery.reader;

import static dev.workbench.delivery.reader.TeachingRuleSupport.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.delivery.reader.TeachingDtos.BasisDto;
import dev.workbench.delivery.reader.TeachingDtos.KeyedDto;
import dev.workbench.delivery.reader.TeachingDtos.MaterialDto;
import dev.workbench.delivery.reader.TeachingPromptSupport.Option;
import dev.workbench.framework.context.ContextBreakdown;
import dev.workbench.framework.context.PromptPrefixAnalyzer;
import dev.workbench.persistence.repository.view.ModelCallContextMetadata;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.TreeMap;

/** 本地前缀与供应商缓存（S06）及记忆注入（S07）教学规则。 */
final class TeachingContextMemoryRules {
  private static final ObjectMapper JSON = new ObjectMapper();
  private TeachingContextMemoryRules() {}

  // ---------------------------------------------------------------------------------------------
  // S06 · 本地前缀诊断与供应商缓存上报（本轮仅消费已有模型调用观测字段，不补造上下文组成/压缩）
  // ---------------------------------------------------------------------------------------------

  /**
   * S06 保守切片：只从已经持久化的 ModelData 读 localPrefixHitRatio / prefixBreakBlockIndex / prefixSha256 与
   * vendorCacheHitTokens / vendorCacheMissTokens / vendorCacheWriteTokens /
   * cacheBillingSource。本地「四个稳定块 的连续摘要比较」与供应商「计费缓存计数」是两套独立指标；本规则明确二者边界，不把缺失计数补0，不换算金额、
   * 供应商命中率或上下文组成，也不在没有证据时推断发生过压缩。完整上下文组成/压缩前后/轮次 diff 仍缺。
   */
  static void addS06(TeachingEvidenceIndex index, List<TeachingGenerator.Candidate> out) {
    // 每个实际留有前缀/供应商缓存观测的模型派发都应有自己的 S06 入口；不能只让全运行“最完整的一条”可见。
    // 仍只读取真实字段：没有观测的派发不生成候选、不借用其它模型的数据，也不因此改变全局排序。
    var observed = new ArrayList<dev.workbench.persistence.repository.view.ModelData>();
    var ctxMetaByModel = index.snapshot.contextMetadataByModelCall();
    for (var model : index.models) {
      if (model == null || model.id() == null || model.id().isBlank()) continue;
      var ctxMeta = ctxMetaByModel.get(model.id());
      if (!hasS06Observation(model, ctxMeta)) continue;
      observed.add(model);
    }
    observed.sort(
        Comparator.comparingInt(
                (dev.workbench.persistence.repository.view.ModelData m) ->
                    s06Score(m, ctxMetaByModel.get(m.id())))
            .reversed()
            .thenComparing(dev.workbench.persistence.repository.view.ModelData::id));
    for (var chosen : observed) addS06One(index, out, chosen);
  }

  private static int s06Score(
      dev.workbench.persistence.repository.view.ModelData model, ModelCallContextMetadata ctxMeta) {
    int score = 0;
    if (model.localPrefixHitRatio() != null) score += 2;
    if (model.vendorCacheHitTokens() != null) score += 2;
    if (model.vendorCacheMissTokens() != null) score += 1;
    if (model.vendorCacheWriteTokens() != null) score += 1;
    if (model.prefixBreakBlockIndex() != null) score += 1;
    if (hasContextMeta(ctxMeta)) score += 2;
    return score;
  }

  private static boolean hasContextMeta(ModelCallContextMetadata ctxMeta) {
    return ctxMeta != null
        && ((ctxMeta.compactionTier() != null && !ctxMeta.compactionTier().isBlank())
            || (ctxMeta.contextBreakdownJson() != null
                && !ctxMeta.contextBreakdownJson().isBlank()));
  }

  private static boolean hasS06Observation(
      dev.workbench.persistence.repository.view.ModelData model, ModelCallContextMetadata ctxMeta) {
    return model.localPrefixHitRatio() != null
        || model.vendorCacheHitTokens() != null
        || model.vendorCacheMissTokens() != null
        || model.vendorCacheWriteTokens() != null
        || model.prefixBreakBlockIndex() != null
        || (model.prefixSha256() != null && !model.prefixSha256().isBlank())
        || hasContextMeta(ctxMeta);
  }

  private static void addS06One(
      TeachingEvidenceIndex index,
      List<TeachingGenerator.Candidate> out,
      dev.workbench.persistence.repository.view.ModelData chosen) {
    var action = index.modelAction(chosen.id(), 0);
    String branch = TeachingEvidenceIndex.branch(action.scope());
    Double ratio = chosen.localPrefixHitRatio();
    Integer breakIndex = chosen.prefixBreakBlockIndex();
    Integer vendorHit = chosen.vendorCacheHitTokens();
    Integer vendorMiss = chosen.vendorCacheMissTokens();
    Integer vendorWrite = chosen.vendorCacheWriteTokens();
    String source = chosen.cacheBillingSource();
    String basisId =
        "b_s06_" + TeachingCodec.shortHash(24, "teaching.basis.s06.v1", index.runId, chosen.id());
    var basis =
        new BasisDto(
            basisId,
            action.actionId(),
            action.revision(),
            action.scope(),
            "CONTEXT_CACHE",
            "model:" + chosen.id() + ":cache",
            null,
            null,
            "OBSERVATION",
            "MODEL_CALL_OBSERVATION",
            COVERAGE_COMPLETE);
    int matched = ratio == null ? 0 : (int) Math.round(ratio * 4.0);
    String blockName = "UNKNOWN";
    if (breakIndex != null
        && breakIndex >= 0
        && breakIndex < PromptPrefixAnalyzer.BLOCK_NAMES.size()) {
      blockName = PromptPrefixAnalyzer.BLOCK_NAMES.get(breakIndex);
    }
    var draft =
        new Draft(
            "S06",
            TeachingCodec.join(
                "S06",
                "v1",
                index.runId,
                chosen.id(),
                ratio == null ? "" : Double.toString(ratio),
                breakIndex == null ? "" : breakIndex.toString(),
                vendorHit == null ? "" : vendorHit.toString()),
            "contextPrefixAndVendorCacheObservation",
            branch,
            action.actionId(),
            5,
            false,
            false,
            false,
            chosen.createdAt());
    draft.relatedActionIds.add(action.actionId());
    draft.addBase(basis);
    draft.relation = "OBSERVED";
    draft.dispatch = "UNKNOWN";
    draft.principleKey = "teaching.s06.principle";
    draft.mechanismKeys.add("teaching.mechanism.s06");
    draft.occurrenceIds.add("occ_s06_" + chosen.id());
    var matchedSlot = slot("matched", "COUNT", Integer.toString(matched), List.of(basisId));
    var ratioSlot = slot("ratio", "TEXT", ratio == null ? "" : s06Ratio(ratio), List.of(basisId));
    if (ratio != null) {
      draft.title = keyed("teaching.s06.title.prefixComparison", matchedSlot);
    } else if (vendorHit != null) {
      draft.title =
          keyed(
              "teaching.s06.title.vendorCache",
              slot("hit", "COUNT", Integer.toString(vendorHit), List.of(basisId)));
    } else if (vendorMiss != null || vendorWrite != null) {
      draft.title =
          keyed(
              "teaching.s06.title.vendorCacheUsage",
              slot(
                  "miss",
                  "COUNT",
                  vendorMiss == null ? "-" : vendorMiss.toString(),
                  List.of(basisId)),
              slot(
                  "write",
                  "COUNT",
                  vendorWrite == null ? "-" : vendorWrite.toString(),
                  List.of(basisId)));
    } else if (chosen.prefixSha256() != null || breakIndex != null) {
      draft.title = keyed("teaching.s06.title.prefixDigestOnly");
    } else {
      draft.title = keyed("teaching.s06.title.unrecorded");
    }
    draft.addMaterial(
        new MaterialDto(
            draft.materialId("modelCallCache"),
            "MODEL",
            keyed("teaching.material.modelCallCache"),
            keyed(
                "teaching.preview.s06Cache",
                slot("prefix", "TEXT", s06Text(chosen.prefixSha256(), 16), List.of(basisId)),
                slot("ratio", "TEXT", ratio == null ? "-" : s06Ratio(ratio), List.of(basisId)),
                slot(
                    "hit",
                    "TEXT",
                    vendorHit == null ? "-" : vendorHit.toString(),
                    List.of(basisId)),
                slot(
                    "miss",
                    "TEXT",
                    vendorMiss == null ? "-" : vendorMiss.toString(),
                    List.of(basisId)),
                slot(
                    "write",
                    "TEXT",
                    vendorWrite == null ? "-" : vendorWrite.toString(),
                    List.of(basisId)),
                slot(
                    "source",
                    "TEXT",
                    source == null || source.isBlank() ? "UNKNOWN" : source,
                    List.of(basisId))),
            List.of(basisId),
            "ACTION"));
    if (ratio != null) {
      draft.facts.add(keyed("teaching.s06.fact.localPrefixRatio", matchedSlot, ratioSlot));
      if (breakIndex == null) {
        draft.facts.add(keyed("teaching.s06.fact.prefixFullyMatched"));
      }
      draft.facts.add(keyed("teaching.s06.fact.prefixBlocks"));
    } else {
      draft.facts.add(
          keyed(
              chosen.prefixSha256() == null
                  ? "teaching.s06.fact.prefixNotRecorded"
                  : "teaching.s06.fact.firstCallNotZero"));
    }
    if (breakIndex != null) {
      draft.facts.add(
          keyed(
              "teaching.s06.fact.prefixBreak",
              slot("index", "COUNT", breakIndex.toString(), List.of(basisId)),
              slot("block", "ENUM", blockName, List.of(basisId))));
    }
    if (vendorHit != null) {
      draft.facts.add(
          keyed(
              "teaching.s06.fact.vendorCacheHit",
              slot("hit", "COUNT", vendorHit.toString(), List.of(basisId)),
              slot(
                  "source",
                  "TEXT",
                  source == null || source.isBlank() ? "UNKNOWN" : source,
                  List.of(basisId))));
    } else {
      draft.facts.add(
          keyed(
              "teaching.s06.fact.vendorCacheUnreported",
              slot(
                  "source",
                  "TEXT",
                  source == null || source.isBlank() ? "UNKNOWN" : source,
                  List.of(basisId))));
    }
    if (vendorMiss != null) {
      draft.facts.add(
          keyed(
              "teaching.s06.fact.vendorCacheMiss",
              slot("miss", "COUNT", vendorMiss.toString(), List.of(basisId)),
              slot(
                  "source",
                  "TEXT",
                  source == null || source.isBlank() ? "UNKNOWN" : source,
                  List.of(basisId))));
    }
    if (vendorWrite != null) {
      draft.facts.add(
          keyed(
              "teaching.s06.fact.vendorCacheWrite",
              slot("write", "COUNT", vendorWrite.toString(), List.of(basisId)),
              slot(
                  "source",
                  "TEXT",
                  source == null || source.isBlank() ? "UNKNOWN" : source,
                  List.of(basisId))));
    }
    boolean hasVendorCount = vendorHit != null || vendorMiss != null || vendorWrite != null;
    if (hasVendorCount && (vendorHit == null || vendorMiss == null || vendorWrite == null)) {
      draft.facts.add(keyed("teaching.s06.fact.vendorCacheCountsPartial"));
    }
    if (chosen.inputTokens() != null) {
      draft.facts.add(
          keyed(
              "teaching.s06.fact.inputTokens",
              slot("tokens", "COUNT", chosen.inputTokens().toString(), List.of(basisId))));
    }
    if (ratio != null || vendorHit != null) {
      draft.facts.add(keyed("teaching.s06.fact.localVendorSeparate"));
    }
    var ctxMeta = index.snapshot.contextMetadataByModelCall().get(chosen.id());
    ContextBreakdown breakdown = parseContextBreakdown(ctxMeta);
    String tierText =
        ctxMeta != null && ctxMeta.compactionTier() != null && !ctxMeta.compactionTier().isBlank()
            ? ctxMeta.compactionTier().strip()
            : (breakdown != null ? breakdown.appliedTier().name() : null);
    if (tierText != null) {
      draft.facts.add(
          keyed(
              "teaching.s06.fact.compactionTier",
              slot("tier", "ENUM", tierText, List.of(basisId))));
    }
    if (breakdown != null) {
      draft.facts.add(
          keyed(
              "teaching.s06.fact.contextBudget",
              slot("beforeTokens", "COUNT", Integer.toString(breakdown.beforeTokens()), List.of(basisId)),
              slot("afterTokens", "COUNT", Integer.toString(breakdown.totalEstimatedTokens()), List.of(basisId)),
              slot("limit", "COUNT", Integer.toString(breakdown.modelContextLimit()), List.of(basisId)),
              slot("savedTokens", "COUNT", Integer.toString(breakdown.savedTokens()), List.of(basisId)),
              slot("savedPercent", "COUNT", Integer.toString(breakdown.savedPercent()), List.of(basisId))));
      var detail = breakdown.detail();
      if (detail.tokensAfterL1() != null || detail.tokensAfterL2() != null) {
        draft.facts.add(
            keyed(
                "teaching.s06.fact.compactionStages",
                slot("before", "COUNT", Integer.toString(breakdown.beforeTokens()), List.of(basisId)),
                slot(
                    "afterL1",
                    "TEXT",
                    detail.tokensAfterL1() == null ? "-" : Integer.toString(detail.tokensAfterL1()),
                    List.of(basisId)),
                slot(
                    "afterL2",
                    "TEXT",
                    detail.tokensAfterL2() == null ? "-" : Integer.toString(detail.tokensAfterL2()),
                    List.of(basisId)),
                slot(
                    "final",
                    "COUNT",
                    Integer.toString(breakdown.totalEstimatedTokens()),
                    List.of(basisId))));
      }
      if (!detail.offloads().isEmpty()
          || detail.mergedMessageCount() > 0
          || !detail.protectedToolCallIds().isEmpty()) {
        draft.facts.add(
            keyed(
                "teaching.s06.fact.compactionActions",
                slot("offloads", "COUNT", Integer.toString(detail.offloads().size()), List.of(basisId)),
                slot("merged", "COUNT", Integer.toString(detail.mergedMessageCount()), List.of(basisId)),
                slot(
                    "protectedPairs",
                    "COUNT",
                    Integer.toString(detail.protectedToolCallIds().size()),
                    List.of(basisId))));
      }
      if (!breakdown.segmentTokens().isEmpty()) {
        var sortedSegments = new TreeMap<>(breakdown.segmentTokens());
        var parts = new ArrayList<String>(sortedSegments.size());
        for (var entry : sortedSegments.entrySet()) {
          parts.add(entry.getKey() + "=" + entry.getValue());
        }
        draft.facts.add(
            keyed(
                "teaching.s06.fact.segmentBreakdown",
                slot("segments", "TEXT", String.join(", ", parts), List.of(basisId))));
      }
    }
    draft.limits.add(keyed("teaching.s06.limit.localBlockOnly"));
    draft.limits.add(keyed("teaching.s06.limit.cacheNotSavings"));
    if (breakdown != null) {
      draft.limits.add(keyed("teaching.s06.limit.estimatedTokensNotVendor"));
    } else {
      draft.limits.add(keyed("teaching.s06.limit.contextCompositionMissing"));
      draft.limits.add(keyed("teaching.s06.limit.noCompactionInference"));
    }
    if (ratio != null && vendorHit != null) {
      var options =
          List.of(
              new Option(
                  "LOCAL_NOT_VENDOR",
                  "teaching.s06.choice.localNotVendor",
                  List.of(),
                  List.of(),
                  List.of()),
              new Option(
                  "RATIO_IS_VENDOR_RATE",
                  "teaching.s06.choice.ratioIsVendorRate",
                  List.of(),
                  List.of(),
                  List.of()),
              new Option(
                  "PREFIX_PROVES_SAVINGS",
                  "teaching.s06.choice.prefixProvesSavings",
                  List.of(),
                  List.of(),
                  List.of()));
      var correct =
          List.of(keyed("teaching.s06.feedback.localNotVendorCorrect", matchedSlot, ratioSlot));
      var wrong = new LinkedHashMap<String, List<KeyedDto>>();
      for (var key : List.of("RATIO_IS_VENDOR_RATE", "PREFIX_PROVES_SAVINGS")) {
        wrong.put(
            key,
            List.of(keyed("teaching.s06.feedback.localNotVendorWrong", matchedSlot, ratioSlot)));
      }
      var pair =
          TeachingPromptSupport.build(
              TeachingCodec.join("prompt.S06.v1", index.runId, chosen.id()),
              RULE_VERSION,
              "LOCATE",
              keyed("teaching.s06.question.localVsVendor"),
              options,
              "LOCAL_NOT_VENDOR",
              null,
              correct,
              wrong,
              List.of(),
              correct,
              List.of(basisId));
      draft.plan = pair.plan();
      draft.guidedPrompt = pair.guided();
      draft.independentPrompt = pair.independent();
    }
    draft.ready = true;
    out.add(draft.build());
  }

  private static ContextBreakdown parseContextBreakdown(ModelCallContextMetadata ctxMeta) {
    if (ctxMeta == null
        || ctxMeta.contextBreakdownJson() == null
        || ctxMeta.contextBreakdownJson().isBlank()) {
      return null;
    }
    try {
      return JSON.readValue(ctxMeta.contextBreakdownJson(), ContextBreakdown.class);
    } catch (Exception ignored) {
      // 损坏或旧版本不兼容 JSON 静默降级为无分段明细，绝不阻断教学卡片渲染。
      return null;
    }
  }

  private static String s06Ratio(Double ratio) {
    if (ratio == null) return "";
    if (ratio == Math.rint(ratio)) return Long.toString(ratio.longValue());
    return Double.toString(ratio);
  }

  private static String s06Text(String value, int max) {
    if (value == null || value.isBlank()) return "-";
    return TeachingCodec.shortValue(value, max);
  }

  // ---------------------------------------------------------------------------------------------
  // S07 · 记忆注入（只讲装配快照中真实列入 memoryMatches 的记录；候选/淘汰/正文仍未记录）
  // ---------------------------------------------------------------------------------------------

  static void addS07(TeachingEvidenceIndex index, List<TeachingGenerator.Candidate> out) {
    for (var assembly : index.snapshot.assemblies()) {
      if (assembly == null
          || assembly.agentId() == null
          || assembly.agentId().isBlank()
          || assembly.memoryMatches() == null
          || assembly.memoryMatches().isEmpty()) continue;
      var matches = assembly.memoryMatches();
      for (var match : matches) {
        if (match == null || match.memoryId() == null || match.memoryId().isBlank()) continue;
        var anchor = TeachingScheduleAssemblyRules.s02Anchor(index, assembly.agentId());
        if (anchor == null) continue;
        String recordedAt = assembly.recordedAt() == null ? "" : assembly.recordedAt();
        String memoryId = match.memoryId();
        String memoryType =
            match.memoryType() == null || match.memoryType().isBlank()
                ? "UNKNOWN"
                : match.memoryType();
        String basisId =
            "b_mem_"
                + TeachingCodec.shortHash(
                    24,
                    "teaching.basis.s07.v1",
                    index.runId,
                    assembly.agentId(),
                    memoryId,
                    Integer.toString(match.version()),
                    recordedAt);
        var basis =
            new BasisDto(
                basisId,
                anchor.actionId(),
                anchor.revision(),
                anchor.scope(),
                "MEMORY",
                "memory:" + assembly.agentId() + ":" + memoryId + ":v" + match.version(),
                null,
                null,
                "ACTION",
                "ASSEMBLY_RECORD",
                COVERAGE_COMPLETE);
        var draft =
            new Draft(
                "S07",
                TeachingCodec.join(
                    "S07",
                    "v1",
                    index.runId,
                    assembly.agentId(),
                    memoryId,
                    Integer.toString(match.version()),
                    Double.toString(match.score())),
                "memoryInjectedFromFrozenAssembly",
                TeachingEvidenceIndex.branch(anchor.scope()),
                anchor.actionId(),
                5,
                false,
                false,
                false,
                assembly.recordedAt());
        draft.relatedActionIds.add(anchor.actionId());
        draft.addBase(basis);
        draft.relation = "OBSERVED";
        draft.dispatch = "UNKNOWN";
        draft.principleKey = "teaching.s07.principle";
        draft.mechanismKeys.add("teaching.mechanism.s07");
        draft.occurrenceIds.add("occ_mem_" + memoryId);
        draft.title = keyed("teaching.s07.title.injected");
        String scoreText = String.format(java.util.Locale.ROOT, "%.4f", match.score());
        var scoreSlot = slot("score", "TEXT", scoreText, List.of(basisId));
        var typeSlot = slot("type", "ENUM", memoryType, List.of(basisId));
        var versionSlot =
            slot("version", "COUNT", Integer.toString(match.version()), List.of(basisId));
        draft.addMaterial(
            new MaterialDto(
                draft.materialId("memoryMatch"),
                "MEMORY",
                keyed("teaching.material.memoryMatch"),
                keyed(
                    "teaching.preview.memoryMatch",
                    slot("memory", "TEXT", memoryId, List.of(basisId)),
                    typeSlot,
                    versionSlot,
                    scoreSlot),
                List.of(basisId),
                "ACTION"));
        draft.facts.add(
            keyed(
                "teaching.s07.fact.memoryId", slot("memory", "TEXT", memoryId, List.of(basisId))));
        draft.facts.add(keyed("teaching.s07.fact.memoryTypeVersion", typeSlot, versionSlot));
        draft.facts.add(keyed("teaching.s07.fact.memoryScore", scoreSlot));
        if (match.matchedReason() != null && !match.matchedReason().isBlank()) {
          draft.facts.add(
              keyed(
                  "teaching.s07.fact.memoryRecallReason",
                  slot("reason", "TEXT", match.matchedReason(), List.of(basisId))));
        } else {
          draft.facts.add(keyed("teaching.s07.fact.memoryReasonNotRecorded"));
        }
        draft.facts.add(keyed("teaching.s07.fact.memoryInjectedFromAdapter"));
        if (matches.size() > 1) {
          draft.facts.add(
              keyed(
                  "teaching.s07.fact.otherMemoryMatches",
                  slot("count", "COUNT", Integer.toString(matches.size() - 1), List.of(basisId))));
        }
        var auditRows = index.snapshot.memoryAuditCandidates();
        boolean hasAudit = auditRows != null && !auditRows.isEmpty();
        if (hasAudit) {
          var matchedAudit =
              auditRows.stream()
                  .filter(
                      c ->
                          memoryId.equals(c.memoryId())
                              && c.memoryVersion() == match.version())
                  .findFirst()
                  .orElse(null);
          if (matchedAudit != null
              && matchedAudit.contentExcerpt() != null
              && !matchedAudit.contentExcerpt().isBlank()) {
            draft.facts.add(
                keyed(
                    "teaching.s07.fact.contentExcerpt",
                    slot("excerpt", "TEXT", matchedAudit.contentExcerpt(), List.of(basisId))));
          }
          long injectedCount =
              auditRows.stream().filter(c -> "INJECTED".equals(c.disposition())).count();
          var dropped =
              auditRows.stream()
                  .filter(c -> !"INJECTED".equals(c.disposition()))
                  .sorted(
                      Comparator.comparingDouble(
                              dev.workbench.store.TeachingSnapshot.MemoryAuditCandidateFact
                                  ::totalScore)
                          .reversed()
                          .thenComparing(
                              dev.workbench.store.TeachingSnapshot.MemoryAuditCandidateFact::id))
                  .toList();
          draft.facts.add(
              keyed(
                  "teaching.s07.fact.candidateSummary",
                  slot("total", "COUNT", Integer.toString(auditRows.size()), List.of(basisId)),
                  slot("injected", "COUNT", Long.toString(injectedCount), List.of(basisId)),
                  slot("dropped", "COUNT", Integer.toString(dropped.size()), List.of(basisId))));
          for (int di = 0; di < Math.min(3, dropped.size()); di++) {
            var row = dropped.get(di);
            String dScore = String.format(Locale.ROOT, "%.4f", row.totalScore());
            draft.facts.add(
                keyed(
                    "teaching.s07.fact.droppedCandidateRow",
                    slot("rank", "COUNT", Integer.toString(di + 1), List.of(basisId)),
                    slot("memory", "TEXT", row.memoryId(), List.of(basisId)),
                    slot("score", "TEXT", dScore, List.of(basisId)),
                    slot("disposition", "ENUM", row.disposition(), List.of(basisId)),
                    slot(
                        "reason",
                        "TEXT",
                        row.reasonCode() == null || row.reasonCode().isBlank()
                            ? "UNKNOWN"
                            : row.reasonCode(),
                        List.of(basisId)),
                    slot(
                        "excerpt",
                        "TEXT",
                        row.contentExcerpt() == null || row.contentExcerpt().isBlank()
                            ? "-"
                            : row.contentExcerpt(),
                        List.of(basisId))));
          }
          draft.limits.add(keyed("teaching.s07.limit.scoreNotImpact"));
        } else {
          draft.limits.add(keyed("teaching.s07.limit.noCandidates"));
          draft.limits.add(keyed("teaching.s07.limit.noContent"));
          draft.limits.add(keyed("teaching.s07.limit.scoreNotImpact"));
        }
        var options =
            List.of(
                new Option(
                    "INJECTED_RECORDED",
                    "teaching.s07.choice.injectedRecorded",
                    List.of(),
                    List.of(),
                    List.of()),
                new Option(
                    "NO_OTHER_CANDIDATE",
                    "teaching.s07.choice.noOtherCandidate",
                    List.of(),
                    List.of(),
                    List.of()),
                new Option(
                    "HIGHER_SCORE_MORE_IMPACT",
                    "teaching.s07.choice.higherScoreMoreImpact",
                    List.of(),
                    List.of(),
                    List.of()));
        var correct = List.of(keyed("teaching.s07.feedback.injectedRecordedCorrect"));
        var wrong = new LinkedHashMap<String, List<KeyedDto>>();
        for (var key : List.of("NO_OTHER_CANDIDATE", "HIGHER_SCORE_MORE_IMPACT")) {
          wrong.put(key, List.of(keyed("teaching.s07.feedback.injectedRecordedWrong")));
        }
        var pair =
            TeachingPromptSupport.build(
                TeachingCodec.join(
                    "prompt.S07.v1",
                    index.runId,
                    assembly.agentId(),
                    memoryId,
                    Integer.toString(match.version())),
                RULE_VERSION,
                "LOCATE",
                keyed("teaching.s07.question.whatProves"),
                options,
                "INJECTED_RECORDED",
                null,
                correct,
                wrong,
                List.of(),
                correct,
                List.of(basisId));
        draft.plan = pair.plan();
        draft.guidedPrompt = pair.guided();
        draft.independentPrompt = pair.independent();
        draft.ready = true;
        out.add(draft.build());
      }
    }
  }
}
