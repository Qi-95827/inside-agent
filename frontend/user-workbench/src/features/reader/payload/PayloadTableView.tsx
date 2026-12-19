import { Box, Button, Chip, Stack, Typography } from '@mui/material';
import { useI18n } from '../../../i18n/I18nProvider';
import { googleTokens } from '../../../theme/googleTheme';
import type { SemanticCell, SemanticTableData, TablePageSlice } from '../teaching/semanticPreview';

interface PayloadTableViewProps {
  semanticTable: SemanticTableData;
  tableSlice: TablePageSlice;
  onPrevPage: () => void;
  onNextPage: () => void;
}

/** 载荷模态框中的解析表格视图（50 行分页，显式区分 false / "" / null / 缺字段）。 */
export function PayloadTableView({
  semanticTable,
  tableSlice,
  onPrevPage,
  onNextPage
}: PayloadTableViewProps) {
  const { t } = useI18n();

  const renderCell = (cell: SemanticCell) => {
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

  return (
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
        <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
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
              onClick={onPrevPage}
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
              onClick={onNextPage}
              data-testid="payload-table-next"
            >
              {t('reader.tableNextPage')}
            </Button>
          </Stack>
        )}
      </Stack>

      <Box sx={{ overflowX: 'auto', maxHeight: 420, overflowY: 'auto' }}>
        <Box component="table" sx={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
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
                    {renderCell(row[col])}
                  </Box>
                ))}
              </tr>
            ))}
          </tbody>
        </Box>
      </Box>
    </Box>
  );
}
