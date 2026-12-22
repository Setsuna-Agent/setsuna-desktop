import type { ModelRequest, ModelStreamEvent, RuntimeMessage } from '@setsuna-desktop/contracts';
import { readSkill } from '@setsuna-desktop/feature-skills/contracts';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { InMemoryEventBus } from '../../../../src/adapters/event/in-memory-event-bus.js';
import { RandomIdGenerator } from '../../../../src/adapters/id/random-id-generator.js';
import { FileSkillRegistry } from '../../../../src/adapters/skill/file-skill-registry.js';
import { SkillManagementToolHost } from '../../../../src/adapters/tool/skill-management-tool-host.js';
import { createTestThreadStore } from '../../../support/thread-store.js';
import { AgentLoop } from '../../../../src/loop/core/agent-loop.js';
import { systemClock } from '../../../../src/ports/clock.js';
import type { ModelClient } from '../../../../src/ports/model-client.js';

describe('file skill registry', () => {
  it('preserves legacy enable flags and serializes directory changes with skill state writes', async () => {
    const { builtinDir, dataDir } = await createSkillFixture();
    await mkdir(dataDir, { recursive: true });
    await writeFile(path.join(dataDir, 'skills.json'), JSON.stringify({
      version: 1,
      states: { 'builtin-demo': { enabled: false } },
    }));
    const registry = new FileSkillRegistry(builtinDir, dataDir);
    expect((await registry.listSkills()).extraRoots).toEqual([]);
    const missingRoot = path.join(dataDir, 'missing-skills');

    await Promise.all([
      registry.createSkill({ name: 'Alpha Skill', content: 'alpha' }),
      registry.setExtraRoots([missingRoot]),
      registry.createSkill({ name: 'Beta Skill', content: 'beta', enabled: false }),
    ]);

    const restarted = new FileSkillRegistry(builtinDir, dataDir);
    await expect(restarted.listSkills()).resolves.toMatchObject({
      extraRoots: [missingRoot],
      skills: expect.arrayContaining([
        expect.objectContaining({ id: 'builtin-demo', enabled: false }),
        expect.objectContaining({ id: 'alpha-skill', enabled: true }),
        expect.objectContaining({ id: 'beta-skill', enabled: false }),
      ]),
    });
  });

  it('lists built-in skills and persists enabled state', async () => {
    const { builtinDir, dataDir } = await createSkillFixture();
    const registry = new FileSkillRegistry(builtinDir, dataDir);

    const list = await registry.listSkills();
    expect(list.skills).toHaveLength(1);
    expect(list.skills[0]).toMatchObject({
      id: 'builtin-demo',
      name: 'builtin-demo',
      enabled: true,
    });

    const updated = await registry.updateSkill('builtin-demo', { enabled: false });
    expect(updated.enabled).toBe(false);
    expect((await registry.listSkills()).skills[0]?.enabled).toBe(false);
  });

  it('resolves enabled metadata and explicitly selected full content from one prompt snapshot', async () => {
    const { builtinDir, dataDir } = await createSkillFixture();
    const registry = new FileSkillRegistry(builtinDir, dataDir);
    await registry.createSkill({
      name: 'Available Helper',
      description: 'Routes available helper work',
      content: '# Available Helper\n\nComplete instructions.',
    });
    await registry.createSkill({ name: 'Disabled Helper', content: '# Disabled', enabled: false });

    const unselected = await registry.resolvePromptContext();
    expect(unselected.availableSkills).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'available-helper', description: 'Routes available helper work' }),
      expect.objectContaining({ id: 'builtin-demo' }),
    ]));
    expect(unselected.availableSkills.map((skill) => skill.id)).not.toContain('disabled-helper');
    expect(unselected.selectedInjections).toEqual([]);

    const explicit = await registry.resolvePromptContext(['available-helper']);
    expect(explicit.selectedInjections).toEqual([
      expect.objectContaining({ id: 'available-helper', content: expect.stringContaining('Complete instructions.') }),
    ]);
  });

  it('selects only the bundled workflow when an inherited directory contains a skill with the same ID', async () => {
    const { builtinDir, dataDir } = await createSkillFixture();
    const extraRoot = path.join(dataDir, 'inherited');
    const inherited = path.join(extraRoot, 'builtin-demo');
    await mkdir(inherited, { recursive: true });
    await writeFile(path.join(inherited, 'SKILL.md'), '# Personal workflow');
    const registry = new FileSkillRegistry(builtinDir, dataDir);
    try {
      await registry.setExtraRoots([extraRoot]);
      const effective = (await registry.resolvePromptContext()).availableSkills.filter(skill => skill.id === 'builtin-demo');
      expect(effective).toMatchObject([{ kind: 'builtin', shadowed: [{ kind: 'user' }] }]);
      const selected = await registry.selectedSkillInjections([], { builtinSkillIds: ['builtin-demo'] });
      expect(selected.map((skill) => skill.path)).toEqual([path.join(builtinDir, 'builtin-demo', 'SKILL.md')]);
    } finally {
      await rm(path.dirname(builtinDir), { recursive: true, force: true });
    }
  });

  it('preserves the exact source through the detail codec while keeping frontmatter out of instructions and catalog data', async () => {
    const { builtinDir, dataDir } = await createSkillFixture();
    const skillDir = path.join(builtinDir, 'windows-skill');
    await mkdir(skillDir, { recursive: true });
    const sourceContent = [
      '---',
      '# Preserve this comment and custom metadata verbatim.',
      'name: Windows Skill',
      'description: Parses on every platform.',
      'metadata:',
      '  version: "01"',
      '---',
      '',
      '# Windows Skill',
      '',
    ].join('\r\n');
    const skillPath = path.join(skillDir, 'SKILL.md');
    await writeFile(skillPath, sourceContent);
    const registry = new FileSkillRegistry(builtinDir, dataDir);

    const detail = readSkill.output.parse(await registry.getSkill('windows-skill'));
    expect(detail).toMatchObject({
      name: 'Windows Skill',
      description: 'Parses on every platform.',
      content: '# Windows Skill',
      sourceContent,
      path: skillPath,
    });
    const catalog = await registry.listSkills();
    expect(catalog.skills.find((skill) => skill.id === detail.id)).not.toHaveProperty('sourceContent');
    expect(await registry.selectedSkillInjections([detail.id])).toMatchObject([{ content: '# Windows Skill' }]);
  });

  it('keeps installed Plugin metadata with injected Plugin Skills', async () => {
    const { builtinDir, dataDir } = await createSkillFixture();
    await installDocumentsPluginFixture(dataDir);
    const registry = new FileSkillRegistry(builtinDir, dataDir);

    await expect(registry.listSkills()).resolves.toMatchObject({
      skills: expect.arrayContaining([
        expect.objectContaining({
          id: 'documents.documents',
          icon: 'documents',
          pluginId: 'documents',
        }),
      ]),
    });
    await expect(registry.selectedSkillInjections(['documents.documents'])).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'documents.documents',
          plugin: { id: 'documents', name: 'Word 文档处理', icon: 'documents' },
        }),
      ]),
    );
  });

  it('updates and removes Plugin Skills without dropping their Plugin declaration', async () => {
    const { builtinDir, dataDir } = await createSkillFixture();
    await installDocumentsPluginFixture(dataDir);
    const sourceSkillDirectory = path.join(dataDir, 'plugins', 'documents', 'skills', 'documents');
    const sourceManifest = [
      'interface:',
      '  display_name: Documents',
      '  default_prompt: Create a document',
      'dependencies:',
      '  tools: []',
    ].join('\n');
    await mkdir(path.join(sourceSkillDirectory, 'agents'), { recursive: true });
    await writeFile(path.join(sourceSkillDirectory, 'agents', 'openai.yaml'), sourceManifest);
    const registry = new FileSkillRegistry(builtinDir, dataDir);
    const sourceSkillPath = path.join(sourceSkillDirectory, 'SKILL.md');
    const sourceContent = await readFile(sourceSkillPath, 'utf8');

    await expect(registry.updateSkill('documents.documents', {
      name: 'Custom Documents',
      description: 'Customized document workflow.',
      content: '# Custom Documents\n\nUse the customized workflow.',
    })).resolves.toMatchObject({
      id: 'documents.documents',
      kind: 'plugin',
      name: 'Custom Documents',
      content: expect.stringContaining('customized workflow'),
    });
    expect(await readFile(sourceSkillPath, 'utf8')).toBe(sourceContent);
    const updatedSkill = await registry.getSkill('documents.documents');
    expect(updatedSkill).toMatchObject({
      path: expect.stringContaining('plugin-skill-overrides'),
    });
    expect(updatedSkill?.sourceContent).toBe(await readFile(updatedSkill!.path!, 'utf8'));
    const overrideManifest = await readFile(
      path.join(path.dirname(updatedSkill?.path ?? ''), 'agents', 'openai.yaml'),
      'utf8',
    );
    expect(parseYaml(overrideManifest)).toMatchObject({
      interface: {
        display_name: 'Custom Documents',
        default_prompt: 'Create a document',
      },
      dependencies: { tools: [] },
    });
    await expect(readFile(path.join(sourceSkillDirectory, 'agents', 'openai.yaml'), 'utf8'))
      .resolves.toBe(sourceManifest);

    const indexPath = path.join(dataDir, 'plugins.json');
    await expect(readFile(indexPath, 'utf8').then(JSON.parse)).resolves.toMatchObject({
      plugins: [expect.objectContaining({
        skills: [expect.objectContaining({
          id: 'documents.documents',
          name: 'Custom Documents',
        })],
        skillEntries: [expect.objectContaining({ id: 'documents.documents' })],
      })],
    });

    await registry.deleteSkill('documents.documents');

    await expect(registry.getSkill('documents.documents')).resolves.toBeNull();
    expect(await readFile(sourceSkillPath, 'utf8')).toBe(sourceContent);
    await expect(readFile(indexPath, 'utf8').then(JSON.parse)).resolves.toMatchObject({
      plugins: [expect.objectContaining({
        skills: [expect.objectContaining({ id: 'documents.documents' })],
        skillEntries: [expect.objectContaining({ id: 'documents.documents' })],
      })],
    });

    const reinstalledIndex = JSON.parse(await readFile(indexPath, 'utf8'));
    reinstalledIndex.plugins[0].installedAt = '2026-07-18T00:00:00.000Z';
    await writeFile(indexPath, JSON.stringify(reinstalledIndex));
    await expect(registry.getSkill('documents.documents')).resolves.toMatchObject({
      id: 'documents.documents',
      name: 'Documents',
      path: sourceSkillPath,
    });
  });

  it('creates, updates, injects, and deletes local user skills', async () => {
    const { builtinDir, dataDir } = await createSkillFixture();
    const registry = new FileSkillRegistry(builtinDir, dataDir);

    const created = await registry.createSkill({
      name: 'Workspace Helper',
      description: 'Helps with local workspace tasks',
      content: '# Workspace Helper\n\nUse only local files.',
    });

    expect(created).toMatchObject({
      id: 'workspace-helper',
      kind: 'user',
      enabled: true,
      name: 'Workspace Helper',
    });
    expect((await registry.listSkills()).skills.map((skill) => skill.id)).toContain('workspace-helper');
    expect(await registry.selectedSkillInjections(['workspace-helper'])).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'workspace-helper',
          content: expect.stringContaining('Use only local files.'),
        }),
      ]),
    );

    const updated = await registry.updateSkill('workspace-helper', {
      name: 'Workspace Guide',
      content: '# Workspace Guide\n\nStay local.',
    });

    expect(updated).toMatchObject({
      id: 'workspace-helper',
      kind: 'user',
      name: 'Workspace Guide',
    });
    expect(updated.content).toContain('Stay local.');

    await registry.deleteSkill('workspace-helper');
    expect(await registry.getSkill('workspace-helper')).toBeNull();
  });

  it('reads and writes Codex-compatible agents/openai.yaml MCP dependencies', async () => {
    const { builtinDir, dataDir } = await createSkillFixture();
    const dependencySkillDir = path.join(builtinDir, 'docs-helper');
    await mkdir(path.join(dependencySkillDir, 'agents'), { recursive: true });
    await writeFile(path.join(dependencySkillDir, 'SKILL.md'), '# Docs Helper\n\nUse current docs.');
    await writeFile(path.join(dependencySkillDir, 'agents', 'openai.yaml'), [
      'interface:',
      '  display_name: Documentation Helper',
      'dependencies:',
      '  tools:',
      '    - type: mcp',
      '      value: openaiDeveloperDocs',
      '      transport: streamable_http',
      '      url: https://developers.openai.com/mcp',
    ].join('\n'));
    const registry = new FileSkillRegistry(builtinDir, dataDir);

    await expect(registry.getSkill('docs-helper')).resolves.toMatchObject({
      name: 'Documentation Helper',
      mcpDependencies: [{
        type: 'mcp',
        value: 'openaideveloperdocs',
        transport: 'streamableHttp',
        url: 'https://developers.openai.com/mcp',
        status: 'unchecked',
      }],
      dependencyErrors: [],
    });

    const created = await registry.createSkill({
      name: 'Sentry Helper',
      content: '# Sentry Helper',
      mcpDependencies: [{
        type: 'mcp',
        value: 'sentry',
        transport: 'streamableHttp',
        url: 'https://mcp.sentry.dev/',
        oauthResource: 'https://mcp.sentry.dev/',
      }],
    });
    const manifestPath = path.join(path.dirname(created.path!), 'agents', 'openai.yaml');
    expect(await readFile(manifestPath, 'utf8')).toContain('transport: streamable_http');
    await registry.updateSkill(created.id, { content: '# Updated Sentry Helper' });
    await expect(registry.getSkill(created.id)).resolves.toMatchObject({
      mcpDependencies: [expect.objectContaining({ value: 'sentry', status: 'unchecked' })],
    });

    await registry.updateSkill(created.id, {
      mcpDependencies: [{
        type: 'mcp',
        value: 'context7',
        transport: 'streamableHttp',
        url: 'https://mcp.context7.com/mcp',
      }],
    });
    await expect(registry.getSkill(created.id)).resolves.toMatchObject({
      content: '# Updated Sentry Helper',
      mcpDependencies: [expect.objectContaining({ value: 'context7', status: 'unchecked' })],
    });

    const manifestBeforeInvalidUpdate = await readFile(manifestPath, 'utf8');
    await expect(registry.updateSkill(created.id, {
      content: '# Must Not Be Written',
      mcpDependencies: [
        { type: 'mcp', value: 'duplicate', transport: 'streamableHttp', url: 'https://first.example/mcp' },
        { type: 'mcp', value: 'duplicate', transport: 'streamableHttp', url: 'https://second.example/mcp' },
      ],
    })).rejects.toThrow('Duplicate MCP dependency key');
    expect(await readFile(manifestPath, 'utf8')).toBe(manifestBeforeInvalidUpdate);
    await expect(registry.getSkill(created.id)).resolves.toMatchObject({ content: '# Updated Sentry Helper' });
  });

  it('reports invalid dependency manifests without loading unsafe MCP URLs', async () => {
    const { builtinDir, dataDir } = await createSkillFixture();
    const skillDir = path.join(builtinDir, 'unsafe-helper');
    await mkdir(path.join(skillDir, 'agents'), { recursive: true });
    await writeFile(path.join(skillDir, 'SKILL.md'), '# Unsafe Helper');
    await writeFile(path.join(skillDir, 'agents', 'openai.yaml'), [
      'dependencies:',
      '  tools:',
      '    - type: mcp',
      '      value: unsafe',
      '      transport: streamable_http',
      '      url: http://example.com/mcp',
    ].join('\n'));
    const registry = new FileSkillRegistry(builtinDir, dataDir);

    await expect(registry.getSkill('unsafe-helper')).resolves.toMatchObject({
      mcpDependencies: [],
      dependencyErrors: [expect.stringContaining('HTTPS or loopback HTTP')],
    });
  });

  it('restores extra roots and prompt content after restart and persists removal without deleting files', async () => {
    const { builtinDir, dataDir } = await createSkillFixture();
    const extraRoot = path.join(dataDir, 'extra-skills');
    const registry = new FileSkillRegistry(builtinDir, dataDir);

    await registry.setExtraRoots([path.join(dataDir, 'missing-extra-root')]);
    expect((await registry.listSkills()).skills.map((skill) => skill.id)).not.toContain('extra-helper');

    await mkdir(path.join(extraRoot, 'extra-helper'), { recursive: true });
    await writeFile(
      path.join(extraRoot, 'extra-helper', 'SKILL.md'),
      [
        '---',
        'name: Extra Helper',
        'description: Comes from a runtime extra root',
        '---',
        '',
        '# Extra Helper',
        '',
        'Use the extra root.',
      ].join('\n'),
    );
    const referencePath = path.join(extraRoot, 'extra-helper', 'reference.md');
    await writeFile(referencePath, 'Keep this externally managed reference.');
    await registry.setExtraRoots([extraRoot]);

    const restarted = new FileSkillRegistry(builtinDir, dataDir);
    expect(await restarted.listSkills()).toMatchObject({
      extraRoots: [extraRoot],
      skills: expect.arrayContaining([
        expect.objectContaining({
          id: 'extra-helper',
          kind: 'user',
          name: 'Extra Helper',
          enabled: true,
        }),
      ]),
    });
    await expect(restarted.selectedSkillInjections(['extra-helper'])).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'extra-helper',
          content: expect.stringContaining('Use the extra root.'),
        }),
      ]),
    );

    await restarted.setExtraRoots([]);
    const afterRemoval = new FileSkillRegistry(builtinDir, dataDir);
    expect((await afterRemoval.listSkills()).extraRoots).toEqual([]);
    await expect(afterRemoval.getSkill('extra-helper')).resolves.toBeNull();
    await expect(readFile(path.join(extraRoot, 'extra-helper', 'SKILL.md'), 'utf8'))
      .resolves.toContain('Use the extra root.');

    await afterRemoval.setExtraRoots([extraRoot]);
    await expect(afterRemoval.deleteSkill('extra-helper')).resolves.toBeUndefined();
    await expect(readFile(path.join(extraRoot, 'extra-helper', 'SKILL.md'), 'utf8'))
      .rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(referencePath, 'utf8'))
      .resolves.toBe('Keep this externally managed reference.');
  });

  it('notifies subscribers when watched skill files change', async () => {
    const { builtinDir, dataDir } = await createSkillFixture();
    const registry = new FileSkillRegistry(builtinDir, dataDir);
    const changes = skillChangeQueue(registry);

    try {
      await registry.setExtraRoots([]);
      await expect(changes.next()).resolves.toBe(true);

      await writeFile(
        path.join(builtinDir, 'builtin-demo', 'SKILL.md'),
        [
          '---',
          'name: builtin-demo',
          'description: Updated externally',
          '---',
          '',
          '# Built-in Demo',
          '',
          'Changed outside the registry API.',
        ].join('\n'),
      );

      await expect(changes.next()).resolves.toBe(true);
    } finally {
      changes.close();
    }
  });

  it('keeps built-in skill content read-only', async () => {
    const { builtinDir, dataDir } = await createSkillFixture();
    const registry = new FileSkillRegistry(builtinDir, dataDir);

    await expect(registry.updateSkill('builtin-demo', { content: 'changed' })).rejects.toThrow('Built-in skill is read-only');
    await expect(registry.deleteSkill('builtin-demo')).rejects.toThrow('Built-in skill is read-only');
  });

  it('advertises enabled Skill metadata without injecting its full body', async () => {
    const { builtinDir, dataDir } = await createSkillFixture();
    const registry = new FileSkillRegistry(builtinDir, dataDir);
    const threadStore = createTestThreadStore(dataDir, systemClock, new RandomIdGenerator());
    const thread = await threadStore.createThread({ title: 'Skill discovery' });
    const modelClient = new CapturingModelClient();
    const loop = new AgentLoop({
      threadStore,
      modelClient,
      eventBus: new InMemoryEventBus(),
      clock: systemClock,
      ids: new RandomIdGenerator(),
      skillRegistry: registry,
    });

    await loop.sendTurn(thread.id, { input: 'which workflows are available?' });

    const catalog = modelClient.messages.find((message) => message.id === 'desktop_available_skills');
    expect(catalog?.content).toContain('"id":"builtin-demo"');
    expect(catalog?.content).toContain('"description":"Exercise built-in skill behavior"');
    expect(catalog?.content).toContain('SKILL.md');
    expect(catalog?.content).not.toContain('Use the built-in demo workflow.');
    expect(modelClient.messages.find((message) => message.id === 'skill_builtin-demo')).toBeUndefined();
  });

  it('injects explicitly selected skills for the current turn', async () => {
    const { builtinDir, dataDir } = await createSkillFixture();
    const registry = new FileSkillRegistry(builtinDir, dataDir);
    const threadStore = createTestThreadStore(dataDir, systemClock, new RandomIdGenerator());
    const thread = await threadStore.createThread({ title: 'Per-turn skill injection' });
    const modelClient = new CapturingModelClient();
    const loop = new AgentLoop({
      threadStore,
      modelClient,
      eventBus: new InMemoryEventBus(),
      clock: systemClock,
      ids: new RandomIdGenerator(),
      skillRegistry: registry,
    });

    await loop.sendTurn(thread.id, { input: 'run the built-in workflow', skillIds: ['builtin-demo'] });

    expect(modelClient.messages.find((message) => message.id === 'skill_builtin-demo')?.content)
      .toContain('<skill name="builtin-demo" id="builtin-demo" path="');
    expect((await registry.listSkills()).skills[0]).toMatchObject({ id: 'builtin-demo', enabled: true });
  });

  it.each([
    { state: 'none', defaultSkillIds: [] },
    { state: 'enabled', defaultSkillIds: ['builtin-demo'] },
    { state: 'disabled', defaultSkillIds: ['builtin-demo'] },
    { state: 'missing', defaultSkillIds: ['missing-skill'] },
    { state: 'matching-plugin', defaultSkillIds: ['documents.documents'] },
  ])('injects only explicit and $state default Skills regardless of request keywords', async ({ state, defaultSkillIds }) => {
    const { builtinDir, dataDir } = await createSkillFixture();
    await installDocumentsPluginFixture(dataDir);
    const registry = new FileSkillRegistry(builtinDir, dataDir);
    if (state === 'disabled') await registry.updateSkill('builtin-demo', { enabled: false });
    const threadStore = createTestThreadStore(dataDir, systemClock, new RandomIdGenerator());
    const thread = await threadStore.createThread({ title: 'Intent-based Plugin Skill routing', defaultSkillIds });
    const modelClient = new CapturingModelClient();
    const loop = new AgentLoop({
      threadStore,
      modelClient,
      eventBus: new InMemoryEventBus(),
      clock: systemClock,
      ids: new RandomIdGenerator(),
      skillRegistry: registry,
    });

    const injectedIds = () => modelClient.messages.filter((message) => message.id.startsWith('skill_')).map((message) => message.id).sort();
    const defaultInjections = [
      ...(state === 'enabled' ? ['skill_builtin-demo'] : []),
      ...(state === 'matching-plugin' ? ['skill_documents.documents'] : []),
    ];
    try {
      await loop.sendTurn(thread.id, { input: 'DOCX 是什么？不要创建文档。' });
      expect(injectedIds()).toEqual(defaultInjections);
      expect((await threadStore.getThread(thread.id))?.turns?.at(-1)?.stepSnapshots?.[0]?.snapshot.selectedSkills.map((skill) => skill.id).sort())
        .toEqual(defaultInjections.map((id) => id.slice('skill_'.length)));

      await loop.sendTurn(thread.id, { input: '生成一个 docx 报告', skillIds: ['documents.documents'] });
      expect(injectedIds()).toEqual([...new Set([...defaultInjections, 'skill_documents.documents'])].sort());
      expect((await threadStore.getThread(thread.id))?.turns?.at(-1)?.stepSnapshots?.[0]?.snapshot.selectedSkills)
        .toEqual(expect.arrayContaining([expect.objectContaining({
          id: 'documents.documents', plugin: { id: 'documents', name: 'Word 文档处理', icon: 'documents' },
        })]));

      // An earlier explicit selection stays with its original input, never as a new activation.
      const previous = modelClient.messages.map(({ role, content }) => ({ role, content }));
      await loop.sendTurn(thread.id, { input: '现在解释一下 HTTPS API。' });
      expect(modelClient.messages.slice(0, previous.length).map(({ role, content }) => ({ role, content }))).toEqual(previous);
      expect(modelClient.messages.slice(previous.length).some(message => message.id.startsWith('skill_'))).toBe(false);
      expect((await threadStore.getThread(thread.id))?.turns?.at(-1)?.stepSnapshots?.[0]?.snapshot.selectedSkills.map(skill => skill.id).sort())
        .toEqual(defaultInjections.map(id => id.slice('skill_'.length)));
    } finally {
      await loop.shutdown();
      await threadStore.close();
      await rm(path.dirname(builtinDir), { recursive: true, force: true });
    }
  });

  it('loads Plugin Skill instructions only after read_skill and persists actual plugin usage', async () => {
    const { builtinDir, dataDir } = await createSkillFixture();
    await installDocumentsPluginFixture(dataDir);
    const registry = new FileSkillRegistry(builtinDir, dataDir);
    const document = (await registry.getSkill('documents.documents'))!;
    const threadStore = createTestThreadStore(dataDir, systemClock, new RandomIdGenerator());
    const thread = await threadStore.createThread({ title: 'On-demand Plugin Skill' });
    const requests: ModelRequest[] = [];
    const loop = new AgentLoop({
      threadStore, skillRegistry: registry, toolHost: new SkillManagementToolHost(registry),
      eventBus: new InMemoryEventBus(), clock: systemClock, ids: new RandomIdGenerator(),
      modelClient: { async *stream(request): AsyncGenerator<ModelStreamEvent> {
        requests.push(request);
        if (!request.messages.some((message) => message.role === 'tool' && message.toolName === 'read_skill')) {
          yield { type: 'tool_calls', toolCalls: [{ id: 'load-document', name: 'read_skill', arguments: JSON.stringify({
            skill_id: document.id, content_version: document.contentVersion,
          }) }] };
          yield { type: 'done', finishReason: 'tool_calls' };
          return;
        }
        yield { type: 'text_delta', text: 'Skill loaded.' };
        yield { type: 'done', finishReason: 'stop' };
      } },
    });
    try {
      await loop.sendTurn(thread.id, { input: '生成一个 DOCX 报告' });
      expect(requests[0]?.messages.some((message) => message.content.includes(document.content))).toBe(false);
      expect(requests[0]?.stepSnapshot?.selectedSkills).toEqual([]);
      const loaded = requests.at(-1)?.messages.find((message) => message.role === 'tool' && message.toolName === 'read_skill');
      expect(loaded?.content).toContain(document.content);
      const saved = await threadStore.getThread(thread.id);
      const run = saved?.messages.flatMap((message) => message.toolRuns ?? []).find((run) => run.name === 'read_skill');
      expect(run).toMatchObject({ status: 'success', data: { pluginId: 'documents', skillId: document.id, complete: true } });
    } finally {
      await loop.shutdown();
      await threadStore.close();
      await rm(path.dirname(builtinDir), { recursive: true, force: true });
    }
  });
});

function skillChangeQueue(registry: FileSkillRegistry): { next(): Promise<boolean>; close(): void } {
  const waiters: Array<(value: boolean) => void> = [];
  let pending = 0;
  const unsubscribe = registry.subscribeChanges(() => {
    const resolve = waiters.shift();
    if (resolve) resolve(true);
    else pending += 1;
  });
  return {
    next() {
      if (pending > 0) {
        pending -= 1;
        return Promise.resolve(true);
      }
      return new Promise((resolve) => {
        const timeout = setTimeout(() => {
          const index = waiters.indexOf(resolve);
          if (index !== -1) waiters.splice(index, 1);
          resolve(false);
        }, 2000);
        waiters.push((value) => {
          clearTimeout(timeout);
          resolve(value);
        });
      });
    },
    close() {
      unsubscribe();
      for (const resolve of waiters.splice(0)) resolve(false);
    },
  };
}

class CapturingModelClient implements ModelClient {
  messages: RuntimeMessage[] = [];

  async *stream(request: ModelRequest) {
    this.messages = request.messages;
    yield { type: 'text_delta' as const, text: 'ok' };
    yield { type: 'done' as const, finishReason: 'stop' };
  }
}

async function createSkillFixture(): Promise<{ builtinDir: string; dataDir: string }> {
  const root = await mkdtemp(path.join(tmpdir(), 'setsuna-skill-test-'));
  const builtinDir = path.join(root, 'skills');
  const dataDir = path.join(root, 'data');
  const skillDir = path.join(builtinDir, 'builtin-demo');
  await mkdir(skillDir, { recursive: true });
  await writeFile(
    path.join(skillDir, 'SKILL.md'),
    [
      '---',
      'name: builtin-demo',
      'description: Exercise built-in skill behavior',
      '---',
      '',
      '# Built-in Demo',
      '',
      'Use the built-in demo workflow.',
    ].join('\n'),
  );
  return { builtinDir, dataDir };
}

async function installDocumentsPluginFixture(dataDir: string): Promise<void> {
  await installPluginSkillFixture(dataDir, {
    pluginId: 'documents',
    pluginName: 'Word 文档处理',
    pluginIcon: 'documents',
    skillDirectory: 'documents',
    skillName: 'Word 文档处理',
    skillDescription: 'Create and verify DOCX files.',
    autoActivate: ['docx'],
  });
}

async function installPluginSkillFixture(dataDir: string, input: {
  pluginId: string;
  pluginName: string;
  pluginIcon?: string;
  pluginDescription?: string;
  pluginTags?: string[];
  skillDirectory: string;
  skillName: string;
  skillDescription: string;
  autoActivate?: string[];
}): Promise<void> {
  const pluginRoot = path.join(dataDir, 'plugins', input.pluginId);
  const pluginSkillDir = path.join(pluginRoot, 'skills', input.skillDirectory);
  const skillId = `${input.pluginId}.${input.skillDirectory}`;
  await mkdir(pluginSkillDir, { recursive: true });
  await writeFile(path.join(pluginSkillDir, 'SKILL.md'), [
    '---',
    `name: ${JSON.stringify(input.skillName)}`,
    `description: ${JSON.stringify(input.skillDescription)}`,
    ...(input.autoActivate?.length
      ? ['auto-activate:', ...input.autoActivate.map((keyword) => `  - ${JSON.stringify(keyword)}`)]
      : []),
    '---',
    '',
    `# ${input.skillName}`,
    '',
    input.skillDescription,
  ].join('\n'));
  await mkdir(dataDir, { recursive: true });
  await writeFile(path.join(dataDir, 'plugins.json'), JSON.stringify({
    version: 1,
    plugins: [{
      id: input.pluginId,
      name: input.pluginName,
      ...(input.pluginIcon ? { icon: input.pluginIcon } : {}),
      ...(input.pluginDescription ? { description: input.pluginDescription } : {}),
      ...(input.pluginTags?.length ? { tags: input.pluginTags } : {}),
      installedAt: '2026-07-17T00:00:00.000Z',
      skills: [{ id: skillId, name: input.skillName, description: input.skillDescription }],
      mcpServers: [],
      hooks: [],
      hookCount: 0,
      resources: [],
      sourcePath: pluginRoot,
      installPath: pluginRoot,
      manifestPath: path.join(pluginRoot, '.setsuna-plugin', 'plugin.json'),
      skillEntries: [{ id: skillId, relativePath: `skills/${input.skillDirectory}` }],
      mcpServerInputs: [],
    }],
  }));
}
