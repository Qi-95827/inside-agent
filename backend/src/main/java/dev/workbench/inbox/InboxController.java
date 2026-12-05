package dev.workbench.inbox;

import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * 跨运行「待我确认」只读聚合接口。
 *
 * <p>本类只做参数透传与响应头设置：鉴权、双路过滤、排序与分页全部下沉到 {@link InboxService}，因此控制器不持有
 * 任何 JPA 仓储或实体（ArchUnit 的分层规则同样禁止）。待办摘要绝不允许被浏览器或中间代理缓存后跨账号复用，
 * 故强制 {@code Cache-Control: no-store}。
 */
@RestController
public class InboxController {
  private final InboxService inbox;

  public InboxController(InboxService inbox) {
    this.inbox = inbox;
  }

  /**
   * @param limit 每页条数，默认 {@value InboxService#DEFAULT_LIMIT}，硬上限 {@value InboxService#MAX_LIMIT}
   * @param offset 偏移量，必须为非负数
   */
  @GetMapping("/api/inbox")
  public ResponseEntity<InboxResponse> inbox(
      @RequestParam(defaultValue = "" + InboxService.DEFAULT_LIMIT) int limit,
      @RequestParam(defaultValue = "0") int offset) {
    return ResponseEntity.ok()
        .cacheControl(CacheControl.noStore())
        .body(inbox.inbox(limit, offset));
  }
}
