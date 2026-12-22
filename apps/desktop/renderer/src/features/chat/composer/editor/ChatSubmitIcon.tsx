import { IconSwap } from '@setsuna-desktop/renderer-ui';
import { ArrowUp, ListEnd } from 'lucide-react';

/** 发送、排队与停止共用同一图标位；所在按钮节点被复用时，状态切换会交叉淡入。 */
export function ChatSubmitIcon({ action }: { action: 'send' | 'queue' | 'stop' }) {
  return (
    <IconSwap swapKey={action}>
      {action === 'stop' ? <span className="chat-prompt__stop-mark" aria-hidden="true" />
        : action === 'queue' ? <ListEnd size={16} /> : <ArrowUp size={16} />}
    </IconSwap>
  );
}
