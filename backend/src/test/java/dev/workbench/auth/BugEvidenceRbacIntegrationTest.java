package dev.workbench.auth;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.app.WorkbenchApplication;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

/**
 * B1：RBAC 四象限与「本人可读 bug-evidence」精确例外。
 *
 * <p>真实 Spring 上下文 + MockMvc + H2，不 Mock 被测过滤器与控制器：
 * 本人运行 {@code 200}、他人已存在运行 {@code 403}、不存在运行 {@code 404}、匿名 {@code 401}；
 * 普通用户访问全局监控/评测/{@code /api/eval-lab}/非精确路径一律 {@code 403 ACCESS_DENIED}。
 */
@AutoConfigureMockMvc
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:bug_evidence_rbac;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-bug-evidence-rbac"
    })
class BugEvidenceRbacIntegrationTest {
  @Autowired MockMvc mvc;
  @Autowired ObjectMapper json;

  private MockHttpSession admin;
  private MockHttpSession alice;
  private MockHttpSession bob;

  @BeforeEach
  void setUp() throws Exception {
    admin = adminSession();
    addUser("alice-rbac");
    addUser("bob-rbac");
    alice = login("alice-rbac");
    bob = login("bob-rbac");
  }

  @Test
  void ownRunIsReadableWhileForeignAndMissingRunsAreRejected() throws Exception {
    String aliceRun = createRun(alice, "alice 自己的冒泡排序演示");
    String bobRun = createRun(bob, "bob 自己的任务");

    mvc.perform(get("/api/evaluations/bug-evidence").param("runId", aliceRun).session(alice))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.runId").value(aliceRun));

    // 他人已存在的运行：精确例外放行到控制器，由 ownership.requireRun 抛 403。
    mvc.perform(get("/api/evaluations/bug-evidence").param("runId", bobRun).session(alice))
        .andExpect(status().isForbidden());

    // 不存在的运行：ownership.requireRun -> EmptyResultDataAccessException -> 404。
    mvc.perform(
            get("/api/evaluations/bug-evidence")
                .param("runId", "run-does-not-exist")
                .session(alice))
        .andExpect(status().isNotFound());
  }

  @Test
  void anonymousRequestIsRejectedBeforeTheExactException() throws Exception {
    String aliceRun = createRun(alice, "匿名访问前先准备一个真实运行");

    mvc.perform(get("/api/evaluations/bug-evidence").param("runId", aliceRun))
        .andExpect(status().isUnauthorized())
        .andExpect(jsonPath("$.errorCode").value("AUTH_REQUIRED"));
  }

  @Test
  void ordinaryUserCannotReachAdminSurfacesOrNonExactBugEvidencePaths() throws Exception {
    for (String path :
        List.of(
            "/api/monitoring/summary",
            "/api/system/info",
            "/api/eval-lab/packs",
            "/api/evaluations",
            "/api/evaluations/any-id",
            "/api/evaluations/bug-evidence/extra")) {
      mvc.perform(get(path).session(alice))
          .andExpect(status().isForbidden())
          .andExpect(jsonPath("$.errorCode").value("ACCESS_DENIED"));
    }

    // 精确例外只对 GET 生效：POST 同路径必须被管理员前缀拦截。
    mvc.perform(
            post("/api/evaluations/bug-evidence")
                .with(csrf())
                .session(alice)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{}"))
        .andExpect(status().isForbidden());
  }

  @Test
  void administratorStillReachesTheSameSurfaces() throws Exception {
    mvc.perform(get("/api/eval-lab/meta").session(admin)).andExpect(status().isOk());
    mvc.perform(get("/api/evaluations").session(admin)).andExpect(status().isOk());
  }

  private String createRun(MockHttpSession session, String goal) throws Exception {
    MvcResult result =
        mvc.perform(
                post("/api/tasks")
                    .with(csrf())
                    .session(session)
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        json.writeValueAsString(
                            Map.of("goal", goal, "entryKind", "GENERAL", "modelMode", "mock"))))
            .andExpect(status().isOk())
            .andReturn();
    String runId = json.readTree(result.getResponse().getContentAsString()).path("runId").asText();
    assertFalse(runId.isBlank(), "创建任务必须返回运行标识");
    return runId;
  }

  private MockHttpSession adminSession() throws Exception {
    String status =
        mvc.perform(get("/api/auth/status")).andReturn().getResponse().getContentAsString();
    if (!json.readTree(status).path("initialized").asBoolean()) {
      MvcResult result =
          mvc.perform(
                  post("/api/auth/initialize")
                      .contentType(MediaType.APPLICATION_JSON)
                      .content(
                          json.writeValueAsString(
                              Map.of(
                                  "username", "admin",
                                  "password", "admin-pass-1",
                                  "displayName", "管理员",
                                  "claimLegacyHistory", true))))
              .andExpect(status().isOk())
              .andReturn();
      return (MockHttpSession) result.getRequest().getSession(false);
    }
    return login("admin");
  }

  private void addUser(String username) throws Exception {
    String users =
        mvc.perform(get("/api/auth/users").session(admin))
            .andReturn()
            .getResponse()
            .getContentAsString();
    for (var node : json.readTree(users)) {
      if (username.equals(node.path("username").asText())) return;
    }
    mvc.perform(
            post("/api/auth/users")
                .with(csrf())
                .session(admin)
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    json.writeValueAsString(
                        Map.of(
                            "username",
                            username,
                            "password",
                            username + "-pass-1",
                            "displayName",
                            username,
                            "role",
                            "USER"))))
        .andExpect(status().isOk());
  }

  private MockHttpSession login(String username) throws Exception {
    String password = "admin".equals(username) ? "admin-pass-1" : username + "-pass-1";
    MvcResult result =
        mvc.perform(
                post("/api/auth/login")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        json.writeValueAsString(
                            Map.of("username", username, "password", password))))
            .andExpect(status().isOk())
            .andReturn();
    return (MockHttpSession) result.getRequest().getSession(false);
  }
}
