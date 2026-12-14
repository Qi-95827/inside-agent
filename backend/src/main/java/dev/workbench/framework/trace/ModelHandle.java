package dev.workbench.framework.trace;

/**
 * 逻辑模型调用句柄：绑定作用域与服务端生成的 {@code modelCallId}。
 *
 * <p>一次逻辑模型调用在发生内部/外部重试前先取得唯一句柄，后续所有派发与结果归因均锚定到此句柄。
 */
public record ModelHandle(Scope scope, String modelCallId) {

  public static final ModelHandle UNBOUND = new ModelHandle(Scope.EMPTY, null);

  public ModelHandle {
    scope = scope == null ? Scope.EMPTY : scope;
    modelCallId = modelCallId == null || modelCallId.isBlank() ? null : modelCallId.strip();
  }

  public boolean hasCallId() {
    return modelCallId != null;
  }
}
