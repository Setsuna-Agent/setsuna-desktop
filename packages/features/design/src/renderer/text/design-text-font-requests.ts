import { designFontFamilies, type DesignText } from '../../contracts/document.js';
import { designFontNameKey } from '../../contracts/design-fonts.js';
import type { DesignFontRequest } from './design-font-loader.js';
import { designTextSegments } from './design-rich-text.js';

const systemFontFamilies = new Set<string>(designFontFamilies);

export function collectDesignFontRequests(node: DesignText, requests: Map<string, DesignFontRequest>) {
  for (const { text, run } of designTextSegments(node.text, node.runs)) {
    const family = run?.fontFamily ?? node.fontFamily;
    if (!family || !text || systemFontFamilies.has(family)) continue;
    const weight = run?.fontWeight ?? node.fontWeight ?? 400;
    const style = node.fontStyle ?? 'normal';
    requests.set(JSON.stringify([designFontNameKey(family), weight, style]), { family, weight, style });
  }
}
