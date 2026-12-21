#!/usr/bin/env node
// Frozen row integrity and file↔blueprint join. This is inventory, not migration credit.
import {createHash} from 'node:crypto';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {basename, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {scan} from './p6-boundary-scan.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => readFileSync(join(root, path), 'utf8');
const data = path => JSON.parse(read(path));
const sha = text => createHash('sha256').update(text).digest('hex');
const basenameNoExtension = path => basename(path).replace(/\.[^.]+$/, '');
const inventoryPath = 'docs/plugin-p6-a-files.json';
const ledgerPath = 'docs/plugin-p6-a-ledger.json';
const frozen = data('docs/plugin-p6-a-baseline.json');
const {blueprint, ci} = frozen;
const p5 = data(blueprint.path).rows;
const annex = data(blueprint.mergedAnnex.path);
const inventory = data(inventoryPath);
const files = [...inventory.files, ...(inventory.gateFiles ?? [])];
const sorted = values => [...new Set(values)].sort();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const invariant = (condition, message) => {
  if(!condition) throw new Error(message);
};
const mapUnique = (list, getId, label) => {
  const out = new Map();
  for(const item of list) {
    const id = getId(item);
    invariant(typeof id === 'string' && id.length && !out.has(id), `${label}: missing or duplicate id ${id}`);
    out.set(id, item);
  }
  return out;
};
const byPath = mapUnique(files, file => file.path, 'owner inventory');
const byMergedId = mapUnique(annex.rows, row => row.originalId, 'merged annex');

function checkFrozenInputs() {
  invariant(sha(read(blueprint.path)) === blueprint.sha256, 'frozen P5 coverage content changed');
  invariant(sha(read(blueprint.mergedAnnex.path)) === blueprint.mergedAnnex.sha256, 'frozen merged annex content changed');
  invariant(annex.coverageSha256 === blueprint.sha256, 'merged annex does not match frozen P5 blueprint');
  invariant(p5.length === blueprint.rows && p5.length === mapUnique(p5, row => row.blueprintId, 'P5 blueprint').size, 'P5 blueprint count changed');
  invariant(byMergedId.size === blueprint.mergedAnnex.rows && same(sorted(byMergedId.keys()), sorted(p5.filter(row => row.status === 'merged').map(row => row.blueprintId))), 'merged IDs differ from P5');
  const workflow = read(ci.workflow);
  const testBlock = workflow.split('- name: Plugin kernel test suite\n')[1]?.split(/\n\s*- name:/)[0];
  invariant(testBlock?.includes('pnpm exec vitest run'), 'baseline Vitest invocation missing');
  const current = [...testBlock.matchAll(/^\s+(src\/tests\/\S+\.test\.[cm]?[jt]sx?)(?=\s|$)/gm)].map(match => match[1]);
  const required = ci.vitest.files.map(test => test.path);
  invariant(same(current.filter(test => required.includes(test)), required), 'baseline Vitest file missing, duplicated or reordered');
  for(const test of required) invariant(byPath.has(test), `frozen test has no file owner: ${test}`);
}

function batchForRow({group, layer, blueprintId}) {
  if(layer === 'kernel' || group === 'ui.shell' || group === 'ui.dev') return 'B';
  if(layer === 'domain') {
    if(group === 'domain.api') return 'C';
    if(/\.(account|chats|users|dialogs)$/.test(group)) return 'D1';
    if(/\.(messages|files)$/.test(group)) return 'D2';
    if(/\.(stickers|notifications|settings|helpers)$/.test(group)) return 'D3';
    return 'D4';
  }
  if(/^ui\.(sidebar|settings|theme)/.test(group)) return 'E1';
  if(/^ui\.(chat|renderer|composer|emoticons|foldersForum)$/.test(group)) return 'E2';
  if(/^ui\.(popups|media)$/.test(group)) return 'E3';
  if(blueprintId === 'renderer.a2ui') return 'E2';
  return 'E4';
}

const componentStyles = /\.(?:s?css)$/;
const sourceFile = /\.[cm]?[jt]sx?$/;
const firstParty = path => /^src\/(?:components|lib|stores|pages|helpers|hooks|environment|config|plugin|scss|shell|platform|shared)\//.test(path);
const isDeclaration = path => /(?:\.d\.[cm]?ts|\.d\.scss\.ts)$/.test(path);
// Group only to triage the queue. A grouping key is not a replacement for one owner per file.
function cohort(path) {
  const pieces = path.split('/');
  if(pieces[1] === 'components') return pieces.length > 3 ? pieces.slice(1, 3).join('/') : `components/${basenameNoExtension(path)}`;
  if(pieces[2] === 'appManagers' && pieces[1] === 'lib') {
    if(pieces[3] === 'utils') return pieces.length > 5 ? pieces.slice(1, 5).join('/') : `lib/appManagers/utils/${basenameNoExtension(path)}`;
    return `lib/appManagers/${basenameNoExtension(path)}`;
  }
  if(pieces[1] === 'plugin') {
    if(pieces[2] === 'plugins' && pieces.length >= 5) return pieces.slice(1, 4).join('/');
    return pieces.length > 3 ? pieces.slice(1, 3).join('/') : `plugin/${basenameNoExtension(path)}`;
  }
  if(/^src\/(?:pages|stores)\//.test(path)) return pieces.length > 3 ? pieces.slice(1, 3).join('/') : `${pieces[1]}/${basenameNoExtension(path)}`;
  if(/^src\/(?:lib|helpers|hooks)\//.test(path)) return pieces.length > 3 ? pieces.slice(1, 3).join('/') : `${pieces[1]}/${basenameNoExtension(path)}`;
  return pieces.length > 2 ? pieces.slice(1, -1).join('/') : path;
}
const needsBlueprint = file => !isDeclaration(file.path) && (file.path === 'sw.ts' || file.path === 'index.html' || file.path === 'src/index.ts' ||
  firstParty(file.path) && (sourceFile.test(file.path) || componentStyles.test(file.path)) && !['third-party', 'generated'].includes(file.category));
const a2uiClient = 'src/plugin/plugins/a2ui/';
const extensionPlans = [
  {id:'intelligent-ui/m1h-mixed-envelope', owns:['catalog.ts','dynamic.ts','envelope.ts','envelopeView.ts','expr.ts','htmlBlock.ts','pointer.ts','surface.ts'].map(p => a2uiClient + p),
    behavior:'Mixed envelope Markdown/A2UI/HTML mount; binding/Repeat; scoped sandbox submit; preservation of focus and draft on inline updates',
    test:['src/tests/pluginIntelligentUIM1H.test.tsx','docs/plugin-intelligentui-m1h.md','docs/plugin-intelligentui-m3-fixture-fix.md']},
  {id:'intelligent-ui/m2-remote-actions-and-state', owns:['index.ts','m2Adapter.ts','m2Client.ts','m2Source.ts','m2Sse.ts','stateStore.ts'].map(p => a2uiClient + p),
    behavior:'Adapter source load, silent action ACK, live SSE in-place updates, dispose/resume, and account/message isolation',
    test:['src/tests/pluginIntelligentUIM2.test.tsx','src/tests/pluginIntelligentUIM2Adapter.test.tsx','docs/plugin-intelligentui-m2-e2e.md']}
];

function oldRow(row) {
  const merged = byMergedId.get(row.blueprintId);
  const directoryEvidence = {};
  const referenced = row.files.flatMap(path => {
    if(byPath.has(path)) return [byPath.get(path)];
    // P5 has one 2FA directory anchor. Expand the directory to managed exact paths;
    // do not treat the directory itself as file ownership or independent test proof.
    const descendants = files.filter(file => file.path.startsWith(path + '/'));
    invariant(descendants.length, `${row.blueprintId}: no owner record for frozen evidence ${path}`);
    directoryEvidence[path] = sorted(descendants.map(file => file.path));
    return descendants;
  });
  const probed = (merged?.originalAttributionEvidence?.codeChecks ?? []).map(check => check.path).filter(path => byPath.has(path));
  const directEvidence = row.blueprintId === 'renderer.a2ui' ? [a2uiClient + 'index.ts', 'src/plugin/tweb/PluginMessageMount.tsx'] : [];
  const plugins = row.plugins.filter(id => id !== 'app-bridge');
  const inferred = plugins.includes(row.blueprintId) ? `plugin:${row.blueprintId}` :
    plugins.length === 1 ? `plugin:${plugins[0]}` : referenced[0]?.owner;
  const namedTests = [...row.evidence.matchAll(/src\/tests\/[\w/.-]+\.test\.[jt]sx?/g)].map(match => match[0]).filter(path => byPath.has(path));
  const decision = merged?.proposed.disposition ?? (row.status === 'dropped' ? 'audit-p5-dropped' : 'audit-implemented');
  return {
    blueprintId: row.blueprintId,
    p5: Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'blueprintId')),
    decision,
    owner: merged?.proposed.ownerId ?? inferred,
    ownerEvidence: merged ? 'proposed; unique implementation owner still to be verified' : 'P5 wiring/file owner; revalidate implementation ownership',
    sourceBefore: sorted([...referenced.map(file => file.path), ...directEvidence]),
    ...(Object.keys(directoryEvidence).length ? {directoryEvidence} : {}),
    investigationPaths: sorted(probed),
    sourceAfter: null,
    proposedSourceAfter: merged?.proposed.ownerPath ?? null,
    consumers: {p5PluginParticipants: row.plugins, slotIds: row.slots, serviceTokens: row.services, staticModuleIndex:'moduleConsumers[sourceBefore path]', completeness:'P5 contract/wiring evidence plus observed inbound literal module edges; not an exhaustive runtime trace'},
    batch: merged?.proposed.batch ?? batchForRow(row),
    removalProof: null,
    test: {knownP5References: sorted(namedTests), proposed: merged?.proposed.acceptance ?? [row.status === 'dropped' ? 'Prove release-profile reachability, replacement and approval before retirement' : 'Replay original behavior; disable/uninstall/reinstall and prove no legacy fallback']},
    reviewer: null,
    status: decision === 'retire' ? 'retirement-pending-approval' : row.status === 'dropped' ? 'dropped-pending-reachability-review' : 'unmigrated',
    ...(merged ? {mergedAnnexSeq: merged.seq, mergedEvidenceQuality: merged.originalAttributionEvidence.verification} : {})
  };
}

function initialise() {
  const rows = p5.map(oldRow);
  const extensions = [];
  const fileToRows = new Map();
  const link = (path, id) => {
    invariant(byPath.has(path), `${id}: no file owner for ${path}`);
    if(!fileToRows.has(path)) fileToRows.set(path, new Set());
    fileToRows.get(path).add(id);
  };
  for(const row of rows) for(const path of row.sourceBefore) link(path, row.blueprintId);
  for(const plan of extensionPlans) {
    const id = blueprint.p6ExtensionIdPrefix + plan.id;
    const sourceBefore = sorted(plan.owns);
    for(const path of sourceBefore) link(path, id);
    extensions.push({id, owner:'plugin:a2ui / 妍', batch:'E2', relatedP5Ids:['renderer.a2ui'], decision:'audit-expanded-behavior', sourceBefore, sourceAfter:null,
      behavior:plan.behavior, test:plan.test, removalProof:null, reviewer:null, status:'unmigrated'});
  }
  const groups = new Map();
  for(const file of files) {
    if(!needsBlueprint(file) || fileToRows.has(file.path)) continue;
    const id = blueprint.p6ExtensionIdPrefix + cohort(file.path);
    if(!groups.has(id)) groups.set(id, []);
    groups.get(id).push(file);
    link(file.path, id);
  }
  for(const [id, group] of groups) {
    extensions.push({id,
      // These are review cohorts with per-file owners in the joined inventory, not a unique plugin decision.
      currentFileOwners:sorted(group.map(file => file.owner)), candidateBatches:sorted(group.map(file => file.batch)), decision:'triage-unmapped-file-behavior',
      sourceBefore:sorted(group.map(file => file.path)), sourceAfter:null, status:'unmigrated', removalProof:null, reviewer:null,
      behavior:'Enumerate and replay independently observable behavior at each file’s registered entry; identify shared code and split/refine this cohort before migration.', test:[]});
  }
  const inverse = Object.fromEntries([...fileToRows.keys()].sort().map(path => [path, sorted(fileToRows.get(path))]));
  return {
    version:1, snapshot:frozen.release.commit, inventoryPath, frozenBlueprintPath:blueprint.path, mergedAnnexPath:blueprint.mergedAnnex.path,
    policy:'P5 evidence and P6 extension are separate. Source paths link to file owner/entry/behavior; triage cohorts and proposed dispositions are not completed migrations. Non-product tooling, docs, vendor, generated files and standalone static assets need owners, not artificial blueprint rows.',
    totals:{frozenRows:rows.length, extensions:extensions.length, fileRecords:files.length, linkedPaths:fileToRows.size, productFileRecords:files.filter(needsBlueprint).length},
    rows, extensions:extensions.sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0), fileToRows:inverse
  };
}

function renderLedger({rows, extensions, fileToRows, moduleConsumers, ...header}) {
  const values = list => list.map(value => `    ${JSON.stringify(value)}`).join(',\n');
  const keyed = map => Object.entries(map).map(([key,value]) => `    ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(',\n');
  return `${JSON.stringify(header, null, 2).slice(0,-2)},\n  "rows": [\n${values(rows)}\n  ],\n  "extensions": [\n${values(extensions)}\n  ],\n  "fileToRows": {\n${keyed(fileToRows)}\n  },\n  "moduleConsumers": {\n${keyed(moduleConsumers)}\n  }\n}\n`;
}

function collectConsumers(current) {
  const targets = new Set(current.rows.flatMap(row => row.sourceBefore));
  const links = new Map([...targets].sort().map(path => [path, new Set()]));
  for(const {target, file, phase, form} of scan(root).edges) {
    if(file !== target) links.get(target)?.add(JSON.stringify([file, phase, form]));
  }
  return Object.fromEntries([...links].map(([path, entries]) => [path, [...entries].sort().map(item => JSON.parse(item))]));
}

try {
  checkFrozenInputs();
  const current = initialise();
  if(process.argv[2] === '--write-initial') {
    const path = join(root, ledgerPath);
    invariant(!existsSync(path) || !read(ledgerPath).trim() || process.argv.includes('--approved-replace-initial'), 'refusing to clobber reviewed ledger; --approved-replace-initial requires an explicit reviewed A-baseline update');
    current.moduleConsumers = collectConsumers(current);
    writeFileSync(path, renderLedger(current));
  } else if(process.argv[2] === '--check') {
    const {moduleConsumers, ...recorded} = data(ledgerPath);
    invariant(same(current, recorded), 'P6-A ledger no longer matches source inventory/frozen rows; review the joins and update the ledger deliberately');
    invariant(same(sorted(Object.keys(moduleConsumers)), sorted(current.rows.flatMap(row => row.sourceBefore))), 'static consumer index does not cover frozen source evidence');
    for(const [target, edges] of Object.entries(moduleConsumers)) {
      for(const [consumer, phase, form] of edges) {
        invariant(byPath.has(consumer) && target !== consumer && ['value','type'].includes(phase) && typeof form === 'string', `invalid consumer evidence: ${target} ← ${consumer}`);
      }
    }
  } else throw new Error('usage: node scripts/p6-a-ledger.mjs --check | --write-initial');
  console.log(`P6-A ledger: ${current.totals.frozenRows} frozen (${byMergedId.size} merged), ${current.totals.extensions} separate P6 extension cohorts, ${current.totals.linkedPaths}/${current.totals.fileRecords} files linked; ${current.totals.productFileRecords} first-party product files accounted for`);
} catch(error) {
  console.error(`P6-A ledger: ${error.message}`);
  process.exitCode = 1;
}
