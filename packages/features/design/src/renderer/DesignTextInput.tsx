import { useLayoutEffect, useState, type CSSProperties } from 'react';
import { useDesignTextSubmission, type DesignTextSubmitTrigger } from './text/use-design-text-submission.js';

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
