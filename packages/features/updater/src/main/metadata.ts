export type ReleaseAsset = {
  name: string;
  platform: string;
  arch: string;
  url: string;
  sha256: string;
};

export type ReleaseInfo = {
  version: string;
  name: string;
  releaseUrl: string;
  assets: ReleaseAsset[];
};

export function normalizeVersion(version: string): string {
  return version.trim().replace(/^v/iu, '');
}

export function compareVersions(left: string, right: string): number {
  const leftParts = normalizeVersion(left).split(/[.-]/u);
  const rightParts = normalizeVersion(right).split(/[.-]/u);
  const length = Math.max(leftParts.length, rightParts.length);

  for (let index = 0; index < length; index += 1) {
    const leftPart = leftParts[index] ?? '0';
    const rightPart = rightParts[index] ?? '0';
    const leftNumber = Number(leftPart);
    const rightNumber = Number(rightPart);

    if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber)) {
      if (leftNumber > rightNumber) return 1;
      if (leftNumber < rightNumber) return -1;
      continue;
    }

    const textComparison = leftPart.localeCompare(rightPart);
    if (textComparison !== 0) return textComparison > 0 ? 1 : -1;
  }

  return 0;
}

export function isNewerVersion(latestVersion: string, currentVersion: string): boolean {
  return compareVersions(latestVersion, currentVersion) > 0;
}

/** Only names inside the configured repository's tagged release may reach the filesystem or a mirror. */
export function parseReleaseManifest(value: unknown, repository: string): ReleaseInfo {
  if (!isRecord(value) || typeof value.version !== 'string'
    || !/^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u.test(value.version)
    || !Array.isArray(value.assets) || !value.assets.length) {
    throw new Error('Invalid update.json release metadata.');
  }
  const tag = encodeURIComponent(value.version);
  const repositoryUrl = `https://github.com/${repository}`;
  const assets = value.assets.map((asset: unknown): ReleaseAsset => {
    if (!isRecord(asset) || typeof asset.name !== 'string' || !/^Setsuna-Desktop-[A-Za-z0-9._+-]+$/u.test(asset.name)
      || typeof asset.platform !== 'string' || typeof asset.arch !== 'string'
      || typeof asset.url !== 'string' || typeof asset.sha256 !== 'string' || !/^[a-f0-9]{64}$/iu.test(asset.sha256)) {
      throw new Error('Invalid update.json asset or SHA-256 checksum.');
    }
    const assetPath = `/releases/download/${tag}/${encodeURIComponent(asset.name)}`;
    if (asset.url.slice(0, repositoryUrl.length).toLowerCase() !== repositoryUrl.toLowerCase()
      || asset.url.slice(repositoryUrl.length) !== assetPath) {
      throw new Error('Update asset URL does not match the tagged release.');
    }
    return { name: asset.name, platform: asset.platform, arch: asset.arch, url: asset.url, sha256: asset.sha256.toLowerCase() };
  });
  return {
    version: value.version,
    name: typeof value.name === 'string' ? value.name : value.version,
    releaseUrl: `${repositoryUrl}/releases/tag/${tag}`,
    assets,
  };
}

/** GitHub's release API supplies its own digest for each published installer. */
export function parseGitHubRelease(value: unknown, repository: string): ReleaseInfo {
  if (!isRecord(value) || typeof value.tag_name !== 'string' || !Array.isArray(value.assets)) {
    throw new Error('Invalid GitHub release metadata.');
  }
  const prefix = `Setsuna-Desktop-${normalizeVersion(value.tag_name)}-`;
  const assets = value.assets.flatMap((asset: unknown) => {
    if (!isRecord(asset) || typeof asset.name !== 'string' || !asset.name.startsWith(prefix)) return [];
    const target = /^(mac|windows)-(arm64|x64)\.(zip|dmg|exe|msi)$/u.exec(asset.name.slice(prefix.length));
    if (!target) return [];
    const digest = typeof asset.digest === 'string' ? /^sha256:([a-f0-9]{64})$/iu.exec(asset.digest) : null;
    return [{
      name: asset.name,
      platform: target[1] === 'mac' ? 'darwin' : 'win32',
      arch: target[2],
      url: asset.browser_download_url,
      sha256: digest?.[1],
    }];
  });
  return parseReleaseManifest({ version: value.tag_name, name: value.name, assets }, repository);
}

export function selectUpdateAsset(assets: ReleaseAsset[], platform: NodeJS.Platform, arch: string): ReleaseAsset | null {
  if (platform !== 'darwin' && platform !== 'win32') return null;
  const extensions = platform === 'darwin' ? ['.zip', '.dmg'] : ['.exe', '.msi', '.zip'];
  // Windows on ARM can use the x64 installer when the manifest has no native package.
  const architectures = platform === 'win32' && arch === 'arm64' ? ['arm64', 'x64'] : [arch];
  for (const targetArch of architectures) {
    const targets = assets.filter((asset) => asset.platform === platform && asset.arch === targetArch);
    for (const extension of extensions) {
      const match = targets.find((asset) => asset.name.toLowerCase().endsWith(extension));
      if (match) return match;
    }
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
