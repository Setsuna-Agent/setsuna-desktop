import type paper from 'paper';
import type { DesignNode } from '../../../contracts/document.js';
import type { Bounds } from '../../design-geometry.js';
import { designImageFit } from '../../design-image-fit.js';
import type { DesignLayerBox } from '../../design-layout.js';
import { visibleDesignStrokes } from '../../design-paint.js';
import { groupTransform, rectangle, shapeGeometry, transform } from './pptx-geometry.js';
import { layerFills, lineXml, paintXml, shadowXml } from './pptx-paint.js';
import { textBody } from './pptx-text.js';
import { percentage, xml, type SlideUnits } from './pptx-values.js';

type ImageSource = { file: string; width: number; height: number };
type LoadAsset = (path: string) => Promise<ImageSource>;

function pictureFill(id: string, opacity: number, crop = '') {
  const alpha = opacity < 1 ? `<a:alphaModFix amt="${percentage(opacity)}"/>` : '';
  return `<p:blipFill><a:blip r:embed="${id}">${alpha}</a:blip>${crop}<a:stretch><a:fillRect/></a:stretch></p:blipFill>`;
}

function sourceCrop(crop: Bounds, source: ImageSource) {
  const left = percentage(crop.x / source.width), top = percentage(crop.y / source.height);
  const right = percentage(1 - (crop.x + crop.width) / source.width);
  const bottom = percentage(1 - (crop.y + crop.height) / source.height);
  return `<a:srcRect l="${left}" t="${top}" r="${right}" b="${bottom}"/>`;
}

export function createSlideShapes(scope: paper.PaperScope, units: SlideUnits, asset: LoadAsset) {
  const images = new Map<string, string>();
  let sequence = 1; // Shape 1 belongs to the slide's root group.
  const identity = (name: string) => `<p:cNvPr id="${++sequence}" name="${xml(name)}"/>`;
  function imageId(file: string) {
    if (!images.has(file)) images.set(file, 'img' + (images.size + 1));
    return images.get(file)!;
  }

  function group(name: string, bounds: Bounds, content: string) {
    return `<p:grpSp><p:nvGrpSpPr>${identity(name)}<p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>`
      + `<p:grpSpPr>${groupTransform(units, bounds)}</p:grpSpPr>${content}</p:grpSp>`;
  }

  function picture(name: string, fill: string, properties: string) {
    return `<p:pic><p:nvPicPr>${identity(name)}<p:cNvPicPr/><p:nvPr/></p:nvPicPr>${fill}<p:spPr>${properties}</p:spPr></p:pic>`;
  }

  function bitmap(name: string, bounds: Bounds, file: string) {
    return picture(name, pictureFill(imageId(file), 1), transform(units, bounds) + rectangle);
  }

  function shape(name: string, properties: string, text = '') {
    return `<p:sp><p:nvSpPr>${identity(name)}<p:cNvSpPr${text ? ' txBox="1"' : ''}/><p:nvPr/></p:nvSpPr>`
      + `<p:spPr>${properties}</p:spPr>${text}</p:sp>`;
  }

  async function native(node: DesignNode, name: string, box: DesignLayerBox, opacity: number, clipped?: paper.PathItem) {
    if (node.kind === 'web' || node.kind === 'script') return;
    const strokes = visibleDesignStrokes(node);
    const fills = layerFills(node);
    if (!fills.length && !strokes.length && node.kind !== 'image' && !(node.kind === 'text' && node.runs?.some((run) => run.color))) return '';
    if (strokes.length > 1 || fills.length > 1) return;
    const [paint] = fills;
    const cap = node.kind !== 'vector' ? undefined : node.geometry.kind === 'svg' ? node.geometry.paths[0]?.lineCap : 'round';
    const stroke = strokes[0];
    const line = lineXml(stroke && (node.kind === 'vector' || node.kind === 'text') ? { ...stroke, alignment: 'center' } : stroke,
      box, opacity, units, cap);
    if (!line) return;
    const effect = shadowXml(node.shadow, opacity, units);
    const position = transform(units, box);
    const fill = paintXml(paint, box, opacity);
    if (node.kind === 'text') {
      if (!fill || box.scaleX < 0 || box.scaleY < 0) return;
      const text = textBody(node, box.width, fill, strokes.length ? line : '', opacity, units);
      return shape(name, position + rectangle + '<a:noFill/><a:ln><a:noFill/></a:ln>' + effect, text);
    }

    const geometry = shapeGeometry(scope, node, box, clipped);
    if (!geometry) return;
    const path = node.kind === 'image' ? node.assetPath : paint?.image?.assetPath;
    if (path && !paint?.shader && (!paint?.blendMode || paint.blendMode === 'normal')) {
      const fit = node.kind === 'image' ? node.fit : paint?.image?.fit;
      if (fit === 'contain' && geometry !== rectangle) return;
      const source = await asset(path);
      const fitted = fit !== 'stretch' && designImageFit({ fit, crop: node.kind === 'image' ? node.crop : undefined },
        box.width, box.height, source.width, source.height);
      const crop = fitted && fitted.crop ? sourceCrop(fitted.crop, source) : '';
      const pixels = pictureFill(imageId(source.file), opacity * (paint?.opacity ?? 1), crop);
      if (fit === 'contain' && fitted) {
        // Some viewers ignore fillRect insets. Size the picture to the actual pixels and keep the original border independent.
        const image = picture(name, pixels, transform(units, box, fitted.bounds) + rectangle + effect);
        return strokes.length ? group(name, box.paintBounds, image + shape(name, position + rectangle + '<a:noFill/>' + line)) : image;
      }
      return picture(name, pixels, position + geometry + line + effect);
    }
    if (fill) return shape(name, position + geometry + fill + line + effect);
  }
  return { images, group, bitmap, native };
}
