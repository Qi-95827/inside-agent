import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Chip,
  CircularProgress,
  Dialog,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography
} from '@mui/material';
import { ChevronDown, ChevronRight, Copy, GitCompare, Search, X } from 'lucide-react';
import {
  readerApi,
  type CompareResponse,
  type ReaderBlockMeta,
  type ReaderContentSlice,
  type ReaderRecordMeta,
  type ReaderRecordSummary,
  type SearchResponse
} from '../../api/reader';
import CodeEditor from '../../components/CodeEditor';
import { useI18n } from '../../i18n/I18nProvider';
import { googleTokens } from '../../theme/googleTheme';
import { parseRawJsonTree, type RawJsonNode } from './rawJsonTree';
import {
  parseSemanticPreview,
  SEMANTIC_TABLE_PAGE_SIZE,
  sliceTablePage,
  type SemanticCell
} from './teaching/semanticPreview';

export type PayloadReaderViewMode = 'formatted' | 'raw' | 'tree' | 'table';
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

const SLICE_PAGE_BYTES = 32 * 1024;
const LONG_STRING_THRESHOLD = 160;

function JsonTreeNodeView({
  node,
  depth = 0,
  expandedIds,
  onToggle
}: {
  node: RawJsonNode;
  depth?: number;
  expandedIds: Set<string>;
  onToggle: (id: string) => void;
}) {
  const { t } = useI18n();
  const [showNested, setShowNested] = useState(false);
  const [showFullStr, setShowFullStr] = useState(false);

  const hasChildren = (node.children?.length ?? 0) > 0;
  const isExpanded = expandedIds.has(node.id);
  const isLongString =
    node.kind === 'string' && (node.decodedString?.length ?? 0) > LONG_STRING_THRESHOLD;

  return (
    <Box sx={{ pl: depth > 0 ? 2 : 0 }}>
      <Stack
        direction="row"
        spacing={0.75}
        sx={{
          alignItems: 'flex-start',
          py: 0.35,
          fontFamily: googleTokens.mono,
          fontSize: 12.5
        }}
      >
        {hasChildren ? (
          <ButtonBase
            onClick={() => onToggle(node.id)}
            aria-label={isExpanded ? t('reader.collapseNode') : t('reader.expandNode')}
            sx={{ p: 0.25, borderRadius: '4px', mt: 0.1 }}
          >
            {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </ButtonBase>
        ) : (
          <Box sx={{ width: 18, flexShrink: 0 }} />
        )}

        <Box sx={{ flex: 1, minWidth: 0, wordBreak: 'break-all' }}>
          {node.key !== null && (
            <Typography
              component="span"
              sx={{
                fontFamily: googleTokens.mono,
                fontSize: 12.5,
                color: 'var(--ia-accent-main)',
                fontWeight: 600,
                mr: 0.75
              }}
            >
              {node.key}:
            </Typography>
          )}

          {node.duplicateIndex && (
            <Chip
              size="small"
              color="warning"
              label={`dup#${node.duplicateIndex}`}
              sx={{ height: 16, fontSize: 10, mr: 0.75 }}
            />
          )}

          {hasChildren ? (
            <Typography component="span" variant="caption" color="text.secondary">
              {node.kind === 'array'
                ? `[${node.children?.length ?? 0}]`
                : `{${node.children?.length ?? 0}}`}
            </Typography>
          ) : node.kind === 'string' ? (
            <>
              <Typography component="span" sx={{ fontFamily: googleTokens.mono, fontSize: 12.5 }}>
                {isLongString && !showFullStr
                  ? `"${node.decodedString?.slice(0, LONG_STRING_THRESHOLD)}…"`
                  : node.rawValue}
              </Typography>
              {isLongString && (
                <Button
                  size="small"
                  variant="text"
                  onClick={() => setShowFullStr(v => !v)}
                  sx={{ fontSize: 11, py: 0, px: 0.5, minWidth: 0, ml: 0.5 }}
                >
                  {showFullStr ? t('reader.collapseString') : t('reader.expandString')}
                </Button>
              )}
              {node.nestedJson && (
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() => setShowNested(v => !v)}
                  sx={{
                    fontSize: 10.5,
                    py: 0,
                    px: 0.75,
                    minWidth: 0,
                    ml: 0.75,
                    borderRadius: '6px'
                  }}
                >
                  {showNested ? t('reader.hideNestedJson') : t('reader.decodeNestedJson')}
                </Button>
              )}
            </>
          ) : (
            <Typography component="span" sx={{ fontFamily: googleTokens.mono, fontSize: 12.5 }}>
              {node.rawValue}
            </Typography>
          )}
        </Box>
      </Stack>

      {node.nestedJson && showNested && (
        <Box
          sx={{
            ml: 3,
            my: 0.5,
            p: 1,
            borderRadius: '8px',
            bgcolor: 'var(--wb-surface-subtle)',
            border: `1px solid ${googleTokens.outline}`
          }}
        >
          <JsonTreeNodeView
            node={node.nestedJson}
            depth={0}
            expandedIds={expandedIds}
            onToggle={onToggle}
          />
        </Box>
      )}

      {hasChildren &&
        isExpanded &&
        node.children?.map(child => (
          <JsonTreeNodeView
            key={child.id}
            node={child}
            depth={depth + 1}
            expandedIds={expandedIds}
            onToggle={onToggle}
          />
        ))}
    </Box>
  );
}

/**
 * 完整真实交互数据阅读器弹窗（5.5 & 5.6）：
 *
 * <p>支持：
 * - 格式化 JSON / 原始留存文本 / 树形结构（保留重复键与大整数、转义保真、嵌套 JSON 解码）；
 * - 块级导航（blocksPage）；
 * - 渐进分片字节翻页（startByte / maxBytes）与 WRITING / PARTIAL / TOMBSTONED 诚实标识；
 * - POST /reader/search 1 MiB 流式字面检索（跨片继续扫描）；
 * - POST /reader/compare 相邻轮次比较（公共前文折叠 + 只看变化）；
 * - 关闭时自动取消在途请求并清空大载荷缓冲释放内存。
 */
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
  const [copyFeedback, setCopyFeedback] = useState<'parsed' | 'raw' | 'failed' | null>(null);

  const [meta, setMeta] = useState<ReaderRecordMeta | null>(null);
  const [slices, setSlices] = useState<ReaderContentSlice[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set(['n_0']));

  // 检索状态
  const [searchLiteral, setSearchLiteral] = useState('');
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchRes, setSearchRes] = useState<SearchResponse | null>(null);
  const [searchError, setSearchError] = useState('');

  // 对比状态
  const [hideUnchanged, setHideUnchanged] = useState(false);
  const [prefixCollapsed, setPrefixCollapsed] = useState(true);
  const [compareBusy, setCompareBusy] = useState(false);
  const [compareRes, setCompareRes] = useState<CompareResponse | null>(null);
  const [compareError, setCompareError] = useState('');

  const epochRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const sliceAbortRef = useRef<AbortController | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const compareAbortRef = useRef<AbortController | null>(null);
  const copyNoticeTimerRef = useRef<number | null>(null);
  const pendingPreferredModeRef = useRef<PayloadReaderViewMode | null>(null);

  const clearCopyTimer = useCallback(() => {
    if (copyNoticeTimerRef.current !== null) {
      window.clearTimeout(copyNoticeTimerRef.current);
      copyNoticeTimerRef.current = null;
    }
  }, []);

  const cleanupAndReset = useCallback(() => {
    epochRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    sliceAbortRef.current?.abort();
    sliceAbortRef.current = null;
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;
    compareAbortRef.current?.abort();
    compareAbortRef.current = null;
    clearCopyTimer();
    pendingPreferredModeRef.current = null;
    setCopyFeedback(null);
    setTablePageIndex(0);
    setMeta(null);
    setSlices([]);
    setLoading(false);
    setError('');
    setSelectedBlockId(null);
    setSearchBusy(false);
    setSearchRes(null);
    setSearchError('');
    setCompareBusy(false);
    setCompareRes(null);
    setCompareError('');
  }, [clearCopyTimer]);

  useEffect(() => {
    if (!open || !record) {
      cleanupAndReset();
      return;
    }
    setActiveTab(initialTab);
    setViewMode('formatted');
    setTablePageIndex(0);
    pendingPreferredModeRef.current =
      preferredViewMode && VALID_VIEW_MODES.has(preferredViewMode) ? preferredViewMode : null;
    setSelectedBlockId(initialBlockId ?? null);
    const epoch = ++epochRef.current;
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    setLoading(true);
    setError('');
    setSlices([]);

    void (async () => {
      try {
        const metaRes = await readerApi.recordMeta(
          runId,
          record.recordId,
          { revision: record.revision, limit: 100 },
          { signal: ctrl.signal }
        );
        if (epoch !== epochRef.current || ctrl.signal.aborted) return;
        setMeta(metaRes);

        if (metaRes.captureState === 'TOMBSTONED' || metaRes.captureState === 'WRITING') {
          setLoading(false);
          return;
        }

        const firstSlice = await readerApi.recordContent(
          runId,
          record.recordId,
          { revision: record.revision, startByte: '0', maxBytes: SLICE_PAGE_BYTES },
          { signal: ctrl.signal }
        );
        if (epoch !== epochRef.current || ctrl.signal.aborted) return;
        setSlices([firstSlice]);
      } catch (err) {
        if (ctrl.signal.aborted || epoch !== epochRef.current) return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (epoch === epochRef.current && !ctrl.signal.aborted) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cleanupAndReset();
    };
  }, [open, runId, record, initialTab, initialBlockId, preferredViewMode, cleanupAndReset]);

  const handleLoadNextSlice = async () => {
    if (!record || slices.length === 0) return;
    const last = slices[slices.length - 1];
    if (last.atStoredEnd) return;
    const epoch = epochRef.current;
    sliceAbortRef.current?.abort();
    const ctrl = new AbortController();
    sliceAbortRef.current = ctrl;
    setLoading(true);
    try {
      const nextSlice = await readerApi.recordContent(
        runId,
        record.recordId,
        {
          revision: record.revision,
          startByte: last.endByte,
          maxBytes: SLICE_PAGE_BYTES,
          cursor: last.nextCursor ?? undefined
        },
        { signal: ctrl.signal }
      );
      if (epoch !== epochRef.current || ctrl.signal.aborted) return;
      setSlices(prev => [...prev, nextSlice]);
    } catch (err) {
      if (epoch !== epochRef.current || ctrl.signal.aborted) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (epoch === epochRef.current && !ctrl.signal.aborted) setLoading(false);
    }
  };

  const combinedText = useMemo(() => slices.map(s => s.text).join(''), [slices]);
  const lastSlice = slices[slices.length - 1] ?? null;

  const parsedTree = useMemo(
    () =>
      parseRawJsonTree(combinedText, {
        maxNodes: 4000
      }),
    [combinedText]
  );

  const toggleTreeNode = (id: string) => {
    setExpandedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // 有界流式检索
  const runSearch = async (cursor?: string | null) => {
    if (!record || !searchLiteral.trim()) return;
    const epoch = epochRef.current;
    searchAbortRef.current?.abort();
    const ctrl = new AbortController();
    searchAbortRef.current = ctrl;
    setSearchBusy(true);
    setSearchError('');
    try {
      const res = await readerApi.search(
        runId,
        {
          recordId: record.recordId,
          revision: record.revision,
          literal: searchLiteral,
          cursor: cursor ?? null,
          limit: 50
        },
        { signal: ctrl.signal }
      );
      if (epoch !== epochRef.current || ctrl.signal.aborted) return;
      setSearchRes(prev =>
        cursor && prev
          ? {
              ...res,
              hits: [...prev.hits, ...res.hits],
              scannedRanges: [...prev.scannedRanges, ...res.scannedRanges]
            }
          : res
      );
    } catch (err) {
      if (epoch !== epochRef.current || ctrl.signal.aborted) return;
      setSearchError(err instanceof Error ? err.message : String(err));
    } finally {
      if (epoch === epochRef.current && !ctrl.signal.aborted) setSearchBusy(false);
    }
  };

  // 相邻轮次对比
  const runCompare = useCallback(
    async (onlyChanged: boolean) => {
      if (!compareLeftActionId) return;
      const epoch = epochRef.current;
      compareAbortRef.current?.abort();
      const ctrl = new AbortController();
      compareAbortRef.current = ctrl;
      setCompareBusy(true);
      setCompareError('');
      try {
        const res = await readerApi.compare(
          runId,
          {
            left: { actionId: compareLeftActionId },
            right: { actionId, revision: actionRevision },
            hideUnchanged: onlyChanged
          },
          { signal: ctrl.signal }
        );
        if (epoch !== epochRef.current || ctrl.signal.aborted) return;
        setCompareRes(res);
      } catch (err) {
        if (epoch !== epochRef.current || ctrl.signal.aborted) return;
        setCompareError(err instanceof Error ? err.message : String(err));
      } finally {
        if (epoch === epochRef.current && !ctrl.signal.aborted) setCompareBusy(false);
      }
    },
    [runId, compareLeftActionId, actionId, actionRevision]
  );

  useEffect(() => {
    if (open && activeTab === 'compare' && compareLeftActionId && !compareRes) {
      void runCompare(hideUnchanged);
    }
  }, [open, activeTab, compareLeftActionId, compareRes, hideUnchanged, runCompare]);

  const blocks: ReaderBlockMeta[] = useMemo(
    () => meta?.blocksPage?.items ?? record?.blocks ?? [],
    [meta?.blocksPage?.items, record?.blocks]
  );
  const selectedBlock = useMemo(
    () => blocks.find(b => b.blockId === selectedBlockId) ?? null,
    [blocks, selectedBlockId]
  );

  const selectedBlockSlice = useMemo(() => {
    if (!selectedBlock || !combinedText) return null;
    const start = Number(selectedBlock.startByte ?? -1);
    const end = Number(selectedBlock.endByte ?? -1);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
      return null;
    }
    try {
      const bytes = new TextEncoder().encode(combinedText);
      if (start >= bytes.length) {
        return { loaded: false as const, text: '', formatted: '' };
      }
      const sliceBytes = bytes.slice(start, Math.min(end, bytes.length));
      const text = new TextDecoder('utf-8', { fatal: false }).decode(sliceBytes);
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

  const semanticPreview = useMemo(() => {
    if (!activeRawText) return null;
    return parseSemanticPreview(activeRawText);
  }, [activeRawText]);

  const semanticTable = semanticPreview?.kind === 'table' ? semanticPreview.table : null;
  const canShowTable = Boolean(semanticTable);
  const canShowTree = Boolean(parsedTree.valid);

  // 首片到达后按白名单应用 preferredViewMode（目标不可用则自动回退 formatted）
  useEffect(() => {
    const desired = pendingPreferredModeRef.current;
    if (!desired || slices.length === 0) return;
    pendingPreferredModeRef.current = null;
    if (desired === 'table' && canShowTable) {
      setViewMode('table');
      setTablePageIndex(0);
    } else if (desired === 'tree' && canShowTree) {
      setViewMode('tree');
    } else if (desired === 'raw') {
      setViewMode('raw');
    } else {
      setViewMode('formatted');
    }
  }, [slices.length, canShowTable, canShowTree]);

  // 切换块后若表格不再合法则回退 formatted，避免空白视图
  useEffect(() => {
    if (viewMode === 'table' && !canShowTable) {
      setViewMode('formatted');
    }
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

  const handleCopy = useCallback(
    async (kind: 'parsed' | 'raw') => {
      const epoch = epochRef.current;
      const payload =
        kind === 'raw'
          ? activeRawText
          : viewMode === 'table' && semanticTable
            ? semanticTable.parsedText
            : activeFormattedText;
      clearCopyTimer();
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(payload);
        } else {
          throw new Error('clipboard_unavailable');
        }
        if (epoch !== epochRef.current) return;
        setCopyFeedback(kind);
      } catch {
        if (epoch !== epochRef.current) return;
        setCopyFeedback('failed');
      }
      if (epoch !== epochRef.current) return;
      copyNoticeTimerRef.current = window.setTimeout(() => {
        if (epoch !== epochRef.current) return;
        setCopyFeedback(null);
        copyNoticeTimerRef.current = null;
      }, 2000);
    },
    [activeRawText, activeFormattedText, viewMode, semanticTable, clearCopyTimer]
  );

  const renderModalTableCell = (cell: SemanticCell) => {
    if (cell.kind === 'boolean') {
      return (
        <Typography
          component="span"
          sx={{
            fontFamily: googleTokens.mono,
            fontSize: 12,
            fontWeight: 600,
            px: 0.6,
            py: 0.1,
            borderRadius: '4px',
            bgcolor: 'action.hover'
          }}
        >
          {cell.raw}
        </Typography>
      );
    }
    if (cell.kind === 'null') {
      return (
        <Typography
          component="span"
          sx={{ fontFamily: googleTokens.mono, fontSize: 12, color: 'text.secondary' }}
        >
          null
        </Typography>
      );
    }
    if (cell.kind === 'missing') {
      return (
        <Typography
          component="span"
          aria-label={t('reader.tableCellMissing')}
          title={t('reader.tableCellMissing')}
          sx={{
            fontFamily: googleTokens.mono,
            fontSize: 12,
            color: 'warning.main',
            fontWeight: 600
          }}
        >
          —
        </Typography>
      );
    }
    if (cell.kind === 'string' && cell.display === '""') {
      return (
        <Typography
          component="span"
          aria-label={t('reader.tableCellEmptyString')}
          sx={{ fontFamily: googleTokens.mono, fontSize: 12, color: 'text.secondary' }}
        >
          {`""`}
        </Typography>
      );
    }
    return (
      <Typography
        component="span"
        sx={{ fontFamily: googleTokens.mono, fontSize: 12, overflowWrap: 'anywhere' }}
      >
        {cell.display}
      </Typography>
    );
  };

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
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 16, fontWeight: 600 }} noWrap>
            {t('reader.payloadModalTitle')} · {record?.recordId}@{record?.revision}
          </Typography>
          <Stack direction="row" spacing={0.75} sx={{ mt: 0.5, flexWrap: 'wrap', rowGap: 0.5 }}>
            {meta && (
              <>
                <Chip size="small" label={meta.representation} sx={{ height: 20, fontSize: 11 }} />
                <Chip
                  size="small"
                  color={meta.captureState === 'COMPLETE' ? 'success' : 'warning'}
                  label={`${meta.captureState} · ${meta.storedBytes} B`}
                  sx={{ height: 20, fontSize: 11, fontVariantNumeric: 'tabular-nums' }}
                />
                {meta.originalBytes && meta.originalBytes !== meta.storedBytes && (
                  <Chip
                    size="small"
                    label={`Original: ${meta.originalBytes} B`}
                    sx={{ height: 20, fontSize: 11, fontVariantNumeric: 'tabular-nums' }}
                  />
                )}
              </>
            )}
            {parsedTree.duplicateKeyCount > 0 && (
              <Chip
                size="small"
                color="warning"
                label={t('reader.duplicateKeysBadge', { count: parsedTree.duplicateKeyCount })}
                sx={{ height: 20, fontSize: 11 }}
              />
            )}
            {parsedTree.bigIntCount > 0 && (
              <Chip
                size="small"
                color="info"
                label={t('reader.bigIntPreservedBadge', { count: parsedTree.bigIntCount })}
                sx={{ height: 20, fontSize: 11 }}
              />
            )}
          </Stack>
        </Box>

        <Button
          size="small"
          variant="text"
          onClick={onClose}
          aria-label={t('common.close')}
          data-testid="reader-close-record-modal-btn"
          sx={{ minWidth: 32, borderRadius: '10px' }}
        >
          <X size={18} />
        </Button>
      </DialogTitle>

      <DialogContent dividers sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {/* 顶部分页签：原文 / 流式检索 / 轮次对比 */}
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          sx={{
            alignItems: { xs: 'stretch', sm: 'center' },
            justifyContent: 'space-between',
            gap: 1
          }}
        >
          <ToggleButtonGroup
            exclusive
            size="small"
            value={activeTab}
            onChange={(_, v) => v && setActiveTab(v)}
          >
            <ToggleButton value="payload" data-testid="modal-tab-payload">
              {t('reader.modalTabPayload')}
            </ToggleButton>
            <ToggleButton value="search" data-testid="modal-tab-search">
              <Search size={14} style={{ marginRight: 6 }} />
              {t('reader.modalTabSearch')}
            </ToggleButton>
            <ToggleButton
              value="compare"
              disabled={!compareLeftActionId}
              data-testid="modal-tab-compare"
            >
              <GitCompare size={14} style={{ marginRight: 6 }} />
              {t('reader.modalTabCompare')}
            </ToggleButton>
          </ToggleButtonGroup>

          {activeTab === 'payload' && (
            <Stack
              direction="row"
              spacing={1}
              useFlexGap
              sx={{ alignItems: 'center', flexWrap: 'wrap', gap: 1 }}
            >
              <ToggleButtonGroup
                exclusive
                size="small"
                value={viewMode}
                onChange={(_, v: PayloadReaderViewMode | null) => {
                  if (v && VALID_VIEW_MODES.has(v)) {
                    pendingPreferredModeRef.current = null;
                    setViewMode(v);
                  }
                }}
              >
                <ToggleButton value="formatted" data-testid="payload-mode-formatted">
                  {t('reader.modeFormatted')}
                </ToggleButton>
                <ToggleButton value="raw" data-testid="payload-mode-raw">
                  {t('reader.modeRawText')}
                </ToggleButton>
                <ToggleButton value="tree" disabled={!canShowTree} data-testid="payload-mode-tree">
                  {t('reader.modeTree')}
                </ToggleButton>
                <ToggleButton
                  value="table"
                  disabled={!canShowTable}
                  data-testid="payload-mode-table"
                >
                  {t('reader.modeTable')}
                </ToggleButton>
              </ToggleButtonGroup>

              <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<Copy size={13} />}
                  disabled={!activeRawText}
                  onClick={() => void handleCopy('parsed')}
                  data-testid="payload-copy-parsed"
                  sx={{ borderRadius: '8px', minHeight: 34 }}
                >
                  {t('reader.copyParsed')}
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<Copy size={13} />}
                  disabled={!activeRawText}
                  onClick={() => void handleCopy('raw')}
                  data-testid="payload-copy-raw"
                  sx={{ borderRadius: '8px', minHeight: 34 }}
                >
                  {t('reader.copyRaw')}
                </Button>
                {copyFeedback && (
                  <Typography
                    variant="caption"
                    role="status"
                    aria-live="polite"
                    color={copyFeedback === 'failed' ? 'warning.main' : 'primary.main'}
                    data-testid="payload-copy-status"
                  >
                    {t(`reader.copyStatus.${copyFeedback}`)}
                  </Typography>
                )}
              </Stack>
            </Stack>
          )}
        </Stack>

        {error && <Alert severity="error">{error}</Alert>}

        {meta?.captureState === 'TOMBSTONED' && (
          <Alert severity="warning">{t('reader.recordTombstoned')}</Alert>
        )}
        {meta?.captureState === 'WRITING' && (
          <Alert severity="info">{t('reader.recordWriting')}</Alert>
        )}
        {meta?.captureState === 'PARTIAL' && (
          <Alert severity="info">{t('reader.recordPartialNotice')}</Alert>
        )}

        {/* ===================== TAB 1: 原文与树形视图 ===================== */}
        {activeTab === 'payload' && (
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', md: blocks.length > 0 ? '240px 1fr' : '1fr' },
              gap: 2,
              minHeight: 360
            }}
          >
            {blocks.length > 0 && (
              <Box
                sx={{
                  border: `1px solid ${googleTokens.outline}`,
                  borderRadius: '12px',
                  p: 1.25,
                  maxHeight: 480,
                  overflowY: 'auto'
                }}
              >
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ fontWeight: 600, px: 0.5 }}
                >
                  {t('reader.blocksListTitle', { count: blocks.length })}
                </Typography>
                <Stack spacing={0.5} sx={{ mt: 1 }}>
                  {blocks.map(blk => {
                    const selected = selectedBlockId === blk.blockId;
                    return (
                      <ButtonBase
                        key={blk.blockId}
                        onClick={() =>
                          setSelectedBlockId(prev => (prev === blk.blockId ? null : blk.blockId))
                        }
                        data-testid={`payload-block-item-${blk.blockId}`}
                        sx={{
                          width: '100%',
                          textAlign: 'left',
                          p: 1,
                          borderRadius: '8px',
                          bgcolor: selected ? 'var(--ia-accent-soft)' : 'transparent',
                          display: 'block'
                        }}
                      >
                        <Typography sx={{ fontSize: 12.5, fontWeight: 600 }} noWrap>
                          #{blk.messageIndex}.{blk.blockIndex} · {blk.role}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" noWrap>
                          {blk.blockKind} · {blk.coverage}
                        </Typography>
                      </ButtonBase>
                    );
                  })}
                </Stack>
              </Box>
            )}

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
              {loading && slices.length === 0 ? (
                <Stack direction="row" spacing={1} sx={{ alignItems: 'center', py: 3 }}>
                  <CircularProgress size={16} />
                  <Typography variant="body2" color="text.secondary">
                    {t('reader.loadingSlice')}
                  </Typography>
                </Stack>
              ) : selectedBlock && selectedBlockSlice && !selectedBlockSlice.loaded ? (
                <Alert severity="info">{t('reader.blockNotLoadedYet')}</Alert>
              ) : viewMode === 'table' && semanticTable && tableSlice ? (
                <Box
                  data-testid="payload-table-view"
                  sx={{
                    p: 1.5,
                    borderRadius: '12px',
                    border: `1px solid ${googleTokens.outline}`,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 1.25,
                    minWidth: 0
                  }}
                >
                  <Stack
                    direction={{ xs: 'column', sm: 'row' }}
                    spacing={1}
                    sx={{
                      alignItems: { xs: 'flex-start', sm: 'center' },
                      justifyContent: 'space-between'
                    }}
                  >
                    <Stack
                      direction="row"
                      spacing={0.75}
                      sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                    >
                      <Chip
                        size="small"
                        color="info"
                        variant="outlined"
                        label={t('reader.tableParsedBanner')}
                      />
                      <Typography variant="caption" color="text.secondary">
                        {t('reader.tableRangeSummary', {
                          start: tableSlice.startIndex + 1,
                          end: tableSlice.endIndex,
                          total: semanticTable.totalRows
                        })}
                      </Typography>
                    </Stack>
                    {tableSlice.pageCount > 1 && (
                      <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                        <Button
                          size="small"
                          variant="outlined"
                          disabled={tableSlice.pageIndex <= 0}
                          onClick={() => setTablePageIndex(prev => Math.max(0, prev - 1))}
                          data-testid="payload-table-prev"
                        >
                          {t('reader.tablePrevPage')}
                        </Button>
                        <Typography variant="caption" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                          {tableSlice.pageIndex + 1} / {tableSlice.pageCount}
                        </Typography>
                        <Button
                          size="small"
                          variant="outlined"
                          disabled={tableSlice.pageIndex >= tableSlice.pageCount - 1}
                          onClick={() =>
                            setTablePageIndex(prev => Math.min(tableSlice.pageCount - 1, prev + 1))
                          }
                          data-testid="payload-table-next"
                        >
                          {t('reader.tableNextPage')}
                        </Button>
                      </Stack>
                    )}
                  </Stack>

                  <Box sx={{ overflowX: 'auto', maxHeight: 420, overflowY: 'auto' }}>
                    <Box
                      component="table"
                      sx={{
                        width: '100%',
                        borderCollapse: 'collapse',
                        fontSize: 12.5
                      }}
                    >
                      <thead>
                        <tr>
                          <Box
                            component="th"
                            sx={{
                              textAlign: 'left',
                              px: 1,
                              py: 0.75,
                              borderBottom: '1px solid',
                              borderColor: 'divider',
                              color: 'text.secondary',
                              fontFamily: googleTokens.mono,
                              fontSize: 11.5,
                              whiteSpace: 'nowrap'
                            }}
                          >
                            #
                          </Box>
                          {semanticTable.columns.map(col => (
                            <Box
                              component="th"
                              key={col}
                              sx={{
                                textAlign: 'left',
                                px: 1,
                                py: 0.75,
                                borderBottom: '1px solid',
                                borderColor: 'divider',
                                color: 'text.secondary',
                                fontFamily: googleTokens.mono,
                                fontSize: 11.5,
                                whiteSpace: 'nowrap'
                              }}
                            >
                              {col}
                            </Box>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {tableSlice.rows.map((row, idx) => (
                          <tr key={tableSlice.startIndex + idx} data-testid="payload-table-row">
                            <Box
                              component="td"
                              sx={{
                                px: 1,
                                py: 0.65,
                                borderBottom: '1px solid',
                                borderColor: 'divider',
                                color: 'text.secondary',
                                fontFamily: googleTokens.mono,
                                fontSize: 11.5,
                                fontVariantNumeric: 'tabular-nums'
                              }}
                            >
                              {tableSlice.startIndex + idx + 1}
                            </Box>
                            {semanticTable.columns.map(col => (
                              <Box
                                component="td"
                                key={col}
                                sx={{
                                  px: 1,
                                  py: 0.65,
                                  borderBottom: '1px solid',
                                  borderColor: 'divider',
                                  verticalAlign: 'top'
                                }}
                              >
                                {renderModalTableCell(row[col])}
                              </Box>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </Box>
                  </Box>
                </Box>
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
                    onToggle={toggleTreeNode}
                  />
                </Box>
              ) : (
                <CodeEditor
                  value={
                    selectedBlock && selectedBlockSlice?.loaded
                      ? viewMode === 'formatted'
                        ? selectedBlockSlice.formatted
                        : selectedBlockSlice.text
                      : viewMode === 'formatted'
                        ? parsedTree.formattedText
                        : combinedText
                  }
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
                  documentKey={`${record?.recordId}@${record?.revision}:${selectedBlockId ?? 'all'}:${viewMode}:${slices.length}`}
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
                      start: slices[0]?.startByte ?? '0',
                      end: lastSlice.endByte,
                      coverage: lastSlice.coverage
                    })}
                  </Typography>
                  {!lastSlice.atStoredEnd && (
                    <Button
                      size="small"
                      variant="outlined"
                      disabled={loading}
                      onClick={handleLoadNextSlice}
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

        {/* ===================== TAB 2: 有界流式字面检索 ===================== */}
        {activeTab === 'search' && (
          <Stack spacing={1.5} data-testid="payload-search-panel">
            <Stack direction="row" spacing={1}>
              <TextField
                size="small"
                fullWidth
                value={searchLiteral}
                onChange={e => setSearchLiteral(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') void runSearch(null);
                }}
                placeholder={t('reader.searchLiteralPlaceholder')}
                slotProps={{ htmlInput: { 'data-testid': 'payload-search-input' } }}
              />
              <Button
                variant="contained"
                disabled={searchBusy || !searchLiteral.trim()}
                onClick={() => void runSearch(null)}
                data-testid="payload-search-submit"
              >
                {t('reader.searchBtn')}
              </Button>
            </Stack>

            {searchError && <Alert severity="error">{searchError}</Alert>}

            {searchRes && (
              <Stack spacing={1}>
                <Typography variant="caption" color="text.secondary">
                  {t('reader.searchSummary', {
                    hits: searchRes.hits.length,
                    ranges: searchRes.scannedRanges.map(([a, b]) => `[${a},${b})`).join(' '),
                    coverage: searchRes.coverage
                  })}
                </Typography>

                {searchRes.hits.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">
                    {t('reader.searchNoHits')}
                  </Typography>
                ) : (
                  <Stack spacing={0.75} sx={{ maxHeight: 340, overflowY: 'auto' }}>
                    {searchRes.hits.map((hit, idx) => (
                      <Box
                        key={`${hit.ref}-${idx}`}
                        sx={{
                          p: 1.25,
                          borderRadius: '10px',
                          border: `1px solid ${googleTokens.outline}`,
                          fontFamily: googleTokens.mono,
                          fontSize: 12
                        }}
                      >
                        <Typography sx={{ fontWeight: 600, fontSize: 12.5 }}>
                          {hit.ref} · {hit.path || 'TEXT'}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          bytes [{hit.startByte}, {hit.endByte}) · {hit.coverage}
                        </Typography>
                      </Box>
                    ))}
                  </Stack>
                )}

                {!searchRes.scanComplete && searchRes.next && (
                  <Button
                    size="small"
                    variant="outlined"
                    disabled={searchBusy}
                    onClick={() => void runSearch(searchRes.next)}
                    data-testid="payload-search-next-batch"
                  >
                    {t('reader.searchContinueBatch')}
                  </Button>
                )}
              </Stack>
            )}
          </Stack>
        )}

        {/* ===================== TAB 3: 相邻轮次比较 ===================== */}
        {activeTab === 'compare' && (
          <Stack spacing={1.5} data-testid="payload-compare-panel">
            <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
              <FormControlLabel
                control={
                  <Switch
                    checked={hideUnchanged}
                    onChange={e => {
                      const next = e.target.checked;
                      setHideUnchanged(next);
                      void runCompare(next);
                    }}
                  />
                }
                label={t('reader.compareOnlyChanged')}
              />
              {compareRes && (compareRes.prefixCount ?? 0) > 0 && (
                <Button size="small" variant="text" onClick={() => setPrefixCollapsed(v => !v)}>
                  {prefixCollapsed
                    ? t('reader.expandCommonPrefix', { count: compareRes.prefixCount })
                    : t('reader.collapseCommonPrefix', { count: compareRes.prefixCount })}
                </Button>
              )}
            </Stack>

            {compareBusy && <CircularProgress size={18} />}
            {compareError && <Alert severity="error">{compareError}</Alert>}

            {compareRes && !compareRes.eligibility.comparable && (
              <Alert severity="info">
                {t('reader.compareIneligible', {
                  reason: compareRes.eligibility.reasonCode
                })}
              </Alert>
            )}

            {compareRes && compareRes.eligibility.comparable && (
              <Stack spacing={1} sx={{ maxHeight: 380, overflowY: 'auto' }}>
                {prefixCollapsed && (compareRes.prefixCount ?? 0) > 0 && (
                  <Box
                    sx={{
                      p: 1.25,
                      borderRadius: '10px',
                      bgcolor: 'var(--wb-surface-subtle)',
                      border: `1px solid ${googleTokens.outline}`
                    }}
                  >
                    <Typography variant="caption" color="text.secondary">
                      {t('reader.commonPrefixFolded', { count: compareRes.prefixCount })}
                    </Typography>
                  </Box>
                )}

                {compareRes.changes
                  .filter(c => !(prefixCollapsed && c.kind === 'SAME' && !c.decisive))
                  .map((chg, idx) => {
                    const focusBlock = blocks.find(b => b.blockId === chg.right?.blockId);
                    const color =
                      chg.kind === 'ADDED'
                        ? 'success'
                        : chg.kind === 'REMOVED'
                          ? 'error'
                          : chg.kind === 'MODIFIED'
                            ? 'warning'
                            : 'default';
                    return (
                      <Box
                        key={`${chg.path || chg.blockId || idx}`}
                        sx={{
                          p: 1.25,
                          borderRadius: '10px',
                          border: `1px solid ${googleTokens.outline}`
                        }}
                      >
                        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 0.5 }}>
                          <Chip
                            size="small"
                            color={color}
                            label={chg.kind}
                            sx={{ height: 20, fontSize: 11 }}
                          />
                          <Typography
                            variant="caption"
                            sx={{ fontFamily: googleTokens.mono, fontWeight: 600 }}
                          >
                            {focusBlock ? (
                              <Button
                                size="small"
                                onClick={() => {
                                  setSelectedBlockId(focusBlock.blockId);
                                  setActiveTab('payload');
                                }}
                              >
                                #{focusBlock.messageIndex}.{focusBlock.blockIndex} ·{' '}
                                {focusBlock.role} / {focusBlock.blockKind}
                              </Button>
                            ) : (
                              chg.right?.path ||
                              chg.left?.path ||
                              chg.path ||
                              chg.blockId ||
                              `#${idx + 1}`
                            )}
                          </Typography>
                        </Stack>
                        {chg.leftSummary && (
                          <Typography
                            variant="caption"
                            color="text.secondary"
                            sx={{ display: 'block' }}
                          >
                            − {chg.leftSummary}
                          </Typography>
                        )}
                        {chg.rightSummary && (
                          <Typography variant="caption" sx={{ display: 'block' }}>
                            + {chg.rightSummary}
                          </Typography>
                        )}
                      </Box>
                    );
                  })}
              </Stack>
            )}
          </Stack>
        )}

        <Divider />
      </DialogContent>
    </Dialog>
  );
}
