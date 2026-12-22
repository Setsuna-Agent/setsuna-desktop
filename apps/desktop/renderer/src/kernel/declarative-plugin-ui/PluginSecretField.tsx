import type { RuntimePluginUiFieldNode } from '@setsuna-desktop/contracts';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import { CopyFeedbackIcon, IconButton, TextField, ToastNotice, Tooltip } from '@setsuna-desktop/renderer-ui';
import { KeyRound, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

export function PluginSecretField({ field, configured, change, disabled, onChange, onCopySaved, translate }: Readonly<{
  field: RuntimePluginUiFieldNode;
  configured: boolean;
  change: string | null | undefined;
  disabled: boolean;
  onChange(value: string | null): void;
  onCopySaved(signal: AbortSignal): Promise<void>;
  translate: RendererTranslate;
}>) {
  const id = useId();
  const retained = configured && change !== null;
  const [copyState, setCopyState] = useState<'idle' | 'copying' | 'copied' | 'error'>('idle');
  const copyRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    setCopyState('idle');
    return () => copyRequest.current?.abort();
  }, [change, configured]);
  useEffect(() => {
    if (copyState !== 'copied') return;
    const timer = setTimeout(() => setCopyState('idle'), 1600);
    return () => clearTimeout(timer);
  }, [copyState]);
  const copy = async () => {
    if (copyState === 'copying') return;
    const controller = new AbortController();
    copyRequest.current = controller;
    setCopyState('copying');
    try {
      // Only the unsaved draft exists here. The host copies vault values directly.
      if (change?.trim()) await navigator.clipboard.writeText(change);
      else if (retained) await onCopySaved(controller.signal);
      if (!controller.signal.aborted) setCopyState('copied');
    } catch {
      if (!controller.signal.aborted) setCopyState('error');
    }
  };
  const copyLabel = translate(copyState === 'copied'
    ? 'feature.pluginManagement.rendererUi.secretCopied'
    : 'feature.pluginManagement.rendererUi.copySecret', { name: field.label });
  const clearLabel = translate('feature.pluginManagement.rendererUi.clearSecret', { name: field.label });
  return (
    <div className="declarative-plugin-ui__field declarative-plugin-ui__secret">
      <label htmlFor={id}><KeyRound size={15} aria-hidden="true" />{field.label}</label>
      <div className="declarative-plugin-ui__secret-input">
        <TextField
          id={id}
          autoComplete="new-password"
          disabled={disabled}
          maxLength={field.maxLength}
          placeholder={retained ? '••••••••' : field.placeholder}
          required={field.required && !retained}
          type="password"
          value={change ?? ''}
          onChange={(event) => onChange(event.currentTarget.value)}
        />
        <div className="declarative-plugin-ui__secret-actions">
          <Tooltip title={copyLabel}>
            <IconButton
              disabled={disabled || copyState === 'copying' || (!change?.trim() && !retained)}
              label={copyLabel}
              title=""
              onClick={() => void copy()}
            >
              <CopyFeedbackIcon copied={copyState === 'copied'} size={14} />
            </IconButton>
          </Tooltip>
          <Tooltip title={clearLabel}>
            <IconButton
              disabled={disabled || (!change && !retained)}
              label={clearLabel}
              title=""
              onClick={() => onChange(null)}
            >
              <X size={14} aria-hidden="true" />
            </IconButton>
          </Tooltip>
        </div>
      </div>
      {copyState === 'error' ? <ToastNotice message={translate('feature.pluginManagement.rendererUi.copySecretFailed')} /> : null}
    </div>
  );
}
