package dev.workbench.persistence.repository;

import dev.workbench.persistence.entity.RunSupplementEntity.Status;

/**
 * 收件箱用的补充单最小投影。
 *
 * <p>刻意不含 {@code question}/{@code answerPath}：补充摘要只需要原因码，完整提问由运行详情页在独立鉴权后读取。
 */
public record SupplementInboxRow(
    String id, String runId, String reasonCode, Status status, String createdAt) {}
