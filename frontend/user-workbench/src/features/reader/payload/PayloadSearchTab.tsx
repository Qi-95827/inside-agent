import { Alert, Box, Button, Stack, TextField, Typography } from '@mui/material';
import type { SearchResponse } from '../../../api/reader';
import { useI18n } from '../../../i18n/I18nProvider';
import { googleTokens } from '../../../theme/googleTheme';

interface PayloadSearchTabProps {
  literal: string;
  busy: boolean;
  error: string;
  result: SearchResponse | null;
  onChangeLiteral: (value: string) => void;
  onSearch: (cursor?: string | null) => void;
}

/** 有界流式字面检索标签页。 */
export function PayloadSearchTab({
  literal,
  busy,
  error,
  result,
  onChangeLiteral,
  onSearch
}: PayloadSearchTabProps) {
  const { t } = useI18n();
  return (
    <Stack spacing={1.5} data-testid="payload-search-panel">
      <Stack direction="row" spacing={1}>
        <TextField
          size="small"
          fullWidth
          value={literal}
          onChange={e => onChangeLiteral(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') onSearch(null);
          }}
          placeholder={t('reader.searchLiteralPlaceholder')}
          slotProps={{ htmlInput: { 'data-testid': 'payload-search-input' } }}
        />
        <Button
          variant="contained"
          disabled={busy || !literal.trim()}
          onClick={() => onSearch(null)}
          data-testid="payload-search-submit"
        >
          {t('reader.searchBtn')}
        </Button>
      </Stack>

      {error && <Alert severity="error">{error}</Alert>}

      {result && (
        <Stack spacing={1}>
          <Typography variant="caption" color="text.secondary">
            {t('reader.searchSummary', {
              hits: result.hits.length,
              ranges: result.scannedRanges.map(([a, b]) => `[${a},${b})`).join(' '),
              coverage: result.coverage
            })}
          </Typography>

          {result.hits.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              {t('reader.searchNoHits')}
            </Typography>
          ) : (
            <Stack spacing={0.75} sx={{ maxHeight: 340, overflowY: 'auto' }}>
              {result.hits.map((hit, idx) => (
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

          {!result.scanComplete && result.next && (
            <Button
              size="small"
              variant="outlined"
              disabled={busy}
              onClick={() => onSearch(result.next)}
              data-testid="payload-search-next-batch"
            >
              {t('reader.searchContinueBatch')}
            </Button>
          )}
        </Stack>
      )}
    </Stack>
  );
}
