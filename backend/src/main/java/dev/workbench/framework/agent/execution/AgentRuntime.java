package dev.workbench.framework.agent.execution;

import dev.workbench.domain.EventType;
import dev.workbench.domain.ModelKind;
import dev.workbench.domain.ToolKind;
import dev.workbench.framework.agent.assembly.AgentAssemblySnapshot;
import dev.workbench.framework.context.ContextBreakdown;
import dev.workbench.framework.control.ModelCallObservation;
import dev.workbench.framework.tool.ToolApprovalDecision;
import dev.workbench.framework.tool.ToolEffect;
import dev.workbench.framework.tool.ToolRiskAssessment;
import dev.workbench.framework.trace.Dispatch;
import dev.workbench.framework.trace.EvidenceCaptureModels;
import dev.workbench.framework.trace.GlassboxModels;
import dev.workbench.framework.trace.ModelHandle;
import dev.workbench.framework.trace.RequestRef;
import dev.workbench.framework.trace.TraceCorrelation;
import java.util.List;
import java.util.UUID;
import java.util.function.Consumer;

/** 框架适配层向项目运行控制器报告调用，不能绕过限制。 */
public interface AgentRuntime {
  ModelHandle beforeModel(ModelKind modelName);

  void modelResult(Integer inputTokens, Integer outputTokens);

  /**
   * 携带 M4 缓存/前缀观测的结算入口；默认退化为旧入口，历史测试桩无需同步改造。
   *
   * <p>账单 A 与账单 B 必须由适配层分别填写；未知厂商账单保持 null + UNREPORTED。
   */
  default void modelResult(
      Integer inputTokens, Integer outputTokens, ModelCallObservation observation) {
    modelResult(inputTokens, outputTokens);
  }

  /**
   * 按显式逻辑调用句柄结算：避免并发或迟到回调误结算后续调用槽。
   *
   * <p>默认委托到 {@link #modelResult(Integer, Integer, ModelCallObservation)}，保证既有测试桩无需同步覆写。
   */
  default void modelResult(
      ModelHandle handle,
      Integer inputTokens,
      Integer outputTokens,
      ModelCallObservation observation) {
    modelResult(inputTokens, outputTokens, observation);
  }

  /**
   * 通知本次模型流式输出的结束原因（如 {@code stop}、{@code length}、{@code max_tokens}）。
   *
   * <p>必须在 {@link #modelResult(Integer, Integer)} 之前调用，使运行时在输出限长等非自然结束时
   * 启用截断凭据兜底脱敏，而不是误按自然结束跳过截断收尾。
   */
  default void modelFinishReason(String finishReason) {}

  /** 记录单次模型调用的完整请求与响应透视快照（脱敏后存储）。 */
  default void modelTrace(GlassboxModels.ModelCallPayload payload) {}

  /** 按显式逻辑调用句柄记录模型透视快照；默认退化为旧入口以兼容测试桩。 */
  default void modelTrace(ModelHandle handle, GlassboxModels.ModelCallPayload payload) {
    modelTrace(payload);
  }

  /** 按显式句柄与单次派发记录完整脱敏模型输出证据（兼容退化到 {@link #modelTrace(ModelHandle, GlassboxModels.ModelCallPayload)}）。 */
  default void modelTrace(
      ModelHandle handle,
      Dispatch dispatch,
      GlassboxModels.ModelCallPayload payload,
      EvidenceCaptureModels.ModelOutputEvidence outputEvidence) {
    modelTrace(handle, payload);
  }

  /**
   * 带单次派发身份与入站工具结果关联的交付回调：压缩与校验完成后、订阅底层模型流前触发。
   */
  default void beforeModelDelivery(
      Dispatch dispatch,
      java.util.List<String> deliveredMessages,
      java.util.List<TraceCorrelation.InboundToolResultOrigin> inboundOrigins) {
    beforeModelDelivery(deliveredMessages);
  }

  /**
   * 携带完整结构化模型输入证据的交付回调；默认退化到三参重载保证测试桩与旧适配器零破坏。
   */
  default void beforeModelDelivery(
      Dispatch dispatch,
      java.util.List<String> deliveredMessages,
      java.util.List<TraceCorrelation.InboundToolResultOrigin> inboundOrigins,
      EvidenceCaptureModels.ModelDeliveryEvidence inputEvidence) {
    beforeModelDelivery(dispatch, deliveredMessages, inboundOrigins);
  }

  /** 本次实际派发收到终态响应并完成块引用分配时的可选观测回调。 */
  default void modelDispatchCompleted(
      Dispatch dispatch,
      java.util.List<RequestRef> requestRefs,
      TraceCorrelation.OriginStatus blockMappingStatus) {}

  /** 本次实际派发失败或被取消时的可选观测回调。 */
  default void modelDispatchFailed(Dispatch dispatch, Throwable error) {}

  default void modelDispatchCancelled(Dispatch dispatch) {}

  /**
   * 首次最终请求即将交付模型适配器（压缩已完成、之后必然发生网络调用）。
   *
   * <p>归因必须在这里绑定，而不是等流正常结束后补写：失败、取消与进行中的首调也都已经真实交付。
   */
  default void beforeModelDelivery(String promptText) {}

  /**
   * 按消息边界保留的首次交付回调：每条 {@code Msg} 独立成项，禁止拼接后跨消息做 JSON 解析或归因。
   *
   * <p>默认按换行拼接退回单串重载以兼容历史测试桩；正式运行时覆写本方法并逐条消息独立判定。
   */
  default void beforeModelDelivery(java.util.List<String> deliveredMessages) {
    if (deliveredMessages == null || deliveredMessages.isEmpty()) {
      beforeModelDelivery("");
      return;
    }
    var joined = new StringBuilder();
    for (String message : deliveredMessages) {
      if (message != null) joined.append(message);
      joined.append('\n');
    }
    beforeModelDelivery(joined.toString());
  }

  /** 四级上下文压缩已执行；记录分桶、等级与节省比例，不写消息正文。 */
  default void contextCompacted(ContextBreakdown breakdown) {}

  /** 本轮模型调用失败或被取消：必须释放已预留的费用额度（重复调用需幂等）。 */
  default void modelFailed() {}

  /** 模型流式片段；仅用于瞬态 SSE 推送，不写入高膨胀事件表。 */
  default void modelDelta(String text) {}

  /**
   * 推理模型思考链的流式片段。
   *
   * <p>与 {@link #modelDelta(String)} 分开上报：思考链不是最终答案，混在正文里会污染
   * 打字机效果，也让「先想后答」的结构无法还原。同样的理由，它同样只走瞬态通道。
   */
  default void modelReasoningDelta(String text) {}

  /**
   * Gate 5.5：高危工具调用在 Gate 5 通过后请求用户决策。
   *
   * <p>默认拒绝自动执行高危调用；正式实现由运行控制接入持久化审批单。
   */
  default ToolApprovalDecision approvalDecision(
      String toolName, int version, String argsJson, ToolRiskAssessment risk) {
    return ToolApprovalDecision.reject("当前运行未配置动态审批通道，高危工具不会自动执行。");
  }

  /**
   * 携带工具规格摘要的审批入口。
   *
   * <p>V2 审批单必须绑定 {@code specSha256} 才能让「工具升级或改配后旧批准单失效」成立；默认实现
   * 退化为不带摘要的旧入口，保证历史运行与测试桩无需同步改造。
   */
  default ToolApprovalDecision approvalDecision(
      String toolName, int version, String argsJson, ToolRiskAssessment risk, String specSha256) {
    return approvalDecision(toolName, version, argsJson, risk);
  }

  /**
   * 携带改参同步预检器的审批入口。
   *
   * <p>运行控制器在审批单落库后以审批单 ID 登记 {@code editedValidate}，供审批接口在受理前同步复用；
   * 默认实现忽略预检器并退化为旧入口，保证历史桩与旧调用路径无需同步改造。
   */
  default ToolApprovalDecision approvalDecision(
      String toolName,
      int version,
      String argsJson,
      ToolRiskAssessment risk,
      String specSha256,
      java.util.function.Consumer<String> editedValidate) {
    return approvalDecision(toolName, version, argsJson, risk, specSha256);
  }

  /**
   * 携带真实运行态 effect 与目标路径的审批入口。
   *
   * <p>只读 MCP 与工作区写工具共用审批通道，但 effect 不能由工具名前缀猜测。默认实现丢弃运行态事实并
   * 退化为既有 6/5/4 参分发链，保证历史测试桩无需同步覆写；真实运行控制器覆写并透传到审批服务。
   */
  default ToolApprovalDecision approvalDecision(
      String toolName,
      int version,
      String argsJson,
      ToolRiskAssessment risk,
      String specSha256,
      ToolEffect effect,
      List<String> targetPaths,
      Consumer<String> editedValidate) {
    return approvalDecision(toolName, version, argsJson, risk, specSha256, editedValidate);
  }

  /** 价格版本允许的单次输出上限；没有硬费用预算时为空。 */
  default Integer maxOutputTokens() {
    return null;
  }

  /**
   * 审批改参同步预检的活跃作用域（运行 + 节点）。
   *
   * <p>只有真实运行控制器能提供；测试桩返回 null 时审批接口使用持久化兜底预检。
   */
  default String approvalScopeKey() {
    return null;
  }

  /** 派发前核对输入规模是否超过价格版本的可计价上界。 */
  default void verifyModelInput(String input) {}

  /** 在第一次模型调用之前提交已创建实例的实际装配。 */
  void assemblyResolved(AgentAssemblySnapshot.Components components);

  UUID beforeTool(ToolKind tool, int version, String fingerprint);

  /**
   * 携带模型请求引用（{@link RequestRef}）的受控工具准入入口。
   *
   * <p>无模型发起的规则动作或缺失引用时 {@code requestRef} 允许为 {@code null}；
   * 绝不在此处回退 {@code lastModelCallId} 猜边。
   */
  default UUID beforeTool(ToolKind tool, int version, String fingerprint, RequestRef requestRef) {
    return beforeTool(tool, version, fingerprint);
  }

  void check();

  void event(EventType type, String message);

  void toolResult(String result);

  /** 额外保存本次只读调用观察到的资源版本；旧实现可忽略。 */
  default void toolResult(String result, String resourceVersion) {
    toolResult(result);
  }

  /** 按显式平台执行 ID 结算工具调用，保证异步并发逆序结束时不串槽。 */
  default void toolResult(UUID callId, String result, String resourceVersion) {
    toolResult(result, resourceVersion);
  }

  /** 已启动的调用被输入校验拒绝，保留失败状态与安全错误摘要。 */
  void toolRejected(String safeMessage);

  /** 按显式平台执行 ID 结算被拒绝的工具调用。 */
  default void toolRejected(UUID callId, String safeMessage) {
    toolRejected(safeMessage);
  }

  /** 记录单次工具调用的入参、ToolGateway 安检明细与完整结果。 */
  default void toolTrace(UUID callId, GlassboxModels.ToolCallTrace trace) {}

  /**
   * 记录完整脱敏工具入出全文（独立于旧 64KB 截断上限，供 A1 8 MiB 分片台账留存）。
   */
  default void toolTrace(
      UUID callId,
      GlassboxModels.ToolCallTrace trace,
      String fullMaskedInputArgs,
      String fullMaskedResult) {
    toolTrace(callId, trace);
  }

  /**
   * 单道安检门刚刚产生判定：用于运行中的横向流水线实时点亮。
   *
   * <p>同一次调用的完整判定仍由 {@link #toolTrace(UUID, GlassboxModels.ToolCallTrace)} 持久化；
   * 这里只是把同一条事实提前推给正在观看的用户，不引入第二份真相。
   */
  default void toolGateProgress(String toolName, GlassboxModels.GatewayCheck check) {}

  /**
   * 后台辅助模型调用（如 L2 上下文摘要）产生的用量。
   *
   * <p>这类调用不经过主模型调用的开始/结算配对，必须单独入口记账，否则会绕过运行费用与 Token 限制。
   */
  default void auxiliaryModelUsage(Integer inputTokens, Integer outputTokens) {}

  /**
   * 为只读子分队派生一个受同一运行控制与费用账本约束的运行时。
   *
   * <p>子实例必须使用**独立的 agentId**：运行控制按 agentId 归集模型/工具调用槽，复用父标识会把
   * 子分队的调用错记到父节点上。默认实现表示「当前运行不支持派生」，由真实运行控制器覆写。
   */
  default AgentRuntime subagentRuntime(String childAgentId) {
    throw new UnsupportedOperationException("当前运行不支持派发只读子分队。");
  }
}
