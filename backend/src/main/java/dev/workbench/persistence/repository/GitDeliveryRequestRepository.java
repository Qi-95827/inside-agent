package dev.workbench.persistence.repository;

import dev.workbench.persistence.entity.GitDeliveryRequestEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

/** 推送和合并交付请求；批准绑定的字段只读，状态与结果单独更新。 */
public interface GitDeliveryRequestRepository
    extends JpaRepository<GitDeliveryRequestEntity, String> {
  List<GitDeliveryRequestEntity> findByWorkspaceIdOrderByCreatedAtDescIdDesc(String workspaceId);

  @Transactional
  @Modifying
  @Query(
      "update GitDeliveryRequestEntity r set r.status = :status, r.updatedAt = :updatedAt"
          + " where r.id = :id")
  int updateStatus(
      @Param("id") String id,
      @Param("status") String status,
      @Param("updatedAt") String updatedAt);

  @Transactional
  @Modifying
  @Query(
      "update GitDeliveryRequestEntity r set r.status = :status,"
          + " r.resultDetail = :resultDetail, r.updatedAt = :updatedAt where r.id = :id")
  int updateResult(
      @Param("id") String id,
      @Param("status") String status,
      @Param("resultDetail") String resultDetail,
      @Param("updatedAt") String updatedAt);

  /**
   * 收件箱读取：给定工作区集合下指定状态的交付请求最小投影。
   *
   * <p>不取 {@code note}/{@code resultDetail}/{@code remote}，摘要只由 {@code kind} 与 {@code target} 组装；
   * 调用方负责空集短路。
   */
  @Query(
      "select new dev.workbench.persistence.repository.GitDeliveryInboxRow("
          + "r.id, r.workspaceId, r.kind, r.target, r.status, r.createdAt)"
          + " from GitDeliveryRequestEntity r"
          + " where r.workspaceId in :workspaceIds and r.status = :status")
  List<GitDeliveryInboxRow> findInboxByWorkspaceIdIn(
      @Param("workspaceIds") java.util.Collection<String> workspaceIds,
      @Param("status") String status);
}
