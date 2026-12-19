package dev.workbench.framework.tool;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.domain.EventType;
import dev.workbench.domain.ToolKind;
import dev.workbench.domain.WorkspaceVersionConflict;
import dev.workbench.framework.agent.execution.AgentRuntime;
import dev.workbench.framework.trace.GlassboxModels.GatewayCheck;
import dev.workbench.framework.trace.GlassboxModels.ToolCallTrace;
import dev.workbench.framework.trace.SensitiveDataMasker;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Function;

/** 统一检查实例权限、控制调用，并记录结构化结果。 */
public final class ToolGateway {
  final ObjectMapper json;
  final AgentRuntime runtime;
  final AtomicReference<RuntimeException> failure;
  final ToolRiskPolicy riskPolicy;
  final SecurityHookPort securityHooks;
  final WorkspaceSnapshotPort workspaceSnapshots;
  final String workspaceId;

  public ToolGateway(
      ObjectMapper json, AgentRuntime runtime, AtomicReference<RuntimeException> failure) {
    this(json, runtime, failure, new ConservativeToolRiskPolicy());
  }

  public ToolGateway(
      ObjectMapper json,
      AgentRuntime runtime,
      AtomicReference<RuntimeException> failure,
      ToolRiskPolicy riskPolicy) {
    this(json, runtime, failure, riskPolicy, null, null, null);
  }

  public ToolGateway(
      ObjectMapper json,
      AgentRuntime runtime,
      AtomicReference<RuntimeException> failure,
      ToolRiskPolicy riskPolicy,
      SecurityHookPort securityHooks,
      WorkspaceSnapshotPort workspaceSnapshots,
      String workspaceId) {
    this.json = json;
    this.runtime = runtime;
    this.failure = failure;
    this.riskPolicy = riskPolicy == null ? new ConservativeToolRiskPolicy() : riskPolicy;
    this.securityHooks = securityHooks;
    this.workspaceSnapshots = workspaceSnapshots;
    this.workspaceId = workspaceId;
  }

  /** 显式传入工具实现的服务端契约版本。 */
  public <T> String execute(
      ToolKind kind,
      int version,
      String fingerprint,
      ToolEffect effect,
      String start,
      Function<T, String> summary,
      Callable<T> action) {
    return execute(kind, version, fingerprint, effect, start, summary, () -> {}, action);
  }

  /** 版本由服务端指定；参数验证须无副作用，写动作异常不能推断为没有写入。 */
  public <T> String execute(
      ToolKind kind,
      int toolVersion,
      String fingerprint,
      ToolEffect effect,
      String start,
      Function<T, String> summary,
      Runnable validate,
      Callable<T> action) {
    return execute(kind, toolVersion, fingerprint, effect, start, summary, validate, null, action);
  }

  /**
   * 额外记录这次调用观察到的资源版本，作为只读工作区恢复的证据。
   *
   * <p>版本在动作成功后计算；失败或拒绝的调用不产生版本证据。
   */
  public <T> String execute(
      ToolKind kind,
      int toolVersion,
      String fingerprint,
      ToolEffect effect,
      String start,
      Function<T, String> summary,
      Runnable validate,
      Function<T, String> resourceVersion,
      Callable<T> action) {
    return execute(
        kind,
        toolVersion,
        fingerprint,
        null,
        effect,
        start,
        summary,
        validate,
        resourceVersion,
        null,
        null,
        action);
  }

  /**
   * 带 Gate 5.5 的完整执行入口。
   *
   * <p>{@code argsJson} 只用于风险分级与审批单展示；{@code editedValidate} 和 {@code editedAction} 让“改参放行”重新经过
   * Gate 5 授权交集校验后再执行。
   */
  public <T> String execute(
      ToolKind kind,
      int toolVersion,
      String fingerprint,
      String argsJson,
      ToolEffect effect,
      String start,
      Function<T, String> summary,
      Runnable validate,
      Function<T, String> resourceVersion,
      java.util.function.Consumer<String> editedValidate,
      java.util.function.Function<String, T> editedAction,
      Callable<T> action) {

    return execute(
        kind,
        kind.name(),
        toolVersion,
        fingerprint,
        argsJson,
        effect,
        start,
        summary,
        validate,
        resourceVersion,
        editedValidate,
        editedAction,
        action);
  }

  /** 带明确目标路径的版本（工具名默认取枚举名），供内置写入工具注入真实写入目标。 */
  public <T> String execute(
      ToolKind kind,
      int toolVersion,
      String fingerprint,
      String argsJson,
      ToolEffect effect,
      String start,
      Function<T, String> summary,
      Runnable validate,
      Function<T, String> resourceVersion,
      java.util.function.Consumer<String> editedValidate,
      java.util.function.Function<String, T> editedAction,
      java.util.List<String> targetPaths,
      Callable<T> action) {
    return execute(
        kind,
        kind.name(),
        toolVersion,
        fingerprint,
        argsJson,
        effect,
        start,
        summary,
        validate,
        resourceVersion,
        editedValidate,
        editedAction,
        targetPaths,
        action);
  }

  /** 保留动态注册工具的逻辑名称，供网关证据和风险策略使用。 */
  public <T> String execute(
      ToolKind kind,
      String toolName,
      int toolVersion,
      String fingerprint,
      String argsJson,
      ToolEffect effect,
      String start,
      Function<T, String> summary,
      Runnable validate,
      Function<T, String> resourceVersion,
      java.util.function.Consumer<String> editedValidate,
      java.util.function.Function<String, T> editedAction,
      Callable<T> action) {
    return execute(
        kind,
        toolName,
        toolVersion,
        fingerprint,
        argsJson,
        effect,
        start,
        summary,
        validate,
        resourceVersion,
        editedValidate,
        editedAction,
        java.util.List.of(),
        action);
  }

  /**
   * 带明确目标路径的完整执行入口。
   *
   * <p>风险策略需要真实写入目标才能判断是否命中敏感文件；只靠参数 JSON 文本匹配会被代码正文中的 {@code security} 之类字样误伤，也会漏掉单文件闭包写入。
   */
  public <T> String execute(
      ToolKind kind,
      String toolName,
      int toolVersion,
      String fingerprint,
      String argsJson,
      ToolEffect effect,
      String start,
      Function<T, String> summary,
      Runnable validate,
      Function<T, String> resourceVersion,
      java.util.function.Consumer<String> editedValidate,
      java.util.function.Function<String, T> editedAction,
      java.util.List<String> targetPaths,
      Callable<T> action) {
    return execute(
        kind,
        toolName,
        toolVersion,
        fingerprint,
        argsJson,
        effect,
        start,
        summary,
        null,
        validate,
        resourceVersion,
        editedValidate,
        editedAction,
        targetPaths,
        action);
  }

  /**
   * 参数 Schema 与路径白名单分离的完整入口。
   *
   * <p>{@code scopeValidate} 为 null 表示该工具没有路径参数：此时 PATH_WHITELIST 记为 SKIP，而不是伪造 PASS。
   * 两道校验各自归因：路径越界只记 PATH_WHITELIST DENY，参数类型错误只记 ARGUMENT_SCHEMA DENY。
   */
  public <T> String execute(
      ToolKind kind,
      String toolName,
      int toolVersion,
      String fingerprint,
      String argsJson,
      ToolEffect effect,
      String start,
      Function<T, String> summary,
      Runnable scopeValidate,
      Runnable validate,
      Function<T, String> resourceVersion,
      java.util.function.Consumer<String> editedValidate,
      java.util.function.Function<String, T> editedAction,
      java.util.List<String> targetPaths,
      Callable<T> action) {
    return execute(
        kind,
        toolName,
        toolVersion,
        fingerprint,
        argsJson,
        effect,
        start,
        summary,
        scopeValidate,
        validate,
        resourceVersion,
        editedValidate,
        editedAction,
        targetPaths,
        action,
        ToolRiskLevel.LOW,
        "");
  }

  /**
   * 携带工具来源契约的完整入口。
   *
   * <p>{@code minimumRiskLevel} 来自服务端解析出的 {@link EffectiveToolGrant}：最终风险取
   * {@code max(策略风险, 契约风险)}，因此私有写入无法靠声明降级；{@code specSha256} 供 Gate 5.5 审批复用
   * 逐字比对工具规格，工具升级或改配后旧批准单立即失效。
   */
  public <T> String execute(
      ToolKind kind,
      String toolName,
      int toolVersion,
      String fingerprint,
      String argsJson,
      ToolEffect effect,
      String start,
      Function<T, String> summary,
      Runnable scopeValidate,
      Runnable validate,
      Function<T, String> resourceVersion,
      java.util.function.Consumer<String> editedValidate,
      java.util.function.Function<String, T> editedAction,
      java.util.List<String> targetPaths,
      Callable<T> action,
      ToolRiskLevel minimumRiskLevel,
      String specSha256) {
    return execute(
        kind,
        toolName,
        toolVersion,
        fingerprint,
        argsJson,
        effect,
        start,
        summary,
        scopeValidate,
        validate,
        resourceVersion,
        editedValidate,
        editedAction,
        targetPaths,
        action,
        minimumRiskLevel,
        specSha256,
        null);
  }

  /**
   * 携带写文件回执证据钩子的最终入口。
   *
   * <p>{@code writeEvidence} 只由真实工作区写入工具提供：07/08 必须依据回执显式产出，
   * 绝不凭 {@code effect == WRITE && status == SUCCESS} 泛化判定。
   */
  public <T> String execute(
      ToolKind kind,
      String toolName,
      int toolVersion,
      String fingerprint,
      String argsJson,
      ToolEffect effect,
      String start,
      Function<T, String> summary,
      Runnable scopeValidate,
      Runnable validate,
      Function<T, String> resourceVersion,
      java.util.function.Consumer<String> editedValidate,
      java.util.function.Function<String, T> editedAction,
      java.util.List<String> targetPaths,
      Callable<T> action,
      ToolRiskLevel minimumRiskLevel,
      String specSha256,
      java.util.function.Function<T, java.util.Map<String, Object>> writeEvidence) {
    return execute(
        kind,
        toolName,
        toolVersion,
        fingerprint,
        argsJson,
        effect,
        start,
        summary,
        scopeValidate,
        validate,
        resourceVersion,
        editedValidate,
        editedAction,
        targetPaths,
        action,
        minimumRiskLevel,
        specSha256,
        writeEvidence,
        null,
        null);
  }

  /**
   * 携带显式模型请求引用（{@code requestRef}）与平台执行 ID 回传槽的完整入口。
   *
   * <p>{@code requestRef} 可空（规则动作、缺失边界或歧义）；{@code callIdSink} 在 {@code beforeTool}
   * 成功后立即写入平台生成的 {@code callId}，供上层构造 {@code ToolOrigin}。
   */
  public <T> String execute(
      ToolKind kind,
      String toolName,
      int toolVersion,
      String fingerprint,
      String argsJson,
      ToolEffect effect,
      String start,
      Function<T, String> summary,
      Runnable scopeValidate,
      Runnable validate,
      Function<T, String> resourceVersion,
      java.util.function.Consumer<String> editedValidate,
      java.util.function.Function<String, T> editedAction,
      java.util.List<String> targetPaths,
      Callable<T> action,
      ToolRiskLevel minimumRiskLevel,
      String specSha256,
      java.util.function.Function<T, java.util.Map<String, Object>> writeEvidence,
      dev.workbench.framework.trace.RequestRef requestRef,
      AtomicReference<UUID> callIdSink) {
    if (toolVersion < 1) throw new IllegalArgumentException("工具版本无效。");
    synchronized (runtime) {
      // 同一轮中的后续工具也不能越过此前的受控停止或结果未知状态。
      var stopped = failure.get();
      if (stopped != null) throw stopped;
      boolean actionStarted = false;
      boolean hookRequiresApproval = false;
      var checks = new ArrayList<GatewayCheck>();
      var safeTargetPaths =
          targetPaths == null ? java.util.List.<String>of() : java.util.List.copyOf(targetPaths);
      // 指纹仅用于防循环查重；玻璃盒轨迹只记录实际生效的工具参数 JSON（兼容入口未传参数时显式标记未提供，绝不回退为指纹）。
      String traceArgs =
          argsJson != null && !argsJson.isBlank() ? argsJson : "{\"_argsProvided\":false}";
      try {
        var callId =
            requestRef == null
                ? runtime.beforeTool(kind, toolVersion, fingerprint)
                : runtime.beforeTool(kind, toolVersion, fingerprint, requestRef);
        if (callIdSink != null) callIdSink.set(callId);
        // 前置系统基础守卫：不属于规范 8 门分母，也绝不冒充 04/05。
        ToolGatewayGateSupport.addCheck(this, 
            toolName,
            checks,
            ToolGatewayGateSupport.gate(
                "BUDGET_AND_LOOP",
                "预算与防循环检查",
                "PASS",
                "总工具限额、单工具限额与重复指纹均在阈值内",
                null));
        // 前置取消/暂停检查真实执行于 01 之前；它属于 8 门分母外的前置守卫，
        // 因此后续路径拒绝时仍保持真实 PASS，不再伪造 SKIP。
        runtime.check();
        ToolGatewayGateSupport.addCheck(this, 
            toolName,
            checks,
            ToolGatewayGateSupport.gate("CANCEL_STATE", "取消与暂停检查", "PASS", "运行未取消且未挂起", null));
        ToolGatewayGateSupport.addCheck(this, 
            toolName,
            checks,
            ToolGatewayGateSupport.gate(
                "OWNERSHIP_AND_SCOPE",
                "身份与归属鉴权",
                "PASS",
                "运行实例已通过服务端归属与工作区范围校验",
                ToolGatewayGateSupport.evidence(
                    "toolVersion", toolVersion,
                    "effect", effect.name(),
                    "grantedByNode", toolName)));
        ToolGatewayGateSupport.addCheck(this, 
            toolName,
            checks,
            ToolGatewayGateSupport.gate(
                "TOOL_REGISTRY_GRANT",
                "工具注册与节点权限",
                "PASS",
                toolName + " v" + toolVersion + " 命中本节点授权工具集（" + effect.name() + "）",
                ToolGatewayGateSupport.evidence(
                    "toolVersion", toolVersion,
                    "effect", effect.name(),
                    "grantedByNode", toolName)));

        Instant started = Instant.now();
        long nanos = System.nanoTime();
        runtime.event(EventType.TOOL_STARTED, start);
        T data;
        long actionStartedAt = 0;
        var pre =
            ToolGatewayPreCheckSupport.runPreChecks(
                this,
                callId,
                kind,
                toolName,
                toolVersion,
                argsJson,
                traceArgs,
                effect,
                started,
                nanos,
                safeTargetPaths,
                scopeValidate,
                validate,
                checks,
                requestRef != null);
        if (pre.rejectedJson() != null) return pre.rejectedJson();
        hookRequiresApproval = pre.hookRequiresApproval();
        var state = new ToolGatewayApprovalSupport.InvocationState(traceArgs);
        try {
          var approved =
              ToolGatewayApprovalSupport.assessAndInvoke(
                  this,
                  callId,
                  kind,
                  toolName,
                  toolVersion,
                  argsJson,
                  state,
                  effect,
                  started,
                  nanos,
                  targetPaths,
                  safeTargetPaths,
                  minimumRiskLevel,
                  specSha256,
                  hookRequiresApproval,
                  editedValidate,
                  editedAction,
                  action,
                  checks,
                  requestRef != null);
          actionStartedAt = state.actionStartedAt;
          actionStarted = state.actionStarted;
          traceArgs = state.traceArgs;
          if (approved.rejectedJson() != null) return approved.rejectedJson();
          data = approved.data();
        } catch (WorkspaceVersionConflict e) {
          actionStarted = false;
          traceArgs = state.traceArgs;
          actionStartedAt = state.actionStartedAt;
          return ToolGatewayPostWriteSupport.handleVersionConflict(
              this,
              callId,
              kind,
              toolName,
              toolVersion,
              effect,
              started,
              nanos,
              traceArgs,
              checks,
              state.approval,
              actionStartedAt,
              requestRef != null,
              e);
        } catch (IllegalArgumentException e) {
          actionStarted = state.actionStarted;
          traceArgs = state.traceArgs;
          return ToolGatewayPostWriteSupport.handleIllegalArgument(
              this,
              callId,
              kind,
              toolName,
              toolVersion,
              effect,
              started,
              nanos,
              traceArgs,
              checks,
              requestRef != null,
              e);
        } catch (Exception e) {
          actionStarted = state.actionStarted;
          throw e;
        }
        return ToolGatewayPostWriteSupport.finishSuccess(
            this,
            callId,
            kind,
            toolName,
            toolVersion,
            effect,
            started,
            nanos,
            traceArgs,
            checks,
            data,
            actionStartedAt,
            summary,
            resourceVersion,
            writeEvidence,
            requestRef);
      } catch (InterruptedException e) {
        Thread.currentThread().interrupt();
        throw ToolGatewayGateSupport.recordFailure(
            this, effect, actionStarted, new IllegalStateException("工具执行被中断，结果可能未知。", e));
      } catch (RuntimeException e) {
        throw ToolGatewayGateSupport.recordFailure(this, effect, actionStarted, e);
      } catch (JsonProcessingException e) {
        throw ToolGatewayGateSupport.recordFailure(
            this, effect, actionStarted, new IllegalStateException("工具结果无法序列化。", e));
      } catch (Exception e) {
        throw ToolGatewayGateSupport.recordFailure(
            this, effect, actionStarted, new IllegalStateException("工具执行失败。", e));
      }
    }
  }
}
