package dev.workbench.sample;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.app.WorkbenchApplication;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;

/**
 * InsideAgent 2.0 A15 验收：1.x 离线录制标本体系正式下线与 410 兼容契约。
 *
 * <p>验证四件事：① 初始化认证后，未登录访问 `/api/samples` 先走既有认证返回 401；
 * ② 已登录访问列表、详情与产物路径统一返回 HTTP 410 Gone 与 `Cache-Control: no-store`；
 * ③ 不写库、不创建任务、不产生模型调用；④ 生产 classpath 不再包含 `samples/*.json` 资源。
 */
@AutoConfigureMockMvc
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:retired_samples_410;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-retired-samples",
      "workbench.retention.enabled=false"
    })
class RecordedSampleIntegrationTest {
  @Autowired MockMvc mvc;
  @Autowired ObjectMapper json;
  @Autowired JdbcTemplate db;

  @Test
  void productionClasspathContainsNoLegacySampleResources() {
    ClassLoader loader = Thread.currentThread().getContextClassLoader();
    for (String legacy :
        List.of(
            "samples/sample_84f_bubble_sort.json",
            "samples/sample_79b_path_blocked.json",
            "samples/sample_79b_hook_blocked.json")) {
      assertNull(loader.getResource(legacy), "2.0 生产产物不应再包含 1.x 离线标本：" + legacy);
    }
  }

  @Test
  void legacySampleEndpointsEnforceAuthThenReturn410GoneWithZeroSideEffects() throws Exception {
    // 1. 初始化本地管理员账号以启用认证过滤器
    var initResult =
        mvc.perform(
                post("/api/auth/initialize")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"username\":\"admin\",\"password\":\"StrongPass123!\"}"))
            .andExpect(status().isOk())
            .andReturn();
    MockHttpSession session = (MockHttpSession) initResult.getRequest().getSession(false);
    assertNotNull(session);

    // 2. 未登录访问先由 AuthenticationFilter 拦截返回 401（绝不绕过既有访问控制）
    mvc.perform(get("/api/samples")).andExpect(status().isUnauthorized());
    mvc.perform(get("/api/samples/sample_84f_bubble_sort")).andExpect(status().isUnauthorized());

    long tasksBefore = count("tasks");
    long runsBefore = count("runs");
    long invocationsBefore = count("model_invocations");

    // 3. 已登录访问列表、详情、产物路径统一返回 410 Gone
    for (String path :
        List.of(
            "/api/samples",
            "/api/samples/sample_84f_bubble_sort",
            "/api/samples/sample_84f_bubble_sort/artifacts/demo/sort.js",
            "/api/samples/sample_unknown")) {
      var body =
          mvc.perform(get(path).session(session))
              .andExpect(status().isGone())
              .andExpect(header().string("Cache-Control", "no-store"))
              .andReturn()
              .getResponse()
              .getContentAsString(StandardCharsets.UTF_8);
      JsonNode payload = json.readTree(body);
      assertEquals("LEGACY_SAMPLES_RETIRED", payload.path("errorCode").asText());
      assertEquals(410, payload.path("status").asInt());
      assertEquals("2.0", payload.path("retiredInVersion").asText());
      assertFalse(payload.path("message").asText().isBlank());
    }

    // 4. 零副作用：不写库、不创建任务、不产生模型调用
    assertEquals(tasksBefore, count("tasks"));
    assertEquals(runsBefore, count("runs"));
    assertEquals(invocationsBefore, count("model_invocations"));
  }

  private long count(String table) {
    Long value = db.queryForObject("select count(*) from " + table, Long.class);
    return value == null ? 0 : value;
  }
}
