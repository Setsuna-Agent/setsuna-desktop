import { ArrowUpRight, Check, ChevronDown, Circle, CodeXml, Copy, Ellipsis, Eye, Frame, Globe, Group, Hand, Hash, ImageIcon, LibraryBig, ListChecks,
  MessageCircle, MessageSquare, MousePointer2, Paintbrush, Pencil, Pentagon, PenTool, Scan, Shapes, Signature, Slash, Square, Star, StickyNote, Trash2, Type, Ungroup, Variable, type LucideIcon } from 'lucide-react';
import { useRef, useState, type ReactElement, type ReactNode, type Ref, type WheelEvent } from 'react';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import { Dropdown, IconButton, type MenuItem } from '@setsuna-desktop/renderer-ui';
import { DesignToolWindow } from './canvas/DesignToolWindow.js';
import { designToolPlacements, useDesignToolbarMenu, type DesignToolPopoverPlacement } from './canvas/design-panel-position.js';
import type { DesignToolbarPosition } from './context/design-canvas-settings.js';
import type { DesignShortcuts } from './settings/design-shortcuts.js';
import type { DesignTool } from './use-design-canvas-gestures.js';

const navigationTools = [
  { id: 'select', icon: MousePointer2 },
  { id: 'hand', icon: Hand },
] as const;
const frame = { id: 'frame', icon: Frame } as const;
const shapeTools = [
  { id: 'rectangle', icon: Square },
  { id: 'line', icon: Slash },
  { id: 'arrow', icon: ArrowUpRight },
  { id: 'ellipse', icon: Circle },
  { id: 'polygon', icon: Pentagon },
  { id: 'star', icon: Star },
  { id: 'web', icon: Globe },
  { id: 'script', icon: CodeXml },
] as const;
const pen = { id: 'pen', icon: PenTool } as const;
const text = { id: 'text', icon: Type } as const;
const annotationTools = [
  { id: 'note', icon: StickyNote }, { id: 'callout', icon: MessageSquare },
  { id: 'number', icon: Hash }, { id: 'highlight', icon: Scan },
] as const;
const freehandTools = [
  { id: 'brush', icon: Paintbrush },
  { id: 'pencil', icon: Pencil },
] as const;
const imagePanel = { id: 'image', icon: ImageIcon, label: 'feature.design.addImage' } as const;
const panels = [
  { id: 'icon', icon: Shapes, label: 'feature.design.addIcon' },
  { id: 'variables', icon: Variable, label: 'feature.design.variables' },
  { id: 'library', icon: LibraryBig, label: 'feature.design.library' },
  { id: 'audit', icon: ListChecks, label: 'feature.design.audit' },
] as const;

type ToolPanelDefinition = typeof imagePanel | (typeof panels)[number];
export type DesignToolPanel = ToolPanelDefinition['id'];
export type DesignToolPanels = Readonly<{
  active: DesignToolPanel | undefined;
  content: ReactNode;
  onOpenChange(id: DesignToolPanel, open: boolean): void;
}>;
export type DesignToolSelectionActions = Readonly<{
  group?: () => void;
  ungroup?: () => void;
  duplicate(): void;
  delete?: () => void;
}>;

type ToolDefinition = Readonly<{ id: DesignTool; icon: LucideIcon }>;
type ToolControls = Readonly<{
  tool: DesignTool;
  disabled: boolean;
  shortcuts: DesignShortcuts;
  onChange(tool: DesignTool): void;
  translate: RendererTranslate;
}>;

export function scrollDesignToolbar(event: WheelEvent<HTMLDivElement>) {
  const { currentTarget, target } = event;
  if (target instanceof Node && currentTarget.contains(target)
    && !event.deltaX && !event.shiftKey && !event.ctrlKey && !event.metaKey) currentTarget.scrollLeft += event.deltaY;
}

export function DesignTools({ toolbarRef, tool, disabled, navigationDisabled, drawingMode, onToggleDrawing, onChange, toolPanels, annotations, selectionActions, position, shortcuts, translate: t }: ToolControls & Readonly<{
  toolbarRef?: Ref<HTMLDivElement>;
  drawingMode: boolean;
  navigationDisabled: boolean;
  onToggleDrawing(): void;
  toolPanels: DesignToolPanels;
  annotations: Readonly<{ visible: boolean; toggle(): void }>;
  selectionActions?: DesignToolSelectionActions;
  position: DesignToolbarPosition;
}>) {
  const controls = { tool, disabled, onChange, shortcuts, translate: t };
  const placement = designToolPlacements[position];
  const drawingLabel = t('feature.design.drawingMode');
  return <div ref={toolbarRef} className="design-tools" data-design-toolbar role="toolbar" aria-orientation={position === 'side' ? 'vertical' : 'horizontal'} aria-label={t('feature.design.tools')}
    onWheel={position === 'side' ? undefined : scrollDesignToolbar}>
    <ToolGroup {...controls} disabled={navigationDisabled} choices={navigationTools} placement={placement} label={t('feature.design.navigationTools')} />
    <ToolGroup {...controls} choices={shapeTools} placement={placement} label={t('feature.design.shapeTools')}
      panel={drawingMode ? undefined : { definition: imagePanel, state: toolPanels }} />
    <IconButton className="design-tools__drawing-toggle" size="small" label={drawingLabel} title={drawingLabel}
      aria-pressed={drawingMode} disabled={disabled} onClick={onToggleDrawing}>
      <Signature size={17} strokeWidth={1.8} />
    </IconButton>
    {drawingMode ? [pen, ...freehandTools].map((item) => <ToolButton key={item.id} {...controls} item={item} />) : null}
    <ToolButton {...controls} item={frame} />
    {!drawingMode ? <ToolButton {...controls} item={pen} /> : null}
    <ToolButton {...controls} item={text} />
    {!drawingMode && <ToolButton {...controls} item={{ id: 'comment', icon: MessageCircle }} />}
    {!drawingMode ? <ToolGroup {...controls} choices={annotationTools} placement={placement} label={t('feature.design.annotationTools')}
      menuDisabled={navigationDisabled} action={{
        key: 'annotation-visibility', label: t('feature.design.annotation.show'), checked: annotations.visible,
        icon: <ToolMenuIcon icon={Eye} selected={annotations.visible} />,
        extra: false, onClick: annotations.toggle,
      }} /> : null}
    {!drawingMode ? panels.map((panel) => <ToolPanelPopover key={panel.id} definition={panel} state={toolPanels} placement={placement} translate={t}>
      <IconButton size="small" label={t(panel.label)} disabled={panel.id === 'audit' ? navigationDisabled : disabled}><panel.icon size={17} strokeWidth={1.8} /></IconButton>
    </ToolPanelPopover>) : null}
    {selectionActions && <SelectionMenu actions={selectionActions} placement={placement} disabled={disabled} translate={t} />}
  </div>;
}

function SelectionMenu({ actions, placement, disabled, translate: t }: Readonly<{
  actions: DesignToolSelectionActions;
  placement: DesignToolPopoverPlacement;
  disabled: boolean;
  translate: RendererTranslate;
}>) {
  const menu = useDesignToolbarMenu(placement);
  return <Dropdown {...menu} disabled={disabled} menu={{ items: [
    actions.ungroup || actions.group ? {
      key: 'group', label: t(actions.ungroup ? 'feature.design.ungroup' : 'feature.design.groupSelection'),
      icon: actions.ungroup ? <Ungroup size={15} /> : <Group size={15} />,
      onClick: actions.ungroup ?? actions.group, disabled,
    } : null,
    { key: 'duplicate', label: t('feature.design.duplicate'), icon: <Copy size={15} />, disabled, onClick: actions.duplicate },
    { key: 'delete', label: t('feature.design.delete'), icon: <Trash2 size={15} />, danger: true, disabled, onClick: actions.delete },
  ] }}>
    <IconButton label={t('feature.design.layerActions')} size="small" disabled={disabled}><Ellipsis size={17} /></IconButton>
  </Dropdown>;
}

function ToolButton({ item: { id, icon: Icon }, tool, disabled, onChange, shortcuts, translate: t }: ToolControls & Readonly<{ item: ToolDefinition }>) {
  const label = t(`feature.design.tool.${id}`);
  return <IconButton size="small" label={label} title={designShortcutTitle(label, shortcuts.label(`tool.${id}`))}
    aria-pressed={tool === id} aria-keyshortcuts={shortcuts.ariaBindings(`tool.${id}`)} disabled={disabled} onClick={() => onChange(id)}>
    <Icon size={17} strokeWidth={1.8} />
  </IconButton>;
}

function ToolGroup({ choices, label, panel, action, menuDisabled, placement, ...controls }: ToolControls & Readonly<{
  choices: readonly [ToolDefinition, ...ToolDefinition[]];
  label: string;
  panel?: Readonly<{ definition: ToolPanelDefinition; state: DesignToolPanels }>;
  action?: MenuItem;
  menuDisabled?: boolean;
  placement: DesignToolPopoverPlacement;
}>) {
  const { tool, disabled, onChange, shortcuts, translate: t } = controls;
  const [last, setLast] = useState(choices[0]);
  const menuPosition = useDesignToolbarMenu(placement);
  const picked = useRef(false);
  const active = choices.find(({ id }) => tool === id);
  if (active && active !== last) setLast(active);
  const primary = active ?? last;
  const panelOpen = Boolean(panel && panel.state.active === panel.definition.id);
  const menuUnavailable = menuDisabled ?? disabled;

  const menu = <Dropdown {...menuPosition} disabled={menuUnavailable || panelOpen} rootClassName="sd-menu-surface--neutral"
    onOpenChange={(open) => {
      menuPosition.onOpenChange(open);
      if (open) picked.current = false;
    }}
    onCloseAutoFocus={(event) => { if (picked.current) event.preventDefault(); }}
    menu={{ selectedKeys: [primary.id], items: [
      ...choices.map(({ id, icon: Icon }) => ({
        key: id, label: t(`feature.design.tool.${id}`), disabled,
        icon: <ToolMenuIcon icon={Icon} selected={id === primary.id} />,
        extra: <ToolMenuShortcut shortcut={shortcuts.label(`tool.${id}`)} />,
        onClick: () => { picked.current = true; onChange(id); },
      })),
      panel ? {
        key: panel.definition.id, label: t(panel.definition.label), disabled,
        icon: <ToolMenuIcon icon={panel.definition.icon} />,
        extra: <ToolMenuShortcut shortcut={shortcuts.label(panel.definition.id)} />,
        onClick: () => { picked.current = true; panel.state.onOpenChange(panel.definition.id, true); },
      } : null,
      action ? { key: 'tool-action-divider', type: 'divider' } : null,
      action ?? null,
    ] }}>
    <IconButton className="design-tools__menu-trigger" size="small" label={label} disabled={menuUnavailable}
      aria-expanded={menuPosition.open || panelOpen} aria-haspopup={panelOpen ? 'dialog' : 'menu'}><ChevronDown size={12} /></IconButton>
  </Dropdown>;

  return <div className="design-tools__split">
    <ToolButton {...controls} item={primary} />
    {panel ? <ToolPanelPopover {...panel} fromMenu placement={placement} translate={t}>{menu}</ToolPanelPopover> : menu}
  </div>;
}

export function designShortcutTitle(label: string, shortcut?: string): string {
  return shortcut ? `${label} (${shortcut})` : label;
}

function ToolMenuIcon({ icon: Icon, selected }: Readonly<{ icon: LucideIcon; selected?: boolean }>) {
  return <span className="design-tools__menu-icon" aria-hidden="true">
    {selected ? <Check size={14} /> : null}
    <Icon size={15} />
  </span>;
}

function ToolMenuShortcut({ shortcut }: Readonly<{ shortcut?: string }>) {
  return shortcut ? <span className="sd-menu__extra design-tools__menu-shortcut" aria-hidden="true">{shortcut}</span> : null;
}

function ToolPanelPopover({ definition: { id, label }, state, fromMenu, placement, translate: t, children }: Readonly<{
  definition: ToolPanelDefinition;
  state: DesignToolPanels;
  fromMenu?: boolean;
  placement: DesignToolPopoverPlacement;
  translate: RendererTranslate;
  children: ReactElement;
}>) {
  const open = state.active === id;
  return <DesignToolWindow placement={placement} kind={id} open={open} translate={t}
    onOpenChange={(next) => {
      // The shared trigger opens the menu first. Only selecting its item opens the panel.
      if (!next || !fromMenu) state.onOpenChange(id, next);
    }}
    onCloseAutoFocus={(event) => {
      // Keep focus in the newly opened panel when switching tools.
      if (state.active && state.active !== id) event.preventDefault();
    }}
    contentLabel={t(label)} content={state.content}>
    {children}
  </DesignToolWindow>;
}
