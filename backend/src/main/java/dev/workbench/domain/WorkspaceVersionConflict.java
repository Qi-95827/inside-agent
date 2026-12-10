package dev.workbench.domain;

/** 文件版本不匹配且目标写入尚未执行，可重新读取后人工或模型修正参数。 */
public class WorkspaceVersionConflict extends IllegalStateException {
  private final String actualSha256;

  public WorkspaceVersionConflict(String message) {
    this(message, null);
  }

  /** 携带冲突时真实读盘观测到的实际摘要；未观测到时为 null。 */
  public WorkspaceVersionConflict(String message, String actualSha256) {
    super(message);
    this.actualSha256 = actualSha256;
  }

  public String actualSha256() {
    return actualSha256;
  }
}
