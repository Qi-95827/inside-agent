package dev.workbench.delivery.reader;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Answers.CALLS_REAL_METHODS;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import dev.workbench.store.ReaderProjectionStore;
import dev.workbench.store.TeachingSnapshot;
import dev.workbench.store.TeachingSnapshotLoader;
import dev.workbench.store.TeachingSnapshotLoader.Watermark;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

/** D14 的确定性重试判定：实际隔离/事务行为由真实 Spring/H2 集成单独覆盖。 */
class TeachingSnapshotStabilityTest {
  private ReaderProjectionStore storeWith(TeachingSnapshotLoader loader) {
    var store = mock(ReaderProjectionStore.class, CALLS_REAL_METHODS);
    ReflectionTestUtils.setField(store, "teachingSnapshotLoader", loader);
    return store;
  }

  @Test
  void returnsSnapshotOnlyWhenWatermarksAndSnapshotIdentityAllMatch() {
    var loader = mock(TeachingSnapshotLoader.class);
    var snapshot = mock(TeachingSnapshot.class);
    when(snapshot.lastRunSeq()).thenReturn(5L);
    when(snapshot.evidenceVersion()).thenReturn(20L);
    when(loader.readWatermark("run-1")).thenReturn(new Watermark(5, 20));
    when(loader.loadOnce("run-1")).thenReturn(snapshot);
    var result = storeWith(loader).loadTeachingSnapshot("run-1");
    assertTrue(result.isPresent());
    assertEquals(snapshot, result.orElseThrow());
    verify(loader, times(2)).readWatermark("run-1");
    verify(loader, times(1)).loadOnce("run-1");
  }

  @Test
  void continuouslyChangingWatermarksStopAfterThreeIndependentAttemptsAsUnstable() {
    var loader = mock(TeachingSnapshotLoader.class);
    var snapshot = mock(TeachingSnapshot.class);
    when(snapshot.lastRunSeq()).thenReturn(2L);
    when(snapshot.evidenceVersion()).thenReturn(11L);
    when(loader.loadOnce("run-1")).thenReturn(snapshot);
    when(loader.readWatermark("run-1"))
        .thenReturn(
            new Watermark(1, 10),
            new Watermark(2, 11),
            new Watermark(2, 11),
            new Watermark(3, 12),
            new Watermark(3, 12),
            new Watermark(4, 13));
    Optional<TeachingSnapshot> result = storeWith(loader).loadTeachingSnapshot("run-1");
    assertTrue(result.isEmpty());
    verify(loader, times(3)).loadOnce("run-1");
    verify(loader, times(6)).readWatermark("run-1");
  }

  @Test
  void matchingOuterWatermarksStillRejectASnapshotFromAnEarlierVersion() {
    var loader = mock(TeachingSnapshotLoader.class);
    var staleSnapshot = mock(TeachingSnapshot.class);
    when(staleSnapshot.lastRunSeq()).thenReturn(4L);
    when(staleSnapshot.evidenceVersion()).thenReturn(20L);
    var freshSnapshot = mock(TeachingSnapshot.class);
    when(freshSnapshot.lastRunSeq()).thenReturn(5L);
    when(freshSnapshot.evidenceVersion()).thenReturn(20L);
    when(loader.readWatermark("run-1")).thenReturn(new Watermark(5, 20));
    when(loader.loadOnce("run-1")).thenReturn(staleSnapshot, freshSnapshot);
    var result = storeWith(loader).loadTeachingSnapshot("run-1");
    assertTrue(result.isPresent());
    assertEquals(freshSnapshot, result.orElseThrow());
    verify(loader, times(2)).loadOnce("run-1");
  }

  @Test
  void missingLoaderIsAnExplicitInternalErrorAndNoSnapshotIsGuessed() {
    var store = storeWith(null);
    org.junit.jupiter.api.Assertions.assertThrows(
        IllegalStateException.class, () -> store.loadTeachingSnapshot("run-1"));
    verify(store, never()).currentEvidenceVersion("run-1");
  }
}
