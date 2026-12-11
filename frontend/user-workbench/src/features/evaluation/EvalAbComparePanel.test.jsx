import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '../../i18n/I18nProvider';
import { ToastProvider } from '../../components/ToastProvider';
import EvalAbComparePanel from './EvalAbComparePanel';
import EvalRunsPanel from './EvalRunsPanel';

const { runs, row, setComparable, setAttribution } = vi.hoisted(() => {
  let comparable = true;
  let attribution = { configDiff: [], fullyAttributable: true, attributionWarnings: [] };
  return {
    runs: ['baseline', 'candidate'].map(id => ({
      id,
      status: 'COMPLETED',
      sourceKind: 'HUB',
      config: { datasetName: 'LongBench v2', datasetHash: 'same' },
      categories: ['CONTEXT_COMPACTION'],
      summary: {
        overall: { total: 1, passed: 1, passRate: 1, score: 100, totalCostUsd: 0.001 },
        categories: {
          CONTEXT_COMPACTION: { total: 1, passed: 1, passRate: 1, score: 100, passHatK: 1 }
        }
      }
    })),
    row: {
      key: 'q1',
      id: 'case-one',
      category: 'CONTEXT_COMPACTION',
      sampleId: 'q1',
      titleZh: '中文题目',
      titleEn: 'English question',
      baselineScore: 100,
      candidateScore: 100,
      passed: true,
      repeatIndex: 1,
      codeScore: 1,
      status: 'UNCHANGED'
    },
    setComparable: value => (value == null ? comparable : (comparable = value)),
    setAttribution: value => (value == null ? attribution : (attribution = value))
  };
});

const meta = {
  categories: [
    ['CODING_REFLECTION', 'Coding'],
    ['TOOL_MCP', 'Tool governance'],
    ['CONTEXT_COMPACTION', 'Compaction'],
    ['LONG_TERM_MEMORY', 'Memory'],
    ['PLANNING_MULTI_AGENT', 'Planning'],
    ['SAFETY_INJECTION', 'Safety']
  ].map(([code, labelEn]) => ({ code, labelEn, labelZh: code }))
};

vi.mock('../../hooks/useEvalLab', () => ({
  useEvalLabRuns: () => ({ data: runs }),
  useEvalLabRun: id => ({ data: { run: runs.find(run => run.id === id), cases: [row] } })
}));
vi.mock('./EvalRunDialog', () => ({ default: () => null }));
vi.mock('../../api/evalLab', () => ({
  evalLabApi: {
    compare: async () => ({
      comparable: setComparable(),
      baseline: runs[0],
      candidate: runs[1],
      categoryComparison: [
        {
          ...row,
          baselineSampleCount: 1,
          candidateSampleCount: 1,
          delta: 0
        }
      ],
      metricDeltas: setComparable()
        ? (setAttribution().metricDeltas ?? [
            { metric: 'avgActualInput', baseline: 115, candidate: 31, delta: -84 }
          ])
        : [],
      caseDiff: setComparable() ? [row] : [],
      ...setAttribution()
    })
  }
}));

function renderPanel(panel) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <I18nProvider initialLocale="en-US">
          <ToastProvider>{panel}</ToastProvider>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

async function openComparison() {
  renderPanel(<EvalAbComparePanel meta={meta} />);
  const selectors = screen.getAllByRole('combobox');
  await userEvent.click(selectors[0]);
  await userEvent.click(screen.getByRole('option', { name: /baseline/ }));
  await userEvent.click(selectors[1]);
  await userEvent.click(screen.getByRole('option', { name: /candidat/ }));
  await userEvent.click(screen.getByRole('button', { name: /compare/i }));
}

it('renders six radar axes and the case table on a public batch', async () => {
  renderPanel(<EvalRunsPanel meta={meta} />);
  // Canvas 雷达在 jsdom 中不初始化，角色容器与可访问摘要就是稳定契约。
  const radar = await screen.findByRole('img', { name: 'Six-domain capability radar' });
  expect(radar).toHaveAttribute('data-testid', 'eval-radar-chart');
  const summary = screen.getByRole('list', { name: 'Scores and sample counts by dimension' });
  expect(summary.querySelectorAll('li')).toHaveLength(6);
  expect(screen.getByText('English question')).toBeInTheDocument();
});

it('overlays both six-axis public batch series and displays real input token deltas', async () => {
  setComparable(true);
  await openComparison();
  const radar = await screen.findByRole('img', { name: 'Six-domain capability radar' });
  expect(radar).toHaveAttribute('data-testid', 'eval-radar-chart');
  expect(screen.getAllByTestId('eval-radar-series')).toHaveLength(2);
  const summary = screen.getByRole('list', { name: 'Scores and sample counts by dimension' });
  expect(summary.querySelectorAll('li')).toHaveLength(6);
  expect(screen.getByText('English question')).toBeInTheDocument();
  expect(screen.getByText('Mean provider-reported input tokens')).toBeInTheDocument();
});

it('keeps the radar visible and suppresses per-case deltas when public hashes differ', async () => {
  setComparable(false);
  setAttribution({ configDiff: [], fullyAttributable: true, attributionWarnings: [] });
  await openComparison();
  expect(await screen.findByRole('alert')).toHaveTextContent(/question sets/i);
  expect(
    await screen.findByRole('img', { name: 'Six-domain capability radar' })
  ).toBeInTheDocument();
  expect(screen.queryByText('English question')).not.toBeInTheDocument();
});

it('flags unapplied switches on the main comparison view as non-attributable', async () => {
  setComparable(true);
  setAttribution({
    fullyAttributable: false,
    attributionWarnings: [
      'enableReflection 请求值不同（false → true），但评测运行器未实际下推该开关（reflectionApplied=false），当前指标差值不可归因给此变量。'
    ],
    configDiff: [
      {
        field: 'enableReflection',
        baseline: false,
        candidate: true,
        baselineApplied: false,
        candidateApplied: false,
        attributable: false,
        note: 'enableReflection 请求值不同（false → true），但评测运行器未实际下推该开关（reflectionApplied=false），当前指标差值不可归因给此变量。'
      }
    ]
  });
  await openComparison();
  const warning = await screen.findByTestId('compare-attribution-warning');
  expect(warning).toHaveTextContent(/cannot be attributed|non-attributable/i);
  expect(warning).toHaveTextContent(/reflectionApplied=false/);
  const chip = screen.getByTestId('config-diff-enableReflection');
  expect(chip).toHaveAttribute('data-attributable', 'false');
  expect(chip).toHaveTextContent(/Not applied · non-attributable/);
});

it('marks insufficient evidence as non-attributable with coverage and a warning bar', async () => {
  setComparable(true);
  setAttribution({
    fullyAttributable: false,
    attributionWarnings: [
      'enableReflection 请求值不同，但缺少生效证据：基线覆盖 1/2 题、候选覆盖 1/2 题，当前指标差值不可归因给此变量。'
    ],
    configDiff: [
      {
        field: 'enableReflection',
        baseline: false,
        candidate: true,
        baselineApplied: true,
        candidateApplied: null,
        baselineAppliedCount: 1,
        baselineTotalCases: 2,
        candidateAppliedCount: 1,
        candidateTotalCases: 2,
        attributionStatus: 'INSUFFICIENT_EVIDENCE',
        attributable: false,
        note: 'enableReflection 缺少生效证据，覆盖 1/2 题。'
      }
    ]
  });
  await openComparison();
  const chip = screen.getByTestId('config-diff-enableReflection');
  expect(chip).toHaveAttribute('data-attributable', 'false');
  expect(chip).toHaveAttribute('data-attribution-status', 'INSUFFICIENT_EVIDENCE');
  expect(chip).toHaveTextContent(/Insufficient evidence/);
  expect(chip).toHaveTextContent(/coverage A 1\/2 \/ B 1\/2/);
  expect(screen.getByTestId('compare-attribution-warning')).toHaveTextContent(
    /insufficient-evidence/i
  );
});

const compactionCase = (overrides = {}) => ({
  ...row,
  baselineCompaction: { requested: false, applicable: true, effective: false, triggered: false },
  candidateCompaction: { requested: true, applicable: true, effective: true, triggered: true },
  baselineEvidence: 'KNOWN',
  candidateEvidence: 'KNOWN',
  executionDiff: 'CHANGED',
  countedInAttribution: true,
  ...overrides
});

it('renders per-case four-element compaction evidence and keeps UNKNOWN when evidence is missing', async () => {
  setComparable(true);
  setAttribution({
    fullyAttributable: false,
    attributionWarnings: [
      'enableCompaction 请求值不同（false → true），但缺少逐题压缩证据，当前指标差值不可归因给此变量。'
    ],
    configDiff: [
      {
        field: 'enableCompaction',
        baseline: false,
        candidate: true,
        baselineApplied: false,
        candidateApplied: null,
        baselineAppliedCount: 0,
        baselineTotalCases: 1,
        candidateAppliedCount: 0,
        candidateTotalCases: 1,
        attributionStatus: 'INSUFFICIENT_EVIDENCE',
        attributable: false,
        evidenceStatus: 'PARTIAL',
        baselineEvidencedCount: 1,
        candidateEvidencedCount: 0,
        note: 'enableCompaction 缺少逐题压缩证据，当前指标差值不可归因给此变量。'
      }
    ],
    caseDiff: [
      compactionCase({
        candidateCompaction: {
          requested: null,
          applicable: null,
          effective: null,
          triggered: null
        },
        candidateEvidence: 'UNKNOWN',
        executionDiff: 'UNKNOWN',
        countedInAttribution: false
      })
    ]
  });
  await openComparison();

  const baseline = await screen.findByTestId('case-compaction-q1-a');
  expect(baseline).toHaveTextContent('requested no · effective no · triggered no');
  expect(baseline).toHaveAttribute('data-evidence', 'KNOWN');
  const candidate = screen.getByTestId('case-compaction-q1-b');
  expect(candidate).toHaveTextContent(/UNKNOWN/);
  expect(candidate).toHaveAttribute('data-evidence', 'UNKNOWN');
  expect(screen.getByTestId('case-compaction-q1')).toHaveTextContent(/not counted in attribution/);
  expect(screen.getByTestId('config-diff-enableCompaction')).toHaveAttribute(
    'data-evidence-status',
    'PARTIAL'
  );
});

it('marks a per-case compaction pair as not applicable without inventing false evidence', async () => {
  setComparable(true);
  setAttribution({
    fullyAttributable: false,
    attributionWarnings: ['enableCompaction 请求值不同，但本批次类别不测量上下文压缩。'],
    configDiff: [
      {
        field: 'enableCompaction',
        baseline: false,
        candidate: true,
        baselineApplied: false,
        candidateApplied: false,
        baselineAppliedCount: 0,
        baselineTotalCases: 1,
        candidateAppliedCount: 0,
        candidateTotalCases: 1,
        attributionStatus: 'NOT_APPLICABLE',
        attributable: false,
        evidenceStatus: 'NOT_APPLICABLE',
        baselineEvidencedCount: 0,
        candidateEvidencedCount: 0,
        note: 'enableCompaction 请求值不同，但本批次类别不测量上下文压缩。'
      }
    ],
    caseDiff: [
      compactionCase({
        baselineCompaction: {
          requested: false,
          applicable: false,
          effective: false,
          triggered: null
        },
        candidateCompaction: {
          requested: true,
          applicable: false,
          effective: false,
          triggered: null
        },
        baselineEvidence: 'NOT_APPLICABLE',
        candidateEvidence: 'NOT_APPLICABLE',
        executionDiff: 'UNKNOWN',
        countedInAttribution: false
      })
    ]
  });
  await openComparison();

  const baseline = await screen.findByTestId('case-compaction-q1-a');
  expect(baseline).toHaveTextContent('not applicable');
  expect(baseline).toHaveAttribute('data-evidence', 'NOT_APPLICABLE');
  const candidate = screen.getByTestId('case-compaction-q1-b');
  expect(candidate).toHaveTextContent('not applicable');
  expect(screen.getByTestId('case-compaction-q1')).toHaveTextContent(/not counted in attribution/);
  expect(screen.getByTestId('config-diff-enableCompaction')).toHaveTextContent(
    /Not applicable · non-attributable/
  );
});

it('L3 confounded multi-factor changes never render a single-factor conclusion and ratios use pp', async () => {
  setComparable(true);
  setAttribution({
    attributionVerdict: 'CONFOUNDED_MULTI_FACTOR',
    changedDimensions: ['model', 'contextAndMemory'],
    missingSnapshotDimensions: [],
    fullyAttributable: false,
    attributionWarnings: [],
    configDiff: [
      { field: 'modelMode', baseline: 'mock', candidate: 'user', attributable: true },
      { field: 'enableCompaction', baseline: false, candidate: true, attributable: true }
    ],
    metricDeltas: [
      { metric: 'passRate', baseline: 0.5, candidate: 0.625, delta: 0.125, unit: 'pp' }
    ]
  });
  await openComparison();

  expect(await screen.findByTestId('compare-confounded')).toHaveTextContent(
    'Changed together · contributions not separated'
  );
  expect(screen.getByTestId('compare-confounded')).toHaveTextContent('model');
  expect(screen.getByTestId('compare-confounded')).toHaveTextContent('contextAndMemory');
  expect(screen.queryByText(/Single-factor attributable/i)).not.toBeInTheDocument();
  expect(screen.getByText('+12.5 pp')).toBeInTheDocument();
});
