import type { DiagnosticFields, DiagnosticReporter } from '@setsuna-desktop/contracts';

/** Observability must never change recovery, cancellation or startup behavior. */
export function reportDiagnostic(reporter: DiagnosticReporter | undefined, event: string, fields: DiagnosticFields): void {
  try { reporter?.(event, fields); }
  catch { console.warn('[desktop-diagnostics] diagnostic reporter failed'); }
}

export { diagnosticErrorFields } from '@setsuna-desktop/contracts';
