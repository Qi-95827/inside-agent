/**
 * L3 四元归因守卫：服务端新响应优先；旧响应只从 configDiff 派生已知变化维度。
 *
 * <p>多变量同时变化时绝不输出单因结论；比率类差值统一按百分点解释。
 */
export type EvalAttributionVerdict =
  | 'SINGLE_FACTOR_ATTRIBUTABLE'
  | 'CONFOUNDED_MULTI_FACTOR'
  | 'UNKNOWN_UNRECORDED'
  | 'NO_CONFIG_CHANGE';

export type EvalAttribution = {
  changedDimensions: string[];
  missingSnapshotDimensions: string[];
  verdict: EvalAttributionVerdict;
  confounded: boolean;
};

export const ATTRIBUTION_DIMENSION_LABELS: Record<string, string> = {
  model: 'model',
  promptAndSkills: 'promptAndSkills',
  toolAndHookPolicy: 'toolAndHookPolicy',
  contextAndMemory: 'contextAndMemory'
};

const FIELD_DIMENSIONS: Record<string, string> = {
  modelMode: 'model',
  modelConnectionId: 'model',
  judgeModelConnectionId: 'model',
  packIds: 'promptAndSkills',
  promptVersion: 'promptAndSkills',
  skillIds: 'promptAndSkills',
  promptSha256: 'promptAndSkills',
  enableMcp: 'toolAndHookPolicy',
  enableReflection: 'toolAndHookPolicy',
  toolPolicy: 'toolAndHookPolicy',
  hookPolicy: 'toolAndHookPolicy',
  enableCompaction: 'contextAndMemory',
  enableLongTermMemory: 'contextAndMemory'
};

const VERDICTS = new Set<EvalAttributionVerdict>([
  'SINGLE_FACTOR_ATTRIBUTABLE',
  'CONFOUNDED_MULTI_FACTOR',
  'UNKNOWN_UNRECORDED',
  'NO_CONFIG_CHANGE'
]);

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

/** 旧响应兼容：只能确认「至少两维同时变化」；单维或零差异都缺少快照完整性证据，保守降级为未知。 */
function fromConfigDiff(comparison: Record<string, unknown>): EvalAttribution {
  if (!Array.isArray(comparison.configDiff)) {
    return {
      changedDimensions: [],
      missingSnapshotDimensions: [],
      verdict: 'UNKNOWN_UNRECORDED',
      confounded: false
    };
  }
  const rows = comparison.configDiff;
  const changed = unique(
    rows
      .map(row => FIELD_DIMENSIONS[String((row as { field?: unknown })?.field ?? '')])
      .filter(Boolean)
  );
  const confounded = changed.length >= 2;
  return {
    changedDimensions: changed,
    missingSnapshotDimensions: [],
    verdict: confounded ? 'CONFOUNDED_MULTI_FACTOR' : 'UNKNOWN_UNRECORDED',
    confounded
  };
}

export function parseEvalAttribution(
  comparison: Record<string, unknown> | null | undefined
): EvalAttribution {
  if (!comparison) {
    return {
      changedDimensions: [],
      missingSnapshotDimensions: [],
      verdict: 'UNKNOWN_UNRECORDED',
      confounded: false
    };
  }
  const rawVerdict = comparison.attributionVerdict;
  if (typeof rawVerdict === 'string' && VERDICTS.has(rawVerdict as EvalAttributionVerdict)) {
    const changed = Array.isArray(comparison.changedDimensions)
      ? unique(comparison.changedDimensions.map(String))
      : [];
    const missing = Array.isArray(comparison.missingSnapshotDimensions)
      ? unique(comparison.missingSnapshotDimensions.map(String))
      : [];
    let verdict = rawVerdict as EvalAttributionVerdict;
    // 服务端旧版本/异常响应也不得在存在缺失维度时签发单因或零变化结论。
    if (
      missing.length > 0 &&
      (verdict === 'SINGLE_FACTOR_ATTRIBUTABLE' || verdict === 'NO_CONFIG_CHANGE')
    ) {
      verdict = 'UNKNOWN_UNRECORDED';
    }
    return {
      changedDimensions: changed,
      missingSnapshotDimensions: missing,
      verdict,
      confounded: verdict === 'CONFOUNDED_MULTI_FACTOR'
    };
  }
  return fromConfigDiff(comparison);
}

/** 只有服务端显式 unit=pp 的比率指标才按百分点渲染；其余保持原单位。 */
export function isPercentagePointMetric(row: { unit?: unknown } | null | undefined): boolean {
  return row?.unit === 'pp';
}

export function formatMetricDelta(
  row: { delta?: unknown; unit?: unknown } | null | undefined,
  locale = 'zh-CN'
): string {
  if (!row || row.delta == null || Number.isNaN(Number(row.delta))) return '—';
  const value = Number(row.delta);
  const sign = value > 0 ? '+' : '';
  if (isPercentagePointMetric(row)) {
    const pp = value * 100;
    return String(locale).toLowerCase().startsWith('en')
      ? `${sign}${pp.toFixed(1)} pp`
      : `${sign}${pp.toFixed(1)} 个百分点`;
  }
  return `${sign}${value.toFixed(4)}`;
}
