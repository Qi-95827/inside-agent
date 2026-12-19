import {
  Box,
  Button,
  Chip,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography
} from '@mui/material';
import { Copy, GitCompare, Search, X } from 'lucide-react';
import type { ReaderRecordMeta, ReaderRecordSummary } from '../../../api/reader';
import { useI18n } from '../../../i18n/I18nProvider';

export type PayloadModalViewMode = 'formatted' | 'raw' | 'tree' | 'table';
const VALID_VIEW_MODES = new Set<PayloadModalViewMode>(['formatted', 'raw', 'tree', 'table']);

interface PayloadModalTitleProps {
  record: ReaderRecordSummary | null;
  meta: ReaderRecordMeta | null;
  duplicateKeyCount: number;
  bigIntCount: number;
  onClose: () => void;
}

/** 弹窗标题与留存覆盖/异常计数徽标。 */
export function PayloadModalTitle({
  record,
  meta,
  duplicateKeyCount,
  bigIntCount,
  onClose
}: PayloadModalTitleProps) {
  const { t } = useI18n();
  return (
    <>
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
          {duplicateKeyCount > 0 && (
            <Chip
              size="small"
              color="warning"
              label={t('reader.duplicateKeysBadge', { count: duplicateKeyCount })}
              sx={{ height: 20, fontSize: 11 }}
            />
          )}
          {bigIntCount > 0 && (
            <Chip
              size="small"
              color="info"
              label={t('reader.bigIntPreservedBadge', { count: bigIntCount })}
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
    </>
  );
}

interface PayloadModalToolbarProps {
  activeTab: 'payload' | 'search' | 'compare';
  viewMode: PayloadModalViewMode;
  canCompare: boolean;
  canShowTree: boolean;
  canShowTable: boolean;
  canCopy: boolean;
  copyFeedback: 'parsed' | 'raw' | 'failed' | null;
  onChangeTab: (tab: 'payload' | 'search' | 'compare') => void;
  onChangeViewMode: (mode: PayloadModalViewMode) => void;
  onCopy: (kind: 'parsed' | 'raw') => void;
}

/** 顶部分页签、载荷模式切换与显式双复制按钮工具栏。 */
export function PayloadModalToolbar({
  activeTab,
  viewMode,
  canCompare,
  canShowTree,
  canShowTable,
  canCopy,
  copyFeedback,
  onChangeTab,
  onChangeViewMode,
  onCopy
}: PayloadModalToolbarProps) {
  const { t } = useI18n();
  return (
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
        onChange={(_, v) => v && onChangeTab(v)}
      >
        <ToggleButton value="payload" data-testid="modal-tab-payload">
          {t('reader.modalTabPayload')}
        </ToggleButton>
        <ToggleButton value="search" data-testid="modal-tab-search">
          <Search size={14} style={{ marginRight: 6 }} />
          {t('reader.modalTabSearch')}
        </ToggleButton>
        <ToggleButton value="compare" disabled={!canCompare} data-testid="modal-tab-compare">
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
            onChange={(_, v: PayloadModalViewMode | null) => {
              if (v && VALID_VIEW_MODES.has(v)) onChangeViewMode(v);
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
            <ToggleButton value="table" disabled={!canShowTable} data-testid="payload-mode-table">
              {t('reader.modeTable')}
            </ToggleButton>
          </ToggleButtonGroup>

          <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Button
              size="small"
              variant="outlined"
              startIcon={<Copy size={13} />}
              disabled={!canCopy}
              onClick={() => onCopy('parsed')}
              data-testid="payload-copy-parsed"
              sx={{ borderRadius: '8px', minHeight: 34 }}
            >
              {t('reader.copyParsed')}
            </Button>
            <Button
              size="small"
              variant="outlined"
              startIcon={<Copy size={13} />}
              disabled={!canCopy}
              onClick={() => onCopy('raw')}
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
  );
}
