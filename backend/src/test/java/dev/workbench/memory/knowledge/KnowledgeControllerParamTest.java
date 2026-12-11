package dev.workbench.memory.knowledge;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import dev.workbench.ownership.OwnershipService;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/** HTTP 契约：/search 默认 allowEmbedding=false，/xray 显式 true。 */
class KnowledgeControllerParamTest {
  private final KnowledgeRagService rag = mock(KnowledgeRagService.class);
  private final OwnershipService ownership = mock(OwnershipService.class);
  private final MockMvc mvc =
      MockMvcBuilders.standaloneSetup(new KnowledgeController(rag, ownership)).build();

  @Test
  void searchDefaultsToZeroEmbeddingAndXrayOptsIn() throws Exception {
    when(rag.retrieve("ws", "排序", 5, false)).thenReturn(List.of());
    mvc.perform(get("/api/workspaces/ws/knowledge/search").param("q", "排序"))
        .andExpect(status().isOk());
    verify(rag).retrieve("ws", "排序", 5, false);

    when(rag.retrieveWithEvidence("ws", "排序", 5, true))
        .thenReturn(new KnowledgeRagService.RetrievalEvidence("排序", false, List.of(), 0, 0));
    mvc.perform(get("/api/workspaces/ws/knowledge/xray").param("q", "排序"))
        .andExpect(status().isOk());
    verify(rag).retrieveWithEvidence("ws", "排序", 5, true);
  }
}
