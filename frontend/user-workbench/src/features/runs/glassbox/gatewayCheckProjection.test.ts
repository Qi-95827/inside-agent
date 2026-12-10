import { describe, expect, it } from 'vitest';
import { gatewayCheckProjection } from './gatewayCheckProjection';

const pass = (gate: string, extra: Record<string, unknown> = {}) => ({
  gate,
  label: gate,
  status: 'PASS',
  detail: '',
  ...extra
});

describe('gatewayCheckProjection', () => {
  it('新链路 8 门 + 独立 H1 按真实顺序投影，前置守卫单列', () => {
    const checks = [
      pass('BUDGET_AND_LOOP'),
      pass('OWNERSHIP_AND_SCOPE'),
      pass('TOOL_REGISTRY_GRANT'),
      pass('PATH_WHITELIST', { evidence: { targetPaths: ['demo/sort.js'] } }),
      {
        gate: 'DECLARATIVE_SECURITY_HOOK',
        label: 'Hook',
        status: 'NOT_ENABLED',
        detail: 'M2 尚未启用',
        evidence: { stage: 'pre_tool_call', enabled: false }
      },
      pass('ARGUMENT_SCHEMA'),
      pass('WRITE_BYTE_LIMIT', {
        evidence: { maxBytes: 1000000, actualBytes: 42 }
      }),
      pass('CAS_VERSION_GUARD', {
        evidence: { expectedVersion: 'a'.repeat(64), actualVersion: 'a'.repeat(64) }
      }),
      { gate: 'RISK_ASSESSMENT', label: '风险', status: 'MEDIUM', detail: '' },
      pass('DYNAMIC_APPROVAL'),
      pass('CANCEL_STATE'),
      pass('ATOMIC_WRITE_COMMIT', {
        evidence: { targetPath: 'demo/sort.js', atomicReplace: true }
      }),
      pass('POST_WRITE_VERIFY', { evidence: { afterSha256: 'b'.repeat(64) } })
    ];
    const projection = gatewayCheckProjection(checks, {
      toolKind: 'WORKSPACE_WRITE',
      effect: 'WRITE',
      resultStatus: 'SUCCEEDED'
    });
    expect(projection.preGuards.map(item => item.gate)).toEqual([
      'BUDGET_AND_LOOP',
      'CANCEL_STATE'
    ]);
    expect(projection.gates.map(group => group.number)).toEqual([
      '01',
      '02',
      'H1',
      '03',
      '04',
      '05',
      '06',
      '07',
      '08'
    ]);
    expect(projection.pipeline.map(item => item.gate)).toEqual([
      'OWNERSHIP_AND_SCOPE',
      'TOOL_REGISTRY_GRANT',
      'PATH_WHITELIST',
      'DECLARATIVE_SECURITY_HOOK',
      'ARGUMENT_SCHEMA',
      'WRITE_BYTE_LIMIT',
      'CAS_VERSION_GUARD',
      'RISK_ASSESSMENT',
      'DYNAMIC_APPROVAL',
      'ATOMIC_WRITE_COMMIT',
      'POST_WRITE_VERIFY'
    ]);
    expect(projection.hook?.status).toBe('NOT_ENABLED');
    expect(projection.gates.find(group => group.number === '07')?.checks[0].status).toBe('PASS');
    expect(projection.gates.find(group => group.number === '08')?.checks[0].status).toBe('PASS');
  });

  it('历史旧记录缺 04/05/H1 时一律未记录，绝不借用 BUDGET/CANCEL', () => {
    const checks = [
      pass('BUDGET_AND_LOOP'),
      pass('OWNERSHIP_AND_SCOPE'),
      pass('TOOL_REGISTRY_GRANT'),
      pass('PATH_WHITELIST'),
      pass('ARGUMENT_SCHEMA'),
      { gate: 'RISK_ASSESSMENT', status: 'LOW', label: '风险' },
      pass('DYNAMIC_APPROVAL'),
      pass('CANCEL_STATE')
    ];
    const projection = gatewayCheckProjection(checks, {
      toolKind: 'WORKSPACE_READ',
      effect: 'READ_ONLY',
      resultStatus: 'SUCCEEDED'
    });
    expect(projection.gates.find(group => group.number === '04')?.checks[0].status).toBe(
      'NOT_RECORDED'
    );
    expect(projection.gates.find(group => group.number === '05')?.checks[0].status).toBe(
      'NOT_RECORDED'
    );
    expect(projection.hook?.status).toBe('NOT_RECORDED');
    expect(projection.hook?.detail).toContain('历史引擎未接入');
  });

  it('历史 PATH_WHITELIST=SKIP 按 skipReason/detail 区分不适用与未进入', () => {
    const noPath = gatewayCheckProjection([
      {
        gate: 'PATH_WHITELIST',
        status: 'SKIP',
        detail: '该工具没有工作区路径参数，路径白名单不适用'
      }
    ]);
    expect(noPath.pipeline.find(item => item.gate === 'PATH_WHITELIST')?.status).toBe(
      'NOT_APPLICABLE'
    );

    const upstream = gatewayCheckProjection([
      {
        gate: 'PATH_WHITELIST',
        status: 'SKIP',
        detail: '参数校验未通过，未进入路径白名单校验'
      }
    ]);
    expect(upstream.pipeline.find(item => item.gate === 'PATH_WHITELIST')?.status).toBe(
      'SKIP_UPSTREAM'
    );
  });

  it('旧版 03 先于 02 时如实标注旧门序，不篡改原结果', () => {
    const projection = gatewayCheckProjection([
      { gate: 'ARGUMENT_SCHEMA', status: 'PASS', detail: '入参合法' },
      { gate: 'PATH_WHITELIST', status: 'DENY', detail: '越权路径' }
    ]);
    expect(projection.legacyOrder).toBe(true);
    const schema = projection.pipeline.find(item => item.gate === 'ARGUMENT_SCHEMA');
    expect(schema?.status).toBe('PASS');
    expect(schema?.detail).toContain('旧版门序');
  });

  it('非工作区文件写入即使 WRITE+SUCCESS，07/08 也只能不适用', () => {
    for (const toolKind of ['MCP', 'PRIVATE_HTTP']) {
      const projection = gatewayCheckProjection([], {
        toolKind,
        effect: 'WRITE',
        resultStatus: 'SUCCEEDED'
      });
      expect(projection.gates.find(group => group.number === '07')?.checks[0].status).toBe(
        'NOT_APPLICABLE'
      );
      expect(projection.gates.find(group => group.number === '08')?.checks[0].status).toBe(
        'NOT_APPLICABLE'
      );
      expect(projection.gates.find(group => group.number === '07')?.checks[0].detail).toContain(
        '非工作区文件写入'
      );
    }
  });

  it('同一门出现 PASS+DENY 时优先 DENY，并保留真实 actualVersion', () => {
    const projection = gatewayCheckProjection([
      {
        gate: 'CAS_VERSION_GUARD',
        status: 'PASS',
        detail: '写入动作按真实写前摘要完成复核',
        evidence: { expectedVersion: 'a'.repeat(64), actualVersion: 'a'.repeat(64) }
      },
      {
        gate: 'CAS_VERSION_GUARD',
        status: 'DENY',
        detail: '目标文件版本已变化',
        evidence: { expectedVersion: 'a'.repeat(64), actualVersion: 'c'.repeat(64) }
      }
    ]);
    const cas = projection.gates.find(group => group.number === '05')?.checks[0];
    expect(cas?.status).toBe('DENY');
    expect(cas?.evidence?.actualVersion).toBe('c'.repeat(64));
    expect(cas?.detail).toContain('版本已变化');
  });

  it('改参复验 PASS 与执行期 DENY 并存时如实取 DENY', () => {
    const projection = gatewayCheckProjection([
      {
        gate: 'EDITED_ARGS_REVALIDATION',
        status: 'PASS',
        detail: '改参参数通过',
        evidence: { stage: 'pre_action', approvalId: 'ap-1' }
      },
      {
        gate: 'EDITED_ARGS_REVALIDATION',
        status: 'DENY',
        detail: '执行期目标文件版本已变化',
        evidence: { stage: 'execution', approvalId: 'ap-1' }
      }
    ]);
    const edited = projection.gates
      .find(group => group.number === '06')
      ?.checks.find(item => item.gate === 'EDITED_ARGS_REVALIDATION');
    expect(edited?.status).toBe('DENY');
    expect(edited?.evidence?.stage).toBe('execution');
  });

  it('历史 WORKSPACE_WRITE 成功但缺 07 时只显示已记录调用成功', () => {
    const projection = gatewayCheckProjection([], {
      toolKind: 'WORKSPACE_WRITE',
      effect: 'WRITE',
      resultStatus: 'SUCCEEDED'
    });
    expect(projection.gates.find(group => group.number === '07')?.checks[0].status).toBe(
      'RECORDED_SUCCESS_ONLY'
    );
    expect(projection.gates.find(group => group.number === '08')?.checks[0].status).toBe(
      'NOT_RECORDED'
    );
  });
});
