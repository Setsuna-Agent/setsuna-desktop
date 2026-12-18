// Pure builders in the guest VM. Only an explicit design_edit call can write to the canvas.
export const designBuilders = `
const design = (() => {
  const layer = (kind, { color, ...fields } = {}) => {
    if (color !== undefined) {
      if (fields.fills !== undefined) throw new Error('Choose color or fills.');
      fields.fills = [{ color }];
    }
    return { ...fields, kind };
  };
  const stack = direction => ({ gap = 0, padding = 0, paddingX, paddingY, paddingSides, align = 'start', justify, wrap, layout, ...fields } = {}) => {
    const frame = layer('frame', fields);
    if (fields.width === undefined) frame.widthMode ??= 'hug';
    if (fields.height === undefined) frame.heightMode ??= 'hug';
    frame.layout = { gap, padding, paddingX, paddingY, paddingSides, align, justify, wrap, ...layout, direction };
    return frame;
  };
  return Object.freeze({
    frame: options => layer('frame', options),
    row: stack('horizontal'),
    column: stack('vertical'),
    rect: options => layer('rectangle', options),
    text(value, { size, weight, lineHeightPx, ...fields } = {}) {
      if (size !== undefined) fields.fontSize = size;
      if (weight !== undefined) fields.fontWeight = weight;
      if (lineHeightPx !== undefined) fields.lineHeight = { value: lineHeightPx, unit: 'px' };
      return layer('text', { ...fields, text: String(value) });
    },
    icon(icon, { size, ...fields } = {}) {
      return { width: size, height: size, ...fields, kind: 'icon', icon };
    },
    image: (assetPath, options) => ({ ...options, kind: 'image', assetPath }),
    divider: ({ vertical = false, thickness = 1, ...fields } = {}) =>
      layer('rectangle', { ...(vertical ? { width: thickness, heightMode: 'fill' } : { height: thickness, widthMode: 'fill' }), ...fields }),
  });
})();
`;
