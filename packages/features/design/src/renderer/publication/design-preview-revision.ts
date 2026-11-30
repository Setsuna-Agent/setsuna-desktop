import { designFontFamilies, type DesignDocument } from '../../contracts/document.js';
import { designNodeAssetPaths } from '../../contracts/design-image-references.js';

const systemFonts = new Set<string>(designFontFamilies);
const usesNamedFont = (family?: string) => Boolean(family && !systemFonts.has(family));

export function hasIndependentPreviewInputs(document: DesignDocument) {
  // Annotations follow the canvas theme. Library files, local assets and installed fonts can change independently of the draft.
  return Boolean(document.annotations?.length || Object.keys(document.libraries ?? {}).length)
    || Object.values(document.nodes).some((node) => designNodeAssetPaths(node).length > 0 || (node.kind === 'text'
      && (node.variableIds?.fontFamily || usesNamedFont(node.fontFamily) || node.runs?.some((run) => usesNamedFont(run.fontFamily)))))
    || Object.values(document.styles ?? {}).some((style) => style.kind === 'text'
      && (style.typography.variableIds?.fontFamily || usesNamedFont(style.typography.fontFamily)));
}
