// Real Chromium regression for the HTML sandbox, without Telegram/adapter I/O.
// Run with installed dependencies and Chromium: node scripts/plugin-intelligentui-color-fix-check.mjs
// CHROME, COLOR_CHECK_PORT, Q1_SAMPLE and COLOR_CHECK_OUT may be overridden.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir, readFile, unlink, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from '@playwright/test';

const root = fileURLToPath(new URL('../', import.meta.url));
const port = Number(process.env.COLOR_CHECK_PORT || 5297);
const origin = `http://127.0.0.1:${port}`;
const harnessName = `iui-color-check-${process.pid}.html`;
const harnessUrl = `${origin}/${harnessName}`;
const harnessFile = resolve(root, harnessName);
const out = resolve(process.env.COLOR_CHECK_OUT || resolve(root, '../intelligentui-blindtest/out'));
const q1Path = resolve(process.env.Q1_SAMPLE || resolve(root, '../intelligentui-blindtest/inbox/blind-q1.txt'));
const q1Bytes = await readFile(q1Path);
const q1 = q1Bytes.toString('utf8');
const q1Hash = createHash('sha256').update(q1Bytes).digest('hex');
assert.equal(q1Hash, '1b5f60eda3c05ba9f32f72d19f495e3529758b4b83c77411dc0906f6e8f0debb', 'use unchanged q1 sample');
const trig = await readFile(resolve(root, 'docs/plugin-intelligentui-m1h-trig-example.json'), 'utf8');
const trigId = JSON.parse(trig).blocks.find(block => block.kind === 'html').id;
const bot = 9089737807;
const black = 'rgb(0, 0, 0)';
const white = 'rgb(255, 255, 255)';
const dark = 'rgb(17, 17, 17)';
const teal = 'rgb(9, 63, 74)';
const transparent = 'rgba(0, 0, 0, 0)';
const gradient = 'linear-gradient(rgb(9, 63, 74), rgb(4, 22, 41))';
const cases = {
  'white-no-bg': ['body{color:#fff}', dark, dark],
  'both-colored': ['html,body{background:#093f4a;color:white}', teal, teal],
  'body-colored': ['body{background:#093f4a;color:white}', transparent, teal],
  'html-colored': ['html{background:#093f4a;color:white}', teal, transparent],
  'body-gradient': ['body{background:linear-gradient(#093f4a,#041629);color:white}', transparent, transparent, 'body'],
  'html-gradient': ['html{background:linear-gradient(#093f4a,#041629);color:white}', transparent, transparent, 'html'],
  'body-translucent': ['body{background:rgba(9,63,74,.03);color:white}', transparent, 'rgba(9, 63, 74, 0.03)'],
  'body-modern-color': ['body{background:oklch(.4 .1 200);color:white}', transparent, 'oklch(0.4 0.1 200)'],
  'body-modern-transparent': ['body{background:oklch(.4 .1 200 / 0);color:white}', dark, dark]
};
const samples = JSON.stringify({version: '1.0', id: 'color-check', revision: 1,
  blocks: Object.entries(cases).map(([id, [css]]) => ({id, kind: 'html', height: 80, title: id,
    html: `<!doctype html><html><head><style>${css}</style></head><body>${id}</body></html>`}))});

// A synthetic host only; plugin and message rendering modules come from Vite.
// The temporary HTML file is removed in finally.
const harness = `<!doctype html><html><head><meta charset="utf-8"><link rel="icon" href="data:,"><style>
html,body{margin:0;padding:6px}#mount{max-width:760px}
</style></head><body><div id="mount"></div><script type="module">
import {TwebPluginHost} from '/src/plugin/host.ts';
import {BUILTIN_PLUGINS} from '/src/plugin/plugins/index.ts';
import {setActivePluginHost} from '/src/plugin/runtime.ts';

const dark = new URL(location.href).searchParams.get('theme') === 'dark';
document.body.style.backgroundColor = dark ? '#0b1220' : '#ffffff';
const scope = {myId: 100000001, getMyId(){return this.myId}, managers: {}, addEventListener(){}, removeEventListener(){}};
const host = new TwebPluginHost({silent:true,getRootScope:()=>scope});
for(const plugin of BUILTIN_PLUGINS) host.registerPlugin(plugin);
await host.boot();
setActivePluginHost(host);
const {createSolidMessageText} = await import('/src/components/chat/bubbleParts/solidMessageText/index.tsx');
const mount = document.getElementById('mount');
let controller;
window.colorCheckMount = (text, message) => {
  controller?.dispose();
  mount.replaceChildren();
  controller = createSolidMessageText(mount, {
    sourceRevision:1, phase:'final', source:{_:'textWithEntities',text,entities:[]}
  }, {message:()=>message});
  return host.list().filter(plugin => plugin.state === 'active').length;
};
</script></body></html>`;

function luminance(rgb) {
  const match = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(rgb);
  assert.ok(match, `expected opaque sRGB, got ${rgb}`);
  const [r, g, b] = match.slice(1).map(x => Number(x) / 255)
    .map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(fg, bg) {
  const [a, b] = [luminance(fg), luminance(bg)].sort((x, y) => y - x);
  return Number(((a + 0.05) / (b + 0.05)).toFixed(2));
}

async function readFrame(page, id, {text = ['body'], geometry = []} = {}) {
  const iframe = page.locator(`[data-block-id="${id}"] iframe`);
  await iframe.waitFor();
  assert.equal(await iframe.getAttribute('sandbox'), 'allow-scripts');
  const frame = await (await iframe.elementHandle()).contentFrame();
  await frame.waitForFunction(() => location.href === 'about:srcdoc' && document.readyState === 'complete');
  return frame.evaluate(({text, geometry}) => {
    function colors(el) {
      const s = getComputedStyle(el);
      return {backgroundColor: s.backgroundColor, backgroundImage: s.backgroundImage, color: s.color};
    }
    const items = text.flatMap(s => [...document.querySelectorAll(s)].map((el, index) => {
      // Ancestor background lookup for these fixtures. Each actual backdrop is opaque.
      let backdrop = el;
      while(backdrop && colors(backdrop).backgroundColor === 'rgba(0, 0, 0, 0)') backdrop = backdrop.parentElement;
      const r = el.getBoundingClientRect();
      return {selector: s, index, ...colors(el), effectiveBg: backdrop ? colors(backdrop).backgroundColor : null,
        fits: r.width > 0 && r.height > 0 && r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5 &&
          el.scrollWidth <= el.clientWidth + 1};
    }));
    const shapes = Object.fromEntries(geometry.map(id => {
      const el = document.getElementById(id);
      const b = el.getBBox(), r = el.getBoundingClientRect(), s = getComputedStyle(el);
      return [id, {bbox: [b.width, b.height], rect: [r.width, r.height],
        visible: s.display !== 'none' && s.visibility === 'visible' && Number(s.opacity) > 0}];
    }));
    return {html: colors(document.documentElement), body: colors(document.body), scheme: getComputedStyle(document.documentElement).colorScheme,
      innerWidth, innerHeight, scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight,
      items, shapes};
  }, {text, geometry});
}

await mkdir(out, {recursive: true});
await writeFile(harnessFile, harness, {flag: 'wx'});
const evidencePath = resolve(root, 'docs/plugin-intelligentui-color-fix-evidence.json');
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--config', 'vite.e2e.config.ts', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
  cwd: root, env: {...process.env, TWEB_PREVIEW: '1', TWEB_E2E: '1', NODE_OPTIONS: '--max-old-space-size=1536'},
  stdio: ['ignore', 'pipe', 'pipe']
});
let serverLog = '';
for(const stream of [server.stdout, server.stderr]) stream.on('data', chunk => {serverLog = (serverLog + chunk).slice(-8000);});
let browser;
const evidence = {at: new Date().toISOString(), script: 'scripts/plugin-intelligentui-color-fix-check.mjs',
  engine: 'Chromium', harness: 'TwebPluginHost → createSolidMessageText → a2ui → envelopeView → HtmlBlockView',
  sample: {sha256: q1Hash, bytes: q1Bytes.length, chars: q1.length}, runs: {}};
try {
  // Wait for this child to bind, never borrow another run's dev server.
  for(let i = 0; !serverLog.includes(`127.0.0.1:${port}/`); i++) {
    assert.ok(i < 240 && server.exitCode === null, `Vite did not start:\n${serverLog}`);
    await sleep(250);
  }
  browser = await chromium.launch({executablePath: process.env.CHROME, headless: true,
    args: ['--no-sandbox', '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
  evidence.browserVersion = browser.version();
  for(const width of [360, 720]) for(const theme of ['dark', 'light']) {
    const key = `${width}-${theme}`;
    const run = evidence.runs[key] = {consoleErrors: [], pageErrors: [], externalRequests: [], host: null};
    // Keep the browser light. Only the host background can trigger dark mode.
    const context = await browser.newContext({viewport: {width, height: 1000}, colorScheme: 'light'});
    await context.route('**/*', route => {
      const url = route.request().url();
      if(new URL(url).origin === origin) return route.continue();
      run.externalRequests.push(url);
      return route.abort();
    });
    await context.routeWebSocket(/.*/, ws => {
      if(new URL(ws.url()).host === `127.0.0.1:${port}`) ws.connectToServer();
      else {run.externalRequests.push(ws.url()); ws.close();}
    });
    try {
      const page = await context.newPage();
      page.on('console', msg => {if(msg.type() === 'error') run.consoleErrors.push(msg.text());});
      page.on('pageerror', error => run.pageErrors.push(error.message));
      await page.goto(`${harnessUrl}?theme=${theme}&noServiceWorker=1`);
      await page.waitForFunction(() => typeof window.colorCheckMount === 'function', null, {timeout: 60_000});
      run.host = await page.evaluate(() => ({bg: getComputedStyle(document.body).backgroundColor,
        meta: !!document.querySelector('meta[name="color-scheme"]'), night: document.documentElement.classList.contains('night')}));
      assert.deepEqual(run.host, {bg: theme === 'dark' ? 'rgb(11, 18, 32)' : white, meta: false, night: false});
      const mount = async(text, mid, frameCount) => {
        const active = await page.evaluate(({text, message}) => window.colorCheckMount(text, message),
          {text, message: {peerId: bot, fromId: bot, mid}});
        assert.equal(active, 300);
        await page.locator(`iframe.iui-html-frame >> nth=${frameCount - 1}`).waitFor();
        assert.equal(await page.locator('iframe.iui-html-frame').count(), frameCount);
        run.activePlugins = active;
      };
      if(width === 360) {
        await mount(samples, 9000, Object.keys(cases).length);
        run.samples = {};
        for(const [id, [, htmlBg, bodyBg, imageOn]] of Object.entries(cases)) {
          const d = await readFrame(page, id);
          run.samples[id] = {html: d.html, body: d.body, scheme: d.scheme};
          assert.equal(d.html.backgroundColor, htmlBg, `${key}/${id} html background`);
          assert.equal(d.body.backgroundColor, bodyBg, `${key}/${id} body background`);
          for(const el of ['html', 'body']) assert.equal(d[el].backgroundImage, el === imageOn ? gradient : 'none', `${key}/${id} ${el} image`);
          assert.equal(d.body.color, white, `${key}/${id} model text color`);
          assert.equal(d.scheme, 'normal');
          if(id === 'white-no-bg') {
            run.samples[id].contrast = contrast(d.body.color, d.body.backgroundColor);
            assert.ok(run.samples[id].contrast >= 4.5);
          }
        }
        await page.screenshot({path: resolve(out, `colors-fix-${key}-samples.png`), fullPage: true});
      }
      await mount(q1, 9001, 1);
      assert.deepEqual(await page.locator('[data-block-id][data-block-kind]').evaluateAll(els => els.map(e => [e.dataset.blockId, e.dataset.blockKind])),
        [['m', 'markdown'], ['h', 'html']]);
      const q = run.q1 = await readFrame(page, 'h', {text: ['body', 'h3', '.c', '.c .v', '#nt', 'button'], geometry: ['s', 'a', 'g', 'hx', 'hy', 'pg']});
      assert.equal(q.html.backgroundColor, white);
      assert.equal(q.body.backgroundColor, white);
      assert.equal(q.scheme, 'normal');
      assert.ok(q.scrollWidth <= q.innerWidth && q.scrollHeight <= q.innerHeight);
      assert.equal(q.items.length, 16);
      for(const item of q.items) {
        const label = `${key}/q1 ${item.selector}[${item.index}]`;
        assert.ok(item.fits, `${label} clipped`);
        item.contrast = contrast(item.color, item.effectiveBg);
        assert.ok(item.contrast >= 4.5, `${label} contrast ${item.contrast}`);
        if(['body', 'h3', '.c', '#nt'].includes(item.selector)) assert.equal(item.color, black, `${label} default text`);
        if(item.selector === '.c') assert.equal(item.backgroundColor, 'rgb(238, 238, 238)');
      }
      for(const [id, shape] of Object.entries(q.shapes)) {
        assert.ok(shape.visible && Math.max(...shape.bbox) > 0 && Math.max(...shape.rect) > 0, `${key}/q1 ${id}`);
      }
      await page.screenshot({path: resolve(out, `colors-fix-${key}-q1.png`), fullPage: true});
      await mount(trig, 9002, 1);
      const t = run.trig = await readFrame(page, trigId, {text: ['body', '#send'], geometry: ['p', 'ra', 'si', 'co', 'ta']});
      assert.equal(t.scheme, theme);
      assert.ok(theme === 'dark' ? luminance(t.body.backgroundColor) < 0.05 : luminance(t.body.backgroundColor) > 0.8);
      assert.ok(theme === 'dark' ? luminance(t.body.color) > 0.8 : luminance(t.body.color) < 0.05);
      t.contrast = contrast(t.body.color, t.body.backgroundColor);
      assert.ok(t.contrast >= 4.5);
      assert.ok(contrast(t.items[1].color, t.items[1].effectiveBg) >= 4.5);
      assert.ok(t.scrollWidth <= t.innerWidth);
      for(const [id, shape] of Object.entries(t.shapes)) {
        assert.ok(shape.visible && shape.bbox.every(n => n > 0) && shape.rect.every(n => n > 0), `${key}/trig ${id}`);
      }
      await page.screenshot({path: resolve(out, `colors-fix-${key}-trig.png`), fullPage: true});
      assert.deepEqual(run.consoleErrors, []);
      assert.deepEqual(run.pageErrors, []);
      assert.deepEqual(run.externalRequests, []);
    } finally {
      await context.close();
    }
  }
  assert.deepEqual(await readFile(q1Path), q1Bytes, 'q1 fixture unchanged after replay');
  evidence.ok = true;
  await mkdir(dirname(evidencePath), {recursive: true});
  await writeFile(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.log(`PASS: 2 theme matrices, 4 q1 and 4 trig runs. Evidence: ${evidencePath}; screenshots: ${out}`);
} catch(error) {
  console.error(error, JSON.stringify(evidence, null, 2));
  process.exitCode = 1;
} finally {
  await browser?.close();
  if(server.exitCode === null && server.signalCode === null) {
    const exited = new Promise(resolve => server.once('exit', resolve));
    server.kill('SIGTERM');
    await exited;
  }
  await unlink(harnessFile);
}
