import { useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Blend, Check, ChevronLeft, ChevronRight, CodeXml, GalleryHorizontal, Sparkles } from 'lucide-react';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import { Button, IconButton, Popover, useToast } from '@setsuna-desktop/renderer-ui';
import type { DesignDocument } from '../../contracts/document.js';
import { useDesignToolbarPopover } from '../canvas/design-panel-position.js';
import type { LoadDesignImage } from '../design-images.js';
import { DesignOptionGallery, DesignOptionMix, DesignRefinement } from './DesignOptionPanels.js';
import { DesignRefinementAnchor, type RefinementAnchor } from './DesignRefinementAnchor.js';
import { reviewMention, type DesignReview, type ReviewContext } from './design-review.js';

type Panel = { name: 'gallery' | 'mix' }
  | { name: 'refine'; board?: string; original: string; current: string };

export function DesignBoardActions({ context, projected, loadImage, onBrowse, onOverview, onPick, onAdopt, translate: t,
  focusCanvas, dismissRefinement, onHoverLayer, ...anchor }: RefinementAnchor & {
  context: ReviewContext & DesignReview;
  projected: DesignDocument;
  loadImage: LoadDesignImage;
  onBrowse(id: string, refineTarget?: string): void;
  onOverview(): void;
  onPick(id: string): void;
  onAdopt(adopted: boolean): void;
  onHoverLayer(id: string | undefined): void;
  dismissRefinement: Ref<(() => void) | null>;
  focusCanvas(): void;
  translate: RendererTranslate;
}) {
  const { board, group, target, base, overview } = context.selection;
  const options = group?.boardIds ?? [];
  const [panel, setPanel] = useState<Panel>();
  const gallery = useDesignToolbarPopover('top', panel?.name === 'gallery');
  const mix = useDesignToolbarPopover('top', panel?.name === 'mix');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const toast = useToast();
  const adopted = group?.adoptedId === board;
  const showBar = overview || (board && context.canImplement);
  const refineGroup = base && options.length > 1 ? group : undefined;
  const refining = panel?.name === 'refine';
  useImperativeHandle(dismissRefinement, () => refining ? closeRefinement : null);
  // Only the option switcher may carry a draft to another target.
  if (refining && panel.current !== target) setPanel(undefined);
  const browsable = refining ? options.filter((id) => !context.scene[id].locked) : options;
  const disableBrowse = browsable.length < 2 || busy;

  function choose(id: string) {
    if (!refining) return onBrowse(id);
    const current = panel.board === id ? panel.original : id;
    setPanel({ ...panel, current });
    onBrowse(id, current);
  }

  function browse(offset: number) {
    if (board) choose(browsable[(browsable.indexOf(board) + offset + browsable.length) % browsable.length]);
  }

  function toggle(name: 'gallery' | 'mix', open: boolean) {
    setPanel((current) => open ? { name } : current?.name === name ? undefined : current);
    if (name === 'gallery' && open) onOverview();
  }

  function closeRefinement() {
    setPanel(undefined);
    focusCanvas();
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
  const bar = showBar && <div className="design-review-bar" data-design-toolbar>
    {group && <>
      <IconButton size="small" label={t('feature.design.review.prev')} disabled={disableBrowse} onClick={() => browse(-1)}>
        <ChevronLeft size={16} />
      </IconButton>
      <button type="button" className="design-review-action" aria-pressed={adopted} disabled={busy} onClick={() => onAdopt(!adopted)}>
        <Check size={14} />{t(adopted ? 'feature.design.review.undoAdopt' : 'feature.design.review.adopt')}
      </button>
      <IconButton size="small" label={t('feature.design.review.next')} disabled={disableBrowse} onClick={() => browse(1)}>
        <ChevronRight size={16} />
      </IconButton>
    </>}
    {overview && <Popover {...gallery} className="design-options-popover"
      onOpenChange={(open) => toggle('gallery', open)} onCloseAutoFocus={(event) => event.preventDefault()}
      contentLabel={t('feature.design.review.overview')}
      content={group && <DesignOptionGallery {...previews} group={group} board={board}
        onPick={(id) => { setPanel(undefined); onPick(id); }} />}>
      <IconButton size="small" label={t('feature.design.review.overview')} disabled={busy}><GalleryHorizontal size={16} /></IconButton>
    </Popover>}
    {context.canSend && group && board && base && options.length > 1 && <Popover {...mix} className="design-board-picker-popover"
      onOpenChange={(open) => toggle('mix', open)} contentLabel={t('feature.design.review.mix')}
      content={<DesignOptionMix key={base} {...previews} group={group} board={base} onSend={send} busy={busy} onHoverLayer={onHoverLayer} />}>
      <button type="button" className="design-review-secondary" disabled={busy}><Blend size={15} />{t('feature.design.review.mix')}</button>
    </Popover>}
    {board && context.canImplement && <IconButton size="small" label={t('feature.design.review.implement')} disabled={busy}
      onClick={() => void send(reviewMention(context, board) + ' ' + t('feature.design.review.implementationRequest'))}>
      <CodeXml size={16} />
    </IconButton>}
  </div>;
  return <>
    {context.canSend && target && <DesignRefinementAnchor {...anchor} open={refining}>
      {refining
        ? <DesignRefinement {...previews} group={refineGroup} target={target} base={base} onChange={choose}
          onSend={send} busy={busy} onClose={closeRefinement} />
        : <Button key={target} className="design-refine-trigger" icon={<Sparkles size={16} />} aria-haspopup="dialog" disabled={busy}
          onClick={() => setPanel({ name: 'refine', board, original: target, current: target })}>
          {t('feature.design.review.refine')}
        </Button>}
    </DesignRefinementAnchor>}
    {bar}
  </>;
}
