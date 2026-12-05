package dev.workbench.persistence.repository;

import dev.workbench.framework.tool.ToolApprovalStatus;

/**
 * 收件箱用的工具审批单最小投影。
 *
 * <p>只取标题与活跃判定所需的列，绝不把 {@code originalArgsJson}/{@code editedArgsJson}/
 * {@code decisionReason} 读进内存，从数据访问层就掐断正文外泄路径。
 */
public record ToolApprovalInboxRow(
    String id,
    String runId,
    String toolName,
    String riskLevel,
    ToolApprovalStatus status,
    String requestedAt,
    String expiresAt) {}
