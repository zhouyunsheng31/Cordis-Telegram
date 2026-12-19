#!/usr/bin/env node
/*
 * P5.5 runtime performance benchmark against the production dist build.
 *
 * Serves dist/ locally, launches headless Chromium (playwright-core) and
 * measures cold-cache page loads for:
 *   - ?plugins=all           (all 300 built-in plugins)
 *   - ?plugins=0             (vanilla path, kernel chunk not loaded)
 *   - ?plugins=-...          (representative subset disabled)
 *
 * Metrics: navigation/FCP/LCP, transferred & decoded bytes, JS heap, DOM
 * nodes, long tasks (count + total ms), plugin/slot counts, host-ready time.
 * Writes docs/plugin-p5-perf-runtime.json.
 *
 * Usage: node scripts/plugin-perf-bench.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.resolve(process.env.E2E_DIST_DIR || path.join(ROOT, 'dist'));
const OUT = path.join(ROOT, 'docs/plugin-p5-perf-runtime.json');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.txt': 'text/plain; charset=utf-8', '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream', '.bin': 'application/octet-stream'
};

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      try {
        const url = new URL(req.url, 'http://127.0.0.1');
        let pathname = decodeURIComponent(url.pathname);
        if(pathname === '/') pathname = '/index.html';
        const filePath = path.join(DIST, pathname);
        if(!filePath.startsWith(DIST) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
          res.writeHead(404);
          res.end('not found');
          return;
        }
        const body = fs.readFileSync(filePath);
        res.writeHead(200, {'content-type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream', 'content-length': body.length});
        res.end(body);
      } catch(error) {
        res.writeHead(500);
        res.end(String(error));
      }
    });
    server.listen(0, '127.0.0.1', () => resolve({server, port: server.address().port}));
  });
}

async function loadPlaywrightCore() {
  for(const candidate of [process.env.PLAYWRIGHT_CORE_PATH, '/tmp/pwtest/node_modules/playwright-core/index.mjs', 'playwright-core'].filter(Boolean)) {
    try {
      const mod = await import(candidate);
      if(mod.chromium) return mod;
    } catch {}
  }
  throw new Error('playwright-core not found');
}

const SCENARIOS = [
  {id: 'all', label: '?plugins=all（300 插件全开）', query: '?plugins=all'},
  {id: 'off', label: '?plugins=0（原版路径，不加载内核）', query: '?plugins=0'},
  {id: 'subset', label: '?plugins=-6（禁用 6 个代表插件）', query: '?plugins=-ui.bubble.reply,-ui.popup.body.stars,-ui.mediaEditor.tab.crop,-renderer.quote,-ui.rtmp.action.copyUrl,-svc.telemetry'}
];
const RUNS = 3;

const initScript = () => {
  window.__perf = {lcp: 0, longTasks: 0, longTaskMs: 0, hostReadyMs: null};
  try {
    new PerformanceObserver((list) => {
      for(const entry of list.getEntries()) window.__perf.lcp = Math.max(window.__perf.lcp, entry.startTime);
    }).observe({type: 'largest-contentful-paint', buffered: true});
    new PerformanceObserver((list) => {
      for(const entry of list.getEntries()) {
        window.__perf.longTasks++;
        window.__perf.longTaskMs += entry.duration;
      }
    }).observe({type: 'longtask', buffered: true});
  } catch {}
  const started = performance.now();
  const timer = setInterval(() => {
    if(window.__twebPlugins) {
      window.__perf.hostReadyMs = performance.now();
      clearInterval(timer);
    } else if(performance.now() - started > 30000) {
      clearInterval(timer);
    }
  }, 5);
};

async function runScenario(browser, baseUrl, scenario) {
  const samples = [];
  for(let run = 0; run < RUNS; run++) {
    const context = await browser.newContext({viewport: {width: 1280, height: 900}});
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.addInitScript(initScript);
    const t0 = Date.now();
    await page.goto(baseUrl + '/' + scenario.query, {waitUntil: 'load', timeout: 60000});
    if(scenario.id !== 'off') {
      await page.waitForFunction(() => !!window.__twebPlugins, undefined, {timeout: 30000});
    }
    await page.waitForTimeout(1500);
    const metrics = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      const paints = performance.getEntriesByType('paint');
      const resources = performance.getEntriesByType('resource');
      let transferBytes = nav ? nav.transferSize : 0;
      let decodedBytes = nav ? nav.decodedBodySize : 0;
      for(const r of resources) {
        transferBytes += r.transferSize || 0;
        decodedBytes += r.decodedBodySize || 0;
      }
      const fcp = paints.find((p) => p.name === 'first-contentful-paint')?.startTime ?? 0;
      const api = window.__twebPlugins;
      return {
        domNodes: document.getElementsByTagName('*').length,
        fcpMs: fcp,
        lcpMs: window.__perf?.lcp || 0,
        longTasks: window.__perf?.longTasks || 0,
        longTaskMs: window.__perf?.longTaskMs || 0,
        transferKB: Math.round(transferBytes / 1024 * 10) / 10,
        decodedKB: Math.round(decodedBytes / 1024 * 10) / 10,
        jsHeapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1024 / 1024 * 100) / 100 : null,
        hostReadyMs: window.__perf?.hostReadyMs == null ? null : Math.round(window.__perf.hostReadyMs),
        loadEventMs: nav ? Math.round(nav.loadEventEnd) : null,
        domContentLoadedMs: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
        pluginCount: api ? api.list().filter((p) => p.state === 'active').length : 0,
        slotCount: api ? api.slots().length : 0,
        hasKernel: !!api,
        title: document.title
      };
    });
    samples.push({...metrics, wallMs: Date.now() - t0, pageErrors});
    await context.close();
  }
  const median = (key) => {
    const values = samples.map((s) => s[key]).filter((v) => typeof v === 'number').sort((a, b) => a - b);
    if(!values.length) return null;
    return values[Math.floor(values.length / 2)];
  };
  const keys = ['fcpMs', 'lcpMs', 'transferKB', 'decodedKB', 'jsHeapMB', 'domNodes', 'longTasks', 'longTaskMs', 'pluginCount', 'slotCount', 'hostReadyMs', 'loadEventMs', 'domContentLoadedMs', 'wallMs'];
  const medians = Object.fromEntries(keys.map((key) => [key, median(key)]));
  return {id: scenario.id, label: scenario.label, query: scenario.query, runs: samples, medians};
}

async function main() {
  if(!fs.existsSync(path.join(DIST, 'index.html'))) throw new Error('dist not built');
  const playwright = await loadPlaywrightCore();
  const chromiumPath = [process.env.CHROMIUM_PATH, '/root/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome'].filter(Boolean).find((p) => fs.existsSync(p));
  const browser = await playwright.chromium.launch({
    headless: true,
    executablePath: chromiumPath,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--enable-precise-memory-info']
  });
  const {server, port} = await startServer();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const results = [];
    for(const scenario of SCENARIOS) {
      const result = await runScenario(browser, baseUrl, scenario);
      results.push(result);
      console.log(scenario.label, JSON.stringify(result.medians));
    }
    const out = {at: new Date().toISOString(), chromium: chromiumPath, distDir: DIST, runsPerScenario: RUNS, scenarios: results};
    fs.writeFileSync(OUT, JSON.stringify(out, null, 2));
    console.log('written', path.relative(ROOT, OUT));
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
