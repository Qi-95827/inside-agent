package dev.workbench.delivery.reader;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import dev.workbench.store.EvidenceLedgerService;
import dev.workbench.store.ReaderProjectionStore;
import dev.workbench.store.ReaderProjectionStore.BlockView;
import dev.workbench.store.ReaderProjectionStore.RecordView;
import java.util.Optional;
import org.junit.jupiter.api.Test;

/** 首屏短预览的有界、只读与降级契约。 */
class TeachingPreviewReaderTest {
  private static final String RUN = "run-preview";
  private static final String REC = "rec-preview";
  private static final int REV = 1;

  private static RecordView record(String state, long storedBytes) {
    return record("MODEL_CALL", "INPUT", state, storedBytes);
  }

  private static RecordView record(
      String sourceKind, String direction, String state, long storedBytes) {
    return new RecordView(
        REC,
        REV,
        RUN,
        null,
        null,
        null,
        null,
        "main",
        sourceKind,
        "mt-1",
        0,
        direction,
        state,
        "JSON",
        "RECONSTRUCTED",
        "v1",
        storedBytes,
        storedBytes,
        null,
        "2026-12-17T00:00:00Z");
  }

  private static BlockView block(long start, long end) {
    return new BlockView(
        REC,
        REV,
        "blk-1",
        0,
        0,
        "USER",
        "TEXT",
        null,
        null,
        null,
        "digest",
        start,
        end,
        "COMPLETE");
  }

  @Test
  void extractsStrictInputTextFieldFromCompleteModelBlockWithBoundedSlice() {
    String raw = "{\"text\":\"  a short preview  \",\"arguments\":{\"x\":1}}";
    var store = mock(ReaderProjectionStore.class);
    when(store.readContentSlice(RUN, REC, REV, 0L, raw.length()))
        .thenReturn(
            new EvidenceLedgerService.ContentSlice(
                0, raw.length(), raw, raw.length(), true, "COMPLETE"));
    Optional<String> result =
        new TeachingPreviewReader(store)
            .preview(record("COMPLETE", raw.length()), block(0, raw.length()));
    assertEquals(Optional.of("a short preview"), result);
    verify(store).readContentSlice(RUN, REC, REV, 0L, raw.length());
  }

  @Test
  void neverScansMoreThanTwoKiBAndMarksAnIncompleteBlock() {
    long end = 9000;
    String prefix = "x".repeat(2048);
    var store = mock(ReaderProjectionStore.class);
    when(store.readContentSlice(RUN, REC, REV, 0L, 2048))
        .thenReturn(
            new EvidenceLedgerService.ContentSlice(0, 2048, prefix, 9000, false, "PARTIAL"));
    Optional<String> result =
        new TeachingPreviewReader(store).preview(record("COMPLETE", 9000), block(0, end));
    assertTrue(result.isPresent());
    assertTrue(result.get().endsWith("…"));
    assertTrue(result.get().length() <= 241);
    verify(store).readContentSlice(RUN, REC, REV, 0L, 2048);
  }

  @Test
  void truncatedSdkTextEnvelopeShowsDecodedPrefixWithoutReadingMoreThanTwoKiB() {
    String escapedInner =
        "{\\\"goal\\\":\\\"核对账本标记\\\",\\\"detail\\\":\\\"" + "证".repeat(2000) + "\\\"}";
    String raw = "{\"blockKind\":\"TEXT\",\"text\":\"" + escapedInner + "\",\"hidden\":\"未读取\"}";
    assertTrue(raw.length() > 2048);
    String prefix = raw.substring(0, 2048);
    var store = mock(ReaderProjectionStore.class);
    when(store.readContentSlice(RUN, REC, REV, 0L, 2048))
        .thenReturn(
            new EvidenceLedgerService.ContentSlice(
                0, 2048, prefix, raw.length(), false, "PARTIAL"));
    Optional<String> result =
        new TeachingPreviewReader(store)
            .preview(record("COMPLETE", raw.length()), block(0, raw.length()));
    assertTrue(result.isPresent());
    assertTrue(result.get().startsWith("{\"goal\":\"核对账本标记\",\"detail\":\"证证"));
    assertTrue(result.get().endsWith("…"));
    assertTrue(result.get().length() <= 241);
    assertTrue(!result.get().contains("blockKind"));
    assertTrue(!result.get().contains("\\\""));
    verify(store).readContentSlice(RUN, REC, REV, 0L, 2048);
  }

  @Test
  void nonPublishedOrNonAlignedRecordIsNeverRead() {
    var store = mock(ReaderProjectionStore.class);
    var reader = new TeachingPreviewReader(store);
    assertTrue(reader.preview(record("TOMBSTONED", 100), block(0, 10)).isEmpty());
    assertTrue(reader.preview(record("WRITING", 100), block(0, 10)).isEmpty());
    assertTrue(
        reader
            .preview(
                record("COMPLETE", 100),
                new BlockView(
                    REC,
                    2,
                    "blk-1",
                    0,
                    0,
                    "USER",
                    "TEXT",
                    null,
                    null,
                    null,
                    "digest",
                    0L,
                    10L,
                    "COMPLETE"))
            .isEmpty());
    verify(store, never())
        .readContentSlice(
            org.mockito.ArgumentMatchers.anyString(),
            org.mockito.ArgumentMatchers.anyString(),
            org.mockito.ArgumentMatchers.anyInt(),
            org.mockito.ArgumentMatchers.anyLong(),
            org.mockito.ArgumentMatchers.anyInt());
  }

  @Test
  void missingChunkOrMalformedReadableInputFailsClosedToNoPreview() {
    var store = mock(ReaderProjectionStore.class);
    when(store.readContentSlice(RUN, REC, REV, 0L, 100))
        .thenThrow(new EvidenceLedgerService.TombstonedEvidenceException("gone"));
    Optional<String> result =
        new TeachingPreviewReader(store).preview(record("COMPLETE", 100), block(0, 100));
    assertTrue(result.isEmpty());
  }

  @Test
  void extractsToolCallDataContentWithoutEnvelopeNoise() {
    String raw =
        "{\"status\":\"OK\",\"effect\":\"READ\",\"startedAt\":\"2026-12-19T00:00:00Z\","
            + "\"data\":{\"content\":\"[{\\\"name\\\":\\\"晨读\\\",\\\"enabled\\\":true}]\"}}";
    var store = mock(ReaderProjectionStore.class);
    when(store.readContentSlice(RUN, REC, REV, 0L, raw.length()))
        .thenReturn(
            new EvidenceLedgerService.ContentSlice(
                0, raw.length(), raw, raw.length(), true, "COMPLETE"));
    Optional<String> result =
        new TeachingPreviewReader(store)
            .preview(record("TOOL_CALL", "RESULT", "COMPLETE", raw.length()), block(0, raw.length()));
    assertEquals(Optional.of("[{\"name\":\"晨读\",\"enabled\":true}]"), result);
    verify(store).readContentSlice(RUN, REC, REV, 0L, raw.length());
  }

  @Test
  void serializesToolCallStructuredDataEntriesArray() {
    String raw =
        "{\"status\":\"OK\",\"effect\":\"READ\",\"data\":{\"entries\":[{\"path\":\"a.md\",\"size\":12},{\"path\":\"b.md\",\"size\":34}]}}";
    var store = mock(ReaderProjectionStore.class);
    when(store.readContentSlice(RUN, REC, REV, 0L, raw.length()))
        .thenReturn(
            new EvidenceLedgerService.ContentSlice(
                0, raw.length(), raw, raw.length(), true, "COMPLETE"));
    Optional<String> result =
        new TeachingPreviewReader(store)
            .preview(record("TOOL_CALL", "RESULT", "COMPLETE", raw.length()), block(0, raw.length()));
    assertEquals(Optional.of("[{\"path\":\"a.md\",\"size\":12},{\"path\":\"b.md\",\"size\":34}]"), result);
  }

  @Test
  void toolCallDuplicateKeyOrTrailingTokenFailsClosedToRawSnippet() {
    String dupKey = "{\"status\":\"OK\",\"status\":\"FAIL\",\"data\":{\"content\":\"secret\"}}";
    var storeDup = mock(ReaderProjectionStore.class);
    when(storeDup.readContentSlice(RUN, REC, REV, 0L, dupKey.length()))
        .thenReturn(
            new EvidenceLedgerService.ContentSlice(
                0, dupKey.length(), dupKey, dupKey.length(), true, "COMPLETE"));
    assertEquals(
        Optional.of(dupKey),
        new TeachingPreviewReader(storeDup)
            .preview(
                record("TOOL_CALL", "RESULT", "COMPLETE", dupKey.length()),
                block(0, dupKey.length())));

    String trailing = "{\"data\":{\"summary\":\"clean\"}} trailing";
    var storeTrail = mock(ReaderProjectionStore.class);
    when(storeTrail.readContentSlice(RUN, REC, REV, 0L, trailing.length()))
        .thenReturn(
            new EvidenceLedgerService.ContentSlice(
                0, trailing.length(), trailing, trailing.length(), true, "COMPLETE"));
    assertEquals(
        Optional.of(trailing),
        new TeachingPreviewReader(storeTrail)
            .preview(
                record("TOOL_CALL", "OUTPUT", "COMPLETE", trailing.length()),
                block(0, trailing.length())));
  }

  @Test
  void toolCallSkipsBlankEmptyAndBooleanValuesBeforeFallingBack() {
    String fallbackToSummary =
        "{\"data\":{\"content\":\"   \",\"entries\":[],\"diff\":false},\"summary\":\"fallback ok\"}";
    var store1 = mock(ReaderProjectionStore.class);
    when(store1.readContentSlice(RUN, REC, REV, 0L, fallbackToSummary.length()))
        .thenReturn(
            new EvidenceLedgerService.ContentSlice(
                0,
                fallbackToSummary.length(),
                fallbackToSummary,
                fallbackToSummary.length(),
                true,
                "COMPLETE"));
    assertEquals(
        Optional.of("fallback ok"),
        new TeachingPreviewReader(store1)
            .preview(
                record("TOOL_CALL", "RESULT", "COMPLETE", fallbackToSummary.length()),
                block(0, fallbackToSummary.length())));

    String allEmpty = "{\"status\":\"OK\",\"data\":{\"content\":\"  \",\"entries\":{},\"output\":false}}";
    var store2 = mock(ReaderProjectionStore.class);
    when(store2.readContentSlice(RUN, REC, REV, 0L, allEmpty.length()))
        .thenReturn(
            new EvidenceLedgerService.ContentSlice(
                0, allEmpty.length(), allEmpty, allEmpty.length(), true, "COMPLETE"));
    assertEquals(
        Optional.of(allEmpty),
        new TeachingPreviewReader(store2)
            .preview(
                record("TOOL_CALL", "RESULT", "COMPLETE", allEmpty.length()),
                block(0, allEmpty.length())));
  }

  @Test
  void truncatedToolCallResultNeverScansMoreThanTwoKiBAndAddsEllipsis() {
    String raw =
        "{\"status\":\"OK\",\"data\":{\"content\":\"" + "a".repeat(3000) + "\"}}";
    String prefix = raw.substring(0, 2048);
    var store = mock(ReaderProjectionStore.class);
    when(store.readContentSlice(RUN, REC, REV, 0L, 2048))
        .thenReturn(
            new EvidenceLedgerService.ContentSlice(0, 2048, prefix, raw.length(), false, "PARTIAL"));
    Optional<String> result =
        new TeachingPreviewReader(store)
            .preview(record("TOOL_CALL", "RESULT", "COMPLETE", raw.length()), block(0, raw.length()));
    assertTrue(result.isPresent());
    assertTrue(result.get().endsWith("…"));
    assertTrue(result.get().length() <= 241);
    assertTrue(result.get().startsWith("{\"status\":\"OK\""));
    verify(store).readContentSlice(RUN, REC, REV, 0L, 2048);
  }
}
