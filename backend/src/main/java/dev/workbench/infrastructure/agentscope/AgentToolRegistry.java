package dev.workbench.infrastructure.agentscope;

import dev.workbench.domain.ToolKind;
import dev.workbench.framework.agent.definition.PrivateAgentDefinitionSource.PinnedTool;
import dev.workbench.framework.tool.*;
import io.agentscope.core.tool.Toolkit;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * 按装配契约注册工具，并在模型运行前拒绝不一致。
 *
 * <p>V7 起统一按 {@link EffectiveToolGrant} 注册：内置、私有文件工具与受控 HTTP 工具同存于一个
 * {@link Toolkit}，不再「二选一」。授予解析在
 * {@link dev.workbench.framework.tool.PrivateToolGrants} 中完成，本类只负责把契约变成真实注册。
 */
@Component
public final class AgentToolRegistry {
  private final Map<ToolKind, AgentToolProvider> providers;
  private final ObjectProvider<HttpPrivateToolAdapter> httpTools;

  public AgentToolRegistry(List<AgentToolProvider> candidates) {
    this(candidates, null);
  }

  @Autowired
  public AgentToolRegistry(
      List<AgentToolProvider> candidates, ObjectProvider<HttpPrivateToolAdapter> httpTools) {
    var checked = new EnumMap<ToolKind, AgentToolProvider>(ToolKind.class);
    for (var provider : candidates) {
      if (provider == null
          || provider.kind() == null
          || checked.putIfAbsent(provider.kind(), provider) != null)
        throw new IllegalArgumentException("工具提供者缺少类型或发生重复。");
    }
    providers = Map.copyOf(checked);
    this.httpTools = httpTools;
  }

  /** 只注册计划中的内置工具；成功注册后调用方才能记录装配事实。 */
  public Toolkit assemble(Map<ToolKind, Integer> planned, AgentToolContext context) {
    var toolkit = new Toolkit();
    var sorted = new EnumMap<ToolKind, Integer>(ToolKind.class);
    sorted.putAll(planned);
    for (var entry : sorted.entrySet()) {
      if (entry.getKey() == ToolKind.PRIVATE_HTTP) {
        throw new IllegalStateException("受控 HTTP 工具必须按授予契约注册，不能只给类型与版本。");
      }
      registerBuiltin(toolkit, entry.getKey(), entry.getValue(), context);
    }
    return toolkit;
  }

  /**
   * 统一混合装配：同一个 Toolkit 里同时注册内置、私有文件工具与私有 HTTP 工具。
   *
   * <p>重复名称一律拒绝装配——静默覆盖会让装配快照与真实注册不一致。
   */
  public Toolkit assembleGrants(List<EffectiveToolGrant> grants, AgentToolContext context) {
    var toolkit = new Toolkit();
    if (grants == null || grants.isEmpty()) return toolkit;
    for (var grant : grants) {
      if (EffectiveToolGrant.SOURCE_BUILTIN.equals(grant.sourceKind())) {
        int version = builtinVersion(grant.kind(), context);
        registerBuiltin(toolkit, grant.kind(), version, context);
        continue;
      }
      if (grant.kind() == ToolKind.PRIVATE_HTTP) {
        registerHttp(toolkit, grant, context);
        continue;
      }
      registerPrivate(toolkit, grant, context);
    }
    return toolkit;
  }

  private void registerBuiltin(
      Toolkit toolkit, ToolKind kind, int version, AgentToolContext context) {
    var provider = providers.get(kind);
    if (provider == null) throw new IllegalStateException("授权工具缺少提供者：" + kind);
    boolean writes = kind == ToolKind.WORKSPACE_WRITE;
    int files = writes ? context.writePaths().size() : context.authorizedPaths().size();
    if (version != ToolContracts.versionFor(kind, files)
        || version != provider.contractVersion(files))
      throw new IllegalStateException("工具提供者的契约版本与装配计划不一致：" + kind);
    var spec =
        provider.create(
            new AgentToolProvider.Scope(
                context.workspaceId(),
                writes ? context.writePaths() : context.authorizedPaths(),
                context.scenario(),
                context.locale(),
                context.runId(),
                context.runtimeRagEnabled(),
                // 按需翻书只在本节点授权手册内回读；其余内置工具忽略该清单。
                context.skillManuals(),
                // 只读子分队：只有父节点（深度 0）且开关打开时才携带可派发授权。
                context.subagent()));
    if (spec == null) throw new IllegalStateException("工具提供者未声明工具：" + kind);
    if (toolkit.getTool(spec.name()) != null)
      throw new IllegalStateException("工具名称重复：" + spec.name());
    toolkit.registerAgentTool(new GatewayAgentTool<>(kind, version, spec, context));
  }

  /**
   * 私有文件工具：执行器仍是受信读取/搜索/写入，范围按授予契约收窄到具体文件。
   *
   * <p>{@code WRITE} 只使用节点写集（{@code grant.allowedPaths()} 已由写集求交），绝不复用读集。
   */
  private void registerPrivate(Toolkit toolkit, EffectiveToolGrant grant, AgentToolContext context) {
    ToolKind kind = grant.kind();
    var provider = providers.get(kind);
    if (provider == null) throw new IllegalStateException("私有工具缺少受信执行器：" + kind);
    List<String> allowed = grant.allowedPaths();
    if (allowed.isEmpty())
      throw new IllegalStateException("私有工具「" + grant.exposedName() + "」没有匹配的授权文件。");
    var scopedContext =
        new AgentToolContext(
            context.json(),
            context.workspaceId(),
            allowed,
            context.scenario(),
            context.runtime(),
            context.failure(),
            kind == ToolKind.WORKSPACE_WRITE ? allowed : java.util.List.of(),
            context.locale(),
            context.runId(),
            context.runtimeRagEnabled(),
            context.skillManuals(),
            context.securityHooks(),
            context.workspaceSnapshots(),
            context.subagent());
    var original =
        provider.create(
            new AgentToolProvider.Scope(
                context.workspaceId(),
                allowed,
                context.scenario(),
                context.locale(),
                context.runId(),
                context.runtimeRagEnabled()));
    if (original == null) throw new IllegalStateException("私有工具执行器未声明工具。");
    var spec = privateSpec(original, grant, context.locale());
    if (toolkit.getTool(spec.name()) != null)
      throw new IllegalStateException("私有工具名称重复：" + spec.name());
    int version = builtinVersion(kind, context);
    toolkit.registerAgentTool(new GatewayAgentTool<>(kind, version, spec, scopedContext, grant));
  }

  /** 受控 HTTP 工具：目标地址、方法与凭据全部来自冻结契约，模型只能提供已声明参数。 */
  private void registerHttp(Toolkit toolkit, EffectiveToolGrant grant, AgentToolContext context) {
    var adapter = httpTools == null ? null : httpTools.getIfAvailable();
    if (adapter == null)
      throw new IllegalStateException("受控 HTTP 工具适配器不可用，不能装配该工具。");
    var spec = adapter.specification(grant, context);
    if (toolkit.getTool(spec.name()) != null)
      throw new IllegalStateException("私有工具名称重复：" + spec.name());
    toolkit.registerAgentTool(
        new GatewayAgentTool<>(
            ToolKind.PRIVATE_HTTP,
            ToolContracts.versionFor(ToolKind.PRIVATE_HTTP, 0),
            spec,
            context,
            grant));
  }

  private static int builtinVersion(ToolKind kind, AgentToolContext context) {
    int files =
        kind == ToolKind.WORKSPACE_WRITE
            ? context.writePaths().size()
            : context.authorizedPaths().size();
    return ToolContracts.versionFor(kind, files);
  }

  /**
   * 注册私有只读工具（历史入口，保留给只读声明与既有测试）。
   *
   * <p>新代码必须走 {@link #assembleGrants}：它会同时处理写入与 HTTP 工具。
   */
  public Toolkit assemblePrivate(List<PinnedTool> planned, AgentToolContext context) {
    var grants =
        planned.stream()
            .map(
                tool -> {
                  var spec = tool.spec();
                  ToolKind kind = spec.kind();
                  List<String> allowed =
                      kind == ToolKind.WORKSPACE_WRITE
                          ? PrivateToolGrants.filter(context.writePaths(), spec.fileExtensions())
                          : PrivateToolGrants.filter(
                              context.authorizedPaths(), spec.fileExtensions());
                  if (allowed.isEmpty())
                    throw new IllegalStateException(
                        "私有工具「"
                            + tool.name()
                            + "」没有匹配当前节点授权的文件（允许："
                            + String.join(", ", tool.fileExtensions())
                            + "）。");
                  return new EffectiveToolGrant(
                      spec.exposedName(),
                      kind,
                      EffectiveToolGrant.SOURCE_PRIVATE,
                      tool.id(),
                      tool.version(),
                      tool.sha256(),
                      spec.effect(),
                      spec.minimumRiskLevel(),
                      allowed,
                      spec.fileExtensions());
                })
            .toList();
    // 历史入口只注册私有工具，不重复注册内置工具；因此按来源过滤后再统一装配。
    var toolkit = new Toolkit();
    for (var grant : grants) {
      if (grant.kind() == ToolKind.PRIVATE_HTTP) {
        registerHttp(toolkit, grant, context);
      } else {
        registerPrivate(toolkit, grant, context);
      }
    }
    return toolkit;
  }

  static <T> ToolSpecification<T> privateSpec(
      ToolSpecification<T> original, EffectiveToolGrant grant, String locale) {
    boolean english = dev.workbench.framework.prompt.PromptResourceLoader.isEnglish(locale);
    boolean writes = grant.kind() == ToolKind.WORKSPACE_WRITE;
    String description =
        english
            ? grant.exposedName()
                + (writes ? " only writes these extensions: " : " only reads or searches these extensions: ")
                + String.join(", ", grant.allowedExtensions())
                + "; the current task and node authorization still apply."
            : grant.exposedName()
                + (writes ? " 只写入以下扩展名：" : " 只读取或搜索以下扩展名：")
                + String.join(", ", grant.allowedExtensions())
                + "；仍受当前任务与节点授权文件限制。";
    var spec =
        new ToolSpecification<>(
            grant.exposedName(),
            description,
            original.parameters(),
            java.util.stream.Stream.concat(
                    original.fingerprintPrefix().stream(),
                    java.util.stream.Stream.of(grant.sourceId(), "s" + grant.specSha256()))
                .toList(),
            original.startMessage(),
            original.validate(),
            original.action(),
            original.summarize(),
            original.resourceVersion());
    // 私有工具同样必须保留路径白名单校验：否则私有多文件工具会记 PATH_WHITELIST: SKIP，越界直到执行期才报错。
    return spec.withScopeValidate(original.scopeValidate());
  }

  /** 历史静态入口保留给既有测试。 */
  static <T> ToolSpecification<T> privateSpec(
      ToolSpecification<T> original, PinnedTool tool, String locale) {
    return privateSpec(
        original,
        new EffectiveToolGrant(
            tool.toolName(),
            tool.spec().kind(),
            EffectiveToolGrant.SOURCE_PRIVATE,
            tool.id(),
            tool.version(),
            tool.sha256(),
            tool.spec().effect(),
            tool.spec().minimumRiskLevel(),
            List.of(),
            tool.fileExtensions()),
        locale);
  }
}
