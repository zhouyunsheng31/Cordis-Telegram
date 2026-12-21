#!/usr/bin/env node
// Read a CI-uploaded dist and the source tree at its commit. Never execute the artifact or run Vite's build.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync, readdirSync, statSync, writeFileSync} from 'node:fs';
import {join, posix} from 'node:path';
import {parseArgs} from 'node:util';
import {fileURLToPath} from 'node:url';
import {parseAst} from 'vite';
import {reachable} from './graph.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const {values: args} = parseArgs({options: {
  dist: {type: 'string'}, ref: {type: 'string'}, provenance: {type: 'string'}, out: {type: 'string'},
  'inventory-out': {type: 'string'}, 'owner-ledger': {type: 'string'}, 'owner-out': {type: 'string'},
  'check-local-edges': {type: 'boolean'}, help: {type: 'boolean'}
}});
if(args.help || !args.dist || !args.ref || Boolean(args['owner-ledger']) !== Boolean(args['owner-out'])) {
  console.error('node scripts/p6-build-analyzer.mjs --dist <extracted artifact> --ref <git commit> [--provenance <json>] [--out <json>] [--inventory-out <json>] [--owner-ledger <json> --owner-out <json>] [--check-local-edges]');
  process.exit(args.help ? 0 : 2);
}

const git = (...args) => execFileSync('git', args, {cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024});
const commit = git('rev-parse', '--verify', '--end-of-options', `${args.ref}^{commit}`).trim();
const provenance = args.provenance ? JSON.parse(readFileSync(args.provenance, 'utf8')) : null;
if(provenance && provenance.headSha !== commit) throw new Error('Artifact provenance headSha does not match --ref');
const ownerLedger = args['owner-ledger'] ? JSON.parse(readFileSync(args['owner-ledger'], 'utf8')) : null;
if(ownerLedger && ownerLedger.baseline?.commit !== commit) throw new Error('Ownership ledger baseline.commit does not match --ref');
const gitFiles = new Map(git('ls-tree', '-r', '-l', '-z', commit).split('\0').filter(Boolean).flatMap((row) => {
  const boundary = row.indexOf('\t');
  const file = row.slice(boundary + 1);
  const [mode, type, oid, size] = row.slice(0, boundary).split(/ +/);
  return type === 'blob' && mode.startsWith('100') ? [[file, {oid, bytes: Number(size)}]] : [];
}));
const sourceTexts = new Map();
function source(file) {
  if(!gitFiles.has(file)) return '';
  if(!sourceTexts.has(file)) sourceTexts.set(file, git('show', `${commit}:${file}`));
  return sourceTexts.get(file);
}
function grepSourceFiles(regex, directory) {
  try {
    return git('grep', '-l', '-z', '-E', regex, commit, '--', directory).split('\0')
      .filter(Boolean).map((match) => match.slice(commit.length + 1));
  } catch(err) {
    if(err.status === 1) return []; // git grep's no-match exit code
    throw err;
  }
}

const sorted = (items) => [...new Set(items)].sort();
const read = (file) => readFileSync(join(args.dist, file), 'utf8');
const walkFiles = (dir = '') => readdirSync(join(args.dist, dir), {withFileTypes: true}).flatMap((e) => {
  const file = posix.join(dir, e.name);
  if(e.isDirectory()) return walkFiles(file);
  if(!e.isFile()) throw new Error(`Non-regular artifact entry: ${file}`);
  return [file];
});
const files = new Map(walkFiles().sort().map((file) => [file, {bytes: statSync(join(args.dist, file)).size}]));
const bytes = (text) => Buffer.byteLength(text);
const js = (file) => /\.[cm]?js$/i.test(file);
const css = (file) => /\.css$/i.test(file);
const extension = (file) => posix.extname(file).toLowerCase() || '(none)';
function totals(paths, records = files) {
  const selected = sorted(paths).filter((f) => records.has(f));
  return {files: selected.length, bytes: selected.reduce((n, f) => n + records.get(f).bytes, 0)};
}
function byExtension(paths, records) {
  const groups = Map.groupBy(paths, extension);
  return Object.fromEntries([...groups].sort(([a], [b]) => a < b ? -1 : 1).map(([ext, paths]) => [ext, totals(paths, records)]));
}
const relativePath = (from, spec) => {
  if(typeof spec !== 'string' || /^(?:[a-z][\w+.-]*:|\/\/|#)/i.test(spec)) return null;
  const clean = spec.split(/[?#]/)[0];
  if(!clean) return null;
  return clean.startsWith('/') ? posix.normalize(clean).slice(1) : posix.normalize(posix.join(posix.dirname(from), clean));
};
const localModule = (from, spec) => typeof spec === 'string' && /^[./]/.test(spec) ? relativePath(from, spec) : null;
const literal = (node) => node?.type === 'Literal' && typeof node.value === 'string' ? node.value :
  node?.type === 'TemplateLiteral' && node.expressions.length === 0 ? node.quasis[0].value.cooked : null;

function visit(node, callback, parents = []) {
  if(!node || typeof node.type !== 'string') return;
  callback(node, parents);
  parents.push(node);
  for(const value of Object.values(node)) {
    if(Array.isArray(value)) for(const child of value) visit(child, callback, parents);
    else visit(value, callback, parents);
  }
  parents.pop();
}

const mapCall = (node) => node?.type === 'CallExpression' && node.callee?.name === '__vite__mapDeps';
const property = (node) => node?.type === 'MemberExpression' && (node.computed ? literal(node.property) : node.property.name);
function jsGraph(file) {
  const statics = [], dynamic = [], preloadCalls = new Map(), unresolved = [], runtimeUrls = [];
  let table, tableCount = 0, computedImports = 0;
  const add = (kind, spec, edges) => {
    const target = localModule(file, spec);
    if(target && files.has(target)) edges.push(target);
    else unresolved.push({kind, spec, type: target ? 'missing-local' : 'external-or-bare'});
  };
  visit(parseAst(read(file)), (node, parents) => {
    if(node.type === 'VariableDeclarator' && node.id.name === '__vite__mapDeps') {
      visit(node.init, (child) => {
        if(child.type === 'AssignmentExpression' && property(child.left) === 'f' && child.right.type === 'ArrayExpression') {
          tableCount++;
          table = child.right.elements.map(literal);
        }
      });
    }
    if(node.type === 'ImportDeclaration' || node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') {
      if(node.source) add('static', literal(node.source), statics);
    }
    if(node.type === 'ImportExpression') {
      const spec = literal(node.source);
      const call = parents.findLast((parent) => parent.type === 'CallExpression' && parent.arguments.some(mapCall));
      if(call) for(const map of call.arguments.filter(mapCall)) {
        if(!preloadCalls.has(map)) preloadCalls.set(map, []);
        preloadCalls.get(map).push(spec);
      }
      if(spec === null) computedImports++;
      else add('dynamic', spec, dynamic);
    }
    if(mapCall(node) && !preloadCalls.has(node)) preloadCalls.set(node, []);
    const member = property(node.callee);
    const kind = node.type === 'NewExpression' && ['Worker', 'SharedWorker'].includes(node.callee.name) ? node.callee.name :
      node.type === 'CallExpression' && (member === 'addModule' || (member === 'register' && property(node.callee.object) === 'serviceWorker')) ? member : null;
    if(kind) {
      const arg = node.arguments[0];
      const spec = literal(arg) ?? (arg?.type === 'NewExpression' && arg.callee.name === 'URL' ? literal(arg.arguments[0]) : null);
      runtimeUrls.push({kind, spec, target: relativePath(file, spec)});
    }
  });
  const preloads = [...preloadCalls].map(([call, specs]) => {
    const indices = call.arguments[0]?.type === 'ArrayExpression' ? call.arguments[0].elements.map((n) => n?.value ?? null) : null;
    const targets = [], unsupported = [];
    if(tableCount !== 1 || !indices) unsupported.push('unrecognized-table-or-argument');
    if(tableCount === 1 && indices) for(const index of indices) {
      if(!Number.isInteger(index) || typeof table[index] !== 'string') unsupported.push(index);
      else add('preload', table[index], targets);
    }
    return {forImports: sorted(specs.filter((x) => x !== null)), indices, supported: !unsupported.length,
      ...(unsupported.length ? {unsupported} : {}), ...withBytes(targets)};
  });
  return {static: sorted(statics), dynamic: sorted(dynamic), computedImports, modulePreloadTableEntries: table?.length ?? 0, preloads, runtimeUrls, unresolved};
}

const sourceIndex = new Map();
const sourcesByFile = new Map();
const mapProblems = [];
function trackedSourceKeys(sources) {
  return sorted(sources.map((s) => gitFiles.has(s) ? s : s.split(/[?#]/)[0]).filter((s) => gitFiles.has(s)));
}
function normalizedSource(mapPath, sourceRoot, value) {
  const v = value.replaceAll('\\', '/');
  if(!sourceRoot && /^\/?(?:src|node_modules)\//.test(v)) return v.replace(/^\//, '');
  if(/^(?:[a-z][\w+.-]*:|\/)/i.test(v) || /^(?:[a-z][\w+.-]*:|\/)/i.test(sourceRoot)) return `${sourceRoot}${v}`;
  // CI layout is <checkout>/dist; map sources one level above dist are relative to that checkout.
  const norm = posix.normalize(posix.join(posix.dirname(mapPath), sourceRoot, v));
  return norm.startsWith('../') ? norm.slice(3) : `dist/${norm}`;
}
function sourceMap(file) {
  const mapPath = `${file}.map`;
  if(!files.has(mapPath)) return null;
  try {
    const map = JSON.parse(read(mapPath));
    if(map.version !== 3 || !Array.isArray(map.sources)) throw new Error('Expected flat v3 source map');
    const sources = sorted(map.sources.filter((s) => typeof s === 'string').map((s) => normalizedSource(mapPath, map.sourceRoot ?? '', s)));
    sourcesByFile.set(file, sources);
    for(const s of sources) {
      if(!sourceIndex.has(s)) sourceIndex.set(s, []);
      sourceIndex.get(s).push(file);
    }
    const managers = sources.filter((s) => s.startsWith('src/lib/appManagers/'));
    return {path: mapPath, bytes: files.get(mapPath).bytes, sourceEntries: map.sources.length, uniqueSources: sources.length,
      trackedSources: trackedSourceKeys(sources).length, dependencySources: sources.filter((s) => s.startsWith('node_modules/')).length,
      pluginSources: sources.filter((s) => s.startsWith('src/plugin/')).length, rootScope: sources.includes('src/lib/rootScope.ts'),
      appManagerSources: managers.length, appManagerUtilsSources: managers.filter((s) => s.startsWith('src/lib/appManagers/utils/')).length};
  } catch(err) {
    mapProblems.push({path: mapPath, error: err.message});
    return null;
  }
}

function withBytes(paths) {
  const targets = sorted(paths);
  return {targets, ...totals(targets), js: totals(targets.filter(js)), css: totals(targets.filter(css))};
}
const parseFailures = [], graph = new Map();
for(const file of files.keys()) {
  if(!js(file) && !css(file)) continue;
  const map = sourceMap(file);
  if(css(file)) continue;
  try {
    graph.set(file, {...jsGraph(file), map});
  } catch(err) {
    parseFailures.push({path: file, error: err.message.split('\n')[0]});
    graph.set(file, {static: [], dynamic: [], computedImports: null, modulePreloadTableEntries: 0, preloads: [], runtimeUrls: [], unresolved: [], map});
  }
}

function attr(text) {
  const result = {};
  for(const [, key, double, single, bare] of text.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    result[key.toLowerCase()] = double ?? single ?? bare ?? '';
  }
  return result;
}
function scanHtml(text) {
  const scripts = [], links = [], styles = [];
  for(const m of text.matchAll(/<!--[\s\S]*?-->|<script\b([^>]*)>([\s\S]*?)<\/script\s*>|<link\b([^>]*)>|<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    if(m[1] !== undefined) scripts.push({attrs: attr(m[1]), body: m[2]});
    if(m[3] !== undefined) links.push(attr(m[3]));
    if(m[4] !== undefined) styles.push(m[4]);
  }
  return {scripts, links, styles};
}
const htmlFile = 'index.html';
const sourceHtml = scanHtml(source(htmlFile));
const artifactHtml = scanHtml(read(htmlFile));
const entries = artifactHtml.scripts.filter(({attrs}) => attrs.type === 'module' && attrs.src).map(({attrs}) => relativePath(htmlFile, attrs.src)).filter(Boolean);
const inline = (scripts) => scripts.filter(({attrs}) => !attrs.src);
const inlineSource = inline(sourceHtml.scripts);
const inlineOutput = inline(artifactHtml.scripts);
const inlineScripts = inlineOutput.map(({attrs, body}, i) => ({
  id: attrs.id ?? null, input: inlineSource[i]?.attrs['data-inline'] ?? 'index.html',
  attribution: 'source HTML tag order', bodyBytes: bytes(body)
}));
const htmlLinks = (rel) => artifactHtml.links.filter((link) => link.rel === rel && link.href).map(({href}) => relativePath(htmlFile, href)).filter(Boolean);
const html = {bytes: files.get(htmlFile).bytes, moduleEntries: withBytes(entries), modulePreload: withBytes(htmlLinks('modulepreload')),
  stylesheets: withBytes(htmlLinks('stylesheet')), inlineStyleBodyBytes: artifactHtml.styles.reduce((sum, s) => sum + bytes(s), 0),
  inlineScripts, inlineScriptBodyBytes: inlineScripts.reduce((sum, script) => sum + script.bodyBytes, 0),
  missingLocalRuntimeTags: sorted([...entries, ...htmlLinks('modulepreload'), ...htmlLinks('stylesheet')].filter((p) => !files.has(p)))};

const staticClosure = (roots) => reachable(roots, (file) => graph.get(file)?.static ?? [], (file) => files.has(file));
const combinedClosure = (roots) => reachable(roots, (file) => {
  const chunk = graph.get(file);
  return chunk ? [...chunk.static, ...chunk.dynamic] : [];
}, (file) => files.has(file));
function describeRoot(file) {
  const item = graph.get(file);
  const fixed = staticClosure([file]);
  const direct = new Set(item.dynamic);
  const allDynamic = [...fixed].flatMap((f) => graph.get(f)?.dynamic ?? []);
  return {path: file, bytes: files.get(file).bytes, map: item.map, directStatic: withBytes(item.static),
    staticClosureExcludingSelf: withBytes([...fixed].filter((f) => f !== file)), directDynamic: withBytes(direct),
    firstDynamicFrontier: withBytes(allDynamic), recursiveDynamicClosureBeyondStatic: withBytes([...combinedClosure([file])].filter((f) => !fixed.has(f))),
    computedImports: item.computedImports, modulePreload: {
      tableEntries: item.modulePreloadTableEntries, calls: item.preloads,
      filesAcrossCalls: withBytes(item.preloads.flatMap((call) => call.targets))
    }};
}
const entryRoots = entries.filter((f) => graph.has(f));
const bootRoots = sourceIndex.get('src/plugin/boot.ts') ?? [];
if(!entryRoots.length) throw new Error('index.html did not identify an emitted module entry');
const entryStatic = staticClosure(entryRoots);
const bootPreloads = entryRoots.flatMap((file) => graph.get(file).preloads.flatMap((call) => {
  const bootTargets = call.forImports.map((spec) => localModule(file, spec)).filter((p) => bootRoots.includes(p));
  if(!bootTargets.length) return [];
  return [{importer: file, bootTargets, ...call, incrementalBeyondEntryStatic: withBytes(call.targets.filter((p) => !entryStatic.has(p)))}];
}));
const startup = {entries: entryRoots.map(describeRoot), boot: bootRoots.map(describeRoot), entryToBootPreloads: bootPreloads,
  bootStaticBeyondEntry: withBytes([...staticClosure(bootRoots)].filter((f) => !entryStatic.has(f)))};

const srcJs = grepSourceFiles('injectPluginStyle|PANEL_CSS', 'src/plugin/').filter((f) => /\.tsx?$/.test(f));
const styles = srcJs.flatMap((file) => {
  const text = source(file);
  // Narrow counters for the current literal CSS sinks, not a language-wide CSS-in-JS detector.
  const sink = /\binjectPluginStyle\s*\(\s*ctx\s*,\s*['"]([^'"]+)['"]\s*,\s*STYLE\s*\)/.exec(text);
  const name = sink ? 'STYLE' : /<style>\{PANEL_CSS\}<\/style>/.test(text) ? 'PANEL_CSS' : null;
  if(!name) return [];
  const match = new RegExp('(?:^|\\n)const ' + name + ' = (`(?:\\\\[\\s\\S]|[^`\\\\])*`);').exec(text);
  const chunks = sourceIndex.get(file) ?? [];
  const body = match?.[1].slice(1, -1);
  // Minification can keep, escape or rewrite a literal; this is only a direct byte-presence check.
  const literalBodyFoundIn = body ? chunks.filter((chunk) => read(chunk).includes(body)) : [];
  return [{file, symbol: name, sink: sink ? `injectPluginStyle:${sink[1]}` : 'JSX style', templateSourceBytes: body === undefined ? null : bytes(body),
    emittedChunkCandidates: chunks, literalBodyFoundIn}];
});
const cssFiles = [...files.keys()].filter(css);
const scss = 'src/scss/style.scss';
const stylesheets = {emitted: totals(cssFiles), sourceMaps: totals(cssFiles.map((f) => `${f}.map`)), htmlLinked: html.stylesheets,
  entryDynamicPreload: withBytes(startup.entries.flatMap((entry) => entry.modulePreload.filesAcrossCalls.targets.filter(css))),
  source: {globalStyle: scss, globalUseCount: [...source(scss).matchAll(/^\s*@use\b/gm)].length,
    pluginCssFiles: totals([...gitFiles.keys()].filter((f) => /^src\/plugin\/.*\.s?css$/.test(f)), gitFiles),
    componentCssFiles: totals([...gitFiles.keys()].filter((f) => /^src\/components\/.*\.s?css$/.test(f)), gitFiles)},
  tsStyleStrings: {count: styles.length, templateSourceBytes: styles.reduce((sum, x) => sum + (x.templateSourceBytes ?? 0), 0), styles}};

const workerFilename = /worker|worklet|^sw-[^/]+$/i;
const workerLike = [...graph.keys()].filter((f) => workerFilename.test(posix.basename(f, posix.extname(f)))).map((file) => {
  const chunk = graph.get(file);
  const mappedWorkerSources = (sourcesByFile.get(file) ?? []).filter((s) => /(?:\.worker\.|\.worklet\.|\/index\.service\.|^sw\.ts$|\/(?:engine-worker|snapshot-worker|worker|worker-pool)\.ts$)/.test(s));
  const kind = /^sw-/.test(posix.basename(file)) || mappedWorkerSources.some((s) => /(^sw\.ts$|\/index\.service\.)/.test(s)) ? 'service-worker' :
    /\.worklet-/.test(file) ? 'worklet' : /^worker-pool-/.test(file) ? 'worker-helper-candidate' :
    /^index\.worker-/.test(file) && !chunk.map && chunk.dynamic.some((f) => /^index\.worker-/.test(f)) ? 'code-cache-stub' : 'worker-like';
  return {file, kind, bytes: files.get(file).bytes, map: chunk.map, mappedWorkerSources,
    staticClosureExcludingSelf: totals([...staticClosure([file])].filter((f) => f !== file)), dynamicImports: chunk.dynamic};
});
const workers = {workerLike: totals(workerLike.map(({file}) => file)), entries: workerLike,
  emittedWorkerNamedWasm: withBytes([...files.keys()].filter((f) => /worker.*\.wasm$/i.test(f))),
  literalRuntimeReferences: [...graph].flatMap(([from, c]) => c.runtimeUrls.filter((ref) => ref.spec !== null).map((ref) => ({from, ...ref, exists: files.has(ref.target)}))),
  unresolvedRuntimeConstructorSites: [...graph.values()].flatMap((c) => c.runtimeUrls).filter((ref) => ref.spec === null).length};

function evidence(file, regex) {
  const i = source(file).split('\n').findIndex((line) => regex.test(line));
  return i === -1 ? null : `${file}:${i + 1}`;
}
const workerCache = 'src/lib/serviceWorker/cache.ts';
const workerService = 'src/lib/serviceWorker/index.service.ts';
const workerProxy = 'src/lib/apiManagerProxy.ts';
const cacheName = /CACHE_ASSETS_NAME\s*=\s*['"]([^'"]+)['"]/.exec(source(workerCache))?.[1] ?? null;
const serviceWorker = {
  outputs: workerLike.filter((item) => item.kind === 'service-worker').map((item) => ({file: item.file, cacheNameLiteralFound: !!cacheName && read(item.file).includes(cacheName)})),
  sourceEvidence: {cacheName, cacheNameDeclaration: evidence(workerCache, /const CACHE_ASSETS_NAME/), cacheRead: evidence(workerCache, /ctx\.caches\.match/),
    cacheWrite: evidence(workerCache, /cache\.put/), runtimeCacheRoute: evidence(workerService, /respondWith\(requestCache/),
    assetExtensionFilter: /event\.request\.url\.match\(\/\\\.\(([^)]+)\)/.exec(source(workerService))?.[1] ?? null,
    specialEngineFrameRoute: evidence(workerService, /respondWith\(fetchEngineFrame/), install: evidence(workerService, /addEventListener\('install'/),
    cacheDeleteOnActivate: evidence(workerService, /caches\.delete\(CACHE_ASSETS_NAME/), registration: evidence(workerProxy, /navigator\.serviceWorker\.register\(/),
    skipRegistration: evidence(workerProxy, /Modes\.noServiceWorker/), precacheManifest: 'not observed in the reviewed build/install path'}
};

const workflowFile = '.github/workflows/plugin-ci.yml';
const publicPaths = [...gitFiles.keys()].filter((f) => f.startsWith('public/'));
const copyGroups = Map.groupBy(publicPaths, (src) => {
  const f = src.slice('public/'.length);
  if(f.startsWith('assets/')) return 'assets-tree';
  if(f.startsWith('changelogs/')) return 'changelogs-tree';
  if(f.includes('/')) return 'other-subdirectory-not-in-copy-step';
  return /\.(?:js|map|css|mjs)$|^index\.html$/.test(f) ? 'root-excluded-by-workflow' : 'root-file-if-not-already-emitted';
});
const gitFormat = git('rev-parse', '--show-object-format').trim();
const publicCopies = new Map();
function copyGroup(group, paths) {
  const same = [], differs = [], absent = [];
  for(const src of paths) {
    const f = src.slice('public/'.length);
    if(!files.has(f)) {
      absent.push(src);
      continue;
    }
    const blob = gitFiles.get(src);
    const size = files.get(f).bytes;
    const hash = size === blob.bytes ? createHash(gitFormat).update(`blob ${size}\0`).update(readFileSync(join(args.dist, f))).digest('hex') : null;
    if(hash === blob.oid) {
      same.push(f);
      if(['assets-tree', 'changelogs-tree', 'root-file-if-not-already-emitted'].includes(group)) publicCopies.set(f, src);
    } else differs.push(f);
  }
  return {tracked: totals(paths, gitFiles), samePathSameBytes: totals(same), samePathDifferentBytes: totals(differs), absentInArtifact: totals(absent, gitFiles),
    sampleMatches: same.slice(0, 8), sampleDifferences: differs.slice(0, 12), sampleAbsent: absent.slice(0, 12)};
}
const publicAssets = {workflow: workflowFile, workflowCopyStep: evidence(workflowFile, /name: Copy public static assets into dist/),
  viteCopyPublicDirFalse: evidence('vite.config.ts', /copyPublicDir: false/), trackedPublic: totals(publicPaths, gitFiles),
  trackedByExtension: byExtension(publicPaths, gitFiles), byWorkflowCopyRule: Object.fromEntries([...copyGroups].map(([group, paths]) => [group, copyGroup(group, paths)])),
  actualTrees: Object.fromEntries(['assets', 'changelogs'].map((dir) => [dir, totals([...files.keys()].filter((f) => f.startsWith(`${dir}/`)))])),
  eligibleSamePathSameBytes: totals(publicCopies.keys())};

const vendor = 'src/vendor/widget-sandbox';
const mappedOutputs = (path) => withBytes(sourceIndex.get(path) ?? []);
const virtualOutputs = [...files.keys()].filter((f) => posix.basename(f).startsWith('_virtual_'));
const generators = {
  widgetSandbox: {script: 'scripts/widget-sandbox-plugin.mjs', options: `${vendor}/scripts/sandbox-build.ts`,
    configured: [
      {id: 'virtual:sandbox-bundle', entry: `${vendor}/src/sandbox/index.ts`},
      {id: 'virtual:renderer-bundle', entry: `${vendor}/src/renderer/renderer.ts`, mappedConsumer: mappedOutputs(`${vendor}/src/host/iframe-renderer.ts`)},
      {id: 'virtual:frame-bundle', entry: `${vendor}/src/renderer/frame-runtime.ts`, mappedConsumer: mappedOutputs(`${vendor}/src/host/frame-renderer.ts`)}
    ], namedOutputs: withBytes(virtualOutputs), metafileShipped: false},
  settingsSearch: {script: 'scripts/settings-search-plugin.mjs', generator: 'src/scripts/generate_settings_search.js',
    inputs: ['src/components/solidJsTabs/tabs.ts', 'src/scripts/in/settings-links.csv', 'transitively indexed settings tabs'],
    generated: 'src/lib/settingsSearch/generated.ts', mappedOutputs: mappedOutputs('src/lib/settingsSearch/generated.ts')},
  inlineScripts: {script: 'scripts/inline-scripts-plugin.ts', inputs: inlineSource.map(({attrs}) => attrs['data-inline'] ?? 'index.html'),
    output: htmlFile, sameInlineTagCount: inlineSource.length === inlineOutput.length, metafileShipped: false},
  mainWorkerCodeCache: {plugin: 'workerCodeCachePlugin', config: 'vite.config.ts', input: 'src/lib/mainWorker/index.worker.ts',
    stubOutputs: withBytes(workerLike.filter(({kind}) => kind === 'code-cache-stub').map(({file}) => file))},
  chunking: {config: 'vite.config.ts', plugin: 'bootChunkPlugin', modulePreloadLimit: Number(/const MODULE_PRELOAD_LIMIT = (\d+)/.exec(source('vite.config.ts'))?.[1]) || null}
};

const chunkInventory = Object.fromEntries([...graph].map(([f, c]) => [f, {
  bytes: files.get(f).bytes, ...(c.static.length ? {static: c.static} : {}), ...(c.dynamic.length ? {dynamic: c.dynamic} : {}),
  ...(c.computedImports ? {computedImports: c.computedImports} : {}), ...(c.map ? {map: c.map} : {})
}]));
const unresolved = [...graph].flatMap(([from, c]) => c.unresolved.map((edge) => ({from, ...edge})));
const preloadCoverage = [...graph].flatMap(([from, c]) => c.preloads.filter((p) => !p.supported || !p.forImports.length).map((p) => ({from, ...p})));
const allMaps = [...files.keys()].filter((f) => f.endsWith('.map'));
const mapAttribution = Map.groupBy(graph.keys(), (f) => {
  const map = graph.get(f).map;
  return !map ? 'noUsableMap' : map.trackedSources ? 'mappedWithTrackedSource' : 'mappedWithoutTrackedSource';
});
const report = {schemaVersion: 1, commit, provenance, artifact: {total: totals(files.keys()), byExtension: byExtension(files.keys()), html, startup,
  graph: {javascript: totals(graph.keys()), chunks: chunkInventory, parseFailures, unresolved,
    computedImportSites: [...graph.values()].reduce((sum, c) => sum + (c.computedImports ?? 0), 0),
    modulePreloadCallSites: [...graph.values()].reduce((sum, c) => sum + c.preloads.length, 0),
    unrecognizedOrUnpairedPreloads: preloadCoverage},
  sourceMaps: {all: totals(allMaps), jsOutputsWithMap: totals([...graph].filter(([, c]) => c.map).map(([f]) => f)),
    jsOutputAttribution: Object.fromEntries(['mappedWithTrackedSource', 'mappedWithoutTrackedSource', 'noUsableMap'].map((key) => [key, totals(mapAttribution.get(key) ?? [])])),
    filesWithoutSiblingOutput: allMaps.filter((f) => !files.has(f.slice(0, -4))), mapProblems, uniqueNamedSources: sourceIndex.size,
    sourcePathEvidenceOnly: true}, stylesheets, workers, serviceWorker, publicAssets, generators}};

function writeJson(output, object) {
  const json = JSON.stringify(object, null, 2) + '\n';
  if(output) writeFileSync(output, json);
  else process.stdout.write(json);
}
if(args['inventory-out']) writeJson(args['inventory-out'], {schemaVersion: 1, commit, files: [...files].map(([path, info]) => {
  const sources = sourcesByFile.get(path.endsWith('.map') ? path.slice(0, -4) : path) ?? [];
  return {path, ...info, kind: path.endsWith('.map') ? 'source-map' : js(path) ? 'javascript' : css(path) ? 'stylesheet' : path.endsWith('.html') ? 'html' : 'asset',
    sources, trackedSourceKeys: trackedSourceKeys(sources), ...(publicCopies.has(path) ? {publicSource: publicCopies.get(path)} : {})};
})});
if(ownerLedger) {
  const ownership = new Map([...ownerLedger.files, ...ownerLedger.gateFiles].map((row) => [row.path, row]));
  const chunks = [...graph.keys()].map((path) => {
    const keys = trackedSourceKeys(sourcesByFile.get(path) ?? []);
    if(publicCopies.has(path)) keys.push(publicCopies.get(path));
    const rows = keys.map((key) => ownership.get(key));
    const knownOwners = sorted(rows.flatMap((row) => row?.owner ? [row.owner] : []));
    const map = graph.get(path).map;
    return {path, bytes: files.get(path).bytes, knownOwners, knownCategories: sorted(rows.flatMap((row) => row?.owner && row.category ? [row.category] : [])),
      unmatchedSourceKeys: sorted(keys.filter((key) => !ownership.get(key)?.owner)),
      mapEvidence: !map ? 'no-usable-map' : map.trackedSources ? 'mapped-with-join-keys' : 'mapped-without-join-keys'};
  });
  const totalsWhere = (predicate) => totals(chunks.filter(predicate).map((chunk) => chunk.path));
  const categories = sorted(chunks.flatMap((chunk) => chunk.knownCategories));
  writeJson(args['owner-out'], {schemaVersion: 1, commit, javascript: {
    noKnownOwner: totalsWhere((chunk) => !chunk.knownOwners.length),
    oneKnownOwner: totalsWhere((chunk) => chunk.knownOwners.length === 1),
    multipleKnownOwners: totalsWhere((chunk) => chunk.knownOwners.length > 1),
    byKnownCategory: Object.fromEntries(categories.map((category) => [category, totalsWhere((chunk) => chunk.knownCategories.includes(category))])),
    chunks
  }});
}
writeJson(args.out, report);
if(args['check-local-edges']) {
  const missing = unresolved.filter((edge) => edge.type === 'missing-local');
  for(const file of html.missingLocalRuntimeTags) console.error(`index.html missing local target: ${file}`);
  for(const {from, kind, spec} of missing) console.error(`${from} missing local ${kind} target: ${spec}`);
  for(const {from} of preloadCoverage.filter((p) => !p.supported)) console.error(`${from}: unsupported Vite preload expression`);
  for(const {path, error} of [...parseFailures, ...mapProblems]) console.error(`${path}: ${error}`);
  if(html.missingLocalRuntimeTags.length || missing.length || preloadCoverage.some((p) => !p.supported) || parseFailures.length || mapProblems.length) process.exitCode = 1;
}
