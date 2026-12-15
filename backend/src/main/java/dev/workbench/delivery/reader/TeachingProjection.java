package dev.workbench.delivery.reader;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.delivery.reader.ReaderDtos.ActionDetailDto;
import dev.workbench.delivery.reader.ReaderDtos.ActionSummaryDto;
import dev.workbench.domain.ToolKind;
import dev.workbench.framework.tool.ResourceVersion;
import dev.workbench.framework.trace.GlassboxModels.GatewayCheck;
import dev.workbench.framework.trace.GlassboxModels.ToolCallTrace;
import dev.workbench.persistence.repository.view.ToolData;
import dev.workbench.store.ReaderProjectionStore;
import dev.workbench.store.ReaderProjectionStore.BlockView;
import dev.workbench.store.ReaderProjectionStore.LinkView;
import dev.workbench.store.ReaderProjectionStore.RecordView;
import dev.workbench.store.ReaderProjectionStore.RunReaderFacts;
import java.util.*;
import java.util.regex.Pattern;

/** 仅从当前运行的结构化记录取值。模型文本、展示顺序和工具名子串均不构成证明。 */
final class TeachingProjection {
  private static final Pattern SHA = Pattern.compile("[a-fA-F0-9]{64}");
  private final Map<String, ToolData> calls = new LinkedHashMap<>();
  private final Map<String, RecordView> results = new HashMap<>();
  private final Map<String, List<LinkView>> incoming = new HashMap<>();
  private final Set<String> resources;
  private final Map<String, List<BlockView>> blocks;
  private final RunReaderFacts facts;

  TeachingProjection(RunReaderFacts facts, Map<String, List<BlockView>> blocks) {
    this.facts = facts;
    this.blocks = blocks;
    resources = facts.task() == null ? Set.of() : new HashSet<>(facts.task().fileScopes());
    for (var tool : facts.tools()) calls.putIfAbsent(tool.id(), tool);
    for (var record : facts.records()) {
      if ("TOOL_CALL".equals(record.sourceKind())
          && "RESULT".equals(record.direction())
          && published(record)) results.put(key(record), record);
    }
    for (var link : facts.links()) {
      if (("RESULT_INCLUDED".equals(link.kind()) || "DERIVED_FROM".equals(link.kind()))
          && facts.run().id().toString().equals(link.runId())) {
        incoming
            .computeIfAbsent(link.toRecordId() + "#" + link.toRevision(), k -> new ArrayList<>())
            .add(link);
      }
    }
  }

  private static boolean published(RecordView r) {
    return "COMPLETE".equals(r.captureState()) || "PARTIAL".equals(r.captureState());
  }

  private static String key(RecordView r) {
    return r.recordId() + "#" + r.revision();
  }

  static String effect(String name) {
    if (name == null) return "UNKNOWN";
    if (ToolKind.WORKSPACE_WRITE.recordName().equals(name)
        || Set.of("WORKSPACE_WRITE", "write_authorized_file", "write_file").contains(name))
      return "WRITE";
    if (ToolKind.WORKSPACE_READ.recordName().equals(name)
        || Set.of("WORKSPACE_READ", "read_authorized_file", "read_file").contains(name))
      return "READ";
    if (ToolKind.WORKSPACE_SEARCH.recordName().equals(name)
        || Set.of("WORKSPACE_SEARCH", "search_authorized_files", "search_files").contains(name))
      return "SEARCH";
    return "UNKNOWN";
  }

  static GatewayCheck unique(ToolCallTrace trace, String gate) {
    if (trace == null) return null;
    GatewayCheck found = null;
    for (var check : trace.gatewayChecks()) {
      if (!gate.equals(check.gate())) continue;
      if (found != null) return null;
      found = check;
    }
    return found;
  }

  static String digest(GatewayCheck check, String name) {
    if (check == null || check.evidence() == null) return null;
    Object v = check.evidence().get(name);
    return v instanceof String s && SHA.matcher(s).matches() ? s.toLowerCase(Locale.ROOT) : null;
  }

  private static boolean pass(GatewayCheck c) {
    return c != null && "PASS".equals(c.status()) && c.evidence() != null;
  }

  /** 操作数必须属于同一检查。缺实测值时不能拿预期值或写后版本替代。 */
  static Map<String, Object> writeFacts(ToolCallTrace trace, boolean completed) {
    Map<String, Object> values = new LinkedHashMap<>();
    var check = unique(trace, "CAS_VERSION_GUARD");
    var commit = unique(trace, "ATOMIC_WRITE_COMMIT");
    var verify = unique(trace, "POST_WRITE_VERIFY");
    String expected = digest(check, "expectedVersion");
    String actual = digest(check, "actualVersion");
    String before = digest(commit, "beforeSha256");
    String after = digest(commit, "afterSha256");
    if (completed && check != null && "DENY".equals(check.status()) && pass(commit)
        || actual != null && before != null && !actual.equals(before)
        || after != null
            && digest(verify, "afterSha256") != null
            && !after.equals(digest(verify, "afterSha256"))
        || pass(check) && expected != null && actual != null && !expected.equals(actual)) {
      return Map.of("conflictingEvidence", true);
    }
    if (expected != null && actual != null && (pass(check) || "DENY".equals(check.status()))) {
      values.put("expected", expected);
      values.put("observed", actual);
      values.put("gate", check.status());
    }
    if (completed && pass(commit) && Boolean.TRUE.equals(commit.evidence().get("atomicReplace"))) {
      if (before != null) values.put("before", before);
      if (after != null) values.put("after", after);
      if (before != null && after != null)
        values.put("change", before.equals(after) ? "SAME" : "CHANGED");
      if (after != null
          && after.equals(digest(verify, "afterSha256"))
          && Boolean.TRUE.equals(verify.evidence().get("postWriteSampled"))) {
        if (pass(verify) && Boolean.TRUE.equals(verify.evidence().get("matchesWrittenContent")))
          values.put("readback", "MATCH");
        if ("DENY".equals(verify.status())
            && Boolean.FALSE.equals(verify.evidence().get("matchesWrittenContent")))
          values.put("readback", "MISMATCH");
      }
    }
    return values;
  }

  private static final ObjectMapper STRICT =
      new ObjectMapper()
          .enable(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
          .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);

  static String excerpt(String json, String id) {
    try {
      var tree = STRICT.readTree(json);
      if (tree == null
          || !tree.path("schemaVersion").isInt()
          || tree.path("schemaVersion").intValue() != 2
          || !id.equals(tree.path("toolCallId").textValue())
          || !"WORKSPACE_READ".equals(tree.path("toolId").textValue())
          || !"SUCCEEDED".equals(tree.path("status").textValue())) return null;
      String value = tree.path("data").path("content").textValue();
      if (value == null || value.isBlank()) return null;
      return value.codePointCount(0, value.length()) > 160
          ? value.substring(0, value.offsetByCodePoints(0, 160)) + "…"
          : value;
    } catch (com.fasterxml.jackson.core.JsonProcessingException invalid) {
      return null;
    }
  }

  // 仅为当前详情读取一份已脱敏、完整、可访问的结果；列表和机制索引不复制正文。
  static ActionDetailDto withReadExcerpt(
      ReaderProjectionStore store, String runId, ActionDetailDto detail) {
    var s = detail.summary();
    if ("MODEL_CALL".equals(s.kind()) && Boolean.TRUE.equals(s.args().get("hasTextResponse"))) {
      var outputs =
          detail.records().stream()
              .filter(
                  r ->
                      "MODEL_CALL".equals(r.sourceKind())
                          && "OUTPUT".equals(r.direction())
                          && r.sourceId().equals(s.args().get("modelCallId"))
                          && Integer.valueOf(r.dispatchOrdinal())
                              .equals(s.args().get("dispatchOrdinal")))
              .toList();
      if (outputs.size() != 1) return detail;
      var r = outputs.getFirst();
      if (!"COMPLETE".equals(r.captureState())
          || !"JSON".equals(r.format())
          || !"RECONSTRUCTED".equals(r.representation())) return detail;
      var blocks =
          r.blocks().stream()
              .filter(v -> "TEXT".equals(v.blockKind()) && "ASSISTANT".equals(v.role()))
              .toList();
      if (blocks.size() != 1) return detail;
      var block = blocks.getFirst();
      if (!"COMPLETE".equals(block.coverage())
          || block.startByte() == null
          || block.endByte() == null) return detail;
      long start = Long.parseLong(block.startByte()), end = Long.parseLong(block.endByte());
      if (start < 0 || end <= start || end - start > 65536 || end > Long.parseLong(r.storedBytes()))
        return detail;
      var slice =
          store.readContentSlice(runId, r.recordId(), r.revision(), start, (int) (end - start));
      if (slice.endByte() != end
          || !"COMPLETE".equals(slice.coverage())
          || !dev.workbench.framework.trace.Utf8CodepointChunker.sha256Utf8(slice.text())
              .equals(block.digest())) return detail;
      try {
        var node = STRICT.readTree(slice.text());
        if (node == null || !node.isTextual() || node.textValue().isBlank()) return detail;
        String v = node.textValue();
        return attach(
            detail,
            "replyExcerpt",
            v.codePointCount(0, v.length()) > 240
                ? v.substring(0, v.offsetByCodePoints(0, 240)) + "…"
                : v);
      } catch (com.fasterxml.jackson.core.JsonProcessingException invalid) {
        return detail;
      }
    }
    if (!"TOOL_EXECUTION".equals(s.kind())
        || !"READ".equals(s.args().get("effect"))
        || !"COMPLETED".equals(s.state())) return detail;
    var results =
        detail.records().stream()
            .filter(r -> "TOOL_CALL".equals(r.sourceKind()) && "RESULT".equals(r.direction()))
            .toList();
    if (results.size() != 1) return detail;
    var r = results.getFirst();
    if (!"COMPLETE".equals(r.captureState())
        || !s.actionId().equals("act_tc_" + r.sourceId())
        || Long.parseLong(r.storedBytes()) > 65536) return detail;
    var slice = store.readContentSlice(runId, r.recordId(), r.revision(), 0, 65536);
    if (!slice.atStoredEnd() || !"COMPLETE".equals(slice.coverage())) return detail;
    var text = excerpt(slice.text(), r.sourceId());
    if (text == null) return detail;
    return attach(detail, "readExcerpt", text);
  }

  private static ActionDetailDto attach(ActionDetailDto detail, String field, String text) {
    var s = detail.summary();
    var args = new LinkedHashMap<>(s.args());
    args.put(field, text);
    var summary =
        new ActionSummaryDto(
            s.actionId(),
            s.revision(),
            s.scope(),
            s.kind(),
            s.titleKey(),
            args,
            s.state(),
            s.gapCodes());
    return new ActionDetailDto(
        summary,
        detail.refs(),
        detail.modules(),
        detail.edges(),
        detail.changes(),
        detail.opportunities(),
        detail.records(),
        detail.impacts(),
        detail.gaps());
  }

  private String resource(ToolData call) {
    var trace = facts.toolTraces().get(call.id());
    if ("READ".equals(effect(call.toolName())) && call.resourceVersion() != null) {
      try {
        var versions = ResourceVersion.decode(call.resourceVersion());
        if (versions.size() == 1
            && ResourceVersion.encode(versions).equals(call.resourceVersion())) {
          String path = versions.keySet().iterator().next();
          if (resources.contains(path)) return path;
        }
      } catch (IllegalArgumentException ignored) {
        /* 非规范旧记录不提供路径证明 */
      }
    }
    if (trace == null) return null;
    var commit = unique(trace, "ATOMIC_WRITE_COMMIT");
    if (pass(commit)
        && commit.evidence().get("targetPath") instanceof String p
        && resources.contains(p)) return p;
    for (var step : trace.gatewayChecks()) {
      if (pass(step)
          && step.evidence().get("targetPaths") instanceof List<?> paths
          && paths.size() == 1
          && paths.getFirst() instanceof String p
          && resources.contains(p)) return p;
    }
    return null;
  }

  void tool(ToolData t, Map<String, Object> args) {
    var trace = facts.toolTraces().get(t.id());
    if (trace == null) return;
    String effect = effect(t.toolName());
    if ("WRITE".equals(effect))
      args.put("writeFacts", writeFacts(trace, "COMPLETED".equals(t.status())));
    if (!"UNKNOWN".equals(effect)) args.put("resource", resource(t));
    args.put(
        "gates",
        trace.gatewayChecks().stream()
            .map(
                c ->
                    Map.of(
                        "gate",
                        Objects.toString(c.gate(), ""),
                        "state",
                        Objects.toString(c.status(), "")))
            .toList());
  }

  /** 校验两端记录版本及块，只有显式关系才允许把工具结果放进某次输入。 */
  void model(List<RecordView> records, Map<String, Object> args) {
    List<Map<String, Object>> inputs = new ArrayList<>();
    for (var input : records) {
      if (!"INPUT".equals(input.direction()) || !published(input)) continue;
      var byTarget = new HashMap<String, List<LinkView>>();
      for (var link : incoming.getOrDefault(key(input), List.of()))
        byTarget.computeIfAbsent(link.toBlockId(), k -> new ArrayList<>()).add(link);
      for (var block : blocks.getOrDefault(key(input), List.of())) {
        var links = byTarget.getOrDefault(block.blockId(), List.of());
        if (links.size() != 1) continue;
        var link = links.getFirst();
        var source = results.get(link.fromRecordId() + "#" + link.fromRevision());
        if (source == null
            || !source.runId().equals(input.runId())
            || !link.runId().equals(input.runId())
            || !source.sourceId().equals(block.sourceToolCallId())) continue;
        if (blocks.getOrDefault(key(source), List.of()).stream()
            .noneMatch(
                b ->
                    b.blockId().equals(link.fromBlockId())
                        && "TOOL_RESULT".equals(b.blockKind())
                        && source.sourceId().equals(b.sourceToolCallId()))) continue;
        var call = calls.get(source.sourceId());
        if (call == null || !call.runId().equals(input.runId())) continue;
        boolean derived = "DERIVED_FROM".equals(link.kind());
        if (!derived && !"TOOL_RESULT".equals(block.blockKind())) continue;
        var item = new LinkedHashMap<String, Object>();
        item.put("kind", link.kind());
        item.put("actionId", "act_tc_" + call.id());
        item.put("effect", effect(call.toolName()));
        item.put("tool", call.toolName());
        item.put("resource", resource(call));
        item.put("recordId", input.recordId());
        item.put("revision", input.revision());
        item.put("blockId", block.blockId());
        item.put("position", block.messageIndex() + "." + block.blockIndex());
        item.put("coverage", block.coverage());
        inputs.add(item);
      }
    }
    if (!inputs.isEmpty()) args.put("consumed", inputs);
  }
}
