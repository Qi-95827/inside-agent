package dev.workbench.app;

import dev.workbench.framework.tool.WorkspaceSnapshotPort;
import dev.workbench.workspace.WorkspaceService;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** 把上层工作区快照能力以函数端口注入 framework 的 H1 网关，避免 framework 依赖 workspace。 */
@Configuration
class SecurityHookConfiguration {
  @Bean
  WorkspaceSnapshotPort workspaceSnapshotPort(WorkspaceService workspaces) {
    return workspaceId -> {
      try {
        return workspaces.snapshotFingerprint(workspaceId);
      } catch (RuntimeException unavailable) {
        // 快照不可用时由网关如实写 null；绝不以空串或伪造摘要冒充一致。
        return null;
      }
    };
  }
}
