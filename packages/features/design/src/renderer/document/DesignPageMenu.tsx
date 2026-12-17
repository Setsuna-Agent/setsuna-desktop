import { Hash } from 'lucide-react';
import { Dropdown } from '@setsuna-desktop/renderer-ui';
import type { DesignPage } from '../../contracts/document/pages.js';

export type DesignPageNavigation = Readonly<{
  current: DesignPage;
  pages: readonly DesignPage[];
  disabled: boolean;
  select(id: string): void;
}>;

export function DesignPageMenu({ navigation, disabled }: Readonly<{ navigation: DesignPageNavigation; disabled: boolean }>) {
  const { current, pages, select } = navigation;
  if (pages.length < 2) return null;
  const unavailable = disabled || navigation.disabled;
  const items = pages.map(({ id, name }) => ({
    key: id, label: name, onClick: () => { if (id !== current.id) select(id); },
  }));
  return <Dropdown placement="topLeft" disabled={unavailable} menu={{ items, selectedKeys: [current.id] }}>
    <button type="button" className="design-canvas__pages" disabled={unavailable} title={current.name}>
      <Hash size={14} aria-hidden="true" />
      <span>{current.name}</span>
    </button>
  </Dropdown>;
}
