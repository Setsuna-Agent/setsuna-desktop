import { Slot, ContextMenu, DropdownMenu } from 'radix-ui';
import { Check, ChevronRight, Search, X } from 'lucide-react';
import { forwardRef, useEffect, useLayoutEffect, useRef, useState, type DOMAttributes, type FocusEvent, type HTMLAttributes, type KeyboardEvent, type ReactElement, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { TextField } from './fields.js';
import { useUiLabels } from './locale.js';
import { floatingPlacement, overlayContainer, type Placement } from './portal.js';
import { cn } from './utils.js';
import { MenuSurface } from './menu-surface.js';
import { Tooltip } from './popover.js';

const SEARCHABLE_MENU = 'sd-searchable-menu sd-menu-surface--neutral';
const ENABLED_MENU_ROW = ':is([role="menuitem"], [role="menuitemcheckbox"]):not([data-disabled])';
const MENU_JUMP_BUTTON = ':scope > .sd-searchable-menu__rail > button';

type MenuSearch = Readonly<{
  inputRef: RefObject<HTMLInputElement>;
  label: string;
  value: string;
  onChange(value: string): void;
  activateFirstOnEnter?: boolean;
  scrollToSelectedOnOpen?: boolean;
  navigation?: Readonly<{
    label: string;
    sections: readonly Readonly<{ key: string; label: string; icon: ReactNode }>[];
  }>;
}>;

export type MenuAction = { key: string; domEvent: Event };
export type MenuItem = {
  key?: string; type?: 'divider' | 'group'; label?: ReactNode; icon?: ReactNode;
  className?: string; extra?: ReactNode; danger?: boolean; disabled?: boolean; checked?: boolean; children?: (MenuItem | null | false)[];
  submenuClassName?: string;
  submenuSearch?: MenuSearch;
  /** Optional control (such as search) before the submenu's roving menu items. */
  submenuInitialFocusRef?: RefObject<HTMLElement>;
  tooltip?: ReactNode;
  tooltipClassName?: string;
  hover?: Pick<DOMAttributes<HTMLElement>, 'onPointerEnter' | 'onPointerLeave'>;
  onClick?(action: MenuAction): void;
};
export type MenuProps = {
  items?: (MenuItem | null | false)[];
  selectedKeys?: string[];
  onClick?(action: MenuAction): void;
};
export type DropdownProps = Omit<HTMLAttributes<HTMLElement>, 'children'> & {
  /** Preserve an outer overlay's state when triggers share the same DOM element. */
  'data-overlay-open'?: '';
  children: ReactElement;
  menu: MenuProps;
  disabled?: boolean;
  /** Let a portalled menu inside a dialog own focus and scroll isolation while open. */
  modal?: boolean;
  open?: boolean;
  onOpenChange?(open: boolean): void;
  onCloseAutoFocus?(event: Event): void;
  placement?: Placement;
  trigger?: ('click' | 'contextMenu')[];
  className?: string;
  rootClassName?: string;
  search?: MenuSearch;
  /** Optional search or other control before this menu's roving rows. */
  initialFocusRef?: RefObject<HTMLElement>;
  align?: { offset?: number[] };
  popupRender?(menu: ReactNode): ReactNode;
};

/** Shared menu presentation; Radix supplies nested menus, roving focus and typeahead. */
export const Dropdown = forwardRef<HTMLElement, DropdownProps>(function Dropdown({ children, menu, disabled, modal = false, open, onOpenChange, onCloseAutoFocus, placement, trigger, rootClassName, search, initialFocusRef, className, align, popupRender, ...triggerProps }, ref) {
  const keyboardInteraction = useRef(false);
  const context = trigger?.includes('contextMenu') ?? false;
  const [internalOpen, setInternalOpen] = useState(false);
  const actualOpen = context ? internalOpen : open ?? internalOpen;
  const changeOpen = (next: boolean) => {
    setInternalOpen(next);
    onOpenChange?.(next);
  };
  // Radix data-state can belong to a nested tooltip. Keep overlay activation independent.
  const overlayOpen = actualOpen ? '' : triggerProps['data-overlay-open'];
  const rows = <MenuItems menu={menu} context={context} />;
  const body = search ? <MenuSearchContent search={search}>{rows}</MenuSearchContent> : rows;
  const contents = popupRender ? popupRender(body) : body;
  const classes = cn('sd-menu', search && SEARCHABLE_MENU, rootClassName, className);
  const focusRef = search?.inputRef ?? initialFocusRef;
  if (context) return <ContextMenu.Root onOpenChange={changeOpen} modal={modal}>
    <ContextMenu.Trigger asChild disabled={disabled}><Slot.Root {...triggerProps} data-overlay-open={overlayOpen} ref={ref}>{children}</Slot.Root></ContextMenu.Trigger>
    <ContextMenu.Portal container={overlayContainer()}><ContextMenu.Content asChild className={classes} collisionPadding={8} onCloseAutoFocus={onCloseAutoFocus}><MenuSurface
      onFocus={(event) => focusMenuControl(event, focusRef?.current)}
      onKeyDownCapture={(event) => handleMenuControlNavigation(event, focusRef?.current)}>{contents}</MenuSurface></ContextMenu.Content></ContextMenu.Portal>
  </ContextMenu.Root>;
  return <DropdownMenu.Root open={actualOpen} onOpenChange={changeOpen} modal={modal}>
    <DropdownMenu.Trigger asChild disabled={disabled}>
      <Slot.Root {...triggerProps} data-overlay-open={overlayOpen} ref={ref}
        onPointerDownCapture={(event) => { keyboardInteraction.current = false; triggerProps.onPointerDownCapture?.(event); }}
        onKeyDownCapture={(event) => { keyboardInteraction.current = true; triggerProps.onKeyDownCapture?.(event); }}>
        {children}
      </Slot.Root>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal container={overlayContainer()}>
      <DropdownMenu.Content asChild {...floatingPlacement(placement)} sideOffset={align?.offset?.[1] ?? 6} alignOffset={align?.offset?.[0]} collisionPadding={8} className={classes}
        onFocus={(event) => focusMenuControl(event, focusRef?.current)}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event);
          // Pointer selection must not refocus the trigger and leave a focus ring or tooltip.
          if (!keyboardInteraction.current) event.preventDefault();
        }}>
        <MenuSurface
          onPointerDownCapture={() => { keyboardInteraction.current = false; }}
          onKeyDownCapture={(event) => { keyboardInteraction.current = true; handleMenuControlNavigation(event, focusRef?.current); }}>
          {contents}
        </MenuSurface>
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
});

function MenuItems({ menu, context }: { menu: MenuProps; context: boolean }) {
  const ui = context ? ContextMenu : DropdownMenu;
  return <>{menu.items?.map((item, index) => {
    if (!item) return null;
    const key = item.key ?? String(index);
    if (item.type === 'divider') return <ui.Separator key={key} className="sd-menu__separator" />;
    if (item.type === 'group') return <ui.Group key={key} data-menu-group={item.key} className={item.className}>{item.label != null ? <ui.Label className="sd-menu__label">{item.label}</ui.Label> : null}<MenuItems context={context} menu={{ ...menu, items: item.children }} /></ui.Group>;
    const selected = item.checked ?? menu.selectedKeys?.includes(key);
    const content = <>
      {item.icon ? <span className="sd-menu__icon">{item.icon}</span> : null}
      <span className="sd-menu__text">{item.label}</span>
      {item.extra ?? (selected ? <Check size={14} className="sd-menu__extra" /> : null)}
    </>;
    if (item.children) {
      const focusRef = item.submenuSearch?.inputRef ?? item.submenuInitialFocusRef;
      const rows = <MenuItems context={context} menu={{ ...menu, items: item.children }} />;
      return <ui.Sub key={key}>
        <ui.SubTrigger disabled={item.disabled} className={cn('sd-menu__item', item.className)}>{content}<ChevronRight size={13} /></ui.SubTrigger>
        <ui.Portal container={overlayContainer()}>
          {/* Align the first row with its trigger, accounting for the surface's 8px padding and 1px border. */}
          <ui.SubContent asChild className={cn('sd-menu', item.submenuSearch && SEARCHABLE_MENU, item.submenuClassName)} sideOffset={4} alignOffset={-9} collisionPadding={8}
            onFocus={(event) => focusMenuControl(event, focusRef?.current)}
            onKeyDownCapture={(event) => handleMenuControlNavigation(event, focusRef?.current)}>
            <MenuSurface>{item.submenuSearch ? <MenuSearchContent search={item.submenuSearch}>{rows}</MenuSearchContent> : rows}</MenuSurface>
          </ui.SubContent>
        </ui.Portal>
      </ui.Sub>;
    }
    const rowProps = {
      className: cn('sd-menu__item', item.className, selected && 'is-selected', item.danger && 'is-danger'), disabled: item.disabled,
      ...(item.disabled ? undefined : item.hover),
      onSelect(event: Event) { const action = { key, domEvent: event }; item.onClick?.(action); menu.onClick?.(action); },
    };
    const row = item.checked === undefined ? <ui.Item key={key} {...rowProps}>{content}</ui.Item>
      : <ui.CheckboxItem key={key} {...rowProps} checked={item.checked}>{content}</ui.CheckboxItem>;
    return item.tooltip ? <Tooltip key={key} title={item.tooltip} className={item.tooltipClassName} placement="right" mouseEnterDelay={0.35}>{row}</Tooltip> : row;
  })}</>;
}

function MenuSearchContent({ search, children }: { search: MenuSearch; children: ReactNode }) {
  const listRef = useRef<HTMLDivElement>(null);
  const pendingGroup = useRef<string | null>(null);
  const { clearSearch } = useUiLabels();
  const { navigation } = search;

  useLayoutEffect(() => {
    if (!search.scrollToSelectedOnOpen) return;
    const list = listRef.current;
    const selected = list?.querySelector<HTMLElement>('.sd-menu__item.is-selected');
    if (!list || !selected) return;
    // Radix sets the available height during placement. Scroll only this list and keep search focused.
    const frame = requestAnimationFrame(() => {
      list.scrollTop = selected.offsetTop - (list.clientHeight - selected.offsetHeight) / 2;
    });
    return () => cancelAnimationFrame(frame);
  }, [search.scrollToSelectedOnOpen]);

  useLayoutEffect(() => {
    if (search.value || pendingGroup.current === null) return;
    scrollToMenuGroup(listRef.current, pendingGroup.current);
    pendingGroup.current = null;
  }, [search.value]);

  function changeQuery(value: string) {
    pendingGroup.current = null;
    search.onChange(value);
    if (listRef.current) listRef.current.scrollTop = 0;
  }

  function jumpToGroup(key: string) {
    if (search.value) {
      // The destination may be filtered out until the full list renders again.
      pendingGroup.current = key;
      search.onChange('');
    } else {
      scrollToMenuGroup(listRef.current, key);
    }
  }

  function navigateRail(event: KeyboardEvent<HTMLButtonElement>) {
    const { key, currentTarget: button, shiftKey } = event;
    if (key === 'Escape' || key === 'ArrowLeft') return;
    event.stopPropagation();
    if (!['Tab', 'ArrowUp', 'ArrowDown', 'ArrowRight'].includes(key)) return;
    event.preventDefault();
    if (key === 'ArrowRight') {
      search.inputRef.current?.focus({ preventScroll: true });
      return;
    }
    const backwards = key === 'ArrowUp' || (key === 'Tab' && shiftKey);
    const next = backwards ? button.previousElementSibling : button.nextElementSibling;
    if (next instanceof HTMLButtonElement) {
      next.focus();
    } else if (key === 'Tab') {
      const rows = listRef.current?.querySelectorAll<HTMLElement>(ENABLED_MENU_ROW);
      if (backwards && rows?.length) rows[rows.length - 1].focus();
      else search.inputRef.current?.focus({ preventScroll: true });
    }
  }

  return <>
    {navigation && navigation.sections.length > 0 ? (
      <div className="sd-searchable-menu__rail" role="group" aria-label={navigation.label}>
        {navigation.sections.map(({ key, label, icon }) => (
          <button key={key} type="button" className="sd-searchable-menu__jump" aria-label={label} title={label}
            onClick={() => jumpToGroup(key)} onKeyDown={navigateRail}>
            {icon}
          </button>
        ))}
      </div>
    ) : null}
    <div className="sd-searchable-menu__search">
      <TextField ref={search.inputRef} appearance="search" leadingIcon={<Search size={14} />}
        aria-label={search.label} placeholder={search.label} value={search.value}
        onChange={(event) => changeQuery(event.currentTarget.value)} onKeyDown={(event) => navigateSearch(event, search.activateFirstOnEnter)} />
      {search.value ? (
        <button type="button" className="sd-searchable-menu__clear" aria-label={clearSearch} title={clearSearch} tabIndex={-1}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => { changeQuery(''); search.inputRef.current?.focus({ preventScroll: true }); }}>
          <X size={12} strokeWidth={1.5} aria-hidden="true" />
        </button>
      ) : null}
    </div>
    <div className="sd-searchable-menu__list" ref={listRef}>{children}</div>
  </>;
}

function scrollToMenuGroup(list: HTMLDivElement | null, key: string) {
  if (!list) return;
  const group = Array.from(list.querySelectorAll<HTMLElement>(':scope > [data-menu-group]'))
    .find((group) => group.dataset.menuGroup === key);
  if (group) list.scrollTop = group.offsetTop;
}

function navigateSearch(event: KeyboardEvent<HTMLInputElement>, activateFirstOnEnter = true) {
  // The input handles text and IME, while Radix handles dismissal and roving row focus.
  if (event.key === 'Escape' && !event.nativeEvent.isComposing) return;
  event.stopPropagation();
  if (event.nativeEvent.isComposing || !['ArrowDown', 'ArrowUp', 'Enter', 'Tab'].includes(event.key)) return;
  event.preventDefault();
  if (event.key === 'Enter' && !activateFirstOnEnter) return;
  const menu = event.currentTarget.closest('[role="menu"]');
  const reverseTab = event.key === 'Tab' && event.shiftKey;
  if (reverseTab) {
    const jump = menu?.querySelector<HTMLButtonElement>(`${MENU_JUMP_BUTTON}:last-child`);
    if (jump) {
      jump.focus();
      return;
    }
  }
  const rows = menu?.querySelectorAll<HTMLElement>(ENABLED_MENU_ROW);
  const fromEnd = event.key === 'ArrowUp' || reverseTab;
  const row = fromEnd ? rows?.[rows.length - 1] : rows?.[0];
  if (event.key === 'Enter') row?.click();
  else row?.focus();
}

function focusMenuControl(event: FocusEvent<HTMLElement>, control?: HTMLElement | null) {
  if (event.target !== event.currentTarget || !control) return;
  // Redirect initial focus without stealing it from a row inside the menu.
  event.preventDefault();
  control.focus({ preventScroll: true });
}

function handleMenuControlNavigation(event: KeyboardEvent<HTMLDivElement>, control?: HTMLElement | null) {
  if (!control || event.nativeEvent.isComposing || !(event.target instanceof HTMLElement)) return;
  const row = event.target.closest('[role="menuitem"], [role="menuitemcheckbox"]');
  if (!row || row.closest('[role="menu"]') !== event.currentTarget) return;
  const firstRow = event.currentTarget.querySelector(ENABLED_MENU_ROW);
  if (event.key !== 'Tab' && !(event.key === 'ArrowUp' && row === firstRow)) return;
  // Capture before Radix's roving focus consumes Tab or schedules ArrowUp focus.
  event.preventDefault();
  event.stopPropagation();
  const jump = event.key === 'Tab' && !event.shiftKey ? event.currentTarget.querySelector<HTMLButtonElement>(MENU_JUMP_BUTTON) : null;
  if (jump) jump.focus();
  else control.focus({ preventScroll: true });
}

/** Electron file and editor surfaces report viewport coordinates instead of a DOM trigger. */
export function PointMenu({ x, y, menu, modal = false, onClose, onCloseAutoFocus }: {
  x: number;
  y: number;
  menu: MenuProps;
  modal?: boolean;
  onClose(): void;
  onCloseAutoFocus?(event: Event): void;
}) {
  const returnFocus = useRef(document.activeElement as HTMLElement | null);
  const interactedOutside = useRef(false);
  useEffect(() => {
    window.addEventListener('resize', onClose);
    return () => window.removeEventListener('resize', onClose);
  }, [onClose]);
  const container = overlayContainer();
  if (!container) return null;
  return createPortal(
    <DropdownMenu.Root open onOpenChange={(open) => { if (!open) onClose(); }} modal={modal}>
      <DropdownMenu.Trigger asChild>
        <span aria-hidden="true" tabIndex={-1} style={{ position: 'fixed', left: x, top: y, width: 0, height: 0 }} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={container}>
        <DropdownMenu.Content asChild className="sd-menu" align="start" sideOffset={2} collisionPadding={8}
          onInteractOutside={() => { interactedOutside.current = true; }}
          onCloseAutoFocus={(event) => {
            // FocusScope closes asynchronously. A new right-click target or menu
            // already owns focus, so restoring the old target would dismiss it.
            if (interactedOutside.current || document.activeElement?.closest('[role="menu"]')) {
              event.preventDefault();
              return;
            }
            onCloseAutoFocus?.(event);
            if (event.defaultPrevented) return;
            event.preventDefault();
            returnFocus.current?.focus({ preventScroll: true });
          }}>
          <MenuSurface><MenuItems menu={menu} context={false} /></MenuSurface>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>, container,
  );
}
