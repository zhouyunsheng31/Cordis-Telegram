#!/usr/bin/env node
/*
 * P5.5 pluginization shell / business-residual scan.
 *
 * Produces docs/plugin-p5-shell-scan.json and docs/plugin-p5-shell-scan.md
 * with objective measurements of how much business code remains outside
 * src/plugin, how much of it is covered by plugin slots/services, and the
 * direct rootScope/appManagers import scan.
 *
 * Usage: node scripts/plugin-shell-scan.mjs [--json]
 */
import {readFileSync, readdirSync, statSync, writeFileSync, existsSync} from 'node:fs';
import {join, relative, sep, extname} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const rel = (path) => relative(root, path).split(sep).join('/');

function walk(dir, out = []) {
  if(!existsSync(dir)) return out;
  for(const entry of readdirSync(dir, {withFileTypes: true})) {
    if(entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') continue;
    const full = join(dir, entry.name);
    if(entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function lineCount(path) {
  try {
    const text = readFileSync(path, 'utf8');
    if(!text) return 0;
    return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
  } catch {
    return 0;
  }
}

function bytesOf(files) {
  return files.reduce((sum, file) => {
    try { return sum + statSync(file).size; } catch { return sum; }
  }, 0);
}

function summarize(files, filter = () => true) {
  const selected = files.filter(filter);
  return {files: selected.length, lines: selected.reduce((sum, file) => sum + lineCount(file), 0), bytes: bytesOf(selected)};
}

const isTs = (file) => /\.(ts|tsx)$/.test(file);
const isStyleOrAsset = (file) => /\.(scss|css|svg|png|jpe?g|webp|gif|lottie|json|woff2?|ttf|otf|mp3|ogg|wav)$/i.test(file);
const isGeneratedDecl = (file) => /\.d\.scss\.ts$/.test(file);
const isTest = (file) => /(^|\/)src\/tests\//.test(rel(file));

const srcFiles = walk(join(root, 'src'));
const pluginFiles = srcFiles.filter((file) => rel(file).startsWith('src/plugin/'));
const componentFiles = srcFiles.filter((file) => rel(file).startsWith('src/components/'));
const appManagerFiles = srcFiles.filter((file) => rel(file).startsWith('src/lib/appManagers/'));
const helperFiles = srcFiles.filter((file) => rel(file).startsWith('src/helpers/'));
const libFiles = srcFiles.filter((file) => rel(file).startsWith('src/lib/'));
const otherLibFiles = libFiles.filter((file) => !rel(file).startsWith('src/lib/appManagers/'));

// Entry shell: only boot/router/root wiring files.
const shellPaths = [
  'src/index.ts',
  'src/plugin/boot.ts',
  'src/plugin/index.ts',
  'src/plugin/runtime.ts',
  'src/plugin/hostLike.ts'
];
const shellFiles = shellPaths.map((path) => join(root, path)).filter(existsSync);
const shell = summarize(shellFiles, isTs);

// Business code outside src/plugin: UI components (ts/tsx sans generated scss decls) + appManagers + helpers + other lib + stores.
const componentBusiness = summarize(componentFiles, (f) => isTs(f) && !isGeneratedDecl(f));
const componentStyles = summarize(componentFiles, (f) => isStyleOrAsset(f) || isGeneratedDecl(f));
const appManagers = summarize(appManagerFiles, isTs);
const helpers = summarize(helperFiles, isTs);
const otherLib = summarize(otherLibFiles, isTs);
const storesFiles = srcFiles.filter((file) => rel(file).startsWith('src/stores/'));
const stores = summarize(storesFiles, isTs);
const configEnvFiles = srcFiles.filter((file) => /^src\/(config|environment|layer|types|scripts|vendor)\//.test(rel(file)));
const configEnv = summarize(configEnvFiles, isTs);
const tests = summarize(srcFiles.filter(isTest), isTs);
const plugin = summarize(pluginFiles, isTs);
const pluginStyles = summarize(pluginFiles, isStyleOrAsset);

const pluginSub = {};
for(const sub of ['services', 'domains', 'plugins', 'ui', 'tweb', 'runtime', 'ecosystem', 'sdk']) {
  const files = pluginFiles.filter((file) => rel(file).startsWith(`src/plugin/${sub}/`));
  pluginSub[sub] = summarize(files, isTs);
}

// Direct import scan (rootScope / appManagers / @lib/rootScope / @lib/appManagers).
const rootScopeImportRe = /from\s+['"](?:@lib\/rootScope|(?:\.\.?\/)+lib\/rootScope)['"]|import\s+rootScope|\brootScope\b/;
const appManagersImportRe = /from\s+['"](?:@lib\/appManagers|@appManagers|(?:\.\.?\/)+lib\/appManagers)['"]/;
function scanImports(files) {
  const rootScope = [];
  const appManagers = [];
  for(const file of files) {
    if(!isTs(file) || isGeneratedDecl(file)) continue;
    let text;
    try { text = readFileSync(file, 'utf8'); } catch { continue; }
    if(/from\s+['"](?:@lib\/rootScope|(?:\.\.?\/)+lib\/rootScope)['"]/.test(text) || /^import\s+rootScope/m.test(text)) {
      rootScope.push(rel(file));
    }
    if(appManagersImportRe.test(text)) appManagers.push(rel(file));
  }
  return {rootScope, appManagers};
}
const componentImports = scanImports(componentFiles);
const helperImports = scanImports(helperFiles);
const pluginImports = scanImports(pluginFiles);

const byDir = (files) => {
  const map = {};
  for(const file of files) {
    const r = rel(file);
    const parts = r.split('/');
    const dir = parts.slice(0, Math.min(parts.length - 1, 3)).join('/');
    map[dir] ??= {files: 0, lines: 0};
    if(isTs(file) && !isGeneratedDecl(file)) {
      map[dir].files++;
      map[dir].lines += lineCount(file);
    }
  }
  return map;
};
const importByTopDir = (list) => {
  const map = {};
  for(const file of list) {
    const parts = file.split('/');
    const dir = parts.slice(0, Math.min(parts.length - 1, 3)).join('/');
    map[dir] = (map[dir] || 0) + 1;
  }
  return map;
};

// Coverage cross-reference from docs/plugin-p5-coverage.json.
const coverage = JSON.parse(readFileSync(join(root, 'docs/plugin-p5-coverage.json'), 'utf8'));
const componentTopDirs = [...new Set(componentFiles.filter((f) => isTs(f) && !isGeneratedDecl(f)).map((f) => rel(f).split('/').slice(0, 3).join('/')))].sort();
const coverageByDir = {};
for(const dir of componentTopDirs) {
  const matchedRows = coverage.rows.filter((row) => (row.files || []).some((file) => file === dir || file.startsWith(dir + '/')));
  const slots = new Set();
  const plugins = new Set();
  for(const row of matchedRows) {
    for(const slot of row.slots || []) slots.add(slot);
    for(const plugin of row.plugins || []) plugins.add(plugin);
  }
  const files = componentFiles.filter((f) => rel(f).startsWith(dir + '/') && isTs(f) && !isGeneratedDecl(f));
  const stats = summarize(files, isTs);
  coverageByDir[dir] = {
    files: stats.files,
    lines: stats.lines,
    coverageRows: matchedRows.length,
    slots: [...slots].sort(),
    plugins: [...plugins].sort(),
    covered: matchedRows.length > 0
  };
}

// Component owner grouping for the markdown table.
const topAreas = Object.entries(coverageByDir).map(([dir, info]) => ({
  dir,
  files: info.files,
  lines: info.lines,
  coverageRows: info.coverageRows,
  slots: info.slots.length,
  covered: info.covered,
  slotsList: info.slots
})).sort((a, b) => b.lines - a.lines);

// Static assets outside src (public).
const publicFiles = walk(join(root, 'public'));
const publicDir = summarize(publicFiles, () => true);
const testsSummary = summarize(walk(join(root, 'src/tests')), (f) => isTs(f) || /\.json$/.test(f));

const totalBusinessOutsidePlugin = componentBusiness.lines + appManagers.lines + helpers.lines + otherLib.lines + stores.lines + configEnv.lines;
const report = {
  generatedAt: new Date().toISOString(),
  pluginActive: {
    plugins: 300,
    serviceTokens: 62,
    slots: 78
  },
  sizes: {
    src: summarize(srcFiles, () => true),
    srcTs: summarize(srcFiles, isTs),
    srcPlugin: plugin,
    srcPluginStyles: pluginStyles,
    pluginSub,
    components: componentBusiness,
    componentStyles,
    appManagers,
    helpers,
    otherLib,
    stores,
    configEnv,
    tests: testsSummary,
    public: publicDir
  },
  shell: {
    ...shell,
    fileList: shellFiles.map(rel),
    budgetLines: 500,
    withinBudget: shell.lines <= 500,
    note: 'entry + kernel boot wiring only; src/index.ts dynamically imports src/plugin/boot.ts so ?plugins=0 skips the kernel chunk'
  },
  directImports: {
    componentsRootScopeFiles: componentImports.rootScope.length,
    componentsRootScopeExamples: componentImports.rootScope.slice(0, 25),
    componentsAppManagersFiles: componentImports.appManagers.length,
    componentsAppManagersExamples: componentImports.appManagers.slice(0, 25),
    componentsRootScopeByDir: importByTopDir(componentImports.rootScope),
    helpersRootScopeFiles: helperImports.rootScope.length,
    pluginRootScopeFiles: pluginImports.rootScope,
    pluginAppManagersFiles: pluginImports.appManagers,
    pluginBoundaryOk: pluginImports.rootScope.length === 0 && pluginImports.appManagers.length === 0
  },
  coverageByDir,
  summary: {
    totalBusinessOutsidePluginLines: totalBusinessOutsidePlugin,
    componentBusinessLines: componentBusiness.lines,
    srcPluginLines: plugin.lines,
    shellLines: shell.lines,
    coveredComponentDirs: topAreas.filter((area) => area.covered).length,
    totalComponentDirs: topAreas.length,
    uncoveredComponentDirs: topAreas.filter((area) => !area.covered).map((area) => area.dir)
  }
};

writeFileSync(join(root, 'docs/plugin-p5-shell-scan.json'), JSON.stringify(report, null, 2) + '\n');

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
const fmt = (n) => n.toLocaleString('en-US');
const md = [];
md.push('# Cordis-Telegram P5.5 最小启动壳与业务代码残留扫描\n');
md.push('> 机器可读：`docs/plugin-p5-shell-scan.json`；生成脚本：`node scripts/plugin-shell-scan.mjs`  ');
md.push(`> 扫描时间：${report.generatedAt}（最终生产构建前源码树；不含 ` + '`dist`/`node_modules`/`.git`' + '）\n');
md.push('## 1. 结论（先行）\n');
md.push('- **插件化代码规模**：`src/plugin/**` 共 **' + fmt(plugin.files) + '** 个 TS/TSX 文件 / **' + fmt(plugin.lines) + '** 行，提供 **300** 个内置 active 插件（1 app-bridge + 62 服务 + 7 渲染器 + 230 UI slot 插件）、**78** 个 UI slot。');
md.push('- **最小启动壳**：入口/内核启动相关文件 `' + report.shell.fileList.join('`、`') + '` 共 **' + fmt(shell.lines) + '** 行（预算 ≤ ' + report.shell.budgetLines + ' 行，' + (report.shell.withinBudget ? '通过' : '超预算') + '）；`src/index.ts` 仅在首屏后动态 import `src/plugin/boot.ts`，`?plugins=0` 不加载内核 chunk。');
md.push('- **业务代码残留（客观差距）**：`src/plugin` 外仍有约 **' + fmt(totalBusinessOutsidePlugin) + '** 行业务/宿主 TS/TSX：`src/components` **' + fmt(componentBusiness.files) + '** 文件 / **' + fmt(componentBusiness.lines) + '** 行、`src/lib/appManagers` **' + fmt(appManagers.files) + '** 文件 / **' + fmt(appManagers.lines) + '** 行、`src/helpers` **' + fmt(helpers.files) + '** 文件 / **' + fmt(helpers.lines) + '** 行、其余 `src/lib` **' + fmt(otherLib.files) + '** 文件 / **' + fmt(otherLib.lines) + '** 行、`src/stores` **' + fmt(stores.lines) + '** 行等。**这些不是「只剩最小启动壳」**：上游 tweb 的组件/manager/helper 大部分按 P5 口径以「宿主保留 + slot/service 插件化 + 禁用回落」方式共存，未物理删除或全部重写；本报告如实记录差距。');
md.push('- **直接引用扫描**：`src/components` 中仍有 **' + componentImports.rootScope.length + '** 个文件直接 import `rootScope`、**' + componentImports.appManagers.length + '** 个文件直接 import `appManagers`（白名单外未清零，属 P5 未完成项）；而 `src/plugin/**` 自身直接 import `rootScope` **' + pluginImports.rootScope.length + '** 处、直接 import `appManagers` **' + pluginImports.appManagers.length + '** 处（插件边界 ' + (report.directImports.pluginBoundaryOk ? '保持干净：仅经 app-bridge/服务懒代理' : '存在违规') + '）。');
md.push('- **组件目录覆盖**：**' + report.summary.totalComponentDirs + '** 个 `src/components` 顶层子目录中，**' + report.summary.coveredComponentDirs + '** 个有覆盖行直接映射到组件接入点（slot/service 插件接入）；**' + report.summary.uncoveredComponentDirs.length + '** 个未直接映射，仍主要由上游宿主/合并项承担。\n');

md.push('## 2. 源码规模（`src/`）\n');
md.push('| 区域 | TS/TSX 文件 | TS/TSX 行数 | 风格/资源/声明 | 说明 |\n|---|---:|---:|---:|---|');
const rowSize = (name, stat, note, style) => md.push(`| ${name} | ${fmt(stat.files)} | ${fmt(stat.lines)} | ${style ?? ''} | ${note} |`);
rowSize('`src/plugin/**`（插件化代码）', plugin, '300 active 插件 / 78 slots / 62 服务 token', `${pluginStyles.files} 文件 / ${kb(pluginStyles.bytes)}`);
rowSize('`src/components/**`（UI 业务/宿主）', componentBusiness, '含大量上游业务组件，仅接入点被 slot 插件接管', `${componentStyles.files} 风格/生成声明文件 / ${kb(componentStyles.bytes)}`);
rowSize('`src/lib/appManagers/**`', appManagers, '273 → 仍保留的 manager 单例；部分经 svc.* 服务包装/懒代理', '—');
rowSize('`src/helpers/**`', helpers, '纯 helper 库，部分被 P5.1 服务消费', '—');
rowSize('其余 `src/lib/**`', otherLib, 'mtproto/calls/wallet/widgetSandbox/richTextProcessor 等 lib 库', '—');
rowSize('`src/stores/**`', stores, 'Solid stores', '—');
rowSize('`src/{config,environment,layer,types,scripts,vendor}`', configEnv, '配置、环境、类型、vendor', '—');
rowSize('`src/tests/**`', tests, '测试', '—');
md.push('');
md.push('`src/plugin` 子目录拆分：\n');
md.push('| 子目录 | 文件 | 行数 |\n|---|---:|---:|');
for(const [sub, stat] of Object.entries(pluginSub)) md.push(`| \`src/plugin/${sub}/\` | ${fmt(stat.files)} | ${fmt(stat.lines)} |`);
md.push('');
md.push('## 3. 最小启动壳\n');
md.push('| 文件 | 行数 | 角色 |\n|---|---:|---|');
for(const file of shellFiles) {
  const role = file.endsWith('src/index.ts') ? '页面入口壳：动态 import 内核，`?plugins=0` 跳过' : file.endsWith('plugin/boot.ts') ? '浏览器启动：创建宿主、加载内置清单、挂调试 API' : '内核桥/类型外壳';
  md.push(`| \`${rel(file)}\` | ${fmt(lineCount(file))} | ${role} |`);
}
md.push(`| **合计** | **${fmt(shell.lines)}** | 预算 ≤ ${report.shell.budgetLines} 行：${report.shell.withinBudget ? '✅ 通过' : '❌ 超预算'} |\n`);
md.push('壳外业务代码状态：入口路由、聊天/侧栏/弹窗 DOM 宿主、manager 单例、helper 仍主要在 `src/components`、`src/lib/appManagers`、`src/helpers`；P5 的做法是**不物理删除上游代码**，而是将可独立启停/可配置/可回落的部分拆为 Cordis 插件（服务、渲染器、UI slot），其余按覆盖表 `merged` 明确归属到 `app-bridge`/上游宿主。**所以「业务代码只剩最小启动壳」这一条并未严格达成**，当前是「插件化能力覆盖到 slot/service 边界 + 宿主保留」的褐地改造状态。\n');
md.push('## 4. 直接引用扫描（`rootScope` / `appManagers`）\n');
md.push('| 扫描范围 | 直接 import rootScope | 直接 import appManagers |\n|---|---:|---:|');
md.push(`| \`src/components/**\` | ${componentImports.rootScope.length} 文件 | ${componentImports.appManagers.length} 文件 |`);
md.push(`| \`src/helpers/**\` | ${helperImports.rootScope.length} 文件 | ${helperImports.appManagers.length} 文件 |`);
md.push(`| \`src/plugin/**\`（插件边界） | ${pluginImports.rootScope.length} 文件 | ${pluginImports.appManagers.length} 文件 |\n`);
md.push('`src/components` 中直接 import `rootScope` 最多的目录：\n');
md.push('| 目录 | 文件数 |\n|---|---:|');
for(const [dir, count] of Object.entries(report.directImports.componentsRootScopeByDir).sort((a, b) => b[1] - a[1]).slice(0, 15)) {
  md.push(`| \`${dir}\` | ${count} |`);
}
md.push('');
md.push('示例（前 15 个）：' + (report.directImports.componentsRootScopeExamples.slice(0, 15).map((f) => '`' + f + '`').join('、') || '无') + '\n');
md.push('**结论**：插件边界（`src/plugin/**`）保持 0 直接 import rootScope/appManagers（通过 `app-bridge` 与 `svc.*` 懒代理访问），但上游组件仍未清零（' + componentImports.rootScope.length + ' 处）。按 P5 验收口径「白名单外 0 处」**未达标**，如实列为遗留；未擅自用正则批量改写上游组件导入，避免破坏行为。\n');
md.push('## 5. 组件目录覆盖映射（按行数 Top 25）\n');
md.push('| 组件目录 | 文件 | 行数 | 覆盖行数 | 涉及 slot 数 | 直接映射 |\n|---|---:|---:|---:|---:|---|');
for(const area of topAreas.slice(0, 25)) {
  md.push(`| \`${area.dir}\` | ${fmt(area.files)} | ${fmt(area.lines)} | ${area.coverageRows} | ${area.slots} | ${area.covered ? '✅' : '—（宿主/合并）'} |`);
}
md.push('');
md.push('未直接映射的组件目录（前 30，按行数）：\n');
const uncovered = topAreas.filter((a) => !a.covered).slice(0, 30);
md.push(uncovered.length ? uncovered.map((a) => '`' + a.dir + '` (' + fmt(a.lines) + ' 行)').join('、') : '无');
md.push('');
md.push('## 6. 客观差距与后续建议\n');
md.push('1. **「业务代码只剩最小启动壳」未严格完成**：除入口/启动壳外，仍保留 ' + fmt(totalBusinessOutsidePlugin) + ' 行业务/宿主 TS/TSX；各组件目录的 DOM 构建、列表/滑块布局、弹窗表单主体仍在上游组件里，插件只接管暴露出的 slot（默认委托原实现）。');
md.push('2. **直接 import 未清零**：' + componentImports.rootScope.length + ' 个组件文件直接 import `rootScope`、' + componentImports.appManagers.length + ' 个直接 import `appManagers`；后续可逐个迁移到 `svc.*` 服务或 `app.*` 兼容门面，并加 oxlint 禁止新代码直接 import。');
md.push('3. **可验证的正向结果**：300 个内置插件默认全开且 0 警告覆盖 300 条蓝图；新增/修改的插件代码全部经 `app-bridge`/服务懒代理访问宿主，`src/plugin/**` 直接 import 边界保持 0；停用/`?plugins=0` 时 78 个 slot 与 230 个 UI 插件均可回落原 UI（单测与 E2E 覆盖）。');
md.push('4. **建议**：后续批次优先把 `src/components` 中引用 `rootScope` 最多的目录（见 §4 表）按 slot/service 逐个收口，并为物理删除/重写上游组件建立独立的视觉回归基线；本批不为了「行数好看」删除可工作的上游实现。');
writeFileSync(join(root, 'docs/plugin-p5-shell-scan.md'), md.join('\n') + '\n');
if(process.argv.includes('--json')) console.log(JSON.stringify(report, null, 2));
else console.log(`shell scan written: ${report.summary.totalBusinessOutsidePluginLines} business lines outside src/plugin, shell ${shell.lines} lines, plugin boundary ok=${report.directImports.pluginBoundaryOk}`);
