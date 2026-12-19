package dev.workbench.persistence.repository.view;

/**
 * 单次模型调用的轻量上下文预算元数据投影。
 *
 * <p>仅包含压缩层级与结构化分段预算 JSON，绝不加载 64KB 级的请求/响应正文列。
 */
public record ModelCallContextMetadata(
    String modelCallId, String compactionTier, String contextBreakdownJson) {}
