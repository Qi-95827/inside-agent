package dev.workbench.domain;

/** 本地系统内受控工具类型，显示名称保持与历史调用记录兼容。 */
public enum ToolKind {
  /** 不访问实际仓库的模拟检查。 */
  SIMULATED_INSPECTION("模拟检查工具"),
  /** 读取用户授权的单个工作区文件。 */
  WORKSPACE_READ("读取授权文件"),
  /** 在授权的文件集合内搜索字面文本。 */
  WORKSPACE_SEARCH("搜索授权文件"),
  /** 写入用户授权的单个工作区文件。 */
  WORKSPACE_WRITE("修改授权文件"),
  /** 检索工作区知识库并返回带 BM25 / 向量 / RRF 证据的片段。 */
  KNOWLEDGE_SEARCH("检索知识库"),
  /** 回读本次运行被 L1 卸载的上下文产物原文。 */
  CONTEXT_ARTIFACT_READ("回读上下文产物"),
  /** 用户声明的 L2 受控 HTTP 工具；目标 origin 在发布时冻结，发送前固定套接字地址。 */
  PRIVATE_HTTP("受控 HTTP 工具"),
  /** 外部 MCP 工具；名称由适配层使用命名空间暴露，执行仍经过 Tool Gateway。 */
  MCP("MCP 外部工具"),
  /**
   * JIT 按需翻书：首轮只给技能索引卡，模型需要细节时按技能标识回读授权手册正文。
   *
   * <p>记录名与模型看到的工具名一致（{@code read_skill_manual}），这样调用记录、玻璃盒与前端
   * 都用同一个稳定标识，不需要再按枚举名反查。
   */
  SKILL_MANUAL_READ("read_skill_manual"),
  /**
   * 深度=1 的只读探索子分队：主节点派发一次短窗口只读检索，只收回精炼摘要。
   *
   * <p>记录名与模型看到的工具名一致（{@code delegate_readonly_explore}）。该工具只在
   * {@code delegationDepth == 0} 的父节点装配；子分队侧被物理剥离，深度封顶由
   * {@code AgentExecutionRequest#delegationDepth} 与实际注册共同保证。
   */
  SUBAGENT_READONLY_EXPLORE("delegate_readonly_explore");

  private final String recordName;

  ToolKind(String recordName) {
    this.recordName = recordName;
  }

  public String recordName() {
    return recordName;
  }
}
