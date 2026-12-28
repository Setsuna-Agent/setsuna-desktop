import '@fontsource/geist-mono/400.css';
import '@fontsource/geist-sans/400.css';
import '@fontsource/geist-sans/500.css';
import '@fontsource/geist-sans/600.css';
import '@fontsource/inter/latin-300.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import '@fontsource/inter/latin-800.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-500.css';
import 'katex/dist/katex.min.css';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App.js';
import { renderRendererBootstrapFatalSurface } from './app/RendererBootstrapFatalSurface.js';
import { BuiltinRendererFeatureServicesBoundary } from './composition/BuiltinRendererFeatureServicesBoundary.js';
import { activateBuiltinRendererFeatures } from './composition/renderer-feature-composition.js';
import { RendererFeatureEventsProvider } from './composition/renderer-feature-events-context.js';
import { RendererKernelProvider } from './kernel/renderer-plugins/RendererKernelProvider.js';
import { CodeAppearanceProvider } from './shared/code/CodeAppearanceProvider.js';
import { applyDesktopPlatformAttribute } from './shared/lib/desktopPlatform.js';
import { reportRendererError } from './shared/lib/rendererDiagnostics.js';
import { I18nProvider, initializeLocalePreference } from './shared/i18n/I18nProvider.js';
import { initializeAccentColorPreference } from './shared/preferences/useAccentColorPreference.js';
import { initializeAppearancePreference } from './shared/preferences/useAppearancePreferences.js';
import { initializeCodeAppearancePreference } from './shared/preferences/useCodeAppearancePreferences.js';
import { initializeSidebarBackgroundPreference } from './shared/preferences/useSidebarBackgroundPreference.js';
import { initializeThemePreference } from './shared/preferences/useThemeTransition.js';
import { KeyboardShortcutsProvider } from './shared/shortcuts/KeyboardShortcutsProvider.js';

// Shared defaults must load before feature styles so scoped components can override them.
import './shared/styles/tokens.css';
import './shared/styles/theme-transition.css';
import './shared/styles/beui.css';
import './app/styles/app.css';
import './features/settings/styles/settings-data-root.css';
import './shared/styles/file-icons.css';
import './shared/styles/brand-icons.css';
import './shared/styles/plugin-icons.css';
import './shared/styles/primitives.css';
import '@setsuna-desktop/renderer-ui/styles.css';
import './app/styles/sidebar.css';
import './app/styles/project-editor.css';
import './features/workspace/styles/panel-chrome.css';
import './features/workspace/styles/workspace.css';
import './features/workspace/styles/bottom-panel.css';
import './features/chat/styles/chat.css';
import './shared/styles/loading-indicators.css';
import './kernel/declarative-plugin-ui/declarative-plugin-ui.css';
import './features/chat/styles/markdown.css';
import './features/chat/styles/chat-composer.css';
import './features/chat/styles/chat-send-queue.css';
import './app/styles/sidebar-search.css';
import './shared/styles/code-theme.css';

async function bootstrapRenderer(): Promise<void> {
  // Main loads this module while runtime starts; preferences and Feature setup may call IPC.
  await window.setsunaDesktop?.desktop.whenReady();
  applyDesktopPlatformAttribute();
  initializeLocalePreference();
  initializeThemePreference();
  initializeAccentColorPreference();
  initializeAppearancePreference();
  initializeCodeAppearancePreference();
  initializeSidebarBackgroundPreference();
  const features = await activateBuiltinRendererFeatures();
  // A draft guard may cancel beforeunload; only dispose after closing is accepted.
  window.addEventListener('unload', () => {
    void features.composition.dispose();
  }, { once: true });

  createRoot(document.getElementById('root') as HTMLElement).render(
    <React.StrictMode>
      <I18nProvider messageCatalog={features.messages}>
        <RendererKernelProvider runtime={features.rendererPlugins}>
          <RendererFeatureEventsProvider events={features.events}>
            <BuiltinRendererFeatureServicesBoundary services={features.services}>
              <KeyboardShortcutsProvider>
                <CodeAppearanceProvider>
                  <App />
                </CodeAppearanceProvider>
              </KeyboardShortcutsProvider>
            </BuiltinRendererFeatureServicesBoundary>
          </RendererFeatureEventsProvider>
        </RendererKernelProvider>
      </I18nProvider>
    </React.StrictMode>,
  );
}

window.addEventListener('error', (event) => void reportRendererError('window', event.error));
window.addEventListener('unhandledrejection', (event) => void reportRendererError('unhandledrejection', event.reason));

void bootstrapRenderer().catch((error: unknown) => {
  void reportRendererError('bootstrap', error);
  console.error('[RendererFeatureComposition]', error);
  renderRendererBootstrapFatalSurface(error);
});
