package dev.workbench.delivery.reader;

import dev.workbench.delivery.reader.ReaderDtos.FieldAnchorDto;
import dev.workbench.delivery.reader.ReaderDtos.ScopeDto;
import dev.workbench.delivery.reader.TeachingDtos.BasisDto;
import dev.workbench.delivery.reader.TeachingDtos.KeyedDto;
import dev.workbench.delivery.reader.TeachingDtos.MaterialDto;
import dev.workbench.delivery.reader.TeachingDtos.PromptDto;
import dev.workbench.delivery.reader.TeachingDtos.SlotDto;
import dev.workbench.delivery.reader.TeachingDtos.TeachingCardDto;
import dev.workbench.delivery.reader.TeachingEvidenceIndex.ActionRef;
import dev.workbench.framework.tool.ResourceVersion;
import dev.workbench.persistence.repository.view.ToolData;
import dev.workbench.store.ReaderProjectionStore.BlockView;
import dev.workbench.store.ReaderProjectionStore.RecordView;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/** 教学规则共享常量、基础值对象、证据构建与草稿构造器。 */
final class TeachingRuleSupport {
  private TeachingRuleSupport() {}

  static final String RULE_VERSION = "1";
  static final String COVERAGE_COMPLETE = "COMPLETE";

  // ---------------------------------------------------------------------------------------------
  // 索引辅助
  // ---------------------------------------------------------------------------------------------

  record Md(
      String callId,
      int ordinal,
      RecordView input,
      RecordView output,
      boolean ambiguous,
      boolean responded,
      boolean partialOutput) {}

  static List<Md> dispatches(TeachingEvidenceIndex index) {
    var keys = new ArrayList<String[]>();
    var seen = new LinkedHashSet<String>();
    for (var rec : index.recordsInTrustedOrder) {
      if (!"MODEL_CALL".equals(rec.sourceKind())) continue;
      String key = TeachingCodec.join(rec.sourceId(), Integer.toString(rec.dispatchOrdinal()));
      if (seen.add(key))
        keys.add(new String[] {rec.sourceId(), Integer.toString(rec.dispatchOrdinal())});
    }
    keys.sort(
        Comparator.comparing((String[] k) -> k[0], TeachingRules::compareUtf8)
            .thenComparingInt(k -> Integer.parseInt(k[1])));
    var result = new ArrayList<Md>();
    for (var key : keys) {
      int ordinal = Integer.parseInt(key[1]);
      var grouped = index.modelRecordsByDispatch(key[0], ordinal);
      var inputs = grouped.getOrDefault("INPUT", List.of());
      var outputs = grouped.getOrDefault("OUTPUT", List.of());
      boolean ambiguous = inputs.size() > 1 || outputs.size() > 1;
      RecordView input = inputs.size() == 1 ? inputs.getFirst() : null;
      RecordView output = outputs.size() == 1 ? outputs.getFirst() : null;
      boolean responded =
          input != null && output != null && TeachingEvidenceIndex.sameScope(input, output);
      if (input != null && output != null && !responded) output = null;
      boolean partial =
          responded
              && (!"COMPLETE".equals(output.captureState())
                  || index.blocks(output.recordId(), output.revision()).stream()
                      .anyMatch(b -> !"COMPLETE".equalsIgnoreCase(String.valueOf(b.coverage()))));
      result.add(new Md(key[0], ordinal, input, output, ambiguous, responded, partial));
    }
    return result;
  }

  static BlockView lastUserText(TeachingEvidenceIndex index, RecordView record) {
    BlockView found = null;
    for (var block : index.blocks(record.recordId(), record.revision())) {
      if ("USER".equalsIgnoreCase(block.role()) && "TEXT".equals(block.blockKind())) found = block;
    }
    return found;
  }

  static BlockView firstAssistantText(TeachingEvidenceIndex index, RecordView record) {
    for (var block : index.blocks(record.recordId(), record.revision())) {
      if ("ASSISTANT".equalsIgnoreCase(block.role()) && "TEXT".equals(block.blockKind()))
        return block;
    }
    return null;
  }

  // ---------------------------------------------------------------------------------------------
  // 卡片草稿与引用构造
  // ---------------------------------------------------------------------------------------------

  static KeyedDto keyed(String key, SlotDto... slots) {
    return new KeyedDto(key, List.of(slots));
  }

  static SlotDto slot(String name, String kind, String value, List<String> basisIds) {
    if (value == null) throw new IllegalStateException("动态槽位值不能为空：" + name);
    if (basisIds == null || basisIds.isEmpty()) {
      throw new IllegalStateException("动态槽位缺少可核对引用：" + name);
    }
    return new SlotDto(name, kind, value, List.copyOf(new LinkedHashSet<>(basisIds)));
  }

  static String normalizedCoverage(BlockView block) {
    String raw = block.coverage() == null ? "" : block.coverage().toUpperCase(Locale.ROOT);
    return switch (raw) {
      case "COMPLETE", "PARTIAL", "MASKED" -> raw;
      default -> "UNKNOWN";
    };
  }

  static String rawRole(BlockView block) {
    if (block.role() != null && !block.role().isBlank())
      return block.role().toUpperCase(Locale.ROOT);
    if (Set.of("TOOL_RESULT", "TOOL_ARGS", "TOOL_USE").contains(block.blockKind())) return "TOOL";
    return "UNKNOWN";
  }

  static String rawCaptionKey(String role) {
    return switch (role == null ? "" : role.toUpperCase(Locale.ROOT)) {
      case "USER" -> "teaching.material.raw.user";
      case "ASSISTANT" -> "teaching.material.raw.assistant";
      case "SYSTEM" -> "teaching.material.raw.system";
      case "TOOL" -> "teaching.material.raw.tool";
      default -> "teaching.material.raw.other";
    };
  }

  static BasisDto blockBasis(RecordView rec, BlockView block, ActionRef action) {
    String id =
        "b_blk_"
            + TeachingCodec.shortHash(
                24,
                "teaching.basis.block.v1",
                rec.recordId(),
                Integer.toString(rec.revision()),
                block.blockId());
    String coverage = normalizedCoverage(block);
    var anchor =
        new FieldAnchorDto(
            rec.recordId() + "@" + rec.revision() + "#" + block.blockId(),
            rec.recordId(),
            rec.revision(),
            rec.direction(),
            block.blockId(),
            coverage,
            true,
            null,
            List.of(),
            block.startByte() == null ? null : Long.toString(block.startByte()),
            block.endByte() == null ? null : Long.toString(block.endByte()),
            null);
    return new BasisDto(
        id,
        action.actionId(),
        action.revision(),
        new ScopeDto(
            rec.planVersionId(),
            rec.nodeId(),
            rec.attemptId(),
            rec.agentId(),
            TeachingEvidenceIndex.branch(rec)),
        "BLOCK",
        null,
        anchor,
        null,
        "PARENT",
        block.blockKind(),
        coverage);
  }

  static BasisDto eventBasis(
      ActionRef action, String occurrenceId, String representation, String coverage) {
    String id =
        "b_evt_"
            + TeachingCodec.shortHash(
                24,
                "teaching.basis.event.v1",
                action.actionId(),
                Integer.toString(action.revision()),
                occurrenceId);
    return new BasisDto(
        id,
        action.actionId(),
        action.revision(),
        action.scope(),
        "EVENT",
        occurrenceId,
        null,
        null,
        "ACTION",
        representation,
        coverage);
  }

  static BasisDto checkBasis(ActionRef action, String gate) {
    String occurrence = "gateway:" + gate;
    String id =
        "b_chk_"
            + TeachingCodec.shortHash(
                24,
                "teaching.basis.check.v1",
                action.actionId(),
                Integer.toString(action.revision()),
                gate);
    return new BasisDto(
        id,
        action.actionId(),
        action.revision(),
        action.scope(),
        "CHECK",
        occurrence,
        null,
        null,
        "ACTION",
        "GATEWAY_CHECK",
        COVERAGE_COMPLETE);
  }

  static BasisDto recordBasis(RecordView rec, ActionRef action, String representation) {
    String id =
        "b_rec_"
            + TeachingCodec.shortHash(
                24,
                "teaching.basis.record.v1",
                rec.recordId(),
                Integer.toString(rec.revision()),
                representation);
    String coverage =
        rec.captureState() == null || rec.captureState().isBlank() ? "UNKNOWN" : rec.captureState();
    var anchor =
        new FieldAnchorDto(
            rec.recordId() + "@" + rec.revision(),
            rec.recordId(),
            rec.revision(),
            rec.direction(),
            null,
            coverage,
            true,
            null,
            List.of(),
            "0",
            Long.toString(rec.storedBytes()),
            null);
    return new BasisDto(
        id,
        action.actionId(),
        action.revision(),
        new ScopeDto(
            rec.planVersionId(),
            rec.nodeId(),
            rec.attemptId(),
            rec.agentId(),
            TeachingEvidenceIndex.branch(rec)),
        "RECORD",
        null,
        anchor,
        null,
        "RECORD",
        representation,
        coverage);
  }

  /**
   * 仅当密码学 SHA-256 精确匹配到同一运行内完整可读的写前 {@code READ RESULT} 与本次 {@code WRITE INPUT} 两条记录时，
   * 才挂载写前/写后材料（供前端 {@code WriteInlineDiffSection} 拉取原文做行级 Diff）。绝不靠文件名或时间顺序猜测。
   */
  static void attachWriteDiffMaterials(
      Draft draft,
      TeachingEvidenceIndex index,
      ToolData writeTool,
      ActionRef writeAction,
      String beforeSha256,
      String targetPath) {
    if (writeTool == null
        || writeTool.id() == null
        || beforeSha256 == null
        || beforeSha256.isBlank()) {
      return;
    }
    String needle = beforeSha256.strip().toLowerCase(Locale.ROOT);
    if (!needle.matches("[0-9a-f]{64}")) return;

    RecordView writeInputRec = findCompleteToolRecord(index, writeTool.id(), "INPUT");
    if (writeInputRec == null) return;

    ToolData matchingReadTool = null;
    RecordView readResultRec = null;
    for (var tool : index.tools.values()) {
      if (tool == null || tool.id() == null || index.ambiguousToolIds.contains(tool.id())) continue;
      if (!"READ".equals(TeachingProjection.effect(tool.toolName()))) continue;
      if (tool.resourceVersion() == null || tool.resourceVersion().isBlank()) continue;
      Map<String, String> versions;
      try {
        versions = ResourceVersion.decode(tool.resourceVersion());
      } catch (IllegalArgumentException ignored) {
        continue;
      }
      boolean matched =
          targetPath != null && !targetPath.isBlank()
              ? needle.equalsIgnoreCase(versions.get(targetPath))
              : versions.values().stream().anyMatch(needle::equalsIgnoreCase);
      if (!matched) continue;
      RecordView candidateRec = findCompleteToolRecord(index, tool.id(), "RESULT");
      if (candidateRec != null) {
        matchingReadTool = tool;
        readResultRec = candidateRec;
        break;
      }
    }
    if (matchingReadTool == null || readResultRec == null) return;

    var readAction = index.toolAction(matchingReadTool.id());
    var beforeBasis = recordBasis(readResultRec, readAction, "TOOL_RESULT");
    var afterBasis = recordBasis(writeInputRec, writeAction, "TOOL_INPUT");
    draft.addBase(beforeBasis);
    draft.addBase(afterBasis);
    draft.relatedActionIds.add(readAction.actionId());
    draft.addMaterial(
        new MaterialDto(
            draft.materialId("writeBeforeFile:" + writeTool.id()),
            "TOOL",
            keyed("teaching.material.writeBeforeFile"),
            keyed(
                "teaching.preview.excerpt",
                slot(
                    "text",
                    "TEXT",
                    "sha256:" + TeachingCodec.digestPrefix(needle, 12),
                    List.of(beforeBasis.id()))),
            List.of(beforeBasis.id()),
            "CODE"));
    draft.addMaterial(
        new MaterialDto(
            draft.materialId("writeAfterSubmit:" + writeTool.id()),
            "TOOL",
            keyed("teaching.material.writeAfterSubmit"),
            null,
            List.of(afterBasis.id()),
            "CODE"));
  }

  private static RecordView findCompleteToolRecord(
      TeachingEvidenceIndex index, String toolCallId, String direction) {
    RecordView best = null;
    for (var rec : index.recordsInTrustedOrder) {
      if (!"TOOL_CALL".equals(rec.sourceKind())
          || !toolCallId.equals(rec.sourceId())
          || !direction.equals(rec.direction())
          || !"COMPLETE".equals(rec.captureState())) {
        continue;
      }
      if (best == null
          || rec.revision() > best.revision()
          || (rec.revision() == best.revision()
              && TeachingRules.compareUtf8(rec.recordId(), best.recordId()) < 0)) {
        best = rec;
      }
    }
    return best;
  }

  static MaterialDto blockMaterial(
      Draft draft,
      RecordView rec,
      BlockView block,
      ActionRef action,
      String roleSlot,
      String guidedCaptionKey,
      String openAs) {
    var basis = blockBasis(rec, block, action);
    draft.addBase(basis);
    var material =
        new MaterialDto(
            draft.materialId(roleSlot),
            rawRole(block),
            keyed(guidedCaptionKey),
            null,
            List.of(basis.id()),
            openAs);
    draft.addMaterial(material);
    return material;
  }

  static final class Draft {
    final String ruleKey;
    final String subjectKey;
    final String predicate;
    final String branchId;
    final String anchorActionId;
    int priority;
    boolean targetDirect;
    boolean twoSided;
    boolean concreteDiff;
    boolean ready;
    String observedOrder;
    String relation = "NOT_APPLICABLE";
    String dispatch;
    String principleKey;
    String experiment;
    String neutralTitleKey = "teaching.independent.title";
    final List<String> proofs = new ArrayList<>();
    final Set<String> relatedActionIds = new LinkedHashSet<>();
    final Map<String, BasisDto> bases = new LinkedHashMap<>();
    final List<MaterialDto> materials = new ArrayList<>();
    final List<MaterialDto> independentMaterials = new ArrayList<>();
    final List<KeyedDto> facts = new ArrayList<>();
    final List<KeyedDto> limits = new ArrayList<>();
    final List<String> mechanismKeys = new ArrayList<>();
    final List<String> occurrenceIds = new ArrayList<>();
    KeyedDto title;
    PromptDto guidedPrompt;
    PromptDto independentPrompt;
    TeachingPromptSupport.Plan plan;

    Draft(
        String ruleKey,
        String subjectKey,
        String predicate,
        String branchId,
        String anchorActionId,
        int priority,
        boolean targetDirect,
        boolean twoSided,
        boolean concreteDiff,
        String observedOrder) {
      this.ruleKey = ruleKey;
      this.subjectKey = subjectKey;
      this.predicate = predicate;
      this.branchId = branchId == null ? "main" : branchId;
      this.anchorActionId = anchorActionId;
      this.priority = priority;
      this.targetDirect = targetDirect;
      this.twoSided = twoSided;
      this.concreteDiff = concreteDiff;
      this.observedOrder = observedOrder;
    }

    Draft addBase(BasisDto basis) {
      bases.putIfAbsent(basis.id(), basis);
      return this;
    }

    void addMaterial(MaterialDto material) {
      materials.add(material);
      independentMaterials.add(
          new MaterialDto(
              material.id(),
              material.role(),
              keyed(rawCaptionKey(material.role())),
              material.preview(),
              material.basisIds(),
              material.openAs()));
    }

    String materialId(String roleSlot) {
      return "m_"
          + TeachingCodec.shortHash(
              24, "teaching.material.v1", ruleKey, subjectKey, predicate, roleSlot);
    }

    void proof(String role, String... parts) {
      var all = new ArrayList<String>();
      all.add(role);
      all.addAll(Arrays.asList(parts));
      proofs.add(TeachingCodec.join(all.toArray(String[]::new)));
    }

    TeachingGenerator.Candidate build() {
      var semanticParts = new ArrayList<String>();
      semanticParts.add("teaching.rule.v1");
      semanticParts.add(ruleKey);
      semanticParts.add(RULE_VERSION);
      semanticParts.add(subjectKey);
      semanticParts.add(predicate);
      semanticParts.addAll(proofs);
      String semanticKey = TeachingCodec.join(semanticParts.toArray(String[]::new));
      String cardId = "card_" + TeachingCodec.shortHash(32, "teaching.card.v1", semanticKey);
      var baseList = List.copyOf(bases.values());
      var guided =
          new TeachingCardDto(
              cardId,
              ruleKey,
              title,
              anchorActionId,
              RULE_VERSION,
              List.copyOf(materials),
              baseList,
              relation,
              dispatch,
              List.copyOf(facts),
              List.copyOf(limits),
              List.copyOf(mechanismKeys),
              List.copyOf(occurrenceIds),
              guidedPrompt,
              principleKey,
              experiment);
      var independent =
          new TeachingCardDto(
              cardId,
              ruleKey,
              keyed(neutralTitleKey),
              anchorActionId,
              RULE_VERSION,
              List.copyOf(independentMaterials),
              baseList,
              relation,
              dispatch,
              List.of(),
              List.of(),
              List.of(),
              List.of(),
              independentPrompt,
              null,
              null);
      return new TeachingGenerator.Candidate(
          ruleKey,
          1,
          semanticKey,
          subjectKey,
          branchId,
          anchorActionId,
          Set.copyOf(relatedActionIds),
          priority,
          targetDirect,
          twoSided,
          concreteDiff,
          observedOrder,
          guided,
          independent,
          plan,
          ready);
    }
  }
}
