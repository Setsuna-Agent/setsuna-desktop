import { Button } from '@setsuna-desktop/renderer-ui';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import { useConversationDebugI18n } from '../context.js';
import { conversationDebugLaneLabel } from '../conversationDebugCopy.js';
import { CONVERSATION_DEBUG_LANES, type ConversationDebugLane } from '../conversationDebugGraph.js';

export function ConversationDebugCanvasToolbar({
  activeLane,
  canZoomIn,
  canZoomOut,
  zoom,
  onReset,
  onToggleLane,
  onZoomIn,
  onZoomOut,
}: Readonly<{
  activeLane: ConversationDebugLane | null;
  canZoomIn: boolean;
  canZoomOut: boolean;
  zoom: number;
  onReset: () => void;
  onToggleLane: (lane: ConversationDebugLane) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
}>) {
  const { t } = useConversationDebugI18n();
  return (
    <div className="conversation-debug-flow__hud-top">
      <div
        aria-label={t('feature.conversationDebug.canvas.legend')}
        className="conversation-debug-flow__legend"
        role="group"
      >
        {CONVERSATION_DEBUG_LANES.map((lane) => {
          const isActive = activeLane === lane;
          const isDimmed = activeLane !== null && !isActive;
          return (
            <Button
              variant="ghost"
              aria-pressed={isActive}
              className={[
                'conversation-debug-flow__legend-item',
                `conversation-debug-flow__legend-item--${lane}`,
                isActive ? 'is-active' : '',
                isDimmed ? 'is-dimmed' : '',
              ].filter(Boolean).join(' ')}
              key={lane}
              type="button"
              onClick={() => onToggleLane(lane)}
            >
              <i aria-hidden="true" />
              {conversationDebugLaneLabel(lane, t)}
            </Button>
          );
        })}
      </div>
      <div
        aria-label={t('feature.conversationDebug.canvas.controls')}
        className="conversation-debug-flow__controls"
        role="group"
      >
        <Button
          variant="ghost"
          aria-label={t('feature.conversationDebug.canvas.zoomOut')}
          disabled={!canZoomOut}
          title={t('feature.conversationDebug.canvas.zoomOut')}
          type="button"
          onClick={onZoomOut}
        >
          <Minus aria-hidden="true" size={13} strokeWidth={2} />
        </Button>
        <Button
          variant="ghost"
          aria-label={t('feature.conversationDebug.canvas.zoomReset')}
          className="conversation-debug-flow__zoom-value"
          title={t('feature.conversationDebug.canvas.zoomReset')}
          type="button"
          onClick={onReset}
        >
          {Math.round(zoom * 100)}%
        </Button>
        <Button
          variant="ghost"
          aria-label={t('feature.conversationDebug.canvas.zoomIn')}
          disabled={!canZoomIn}
          title={t('feature.conversationDebug.canvas.zoomIn')}
          type="button"
          onClick={onZoomIn}
        >
          <Plus aria-hidden="true" size={13} strokeWidth={2} />
        </Button>
        <Button
          variant="ghost"
          aria-label={t('feature.conversationDebug.canvas.zoomReset')}
          className="conversation-debug-flow__zoom-reset"
          title={t('feature.conversationDebug.canvas.zoomReset')}
          type="button"
          onClick={onReset}
        >
          <RotateCcw aria-hidden="true" size={12} strokeWidth={2} />
        </Button>
      </div>
    </div>
  );
}
