package dev.workbench.persistence.repository;

/**
 * 运行活跃度投影：收件箱据此判定审批与补充是否仍然可交互。
 *
 * <p>{@code RunEntity} 没有 {@code stopCause} 访问器，补充单的 {@code CHECK_FAILED} 判定必须走这个只读投影。
 */
public record RunActivityRow(String id, String taskId, String status, String stopCause) {}
