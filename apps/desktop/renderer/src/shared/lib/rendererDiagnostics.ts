import { diagnosticErrorFields } from '@setsuna-desktop/contracts';
import { parseRendererErrorReport, type RendererErrorReport } from '@setsuna-desktop/feature-diagnostics/contracts';

export async function reportRendererError(
  source: RendererErrorReport['source'],
  reason: unknown,
  componentStack?: string | null,
): Promise<void> {
  try {
    const bridge = window.setsunaDesktop?.diagnostics;
    if (!bridge) return;
    const error = reason instanceof Error ? reason : null;
    if (error?.name === 'AbortError' || (error && 'code' in error && error.code === 'OPERATION_CANCELLED')) return;
    const code = error?.message.match(/^Minified React error #(\d{1,5})\b/u);
    const report = parseRendererErrorReport({
      source,
      ...diagnosticErrorFields(error),
      reactCode: code ? Number(code[1]) : null,
      componentStack,
    });
    if (report) await bridge.reportRendererError(report);
  } catch {
    // A missing or failed diagnostic channel must not break recovery or trigger another rejection.
  }
}
