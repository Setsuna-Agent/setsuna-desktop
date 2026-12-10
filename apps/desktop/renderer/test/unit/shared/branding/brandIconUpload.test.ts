// @vitest-environment happy-dom
import { BRAND_ICON_MAX_BYTES } from '@setsuna-desktop/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { readBrandIconFile } from '../../../../src/shared/branding/brandIconUpload.js';

afterEach(() => { vi.restoreAllMocks(); });

it('reads a selected WebP file into a storable custom icon', async () => {
  const webp = 'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
  const file = new File([Uint8Array.from(atob(webp), char => char.charCodeAt(0))], 'logo.webp', { type: 'image/webp' });
  await expect(readBrandIconFile(file)).resolves.toEqual({
    type: 'custom', dataUrl: `data:image/webp;base64,${webp}`,
  });
});

it('rejects unsupported, empty and oversized uploads before reading their contents', async () => {
  const read = vi.spyOn(FileReader.prototype, 'readAsDataURL');
  const copy = {
    invalidType: 'Unsupported format', emptyFile: 'Empty file', tooLarge: 'File too large',
    invalidContent: 'Invalid content', readError: 'Read failed',
  };
  const files = [
    [new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' }), copy.invalidType],
    [new File([], 'empty.png', { type: 'image/png' }), copy.emptyFile],
    [new File([new Uint8Array(BRAND_ICON_MAX_BYTES + 1)], 'large.png', { type: 'image/png' }), copy.tooLarge],
  ] as const;
  for (const [file, reason] of files) {
    await expect(readBrandIconFile(file, copy), file.name).rejects.toThrow(reason);
  }
  expect(read).not.toHaveBeenCalled();
});
