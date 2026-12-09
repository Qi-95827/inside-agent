import { describe, expect, it } from 'vitest';
import {
  connectionValue,
  modelSelectionLabel,
  parseModelValue,
  selectedConnection
} from './modelConnections';

const list = {
  connections: [{ id: 'c1', displayName: '我的 DeepSeek', modelName: 'deepseek-chat' }]
};

describe('模型连接选择值', () => {
  it('只在自有连接与「未选择」之间转换，绝不回退内置 mock / 宿主机密钥', () => {
    expect(connectionValue(null)).toBe('');
    expect(connectionValue({ id: 'c1' })).toBe('user:c1');
    expect(parseModelValue('user:c1')).toEqual({ modelMode: 'user', modelConnectionId: 'c1' });
    // 历史值（mock / deepseek）与服务端返回值一样不得被当作可运行选择。
    expect(parseModelValue('mock')).toEqual({ modelMode: '', modelConnectionId: null });
    expect(parseModelValue('deepseek')).toEqual({ modelMode: '', modelConnectionId: null });
    expect(parseModelValue('')).toEqual({ modelMode: '', modelConnectionId: null });
  });

  it('按当前列表解析展示名，不泄漏密钥', () => {
    expect(selectedConnection(list, 'user:c1')?.id).toBe('c1');
    expect(selectedConnection(list, 'user:missing')).toBeNull();
    expect(modelSelectionLabel(list, 'user:c1')).toBe('我的 DeepSeek');
    expect(modelSelectionLabel(list, '', 'zh-CN')).toBe('选择模型连接');
    expect(modelSelectionLabel(list, 'mock', 'en-US')).toBe('Select model connection');
  });
});
