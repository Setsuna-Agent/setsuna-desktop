import type { DesignPackagePreview, DesignSavedVersion } from './design-package.js';

export type DesignLayerExport = Readonly<{ kind: 'html' | 'svg' | 'png'; name: string; content: string }>;
export const maxDesignSketchExportBytes = 128 * 1024 ** 2;
export type DesignSketchExport = Readonly<{ kind: 'sketch'; name: string; bytes: Uint8Array; archive: DesignPackagePreview }>;
export type DesignExportInput = DesignLayerExport | DesignSketchExport | Readonly<{ kind: 'zip'; version: DesignSavedVersion }>;

export type DesignPreparedExport = Readonly<{ name: string; archive?: DesignPackagePreview }>;
export type DesignExportFileAction = 'save' | 'open' | 'reveal';
