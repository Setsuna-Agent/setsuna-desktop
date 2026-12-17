import type { Bounds } from '../../design-geometry.js';
import { compileDesignShader } from '../../shaders/design-shader-renderer.js';

const vertexSource = `#version 300 es
uniform vec2 viewport;
uniform vec4 destination;
uniform vec4 source;
out vec2 uv;
void main() {
  vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  uv = source.xy + p * source.zw;
  vec2 pixel = destination.xy + p * destination.zw;
  gl_Position = vec4(pixel / viewport * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
}`;

const fragmentSource = `#version 300 es
precision highp float;
uniform sampler2D pixels;
in vec2 uv;
out vec4 color;
void main() {
  color = texture(pixels, uv);
}`;

function linkProgram(gl: WebGL2RenderingContext) {
  const program = gl.createProgram();
  if (!program) throw new Error('Unable to create the canvas program.');
  try {
    for (const [type, code] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]] as const) {
      const shader = compileDesignShader(gl, type, code);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'Canvas program link failed.');
    return program;
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  }
}

// This context only presents the artwork. Imported GLSL runs in its own context and
// cannot disturb the compositor's bindings, blend mode or pixel unpack state.
export function createWebGLSurface(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
  if (!gl) return;
  const program = linkProgram(gl);
  const viewport = gl.getUniformLocation(program, 'viewport');
  const destination = gl.getUniformLocation(program, 'destination');
  const source = gl.getUniformLocation(program, 'source');
  gl.useProgram(program);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  let allocated = false;

  return {
    isLost() { return gl.isContextLost(); },
    begin(width: number, height: number) {
      // Validate a batch of new textures once. Cached frames need no GPU readback.
      if (allocated && gl.getError() !== gl.NO_ERROR) throw new Error('Canvas tile storage unavailable.');
      allocated = false;
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height) throw new Error('Canvas drawing buffer unavailable.');
      gl.viewport(0, 0, width, height);
      gl.uniform2f(viewport, width, height);
      gl.clear(gl.COLOR_BUFFER_BIT);
    },
    allocate(edge: number) {
      const texture = gl.createTexture();
      if (!texture) throw new Error('Unable to allocate a canvas tile.');
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, edge, edge);
      allocated = true;
      return texture;
    },
    upload(texture: WebGLTexture, image: HTMLCanvasElement, x: number, y: number, edge: number) {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, x);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, edge, edge, gl.RGBA, gl.UNSIGNED_BYTE, image);
    },
    present(texture: WebGLTexture, rect: Bounds, inset: number) {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform4f(destination, rect.x, rect.y, rect.width, rect.height);
      gl.uniform4f(source, inset, inset, 1 - 2 * inset, 1 - 2 * inset);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    release(texture: WebGLTexture) { gl.deleteTexture(texture); },
    dispose() {
      gl.useProgram(null);
      gl.deleteProgram(program);
    },
  };
}

export type WebGLSurface = NonNullable<ReturnType<typeof createWebGLSurface>>;
