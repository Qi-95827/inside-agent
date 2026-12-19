import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { setModuleLocale } from '../../i18n';
import { I18nProvider } from '../../i18n/I18nProvider';
import { ToastProvider } from '../../components/ToastProvider';
import LessonLaunchDialog from './LessonLaunchDialog';
import {
  lessonsApi,
  type LessonLaunchView,
  type LessonPreviewResponse,
  type LessonTemplateView
} from '../../api/lessons';
import { modelConnectionsApi } from '../../api/modelConnections';

vi.mock('../../api/lessons', () => ({
  BUILTIN_DEMO_CONNECTION_ID: 'builtin-demo-harness',
  lessonsApi: {
    list: vi.fn(),
    preview: vi.fn(),
    launch: vi.fn(),
    getLaunch: vi.fn()
  }
}));

vi.mock('../../api/modelConnections', () => ({
  modelConnectionsApi: {
    presets: vi.fn(),
    list: vi.fn(),
    create: vi.fn(),
    test: vi.fn(),
    testDraft: vi.fn()
  }
}));

const templatesFixture: LessonTemplateView[] = [
  {
    templateId: 'shipping-v1',
    version: '2026.02.v1',
    title: '首课：修复运费免邮边界',
    summary: '修复 shipping.js 边界条件并理解单步因果。',
    goal: '检查 shipping.js 并修复满 99 免邮边界条件',
    starterFile: {
      path: 'shipping.js',
      content: 'export function calcShipping(amount) {\n  return amount > 99 ? 0 : 12;\n}',
      sha256: 'abc123'
    },
    writeEnabled: true,
    readPaths: ['shipping.js'],
    writePaths: ['shipping.js'],
    roleScopes: { EXECUTOR: ['shipping.js'] },
    defaultLimits: { maxRounds: 6, maxTools: 16, maxSeconds: 180, maxCostMicros: 500000 },
    templateDigest: 'digest-shipping-1'
  },
  {
    templateId: 'activities-v1',
    version: '2026.02.v1',
    title: '迁移任务：只读审计活动配置',
    summary: '在零提示与只读隔离下迁移分析。',
    goal: '只读审计 activities.json 优惠叠加冲突',
    starterFile: {
      path: 'activities.json',
      content: '{"activities":[{"id":"a1","stackable":true}]}',
      sha256: 'def456'
    },
    writeEnabled: false,
    readPaths: ['activities.json'],
    writePaths: [],
    roleScopes: { EXECUTOR: ['activities.json'] },
    defaultLimits: { maxRounds: 4, maxTools: 8, maxSeconds: 120, maxCostMicros: 300000 },
    templateDigest: 'digest-activities-1'
  }
];

function makePreview(
  templateId: string,
  connectionId: string,
  maxRounds: number,
  endpointCategory: 'CLOUD_BYOK' | 'LOCAL_OLLAMA' = 'CLOUD_BYOK'
): LessonPreviewResponse {
  const tpl = templatesFixture.find(t => t.templateId === templateId) ?? templatesFixture[0];
  return {
    previewToken: `tok-${templateId}-${connectionId}-${maxRounds}`,
    expiresAt: '2026-12-31T23:59:59Z',
    templateDigest: tpl.templateDigest,
    templateId: tpl.templateId,
    templateVersion: tpl.version,
    goal: tpl.goal,
    starterFile: tpl.starterFile,
    readPaths: tpl.readPaths,
    writePaths: tpl.writePaths,
    writeEnabled: tpl.writeEnabled,
    isolationSummary: tpl.writeEnabled ? '仅可写 shipping.js' : '只读目录隔离',
    connectionId,
    connectionDisplayName: endpointCategory === 'LOCAL_OLLAMA' ? 'Ollama 本地' : 'OpenAI 测试密钥',
    providerType: endpointCategory === 'LOCAL_OLLAMA' ? 'OLLAMA' : 'OPENAI',
    providerLabel: endpointCategory === 'LOCAL_OLLAMA' ? 'Ollama' : 'OpenAI',
    modelName: endpointCategory === 'LOCAL_OLLAMA' ? 'qwen2.5-coder' : 'gpt-4o-mini',
    endpointCategory,
    stages: [{ id: 'exec', label: 'Agent 主循环', mode: 'single', note: '按真实运行产生' }],
    multiTurnPossible: true,
    outboundContentCategories: ['lesson_goal', 'starter_file'],
    costRangeOrUnknown: {
      known: endpointCategory === 'CLOUD_BYOK',
      currency: endpointCategory === 'CLOUD_BYOK' ? 'USD' : null,
      upperBoundMicros: endpointCategory === 'CLOUD_BYOK' ? 2000 : null,
      summary: endpointCategory === 'CLOUD_BYOK' ? '预估上限 $0.0020' : '本机本地算力（$0）'
    },
    limits: {
      ...tpl.defaultLimits,
      maxRounds
    },
    retentionPolicy: '证据默认本地留存'
  };
}

function renderDialog(initialTemplateId = 'shipping-v1') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  const onClose = vi.fn();
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <I18nProvider initialLocale="zh-CN">
          <MemoryRouter initialEntries={['/']}>
            <Routes>
              <Route
                path="/"
                element={
                  <LessonLaunchDialog
                    open
                    initialTemplateId={initialTemplateId}
                    onClose={onClose}
                  />
                }
              />
              <Route
                path="/runs/:runId"
                element={<div data-testid="run-route-reached">run page</div>}
              />
            </Routes>
          </MemoryRouter>
        </I18nProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
  return { onClose, queryClient, ...utils };
}

describe('LessonLaunchDialog 真实启动与只读预览闭环', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    vi.clearAllMocks();
    vi.mocked(lessonsApi.list).mockResolvedValue(templatesFixture);
    vi.mocked(modelConnectionsApi.presets).mockResolvedValue([
      {
        providerType: 'OLLAMA',
        label: 'Ollama',
        requiresApiKey: false,
        defaultBaseUrl: 'http://127.0.0.1:11434/v1',
        models: ['qwen2.5-coder']
      },
      {
        providerType: 'OPENAI',
        label: 'OpenAI',
        requiresApiKey: true,
        defaultBaseUrl: 'https://api.openai.com/v1',
        models: ['gpt-4o-mini']
      }
    ]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('无连接时引导内联配置，保存绝不自动探测并可手动测试后收窄上限', async () => {
    const connectionsState = {
      connections: [] as Array<Record<string, unknown>>
    };
    vi.mocked(modelConnectionsApi.list).mockImplementation(async () => ({
      connections: connectionsState.connections
    }));
    vi.mocked(modelConnectionsApi.create).mockImplementation(async payload => {
      const created = {
        id: 'conn-1',
        displayName: 'OpenAI 测试密钥',
        providerType: payload.providerType,
        providerLabel: 'OpenAI',
        modelName: payload.modelName,
        enabled: true,
        isDefault: true
      };
      connectionsState.connections = [created];
      return created;
    });
    vi.mocked(lessonsApi.preview).mockImplementation(async req =>
      makePreview(req.templateId, req.connectionId, req.maxRounds ?? 6)
    );
    vi.mocked(modelConnectionsApi.test).mockResolvedValue({
      ok: true,
      message: 'Latency 120ms',
      latencyMs: 120
    });

    renderDialog('shipping-v1');

    const configBtn = await screen.findByTestId('lesson-manage-connections-btn');
    expect(screen.getByTestId('lesson-no-connection-alert')).toBeInTheDocument();
    expect(screen.getByTestId('lesson-confirm-launch-btn')).toBeDisabled();
    fireEvent.click(configBtn);

    const popover = await screen.findByTestId('inline-model-connect');
    const modelInput = within(popover).getByRole('textbox', { name: /模型/i });
    fireEvent.change(modelInput, { target: { value: 'gpt-4o-mini' } });
    const saveOnlyBtn = within(popover).getByRole('button', { name: /仅保存连接|保存/i });
    fireEvent.click(saveOnlyBtn);

    await waitFor(() => expect(modelConnectionsApi.create).toHaveBeenCalledTimes(1));
    expect(modelConnectionsApi.test).not.toHaveBeenCalled();
    expect(modelConnectionsApi.testDraft).not.toHaveBeenCalled();

    const previewCard = await screen.findByTestId('lesson-preview-card');
    expect(previewCard).toHaveTextContent(/shipping\.js/);
    expect(screen.getByTestId('lesson-confirm-launch-btn')).not.toBeDisabled();

    // 显式点击测试连接才探测
    const manualTestBtn = await screen.findByRole('button', { name: /手动测试当前连接/ });
    fireEvent.click(manualTestBtn);
    await waitFor(() => expect(modelConnectionsApi.test).toHaveBeenCalledWith('conn-1'));
    expect(await screen.findByText('Latency 120ms')).toBeInTheDocument();

    // 收窄 maxRounds 再次调用只读预览
    const roundsInput = within(previewCard).getByRole('spinbutton');
    fireEvent.change(roundsInput, { target: { value: '3' } });
    await waitFor(() =>
      expect(lessonsApi.preview).toHaveBeenLastCalledWith(
        expect.objectContaining({
          templateId: 'shipping-v1',
          connectionId: 'conn-1',
          maxRounds: 3
        }),
        expect.any(Object)
      )
    );
  });

  it('切模板防旧预览竞态；确认启动携带单个 Idempotency-Key 防双击并轮询跳转', async () => {
    vi.mocked(modelConnectionsApi.list).mockResolvedValue({
      connections: [
        {
          id: 'conn-local',
          displayName: 'Ollama 本地',
          providerType: 'OLLAMA',
          providerLabel: 'Ollama',
          modelName: 'qwen2.5-coder',
          enabled: true,
          isDefault: true
        }
      ]
    });

    let resolveShipping!: (val: LessonPreviewResponse) => void;
    vi.mocked(lessonsApi.preview).mockImplementation(req => {
      if (req.templateId === 'shipping-v1') {
        return new Promise<LessonPreviewResponse>(resolve => {
          resolveShipping = resolve;
        });
      }
      return Promise.resolve(makePreview('activities-v1', req.connectionId, 4, 'LOCAL_OLLAMA'));
    });

    vi.mocked(lessonsApi.launch).mockResolvedValue({
      launchId: 'launch-99',
      templateId: 'activities-v1',
      status: 'TASK_CREATED',
      runId: null,
      workspaceId: null,
      version: 1,
      failureCode: null,
      allowedActions: [],
      createdAt: '2026-12-13T00:00:00Z',
      updatedAt: '2026-12-13T00:00:00Z'
    } as LessonLaunchView);
    vi.mocked(lessonsApi.getLaunch).mockResolvedValue({
      launchId: 'launch-99',
      templateId: 'activities-v1',
      status: 'RUN_BOUND',
      runId: 'run-activities-99',
      workspaceId: 'ws-99',
      version: 2,
      failureCode: null,
      allowedActions: [],
      createdAt: '2026-12-13T00:00:00Z',
      updatedAt: '2026-12-13T00:00:01Z'
    } as LessonLaunchView);

    renderDialog('shipping-v1');

    // 先等待 shipping-v1 预览请求发出（尚未返回），再立即切换到 activities-v1
    await waitFor(() =>
      expect(lessonsApi.preview).toHaveBeenCalledWith(
        expect.objectContaining({ templateId: 'shipping-v1' }),
        expect.any(Object)
      )
    );
    const activitiesBtn = await screen.findByRole('button', { name: /迁移练习.*activities\.json/ });
    fireEvent.click(activitiesBtn);

    const previewCard = await screen.findByTestId('lesson-preview-card');
    expect(previewCard).toHaveTextContent(/activities\.json/);

    // 迟到的 shipping-v1 响应到达，绝不能覆盖当前 activities-v1 预览
    resolveShipping(makePreview('shipping-v1', 'conn-local', 6, 'LOCAL_OLLAMA'));
    await waitFor(() => {
      expect(screen.getByTestId('lesson-preview-card')).toHaveTextContent(/activities\.json/);
      expect(screen.queryByText(/calcShipping/)).not.toBeInTheDocument();
    });

    // 连点确认启动，在途只发一次 launch 且带相同 Idempotency-Key
    const confirmBtn = screen.getByTestId('lesson-confirm-launch-btn');
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);

    await waitFor(() => expect(lessonsApi.launch).toHaveBeenCalledTimes(1));
    const [tokenArg, keyArg] = vi.mocked(lessonsApi.launch).mock.calls[0];
    expect(tokenArg).toContain('activities-v1');
    expect(keyArg).toMatch(/^lesson-/);

    await waitFor(() => expect(screen.getByTestId('run-route-reached')).toBeInTheDocument());
  });
});
