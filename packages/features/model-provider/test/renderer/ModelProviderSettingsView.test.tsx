// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ProviderConfigState } from '@setsuna-desktop/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  ModelProviderCatalog,
  ModelProviderSettingsInput,
  ModelProviderSettingsState,
} from '../../src/contracts/index.js';
import type { ModelProviderClient } from '../../src/renderer/client.js';
import { ProviderModelList } from '../../src/renderer/ProviderModelList.js';
import { ModelProviderRendererStateService } from '../../src/renderer/service.js';
import { ModelProviderTestPage, clientCatalogFixture, clientFixture, deferred, modelFixture, providerInputFixture, stateFromInput, testUi, translate } from './settings-test-support.js';

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('ModelProviderSettingsView', () => {
  it('auto-saves developer role changes and explicitly clears the override when automatic is selected', async () => {
    const user = userEvent.setup();
    const save = vi.fn(async (input) => stateFromInput(input));
    const service = new ModelProviderRendererStateService(clientFixture(save), null);
    service.start();
    const view = render(<ModelProviderTestPage service={service} initialProviderId="provider-1" />);
    try {
      await user.click(await screen.findByText('高级配置'));
      const developerRole = await screen.findByRole('combobox', { name: 'Developer role' });
      for (const [value, override] of [['false', false], ['true', true], ['auto', null]] as const) {
        await user.selectOptions(developerRole, value);
        await waitFor(() => expect(save).toHaveBeenLastCalledWith(expect.objectContaining({
          providers: [expect.objectContaining({ supportsDeveloperRole: override })],
        })));
        expect(service.snapshot().state?.providers[0].supportsDeveloperRole).toBe(override ?? undefined);
      }
    } finally {
      view.unmount();
      service.dispose();
    }
  });

  it('tests the current connection without saving or replacing models and blocks invalid header drafts', async () => {
    const user = userEvent.setup();
    const save = vi.fn(async (input) => stateFromInput(input));
    const client = clientFixture(save);
    const state = await client.read();
    const provider = state.providers[0]!;
    provider.apiKeySet = true;
    provider.apiKeyPreview = 'sk-saved';
    provider.proxyRoute = { mode: 'direct' };
    provider.requestHeaders = { 'x-route': 'test-route' };
    provider.models = [modelFixture('retained-model', 'Retained model', true)];
    const pending = deferred<{ models: Array<{ id: string; name: string }> }>();
    const discover = vi.fn<ModelProviderClient['discover']>().mockImplementationOnce(() => pending.promise);
    const service = new ModelProviderRendererStateService({ ...client, discover }, null);
    service.start();
    const view = render(<ModelProviderTestPage service={service} initialProviderId={provider.id} />);
    try {
      await user.click(await screen.findByRole('button', { name: '测试连接' }));
      const testingButton = screen.getByRole('button', { name: '测试中…' });
      expect((testingButton as HTMLButtonElement).disabled).toBe(true);
      expect(discover).toHaveBeenCalledWith({
        providerId: provider.id,
        catalogProviderId: provider.catalogProviderId,
        provider: provider.provider,
        baseUrl: provider.baseUrl,
        proxyRoute: provider.proxyRoute,
        requestHeaders: provider.requestHeaders,
        apiKey: undefined,
      }, { signal: expect.any(AbortSignal) });
      await act(async () => pending.resolve({ models: [{ id: 'remote-model', name: 'Remote model' }] }));
      expect(screen.getByRole('status').textContent).toBe('连接成功');
      expect(service.snapshot().state).toEqual(state);
      expect(save).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).toBeNull();

      discover.mockRejectedValueOnce(new Error('401 Unauthorized'));
      await user.click(screen.getByRole('button', { name: '测试连接' }));
      expect((await screen.findByRole('alert')).textContent).toBe('连接失败：401 Unauthorized');

      const advanced = screen.getByText('高级配置');
      await user.click(advanced);
      fireEvent.change(screen.getByLabelText('请求头名称 1'), { target: { value: 'invalid header' } });
      await user.click(advanced);
      expect((screen.getByRole('button', { name: '测试连接' }) as HTMLButtonElement).disabled).toBe(true);
      expect(discover).toHaveBeenCalledTimes(2);
    } finally {
      view.unmount();
      service.dispose();
    }
  });

  it('only stages a valid JSON header replacement after applying it', async () => {
    const user = userEvent.setup();
    const save = vi.fn<ModelProviderClient['save']>(async (input) => stateFromInput(input));
    const client = clientFixture(save);
    const state = await client.read();
    const provider = state.providers[0]!;
    provider.requestHeaders = { 'x-old': 'keep until applied' };
    const service = new ModelProviderRendererStateService(client, null);
    service.start();
    const view = render(<ModelProviderTestPage service={service} initialProviderId={provider.id} />);
    try {
      await user.click(await screen.findByText('高级配置'));
      const editJson = screen.getByRole('button', { name: 'JSON 编辑' });
      const openEditor = async () => {
        await user.click(editJson);
        const dialog = within(screen.getByRole('dialog'));
        return { dialog, input: dialog.getByRole('textbox', { name: '编辑请求头 JSON' }) };
      };
      const draft = JSON.stringify({ 'X-Session': ' {{sessionId}} ' });
      const first = await openEditor();
      expect(JSON.parse((first.input as HTMLTextAreaElement).value)).toEqual(provider.requestHeaders);
      fireEvent.change(first.input, { target: { value: '{"x-session":0}' } });
      expect((first.dialog.getByRole('button', { name: '应用' }) as HTMLButtonElement).disabled).toBe(true);
      fireEvent.change(first.input, { target: { value: draft } });
      await user.click(first.dialog.getByRole('button', { name: '取消' }));
      await act(async () => { await service.commit(); });
      expect(save).not.toHaveBeenCalled();

      const second = await openEditor();
      fireEvent.change(second.input, { target: { value: draft } });
      await user.click(second.dialog.getByRole('button', { name: '应用' }));
      await act(async () => { await service.commit(); });
      expect(save).toHaveBeenCalledOnce();
      expect(save.mock.calls[0]?.[0].providers[0]?.requestHeaders).toEqual({ 'x-session': '{{sessionId}}' });
      expect((screen.getByLabelText('请求头名称 1') as HTMLInputElement).value).toBe('x-session');
    } finally {
      view.unmount();
      service.dispose();
    }
  });

  it('persists selected catalog models with the preset connection and capabilities', async () => {
    const save = vi.fn(async (input) => input as ModelProviderSettingsState);
    const service = new ModelProviderRendererStateService(clientFixture(save), null);
    service.start();
    render(<ModelProviderTestPage service={service} initialProviderId="provider-1" />);

    await screen.findByRole('button', { name: '厂商' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    fireEvent.click(screen.getByRole('button', { name: '添加模型' }));
    fireEvent.click(screen.getByRole('button', { name: '全选结果' }));
    fireEvent.click(screen.getByRole('button', { name: '添加 2 个模型' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(450); });
    expect(save).toHaveBeenCalled();
    expect(save.mock.calls.at(-1)?.[0]).toMatchObject({
      providers: [{
        catalogProviderId: 'deepseek',
        provider: 'openai-compatible',
        baseUrl: 'https://api.deepseek.com',
        models: [{
          code: 'deepseek-model',
          enabled: true,
          contextWindowTokens: 128_000,
          thinkingEnabled: true,
        }, {
          code: 'deepseek-chat',
          enabled: false,
        }],
      }],
    });
    service.dispose();
  });

  it('discards model discovery results after the provider connection changes', async () => {
    const user = userEvent.setup();
    const discovery = deferred<{ models: Array<{ id: string; name: string }> }>();
    const provider: ProviderConfigState = {
      id: 'custom-provider',
      name: 'Custom',
      catalogProviderId: null,
      provider: 'openai-compatible',
      baseUrl: 'https://old.example/v1',
      enabled: true,
      apiKeySet: false,
      apiKeyPreview: '',
      models: [],
    };
    const service = new ModelProviderRendererStateService({
      copyApiKey: async () => ({ ok: true }),
      catalog: async () => ({ providers: [] }),
      refreshCatalog: async () => ({ catalog: { providers: [] } }),
      read: async () => ({ activeProviderId: provider.id, providers: [provider] }),
      save: async (input) => stateFromInput(input),
      discover: async () => discovery.promise,
    }, null);
    service.start();
    render(<ModelProviderTestPage service={service} initialProviderId={provider.id} />);

    await user.click(await screen.findByRole('button', { name: '同步模型' }));
    const nextProvider = { ...provider, catalogProviderId: 'preset-sharing-the-same-endpoint' };
    act(() => service.stage({
      activeProviderId: provider.id,
      providers: [providerInputFixture(nextProvider)],
    }, {
      activeProviderId: provider.id,
      providers: [nextProvider],
    }));
    await waitFor(() => expect(service.snapshot().state?.providers[0]?.catalogProviderId)
      .toBe('preset-sharing-the-same-endpoint'));
    await act(async () => discovery.resolve({ models: [{ id: 'stale-model', name: 'Stale model' }] }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    service.dispose();
  });

  it.each(['connection change', 'leaving the detail'])('discards discovery errors after %s', async (reason) => {
    const user = userEvent.setup();
    const discovery = deferred<{ models: Array<{ id: string; name: string }> }>();
    const provider: ProviderConfigState = {
      id: 'custom-provider',
      name: 'Custom',
      catalogProviderId: null,
      provider: 'openai-compatible',
      baseUrl: 'https://old.example/v1',
      enabled: true,
      apiKeySet: false,
      apiKeyPreview: '',
      models: [],
    };
    const discover = vi.fn<ModelProviderClient['discover']>(() => discovery.promise);
    const service = new ModelProviderRendererStateService({
      copyApiKey: async () => ({ ok: true }),
      catalog: async () => ({ providers: [] }),
      refreshCatalog: async () => ({ catalog: { providers: [] } }),
      read: async () => ({ activeProviderId: provider.id, providers: [provider] }),
      save: async (input) => stateFromInput(input),
      discover,
    }, null);
    service.start();
    render(<ModelProviderTestPage service={service} initialProviderId={provider.id} />);

    await user.click(await screen.findByRole('button', { name: '同步模型' }));
    expect(discover).toHaveBeenCalledOnce();
    if (reason === 'leaving the detail') {
      await user.click(screen.getByRole('button', { name: '模型服务' }));
      expect(discover.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    } else {
      fireEvent.change(screen.getByLabelText('API Base URL'), { target: { value: 'https://new.example/v1' } });
      expect(service.snapshot().state?.providers[0]?.baseUrl).toBe('https://new.example/v1');
    }
    await act(async () => discovery.reject(new Error('old endpoint rejected the key')));

    expect(screen.queryByRole('alert')).toBeNull();
    service.dispose();
  });

  it('shows model discovery failures through the shared toast surface', async () => {
    const user = userEvent.setup();
    const provider: ProviderConfigState = {
      id: 'custom-provider',
      name: 'Custom',
      catalogProviderId: null,
      provider: 'openai-compatible',
      baseUrl: 'https://custom.example/v1',
      enabled: true,
      apiKeySet: false,
      apiKeyPreview: '',
      models: [],
    };
    const service = new ModelProviderRendererStateService({
      copyApiKey: async () => ({ ok: true }),
      catalog: async () => ({ providers: [] }),
      refreshCatalog: async () => ({ catalog: { providers: [] } }),
      read: async () => ({ activeProviderId: provider.id, providers: [provider] }),
      save: async (input) => stateFromInput(input),
      discover: async () => {
        throw new Error('provider rejected the request');
      },
    }, null);
    service.start();
    render(<ModelProviderTestPage service={service} initialProviderId={provider.id} />);

    await user.click(await screen.findByRole('button', { name: '同步模型' }));

    expect((await screen.findByRole('alert')).textContent)
      .toContain('同步模型失败：provider rejected the request');
    service.dispose();
  });

  it('keeps discovery valid while a legacy custom identity is persisted as explicit null', async () => {
    const user = userEvent.setup();
    const discovery = deferred<{ models: Array<{ id: string; name: string }> }>();
    const provider: ProviderConfigState = {
      id: 'legacy-custom-provider',
      name: 'Legacy custom',
      provider: 'openai-compatible',
      baseUrl: 'https://custom.example/v1',
      enabled: true,
      apiKeySet: false,
      apiKeyPreview: '',
      models: [],
    };
    const service = new ModelProviderRendererStateService({
      copyApiKey: async () => ({ ok: true }),
      catalog: async () => ({ providers: [] }),
      refreshCatalog: async () => ({ catalog: { providers: [] } }),
      read: async () => ({ activeProviderId: provider.id, providers: [provider] }),
      save: async (input) => stateFromInput(input),
      discover: async () => discovery.promise,
    }, null);
    service.start();
    render(<ModelProviderTestPage service={service} initialProviderId={provider.id} />);

    await user.click(await screen.findByRole('button', { name: '同步模型' }));
    const persistedProvider = { ...provider, catalogProviderId: null };
    act(() => service.stage({
      activeProviderId: provider.id,
      providers: [providerInputFixture(persistedProvider)],
    }, {
      activeProviderId: provider.id,
      providers: [persistedProvider],
    }));
    await act(async () => discovery.resolve({ models: [{ id: 'current-model', name: 'Current model' }] }));

    expect((await screen.findByRole('dialog')).textContent).toContain('从“Legacy custom”同步模型');
    service.dispose();
  });

  it('edits custom model details in a dialog and persists only after confirmation', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const provider: ProviderConfigState = {
      id: 'custom-provider',
      name: 'Custom',
      provider: 'openai-compatible',
      baseUrl: 'https://example.com/v1',
      enabled: true,
      apiKeySet: false,
      apiKeyPreview: '',
      models: [],
    };
    render(
      <ProviderModelList
        discovering={false}
        host={{ BrandIcon: () => null, BrandIconPicker: () => null, networkProxyBridge: null }}
        provider={provider}
        translate={translate}
        ui={testUi}
        onChange={onChange}
        onDiscover={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: '自定义模型' }));
    expect(onChange).not.toHaveBeenCalled();
    await user.type(await screen.findByLabelText('模型 ID'), 'custom-chat');
    await user.click(screen.getByRole('checkbox', { name: '支持思考' }));
    await user.click(screen.getByRole('button', { name: 'high' }));
    await user.click(screen.getByRole('button', { name: 'max' }));
    expect((screen.getByLabelText('默认档位') as HTMLSelectElement).value).toBe('high');
    await user.click(screen.getByRole('button', { name: '保存模型' }));

    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({
      models: [expect.objectContaining({
        code: 'custom-chat',
        name: 'custom-chat',
        enabled: true,
        thinkingEnabled: true,
        thinkingEfforts: ['high', 'max'],
        defaultThinkingEffort: 'high',
      })],
    }));
  });

  it('deletes selected models only after confirming the batch operation', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const provider: ProviderConfigState = {
      id: 'provider-openai',
      name: 'OpenAI',
      provider: 'openai-responses',
      baseUrl: 'https://api.openai.com/v1',
      enabled: true,
      apiKeySet: false,
      apiKeyPreview: '',
      models: [
        modelFixture('model-alpha', 'Alpha', true),
        modelFixture('model-beta', 'Beta'),
        modelFixture('model-gamma', 'Gamma'),
      ],
    };
    render(
      <ProviderModelList
        discovering={false}
        host={{ BrandIcon: () => null, BrandIconPicker: () => null, networkProxyBridge: null }}
        provider={provider}
        translate={translate}
        ui={testUi}
        onChange={onChange}
        onDiscover={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: '批量管理' }));
    await user.click(screen.getByRole('checkbox', { name: '选择“Alpha”' }));
    await user.click(screen.getByRole('checkbox', { name: '选择“Beta”' }));
    await user.click(screen.getByRole('button', { name: '删除所选' }));

    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('删除选中的 2 个模型？');
    expect(onChange).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: '删除 2 个' }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({
      models: [expect.objectContaining({ id: 'model-gamma', enabled: true })],
    }));
  });

  it('syncs chosen models for a catalog provider without removing local models and leaves cancel unchanged', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const provider: ProviderConfigState = {
      id: 'preset-provider',
      name: 'Preset',
      catalogProviderId: 'deepseek',
      provider: 'openai-compatible',
      baseUrl: 'https://example.com/v1',
      enabled: true,
      apiKeySet: false,
      apiKeyPreview: '',
      models: [modelFixture('model-alpha', 'Alpha', true)],
    };
    render(
      <ProviderModelList
        catalogPlan={clientCatalogFixture().providers[0]!.plans[0]}
        discovering={false}
        refreshingCatalog={false}
        host={{ BrandIcon: () => null, BrandIconPicker: () => null, networkProxyBridge: null }}
        provider={provider}
        translate={translate}
        ui={testUi}
        onChange={onChange}
        onDiscover={vi.fn(async () => [{ id: 'beta', name: 'Beta' }, { id: 'gamma', name: 'Gamma' }])}
        onRefreshCatalog={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: '同步模型' }));
    let dialog = await screen.findByRole('dialog');
    expect((within(dialog).getByRole('button', { name: '同步 0 个模型' }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(within(dialog).getByRole('button', { name: '全选结果' }));
    await user.click(within(dialog).getByRole('button', { name: '取消' }));
    expect(onChange).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '同步模型' }));
    dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('textbox', { name: '搜索模型名称或 ID' }), 'gamma');
    await user.click(within(dialog).getByRole('checkbox', { name: '选择“Gamma”' }));
    await user.click(within(dialog).getByRole('button', { name: '同步 1 个模型' }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({
      models: [provider.models[0], expect.objectContaining({ code: 'gamma', enabled: false })],
    }));
  });

  it('removes the active provider only on confirmation and returns to the remaining providers', async () => {
    const user = userEvent.setup();
    const save = vi.fn(async (input) => stateFromInput(input));
    const client = clientFixture(save);
    const initial = await client.read();
    const provider: ProviderConfigState = {
      id: 'provider-openai',
      name: 'OpenAI',
      provider: 'openai-responses',
      baseUrl: 'https://api.openai.com/v1',
      enabled: true,
      apiKeySet: false,
      apiKeyPreview: '',
      models: [],
    };
    const state = { ...initial, activeProviderId: provider.id, providers: [...initial.providers, provider] };
    const service = new ModelProviderRendererStateService({ ...client, read: async () => state }, null);
    service.start();
    const view = render(<ModelProviderTestPage service={service} initialProviderId={provider.id} />);
    try {
      await user.click(await screen.findByRole('button', { name: '删除服务' }));
      expect(service.snapshot().state).toEqual(state);
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '删除服务' }));
      const list = within(await screen.findByRole('navigation', { name: '模型服务' }));
      await user.click(list.getByRole('button', { name: /DeepSeek/u }));
      expect((await screen.findByLabelText<HTMLInputElement>('显示名称')).value).toBe('DeepSeek');
      act(() => service.flushScheduledSave());
      await waitFor(() => expect(service.providerProjection()).toMatchObject({
        activeProviderId: 'provider-1', providers: [{ id: 'provider-1' }],
      }));
    } finally {
      view.unmount();
      service.dispose();
    }
  });

  it.each(['', 'replacement-secret'])('retains configuration and API key draft %j when saving vendor and plan changes', async (apiKeyDraft) => {
    const provider: ProviderConfigState = {
      id: 'provider-deepseek',
      name: 'My service',
      catalogProviderId: 'deepseek',
      provider: 'openai-compatible',
      baseUrl: 'https://api.deepseek.com',
      enabled: true,
      apiKeySet: true,
      apiKeyPreview: 'sk-••••',
      requestHeaders: { 'x-custom-key': 'custom-value' },
      proxyRoute: { mode: 'direct' },
      models: [modelFixture('deepseek-chat', 'DeepSeek Chat', true)],
    };
    const catalog: ModelProviderCatalog = {
      providers: [...clientCatalogFixture().providers, {
        id: 'openai',
        name: 'Open AI',
        plans: [{
          id: 'openai:responses',
          name: 'OpenAI Responses',
          provider: 'openai-responses',
          baseUrl: 'https://api.openai.com/v1',
          models: [],
        }, {
          id: 'openai:chat',
          name: 'OpenAI Chat Completions',
          provider: 'openai-compatible',
          baseUrl: 'https://gateway.example/v1',
          models: [],
        }],
      }],
    };
    const afterVendor: ProviderConfigState = {
      ...provider, catalogProviderId: 'openai', provider: 'openai-responses', baseUrl: 'https://api.openai.com/v1',
    };
    const afterPlan: ProviderConfigState = {
      ...afterVendor, provider: 'openai-compatible', baseUrl: 'https://gateway.example/v1',
    };
    const save = vi.fn<ModelProviderClient['save']>()
      .mockResolvedValueOnce({ activeProviderId: provider.id, providers: [afterVendor] })
      .mockResolvedValueOnce({ activeProviderId: provider.id, providers: [afterPlan] });
    const service = new ModelProviderRendererStateService({
      ...clientFixture(save),
      read: async () => ({ activeProviderId: provider.id, providers: [provider] }),
      catalog: async () => catalog,
      refreshCatalog: async () => ({ catalog }),
    }, null);
    service.start();
    render(<ModelProviderTestPage service={service} initialProviderId={provider.id} />);

    const vendor = await screen.findByRole('button', { name: '厂商' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    if (apiKeyDraft) fireEvent.change(screen.getByLabelText(/^API Key/u), { target: { value: apiKeyDraft } });
    fireEvent.keyDown(vendor, { key: 'Enter' });
    const vendorSearch = screen.getByRole('textbox', { name: '搜索厂商' });
    fireEvent.change(vendorSearch, { target: { value: ' OPENAI ' } });
    expect(service.snapshot().state?.providers[0]).toEqual(provider);
    fireEvent.keyDown(vendorSearch, { key: 'Enter' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(service.snapshot().state?.providers[0]).toEqual(afterVendor);
    await act(async () => { await vi.advanceTimersByTimeAsync(450); });

    fireEvent.change(screen.getByLabelText('接入方案'), { target: { value: 'openai:chat' } });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(service.snapshot().state?.providers[0]).toEqual(afterPlan);
    await act(async () => { await vi.advanceTimersByTimeAsync(450); });

    expect(save).toHaveBeenCalledTimes(2);
    for (const [index, expected] of [afterVendor, afterPlan].entries()) {
      expect(save.mock.calls[index]?.[0]).toEqual({
        activeProviderId: provider.id,
        providers: [{
          ...providerInputFixture(expected),
          icon: null,
          requestHeaders: provider.requestHeaders,
          supportsDeveloperRole: provider.supportsDeveloperRole ?? null,
          ...(apiKeyDraft ? { apiKey: apiKeyDraft } : {}),
        }],
      });
    }
    expect(service.snapshot().state?.providers[0]).toEqual(afterPlan);
    expect((screen.getByLabelText(/^API Key/u) as HTMLInputElement).value).toBe(apiKeyDraft);
    service.dispose();
  });

  it.each(['', 'replacement-secret'])('preserves preset configuration when switching to custom with API key draft %j', async (apiKeyDraft) => {
    const provider: ProviderConfigState = {
      id: 'provider-deepseek',
      name: 'My DeepSeek',
      catalogProviderId: 'deepseek',
      provider: 'openai-compatible',
      baseUrl: 'https://gateway.example/deepseek/v1',
      enabled: true,
      apiKeySet: true,
      apiKeyPreview: 'sk-••••',
      proxyRoute: { mode: 'direct' },
      models: [modelFixture('deepseek-chat', 'DeepSeek Chat', true)],
    };
    const customProvider = { ...provider, catalogProviderId: null };
    const save = vi.fn(async (_input: ModelProviderSettingsInput) => ({
      activeProviderId: provider.id,
      providers: [customProvider],
    }));
    const service = new ModelProviderRendererStateService({
      copyApiKey: async () => ({ ok: true }),
      catalog: async () => clientCatalogFixture(),
      refreshCatalog: async () => ({ catalog: clientCatalogFixture() }),
      read: async () => ({ activeProviderId: provider.id, providers: [provider] }),
      save,
      discover: async () => ({ models: [] }),
    }, null);
    service.start();
    render(<ModelProviderTestPage service={service} initialProviderId={provider.id} />);

    const vendor = await screen.findByRole('button', { name: '厂商' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const apiKey = screen.getByLabelText(/^API Key/u) as HTMLInputElement;
    if (apiKeyDraft) fireEvent.change(apiKey, { target: { value: apiKeyDraft } });
    fireEvent.pointerDown(vendor, { button: 0, pointerType: 'mouse' });
    fireEvent.click(screen.getByRole('menuitem', { name: '自定义兼容服务' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(service.snapshot().state?.providers[0]).toEqual(customProvider);
    expect(apiKey.value).toBe(apiKeyDraft);
    expect((screen.getByLabelText('API Base URL') as HTMLInputElement).value).toBe(provider.baseUrl);
    expect(screen.getByText('DeepSeek Chat')).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(450); });
    expect(save).toHaveBeenCalled();
    const saved = save.mock.calls.at(-1)?.[0];
    expect(saved).toEqual({
      activeProviderId: provider.id,
      providers: [{
        ...providerInputFixture(customProvider),
        icon: null,
        requestHeaders: null,
        supportsDeveloperRole: provider.supportsDeveloperRole ?? null,
        ...(apiKeyDraft ? { apiKey: apiKeyDraft } : {}),
      }],
    });
    service.dispose();
  });
});
