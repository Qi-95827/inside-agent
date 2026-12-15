import type { ReaderActionSummary, ReaderActionDetail } from '../../api/reader';

/**
 * 判断工具动作属于「写/改」还是「读/查」语义，用于区分初学者提问标题，
 * 避免修改文件动作复用“读文件”文案。
 */
export function isWriteToolAction(action: ReaderActionSummary): boolean {
  const effect = String(action.args?.effect ?? '').toUpperCase();
  if (effect) return effect === 'WRITE';
  const toolName = String(action.args?.toolName ?? '');
  const lowerTool = toolName.toLowerCase();
  const titleKey = String(action.titleKey ?? '').toLowerCase();
  return (
    toolName.includes('写') ||
    toolName.includes('改') ||
    lowerTool.includes('write') ||
    lowerTool.includes('edit') ||
    lowerTool.includes('patch') ||
    lowerTool.includes('create') ||
    lowerTool.includes('delete') ||
    lowerTool.includes('replace') ||
    titleKey.includes('write') ||
    titleKey.includes('edit')
  );
}

/** 获取 1-based 模型调用轮次（优先后端 modelRound，兼容 0-based dispatchOrdinal）。 */
function resolveModelRound(action: ReaderActionSummary): number {
  const args = action.args ?? {};
  if (args.modelRound !== undefined && args.modelRound !== null) {
    const n = Number(args.modelRound);
    if (Number.isFinite(n) && n >= 1) return n;
  }
  if (args.dispatchOrdinal !== undefined && args.dispatchOrdinal !== null) {
    const ord = Number(args.dispatchOrdinal);
    if (Number.isFinite(ord) && ord >= 0) return ord + 1;
  }
  return 1;
}

/**
 * 解析单步初学者问题大标题（返回 i18n key）。
 */
export function resolveStepQuestionKey(
  action: ReaderActionSummary,
  detail?: ReaderActionDetail | null
): string {
  const oppKey = detail?.opportunities?.[0]?.questionKey;
  if (oppKey && !isWriteToolAction(action)) {
    return oppKey;
  }
  if (action.kind === 'TOOL_REQUEST') {
    return isWriteToolAction(action) ? 'lesson.q.writeRequest' : 'lesson.q.readRequest';
  }
  if (action.kind === 'TOOL_EXECUTION') {
    return isWriteToolAction(action) ? 'lesson.q.writeVersion' : 'lesson.q.readExecution';
  }
  if (action.kind === 'MODEL_CALL') {
    const round = resolveModelRound(action);
    return round > 1 || Boolean(action.args?.hasToolResultInput)
      ? 'lesson.q.modelRoundNext'
      : 'lesson.q.modelRoundFirst';
  }
  if (action.kind === 'HANDOFF') {
    return 'lesson.q.handoff';
  }
  if (action.kind === 'OUTCOME') {
    return 'lesson.q.outcome';
  }
  return 'lesson.q.nodeStage';
}

/**
 * 初学者直白人话标题（用于 ActionRail 等主阅读流）。
 */
export function humanActionTitle(
  action: ReaderActionSummary,
  t: (key: string, params?: Record<string, unknown>) => string
): string {
  const args = action.args ?? {};
  if (action.kind === 'NODE') {
    return String(args.label || args.nodeKey || t('reader.human.node'));
  }
  if (action.kind === 'HANDOFF') {
    return t('reader.human.handoff');
  }
  if (action.kind === 'MODEL_CALL') {
    const round = resolveModelRound(action);
    return t('reader.human.modelRound', { round });
  }
  if (action.kind === 'TOOL_REQUEST') {
    if (isWriteToolAction(action)) {
      return t('reader.human.writeRequest');
    }
    return args.effect === 'READ' ? t('reader.human.readRequest') : t('learn.request');
  }
  if (action.kind === 'TOOL_EXECUTION') {
    if (isWriteToolAction(action)) {
      return t('reader.human.writeExec');
    }
    return args.effect === 'READ'
      ? t('reader.human.readExec')
      : String(args.toolName || t('learn.tool'));
  }
  if (action.kind === 'OUTCOME') {
    return t('reader.human.outcome');
  }
  return action.kind;
}

/**
 * 动作状态人话副标题。
 */
export function humanActionSubtitle(
  action: ReaderActionSummary,
  t: (key: string, params?: Record<string, unknown>) => string
): string {
  const args = action.args ?? {};
  if (action.kind === 'TOOL_REQUEST') {
    return String(args.toolName || t('reader.human.subRequested'));
  }
  if (action.kind === 'TOOL_EXECUTION') {
    if (action.state === 'COMPLETED') return t('reader.human.subReturned');
    if (action.state === 'BLOCKED' || action.state === 'REJECTED') {
      return t('reader.human.subBlocked');
    }
    return action.state;
  }
  if (action.kind === 'MODEL_CALL') {
    return args.requestedToolCount
      ? t('learn.calls', { count: args.requestedToolCount })
      : args.hasTextResponse
        ? t('learn.reply')
        : t('reader.human.subModelSent');
  }
  if (action.kind === 'HANDOFF') {
    return t('reader.human.subHandoff');
  }
  if (action.kind === 'OUTCOME') {
    return action.state;
  }
  return action.state;
}

export interface ModuleDocMeta {
  isObserverOnly: boolean;
  sourceFile: string;
  sourceNoteKey: string;
}

export const MODULE_DOC_META: Record<string, ModuleDocMeta> = {
  'module.workflow_scheduler': {
    isObserverOnly: false,
    sourceFile: 'backend/src/main/java/dev/workbench/orchestration/WorkflowScheduler.java',
    sourceNoteKey: 'reader.sourceNote.scheduler'
  },
  'module.scheduler': {
    isObserverOnly: false,
    sourceFile: 'backend/src/main/java/dev/workbench/orchestration/WorkflowScheduler.java',
    sourceNoteKey: 'reader.sourceNote.scheduler'
  },
  'module.agent_assembly': {
    isObserverOnly: false,
    sourceFile:
      'backend/src/main/java/dev/workbench/framework/agent/assembly/AgentAssemblyPlanner.java',
    sourceNoteKey: 'reader.sourceNote.assembly'
  },
  'module.handoff': {
    isObserverOnly: false,
    sourceFile: 'backend/src/main/java/dev/workbench/orchestration/RunService.java',
    sourceNoteKey: 'reader.sourceNote.handoff'
  },
  'module.controlled_model': {
    isObserverOnly: false,
    sourceFile:
      'backend/src/main/java/dev/workbench/infrastructure/agentscope/ControlledModel.java',
    sourceNoteKey: 'reader.sourceNote.model'
  },
  'module.tool_gateway': {
    isObserverOnly: false,
    sourceFile: 'backend/src/main/java/dev/workbench/framework/tool/ToolGateway.java',
    sourceNoteKey: 'reader.sourceNote.gateway'
  },
  'module.context_assembly': {
    isObserverOnly: false,
    sourceFile: 'backend/src/main/java/dev/workbench/framework/context/ContextBreakdown.java',
    sourceNoteKey: 'reader.sourceNote.context'
  },
  'module.context_compaction': {
    isObserverOnly: false,
    sourceFile: 'backend/src/main/java/dev/workbench/control/MultiTierContextCompactor.java',
    sourceNoteKey: 'reader.sourceNote.compaction'
  },
  'module.memory_retrieval': {
    isObserverOnly: false,
    sourceFile: 'backend/src/main/java/dev/workbench/orchestration/MemorySingleResolution.java',
    sourceNoteKey: 'reader.sourceNote.memory'
  },
  'module.memory': {
    isObserverOnly: false,
    sourceFile: 'backend/src/main/java/dev/workbench/orchestration/MemorySingleResolution.java',
    sourceNoteKey: 'reader.sourceNote.memory'
  },
  'module.budget_recovery': {
    isObserverOnly: false,
    sourceFile: 'backend/src/main/java/dev/workbench/framework/control/RunControl.java',
    sourceNoteKey: 'reader.sourceNote.budget'
  },
  'module.budget': {
    isObserverOnly: false,
    sourceFile: 'backend/src/main/java/dev/workbench/framework/control/RunControl.java',
    sourceNoteKey: 'reader.sourceNote.budget'
  },
  'module.subagent_skills': {
    isObserverOnly: false,
    sourceFile: 'backend/src/main/java/dev/workbench/orchestration/ReadOnlySubagentRunner.java',
    sourceNoteKey: 'reader.sourceNote.subagent'
  },
  'module.extension': {
    isObserverOnly: false,
    sourceFile: 'backend/src/main/java/dev/workbench/orchestration/ReadOnlySubagentRunner.java',
    sourceNoteKey: 'reader.sourceNote.subagent'
  },
  'module.evidence_ledger': {
    isObserverOnly: true,
    sourceFile: 'backend/src/main/java/dev/workbench/store/EvidenceLedgerService.java',
    sourceNoteKey: 'reader.sourceNote.ledger'
  },
  'module.prefix_analyzer': {
    isObserverOnly: true,
    sourceFile: 'backend/src/main/java/dev/workbench/framework/context/PromptPrefixAnalyzer.java',
    sourceNoteKey: 'reader.sourceNote.prefix'
  }
};
