package dev.workbench.privateagent;

import static dev.workbench.privateagent.PrivateComponentSupport.blankToNull;
import static dev.workbench.privateagent.PrivateComponentSupport.optional;
import static dev.workbench.privateagent.PrivateComponentSupport.privateToolName;
import static dev.workbench.privateagent.PrivateComponentSupport.readList;
import static dev.workbench.privateagent.PrivateComponentSupport.readRefs;
import static dev.workbench.privateagent.PrivateComponentSupport.requireEditable;
import static dev.workbench.privateagent.PrivateComponentSupport.sha256;
import static dev.workbench.privateagent.PrivateComponentSupport.text;
import static dev.workbench.privateagent.PrivateComponentSupport.write;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.domain.AgentRole;
import dev.workbench.domain.ExecutionScopeResolver;
import dev.workbench.domain.WorkbenchIds;
import dev.workbench.domain.WorkbenchTime;
import dev.workbench.framework.tool.PrivateToolSpec;
import dev.workbench.persistence.entity.PrivateAgentEntity;
import dev.workbench.persistence.entity.PrivateAgentVersionEntity;
import dev.workbench.persistence.repository.PrivateAgentRepository;
import dev.workbench.persistence.repository.PrivateAgentVersionRepository;
import dev.workbench.privateagent.PrivateComponentModels.AgentRequest;
import dev.workbench.privateagent.PrivateComponentModels.AgentVersionView;
import dev.workbench.privateagent.PrivateComponentModels.AgentView;
import dev.workbench.privateagent.PrivateComponentModels.ComponentRef;
import dev.workbench.privateagent.PrivateComponentModels.Draft;
import dev.workbench.privateagent.PrivateComponentModels.PinnedSkill;
import dev.workbench.privateagent.PrivateComponentModels.PinnedTool;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 私有 Agent 的草稿、发布版本、归档与装配快照。 */
@Service
public class PrivateAgentService {
  private static final Set<String> AGENT_ROLES = Set.of("ANALYST", "CODER", "REVIEWER");

  private final PrivateAgentRepository agents;
  private final PrivateAgentVersionRepository agentVersions;
  private final PrivateSkillService skills;
  private final PrivateToolConfigService tools;
  private final PrivateAgentDraftService drafts;
  private final ExecutionScopeResolver scopes;
  private final ObjectMapper json;

  public PrivateAgentService(
      PrivateAgentRepository agents,
      PrivateAgentVersionRepository agentVersions,
      PrivateSkillService skills,
      PrivateToolConfigService tools,
      PrivateAgentDraftService drafts,
      ExecutionScopeResolver scopes,
      ObjectMapper json) {
    this.agents = agents;
    this.agentVersions = agentVersions;
    this.skills = skills;
    this.tools = tools;
    this.drafts = drafts;
    this.scopes = scopes;
    this.json = json;
  }

  public List<AgentView> agents() {
    return agents.findAllByOwnerScopeKeyOrderByUpdatedAtDesc(scope()).stream()
        .map(this::agentView)
        .toList();
  }

  @Transactional
  public AgentView createAgent(AgentRequest request) {
    validateAgent(request);
    var row =
        new PrivateAgentEntity(
            WorkbenchIds.newId(), scope(), request.name().strip(), WorkbenchTime.now());
    apply(row, request);
    return agentView(agents.saveAndFlush(row));
  }

  @Transactional
  public AgentView updateAgent(String id, AgentRequest request) {
    var row = ownAgent(id);
    requireEditable(row.getStatus());
    validateAgent(request);
    apply(row, request);
    return agentView(agents.saveAndFlush(row));
  }

  /** 发布时固定技能、工具和摘要；后续版本更新不会改变旧运行的解释。 */
  @Transactional
  public AgentView publishAgent(String id) {
    var row = ownAgent(id);
    requireEditable(row.getStatus());
    var pinnedSkills = new ArrayList<PinnedSkill>();
    for (ComponentRef ref : readRefs(json, row.getSkillRefsJson())) {
      var version = skills.resolveVersion(ref);
      pinnedSkills.add(
          new PinnedSkill(
              version.getSkillId(),
              version.getVersion(),
              version.getName(),
              version.getContentSha256(),
              version.getContentMd(),
              version.getUsageNotes(),
              version.getInputContract(),
              version.getOutputContract()));
    }
    var pinnedTools = new ArrayList<PinnedTool>();
    for (ComponentRef ref : readRefs(json, row.getToolRefsJson())) {
      var version = tools.resolveVersion(ref);
      var spec = tools.specOf(version);
      // 发布阶段按当前角色的准入规则二次复核：保存后被改配的工具不会带着旧声明进入装配。
      var admission =
          dev.workbench.framework.tool.PrivateToolSpec.decide(
              dev.workbench.domain.AgentRole.valueOf(row.getPermissionRole()), spec);
      if (!admission.allowed())
        throw new IllegalArgumentException("工具「" + version.getName() + "」不符合当前权限类别：" + admission.reason());
      pinnedTools.add(
          new PinnedTool(
              version.getToolId(),
              version.getVersion(),
              version.getName(),
              spec.executorKind(),
              privateToolName(version.getToolId(), spec.executorKind()),
              readList(json, version.getFileExtensionsJson()),
              spec.specSha256(),
              spec.specProtocol(),
              spec.riskLevel(),
              spec.configJson(),
              spec.secretVersion()));
    }
    String components = write(json, java.util.Map.of("skills", pinnedSkills, "tools", pinnedTools));
    int version = row.getCurrentVersion() + 1;
    String now = WorkbenchTime.now();
    String protocol = isV2(row) ? SPEC_PROTOCOL_V2 : SPEC_PROTOCOL_V1;
    String specSha =
        SPEC_PROTOCOL_V2.equals(protocol)
            ? agentSpecV2(row, components)
            : sha256(
                String.join(
                    "\n",
                    "private-agent-v1",
                    row.getName(),
                    row.getDescription(),
                    row.getResponsibility(),
                    Objects.toString(row.getOutputRequirements(), ""),
                    row.getPermissionRole(),
                    Boolean.toString(row.isRecommendable()),
                    row.getModelMode(),
                    row.getModelStrategy(),
                    components));
    agentVersions.saveAndFlush(
        new PrivateAgentVersionEntity(
            row.getId(),
            version,
            row.getName(),
            row.getDescription(),
            row.getResponsibility(),
            row.getOutputRequirements(),
            row.getPermissionRole(),
            row.isRecommendable(),
            row.getModelMode(),
            row.getModelStrategy(),
            components,
            specSha,
            now,
            protocol,
            row.getBuiltinToolsJson(),
            row.getMcpToolRefsJson(),
            row.getDefaultBudgetJson(),
            row.getPromptSectionsJson()));
    row.setCurrentVersion(version);
    row.setStatus("PUBLISHED");
    row.setUpdatedAt(now);
    return agentView(agents.saveAndFlush(row));
  }

  static final String SPEC_PROTOCOL_V1 = "private-agent-v1";
  static final String SPEC_PROTOCOL_V2 = "private-agent-v2";

  private boolean isV2(PrivateAgentEntity row) {
    return SPEC_PROTOCOL_V2.equals(row.getSpecProtocol());
  }

  /** v2 摘要覆盖显式能力清单：内置白名单、MCP 子集、默认预算与结构化 Prompt 都参与摘要。 */
  private String agentSpecV2(PrivateAgentEntity row, String components) {
    return sha256(
        String.join(
            "\n",
            SPEC_PROTOCOL_V2,
            row.getName(),
            row.getDescription(),
            row.getResponsibility(),
            Objects.toString(row.getOutputRequirements(), ""),
            row.getPermissionRole(),
            Boolean.toString(row.isRecommendable()),
            row.getModelMode(),
            row.getModelStrategy(),
            components,
            Objects.toString(row.getBuiltinToolsJson(), "[]"),
            Objects.toString(row.getMcpToolRefsJson(), "[]"),
            Objects.toString(row.getDefaultBudgetJson(), ""),
            Objects.toString(row.getPromptSectionsJson(), "")));
  }

  @Transactional
  public AgentView archiveAgent(String id) {
    var row = ownAgent(id);
    row.setStatus("ARCHIVED");
    row.setArchivedAt(WorkbenchTime.now());
    row.setUpdatedAt(row.getArchivedAt());
    return agentView(agents.saveAndFlush(row));
  }

  public List<AgentVersionView> agentVersions(String id) {
    ownAgent(id);
    return agentVersions.findByAgentIdOrderByVersionDesc(id).stream()
        .map(this::agentVersionView)
        .toList();
  }

  /** 从设计思路生成可编辑草稿；默认本地规则，也可显式调用已配置模型。 */
  public Draft draftFromIdea(String idea) {
    return drafts.draftFromIdea(idea);
  }

  public Draft draftFromIdea(String idea, String mode) {
    return drafts.draftFromIdea(idea, mode);
  }

  /** 模型草稿显式携带 BYOK 连接；LOCAL 模式忽略该参数（0 外呼）。 */
  public Draft draftFromIdea(String idea, String mode, String modelConnectionId) {
    return drafts.draftFromIdea(idea, mode, modelConnectionId);
  }

  private AgentView agentView(PrivateAgentEntity row) {
    String definitionRef = "pa-" + row.getId();
    String specSha =
        agentVersions
            .findByAgentIdAndVersion(row.getId(), row.getCurrentVersion())
            .map(PrivateAgentVersionEntity::getSpecSha256)
            .orElse(null);
    boolean changed = row.getCurrentVersion() < 1 || !"PUBLISHED".equals(row.getStatus());
    return new AgentView(
        row.getId(),
        row.getName(),
        row.getDescription(),
        row.getResponsibility(),
        row.getOutputRequirements(),
        row.getPermissionRole(),
        row.isRecommendable(),
        row.getModelMode(),
        row.getModelStrategy(),
        readRefs(json, row.getSkillRefsJson()),
        readRefs(json, row.getToolRefsJson()),
        row.getStatus(),
        row.getCurrentVersion(),
        changed,
        row.getArchivedAt(),
        row.getUpdatedAt(),
        definitionRef,
        specSha,
        row.getSpecProtocol(),
        readList(json, row.getBuiltinToolsJson()),
        mcpRefs(row),
        budget(row),
        sections(row));
  }

  private AgentVersionView agentVersionView(PrivateAgentVersionEntity row) {
    try {
      var node = json.readTree(row.getComponentsJson());
      List<PinnedSkill> skills =
          json.convertValue(
              node.path("skills"),
              json.getTypeFactory().constructCollectionType(List.class, PinnedSkill.class));
      List<PinnedTool> tools =
          json.convertValue(
              node.path("tools"),
              json.getTypeFactory().constructCollectionType(List.class, PinnedTool.class));
      return new AgentVersionView(
          row.getVersion(),
          row.getName(),
          row.getDescription(),
          row.getPermissionRole(),
          row.isRecommendable(),
          row.getModelMode(),
          row.getModelStrategy(),
          skills,
          tools,
          row.getSpecSha256(),
          row.getCreatedAt(),
          row.getSpecProtocol(),
          readList(json, row.getBuiltinToolsJson()),
          mcpRefs(row),
          budget(row),
          sections(row));
    } catch (JsonProcessingException e) {
      throw new IllegalStateException("已发布 Agent 组件快照无法读取。", e);
    }
  }

  /** v2 JSON 列的读取都收敛在这里：非法内容直接拒绝，绝不静默回退成空清单。 */
  private List<PrivateComponentModels.McpToolRef> mcpRefs(PrivateAgentEntity row) {
    return mcpRefs(row.getMcpToolRefsJson());
  }

  private List<PrivateComponentModels.McpToolRef> mcpRefs(PrivateAgentVersionEntity row) {
    return mcpRefs(row.getMcpToolRefsJson());
  }

  private List<PrivateComponentModels.McpToolRef> mcpRefs(String value) {
    if (value == null || value.isBlank() || "[]".equals(value.strip())) return List.of();
    try {
      return json.readValue(
          value,
          json.getTypeFactory()
              .constructCollectionType(List.class, PrivateComponentModels.McpToolRef.class));
    } catch (JsonProcessingException e) {
      throw new IllegalStateException("私有 Agent 的 MCP 工具引用无法读取。", e);
    }
  }

  private PrivateComponentModels.BudgetSpec budget(PrivateAgentEntity row) {
    return budget(row.getDefaultBudgetJson());
  }

  private PrivateComponentModels.BudgetSpec budget(PrivateAgentVersionEntity row) {
    return budget(row.getDefaultBudgetJson());
  }

  private PrivateComponentModels.BudgetSpec budget(String value) {
    if (value == null || value.isBlank()) return null;
    try {
      return json.readValue(value, PrivateComponentModels.BudgetSpec.class);
    } catch (JsonProcessingException e) {
      throw new IllegalStateException("私有 Agent 的默认预算无法读取。", e);
    }
  }

  private Map<String, String> sections(PrivateAgentEntity row) {
    return sections(row.getPromptSectionsJson());
  }

  private Map<String, String> sections(PrivateAgentVersionEntity row) {
    return sections(row.getPromptSectionsJson());
  }

  private Map<String, String> sections(String value) {
    if (value == null || value.isBlank()) return Map.of();
    try {
      var node = json.readTree(value);
      if (!node.isObject()) return Map.of();
      var result = new LinkedHashMap<String, String>();
      var fields = node.fields();
      while (fields.hasNext()) {
        var entry = fields.next();
        if (entry.getValue().isTextual()) result.put(entry.getKey(), entry.getValue().asText(""));
      }
      return Map.copyOf(result);
    } catch (JsonProcessingException e) {
      throw new IllegalStateException("私有 Agent 的结构化 Prompt 无法读取。", e);
    }
  }

  private void apply(PrivateAgentEntity row, AgentRequest request) {
    row.setName(request.name().strip());
    row.setDescription(request.description().strip());
    row.setResponsibility(request.responsibility().strip());
    row.setOutputRequirements(blankToNull(request.outputRequirements()));
    row.setPermissionRole(request.permissionRole());
    row.setRecommendable(Boolean.TRUE.equals(request.recommendable()));
    row.setModelMode(
        request.modelMode() == null || request.modelMode().isBlank()
            ? "mock"
            : request.modelMode());
    row.setModelStrategy(
        request.modelStrategy() == null || request.modelStrategy().isBlank()
            ? "INHERIT_TASK"
            : request.modelStrategy().strip().toUpperCase(Locale.ROOT));
    row.setSkillRefsJson(write(json, request.skills() == null ? List.of() : request.skills()));
    row.setToolRefsJson(write(json, request.tools() == null ? List.of() : request.tools()));
    boolean v2 =
        "private-agent-v2".equals(
                request.specProtocol() == null ? "" : request.specProtocol().strip())
            || request.builtinTools() != null
            || request.mcpTools() != null
            || request.defaultBudget() != null
            || request.promptSections() != null;
    row.setSpecProtocol(v2 ? SPEC_PROTOCOL_V2 : SPEC_PROTOCOL_V1);
    row.setBuiltinToolsJson(
        v2 ? write(json, request.builtinTools() == null ? List.of() : request.builtinTools()) : "[]");
    row.setMcpToolRefsJson(
        v2 ? write(json, request.mcpTools() == null ? List.of() : request.mcpTools()) : "[]");
    row.setDefaultBudgetJson(
        v2 && request.defaultBudget() != null ? write(json, request.defaultBudget()) : null);
    row.setPromptSectionsJson(
        v2 && request.promptSections() != null && !request.promptSections().isEmpty()
            ? write(json, request.promptSections())
            : null);
    row.setDraftSha256(
        sha256(
            String.join(
                "\n",
                row.getName(),
                row.getDescription(),
                row.getResponsibility(),
                Objects.toString(row.getOutputRequirements(), ""),
                row.getPermissionRole(),
                row.getSkillRefsJson(),
                row.getToolRefsJson(),
                row.getSpecProtocol(),
                row.getBuiltinToolsJson(),
                row.getMcpToolRefsJson(),
                Objects.toString(row.getDefaultBudgetJson(), ""),
                Objects.toString(row.getPromptSectionsJson(), ""))));
    row.setUpdatedAt(WorkbenchTime.now());
  }

  private void validateAgent(AgentRequest request) {
    if (request == null) throw new IllegalArgumentException("Agent 配置不能为空。");
    text(request.name(), 120, "Agent 名称");
    text(request.description(), 300, "Agent 简介");
    text(request.responsibility(), 20000, "职责");
    optional(request.outputRequirements(), 2000, "输出要求");
    if (!AGENT_ROLES.contains(request.permissionRole()))
      throw new IllegalArgumentException("私有 Agent 只允许分析、开发或审查权限类别。");
    validateToolAdmission(request);
    String strategy =
        request.modelStrategy() == null || request.modelStrategy().isBlank()
            ? "INHERIT_TASK"
            : request.modelStrategy().strip().toUpperCase(Locale.ROOT);
    if (!List.of("INHERIT_TASK", "FIXED").contains(strategy))
      throw new IllegalArgumentException("Agent 模型策略必须为继承任务或指定模型。");
    if ("FIXED".equals(strategy)) {
      String mode = request.modelMode() == null ? "" : request.modelMode().strip();
      if (!List.of("mock", "deepseek").contains(mode))
        throw new IllegalArgumentException("指定模型时必须选择服务器已配置的 mock 或 deepseek。");
    }
    validateBuiltinTools(request);
    validateBudget(request);
  }

  /** 角色与工具的不变量：REVIEWER 无工具；ANALYST 无写入且 HTTP 只允许低风险 GET。 */
  private void validateToolAdmission(AgentRequest request) {
    var role = AgentRole.valueOf(request.permissionRole());
    if (request.tools() != null && !request.tools().isEmpty()) {
      if (role == AgentRole.REVIEWER)
        throw new IllegalArgumentException("审查权限类别不能声明任何私有工具。");
      for (ComponentRef ref : request.tools()) {
        var version = tools.resolveVersion(ref);
        var spec = tools.specOf(version);
        var admission = PrivateToolSpec.decide(role, spec);
        if (!admission.allowed())
          throw new IllegalArgumentException(
              "工具「" + version.getName() + "」不符合当前权限类别：" + admission.reason());
      }
    }
  }

  /** v2 内置工具白名单：只允许已知受控内置工具名，且 WRITE 只能由 CODER 声明。 */
  private void validateBuiltinTools(AgentRequest request) {
    if (request.builtinTools() == null) return;
    var allowed =
        Set.of(
            "WORKSPACE_READ",
            "WORKSPACE_SEARCH",
            "WORKSPACE_WRITE",
            "SIMULATED_INSPECTION",
            "KNOWLEDGE_SEARCH",
            "CONTEXT_ARTIFACT_READ");
    for (String tool : request.builtinTools()) {
      String name = tool == null ? "" : tool.strip().toUpperCase(Locale.ROOT);
      if (!allowed.contains(name))
        throw new IllegalArgumentException("内置工具白名单包含未知工具：" + tool);
      if ("WORKSPACE_WRITE".equals(name) && !"CODER".equals(request.permissionRole()))
        throw new IllegalArgumentException("只有开发权限类别可以声明受控写入内置工具。");
    }
  }

  private void validateBudget(AgentRequest request) {
    var budget = request.defaultBudget();
    if (budget == null) return;
    if (budget.maxModelCalls() != null
        && (budget.maxModelCalls() < 1 || budget.maxModelCalls() > 20))
      throw new IllegalArgumentException("默认模型调用次数必须在 1 到 20 之间。");
    if (budget.maxToolCalls() != null && (budget.maxToolCalls() < 0 || budget.maxToolCalls() > 20))
      throw new IllegalArgumentException("默认工具调用次数必须在 0 到 20 之间。");
  }

  private PrivateAgentEntity ownAgent(String id) {
    return agents
        .findByIdAndOwnerScopeKey(id, scope())
        .orElseThrow(() -> new EmptyResultDataAccessException(1));
  }

  private String scope() {
    return scopes.current().ownerScopeKey();
  }
}
