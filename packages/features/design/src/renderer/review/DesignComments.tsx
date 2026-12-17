import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Check, CheckCheck, RotateCcw, Send, Trash2, X } from 'lucide-react';
import { IconButton, useToast } from '@setsuna-desktop/renderer-ui';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import { toLocal, toWorld, type Point } from '../design-geometry.js';
import type { CanvasViewport } from '../use-design-canvas-gestures.js';
import { commentRequest, observeComments, readComments, sendComments, updateComments, type CommentTarget, type DesignComment } from './design-comments.js';
import { reviewKey, type ReviewContext } from './design-review.js';

export type CommentHandle = { place(id: string | null, world: Point): void };

type CommentsProps = {
  context: ReviewContext;
  viewport: CanvasViewport;
  translate: RendererTranslate;
  disabled?: boolean;
  onClose(): void;
};

// A send may finish after the tool or the draft has closed. Keep the in-flight batch keyed by its original draft.
const sending = new Map<string, Promise<void>>();

export const DesignComments = forwardRef<CommentHandle, CommentsProps>(function DesignComments({
  context, viewport, translate: t, onClose, disabled,
}, ref) {
  // Keep existing canvas comments at their original storage key.
  const key = 'setsuna:design-comments:' + JSON.stringify([reviewKey(context), null, null]);
  const [items, setItems] = useState(() => readComments(key));
  const [editing, setEditing] = useState<DesignComment>();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(sending.has(key));
  useLayoutEffect(() => {
    const inFlight = sending.get(key);
    if (inFlight) void inFlight.then(() => setBusy(false));
    return observeComments(key, () => setItems(readComments(key)));
  }, [key]);
  const toast = useToast();
  const panel = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (!editing) panel.current?.focus({ preventScroll: true });
  }, [editing]);
  const { document, scene } = context;

  function write(change: (current: DesignComment[]) => DesignComment[]) {
    void updateComments(key, change).catch(() => toast.error(t('feature.design.review.saveError')));
  }

  function position(item: CommentTarget) {
    const box = scene[item.layerId];
    if (!box?.visible) return;
    const local = { x: item.x * box.width, y: item.y * box.height };
    const point = toWorld(box, local);
    return { left: viewport.x + point.x * viewport.scale, top: viewport.y + point.y * viewport.scale };
  }

  function save() {
    if (!editing) return;
    const text = draft.trim();
    if (text && text !== editing.text) {
      const updated: DesignComment = { ...editing, text, state: 'draft' };
      write(current => editing.text
        ? current.map(item => item.id === editing.id ? updated : item)
        : [...current, { ...updated, number: (current.at(-1)?.number ?? 0) + 1 }]);
    }
    setEditing(undefined);
  }

  useImperativeHandle(ref, () => ({
    place(id, point) {
      if (busy || disabled) return;
      save();
      // Projected component children use their nearest authored owner for durable references.
      while (id && !Object.hasOwn(document.nodes, id)) id = scene[id]?.parentId;
      if (!id || !scene[id]?.visible) return;
      const size = scene[id];
      const local = toLocal(size, point);
      setDraft('');
      setEditing({ id: crypto.randomUUID(), number: 0, layerId: id, x: local.x / Math.max(1, size.width),
        y: local.y / Math.max(1, size.height), text: '', state: 'draft' });
    },
  }));

  const pending = items.filter((item) => item.state === 'draft' && position(item) && Object.hasOwn(document.nodes, item.layerId));
  function send() {
    if (!pending.length || editing || sending.has(key) || disabled) return;
    setBusy(true);
    const operation = sendComments(key, pending, async batch => {
      const accepted = await context.send(commentRequest(context, batch, t));
      if (!accepted) toast.error(t('feature.design.review.sendError'));
      return accepted;
    }).catch(() => { toast.error(t('feature.design.review.sendError')); }).finally(() => {
      sending.delete(key);
      setBusy(false);
    });
    sending.set(key, operation);
  }

  const anchor = editing && position(editing);
  const existing = editing?.text ? editing : undefined;
  const resolved = existing?.state === 'resolved';
  return <div ref={panel} tabIndex={-1} className="design-comments" onKeyDown={(event) => {
    if (event.nativeEvent.isComposing || (!editing && event.key !== 'Escape')) return;
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      if (editing) setEditing(undefined);
      else onClose();
    }
  }}>
    {items.map((item) => {
      const point = position(item);
      if (!point) return null;
      const label = '#' + item.number + ' · ' + t(`feature.design.review.${item.state}`) + ' · ' + item.text;
      return <button type="button" key={item.id} className="design-comment-pin" style={point}
        title={label} aria-label={label} aria-pressed={editing?.id === item.id} disabled={busy || disabled}
        data-state={item.state} onClick={() => {
          if (editing?.id === item.id) { editor.current?.focus(); return; }
          save();
          setDraft(item.text);
          setEditing(item);
        }}>{item.number}</button>;
    })}
    {editing && anchor && <div className="design-comment-editor" key={editing.id}
      style={{ '--pin-x': anchor.left + 'px', '--pin-y': anchor.top + 'px' } as CSSProperties}>
      <textarea aria-label={t('feature.design.tool.comment')} ref={editor} autoFocus rows={3} maxLength={2000}
        value={draft} onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (draft.trim()) save();
        }} />
      <div className="design-comment-actions">
        {existing && <>
          <IconButton size="small" label={t('feature.design.review.delete')} onClick={() => {
            write(current => current.filter(item => item.id !== existing.id));
            setEditing(undefined);
          }}><Trash2 size={14} /></IconButton>
          {existing.state !== 'draft' && <IconButton size="small" disabled={existing.text !== draft}
            label={t(resolved ? 'feature.design.review.reopen' : 'feature.design.review.resolve')} onClick={() => {
              write(current => current.map(item => item.id === existing.id && item.state === existing.state
                ? { ...item, state: resolved ? 'sent' : 'resolved' } : item));
              setEditing(undefined);
            }}>{resolved ? <RotateCcw size={14} /> : <CheckCheck size={15} />}</IconButton>}
        </>}
        <IconButton size="small" label={t('feature.design.review.close')} onClick={() => setEditing(undefined)}><X size={14} /></IconButton>
        <IconButton size="small" label={t('feature.design.review.save')} disabled={!draft.trim()} onClick={save}>
          <Check size={16} />
        </IconButton>
      </div>
    </div>}
    {!anchor && <div className="design-review-bar">
      <button type="button" className="design-review-action" disabled={!pending.length || busy || disabled} onClick={send}>
        <Send size={14} />{t('feature.design.review.send')}
      </button>
      <IconButton size="small" label={t('feature.design.review.close')} onClick={onClose}><X size={15} /></IconButton>
    </div>}
  </div>;
});
