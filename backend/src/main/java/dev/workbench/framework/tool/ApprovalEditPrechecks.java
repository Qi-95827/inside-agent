package dev.workbench.framework.tool;

import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;

/**
 * Gate 5.5 改参同步预检的活跃调用注册表。
 *
 * <p>以审批单唯一 ID 登记与 {@code ToolGateway} 同源的 {@code editedValidate}；审批接口命中时先执行它，
 * 失败即拒绝受理。注册与注销都按 {@code (approvalId, validator)} 身份精确配对，避免复合键覆盖或旧调用
 * 误删新注册。注册表位于 {@code framework} 纯契约层，不依赖业务或持久化包。
 */
public final class ApprovalEditPrechecks {
  private static final Map<String, Consumer<String>> ACTIVE = new ConcurrentHashMap<>();

  private ApprovalEditPrechecks() {}

  public static void register(String approvalId, Consumer<String> validator) {
    if (approvalId != null && validator != null) ACTIVE.put(approvalId, validator);
  }

  /** 只移除本次注册的同一个 validator，绝不误删后来者。 */
  public static void unregister(String approvalId, Consumer<String> validator) {
    if (approvalId != null && validator != null) ACTIVE.remove(approvalId, validator);
  }

  /**
   * 执行活跃预检。
   *
   * @return true 表示命中并已通过；false 表示当前没有活跃调用，调用方应使用持久化兜底预检
   */
  public static boolean validate(String approvalId, String editedArgsJson) {
    if (approvalId == null) return false;
    Consumer<String> validator = ACTIVE.get(approvalId);
    if (validator == null) return false;
    validator.accept(editedArgsJson);
    return true;
  }

  /** 该审批单当前是否有活跃预检器；用于兜底预检无法重建同等约束时拒绝受理。 */
  public static boolean active(String approvalId) {
    return approvalId != null && ACTIVE.containsKey(approvalId);
  }

  /** 单次写入字节上限，与 ToolGateway 04 门保持同一数值。 */
  public static void requireWriteByteLimit(String content) {
    if (content != null && content.getBytes(StandardCharsets.UTF_8).length > 1_000_000)
      throw new IllegalArgumentException("单次写入超过 1,000,000 字节上限。");
  }
}
