import { createRequire } from 'node:module';
import type { Canvas, SKRSContext2D } from '@napi-rs/canvas';
import type { QuickJSContext, QuickJSHandle } from 'quickjs-emscripten-core';

const methods = new Set([
  'save', 'restore', 'beginPath', 'closePath', 'moveTo', 'lineTo', 'arc', 'arcTo', 'ellipse',
  'bezierCurveTo', 'quadraticCurveTo', 'rect', 'roundRect', 'clip', 'stroke', 'fill',
  'clearRect', 'fillRect', 'strokeRect', 'translate', 'rotate', 'scale', 'transform',
  'setTransform', 'resetTransform', 'fillText', 'strokeText', 'isPointInPath', 'isPointInStroke',
]);
const properties = new Set([
  'fillStyle', 'strokeStyle', 'lineWidth', 'lineCap', 'lineJoin', 'miterLimit', 'lineDashOffset',
  'globalAlpha', 'globalCompositeOperation', 'shadowBlur', 'shadowColor', 'shadowOffsetX', 'shadowOffsetY',
  'font', 'textAlign', 'textBaseline', 'direction', 'imageSmoothingEnabled', 'imageSmoothingQuality',
]);
const gradientMethods = new Set(['createLinearGradient', 'createRadialGradient', 'createConicGradient']);

function pixels(width: number, height: number) {
  if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 4096) || width * height > 4_194_304) {
    throw new Error('Canvas dimensions must be positive integers up to 4096 per side and 4194304 pixels.');
  }
  return width * height;
}

// Keep native objects in this disposable worker. QuickJS only gets primitives, local IDs and copied RGBA buffers.
export function installProgramCanvas(vm: QuickJSContext, maxImageBytes: number,
  submit: (name: string, png: Uint8Array) => QuickJSHandle) {
  const canvases: { canvas: Canvas; ctx: SKRSContext2D; depth: number }[] = [];
  const gradients: ReturnType<SKRSContext2D['createLinearGradient']>[] = [];
  let pixelBudget = 8_388_608;
  let exportBudget = maxImageBytes * 4;
  let operations = 250_000;
  let stops = 8192;

  function scalar(value: QuickJSHandle) {
    switch (vm.typeof(value)) {
      case 'number': {
        const n = vm.getNumber(value);
        if (Math.abs(n) <= 1_000_000) return n;
        break;
      }
      case 'string': {
        const s = vm.getString(value);
        if (s.length <= 4096) return s;
        break;
      }
      case 'boolean': return vm.eq(value, vm.true);
    }
    throw new Error('Expected a finite canvas number, boolean or short string.');
  }

  const bridge = vm.newFunction('canvas2d', (target, operation, ...params) => {
    if (--operations < 0 || params.length > 128) throw new Error('Canvas drawing budget exceeded. Use ImageData for pixels.');
    const op = vm.getString(operation);
    const buffer = op === 'putImageData' ? params.pop() : undefined;
    const args = params.map(scalar);
    const number = (i: number) => {
      const n = args[i];
      if (typeof n !== 'number') throw new Error('Expected a canvas number.');
      return n;
    };
    if (op === 'create') {
      const width = number(0), height = number(1);
      const area = pixels(width, height);
      if (canvases.length >= 16 || area > pixelBudget) throw new Error('Canvas limit is 16 surfaces and 8388608 total pixels.');
      // Node sets argv[1] to the file passed to new Worker in both source ESM and bundled CommonJS.
      // Keep the addon lazy without depending on an import.meta rewrite in the dev watcher.
      const backend = createRequire(process.argv[1])('@napi-rs/canvas') as typeof import('@napi-rs/canvas');
      const canvas = backend.createCanvas(width, height);
      pixelBudget -= area;
      return vm.newNumber(canvases.push({ canvas, ctx: canvas.getContext('2d'), depth: 0 }) - 1);
    }
    const surface = canvases[vm.getNumber(target)];
    if (!surface) throw new Error('Unknown canvas.');
    const { canvas, ctx } = surface;
    if (op === 'export') {
      const name = args[0];
      if (typeof name !== 'string' || !/^[^/\\:*?"<>|\p{Cc}]{1,240}\.png$/iu.test(name)) throw new Error('Expected a PNG filename without a path.');
      const png = canvas.toBuffer('image/png');
      if (png.length > maxImageBytes) throw new Error(`Canvas PNG exceeds ${maxImageBytes / 1048576} MiB. Reduce the dimensions.`);
      if (png.length > exportBudget) throw new Error('Total PNG export budget exceeded for this execution.');
      exportBudget -= png.length;
      return submit(name, png);
    }
    if (op === 'createImageData') return vm.newNumber(pixels(number(0), number(1)) * 4);
    if (op === 'getImageData') {
      pixels(number(2), number(3));
      const { data } = ctx.getImageData(number(0), number(1), number(2), number(3));
      return vm.newArrayBuffer(data.buffer);
    }
    if (op === 'putImageData' && buffer) {
      const width = number(0), height = number(1);
      const length = pixels(width, height) * 4;
      vm.getArrayBuffer(buffer).consume(({ value: bytes }) => {
        if (bytes.byteLength !== length) throw new Error('Expected width × height RGBA pixels.');
        const image = ctx.createImageData(width, height);
        image.data.set(bytes);
        if (args.length === 4) ctx.putImageData(image, number(2), number(3));
        else if (args.length === 8) ctx.putImageData(image, number(2), number(3), number(4), number(5), number(6), number(7));
        else throw new Error('putImageData expects a position and an optional dirty rectangle.');
      });
      return;
    }
    if (op === 'drawImage') {
      const source = canvases[number(0)];
      if (!source || ![3, 5, 9].includes(args.length)) throw new Error('drawImage expects a local canvas and 2, 4 or 8 coordinates.');
      Reflect.apply(ctx.drawImage, ctx, [source.canvas, ...args.slice(1)]);
      return;
    }
    if (gradientMethods.has(op)) {
      if (gradients.length >= 1024) throw new Error('Canvas gradient limit exceeded.');
      return vm.newNumber(gradients.push(Reflect.apply(Reflect.get(ctx, op), ctx, args)) - 1);
    }
    if (op === 'addColorStop') {
      const gradient = gradients[number(0)], offset = number(1), color = args[2];
      if (--stops < 0 || !gradient || offset < 0 || offset > 1 || typeof color !== 'string') throw new Error('Invalid or excessive gradient stops.');
      gradient.addColorStop(offset, color);
      return;
    }
    if (op === 'setGradient') {
      const key = args[0], gradient = gradients[number(1)];
      if (!gradient || (key !== 'fillStyle' && key !== 'strokeStyle')) throw new Error('Invalid gradient style.');
      ctx[key] = gradient;
      return;
    }
    if (properties.has(op)) {
      if (args.length) {
        if (op === 'shadowBlur' && number(0) > 256) throw new Error('shadowBlur exceeds 256.');
        Reflect.set(ctx, op, args[0]);
        return;
      }
      const value = Reflect.get(ctx, op);
      if (typeof value === 'string') return vm.newString(value);
      if (typeof value === 'boolean') return value ? vm.true : vm.false;
      return vm.newNumber(typeof value === 'number' ? value : gradients.indexOf(value));
    }
    if (op === 'measureText') {
      const m = ctx.measureText(String(args[0]));
      return vm.newString(JSON.stringify({ width: m.width, actualBoundingBoxLeft: m.actualBoundingBoxLeft,
        actualBoundingBoxRight: m.actualBoundingBoxRight, actualBoundingBoxAscent: m.actualBoundingBoxAscent,
        actualBoundingBoxDescent: m.actualBoundingBoxDescent }));
    }
    if (op === 'setLineDash') { ctx.setLineDash(args.map((_, i) => number(i))); return; }
    if (op === 'getLineDash') return vm.newString(JSON.stringify(ctx.getLineDash()));
    if (!methods.has(op)) throw new Error('Unknown canvas method.');
    if (op === 'save') {
      if (surface.depth >= 256) throw new Error('Canvas save stack limit exceeded.');
      surface.depth++;
    }
    if (op === 'restore') surface.depth = Math.max(0, surface.depth - 1);
    const result = Reflect.apply(Reflect.get(ctx, op), ctx, args);
    if (typeof result === 'boolean') return result ? vm.true : vm.false;
  });

  try {
    vm.unwrapResult(vm.evalCode(canvasFactory)).consume(factory =>
      vm.unwrapResult(vm.callFunction(factory, vm.undefined, bridge)).consume(create => vm.setProp(vm.global, 'createCanvas', create)));
  } finally { bridge.dispose(); }
}

// Install a narrow Canvas 2D facade, without placing the bridge or native handles on globalThis.
const canvasFactory = `(call => {
  const canvases = new WeakMap(), gradientIds = new WeakMap(), gradients = [];
  return function createCanvas(width, height) {
    const id = call(-1, 'create', width, height);
    const draw = (op, ...args) => call(id, op, ...args);
    const ctx = {
      measureText: text => JSON.parse(draw('measureText', text)),
      setLineDash: segments => draw('setLineDash', ...segments),
      getLineDash: () => JSON.parse(draw('getLineDash')),
      drawImage(source, ...args) {
        if (!canvases.has(source)) throw new Error('drawImage requires a canvas created by this program.');
        draw('drawImage', canvases.get(source), ...args);
      },
      createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(draw('createImageData', width, height)) }),
      getImageData: (x, y, width, height) => ({ width, height, data: new Uint8ClampedArray(draw('getImageData', x, y, width, height)) }),
      putImageData({width, height, data}, x, y, ...dirty) {
        if (!(data instanceof Uint8ClampedArray)) throw new Error('Expected ImageData with Uint8ClampedArray pixels.');
        draw('putImageData', width, height, x, y, ...dirty, data.byteLength === data.buffer.byteLength ? data.buffer : data.slice().buffer);
      }
    };
    for (const key of ${JSON.stringify([...methods])}) ctx[key] = (...args) => draw(key, ...args);
    for (const key of ${JSON.stringify([...properties])}) {
      Object.defineProperty(ctx, key, {
        get() {
          const value = draw(key);
          return (key === 'fillStyle' || key === 'strokeStyle') && typeof value === 'number' ? gradients[value] : value;
        },
        set(value) {
          if (gradientIds.has(value)) draw('setGradient', key, gradientIds.get(value));
          else draw(key, value);
        }
      });
    }
    for (const key of ${JSON.stringify([...gradientMethods])}) {
      ctx[key] = (...args) => {
        const index = draw(key, ...args);
        const gradient = Object.freeze({ addColorStop: (offset, color) => draw('addColorStop', index, offset, color) });
        gradients[index] = gradient;
        gradientIds.set(gradient, index);
        return gradient;
      };
    }
    const canvas = Object.freeze({
      width, height, getContext: type => type === '2d' ? ctx : null,
      async toImageAsset(name) {
        const reply = JSON.parse(await draw('export', name));
        return JSON.parse(reply.content);
      }
    });
    canvases.set(canvas, id);
    Object.defineProperty(ctx, 'canvas', { value: canvas });
    return canvas;
  };
})`;
