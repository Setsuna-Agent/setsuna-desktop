import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { once } from 'node:events';
import path from 'node:path';
import { app, BrowserWindow, session, webContents } from 'electron';
import { provideHostCapability, requiredCapability } from '@setsuna-desktop/feature-core/capability';
import { defineMainFeatureHost } from '@setsuna-desktop/feature-core/main';
import { DESKTOP_BROWSER_PARTITION, type BrowserExtensionInstallResult } from '../../src/contracts/index.js';
import { browserMainFeature } from '../../src/main/feature.js';
import { browserControlConnectionCapability, browserMainHostCapability } from '../../src/main/capabilities.js';
import { BrowserExtensionService } from '../../src/main/extensions/service.js';
import { BrowserRuntimeTools } from '../../src/runtime/browser-runtime-tools.js';
import { HttpBrowserControlClient } from '../../src/runtime/http-browser-control-client.js';

const directory = process.argv[2]; const phase = process.argv[3];
app.setPath('userData', path.join(directory, 'profile'));
app.disableHardwareAcceleration(); app.dock?.hide();
BrowserWindow.prototype.show = () => undefined;
BrowserWindow.prototype.showInactive = () => undefined;

async function until<T>(read: () => Promise<T> | T, label: string): Promise<NonNullable<T>> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out: ${label}`);
}

async function backgroundFor(id: string): Promise<Electron.WebContents> {
  let background: Electron.WebContents | undefined;
  await until(() => Boolean(background = webContents.getAllWebContents().find(contents =>
    contents.getType() === 'backgroundPage' && contents.getURL().startsWith(`chrome-extension://${id}/`))), 'MV2 background creation');
  return background!;
}

async function sourceExtension(name: string, version: number, broken = false) {
  const source = path.join(directory, name); await mkdir(source, { recursive: true });
  await writeFile(path.join(source, 'manifest.json'), JSON.stringify({ manifest_version: version, name, version: '1.2.3',
    permissions: version === 2 ? ['storage', 'tabs', 'contextMenus', 'privacy', 'webNavigation', 'webRequest', 'webRequestBlocking', 'http://127.0.0.1/*'] : ['storage'],
    ...(version === 2 ? { background: { scripts: ['background.js'] }, browser_action: { default_popup: 'popup.html' }, options_page: 'options.html' } : {}),
    content_scripts: [{ matches: ['http://127.0.0.1/*'], js: [broken ? 'missing.js' : 'content.js'] }],
  }));
  await writeFile(path.join(source, 'content.js'), `document.documentElement.dataset.localV${version} = 'yes';`);
  if (version === 2) {
    await writeFile(path.join(source, 'background.js'), `chrome.webRequest.onBeforeRequest.addListener(
      () => ({ cancel: true }), { urls: ['http://127.0.0.1/*blocked*'] }, ['blocking']);
      globalThis.startupCount = 0;
      chrome.runtime.onStartup.addListener(() => { globalThis.startupCount++; });
      chrome.browserAction.setTitle({ title: 'Local MV2 ready' });
      chrome.webNavigation.onCommitted.addListener(details => {
        if (details.frameId === 0) chrome.storage.local.set({ committed: details });
      });
      chrome.webNavigation.onCommitted.addListener(details => {
        chrome.storage.local.set({ filteredNavigation: details.url });
      }, { url: [{ hostEquals: '127.0.0.1', pathEquals: '/filtered-target', schemes: ['http'] }] });
      chrome.runtime.onMessage.addListener((message, _sender, reply) => {
        if (message !== 'popup-data') return;
        chrome.tabs.query({ active: true, currentWindow: true }).then(tabs => reply(tabs[0]));
        return true;
      });
      chrome.privacy.network.networkPredictionEnabled.set({ value: false }, () => {
        chrome.storage.local.set({ privacyError: chrome.runtime.lastError?.message });
      });`);
    await writeFile(path.join(source, 'popup.html'), '<script src="popup.js"></script><body></body>');
    await writeFile(path.join(source, 'options.html'), '<!doctype html><title>Extension options</title>');
    await writeFile(path.join(source, 'popup.js'), `chrome.runtime.sendMessage('popup-data').then(tab => {
      document.body.dataset.tabId = tab.id; document.body.dataset.url = tab.url;
    });`);
  }
  return source;
}

async function main() {
  await app.whenReady();
  const server = http.createServer((request, response) => {
    if (request.url === '/sidebar-form') {
      response.setHeader('Content-Type', 'text/plain; charset=utf-8');
      let body = '';
      request.on('data', chunk => { body += chunk; });
      request.on('end', () => response.end(`${request.method} ${body}`));
      return;
    }
    const link = request.url === '/next' ? `<a href="/child" target="_blank">Open child</a>
      <select aria-label="Pick one" onchange="document.body.dataset.changed=this.value"><option>original</option>
        <optgroup disabled><option>blocked</option><option value="wrong">Duplicate</option></optgroup>
        <option value="enabled">Duplicate</option></select>` : '';
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><title>Local extension fixture</title>${link}`);
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}/`;
  const browser = session.fromPartition(DESKTOP_BROWSER_PARTITION);
  // The two hidden test windows stand in for visible desktop hosts. Keep their guests laid out and rendering.
  const webPreferences = { webviewTag: true, sandbox: true, contextIsolation: true, backgroundThrottling: false,
    preload: path.join(directory, 'browser.cjs') };
  const owner = new BrowserWindow({ show: false, webPreferences });
  const otherOwner = new BrowserWindow({ show: false, webPreferences });
  const panelStyle = '<style>webview { position: fixed; inset: 0; width: 100vw; height: 100vh; }</style>';
  let trackWindow!: (window: BrowserWindow) => () => void;
  let extensions!: BrowserExtensionService;
  const start = BrowserExtensionService.prototype.start;
  BrowserExtensionService.prototype.start = function () { extensions = this; return start.call(this); };
  const composition = await defineMainFeatureHost({ required: [browserMainFeature], optional: [] }).activate({ hostCapabilities: [
    provideHostCapability(browserMainHostCapability, {
      extensionPreloadPath: path.join(directory, 'actions.cjs'),
      passwordStorage: { read: async () => null, write: async () => undefined },
      // The real host falls back to its first desktop window when a popup has focus.
      focusedWindow: () => owner, onWindowAdded: (listener) => {
        trackWindow = listener;
        const first = listener(owner); const second = listener(otherOwner);
        return () => { first(); second(); };
      },
      activeKeyboardShortcutBindings: () => new Set(), interfaceLanguage: () => 'en-US',
    }),
  ] });
  try {
    const { connection } = composition.resolveHostDependencies({ connection: requiredCapability(browserControlConnectionCapability) });
    const client = new HttpBrowserControlClient(connection.url, connection.token);
    const tools = new BrowserRuntimeTools(client);
    const context = { threadId: 'first-thread', environment: { id: 'local', cwd: directory, workspaceRoot: directory, workspaceRoots: [directory] } };
    const install = async (source: string) => (await tools.runTool('browser_install_extension', { directory: source }, context)).data as BrowserExtensionInstallResult;
    const installedRoot = path.join(browser.storagePath!, 'Extensions');
    let ids: { v2: string; v3: string };
    if (phase === 'install') {
      const v2 = await sourceExtension('Local v2', 2); const v3 = await sourceExtension('Local v3', 3);
      assert.deepEqual(await extensions.installUnpacked(v2, new AbortController().signal, async () => false), { status: 'cancelled' });
      assert.deepEqual(await readdir(installedRoot), []);
      // Swap the approved pathname at the runtime/main boundary. Main must not
      // rebase workspace ownership onto the replacement's external target.
      const scopedRoot = path.join(directory, 'workspace');
      const selected = await sourceExtension(path.join('workspace', 'Selected extension'), 3);
      const outside = await sourceExtension('Outside extension', 3);
      const swapped = new BrowserRuntimeTools({ execute: async (command, signal) => {
        await rename(selected, `${selected}-original`);
        await symlink(await realpath(outside), selected, process.platform === 'win32' ? 'junction' : 'dir');
        return client.execute(command, signal);
      } });
      const rejected = await swapped.runTool('browser_install_extension', { directory: selected }, {
        threadId: context.threadId, environment: { id: 'local', cwd: scopedRoot, workspaceRoot: scopedRoot, workspaceRoots: [scopedRoot] },
      });
      assert.deepEqual(rejected.data, { kind: 'extension-install', status: 'failed', reason: 'invalid-extension' });
      assert.deepEqual(await readdir(installedRoot), []);
      assert.equal(browser.extensions.getAllExtensions().length, 0);
      const result2 = await install(v2); assert.equal(result2.status, 'installed');
      const result3 = await extensions.installUnpacked(v3, new AbortController().signal, async (snapshot) => {
        assert.deepEqual(snapshot.manifest.permissions, ['storage']);
        await writeFile(path.join(v3, 'content.js'), 'throw new Error("changed after consent");');
        await writeFile(path.join(v3, 'manifest.json'), JSON.stringify({ ...snapshot.manifest, host_permissions: ['<all_urls>'] }));
        return true;
      });
      assert.equal(result3.status, 'installed');
      if (result2.status !== 'installed' || result3.status !== 'installed') throw new Error('Missing installation results');
      ids = { v2: result2.extension.id, v3: result3.extension.id };
      assert.deepEqual(result3.extension.hostPermissions, []);
      assert.deepEqual(await install(v2), { kind: 'extension-install', status: 'failed', reason: 'already-installed' });
      await writeFile(path.join(directory, 'ids.json'), JSON.stringify(ids));
      await rm(v2, { recursive: true, force: true }); await rm(v3, { recursive: true, force: true });
      const broken = await sourceExtension('Broken extension', 3, true);
      assert.deepEqual(await install(broken), { kind: 'extension-install', status: 'failed', reason: 'load-failed' });
      assert.deepEqual((await readdir(installedRoot)).sort(), [ids.v2, ids.v3].sort());
    } else {
      ids = JSON.parse(await readFile(path.join(directory, 'ids.json'), 'utf8'));
      await extensions.start();
      assert.equal(extensions.list().find(({ id }) => id === ids.v2)?.enabled, true);
      assert.equal(extensions.list().find(({ id }) => id === ids.v3)?.enabled, false);
      assert.equal(browser.extensions.getExtension(ids.v3), null);
      assert.equal(await extensions.setEnabled(ids.v3, true), true);
    }
    const list = await tools.runTool('browser_extensions', {}, context);
    assert.deepEqual((list.data as { extensions: { id: string }[] }).extensions.map(({ id }) => id).sort(), [ids.v2, ids.v3].sort());
    const attached = new Promise<Electron.WebContents>(resolve => owner.webContents.once('did-attach-webview', (_event, contents) => resolve(contents)));
    await owner.loadURL(`data:text/html,${panelStyle}<webview partition="${DESKTOP_BROWSER_PARTITION}" src="${url}"></webview>`);
    const guest = await attached;
    await until(() => guest.executeJavaScript('document.documentElement.dataset.localV2 === "yes" && document.documentElement.dataset.localV3 === "yes"'), 'native MV2 and MV3 content scripts');
    assert.equal(await owner.webContents.executeJavaScript('navigationFixture.setActiveTab("first", "first-thread")'), true);
    await otherOwner.loadURL(`data:text/html,${panelStyle}<body>Other desktop</body>`);
    await otherOwner.webContents.executeJavaScript('navigationFixture.setActiveTab(null, "other-thread")');
    assert.equal(await owner.webContents.executeJavaScript(`navigationFixture.registerTab('first', ${guest.id}, 'tab', 'first-thread')`), true);
    const background = await backgroundFor(ids.v2);
    const expectedStartups = phase === 'restore' ? 1 : 0;
    await until(() => background.executeJavaScript(`globalThis.startupCount === ${expectedStartups}`), 'one MV2 profile startup on restore only');
    const backgroundActiveIds = (query: Record<string, unknown>) => background.executeJavaScript(
      `chrome.tabs.query(${JSON.stringify({ active: true, ...query })}).then(tabs => tabs.map(tab => tab.id))`);
    assert.deepEqual(await backgroundActiveIds({ windowId: owner.id }), [guest.id]);
    assert.equal(await guest.executeJavaScript('fetch("/allowed").then(() => true, () => false)'), true);
    await until(() => guest.executeJavaScript('fetch("/blocked").then(() => false, () => true)'), 'MV2 background request blocking');
    assert.equal(await extensions.open(ids.v2, 'popup', owner, undefined, guest.id), true);
    const popup = BrowserWindow.getAllWindows().find(window => window.getParentWindow() === owner)!;
    await until(() => popup.webContents.executeJavaScript(`document.body.dataset.tabId === '${guest.id}'
      && document.body.dataset.url === ${JSON.stringify(url)}`), 'MV2 popup targets the browser tab');
    const stored = await popup.webContents.executeJavaScript('chrome.storage.local.get(["committed", "privacyError"])');
    assert.equal(stored.committed.tabId, guest.id); assert.equal(stored.committed.url, url);
    assert.match(stored.privacyError, /Unsupported extension browser API/);
    assert.equal(await popup.webContents.executeJavaScript('chrome.browserAction.getTitle({})'), 'Local MV2 ready');
    await popup.webContents.executeJavaScript('chrome.storage.local.remove("filteredNavigation")');
    await guest.loadURL(`${url}unmatched`);
    assert.equal((await popup.webContents.executeJavaScript('chrome.storage.local.get("filteredNavigation")')).filteredNavigation, undefined);
    await guest.loadURL(`${url}filtered-target`);
    await until(() => popup.webContents.executeJavaScript(`chrome.storage.local.get('filteredNavigation').then(data => data.filteredNavigation === ${JSON.stringify(`${url}filtered-target`)})`),
      'filtered navigation listener receives only the matching page');
    await guest.loadURL(url);

    assert.equal(await extensions.open(ids.v2, 'options', owner), true);
    const optionsUrl = `chrome-extension://${ids.v2}/options.html`;
    const options = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === optionsUrl)!;
    const created = await popup.webContents.executeJavaScript('chrome.tabs.create({ url: chrome.runtime.getURL("options.html"), active: false })');
    const createdContents = webContents.fromId(created.id)!;
    for (const document of [options.webContents, createdContents]) {
      const nativeTab = await document.executeJavaScript(`chrome.tabs.get(${document.id})`);
      for (const query of [{ url: optionsUrl, currentWindow: true },
        { url: optionsUrl, currentWindow: true, active: nativeTab.active, highlighted: nativeTab.highlighted },
        { url: optionsUrl, windowId: nativeTab.windowId }, { url: optionsUrl, active: !nativeTab.active }]) {
        const results = await document.executeJavaScript(`(async () => {
          const project = tabs => tabs.map(({ id, windowId, active, highlighted, url, title }) => ({ id, windowId, active, highlighted, url, title }));
          return { native: project(await nativeTabQueryFixture(${JSON.stringify(query)})),
            compatible: project(await chrome.tabs.query(${JSON.stringify(query)})) };
        })()`);
        assert.deepEqual(results.compatible, results.native);
        if (query.active === undefined) assert.equal(results.compatible.some((tab: { id: number }) => tab.id === document.id), true);
      }
    }
    await popup.webContents.executeJavaScript(`chrome.tabs.remove(${created.id})`);
    options.destroy();

    const secondAttached = new Promise<Electron.WebContents>(resolve => owner.webContents.once('did-attach-webview', (_event, contents) => resolve(contents)));
    await owner.webContents.executeJavaScript(`(() => {
      const view = document.createElement('webview'); view.setAttribute('partition', '${DESKTOP_BROWSER_PARTITION}');
      view.setAttribute('allowpopups', ''); view.src = '${url}second'; document.body.appendChild(view);
    })()`);
    const second = await secondAttached;
    await until(() => second.executeJavaScript('document.documentElement.dataset.localV2 === "yes"'), 'second browser guest');
    assert.equal(await owner.webContents.executeJavaScript(`navigationFixture.registerTab('second', ${second.id}, 'tab', 'first-thread')`), true);
    // Native extension documents remain queryable alongside the host's guests.
    // These assertions concern the two managed browser pages only.
    const guestIds = (active: boolean) => popup.webContents.executeJavaScript(`chrome.tabs.query({ active: ${active}, currentWindow: true })
      .then(tabs => tabs.filter(tab => [${guest.id}, ${second.id}].includes(tab.id)).map(tab => tab.id))`);
    const activeIds = () => guestIds(true);
    const inactiveIds = () => guestIds(false);
    assert.deepEqual(await activeIds(), [guest.id]);
    assert.deepEqual(await inactiveIds(), [second.id]);
    assert.equal(await popup.webContents.executeJavaScript(`chrome.tabs.get(${guest.id}).then(tab => tab.active)`), true);
    assert.equal(await popup.webContents.executeJavaScript(`chrome.tabs.query({}).then(tabs => tabs.find(tab => tab.id === ${guest.id}).active)`), true);
    // Switching through the desktop bridge must work without focusing the new guest
    // or reopening the popup with a new action-click hint.
    assert.equal(await owner.webContents.executeJavaScript('navigationFixture.setActiveTab("second")'), true);
    assert.deepEqual(await activeIds(), [second.id]);
    assert.deepEqual(await inactiveIds(), [guest.id]);
    assert.equal(await popup.webContents.executeJavaScript(`chrome.tabs.get(${guest.id}).then(tab => tab.active)`), false);
    assert.equal(await popup.webContents.executeJavaScript(`chrome.tabs.get(${second.id}).then(tab => tab.active)`), true);
    const tabs = (await tools.runTool('browser_tabs', {}, context)).data as { tabs: { id: string; active: boolean }[] };
    assert.equal(tabs.tabs.find(tab => tab.active)?.id, 'second');
    assert.equal(await owner.webContents.executeJavaScript('navigationFixture.setActiveTab(null)'), true);
    assert.deepEqual(await activeIds(), []);
    assert.deepEqual((await inactiveIds()).sort(), [guest.id, second.id].sort());
    await owner.webContents.executeJavaScript('navigationFixture.setActiveTab("second")');
    await owner.webContents.executeJavaScript(`navigationFixture.unregisterTab('second', ${second.id})`);
    assert.deepEqual(await activeIds(), []);

    const otherAttached = new Promise<Electron.WebContents>(resolve => otherOwner.webContents.once('did-attach-webview', (_event, contents) => resolve(contents)));
    await otherOwner.webContents.executeJavaScript(`(() => {
      const view = document.createElement('webview'); view.setAttribute('partition', '${DESKTOP_BROWSER_PARTITION}');
      view.src = '${url}other'; document.body.appendChild(view);
    })()`);
    const otherGuest = await otherAttached;
    await until(() => otherGuest.executeJavaScript('document.documentElement.dataset.localV2 === "yes"'), 'other desktop guest');
    await otherOwner.webContents.executeJavaScript(`navigationFixture.registerTab('other', ${otherGuest.id}, 'tab', 'other-thread')`);
    await otherOwner.webContents.executeJavaScript('navigationFixture.setActiveTab("other", "other-thread")');
    await owner.webContents.executeJavaScript('navigationFixture.setActiveTab("first", "first-thread")');
    app.emit('browser-window-focus', {} as Electron.Event, owner);
    assert.equal(await extensions.open(ids.v2, 'popup', otherOwner, undefined, otherGuest.id), true);
    const otherPopup = BrowserWindow.getAllWindows().find(window => window.getParentWindow() === otherOwner)!;
    app.emit('browser-window-focus', {} as Electron.Event, otherPopup);
    assert.equal(await otherPopup.webContents.executeJavaScript('chrome.windows.getLastFocused().then(window => window.id)'), otherOwner.id);
    assert.equal(await background.executeJavaScript('chrome.windows.getCurrent().then(window => window.id)'), otherOwner.id);
    assert.equal(await background.executeJavaScript('chrome.windows.get(-2).then(window => window.id)'), otherOwner.id);
    for (const query of [{ lastFocusedWindow: true }, { currentWindow: true }, { windowId: -2 }]) {
      assert.deepEqual(await backgroundActiveIds(query), [otherGuest.id]);
    }
    for (const query of [{ lastFocusedWindow: false }, { currentWindow: false }]) {
      assert.deepEqual(await backgroundActiveIds(query), [guest.id]);
      const outside = await background.executeJavaScript(`chrome.tabs.query(${JSON.stringify(query)})
        .then(tabs => tabs.filter(tab => [${guest.id}, ${second.id}, ${otherGuest.id}].includes(tab.id)).map(tab => tab.id))`);
      assert.deepEqual(outside.sort(), [guest.id, second.id].sort());
    }
    assert.deepEqual(await activeIds(), [guest.id]);
    const otherContext = { ...context, threadId: 'other-thread' };
    const backgroundTabs = (await tools.runTool('browser_tabs', {}, context)).data as { tabs: { id: string; active: boolean }[] };
    assert.deepEqual(backgroundTabs.tabs.map(tab => tab.id), ['first']);
    const focusedTabs = (await tools.runTool('browser_tabs', {}, otherContext)).data as { tabs: { id: string; active: boolean }[] };
    assert.equal(focusedTabs.tabs.find(tab => tab.active)?.id, 'other');
    await otherOwner.webContents.executeJavaScript('navigationFixture.setActiveTab(null, "other-thread")');
    const homeTabs = (await tools.runTool('browser_tabs', {}, otherContext)).data as { tabs: { id: string; active: boolean }[] };
    assert.equal(homeTabs.tabs.some(tab => tab.active), false);
    const firstUrl = guest.getURL(); const otherUrl = otherGuest.getURL();
    await assert.rejects(tools.runTool('browser_navigate', { url: `${url}unscoped` }, otherContext), /No controllable browser tab is selected/);
    assert.equal(guest.getURL(), firstUrl); assert.equal(otherGuest.getURL(), otherUrl);
    otherPopup.destroy();
    await owner.webContents.executeJavaScript('navigationFixture.setSideThreadParent("side-fork", "first-thread")');
    const sideContext = { ...context, threadId: 'side-fork' };
    const sidePage = (await tools.runTool('open_browser', { url: `${url}side` }, sideContext)).data as { tabId: string };
    assert.equal(await owner.webContents.executeJavaScript(`document.getElementById(${JSON.stringify(sidePage.tabId)}).dataset.layoutThread`), 'first-thread');
    assert.equal(await otherOwner.webContents.executeJavaScript(`document.getElementById(${JSON.stringify(sidePage.tabId)}) === null`), true);
    await assert.rejects(tools.runTool('browser_snapshot', { tabId: sidePage.tabId }, context), /not available in this conversation/);
    assert.equal(((await tools.runTool('browser_snapshot', {}, sideContext)).data as { tabId: string }).tabId, sidePage.tabId);
    await owner.webContents.executeJavaScript('navigationFixture.setSideThreadParent("side-fork", null)');
    const agentContext = { ...context, threadId: 'child-agent', parentThreadId: 'first-thread' };
    const agentPage = (await tools.runTool('open_browser', { url: `${url}agent`, parentThreadId: 'other-thread' }, agentContext)).data as { tabId: string };
    assert.deepEqual(await owner.webContents.executeJavaScript(`(() => {
      const { layoutThread, ownerKind } = document.getElementById(${JSON.stringify(agentPage.tabId)}).dataset;
      return [layoutThread, ownerKind];
    })()`), ['first-thread', 'subagent']);
    assert.equal(await otherOwner.webContents.executeJavaScript(`document.getElementById(${JSON.stringify(agentPage.tabId)}) === null`), true);
    await assert.rejects(tools.runTool('browser_snapshot', { tabId: agentPage.tabId }, context), /not available in this conversation/);
    assert.equal(((await tools.runTool('browser_snapshot', {}, agentContext)).data as { tabId: string }).tabId, agentPage.tabId);
    // Follow the parent's visible window for new pages while the child can still address its previous page.
    await owner.webContents.executeJavaScript('navigationFixture.setActiveThread(null)');
    await otherOwner.webContents.executeJavaScript('navigationFixture.setActiveThread("first-thread")');
    const nextAgentPage = (await tools.runTool('open_browser', { url: `${url}agent-next` }, agentContext)).data as { tabId: string };
    assert.equal(await otherOwner.webContents.executeJavaScript(`document.getElementById(${JSON.stringify(nextAgentPage.tabId)}).dataset.layoutThread`), 'first-thread');
    assert.equal(((await tools.runTool('browser_snapshot', {}, agentContext)).data as { tabId: string }).tabId, nextAgentPage.tabId);
    assert.equal(((await tools.runTool('browser_snapshot', { tabId: agentPage.tabId }, agentContext)).data as { tabId: string }).tabId, agentPage.tabId);
    await owner.webContents.executeJavaScript(`navigationFixture.registerTab('draft-opener', ${second.id}, 'tab', null)`);
    const draftPopup = `${url}draft-popup`;
    await second.executeJavaScript(`void window.open(${JSON.stringify(draftPopup)}, '_blank')`);
    await until(() => owner.webContents.executeJavaScript(`Array.from(document.querySelectorAll('webview')).some(view =>
      view.src === ${JSON.stringify(draftPopup)} && view.dataset.openerTab === 'draft-opener'
      && view.dataset.layoutThread === '' && view.dataset.registered === 'true')`), 'an unsent draft popup retains its registered opener');
    // Both hidden windows now show the same conversation. Visiting it in B last must not override native focus history.
    await otherOwner.webContents.executeJavaScript(`navigationFixture.unregisterTab('other', ${otherGuest.id})`);
    await otherOwner.webContents.executeJavaScript(`navigationFixture.registerTab('other-first', ${otherGuest.id}, 'tab', 'first-thread')`);
    await owner.webContents.executeJavaScript('navigationFixture.setActiveThread("first-thread")');
    await otherOwner.webContents.executeJavaScript('navigationFixture.setActiveThread("first-thread")');
    await otherOwner.webContents.executeJavaScript('navigationFixture.setActiveTab("other-first", "first-thread")');
    const unrelated = new BrowserWindow({ show: false });
    const untrack = trackWindow(unrelated);
    app.emit('browser-window-focus', {} as Electron.Event, owner);
    app.emit('browser-window-focus', {} as Electron.Event, unrelated);
    assert.equal(((await tools.runTool('browser_snapshot', {}, context)).data as { tabId: string }).tabId, 'first');
    untrack(); unrelated.destroy();
    otherOwner.destroy();
    assert.deepEqual(await backgroundActiveIds({ lastFocusedWindow: true }), [guest.id]);
    popup.destroy();
    assert.equal(await background.executeJavaScript('globalThis.startupCount'), expectedStartups);
    if (phase === 'install') {
      assert.equal(await extensions.setEnabled(ids.v3, false), true);
      const cancelledSource = await sourceExtension('Cancelled extension', 3);
      const nativeLoad = browser.extensions.loadExtension.bind(browser.extensions);
      let release!: () => void; let entered!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      const loading = new Promise<void>(resolve => { entered = resolve; });
      browser.extensions.loadExtension = async (...args) => { const extension = await nativeLoad(...args); entered(); await gate; return extension; };
      const abort = new AbortController();
      const pending = extensions.installUnpacked(cancelledSource, abort.signal);
      await loading; abort.abort();
      assert.deepEqual(await pending, { status: 'cancelled' });
      assert.deepEqual(await extensions.installUnpacked(cancelledSource, new AbortController().signal), { status: 'failed', reason: 'installation-pending' });
      release(); await new Promise(resolve => setImmediate(resolve));
      browser.extensions.loadExtension = nativeLoad;
      const retry = await extensions.installUnpacked(cancelledSource, new AbortController().signal);
      assert.equal(retry.status, 'installed');
      if (retry.status !== 'installed') throw new Error('Missing retry result');
      assert.equal(browser.extensions.getExtension(retry.extension.id)?.id, retry.extension.id);
      assert.equal(await extensions.remove(retry.extension.id), true);
      assert.deepEqual((await readdir(installedRoot)).sort(), [ids.v2, ids.v3].sort());
      assert.deepEqual(browser.extensions.getAllExtensions().map(({ id }) => id), [ids.v2]);
      assert.equal(await extensions.setEnabled(ids.v2, false), true);
      assert.equal(await extensions.setEnabled(ids.v2, true), true);
      const reenabled = await backgroundFor(ids.v2);
      await until(() => reenabled.executeJavaScript('globalThis.startupCount === 0'), 'reenabling MV2 does not emit profile startup');
      // Extension panels share the browser partition but never register as agent tabs.
      const attachedPanel = new Promise<Electron.WebContents>(resolve => owner.webContents.once('did-attach-webview', (_event, contents) => resolve(contents)));
      await owner.webContents.executeJavaScript(`(() => {
        const panel = document.createElement('webview'); panel.setAttribute('partition', '${DESKTOP_BROWSER_PARTITION}');
        panel.setAttribute('allowpopups', ''); panel.src = 'chrome-extension://${ids.v2}/options.html'; document.body.append(panel);
      })()`);
      const extensionPanel = await attachedPanel;
      await until(() => extensionPanel.getURL().endsWith('/options.html') && !extensionPanel.isLoading(), 'extension panel loaded');
      const panelLink = `${url}from-extension-panel`;
      await extensionPanel.executeJavaScript(`window.open(${JSON.stringify(panelLink)}, '_blank'); null`, true);
      await owner.webContents.executeJavaScript(`navigationFixture.setExtensionPanelOpener(${extensionPanel.id}, ${guest.id})`);
      await until(async () => {
        const { tabs } = (await tools.runTool('browser_tabs', {}, context)).data as { tabs: { url: string; active: boolean }[] };
        return tabs.some(tab => tab.active && tab.url === panelLink) && !tabs.some(tab => tab.url === extensionPanel.getURL());
      }, 'extension popup registered as a tab of the opener conversation');
      const homeUrl = `${url}from-home-sidebar`;
      await owner.webContents.executeJavaScript(`navigationFixture.setExtensionPanelOpener(${extensionPanel.id}, { tabId: 'home-page', threadId: 'first-thread' })`);
      await extensionPanel.executeJavaScript(`void window.open(${JSON.stringify(homeUrl)}, '_blank')`, true);
      await until(() => owner.webContents.executeJavaScript(`Array.from(document.querySelectorAll('webview')).some(view =>
        view.src === ${JSON.stringify(homeUrl)} && view.dataset.openerTab === 'home-page' && view.dataset.layoutThread === 'first-thread'
        && view.dataset.registered === 'true')`), 'a visible home tab owns its sidebar popup without a native page');
      await owner.webContents.executeJavaScript(`navigationFixture.setExtensionPanelOpener(${extensionPanel.id},
        { tabId: 'app-home', threadId: null, windowOpenMode: 'current-tab' })`);
      await extensionPanel.executeJavaScript(`const form = document.createElement('form');
        form.action = ${JSON.stringify(url + 'sidebar-form')}; form.method = 'POST'; form.target = '_blank';
        form.innerHTML = '<input name="source" value="sidebar">'; document.body.append(form); form.submit();`, true);
      const homeGuestId = await until<number | null>(() => owner.webContents.executeJavaScript(`(() => {
        const view = document.getElementById('app-home');
        return view?.dataset.registered === 'true' ? view.getWebContentsId() : null;
      })()`), 'the webpage app registers its own native guest');
      const homeGuest = webContents.fromId(homeGuestId);
      assert(homeGuest);
      await until(() => homeGuest.getURL() === url + 'sidebar-form' && !homeGuest.isLoadingMainFrame(), 'the sidebar POST loads in the homepage guest');
      assert.equal(await homeGuest.executeJavaScript('document.body.innerText'), 'POST source=sidebar');
      const hiddenUrl = `${url}hidden-extension-popup`;
      await owner.webContents.executeJavaScript('navigationFixture.setActiveThread("other-thread")');
      await owner.webContents.executeJavaScript(`navigationFixture.setExtensionPanelOpener(${extensionPanel.id}, null)`);
      await extensionPanel.executeJavaScript(`void window.open(${JSON.stringify(hiddenUrl)}, '_blank')`, true);
      await owner.webContents.executeJavaScript(`navigationFixture.setExtensionPanelOpener(${extensionPanel.id}, ${second.id})`);
      const reboundUrl = `${url}rebound-extension-popup`;
      await extensionPanel.executeJavaScript(`void window.open(${JSON.stringify(reboundUrl)}, '_blank')`, true);
      await until(() => owner.webContents.executeJavaScript(`Array.from(document.querySelectorAll('webview')).some(view =>
        view.src === ${JSON.stringify(reboundUrl)} && view.dataset.openerTab === 'draft-opener' && view.dataset.registered === 'true')`),
      'the extension can open a popup after binding to a new source');
      assert.equal(await owner.webContents.executeJavaScript(`Array.from(document.querySelectorAll('webview')).some(view =>
        view.src === ${JSON.stringify(hiddenUrl)})`), false, 'a hidden extension must not open in the current or next conversation');
    } else {
      assert.equal(await extensions.remove(ids.v2), true); assert.equal(await extensions.remove(ids.v3), true);
      assert.deepEqual(await readdir(installedRoot), []);
      // An agent continues via the real runtime/IPC bridge after its renderer shows another chat.
      await owner.webContents.executeJavaScript('navigationFixture.setActiveThread("other-thread")');
      await owner.webContents.executeJavaScript('navigationFixture.setActiveThread("first-thread")');
      const opened = (await tools.runTool('open_browser', { url: `${url}delayed` }, otherContext)).data as { tabId: string };
      await tools.runTool('browser_navigate', { url: `${url}next` }, otherContext);
      // A committed navigation can precede the guest's first layout. Both refs must come from the same snapshot.
      const { link, select } = await until(async () => {
        const page = (await tools.runTool('browser_snapshot', {}, otherContext)).data as { tabId: string; url: string; elements: { role: string; ref: string }[] };
        assert.equal(page.tabId, opened.tabId);
        assert.equal(page.url, `${url}next`);
        const link = page.elements.find(element => element.role === 'link');
        const select = page.elements.find(element => element.role === 'combobox');
        return link && select ? { link, select } : undefined;
      }, 'the navigated page exposes its link and combobox');
      const readChoice = () => owner.webContents.executeJavaScript(`document.getElementById(${JSON.stringify(opened.tabId)})
        .executeJavaScript("([document.querySelector('select').value, document.body.dataset.changed ?? null])")`);
      await assert.rejects(tools.runTool('browser_type', { ref: select.ref, text: 'blocked' }, otherContext), /No matching browser select option/);
      assert.deepEqual(await readChoice(), ['original', null]);
      await tools.runTool('browser_type', { ref: select.ref, text: 'Duplicate' }, otherContext);
      assert.deepEqual(await readChoice(), ['enabled', 'enabled']);
      await tools.runTool('browser_click', { ref: link.ref }, otherContext);
      await until(async () => {
        const { tabs } = (await tools.runTool('browser_tabs', {}, otherContext)).data as { tabs: { active: boolean; url: string }[] };
        return tabs.some(tab => tab.active && tab.url === `${url}child`);
      }, 'the background popup belongs to its opener conversation');
      const ownTabs = (await tools.runTool('browser_tabs', {}, context)).data as { tabs: { id: string; active: boolean }[] };
      assert.deepEqual(ownTabs.tabs.map(tab => [tab.id, tab.active]), [['first', true]]);
      assert.equal(guest.getURL(), firstUrl);
    }
    console.log(`UNPACKED_${phase.toUpperCase()}_OK`);
  } finally {
    await composition.dispose(); owner.destroy(); if (!otherOwner.isDestroyed()) otherOwner.destroy(); server.close();
  }
}

main().then(() => app.exit(0), error => { console.error(error); app.exit(1); });
