// @vitest-environment happy-dom

import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ChatReviewSummaryCard } from '../../../../../../src/features/chat/conversation/review/ChatReviewSummaryCard.js';

afterEach(cleanup);

it('opens the correct file and line from an expanded review finding', async () => {
  const onOpenFile = vi.fn();
  const view = render(<ChatReviewSummaryCard
    notice={{
      kind: 'exited',
      review: [
        '[P2] 设置无法保存 — src/settings.ts:4',
        '[P2] 保存后名称丢失 — src/settings.ts:15',
        '[P2] 已删除的配置仍会加载 — src/settings.ts:23',
        '[P3] 保存失败后无法重试 — src/settings.ts:40-43',
      ].join('\n'),
    }}
    onOpenFile={onOpenFile}
  />);

  expect(view.queryByRole('button', { name: /保存失败后无法重试/u })).toBeNull();
  fireEvent.click(view.getByRole('button', { name: '再显示 1 条评论' }));
  fireEvent.click(await view.findByRole('button', { name: /保存失败后无法重试/u }));

  expect(onOpenFile).toHaveBeenCalledExactlyOnceWith('src/settings.ts', 40, expect.objectContaining({
    title: '保存失败后无法重试',
    endLine: 43,
  }));
});
