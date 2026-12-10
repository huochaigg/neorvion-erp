import { describe, expect, it } from 'vitest';
import {
  composeVisibleMessages,
  originalUserForRetry,
  pendingUserMessage,
  restoreSubscribeAfter,
  seedConversationWithUser,
  turnHasTerminalAssistant,
  turnHasUser,
  visibleMessageKey,
} from './chatMessages';
import type { Message } from '@/types';

describe('重新执行关联', () => {
  it('重发的执行再次中断时仍找到原始用户消息', () => {
    const messages = [
      user(1, '分析近期售后情况'), assistant(2, '', 'INTERRUPTED'),
      user(3, '查询库存'), assistant(4, '有库存'),
      { ...assistant(5, '', 'INTERRUPTED'), retry_of_message_id: 2 },
      { ...assistant(6, '', 'INTERRUPTED'), retry_of_message_id: 5 },
    ];
    expect(originalUserForRetry(messages, messages[4]! as Message)?.content).toBe('分析近期售后情况');
    expect(originalUserForRetry(messages, messages[5]! as Message)?.content).toBe('分析近期售后情况');
  });
});

function user(id: number, content: string): Message {
  return {
    id,
    role: 'user',
    content,
    status: 'COMPLETED',
    request_id: `u-${id}`,
    created_at: '',
    updated_at: '',
    tool_runs: [],
    evidences: [],
  };
}

function assistant(id: number, content: string, status = 'COMPLETED'): Message {
  return {
    id,
    role: 'assistant',
    content,
    status,
    request_id: `a-${id}`,
    created_at: '',
    updated_at: '',
    tool_runs: [],
    evidences: [],
  };
}

describe('composeVisibleMessages', () => {
  it('发送后立刻展示用户消息和助手占位，不必等会话详情返回', () => {
    const pending = pendingUserMessage('你好', 'req-1');
    const visible = composeVisibleMessages({
      messages: [],
      pendingUser: pending,
      pendingFromIndex: 0,
      showLiveAssistant: true,
      draft: '',
      tools: [],
      evidences: [],
      analysisStatus: '正在分析',
      agentRun: null,
    });
    expect(visible.map((item) => [item.role, item.content, item.status])).toEqual([
      ['user', '你好', 'COMPLETED'],
      ['assistant', '', 'RUNNING'],
    ]);
  });

  it('服务端已带回本轮用户消息时不再重复插入', () => {
    const pending = pendingUserMessage('你好', 'req-1');
    const visible = composeVisibleMessages({
      messages: [user(11, '你好'), assistant(12, '', 'RUNNING')],
      pendingUser: pending,
      pendingFromIndex: 0,
      showLiveAssistant: true,
      draft: '您好',
      tools: [],
      evidences: [],
      analysisStatus: '',
      agentRun: null,
    });
    expect(visible.filter((item) => item.role === 'user')).toHaveLength(1);
    expect(visible.at(-1)).toMatchObject({ role: 'assistant', content: '您好', status: 'RUNNING' });
  });

  it('相同内容的历史用户消息不会吞掉新的一轮', () => {
    const pending = pendingUserMessage('你好', 'req-2');
    expect(turnHasUser([user(1, '你好'), assistant(2, '在')], 2, pending)).toBe(false);
    const visible = composeVisibleMessages({
      messages: [user(1, '你好'), assistant(2, '在')],
      pendingUser: pending,
      pendingFromIndex: 2,
      showLiveAssistant: true,
      draft: '',
      tools: [],
      evidences: [],
      analysisStatus: '',
      agentRun: null,
    });
    expect(visible.map((item) => item.content)).toEqual(['你好', '在', '你好', '']);
  });

  it('流式 token 更新时保留历史消息对象引用，便于 memo 跳过重渲染', () => {
    const history = [user(1, '你好'), assistant(2, '# 库存\n\n| SKU | 数量 |\n| --- | --- |\n| A | 1 |')];
    const pending = pendingUserMessage('再问一次', 'req-9');
    const first = composeVisibleMessages({
      messages: history,
      pendingUser: pending,
      pendingFromIndex: 2,
      showLiveAssistant: true,
      draft: '现',
      tools: [],
      evidences: [],
      analysisStatus: '',
      agentRun: null,
    });
    const second = composeVisibleMessages({
      messages: history,
      pendingUser: pending,
      pendingFromIndex: 2,
      showLiveAssistant: true,
      draft: '现在',
      tools: [],
      evidences: [],
      analysisStatus: '',
      agentRun: null,
    });
    expect(first[0]).toBe(history[0]);
    expect(first[1]).toBe(history[1]);
    expect(second[0]).toBe(first[0]);
    expect(second[1]).toBe(first[1]);
    expect(second[3]).not.toBe(first[3]);
    expect(visibleMessageKey(history[1]!, 1)).toBe('msg-2');
    expect(visibleMessageKey(second[3]!, 3)).toContain('live-assistant-req-9');
  });

  it('恢复订阅时保留真实助手消息 ID，避免重连按钮丢失目标', () => {
    const visible = composeVisibleMessages({
      messages: [user(179, '查询 ERP 数据 销售订单 哪个订单金额最大'), assistant(180, '', 'RUNNING')],
      pendingUser: null,
      pendingFromIndex: 0,
      showLiveAssistant: true,
      draft: '',
      tools: [],
      evidences: [],
      analysisStatus: '',
      agentRun: { id: 53, graph_type: 'PENDING', status: 'RUNNING', route_reason: null, total_duration_ms: null, tasks: [] },
      connectionState: 'RECONNECT_FAILED',
    });
    expect(visible[1]).toMatchObject({
      id: 180,
      status: 'RUNNING',
      connection_state: 'RECONNECT_FAILED',
    });
  });

  it('INTERRUPTED 视为终态，不再用 RUNNING 占位覆盖', () => {
    expect(turnHasTerminalAssistant([user(179, '查询'), assistant(180, '', 'INTERRUPTED')], 0)).toBe(true);
    const visible = composeVisibleMessages({
      messages: [user(179, '查询 ERP 数据 销售订单 哪个订单金额最大'), assistant(180, '', 'INTERRUPTED')],
      pendingUser: null,
      pendingFromIndex: 0,
      showLiveAssistant: false,
      draft: '',
      tools: [],
      evidences: [],
      analysisStatus: '',
      agentRun: null,
      connectionState: 'DISCONNECTED',
    });
    expect(visible[1]?.status).toBe('INTERRUPTED');
  });

  it('终态消息不沿用流式阶段的补参卡片', () => {
    const terminal = assistant(180, '', 'INTERRUPTED');
    const visible = composeVisibleMessages({
      messages: [user(179, '分析近期售后情况'), { ...terminal, intent_status: null }],
      pendingUser: null, pendingFromIndex: 0, showLiveAssistant: false,
      draft: '请说明是继续补充之前的参数，还是开始新的查询。',
      tools: [], evidences: [], analysisStatus: '', agentRun: null,
      intentStatus: { resolution_id: 'old', status_text: '需要澄清', decision: 'AMBIGUOUS', intents: [], problem_types: [], missing_slots: [], pending: true, clarification: '旧澄清', agents: [], skills: [] },
    });
    expect(visible).toHaveLength(2);
    expect(visible[1]?.content).toBe('');
    expect(visible[1]?.status).toBe('INTERRUPTED');
  });

  it('终态助手到达后停止直播占位', () => {
    expect(turnHasTerminalAssistant([user(1, '你好'), assistant(2, '您好')], 0)).toBe(true);
    const visible = composeVisibleMessages({
      messages: [user(1, '你好'), assistant(2, '您好')],
      pendingUser: pendingUserMessage('你好', 'req-1'),
      pendingFromIndex: 0,
      showLiveAssistant: false,
      draft: '您好',
      tools: [],
      evidences: [],
      analysisStatus: '',
      agentRun: null,
    });
    expect(visible).toHaveLength(2);
    expect(visible[1]?.id).toBe(2);
  });
});

describe('seedConversationWithUser', () => {
  it('空缓存时写入本轮用户消息', () => {
    const pending = pendingUserMessage('你好', 'req-1');
    const seeded = seedConversationWithUser(undefined, 9, pending);
    expect(seeded.id).toBe(9);
    expect(seeded.messages).toEqual([pending]);
  });
});

describe('restoreSubscribeAfter', () => {
  it('F5 用快照序号而不是服务端产生水位 last_event_seq', () => {
    expect(restoreSubscribeAfter([], 12)).toBe(12);
    expect(restoreSubscribeAfter([3, 5], 12)).toBe(12);
    expect(restoreSubscribeAfter([20], 12)).toBe(20);
    expect(restoreSubscribeAfter([], null)).toBe(0);
  });

  it('运行中草稿与快照序号一起进入可见助手消息', () => {
    const visible = composeVisibleMessages({
      messages: [
        user(1, '分析售后'),
        {
          ...assistant(2, '已确认时间范围', 'RUNNING'),
          last_event_seq: 40,
          snapshot_event_seq: 12,
        },
      ],
      pendingUser: null,
      pendingFromIndex: 0,
      showLiveAssistant: true,
      draft: '已确认时间范围，正在汇总',
      tools: [],
      evidences: [],
      analysisStatus: '',
      agentRun: null,
    });
    expect(visible[1]?.content).toBe('已确认时间范围，正在汇总');
    expect(visible[1]?.snapshot_event_seq).toBe(12);
    expect(restoreSubscribeAfter([], visible[1]?.snapshot_event_seq)).toBe(12);
  });
});
