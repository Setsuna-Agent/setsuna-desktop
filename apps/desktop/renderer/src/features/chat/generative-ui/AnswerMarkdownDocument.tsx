import type { RuntimeMessage } from '@setsuna-desktop/contracts';
import { ProgramBlock, ProgramUnavailable } from './ProgramBlock.js';
import { createContext, useContext, useMemo, type HTMLAttributes } from 'react';
import ReactMarkdown, { type ExtraProps } from 'react-markdown';
import { markdownComponents, rehypePlugins, remarkPlugins } from '../markdown/MarkdownContentBlock.js';
import { markdownUrlTransform } from '../markdown/markdownLinks.js';
import { repairStreamingMarkdown } from '../markdown/streamingMarkdown.js';
import { useSmoothedStreamingContent } from '../markdown/useSmoothedStreamingContent.js';
import type { AnswerBlock } from '@setsuna-desktop/feature-interactive-answer/contracts';
import { separateAnswerScopes, type AnswerMarkdownRoot } from './answerMarkdownScopes.js';

type DocumentState = { message: RuntimeMessage; blocks: AnswerBlock[]; streaming: boolean };

const DocumentContext = createContext<DocumentState | null>(null);
const components = { ...markdownComponents, div: DocumentBlock };

/** Resolve references and footnotes in one tree, then separate the display scopes. */
export function AnswerMarkdownDocument({ content, blocks, streaming, message }: DocumentState & { content: string }) {
  const state = useMemo(() => ({ blocks, streaming, message }), [blocks, streaming, message]);
  const source = content.replace(/\r\n?/g, '\n');
  const tailStart = blocks.at(-1)?.end ?? 0;
  const visibleTail = useSmoothedStreamingContent(source.slice(tailStart), streaming);
  // Synthetic Markdown closers must never complete a program.
  const visibleSource = streaming ? source.slice(0, tailStart) + repairStreamingMarkdown(visibleTail) : source;
  const plugins = useMemo(() => [
    ...rehypePlugins,
    () => (tree: AnswerMarkdownRoot) => separateAnswerScopes(tree, blocks),
  ], [blocks]);

  return (
    <DocumentContext.Provider value={state}>
      <ReactMarkdown components={components} rehypePlugins={plugins} remarkPlugins={remarkPlugins}
        skipHtml urlTransform={markdownUrlTransform}>
        {visibleSource}
      </ReactMarkdown>
    </DocumentContext.Provider>
  );
}

function DocumentBlock({ node, children, ...props }: HTMLAttributes<HTMLDivElement> & ExtraProps) {
  const state = useContext(DocumentContext);
  const index = node?.properties.dataAnswerBlock;
  if (!state || typeof index !== 'number') return <div {...props}>{children}</div>;
  const block = state.blocks[index];
  if ('rejected' in block) return state.streaming ? null : <ProgramUnavailable />;
  return <ProgramBlock key={block.id} message={state.message} id={block.id} code={block.content} closed={block.closed} />;
}
