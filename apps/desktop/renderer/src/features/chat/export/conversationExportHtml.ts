import type { ChatAnswerService, ChatAnswerSource } from '@setsuna-desktop/renderer-contracts/chat';
import { createElement, type HTMLAttributes } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { renderMermaidDiagram } from '@setsuna-desktop/renderer-ui';
import type { AppLocale } from '../../../shared/i18n/I18nProvider.js';
import type { ConversationExportDocument, ConversationExportPart } from './conversationExportContent.js';
import { namespaceMarkdownReferences } from './conversationExportAnchors.js';
import { scanAnswerFences } from '@setsuna-desktop/feature-interactive-answer/contracts';
import { separateAnswerScopes, type AnswerMarkdownRoot } from '../generative-ui/answerMarkdownScopes.js';
import styles from './conversationExport.css?inline';
import answerStyles from './answerExport.css?inline';

export async function conversationExportHtml(content: ConversationExportDocument, locale: AppLocale, format: 'html' | 'png' = 'html', answers?: ChatAnswerService | null): Promise<string> {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  const signal = new AbortController().signal;
  const sections: string[] = [];
  const sheets = new Set<string>();
  for (const [index, entry] of content.entries.entries()) {
    const parts: ConversationExportPart[] = entry.parts ?? [entry];
    const bodies: string[] = [];
    for (const [partIndex, part] of parts.entries()) {
      const prefix = `message-${index + 1}${partIndex ? '-part-' + (partIndex + 1) : ''}`;
      const rendered = await renderMarkdown(part.content, theme, signal, entry.role === 'assistant', prefix, part.owner, answers);
      for (const sheet of rendered.sheets) sheets.add(sheet);
      bodies.push(rendered.html);
    }
    sections.push(`<section class="message message--${entry.role}">
<h2 class="message__role">${escapeHtml(entry.heading)}</h2>
<div class="message__body">${bodies.join('\n')}</div>
</section>`);
  }
  return `<!doctype html>
<html lang="${locale}" data-theme="${theme}" data-export-format="${format}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http: data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${escapeHtml(content.title)}</title>
<style>${styles}\n${[...sheets].join('\n')}</style>
</head>
<body><main><header class="document-header"><h1>${escapeHtml(content.title)}</h1></header>
${sections.join('\n')}
</main></body>
</html>\n`;
}

async function programSnapshot(source: string, owner?: ChatAnswerSource, answers?: ChatAnswerService | null) {
  try {
    const result = await answers?.snapshot(owner, source);
    if (!result) return null;
    const { renderComponentExport } = await import('./componentExport.js');
    return renderComponentExport(result.content, `${answerStyles}\n${result.styles}`);
  } catch { return null; }
}

const exportComponents: Components = { div: ({ node, children, ...props }) => {
  const index = node?.properties.dataAnswerBlock;
  const attributes: HTMLAttributes<HTMLDivElement> & { 'data-export-answer'?: number } =
    typeof index === 'number' ? { 'data-export-answer': index } : props;
  return createElement('div', attributes, children);
} };

async function renderMarkdown(content: string, theme: 'light' | 'dark', signal: AbortSignal, assistant: boolean, anchorPrefix: string, owner?: ConversationExportPart['owner'], answers?: ChatAnswerService | null): Promise<{ html: string; sheets: Set<string> }> {
  const source = content.replace(/\r\n?/gu, '\n');
  const blocks = assistant ? scanAnswerFences(source) : [];
  const template = document.createElement('template');
  template.innerHTML = renderToStaticMarkup(createElement(ReactMarkdown, {
    skipHtml: true,
    components: exportComponents,
    remarkPlugins: [remarkGfm],
    rehypePlugins: [() => (tree: AnswerMarkdownRoot) => separateAnswerScopes(tree, blocks)],
    urlTransform: (url, key) => key === 'src' && /^data:image\/(png|jpeg|gif|webp);base64,/iu.test(url)
      ? url : defaultUrlTransform(url),
  }, source));
  // Scope Markdown references before adding components and their independently scoped SVG IDs.
  namespaceMarkdownReferences(template.content, anchorPrefix);
  const sheets = new Set<string>();
  for (const placeholder of template.content.querySelectorAll('[data-export-answer]')) {
    const block = blocks[Number(placeholder.getAttribute('data-export-answer'))];
    const snapshot = block && !('rejected' in block) && block.closed
      ? await programSnapshot(block.content, owner?.programs.includes(block.content) ? owner : undefined, answers)
      : null;
    if (snapshot) {
      sheets.add(snapshot.styles);
      placeholder.replaceWith(snapshot.element);
    } else {
      // Never publish an incomplete or failed program as source in the saved answer.
      placeholder.remove();
    }
  }
  for (const code of template.content.querySelectorAll('pre > code.language-mermaid')) {
    try {
      const src = await renderMermaidDiagram(code.textContent ?? '', theme, signal);
      if (!src) continue;
      const figure = document.createElement('figure');
      figure.className = 'diagram';
      const image = document.createElement('img');
      image.src = src;
      image.alt = 'Mermaid';
      figure.appendChild(image);
      // Embed the rendered image, so the saved document needs no scripts or network.
      code.parentElement?.replaceWith(figure);
    } catch {
      // Match the chat renderer: preserve the source of malformed diagrams.
    }
  }
  return { html: template.innerHTML, sheets };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/gu, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
}
