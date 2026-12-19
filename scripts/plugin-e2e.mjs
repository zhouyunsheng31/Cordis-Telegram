#!/usr/bin/env node
/*
 * P4b real-browser E2E verification for the Cordis-Telegram plugin kernel.
 *
 * Serves the production `dist/` build from a local static server (no backend)
 * plus a few synthetic plugin resources, then drives Chromium through
 * Playwright (playwright-core):
 *  - page loads with no fatal errors;
 *  - window.__twebPlugins initializes; plugin list / enable / disable;
 *  - persisted config patch disable survives reload;
 *  - `?plugins=-ui.bubble.time` URL layer disables a UI plugin (and `?plugins=0`
 *    skips the kernel entirely);
 *  - Plugin Center UI opens and renders builtin + external plugins;
 *  - external word-count package: default-deny -> explicit grant -> command
 *    produces the declarative word-count card;
 *  - persisted local package + private KV restore after a real page reload
 *    (IndexedDB);
 *  - signed static index loaded from a URL with Ed25519 + SHA-256 verification
 *    and P3b UI slot contribution gating;
 *  - screenshots + JSON results are written to docs/.
 *
 * Usage: node scripts/plugin-e2e.mjs
 * Env: CHROMIUM_PATH, PLAYWRIGHT_CORE_PATH, E2E_DIST_DIR (default ./dist)
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..');
const DIST = path.resolve(process.env.E2E_DIST_DIR || path.join(ROOT, 'dist'));
const DOCS = path.join(ROOT, 'docs');
const RESULTS_PATH = path.join(DOCS, 'plugin-p4b-e2e-results.json');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8',
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.bin': 'application/octet-stream'
};

async function loadPlaywrightCore() {
  const candidates = [
    process.env.PLAYWRIGHT_CORE_PATH,
    '/tmp/pwtest/node_modules/playwright-core/index.mjs',
    'playwright-core'
  ].filter(Boolean);
  for(const candidate of candidates) {
    try {
      const mod = await import(candidate);
      if(mod.chromium) return mod;
    } catch {}
  }
  throw new Error('playwright-core not found; set PLAYWRIGHT_CORE_PATH');
}

function findChromium(playwright) {
  const candidates = [
    process.env.CHROMIUM_PATH,
    '/root/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome',
    '/root/.cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell'
  ].filter(Boolean);
  for(const candidate of candidates) {
    if(fs.existsSync(candidate)) return candidate;
  }
  try {
    return playwright.chromium.executablePath();
  } catch {
    return undefined;
  }
}

function buildWordCountPackage() {
  const dir = path.join(ROOT, 'examples/external-plugins/word-count');
  return {
    manifest: JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')),
    source: fs.readFileSync(path.join(dir, 'dist/main.js'), 'utf8')
  };
}

function buildKvPackage() {
  return {
    manifest: {
      schemaVersion: 1,
      id: 'org.e2e.kv',
      name: 'E2E KV Plugin',
      version: '1.0.0',
      apiVersion: '^1.0.0',
      runtime: 'quickjs',
      entry: 'dist/main.js',
      permissions: ['commands.register', 'ui.render:message', 'message.read:selected', 'storage.private'],
      contributes: {
        commands: [
          {id: 'set', title: 'Set KV', input: 'selection'},
          {id: 'get', title: 'Get KV', input: 'none'}
        ]
      }
    },
    source: `
      tweb.commands.register('set', async function(input) {
        await tweb.storage.set('e2e', input.selectionText);
        return {type: 'text', text: 'saved'};
      });
      tweb.commands.register('get', async function() {
        var value = await tweb.storage.get('e2e');
        return {type: 'text', text: JSON.stringify(value)};
      });
    `
  };
}

function buildSignedPackage() {
  return {
    manifest: {
      schemaVersion: 1,
      id: 'org.e2e.signed',
      name: 'E2E Signed Static Index Plugin',
      version: '1.0.0',
      apiVersion: '^1.0.0',
      runtime: 'quickjs',
      entry: 'dist/main.js',
      permissions: ['commands.register', 'ui.render:message', 'ui.slot:settings'],
      contributes: {
        commands: [{id: 'hello', title: 'Hello', input: 'none'}],
        ui: [{
          slot: 'settings.subtab',
          key: 'e2eSubtab',
          id: 'e2e-subtab',
          priority: 100,
          schema: {type: 'element', tag: 'button', text: 'E2E Subtab', action: 'e2e-subtab-action'}
        }]
      }
    },
    source: `tweb.commands.register('hello', function() { return {type: 'text', text: 'signed-ok'}; });`
  };
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

async function main() {
  if(!fs.existsSync(path.join(DIST, 'index.html'))) {
    throw new Error(`dist build not found at ${DIST}; run vite build first`);
  }
  const playwright = await loadPlaywrightCore();
  const executablePath = findChromium(playwright);
  console.log('[plugin-e2e] chromium:', executablePath);

  const wordCountPkg = buildWordCountPackage();
  const kvPkg = buildKvPackage();
  const signedPkg = buildSignedPackage();
  const signedBody = JSON.stringify(signedPkg);
  const signedBytes = Buffer.from(signedBody, 'utf8');
  const signedSha = sha256Hex(signedBytes);

  const keyPair = await crypto.subtle.generateKey({name: 'Ed25519'}, true, ['sign', 'verify']);
  const publicKeyRaw = new Uint8Array(await crypto.subtle.exportKey('raw', keyPair.publicKey));
  const publicKeyBase64 = Buffer.from(publicKeyRaw).toString('base64');
  const signature = Buffer.from(await crypto.subtle.sign({name: 'Ed25519'}, keyPair.privateKey, signedBytes)).toString('base64');
  const staticIndex = {
    schemaVersion: 1,
    indexId: 'e2e-static',
    updatedAt: new Date().toISOString(),
    sequence: 1,
    plugins: [{
      id: signedPkg.manifest.id,
      version: signedPkg.manifest.version,
      apiVersion: signedPkg.manifest.apiVersion,
      url: './packages/signed.json',
      sha256: signedSha,
      publisherKeyId: 'e2e-key',
      signature,
      permissions: [...signedPkg.manifest.permissions]
    }]
  };

  const virtualRoutes = new Map([
    ['/__e2e__/packages/word-count.json', JSON.stringify(wordCountPkg)],
    ['/__e2e__/packages/kv.json', JSON.stringify(kvPkg)],
    ['/__e2e__/packages/signed.json', signedBody],
    ['/__e2e__/index.json', JSON.stringify(staticIndex)]
  ]);
  const requestLog = [];

  const server = http.createServer((request, response) => {
    try {
      const url = new URL(request.url || '/', 'http://127.0.0.1');
      const pathname = decodeURIComponent(url.pathname);
      requestLog.push(pathname);
      if(virtualRoutes.has(pathname)) {
        const body = virtualRoutes.get(pathname);
        response.writeHead(200, {
          'content-type': MIME['.json'],
          'cache-control': 'no-store',
          'access-control-allow-origin': '*'
        });
        response.end(body);
        return;
      }
      if(pathname.startsWith('/__e2e__/')) {
        response.writeHead(404, {'content-type': 'text/plain'});
        response.end('not found');
        return;
      }
      let file = path.join(DIST, pathname === '/' ? 'index.html' : pathname);
      if(!file.startsWith(DIST)) {
        response.writeHead(403);
        response.end('forbidden');
        return;
      }
      if(!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        // SPA fallback for client routes; missing assets return index.html like a static host.
        file = path.join(DIST, 'index.html');
      }
      const ext = path.extname(file).toLowerCase();
      response.writeHead(200, {
        'content-type': MIME[ext] || 'application/octet-stream',
        'cache-control': 'no-store'
      });
      fs.createReadStream(file).pipe(response);
    } catch(error) {
      response.writeHead(500);
      response.end(String(error));
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  console.log('[plugin-e2e] static server:', baseUrl);

  const browser = await playwright.chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
  });

  const results = {
    at: new Date().toISOString(),
    node: process.version,
    chromium: executablePath,
    baseUrl,
    build: {
      distIndexBytes: fs.statSync(path.join(DIST, 'index.html')).size
    },
    checks: {},
    pages: [],
    screenshots: [],
    addedPermissions: [],
    enableDisable: {},
    kvPersistenceReload: {},
    staticIndexReload: {},
    consoleErrors: [],
    pageErrors: []
  };
  const allConsoleErrors = [];
  const allPageErrors = [];
  function assert(condition, message) {
    if(!condition) throw new Error(`E2E assertion failed: ${message}`);
  }

  function attachErrorCapture(page, label) {
    page.on('pageerror', (error) => {
      const entry = {page: label, message: error.message};
      results.pageErrors.push(entry);
      allPageErrors.push(entry);
    });
    page.on('console', (message) => {
      if(message.type() === 'error') {
        const entry = {page: label, text: message.text().slice(0, 500)};
        results.consoleErrors.push(entry);
        allConsoleErrors.push(entry);
      }
    });
  }

  async function newPage(context, label) {
    const page = await context.newPage();
    attachErrorCapture(page, label);
    results.pages.push({label});
    return page;
  }

  try {
    /* ------------------------------------------------------------------ */
    /* 1. Main flow: boot, list, config persistence, external plugins,    */
    /*    persistence reload, signed index, Plugin Center UI.             */
    /* ------------------------------------------------------------------ */
    const context = await browser.newContext({viewport: {width: 1280, height: 900}});
    const page = await newPage(context, 'main');

    await page.goto(baseUrl + '/?plugins=all', {waitUntil: 'domcontentloaded', timeout: 60000});
    await page.waitForFunction(() => !!window.__twebPlugins, undefined, {timeout: 30000});
    await wait(300);

    const bootInfo = await page.evaluate(() => {
      const api = window.__twebPlugins;
      const list = api.list();
      const plan = api.plan();
      return {
        version: api.version,
        total: list.length,
        enabled: list.filter((plugin) => plugin.enabled).length,
        active: list.filter((plugin) => plugin.state === 'active').length,
        kernelEnabled: plan.kernelEnabled,
        profile: plan.profile,
        hasBubbleTime: list.some((plugin) => plugin.id === 'ui.bubble.time' && plugin.enabled),
        hasPluginCenterEntry: list.some((plugin) => plugin.id === 'ui.settings.pluginCenter' && plugin.enabled),
        hasRendererIds: api.rendererIds(),
        hasP5bPlugins: [
          'ui.bubble.reply', 'ui.bubble.forward', 'ui.bubble.media', 'ui.bubble.sticker',
          'ui.bubble.roundVideo', 'ui.bubble.poll', 'ui.bubble.botKeyboard', 'ui.bubble.dice',
          'ui.bubble.geo', 'ui.bubble.webpage', 'ui.bubble.service', 'ui.bubble.reactions',
          'ui.bubble.gift', 'ui.bubble.richMessage', 'ui.bubble.avatar', 'ui.bubble.sender',
          'ui.date.separator', 'ui.bubble.scheduledBadge', 'ui.bubble.comments', 'ui.bubble.pinnedBadge',
          'renderer.code-highlight', 'renderer.instant-view', 'renderer.quote', 'renderer.placeholder'
        ].every((id) => list.some((plugin) => plugin.id === id && plugin.enabled && plugin.state === 'active')),
        p5cActiveCount: list.filter((plugin) =>
          (
            /^ui\.(settings\.tab\.|composer\.attachMenu\.|mediaViewer\.toolbar\.|emoticons\.tabContent\.|chat\.contextMenu\.item\.)/.test(plugin.id) ||
            ['starGift','stars','payment','sendGift','giftPremium','chooseGift','linkQrCode','forward','pickUser','chooseStory','stickers','createPoll','reportAd','storyViewers']
              .some((key) => plugin.id === `ui.popup.body.${key}`)
          ) &&
          plugin.enabled && plugin.state === 'active'
        ).length,
        p5dActiveCount: list.filter((plugin) =>
          (/^ui\.(mediaEditor\.|pdfViewer\.toolbar\.|stories\.viewer\.action\.|call\.control\.|groupCall\.control\.|wallet\.menu\.|wallet\.section\.|mediaPeek\.kind\.|passcodeLock\.action\.|memberTag\.field\.|folderTags\.tag\.|chatTips\.card\.|forumTab\.menu\.|news\.action\.|premium\.section\.|profile\.field\.|richMessageInput\.topbar\.)/.test(plugin.id) ||
            ['ageVerification','birthday','boost','editMemberTag','contactDetails'].some((key) => plugin.id === `ui.popup.body.${key}`)) &&
          plugin.enabled && plugin.state === 'active'
        ).length,
        hasP5cPlugins: [
          'ui.settings.tab.general', 'ui.settings.tab.privacy', 'ui.settings.tab.experimental',
          'ui.popup.body.stars', 'ui.popup.body.payment', 'ui.popup.body.forward',
          'ui.composer.attachMenu.media', 'ui.composer.attachMenu.poll',
          'ui.mediaViewer.toolbar.download', 'ui.mediaViewer.toolbar.close',
          'ui.emoticons.tabContent.emoji', 'ui.emoticons.tabContent.stickers',
          'ui.chat.contextMenu.item.reply', 'ui.chat.contextMenu.item.delete'
        ].every((id) => list.some((plugin) => plugin.id === id && plugin.enabled && plugin.state === 'active')),
        p5cSlots: api.slots().filter((slot) =>
          ['sidebar.tab', 'popup.body', 'composer.attachMenu', 'mediaViewer.toolbar', 'emoticons.tabContent', 'chat.contextMenu.item'].includes(slot.name)
        ).length,
        p5dSlots: api.slots().filter((slot) =>
          ['mediaEditor.tabs', 'mediaEditor.topbar', 'pdfViewer.toolbar', 'stories.viewer.action', 'call.control', 'groupCall.control',
            'wallet.menu', 'wallet.section', 'mediaPeek.kind', 'passcodeLock.action', 'memberTag.field', 'folderTags.tag',
            'chatTips.card', 'forumTab.menu', 'news.action', 'premium.section', 'profile.field', 'richMessageInput.topbar'].includes(slot.name)
        ).length,
        hasP5dPlugins: [
          'ui.mediaEditor.tab.crop', 'ui.mediaEditor.topbar.done', 'ui.pdfViewer.toolbar.download',
          'ui.stories.viewer.action.pin', 'ui.call.control.mute', 'ui.groupCall.control.leave',
          'ui.wallet.menu.keys', 'ui.wallet.section.parked', 'ui.mediaPeek.kind.gif',
          'ui.passcodeLock.action.logout', 'ui.memberTag.field.preview', 'ui.folderTags.tag.list',
          'ui.chatTips.card.stickers', 'ui.forumTab.menu.mute', 'ui.news.action.translate',
          'ui.premium.section.optionsForm', 'ui.profile.field.phone', 'ui.richMessageInput.topbar.undo',
          'ui.popup.body.boost'
        ].every((id) => list.some((plugin) => plugin.id === id && plugin.enabled && plugin.state === 'active')),
        p5eActiveCount: list.filter((plugin) =>
          (/^ui\.(rtmp\.action\.|wallet\.header\.|foldersTabs\.tab\.|stories\.albumMenu\.|chat\.pinnedAction\.)/.test(plugin.id)) &&
          plugin.enabled && plugin.state === 'active'
        ).length,
        p5eSlots: api.slots().filter((slot) =>
          ['rtmp.action', 'wallet.header.button', 'foldersTabs.tab', 'stories.album.menu', 'chat.pinned.action'].includes(slot.name)
        ).length,
        hasP5ePlugins: [
          'ui.rtmp.action.copyUrl', 'ui.rtmp.action.copyKey', 'ui.rtmp.action.revoke',
          'ui.wallet.header.back', 'ui.wallet.header.close',
          'ui.foldersTabs.tab.all', 'ui.foldersTabs.tab.archive',
          'ui.stories.albumMenu.copyLink', 'ui.stories.albumMenu.rename',
          'ui.chat.pinnedAction.pinlist', 'ui.chat.pinnedAction.hide'
        ].every((id) => list.some((plugin) => plugin.id === id && plugin.enabled && plugin.state === 'active')),
        slots: api.slots().length,
        indexApi: typeof api.external?.index?.loadUrl === 'function',
        persistenceEnabled: api.external?.persistence?.().enabled === true,
        bodyTitle: document.title
      };
    });
    results.checks.boot = bootInfo;
    assert(bootInfo.total >= 300, `expected >=300 builtin plugins, got ${bootInfo.total}`);
    assert(bootInfo.total === 300, `expected 300 builtin plugins at P5.5, got ${bootInfo.total}`);
    assert(bootInfo.enabled === bootInfo.total, `expected all enabled, got ${bootInfo.enabled}/${bootInfo.total}`);
    assert(bootInfo.active === 300, `expected 300 active plugins at P5.5, got ${bootInfo.active}`);
    assert(bootInfo.kernelEnabled === true, 'kernel should be enabled');
    assert(bootInfo.hasBubbleTime, 'ui.bubble.time should be enabled');
    assert(bootInfo.hasPluginCenterEntry, 'ui.settings.pluginCenter should be enabled');
    assert(bootInfo.indexApi, 'external.index debug API should exist');
    assert(bootInfo.persistenceEnabled, 'browser boot should enable external persistence');
    assert(bootInfo.hasP5bPlugins, 'all P5.2 message render plugins should be active');
    assert(bootInfo.slots >= 78, `expected >=78 UI slots, got ${bootInfo.slots}`);
    assert(bootInfo.slots === 78, `expected 78 UI slots at P5.5, got ${bootInfo.slots}`);
    assert(bootInfo.hasRendererIds.includes('code-highlight') && bootInfo.hasRendererIds.includes('quote'), 'P5.2 renderer ids should be registered');
    assert(bootInfo.hasP5cPlugins, 'representative P5.3 UI area plugins should be active');
    assert(bootInfo.p5cActiveCount === 69, `expected 69 active P5.3 UI area plugins, got ${bootInfo.p5cActiveCount}`);
    assert(bootInfo.p5cSlots === 6, `expected 6 P5.3 UI slots, got ${bootInfo.p5cSlots}`);
    assert(bootInfo.p5dActiveCount === 72, `expected 72 active P5.4 UI area plugins, got ${bootInfo.p5dActiveCount}`);
    assert(bootInfo.p5dSlots === 18, `expected 18 P5.4 UI slots, got ${bootInfo.p5dSlots}`);
    assert(bootInfo.hasP5dPlugins, 'representative P5.4 UI area plugins should be active');
    assert(bootInfo.p5eActiveCount === 15, `expected 15 active P5.5 UI area plugins, got ${bootInfo.p5eActiveCount}`);
    assert(bootInfo.p5eSlots === 5, `expected 5 P5.5 UI slots, got ${bootInfo.p5eSlots}`);
    assert(bootInfo.hasP5ePlugins, 'representative P5.5 UI area plugins should be active');

    // Dynamic disable -> reload persistence -> re-enable.
    const toggled = await page.evaluate(async () => {
      const api = window.__twebPlugins;
      const id = 'ui.composer.toolbar.ai';
      const before = api.inspect(id).enabled;
      await api.host.setPluginEnabled(id, false);
      const afterDisable = api.inspect(id).enabled;
      const planDisabled = api.plan().plugins[id]?.enabled === false;
      return {before, afterDisable, planDisabled, stored: !!localStorage.getItem('tweb.plugins.config')};
    });
    assert(toggled.before === true && toggled.afterDisable === false && toggled.planDisabled, 'dynamic disable should update plugin + plan');
    assert(toggled.stored, 'plugin config patch should persist to localStorage');
    results.enableDisable = {...toggled};

    await page.reload({waitUntil: 'domcontentloaded'});
    await page.waitForFunction(() => !!window.__twebPlugins, undefined, {timeout: 30000});
    const afterReloadDisabled = await page.evaluate(() => {
      const api = window.__twebPlugins;
      return {
        enabled: api.inspect('ui.composer.toolbar.ai').enabled,
        enabledSource: api.plan().plugins['ui.composer.toolbar.ai']?.enabledSource
      };
    });
    results.enableDisable.afterReloadDisabled = afterReloadDisabled;
    assert(afterReloadDisabled.enabled === false, 'disabled plugin should stay disabled after reload');
    const reenabled = await page.evaluate(async () => {
      const api = window.__twebPlugins;
      await api.host.setPluginEnabled('ui.composer.toolbar.ai', true);
      return api.inspect('ui.composer.toolbar.ai').enabled;
    });
    assert(reenabled === true, 'plugin should re-enable');

    // External word-count package: install (zero grants) -> deny -> grant -> run.
    const wordCount = await page.evaluate(async () => {
      const api = window.__twebPlugins;
      const pkg = await (await fetch('/__e2e__/packages/word-count.json')).json();
      const ext = api.external;
      const adapter = await ext.install(pkg, {permissions: []});
      const inspect0 = ext.inspect('org.example.word-count');
      const denied = await ext.runCommand('org.example.word-count', 'wordCount', {selectionText: 'hello world'});
      const grantedBefore = ext.permissions('org.example.word-count').granted;
      await ext.grant('org.example.word-count', pkg.manifest.permissions);
      const grantedAfter = ext.permissions('org.example.word-count').granted;
      const result = await ext.runCommand('org.example.word-count', 'wordCount', {selectionText: 'hello world'});
      let nodeText = null;
      if(result.ok && result.node) {
        nodeText = result.node.textContent;
        const overlay = document.createElement('div');
        overlay.id = 'e2e-wordcount-overlay';
        overlay.style.cssText = 'position:fixed;left:40px;top:40px;z-index:99999;background:#fff;border:2px solid #4a8;border-radius:12px;padding:18px 22px;box-shadow:0 8px 30px rgba(0,0,0,.25);max-width:560px;font-family:system-ui,sans-serif;color:#111';
        const title = document.createElement('div');
        title.textContent = 'E2E: external word-count plugin (installed, granted, executed)';
        title.style.cssText = 'font-weight:700;margin-bottom:10px';
        overlay.appendChild(title);
        overlay.appendChild(result.node);
        document.body.appendChild(overlay);
      }
      return {
        adapterActive: adapter?.isActive === true,
        beforePermissions: inspect0?.permissions?.granted ?? [],
        deniedOk: denied.ok,
        deniedCode: denied.error?.code,
        grantedBefore,
        grantedAfter,
        ok: result.ok,
        error: result.error ?? null,
        nodeText,
        record: ext.inspect('org.example.word-count')?.installRecord,
        contributions: api.contributions('composer.toolbar.extra').filter((c) => c.pluginId === 'org.example.word-count').length
      };
    });
    results.checks.wordCount = wordCount;
    if(!wordCount.ok || !wordCount.adapterActive) console.log('[plugin-e2e] wordCount debug:', JSON.stringify(wordCount, null, 2), 'consoleErrors:', allConsoleErrors.slice(-10));
    assert(wordCount.adapterActive, 'word-count adapter should be active');
    assert(Array.isArray(wordCount.beforePermissions) && wordCount.beforePermissions.length === 0, 'new external plugin starts with zero grants');
    assert(wordCount.deniedOk === false && wordCount.deniedCode === 'E_PERMISSION_DENIED', 'ungranted word-count command should be denied');
    assert(wordCount.grantedAfter.length === 5, 'word-count permissions should be granted explicitly');
    assert(wordCount.ok === true, 'word-count command should succeed after grant');
    assert((wordCount.nodeText || '').includes('字符 11'), `word-count result should show 11 chars, got ${wordCount.nodeText}`);
    assert(wordCount.contributions === 1, 'word-count toolbar contribution should be registered after grant');
    assert(wordCount.record?.packageHash && /^[0-9a-f]{64}$/.test(wordCount.record.packageHash), 'package hash should be recorded');
    await page.screenshot({path: path.join(DOCS, 'plugin-p4b-e2e-word-count.png')});
    results.screenshots.push('docs/plugin-p4b-e2e-word-count.png');
    await page.evaluate(() => document.getElementById('e2e-wordcount-overlay')?.remove());

    // KV plugin: install + grant + write KV -> persists across reload (real IndexedDB).
    const kvWrite = await page.evaluate(async () => {
      const api = window.__twebPlugins;
      const pkg = await (await fetch('/__e2e__/packages/kv.json')).json();
      await api.external.install(pkg, {permissions: pkg.manifest.permissions});
      const setResult = await api.external.runCommand('org.e2e.kv', 'set', {selectionText: 'persist-real-idb'});
      await api.external.persistence().flush();
      return {
        setOk: setResult.ok,
        kv: api.external.kv('org.e2e.kv'),
        stats: api.external.kvStats('org.e2e.kv')
      };
    });
    results.kvPersistenceReload.write = kvWrite;
    assert(kvWrite.setOk === true, 'KV plugin set command should succeed');
    assert(kvWrite.kv?.e2e === 'persist-real-idb', 'KV should be set in memory');
    await page.evaluate(() => window.__twebPlugins.external.persistence().flush());
    await wait(150);

    await page.reload({waitUntil: 'domcontentloaded'});
    await page.waitForFunction(() => !!window.__twebPlugins, undefined, {timeout: 30000});
    await page.waitForFunction(() => {
      const ext = window.__twebPlugins?.external;
      return !!ext?.inspect('org.example.word-count')?.active && !!ext?.inspect('org.e2e.kv')?.active;
    }, undefined, {timeout: 15000});
    const afterReload = await page.evaluate(async () => {
      const api = window.__twebPlugins;
      const getResult = await api.external.runCommand('org.e2e.kv', 'get', {});
      const wcResult = await api.external.runCommand('org.example.word-count', 'wordCount', {selectionText: 'abc def'});
      return {
        wordCountActive: api.external.inspect('org.example.word-count')?.active === true,
        wordCountGranted: api.external.permissions('org.example.word-count')?.granted ?? [],
        wordCountCmdOk: wcResult.ok,
        wordCountText: wcResult.node?.textContent ?? null,
        kvActive: api.external.inspect('org.e2e.kv')?.active === true,
        kvGranted: api.external.permissions('org.e2e.kv')?.granted ?? [],
        kv: api.external.kv('org.e2e.kv'),
        kvGetOk: getResult.ok,
        kvGetText: getResult.node?.textContent ?? null
      };
    });
    results.kvPersistenceReload.afterReload = afterReload;
    assert(afterReload.wordCountActive && afterReload.kvActive, 'external plugins should restore after reload');
    assert(afterReload.wordCountGranted.length === 5, 'word-count grants should restore after reload');
    assert(afterReload.wordCountCmdOk && (afterReload.wordCountText || '').includes('字符 7'), 'restored word-count should execute');
    assert(afterReload.kvGetOk && afterReload.kvGetText === '"persist-real-idb"', `KV should restore after reload, got ${afterReload.kvGetText}`);
    assert(afterReload.kvGranted.includes('storage.private'), 'KV plugin grants should restore');

    // Signed static index loaded from URL with Ed25519 verification; P3b slot gating.
    const signedFlow = await page.evaluate(async ({publicKeyBase64}) => {
      const api = window.__twebPlugins;
      const index = api.external.index;
      const configured = index.configure({
        trustedPublisherKeys: [{keyId: 'e2e-key', publicKey: publicKeyBase64, format: 'raw'}],
        requireSignature: true
      });
      await index.loadUrl('/__e2e__/index.json');
      const status = index.status();
      const listedBefore = index.list();
      const install = await index.install('org.e2e.signed');
      const listed = index.list();
      const afterInstall = {
        grantedPermissions: api.external.permissions('org.e2e.signed')?.granted ?? [],
        contributions: api.contributions('settings.subtab').filter((c) => c.pluginId === 'org.e2e.signed').length,
        record: api.external.inspect('org.e2e.signed')?.installRecord
      };
      const denied = await api.external.runCommand('org.e2e.signed', 'hello', {});
      await api.external.grant('org.e2e.signed', ['commands.register', 'ui.render:message', 'ui.slot:settings']);
      const command = await api.external.runCommand('org.e2e.signed', 'hello', {});
      const contributions = api.contributions('settings.subtab').filter((c) => c.pluginId === 'org.e2e.signed');
      const registry = api.host.getUISlots();
      const resolved = registry.resolveFirst('settings.subtab', {key: 'e2eSubtab'});
      return {
        configuredKeys: configured.trustedKeyIds,
        status,
        listedBefore: listedBefore.map((entry) => ({id: entry.id, version: entry.version, installed: entry.installed})),
        listed: listed.map((entry) => ({
          id: entry.id, version: entry.version, installed: entry.installed,
          revokedEffective: entry.revokedEffective, sha256: entry.sha256
        })),
        install: {
          ok: install.ok, version: install.version, updated: install.updated,
          grantedPermissions: install.grantedPermissions,
          addedPermissions: install.addedPermissions,
          requiresReauthorization: install.requiresReauthorization
        },
        afterInstall,
        deniedOk: denied.ok,
        deniedCode: denied.error?.code,
        command: {ok: command.ok, text: command.node?.textContent ?? null},
        contributions: contributions.length,
        slotText: resolved?.output?.textContent ?? null
      };
    }, {publicKeyBase64});
    results.checks.signedIndex = signedFlow;
    assert(signedFlow.configuredKeys.includes('e2e-key'), 'trusted key should be configured');
    assert(signedFlow.status.loaded === true && signedFlow.status.entryCount === 1, 'static index should load from URL');
    assert(signedFlow.listedBefore[0]?.installed === false, 'signed plugin should not be installed before install');
    assert(signedFlow.listed[0]?.installed === true, 'signed plugin should show installed after install');
    assert(signedFlow.install.ok === true && signedFlow.install.version === '1.0.0', 'signed plugin should install from index');
    assert(signedFlow.install.grantedPermissions.length === 0, 'index install must default to zero grants');
    assert(signedFlow.install.requiresReauthorization === true, 'declared permissions should require authorization');
    assert(signedFlow.afterInstall.grantedPermissions.length === 0, 'no permissions auto-granted');
    assert(signedFlow.afterInstall.contributions === 0, 'P3b slot contribution gated before grant');
    assert(signedFlow.afterInstall.record?.verification?.status === 'verified', 'signature verification record should be verified');
    assert(signedFlow.afterInstall.record?.origin?.kind === 'static-index', 'origin should be static-index');
    assert(signedFlow.deniedOk === false && signedFlow.deniedCode === 'E_PERMISSION_DENIED', 'signed plugin command denied before grant');
    assert(signedFlow.command.ok === true && signedFlow.command.text === 'signed-ok', `signed plugin command should succeed, got ${signedFlow.command.text}`);
    assert(signedFlow.contributions === 1, 'P3b slot contribution should register after grant');
    assert(signedFlow.slotText === 'E2E Subtab', `P3b slot declarative node should render, got ${signedFlow.slotText}`);

    // Plugin Center UI opens and lists builtin + external plugins.
    const center = await page.evaluate(async () => {
      const api = window.__twebPlugins;
      await api.openPluginCenter();
      await new Promise((resolve) => setTimeout(resolve, 350));
      const root = document.querySelector('[data-plugin-center="root"]');
      const overlay = document.querySelector('[data-plugin-center="overlay"]');
      return {
        overlay: !!overlay,
        root: !!root,
        summary: root?.querySelector('[data-plugin-center="plan-summary"]')?.textContent ?? '',
        builtinRows: root?.querySelectorAll('.plugin-center-row[data-plugin-id]').length ?? 0,
        externalRows: root?.querySelectorAll('.plugin-center-row[data-external-plugin-id]').length ?? 0,
        externalIds: [...(root?.querySelectorAll('.plugin-center-row[data-external-plugin-id]') ?? [])].map((el) => el.getAttribute('data-external-plugin-id')),
        closeButton: !!root?.querySelector('.plugin-center-close'),
        hasInstallInput: !!root?.querySelector('.plugin-center-package-input')
      };
    });
    results.checks.pluginCenter = center;
    assert(center.overlay && center.root, 'Plugin Center overlay should open');
    assert(center.builtinRows >= 45, `Plugin Center should list builtin plugins, got ${center.builtinRows}`);
    assert(center.externalRows >= 3, `Plugin Center should list 3 external plugins, got ${center.externalRows}`);
    for(const id of ['org.example.word-count', 'org.e2e.kv', 'org.e2e.signed']) {
      assert(center.externalIds.includes(id), `Plugin Center should include ${id}`);
    }
    assert(center.closeButton && center.hasInstallInput, 'Plugin Center should render close button and package installer');
    await page.screenshot({path: path.join(DOCS, 'plugin-p4b-e2e-plugin-center.png')});
    results.screenshots.push('docs/plugin-p4b-e2e-plugin-center.png');
    await page.click('.plugin-center-close');
    await wait(150);
    const centerClosed = await page.evaluate(() => !document.querySelector('[data-plugin-center="root"]'));
    assert(centerClosed, 'Plugin Center close button should close the panel');

    await context.close();

    /* ------------------------------------------------------------------ */
    /* 2. URL config: ?plugins=-ui.bubble.time disables one plugin only.   */
    /* ------------------------------------------------------------------ */
    const urlContext = await browser.newContext({viewport: {width: 1024, height: 720}});
    const urlPage = await newPage(urlContext, 'url-filter');
    await urlPage.goto(baseUrl + '/?plugins=-ui.bubble.time', {waitUntil: 'domcontentloaded', timeout: 60000});
    await urlPage.waitForFunction(() => !!window.__twebPlugins, undefined, {timeout: 30000});
    const urlFilter = await urlPage.evaluate(() => {
      const api = window.__twebPlugins;
      return {
        bubbleTimeEnabled: api.inspect('ui.bubble.time')?.enabled,
        planEnabled: api.plan().plugins['ui.bubble.time']?.enabled,
        disabledReason: api.plan().plugins['ui.bubble.time']?.disabledReason,
        bubbleTimeContributions: api.contributions('bubble.time').filter((c) => c.pluginId === 'ui.bubble.time').length,
        bubbleViewsEnabled: api.inspect('ui.bubble.views')?.enabled,
        enabledCount: api.list().filter((p) => p.enabled).length,
        totalCount: api.list().length
      };
    });
    results.checks.urlFilter = urlFilter;
    assert(urlFilter.bubbleTimeEnabled === false && urlFilter.planEnabled === false, '?plugins=-ui.bubble.time should disable the plugin');
    assert(urlFilter.disabledReason, 'disabled plugin should have a disabledReason');
    assert(urlFilter.bubbleTimeContributions === 0, 'disabled plugin contributions should be unregistered');
    assert(urlFilter.bubbleViewsEnabled === true, 'other plugins should remain enabled');
    assert(urlFilter.enabledCount === urlFilter.totalCount - 1, 'exactly one plugin should be disabled');
    await urlContext.close();

    /* 2b. P5.2 slot URL filter: disabling new slots removes contributions. */
    const p5bContext = await browser.newContext({viewport: {width: 1024, height: 720}});
    const p5bPage = await newPage(p5bContext, 'p5b-url-filter');
    await p5bPage.goto(baseUrl + '/?plugins=-ui.bubble.poll,-ui.bubble.reactions,-renderer.quote', {waitUntil: 'domcontentloaded', timeout: 60000});
    await p5bPage.waitForFunction(() => !!window.__twebPlugins, undefined, {timeout: 30000});
    const p5bUrlFilter = await p5bPage.evaluate(() => {
      const api = window.__twebPlugins;
      return {
        pollEnabled: api.inspect('ui.bubble.poll')?.enabled,
        reactionsEnabled: api.inspect('ui.bubble.reactions')?.enabled,
        quoteEnabled: api.inspect('renderer.quote')?.enabled,
        pollContributions: api.contributions('bubble.poll').length,
        reactionsContributions: api.contributions('bubble.reactions').length,
        rendererIds: api.rendererIds(),
        replyEnabled: api.inspect('ui.bubble.reply')?.enabled
      };
    });
    results.checks.p5bUrlFilter = p5bUrlFilter;
    assert(p5bUrlFilter.pollEnabled === false && p5bUrlFilter.reactionsEnabled === false, 'P5.2 bubble plugins should be disabled by URL');
    assert(p5bUrlFilter.pollContributions === 0 && p5bUrlFilter.reactionsContributions === 0, 'disabled P5.2 slot contributions should be unregistered');
    assert(p5bUrlFilter.quoteEnabled === false && !p5bUrlFilter.rendererIds.includes('quote'), 'renderer.quote should be disabled by URL');
    assert(p5bUrlFilter.replyEnabled === true, 'other P5.2 plugins should stay enabled');
    await p5bContext.close();

    /* 2c. P5.3 UI area URL filter: disabling one keyed plugin per new slot removes its contribution. */
    const p5cContext = await browser.newContext({viewport: {width: 1024, height: 720}});
    const p5cPage = await newPage(p5cContext, 'p5c-url-filter');
    await p5cPage.goto(baseUrl + '/?plugins=-ui.settings.tab.general,-ui.popup.body.stars,-ui.composer.attachMenu.media,-ui.mediaViewer.toolbar.download,-ui.emoticons.tabContent.emoji,-ui.chat.contextMenu.item.reply', {waitUntil: 'domcontentloaded', timeout: 60000});
    await p5cPage.waitForFunction(() => !!window.__twebPlugins, undefined, {timeout: 30000});
    const p5cUrlFilter = await p5cPage.evaluate(() => {
      const api = window.__twebPlugins;
      const contribIds = (slot) => api.contributions(slot).map((c) => c.pluginId);
      return {
        generalEnabled: api.inspect('ui.settings.tab.general')?.enabled,
        privacyEnabled: api.inspect('ui.settings.tab.privacy')?.enabled,
        starsEnabled: api.inspect('ui.popup.body.stars')?.enabled,
        mediaEnabled: api.inspect('ui.composer.attachMenu.media')?.enabled,
        downloadEnabled: api.inspect('ui.mediaViewer.toolbar.download')?.enabled,
        emojiEnabled: api.inspect('ui.emoticons.tabContent.emoji')?.enabled,
        contextReplyEnabled: api.inspect('ui.chat.contextMenu.item.reply')?.enabled,
        sidebarTabContributions: contribIds('sidebar.tab').length,
        sidebarTabHasGeneral: contribIds('sidebar.tab').includes('ui.settings.tab.general'),
        sidebarTabHasPrivacy: contribIds('sidebar.tab').includes('ui.settings.tab.privacy'),
        popupBodyContributions: contribIds('popup.body').length,
        popupBodyHasStars: contribIds('popup.body').includes('ui.popup.body.stars'),
        attachContributions: contribIds('composer.attachMenu').length,
        toolbarContributions: contribIds('mediaViewer.toolbar').length,
        emoticonsContributions: contribIds('emoticons.tabContent').length,
        contextMenuContributions: contribIds('chat.contextMenu.item').length,
        slots: api.slots().length,
        activeCount: api.list().filter((p) => p.enabled && p.state === 'active').length
      };
    });
    results.checks.p5cUrlFilter = p5cUrlFilter;
    assert(p5cUrlFilter.generalEnabled === false && p5cUrlFilter.starsEnabled === false && p5cUrlFilter.mediaEnabled === false, 'P5.3 plugins should be disabled by URL');
    assert(p5cUrlFilter.downloadEnabled === false && p5cUrlFilter.emojiEnabled === false && p5cUrlFilter.contextReplyEnabled === false, 'all six P5.3 slot sample plugins should be disabled by URL');
    assert(p5cUrlFilter.sidebarTabContributions === 18 && !p5cUrlFilter.sidebarTabHasGeneral && p5cUrlFilter.sidebarTabHasPrivacy, 'sidebar.tab should lose only the disabled plugin contribution');
    assert(p5cUrlFilter.popupBodyContributions === 17 && !p5cUrlFilter.popupBodyHasStars, 'popup.body should lose the disabled plugin contribution, got ' + p5cUrlFilter.popupBodyContributions);
    assert(p5cUrlFilter.attachContributions === 12, 'composer.attachMenu should lose the disabled plugin contribution');
    assert(p5cUrlFilter.toolbarContributions === 7, 'mediaViewer.toolbar should lose the disabled plugin contribution');
    assert(p5cUrlFilter.emoticonsContributions === 2, 'emoticons.tabContent should lose the disabled plugin contribution');
    assert(p5cUrlFilter.contextMenuContributions === 12, 'chat.contextMenu.item should lose the disabled plugin contribution');
    assert(p5cUrlFilter.slots === 78, `expected 78 slots in URL-filtered P5.3 page, got ${p5cUrlFilter.slots}`);
    assert(p5cUrlFilter.activeCount === 294, `expected 294 active plugins after disabling 6, got ${p5cUrlFilter.activeCount}`);
    await p5cContext.close();

    /* 2d. P5.4 UI area URL filter: one keyed plugin per new slot is removed from URL. */
    const p5dDisabledIds = [
      'ui.mediaEditor.tab.crop',
      'ui.mediaEditor.topbar.done',
      'ui.pdfViewer.toolbar.download',
      'ui.stories.viewer.action.pin',
      'ui.call.control.mute',
      'ui.groupCall.control.leave',
      'ui.wallet.menu.keys',
      'ui.wallet.section.parked',
      'ui.mediaPeek.kind.gif',
      'ui.passcodeLock.action.logout',
      'ui.memberTag.field.input',
      'ui.folderTags.tag.more',
      'ui.chatTips.card.stickers',
      'ui.forumTab.menu.mute',
      'ui.news.action.translate',
      'ui.premium.section.sponsoredToggle',
      'ui.profile.field.phone',
      'ui.richMessageInput.topbar.redo',
      'ui.popup.body.boost'
    ];
    const p5dContext = await browser.newContext({viewport: {width: 1024, height: 720}});
    const p5dPage = await newPage(p5dContext, 'p5d-url-filter');
    await p5dPage.goto(baseUrl + '/?plugins=' + p5dDisabledIds.map((id) => '-' + id).join(','), {waitUntil: 'domcontentloaded', timeout: 60000});
    await p5dPage.waitForFunction(() => !!window.__twebPlugins, undefined, {timeout: 30000});
    const p5dUrlFilter = await p5dPage.evaluate((disabledIds) => {
      const api = window.__twebPlugins;
      const contribIds = (slot) => api.contributions(slot).map((c) => c.pluginId);
      return {
        disabledByUrl: disabledIds.every((id) => api.inspect(id)?.enabled === false),
        mediaEditorTabs: contribIds('mediaEditor.tabs').length,
        mediaEditorTopbar: contribIds('mediaEditor.topbar').length,
        pdfViewerToolbar: contribIds('pdfViewer.toolbar').length,
        storiesViewerAction: contribIds('stories.viewer.action').length,
        callControl: contribIds('call.control').length,
        groupCallControl: contribIds('groupCall.control').length,
        walletMenu: contribIds('wallet.menu').length,
        walletSection: contribIds('wallet.section').length,
        mediaPeekKind: contribIds('mediaPeek.kind').length,
        passcodeLockAction: contribIds('passcodeLock.action').length,
        memberTagField: contribIds('memberTag.field').length,
        folderTagsTag: contribIds('folderTags.tag').length,
        chatTipsCard: contribIds('chatTips.card').length,
        forumTabMenu: contribIds('forumTab.menu').length,
        newsAction: contribIds('news.action').length,
        premiumSection: contribIds('premium.section').length,
        profileField: contribIds('profile.field').length,
        richMessageInputTopbar: contribIds('richMessageInput.topbar').length,
        popupBody: contribIds('popup.body').length,
        auditDisabledContributions: [
          'ui.mediaEditor.tab.crop', 'ui.mediaEditor.topbar.done', 'ui.pdfViewer.toolbar.download',
          'ui.stories.viewer.action.pin', 'ui.call.control.mute', 'ui.groupCall.control.leave',
          'ui.wallet.menu.keys', 'ui.wallet.section.parked', 'ui.mediaPeek.kind.gif',
          'ui.passcodeLock.action.logout', 'ui.memberTag.field.input', 'ui.folderTags.tag.more',
          'ui.chatTips.card.stickers', 'ui.forumTab.menu.mute', 'ui.news.action.translate',
          'ui.premium.section.sponsoredToggle', 'ui.profile.field.phone', 'ui.richMessageInput.topbar.redo',
          'ui.popup.body.boost'
        ].every((id) => !api.list().find((plugin) => plugin.id === id && plugin.state === 'active')),
        slots: api.slots().length,
        activeCount: api.list().filter((p) => p.enabled && p.state === 'active').length
      };
    }, p5dDisabledIds);
    results.checks.p5dUrlFilter = p5dUrlFilter;
    assert(p5dUrlFilter.disabledByUrl, 'P5.4 plugins should all be disabled by URL');
    assert(p5dUrlFilter.auditDisabledContributions, 'disabled P5.4 plugins should not be active');
    assert(p5dUrlFilter.mediaEditorTabs === 4, `mediaEditor.tabs should have 4 contributions, got ${p5dUrlFilter.mediaEditorTabs}`);
    assert(p5dUrlFilter.mediaEditorTopbar === 3, `mediaEditor.topbar should have 3, got ${p5dUrlFilter.mediaEditorTopbar}`);
    assert(p5dUrlFilter.pdfViewerToolbar === 3, `pdfViewer.toolbar should have 3, got ${p5dUrlFilter.pdfViewerToolbar}`);
    assert(p5dUrlFilter.storiesViewerAction === 5, `stories.viewer.action should have 5, got ${p5dUrlFilter.storiesViewerAction}`);
    assert(p5dUrlFilter.callControl === 5, `call.control should have 5, got ${p5dUrlFilter.callControl}`);
    assert(p5dUrlFilter.groupCallControl === 3, `groupCall.control should have 3, got ${p5dUrlFilter.groupCallControl}`);
    assert(p5dUrlFilter.walletMenu === 4, `wallet.menu should have 4, got ${p5dUrlFilter.walletMenu}`);
    assert(p5dUrlFilter.walletSection === 2, `wallet.section should have 2, got ${p5dUrlFilter.walletSection}`);
    assert(p5dUrlFilter.mediaPeekKind === 3, `mediaPeek.kind should have 3, got ${p5dUrlFilter.mediaPeekKind}`);
    assert(p5dUrlFilter.passcodeLockAction === 1, `passcodeLock.action should have 1, got ${p5dUrlFilter.passcodeLockAction}`);
    assert(p5dUrlFilter.memberTagField === 1, `memberTag.field should have 1, got ${p5dUrlFilter.memberTagField}`);
    assert(p5dUrlFilter.folderTagsTag === 1, `folderTags.tag should have 1, got ${p5dUrlFilter.folderTagsTag}`);
    assert(p5dUrlFilter.chatTipsCard === 2, `chatTips.card should have 2, got ${p5dUrlFilter.chatTipsCard}`);
    assert(p5dUrlFilter.forumTabMenu === 3, `forumTab.menu should have 3, got ${p5dUrlFilter.forumTabMenu}`);
    assert(p5dUrlFilter.newsAction === 4, `news.action should have 4, got ${p5dUrlFilter.newsAction}`);
    assert(p5dUrlFilter.premiumSection === 1, `premium.section should have 1, got ${p5dUrlFilter.premiumSection}`);
    assert(p5dUrlFilter.profileField === 2, `profile.field should have 2, got ${p5dUrlFilter.profileField}`);
    assert(p5dUrlFilter.richMessageInputTopbar === 2, `richMessageInput.topbar should have 2, got ${p5dUrlFilter.richMessageInputTopbar}`);
    assert(p5dUrlFilter.popupBody === 17, `popup.body should have 17, got ${p5dUrlFilter.popupBody}`);
    assert(p5dUrlFilter.slots === 78, `expected 78 slots in URL-filtered P5.4 page, got ${p5dUrlFilter.slots}`);
    assert(p5dUrlFilter.activeCount === 300 - p5dDisabledIds.length, `expected ${300 - p5dDisabledIds.length} active plugins after disabling ${p5dDisabledIds.length}, got ${p5dUrlFilter.activeCount}`);
    await p5dContext.close();

    /* 2e. P5.5 UI final area URL filter: one keyed plugin per new slot is removed from URL. */
    const p5eDisabledIds = [
      'ui.rtmp.action.copyUrl',
      'ui.wallet.header.back',
      'ui.foldersTabs.tab.archive',
      'ui.stories.albumMenu.rename',
      'ui.chat.pinnedAction.unpin'
    ];
    const p5eContext = await browser.newContext({viewport: {width: 1024, height: 720}});
    const p5ePage = await newPage(p5eContext, 'p5e-url-filter');
    await p5ePage.goto(baseUrl + '/?plugins=' + p5eDisabledIds.map((id) => '-' + id).join(','), {waitUntil: 'domcontentloaded', timeout: 60000});
    await p5ePage.waitForFunction(() => !!window.__twebPlugins, undefined, {timeout: 30000});
    const p5eUrlFilter = await p5ePage.evaluate((disabledIds) => {
      const api = window.__twebPlugins;
      const contribIds = (slot) => api.contributions(slot).map((c) => c.pluginId);
      return {
        disabledByUrl: disabledIds.every((id) => api.inspect(id)?.enabled === false),
        rtmpAction: contribIds('rtmp.action').length,
        walletHeaderButton: contribIds('wallet.header.button').length,
        foldersTabsTab: contribIds('foldersTabs.tab').length,
        storiesAlbumMenu: contribIds('stories.album.menu').length,
        chatPinnedAction: contribIds('chat.pinned.action').length,
        auditDisabledContributions: disabledIds.every((id) => !api.list().find((plugin) => plugin.id === id && plugin.state === 'active')),
        slots: api.slots().length,
        activeCount: api.list().filter((p) => p.enabled && p.state === 'active').length
      };
    }, p5eDisabledIds);
    results.checks.p5eUrlFilter = p5eUrlFilter;
    assert(p5eUrlFilter.disabledByUrl, 'P5.5 plugins should all be disabled by URL');
    assert(p5eUrlFilter.auditDisabledContributions, 'disabled P5.5 plugins should not be active');
    assert(p5eUrlFilter.rtmpAction === 2, `rtmp.action should have 2 contributions, got ${p5eUrlFilter.rtmpAction}`);
    assert(p5eUrlFilter.walletHeaderButton === 1, `wallet.header.button should have 1, got ${p5eUrlFilter.walletHeaderButton}`);
    assert(p5eUrlFilter.foldersTabsTab === 1, `foldersTabs.tab should have 1, got ${p5eUrlFilter.foldersTabsTab}`);
    assert(p5eUrlFilter.storiesAlbumMenu === 4, `stories.album.menu should have 4, got ${p5eUrlFilter.storiesAlbumMenu}`);
    assert(p5eUrlFilter.chatPinnedAction === 2, `chat.pinned.action should have 2, got ${p5eUrlFilter.chatPinnedAction}`);
    assert(p5eUrlFilter.slots === 78, `expected 78 slots in URL-filtered P5.5 page, got ${p5eUrlFilter.slots}`);
    assert(p5eUrlFilter.activeCount === 300 - p5eDisabledIds.length, `expected ${300 - p5eDisabledIds.length} active plugins after disabling ${p5eDisabledIds.length}, got ${p5eUrlFilter.activeCount}`);
    await p5eContext.close();

    /* ------------------------------------------------------------------ */
    /* 3. Safe mode: ?plugins=0 never loads the kernel.                    */
    /* ------------------------------------------------------------------ */
    const offContext = await browser.newContext({viewport: {width: 1024, height: 720}});
    const offPage = await newPage(offContext, 'plugins-off');
    await offPage.goto(baseUrl + '/?plugins=0', {waitUntil: 'domcontentloaded', timeout: 60000});
    await wait(2000);
    const pluginsOff = await offPage.evaluate(() => ({
      hasApi: typeof window.__twebPlugins !== 'undefined',
      title: document.title
    }));
    results.checks.pluginsOff = pluginsOff;
    assert(pluginsOff.hasApi === false, '?plugins=0 should not boot the plugin kernel');
    await offContext.close();

    results.pageErrors = allPageErrors;
    results.consoleErrors = allConsoleErrors;
    results.ok = true;
    // Ignore benign browser console noise from network-less signed-out page; fail on page exceptions.
    assert(allPageErrors.length === 0, `page errors encountered: ${JSON.stringify(allPageErrors.slice(0, 3))}`);

    fs.mkdirSync(DOCS, {recursive: true});
    fs.writeFileSync(RESULTS_PATH, JSON.stringify(results, null, 2));
    console.log('[plugin-e2e] OK');
    console.log(JSON.stringify({
      boot: results.checks.boot,
      wordCount: {ok: wordCount.ok, nodeText: wordCount.nodeText, deniedCode: wordCount.deniedCode},
      kvReload: results.kvPersistenceReload.afterReload,
      signedIndex: {status: signedFlow.status, install: signedFlow.install, command: signedFlow.command, slotText: signedFlow.slotText},
      pluginCenter: center,
      urlFilter,
      p5cUrlFilter,
      p5dUrlFilter,
      p5eUrlFilter,
      pluginsOff,
      screenshots: results.screenshots,
      consoleErrorCount: allConsoleErrors.length,
      results: 'docs/plugin-p4b-e2e-results.json'
    }, null, 2));
  } finally {
    try {
      await browser.close();
    } catch {}
    server.close();
  }
}

main().catch((error) => {
  console.error('[plugin-e2e] FAILED:', error);
  process.exit(1);
});
