import {
  Box,
  Checkbox,
  Chip,
  FormControlLabel,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography
} from '@mui/material';
import LockOpenOutlined from '@mui/icons-material/LockOpenOutlined';
import { googleTokens } from '../../theme/googleTheme';
import { useI18n } from '../../i18n/I18nProvider';
import AuthorizedFilePicker from '../workspaces/AuthorizedFilePicker';
import { SCOPE_DIRECTORY, SCOPE_FILES, SCOPE_WORKSPACE } from './composerSummary';

/** 工作区授权范围：整个工作区 / 指定子目录 / 指定文件。定义在 composerSummary，保证纯函数与界面同源。 */
export { SCOPE_DIRECTORY, SCOPE_FILES, SCOPE_WORKSPACE };

const hints = {
  [SCOPE_WORKSPACE]: 'composer.authMode.workspaceHint',
  [SCOPE_DIRECTORY]: 'composer.authMode.directoryHint',
  [SCOPE_FILES]: 'composer.authMode.filesHint'
};

/**
 * 主卡片下方的授权状态条：三档一键模式 + 允许修改 + 读取项目记忆。
 *
 * <p>顶部常显一条由真实提交值推导的「有效边界摘要」（工作区名 + 读写模式 + 范围），
 * 避免把写权限与范围折叠进高级面板后用户看不见；只有切到「指定子目录」或「指定文件」时才就地展开紧凑输入。
 *
 * @param {object} props
 * @param {object} props.draft 任务草稿（唯一状态源在 TaskComposer）。
 * @param {(patch: object) => void} props.patch 草稿更新。
 * @param {object} [props.summary] `summarizeWorkspaceScope` 的产物。
 * @param {'DIRECTORY' | 'FILES' | null} [props.scopeError] 最近一次提交校验失败的授权字段。
 * @param {React.RefObject<HTMLInputElement>} [props.directoriesRef] 目录输入框引用，用于校验失败聚焦。
 * @param {React.RefObject<HTMLInputElement>} [props.fileScopesRef] 文件输入框引用，用于校验失败聚焦。
 * @param {() => void} [props.onScopeChange] 授权字段变化时清除错误态。
 */
export default function WorkspaceAuthorizationBar({
  draft,
  patch,
  summary,
  scopeError = null,
  directoriesRef,
  fileScopesRef,
  onScopeChange
}) {
  const { t } = useI18n();
  const mode = draft.authMode || SCOPE_WORKSPACE;
  const update = value => {
    onScopeChange?.();
    patch(value);
  };

  return (
    <Box
      sx={{
        mt: 1.5,
        pt: 1.5,
        borderTop: `1px solid ${googleTokens.outline}`,
        display: 'flex',
        flexDirection: 'column',
        gap: 1
      }}
    >
      {summary?.hasWorkspace && (
        <Box
          data-testid="workspace-scope-summary"
          sx={{
            px: 1.25,
            py: 0.9,
            borderRadius: '10px',
            border: '1px solid',
            borderColor: 'divider',
            bgcolor: 'action.hover'
          }}
        >
          <Stack
            direction="row"
            spacing={0.75}
            useFlexGap
            sx={{ flexWrap: 'wrap', alignItems: 'center', rowGap: 0.5 }}
          >
            <Typography variant="caption" sx={{ fontWeight: 600 }}>
              {t('composer.scopeSummary.label')}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {summary.workspaceName}
            </Typography>
            <Chip
              size="small"
              variant="outlined"
              color={summary.writeEnabled ? 'warning' : 'default'}
              label={t(summary.writeModeKey)}
              sx={{ height: 20, fontSize: 11 }}
            />
            <Typography variant="caption" color="text.secondary">
              {t(summary.scopeKey, summary.scopeParams)}
            </Typography>
          </Stack>
        </Box>
      )}

      <Stack
        direction="row"
        spacing={1}
        useFlexGap
        sx={{ flexWrap: 'wrap', alignItems: 'center', rowGap: 0.75 }}
      >
        <ToggleButtonGroup
          exclusive
          size="small"
          value={mode}
          onChange={(_, value) => value && update({ authMode: value })}
          aria-label={t('composer.authMode.aria')}
        >
          <ToggleButton value={SCOPE_WORKSPACE} sx={{ px: 1.4, py: 0.25, fontSize: 12.5 }}>
            {t('composer.authMode.workspace')}
          </ToggleButton>
          <ToggleButton value={SCOPE_DIRECTORY} sx={{ px: 1.4, py: 0.25, fontSize: 12.5 }}>
            {t('composer.authMode.directory')}
          </ToggleButton>
          <ToggleButton value={SCOPE_FILES} sx={{ px: 1.4, py: 0.25, fontSize: 12.5 }}>
            {t('composer.authMode.files')}
          </ToggleButton>
        </ToggleButtonGroup>

        <FormControlLabel
          sx={{ m: 0 }}
          control={
            <Checkbox
              size="small"
              checked={Boolean(draft.writeEnabled)}
              onChange={event => update({ writeEnabled: event.target.checked })}
            />
          }
          label={<Typography variant="body2">{t('composer.authMode.allowWrite')}</Typography>}
        />
        <FormControlLabel
          sx={{ m: 0 }}
          control={
            <Checkbox
              size="small"
              checked={Boolean(draft.memoryEnabled)}
              onChange={event => update({ memoryEnabled: event.target.checked })}
            />
          }
          label={<Typography variant="body2">{t('composer.authMode.memory')}</Typography>}
        />
        <FormControlLabel
          sx={{ m: 0 }}
          control={
            <Checkbox
              size="small"
              checked={Boolean(draft.runtimeRagEnabled)}
              onChange={event => update({ runtimeRagEnabled: event.target.checked })}
            />
          }
          label={<Typography variant="body2">{t('composer.authMode.runtimeRag')}</Typography>}
        />
        <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', ml: 'auto' }}>
          <LockOpenOutlined
            sx={{
              fontSize: 15,
              color: draft.writeEnabled ? googleTokens.primary : googleTokens.textSecondary
            }}
          />
          <Typography variant="caption" color="text.secondary">
            {draft.writeEnabled ? t('composer.authMode.writeOn') : t('composer.authMode.writeOff')}
          </Typography>
        </Stack>
      </Stack>

      <Typography variant="caption" color="text.secondary">
        {t(hints[mode])}
      </Typography>

      {mode === SCOPE_DIRECTORY && (
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0,1fr))' },
            gap: 1.25
          }}
        >
          <TextField
            size="small"
            inputRef={directoriesRef}
            label={t('composer.authMode.directories')}
            multiline
            minRows={2}
            value={draft.directories}
            onChange={event => update({ directories: event.target.value })}
            placeholder={t('composer.authMode.directoriesPlaceholder')}
            error={scopeError === SCOPE_DIRECTORY}
            helperText={
              scopeError === SCOPE_DIRECTORY ? t('composer.authMode.directoriesError') : undefined
            }
          />
          <TextField
            size="small"
            label={t('composer.authMode.exclusions')}
            multiline
            minRows={2}
            value={draft.exclusions}
            onChange={event => update({ exclusions: event.target.value })}
            placeholder={t('composer.authMode.exclusionsPlaceholder')}
          />
        </Box>
      )}

      {mode === SCOPE_FILES && (
        <Stack spacing={1}>
          <TextField
            size="small"
            inputRef={fileScopesRef}
            label={t('composer.authMode.filesLabel')}
            multiline
            minRows={2}
            value={draft.fileScopes}
            onChange={event => update({ fileScopes: event.target.value })}
            placeholder={t('composer.authMode.filesPlaceholder')}
            error={scopeError === SCOPE_FILES}
            helperText={scopeError === SCOPE_FILES ? t('composer.authMode.filesError') : undefined}
          />
          <AuthorizedFilePicker
            workspaceId={draft.workspaceId}
            value={draft.fileScopes}
            onChange={next => update({ fileScopes: next })}
          />
        </Stack>
      )}
    </Box>
  );
}
