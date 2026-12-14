package dev.workbench.framework.agent.assembly;

import dev.workbench.framework.agent.definition.AgentRoleRegistry;
import dev.workbench.domain.AgentRole;
import dev.workbench.domain.ToolKind;
import dev.workbench.framework.agent.definition.AgentDefinition;
import dev.workbench.framework.agent.definition.AgentDefinitionCatalog;
import dev.workbench.framework.agent.definition.AgentDefinitionRef;
import dev.workbench.framework.agent.definition.AgentDefinitionRegistry;
import dev.workbench.framework.agent.definition.PrivateAgentDefinitionSource;
import dev.workbench.framework.skill.SkillDefinition;
import dev.workbench.framework.skill.SkillRegistry;
import dev.workbench.framework.tool.ToolContracts;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/** 创建不可变装配计划；实际注册和调用仍由执行器及运行控制检查。 */
@Component
public class AgentAssemblyPlanner {
  private final AgentRoleRegistry roles;
  private final AgentDefinitionCatalog definitions;
  private final SkillRegistry skills;

  @Autowired
  public AgentAssemblyPlanner(
      AgentRoleRegistry roles, AgentDefinitionCatalog definitions, SkillRegistry skills) {
    this.roles = roles;
    this.definitions = definitions;
    this.skills = skills;
  }

  /** 兼容只含内置定义的独立验证。 */
  public AgentAssemblyPlanner(
      AgentRoleRegistry roles, AgentDefinitionRegistry definitions, SkillRegistry skills) {
    this(roles, new AgentDefinitionCatalog(definitions), skills);
  }

  /** 包内兼容构造：用于只包含旧内置角色的独立验证。 */
  public AgentAssemblyPlanner(AgentRoleRegistry roles, SkillRegistry skills) {
    this(roles, new AgentDefinitionRegistry(roles, skills, List.of()), skills);
  }

  public Assembly plan(AgentRole role, boolean hasWorkspace, int fileCount, boolean writeEnabled) {
    return plan(role, null, hasWorkspace, fileCount, writeEnabled);
  }

  public Assembly plan(
      AgentRole role,
      AgentDefinitionRef requested,
      boolean hasWorkspace,
      int fileCount,
      boolean writeEnabled) {
    return plan(role, requested, null, hasWorkspace, fileCount, writeEnabled);
  }

  public Assembly plan(
      AgentRole role,
      AgentDefinitionRef requested,
      String expectedSha256,
      boolean hasWorkspace,
      int fileCount,
      boolean writeEnabled) {
    return plan(
        role,
        requested,
        expectedSha256,
        hasWorkspace,
        fileCount,
        writeEnabled ? fileCount : 0,
        writeEnabled);
  }

  /** 节点级装配：读取、搜索使用读取集合，写入使用更窄的写入集合。 */
  public Assembly plan(
      AgentRole role,
      AgentDefinitionRef requested,
      String expectedSha256,
      boolean hasWorkspace,
      int readFileCount,
      int writeFileCount,
      boolean writeEnabled) {
    if (readFileCount < 0
        || readFileCount > 20
        || writeFileCount < 0
        || writeFileCount > 20
        || writeFileCount > readFileCount
        || (hasWorkspace && readFileCount == 0)
        || (!hasWorkspace && readFileCount != 0)
        || writeEnabled != (writeFileCount > 0)) throw new IllegalArgumentException("工作区授权文件数量无效。");
    var ref = requested == null ? definitions.forLegacyRole(role) : requested;
    var definition = definitions.resolve(ref);
    if (definition.permissionProfile() != role) {
      throw new IllegalArgumentException("Agent 定义与运行的权限配置不一致。");
    }
    String fingerprint = definitions.fingerprint(ref);
    if (expectedSha256 != null && !expectedSha256.equals(fingerprint)) {
      throw new IllegalStateException("Agent 定义内容与计划摘要不一致，不能执行。");
    }
    var authorized = roles.forRole(role).authorizedTools(hasWorkspace, writeEnabled);
    var assembled =
        assemble(
            new AssemblySnapshotInput(
                role, definition.tools(), hasWorkspace, readFileCount, writeFileCount),
            new AssemblyGrants(hasWorkspace, writeEnabled, authorized));
    var versions = new EnumMap<ToolKind, Integer>(ToolKind.class);
    for (var tool : assembled.effectiveToolKinds()) {
      int files = tool == ToolKind.WORKSPACE_WRITE ? writeFileCount : readFileCount;
      versions.put(tool, ToolContracts.versionFor(tool, files));
    }
    var components = definitions.privateComponents(ref);
    var privateKinds = new java.util.ArrayList<ToolKind>();
    for (var tool : components.tools()) {
      var spec = tool.spec();
      var admission = dev.workbench.framework.tool.PrivateToolSpec.decide(role, spec);
      if (!admission.allowed())
        throw new IllegalArgumentException(
            "私有工具「" + tool.name() + "」超出当前节点或权限类别允许的能力：" + admission.reason());
      ToolKind kind = spec.kind();
      privateKinds.add(kind);
      if (kind == ToolKind.WORKSPACE_WRITE) {
        if (!authorized.contains(kind) || !writeEnabled)
          throw new IllegalArgumentException("私有工具「" + tool.name() + "」需要显式写入授权。");
        versions.putIfAbsent(kind, ToolContracts.versionFor(kind, writeFileCount));
      } else if (kind == ToolKind.PRIVATE_HTTP) {
        // 受控 HTTP 不触达工作区，角色准入完全由工具契约裁定；但仍要求节点有工作区范围。
        if (!hasWorkspace)
          throw new IllegalArgumentException("受控 HTTP 工具「" + tool.name() + "」需要工作区节点范围。");
        versions.putIfAbsent(kind, ToolContracts.versionFor(kind, 0));
      } else {
        if (!authorized.contains(kind))
          throw new IllegalArgumentException("私有工具「" + tool.name() + "」超出当前节点或权限类别允许的只读能力。");
        versions.putIfAbsent(kind, ToolContracts.versionFor(kind, readFileCount));
      }
    }
    // 内置授予按定义声明计算：v2 用显式白名单（空即 0 项），v1 私有 Agent 只有私有工具，内置 Agent 用全部版本键。
    List<ToolKind> builtinTools;
    if (definitions.explicitCapabilities(ref)) {
      builtinTools =
          definition.tools().stream()
              .filter(authorized::contains)
              .distinct()
              .toList();
    } else if (definitions.isPrivate(ref)) {
      builtinTools = List.of();
    } else {
      builtinTools = List.copyOf(versions.keySet());
    }
    List<SkillDefinition> builtInSkills =
        definitions.isPrivate(ref) ? List.of() : skills.resolve(definition.skills());
    return new Assembly(
        definition,
        builtInSkills,
        versions,
        fingerprint,
        components.skills(),
        components.tools(),
        definitions.fixedModelMode(ref).orElse(null),
        builtinTools,
        definitions.mcpToolRefs(ref));
  }

  /** 技能指导与工具契约是装配计划，不表示已注册、已调用或执行成功。 */
  public record Assembly(
      AgentDefinition definition,
      List<SkillDefinition> skills,
      Map<ToolKind, Integer> toolVersions,
      String definitionSha256,
      List<PrivateAgentDefinitionSource.PinnedSkill> privateSkills,
      List<PrivateAgentDefinitionSource.PinnedTool> privateTools,
      dev.workbench.domain.ModelMode modelOverride,
      List<ToolKind> builtinTools,
      List<PrivateAgentDefinitionSource.McpToolRefSpec> mcpTools) {
    public Assembly {
      skills = List.copyOf(skills);
      toolVersions = Map.copyOf(toolVersions);
      privateSkills = privateSkills == null ? List.of() : List.copyOf(privateSkills);
      privateTools = privateTools == null ? List.of() : List.copyOf(privateTools);
      builtinTools = builtinTools == null ? List.of() : List.copyOf(builtinTools);
      mcpTools = mcpTools == null ? null : List.copyOf(mcpTools);
    }

    /** 兼容旧装配构造。 */
    public Assembly(
        AgentDefinition definition,
        List<SkillDefinition> skills,
        Map<ToolKind, Integer> toolVersions,
        String definitionSha256) {
      this(
          definition,
          skills,
          toolVersions,
          definitionSha256,
          List.of(),
          List.of(),
          null,
          List.of(),
          null);
    }

    /** 兼容只有私有组件快照的装配构造。 */
    public Assembly(
        AgentDefinition definition,
        List<SkillDefinition> skills,
        Map<ToolKind, Integer> toolVersions,
        String definitionSha256,
        List<PrivateAgentDefinitionSource.PinnedSkill> privateSkills,
        List<PrivateAgentDefinitionSource.PinnedTool> privateTools,
        dev.workbench.domain.ModelMode modelOverride) {
      this(
          definition,
          skills,
          toolVersions,
          definitionSha256,
          privateSkills,
          privateTools,
          modelOverride,
          List.of(),
          null);
    }
  }

  public record AssemblySnapshotInput(
      AgentRole role,
      List<ToolKind> declaredTools,
      boolean hasWorkspace,
      int readFileCount,
      int writeFileCount) {}

  public record AssemblyGrants(
      boolean hasWorkspace, boolean writeEnabled, java.util.Set<ToolKind> roleAuthorizedTools) {}

  public record AssemblyDecision(
      boolean allowed,
      List<ToolKind> effectiveToolKinds,
      List<String> effectiveToolNames,
      Map<String, String> itemReasons,
      String reasonKey) {}

  /**
   * 共享纯函数装配与授权裁剪判定（05 §2 E02）：
   * 生产 {@code plan(...)} 与 B2 纯内存 Dry-Run 共同调用此方法，零 I/O、零副作用。
   */
  public static AssemblyDecision assemble(
      AssemblySnapshotInput snapshot, AssemblyGrants grants) {
    if (snapshot == null || grants == null) {
      return new AssemblyDecision(false, List.of(), List.of(), Map.of(), "MISSING_OPERAND");
    }
    var effective = new java.util.ArrayList<ToolKind>();
    var effectiveNames = new java.util.ArrayList<String>();
    var reasons = new java.util.LinkedHashMap<String, String>();
    List<ToolKind> declared =
        snapshot.declaredTools() == null ? List.of() : snapshot.declaredTools();
    for (ToolKind tool : declared) {
      if (tool == ToolKind.WORKSPACE_WRITE && !grants.writeEnabled()) {
        reasons.put(tool.recordName(), "writeGrantRemoved");
        continue;
      }
      if (!grants.hasWorkspace()
          && (tool == ToolKind.WORKSPACE_READ
              || tool == ToolKind.WORKSPACE_SEARCH
              || tool == ToolKind.WORKSPACE_WRITE)) {
        reasons.put(tool.recordName(), "workspaceScopeMissing");
        continue;
      }
      if (grants.roleAuthorizedTools() != null && !grants.roleAuthorizedTools().contains(tool)) {
        reasons.put(tool.recordName(), "roleNotAuthorized");
        continue;
      }
      effective.add(tool);
      effectiveNames.add(tool.recordName());
      reasons.put(tool.recordName(), "authorized");
    }
    if (effective.isEmpty()) {
      return new AssemblyDecision(
          false, List.of(), List.of(), java.util.Collections.unmodifiableMap(reasons), "noToolsRemain");
    }
    return new AssemblyDecision(
        true,
        List.copyOf(effective),
        List.copyOf(effectiveNames),
        java.util.Collections.unmodifiableMap(reasons),
        "assembled");
  }
}
