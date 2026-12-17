import type Konva from 'konva';
import { useContext, useEffect, useMemo, type RefObject } from 'react';
import type { DesignDocument } from '../../contracts/index.js';
import { designProjectedSourceId } from '../components/design-components.js';
import { intersectBounds, type Bounds } from '../design-geometry.js';
import type { DesignScene } from '../design-layout.js';
import type { DesignPaintPreview } from '../design-paint.js';
import { designShaderUniformValue, readDesignShaderUniforms } from './design-shader-uniforms.js';
import { DesignShaderAssetsContext } from './use-design-shader-assets.js';

export function useDesignCanvasShaders(stage: RefObject<Konva.Stage>, document: DesignDocument, scene: DesignScene, range: Bounds,
  preview: DesignPaintPreview | undefined) {
  const sources = useContext(DesignShaderAssetsContext)?.sources;
  const uniforms = useMemo(() => new Map(Array.from(sources ?? [], ([path, source]) =>
    [path, readDesignShaderUniforms(source)] as const)), [sources]);
  const shaders = useMemo(() => {
    if (!sources?.size) return;
    const timed = new Set<string>();
    const backdrop = new Set<string>();
    const object = new Set<string>();
    for (const [id, node] of Object.entries(document.nodes)) {
      const painted = preview?.nodes.get(designProjectedSourceId(id, node)) ?? node;
      if (painted.kind === 'image') continue;
      for (const fill of painted.fills ?? []) {
        if (!fill.shader || fill.hidden || fill.opacity === 0) continue;
        for (const uniform of uniforms.get(fill.shader.assetPath) ?? []) {
          if (uniform.kind === 'time') timed.add(id);
          if (uniform.kind !== 'sampler') continue;
          const sampler = designShaderUniformValue(uniform, fill.shader);
          if (sampler.kind === 'background') backdrop.add(id);
          if (sampler.kind === 'object') object.add(id);
        }
      }
    }
    return { sources, timed, backdrop, object };
  }, [document, preview, sources, uniforms]);
  const animated = shaders && Array.from(shaders.timed).some((id) => {
    const bounds = scene[id]?.visibleBounds;
    return bounds && intersectBounds(bounds, range);
  });

  useEffect(() => {
    if (!animated) return;
    let lastDraw = 0;
    let frame: number;
    function tick(now: number) {
      if (now - lastDraw >= 1000 / 30) {
        lastDraw = now;
        stage.current?.getLayers()[0]?.drawScene();
      }
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [animated, stage]);

  return shaders;
}

export type DesignCanvasShaders = NonNullable<ReturnType<typeof useDesignCanvasShaders>>;
