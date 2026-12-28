import { defineCapability, requiredCapability } from '@setsuna-desktop/feature-core/capability';
import { defineMainDependencies, defineMainFeature } from '@setsuna-desktop/feature-core/main';
import { diagnosticsFeature } from '../contracts/index.js';
import { registerDiagnosticLogIpc, type DiagnosticsMainHost } from './log-directory-ipc.js';

export const diagnosticsMainHostCapability = defineCapability<DiagnosticsMainHost>({
  id: 'diagnostics.main-host', description: 'Process-owned diagnostics and trusted desktop identities',
});

export const diagnosticsMainFeature = defineMainFeature({
  definition: diagnosticsFeature,
  dependencies: defineMainDependencies({ host: requiredCapability(diagnosticsMainHostCapability) }),
  setup({ dependencies: { host }, scope }) {
    scope.add(registerDiagnosticLogIpc(host, scope));
  },
});
