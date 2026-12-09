package dev.workbench.planning;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.app.WorkbenchApplication;
import dev.workbench.modelconnection.ModelPolicyService;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

/**
 * B2 入口 6：想法整理的 {@code DraftMode.USER} 与宿主机 {@code DEEPSEEK} 拒绝。
 *
 * <p>{@code LOCAL}（含缺省）始终 0 外呼；{@code USER} 必须显式连接；生产默认关闭的
 * {@code DEEPSEEK} 返回稳定错误码而不是静默回退宿主机密钥。
 */
@AutoConfigureMockMvc
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:task_idea_policy;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-task-idea-policy",
      "workbench.model.allow-mock-runs=false",
      "workbench.model.allow-host-legacy-key=false",
      "workbench.retention.enabled=false"
    })
class TaskIdeaPolicyIntegrationTest {
  @Autowired MockMvc mvc;
  @Autowired ObjectMapper json;
  @Autowired TaskIdeaService ideas;

  @Test
  void deepSeekModeIsRejectedWithStableCode() throws Exception {
    MvcResult result =
        mvc.perform(
                post("/api/task-ideas/draft")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        json.writeValueAsString(
                            Map.of("idea", "整理一个冒泡排序网页的想法", "mode", "DEEPSEEK"))))
            .andExpect(status().isBadRequest())
            .andReturn();
    assertEquals(
        ModelPolicyService.HOST_LEGACY_KEY_DISABLED,
        json.readTree(result.getResponse().getContentAsString()).path("errorCode").asText());
  }

  @Test
  void userModeWithoutConnectionIsRejectedWithModelConnectionRequired() throws Exception {
    MvcResult result =
        mvc.perform(
                post("/api/task-ideas/draft")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        json.writeValueAsString(
                            Map.of("idea", "整理一个冒泡排序网页的想法", "mode", "USER"))))
            .andExpect(status().isBadRequest())
            .andReturn();
    assertEquals(
        ModelPolicyService.MODEL_CONNECTION_REQUIRED,
        json.readTree(result.getResponse().getContentAsString()).path("errorCode").asText());

    // 服务层同样拒绝，避免绕过 HTTP 边界。
    var rejected =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () -> ideas.draft("整理一个冒泡排序网页的想法", TaskIdeaService.DraftMode.USER, null));
    assertEquals(ModelPolicyService.MODEL_CONNECTION_REQUIRED, rejected.errorCode());
  }

  @Test
  void localModeStaysOfflineAndSucceeds() throws Exception {
    MvcResult result =
        mvc.perform(
                post("/api/task-ideas/draft")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        json.writeValueAsString(
                            Map.of("idea", "做一个打开 index.html 就能看的冒泡排序网页", "mode", "LOCAL"))))
            .andExpect(status().isOk())
            .andReturn();
    var draft = json.readTree(result.getResponse().getContentAsString());
    assertFalse(draft.path("goal").asText().isBlank());
    assertTrue(draft.path("acceptanceCriteria").size() > 0);

    // 缺省模式按 null -> LOCAL 归一并保持 0 外呼。
    MvcResult missingMode =
        mvc.perform(
                post("/api/task-ideas/draft")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        json.writeValueAsString(
                            Map.of("idea", "做一个打开 index.html 就能看的冒泡排序网页"))))
            .andExpect(status().isOk())
            .andReturn();
    assertFalse(missingMode.getResponse().getContentAsString().isBlank());
  }
}
