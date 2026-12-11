import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  MenuItem,
  Stack,
  TextField,
  Typography
} from '@mui/material';
import { modelConnectionsApi } from '../../api/modelConnections';
import { useI18n } from '../../i18n/I18nProvider';
import { isTop, pop, push } from '../../components/overlayStack';

/** 面板意图：`configure` 仅保存连接；`run` 额外提供「保存并运行」。 */
export type ModelConnectIntent = 'configure' | 'run';

/** 按钮动作：与打开意图解耦，`save_only` 在任何意图下都绝不触发运行。 */
type SaveAction = 'save_only' | 'save_and_run';

interface CreatedConnection {
  id: string;
  displayName?: string;
}

interface Props {
  open: boolean;
  intent: ModelConnectIntent;
  onClose: () => void;
  onSaved?: (connection: CreatedConnection) => void;
  onRun?: (connection: CreatedConnection) => void;
}

interface ProviderPreset {
  providerType: string;
  label?: string;
  defaultBaseUrl?: string;
  models?: string[];
}

const FALLBACK_PROVIDERS: ProviderPreset[] = [
  {
    providerType: 'OLLAMA',
    label: 'Ollama',
    defaultBaseUrl: 'http://127.0.0.1:11434/v1',
    models: []
  },
  { providerType: 'CUSTOM_OPENAI', label: 'OpenAI 兼容', defaultBaseUrl: '', models: [] }
];

/**
 * 内联模型连接面板（H2）。
 *
 * <p>安全与生命周期契约：
 * - 打开、切换服务商/选项卡、保存、取消都**不发起任何探测**；只有「手动测试连接」显式点击才发起一次；
 * - 手动测试显式标注计费或本地免费说明；
 * - `probeEpochRef` + `AbortController`：改字段/切服务商/关闭/重开都会作废在途探测，并立即解除测试按钮禁用态；
 * - `sessionEpochRef`：每次打开/关闭/卸载递增。保存发起前捕获会话号，迟到响应一律丢弃，
 *   绝不把 A 会话的创建结果写进已重开的 B 会话，也不触发父级回调；
 * - 按钮动作与打开意图严格分离：`save_only` 只保存，`save_and_run` 才携带 created 触发运行。
 */
export default function InlineModelConnectPopover({
  open,
  intent,
  onClose,
  onSaved,
  onRun
}: Props) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const presets = useQuery<ProviderPreset[]>({
    queryKey: ['model-connections', 'presets'],
    queryFn: modelConnectionsApi.presets,
    staleTime: 300_000,
    enabled: open
  });
  const providers: ProviderPreset[] = presets.data?.length ? presets.data : FALLBACK_PROVIDERS;
  const [providerType, setProviderType] = useState(providers[0]?.providerType ?? 'OLLAMA');
  const [baseUrl, setBaseUrl] = useState(providers[0]?.defaultBaseUrl ?? '');
  const [modelName, setModelName] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState('');
  const [testMessage, setTestMessage] = useState('');
  const probeEpochRef = useRef(0);
  const sessionEpochRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const paperRef = useRef<HTMLDivElement | null>(null);

  const provider =
    providers.find((item: ProviderPreset) => item.providerType === providerType) ?? providers[0];
  const local = providerType === 'OLLAMA';

  /**
   * 作废在途探测并立即解锁测试/保存按钮。
   *
   * <p>旧实现的迟到回调只清理 `testing` 的一半分支，导致作废后按钮永久禁用；这里同步复位两个状态，
   * 与 epoch 失配保护一起保证任何旧结果都不会回写。
   */
  const bumpProbe = () => {
    probeEpochRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setTesting(false);
    setTestMessage('');
    return probeEpochRef.current;
  };

  useEffect(() => {
    // 每次打开/关闭都换会话号：关闭后 A 会话的在途保存全部失配。
    sessionEpochRef.current += 1;
    if (!open) {
      bumpProbe();
      return;
    }
    // 打开即重置：不复用上一次的表单与迟到结果。
    bumpProbe();
    const first = providers[0];
    setProviderType(first?.providerType ?? 'OLLAMA');
    setBaseUrl(first?.defaultBaseUrl ?? '');
    setModelName(first?.models?.[0] ?? '');
    setDisplayName('');
    setApiKey('');
    setError('');
    setTestMessage('');
    setBusy(false);
    setTesting(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    push('inline-model-connect', trigger, paperRef);
    return () => pop('inline-model-connect');
  }, [open]);

  useEffect(
    () => () => {
      // 卸载也要作废两个代际号；这里不再调用 setState，避免卸载后写入。
      sessionEpochRef.current += 1;
      probeEpochRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
    },
    []
  );

  const switchProvider = (next: string) => {
    bumpProbe();
    const target = providers.find((item: ProviderPreset) => item.providerType === next);
    setProviderType(next);
    setBaseUrl(target?.defaultBaseUrl ?? '');
    setModelName(target?.models?.[0] ?? '');
    setApiKey('');
  };

  const test = async () => {
    const epoch = bumpProbe();
    setTesting(true);
    try {
      const result = await modelConnectionsApi.testDraft({
        connectionId: null,
        providerType,
        baseUrl,
        modelName,
        apiKey: apiKey.trim() ? apiKey.trim() : null
      });
      // 迟到结果一律丢弃：用户已经切 Tab、改字段或关闭面板。
      if (probeEpochRef.current !== epoch) return;
      setTestMessage(
        result.ok ? t('popover.testOk') : t('popover.testFailed', { message: result.message || '' })
      );
    } catch (failure) {
      if (probeEpochRef.current !== epoch) return;
      setTestMessage(t('popover.testFailed', { message: (failure as Error).message || '' }));
    } finally {
      if (probeEpochRef.current === epoch) setTesting(false);
    }
  };

  const save = async (action: SaveAction) => {
    setError('');
    if (!modelName.trim()) {
      setError(t('popover.modelName'));
      return;
    }
    const session = sessionEpochRef.current;
    setBusy(true);
    try {
      const created = await modelConnectionsApi.create({
        displayName: displayName.trim() || undefined,
        providerType,
        baseUrl: baseUrl.trim() || undefined,
        modelName: modelName.trim(),
        apiKey: apiKey.trim() ? apiKey.trim() : undefined,
        enabled: true,
        isDefault: true,
        currency: 'CNY'
      });
      if (sessionEpochRef.current !== session) return;
      await queryClient.invalidateQueries({ queryKey: ['model-connections'] });
      if (sessionEpochRef.current !== session) return;
      onSaved?.(created);
      // 动作优先：即便当前面板是 run 意图，用户点「仅保存连接」也绝不触发运行。
      if (action === 'save_and_run') onRun?.(created);
      else onClose();
    } catch (failure) {
      if (sessionEpochRef.current !== session) return;
      setError(t('popover.saveFailed', { message: (failure as Error).message || '' }));
    } finally {
      if (sessionEpochRef.current === session) setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={(_event, reason) => {
        // 命令面板在栈顶时，下层浮层不得响应 Esc 被连带关闭。
        if (reason === 'escapeKeyDown' && !isTop('inline-model-connect')) return;
        onClose();
      }}
      fullWidth
      maxWidth="sm"
      slotProps={{ paper: { ref: paperRef } }}
      data-testid="inline-model-connect"
    >
      <DialogTitle>
        {intent === 'run' ? t('popover.titleRun') : t('popover.titleConfigure')}
      </DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t('popover.description')}
        </Typography>
        <Stack spacing={1.75}>
          <TextField
            select
            size="small"
            label={t('popover.provider')}
            value={providerType}
            onChange={event => switchProvider(event.target.value)}
            fullWidth
          >
            {providers.map((item: ProviderPreset) => (
              <MenuItem key={item.providerType} value={item.providerType}>
                {item.label || item.providerType}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            size="small"
            label={t('popover.displayName')}
            value={displayName}
            onChange={event => {
              bumpProbe();
              setDisplayName(event.target.value);
            }}
            fullWidth
          />
          <TextField
            size="small"
            label={t('popover.baseUrl')}
            value={baseUrl}
            onChange={event => {
              bumpProbe();
              setBaseUrl(event.target.value);
            }}
            fullWidth
            placeholder={provider?.defaultBaseUrl ?? ''}
          />
          <TextField
            size="small"
            label={t('popover.modelName')}
            value={modelName}
            onChange={event => {
              bumpProbe();
              setModelName(event.target.value);
            }}
            fullWidth
            required
          />
          <TextField
            size="small"
            label={t('popover.apiKey')}
            type="password"
            value={apiKey}
            onChange={event => {
              bumpProbe();
              setApiKey(event.target.value);
            }}
            fullWidth
            helperText={local ? t('popover.ollamaHint') : t('popover.apiKeyHint')}
          />
          {error && <Alert severity="error">{error}</Alert>}
          <Divider />
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Button size="small" variant="outlined" onClick={test} disabled={testing || busy}>
              {testing ? t('popover.testing') : t('popover.testConnection')}
            </Button>
            <Typography variant="caption" color="text.secondary">
              {local ? t('popover.testLocalFree') : t('popover.testBilling')}
            </Typography>
          </Stack>
          {testMessage && (
            <Typography variant="caption" sx={{ color: 'var(--ia-accent-main)' }}>
              {testMessage}
            </Typography>
          )}
          <Typography variant="caption" color="text.secondary">
            {t('popover.planningNotice')}
          </Typography>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          {t('popover.close')}
        </Button>
        <Box sx={{ flex: 1 }} />
        <Button variant="outlined" onClick={() => save('save_only')} disabled={busy || testing}>
          {t('popover.saveOnly')}
        </Button>
        {intent === 'run' && (
          <Button
            variant="contained"
            onClick={() => save('save_and_run')}
            disabled={busy || testing}
          >
            {t('popover.saveAndRun')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
