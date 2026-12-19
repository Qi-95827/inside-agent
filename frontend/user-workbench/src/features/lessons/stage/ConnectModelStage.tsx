import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Divider,
  MenuItem,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography
} from '@mui/material';
import { ArrowLeft, ArrowRight, Cpu, KeyRound, Sparkles } from 'lucide-react';
import { useI18n } from '../../../i18n/I18nProvider';
import { googleTokens } from '../../../theme/googleTheme';
import type { ProviderPreset } from './types';

interface ConnectModelStageProps {
  connectKind: 'cloud' | 'ollama';
  providerType: string;
  baseUrl: string;
  modelName: string;
  apiKey: string;
  displayName: string;
  cloudPresets: ProviderPreset[];
  hasConnections: boolean;
  saveBusy: boolean;
  saveError: string;
  onChangeKind: (nextKind: 'cloud' | 'ollama') => void;
  onChangeProvider: (nextType: string) => void;
  onChangeBaseUrl: (value: string) => void;
  onChangeModelName: (value: string) => void;
  onChangeApiKey: (value: string) => void;
  onChangeDisplayName: (value: string) => void;
  onBackToPreview: () => void;
  onNavigateDocs: () => void;
  onSaveConnection: () => void;
  onTryBuiltinDemo: () => void;
}

/** F01 连接引导舞台：云端 API Key / 本机 Ollama 表单 + 免 Key 确定性内核一键体验。 */
export function ConnectModelStage({
  connectKind,
  providerType,
  baseUrl,
  modelName,
  apiKey,
  displayName,
  cloudPresets,
  hasConnections,
  saveBusy,
  saveError,
  onChangeKind,
  onChangeProvider,
  onChangeBaseUrl,
  onChangeModelName,
  onChangeApiKey,
  onChangeDisplayName,
  onBackToPreview,
  onNavigateDocs,
  onSaveConnection,
  onTryBuiltinDemo
}: ConnectModelStageProps) {
  const { t } = useI18n();
  return (
    <Stack spacing={2.5} data-testid="lesson-f01-connect">
      <Box>
        <Typography component="h1" sx={{ fontSize: 22, fontWeight: 600, letterSpacing: '-0.01em' }}>
          {t('lesson.f01Title')}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          {t('lesson.f01Subtitle')}
        </Typography>
      </Box>

      <ToggleButtonGroup
        exclusive
        fullWidth
        size="small"
        value={connectKind}
        onChange={(_, val) => val && onChangeKind(val)}
        aria-label={t('lesson.connectKindAria')}
        sx={{
          bgcolor: 'var(--wb-surface-subtle)',
          p: 0.5,
          borderRadius: '10px',
          '& .MuiToggleButton-root': {
            flex: 1,
            border: 0,
            borderRadius: '8px',
            py: 0.75,
            fontSize: 13
          }
        }}
      >
        <ToggleButton value="cloud" data-testid="connect-tab-cloud">
          <KeyRound size={15} style={{ marginRight: 6 }} />
          {t('lesson.tabCloudKey')}
        </ToggleButton>
        <ToggleButton value="ollama" data-testid="connect-tab-ollama">
          <Cpu size={15} style={{ marginRight: 6 }} />
          {t('lesson.tabLocalOllama')}
        </ToggleButton>
      </ToggleButtonGroup>

      {saveError && <Alert severity="error">{saveError}</Alert>}

      <Stack spacing={1.5}>
        {connectKind === 'cloud' ? (
          <>
            <Box
              sx={{
                p: 2,
                borderRadius: '12px',
                border: `1px solid ${googleTokens.outline}`,
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', sm: '110px 1fr' },
                gap: 1.5,
                alignItems: 'center'
              }}
            >
              <Typography variant="body2" color="text.secondary">
                {t('lesson.fieldProvider')}
              </Typography>
              <TextField
                select
                size="small"
                value={providerType}
                onChange={e => onChangeProvider(e.target.value)}
                fullWidth
                slotProps={{ htmlInput: { 'data-testid': 'connect-provider-select' } }}
              >
                {cloudPresets.map(p => (
                  <MenuItem key={p.providerType} value={p.providerType}>
                    {p.label || p.providerType}
                  </MenuItem>
                ))}
              </TextField>
            </Box>

            <Box
              sx={{
                p: 2,
                borderRadius: '12px',
                bgcolor: 'var(--wb-surface-subtle)',
                border: `1px solid ${googleTokens.outline}`,
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', sm: '110px 1fr' },
                gap: 1.5,
                alignItems: 'center'
              }}
            >
              <Typography variant="body2" sx={{ color: 'var(--ia-accent-main)', fontWeight: 500 }}>
                API Key
              </Typography>
              <TextField
                size="small"
                type="password"
                value={apiKey}
                onChange={e => onChangeApiKey(e.target.value)}
                placeholder="sk-..."
                autoComplete="off"
                fullWidth
                helperText={t('lesson.apiKeyHelper')}
                slotProps={{ htmlInput: { 'data-testid': 'connect-api-key' } }}
              />
            </Box>
          </>
        ) : (
          <Box
            sx={{
              p: 2,
              borderRadius: '12px',
              bgcolor: 'var(--wb-surface-subtle)',
              border: `1px solid ${googleTokens.outline}`,
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: '110px 1fr' },
              gap: 1.5,
              alignItems: 'center'
            }}
          >
            <Typography variant="body2" sx={{ color: 'var(--ia-accent-main)', fontWeight: 500 }}>
              {t('lesson.ollamaEndpoint')}
            </Typography>
            <TextField
              size="small"
              value={baseUrl}
              onChange={e => onChangeBaseUrl(e.target.value)}
              placeholder="http://127.0.0.1:11434/v1"
              fullWidth
              helperText={t('lesson.ollamaHelper')}
              slotProps={{ htmlInput: { 'data-testid': 'connect-ollama-url' } }}
            />
          </Box>
        )}

        <Box
          sx={{
            p: 2,
            borderRadius: '12px',
            border: `1px solid ${googleTokens.outline}`,
            display: 'grid',
            gridTemplateColumns: { xs: '1fr', sm: '110px 1fr' },
            gap: 1.5,
            alignItems: 'center'
          }}
        >
          <Typography variant="body2" color="text.secondary">
            {t('lesson.fieldModel')}
          </Typography>
          <TextField
            size="small"
            value={modelName}
            onChange={e => onChangeModelName(e.target.value)}
            placeholder={connectKind === 'ollama' ? 'qwen2.5-coder:14b' : 'deepseek-chat'}
            fullWidth
            helperText={
              connectKind === 'ollama'
                ? t('lesson.ollamaModelHelper')
                : t('lesson.saveNoProbeHelper')
            }
            slotProps={{ htmlInput: { 'data-testid': 'connect-model-name' } }}
          />
        </Box>

        <Box
          sx={{
            p: 2,
            borderRadius: '12px',
            border: `1px solid ${googleTokens.outline}`,
            display: 'grid',
            gridTemplateColumns: { xs: '1fr', sm: '110px 1fr' },
            gap: 1.5,
            alignItems: 'center'
          }}
        >
          <Typography variant="body2" color="text.secondary">
            {t('lesson.fieldDisplayName')}
          </Typography>
          <TextField
            size="small"
            value={displayName}
            onChange={e => onChangeDisplayName(e.target.value)}
            placeholder={
              connectKind === 'ollama'
                ? t('lesson.ollamaDisplayNamePlaceholder')
                : t('lesson.displayNamePlaceholder')
            }
            fullWidth
            slotProps={{ htmlInput: { 'data-testid': 'connect-display-name' } }}
          />
        </Box>
      </Stack>

      <Divider />

      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={1.5}
        sx={{ alignItems: { xs: 'stretch', sm: 'center' }, justifyContent: 'space-between' }}
      >
        <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
          {hasConnections && (
            <Button
              size="small"
              variant="text"
              startIcon={<ArrowLeft size={15} />}
              onClick={onBackToPreview}
            >
              {t('lesson.backToPreview')}
            </Button>
          )}
          <Button
            size="small"
            variant="text"
            onClick={onNavigateDocs}
            sx={{ color: 'var(--ia-text-secondary)' }}
          >
            {t('lesson.learnPrinciplesFirst')}
          </Button>
        </Stack>

        <Button
          variant="contained"
          disabled={saveBusy}
          onClick={onSaveConnection}
          endIcon={
            saveBusy ? <CircularProgress size={14} color="inherit" /> : <ArrowRight size={16} />
          }
          data-testid="connect-save-and-preview"
          sx={{ borderRadius: '10px', px: 2.5, py: 1 }}
        >
          {t('lesson.saveAndPreview')}
        </Button>
      </Stack>

      {/* 次级一键免 Key 体验入口：仍走真实隔离小仓、CAS 与 2.2 教学对照 */}
      <Box
        sx={{
          p: 2,
          borderRadius: '12px',
          bgcolor: 'var(--wb-surface-subtle)',
          border: `1px solid ${googleTokens.outline}`,
          display: 'flex',
          flexDirection: { xs: 'column', sm: 'row' },
          alignItems: { xs: 'stretch', sm: 'center' },
          justifyContent: 'space-between',
          gap: 1.5
        }}
      >
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 13.5, fontWeight: 600 }}>
            {t('lesson.builtinDemoTitle')}
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.35 }}>
            {t('lesson.builtinDemoDesc')}
          </Typography>
        </Box>
        <Button
          variant="outlined"
          onClick={onTryBuiltinDemo}
          startIcon={<Sparkles size={15} />}
          data-testid="lesson-try-builtin-demo"
          sx={{ borderRadius: '10px', flexShrink: 0, whiteSpace: 'nowrap' }}
        >
          {t('lesson.builtinDemoBtn')}
        </Button>
      </Box>
    </Stack>
  );
}
