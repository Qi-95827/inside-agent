import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogContent,
  DialogTitle,
  Divider,
  Stack,
  Typography
} from '@mui/material';
import type { ReaderBlockMeta, ReaderRecordSummary } from '../../api/reader';
import CodeEditor from '../../components/CodeEditor';
import { useI18n } from '../../i18n/I18nProvider';
import { googleTokens } from '../../theme/googleTheme';
import { parseRawJsonTree } from './rawJsonTree';
import {
  parseSemanticPreview,
  SEMANTIC_TABLE_PAGE_SIZE,
  sliceTablePage
} from './teaching/semanticPreview';
import { JsonTreeNodeView } from './payload/JsonTreeNodeView';
import { PayloadBlockSidebar } from './payload/PayloadBlockSidebar';
import { PayloadCompareTab } from './payload/PayloadCompareTab';
import {
  PayloadModalTitle,
  PayloadModalToolbar,
  type PayloadModalViewMode
} from './payload/PayloadModalHeader';
import { PayloadSearchTab } from './payload/PayloadSearchTab';
import { PayloadTableView } from './payload/PayloadTableView';
import { usePayloadRecordData } from './payload/usePayloadRecordData';

export type PayloadReaderViewMode = PayloadModalViewMode;
const VALID_VIEW_MODES = new Set<PayloadReaderViewMode>(['formatted', 'raw', 'tree', 'table']);

interface Props {
  open: boolean;
  runId: string;
  actionId: string;
  actionRevision: number;
  record: ReaderRecordSummary | null;
  compareLeftActionId?: string | null;
  initialBlockId?: string;
  initialTab?: 'payload' | 'search' | 'compare';
  preferredViewMode?: PayloadReaderViewMode;
  onClose: () => void;
}

/** 完整真实交互数据阅读器弹窗（5.5 & 5.6）：异步请求与 epoch 防护收口于 usePayloadRecordData。 */
export default function PayloadReaderModal({
  open,
  runId,
  actionId,
  actionRevision,
  record,
  compareLeftActionId,
  initialBlockId,
  initialTab = 'payload',
  preferredViewMode,
  onClose
}: Props) {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<'payload' | 'search' | 'compare'>(initialTab);
  const [viewMode, setViewMode] = useState<PayloadReaderViewMode>('formatted');
  const [tablePageIndex, setTablePageIndex] = useState(0);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set(['n_0']));
  const [prefixCollapsed, setPrefixCollapsed] = useState(true);
  const pendingPreferredModeRef = useRef<PayloadReaderViewMode | null>(null);

  const resetView = useCallback(() => {
    setActiveTab(initialTab);
    setViewMode('formatted');
    setTablePageIndex(0);
    setSelectedBlockId(initialBlockId ?? null);
    pendingPreferredModeRef.current =
      preferredViewMode && VALID_VIEW_MODES.has(preferredViewMode) ? preferredViewMode : null;
  }, [initialTab, initialBlockId, preferredViewMode]);

  const data = usePayloadRecordData({
    open,
    runId,
    actionId,
    actionRevision,
    record,
    compareLeftActionId,
    activeTab,
    onResetView: resetView
  });

  const combinedText = useMemo(() => data.slices.map(s => s.text).join(''), [data.slices]);
  const lastSlice = data.slices[data.slices.length - 1] ?? null;
  const parsedTree = useMemo(
    () => parseRawJsonTree(combinedText, { maxNodes: 4000 }),
    [combinedText]
  );

  const blocks: ReaderBlockMeta[] = useMemo(
    () => data.meta?.blocksPage?.items ?? record?.blocks ?? [],
    [data.meta?.blocksPage?.items, record?.blocks]
  );
  const selectedBlock = useMemo(
    () => blocks.find(b => b.blockId === selectedBlockId) ?? null,
    [blocks, selectedBlockId]
  );

  const selectedBlockSlice = useMemo(() => {
    if (!selectedBlock || !combinedText) return null;
    const start = Number(selectedBlock.startByte ?? -1);
    const end = Number(selectedBlock.endByte ?? -1);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) return null;
    try {
      const bytes = new TextEncoder().encode(combinedText);
      if (start >= bytes.length) return { loaded: false as const, text: '', formatted: '' };
      const text = new TextDecoder('utf-8', { fatal: false }).decode(
        bytes.slice(start, Math.min(end, bytes.length))
      );
      const parsed = parseRawJsonTree(text, { maxNodes: 2000 });
      return {
        loaded: true as const,
        text,
        formatted: parsed.valid ? parsed.formattedText : text,
        validJson: parsed.valid
      };
    } catch {
      return null;
    }
  }, [selectedBlock, combinedText]);

  const activeRawText =
    selectedBlock && selectedBlockSlice?.loaded ? selectedBlockSlice.text : combinedText;
  const activeFormattedText =
    selectedBlock && selectedBlockSlice?.loaded
      ? selectedBlockSlice.formatted
      : parsedTree.formattedText;

  const semanticPreview = useMemo(
    () => (activeRawText ? parseSemanticPreview(activeRawText) : null),
    [activeRawText]
  );
  const semanticTable = semanticPreview?.kind === 'table' ? semanticPreview.table : null;
  const canShowTable = Boolean(semanticTable);
  const canShowTree = Boolean(parsedTree.valid);

  useEffect(() => {
    const desired = pendingPreferredModeRef.current;
    if (!desired || data.slices.length === 0) return;
    pendingPreferredModeRef.current = null;
    if (desired === 'table' && canShowTable) {
      setViewMode('table');
      setTablePageIndex(0);
    } else if (desired === 'tree' && canShowTree) setViewMode('tree');
    else if (desired === 'raw') setViewMode('raw');
    else setViewMode('formatted');
  }, [data.slices.length, canShowTable, canShowTree]);

  useEffect(() => {
    if (viewMode === 'table' && !canShowTable) setViewMode('formatted');
  }, [viewMode, canShowTable]);

  useEffect(() => {
    setTablePageIndex(0);
  }, [selectedBlockId, semanticTable]);

  const tableSlice = useMemo(
    () =>
      semanticTable
        ? sliceTablePage(semanticTable, tablePageIndex, SEMANTIC_TABLE_PAGE_SIZE)
        : null,
    [semanticTable, tablePageIndex]
  );

  const editorPath = selectedBlock
    ? `${record?.recordId ?? 'record'}@${record?.revision ?? 1}#${selectedBlock.messageIndex}.${selectedBlock.blockIndex}.json`
    : `${record?.recordId ?? 'record'}@${record?.revision ?? 1}.json`;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth="lg"
      fullWidth
      data-testid="reader-record-modal"
      slotProps={{
        paper: {
          sx: {
            borderRadius: '16px',
            bgcolor: 'background.paper',
            backgroundImage: 'none',
            opacity: 1
          }
        }
      }}
    >
      <DialogTitle
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 1.5,
          pb: 1
        }}
      >
        <PayloadModalTitle
          record={record}
          meta={data.meta}
          duplicateKeyCount={parsedTree.duplicateKeyCount}
          bigIntCount={parsedTree.bigIntCount}
          onClose={onClose}
        />
      </DialogTitle>

      <DialogContent dividers sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <PayloadModalToolbar
          activeTab={activeTab}
          viewMode={viewMode}
          canCompare={Boolean(compareLeftActionId)}
          canShowTree={canShowTree}
          canShowTable={canShowTable}
          canCopy={Boolean(activeRawText)}
          copyFeedback={data.copyFeedback}
          onChangeTab={setActiveTab}
          onChangeViewMode={mode => {
            pendingPreferredModeRef.current = null;
            setViewMode(mode);
          }}
          onCopy={kind => {
            const payload =
              kind === 'raw'
                ? activeRawText
                : viewMode === 'table' && semanticTable
                  ? semanticTable.parsedText
                  : activeFormattedText;
            void data.copyPayload(kind, payload);
          }}
        />

        {data.error && <Alert severity="error">{data.error}</Alert>}
        {data.meta?.captureState === 'TOMBSTONED' && (
          <Alert severity="warning">{t('reader.recordTombstoned')}</Alert>
        )}
        {data.meta?.captureState === 'WRITING' && (
          <Alert severity="info">{t('reader.recordWriting')}</Alert>
        )}
        {data.meta?.captureState === 'PARTIAL' && (
          <Alert severity="info">{t('reader.recordPartialNotice')}</Alert>
        )}

        {activeTab === 'payload' && (
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', md: blocks.length > 0 ? '240px 1fr' : '1fr' },
              gap: 2,
              minHeight: 360
            }}
          >
            <PayloadBlockSidebar
              blocks={blocks}
              selectedBlockId={selectedBlockId}
              onToggleBlock={id => setSelectedBlockId(prev => (prev === id ? null : id))}
            />
            <Box sx={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1.25 }}>
              {selectedBlock && (
                <Stack
                  direction="row"
                  sx={{
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    px: 1.25,
                    py: 0.65,
                    borderRadius: '10px',
                    bgcolor: 'var(--wb-surface-subtle)',
                    border: `1px solid ${googleTokens.outline}`,
                    gap: 1
                  }}
                >
                  <Typography variant="caption" sx={{ fontWeight: 600 }} noWrap>
                    #{selectedBlock.messageIndex}.{selectedBlock.blockIndex} · {selectedBlock.role}{' '}
                    · {selectedBlock.blockKind}
                  </Typography>
                  <Button
                    size="small"
                    variant="text"
                    onClick={() => setSelectedBlockId(null)}
                    data-testid="payload-clear-block-filter"
                    sx={{ fontSize: 11.5, py: 0, minWidth: 0, flexShrink: 0 }}
                  >
                    {t('reader.showAllBlocks')}
                  </Button>
                </Stack>
              )}
              {data.loading && data.slices.length === 0 ? (
                <Stack direction="row" spacing={1} sx={{ alignItems: 'center', py: 3 }}>
                  <CircularProgress size={16} />
                  <Typography variant="body2" color="text.secondary">
                    {t('reader.loadingSlice')}
                  </Typography>
                </Stack>
              ) : selectedBlock && selectedBlockSlice && !selectedBlockSlice.loaded ? (
                <Alert severity="info">{t('reader.blockNotLoadedYet')}</Alert>
              ) : viewMode === 'table' && semanticTable && tableSlice ? (
                <PayloadTableView
                  semanticTable={semanticTable}
                  tableSlice={tableSlice}
                  onPrevPage={() => setTablePageIndex(prev => Math.max(0, prev - 1))}
                  onNextPage={() =>
                    setTablePageIndex(prev => Math.min(tableSlice.pageCount - 1, prev + 1))
                  }
                />
              ) : viewMode === 'tree' && parsedTree.root && !selectedBlock ? (
                <Box
                  data-testid="payload-json-tree"
                  sx={{
                    p: 1.5,
                    borderRadius: '12px',
                    border: `1px solid ${googleTokens.outline}`,
                    maxHeight: 480,
                    overflowY: 'auto'
                  }}
                >
                  <JsonTreeNodeView
                    node={parsedTree.root}
                    expandedIds={expandedIds}
                    onToggle={id =>
                      setExpandedIds(prev => {
                        const next = new Set(prev);
                        if (next.has(id)) next.delete(id);
                        else next.add(id);
                        return next;
                      })
                    }
                  />
                </Box>
              ) : (
                <CodeEditor
                  value={viewMode === 'formatted' ? activeFormattedText : activeRawText}
                  path={editorPath}
                  language={
                    selectedBlock && selectedBlockSlice?.loaded
                      ? selectedBlockSlice.validJson
                        ? 'json'
                        : 'text'
                      : parsedTree.valid
                        ? 'json'
                        : 'text'
                  }
                  documentKey={`${record?.recordId}@${record?.revision}:${selectedBlockId ?? 'all'}:${viewMode}:${data.slices.length}`}
                  readOnly
                  showCopy
                  minHeight={360}
                  maxHeight={480}
                  testId="payload-code-editor"
                />
              )}
              {lastSlice && (
                <Stack
                  direction="row"
                  sx={{
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 1
                  }}
                >
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ fontVariantNumeric: 'tabular-nums' }}
                  >
                    {t('reader.loadedByteRange', {
                      start: data.slices[0]?.startByte ?? '0',
                      end: lastSlice.endByte,
                      coverage: lastSlice.coverage
                    })}
                  </Typography>
                  {!lastSlice.atStoredEnd && (
                    <Button
                      size="small"
                      variant="outlined"
                      disabled={data.loading}
                      onClick={() => void data.loadNextSlice()}
                      data-testid="payload-load-next-slice"
                    >
                      {t('reader.loadNextSlice')}
                    </Button>
                  )}
                </Stack>
              )}
            </Box>
          </Box>
        )}

        {activeTab === 'search' && (
          <PayloadSearchTab
            literal={data.searchLiteral}
            busy={data.searchBusy}
            error={data.searchError}
            result={data.searchRes}
            onChangeLiteral={data.setSearchLiteral}
            onSearch={cursor => void data.runSearch(cursor)}
          />
        )}
        {activeTab === 'compare' && (
          <PayloadCompareTab
            blocks={blocks}
            hideUnchanged={data.hideUnchanged}
            prefixCollapsed={prefixCollapsed}
            busy={data.compareBusy}
            error={data.compareError}
            result={data.compareRes}
            onToggleHideUnchanged={next => {
              data.setHideUnchanged(next);
              void data.runCompare(next);
            }}
            onTogglePrefixCollapsed={() => setPrefixCollapsed(v => !v)}
            onSelectBlock={id => {
              setSelectedBlockId(id);
              setActiveTab('payload');
            }}
          />
        )}
        <Divider />
      </DialogContent>
    </Dialog>
  );
}
