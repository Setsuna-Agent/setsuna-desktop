import { useRef, useState } from 'react';
import { Blend, Check, ChevronLeft, ChevronRight, CodeXml, GalleryHorizontal, Sparkles } from 'lucide-react';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import { IconButton, Popover, useToast } from '@setsuna-desktop/renderer-ui';
import type { DesignDocument } from '../../contracts/document.js';
import type { LoadDesignImage } from '../design-images.js';
import { DesignOptionGallery, DesignOptionMix, DesignRefinement } from './DesignOptionPanels.js';
import { reviewMention, type DesignReview, type ReviewContext } from './design-review.js';

type Panel = 'gallery' | 'mix' | 'refine';

export function DesignBoardActions({ context, projected, loadImage, onBrowse, onOverview, onPick, onAdopt, translate: t }: {
  context: ReviewContext & DesignReview;
  projected: DesignDocument;
  loadImage: LoadDesignImage;
  onBrowse(id: string, refineTarget?: string): void;
  onOverview(): void;
  onPick(id: string): void;
  onAdopt(adopted: boolean): void;
  translate: RendererTranslate;
}) {
  const { board, group, target, base, overview } = context.selection;
  const options = group?.boardIds ?? [];
  const [panel, setPanel] = useState<{ name: Panel; board?: string; target?: string }>();
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const toast = useToast();
  const adopted = group?.adoptedId === board;
  const canRefine = context.canSend && !!target;
  const refineGroup = base && options.length > 1 ? group : undefined;
  const refining = panel?.name === 'refine';
  const browsable = refining ? options.filter((id) => !context.scene[id].locked) : options;
  const disableBrowse = browsable.length < 2 || (refining && busy);
  if (!overview && !canRefine && !(board && context.canImplement)) return null;

  function choose(id: string) {
    // A picked layer is only meaningful on its own board. Remember it for the trip back.
    if (refining) onBrowse(id, panel.board === id ? panel.target : id);
    else onBrowse(id);
  }

  function browse(offset: number) {
    if (board) choose(browsable[(browsable.indexOf(board) + offset + browsable.length) % browsable.length]);
  }

  function toggle(name: Panel, open: boolean) {
    setPanel((current) => open ? { name, board, target } : current?.name === name ? undefined : current);
    if (name === 'gallery' && open) onOverview();
  }

  async function send(input: string) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      if (await context.send(input)) setPanel((current) => current === panel ? undefined : current);
      else toast.error(t('feature.design.review.requestError'));
    } catch {
      toast.error(t('feature.design.review.requestError'));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const previews = { projected, loadImage, context, translate: t };
  return <div className="design-review-bar">
    {group && <>
      <IconButton size="small" data-design-board-step="" label={t('feature.design.review.prev')} disabled={disableBrowse} onClick={() => browse(-1)}>
        <ChevronLeft size={16} />
      </IconButton>
      <button type="button" className="design-review-action" aria-pressed={adopted} onClick={() => onAdopt(!adopted)}>
        <Check size={14} />{t(adopted ? 'feature.design.review.undoAdopt' : 'feature.design.review.adopt')}
      </button>
      <IconButton size="small" data-design-board-step="" label={t('feature.design.review.next')} disabled={disableBrowse} onClick={() => browse(1)}>
        <ChevronRight size={16} />
      </IconButton>
    </>}
    {overview && <Popover placement="top" className="design-options-popover" open={panel?.name === 'gallery'}
      onOpenChange={(open) => toggle('gallery', open)} onCloseAutoFocus={(event) => event.preventDefault()}
      contentLabel={t('feature.design.review.overview')}
      content={group && <DesignOptionGallery {...previews} group={group} board={board}
        onPick={(id) => { setPanel(undefined); onPick(id); }} />}>
      <IconButton size="small" label={t('feature.design.review.overview')}><GalleryHorizontal size={16} /></IconButton>
    </Popover>}
    {context.canSend && group && board && base && options.length > 1 && <Popover placement="top" className="design-board-picker-popover"
      open={panel?.name === 'mix'} onOpenChange={(open) => toggle('mix', open)} contentLabel={t('feature.design.review.mix')}
      content={<DesignOptionMix key={base} {...previews} group={group} board={base} onSend={send} busy={busy} />}>
      <button type="button" className="design-review-secondary"><Blend size={15} />{t('feature.design.review.mix')}</button>
    </Popover>}
    {canRefine && <Popover placement="top" className={refineGroup ? 'design-board-picker-popover' : 'design-options-popover'}
      open={refining} onOpenChange={(open) => toggle('refine', open)} contentLabel={t('feature.design.review.refine')}
      onInteractOutside={(event) => {
        if (event.target instanceof Element && event.target.closest('[data-design-board-step]')) event.preventDefault();
      }}
      content={<DesignRefinement key={refineGroup?.boardIds[0] ?? target} {...previews} group={refineGroup}
        target={target} base={base} onChange={choose} onSend={send} busy={busy} />}>
      <button type="button" className="design-review-secondary"><Sparkles size={15} />{t('feature.design.review.refine')}</button>
    </Popover>}
    {board && context.canImplement && <IconButton size="small" label={t('feature.design.review.implement')} disabled={busy}
      onClick={() => void send(reviewMention(context, board) + ' ' + t('feature.design.review.implementationRequest'))}>
      <CodeXml size={16} />
    </IconButton>}
  </div>;
}
