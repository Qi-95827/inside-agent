package dev.workbench.framework.api;

/**
 * 带稳定错误码的受控客户端错误。
 *
 * <p>接口层需要让前端按错误码决定交互（补连接、补参考单价、改换本机回环等），而不是解析本地化文案。
 * 继承 {@link IllegalArgumentException} 保持既有「参数类错误 => 400」的语义；由全局异常处理器单独映射为
 * {@code {"errorCode": "...", "message": "..."}}，其余非法参数仍走历史兜底分支。
 */
public class CodedClientException extends IllegalArgumentException {
  private final String errorCode;
  /** 可选的字段级定位；审批改参预检失败时用于前端精准高亮。 */
  private final String field;

  public CodedClientException(String errorCode, String message) {
    this(errorCode, message, null);
  }

  public CodedClientException(String errorCode, String message, String field) {
    super(message == null || message.isBlank() ? errorCode : message);
    if (errorCode == null || errorCode.isBlank())
      throw new IllegalArgumentException("错误码不能为空。");
    this.errorCode = errorCode;
    this.field = field == null || field.isBlank() ? null : field;
  }

  public String errorCode() {
    return errorCode;
  }

  public String field() {
    return field;
  }
}
