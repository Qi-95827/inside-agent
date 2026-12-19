import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { setModuleLocale } from '../../i18n';
import { I18nProvider } from '../../i18n/I18nProvider';
import LessonStageCanvas from './LessonStageCanvas';
import {
  BUILTIN_DEMO_CONNECTION_ID,
  lessonsApi,
  type LessonPreviewResponse,
  type LessonTemplateView
} from '../../api/lessons';
import { modelConnectionsApi } from '../../api/modelConnections';

vi.mock('../../api/lessons', async () => {
  const actual = await vi.importActual<typeof import('../../api/lessons')>('../../api/lessons');
  return {
    BUILTIN_DEMO_CONNECTION_ID: actual.BUILTIN_DEMO_CONNECTION_ID,
    lessonsApi: {
      list: vi.fn(),
      preview: vi.fn(),
      launch: vi.fn(),
      getLaunch: vi.fn()
    }
  };
});

vi.mock('../../api/modelConnections', () => ({
  modelConnectionsApi: {
    list: vi.fn(),
    presets: vi.fn(),
    create: vi.fn(),
    test: vi.fn()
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
    defaultLimits: { maxRounds: 6, maxTools: 16, maxSeconds: 180, maxCostMicros: null },
    templateDigest: 'digest-shipping-1'
  }
];

const builtinPreviewFixture: LessonPreviewResponse = {
  previewToken: 'tok-builtin-1',
  expiresAt: '2026-12-31T23:59:59Z',
  templateDigest: 'digest-shipping-1',
  templateId: 'shipping-v1',
  templateVersion: '2026.02.v1',
  goal: '检查 shipping.js 并修复满 99 免邮边界条件',
  starterFile: templatesFixture[0].starterFile,
  readPaths: ['shipping.js'],
  writePaths: ['shipping.js'],
  writeEnabled: true,
  isolationSummary: '本机隔离 Git 小仓',
  connectionId: BUILTIN_DEMO_CONNECTION_ID,
  connectionDisplayName: '免 Key 演示',
  providerType: 'BUILTIN_DEMO_HARNESS',
  providerLabel: 'Deterministic Kernel',
  modelName: 'builtin-demo-v1',
  endpointCategory: 'BUILTIN_DEMO_HARNESS',
  stages: [{ id: 'exec', label: 'Agent 主循环', mode: 'single', note: '确定性演示' }],
  multiTurnPossible: true,
  outboundContentCategories: [],
  costRangeOrUnknown: {
    known: true,
    currency: 'USD',
    upperBoundMicros: 0,
    summary: '零费用（本机）'
  },
  limits: { maxRounds: 6, maxTools: 16, maxSeconds: 180, maxCostMicros: null },
  retentionPolicy: '本地留存'
};

describe('LessonStageCanvas 免 Key 真实内核一键体验入口', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    vi.clearAllMocks();
    vi.mocked(modelConnectionsApi.list).mockResolvedValue({ connections: [] });
    vi.mocked(modelConnectionsApi.presets).mockResolvedValue([]);
    vi.mocked(lessonsApi.list).mockResolvedValue(templatesFixture);
    vi.mocked(lessonsApi.preview).mockResolvedValue(builtinPreviewFixture);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('无用户连接时点击免 Key 体验触发真实 preview API、展示诚实徽章并隐藏测试按钮，且不被空连接 effect 重置', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <I18nProvider initialLocale="zh-CN">
          <MemoryRouter>
            <LessonStageCanvas recentRuns={[]} />
          </MemoryRouter>
        </I18nProvider>
      </QueryClientProvider>
    );

    // 初始进入 F01 连接引导态，云端表单与免 Key 按钮并存
    const demoBtn = await screen.findByTestId('lesson-try-builtin-demo');
    expect(screen.getByTestId('lesson-f01-connect')).toBeInTheDocument();
    expect(screen.getByText(/零外网请求、零费用/)).toBeInTheDocument();

    fireEvent.click(demoBtn);

    // 切换至 F02 预览态，调用 preview 并传递 BUILTIN_DEMO_CONNECTION_ID
    await waitFor(() =>
      expect(lessonsApi.preview).toHaveBeenCalledWith(
        expect.objectContaining({
          templateId: 'shipping-v1',
          connectionId: BUILTIN_DEMO_CONNECTION_ID
        }),
        expect.any(Object)
      )
    );
    expect(await screen.findByTestId('lesson-f02-preview')).toBeInTheDocument();
    expect(screen.getByTestId('lesson-builtin-demo-badge')).toHaveTextContent(
      '本机确定性教学演示 · 零外网调用'
    );
    expect(screen.queryByTestId('lesson-test-connection')).toBeNull();
    expect(screen.queryByTestId('lesson-f01-connect')).toBeNull();
  });
});
