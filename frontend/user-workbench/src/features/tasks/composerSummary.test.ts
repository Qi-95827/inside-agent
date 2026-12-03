import { describe, expect, it } from 'vitest';
import {
  ADVANCED_LIMIT_KEYS,
  DEFAULT_BUG_ID,
  SCOPE_DIRECTORY,
  SCOPE_FILES,
  SCOPE_WORKSPACE,
  countCustomizedAdvancedFields,
  scopePayload,
  summarizeWorkspaceScope,
  type ComposerDraftLike
} from './composerSummary';

/** 一份接近默认态草稿；各用例只覆盖自己关心的字段。 */
function draft(overrides: Partial<ComposerDraftLike> = {}): ComposerDraftLike {
  return {
    entryKind: 'CODE',
    workspaceId: 'ws-1',
    writeEnabled: true,
    authMode: SCOPE_WORKSPACE,
    directories: '',
    exclusions: '',
    fileScopes: '',
    workflowTemplate: null,
    scenario: 'normal',
    reviewPlan: true,
    maxCost: '',
    constraints: '',
    acceptance: '',
    bugId: DEFAULT_BUG_ID,
    roleBudgets: {},
    toolBudgets: {},
    nodeBudgets: {},
    rounds: '',
    tools: '',
    perTool: '',
    seconds: '',
    maxAgentRounds: '',
    maxAgentTools: '',
    tokenLimit: '',
    identicalLimit: '',
    ...overrides
  };
}

describe('composerSummary 授权载荷', () => {
  it('未选工作区时三项授权字段都为 null', () => {
    expect(scopePayload(draft({ workspaceId: '' }))).toEqual({
      fileScopes: null,
      directoryScopes: null,
      excludedPaths: null
    });
  });

  it('整个工作区固定发送 [.] 与空排除项', () => {
    expect(scopePayload(draft())).toEqual({
      fileScopes: [],
      directoryScopes: ['.'],
      excludedPaths: []
    });
  });

  it('目录模式发送目录与排除项，文件模式发送文件并清空目录', () => {
    expect(
      scopePayload(draft({ authMode: SCOPE_DIRECTORY, directories: 'a\nb', exclusions: 'c' }))
    ).toEqual({ fileScopes: [], directoryScopes: ['a', 'b'], excludedPaths: ['c'] });
    expect(scopePayload(draft({ authMode: SCOPE_FILES, fileScopes: 'x\ny' }))).toEqual({
      fileScopes: ['x', 'y'],
      directoryScopes: [],
      excludedPaths: []
    });
  });
});

describe('composerSummary 常显授权摘要', () => {
  it('写权限严格来自 workspaceId && writeEnabled，而不是入口类型', () => {
    expect(
      summarizeWorkspaceScope(draft({ entryKind: 'TEST', writeEnabled: true })).writeEnabled
    ).toBe(true);
    expect(
      summarizeWorkspaceScope(draft({ entryKind: 'CODE', writeEnabled: false })).writeEnabled
    ).toBe(false);
    // 没选工作区时，即使草稿里遗留了 writeEnabled，也不得显示为可写。
    expect(
      summarizeWorkspaceScope(draft({ workspaceId: '', writeEnabled: true })).writeEnabled
    ).toBe(false);
  });

  it('整个工作区模式给出工作区名与“整个工作区”', () => {
    const summary = summarizeWorkspaceScope(draft(), { branchName: 'agent/work-1' });
    expect(summary.hasWorkspace).toBe(true);
    expect(summary.workspaceName).toBe('agent/work-1');
    expect(summary.mode).toBe(SCOPE_WORKSPACE);
    expect(summary.scopeKey).toBe('composer.scopeSummary.workspace');
    expect(summary.writeModeKey).toBe('composer.scopeSummary.writeOn');
    expect(summary.pending).toBe(false);
  });

  it('目录模式统计有效目录与排除项，空目录标记待填写', () => {
    const filled = summarizeWorkspaceScope(
      draft({
        authMode: SCOPE_DIRECTORY,
        directories: 'backend/src\nfrontend/src',
        exclusions: 'tmp'
      })
    );
    expect(filled.directoryCount).toBe(2);
    expect(filled.exclusionCount).toBe(1);
    expect(filled.scopeKey).toBe('composer.scopeSummary.directoriesWithExclusions');
    expect(filled.scopeParams).toEqual({ count: 2, excluded: 1 });

    const noExclusions = summarizeWorkspaceScope(
      draft({ authMode: SCOPE_DIRECTORY, directories: 'backend/src' })
    );
    expect(noExclusions.scopeKey).toBe('composer.scopeSummary.directories');

    const empty = summarizeWorkspaceScope(draft({ authMode: SCOPE_DIRECTORY }));
    expect(empty.pending).toBe(true);
    expect(empty.scopeKey).toBe('composer.scopeSummary.directoriesPending');
    expect(empty.directoryCount).toBe(0);
  });

  it('文件模式统计有效文件，空清单标记待选择', () => {
    const filled = summarizeWorkspaceScope(
      draft({ authMode: SCOPE_FILES, fileScopes: 'a.js\nb.ts\nc.tsx' })
    );
    expect(filled.fileCount).toBe(3);
    expect(filled.scopeKey).toBe('composer.scopeSummary.files');
    expect(filled.scopeParams.count).toBe(3);

    const empty = summarizeWorkspaceScope(draft({ authMode: SCOPE_FILES }));
    expect(empty.pending).toBe(true);
    expect(empty.scopeKey).toBe('composer.scopeSummary.filesPending');
  });

  it('未知授权模式回退「整个工作区」，不产生空白摘要', () => {
    const summary = summarizeWorkspaceScope(draft({ authMode: 'SOMETHING_ELSE' }));
    expect(summary.mode).toBe(SCOPE_WORKSPACE);
    expect(summary.scopeKey).toBe('composer.scopeSummary.workspace');
  });

  it('未选工作区时给出明确的无工作区提示', () => {
    const summary = summarizeWorkspaceScope(draft({ workspaceId: '' }));
    expect(summary.hasWorkspace).toBe(false);
    expect(summary.scopeKey).toBe('composer.scopeSummary.noWorkspace');
    expect(summary.writeModeKey).toBe('composer.scopeSummary.writeOff');
  });
});

describe('composerSummary 高级已调整项计数', () => {
  it('默认草稿为 0 项', () => {
    expect(countCustomizedAdvancedFields(draft())).toBe(0);
  });

  it('每个非默认高级字段各计 1 项', () => {
    expect(countCustomizedAdvancedFields(draft({ workflowTemplate: 'bug-fix' }))).toBe(1);
    expect(countCustomizedAdvancedFields(draft({ scenario: 'fail' }))).toBe(1);
    expect(countCustomizedAdvancedFields(draft({ reviewPlan: false }))).toBe(1);
    expect(countCustomizedAdvancedFields(draft({ maxCost: '2' }))).toBe(1);
    expect(countCustomizedAdvancedFields(draft({ constraints: '不许改依赖' }))).toBe(1);
    expect(countCustomizedAdvancedFields(draft({ acceptance: '跑通测试' }))).toBe(1);
    expect(countCustomizedAdvancedFields(draft({ roleBudgets: { CODER: 2 } }))).toBe(1);
    expect(countCustomizedAdvancedFields(draft({ toolBudgets: { shell: 1 } }))).toBe(1);
    expect(countCustomizedAdvancedFields(draft({ nodeBudgets: { write: 1 } }))).toBe(1);
  });

  it('8 个数值限额逐个计数，空白与纯空格不算改动', () => {
    const allFilled = Object.fromEntries(
      ADVANCED_LIMIT_KEYS.map(key => [key, '1'])
    ) as Partial<ComposerDraftLike>;
    expect(countCustomizedAdvancedFields(draft(allFilled))).toBe(ADVANCED_LIMIT_KEYS.length);
    expect(countCustomizedAdvancedFields(draft({ rounds: '   ' }))).toBe(0);
  });

  it('Bug 编号只在 BUG 入口且偏离默认样例时计数', () => {
    expect(countCustomizedAdvancedFields(draft({ bugId: 'BUG-42' }))).toBe(0);
    expect(countCustomizedAdvancedFields(draft({ entryKind: 'BUG', bugId: 'BUG-42' }))).toBe(1);
    expect(countCustomizedAdvancedFields(draft({ entryKind: 'BUG', bugId: DEFAULT_BUG_ID }))).toBe(
      0
    );
  });

  it('累计计数与字段组合一致', () => {
    expect(
      countCustomizedAdvancedFields(
        draft({ workflowTemplate: 'dual-analysis', scenario: 'slow', rounds: '3', acceptance: 'x' })
      )
    ).toBe(4);
  });
});
