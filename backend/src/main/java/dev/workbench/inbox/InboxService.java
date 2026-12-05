package dev.workbench.inbox;

import dev.workbench.domain.RunStatus;
import dev.workbench.domain.StopCause;
import dev.workbench.framework.tool.ToolApprovalStatus;
import dev.workbench.framework.trace.SensitiveDataMasker;
import dev.workbench.ownership.OwnershipService;
import dev.workbench.persistence.entity.WorkspaceEntity;
import dev.workbench.persistence.repository.GitDeliveryInboxRow;
import dev.workbench.persistence.repository.GitDeliveryRequestRepository;
import dev.workbench.persistence.repository.RunActivityRow;
import dev.workbench.persistence.repository.RunRepository;
import dev.workbench.persistence.repository.SupplementInboxRow;
import dev.workbench.persistence.repository.SupplementRepository;
import dev.workbench.persistence.repository.TaskRepository;
import dev.workbench.persistence.repository.TaskTitleRow;
import dev.workbench.persistence.repository.ToolApprovalInboxRow;
import dev.workbench.persistence.repository.ToolApprovalRequestRepository;
import dev.workbench.persistence.repository.WorkspaceRepository;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 跨运行「待我确认」只读聚合。
 *
 * <p>一次会话请求内完成双路归属鉴权、三类活跃谓词过滤、确定性排序与偏移分页，全程不改写任何写接口与状态机：
 *
 * <ol>
 *   <li>路径 A 由 {@link OwnershipService#readableTaskIds()} 取会话可见任务，再翻译成可见运行；路径 B 由
 *       {@link OwnershipService#readableWorkspaceIds()} 取会话可见工作区。任一集合为空立即短路，绝不执行
 *       {@code IN ()}（H2/PostgreSQL 均会语法报错）；
 *   <li>三类来源各自的活跃谓词在<b>计数与分页之前</b>完成过滤，绝不允许越权或终态记录进入内存集合；
 *   <li>时间统一在 Java 层用 {@link Instant#parse} 精确判定与排序，绝不把 ISO-8601 字符串直接做字典序比较
 *       （整秒省略小数位后 ASCII {@code '.'} < {@code 'Z'}，字符串比较会在整秒边界误判）。
 * </ol>
 *
 * <p>补充单的活跃谓词与写接口 {@code TaskSupplementService#apply} 的前置条件严格一致：仅
 * {@code status = OPEN} 且运行 {@code BLOCKED + CHECK_FAILED} 的请求可被补充，因此也只有它们进入待办。
 */
@Service
public class InboxService {
  public static final int SCHEMA_VERSION = 1;
  public static final int DEFAULT_LIMIT = 20;
  public static final int MAX_LIMIT = 50;
  static final int TITLE_MAX_CHARS = 120;

  private static final String TITLE_SEPARATOR = " · ";
  /** Git 交付待人工审批的唯一状态；取值权威来自交付状态机本身。 */
  private static final String GIT_DELIVERY_PENDING =
      dev.workbench.workspace.GitDeliveryService.DeliveryStatus.PENDING.name();

  /** 同一 Instant 的跨类型并列顺序：工具审批 → 信息补充 → Git 交付审批，再按条目标识降序。 */
  private static final Comparator<InboxItem> INBOX_ORDER =
      Comparator.comparing(InboxItem::createdAt)
          .reversed()
          .thenComparing((InboxItem item) -> item.itemType().ordinal())
          .thenComparing(InboxItem::id, Comparator.reverseOrder());

  private final OwnershipService ownership;
  private final RunRepository runs;
  private final TaskRepository tasks;
  private final WorkspaceRepository workspaces;
  private final ToolApprovalRequestRepository approvals;
  private final SupplementRepository supplements;
  private final GitDeliveryRequestRepository deliveries;

  public InboxService(
      OwnershipService ownership,
      RunRepository runs,
      TaskRepository tasks,
      WorkspaceRepository workspaces,
      ToolApprovalRequestRepository approvals,
      SupplementRepository supplements,
      GitDeliveryRequestRepository deliveries) {
    this.ownership = ownership;
    this.runs = runs;
    this.tasks = tasks;
    this.workspaces = workspaces;
    this.approvals = approvals;
    this.supplements = supplements;
    this.deliveries = deliveries;
  }

  /**
   * 当前会话可见的活跃待办窗口。
   *
   * @param limit 每页条数；超过 {@link #MAX_LIMIT} 收敛到上限，小于 1 视为非法参数
   * @param offset 偏移量；为负数视为非法参数
   * @throws IllegalArgumentException 分页参数非法（由 ApiExceptionHandler 转 400）
   */
  @Transactional(readOnly = true)
  public InboxResponse inbox(int limit, int offset) {
    int pageSize = pageSize(limit);
    if (offset < 0) throw new IllegalArgumentException("offset 不能为负数。");
    Instant now = Instant.now();

    // 路径 A：任务 → 运行。空集短路，绝不执行 IN ()。
    List<String> readableTaskIds = ownership.readableTaskIds();
    List<String> visibleRunIds =
        readableTaskIds.isEmpty() ? List.of() : runs.findIdsByTaskIdIn(readableTaskIds);
    Map<String, RunActivityRow> activityByRunId = new HashMap<>();
    if (!visibleRunIds.isEmpty())
      for (RunActivityRow row : runs.findActivityByIdIn(visibleRunIds))
        activityByRunId.put(row.id(), row);

    // 路径 B：工作区归属，与任务路径完全对称。
    List<String> visibleWorkspaceIds = ownership.readableWorkspaceIds();

    List<Draft> drafts = new ArrayList<>();
    collectApprovals(drafts, visibleRunIds, activityByRunId, now);
    collectSupplements(drafts, visibleRunIds, activityByRunId);
    collectDeliveries(drafts, visibleWorkspaceIds);

    Map<String, String> taskGoals = taskGoals(drafts);
    Map<String, String> workspaceNames = workspaceNames(drafts);

    List<InboxItem> items = new ArrayList<>(drafts.size());
    for (Draft draft : drafts) items.add(toItem(draft, taskGoals, workspaceNames));
    items.sort(INBOX_ORDER);

    return page(items, pageSize, offset);
  }

  /** 合法上限内原样返回；超上限收敛到硬上限，避免调用方一次性拉走全部待办。 */
  static int pageSize(int limit) {
    if (limit < 1) throw new IllegalArgumentException("limit 必须为 1 到 " + MAX_LIMIT + "。");
    return Math.min(limit, MAX_LIMIT);
  }

  private static InboxResponse page(List<InboxItem> items, int pageSize, int offset) {
    int total = items.size();
    int from = Math.min(offset, total);
    int to = (int) Math.min((long) from + pageSize, total);
    List<InboxItem> window = from >= total ? List.of() : List.copyOf(items.subList(from, to));
    InboxCounts counts = counts(items);
    return new InboxResponse(
        SCHEMA_VERSION, total, counts, pageSize, offset, offset + window.size() < total, window);
  }

  private static InboxCounts counts(List<InboxItem> items) {
    int toolApprovals = 0;
    int supplementCount = 0;
    int gitDeliveries = 0;
    for (InboxItem item : items) {
      switch (item.itemType()) {
        case TOOL_APPROVAL -> toolApprovals++;
        case SUPPLEMENT -> supplementCount++;
        case GIT_DELIVERY -> gitDeliveries++;
      }
    }
    return new InboxCounts(toolApprovals, supplementCount, gitDeliveries);
  }

  /**
   * 工具审批：待审 + 关联运行仍可交互 + 未过期。
   *
   * <p>过期判定必须在 Java 层用 {@code Instant} 完成：{@code expires_at} 以 {@code VARCHAR(40)} 存
   * {@code Instant.toString()}，整秒值省略小数位，SQL 里的字符串比较正好在这里判反。
   */
  private void collectApprovals(
      List<Draft> drafts,
      List<String> visibleRunIds,
      Map<String, RunActivityRow> activityByRunId,
      Instant now) {
    if (visibleRunIds.isEmpty()) return;
    for (ToolApprovalInboxRow row :
        approvals.findInboxByRunIdIn(visibleRunIds, ToolApprovalStatus.PENDING)) {
      RunActivityRow run = activityByRunId.get(row.runId());
      // 已批准/已拒绝由 status 过滤；终态运行下的遗留待审单与已到期单在这里退出。
      if (run == null || !consumableApproval(run.status(), row.expiresAt(), now)) continue;
      Instant requestedAt = parseInstant(row.requestedAt());
      if (requestedAt == null) continue;
      drafts.add(
          new Draft(
              InboxItemType.TOOL_APPROVAL,
              row.id(),
              ToolApprovalStatus.PENDING.name(),
              row.riskLevel(),
              requestedAt,
              parseInstant(row.expiresAt()),
              InboxTargetType.RUN,
              row.runId(),
              run.taskId(),
              row.toolName()));
    }
  }

  /**
   * 工具审批仍可交互的判定：运行可取消（{@code PENDING/RUNNING/PAUSED}）且审批未到期。
   *
   * <p>严格使用 {@code isAfter}：{@code expiresAt} 恰好等于当前时刻同样视为已到期并退出待办。
   */
  static boolean consumableApproval(String runStatus, String expiresAt, Instant now) {
    Instant expiry = parseInstant(expiresAt);
    return isCancelable(runStatus) && expiry != null && expiry.isAfter(now);
  }

  /**
   * 信息补充：{@code OPEN} + 运行 {@code BLOCKED} + {@code CHECK_FAILED}。
   *
   * <p>与 {@code TaskSupplementService#applyInTransaction} 的写接口前置条件逐字对齐：其他阻塞原因留下的
   * {@code OPEN} 行提交必然被拒，不得进入列表与计数。
   */
  private void collectSupplements(
      List<Draft> drafts, List<String> visibleRunIds, Map<String, RunActivityRow> activityByRunId) {
    if (visibleRunIds.isEmpty()) return;
    for (SupplementInboxRow row : supplements.findOpenByRunIdIn(visibleRunIds)) {
      RunActivityRow run = activityByRunId.get(row.runId());
      if (run == null || !answerableSupplement(run.status(), run.stopCause())) continue;
      Instant createdAt = parseInstant(row.createdAt());
      if (createdAt == null) continue;
      drafts.add(
          new Draft(
              InboxItemType.SUPPLEMENT,
              row.id(),
              row.status().name(),
              null,
              createdAt,
              null,
              InboxTargetType.RUN,
              row.runId(),
              run.taskId(),
              row.reasonCode()));
    }
  }

  /**
   * 补充单可答复的判定：运行必须同时处于 {@code BLOCKED} 且停止原因为 {@code CHECK_FAILED}。
   *
   * <p>任何其他阻塞原因（如 {@code HUMAN_REVIEW_REQUIRED}、{@code OUTPUT_MISSING}）或 {@code null} 都不得
   * 计入待办，否则会把写接口必然拒绝的提交呈现为「待我确认」。
   */
  static boolean answerableSupplement(String runStatus, String stopCause) {
    return RunStatus.BLOCKED.name().equals(runStatus)
        && StopCause.CHECK_FAILED.name().equals(stopCause);
  }

  /** Git 交付审批：只要 {@code PENDING}；已裁决或已进入执行阶段的记录立即退出。 */
  private void collectDeliveries(List<Draft> drafts, List<String> visibleWorkspaceIds) {
    if (visibleWorkspaceIds.isEmpty()) return;
    for (GitDeliveryInboxRow row :
        deliveries.findInboxByWorkspaceIdIn(visibleWorkspaceIds, GIT_DELIVERY_PENDING)) {
      Instant createdAt = parseInstant(row.createdAt());
      if (createdAt == null) continue;
      drafts.add(
          new Draft(
              InboxItemType.GIT_DELIVERY,
              row.id(),
              GIT_DELIVERY_PENDING,
              null,
              createdAt,
              null,
              InboxTargetType.WORKSPACE,
              row.workspaceId(),
              row.workspaceId(),
              row.kind() + " → " + row.target()));
    }
  }

  private Map<String, String> taskGoals(List<Draft> drafts) {
    var taskIds = new java.util.LinkedHashSet<String>();
    for (Draft draft : drafts)
      if (draft.targetType() == InboxTargetType.RUN && draft.subjectId() != null)
        taskIds.add(draft.subjectId());
    Map<String, String> goals = new LinkedHashMap<>();
    if (taskIds.isEmpty()) return goals;
    for (TaskTitleRow row : tasks.findTitlesByIdIn(taskIds)) goals.put(row.id(), row.goal());
    return goals;
  }

  private Map<String, String> workspaceNames(List<Draft> drafts) {
    var workspaceIds = new java.util.LinkedHashSet<String>();
    for (Draft draft : drafts)
      if (draft.targetType() == InboxTargetType.WORKSPACE && draft.subjectId() != null)
        workspaceIds.add(draft.subjectId());
    Map<String, String> names = new LinkedHashMap<>();
    if (workspaceIds.isEmpty()) return names;
    for (WorkspaceEntity workspace : workspaces.findAllById(workspaceIds))
      names.put(workspace.getId(), workspaceName(workspace));
    return names;
  }

  private static InboxItem toItem(
      Draft draft, Map<String, String> taskGoals, Map<String, String> workspaceNames) {
    String subject =
        draft.targetType() == InboxTargetType.RUN
            ? taskGoals.get(draft.subjectId())
            : workspaceNames.get(draft.subjectId());
    return new InboxItem(
        draft.itemType().name() + ":" + draft.resourceId(),
        draft.itemType(),
        draft.resourceId(),
        titleSummary(subject, draft.detail(), draft.itemType()),
        draft.status(),
        draft.riskLevel(),
        draft.createdAt(),
        draft.expiresAt(),
        draft.targetType(),
        draft.targetId(),
        route(draft));
  }

  /**
   * 白名单摘要：只由服务端受控元数据拼接，先脱敏再硬截断到 {@link #TITLE_MAX_CHARS} 字符。
   *
   * <p>刻意不拼参数正文、决策理由、完整提问或 Git 备注；任务目标本身也可能夹带用户粘贴的令牌，因此同样过
   * {@link SensitiveDataMasker}。
   */
  static String titleSummary(String subject, String detail, InboxItemType itemType) {
    String head = subject == null ? "" : subject.strip();
    String tail = detail == null ? "" : detail.strip();
    String composed;
    if (head.isEmpty()) composed = tail;
    else composed = tail.isEmpty() ? head : head + TITLE_SEPARATOR + tail;
    String masked = SensitiveDataMasker.maskToMaxLength(composed, TITLE_MAX_CHARS);
    return masked == null || masked.isBlank() ? itemType.name() : masked;
  }

  /** 跳链只拼运行页与工作区页；参数由目标页面再次独立鉴权，绝不信任收件箱传来的标识。 */
  private static String route(Draft draft) {
    return draft.targetType() == InboxTargetType.RUN
        ? "/runs/" + draft.targetId()
        : "/workspaces?id=" + draft.targetId();
  }

  /**
   * 工作区显示名：取仓库路径最后一段；路径异常或为空时退回工作区标识，绝不返回完整路径。
   */
  static String workspaceName(WorkspaceEntity workspace) {
    String path = workspace.getRepositoryPath();
    if (path == null) return workspace.getId();
    // 剥离尾部多余路径分隔符，避免 `C:\repo\demo\` 之类带尾斜杠的路径取末段得到空串。
    String trimmed = path.strip();
    while (trimmed.length() > 1
        && (trimmed.endsWith("/") || trimmed.endsWith("\\"))) {
      trimmed = trimmed.substring(0, trimmed.length() - 1);
    }
    int cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
    String name = cut >= 0 ? trimmed.substring(cut + 1) : trimmed;
    return name.isBlank() ? workspace.getId() : name;
  }

  private static boolean isCancelable(String status) {
    if (status == null) return false;
    try {
      return RunStatus.valueOf(status).canCancel();
    } catch (IllegalArgumentException unknown) {
      // 历史或未知状态一律按不可交互处理，绝不猜测为活跃。
      return false;
    }
  }

  /**
   * ISO-8601 时间字符串转精确时间戳。
   *
   * <p>单条历史脏数据不应让整个收件箱失败：解析失败时返回 {@code null}，该条按不可判定处理并被排除。
   */
  static Instant parseInstant(String value) {
    if (value == null || value.isBlank()) return null;
    try {
      return Instant.parse(value.strip());
    } catch (java.time.format.DateTimeParseException corrupt) {
      return null;
    }
  }

  /**
   * 合并前的候选条目：只保存已鉴权记录的最小字段，直到分页前都在内存中完成过滤与排序。
   *
   * @param subjectId 运行条目为目标任务的标识；工作区条目为目标工作区的标识
   */
  private record Draft(
      InboxItemType itemType,
      String resourceId,
      String status,
      String riskLevel,
      Instant createdAt,
      Instant expiresAt,
      InboxTargetType targetType,
      String targetId,
      String subjectId,
      String detail) {}
}
