package dev.workbench.memory.knowledge;

import static org.junit.jupiter.api.Assertions.*;

import dev.workbench.app.WorkbenchApplication;
import dev.workbench.framework.memory.MemoryEmbeddingProvider;
import dev.workbench.persistence.entity.KnowledgeChunkEntity;
import dev.workbench.persistence.entity.KnowledgeDocumentEntity;
import dev.workbench.persistence.repository.KnowledgeChunkRepository;
import dev.workbench.persistence.repository.KnowledgeDocumentRepository;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;

/**
 * M3 出站零隐式外呼硬断言。
 *
 * <p>真实 Spring + H2 + 真实知识库服务；EmbeddingProvider 是可在进程内计数的探针，不是 Mockito mock。
 */
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:m3_rag_authorization;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-m3-rag"
    })
@Import(KnowledgeRagAuthorizationIntegrationTest.ProbeConfiguration.class)
class KnowledgeRagAuthorizationIntegrationTest {
  private static final AtomicInteger EMBED_CALLS = new AtomicInteger();

  @TestConfiguration
  static class ProbeConfiguration {
    @Bean
    @Primary
    MemoryEmbeddingProvider countingEmbeddingProbe() {
      return new MemoryEmbeddingProvider() {
        @Override
        public boolean isAvailable() {
          return true;
        }

        @Override
        public float[] embed(String text) {
          EMBED_CALLS.incrementAndGet();
          return new float[] {1f, 0f};
        }

        @Override
        public String modelName() {
          return "m3-counting-probe";
        }
      };
    }
  }

  @Autowired KnowledgeRagService rag;
  @Autowired KnowledgeController controller;
  @Autowired KnowledgeDocumentRepository documents;
  @Autowired KnowledgeChunkRepository chunks;

  @BeforeEach
  void seed() {
    EMBED_CALLS.set(0);
    String workspace = "ws-m3-rag";
    String now = Instant.now().toString();
    documents.save(
        new KnowledgeDocumentEntity(
            "doc-m3-rag",
            workspace,
            "LOCAL",
            "DOCUMENT",
            "docs/rag.md",
            "排序设计",
            "a".repeat(64),
            1,
            "INDEXED",
            now,
            now));
    chunks.save(
        new KnowledgeChunkEntity(
            "chunk-m3-rag",
            "doc-m3-rag",
            workspace,
            0,
            "排序",
            "排序算法需要处理空数组与稳定性。",
            12,
            null,
            null,
            now));
  }

  @Test
  void unauthorizedPathsNeverCallEmbeddingProvider() {
    var oldThreeArg = rag.retrieveWithEvidence("ws-m3-rag", "排序", 5);
    assertFalse(oldThreeArg.vectorEnabled());
    assertEquals("RUNTIME_RAG_NOT_AUTHORIZED", oldThreeArg.vectorDisabledReason());
    assertEquals(0, EMBED_CALLS.get(), "旧三参重载必须零向量外呼");

    var direct = rag.retrieve("ws-m3-rag", "排序", 5);
    assertFalse(direct.isEmpty());
    assertEquals(0, EMBED_CALLS.get(), "旧 retrieve 三参重载必须零向量外呼");

    var search = controller.search("ws-m3-rag", "排序", 5, false);
    assertFalse(search.isEmpty());
    assertEquals(0, EMBED_CALLS.get(), "GET /knowledge/search 默认必须零向量外呼");
  }

  @Test
  void explicitAuthorizationCallsEmbeddingExactlyOnce() {
    var authorized = rag.retrieveWithEvidence("ws-m3-rag", "排序", 5, true);
    assertTrue(authorized.vectorEnabled());
    assertNull(authorized.vectorDisabledReason());
    assertEquals(1, EMBED_CALLS.get(), "显式授权一次检索只能计算一次查询向量");

    EMBED_CALLS.set(0);
    var xray = controller.xray("ws-m3-rag", "排序", 5);
    assertTrue(xray.vectorEnabled());
    assertEquals(1, EMBED_CALLS.get(), "W2 手动 X 光一次点击只允许一次查询向量计算");
  }
}
