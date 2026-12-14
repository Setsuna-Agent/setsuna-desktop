import { IconSwap } from '@setsuna-desktop/renderer-ui';
import { ArrowUp, ListEnd, Square } from 'lucide-react';

/** 发送、排队与停止共用同一图标位；所在按钮节点被复用时，状态切换会交叉淡入。 */
export function ChatSubmitIcon({ action }: { action: 'send' | 'queue' | 'stop' }) {
  // 偶数尺寸避免 SVG 画布在 28px 按钮内因半像素取整而偏心。
  return (
    <IconSwap swapKey={action}>
      {action === 'stop' ? <Square size={14} fill="currentColor" />
        : action === 'queue' ? <ListEnd size={16} /> : <ArrowUp size={16} />}
    </IconSwap>
  );
}
