import { Box, Typography } from '@mui/material';
import { googleTokens } from '../../theme/googleTheme';
import { useI18n } from '../../i18n/I18nProvider';
import type { HandoffEdgeColumn } from '../../types/studio';
import { columnLines, columnNotes, isColumnEmpty } from './handoffView';

/** 交接三列中的单列证据卡：抽屉与 P5 显微镜共用同一份真实渲染。 */
export default function HandoffEdgeColumnCard({
  title,
  subtitle,
  column,
  testId
}: {
  title: string;
  subtitle: string;
  column: HandoffEdgeColumn | null | undefined;
  testId: string;
}) {
  const { t } = useI18n();
  const lines = columnLines(column, t);
  const notes = columnNotes(column);
  return (
    <Box
      data-testid={testId}
      sx={{
        border: `1px solid ${googleTokens.outline}`,
        borderRadius: 3,
        bgcolor: 'var(--wb-surface)',
        p: 1.5,
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: 1
      }}
    >
      <Box>
        <Typography sx={{ fontSize: 13, fontWeight: 600 }}>{title}</Typography>
        <Typography sx={{ fontSize: 11, color: googleTokens.textSecondary }}>{subtitle}</Typography>
      </Box>
      {isColumnEmpty(column) ? (
        <Typography sx={{ fontSize: 11.5, color: googleTokens.textSecondary }}>
          {t('handoff.column.empty')}
        </Typography>
      ) : (
        <StackLines lines={lines} />
      )}
      {notes.length > 0 && (
        <Box
          sx={{
            bgcolor: googleTokens.warningBg,
            color: googleTokens.warningFg,
            borderRadius: 2,
            px: 1,
            py: 0.75
          }}
        >
          <Typography sx={{ fontSize: 10.5, fontWeight: 600, mb: 0.25 }}>
            {t('handoff.column.notes')}
          </Typography>
          {notes.map(note => (
            <Typography key={note} sx={{ fontSize: 11.5, lineHeight: 1.5 }}>
              {note}
            </Typography>
          ))}
        </Box>
      )}
    </Box>
  );
}

function StackLines({
  lines
}: {
  lines: Array<{ key: string; label: string; text: string; notApplicable?: boolean }>;
}) {
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
      {lines.map(line => (
        <Box key={line.key}>
          <Typography
            sx={{ fontSize: 10.5, color: googleTokens.textSecondary, letterSpacing: '0.03em' }}
          >
            {line.label}
          </Typography>
          <Typography
            sx={{
              fontSize: 12,
              fontFamily: googleTokens.mono,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              color: line.notApplicable ? googleTokens.textSecondary : googleTokens.text
            }}
          >
            {line.text}
          </Typography>
        </Box>
      ))}
    </Box>
  );
}
