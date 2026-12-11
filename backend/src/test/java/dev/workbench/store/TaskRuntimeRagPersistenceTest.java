package dev.workbench.store;

import static org.junit.jupiter.api.Assertions.*;

import dev.workbench.app.WorkbenchApplication;
import java.time.Instant;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;

/** M3：任务级运行期 RAG 授权真实 H2 读写；旧行升级后必须默认关闭。 */
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:m3_task_runtime_rag;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-m3-task-rag"
    })
class TaskRuntimeRagPersistenceTest {
  @Autowired TaskRecordService tasks;
  @Autowired JdbcTemplate jdbc;

  private void insert(String id, Boolean runtimeRagEnabled) {
    String now = Instant.now().toString();
    if (runtimeRagEnabled == null) {
      jdbc.update(
          "INSERT INTO tasks(id, goal, scenario, created_at, model_mode, write_enabled,"
              + " memory_enabled, constraints_json, acceptance_json, entry_kind,"
              + " file_scopes_json, locale) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
          id,
          "M3 历史任务",
          "normal",
          now,
          "mock",
          false,
          false,
          "[]",
          "[]",
          "GENERAL",
          "[]",
          "zh-CN");
      return;
    }
    jdbc.update(
        "INSERT INTO tasks(id, goal, scenario, created_at, model_mode, write_enabled,"
            + " memory_enabled, constraints_json, acceptance_json, entry_kind,"
            + " file_scopes_json, locale, runtime_rag_enabled)"
            + " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
        id,
        "M3 显式授权任务",
        "normal",
        now,
        "mock",
        false,
        false,
        "[]",
        "[]",
        "GENERAL",
        "[]",
        "zh-CN",
        runtimeRagEnabled);
  }

  @Test
  void legacyTaskDefaultsOffAndExplicitTrueRoundTrips() {
    insert("00000000-0000-0000-0000-0000000000a1", null);
    insert("00000000-0000-0000-0000-0000000000b2", true);

    assertFalse(
        tasks
            .taskDefinition("00000000-0000-0000-0000-0000000000a1")
            .runtimeRagEnabled());
    assertTrue(
        tasks
            .taskDefinition("00000000-0000-0000-0000-0000000000b2")
            .runtimeRagEnabled());
  }
}
