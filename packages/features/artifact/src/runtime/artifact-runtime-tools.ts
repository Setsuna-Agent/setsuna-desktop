import { runtimeText, type RuntimeInterfaceLanguage } from '@setsuna-desktop/contracts';
import { isTemporaryWorkspaceProjectId, type RuntimeToolDefinition } from '@setsuna-desktop/contracts';
import path from 'node:path';
import {
  PUBLISH_ARTIFACT_TOOL_NAME,
  artifactResultEnvelope,
  type ArtifactRuntimeToolService,
  type ArtifactToolExecutionContext,
  type ArtifactWorkspaceFiles,
  type RuntimeArtifact,
} from '../contracts/index.js';

function publishArtifactDefinition(language?: RuntimeInterfaceLanguage): RuntimeToolDefinition {
  const text = runtimeText(language);
  return {
    name: PUBLISH_ARTIFACT_TOOL_NAME,
    description: text('Publish an existing final deliverable from the active workspace so the user can open it directly from the chat response.', "发布工作区中已有的最终交付文件，让用户可以直接从聊天回复打开。"),
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        projectId: { type: 'string', description: text('Optional registered project id. Defaults to the current thread workspace, then the temporary workspace.', "可选已注册项目 ID；默认当前任务工作区，其次使用临时工作区。") },
        path: { type: 'string', description: text('Existing deliverable path, relative to the project root or absolute inside that root.', "已有交付文件的路径，可为相对于项目根目录的路径或该根目录内的绝对路径。") },
      },
      required: ['path'],
    },
  };
}

const artifactMimeTypes: Readonly<Record<string, string>> = {
  '.csv': 'text/csv',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.gif': 'image/gif',
  '.gz': 'application/gzip',
  '.htm': 'text/html',
  '.html': 'text/html',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.json': 'application/json',
  '.key': 'application/vnd.apple.keynote',
  '.md': 'text/markdown',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
  '.odt': 'application/vnd.oasis.opendocument.text',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.rtf': 'application/rtf',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
  '.wav': 'audio/wav',
  '.webm': 'video/webm',
  '.webp': 'image/webp',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xml': 'application/xml',
  '.zip': 'application/zip',
};

export class ArtifactRuntimeTools implements ArtifactRuntimeToolService {
  constructor(private readonly projects: ArtifactWorkspaceFiles) {}

  async listTools(context: ArtifactToolExecutionContext): Promise<RuntimeToolDefinition[]> {
    return [publishArtifactDefinition(context.interfaceLanguage)];
  }

  toolRuntimeProfile(name: string) {
    return name === PUBLISH_ARTIFACT_TOOL_NAME
      ? { supportsParallel: true as const }
      : null;
  }

  systemPrompt(
    context: ArtifactToolExecutionContext,
    request?: Readonly<{ tools: RuntimeToolDefinition[] }>,
  ): string | null {
    const text = runtimeText(context.interfaceLanguage);
    if (request && !request.tools.some((tool) => tool.name === PUBLISH_ARTIFACT_TOOL_NAME)) return null;
    return [
      text('Verify the final file, then call publish_artifact once per deliverable. For PPTX, DOCX, XLSX or a reduced image preview, find artifact_preview via search_tools.', "验证最终文件后，为每个交付文件调用一次 publish_artifact。检查 PPTX、DOCX、XLSX 或图片缩略图，可用 search_tools 查找 artifact_preview。"),
      text('Deliverables include reports, web pages, PDFs, documents, spreadsheets, presentations, images, archives, and media files.', "交付物包括报告、网页、PDF、文档、电子表格、演示文稿、图片、压缩包和媒体文件。"),
      text('Do not publish source code, helper scripts, caches, or intermediate build files unless the user explicitly requested that file itself as the deliverable.', "不要发布源代码、辅助脚本、缓存或中间构建文件，除非用户明确要求该文件本身作为交付物。"),
    ].join(' ');
  }

  async runTool(name: string, input: unknown, context: ArtifactToolExecutionContext) {
    if (name !== PUBLISH_ARTIFACT_TOOL_NAME) throw new Error(`Unknown tool: ${name}`);
    const args = objectInput(input);
    const projectId = workspaceProjectIdForContext(optionalText(args.projectId), context);
    const project = await this.projectFor(projectId);
    const requestedPath = requiredText(args.path, 'path');
    const relativePath = path.isAbsolute(requestedPath)
      ? path.relative(project.path, requestedPath)
      : requestedPath;
    const metadata = await this.projects.inspectFile(project.id, relativePath);
    const artifactPath = normalizeDisplayPath(metadata.path);
    const artifact: RuntimeArtifact = {
      id: `artifact_${safeIdPart(context.toolCallId ?? `${project.id}_${artifactPath}`)}`,
      kind: 'file',
      name: path.basename(artifactPath),
      projectId: project.id,
      workspaceRoot: project.path,
      path: artifactPath,
      mimeType: artifactMimeType(artifactPath),
      size: metadata.size,
      modifiedAt: metadata.modifiedAt,
    };
    return {
      content: `Published artifact ${artifact.path} (${artifact.mimeType}, ${artifact.size} bytes).`,
      preview: `发布产物 ${artifact.path}`,
      data: artifactResultEnvelope(artifact),
    };
  }

  private async projectFor(projectId?: string): Promise<{ id: string; path: string }> {
    const status = await this.projects.getStatus(projectId);
    if (!status.project?.path || !status.exists || !status.readable) {
      throw new Error('No readable workspace is available for publish_artifact.');
    }
    return { id: status.project.id, path: status.project.path };
  }
}

function workspaceProjectIdForContext(
  explicitProjectId: string | undefined,
  context: ArtifactToolExecutionContext,
): string | undefined {
  const backingProjectId = context.environment?.workspaceProjectId?.trim();
  const logicalProjectId = context.projectId?.trim();
  if (explicitProjectId) {
    if (isTemporaryWorkspaceProjectId(explicitProjectId)) {
      const activeWorkspaceId = backingProjectId || context.environment?.id.trim() || logicalProjectId;
      if (explicitProjectId !== activeWorkspaceId) {
        throw new Error('A conversation temporary workspace can only be used by its active thread.');
      }
    }
    if (backingProjectId && explicitProjectId === logicalProjectId) return backingProjectId;
    return explicitProjectId;
  }
  return backingProjectId || logicalProjectId || context.environment?.id.trim() || undefined;
}

function objectInput(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Tool input must be an object.');
  }
  return value as Record<string, unknown>;
}

function requiredText(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${field} is required.`);
  return value.trim();
}

function optionalText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function artifactMimeType(filePath: string): string {
  return artifactMimeTypes[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

function safeIdPart(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]+/gu, '_').slice(0, 120) || 'file';
}

function normalizeDisplayPath(value: string): string {
  return value.replace(/\\/gu, '/');
}
