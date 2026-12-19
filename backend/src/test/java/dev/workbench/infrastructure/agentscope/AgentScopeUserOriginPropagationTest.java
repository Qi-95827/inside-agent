package dev.workbench.infrastructure.agentscope;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import dev.workbench.framework.context.AgentInput;
import io.agentscope.core.ReActAgent;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.MsgRole;
import io.agentscope.core.model.ChatResponse;
import io.agentscope.core.model.Model;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import reactor.core.publisher.Flux;

/** 验证 SDK 的真实 ReActAgent 上下文传递不会丢弃 2.2 的初始用户消息来源旁路 metadata。 */
class AgentScopeUserOriginPropagationTest {
  @Test
  void realReactAgentPassesAnnotatedInitialUserMessageMetadataToFinalModelRequest() {
    Model model = mock(Model.class);
    when(model.getModelName()).thenReturn("fake-origin-model");
    when(model.stream(anyList(), anyList(), any()))
        .thenReturn(
            Flux.just(
                ChatResponse.builder()
                    .id("chat-origin-1")
                    .content(
                        Msg.builder()
                            .role(MsgRole.ASSISTANT)
                            .textContent("done")
                            .build()
                            .getContent())
                    .finishReason("stop")
                    .build()));
    var origin =
        new AgentInput.Origin(
            "att-recv", "node-dep", "WORKFLOW_ATTEMPT", "node-src", "att-src", 0,
            "RESULT", null, "DERIVED_FROM", 1);
    var initial =
        Msg.builder()
            .role(MsgRole.USER)
            .textContent("annotated initial input")
            .metadata(AgentScopeTraceMetadata.inputOriginMetadata(List.of(origin)))
            .build();
    try (var agent =
        ReActAgent.builder()
            .name("origin-propagation-test")
            .sysPrompt("system")
            .model(model)
            .maxIters(1)
            .build()) {
      assertNotNull(agent.call(List.of(initial)).block());
    }
    @SuppressWarnings("unchecked")
    ArgumentCaptor<List<Msg>> messages = ArgumentCaptor.forClass(List.class);
    verify(model).stream(messages.capture(), anyList(), any());
    var propagated =
        messages.getValue().stream()
            .filter(m -> "annotated initial input".equals(m.getTextContent()))
            .findFirst()
            .orElseThrow(() -> new AssertionError("最终模型请求缺少初始用户消息"));
    var decoded = AgentScopeTraceMetadata.readInputOrigins(propagated);
    assertFalse(decoded.isEmpty(), "SDK 真实请求中初始用户来源 metadata 被丢弃");
    assertTrue(decoded.stream().anyMatch(o -> "node-dep".equals(o.dependencyNodeId())));
  }
}
