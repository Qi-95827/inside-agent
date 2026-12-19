import { useMemo } from 'react';
import { Box, Button, Chip, Stack, Typography } from '@mui/material';
import { Eye } from 'lucide-react';
import type { TeachingBasis, TeachingMaterial } from '../../../api/reader';
import { useI18n } from '../../../i18n/I18nProvider';
import { googleTokens } from '../../../theme/googleTheme';
import { KeyedText, keyedParams } from './KeyedText';
import {
  parseSemanticPreview,
  SEMANTIC_PREVIEW_ROW_LIMIT,
  validateOpenAs,
  type SemanticCell,
  type SemanticFailReason
} from './semanticPreview';

export type PayloadViewMode = 'formatted' | 'raw' | 'tree' | 'table';

export interface TeachingMaterialOpenRequest {
  recordId: string;
  revision: number;
  blockId?: string | null;
  direction?: string | null;
  coverage?: string | null;
  actionId: string;
  actionRevision: number;
  preferredViewMode?: PayloadViewMode;
  materialId?: string;
}

interface MaterialPreviewCardProps {
  material: TeachingMaterial;
  basis?: TeachingBasis;
  fallbackBasis?: TeachingBasis;
  highlighted: boolean;
  onOpenMaterial: (
    request: TeachingMaterialOpenRequest,
    trigger?: HTMLButtonElement | null
  ) => void;
  onOpenAction: (actionId: string) => void;
}

const NOTABLE_FAIL_REASONS = new Set<SemanticFailReason>([
  'SIZE_LIMIT',
  'NODE_LIMIT',
  'DEPTH_LIMIT',
  'DUPLICATE_KEYS',
  'BIG_INT',
  'TRAILING_DATA'
]);

function renderCellBadge(cell: SemanticCell, t: (key: string) => string) {
  if (cell.kind === 'boolean') {
    return (
      <Typography
        component="span"
        sx={{
          fontFamily: googleTokens.mono,
          fontSize: 12,
          px: 0.6,
          py: 0.1,
          borderRadius: '4px',
          bgcolor: 'action.hover',
          fontWeight: 600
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
        sx={{
          fontFamily: googleTokens.mono,
          fontSize: 11.5,
          color: 'warning.main',
          fontWeight: 600
        }}
      >
        {t('teaching.preview.missingField')}
      </Typography>
    );
  }
  if (cell.kind === 'string' && cell.display === '""') {
    return (
      <Typography
        component="span"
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
}

/**
 * 教学材料单卡片：
 * - 按显式白名单 openAs ('TABLE' | 'CODE' | 'TEXT' | 'TREE' | 'ACTION') + semanticPreview 呈现高信噪比首屏；
 * - 解析视图显式标注「解析预览（非原始留存）」，绝不替代原始记录；
 * - 严格保持 false / "" / null / 缺字段区分，并在解析受限或含重复键/大整数时 fail-closed 退回原文。
 */
export function MaterialPreviewCard({
  material,
  basis,
  fallbackBasis,
  highlighted,
  onOpenMaterial,
  onOpenAction
}: MaterialPreviewCardProps) {
  const { t } = useI18n();
  const safeOpenAs = validateOpenAs(material.openAs);
  const previewText = material.preview;
  const openAnchor = basis?.anchor;

  const resolvedPreviewText = useMemo<string>(() => {
    if (!previewText) return '';
    return String(t(previewText.key, keyedParams(previewText)));
  }, [previewText, t]);

  const semantic = useMemo(() => {
    if (!resolvedPreviewText) return null;
    if (safeOpenAs === 'ACTION') return null;
    const trimmed = resolvedPreviewText.trim();
    if (!trimmed.startsWith('[') && !trimmed.startsWith('{')) return null;
    return parseSemanticPreview(resolvedPreviewText);
  }, [resolvedPreviewText, safeOpenAs]);

  const showTablePreview = semantic?.kind === 'table';
  const showObjectSummary =
    semantic?.kind === 'object_summary' &&
    semantic.summary.entries.length > 0 &&
    (safeOpenAs === 'TREE' || semantic.summary.hiddenMetaCount > 0);
  const showNotableFallback =
    semantic?.kind === 'fallback' && NOTABLE_FAIL_REASONS.has(semantic.failReason);

  const preferredViewMode: PayloadViewMode | undefined = showTablePreview
    ? 'table'
    : showObjectSummary || safeOpenAs === 'TREE'
      ? 'tree'
      : undefined;

  return (
    <Box
      data-testid="teaching-material"
      data-material-id={material.id}
      sx={{
        minWidth: 0,
        bgcolor: 'var(--wb-surface)',
        border: '1px solid',
        borderColor: highlighted ? 'primary.main' : 'divider',
        outline: highlighted ? '2px solid' : 'none',
        outlineColor: highlighted ? 'primary.main' : 'transparent',
        borderRadius: '16px',
        p: 1.75,
        display: 'flex',
        flexDirection: 'column',
        gap: 1.1
      }}
    >
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap', gap: 0.75 }}>
        <Typography
          component="span"
          sx={{
            px: 0.8,
            py: 0.25,
            borderRadius: '6px',
            fontFamily: googleTokens.mono,
            fontSize: 12,
            bgcolor: 'action.hover',
            color: 'text.secondary',
            overflowWrap: 'anywhere',
            maxWidth: '100%'
          }}
        >
          {material.role}
        </Typography>
        <Typography
          component="span"
          variant="subtitle2"
          sx={{ minWidth: 0, overflowWrap: 'anywhere' }}
        >
          <KeyedText keyed={material.caption} />
        </Typography>
        {highlighted && (
          <Typography
            component="span"
            variant="caption"
            color="primary"
            data-testid="teaching-highlight"
          >
            {t('teaching.ui.highlighted')}
          </Typography>
        )}
      </Stack>

      {!previewText ? (
        <Typography variant="body2" color="text.secondary">
          {t('teaching.ui.noShortPreview')}
        </Typography>
      ) : showTablePreview && semantic?.kind === 'table' ? (
        <Box
          data-testid="teaching-material-preview"
          sx={{
            p: 1,
            bgcolor: 'action.hover',
            borderRadius: '10px',
            display: 'flex',
            flexDirection: 'column',
            gap: 0.75,
            minWidth: 0
          }}
        >
          <Stack
            direction="row"
            spacing={0.75}
            sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}
          >
            <Chip
              size="small"
              variant="outlined"
              label={t('teaching.preview.parsedBadge')}
              sx={{ height: 22, fontSize: 11.5 }}
            />
            <Typography variant="caption" color="text.secondary">
              {semantic.table.totalRows > SEMANTIC_PREVIEW_ROW_LIMIT
                ? t('teaching.preview.tableTruncated', {
                    shown: SEMANTIC_PREVIEW_ROW_LIMIT,
                    total: semantic.table.totalRows
                  })
                : t('teaching.preview.tableTotal', { total: semantic.table.totalRows })}
            </Typography>
          </Stack>
          <Box sx={{ overflowX: 'auto', minWidth: 0 }}>
            <Box
              component="table"
              sx={{
                width: '100%',
                borderCollapse: 'collapse',
                bgcolor: 'background.paper',
                borderRadius: '8px',
                overflow: 'hidden',
                fontSize: 12.5
              }}
            >
              <thead>
                <tr>
                  {semantic.table.columns.map(col => (
                    <Box
                      component="th"
                      key={col}
                      sx={{
                        textAlign: 'left',
                        px: 1,
                        py: 0.6,
                        borderBottom: '1px solid',
                        borderColor: 'divider',
                        fontFamily: googleTokens.mono,
                        fontSize: 11.5,
                        color: 'text.secondary',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {col}
                    </Box>
                  ))}
                </tr>
              </thead>
              <tbody>
                {semantic.table.rows.slice(0, SEMANTIC_PREVIEW_ROW_LIMIT).map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {semantic.table.columns.map(col => (
                      <Box
                        component="td"
                        key={col}
                        sx={{
                          px: 1,
                          py: 0.55,
                          borderBottom:
                            rowIndex <
                            Math.min(semantic.table.totalRows, SEMANTIC_PREVIEW_ROW_LIMIT) - 1
                              ? '1px solid'
                              : 'none',
                          borderColor: 'divider',
                          verticalAlign: 'top'
                        }}
                      >
                        {renderCellBadge(row[col], t)}
                      </Box>
                    ))}
                  </tr>
                ))}
              </tbody>
            </Box>
          </Box>
        </Box>
      ) : showObjectSummary && semantic?.kind === 'object_summary' ? (
        <Box
          data-testid="teaching-material-preview"
          sx={{
            p: 1.1,
            bgcolor: 'action.hover',
            borderRadius: '10px',
            display: 'flex',
            flexDirection: 'column',
            gap: 0.75,
            minWidth: 0
          }}
        >
          <Stack
            direction="row"
            spacing={0.75}
            sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}
          >
            <Chip
              size="small"
              variant="outlined"
              label={t('teaching.preview.parsedBadge')}
              sx={{ height: 22, fontSize: 11.5 }}
            />
            {semantic.summary.hiddenMetaCount > 0 && (
              <Typography variant="caption" color="text.secondary">
                {t('teaching.preview.metaHiddenCount', { count: semantic.summary.hiddenMetaCount })}
              </Typography>
            )}
          </Stack>
          <Stack spacing={0.4}>
            {semantic.summary.entries.slice(0, 6).map(entry => (
              <Box
                key={entry.key}
                sx={{
                  display: 'flex',
                  gap: 0.75,
                  alignItems: 'baseline',
                  minWidth: 0,
                  fontFamily: googleTokens.mono,
                  fontSize: 12.5
                }}
              >
                <Typography
                  component="span"
                  sx={{
                    fontFamily: googleTokens.mono,
                    fontSize: 12,
                    color: 'text.secondary',
                    flexShrink: 0
                  }}
                >
                  {entry.key}:
                </Typography>
                <Typography
                  component="span"
                  sx={{ fontFamily: googleTokens.mono, fontSize: 12, overflowWrap: 'anywhere' }}
                >
                  {entry.value}
                </Typography>
              </Box>
            ))}
          </Stack>
        </Box>
      ) : safeOpenAs === 'CODE' && !showNotableFallback ? (
        <Box
          data-testid="teaching-material-preview"
          sx={{
            p: 1.1,
            bgcolor: 'background.default',
            border: '1px solid',
            borderColor: 'divider',
            borderRadius: '10px',
            overflowX: 'auto',
            overflowY: 'hidden'
          }}
        >
          <Box
            component="div"
            sx={{
              display: 'table',
              width: '100%',
              fontFamily: googleTokens.mono,
              fontSize: 13.5,
              lineHeight: 1.65
            }}
          >
            {resolvedPreviewText
              .split('\n')
              .slice(0, SEMANTIC_PREVIEW_ROW_LIMIT)
              .map((line: string, idx: number) => (
                <Box component="div" key={idx} sx={{ display: 'table-row' }}>
                  <Box
                    component="span"
                    aria-hidden="true"
                    sx={{
                      display: 'table-cell',
                      pr: 1.25,
                      color: 'text.secondary',
                      userSelect: 'none',
                      textAlign: 'right',
                      fontVariantNumeric: 'tabular-nums',
                      width: 24
                    }}
                  >
                    {idx + 1}
                  </Box>
                  <Box component="span" sx={{ display: 'table-cell', whiteSpace: 'pre' }}>
                    {line}
                  </Box>
                </Box>
              ))}
          </Box>
        </Box>
      ) : (
        <Stack spacing={0.5} sx={{ minWidth: 0 }}>
          {showNotableFallback && semantic?.kind === 'fallback' && (
            <Typography variant="caption" color="warning.main">
              {t(`teaching.preview.fallback.${semantic.failReason}`)}
            </Typography>
          )}
          <Typography
            component="pre"
            data-testid="teaching-material-preview"
            sx={{
              m: 0,
              p: 1.1,
              bgcolor: 'action.hover',
              borderRadius: '10px',
              fontFamily: googleTokens.mono,
              fontSize: 13.5,
              lineHeight: 1.65,
              whiteSpace: 'pre-wrap',
              overflowWrap: 'anywhere',
              display: '-webkit-box',
              WebkitLineClamp: 3,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
              maxHeight: '5.2em'
            }}
          >
            <KeyedText keyed={previewText} />
          </Typography>
        </Stack>
      )}

      <Box component="details" sx={{ '& summary': { cursor: 'pointer', minHeight: 44 } }}>
        <summary>{t('teaching.ui.materialDetail')}</summary>
        <Stack spacing={0.5} sx={{ pt: 0.5 }}>
          <Typography variant="caption" color="text.secondary">
            {t('teaching.ui.materialCoverage')}: {basis?.coverage ?? t('teaching.ui.unknown')}
            {basis?.anchor?.startByte != null && basis?.anchor?.endByte != null
              ? ` · UTF-8 [${basis.anchor.startByte}, ${basis.anchor.endByte})`
              : ''}
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
            {t('teaching.ui.materialPrecision')}: {basis?.precision ?? t('teaching.ui.unknown')}
            {basis?.anchor?.recordId
              ? ` · ${basis.anchor.recordId}@${basis.anchor.revision}${basis.anchor.blockId ? '#' + basis.anchor.blockId : ''}`
              : ''}
          </Typography>
        </Stack>
      </Box>

      {openAnchor ? (
        <Button
          variant="outlined"
          size="small"
          startIcon={<Eye size={15} />}
          data-testid="teaching-open-material"
          onClick={event =>
            onOpenMaterial(
              {
                recordId: openAnchor.recordId,
                revision: openAnchor.revision,
                blockId: openAnchor.blockId,
                direction: openAnchor.direction,
                coverage: openAnchor.coverage,
                actionId: basis!.actionId,
                actionRevision: basis!.actionRevision,
                preferredViewMode,
                materialId: material.id
              },
              event.currentTarget
            )
          }
          sx={{ alignSelf: 'flex-start', minHeight: 44, borderRadius: '10px' }}
        >
          {t(safeOpenAs === 'ACTION' ? 'teaching.ui.openAction' : 'teaching.ui.openMaterial')}
        </Button>
      ) : fallbackBasis ? (
        <Button
          variant="outlined"
          size="small"
          startIcon={<Eye size={15} />}
          data-testid="teaching-open-action"
          onClick={() => onOpenAction(fallbackBasis.actionId)}
          sx={{ alignSelf: 'flex-start', minHeight: 44, borderRadius: '10px' }}
        >
          {t('teaching.ui.openAction')}
        </Button>
      ) : null}
    </Box>
  );
}
