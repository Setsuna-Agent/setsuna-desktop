import { compile, Polyfills } from 'tailwindcss';
import theme from 'tailwindcss/theme.css?raw';
import tokens from '@setsuna-desktop/renderer-ui/theme.css?raw';

// Compile complete candidates, including arbitrary values and variants. Never pass
// guest text as stylesheet source. CSS must not grant network or window-drag access.
function localUtility(candidate: string) {
  const decoded = candidate.replace(/\\([\da-f]{1,6})|\\(.)/gi, (_, hex, char) =>
    hex ? String.fromCharCode(parseInt(hex, 16)) : char);
  return !/[{};]|\/\*|@import|(?:url|image|image-set|src)\(|app-region|<\/style/i.test(decoded);
}

const source = theme.replace('@theme default', '@theme default inline') + '\n' + tokens;

// Tailwind's build() retains every previous candidate. Compile only the current
// set so clocks, streams and discarded messages cannot grow a global sheet.
export async function compileUtilities(classes: string, scope: string) {
  const selector = `[data-answer-scope="${scope}"]`;
  const compiler = await compile(`${source}\n@scope (${selector}) { :scope { @tailwind utilities; } }`,
    { polyfills: Polyfills.None });
  const css = compiler.build(classes.split(' ').filter(localUtility));
  // Explicit theme variable references can still emit a root declaration.
  // The export host serializes this sheet into an HTML style element.
  return css.replace(':root, :host {', selector + ' {').replace(/<\/style/gi, '<\\/style');
}
