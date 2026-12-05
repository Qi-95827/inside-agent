package dev.workbench.persistence.repository;

/**
 * 收件箱用的 Git 交付请求最小投影。
 *
 * <p>刻意不含 {@code note}/{@code resultDetail}/{@code remote}：标题只由 {@code kind} 与 {@code target} 组成。
 */
public record GitDeliveryInboxRow(
    String id, String workspaceId, String kind, String target, String status, String createdAt) {}
