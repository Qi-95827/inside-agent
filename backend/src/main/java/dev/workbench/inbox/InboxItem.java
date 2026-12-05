package dev.workbench.inbox;

import java.time.Instant;

/**
 * 收件箱单条待办的白名单投影。
 *
 * <p>{@code id} 是由来源类型与底层记录标识拼成的稳定条目标识（如 {@code TOOL_APPROVAL:<uuid>}），
 * 跨三类来源唯一，可直接作为前端列表 key；{@code resourceId} 才是底层记录自身的标识。除下列字段外，
 * 绝不携带参数正文、决策理由、答复路径、Git 备注/远端地址或任何令牌原文。
 *
 * @param createdAt 三类来源的时间映射：工具审批取 {@code requestedAt}，补充与 Git 交付取 {@code createdAt}
 * @param expiresAt 仅工具审批有值；补充与 Git 交付为 {@code null}
 */
public record InboxItem(
    String id,
    InboxItemType itemType,
    String resourceId,
    String titleSummary,
    String status,
    String riskLevel,
    Instant createdAt,
    Instant expiresAt,
    InboxTargetType targetType,
    String targetId,
    String targetRoute) {}
