package dev.workbench.infrastructure.agentscope;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import dev.workbench.domain.ModelMode;
import dev.workbench.framework.agent.execution.AgentRuntime;
import dev.workbench.framework.context.AgentInput;
import dev.workbench.framework.trace.Dispatch;
import dev.workbench.framework.trace.EvidenceCaptureModels.ModelDeliveryEvidence;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.MsgRole;
import io.agentscope.core.model.ChatResponse;
import io.agentscope.core.model.Model;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import reactor.core.publisher.Flux;

/** B 批旁路元数据必须只来自消息实例本身，并定位到最终重建输入的真实块坐标。 */
class ControlledModelInputOriginTest {
  @Test
  void originHintsSurviveOnlyOnTheAnnotatedUserMessageAndMapToItsRealFinalBlock() {
    var delegate = mock(Model.class);
    var runtime = mock(AgentRuntime.class);
    when(delegate.getModelName()).thenReturn("origin-test");
    when(delegate.stream(anyList(), anyList(), isNull()))
        .thenReturn(Flux.just(ChatResponse.builder().build()));
    var controlled =
        new ControlledModel(delegate, ModelMode.MOCK, runtime, new AtomicReference<RuntimeException>());
    var origin =
        new AgentInput.Origin(
            "att-recv", "node-dep", "WORKFLOW_ATTEMPT", "node-src", "att-src", 0,
            "RESULT", null, "DERIVED_FROM", 1);
    var annotated =
        Msg.builder()
            .role(MsgRole.USER)
            .textContent("the single workflow step input")
            .metadata(
                AgentScopeTraceMetadata.inputOriginMetadata(
                    List.of(origin), "the single workflow step input"))
            .build();
    var unrelatedUser = Msg.builder().role(MsgRole.USER).textContent("later user message").build();
    controlled.stream(List.of(annotated, unrelatedUser), List.of(), null).collectList().block();

    ArgumentCaptor<ModelDeliveryEvidence> captor = ArgumentCaptor.forClass(ModelDeliveryEvidence.class);
    verify(runtime)
        .beforeModelDelivery(any(Dispatch.class), anyList(), anyList(), captor.capture());
    var evidence = captor.getValue();
    assertEquals(1, evidence.origins().size());
    var captured = evidence.origins().getFirst();
    assertEquals(0, captured.messageIndex());
    assertEquals(0, captured.blockIndex());
    assertEquals("att-recv", captured.receiverAttemptId());
    assertEquals("node-dep", captured.dependencyNodeId());
    assertEquals("DERIVED_FROM", captured.relationKind());
    assertEquals(2, evidence.blocks().stream().filter(b -> "USER".equals(b.role())).count());
  }

  @Test
  void oversizedOrMalformedHintDoesNotChangeModelTextOrCreateAValidOrigin() {
    var origin =
        new AgentInput.Origin(
            "att-recv", "node-dep", "WORKFLOW_ATTEMPT", "node-src", "att-src", 0,
            "RESULT", null, "DERIVED_FROM", 1);
    var metadata = new java.util.LinkedHashMap<String, Object>();
    metadata.put("inputOrdinal", 0);
    metadata.put("sourceKind", "WORKFLOW_ATTEMPT");
    var bad = new java.util.LinkedHashMap<String, Object>();
    bad.put(AgentScopeTraceMetadata.KEY_INPUT_ORIGINS, List.of(metadata));
    var msg =
        Msg.builder()
            .role(MsgRole.USER)
            .textContent("visible input")
            .metadata(AgentScopeTraceMetadata.inputOriginMetadata(List.of(origin)))
            .build();
    assertEquals("visible input", msg.getTextContent());
    var malformed = Msg.builder().role(MsgRole.USER).textContent("x").metadata(bad).build();
    assertEquals(0, AgentScopeTraceMetadata.readInputOrigins(malformed).size());
    assertEquals("x", malformed.getTextContent());
  }

  @Test
  void rewrittenOrSummarizedMessageWithStaleOriginMetadataIsDroppedHonestly() {
    var delegate = mock(Model.class);
    var runtime = mock(AgentRuntime.class);
    when(delegate.getModelName()).thenReturn("origin-test");
    when(delegate.stream(anyList(), anyList(), isNull()))
        .thenReturn(Flux.just(ChatResponse.builder().build()));
    var controlled =
        new ControlledModel(delegate, ModelMode.MOCK, runtime, new AtomicReference<RuntimeException>());
    var origin =
        new AgentInput.Origin(
            "att-recv", "node-dep", "WORKFLOW_ATTEMPT", "node-src", "att-src", 0,
            "RESULT", null, "DERIVED_FROM", 1);
    var rewritten =
        Msg.builder()
            .role(MsgRole.USER)
            .textContent("a condensed summary that no longer matches the initial text")
            .metadata(AgentScopeTraceMetadata.inputOriginMetadata(List.of(origin), "original long input"))
            .build();
    controlled.stream(List.of(rewritten), List.of(), null).collectList().block();
    ArgumentCaptor<ModelDeliveryEvidence> captor = ArgumentCaptor.forClass(ModelDeliveryEvidence.class);
    verify(runtime)
        .beforeModelDelivery(any(Dispatch.class), anyList(), anyList(), captor.capture());
    assertTrue(captor.getValue().origins().isEmpty(), "改写后的文字不能继承旧输入的来源");
  }
}
