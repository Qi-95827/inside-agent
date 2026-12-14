import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * M1：全仓 5 类可观察行为不得再「新建」MOCK / 宿主机 legacy-deepseek，同时 4 处历史只读回看必须保留。
 *
 * <p>本守卫只看源码文本，不运行组件：任何重新引入 `value="mock"`、`modelMode: 'mock'`、
 * `'legacy-deepseek'` 或默认深链回退都会立即失败；历史展示分支则逐文件断言存在。
 */

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKBENCH_ROOT = path.resolve(THIS_DIR, '../..');
const SRC = path.join(WORKBENCH_ROOT, 'src');

function read(rel) {
  return fs.readFileSync(path.join(SRC, rel), 'utf8');
}

const FORBIDDEN_CREATION_PATTERNS = [
  /modelMode:\s*['"]mock['"]/,
  /modelMode:\s*['"]deepseek['"]/,
  /value="mock"/,
  /value="deepseek"/,
  /value="legacy-deepseek"/,
  /['"]legacy-deepseek['"]/
];

const FILES = [
  'api/modelConnections.js',
  'features/tasks/HomePage.jsx',
  'features/tasks/TaskComposer.jsx',
  'features/tasks/TaskIdeaDialog.jsx',
  'features/tasks/PlanCandidateDialog.jsx',
  'features/runs/RunIterationCard.jsx',
  'features/checkpoints/CheckpointTimeTravelPanel.jsx',
  'features/agents/AgentDraftDialog.jsx',
  'features/agents/ComponentDialog.jsx',
  'features/studio/LaunchDialog.tsx',
  'features/studio/StudioInspector.tsx',
  'features/evaluation/EvalRunDialog.jsx',
  'features/workflows/CostPricePanel.jsx'
];

describe('M1 模型策略静态守卫', () => {
  it('14 个入口文件不再包含新建 mock / legacy-deepseek 的选项或默认值', () => {
    const hits = [];
    for (const rel of FILES) {
      const source = read(rel);
      for (const pattern of FORBIDDEN_CREATION_PATTERNS) {
        if (pattern.test(source)) hits.push(`${rel} => ${String(pattern)}`);
      }
    }
    expect(
      hits,
      `禁止再新增 mock/legacy-deepseek 创建入口（历史只读展示请使用中性文案）：\n${hits.join('\n')}`
    ).toEqual([]);
  });

  it('4 处历史 MOCK 只读回看仍然保留', () => {
    expect(read('constants/labels.js')).toMatch(/MOCK|mock/);
    expect(read('features/runs/RunEvidencePanel.jsx')).toMatch(/mock|MOCK/);
    expect(read('features/evaluation/EvalCaseDetailDrawer.jsx')).toMatch(/mock|MOCK/);
    expect(read('features/tasks/PlanCandidateDialog.jsx')).toMatch(/MOCK|mock/);
  });

  it('CostPricePanel 不再默认 mock 价格模型', () => {
    const source = read('features/workflows/CostPricePanel.jsx');
    expect(source).not.toMatch(/model:\s*['"]mock['"]/);
    expect(source).toMatch(/model:\s*['"]{2}/);
  });

  it('A15：2.0 正式产品已彻底下线 0-Key 离线标本视图、列表入口与 /api/samples 客户端调用', () => {
    expect(fs.existsSync(path.join(SRC, 'api/samples.js'))).toBe(false);
    expect(fs.existsSync(path.join(SRC, 'api/samples.ts'))).toBe(false);
    expect(fs.existsSync(path.join(SRC, 'features/runs/SampleRunView.tsx'))).toBe(false);
    expect(fs.existsSync(path.join(SRC, 'features/tasks/TeachingPlaybooks.jsx'))).toBe(false);
    expect(read('features/runs/RunDetailPage.jsx')).toContain('LegacySampleRetiredView');
    expect(read('features/runs/RunHistoryPage.jsx')).not.toContain('/api/samples');
    expect(read('features/architecture/AgentKernelLifecycle.tsx')).not.toContain(
      'sample_84f_bubble_sort'
    );
  });
});
