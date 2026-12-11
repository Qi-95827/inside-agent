import { Box, Button, Chip, Stack, Typography } from '@mui/material';
import StatusChip from '../../components/StatusChip';
import { googleTokens } from '../../theme/googleTheme';

/** 私有组件卡片：状态、版本与发布动作集中展示。 */
export default function ComponentCard({
  row,
  children,
  onEdit,
  onPublish,
  onArchive,
  onVersions,
  extraActions,
  onSelect
}) {
  return (
    <Box
      onClick={onSelect}
      role={onSelect ? 'button' : undefined}
      tabIndex={onSelect ? 0 : undefined}
      onKeyDown={event => {
        if (onSelect && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          onSelect();
        }
      }}
      sx={{
        bgcolor: 'var(--wb-surface)',
        border: `1px solid ${googleTokens.outline}`,
        borderRadius: 4,
        p: { xs: 2, sm: 2.25 },
        cursor: onSelect ? 'pointer' : 'default'
      }}
    >
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={1.2}
        sx={{ alignItems: { xs: 'flex-start', sm: 'center' }, justifyContent: 'space-between' }}
      >
        <Stack
          direction="row"
          spacing={0.8}

          sx={{ minWidth: 0, alignItems: 'center', flexWrap: 'wrap' }}
        >
          <Typography sx={{ fontSize: 15, fontWeight: 500, overflowWrap: 'anywhere' }}>
            {row.name}
          </Typography>
          <StatusChip value={row.status} />
          <Chip
            size="small"
            label={`v${row.currentVersion}`}
            sx={{ bgcolor: 'var(--wb-primary-softer)', color: 'var(--wb-info-fg)' }}
          />

          {row.draftChanged && (
            <Chip
              size="small"
              label="草稿有未发布修改"
              sx={{ bgcolor: 'var(--wb-warning-bg)', color: 'var(--wb-warning-fg)' }}
            />
          )}
        </Stack>
        <Stack direction="row" spacing={0.5} sx={{ flexShrink: 0 }}>
          <Button
            size="small"
            onClick={event => {
              event.stopPropagation();
              onEdit();
            }}
          >
            编辑
          </Button>
          <Button
            size="small"
            variant="outlined"
            onClick={event => {
              event.stopPropagation();
              onPublish();
            }}
          >
            发布
          </Button>
          <Button
            size="small"
            color="inherit"
            onClick={event => {
              event.stopPropagation();
              onVersions();
            }}
          >
            版本
          </Button>
          <Button
            size="small"
            color="inherit"
            onClick={event => {
              event.stopPropagation();
              onArchive();
            }}
          >
            归档
          </Button>
          {extraActions}
        </Stack>
      </Stack>
      <Box sx={{ mt: 1 }}>{children}</Box>
    </Box>
  );
}
