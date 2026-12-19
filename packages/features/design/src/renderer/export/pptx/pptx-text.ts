import type { DesignText, DesignTextRun } from '../../../contracts/document.js';
import { createPlainDesignText } from '../../design-text.js';
import { layoutRichDesignText } from '../../text/design-rich-text.js';
import { solidFill } from './pptx-paint.js';
import { xml, type SlideUnits } from './pptx-values.js';

type Span = { text: string; run?: DesignTextRun };
type Line = { height: number; spans: Span[]; ended: boolean };
const alignments = { left: 'l', center: 'ctr', right: 'r', justify: 'just' };

function textLines(node: DesignText, width: number): Line[] {
  if (node.runs?.length) {
    return layoutRichDesignText(node, width).lines.map(({ pieces, height, ended }) => {
      // The canvas measures by word or glyph. Keep each authored run editable as a single span per line.
      const spans: Span[] = [];
      for (const { text, run } of pieces) {
        const last = spans.at(-1);
        if (last && last.run === run) last.text += text;
        else spans.push({ text, run });
      }
      return { spans, height, ended };
    });
  }
  const shape = createPlainDesignText(node, width);
  try {
    return shape.textArr.map(({ text, lastInParagraph }) => ({
      spans: [{ text }], height: node.fontSize * shape.lineHeight(), ended: !!lastInParagraph,
    }));
  } finally { shape.destroy(); }
}

function fonts(family = 'system') {
  const face = family === 'system' || family === 'sans' ? 'Arial' : family === 'serif' ? 'Georgia' : family === 'mono' ? 'Consolas' : family;
  const eastAsian = face === family ? family : family === 'serif' ? 'SimSun' : 'Microsoft YaHei';
  return `<a:latin typeface="${xml(face)}"/><a:ea typeface="${xml(eastAsian)}"/><a:cs typeface="${xml(face)}"/>`;
}

export function textBody(node: DesignText, width: number, fill: string, outline: string, opacity: number, units: SlideUnits) {
  const spacing = Math.max(-400000, Math.min(400000, units.points(node.letterSpacing ?? 0)));
  function attributes(run?: DesignTextRun) {
    const size = Math.max(100, Math.min(400000, units.points(run?.fontSize ?? node.fontSize)));
    const bold = (run?.fontWeight ?? node.fontWeight ?? 400) >= 600;
    return `sz="${size}" b="${bold ? 1 : 0}" i="${node.fontStyle === 'italic' ? 1 : 0}" spc="${spacing}"`;
  }
  const paragraphs = textLines(node, width).map(({ spans, height, ended }) => {
    const align = ended && node.textAlign === 'justify' ? 'l' : alignments[node.textAlign ?? 'left'];
    const runs = spans.map(({ text, run }) => {
      const ink = run?.color ? solidFill(run.color, opacity) : fill;
      return `<a:r><a:rPr ${attributes(run)}>${outline}${ink}${fonts(run?.fontFamily ?? node.fontFamily)}</a:rPr><a:t>${xml(text)}</a:t></a:r>`;
    }).join('');
    const lineHeight = Math.max(1, Math.min(158400, units.points(height)));
    return `<a:p><a:pPr algn="${align}" marL="0" indent="0"><a:lnSpc><a:spcPts val="${lineHeight}"/></a:lnSpc>`
      + '<a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft><a:buNone/></a:pPr>'
      + `${runs}<a:endParaRPr ${attributes(spans.at(-1)?.run)}/></a:p>`;
  });
  // Keep canvas line breaks. PowerPoint requires a paragraph even if the box was too narrow for a single glyph.
  return '<p:txBody><a:bodyPr wrap="none" anchor="ctr" lIns="0" tIns="0" rIns="0" bIns="0"><a:noAutofit/></a:bodyPr>'
    + `<a:lstStyle/>${paragraphs.join('') || '<a:p/>'}</p:txBody>`;
}
