package dev.workbench.inbox;

import java.util.List;

/**
 * 跨运行「待我确认」聚合响应。
 *
 * <p>计数、排序与分页全部在服务端对已鉴权集合完成；{@code countsByType} 与 {@code totalCount} 描述的是
 * 过滤后的活跃全集，{@code items} 只含当前窗口。
 *
 * @param schemaVersion 响应结构版本，供前端按版本兼容
 * @param hasMore {@code offset + 当前页条数 < totalCount}
 */
public record InboxResponse(
    int schemaVersion,
    int totalCount,
    InboxCounts countsByType,
    int limit,
    int offset,
    boolean hasMore,
    List<InboxItem> items) {}
