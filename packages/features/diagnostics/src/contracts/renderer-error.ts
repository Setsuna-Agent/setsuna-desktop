import { diagnosticCallSites, diagnosticErrorName } from '@setsuna-desktop/contracts';

const sources = [
  'bootstrap', 'app', 'slot', 'feature', 'settings', 'window', 'unhandledrejection',
  'runtime-bootstrap', 'runtime-refresh', 'send-prepare', 'send-dispatch',
] as const;

export type RendererErrorReport = Readonly<{
  source: typeof sources[number];
  errorName: string;
  reactCode: number | null;
  errorStack: string | null;
  componentStack: string | null;
}>;

/** Apply the same allowlist before crossing the bridge and again at the main process trust boundary. */
export function parseRendererErrorReport(value: unknown): RendererErrorReport | null {
  if (!value || typeof value !== 'object') return null;
  const input = value as Partial<RendererErrorReport>;
  if (!input.source || !sources.includes(input.source)) return null;
  const code = input.reactCode;
  return {
    source: input.source,
    errorName: diagnosticErrorName(input.errorName),
    reactCode: typeof code === 'number' && Number.isInteger(code) && code > 0 && code < 100_000 ? code : null,
    errorStack: diagnosticCallSites(input.errorStack),
    componentStack: diagnosticCallSites(input.componentStack, true),
  };
}
