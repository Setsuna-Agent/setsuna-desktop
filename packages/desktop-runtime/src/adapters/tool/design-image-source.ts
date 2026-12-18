import path from 'node:path';
import { MAX_WORKSPACE_IMAGE_BYTES, resolveWorkspaceFileReference, workspaceTarget } from '@setsuna-desktop/contracts';
import type { ToolExecutionContext } from '../../ports/tool-host.js';
import type { WorkspaceProjectStore } from '../../ports/workspace-project-store.js';
import { readThreadAttachmentImage, type ThreadAttachmentImageSource } from '../../utils/thread-attachment-image.js';
import { objectInput, requiredStringArg } from './tool-input.js';
import { workspaceProjectIdForToolContext } from './workspace-tool-context.js';

type Projects = Pick<WorkspaceProjectStore, 'getStatus' | 'readFile'>;

async function projectImage(projects: Projects | undefined, context: ToolExecutionContext, sourcePath: string) {
  const projectId = workspaceProjectIdForToolContext(undefined, context);
  if (!projects || !projectId) throw new Error('No active project for this image.');
  const { project, exists, readable } = await projects.getStatus(projectId);
  if (!project || !exists || !readable) throw new Error('The active project is unavailable.');
  const reference = resolveWorkspaceFileReference(project, sourcePath);
  if (!reference) throw new Error('Image must be in the active project.');
  context.signal?.throwIfAborted();
  // readFile resolves symlinks within the registered root and checks the file header, including SVG.
  const { preview } = await projects.readFile(workspaceTarget(project.id, reference.root.id), reference.path, { maxTextBytes: 0 });
  if (preview?.kind !== 'image') throw new Error('Expected a supported workspace image within the size limit.');
  return { name: path.basename(reference.path), base64: preview.base64, mimeType: preview.mimeType };
}

async function cropPng(data: Buffer, input: unknown, signal?: AbortSignal) {
  const rectangle = objectInput(input);
  const pixel = (key: string, min: number) => {
    const value = rectangle[key];
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) throw new Error('Invalid crop pixel coordinate: ' + key);
    return value;
  };
  const bounds = { left: pixel('x', 0), top: pixel('y', 0), width: pixel('width', 1), height: pixel('height', 1) };
  const { default: sharp } = await import('sharp');
  const image = sharp(data, { autoOrient: true, limitInputPixels: 32 * 1024 * 1024 });
  const { autoOrient: { width, height } } = await image.metadata();
  if (bounds.left + bounds.width > width || bounds.top + bounds.height > height) throw new Error('Crop must fit inside the oriented image.');
  signal?.throwIfAborted();
  const png = await image.extract(bounds).png().timeout({ seconds: 5 }).toBuffer();
  if (png.length > MAX_WORKSPACE_IMAGE_BYTES) throw new Error('Cropped image exceeds the workspace image limit.');
  return png.toString('base64');
}

// Resolve bytes after authorization, without putting them in the model's arguments or result.
export async function resolveDesignImageSource(args: Record<string, unknown>, context: ToolExecutionContext,
  images: ThreadAttachmentImageSource, projects?: Projects) {
  const { sourcePath, attachmentId, crop } = args;
  if (args.action !== 'image' || args.base64 !== undefined || args.url !== undefined || args.source !== undefined
    || context.programImage || (sourcePath === undefined) === (attachmentId === undefined)) {
    throw new Error('Choose one image source: sourcePath, attachmentId or base64. Pixel crops require a path or attachment.');
  }
  context.signal?.throwIfAborted();
  const source = sourcePath !== undefined
    ? await projectImage(projects, context, requiredStringArg(sourcePath, 'sourcePath'))
    : await readThreadAttachmentImage(images, context.threadId, requiredStringArg(attachmentId, 'attachmentId'));
  context.signal?.throwIfAborted();
  const name = args.name === undefined ? path.basename(source.name.replaceAll('\\', '/')) : requiredStringArg(args.name, 'name');
  if (crop !== undefined) {
    if (source.mimeType === 'image/svg+xml') throw new Error('Import SVGs without a pixel crop.');
    const base64 = await cropPng('data' in source ? source.data : Buffer.from(source.base64, 'base64'), crop, context.signal);
    return { action: 'image', name: path.parse(name).name + '.png', base64 };
  }
  if ('data' in source && source.data.length > MAX_WORKSPACE_IMAGE_BYTES) {
    throw new Error('Image exceeds the design asset limit. Crop the attachment or use a smaller file.');
  }
  return { action: 'image', name, base64: 'data' in source ? source.data.toString('base64') : source.base64 };
}
