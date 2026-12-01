import { parseCollaborationAgentMentions } from '@setsuna-desktop/feature-collaboration/contracts';
import { createContext, Fragment, useContext, type ReactNode } from 'react';
import { CollaborationFeatureAvatar } from '../../../composition/CollaborationFeatureBoundary.js';
import { ChatInlineReference } from '../references/ChatInlineReference.js';
import { DesignSelectionText } from './DesignSelectionReference.js';
import { useChatAgentRole } from './useChatAgentMentions.js';

const Navigation = createContext<((role: string) => void) | undefined>(undefined);
export const CollaborationAgentReferenceNavigation = Navigation.Provider;

export function CollaborationAgentReferenceLabel({ role, displayName = role, onOpen }: {
  role: string;
  displayName?: string;
  onOpen?(role: string): void;
}) {
  const avatar = useChatAgentRole(role)?.avatar;
  return (
    <ChatInlineReference
      icon={<CollaborationFeatureAvatar identity={{ displayName, avatarSeed: role, avatar }} size={14} />}
      label={displayName}
      title={displayName}
      onActivate={onOpen && (() => onOpen(role))}
    />
  );
}

export function CollaborationAgentReferenceText({ content }: { content: string }) {
  const onOpen = useContext(Navigation);
  const parts: ReactNode[] = [];
  let offset = 0;
  for (const { role, displayName, start, end } of parseCollaborationAgentMentions(content)) {
    parts.push(<DesignSelectionText key={`text:${offset}`} content={content.slice(offset, start)} />);
    parts.push(<CollaborationAgentReferenceLabel key={`role:${start}`} role={role} displayName={displayName} onOpen={onOpen} />);
    offset = end;
  }
  parts.push(<DesignSelectionText key={`text:${offset}`} content={content.slice(offset)} />);
  return <Fragment>{parts}</Fragment>;
}
