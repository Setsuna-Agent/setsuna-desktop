import { Component, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { defaultUrlTransform } from 'react-markdown';

/** Lay out the static tree once so ECharts can measure its container and emit SVG. */
export function renderComponentExport(content: ReactNode, styles: string) {
  const container = document.createElement('div');
  container.setAttribute('aria-hidden', 'true');
  container.style.cssText = 'position:fixed;left:-100000px;top:0;width:768px;visibility:hidden;pointer-events:none';
  const sheet = document.createElement('style');
  sheet.textContent = styles;
  const mount = document.createElement('div');
  mount.className = 'conversation-answer';
  container.append(sheet, mount);
  document.body.appendChild(container);
  const root = createRoot(mount);
  try {
    flushSync(() => root.render(<ExportBoundary>{content}</ExportBoundary>));
    if (!mount.childElementCount) return null;
    const element = mount.cloneNode(true) as HTMLElement;
    const computed = getComputedStyle(mount);
    for (const name of new Set(styles.match(/--app-[\w-]+/gu))) {
      element.style.setProperty(name, computed.getPropertyValue(name));
    }
    sanitizeSnapshot(element);
    return { element, styles };
  } finally {
    root.unmount();
    container.remove();
  }
}

class ExportBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? null : this.props.children; }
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
