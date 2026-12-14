package dev.workbench.framework.trace;

/**
 * 单次实际模型派发尝试：在真正订阅底层模型流前由适配器分配从 0 开始的单调序数。
 *
 * <p>重试或重订阅会递增 {@code dispatchOrdinal}；回调仅捕获本次局部 {@code Dispatch}，避免迟到响应覆盖后续尝试。
 */
public record Dispatch(ModelHandle handle, int dispatchOrdinal) {

  public Dispatch {
    handle = handle == null ? ModelHandle.UNBOUND : handle;
    if (dispatchOrdinal < 0)
      throw new IllegalArgumentException("dispatchOrdinal 不能为负数：" + dispatchOrdinal);
  }

  public Scope scope() {
    return handle.scope();
  }

  public String modelCallId() {
    return handle.modelCallId();
  }
}
