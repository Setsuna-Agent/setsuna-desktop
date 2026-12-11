import { MAX_DESIGN_SVG_BYTES } from '@setsuna-desktop/contracts';

const svgMimeType = 'image/svg+xml';
export const designSvgAccept = '.svg,' + svgMimeType;
export type DesignLucideSource = Readonly<{ markup: string; name: string; icon: string; color: string }>;
export type DesignSvgSource = Readonly<{ file: File }> | Readonly<{ markup: string }> | DesignLucideSource;

export function clipboardDesignSvg(clipboard: DataTransfer): DesignSvgSource | undefined {
  const file = Array.from(clipboard.files).find(({ type, name }) => type === svgMimeType || /\.svg$/iu.test(name));
  if (file) return { file };
  const encoded = clipboard.getData(svgMimeType);
  if (encoded) return { markup: encoded };
  const plain = clipboard.getData('text/plain').trimStart();
  if (hasSvgRoot(plain) || /^<!DOCTYPE\s+svg\b/iu.test(plain)) {
    return { markup: plain };
  }
  const html = clipboard.getData('text/html');
  if (html.length > MAX_DESIGN_SVG_BYTES) return undefined;
  const start = html.search(/<svg(?=[\s/>])/iu);
  if (start === -1) return undefined;
  const candidate = html.slice(start);
  const end = /<\/svg\s*>/iu.exec(candidate);
  return end ? { markup: candidate.slice(0, end.index + end[0].length) } : undefined;
}

function hasSvgRoot(markup: string): boolean {
  const preamble = /\s*(<!--|<\?xml\b)/iuy;
  let cursor = 0;
  // Consume each declaration or comment at its first terminator in a single pass.
  for (let opening = preamble.exec(markup); opening; opening = preamble.exec(markup)) {
    const terminator = opening[1] === '<!--' ? '-->' : '?>';
    const end = markup.indexOf(terminator, preamble.lastIndex);
    if (end === -1) return false;
    cursor = end + terminator.length;
    preamble.lastIndex = cursor;
  }
  return /^\s*<(?:[\w-]+:)?svg\b/iu.test(markup.slice(cursor));
}
