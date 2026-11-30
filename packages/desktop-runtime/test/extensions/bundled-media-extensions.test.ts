import {
  OPENAI_IMAGE_GENERATION_TOOL_NAME,
  OPENAI_VISION_RECOGNITION_PLUGIN_ID,
  OPENAI_VISION_RECOGNITION_TOOL_NAME,
} from '@setsuna-desktop/contracts';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  inspectBundleTree,
  readPluginManifest,
  type ParsedPluginManifest,
} from '../../src/adapters/plugin/file-plugin-bundle-model.js';
import { ExtensionToolHost } from '../../src/adapters/tool/extension-tool-host.js';
import { ExtensionManager } from '../../src/extensions/extension-manager.js';
import type { InstalledPluginRecord } from '../../src/ports/plugin-bundle-store.js';
import type { ToolExecutionContext, ToolTurnCleanupOutcome } from '../../src/ports/tool-host.js';

describe('bundled media extensions', () => {
  it('keeps image generation tool behavior in the bundle and uses the host only for private assets', async () => {
    const root = path.resolve('plugins/openai-image-generation');
    const manifest = await readPluginManifest(root);
    expect(manifest.extension?.capabilities).toEqual(['tools', 'image-generation']);
    expect(manifest.tools).toEqual([expect.objectContaining({
      name: OPENAI_IMAGE_GENERATION_TOOL_NAME,
      exposure: 'direct',
      requiresApproval: false,
    })]);

    const generate = vi.fn(async () => ({
      attachments: [{
        id: 'generated_image_call_1_1',
        name: 'generated-1.png',
        type: 'image/png',
        size: 68,
        source: 'generated',
        assetId: 'generated_image_asset_1',
        modelVisible: false,
      }],
      workspaceFiles: [{ projectId: 'project_1', path: 'generated-images/call_1-1.png' }],
      revisedPrompts: ['a revised prompt'],
      model: 'gpt-image-1',
      size: '1024x1024',
    }));
    const cleanupTurn = vi.fn(async () => undefined);
    const manager = await extensionManager(root, {
      imageGeneration: {
        isAvailable: async () => true,
        generate,
        cleanupTurn,
      },
    });
    const host = new ExtensionToolHost(manager);
    const context = {
      threadId: 'thread_1',
      turnId: 'turn_1',
      toolCallId: 'call_1',
      permissionProfile: 'workspace-write' as const,
      environment: {
        id: 'workspace.project_1',
        cwd: '/workspace',
        workspaceRoot: '/workspace',
        workspaceRoots: ['/workspace'],
      },
    };

    try {
      await expect(host.listTools(context)).resolves.toEqual([
        expect.objectContaining({ name: OPENAI_IMAGE_GENERATION_TOOL_NAME }),
      ]);
      await expect(host.runTool(OPENAI_IMAGE_GENERATION_TOOL_NAME, {
        prompt: 'a moon above a lake',
        n: 1,
        size: '1024x1024',
      }, context)).resolves.toMatchObject({
        content: expect.stringContaining('Workspace files ready for publish_artifact'),
        attachments: [{ source: 'generated', assetId: 'generated_image_asset_1' }],
        preview: 'Generated 1 image',
        data: {
          resultKind: 'image-generation.result',
          resultMajor: 1,
          payload: {
            imageCount: 1,
            model: 'gpt-image-1',
            size: '1024x1024',
          },
        },
        containsExternalContext: true,
      });
      expect(generate).toHaveBeenCalledWith({
        prompt: 'a moon above a lake',
        n: 1,
        size: '1024x1024',
      }, expect.objectContaining({
        threadId: 'thread_1',
        turnId: 'turn_1',
        toolCallId: 'call_1',
        permissionProfile: 'workspace-write',
      }));
      await host.cleanupTurn(context, { status: 'completed' });
      expect(cleanupTurn).toHaveBeenCalledWith(context, { status: 'completed' });
    } finally {
      await manager.shutdown();
    }
  });

  it('uses the vision bridge for text models or explicit selections, even when the worker is already active', async () => {
    const root = path.resolve('plugins/openai-vision-recognition');
    const manifest = await readPluginManifest(root);
    expect(manifest.extension?.capabilities).toEqual(['tools', 'vision-recognition']);
    expect(manifest.tools).toEqual([expect.objectContaining({
      name: OPENAI_VISION_RECOGNITION_TOOL_NAME,
      exposure: 'direct',
      requiresApproval: false,
    })]);

    const analyze = vi.fn(async () => ({
      content: 'The screenshot contains a settings dialog.',
      attachmentId: 'attachment_asset_1',
      attachmentName: 'settings.png',
      providerId: 'vision-provider',
      modelId: 'vision-model',
      model: 'qwen-vl-max',
    }));
    const manager = await extensionManager(root, {
      visionRecognition: {
        isAvailable: async () => true,
        analyze,
      },
    });
    const host = new ExtensionToolHost(manager);
    const context = {
      threadId: 'thread_1',
      turnId: 'turn_1',
      toolCallId: 'call_1',
      modelCapabilities: { supportsImages: true },
      selectedPluginIds: [OPENAI_VISION_RECOGNITION_PLUGIN_ID],
    };
    const args = { attachment_id: 'attachment_asset_1', prompt: 'Describe the dialog.' };

    try {
      const textModel = { ...context, modelCapabilities: { supportsImages: false } };
      await expect(host.listTools(textModel)).resolves.toEqual([
        expect.objectContaining({
          name: OPENAI_VISION_RECOGNITION_TOOL_NAME,
          description: expect.stringContaining('call this tool only when the user explicitly asks'),
        }),
      ]);
      await expect(host.listTools(context)).resolves.toEqual([]);
      await expect(host.runTool(OPENAI_VISION_RECOGNITION_TOOL_NAME, args, context)).rejects.toThrow('Select the vision recognition plugin or its Skill');
      expect(analyze).not.toHaveBeenCalled();

      const pluginSelected = { ...context, userSelections: { pluginIds: [OPENAI_VISION_RECOGNITION_PLUGIN_ID], skillIds: [] } };
      const skillSelected = { ...context, userSelections: { pluginIds: [], skillIds: manifest.skillEntries.map(({ id }) => id) } };
      await expect(host.listTools(pluginSelected)).resolves.toEqual([expect.objectContaining({ name: OPENAI_VISION_RECOGNITION_TOOL_NAME })]);
      await expect(host.runTool(OPENAI_VISION_RECOGNITION_TOOL_NAME, args, skillSelected)).resolves.toMatchObject({
        content: 'Vision model analysis for settings.png:\nThe screenshot contains a settings dialog.',
        preview: 'The screenshot contains a settings dialog.',
        data: {
          pluginId: OPENAI_VISION_RECOGNITION_PLUGIN_ID,
          attachmentId: 'attachment_asset_1',
          model: 'qwen-vl-max',
        },
        containsExternalContext: true,
      });
      expect(analyze).toHaveBeenCalledExactlyOnceWith(args, expect.objectContaining({ threadId: 'thread_1', turnId: 'turn_1' }));
    } finally {
      await manager.shutdown();
    }
  });

  it('lets vision recognition outlive the generic extension timeout', async () => {
    let notifyStarted!: () => void;
    const started = new Promise<void>((resolve) => { notifyStarted = resolve; });
    let releaseAnalysis!: () => void;
    const analysisGate = new Promise<void>((resolve) => { releaseAnalysis = resolve; });
    const root = path.resolve('plugins/openai-vision-recognition');
    const manager = await extensionManager(root, {
      visionRecognition: {
        isAvailable: async () => true,
        analyze: async () => {
          notifyStarted();
          await analysisGate;
          return {
            content: 'Slow but healthy vision result.',
            attachmentId: 'attachment_asset_1',
            attachmentName: 'settings.png',
            providerId: 'vision-provider',
            modelId: 'vision-model',
            model: 'qwen-vl-max',
          };
        },
      },
    }, {
      toolTimeoutMs: 10,
      visionRecognitionToolTimeoutMs: 1_000,
    });
    const host = new ExtensionToolHost(manager);
    const context = { threadId: 'thread_1', turnId: 'turn_1', toolCallId: 'call_1' };

    try {
      await host.listTools(context);
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const completed = expect(host.runTool(OPENAI_VISION_RECOGNITION_TOOL_NAME, {
        attachment_id: 'attachment_asset_1',
        prompt: 'Describe the dialog.',
      }, context)).resolves.toMatchObject({
        content: expect.stringContaining('Slow but healthy vision result.'),
      });
      await started;
      await vi.advanceTimersByTimeAsync(50);
      releaseAnalysis();
      await completed;
    } finally {
      releaseAnalysis();
      vi.useRealTimers();
      await manager.shutdown();
    }
  });
});

async function extensionManager(
  root: string,
  bridges: {
    imageGeneration?: {
      isAvailable(): Promise<boolean>;
      generate(input: unknown, context: ToolExecutionContext): Promise<unknown>;
      cleanupTurn(context: ToolExecutionContext, outcome: ToolTurnCleanupOutcome): Promise<void>;
    };
    visionRecognition?: {
      isAvailable(): Promise<boolean>;
      analyze(input: unknown, context: ToolExecutionContext): Promise<unknown>;
    };
  },
  timeouts: {
    toolTimeoutMs?: number;
    visionRecognitionToolTimeoutMs?: number;
  } = {},
): Promise<ExtensionManager> {
  const manifest = await readPluginManifest(root);
  const record = await installedRecord(root, manifest);
  return new ExtensionManager(
    { listInstalledRecords: async () => [structuredClone(record)] },
    {
      get: async () => undefined,
      set: async () => undefined,
      delete: async () => undefined,
    },
    { handle: async () => null },
    {
      ...bridges,
      workerEntryPath: path.resolve('packages/desktop-runtime/src/extensions/extension-worker-entry.ts'),
      workerExecArgv: ['--import', pathToFileURL(path.resolve('node_modules/tsx/dist/loader.mjs')).href],
      toolTimeoutMs: timeouts.toolTimeoutMs ?? 2_000,
      ...(timeouts.visionRecognitionToolTimeoutMs !== undefined
        ? { visionRecognitionToolTimeoutMs: timeouts.visionRecognitionToolTimeoutMs }
        : {}),
    },
  );
}

async function installedRecord(
  root: string,
  manifest: ParsedPluginManifest,
): Promise<InstalledPluginRecord> {
  const { bundleHash } = await inspectBundleTree(root);
  return {
    id: manifest.id,
    name: manifest.name,
    ...(manifest.icon ? { icon: manifest.icon } : {}),
    ...(manifest.version ? { version: manifest.version } : {}),
    ...(manifest.description ? { description: manifest.description } : {}),
    ...(manifest.publisher ? { publisher: manifest.publisher } : {}),
    tags: [...manifest.tags],
    tools: manifest.tools.map((tool) => ({ ...tool })),
    installedAt: '2026-08-12T00:00:00.000Z',
    installationSource: 'marketplace',
    sourcePath: root,
    installPath: root,
    manifestPath: manifest.manifestPath,
    skills: [],
    skillEntries: manifest.skillEntries.map(({ id, relativePath }) => ({ id, relativePath })),
    mcpServers: [],
    mcpServerInputs: [],
    hooks: [],
    hookCount: 0,
    resources: [],
    extension: {
      ...manifest.extension!,
      capabilities: [...manifest.extension!.capabilities],
      entry: manifest.extension!.entry,
      bundleHash,
      trustedHash: bundleHash,
    },
  };
}
