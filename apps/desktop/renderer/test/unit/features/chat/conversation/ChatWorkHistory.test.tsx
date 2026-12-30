// @vitest-environment happy-dom

import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkHistoryDetails, WorkHistoryPanel } from '../../../../../src/features/chat/conversation/ChatWorkHistory.js';
import { ChatWorkHistoryTimeline } from '../../../../../src/features/chat/conversation/ChatWorkHistoryTimeline.js';

afterEach(cleanup);

describe('WorkHistoryPanel', () => {
  it('locks arriving details open until the turn stops and then remembers a manual collapse', async () => {
    const onExpandedChange = vi.fn();
    const panel = (active: boolean, hasDetails: boolean) => (
      <WorkHistoryPanel active={active} defaultExpanded hasDetails={hasDetails} panelId="work" onExpandedChange={onExpandedChange}>
        <WorkHistoryDetails persistentChildren={<span>子代理任务</span>}>
          <span>子代理任务</span>
          <span>读取文件</span>
        </WorkHistoryDetails>
      </WorkHistoryPanel>
    );
    const view = render(panel(true, false));

    expect(view.queryByText('读取文件')).toBeNull();

    view.rerender(panel(true, true));
    fireEvent.click(view.getByText('工作中'));
    expect(onExpandedChange).toHaveBeenLastCalledWith('work', true);
    expect(view.queryByRole('button', { name: /工作中/ })).toBeNull();

    view.rerender(panel(false, true));
    fireEvent.click(view.getByRole('button', { name: /已处理/, expanded: true }));
    expect(onExpandedChange).toHaveBeenLastCalledWith('work', false);
    await waitFor(() => expect(view.queryByText('读取文件')).toBeNull());
    expect(view.getAllByText('子代理任务')).toHaveLength(1);

    view.rerender(panel(false, false));
    view.rerender(panel(false, true));
    expect(view.queryByText('读取文件')).toBeNull();
    view.rerender(panel(true, true));
    expect(onExpandedChange).toHaveBeenLastCalledWith('work', true);
    expect(view.getByText('读取文件')).toBeTruthy();
  });

  it('keeps following answer content mounted while work details collapse', async () => {
    const view = render(
      <ChatWorkHistoryTimeline
        active={false}
        defaultExpanded
        itemId="assistant_1"
        onExpandedChange={vi.fn()}
        sections={[
          { type: 'work', id: 'work_1', hasDetails: true, hasFollowingContent: false, segments: [], children: <span>读取文件</span> },
          { type: 'content', id: 'answer_1', children: <p>最终回答</p> },
        ]}
      />,
    );
    const answer = view.getByText('最终回答');

    fireEvent.click(view.getByRole('button', { name: /已处理/, expanded: true }));
    await waitFor(() => expect(view.queryByText('读取文件')).toBeNull());

    // 正文不随折叠重新挂载，否则收起结束时会重新渲染整段 Markdown。
    expect(view.getByText('最终回答')).toBe(answer);
  });
});
