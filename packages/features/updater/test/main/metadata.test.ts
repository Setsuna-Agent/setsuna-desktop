import { describe, expect, it } from 'vitest';
import { compareVersions, isNewerVersion, parseReleaseManifest } from '../../src/main/metadata.js';

describe('desktop update metadata', () => {
  it('compares release tag versions against the packaged app version', () => {
    expect(compareVersions('v0.2.0', '0.1.9')).toBe(1);
    expect(compareVersions('0.1.0', 'v0.1.0')).toBe(0);
    expect(isNewerVersion('v0.2.0', '0.1.9')).toBe(true);
    expect(isNewerVersion('v0.1.0', '0.1.0')).toBe(false);
    expect(isNewerVersion('v0.1.4-fix.1', '0.1.4')).toBe(true);
  });

  it('rejects unsafe local filenames and download URLs outside the declared release', () => {
    const repository = 'org/app';
    const version = 'v0.2.0';
    const name = 'Setsuna-Desktop-update.exe';
    const url = `https://github.com/${repository}/releases/download/${version}/${name}`;
    const asset = { name, platform: 'win32', arch: 'x64', url, sha256: 'a'.repeat(64) };
    for (const invalid of [
      { name: '../outside.exe' },
      { name: '..\\outside.exe' },
      { url: url.replace('/org/app/', '/other/app/') },
      { url: url.replace(version, 'latest') },
    ]) {
      expect(() => parseReleaseManifest({ version, assets: [{ ...asset, ...invalid }] }, repository)).toThrow();
    }
  });
});
