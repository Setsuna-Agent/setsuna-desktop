import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import { Button, Popover } from '@setsuna-desktop/renderer-ui';
import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import type { CollaborationAgentConfiguration, CollaborationAgentIdentity } from '../contracts/index.js';
import { AgentAvatar } from './AgentAvatar.js';
import { translateCollaborationRoleName } from './messages.js';

export function CollaborationAgentInfo({ configuration, identity, modelLabel, modelIcon, translate: t }: Readonly<{
  configuration?: CollaborationAgentConfiguration;
  identity?: CollaborationAgentIdentity;
  modelLabel?: string;
  modelIcon?: ReactNode;
  translate: RendererTranslate;
}>) {
  if (!configuration && !modelLabel) return null;
  const roleLabel = configuration ? translateCollaborationRoleName(configuration.role, configuration.displayName, t) : undefined;
  const effort = configuration?.thinking === false
    ? t('feature.collaboration.agent.thinkingOff')
    : configuration?.reasoningEffort
      ? configuration.reasoningEffort.charAt(0).toUpperCase() + configuration.reasoningEffort.slice(1)
      : configuration?.thinking ? t('feature.collaboration.agent.thinkingOn') : undefined;
  const details = configuration ? (
    <div className="collaboration-agent-info__details">
      <header className="collaboration-agent-info__identity">
        {identity ? <AgentAvatar identity={identity} size={40} /> : null}
        <div className="collaboration-agent-info__identity-text">
          <h2>{roleLabel}</h2>
          {configuration.description ? <p>{configuration.description}</p> : null}
        </div>
      </header>
      {modelLabel || effort ? (
        <dl className="collaboration-agent-info__facts">
          {modelLabel ? (
            <div className="collaboration-agent-info__fact-model">
              <dt>{t('feature.collaboration.agent.model')}</dt>
              <dd>
                {modelIcon ? <span className="collaboration-agent-info__model-icon">{modelIcon}</span> : null}
                <span>{modelLabel}</span>
              </dd>
            </div>
          ) : null}
          {effort ? (
            <div>
              <dt>{t('feature.collaboration.agent.effort')}</dt>
              <dd><span className="collaboration-agent-info__effort-pill">{effort}</span></dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      {configuration.instructions ? (
        <section className="collaboration-agent-info__instructions">
          <h3>{t('feature.collaboration.settings.instructions')}</h3>
          <p>{configuration.instructions}</p>
        </section>
      ) : null}
    </div>
  ) : null;
  return (
    <span className="collaboration-agent-info">
      {configuration ? (
        <Popover placement="bottomLeft" contentLabel={t('feature.collaboration.agent.details')}
          className="collaboration-agent-info__popover"
          content={details}
        >
          <Button variant="ghost" size="small" className="collaboration-agent-info__role"
            title={t('feature.collaboration.agent.details')}>
            {identity ? <AgentAvatar identity={identity} size={14} /> : null}
            <span>{roleLabel}</span><ChevronDown size={12} aria-hidden="true" />
          </Button>
        </Popover>
      ) : null}
      {modelLabel ? (
        <span className="collaboration-agent-info__model" title={modelLabel}>
          {modelIcon ? <span className="collaboration-agent-info__model-icon">{modelIcon}</span> : null}
          <span className="collaboration-agent-info__model-name">{modelLabel}</span>
        </span>
      ) : null}
      {configuration?.thinking && effort ? <span className="collaboration-agent-info__effort" title={t('feature.collaboration.agent.effort')}>{effort}</span> : null}
    </span>
  );
}
