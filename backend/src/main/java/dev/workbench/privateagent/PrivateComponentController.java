package dev.workbench.privateagent;

import dev.workbench.privateagent.PrivateComponentModels.AgentRequest;
import dev.workbench.privateagent.PrivateComponentModels.AgentVersionView;
import dev.workbench.privateagent.PrivateComponentModels.AgentView;
import dev.workbench.privateagent.PrivateComponentModels.Draft;
import dev.workbench.privateagent.PrivateComponentModels.PreviewRequest;
import dev.workbench.privateagent.PrivateComponentModels.PreviewView;
import dev.workbench.privateagent.PrivateComponentModels.RecipeView;
import dev.workbench.privateagent.PrivateComponentModels.SkillRequest;
import dev.workbench.privateagent.PrivateComponentModels.SkillView;
import dev.workbench.privateagent.PrivateComponentModels.ToolRequest;
import dev.workbench.privateagent.PrivateComponentModels.ToolView;
import java.util.List;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 「我的 Skill / 我的工具 / 我的 Agent」入口；所有操作使用服务端会话归属。 */
@RestController
@RequestMapping("/api/my")
public class PrivateComponentController {
  private final PrivateComponentService components;

  public PrivateComponentController(PrivateComponentService components) {
    this.components = components;
  }

  @GetMapping("/skills")
  List<SkillView> skills() {
    return components.skills();
  }

  @PostMapping("/skills")
  SkillView createSkill(@RequestBody SkillRequest request) {
    return components.createSkill(request);
  }

  @PutMapping("/skills/{id}")
  SkillView updateSkill(@PathVariable String id, @RequestBody SkillRequest request) {
    return components.updateSkill(id, request);
  }

  @PostMapping("/skills/{id}/publish")
  SkillView publishSkill(@PathVariable String id) {
    return components.publishSkill(id);
  }

  @PostMapping("/skills/{id}/archive")
  SkillView archiveSkill(@PathVariable String id) {
    return components.archiveSkill(id);
  }

  @GetMapping("/skills/{id}/versions")
  List<SkillView> skillVersions(@PathVariable String id) {
    return components.skillVersions(id);
  }

  @GetMapping("/tools")
  List<ToolView> tools() {
    return components.tools();
  }

  @PostMapping("/tools")
  ToolView createTool(@RequestBody ToolRequest request) {
    return components.createTool(request);
  }

  @PutMapping("/tools/{id}")
  ToolView updateTool(@PathVariable String id, @RequestBody ToolRequest request) {
    return components.updateTool(id, request);
  }

  @PostMapping("/tools/{id}/publish")
  ToolView publishTool(@PathVariable String id) {
    return components.publishTool(id);
  }

  @PostMapping("/tools/{id}/archive")
  ToolView archiveTool(@PathVariable String id) {
    return components.archiveTool(id);
  }

  @GetMapping("/tools/{id}/versions")
  List<ToolView> toolVersions(@PathVariable String id) {
    return components.toolVersions(id);
  }

  @GetMapping("/agents")
  List<AgentView> agents() {
    return components.agents();
  }

  @PostMapping("/agents")
  AgentView createAgent(@RequestBody AgentRequest request) {
    return components.createAgent(request);
  }

  @PutMapping("/agents/{id}")
  AgentView updateAgent(@PathVariable String id, @RequestBody AgentRequest request) {
    return components.updateAgent(id, request);
  }

  @PostMapping("/agents/{id}/publish")
  AgentView publishAgent(@PathVariable String id) {
    return components.publishAgent(id);
  }

  @PostMapping("/agents/{id}/archive")
  AgentView archiveAgent(@PathVariable String id) {
    return components.archiveAgent(id);
  }

  @GetMapping("/agents/{id}/versions")
  List<AgentVersionView> agentVersions(@PathVariable String id) {
    return components.agentVersions(id);
  }

  public record DraftRequest(
      String idea,
      String mode,
      String currentDraft,
      String refinementFeedback,
      String modelConnectionId) {
    /** 兼容不含 BYOK 连接的旧调用。 */
    public DraftRequest(String idea, String mode, String currentDraft, String refinementFeedback) {
      this(idea, mode, currentDraft, refinementFeedback, null);
    }

    public DraftRequest(String idea, String mode) {
      this(idea, mode, null, null, null);
    }
  }

  @PostMapping("/agents/draft")
  Draft draft(@RequestBody DraftRequest request) {
    return components.draftFromIdea(
        request.refinementFeedback() == null || request.refinementFeedback().isBlank()
            ? request.idea()
            : (request.currentDraft() == null ? "" : request.currentDraft() + "\n\n")
                + "新一轮修订要求："
                + request.refinementFeedback(),
        request.mode(),
        request.modelConnectionId());
  }

  /** 同源权限漏斗预览：直接复用运行期授予解析，不写库、不注册工具。 */
  @PostMapping("/agents/preview-funnel")
  PreviewView previewFunnel(@RequestBody PreviewRequest request) {
    return components.previewFunnel(request);
  }

  /** 无密钥配方：JSON 原样返回，Markdown 由服务端渲染成纯文本。 */
  @GetMapping("/agents/{id}/versions/{version}/recipe")
  ResponseEntity<?> recipe(
      @PathVariable String id,
      @PathVariable int version,
      @RequestParam(name = "format", required = false, defaultValue = "json") String format) {
    RecipeView recipe = components.recipe(id, version);
    if (!"md".equalsIgnoreCase(format)) return ResponseEntity.ok(recipe);
    String markdown = PrivateRecipeRenderer.markdown(recipe);
    return ResponseEntity.ok()
        .header(HttpHeaders.CONTENT_TYPE, MediaType.TEXT_MARKDOWN_VALUE + ";charset=UTF-8")
        .body(markdown);
  }

  public record RotateSecretRequest(String secretJson, String maskedSummary) {}

  /** 轮换凭据：响应只返回掩码摘要与新版本号，绝不回显密文。 */
  @PostMapping("/tools/{id}/rotate-secret")
  ToolView rotateSecret(@PathVariable String id, @RequestBody RotateSecretRequest request) {
    return components.rotateToolSecret(id, request.secretJson(), request.maskedSummary());
  }
}
