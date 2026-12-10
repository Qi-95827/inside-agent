package dev.workbench.framework.api;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 控制器本地异常处理器的统一响应体。
 *
 * <p>各控制器为了保持历史 400/404 语义各自声明了 {@code @ExceptionHandler}，控制器本地处理器优先级高于全局
 * {@code ApiExceptionHandler}。如果它们只返回 {@code message}，带稳定错误码的
 * {@link CodedClientException} 会在这些入口丢掉 {@code errorCode}，前端就无法区分「补连接」「补参考单价」
 * 「改回环开关」等不同处置。这里统一补齐，非带码异常保持原有响应形状。
 */
public final class ApiErrorBodies {
  private ApiErrorBodies() {}

  public static Map<String, String> body(RuntimeException error) {
    Map<String, String> body = new LinkedHashMap<>();
    if (error instanceof CodedClientException coded) {
      body.put("errorCode", coded.errorCode());
      if (coded.field() != null) body.put("field", coded.field());
    }
    body.put("message", error.getMessage() == null ? "请求无效。" : error.getMessage());
    return body;
  }
}
