import { ThemeProvider } from '@openuidev/react-ui';
import { openUiTheme } from '@setsuna-desktop/renderer-ui/openui-theme';
import { Component, useId, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { defaultUrlTransform } from 'react-markdown';
import { namespaceMarkdownReferences } from './conversationExportAnchors.js';
import componentStyles from '@openuidev/react-ui/components.css?inline';
import hostStyles from '../generative-ui/openui.css?inline';

const styles = `${componentStyles}\n${hostStyles}`;
function appVariables(css: string) {
  return Array.from(css.matchAll(/var\((--app-[\w-]+)/gu), match => match[1]);
}
const appThemeVariables = Object.values(openUiTheme).flatMap(appVariables);

export type ExportContext = { scope: string; onReady(): void; onFailure(): void };
type Content = ReactNode | ((context: ExportContext) => ReactNode);

/** Both message formats need a layout pass for OpenUI charts and a scoped, inert copy for export. */
export async function renderComponentExport(mode: 'light' | 'dark', content: Content, extraStyles = '') {
  const container = document.createElement('div');
  container.setAttribute('aria-hidden', 'true');
  container.style.cssText = 'position:fixed;left:-100000px;top:0;width:768px;visibility:hidden;pointer-events:none';
  // Sidebar exports may run before any live OpenUI block has loaded its CSS.
  const sheet = document.createElement('style');
  sheet.textContent = styles + extraStyles;
  const mount = document.createElement('div');
  container.append(sheet, mount);
  document.body.appendChild(container);
  const root = createRoot(mount);
  let finish!: () => void;
  let failed = false;
  const ready = new Promise<void>((resolve) => { finish = resolve; });
  const onFailure = () => { failed = true; finish(); };
  const view = () => <ExportBoundary onFailure={onFailure}>
    <ExportView content={content} mode={mode} onReady={finish} onFailure={onFailure} />
  </ExportBoundary>;
  try {
    flushSync(() => root.render(view()));
    if (typeof content === 'function') await ready;
    if (failed) return null;
    // The parser's state defaults commit first; charts then need the browser's layout pass.
    await new Promise<void>((resolve) => requestAnimationFrame(() => {
      flushSync(() => root.render(view()));
      resolve();
    }));
    if (failed) return null;
    const rendered = container.querySelector<HTMLElement>('.conversation-openui');
    if (!rendered) return null;
    const element = rendered.cloneNode(true) as HTMLElement;
    const computed = getComputedStyle(rendered);
    // JSX styles also reference host tokens directly, outside OpenUI's theme.
    const variables = new Set([...appThemeVariables, ...appVariables(extraStyles)]);
    for (const name of Array.from(computed)) {
      if (name.startsWith('--openui-') || variables.has(name)) {
        element.style.setProperty(name, computed.getPropertyValue(name));
      }
    }
    freezeControls(rendered, element);
    sanitizeSnapshot(element);
    // Each TextContent owns a separate Markdown parser and can reuse footnote labels.
    element.querySelectorAll('.openui-markdown-renderer').forEach((markdown, index) => {
      namespaceMarkdownReferences(markdown, `${element.id}-markdown-${index + 1}`);
    });
    return { element, styles: [styles, extraStyles] };
  } finally {
    flushSync(() => root.unmount());
    container.remove();
  }
}

function ExportView({ content, mode, onReady, onFailure }: {
  content: Content; mode: 'light' | 'dark'; onReady(): void; onFailure(): void;
}) {
  const scope = `export-openui-${useId().replace(/:/gu, '')}`;
  return <div className="chat-openui conversation-openui" id={scope}>
    <ThemeProvider mode={mode} lightTheme={openUiTheme} cssSelector={`#${scope}`}>
      {typeof content === 'function' ? content({ scope, onReady, onFailure }) : content}
    </ThemeProvider>
  </div>;
}

class ExportBoundary extends Component<{ onFailure: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onFailure(); }
  render() { return this.state.failed ? null : this.props.children; }
}

function freezeControls(source: HTMLElement, target: HTMLElement): void {
  const originals = source.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
  target.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea').forEach((control, index) => {
    const original = originals[index];
    if (control instanceof HTMLInputElement && original instanceof HTMLInputElement) {
      control.setAttribute('value', original.value);
      control.toggleAttribute('checked', original.checked);
    } else control.textContent = original.value;
  });
  target.querySelectorAll('button, input, textarea, select').forEach((control) => control.setAttribute('disabled', ''));
}

function sanitizeSnapshot(element: HTMLElement): void {
  element.querySelectorAll('script, iframe, object, embed, link, meta, style').forEach((node) => node.remove());
  for (const node of element.querySelectorAll('*')) {
    for (const attribute of [...node.attributes]) {
      const name = attribute.name.toLowerCase();
      if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction'
        || ((name === 'href' || name === 'src' || name === 'xlink:href') && !defaultUrlTransform(attribute.value))) {
        node.removeAttribute(attribute.name);
      }
    }
  }
}
