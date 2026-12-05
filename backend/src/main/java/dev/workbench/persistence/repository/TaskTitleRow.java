package dev.workbench.persistence.repository;

/** 任务短标题投影：收件箱只取目标用于组装摘要，不读取约束、验收等正文列。 */
public record TaskTitleRow(String id, String goal) {}
