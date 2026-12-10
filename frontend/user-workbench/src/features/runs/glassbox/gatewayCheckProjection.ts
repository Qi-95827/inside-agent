/**
 * M2 诚实 8 门投影：把后端 gatewayChecks 拆成「前置系统守卫」与「规范 8 门 + 独立 H1」。
 *
 * <p>严禁语义嫁接：旧记录缺 WRITE_BYTE_LIMIT 不得借用 BUDGET_AND_LOOP；缺 CAS_VERSION_GUARD
 * 不得借用 CANCEL_STATE；非工作区文件写入（MCP/PRIVATE_HTTP）即便 effect=WRITE/status=SUCCESS，
 * 07/08 也只能显示不适用。所有缺失/不适用态都由本模块显式产出，绝不猜测通过。
 */
export type RawGatewayCheck = {
  gate: string;
  label?: string;
  status: string;
  detail?: string;
  durationMs?: number | null;
  evidence?: Record<string, unknown> | null;
};

export type ProjectionContext = {
  toolKind?: string | null;
  effect?: string | null;
  resultStatus?: string | null;
};

export type ProjectedCheck = {
  gate: string;
  label: string;
  status: string;
  detail: string;
  evidence: Record<string, unknown> | null;
  number?: string;
  synthesized: boolean;
};

export type GateGroup = {
  number: string;
  title: string;
  checks: ProjectedCheck[];
  hook?: boolean;
};

export type GatewayProjection = {
  preGuards: ProjectedCheck[];
  gates: GateGroup[];
  pipeline: ProjectedCheck[];
  hook: ProjectedCheck | null;
  legacyOrder: boolean;
  rawCount: number;
};

const WORKSPACE_WRITE = 'WORKSPACE_WRITE';

const GATE_DEFINITIONS: { number: string; title: string; gates: string[]; hook?: boolean }[] = [
  {
    number: '01',
    title: '角色能力校验',
    gates: ['OWNERSHIP_AND_SCOPE', 'TOOL_REGISTRY_GRANT']
  },
  { number: '02', title: '路径沙箱边界', gates: ['PATH_WHITELIST'] },
  { number: 'H1', title: '声明式安全 Hook', gates: ['DECLARATIVE_SECURITY_HOOK'], hook: true },
  { number: '03', title: '写集与接口契约', gates: ['ARGUMENT_SCHEMA'] },
  { number: '04', title: '单次写入限额', gates: ['WRITE_BYTE_LIMIT'] },
  { number: '05', title: 'CAS 乐观锁防重', gates: ['CAS_VERSION_GUARD'] },
  { number: '06', title: '人工动态审批', gates: ['RISK_ASSESSMENT', 'DYNAMIC_APPROVAL'] },
  { number: '07', title: '原子落盘写入', gates: ['ATOMIC_WRITE_COMMIT'] },
  { number: '08', title: '落盘后校验', gates: ['POST_WRITE_VERIFY'] }
];

const PRE_GUARDS = ['BUDGET_AND_LOOP', 'CANCEL_STATE'];

function evidenceOf(raw?: RawGatewayCheck): Record<string, unknown> | null {
  return raw?.evidence && typeof raw.evidence === 'object' ? raw.evidence : null;
}

function statusText(check: RawGatewayCheck): string {
  return String(check?.status || '').toUpperCase();
}

/**
 * 同一门号可能因执行期追加而出现多条（例如改参复验 PASS + 执行期 CAS 拒绝 DENY）。
 * 有 DENY 必取最后一条 DENY，否则取最后一条；绝不再用 find() 错选旧 PASS。
 */
function selectRaw(rawChecks: RawGatewayCheck[], gate: string): RawGatewayCheck | undefined {
  const matches = rawChecks.filter(item => item?.gate === gate);
  if (matches.length === 0) return undefined;
  const denied = matches.filter(item => statusText(item) === 'DENY');
  return denied.length > 0 ? denied[denied.length - 1] : matches[matches.length - 1];
}

function detailOf(check: RawGatewayCheck): string {
  return String(check?.detail || '');
}

function canBeNonFileWrite(context: ProjectionContext): boolean {
  const kind = String(context.toolKind || '').toUpperCase();
  return Boolean(kind) && kind !== WORKSPACE_WRITE;
}

function projectMissing(
  gate: string,
  label: string,
  number: string,
  context: ProjectionContext,
  rawChecks: RawGatewayCheck[]
): ProjectedCheck {
  const nonFileWrite = canBeNonFileWrite(context);
  const succeeded = String(context.resultStatus || '').toUpperCase() === 'SUCCEEDED';
  if ((gate === 'ATOMIC_WRITE_COMMIT' || gate === 'POST_WRITE_VERIFY') && nonFileWrite) {
    return {
      gate,
      label,
      status: 'NOT_APPLICABLE',
      detail: '不适用（非工作区文件写入）',
      evidence: { reason: 'NON_WORKSPACE_WRITE' },
      number,
      synthesized: true
    };
  }
  if (
    gate === 'ATOMIC_WRITE_COMMIT' &&
    String(context.toolKind || '').toUpperCase() === WORKSPACE_WRITE &&
    succeeded
  ) {
    return {
      gate,
      label,
      status: 'RECORDED_SUCCESS_ONLY',
      detail: '已记录调用成功（历史未单独记录原子落盘证据）',
      evidence: null,
      number,
      synthesized: true
    };
  }
  if (gate === 'DECLARATIVE_SECURITY_HOOK') {
    return {
      gate,
      label,
      status: 'NOT_RECORDED',
      detail: '未记录（历史引擎未接入）',
      evidence: null,
      number,
      synthesized: true
    };
  }
  // 05 只在历史冲突记录 VERSION_GUARD=DENY 时借用冲突态；其余缺失一律未记录。
  if (gate === 'CAS_VERSION_GUARD') {
    const legacy = rawChecks.find(item => item.gate === 'VERSION_GUARD');
    if (legacy && statusText(legacy) === 'DENY') {
      return {
        gate,
        label,
        status: 'DENY',
        detail: detailOf(legacy) || '目标文件版本已变化，拒绝覆盖写入',
        evidence: { expectedVersion: null, actualVersion: 'changed' },
        number,
        synthesized: true
      };
    }
  }
  return {
    gate,
    label,
    status: 'NOT_RECORDED',
    detail: '未记录',
    evidence: null,
    number,
    synthesized: true
  };
}

function projectRaw(raw: RawGatewayCheck, number: string, legacyOrder: boolean): ProjectedCheck {
  let status = statusText(raw);
  let detail = detailOf(raw);
  const evidence = evidenceOf(raw);
  if (raw.gate === 'PATH_WHITELIST' && status === 'SKIP') {
    const reason = evidence?.skipReason;
    if (reason === 'NO_PATH_PARAM' || detail.includes('没有工作区路径参数')) {
      status = 'NOT_APPLICABLE';
      detail = '不适用（无路径参数）';
    } else {
      status = 'SKIP_UPSTREAM';
      detail = '未进入（前置校验失败）';
    }
  }
  if (raw.gate === 'ARGUMENT_SCHEMA' && legacyOrder && status !== 'SKIP') {
    detail = `${detail}（旧版门序：曾先于路径校验执行）`;
  }
  if (raw.gate === 'DECLARATIVE_SECURITY_HOOK' && status === 'NOT_ENABLED') {
    detail = detail || '未启用';
  }
  return {
    gate: raw.gate,
    label: raw.label || raw.gate,
    status,
    detail,
    evidence,
    number,
    synthesized: false
  };
}

export function gatewayCheckProjection(
  checks: RawGatewayCheck[] = [],
  context: ProjectionContext = {}
): GatewayProjection {
  const rawChecks = Array.isArray(checks) ? checks : [];
  const pathIndex = rawChecks.findIndex(item => item.gate === 'PATH_WHITELIST');
  const schemaIndex = rawChecks.findIndex(item => item.gate === 'ARGUMENT_SCHEMA');
  const legacyOrder = pathIndex >= 0 && schemaIndex >= 0 && schemaIndex < pathIndex;

  const preGuards = PRE_GUARDS.map(gate => {
    const raw = selectRaw(rawChecks, gate);
    return raw
      ? projectRaw(raw, '', false)
      : {
          gate,
          label: gate,
          status: 'NOT_RECORDED',
          detail: '未记录',
          evidence: null,
          synthesized: true
        };
  });

  const gates = GATE_DEFINITIONS.map(definition => {
    const projected = definition.gates.map(gate => {
      const raw = selectRaw(rawChecks, gate);
      if (raw) return projectRaw(raw, definition.number, legacyOrder);
      return projectMissing(gate, gate, definition.number, context, rawChecks);
    });
    return {
      number: definition.number,
      title: definition.title,
      checks: projected,
      hook: Boolean(definition.hook)
    };
  });

  // 06 若存在改参复验门，追加在审批门之后，仍归属 06。
  const edited = selectRaw(rawChecks, 'EDITED_ARGS_REVALIDATION');
  if (edited) {
    const riskGroup = gates.find(group => group.number === '06');
    riskGroup?.checks.push(projectRaw(edited, '06', false));
  }

  const hook = gates.find(group => group.number === 'H1')?.checks[0] || null;
  const pipeline = gates.flatMap(group => group.checks);
  return {
    preGuards,
    gates,
    pipeline,
    hook,
    legacyOrder,
    rawCount: rawChecks.length
  };
}

export function statusTone(status: string): 'ok' | 'deny' | 'warn' | 'muted' {
  const value = String(status || '').toUpperCase();
  if (value === 'PASS' || value === 'LOW') return 'ok';
  if (value === 'DENY' || value === 'HIGH') return 'deny';
  if (value === 'MEDIUM' || value === 'SKIP_UPSTREAM' || value === 'NOT_ENABLED') return 'warn';
  return 'muted';
}
