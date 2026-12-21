import { createParser, Renderer, type OpenUIError, type ParseResult } from '@openuidev/react-lang';
import { OpenUiFailureContext } from '../generative-ui/OpenUiComponentBoundary.js';
import { OpenUiControlScope } from '../generative-ui/OpenUiControls.js';
import { isCompleteOpenUiPresentation, maxOpenUiCharacters } from '../generative-ui/openUiValidation.js';
import { openUiExportLibrary } from './openUiExportLibrary.js';
import { renderComponentExport, type ExportContext } from './componentExport.js';

const parser = createParser(openUiExportLibrary.toJSONSchema(), openUiExportLibrary.root);

export async function renderOpenUiExport(code: string, mode: 'light' | 'dark') {
  if (code.length > maxOpenUiCharacters) return null;
  try {
    if (!isCompleteOpenUiPresentation(parser.parse(code))) return null;
  } catch {
    return null;
  }
  return renderComponentExport(mode, context => <LegacyContent code={code} {...context} />);
}

function LegacyContent({ code, scope, onReady, onFailure }: ExportContext & { code: string }) {
  const parsed = (result: ParseResult | null) => {
    if (result && isCompleteOpenUiPresentation(result)) onReady();
    else onFailure();
  };
  const onError = (errors: OpenUIError[]) => {
    if (errors.some((error) => error.severity !== 'warning')) onFailure();
  };
  return <OpenUiFailureContext.Provider value={{ source: code, onRenderError: onFailure }}>
    <OpenUiControlScope.Provider value={scope}>
      <Renderer response={code} library={openUiExportLibrary} isStreaming={false}
        onParseResult={parsed} onError={onError} publishObservability={false} />
    </OpenUiControlScope.Provider>
  </OpenUiFailureContext.Provider>;
}
