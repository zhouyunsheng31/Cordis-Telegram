#!/usr/bin/env node
/*
 * P6-A file ownership / runtime entry inventory and gate.
 *
 * The manifest docs/plugin-p6-a-files.json is the source of truth: every git
 * managed file has exactly one owner, and every runtime entry (worker, service
 * worker, worklet, inline startup input, virtual generator, settings output,
 * static script) is registered with its creation sites.
 *
 * Usage:
 *   node scripts/p6-ownership-scan.mjs --check [--strict] [--json]
 *   node scripts/p6-ownership-scan.mjs --init
 *   node scripts/p6-ownership-scan.mjs --enroll [--assign ops.json] [--owner <id> --batch <B>]
 *   node scripts/p6-ownership-scan.mjs --self-test
 *
 * Exit codes: 0 ok, 1 violations / nothing enrolled, 2 usage or manifest error.
 */
import {existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, extname, join, posix, relative, resolve, sep} from 'node:path';
import {execFileSync, spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/+$/, '');
const MANIFEST_PATH = 'docs/plugin-p6-a-files.json';
const SCHEMA = 'p6-a-files/v1';
const BASELINE_COMMIT = '831bf7d451d11baac6194ca4e9dd87d9a89d13e0';
const BASELINE_PARENT = '015def6';
const BUDGET_NOTE = 'A baseline records the gap; B..F must bring the functional shell to <= 500 lines';

const P5_SHELL_FILES = [
  'src/index.ts',
  'src/plugin/boot.ts',
  'src/plugin/index.ts',
  'src/plugin/runtime.ts',
  'src/plugin/hostLike.ts'
];

const CATEGORIES = [
  'shell', 'kernel', 'plugin', 'provider', 'domain', 'worker', 'source', 'test', 'style',
  'asset', 'declaration', 'vendor', 'generated', 'public', 'gate', 'doc', 'tooling', 'config',
  'fixture'
];
const STATUSES = ['owned', 'shared', 'pending-migration', 'unassigned', 'retired'];
const CODEBOOK = {
  shell: {entry: 'entry', behavior: 'Startup shell file; explicit entry id on the record', verify: 'explicit'},
  kernel: {entry: 'not-entry', behavior: 'Kernel module; consumed by the plugin host/plugins via path join; individual behavior provisional', verify: 'provisional'},
  plugin: {entry: 'not-entry', behavior: 'Plugin module; its ledger row/group fixture owns the feature claim; no per-file e2e claim', verify: 'provisional'},
  provider: {entry: 'not-entry', behavior: 'Provider module; protocol/session behavior owned by the provider plugin row', verify: 'provisional'},
  domain: {entry: 'not-entry', behavior: 'Domain module; invariants owned by the domain plugin row', verify: 'provisional'},
  worker: {entry: 'registered', behavior: 'Worker entry file; creation sites and behavior in runtime.workers[id]', verify: 'runtime record'},
  source: {entry: 'not-entry', behavior: 'Legacy product source module; provisional owner feature; consumer crossref by path join to the P5/P6 ledger', verify: 'provisional (deferred individual check)'},
  test: {entry: 'not-entry', behavior: 'Test module; verifies the named area; not product runtime', verify: 'test runner'},
  style: {entry: 'not-entry', behavior: 'Stylesheet; owned by its feature; no independent runtime entry', verify: 'provisional'},
  asset: {entry: 'not-entry', behavior: 'Static asset; byte/provenance in summaries; no claim of exercised functionality', verify: 'provisional'},
  declaration: {entry: 'not-entry', behavior: 'Type declaration; erased at runtime', verify: 'tsc'},
  vendor: {entry: 'not-entry', behavior: 'Vendored third-party source; provenance summaries.vendor; no per-file claim', verify: 'provisional'},
  generated: {entry: 'generated', behavior: 'Build-generated file; generator recorded in generatedBy/generated[]', verify: 'generator'},
  public: {entry: 'not-entry', behavior: 'Public static file; provenance public/; loaded only when referenced; no e2e claim', verify: 'provisional'},
  gate: {entry: 'not-entry', behavior: 'Build/test gate script or configuration', verify: 'gate command'},
  doc: {entry: 'not-entry', behavior: 'Documentation; not runtime', verify: 'n/a'},
  tooling: {entry: 'not-entry', behavior: 'Repository tooling/configuration; not product runtime', verify: 'n/a'},
  config: {entry: 'not-entry', behavior: 'Configuration/data file; consumed by build or runtime as named', verify: 'provisional'},
  fixture: {entry: 'not-entry', behavior: 'Test fixture; not product runtime', verify: 'test runner'}
};


const BATCHES = ['A', 'B', 'C', 'D', 'E', 'F'];
const OWNER_RE = /^(shell|(?:kernel|plugin|provider|domain|asset|third-party|generated|gate|test|doc|tooling|public|legacy|config):[A-Za-z0-9][A-Za-z0-9._-]*(?::[A-Za-z0-9][A-Za-z0-9._-]*)*)$/;

const posixRel = (path) => relative(ROOT, path).split(sep).join('/');
const lineCount = (text) => text ? text.split('\n').length - (text.endsWith('\n') ? 1 : 0) : 0;
const readText = (root, path) => {
  try { return readFileSync(join(root, path), 'utf8'); } catch { return ''; }
};
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

// ---------------------------------------------------------------- owner registry

const ownerRegistry = new Map();

function defineOwner(id, kind, label, batch, extra = {}) {
  if(ownerRegistry.has(id)) {
    const previous = ownerRegistry.get(id);
    ownerRegistry.set(id, {...previous, ...extra, kind, label, batch: batch ?? previous.batch});
  } else {
    ownerRegistry.set(id, {kind, label, batch: batch ?? null, ...extra});
  }
}

function legacyOwner(feature, label, batch) {
  const id = `legacy:${feature}`;
  defineOwner(id, 'legacy', label, batch, {provisional: true});
  return id;
}

function pluginOwner(name, label, batch = 'E', person) {
  const id = `plugin:${name}`;
  defineOwner(id, 'plugin', label, batch, person ? {person} : {});
  return id;
}

function kernelOwner(name, label, batch = 'B') {
  const id = `kernel:${name}`;
  defineOwner(id, 'kernel', label, batch);
  return id;
}

defineOwner('shell', 'shell', 'P6 startup shell (entry, boot, runtime facade)', 'B');
defineOwner('gate:p6-a', 'gate', 'P6-A inventory / shell gate files', 'A');
defineOwner('gate:scripts', 'gate', 'Repository scripts and build gates', 'A');
defineOwner('gate:ci', 'gate', 'GitHub Actions CI', 'A');
defineOwner('gate:build', 'gate', 'Root build configuration and lockfiles', 'A');
defineOwner('gate:test', 'gate', 'Test configuration', 'A');
defineOwner('test:unit', 'test', 'Vitest unit/integration tests', 'A');
defineOwner('test:e2e', 'test', 'Playwright end-to-end tests', 'A');
defineOwner('test:fixtures', 'test', 'Test fixtures', 'A');
defineOwner('doc:repo', 'doc', 'Repository documentation', 'A');
defineOwner('doc:legal', 'doc', 'Licences', 'A');
defineOwner('doc:examples', 'doc', 'Examples', 'A');
defineOwner('tooling:agents', 'tooling', 'Agent instructions and editor settings', 'A');
defineOwner('tooling:docker', 'tooling', 'Docker / deployment tooling', 'A');
defineOwner('tooling:patches', 'tooling', 'Dependency patches', 'A');
defineOwner('tooling:snapshot-server', 'tooling', 'Snapshot server', 'A');
defineOwner('tooling:oss', 'tooling', 'OSS scanner configuration', 'A');
defineOwner('tooling:misc', 'tooling', 'Miscellaneous root tooling', 'A');
defineOwner('config:root', 'config', 'Root repository configuration', 'A');
defineOwner('config:version', 'config', 'Public version and web manifests', 'F');
defineOwner('third-party:vendor', 'third-party', 'Vendored third-party source (src/vendor)', 'F');
defineOwner('third-party:pdfjs', 'third-party', 'PDF.js licences', 'F');
defineOwner('generated:scss-types', 'generated', 'Generated SCSS module declarations', 'A');
defineOwner('generated:settings-search', 'generated', 'Generated settings search index', 'E');
defineOwner('asset:repo-icons', 'asset', 'Repository icons (assets/icons)', 'F');
defineOwner('asset:public-assets', 'asset', 'Public static assets (public/assets)', 'F');
defineOwner('asset:public-worker', 'asset', 'Public worker scripts referenced by source', 'D');
defineOwner('asset:pdfjs-cmaps', 'asset', 'PDF.js cmaps', 'F');
defineOwner('asset:fonts', 'asset', 'Fonts', 'F');
defineOwner('asset:images', 'asset', 'Images', 'F');
defineOwner('asset:sounds', 'asset', 'Sounds', 'F');
defineOwner('asset:wasm', 'asset', 'WASM binaries', 'F');
defineOwner('asset:data', 'asset', 'Static data files', 'F');
defineOwner('asset:html', 'asset', 'Static HTML pages', 'F');
defineOwner('asset:mesh', 'asset', '3D meshes', 'F');
defineOwner('asset:weights', 'asset', 'Model weights', 'F');
defineOwner('public:legacy-build', 'public', 'Old build copies in public/ (retire after deploy check)', 'F');
defineOwner('public:changelogs', 'public', 'Published changelogs', 'F');
defineOwner('public:assets', 'public', 'Public assets tree', 'F');

// ---------------------------------------------------------------- classification

const WORKER_FILE_RE = /(?:^|\/)[^/]+\.(?:worker|worklet)\.(?:ts|tsx|js)$|(?:^|\/)index\.service\.ts$|^sw\.ts$/;

const SHARED_FILES = {
  'src/plugin/events.ts': {
    owner: kernelOwner('contracts', 'Plugin event/contract types'),
    behavior: '插件事件与契约类型；a2ui 在 M1-H 增加 Intelligent UI 动作事件',
    contributions: [{
      owner: 'plugin:a2ui', person: '妍', batch: 'E', range: '015def6..831bf7d', commit: '4d13495',
      additions: 21, deletions: 0,
      behavior: 'IntelligentUIActionPayload + tweb/intelligent-ui-action、session/intelligent-ui-action 两个事件声明',
      verify: ['src/tests/pluginIntelligentUIM1H.test.tsx']
    }]
  },
  'src/plugin/types.ts': {
    owner: kernelOwner('contracts', 'Plugin contract types'),
    behavior: '插件公共类型；a2ui 在 M1-H 扩展 MessageRenderContext 的发送者/转发字段',
    contributions: [{
      owner: 'plugin:a2ui', person: '妍', batch: 'E', range: '015def6..831bf7d', commit: '4d13495',
      additions: 10, deletions: 0,
      behavior: 'MessageRenderContext 增加 fromMe/forwarded/fromId/fwdFromId/viaBotId',
      verify: ['src/tests/pluginIntelligentUIM1H.test.tsx']
    }]
  },
  'src/plugin/tweb/messagePartSlots.ts': {
    owner: pluginOwner('tweb', 'tweb message render host', 'E'),
    behavior: 'P5 消息渲染上下文构建；a2ui 在 M1-H 增加 isOut/fromMe/forwarded/fromId/fwdFromId/viaBotId 派生',
    contributions: [{
      owner: 'plugin:a2ui', person: '妍', batch: 'E', range: '015def6..831bf7d', commit: '4d13495',
      additions: 22, deletions: 0,
      behavior: 'buildMessageRenderContext 派生发送方向、转发来源、fromId、viaBotId',
      verify: ['src/tests/pluginIntelligentUIM1H.test.tsx']
    }]
  }
};

function categoryOf(path) {
  if(/\.(scss|css)$/.test(path)) return 'style';
  if(/\.d\.ts$/.test(path)) return 'declaration';
  if(/\.(png|jpe?g|webp|gif|svg|ico|woff2?|ttf|otf|pfb|mp3|ogg|wav|wasm|bcmap|mesh|bin)$/.test(path)) return 'asset';
  if(path.startsWith('src/vendor/')) return 'vendor';
  if(path.startsWith('public/')) return 'public';
  return 'source';
}

function workerFileOwner(entry) {
  if(!entry) return null;
  if(entry === 'sw.ts') return classifyPath('src/lib/serviceWorker/index.service.ts').owner;
  if(entry.startsWith('src/plugin/')) return classifyPath(entry).owner;
  if(entry.startsWith('src/vendor/')) return 'third-party:vendor';
  if(entry.startsWith('e2e/') || entry.startsWith('src/tests/')) return 'test:fixtures';
  if(entry.startsWith('src/')) {
    const parts = entry.split('/');
    const sub = parts[2] && !/\.[a-z0-9]+$/i.test(parts[2]) ? parts[2] : undefined;
    if(parts[1] === 'lib') {
      const feature = sub ? `lib-${sub}` : 'lib';
      return legacyOwner(feature, `Legacy lib ${sub || ''}`.trim(), 'D');
    }
    if(parts[1] === 'components') {
      const feature = sub ? `components-${sub}` : 'components';
      return legacyOwner(feature, `Legacy components ${sub || ''}`.trim(), 'E');
    }
    if(!sub) return legacyOwner('src-root', 'Legacy src root files', 'D');
    return legacyOwner(`${parts[1]}-${sub}`, `Legacy ${parts.slice(0, 3).join('/')}`, 'D');
  }
  return null;
}

function classifyPath(path) {
  const base = {path};
  const take = (category, owner, batch, status, extra = {}) => ({...base, category, owner, batch, status, ...extra});

  if(SHARED_FILES[path]) {
    const shared = SHARED_FILES[path];
    return take('kernel', shared.owner, shared.batch || 'B', 'shared', {behavior: shared.behavior, contributions: shared.contributions});
  }

  if(path === 'src/plugin/tweb/PluginMessageMount.tsx') {
    return take('plugin', pluginOwner('a2ui', 'Intelligent UI (A2UI)', 'E', '妍'), 'E', 'owned', {
      behavior: 'Intelligent UI 消息挂载的唯一实现：渲染器链 -> Solid 文本桥；P5 消费者经 plugin:tweb 注册表使用，不复制第二套挂载',
      verify: ['src/tests/pluginIntelligentUIM0.test.tsx', 'src/tests/pluginP5bRenderers.test.ts', 'src/tests/pluginKernel.test.tsx']
    });
  }

  // Intelligent UI owns its CI tests, check scripts and evidence docs, even
  // though they live in the generic tests/scripts/docs trees.
  if(path.startsWith('src/tests/pluginIntelligentUI')) {
    return take('test', pluginOwner('a2ui', 'Intelligent UI (A2UI)', 'E', '妍'), 'E', 'owned', {verify: [`vitest run ${path}`]});
  }
  if(path.startsWith('scripts/plugin-intelligentui-')) {
    return take('test', pluginOwner('a2ui', 'Intelligent UI (A2UI)', 'E', '妍'), 'E', 'owned', {verify: [`node ${path}`]});
  }
  if(path.startsWith('docs/plugin-intelligentui-')) {
    return take('doc', pluginOwner('a2ui', 'Intelligent UI (A2UI)', 'E', '妍'), 'E', 'owned');
  }

  if(P5_SHELL_FILES.includes(path)) {
    return take('shell', 'shell', 'B', 'owned', {
      entry: {kind: 'shell', id: path === 'src/index.ts' ? 'entry' : path.includes('boot') ? 'boot' : path.includes('runtime') ? 'runtime-facade' : 'kernel-shim'},
      behavior: 'P5 最小启动壳文件（保留在 P5 五文件历史计数中）',
      verify: ['scripts/p6-shell-scan.mjs']
    });
  }

  if(path === 'index.html') {
    return take('shell', 'shell', 'B', 'owned', {
      entry: {kind: 'inline', id: 'index-html'},
      behavior: 'HTML 入口：内联启动脚本 + 模块入口；字节单列，不计入手写壳行',
      verify: ['scripts/p6-shell-scan.mjs']
    });
  }

  // plugin tree
  if(path.startsWith('src/plugin/')) {
    const rest = path.slice('src/plugin/'.length).split('/');
    const [first, second] = rest;
    if(first === 'plugins') {
      if(second === 'a2ui') return take('plugin', pluginOwner('a2ui', 'Intelligent UI (A2UI)', 'E', '妍'), 'E', 'owned');
      if(second === 'renderers') return take('plugin', pluginOwner('renderers', 'Message renderers', 'E'), 'E', 'owned');
      if(second === 'ui') return take('plugin', pluginOwner('ui-contributions', 'Declarative UI contributions', 'E'), 'E', 'owned');
      if(second === 'services') return take('plugin', pluginOwner('service-contributions', 'Service contributions', 'D'), 'D', 'owned');
      if(second === 'domains') return take('plugin', pluginOwner('domain-contributions', 'Domain contributions', 'D'), 'D', 'owned');
      if(second && second !== 'index.ts') return take('plugin', pluginOwner(second, `Plugin ${second}`, 'E'), 'E', 'owned');
      return take('kernel', kernelOwner('catalog', 'Builtin plugin catalogue'), 'B', 'owned');
    }
    if(first === 'domains') {
      const name = second && second !== 'index.ts' ? second.replace(/\.ts$/, '') : 'index';
      return take('domain', `domain:${name}`, 'D', 'pending-migration');
    }
    if(first === 'providers') {
      const name = second || 'provider';
      return take('provider', `provider:${name}`, 'C', 'pending-migration');
    }
    if(first === 'services') return take('kernel', kernelOwner('services', 'Kernel services'), 'D', 'owned');
    if(first === 'runtime') return take('kernel', kernelOwner('runtime', 'Kernel runtime'), 'B', 'owned');
    if(first === 'ui') return take('kernel', kernelOwner('ui', 'Kernel UI slots'), 'E', 'owned');
    if(first === 'sdk') return take('kernel', kernelOwner('sdk', 'Plugin SDK'), 'D', 'owned');
    if(first === 'ecosystem') return take('kernel', kernelOwner('ecosystem', 'Plugin ecosystem'), 'D', 'owned');
    if(first === 'contracts') return take('kernel', kernelOwner('contracts', 'Versioned contracts'), 'C', 'owned');
    if(first === 'tweb') return take('plugin', pluginOwner('tweb', 'tweb message render host', 'E'), 'E', 'owned');
    return take('kernel', kernelOwner('host', 'Plugin host core'), 'B', 'owned');
  }

  // vendor / declarations / generated
  if(path.startsWith('src/vendor/')) return take('vendor', 'third-party:vendor', 'F', 'pending-migration');
  if(/\.d\.ts$/.test(path)) return take('declaration', legacyOwner('declarations', 'Hand-written type declarations', 'D'), 'D', 'pending-migration');
  if(path === 'src/lib/settingsSearch/generated.ts') {
    return take('generated', 'generated:settings-search', 'E', 'owned', {
      entry: {kind: 'generated', id: 'settings-search'},
      generatedBy: 'scripts/settings-search-plugin.mjs -> src/scripts/generate_settings_search.js',
      behavior: '构建开始由 settings-search 插件重新生成的设置索引',
      verify: ['scripts/settings-search-plugin.mjs']
    });
  }

  // src areas (legacy until the 300 ledger / P6 extension assigns them)
  const srcMatch = /^src\/([^/]+)(?:\/([^/]+))?/.exec(path);
  if(srcMatch) {
    const area = srcMatch[1];
    const sub = srcMatch[2] && !/\.[a-z0-9]+$/i.test(srcMatch[2]) ? srcMatch[2] : undefined;
    if(area === 'tests') return take('test', 'test:unit', 'A', 'owned');
    if(area === 'scripts') return take('gate', 'gate:scripts', 'A', 'owned');
    if(area === 'scss') return take('style', legacyOwner('scss', 'Global SCSS', 'E'), 'E', 'pending-migration');
    if(area === 'mock') return take('fixture', 'test:fixtures', 'A', 'owned');
    if(area === 'assets') return take('asset', 'asset:repo-icons', 'F', 'owned');
    if(area === 'hooks') return take('source', legacyOwner('hooks', 'Hooks', 'D'), 'D', 'pending-migration');
    if(area === 'environment') return take('source', legacyOwner('environment', 'Environment detection', 'D'), 'D', 'pending-migration');
    if(area === 'config') return take('source', legacyOwner('config', 'App configuration', 'D'), 'D', 'pending-migration');
    if(area === 'stores') return take('source', legacyOwner('stores', 'Solid stores', 'D'), 'D', 'pending-migration');
    if(area === 'pages') return take('source', legacyOwner('pages', 'Pages and routing', 'E'), 'E', 'pending-migration');
    if(area === 'helpers') {
      const feature = sub ? `helpers-${sub}` : 'helpers';
      return take('source', legacyOwner(feature, `Helpers ${sub || ''}`.trim(), 'D'), 'D', 'pending-migration');
    }
    if(area === 'lib') {
      if(sub === 'appManagers') return take('source', legacyOwner('app-managers', 'Legacy app managers', 'D'), 'D', 'pending-migration');
      const feature = sub ? `lib-${sub}` : 'lib';
      return take('source', legacyOwner(feature, `Legacy lib ${sub || ''}`.trim(), 'D'), 'D', 'pending-migration');
    }
    if(area === 'components') {
      const feature = sub ? `components-${sub}` : 'components';
      return take('source', legacyOwner(feature, `Legacy components ${sub || ''}`.trim(), 'E'), 'E', 'pending-migration');
    }
    if(/\.[a-z0-9]+$/i.test(area)) return take('source', legacyOwner('src-root', 'Legacy src root files', 'D'), 'D', 'pending-migration');
    return take('source', legacyOwner('src-root', 'Legacy src root files', 'D'), 'D', 'pending-migration');
  }

  // public tree
  if(path.startsWith('public/')) {
    const rest = path.slice('public/'.length);
    const parts = rest.split('/');
    if(parts[0] === 'assets') return take('public', 'public:assets', 'F', 'pending-migration');
    if(parts[0] === 'changelogs') return take('public', 'public:changelogs', 'F', 'pending-migration');
    if(parts[0] === 'pdfjs-licenses') return take('public', 'third-party:pdfjs', 'F', 'pending-migration');
    if(parts[0] === 'version') return take('public', 'config:version', 'F', 'pending-migration');
    const ext = extname(rest).toLowerCase();
    if(/\.(js|map|css|mjs)$/.test(ext)) return take('public', 'public:legacy-build', 'F', 'pending-migration');
    if(ext === '.bcmap') return take('public', 'asset:pdfjs-cmaps', 'F', 'pending-migration');
    if(ext === '.wasm') return take('public', 'asset:wasm', 'F', 'pending-migration');
    if(/\.(woff2?|ttf|pfb)$/.test(ext)) return take('public', 'asset:fonts', 'F', 'pending-migration');
    if(/\.(png|svg|jpe?g|webp|gif|ico)$/.test(ext)) return take('public', 'asset:images', 'F', 'pending-migration');
    if(/\.(mp3|ogg|wav)$/.test(ext)) return take('public', 'asset:sounds', 'F', 'pending-migration');
    if(ext === '.json') return take('public', 'asset:data', 'F', 'pending-migration');
    if(ext === '.html') return take('public', 'asset:html', 'F', 'pending-migration');
    if(ext === '.mesh') return take('public', 'asset:mesh', 'F', 'pending-migration');
    if(ext === '.bin') return take('public', 'asset:weights', 'F', 'pending-migration');
    if(/worker.*\.min\.js$/.test(rest)) return take('public', 'asset:public-worker', 'D', 'pending-migration');
    if(/\.webmanifest$/.test(ext)) return take('public', 'config:version', 'F', 'pending-migration');
    if(ext === '.xml') return take('public', 'config:version', 'F', 'pending-migration');
    return take('public', 'public:assets', 'F', 'pending-migration');
  }

  if(/^(scripts|docs)\/plugin-p6-/.test(path) || /^scripts\/p6-/.test(path)) {
    return take(/^scripts\//.test(path) ? 'gate' : 'doc', 'gate:p6-a', 'A', 'owned');
  }
  if(path.startsWith('assets/')) return take('asset', 'asset:repo-icons', 'F', 'owned');
  if(path.startsWith('.github/')) return take('gate', 'gate:ci', 'A', 'owned');
  if(path.startsWith('scripts/')) return take('gate', 'gate:scripts', 'A', 'owned');
  if(path.startsWith('docs/')) return take('doc', 'doc:repo', 'A', 'owned');
  if(path.startsWith('e2e/')) return take('test', 'test:e2e', 'A', 'owned');
  if(path.startsWith('examples/')) return take('doc', 'doc:examples', 'A', 'owned');
  if(path.startsWith('snapshot-server/')) return take('tooling', 'tooling:snapshot-server', 'A', 'owned');
  if(path.startsWith('patches/')) return take('tooling', 'tooling:patches', 'A', 'owned');
  if(path.startsWith('.docker/') || path === 'docker-compose.yaml') return take('tooling', 'tooling:docker', 'A', 'owned');
  if(path.startsWith('.oss-scanner/')) return take('tooling', 'tooling:oss', 'A', 'owned');
  if(path.startsWith('.claude/') || path.startsWith('.agents/') || path.startsWith('.zed/') || path === '.cursorignore' || path === '.editorconfig' || path === '.oxlintrc.json') return take('tooling', 'tooling:agents', 'A', 'owned');
  if(/^(README|CHANGELOG|EMOJI|REVIEW|SECURITY|TELEGRAM_FEATURES|CODE_DUPLICATIONS|CLAUDE|AGENTS)/.test(path) || /\.md$/.test(path)) return take('doc', 'doc:repo', 'A', 'owned');
  if(path === 'LICENSE') return take('doc', 'doc:legal', 'A', 'owned');
  if(/^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|tsconfig\.json|babel\.config\.js|vite\..*\.ts|vite\.config\.ts|vite\.proxy\.js|playwright\..*\.ts|build\.js|keepAsset\.js|schema\.js|scss-types\.js|server\.js|watch-lang\.js|git-serve.*\.js|ssh\.example\.json|fff\.code-workspace)$/.test(path)) {
    return take('gate', 'gate:build', 'A', 'owned');
  }
  return take('tooling', 'tooling:misc', 'A', 'owned');
}

// ---------------------------------------------------------------- workers / runtime

const ALIASES = [
  ['@richTextProcessor/', 'src/lib/richTextProcessor/'],
  ['@appManagers/', 'src/lib/appManagers/'],
  ['@customEmoji/', 'src/lib/customEmoji/'],
  ['@components/', 'src/components/'],
  ['@environment/', 'src/environment/'],
  ['@helpers/', 'src/helpers/'],
  ['@stores/', 'src/stores/'],
  ['@config/', 'src/config/'],
  ['@vendor/', 'src/vendor/'],
  ['@hooks/', 'src/hooks/'],
  ['@lib/', 'src/lib/'],
  ['@/', 'src/']
];

function resolveSpecifier(spec, fromFile, exists = () => false) {
  let base;
  if(spec.startsWith('.')) {
    base = posix.normalize(posix.join(posix.dirname(fromFile), spec));
    if(base.startsWith('..')) return null;
  } else {
    const alias = ALIASES.find(([prefix]) => spec === prefix.slice(0, -1) || spec.startsWith(prefix));
    if(!alias) return null;
    base = alias[1] + (spec === alias[0].slice(0, -1) ? '' : spec.slice(alias[0].length));
  }
  const candidates = [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}.mjs`, `${base}/index.ts`, `${base}/index.tsx`];
  return candidates.find((candidate) => exists(candidate)) || null;
}

/** Blank comments but keep newlines, so line numbers stay exact. */
function stripComments(text) {
  let out = '';
  let state = 'code';
  for(let i = 0; i < text.length; i++) {
    const c = text[i];
    const n = text[i + 1];
    if(state === 'code') {
      if(c === '/' && n === '/') { state = 'line'; out += '  '; i++; continue; }
      if(c === '/' && n === '*') { state = 'block'; out += '  '; i++; continue; }
      if(c === '"' || c === "'" || c === '`') state = c;
      out += c;
      continue;
    }
    if(state === 'line') {
      if(c === '\n') { state = 'code'; out += c; } else out += ' ';
      continue;
    }
    if(state === 'block') {
      if(c === '*' && n === '/') { state = 'code'; out += '  '; i++; } else out += c === '\n' ? '\n' : ' ';
      continue;
    }
    if(c === '\\') { out += c + (n || ''); i++; continue; }
    if(c === state) state = 'code';
    out += c;
  }
  return out;
}

function discoverRuntime(files, readSource, exists) {
  const sites = [];
  for(const file of files) {
    if(!/\.(ts|tsx|js|mjs|cjs)$/.test(file) || file.endsWith('.d.ts')) continue;
    if(file.startsWith('src/tests/') || file.startsWith('e2e/') || file.startsWith('public/') || file.startsWith('dist/')) continue;
    const text = readSource(file);
    if(!text) continue;
    const lines = stripComments(text).split('\n');
    const fileUrlVars = new Map();
    for(let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const importMatch = line.match(/(?:from\s*|import\s*\(\s*)['"]([^'"]+\?(?:worker|worklet)(?:&url)?)['"]/);
      if(importMatch) {
        const spec = importMatch[1];
        const entry = resolveSpecifier(spec.replace(/\?.*$/, ''), file, exists);
        const form = spec.includes('?worklet') ? 'vite:?worklet&url' : spec.includes('&url') ? 'vite:?worker&url' : 'vite:?worker';
        sites.push({file, line: i + 1, form, entry, resource: null, arg: null});
        const varMatch = line.match(/(?:import\s+(\w+)\s+from|(?:const|let|var)\s+(\w+)\s*=\s*(?:await\s+)?import\()/);
        if(varMatch) fileUrlVars.set(varMatch[1] || varMatch[2], entry);
      }
      const makeUrl = line.match(/(?:const|let|var)\s+(\w+)\s*=\s*makeWorkerURL\((\w+)\)/);
      if(makeUrl && fileUrlVars.has(makeUrl[2])) fileUrlVars.set(makeUrl[1], fileUrlVars.get(makeUrl[2]));

      const newWorker = line.match(/\bnew\s+(SharedWorker|Worker)\s*\(/);
      if(newWorker) {
        const kind = newWorker[1];
        const windowText = lines.slice(i, i + 4).join('\n');
        const after = windowText.slice(windowText.indexOf(newWorker[0]) + newWorker[0].length);
        let entry = null;
        let resource = null;
        let arg = null;
        let form;
        const urlMatch = after.match(/new\s+URL\(\s*['"]([^'"]+)['"]/);
        const literalMatch = after.match(/^\s*['"]([^'"]+)['"]/);
        const identMatch = after.match(/^\s*([A-Za-z_$][\w$]*)/);
        if(urlMatch) {
          entry = resolveSpecifier(urlMatch[1], file, exists);
          form = `new ${kind}(new URL(...))`;
        } else if(literalMatch) {
          resource = literalMatch[1];
          form = `new ${kind}(literal)`;
        } else if(identMatch) {
          arg = identMatch[1];
          entry = fileUrlVars.get(arg) || null;
          form = entry ? `new ${kind}(imported url)` : `new ${kind}(dynamic)`;
        } else {
          form = `new ${kind}(dynamic)`;
        }
        sites.push({file, line: i + 1, form, entry, resource, arg});
      }

      if(/serviceWorker\.register\s*\(/.test(line)) {
        const after = lines.slice(i, i + 3).join('\n').split('serviceWorker.register(')[1] || '';
        const ident = after.match(/^\s*([A-Za-z_$][\w$]*)/);
        sites.push({file, line: i + 1, form: 'service-worker registration', entry: ident ? fileUrlVars.get(ident[1]) || null : null, resource: null, arg: ident ? ident[1] : null});
      }
    }
  }

  // worker implementation files without a creation site are still runtime entries
  for(const file of files) {
    if(!WORKER_FILE_RE.test(file)) continue;
    if(sites.some((site) => site.entry === file)) continue;
    sites.push({file, line: 1, form: 'worker entry file', entry: file, resource: null, arg: null, noSite: true});
  }

  return sites;
}

function describeWorker(entry, forms) {
  if(!entry) {
    if(forms.some((f) => f.includes('literal'))) return '以字面量 URL 启动的静态脚本 worker';
    return '以动态 URL（blob/变量）启动的 worker';
  }
  if(entry === 'sw.ts' || entry.endsWith('index.service.ts')) return 'Service Worker：离线缓存与 /stream /download /share /rtmp /hls 路径';
  if(entry.includes('mainWorker')) return 'MTProto/网络主 worker：入口启动时创建（noWorker / SW / PDF tab 除外）';
  if(entry.includes('widget-sandbox')) return 'widget-sandbox 宿主 worker（第三方沙箱运行时）';
  if(entry.includes('worklet')) return 'AudioWorklet 音频处理';
  if(entry.includes('dictation')) return '听写/ASR worker';
  if(entry.includes('crypto')) return '加密运算 worker';
  if(entry.includes('pdf')) return 'PDF 渲染 worker';
  return `worker：${entry}`;
}

function slugWorker(entry, resource, file) {
  if(entry) {
    if(entry === 'src/lib/mainWorker/index.worker.ts') return 'main-worker';
    if(entry === 'sw.ts' || entry === 'src/lib/serviceWorker/index.service.ts') return 'service-worker';
    if(entry === 'src/plugin/runtime/external/worker.ts') return 'external-plugin-worker';
    return entry
      .replace(/^src\//, '')
      .replace(/\.(worker|worklet|service)\.(ts|tsx|js)$/, '-$1')
      .replace(/\/(index)$/, '')
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .toLowerCase();
  }
  if(resource) return `${file.replace(/[^a-zA-Z0-9]+/g, '-')}-${resource.replace(/[^a-zA-Z0-9]+/g, '-')}`.toLowerCase();
  return `${file.replace(/[^a-zA-Z0-9]+/g, '-')}-dynamic`.toLowerCase();
}

function siteKind(site) {
  if(site.form === 'service-worker registration' || site.entry?.endsWith('sw.ts') || site.entry?.endsWith('index.service.ts')) return 'service-worker';
  if(site.entry?.endsWith('.worklet.ts')) return 'worklet';
  if(site.entry?.startsWith('src/vendor/')) return 'vendor-worker';
  if(site.resource) return 'static-public-worker';
  if(site.form.includes('SharedWorker')) return 'shared-worker';
  return 'worker';
}

function buildWorkers(sites) {
  const canonical = (entry) => entry === 'src/lib/serviceWorker/index.service.ts' ? 'sw.ts' : entry;
  const groups = new Map();
  for(const site of sites) {
    const entry = canonical(site.entry);
    const key = entry || (site.resource ? `resource:${site.resource}` : `${site.file}:${site.form}:${site.arg || ''}`);
    if(!groups.has(key)) groups.set(key, []);
    groups.get(key).push({...site, entry});
  }
  const workers = [];
  const used = new Set();
  for(const [key, group] of groups) {
    const entry = group.find((s) => s.entry)?.entry || null;
    const resource = group.find((s) => s.resource)?.resource || null;
    const forms = group.map((s) => s.form);
    const kind = forms.some((f) => f === 'service-worker registration') || entry === 'sw.ts' ? 'service-worker' :
      entry?.endsWith('.worklet.ts') ? 'worklet' :
      entry?.startsWith('src/vendor/') ? 'vendor-worker' :
      resource ? 'static-public-worker' :
      forms.some((f) => f.includes('SharedWorker')) ? 'shared-worker' : 'worker';
    const owner = entry ? workerFileOwner(entry) : resource ? 'asset:public-worker' : workerFileOwner(group[0].file);
    let id = slugWorker(entry, resource, group[0].file);
    if(used.has(id)) {
      let suffix = 2;
      while(used.has(`${id}-${suffix}`)) suffix++;
      id = `${id}-${suffix}`;
    }
    used.add(id);
    const status = owner?.startsWith('legacy:') ? 'pending-migration' : 'owned';
    const implementation = entry === 'sw.ts' ? ['src/lib/serviceWorker/index.service.ts'] : undefined;
    workers.push({
      id,
      kind,
      entry,
      ...(implementation ? {implementation} : {}),
      resource,
      owner: owner || legacyOwner('worker-unmapped', 'Unmapped worker runtime', 'D'),
      batch: ownerRegistry.get(owner)?.batch || (entry ? classifyPath(entry).batch : null) || classifyPath(group[0].file).batch || 'D',
      status,
      ...(entry || resource ? {} : {sourceModule: group[0].file}),
      sites: group.map(({file, line, form, arg, resource}) => ({file, line, form, ...(arg ? {arg} : {}), ...(resource ? {resource} : {})})),
      behavior: `${describeWorker(entry, forms)}；创建点 ${group.map((s) => `${s.file}:${s.line}`).join(', ')}${entry ? '' : '；动态地址，未声称可 e2e'}`,
      verify: ['node scripts/p6-ownership-scan.mjs --check --strict']
    });
  }
  return workers.sort((a, b) => a.id.localeCompare(b.id));
}

function inlineInputs() {
  return [
    {id: 'boot-theme-inline', path: 'src/helpers/bootTheme.inline.ts', generatedBy: 'scripts/inline-scripts-plugin.ts', owner: 'shell', batch: 'B'},
    {id: 'boot-snapshot-inline', path: 'src/lib/bootSnapshot/reader.inline.ts', generatedBy: 'scripts/inline-scripts-plugin.ts', owner: 'shell', batch: 'B'},
    {id: 'unsupported-browser-inline', path: 'index.html', generatedBy: 'index.html inline classic script', owner: 'shell', batch: 'B'}
  ];
}

function virtualGenerators() {
  return [
    {
      id: 'widget-sandbox-bundles',
      generator: 'scripts/widget-sandbox-plugin.mjs',
      inputs: ['src/vendor/widget-sandbox/scripts/sandbox-build.ts'],
      outputs: ['virtual:sandbox-bundle', 'virtual:renderer-bundle', 'virtual:frame-bundle'],
      owner: 'kernel:runtime',
      batch: 'D'
    },
    {
      id: 'inline-scripts',
      generator: 'scripts/inline-scripts-plugin.ts',
      inputs: ['src/helpers/bootTheme.inline.ts', 'src/lib/bootSnapshot/reader.inline.ts'],
      outputs: ['index.html inline script text'],
      owner: 'shell',
      batch: 'B'
    }
  ];
}

function settingsOutputs() {
  return [{
    id: 'settings-search',
    generator: 'scripts/settings-search-plugin.mjs',
    input: 'src/scripts/generate_settings_search.js',
    output: 'src/lib/settingsSearch/generated.ts',
    owner: 'generated:settings-search',
    batch: 'E'
  }];
}

function staticScripts() {
  return [{src: 'src/index.ts', form: 'module', owner: 'shell', batch: 'B'}];
}

// ---------------------------------------------------------------- manifest I/O

function emptyManifest() {
  return {
    schema: SCHEMA,
    baseline: {commit: BASELINE_COMMIT, parent: BASELINE_PARENT, branch: 'plugin-kernel', frozen: 'P6-A'},
    policy: {categories: CATEGORIES, statuses: STATUSES, batches: BATCHES, ownerPattern: OWNER_RE.source},
    join: {
      key: 'path',
      direction: 'bidirectional by path',
      blueprintLedger: 'docs/plugin-p5-coverage.json rows[].blueprintId <-> rows[].files[]; c57 P6 extension ledger joins the same paths',
      artifactManifest: 'artifact child manifest: every source path of an artifact must exist in files[]; owner is inherited by path join, never duplicated',
      shellReport: 'docs/plugin-p6-a-shell.json (separate shell scan author): keeps the P5 five-file count alongside the P6 functional count; this manifest owns the file inventory it reads'
    },
    codebook: CODEBOOK,
    gateFiles: gateFileRecords(),
    owners: {},
    files: [],
    runtime: {workers: [], inlineInputs: [], virtualGenerators: [], settingsOutputs: [], staticScripts: [], tauri: {applicable: false, reason: 'tweb 仓库无 Tauri 入口/依赖（每次 --enroll 复查）'}},
    public: {},
    generated: [],
    summaries: {}
  };
}

function gateFileRecords(root = ROOT) {
  const always = [
    gate('scripts/p6-ownership-scan.mjs', 'gate', 'P6-A owners/workers/generators scan + --check + negative self-test', {kind: 'gate', id: 'p6-a-ownership'}, ['node scripts/p6-ownership-scan.mjs --self-test']),
    gate('docs/plugin-p6-a-files-schema.md', 'doc', 'P6-A inventory schema and operations', {kind: 'doc', id: 'p6-a-schema'}, []),
    gate('docs/plugin-p6-a-files.json', 'doc', 'P6-A ownership manifest (this file; textual metadata only, no self hash/bytes)', {kind: 'manifest', id: 'p6-a-files'}, ['node scripts/p6-ownership-scan.mjs --check --strict'])
  ];
  // The shell scan can be authored separately (c57 released it); enroll its
  // files only once they exist, so this gate never claims a missing file.
  const optional = [
    gate('scripts/p6-shell-scan.mjs', 'shell', 'P6-A functional shell budget scan (P5 5-file count kept alongside)', {kind: 'gate', id: 'p6-a-shell'}, ['node scripts/p6-shell-scan.mjs --check']),
    gate('docs/plugin-p6-a-shell.json', 'doc', 'P6-A shell budget report (machine readable)', {kind: 'report', id: 'p6-a-shell-json'}, ['node scripts/p6-shell-scan.mjs --check']),
    gate('docs/plugin-p6-a-shell.md', 'doc', 'P6-A shell budget report (human readable)', {kind: 'report', id: 'p6-a-shell-md'}, ['node scripts/p6-shell-scan.mjs --check'])
  ];
  return [...always, ...optional.filter((record) => existsSync(join(root, record.path)))];
}

function gate(path, category, behavior, entry, verify) {
  return {path, category, owner: 'gate:p6-a', batch: 'A', status: 'owned', entry, behavior, codebook: 'gate', ...(verify.length ? {verify} : {})};
}

function serialize(manifest) {
  const oneLine = (record) => '    ' + JSON.stringify(record);
  const section = (name, value, last = false) => {
    const body = JSON.stringify(value, null, 2).split('\n').map((line, i) => i === 0 ? line : '  ' + line).join('\n');
    return `  ${JSON.stringify(name)}: ${body}${last ? '' : ','}`;
  };
  const lines = [];
  lines.push('{');
  lines.push(section('schema', manifest.schema));
  lines.push(section('baseline', manifest.baseline));
  lines.push(section('policy', manifest.policy));
  lines.push(section('join', manifest.join));
  lines.push(section('codebook', manifest.codebook));
  lines.push('  "gateFiles": [');
  lines.push(manifest.gateFiles.map(oneLine).join(',\n'));
  lines.push('  ],');
  lines.push(section('owners', manifest.owners));
  lines.push(section('runtime', manifest.runtime));
  lines.push(section('public', manifest.public));
  lines.push(section('generated', manifest.generated));
  lines.push('  "files": [');
  lines.push(manifest.files.map(oneLine).join(',\n'));
  lines.push('  ],');
  lines.push(section('summaries', manifest.summaries, true));
  lines.push('}');
  return lines.join('\n') + '\n';
}

function loadManifest(root, path = MANIFEST_PATH) {
  const full = join(root, path);
  if(!existsSync(full)) return null;
  return readJson(full);
}

function writeManifest(root, manifest, path = MANIFEST_PATH) {
  mkdirSync(dirname(join(root, path)), {recursive: true});
  writeFileSync(join(root, path), serialize(manifest));
}

// ---------------------------------------------------------------- manifest build

function gitFiles(root) {
  const out = execFileSync('git', ['-C', root, 'ls-files', '-z'], {encoding: 'utf8', maxBuffer: 64 * 1024 * 1024});
  return out.split('\0').filter(Boolean).sort();
}

function buildManifest(root, previous) {
  const files = gitFiles(root);
  const gatePaths = new Set((previous?.gateFiles || gateFileRecords()).map((g) => g.path));
  const previousByPath = new Map((previous?.files || []).map((f) => [f.path, f]));
  const records = [];
  for(const path of files) {
    if(gatePaths.has(path)) continue;
    const existing = previousByPath.get(path);
    if(existing) {
      records.push(existing);
      continue;
    }
    const record = classifyPath(path);
    if(WORKER_FILE_RE.test(path)) {
      record.category = 'worker';
      record.entry = {kind: 'worker', id: null};
    }
    records.push(record);
  }
  records.sort((a, b) => a.path.localeCompare(b.path));
  for(const record of records) {
    record.codebook = CODEBOOK[record.category] ? record.category : 'source';
  }

  // owners registry from every record + runtime sections; keep definitions made
  // while classifying, and carry labels over from the previous manifest.
  for(const [id, definition] of Object.entries(previous?.owners || {})) {
    if(!ownerRegistry.has(id)) ownerRegistry.set(id, definition);
  }
  defineOwner('shell', 'shell', 'P6 startup shell (entry, boot, runtime facade)', 'B');
  defineOwner('gate:p6-a', 'gate', 'P6-A inventory / shell gate files', 'A');
  for(const record of records) {
    if(record.owner && !ownerRegistry.has(record.owner)) {
      defineOwner(record.owner, record.owner.split(':')[0], record.owner, record.batch || null);
    }
    for(const contribution of record.contributions || []) {
      if(!ownerRegistry.has(contribution.owner)) defineOwner(contribution.owner, contribution.owner.split(':')[0], contribution.owner, contribution.batch || 'E', contribution.person ? {person: contribution.person} : {});
    }
  }

  const gateOwned = new Set(records.filter((record) => record.owner?.startsWith('gate:')).map((record) => record.path));
  const scanExcluded = new Set([...gatePaths, ...gateOwned]);
  const sites = discoverRuntime(files.filter((file) => !scanExcluded.has(file)), (file) => readText(root, file), (file) => existsSync(join(root, file)));
  const workers = previous?.runtime?.workers?.length ? mergeWorkers(previous.runtime.workers, buildWorkers(sites)) : buildWorkers(sites);
  for(const worker of workers) {
    if(worker.owner && !ownerRegistry.has(worker.owner)) defineOwner(worker.owner, worker.owner.split(':')[0], worker.owner, worker.batch || null);
  }

  const inline = inlineInputs();
  const generators = virtualGenerators();
  const settings = settingsOutputs();
  const scripts = staticScripts();
  for(const item of [...inline, ...generators, ...settings]) {
    if(item.owner && !ownerRegistry.has(item.owner)) defineOwner(item.owner, item.owner.split(':')[0], item.owner, item.batch || null);
  }

  // runtime entries on file records
  const workerById = new Map(workers.map((w) => [w.entry, w]));
  for(const record of records) {
    if(WORKER_FILE_RE.test(record.path)) {
      const worker = workerById.get(record.path);
      if(worker) record.entry = {kind: 'worker', id: worker.id};
    }
    const inlineEntry = inline.find((i) => i.path === record.path);
    if(inlineEntry) record.entry = {kind: 'inline', id: inlineEntry.id};
    const generator = generators.find((g) => g.generator === record.path);
    if(generator) record.entry = {kind: 'generator', id: generator.id};
  }

  const publicFiles = files.filter((f) => f.startsWith('public/'));
  const publicOwners = {};
  let publicBytes = 0;
  for(const file of publicFiles) {
    const owner = records.find((r) => r.path === file)?.owner || 'public:assets';
    publicOwners[owner] = (publicOwners[owner] || 0) + 1;
    try { publicBytes += statSync(join(root, file)).size; } catch {}
  }

  const generated = [
    {
      id: 'scss-types', tracked: false, owner: 'generated:scss-types', generator: 'scss-types.js',
      pattern: 'src/**/*.module.d.scss.ts', count: countUntrackedGenerated(root)
    },
    {
      id: 'settings-search', tracked: true, owner: 'generated:settings-search',
      generator: 'scripts/settings-search-plugin.mjs -> src/scripts/generate_settings_search.js',
      path: 'src/lib/settingsSearch/generated.ts'
    }
  ];

  const manifest = {
    ...(previous || emptyManifest()),
    schema: SCHEMA,
    baseline: previous?.baseline || emptyManifest().baseline,
    policy: emptyManifest().policy,
    join: emptyManifest().join,
    codebook: CODEBOOK,
    gateFiles: previous?.gateFiles || gateFileRecords(),
    owners: Object.fromEntries([...ownerRegistry.entries()].sort((a, b) => a[0].localeCompare(b[0]))),
    files: records,
    runtime: {
      workers,
      inlineInputs: inline,
      virtualGenerators: generators,
      settingsOutputs: settings,
      staticScripts: scripts,
      tauri: {applicable: false, reason: 'tweb 仓库无 Tauri 入口/依赖（每次 --enroll 复查）'}
    },
    public: {root: 'public/', files: publicFiles.length, bytes: publicBytes, owners: publicOwners},
    generated,
    summaries: {}
  };
  manifest.summaries = summarizeManifest(manifest, root);
  return manifest;
}

function countUntrackedGenerated(root) {
  try {
    return execFileSync('bash', ['-lc', `cd ${JSON.stringify(root)} && find src -name '*.module.d.scss.ts' | wc -l`], {encoding: 'utf8'}).trim() * 1;
  } catch { return 0; }
}

function mergeWorkers(previous, discovered) {
  const byId = new Map(previous.map((w) => [w.id, w]));
  for(const worker of discovered) {
    const old = byId.get(worker.id);
    if(old) {
      // keep an assigned owner, refresh sites/entry from source
      byId.set(worker.id, {...worker, owner: old.owner || worker.owner, batch: old.batch || worker.batch, status: old.status || worker.status, verify: old.verify || worker.verify});
    } else {
      byId.set(worker.id, worker);
    }
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
}

function summarizeManifest(manifest, root) {
  const all = [...manifest.files, ...(manifest.gateFiles || [])];
  const byCategory = {};
  const byOwner = {};
  const byStatus = {};
  const byBatch = {};
  const byCodebook = {};
  for(const file of all) {
    if(file.codebook) byCodebook[file.codebook] = (byCodebook[file.codebook] || 0) + 1;
    byCategory[file.category] = (byCategory[file.category] || 0) + 1;
    byOwner[file.owner] = (byOwner[file.owner] || 0) + 1;
    byStatus[file.status] = (byStatus[file.status] || 0) + 1;
    byBatch[file.batch] = (byBatch[file.batch] || 0) + 1;
  }
  const vendor = summarizePaths(manifest.files.filter((f) => f.category === 'vendor'), root);
  const declarations = summarizePaths(manifest.files.filter((f) => f.category === 'declaration'), root);
  const publicSummary = summarizePaths(manifest.files.filter((f) => f.category === 'public'), root);
  const assets = summarizePaths(manifest.files.filter((f) => f.category === 'asset'), root);
  return {
    counts: {files: manifest.files.length, gateFiles: manifest.gateFiles.length, workers: manifest.runtime.workers.length, publicFiles: manifest.public.files},
    byCategory, byOwner, byStatus, byBatch, byCodebook,
    vendor, declarations, assets, public: publicSummary
  };
}

function summarizePaths(records, root) {
  let lines = 0;
  let bytes = 0;
  for(const record of records) {
    try {
      const stat = statSync(join(root, record.path));
      bytes += stat.size;
      if(/\.(ts|tsx|js|mjs|cjs|scss|css|md|json|html)$/.test(record.path) && stat.size < 8 * 1024 * 1024) {
        lines += lineCount(readFileSync(join(root, record.path), 'utf8'));
      }
    } catch {}
  }
  return {files: records.length, lines, bytes};
}

// ---------------------------------------------------------------- check

function checkManifest({manifest, files, readSource, exists, strict = false}) {
  const violations = [];
  const add = (code, path, detail) => violations.push({code, path, detail});
  const fileSet = new Set(files);
  const gate = manifest.gateFiles || [];
  const gatePaths = new Set(gate.map((g) => g.path));
  const records = [...(manifest.files || []), ...gate];
  const seen = new Set();
  for(const record of records) {
    if(seen.has(record.path)) add('duplicate-path', record.path, 'record appears more than once');
    seen.add(record.path);
  }

  for(const file of files) {
    if(!seen.has(file) && !gatePaths.has(file)) add('file-new-unowned', file, 'git file has no manifest record');
  }
  for(const record of records) {
    if(record.path === MANIFEST_PATH) continue; // self: exists on disk, not in git yet
    const inGit = fileSet.has(record.path);
    const onDisk = exists(record.path);
    if(!inGit && !onDisk) add('file-gone', record.path, 'manifest record has no file in git or on disk');
    if(!inGit && onDisk && !gatePaths.has(record.path)) add('file-untracked', record.path, 'manifest record is not git tracked');
    if(record.owner === null || record.owner === undefined) {
      if(record.status === 'unassigned' || strict) add('file-unassigned', record.path, `owner is empty (status ${record.status})`);
    } else if(!OWNER_RE.test(record.owner) || !manifest.owners?.[record.owner]) {
      add('owner-unknown', record.path, `owner ${record.owner} is not in owners`);
    }
    if(strict && !record.batch) add('batch-missing', record.path, 'strict gate requires a batch');
    if(record.status === 'unassigned') add('file-unassigned', record.path, 'status is unassigned');
    for(const contribution of record.contributions || []) {
      if(!manifest.owners?.[contribution.owner]) add('owner-unknown', record.path, `contribution owner ${contribution.owner} is not in owners`);
    }
  }

  const workers = manifest.runtime?.workers || [];
  const workerIds = new Set();
  for(const worker of workers) {
    if(workerIds.has(worker.id)) add('duplicate-worker-id', worker.id, 'worker id appears more than once');
    workerIds.add(worker.id);
    if(worker.entry && !fileSet.has(worker.entry) && !exists(worker.entry)) add('worker-missing-entry', worker.entry, `worker ${worker.id} entry missing`);
    if(!worker.owner) add('worker-unowned', worker.id, 'worker has no owner');
    else if(!manifest.owners?.[worker.owner]) add('owner-unknown', worker.id, `worker owner ${worker.owner} is not in owners`);
    for(const site of worker.sites || []) {
      if(!exists(site.file)) add('ghost-resource', site.file, `worker ${worker.id} site file missing`);
    }
  }

  // discovered creation sites must be registered
  const gateOwned = new Set(records.filter((record) => record.owner?.startsWith('gate:')).map((record) => record.path));
  const scanExcluded = new Set([...gatePaths, ...gateOwned]);
  const discovered = discoverRuntime(files.filter((file) => !scanExcluded.has(file)), readSource, exists);
  for(const site of discovered) {
    const registered = workers.some((worker) => {
      if(site.entry && worker.entry === site.entry) return true;
      if(site.resource && (worker.resource === site.resource || worker.entry === site.resource)) return true;
      return (worker.sites || []).some((known) => known.file === site.file && known.form === site.form && (known.arg || null) === (site.arg || null) && (known.resource || null) === (site.resource || null));
    });
    if(!registered) add('worker-unregistered', site.file, `line ${site.line}: ${site.form}${site.entry ? ` -> ${site.entry}` : site.resource ? ` -> ${site.resource}` : ''}`);
  }

  // ghost local resources referenced by runtime registrations
  const localRefs = [];
  for(const worker of workers) {
    if(worker.entry) localRefs.push([worker.entry, `worker:${worker.id}`]);
    if(worker.resource && !/^https?:/.test(worker.resource)) localRefs.push([worker.resource.startsWith('/') ? worker.resource.slice(1) : `public/${worker.resource}`, `worker:${worker.id}`]);
    for(const site of worker.sites || []) if(site.resource) localRefs.push([site.resource.startsWith('/') ? site.resource.slice(1) : `public/${site.resource}`, `worker:${worker.id}`]);
  }
  for(const inline of manifest.runtime?.inlineInputs || []) localRefs.push([inline.path, `inline:${inline.id}`]);
  for(const generator of manifest.runtime?.virtualGenerators || []) for(const input of generator.inputs || []) localRefs.push([input, `generator:${generator.id}`]);
  for(const settings of manifest.runtime?.settingsOutputs || []) {
    localRefs.push([settings.input, `settings:${settings.id}`]);
    localRefs.push([settings.output, `settings:${settings.id}`]);
  }
  for(const script of manifest.runtime?.staticScripts || []) if(!/^https?:/.test(script.src)) localRefs.push([script.src, `static:${script.src}`]);
  for(const [path, from] of localRefs) {
    if(!exists(path) && !fileSet.has(path)) add('ghost-resource', path, `referenced by ${from}`);
  }

  // generated tracked outputs must exist
  for(const generated of manifest.generated || []) {
    if(generated.tracked && generated.path && !exists(generated.path)) add('ghost-resource', generated.path, `generated:${generated.id}`);
  }

  if(strict) {
    for(const record of records) {
      if(record.status === 'retired' && (fileSet.has(record.path) || exists(record.path))) add('retired-present', record.path, 'retired record still exists');
    }
  }

  return {ok: violations.length === 0, violations};
}

// ---------------------------------------------------------------- CLI

function enroll(root, {assign, owner, batch, manifestPath = MANIFEST_PATH}) {
  const previous = loadManifest(root, manifestPath);
  if(!previous) throw new Error(`no manifest at ${MANIFEST_PATH}; run --init first`);
  const files = gitFiles(root);
  const manifest = buildManifest(root, previous);
  const known = new Set(manifest.files.map((f) => f.path));
  const newFiles = files.filter((file) => !known.has(file) && !manifest.gateFiles.some((g) => g.path === file));
  const assignments = [...(assign || [])];
  if(owner) assignments.push({glob: '**', owner, batch});
  for(const record of manifest.files) {
    for(const rule of assignments) {
      if(matchGlob(record.path, rule.glob)) {
        record.owner = rule.owner;
        record.batch = rule.batch || record.batch;
        record.status = 'pending-migration';
      }
    }
  }
  if(newFiles.length && !assignments.length) {
    console.error(`new files need an owner (${newFiles.length}):\n  ${newFiles.join('\n  ')}`);
    console.error('run again with --assign ops.json or --owner <id> --batch <B>');
  }
  writeManifest(root, manifest, manifestPath);
  const assigned = manifest.files.filter((f) => newFiles.includes(f.path) && f.status !== 'unassigned');
  console.log(`enrolled ${newFiles.length} new file(s); ${assigned.length} assigned; manifest ${manifest.files.length} records`);
  return newFiles.length && !assignments.length ? 1 : 0;
}

function matchGlob(path, glob) {
  if(!glob || glob === '**') return true;
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`).test(path);
}

function runCheck(root, {strict, json, manifestPath = MANIFEST_PATH}) {
  const manifest = loadManifest(root, manifestPath);
  if(!manifest) throw new Error(`no manifest at ${MANIFEST_PATH}; run --init first`);
  const files = gitFiles(root);
  const result = checkManifest({
    manifest,
    files,
    readSource: (file) => readText(root, file),
    exists: (file) => existsSync(join(root, file)),
    strict
  });
  if(json) {
    console.log(JSON.stringify({ok: result.ok, strict, violations: result.violations, counts: countViolations(result.violations)}, null, 2));
  } else if(result.ok) {
    console.log(`p6 ownership ok: ${files.length} git files, ${manifest.files.length} records, ${manifest.runtime.workers.length} workers${strict ? ' (strict)' : ''}`);
  } else {
    console.error(`p6 ownership violations: ${result.violations.length}`);
    for(const violation of result.violations) console.error(`  ${violation.code} ${violation.path}${violation.detail ? ` - ${violation.detail}` : ''}`);
  }
  return result.ok ? 0 : 1;
}

function countViolations(violations) {
  const counts = {};
  for(const violation of violations) counts[violation.code] = (counts[violation.code] || 0) + 1;
  return counts;
}

// ---------------------------------------------------------------- self-test

function selfTest() {
  const cases = [];
  const baseOwners = {shell: {kind: 'shell', label: 'shell'}, 'legacy:feature': {kind: 'legacy', label: 'feature'}};
  const baseManifest = (overrides = {}) => ({
    schema: SCHEMA,
    owners: baseOwners,
    gateFiles: [],
    files: [{path: 'a.ts', category: 'source', owner: 'shell', batch: 'B', status: 'owned'}],
    runtime: {workers: [], inlineInputs: [], virtualGenerators: [], settingsOutputs: [], staticScripts: []},
    generated: [],
    ...overrides
  });
  const run = (name, {manifest, manifestFiles, files = ['a.ts'], sources = {}, exists = (p) => files.includes(p) || p in sources, strict = false, expect}) => {
    if(manifestFiles) manifest = {...manifest, files: manifestFiles};
    const result = checkManifest({manifest, files, readSource: (p) => sources[p] || '', exists, strict});
    const codes = result.violations.map((v) => v.code);
    const ok = expect.every((code) => codes.includes(code)) && result.violations.length === expect.length;
    cases.push({name, ok, expected: expect, got: codes});
  };

  run('clean baseline', {manifest: baseManifest(), expect: []});
  run('new unowned git file', {manifest: baseManifest(), files: ['a.ts', 'b.ts'], expect: ['file-new-unowned']});
  run('unassigned record', {
    manifest: baseManifest({files: [{path: 'a.ts', owner: 'shell', status: 'unassigned'}]}),
    expect: ['file-unassigned']
  });
  run('unknown owner', {
    manifest: baseManifest({files: [{path: 'a.ts', owner: 'nope:x', status: 'owned'}]}),
    expect: ['owner-unknown']
  });
  run('worker not registered', {
    manifest: baseManifest(),
    sources: {'a.ts': "const w = new Worker('x.js');\n"},
    expect: ['worker-unregistered']
  });
  run('worker registered', {
    manifest: baseManifest({
      owners: {...baseOwners, 'legacy:worker': {kind: 'legacy', label: 'worker'}},
      runtime: {workers: [{id: 'x', entry: 'public/x.js', resource: 'x.js', owner: 'legacy:worker', sites: [{file: 'a.ts', line: 1, form: 'new Worker(literal)', resource: 'x.js'}]}], inlineInputs: [], virtualGenerators: [], settingsOutputs: [], staticScripts: []}
    }),
    files: ['a.ts', 'public/x.js'],
    manifestFiles: [{path: 'a.ts', owner: 'shell', status: 'owned'}, {path: 'public/x.js', owner: 'legacy:worker', status: 'owned'}],
    sources: {'a.ts': "const w = new Worker('x.js');\n"},
    expect: []
  });
  run('ghost worker entry', {
    manifest: baseManifest({
      owners: {...baseOwners, 'legacy:worker': {kind: 'legacy', label: 'worker'}},
      runtime: {workers: [{id: 'x', entry: 'public/missing.js', owner: 'legacy:worker', sites: []}], inlineInputs: [], virtualGenerators: [], settingsOutputs: [], staticScripts: []}
    }),
    expect: ['worker-missing-entry', 'ghost-resource']
  });
  run('ghost inline input', {
    manifest: baseManifest({
      runtime: {workers: [], inlineInputs: [{id: 'inline', path: 'src/missing.inline.ts', owner: 'shell'}], virtualGenerators: [], settingsOutputs: [], staticScripts: []}
    }),
    expect: ['ghost-resource']
  });
  run('gone record', {
    manifest: baseManifest({files: [{path: 'a.ts', owner: 'shell', status: 'owned'}, {path: 'gone.ts', owner: 'shell', status: 'owned'}]}),
    expect: ['file-gone']
  });
  run('duplicate record', {
    manifest: baseManifest({files: [{path: 'a.ts', owner: 'shell', status: 'owned'}, {path: 'a.ts', owner: 'shell', status: 'owned'}]}),
    expect: ['duplicate-path']
  });
  run('strict missing batch', {
    manifest: baseManifest({files: [{path: 'a.ts', owner: 'shell', status: 'owned'}]}),
    strict: true,
    expect: ['batch-missing']
  });

  const cli = cliRegression();
  cases.push(...cli);

  const failed = cases.filter((c) => !c.ok);
  for(const c of cases) console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}${c.ok ? '' : ` expected [${c.expected}] got [${c.got}]`}`);
  if(failed.length) {
    console.error(`self-test failed: ${failed.length}/${cases.length}`);
    return 1;
  }
  console.log(`self-test passed: ${cases.length}/${cases.length}`);
  return 0;
}

/** Isolated CLI regression: a clean fixture exits 0, a new unowned file exits 1. */
function cliRegression() {
  const dir = mkdtempSync(join(tmpdir(), 'p6-owners-'));
  const cases = [];
  try {
    execFileSync('git', ['init', '-q'], {cwd: dir});
    mkdirSync(join(dir, 'src'), {recursive: true});
    writeFileSync(join(dir, 'src/a.ts'), 'export const a = 1;\n');
    const manifest = {
      schema: SCHEMA,
      owners: {shell: {kind: 'shell', label: 'shell'}},
      gateFiles: [{path: 'manifest.json', category: 'gate', owner: 'shell', batch: 'A', status: 'owned'}],
      files: [{path: 'src/a.ts', category: 'source', owner: 'shell', batch: 'B', status: 'owned'}],
      runtime: {workers: [], inlineInputs: [], virtualGenerators: [], settingsOutputs: [], staticScripts: []},
      generated: []
    };
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    execFileSync('git', ['add', '-A'], {cwd: dir});
    const run = () => spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--check', '--root', dir, '--manifest', 'manifest.json'], {encoding: 'utf8'});
    const clean = run();
    cases.push({name: 'CLI clean fixture exits 0', ok: clean.status === 0, expected: [0], got: [clean.status]});
    writeFileSync(join(dir, 'src/b.ts'), 'export const b = 2;\n');
    execFileSync('git', ['add', '-A'], {cwd: dir});
    const dirty = run();
    const hasNewUnowned = dirty.status === 1 && /file-new-unowned/.test(dirty.stderr || '');
    cases.push({name: 'CLI new unowned file exits 1', ok: hasNewUnowned, expected: [1, 'file-new-unowned'], got: [dirty.status, (dirty.stderr || '').trim().split('\n')[1] || '']});

    // Worker + ghost: an enrolled source creates an unregistered worker and a
    // registered worker points at a local resource that does not exist.
    const withWorker = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    withWorker.files.push({path: 'src/w.ts', category: 'source', owner: 'shell', batch: 'B', status: 'owned'});
    withWorker.runtime.workers.push({id: 'missing', entry: 'public/missing.js', resource: 'missing.js', owner: 'shell', batch: 'D', status: 'owned', sites: [{file: 'src/w.ts', line: 2, form: 'new Worker(literal)'}]});
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(withWorker, null, 2));
    writeFileSync(join(dir, 'src/w.ts'), "// worker fixture\nconst w = new Worker('other.js');\n");
    execFileSync('git', ['add', '-A'], {cwd: dir});
    const worker = run();
    const workerCodes = ['worker-unregistered', 'ghost-resource'].every((code) => new RegExp(code).test(worker.stderr || ''));
    cases.push({name: 'CLI worker + ghost exit 1', ok: worker.status === 1 && workerCodes, expected: [1, 'worker-unregistered', 'ghost-resource'], got: [worker.status, ...(worker.stderr || '').split('\n').filter((l) => /worker-unregistered|ghost-resource/.test(l)).map((l) => l.trim().split(' ')[0])]});
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
  return cases;
}

// ---------------------------------------------------------------- main

function main(argv) {
  const has = (flag) => argv.includes(flag);
  const value = (flag) => {
    const index = argv.indexOf(flag);
    return index === -1 ? undefined : argv[index + 1];
  };
  const root = value('--root') ? resolve(value('--root')) : ROOT;
  const manifestPath = value('--manifest') || MANIFEST_PATH;
  if(has('--help') || argv.length === 0) {
    console.log(`usage: node scripts/p6-ownership-scan.mjs [--check [--strict] [--json]] [--init] [--enroll [--assign ops.json] [--owner id --batch B]] [--self-test]`);
    return 0;
  }
  try {
    if(has('--self-test')) return selfTest();
    if(has('--init')) {
      const previous = loadManifest(root, manifestPath);
      const manifest = buildManifest(root, previous);
      writeManifest(root, manifest, manifestPath);
      console.log(`wrote ${manifestPath}: ${manifest.files.length} files, ${manifest.runtime.workers.length} workers, ${Object.keys(manifest.owners).length} owners`);
      return 0;
    }
    if(has('--enroll')) {
      let assign;
      const assignPath = value('--assign');
      if(assignPath) assign = readJson(resolve(assignPath));
      return enroll(root, {assign, owner: value('--owner'), batch: value('--batch'), manifestPath});
    }
    if(has('--check') || argv.length === 0) return runCheck(root, {strict: has('--strict'), json: has('--json'), manifestPath});
    console.error(`unknown option: ${argv.join(' ')}`);
    return 2;
  } catch(error) {
    console.error(`p6-ownership-scan: ${error.message}`);
    return 2;
  }
}

process.exit(main(process.argv.slice(2)));
