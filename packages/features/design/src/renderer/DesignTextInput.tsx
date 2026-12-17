import { useLayoutEffect, useState, type CSSProperties } from 'react';
import { designDefaultColor } from '../contracts/design-color.js';
import type { DesignText } from '../contracts/index.js';
import type { DesignLayerBox } from './design-layout.js';
import { compositeDesignFill } from './design-paint.js';
import { designTextStyle } from './design-text.js';
import type { CanvasViewport } from './use-design-canvas-gestures.js';
import { useDesignTextSubmission, type DesignTextSubmitTrigger } from './text/use-design-text-submission.js';

export function designTextInputStyle(text: DesignText, location: DesignLayerBox, viewport: CanvasViewport): CSSProperties {
  const { scale } = viewport;
  const fill = compositeDesignFill(text);
  const typography = designTextStyle(text);
  return {
    left: viewport.x + location.absoluteX * scale, top: viewport.y + location.absoluteY * scale,
    ...typography, width: Math.max(1, location.width * scale), fontSize: typography.fontSize * scale,
    letterSpacing: typography.letterSpacing * scale,
    transformOrigin: '0 0', transform: `rotate(${location.angle}deg) scale(${location.scaleX}, ${location.scaleY})`,
    color: fill === 'transparent' ? designDefaultColor : fill,
  };
}

export function DesignTextInput({ initialText, label, style, className = '', autoWidth = false, onCommit, onCancel }: Readonly<{
  initialText: string;
  label: string;
  style: CSSProperties;
  className?: string;
  autoWidth?: boolean;
  onCommit(text: string, trigger: DesignTextSubmitTrigger): Promise<boolean>;
  onCancel(): void;
}>) {
  const [text, setText] = useState(initialText);
  const { ref: input, ...submission } = useDesignTextSubmission(onCommit, onCancel);

  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, [input]);

  useLayoutEffect(() => {
    const element = input.current;
    if (!element || style.height !== undefined) return;
    if (autoWidth) {
      element.style.width = '1px';
      const width = typeof style.width === 'number' ? style.width : 1;
      element.style.width = `${Math.max(width, element.scrollWidth + 2)}px`;
    }
    element.style.height = '0px';
    element.style.height = `${element.scrollHeight}px`;
  }, [autoWidth, input, style.fontFamily, style.fontSize, style.fontStyle, style.fontWeight, style.height, style.letterSpacing, style.lineHeight, style.width, text]);

  return <textarea
    ref={input}
    {...submission}
    className={['design-editor__text-input', className].filter(Boolean).join(' ')}
    aria-label={label}
    wrap={autoWidth ? 'off' : 'soft'}
    style={style}
    value={text}
    onChange={(event) => setText(event.target.value)}
  />;
}
