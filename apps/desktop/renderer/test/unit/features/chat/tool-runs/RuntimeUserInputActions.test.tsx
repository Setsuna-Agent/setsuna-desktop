// @vitest-environment happy-dom

import type { RuntimeToolRun } from '@setsuna-desktop/contracts';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RuntimeUserInputActions } from '../../../../../src/features/chat/tool-runs/RuntimeUserInputActions.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('skips an incomplete request without sending answers from earlier steps', () => {
  const run: RuntimeToolRun = {
    id: 'question', name: 'request_user_input', status: 'pending_approval', approvalId: 'report',
    userInput: {
      message: '设置报告',
      requestedSchema: {
        type: 'object',
        properties: {
          topic: { type: 'string', title: '主题' },
          recipient: { type: 'string', title: '收件人', format: 'email' },
        },
        required: ['topic', 'recipient'],
      },
    },
  };
  const onAnswerApproval = vi.fn();
  const view = render(<RuntimeUserInputActions approvalId="report" run={run} onAnswerApproval={onAnswerApproval} />);
  fireEvent.change(view.getByRole('textbox', { name: '主题' }), { target: { value: '未确认的草稿' } });
  fireEvent.click(view.getByRole('button', { name: '下一题' }));
  fireEvent.change(view.getByRole('textbox', { name: '收件人' }), { target: { value: 'unfinished@' } });
  fireEvent.click(view.getByRole('button', { name: '跳过' }));
  expect(onAnswerApproval).toHaveBeenCalledExactlyOnceWith('report', {
    decision: 'reject', userInputResponse: { action: 'decline' },
  });
});

it('advances single choices, lets the user revise answers and requires explicit final confirmation', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const run: RuntimeToolRun = {
    id: 'question', name: 'request_user_input', status: 'pending_approval', approvalId: 'review',
    userInput: {
      message: '选择报告内容',
      requestedSchema: {
        type: 'object',
        properties: {
          scope: { type: 'string', title: '报告范围', oneOf: [
            { const: 'all', title: '全部' }, { const: 'recent', title: '最近一周' },
          ] },
          sections: { type: 'array', title: '章节', minItems: 2, maxItems: 2, items: { anyOf: [
            { const: 'overview', title: '概览' }, { const: 'metrics', title: '指标' }, { const: 'trends', title: '趋势' },
          ] } },
          note: { type: 'string', title: '备注', multiline: true },
          format: { type: 'string', title: '文件类型', oneOf: [
            { const: 'md', title: 'Markdown' }, { const: 'pdf', title: 'PDF' },
          ] },
        },
        required: ['scope', 'sections', 'format'],
      },
    },
  };
  const onAnswerApproval = vi.fn();
  const view = render(<RuntimeUserInputActions approvalId="review" run={run} onAnswerApproval={onAnswerApproval} />);
  const next = () => fireEvent.click(view.getByRole('button', { name: '下一题' }));
  const pick = (name: string) => fireEvent.click(view.getByRole('radio', { name }));

  next();
  pick('全部');
  act(() => vi.runOnlyPendingTimers());
  fireEvent.click(view.getByRole('checkbox', { name: '概览' }));
  next();
  fireEvent.click(view.getByRole('checkbox', { name: '趋势' }));
  fireEvent.click(view.getByRole('checkbox', { name: '指标' }));
  fireEvent.click(view.getByRole('button', { name: '上一题' }));
  pick('最近一周');
  pick('其他');
  act(() => vi.runOnlyPendingTimers());
  fireEvent.change(view.getByRole('textbox', { name: '其他' }), { target: { value: '已作废的范围' } });
  pick('最近一周');
  act(() => vi.runOnlyPendingTimers());
  next();
  next();
  pick('PDF');
  act(() => vi.runOnlyPendingTimers());
  expect(onAnswerApproval).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole('button', { name: '提交' }));
  expect(onAnswerApproval).toHaveBeenCalledExactlyOnceWith('review', {
    decision: 'approve',
    userInputResponse: { action: 'submit', values: { scope: 'recent', sections: ['overview', 'trends'], format: 'pdf' } },
  });
});

it('keeps a preset named other alongside custom answers and counts a written answer as one selection', () => {
  const run: RuntimeToolRun = {
    id: 'question', name: 'request_user_input', status: 'pending_approval', approvalId: 'report',
    userInput: {
      message: '设置报告',
      requestedSchema: {
        type: 'object',
        properties: {
          recipient: { type: 'string', title: '接收人', default: 'other', oneOf: [
            { const: 'self', title: '本人' }, { const: 'other', title: '对方' },
          ] },
          scope: { type: 'string', title: '报告范围', oneOf: [
            { const: 'all', title: '全部' }, { const: 'other', title: '其他（在约束里说明）' },
          ] },
          sections: { type: 'array', title: '章节', minItems: 2, maxItems: 2, items: { anyOf: [
            { const: 'summary', title: '概览' }, { const: 'metrics', title: '指标' },
          ] } },
        },
        required: ['scope', 'sections'],
      },
    },
  };
  const onAnswerApproval = vi.fn();
  const view = render(<RuntimeUserInputActions approvalId="report" run={run} onAnswerApproval={onAnswerApproval} />);
  const button = (name: string) => fireEvent.click(view.getByRole('button', { name }));
  const toggle = (name: string) => fireEvent.click(view.getByRole('checkbox', { name }));
  const write = (value: string) => fireEvent.change(view.getByRole('textbox', { name: '其他' }), { target: { value } });
  button('下一题');
  fireEvent.click(view.getByRole('radio', { name: /其他/ }));
  write('   ');
  button('下一题');
  write('本月');
  button('下一题');
  toggle('其他');
  write('风险');
  button('提交');
  toggle('概览');
  toggle('指标');
  button('上一题');
  write('上季度');
  button('下一题');
  button('提交');
  expect(onAnswerApproval).toHaveBeenCalledExactlyOnceWith('report', {
    decision: 'approve',
    userInputResponse: { action: 'submit', values: {
      recipient: 'other', scope: { other: '上季度' }, sections: { selected: ['summary'], other: '风险' },
    } },
  });
});
