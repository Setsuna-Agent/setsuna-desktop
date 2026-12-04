import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import packageJson from '../package.json' with { type: 'json' };
import { releaseTargets } from './release-assets.mjs';

const [downloadedArg, uploadArg] = process.argv.slice(2);
const downloadedDir = path.resolve(downloadedArg ?? 'release-artifacts/downloaded');
const uploadDir = path.resolve(uploadArg ?? 'release-artifacts/upload');
const tag = process.env.RELEASE_TAG || `v${packageJson.version}`;
const repository = process.env.GITHUB_REPOSITORY || 'Setsuna-Agent/setsuna-desktop';
if (tag.replace(/^v/u, '') !== packageJson.version) throw new Error('Release tag does not match package version.');

async function listFiles(rootDir) {
  const entries = await readdir(rootDir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const filePath = path.join(rootDir, entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(filePath));
    else if (entry.isFile()) files.push(filePath);
  }
  return files;
}

const assetNames = new Set(releaseTargets.flatMap((target) => target.fileNames));
const assets = new Map();
for (const filePath of await listFiles(downloadedDir)) {
  const fileName = path.basename(filePath);
  if (!assetNames.has(fileName)) continue;
  if (assets.has(fileName)) throw new Error(`Release asset name collision: ${fileName}`);
  assets.set(fileName, filePath);
}

// Validate the complete release before preparing anything for publication.
const missing = [...assetNames].filter((name) => !assets.has(name));
if (missing.length) throw new Error(`Missing release assets: ${missing.join(', ')}`);

await rm(uploadDir, { recursive: true, force: true });
await mkdir(uploadDir, { recursive: true });
const manifest = { version: tag, name: process.env.RELEASE_NAME_INPUT || `Setsuna Desktop ${tag}`, assets: [] };
const downloadBase = `https://github.com/${repository}/releases/download/${encodeURIComponent(tag)}`;
for (const { platform, arch, fileNames } of releaseTargets) {
  for (const name of fileNames) {
    const destination = path.join(uploadDir, name);
    await copyFile(assets.get(name), destination);
    const sha256 = createHash('sha256').update(await readFile(destination)).digest('hex');
    manifest.assets.push({ platform, arch, name, url: `${downloadBase}/${encodeURIComponent(name)}`, sha256 });
  }
}
const checksumLines = manifest.assets.map(({ name, sha256 }) => `${sha256}  ${name}`);
await writeFile(path.join(uploadDir, 'SHA256SUMS'), `${checksumLines.join('\n')}\n`);
await writeFile(path.join(uploadDir, 'update.json'), `${JSON.stringify(manifest, null, 2)}\n`);

console.log(`Prepared ${assetNames.size} assets, SHA256SUMS and update.json in ${uploadDir}.`);
