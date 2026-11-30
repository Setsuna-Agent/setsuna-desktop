import { createContext, Fragment, useContext, type ReactNode } from 'react';
import { MessageSquare } from 'lucide-react';
import { parseThreadMentions, type RuntimeThreadReference } from '@setsuna-desktop/contracts';
import { ChatInlineReference } from '../references/ChatInlineReference.js';
import { CollaborationAgentReferenceText } from './CollaborationAgentReference.js';

const Navigation = createContext<((threadId: string) => void) | undefined>(undefined);
export const ThreadReferenceNavigation = Navigation.Provider;

export function ThreadReferenceLabel({ thread, onOpen }: {
  thread: RuntimeThreadReference;
  onOpen?(threadId: string): void;
}) {
  const label = thread.title || thread.id;
  return <ChatInlineReference
    icon={<MessageSquare size={14} />}
    label={label}
    onActivate={onOpen && (() => onOpen(thread.id))}
    title={label}
  />;
}

export function ThreadReferenceText({ content }: { content: string }) {
  const onOpen = useContext(Navigation);
  const parts: ReactNode[] = [];
  let offset = 0;
  for (const mention of parseThreadMentions(content)) {
    parts.push(<CollaborationAgentReferenceText key={`text:${offset}`} content={content.slice(offset, mention.start)} />);
    parts.push(<ThreadReferenceLabel key={`thread:${mention.start}`} thread={mention.thread} onOpen={onOpen} />);
    offset = mention.end;
  }
  parts.push(<CollaborationAgentReferenceText key={`text:${offset}`} content={content.slice(offset)} />);
  return <Fragment>{parts}</Fragment>;
}
