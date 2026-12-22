// Build the model reference from the same allowlist used for direct and sandboxed JSX.
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalog } from '../packages/features/interactive-answer/src/renderer/jsx/protocol.js';

const directory = resolve(dirname(fileURLToPath(import.meta.url)), '../skills/display-in-chat');
const marker = '<!-- Generated JSX reference: pnpm generate:answer-catalog -->';
const signatures = Object.entries(catalog).map(([name, props]) =>
  `| ${name} | ${Object.keys(props).join(', ') || '—'} |`);

for (const suffix of ['', '.en-US']) {
  const destination = resolve(directory, `SKILL${suffix}.md`);
  const instructions = (await readFile(destination, 'utf8')).split(marker)[0].trimEnd();
  const examples = await readFile(resolve(directory, `references/examples${suffix}.md`), 'utf8');
  const section = suffix ? '## Component reference' : '## 组件目录';
  const common = suffix ? 'All components also accept `className` (Tailwind CSS) and `key`.'
    : '所有组件还支持 `className`（Tailwind CSS）和 `key`。';
  const heading = suffix ? '| JSX component | Allowed props |' : '| JSX 组件 | 允许的属性 |';
  await writeFile(destination, [
    instructions, '', marker, '', examples.trim(), '', section, '', common, '', heading, '| --- | --- |', ...signatures, '',
  ].join('\n'));
}
console.log(`Generated ${signatures.length} JSX component signatures in both display-in-chat Skill bodies`);
