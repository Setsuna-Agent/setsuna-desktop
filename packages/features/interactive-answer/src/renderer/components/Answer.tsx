import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Button, Dialog, Dropdown, useToast } from '@setsuna-desktop/renderer-ui';
import type { FeatureOperationTransport } from '@setsuna-desktop/feature-core/operation';
import type { ChatAnswerProps } from '@setsuna-desktop/renderer-contracts/chat';
import * as api from '../../contracts/index.js';
import { AnswerSession } from '../session/session.js';
import { useAnswerStyles } from './answerStyles.js';
import { Tree } from './Tree.js';
import './answer.css';

const Chart = lazy(() => import('./Chart.js'));

type Props = ChatAnswerProps & { transport: FeatureOperationTransport; loading: ReactNode };

export default function Answer(host: Props) {
  const { surface, threadId, turnId, messageId, blockId, transport, code, closed, finished, fallback } = host;
  const session = useMemo(() => new AnswerSession(transport,
    threadId ? { threadId, turnId, messageId, blockId } : undefined, surface),
    [transport, threadId, turnId, messageId, blockId, surface]);
  const { frame, failed, pendingInput } = useSyncExternalStore(session.subscribe, session.read);
  const root = useRef<HTMLDivElement>(null);
  const [review, setReview] = useState<api.SavedValues>();
  const toast = useToast();
  const zh = host.locale === 'zh-CN';
  const save = zh ? '保存参数' : 'Save values';
  useLayoutEffect(() => { session.update(code, closed, finished); }, [session, code, closed, finished]);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let visible = false;
    const update = () => session.setVisible(visible && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; update(); });
    observer.observe(el);
    document.addEventListener('visibilitychange', update);
    return () => {
      document.removeEventListener('visibilitychange', update);
      observer.disconnect();
      session.setVisible(false);
    };
  }, [session]);
  function persist(values: api.SavedValues | null) {
    setReview(undefined);
    void session.persist(values).catch(() => toast.error(zh ? '参数更新失败' : 'Could not update saved values'));
  }
  const finalized = finished && session.finalized(code);
  const { scope, css } = useAnswerStyles(frame);
  const tree = <div className="setsuna-answer" ref={root}
    onPointerDownCapture={session.wake} onFocusCapture={() => session.setFocus(true)}
    onBlurCapture={() => session.setFocus(false)}>
    {!frame && !failed && host.loading}
    {frame && <Tree frame={frame} scope={scope} chart={props => <Suspense fallback={host.loading}>
      <Chart {...props} mode={host.mode} />
    </Suspense>} controls={failed ? undefined : {
      zh,
      dispatch: (node, handler, value) => session.dispatch(frame, node, handler, value),
      image: host.renderImage,
      sendMessage: (label, text) => finalized && !host.readOnly
        ? host.renderSendMessage?.(label, text, !!pendingInput || !text) : null,
      compose: text => finalized && !host.readOnly
        ? host.renderCompose?.(zh ? '填入草稿' : 'Add to draft', text, !!pendingInput) : null,
    }} />}
    {failed && fallback}
  </div>;
  return <>
    {css && <style>{css}</style>}
    <Dropdown trigger={['contextMenu']} disabled={!finalized || host.readOnly} menu={{
      items: [
        { key: 'save', label: save, disabled: !Object.keys(session.values()).length },
        { key: 'reset', label: zh ? '重置参数' : 'Reset values' },
      ],
      onClick: ({ key }) => key === 'save' ? setReview(session.values()) : persist(null),
    }}>{tree}</Dropdown>
    {review && <Dialog title={save} width={400} onClose={() => setReview(undefined)}
      footer={<Button variant="primary" onClick={() => persist(review)}>{save}</Button>}>
      <dl>{Object.entries(review).map(([key, v]) => <div key={key}><dt>{key}</dt><dd>{String(v)}</dd></div>)}</dl>
    </Dialog>}
  </>;
}
