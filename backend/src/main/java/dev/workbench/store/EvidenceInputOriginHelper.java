package dev.workbench.store;

import dev.workbench.store.EvidenceLedgerService.PublishedRecord;
import dev.workbench.framework.trace.EvidenceCaptureModels.CapturedOrigin;
import dev.workbench.framework.trace.Scope;
import dev.workbench.persistence.entity.EvidenceBlockEntity;
import dev.workbench.persistence.entity.ReaderInputOriginEntity;
import dev.workbench.persistence.repository.ReaderInputOriginRepository;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/** B 批输入来源元数据落库与同批 A/B/A、跨批异载荷永久 CONFLICT 撤回协作者。 */
final class EvidenceInputOriginHelper {
  private EvidenceInputOriginHelper() {}

  /**
   * B 批写入保守切片：只接受已定位到本次真实 USER 输入块、由同一输入构造产生的单依赖 DERIVED_FROM 提示。
   * 目标块必须属于刚发布的记录/修订；键为版本化长度分隔摘要，同键异载荷不覆盖、不任选。
   */
  static void persistInputOrigins(
      ReaderInputOriginRepository inputOrigins,
      Scope scope,
      PublishedRecord published,
      Map<String, EvidenceBlockEntity> blockByPos,
      List<CapturedOrigin> captured) {
    if (inputOrigins == null || captured == null || captured.isEmpty()) return;
    if (scope == null || scope.runId() == null || scope.attemptId() == null) return;
    if (captured.size() > 256) return;
    var perTarget = new LinkedHashMap<String, Integer>();
    for (var origin : captured) {
      if (origin == null) continue;
      perTarget.merge(origin.messageIndex() + ":" + origin.blockIndex(), 1, Integer::sum);
    }
    if (perTarget.values().stream().anyMatch(count -> count > 64)) return;
    var proposed = new LinkedHashMap<String, ReaderInputOriginEntity>();
    var conflictedKeys = new LinkedHashSet<String>();
    for (var origin : captured) {
      if (origin == null) continue;
      if (!scope.attemptId().equals(origin.receiverAttemptId())) continue;
      if (!"DERIVED_FROM".equals(origin.relationKind())
          && !"CONFLICT".equals(origin.relationKind())) continue;
      boolean textField =
          "RESULT".equals(origin.fieldKind()) || "EVIDENCE".equals(origin.fieldKind());
      boolean textSource =
          "WORKFLOW_ATTEMPT".equals(origin.sourceKind())
              || "SYSTEM_CHECK".equals(origin.sourceKind());
      // 工具回执引用独立成行：来源执行标识是上游 toolCallId，依赖节点必须与其来源节点一致。
      boolean toolReference =
          "TOOL_EVIDENCE".equals(origin.fieldKind())
              && "TOOL_CALL".equals(origin.sourceKind())
              && origin.dependencyNodeId() != null
              && origin.dependencyNodeId().equals(origin.sourceNodeId());
      if (!(textField && textSource) && !toolReference) continue;
      if (!"TOOL_CALL".equals(origin.sourceKind()) && "TOOL_EVIDENCE".equals(origin.fieldKind()))
        continue;
      if ("TOOL_CALL".equals(origin.sourceKind()) && !toolReference) continue;
      if (origin.receiptKey() != null && origin.receiptKey().length() > 128) continue;
      if (origin.schemaVersion() != 1 || origin.inputOrdinal() < 0) continue;
      var target = blockByPos.get(origin.messageIndex() + ":" + origin.blockIndex());
      if (target == null
          || !"USER".equals(target.getRole())
          || !"TEXT".equals(target.getBlockKind())
          || target.getBlockId() == null) continue;
      if (origin.dependencyNodeId() == null
          || origin.sourceNodeId() == null
          || origin.sourceExecutionId() == null) continue;
      String key =
          inputOriginKey(
              scope.runId(),
              published.recordId(),
              published.revision(),
              target.getBlockId(),
              origin.receiverAttemptId(),
              origin.dependencyNodeId(),
              origin.sourceKind(),
              origin.sourceNodeId(),
              origin.sourceExecutionId(),
              origin.inputOrdinal(),
              origin.fieldKind(),
              origin.schemaVersion());
      var entity =
          new ReaderInputOriginEntity(
              key,
              scope.runId(),
              published.recordId(),
              published.revision(),
              target.getBlockId(),
              origin.receiverAttemptId(),
              origin.dependencyNodeId(),
              origin.sourceKind(),
              origin.sourceNodeId(),
              origin.sourceExecutionId(),
              origin.inputOrdinal(),
              origin.fieldKind(),
              "CONFLICT".equals(origin.relationKind()) ? null : origin.receiptKey(),
              origin.relationKind(),
              origin.schemaVersion());
      if (conflictedKeys.contains(key)) continue;
      if ("CONFLICT".equals(entity.getRelationKind())) {
        conflictedKeys.add(key);
        proposed.put(key, conflictedOrigin(entity));
        continue;
      }
      var previous = proposed.get(key);
      if (previous != null) {
        if (!sameOriginPayload(previous, entity)) {
          // 同批出现同键异载荷：立即替换为 CONFLICT 标记并锁定该键，防止 A/B/A 第三条恢复 DERIVED_FROM。
          conflictedKeys.add(key);
          proposed.put(key, conflictedOrigin(previous));
        }
      } else {
        proposed.put(key, entity);
      }
    }
    if (proposed.isEmpty()) return;
    var existing = inputOrigins.findAllById(proposed.keySet());
    var toSave = new ArrayList<ReaderInputOriginEntity>();
    var existingByKey = new LinkedHashMap<String, ReaderInputOriginEntity>();
    for (var row : existing) existingByKey.put(row.getOriginKey(), row);
    for (var entry : proposed.entrySet()) {
      var candidate = entry.getValue();
      var prior = existingByKey.get(entry.getKey());
      if (prior == null) {
        toSave.add(candidate);
      } else if ("CONFLICT".equals(prior.getRelationKind())) {
        // 已落库的 CONFLICT 永久保留，绝不被后续写覆盖回 DERIVED_FROM。
      } else if ("CONFLICT".equals(candidate.getRelationKind())
          || !sameOriginPayload(prior, candidate)) {
        // 跨批同键异载荷或同批已冲突：撤掉争议绑定并在同修订保留 CONFLICT 标记。
        toSave.add(conflictedOrigin(prior));
      }
      // prior != null 且非冲突且载荷完全一致时幂等跳过。
    }
    if (!toSave.isEmpty()) inputOrigins.saveAll(toSave);
  }

  private static ReaderInputOriginEntity conflictedOrigin(ReaderInputOriginEntity base) {
    return new ReaderInputOriginEntity(
        base.getOriginKey(),
        base.getRunId(),
        base.getRecordId(),
        base.getRevision(),
        base.getBlockId(),
        base.getReceiverAttemptId(),
        base.getDependencyNodeId(),
        base.getSourceKind(),
        base.getSourceNodeId(),
        base.getSourceExecutionId(),
        base.getInputOrdinal(),
        base.getFieldKind(),
        null,
        "CONFLICT",
        base.getSchemaVersion());
  }

  private static boolean sameOriginPayload(
      ReaderInputOriginEntity left, ReaderInputOriginEntity right) {
    return Objects.equals(left.getRunId(), right.getRunId())
        && Objects.equals(left.getRecordId(), right.getRecordId())
        && left.getRevision() == right.getRevision()
        && Objects.equals(left.getBlockId(), right.getBlockId())
        && Objects.equals(left.getReceiverAttemptId(), right.getReceiverAttemptId())
        && Objects.equals(left.getDependencyNodeId(), right.getDependencyNodeId())
        && Objects.equals(left.getSourceKind(), right.getSourceKind())
        && Objects.equals(left.getSourceNodeId(), right.getSourceNodeId())
        && Objects.equals(left.getSourceExecutionId(), right.getSourceExecutionId())
        && left.getInputOrdinal() == right.getInputOrdinal()
        && Objects.equals(left.getFieldKind(), right.getFieldKind())
        && Objects.equals(left.getReceiptKey(), right.getReceiptKey())
        && Objects.equals(left.getRelationKind(), right.getRelationKind())
        && left.getSchemaVersion() == right.getSchemaVersion();
  }

  static String inputOriginKey(
      String runId,
      String recordId,
      int revision,
      String blockId,
      String receiverAttemptId,
      String dependencyNodeId,
      String sourceKind,
      String sourceNodeId,
      String sourceExecutionId,
      int inputOrdinal,
      String fieldKind,
      int schemaVersion) {
    try {
      var digest = MessageDigest.getInstance("SHA-256");
      for (String part :
          new String[] {
            "v22-origin-key-v1",
            runId,
            recordId,
            Integer.toString(revision),
            blockId,
            receiverAttemptId,
            dependencyNodeId,
            sourceKind,
            sourceNodeId,
            sourceExecutionId,
            Integer.toString(inputOrdinal),
            fieldKind,
            Integer.toString(schemaVersion)
          }) {
        byte[] bytes = (part == null ? "" : part).getBytes(StandardCharsets.UTF_8);
        digest.update((byte) (bytes.length >>> 24));
        digest.update((byte) (bytes.length >>> 16));
        digest.update((byte) (bytes.length >>> 8));
        digest.update((byte) bytes.length);
        digest.update(bytes);
      }
      return HexFormat.of().formatHex(digest.digest());
    } catch (java.security.NoSuchAlgorithmException e) {
      throw new IllegalStateException("SHA-256 不可用。", e);
    }
  }
}
