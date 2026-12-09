import { Play, Redo2, Undo2 } from 'lucide-react';
import { useRef } from 'react';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import { IconButton, playIconFeedback } from '@setsuna-desktop/renderer-ui';
import { designShortcutTitle, scrollDesignToolbar } from '../DesignTools.js';
import { DesignPublicationActions } from '../publication/DesignPublicationActions.js';
import type { DesignPublicationSource } from '../publication/use-design-publication.js';
import { DesignSettingsButton } from '../settings/DesignSettingsButton.js';
import type { DesignShortcuts } from '../settings/design-shortcuts.js';

type HistoryAction = 'undo' | 'redo';

/** Toolbar clicks and canvas shortcuts share the same document operation and feedback. */
export function useDesignHistoryActions(canUndo: boolean, canRedo: boolean, navigate: (action: HistoryAction) => Promise<boolean>) {
  const undoIcon = useRef<SVGSVGElement>(null);
  const redoIcon = useRef<SVGSVGElement>(null);
  const controls = { undo: { enabled: canUndo, icon: undoIcon }, redo: { enabled: canRedo, icon: redoIcon } };
  async function run(action: HistoryAction) {
    const { enabled, icon } = controls[action];
    const target = icon.current;
    if (enabled && await navigate(action)) playIconFeedback(target, action);
  }
  return { controls, run };
}

export function DesignToolbarActions({ visible, shortcuts, disabled, history, prototype, publication, translate: t }: Readonly<{
  visible: boolean;
  shortcuts: DesignShortcuts;
  disabled: boolean;
  history: ReturnType<typeof useDesignHistoryActions>;
  prototype: { interactive: boolean; play?(): void };
  publication?: DesignPublicationSource;
  translate: RendererTranslate;
}>) {
  const preview = t(prototype.interactive || !prototype.play ? 'feature.design.prototype.preview' : 'feature.design.prototype.previewBoard');
  const publicationBridge = publication?.client.assets.publication;
  return <div className="design-canvas__actions" role="group" aria-label={t('feature.design.canvasActions')}>
    <div className="design-canvas__action-buttons" onWheel={scrollDesignToolbar}>
      {([['undo', Undo2], ['redo', Redo2]] as const).map(([action, Icon]) => {
        const label = t(`feature.design.${action}`);
        return <IconButton key={action} label={label} title={designShortcutTitle(label, shortcuts.label(action))}
          aria-keyshortcuts={shortcuts.ariaBindings(action)} size="small" disabled={disabled || !history.controls[action].enabled}
          onClick={() => void history.run(action)}><Icon ref={history.controls[action].icon} size={16} aria-hidden="true" /></IconButton>;
      })}
      <IconButton label={preview} size="small" disabled={disabled || !prototype.play} onClick={prototype.play}><Play size={15} /></IconButton>
      {visible && publication && publicationBridge
        ? <DesignPublicationActions source={publication} bridge={publicationBridge} disabled={disabled} translate={t} /> : null}
    </div>
    <DesignSettingsButton visible={visible} translate={t} />
  </div>;
}
