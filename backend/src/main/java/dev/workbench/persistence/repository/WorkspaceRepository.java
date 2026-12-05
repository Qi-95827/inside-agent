package dev.workbench.persistence.repository;

import dev.workbench.persistence.entity.WorkspaceEntity;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/** 本地工作区读取。创建使用实体的新行语义，主键冲突由数据库拒绝。 */
public interface WorkspaceRepository extends JpaRepository<WorkspaceEntity, String> {
  List<WorkspaceEntity> findAllByOrderByCreatedAtDesc();

  Optional<WorkspaceEntity> findFirstByRepositoryPath(String repositoryPath);

  /**
   * 只取给定编号集合中真实存在的工作区编号。
   *
   * <p>与 {@code TaskRepository#findExistingIds} 完全对称：会话可见的工作区按归属集合精确取号，绝不
   * {@code findAll()} 拉全表。调用方必须先做空集短路，否则会生成非法的 {@code in ()}。
   */
  @Query("select w.id from WorkspaceEntity w where w.id in :ids")
  List<String> findExistingIds(@Param("ids") java.util.Collection<String> ids);

  /**
   * 没有归属登记的历史工作区编号（旧单机数据）。
   *
   * <p>仅在单机模式或管理员已领取历史时可见，避免把他人的旧工作区混入待办。
   */
  @Query(
      "select w.id from WorkspaceEntity w where w.id not in (select o.resourceId from"
          + " ResourceOwnershipEntity o where o.resourceType = :resourceType)")
  List<String> findIdsWithoutOwnership(@Param("resourceType") String resourceType);
}
