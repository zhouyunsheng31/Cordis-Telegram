#!/usr/bin/env node
/*
 * Machine-readable plugin coverage report and gate for Cordis-Telegram P5.
 *
 * Reads the real source inventories (UI plugin ids, renderer plugin ids,
 * P3a/P5a/P5e domain plugin ids, service provider plugin ids + tokens, and the
 * built-in UI slot definitions) and validates docs/plugin-p5-coverage.json
 * against them.
 *
 * Usage:
 *   node scripts/plugin-coverage.mjs            # human-readable report
 *   node scripts/plugin-coverage.mjs --json     # JSON output
 *   node scripts/plugin-coverage.mjs --strict   # exit non-zero on any invalid row or warning
 *
 * Strict mode fails on: unknown plugin/slot/service references, invalid
 * status/layer, duplicate blueprint ids, missing/empty files or evidence,
 * missing blueprint-file evidence on disk, unimplemented reference on a
 * non-kernel implemented row, group/blueprint total mismatches, or any
 * built-in plugin/slot/service token that no coverage row references.
 */
import {readFileSync, existsSync, readdirSync} from 'node:fs';
import {resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const asJson = args.has('--json');

function read(rel) {
  return readFileSync(resolve(root, rel), 'utf8');
}
function exists(rel) {
  return existsSync(resolve(root, rel));
}
function extractIds(source, marker) {
  const start = source.indexOf(marker);
  if(start === -1) throw new Error(`marker not found: ${marker}`);
  const open = source.indexOf('[', start);
  const close = source.indexOf(']', open);
  const body = source.slice(open + 1, close);
  return [...body.matchAll(/'([^']+)'/g)].map((match) => match[1]);
}

const uiPluginIds = extractIds(read('src/plugin/plugins/ui/ids.ts'), 'export const UI_PLUGIN_IDS');
const extraRendererIds = extractIds(read('src/plugin/plugins/renderers/ids.ts'), 'export const EXTRA_RENDERER_PLUGIN_IDS');
const domainIds = extractIds(read('src/plugin/plugins/domains/ids.ts'), 'export const DOMAIN_PLUGIN_IDS');
const fineIds = extractIds(read('src/plugin/plugins/domains/fineIds.ts'), 'export const FINE_DOMAIN_PLUGIN_IDS');
const p5eIds = extractIds(read('src/plugin/plugins/domains/p5eIds.ts'), 'export const P5E_DOMAIN_PLUGIN_IDS');
const baseRendererIds = ['markdown', 'latex', 'a2ui'];

const defsDir = 'src/plugin/services/defs';
const defFiles = readdirSync(resolve(root, defsDir)).filter((file) => file.endsWith('.ts') && file !== 'index.ts');
const servicePluginIds = new Set();
const serviceTokens = new Set();
for(const file of defFiles) {
  const source = read(`${defsDir}/${file}`);
  for(const match of source.matchAll(/pluginId:\s*'((?:svc\.)[^']+)'/g)) servicePluginIds.add(match[1]);
  for(const match of source.matchAll(/export const [A-Z0-9_]+ = '([a-z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9_-]+)+)' as const;/g)) {
    const token = match[1];
    if(!token.startsWith('svc.')) serviceTokens.add(token);
  }
}
// Fallback service plugin ids when definitions derive pluginId programmatically
for(const id of ['svc.storage', 'svc.network', 'svc.state', 'svc.settings', 'svc.account', 'svc.users', 'svc.chats', 'svc.messages', 'svc.files']) servicePluginIds.add(id);
const knownServicePlugins = [...servicePluginIds].sort();

const typesSource = read('src/plugin/ui/types.ts');
const defsStart = typesSource.indexOf('export const BUILTIN_UI_SLOT_DEFINITIONS');
if(defsStart === -1) throw new Error('BUILTIN_UI_SLOT_DEFINITIONS not found');
const slotSource = typesSource.slice(defsStart);
const slotIds = [...slotSource.matchAll(/name:\s*'([^']+)'/g)].map((match) => match[1]);
const slotSet = new Set(slotIds);
const tokenSet = new Set(serviceTokens);
const kernelServiceTokens = new Set(['messageRenderers', 'app.rootScope', 'app.managers', 'app.events', 'app.lang']);

const allPluginIds = new Set([
  'app-bridge',
  ...baseRendererIds,
  ...extraRendererIds,
  ...domainIds,
  ...fineIds,
  ...p5eIds,
  ...knownServicePlugins,
  ...uiPluginIds
]);

const coveragePath = 'docs/plugin-p5-coverage.json';
if(!exists(coveragePath)) {
  console.error(`coverage table missing: ${coveragePath}`);
  process.exit(1);
}
const coverage = JSON.parse(read(coveragePath));
const rows = coverage.rows || [];
const errors = [];
const warnings = [];

const seen = new Set();
const validStatuses = new Set(['implemented', 'merged', 'dropped']);
const validLayers = new Set(['kernel', 'domain', 'ui']);
const summary = {};
const layerCounts = {kernel: 0, domain: 0, ui: 0};
const referencedPlugins = new Set();
const referencedSlots = new Set();
const referencedServices = new Set();

for(const row of rows) {
  const id = row.blueprintId || '(missing blueprintId)';
  if(!row.blueprintId) errors.push('row without blueprintId');
  if(seen.has(row.blueprintId)) errors.push(`duplicate blueprintId ${row.blueprintId}`);
  seen.add(row.blueprintId);
  if(!validStatuses.has(row.status)) errors.push(`${id}: invalid status "${row.status}"`);
  if(!validLayers.has(row.layer)) errors.push(`${id}: invalid layer "${row.layer}"`);
  else layerCounts[row.layer]++;
  const group = row.group || '(none)';
  summary[group] ??= {implemented: 0, merged: 0, dropped: 0, total: 0};
  summary[group][row.status] = (summary[group][row.status] || 0) + 1;
  summary[group].total++;

  if(!Array.isArray(row.files) || row.files.length === 0) {
    errors.push(`${id}: missing files evidence`);
  } else {
    for(const file of row.files) {
      if(typeof file !== 'string' || !file) errors.push(`${id}: invalid file entry`);
      else if(!exists(file)) errors.push(`${id}: evidence file missing on disk: ${file}`);
    }
  }
  if(typeof row.evidence !== 'string' || !row.evidence.trim()) errors.push(`${id}: missing evidence/note`);

  for(const plugin of row.plugins || []) {
    if(!allPluginIds.has(plugin)) errors.push(`${id}: unknown plugin "${plugin}"`);
    referencedPlugins.add(plugin);
  }
  for(const slot of row.slots || []) {
    if(!slotSet.has(slot)) errors.push(`${id}: unknown slot "${slot}"`);
    referencedSlots.add(slot);
  }
  for(const service of row.services || []) {
    if(!tokenSet.has(service) && !kernelServiceTokens.has(service)) errors.push(`${id}: unknown service "${service}"`);
    referencedServices.add(service);
  }

  const hasRef = (row.plugins?.length || 0) + (row.slots?.length || 0) + (row.services?.length || 0) > 0;
  if(row.status === 'implemented' && row.layer !== 'kernel' && !hasRef) {
    errors.push(`${id}: implemented row must reference at least one plugin, slot or service`);
  }
  if(row.status === 'implemented' && row.plugins?.length) {
    for(const plugin of row.plugins) {
      if(!allPluginIds.has(plugin)) errors.push(`${id}: implemented plugin "${plugin}" is not an active built-in plugin`);
    }
  }
  if(row.status === 'merged' && !row.note) {
    errors.push(`${id}: merged row must explain its merge target/reason in note`);
  }
  if(row.status === 'dropped' && !row.note) {
    errors.push(`${id}: dropped row must explain why in note`);
  }
}

// Blueprint totals declared in summary/groups must match rows.
if(coverage.summary) {
  if(typeof coverage.summary.blueprintTotal === 'number' && coverage.summary.blueprintTotal !== rows.length) {
    errors.push(`summary.blueprintTotal ${coverage.summary.blueprintTotal} != rows ${rows.length}`);
  }
  for(const key of ['kernel', 'domain', 'ui']) {
    if(typeof coverage.summary[key] === 'number' && coverage.summary[key] !== layerCounts[key]) {
      errors.push(`summary.${key} ${coverage.summary[key]} != layer rows ${layerCounts[key]}`);
    }
  }
}
for(const [group, meta] of Object.entries(coverage.groups || {})) {
  const actual = (summary[group] || {total: 0}).total;
  if(typeof meta.total === 'number' && meta.total !== actual) {
    errors.push(`group "${group}" total ${meta.total} != rows ${actual}`);
  }
}
for(const [group, stats] of Object.entries(summary)) {
  if(coverage.groups && !(group in coverage.groups)) errors.push(`group "${group}" is not declared in groups`);
}

// Cross-inventory checks: every active built-in plugin, slot and service token must be referenced.
for(const plugin of [...allPluginIds].sort()) {
  if(!referencedPlugins.has(plugin)) warnings.push(`built-in plugin "${plugin}" is not referenced by any coverage row`);
}
for(const slot of [...slotIds].sort()) {
  if(!referencedSlots.has(slot)) warnings.push(`UI slot "${slot}" is not referenced by any coverage row`);
}
for(const token of [...serviceTokens].sort()) {
  if(!referencedServices.has(token)) warnings.push(`service token "${token}" is not referenced by any coverage row`);
}

const counts = {
  builtinPlugins: 1 + knownServicePlugins.length + baseRendererIds.length + extraRendererIds.length + uiPluginIds.length,
  servicePlugins: knownServicePlugins.length,
  services: serviceTokens.size,
  domainPlugins: domainIds.length + fineIds.length + p5eIds.length,
  uiPlugins: uiPluginIds.length,
  rendererPlugins: baseRendererIds.length + extraRendererIds.length,
  slots: slotIds.length,
  coverageRows: rows.length,
  layerCounts,
  groups: summary,
  statuses: rows.reduce((acc, row) => {
    acc[row.status] = (acc[row.status] || 0) + 1;
    return acc;
  }, {})
};

const report = {ok: errors.length === 0, errors, warnings, counts};

if(asJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log('Cordis-Telegram plugin coverage (P5 full blueprint: kernel 16 + domain 114 + UI 170)');
  console.log(`  built-in active plugins : ${counts.builtinPlugins}`);
  console.log(`    service plugins       : ${counts.servicePlugins} (tokens: ${counts.services})`);
  console.log(`    message renderers     : ${counts.rendererPlugins}`);
  console.log(`    UI slot plugins       : ${counts.uiPlugins}`);
  console.log(`    domain plugins        : ${counts.domainPlugins} (P3a + P5a + P5e)`);
  console.log(`  UI slots                : ${counts.slots}`);
  console.log(`  coverage rows           : ${counts.coverageRows} (kernel ${layerCounts.kernel} / domain ${layerCounts.domain} / ui ${layerCounts.ui})`);
  for(const [group, stats] of Object.entries(summary)) {
    console.log(`    ${group}: implemented=${stats.implemented} merged=${stats.merged} dropped=${stats.dropped} total=${stats.total}`);
  }
  if(warnings.length) {
    console.log(`  warnings (${warnings.length}):`);
    for(const warning of warnings) console.log(`    - ${warning}`);
  }
  if(errors.length) {
    console.error(`  errors (${errors.length}):`);
    for(const error of errors) console.error(`    - ${error}`);
  } else {
    console.log('  status: OK');
  }
}

if(errors.length || (args.has('--strict') && warnings.length)) process.exit(1);
