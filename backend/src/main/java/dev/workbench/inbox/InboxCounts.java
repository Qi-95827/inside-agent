package dev.workbench.inbox;

import com.fasterxml.jackson.annotation.JsonProperty;

/**
 * 按来源类型统计的活跃待办数量。
 *
 * <p>JSON 键固定为大写常量名（`TOOL_APPROVAL` / `SUPPLEMENT` / `GIT_DELIVERY`），统计的是过滤后的活跃全集，
 * 不是当前页。
 */
public record InboxCounts(
    @JsonProperty("TOOL_APPROVAL") int toolApproval,
    @JsonProperty("SUPPLEMENT") int supplement,
    @JsonProperty("GIT_DELIVERY") int gitDelivery) {}
