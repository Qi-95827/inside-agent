package dev.workbench.modelconnection;

import dev.workbench.domain.ModelMode;
import dev.workbench.framework.api.CodedClientException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * 服务端模型策略的唯一裁决点（M1 收口）。
 *
 * <p>生产默认关闭 {@code MOCK} 与宿主机旧密钥：任何新建/确认/蓝图/分叉/迭代/想法整理/规划/私有草稿入口都必须先经过
 * 这里，禁止各入口各自复制一份开关判断，否则只要漏改一处就能绕过「纯 BYOK/Ollama」策略。
 *
 * <p>两个开关只在测试与本地兼容场景打开；{@link #legacyFallbackAllowed()} 仅用于保护既有测试对「缺省模型回退到
 * 默认连接/内置模拟」的历史假设，生产关闭时绝不允许静默回退。
 */
@Service
public class ModelPolicyService {
  /** 未提供可用 BYOK/Ollama 连接（或禁止 MOCK）时的稳定错误码。 */
  public static final String MODEL_CONNECTION_REQUIRED = "MODEL_CONNECTION_REQUIRED";
  /** 宿主机旧 DeepSeek 密钥被禁用时的稳定错误码。 */
  public static final String HOST_LEGACY_KEY_DISABLED = "HOST_LEGACY_KEY_DISABLED";
  /** BYOK 未配置参考单价却要求费用硬预算时的稳定错误码。 */
  public static final String MODEL_REFERENCE_PRICE_REQUIRED = "MODEL_REFERENCE_PRICE_REQUIRED";
  /** 多个连接/模型币种不一致时的稳定错误码。 */
  public static final String INCONSISTENT_BUDGET_CURRENCY = "INCONSISTENT_BUDGET_CURRENCY";
  /** 出站回环被关闭时的稳定错误码。 */
  public static final String LOOPBACK_DISABLED = "LOOPBACK_DISABLED";

  private final boolean allowMockRuns;
  private final boolean allowHostLegacyKey;

  public ModelPolicyService(
      @Value("${workbench.model.allow-mock-runs:false}") boolean allowMockRuns,
      @Value("${workbench.model.allow-host-legacy-key:false}") boolean allowHostLegacyKey) {
    this.allowMockRuns = allowMockRuns;
    this.allowHostLegacyKey = allowHostLegacyKey;
  }

  public boolean allowMockRuns() {
    return allowMockRuns;
  }

  public boolean allowHostLegacyKey() {
    return allowHostLegacyKey;
  }

  /**
   * 是否允许历史「缺省模型自动回退」。
   *
   * <p>只在测试与本地兼容开关打开时为真；生产默认关闭，入口必须要求显式连接并拒绝静默回退。
   */
  public boolean legacyFallbackAllowed() {
    return allowMockRuns;
  }

  /** 拒绝内置模拟模型；生产默认抛 {@code 400 MODEL_CONNECTION_REQUIRED}。 */
  public void requireMockAllowed(String scene) {
    if (allowMockRuns) return;
    throw new CodedClientException(
        MODEL_CONNECTION_REQUIRED,
        scene + "需要显式选择已启用的自有模型连接（BYOK/Ollama），内置模拟模型在生产环境已关闭。");
  }

  /** 拒绝宿主机旧 DeepSeek 密钥；生产默认抛 {@code 400 HOST_LEGACY_KEY_DISABLED}。 */
  public void requireHostLegacyAllowed(String scene) {
    if (allowHostLegacyKey) return;
    throw new CodedClientException(
        HOST_LEGACY_KEY_DISABLED,
        scene + "不能使用宿主机旧 DeepSeek 密钥，请在「设置 → 模型与 API Key」配置并启用自有连接。");
  }

  /** 校验影子模式的实际生效模式；{@code MOCK}/{@code DEEPSEEK} 按开关拒绝。 */
  public ModelMode requireMode(ModelMode mode, String scene) {
    if (mode == null) throw new CodedClientException(MODEL_CONNECTION_REQUIRED, scene + "缺少模型模式。");
    switch (mode) {
      case MOCK -> requireMockAllowed(scene);
      case DEEPSEEK -> requireHostLegacyAllowed(scene);
      case USER -> {
        // 连接由调用方继续校验归属与启用状态。
      }
    }
    return mode;
  }

  /** 要求显式 BYOK/Ollama 连接标识，绝不静默回退默认连接。 */
  public String requireUserConnection(String connectionId, String scene) {
    if (connectionId == null || connectionId.isBlank())
      throw new CodedClientException(
          MODEL_CONNECTION_REQUIRED, scene + "必须显式选择已启用的自有模型连接（BYOK/Ollama）。");
    return connectionId.strip();
  }
}
