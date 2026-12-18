import type { WorkspaceEntry } from '@setsuna-desktop/contracts';
import { defineCapability } from '@setsuna-desktop/feature-core/capability';
import { defineFeature } from '@setsuna-desktop/feature-core/definition';
import type { ChatDesignScope, ProjectDesignEntry } from './chat-design.js';
import type { DesignStorage } from './design-storage.js';
import type { DesignCleanupSelection, LocalDesignInventory } from './design-cleanup.js';
import type { DesignDocument } from './document.js';
import type { CreateDesignDocumentInput, DesignDocumentListEntry, DesignDocumentRef, DesignImageExtension, DesignWorkspace, ListDesignDocumentEntriesInput, MoveDesignDocumentInput } from './operations.js';
import type { DesignScriptCanvas } from './design-script-parameters.js';
import type { DesignPackageImporters, DesignPackageImportResult, DesignPackageReceipt, ImportDesignPackageInput, PrepareDesignPackageInput } from './design-package.js';

export * from './design-mcp.js';
export * from './design-package.js';
export * from './design-cleanup.js';
export * from './design-export.js';
export * from './design-publication.js';
export type { DesignAnnotation, DesignAnnotationAnchor, DesignAnnotationEdit, DesignAnnotationSize, DesignAnnotationStyle } from './design-annotations.js';
export {
  designBlendModes, designDocumentCodec, designDocumentVersion, designFillImageFits, designFontFamilies, designGradientKinds, designImageFits, designTextAlignments,
  indexDesignParents, maxDesignFills, maxDesignGradientStops, maxDesignStrokes, parseAssetPath, validateDesignComponents,
  type DesignBlendMode, type DesignContentOverride, type DesignDocument, type DesignEdit, type DesignEllipse, type DesignFill, type DesignFillImage,
  type DesignFrame, type DesignGradient, type DesignGradientAxis, type DesignGradientStop, type DesignImage, type DesignInteraction, type DesignLayout, type DesignLibraryLinks, type DesignNode,
  type DesignPaint, type DesignQuad, type DesignRectangle, type DesignScript, type DesignShadow, type DesignSizeMode, type DesignStroke, type DesignStyle, type DesignText,
  type DesignTextRun, type DesignTypography, type DesignVector, type DesignWeb,
} from './document.js';
export { maxDesignScriptBytes, parseDesignScriptPath, parseDesignScriptSource, parseDesignWebUrl } from './design-content-source.js';
export type { DesignScriptCanvas, DesignScriptInputs, DesignScriptParameter, DesignScriptValue } from './design-script-parameters.js';
export { designFontWeights } from './design-fonts.js';
export { designTypographyOf, resolveDesignNodeStyles } from './design-styles.js';
export { designDocumentAssetPaths, designDocumentImagePaths, designLayerImagePaths, designLayerShaderPaths, designPaintImagePaths } from './design-image-references.js';
export { maxDesignShaderBytes, parseDesignShaderPath, parseDesignShaderSource,
  type DesignShaderPaint, type DesignShaderSampler, type DesignShaderValue } from './design-shader.js';
export { rebaseDesignTextRuns, updateDesignTextRange } from './design-text-runs.js';
export { designDocumentFileExtension, designDocumentFileName, isDesignDocumentPath } from './design-resource-id.js';
export { designLibraryFileLinks, findBundledDesignLibrary, isDesignLibraryPresetDocumentId } from './design-library-presets.js';
export {
  defaultDesignPolygonSides, designBrushPresets, designIconNames, designPencilPresets, designSvgNumberPattern, maxDesignPathAnchors, maxDesignPolygonSides, maxDesignSvgPaths,
  minDesignPolygonSides, parseDesignSvgNumber, parseDesignSvgPathData,
  type DesignFreehandStyle, type DesignIconName, type DesignPathAnchor, type DesignPathGeometry, type DesignSvgGeometry, type DesignSvgMatrix,
  type DesignSvgPath, type DesignSvgViewBox, type DesignVectorGeometry,
} from './vector-geometry.js';
export {
  designFileKey, parseDesignWorkspace, commitDesignEdits, createDesignDocument, deleteDesignDocument, designImageExtensions, designImageFileExtensions, importDesignImage, importDesignScript,
  importDesignShader, listDesignDocumentEntries, listDesignDocuments, moveDesignDocument, navigateDesignHistory, readDesignDocument, readDesignScriptParameters, readDesignShader, renderDesignScript, resolveDesignDocumentRoot,
  type CommitDesignEditsInput, type CreateDesignDocumentInput, type DesignImageExtension,
  parseDesignTurnSummary, type DesignChatTurn, type DesignTurnSummary, type DesignTurnHistory,
  type DesignDocumentListEntry, type DesignDocumentRef, type DesignSnapshot, type DesignWorkspace, type ImportDesignImageInput, type ImportDesignScriptInput, type MoveDesignDocumentInput, type NavigateDesignHistoryInput,
  type ImportDesignShaderInput, type ReadDesignScriptParametersInput, type ReadDesignShaderInput, type RenderDesignScriptInput,
} from './operations.js';

export const designFeature = defineFeature('design');

export const designProfileStorageCapability = defineCapability<Readonly<{ dataDir: string }>>({
  id: 'design.profile-storage',
  description: 'Store imported fonts and temporary design checkpoints in the local runtime profile.',
});

export const designScriptSandboxCapability = defineCapability<Readonly<{
  evaluate(source: string, canvas: DesignScriptCanvas, signal: AbortSignal): Promise<unknown>;
}>>({
  id: 'design.script-sandbox',
  description: 'Evaluate canvas scripts with no host capabilities.',
});

export type DesignWorkspaceDocument = Readonly<{
  key: string;
  workspaceRoot?: string;
  /** Whether the resource directory is inside a bound project. */
  projectBacked?: boolean;
  importedAssets?(documentId: string, accept: (path: string) => boolean): Promise<readonly string[]>;
  chatOrigin?(documentId: string): Promise<string | undefined>;
  linkedProject?(documentId: string): Promise<string | null | undefined>;
  read(): Promise<Readonly<{ content: string; revision: string }>>;
  replace(content: string, expectedRevision: string, previous: DesignDocument, next: DesignDocument): Promise<string>;
}>;

export { designDirectoryGrant, designDirectoryGrants, getDesignCatalog, setDesignProject, searchDesignImages, readDesignImage, type DesignDirectory, type DesignCatalog } from './design-storage.js';

export interface DesignWorkspaceFiles extends DesignStorage {
  listLocalFiles(signal: AbortSignal): Promise<LocalDesignInventory>;
  removeUnusedAssets(assets: readonly DesignCleanupSelection[], signal: AbortSignal): Promise<readonly string[]>;
  projectDesigns(projectId: string, signal: AbortSignal): Promise<ProjectDesignEntry[]>;
  list(workspace: DesignWorkspace, signal: AbortSignal, chat?: ChatDesignScope): Promise<readonly string[]>;
  listEntries(workspace: ListDesignDocumentEntriesInput, signal: AbortSignal): Promise<readonly DesignDocumentListEntry[]>;
  create(input: CreateDesignDocumentInput, content: string, signal: AbortSignal): Promise<WorkspaceEntry>;
  move(input: MoveDesignDocumentInput, signal: AbortSignal): Promise<DesignDocumentRef>;
  delete(ref: DesignDocumentRef & { expectedRevision?: string }, signal: AbortSignal): Promise<void>;
  resolveResourceRoot(ref: DesignDocumentRef, signal: AbortSignal): Promise<DesignDocumentRef>;
  preparePackage(input: PrepareDesignPackageInput, builtinRevision: (path: string) => Promise<string>, signal: AbortSignal): Promise<DesignPackageReceipt>;
  importPackage(input: ImportDesignPackageInput, signal: AbortSignal, importers?: DesignPackageImporters): Promise<DesignPackageImportResult>;
  importImage(ref: DesignDocumentRef, image: Readonly<{ name: string; extension: DesignImageExtension; bytes: Uint8Array }>,
    signal: AbortSignal): Promise<string>;
  importSource(ref: DesignDocumentRef, asset: Readonly<{ name: string; source: string; extension: 'js' | 'glsl' }>, signal: AbortSignal): Promise<string>;
  readSource(ref: DesignDocumentRef, assetPath: string, maxBytes: number, signal: AbortSignal): Promise<string>;
  withDocument<T>(
    ref: DesignDocumentRef, signal: AbortSignal, operation: (file: DesignWorkspaceDocument) => Promise<T>,
  ): Promise<T>;
}

export const designWorkspaceFilesCapability = defineCapability<DesignWorkspaceFiles>({
  id: 'design.workspace-files',
  description: 'Manage design files and their workspace assets.',
});
export { designTurnHostCapability, designToolsCapability, designToolNames, type DesignTurnHost, type DesignToolService } from './design-task.js';

export * from './chat-design.js';
export { designOwnerCodec } from './design-conversations.js';
export type { DesignConversationOwner, DesignConversation } from './design-conversations.js';
