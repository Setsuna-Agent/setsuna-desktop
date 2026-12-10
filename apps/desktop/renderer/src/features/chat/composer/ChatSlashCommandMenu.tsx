import { Button, ProgressRing } from '@setsuna-desktop/renderer-ui';
import type { RuntimePluginSummary, RuntimeSkillSummary } from '@setsuna-desktop/contracts';

import {
  CheckSquare,
  MessageSquare,
  Paperclip,
  Scan,
  ScanLine,
  ShieldCheck,
  Goal as GoalIcon,
  Trash2,
  Zap,
} from 'lucide-react';
import { useI18n, type Translate } from '../../../shared/i18n/I18nProvider.js';
import { SkillIcon } from '../../../shared/ui/SkillIcon.js';
import { PluginIcon } from '../../../shared/ui/PluginIcon.js';
import { ShortcutHint } from '../../../shared/ui/ShortcutTooltip.js';
import { createSlashCommandMenuSections } from './chatSlashCommandSections.js';
import { useActiveOptionScroll } from './useActiveOptionScroll.js';

export type SlashCommandMenuItem =
  | { key: string; kind: 'plugin'; plugin: RuntimePluginSummary }
  | ({
      description?: string;
      disabled?: boolean;
      key: string;
      kind: 'action';
      loading?: boolean;
      progressPercent?: number;
      title: string;
    } & (
      | { type: 'attachment' | 'clear-context' | 'compact-context' | 'goal' | 'review' | 'side-chat' }
      | { type: 'screenshot'; hideWindow: boolean }
    ))
  | {
      description?: string;
      key: string;
      kind: 'model';
      title: string;
    }
  | {
      key: string;
      kind: 'skill';
      skill: RuntimeSkillSummary;
      pluginName?: string;
    };

export function ChatSlashCommandMenu({
  activeIndex,
  compact = false,
  items,
  onHover,
  onSelect,
}: {
  activeIndex: number;
  compact?: boolean;
  items: SlashCommandMenuItem[];
  onHover: (index: number) => void;
  onSelect: (item: SlashCommandMenuItem) => void;
}) {
  const { t } = useI18n();
  const { activeOptionRef, scrollContainerRef } = useActiveOptionScroll<HTMLDivElement, HTMLButtonElement>(items[activeIndex]?.key);
  const sections = createSlashCommandMenuSections(items);

  return (
    <div className="chat-command-menu" role="listbox" aria-label={t('chat.command.label')}>
      <div ref={scrollContainerRef} className="chat-command-menu__list">
        {items.length ? (
          sections.map((section) => {
            const sectionLabel = section.id === 'skills' ? t('chat.command.skill') : section.id === 'plugins' ? t('chat.command.installedPlugins') : t('chat.command.label');
            return (
              <div
                key={`${section.id}:${section.items[0]?.item.key ?? 'empty'}`}
                role="group"
                aria-label={sectionLabel}
              >
                {!compact || sections.length > 1 ? <div className="chat-command-menu__title">{sectionLabel}</div> : null}
                {section.items.map(({ index, item }) => {
                  const { title, description, source } = slashOption(item, t);
                  return (
                    <Button variant="ghost"
                      ref={index === activeIndex ? activeOptionRef : undefined}
                      key={item.key}
                      type="button"
                      className={`chat-command-menu__item ${index === activeIndex ? 'is-active' : ''}`}
                      disabled={item.kind === 'action' && item.disabled}
                      role="option"
                      aria-selected={index === activeIndex}
                      onMouseDown={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        onSelect(item);
                      }}
                      onMouseMove={() => onHover(index)}
                    >
                      <SlashCommandIcon item={item} />
                      <span className="chat-command-menu__item-main">
                        <span className="chat-command-menu__item-title" title={title}>{title}</span>
                        {item.kind === 'action' && item.type === 'screenshot'
                          ? <ShortcutHint className="chat-command-menu__item-desc" commandId={item.hideWindow ? 'chat.hideWindowScreenshot' : 'chat.screenshot'} />
                          : description && <span className="chat-command-menu__item-desc" title={description}>{description}</span>}
                      </span>
                      {source ? <span className="chat-command-menu__item-scope" title={source}>{source}</span> : null}
                    </Button>
                  );
                })}
              </div>
            );
          })
        ) : (
          <div className="chat-command-menu__state">{t('chat.command.noMatch')}</div>
        )}
      </div>
    </div>
  );
}

function sourceLabel(name: string | undefined, t: Translate) {
  const label = name?.trim();
  return label?.toLowerCase() === 'local' ? t('chat.command.local') : label;
}

function slashOption(item: SlashCommandMenuItem, t: Translate): { title: string; description?: string; source?: string } {
  if (item.kind === 'plugin') {
    const { name, description, id, publisher } = item.plugin;
    return {
      title: name, description: description ?? id,
      source: sourceLabel(publisher, t),
    };
  }
  if (item.kind !== 'skill') return { title: item.title, description: item.description };

  const { skill, pluginName } = item;
  const missing = (skill.mcpDependencies ?? []).filter((dependency) => dependency.status !== 'ready').length
    + (skill.dependencyErrors?.length ? 1 : 0);
  const description = missing
    ? [t('chat.command.mcpRequired', { count: missing }), skill.description].filter(Boolean).join(' · ')
    : skill.description;
  let source = t('chat.command.builtIn');
  if (skill.kind === 'user') source = t('chat.command.local');
  if (skill.kind === 'plugin') source = sourceLabel(pluginName, t) || t('chat.command.plugin');
  return { title: skill.name, description, source };
}

function SlashCommandIcon({ item }: { item: SlashCommandMenuItem }) {
  const iconClassName = 'chat-command-menu__item-icon';
  if (item.kind === 'plugin') return <PluginIcon name={item.plugin.icon} iconImage={item.plugin.iconImage} pluginId={item.plugin.id} variant="inline" className={iconClassName} />;
  if (item.kind === 'skill') {
    return <SkillIcon variant="inline" className={iconClassName} />;
  }
  if (item.kind === 'model') return <Zap className={iconClassName} fill="currentColor" strokeWidth={0} />;
  if (item.type === 'attachment') return <Paperclip className={iconClassName} />;
  if (item.type === 'screenshot') {
    return item.hideWindow ? (
      <Scan className={iconClassName} aria-hidden="true">
        <path d="M12 6v11 M7 12l5 5 5-5" />
      </Scan>
    ) : <ScanLine className={iconClassName} aria-hidden="true" />;
  }
  if (item.type === 'goal') return <GoalIcon className={iconClassName} />;
  if (item.type === 'review') return <ShieldCheck className={iconClassName} />;
  if (item.type === 'side-chat') return <MessageSquare className={iconClassName} />;
  if (item.type === 'compact-context') {
    return (
      <ProgressRing
        className={`${iconClassName} chat-command-progress-icon`}
        percent={Math.min(100, Math.max(0, Math.round(Number(item.progressPercent || 0))))}
        strokeWidth={18}
      />
    );
  }
  if (item.type === 'clear-context') return <Trash2 className={iconClassName} />;
  return <CheckSquare className={iconClassName} />;
}
