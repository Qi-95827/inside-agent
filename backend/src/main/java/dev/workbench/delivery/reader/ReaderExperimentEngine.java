package dev.workbench.delivery.reader;

import dev.workbench.delivery.reader.ReaderDtos.ActionDetailDto;
import dev.workbench.delivery.reader.ReaderDtos.ExperimentBranchResultDto;
import dev.workbench.delivery.reader.ReaderDtos.ExperimentRequestDto;
import dev.workbench.delivery.reader.ReaderDtos.ExperimentResponseDto;
import dev.workbench.domain.AgentRole;
import dev.workbench.domain.ToolKind;
import dev.workbench.framework.agent.assembly.AgentAssemblyPlanner;
import dev.workbench.framework.agent.assembly.AgentAssemblyPlanner.AssemblyDecision;
import dev.workbench.framework.agent.assembly.AgentAssemblyPlanner.AssemblyGrants;
import dev.workbench.framework.agent.assembly.AgentAssemblyPlanner.AssemblySnapshotInput;
import dev.workbench.framework.tool.VersionGuard;
import dev.workbench.framework.tool.VersionGuard.VersionCompareMode;
import dev.workbench.store.ReaderProjectionStore.AssemblyFact;
import dev.workbench.store.ReaderProjectionStore.RunReaderFacts;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * B2 后端纯内存 Dry-Run 推演引擎（05 §2–3）：
 *
 * <p>直接复用 {@link VersionGuard#compareVersion} 与 {@link AgentAssemblyPlanner#assemble}
 * 两个生产共享纯函数。严禁在读取或推演过程中触发任何模型调用、工具执行、磁盘写入或数据库变更。
 */
final class ReaderExperimentEngine {
  private ReaderExperimentEngine() {}

  static ExperimentResponseDto evaluate(RunReaderFacts facts, ExperimentRequestDto req) {
    if (req == null
        || req.actionId() == null
        || req.actionId().isBlank()
        || req.actionRevision() == null
        || req.actionRevision() <= 0
        || req.ruleVersion() == null
        || req.ruleVersion().isBlank()
        || req.kind() == null
        || req.kind().isBlank()
        || req.change() == null
        || req.change().isBlank()) {
      throw new ExperimentUnprocessableException(
          "INVALID_CONDITION", "实验请求缺少必填参数（actionId/actionRevision/ruleVersion/kind/change）。");
    }

    ActionDetailDto detail = ReaderProjector.projectActionDetail(facts, req.actionId());
    if (req.actionRevision() != detail.summary().revision()) {
      throw new ExperimentConflictException(
          "ACTION_CHANGED",
          "所选动作已更新至版本 " + detail.summary().revision() + "，请刷新后重试。");
    }

    return switch (req.kind()) {
      case "E01" -> evaluateE01(facts, detail, req);
      case "E02" -> evaluateE02(facts, detail, req);
      default ->
          throw new ExperimentUnprocessableException(
              "INVALID_CONDITION", "不支持的实验类型: " + req.kind());
    };
  }

  private static ExperimentResponseDto evaluateE01(
      RunReaderFacts facts, ActionDetailDto detail, ExperimentRequestDto req) {
    if (!"cas-v1".equals(req.ruleVersion()) && !"v1".equals(req.ruleVersion())) {
      throw new ExperimentConflictException(
          "RULE_VERSION_MISMATCH", "不支持的历史写前版本规则版本: " + req.ruleVersion());
    }
    if (!"OBSERVED_VERSION_DIFFERS".equals(req.change())) {
      throw new ExperimentUnprocessableException(
          "INVALID_CONDITION", "E01 仅支持 OBSERVED_VERSION_DIFFERS 假设。");
    }
    if (!"TOOL_EXECUTION".equals(detail.summary().kind())
        || !"WRITE".equals(detail.summary().args().get("effect"))) {
      throw new ExperimentUnprocessableException(
          "NOT_APPLICABLE", "E01 仅适用于执行了写前版本检查的写操作动作。");
    }

    String toolCallId =
        detail.summary().args().get("toolCallId") == null
            ? null
            : String.valueOf(detail.summary().args().get("toolCallId"));
    var trace =
        toolCallId == null || facts.toolTraces() == null ? null : facts.toolTraces().get(toolCallId);
    String expected = null;
    String observed = null;
    if (trace != null && trace.inputArgs() != null) {
      var m =
          java.util.regex.Pattern.compile("\"expectedSha256\"\\s*:\\s*\"([^\"]+)\"")
              .matcher(trace.inputArgs());
      if (m.find()) expected = m.group(1);
    }
    Object rawResVer = detail.summary().args().get("resourceVersion");
    if (rawResVer != null) {
      String rawStr = String.valueOf(rawResVer).trim();
      // WorkspaceWriteTool 落库的是写后 ResourceVersion JSON（{"path":"<afterSha>"}），
      // 不能与写前 expectedSha256 直接做 STRICT_MATCH；仅当其为单值摘要时才直接作为写前实测值。
      if (!rawStr.startsWith("{")) {
        observed = rawStr;
      }
    }
    if (observed == null && expected != null && "COMPLETED".equals(detail.summary().state())) {
      // 写前比较通过且历史记录已成功落盘，说明写前观测版本与 expectedSha256 一致
      observed = expected;
    }
    if (expected == null || expected.isBlank() || observed == null || observed.isBlank()) {
      throw new ExperimentUnprocessableException(
          "MISSING_OPERAND", "缺少写前预期版本或实测版本操作数，无法执行 E01 推演。");
    }

    var baselineCheck =
        VersionGuard.compareVersion(expected, observed, VersionCompareMode.STRICT_MATCH);
    if (!baselineCheck.matched() || !"COMPLETED".equals(detail.summary().state())) {
      throw new ExperimentUnprocessableException(
          "BASELINE_MISMATCH", "复算基准未对齐或历史动作本身未处于写前版本匹配状态，不能推演。");
    }

    String mutatedObserved = "diverged-" + observed.substring(0, Math.min(12, observed.length()));
    var altCheck =
        VersionGuard.compareVersion(expected, mutatedObserved, VersionCompareMode.STRICT_MATCH);

    var basisRefs =
        detail.refs().stream().map(ReaderDtos.RefDto::ref).limit(4).toList();
    return new ExperimentResponseDto(
        req.actionId(),
        detail.summary().revision(),
        req.ruleVersion(),
        "E01",
        "CHECK_ONLY",
        new ExperimentBranchResultDto(
            baselineCheck.decision(),
            baselineCheck.stopAt(),
            baselineCheck.reasonKey(),
            basisRefs,
            List.of(),
            Map.of()),
        new ExperimentBranchResultDto(
            altCheck.decision(),
            altCheck.stopAt(),
            altCheck.reasonKey(),
            basisRefs,
            List.of(),
            Map.of()),
        List.of(
            "cannotProveSubsequentFileWrite",
            "cannotProveDownstreamReviewOutcome",
            "cannotProveUnitTestsPass"),
        basisRefs);
  }

  private static ExperimentResponseDto evaluateE02(
      RunReaderFacts facts, ActionDetailDto detail, ExperimentRequestDto req) {
    if (!"assembly-v1".equals(req.ruleVersion()) && !"v1".equals(req.ruleVersion())) {
      throw new ExperimentConflictException(
          "RULE_VERSION_MISMATCH", "不支持的历史装配规则版本: " + req.ruleVersion());
    }
    if (!"REMOVE_WRITE_GRANT".equals(req.change())) {
      throw new ExperimentUnprocessableException(
          "INVALID_CONDITION", "E02 仅支持 REMOVE_WRITE_GRANT 假设。");
    }
    if (facts.assemblies() == null || facts.assemblies().isEmpty()) {
      throw new ExperimentUnprocessableException(
          "MISSING_OPERAND", "当前运行缺少权限装配快照，无法执行 E02 推演。");
    }

    String agentId = detail.summary().scope() == null ? null : detail.summary().scope().agentId();
    AssemblyFact matchedAssembly =
        facts.assemblies().stream()
            .filter(a -> agentId == null || agentId.equals(a.agentId()))
            .findFirst()
            .orElse(facts.assemblies().getFirst());

    if (!matchedAssembly.writeAuthorized()) {
      throw new ExperimentUnprocessableException(
          "NOT_APPLICABLE", "该实例原始装配并未拥有写授权，无法移除写授权。");
    }

    AgentRole role = parseRole(matchedAssembly.roleProfile());
    List<ToolKind> declaredTools = deriveDeclaredTools(matchedAssembly);
    if (declaredTools.isEmpty()) {
      throw new ExperimentUnprocessableException(
          "MISSING_OPERAND", "装配快照未记录已声明工具集合，不能推演。");
    }

    Set<ToolKind> baselineAllowed = new LinkedHashSet<>(declaredTools);
    AssemblySnapshotInput snapshotInput =
        new AssemblySnapshotInput(
            role,
            declaredTools,
            matchedAssembly.hasWorkspace(),
            matchedAssembly.fileCount(),
            matchedAssembly.writeAuthorized() ? matchedAssembly.fileCount() : 0);

    AssemblyDecision baseline =
        AgentAssemblyPlanner.assemble(
            snapshotInput,
            new AssemblyGrants(
                matchedAssembly.hasWorkspace(), matchedAssembly.writeAuthorized(), baselineAllowed));

    if (!baseline.allowed()
        || !Set.copyOf(baseline.effectiveToolNames())
            .equals(Set.copyOf(matchedAssembly.toolNames()))) {
      throw new ExperimentUnprocessableException(
          "BASELINE_MISMATCH", "复算基线工具集与历史装配记录不一致，拒绝推演。");
    }

    AssemblyDecision alternative =
        AgentAssemblyPlanner.assemble(
            snapshotInput,
            new AssemblyGrants(matchedAssembly.hasWorkspace(), false, baselineAllowed));

    var basisRefs =
        detail.refs().stream().map(ReaderDtos.RefDto::ref).limit(4).toList();
    return new ExperimentResponseDto(
        req.actionId(),
        detail.summary().revision(),
        req.ruleVersion(),
        "E02",
        "ASSEMBLY_ONLY",
        new ExperimentBranchResultDto(
            baseline.allowed() ? "ALLOWED" : "ASSEMBLY_REJECTED",
            null,
            baseline.reasonKey(),
            basisRefs,
            baseline.effectiveToolNames(),
            baseline.itemReasons()),
        new ExperimentBranchResultDto(
            alternative.allowed() ? "ALLOWED" : "ASSEMBLY_REJECTED",
            alternative.allowed() ? null : "TOOL_ASSEMBLY",
            alternative.reasonKey(),
            basisRefs,
            alternative.effectiveToolNames(),
            alternative.itemReasons()),
        List.of(
            "cannotProveModelWouldChooseRemainingTools",
            "cannotProveFinalTaskOutcome"),
        basisRefs);
  }

  private static AgentRole parseRole(String profile) {
    if (profile == null || profile.isBlank()) return AgentRole.CODER;
    try {
      return AgentRole.valueOf(profile);
    } catch (IllegalArgumentException e) {
      return AgentRole.CODER;
    }
  }

  private static List<ToolKind> deriveDeclaredTools(AssemblyFact fact) {
    var list = new ArrayList<ToolKind>();
    for (String name : fact.toolNames()) {
      for (ToolKind kind : ToolKind.values()) {
        if (kind.recordName().equals(name) || kind.name().equals(name)) {
          list.add(kind);
          break;
        }
      }
    }
    return list;
  }

  static final class ExperimentConflictException extends RuntimeException {
    private final String code;

    ExperimentConflictException(String code, String message) {
      super(message);
      this.code = code;
    }

    String code() {
      return code;
    }
  }

  static final class ExperimentUnprocessableException extends IllegalArgumentException {
    private final String code;

    ExperimentUnprocessableException(String code, String message) {
      super(message);
      this.code = code;
    }

    String code() {
      return code;
    }
  }
}
