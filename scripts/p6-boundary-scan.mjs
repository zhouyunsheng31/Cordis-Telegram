#!/usr/bin/env node
import {execFileSync} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join, relative, resolve, sep} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';

const repo = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const compilerPath = process.env.P6_TYPESCRIPT_PATH || 'typescript';
const frozenCommit = '831bf7d451d11baac6194ca4e9dd87d9a89d13e0';
const schema = 1;
const baselinePath = 'docs/plugin-p6-boundary-baseline.json';
const pluginDir = 'src/plugin/';
const managersDir = 'src/lib/appManagers/';
const guardModule = 'src/lib/solidjs/hotReloadGuard.ts';
const guardProvider = 'src/lib/solidjs/hotReloadGuardProvider.tsx';
const debugModule = 'src/config/debug.ts';
const bridgeModule = `${pluginDir}services/appBridge.ts`;
const bridgeUtils = `${pluginDir}services/serviceUtils.ts`;
const bridgeHelpers = new Set(['defaultGetRootScope', 'resolveRoot', 'resolveManagers', 'createManagerFacade', '*']);
const bridgeTokens = new Set([
  'app.rootScope', 'app.managers', 'app.peers', 'app.events', 'app.lang', 'app.stickers', 'app.notifications',
  'app.calls', 'app.stories', 'app.theme', 'app.drafts', 'tg.rootScope', 'tg.managers', 'tg.events', 'tg.lang'
]);
const globalNames = new Set(['window', 'self', 'globalThis']);
const globalKeys = ['rootScope', 'apiManagerProxy', 'appManagers', 'managers', 'createProxiedManagersForAccount',
  'getProxiedManagers', '__twebPlugins', 'MOUNT_CLASS_TO'];
const extensions = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const append = (map, key, value) => {
  if(!map.has(key)) map.set(key, []);
  map.get(key).push(value);
};
const declaration = (file) => /\.d\.(ts|[mc]ts)$|\.d\.(s?css|sass)\.ts$/.test(file);

function loadCompiler() {
  let ts;
  try {
    ts = require(compilerPath.startsWith('.') ? resolve(compilerPath) : compilerPath);
  } catch(error) {
    throw new Error('TypeScript compiler API unavailable; set P6_TYPESCRIPT_PATH to the TypeScript 5.9.3 package directory', {cause: error});
  }
  if(!ts.createProgram || !ts.resolveModuleName) throw new Error('P6 requires the JS TypeScript compiler API, not native tsc');
  return ts;
}

function createWorkspace(root, ts) {
  const rel = (file) => relative(root, file).split(sep).join('/');
  const configPath = join(root, 'tsconfig.json');
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  const formatError = ({messageText}) => ts.flattenDiagnosticMessageText(messageText, '\n');
  if(config.error) throw new Error(formatError(config.error));
  // We need the configured resolution, not tsc's include/exclude or its type libraries.
  const parsed = ts.parseJsonConfigFileContent(config.config, {...ts.sys, readDirectory: () => []}, root, undefined, configPath);
  const errors = parsed.errors.filter(({code}) => code !== 18002 && code !== 18003);
  if(errors.length) throw new Error(errors.map(formatError).join('\n'));
  const paths = {...parsed.options.paths};
  for(const [alias, targets] of Object.entries(paths)) {
    if(!alias.endsWith('/*')) continue;
    const bare = targets.filter((target) => target.endsWith('/*')).map((target) => target.slice(0, -2));
    if(bare.length) paths[alias.slice(0, -2)] ??= bare;
  }
  const options = {
    ...parsed.options,
    paths,
    allowJs: true,
    types: [],
    noLib: true,
    noResolve: true,
    moduleDetection: ts.ModuleDetectionKind.Force
  };
  const files = ts.sys.readDirectory(join(root, 'src'), extensions,
    ['**/node_modules/**', '**/dist/**', 'tests/**', 'scripts/**', 'opus-recorder/**', 'solid/**']);
  if(existsSync(join(root, 'sw.ts'))) files.push(join(root, 'sw.ts'));
  const known = new Set(files.filter((file) => !/\.d\.(s?css|sass)\.ts$/.test(file)).sort(compare));
  const host = ts.createCompilerHost(options);
  host.getCurrentDirectory = () => root;
  const resolutionHost = {
    getCurrentDirectory: host.getCurrentDirectory,
    fileExists: (file) => known.has(file),
    readFile: (file) => known.has(file) ? host.readFile(file) : undefined
  };
  const cache = ts.createModuleResolutionCache(root, (file) => file, options);
  const resolveModule = (name, from) => {
    const [specifier] = name.split(/[?#]/);
    const localUrl = specifier.startsWith('/src/') || specifier === '/sw.ts';
    const request = localUrl ? `.${specifier}` : specifier;
    const origin = localUrl ? configPath : from;
    return ts.resolveModuleName(request, origin, options, resolutionHost, cache).resolvedModule;
  };
  host.resolveModuleNameLiterals = (names, from) => names.map(({text}) => ({
    resolvedModule: /[?#]/.test(text) ? undefined : resolveModule(text, from)
  }));
  const program = ts.createProgram([...known], options, host);
  const sources = program.getSourceFiles().filter(({fileName}) => known.has(fileName));
  for(const source of sources) {
    if(source.parseDiagnostics.length) throw new Error(`${rel(source.fileName)}: ${formatError(source.parseDiagnostics[0])}`);
  }
  return {sources, checker: program.getTypeChecker(), rel, resolveModule};
}

function legacyModule(file, member) {
  if(file.startsWith(managersDir)) {
    if(file.startsWith(`${managersDir}utils/`)) return 'app-managers-utils';
    return /manager(?:\/index)?\.[cm]?[jt]sx?$/i.test(file) ? 'app-managers-manager' : 'app-managers-support';
  }
  if(file === 'src/lib/rootScope.ts') return 'root-scope';
  if(file === debugModule) return 'legacy-debug-module';
  if(file === bridgeModule || (file === bridgeUtils && bridgeHelpers.has(member))) return 'legacy-bridge-module';
  if(file === 'src/lib/getProxiedManagers.ts' || file === 'src/lib/apiManagerProxy.ts') return 'legacy-manager-proxy';
}

function sourceScanner(ts, workspace, edgesOnly) {
  const {checker, rel, resolveModule} = workspace;
  const origins = new WeakMap();
  const symbolOrigins = new Map();
  const mountedKeys = new Set(globalKeys);
  const K = ts.SyntaxKind;
  const text = (node) => node && (ts.isStringLiteralLike(node) ? node.text : undefined);
  const unwrap = (node) => {
    while(node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) ||
      ts.isTypeAssertionExpression(node) || ts.isNonNullExpression(node) || ts.isAwaitExpression(node))) node = node.expression;
    return node;
  };
  const symbolAt = (node) => checker.resolveName(node.text, node, ts.SymbolFlags.Value | ts.SymbolFlags.Alias, false);
  const localDeclaration = (symbol) => symbol?.valueDeclaration ?? symbol?.declarations?.[0];
  const isConst = (node) => ts.isVariableDeclaration(node) && !!(node.parent.flags & ts.NodeFlags.Const);
  function stringValue(raw, seen = new Set()) {
    const node = unwrap(raw);
    const literal = text(node);
    if(literal !== undefined) return literal;
    if(node && ts.isIdentifier(node)) {
      const decl = localDeclaration(symbolAt(node));
      if(decl && isConst(decl) && !seen.has(decl)) {
        seen.add(decl);
        const value = stringValue(decl.initializer, seen);
        seen.delete(decl);
        return value;
      }
    }
    if(node && ts.isBinaryExpression(node) && node.operatorToken.kind === K.PlusToken) {
      const left = stringValue(node.left, seen), right = stringValue(node.right, seen);
      if(left !== undefined && right !== undefined) return left + right;
    }
    if(node && ts.isTemplateExpression(node)) {
      let value = node.head.text;
      for(const span of node.templateSpans) {
        const part = stringValue(span.expression, seen);
        if(part === undefined) return;
        value += part + span.literal.text;
      }
      return value;
    }
  }

  function key(node) {
    if(!node) return;
    if(ts.isIdentifier(node) || ts.isNumericLiteral(node)) return node.text;
    if(ts.isComputedPropertyName(node)) return stringValue(node.expression);
    return text(node);
  }

  function access(node, computed = false) {
    if(ts.isPropertyAccessExpression(node)) return [node.expression, node.name.text];
    if(ts.isElementAccessExpression(node)) return [node.expression, computed ? stringValue(node.argumentExpression) : text(unwrap(node.argumentExpression))];
  }

  function moduleOf(name, node) {
    if(name === undefined) return;
    const found = resolveModule(name, node.getSourceFile().fileName);
    if(found) return rel(found.resolvedFileName);
  }

  function loadOf(node) {
    if(!ts.isCallExpression(node)) return;
    const fn = unwrap(node.expression);
    if(fn.kind === K.ImportKeyword) return 'dynamic';
    if(ts.isIdentifier(fn) && fn.text === 'require' && isUnbound(fn)) return 'require';
  }

  function isUnbound(node) {
    const symbol = symbolAt(node);
    return !symbol || symbol.declarations?.every((item) => item.getSourceFile().isDeclarationFile);
  }

  function moduleMember(base, name) {
    if(base?.module && name !== undefined) {
      const source = checker.getSymbolAtLocation(base.module);
      if(source) return symbolOrigin(checker.getExportsOfModule(source).find((symbol) => symbol.name === name));
    }
  }

  function bindingOwner(element) {
    const ancestor = element.parent.parent;
    if(ts.isVariableDeclaration(ancestor)) return origin(ancestor.initializer);
    if(ts.isBindingElement(ancestor)) return moduleMember(bindingOwner(ancestor), key(ancestor.propertyName ?? ancestor.name));
  }

  function symbolOrigin(symbol) {
    if(!symbol) return;
    if(symbolOrigins.has(symbol)) return symbolOrigins.get(symbol);
    symbolOrigins.set(symbol, undefined);
    const resolved = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    const decl = localDeclaration(resolved);
    let result;
    if(decl) {
      const file = rel(decl.getSourceFile().fileName);
      if(ts.isSourceFile(decl)) result = {module: decl};
      else if(file === debugModule && resolved.name === 'MOUNT_CLASS_TO') result = {domain: 'mount-global'};
      else if(file === guardProvider && resolved.name === 'hotReloadGuard') result = {domain: 'hot-reload-guard'};
      else if(file === guardModule && ['useHotReloadGuard', 'useLockScreenHotReloadGuard'].includes(resolved.name)) result = {hook: true};
      else if(isConst(decl)) result = origin(decl.initializer);
      else if(ts.isExportAssignment(decl)) result = origin(decl.expression);
      else if(ts.isBindingElement(decl)) result = moduleMember(bindingOwner(decl), key(decl.propertyName ?? decl.name));
    }
    symbolOrigins.set(symbol, result);
    return result;
  }

  const sourcesByFile = new Map(workspace.sources.map((source) => [rel(source.fileName), source]));
  function origin(raw) {
    const node = unwrap(raw);
    if(!node) return;
    if(origins.has(node)) return origins.get(node);
    origins.set(node, undefined);
    let result;
    if(ts.isIdentifier(node)) {
      if(globalNames.has(node.text) && isUnbound(node)) result = {domain: 'global-property'};
      else result = symbolOrigin(symbolAt(node));
    } else if(ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const [base, name] = access(node);
      const source = origin(base);
      const member = name ?? (source?.module && access(node, true)[1]);
      result = moduleMember(source, member);
      if(source?.domain === 'global-property' && globalNames.has(name)) result = source;
    } else if(ts.isCallExpression(node)) {
      const form = loadOf(node);
      if(form) {
        const module = sourcesByFile.get(moduleOf(stringValue(node.arguments[0]), node));
        if(module) result = {module};
      } else if(origin(node.expression)?.hook) result = {domain: 'hot-reload-guard'};
    }
    origins.set(node, result);
    return result;
  }

  function outerExpression(node) {
    let current = node;
    while(current.parent && unwrap(current.parent) === node) current = current.parent;
    return current;
  }

  function directConsumer(node) {
    const outer = outerExpression(node);
    const parent = outer.parent;
    if(!parent) return false;
    return access(parent)?.[0] === outer ||
      (ts.isVariableDeclaration(parent) && ts.isObjectBindingPattern(parent.name)) ||
      (ts.isBinaryExpression(parent) && parent.right === outer && parent.operatorToken.kind === K.EqualsToken && ts.isObjectLiteralExpression(unwrap(parent.left)));
  }

  function scope(node) {
    for(let current = node; current && !ts.isSourceFile(current); current = current.parent) {
      if(ts.isFunctionLike(current) || (ts.isPropertyDeclaration(current) && !ts.getModifiers(current)?.some(({kind}) => kind === K.StaticKeyword))) {
        return 'nested';
      }
    }
    return 'top-level';
  }

  function role(node) {
    let current = node;
    let parent = current.parent;
    while(parent && (unwrap(parent) === node || ts.isSpreadElement(parent) || ts.isSpreadAssignment(parent) ||
      ts.isArrayLiteralExpression(parent) || ts.isObjectLiteralExpression(parent) ||
      (ts.isPropertyAssignment(parent) && parent.initializer === current))) {
      current = parent;
      parent = current.parent;
    }
    if(!parent) return 'read';
    if(ts.isDeleteExpression(parent)) return 'write';
    if(ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) {
      if(parent.operator === K.PlusPlusToken || parent.operator === K.MinusMinusToken) return 'read-write';
    }
    if(ts.isBinaryExpression(parent) && parent.left === current &&
      parent.operatorToken.kind >= K.FirstAssignment && parent.operatorToken.kind <= K.LastAssignment) {
      return parent.operatorToken.kind === K.EqualsToken ? 'write' : 'read-write';
    }
    if((ts.isForOfStatement(parent) || ts.isForInStatement(parent)) && parent.initializer === current) return 'write';
    return 'read';
  }

  function scanSource(source, edges, findings, globalUses) {
    const file = rel(source.fileName);
    const location = (node) => {
      const {line, character} = source.getLineAndCharacterOfPosition(node.getStart(source));
      return {file, line: line + 1, column: character + 1};
    };
    const edge = (specifier, node, form, member = '*', typeOnly = false) => {
      const name = form === 'dynamic' || form === 'require' ? stringValue(specifier) : text(specifier);
      const target = moduleOf(name, node);
      if(!target) return;
      const entry = {...location(node), target, form, member, phase: typeOnly || source.isDeclarationFile ? 'type' : 'value'};
      edges.push(entry);
      const rule = legacyModule(target, member);
      if(rule) findings.push({rule, ...entry});
    };
    function record(domain, name, node, operation = role(node)) {
      if(!domain) return;
      const target = name ?? '[computed]';
      const entry = {rule: domain, ...location(node), target, form: operation, scope: scope(node)};
      if(domain === 'global-property') globalUses.push(entry);
      else {
        if(domain === 'mount-global' && name !== undefined && name !== '*' && operation !== 'read') mountedKeys.add(name);
        findings.push(entry);
      }
    }

    function reflection(node) {
      const method = access(unwrap(node.expression));
      if(!method) return;
      const [owner, name] = method;
      if(!ts.isIdentifier(owner) || !['Object', 'Reflect'].includes(owner.text) || !isUnbound(owner)) return;
      const [base, arg] = node.arguments;
      const domain = origin(base)?.domain;
      if(!domain) return;
      if(['get', 'has', 'getOwnPropertyDescriptor', 'hasOwn'].includes(name)) record(domain, stringValue(arg), node, 'read');
      if(['set', 'defineProperty', 'deleteProperty'].includes(name)) record(domain, stringValue(arg), node, 'write');
      if(['assign', 'defineProperties'].includes(name)) {
        for(const arg of node.arguments.slice(1)) {
          if(ts.isObjectLiteralExpression(arg)) {
            for(const property of arg.properties) record(domain, key(property.name), property, 'write');
          } else record(domain, undefined, arg, 'write');
        }
      }
    }

    function objectRead(node, value) {
      const domain = origin(value)?.domain;
      if(domain) {
        for(const item of node.elements ?? node.properties) {
          if(!item.dotDotDotToken && !ts.isSpreadAssignment(item)) record(domain, key(item.propertyName ?? item.name), item, 'read');
        }
      }
    }

    function recordEscape(node) {
      const domain = origin(node)?.domain;
      if(domain === 'mount-global' || domain === 'hot-reload-guard') record(domain, '*', node);
    }

    function visit(node) {
      if(ts.isImportDeclaration(node)) {
        const {moduleSpecifier: spec, importClause: clause} = node;
        if(!clause) edge(spec, node, 'import', '(side effect)');
        else {
          if(clause.name) edge(spec, clause.name, 'import', 'default', clause.isTypeOnly);
          const bindings = clause.namedBindings;
          if(bindings && ts.isNamespaceImport(bindings)) edge(spec, bindings, 'import', '*', clause.isTypeOnly);
          else if(bindings) {
            if(!bindings.elements.length && !clause.name) edge(spec, bindings, 'import', '(side effect)', clause.isTypeOnly);
            for(const item of bindings.elements) edge(spec, item, 'import', (item.propertyName ?? item.name).text, clause.isTypeOnly || item.isTypeOnly);
          }
        }
        return;
      }
      if(ts.isExportDeclaration(node)) {
        const {moduleSpecifier: spec, exportClause: clause} = node;
        if(!clause || ts.isNamespaceExport(clause)) edge(spec, node, 'export', '*', node.isTypeOnly);
        else for(const item of clause.elements) edge(spec, item, 'export', (item.propertyName ?? item.name).text, node.isTypeOnly || item.isTypeOnly);
        return;
      }
      if(ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
        edge(node.moduleReference.expression, node, 'import-equals', '*', node.isTypeOnly);
        return;
      }
      if(ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
        edge(node.argument.literal, node, 'import-type', node.qualifier?.getText(source) ?? '*', true);
      }
      if(ts.isCallExpression(node)) {
        const form = loadOf(node);
        if(form) edge(node.arguments[0], node, form);
        if(!edgesOnly && !source.isDeclarationFile) {
          reflection(node);
          const fn = access(unwrap(node.expression));
          if(!form && origin(node.expression)?.hook && !directConsumer(node)) record('hot-reload-guard', '*', node, 'read');
          if(fn && ['get', 'inject', 'use', 'has'].includes(fn[1])) {
            const token = stringValue(node.arguments[0]);
            if(bridgeTokens.has(token)) record('legacy-bridge-token', token, node, 'read');
          }
        }
      }
      if(!edgesOnly && !source.isDeclarationFile) {
        const property = access(node);
        if(property) {
          const [base, name] = property;
          const domain = origin(base)?.domain;
          if(domain) record(domain, name ?? access(node, true)[1], node);
          else if(!directConsumer(node)) recordEscape(node);
          if(bridgeTokens.has(name)) record('legacy-bridge-token', name, node);
        }
        if(ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name)) objectRead(node.name, node.initializer);
        if(ts.isIdentifier(node) && ts.isExpressionNode(node) && !directConsumer(node)) recordEscape(node);
        if(ts.isPropertyAssignment(node) && key(node.name) === 'inject') {
          const init = unwrap(node.initializer);
          const tokens = ts.isArrayLiteralExpression(init) ? init.elements.map((token) => [stringValue(token), token]) :
            ts.isObjectLiteralExpression(init) ? init.properties.map((token) => [key(token.name), token]) : [];
          for(const [token, site] of tokens) {
            if(bridgeTokens.has(token)) record('legacy-bridge-token', token, site, 'read');
          }
        }
        if(ts.isBinaryExpression(node)) {
          const left = unwrap(node.left);
          if(node.operatorToken.kind === K.EqualsToken && ts.isObjectLiteralExpression(left)) objectRead(left, node.right);
          if(node.operatorToken.kind === K.InKeyword) record(origin(node.right)?.domain, stringValue(left), node, 'read');
        }
        if(ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && file === debugModule && node.name.text === 'MOUNT_CLASS_TO') {
          record('mount-global', 'MOUNT_CLASS_TO', node.name, 'define');
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }

  function scanSources() {
    const edges = [], findings = [], globalUses = [];
    for(const source of workspace.sources) scanSource(source, edges, findings, globalUses);
    for(const entry of globalUses) {
      if(mountedKeys.has(entry.target)) {
        if(entry.target === '__twebPlugins') entry.rule = 'plugin-debug-global';
        findings.push(entry);
      }
    }
    return {edges, findings};
  }
  return scanSources;
}

function addClosure(files, edges, findings) {
  const graph = new Map(), reverse = new Map();
  const targets = new Set(files.filter((file) => {
    const rule = legacyModule(file);
    return rule && rule !== 'app-managers-utils' && !declaration(file);
  }));
  for(const {rule, file} of findings) {
    if(['global-property', 'mount-global', 'hot-reload-guard', 'legacy-bridge-token', 'plugin-debug-global'].includes(rule)) targets.add(file);
  }
  const groups = new Map();
  const edgeKey = ({file, target, form}) => JSON.stringify([file, target, form]);
  for(const edge of edges) {
    if(edge.phase === 'type' || declaration(edge.target)) continue;
    const id = edgeKey(edge);
    const exists = groups.has(id);
    append(groups, id, edge);
    if(exists) continue;
    append(graph, edge.file, edge);
    append(reverse, edge.target, edge);
  }
  const roots = files.filter((file) => file.startsWith(pluginDir) && !declaration(file));
  const towardLegacy = new Map([...targets].map((file) => [file, undefined]));
  for(const file of towardLegacy.keys()) {
    for(const edge of reverse.get(file) ?? []) {
      if(!towardLegacy.has(edge.file)) towardLegacy.set(edge.file, edge);
    }
  }
  // A second path to an existing endpoint must not hide behind its old shortest witness.
  const fromPlugin = new Map(roots.map((file) => [file, undefined]));
  for(const file of fromPlugin.keys()) {
    for(const edge of graph.get(file) ?? []) {
      if(!towardLegacy.has(edge.target)) continue;
      if(!fromPlugin.has(edge.target)) fromPlugin.set(edge.target, edge);
      const before = [], after = [];
      for(let prev = fromPlugin.get(file); prev; prev = fromPlugin.get(prev.file)) before.unshift(prev);
      for(let next = towardLegacy.get(edge.target); next; next = towardLegacy.get(next.target)) after.push(next);
      for(const site of groups.get(edgeKey(edge))) findings.push({rule: 'plugin-legacy-edge', ...site, via: [...before, site, ...after]});
    }
  }
  for(const root of roots) {
    const initial = {file: root, dynamic: false};
    const states = new Map([[JSON.stringify([root, false]), initial]]);
    for(const state of states.values()) {
      for(const edge of graph.get(state.file) ?? []) {
        if(!towardLegacy.has(edge.target)) continue;
        const dynamic = state.dynamic || ['dynamic', 'require'].includes(edge.form);
        const id = JSON.stringify([edge.target, dynamic]);
        if(states.has(id)) continue;
        const step = {file: edge.target, dynamic, edge, prev: state};
        states.set(id, step);
        if(edge.target === root || !targets.has(edge.target)) continue;
        const via = [];
        for(let point = step; point.edge; point = point.prev) via.unshift(point.edge);
        const [{line, column}] = via;
        findings.push({rule: 'plugin-legacy-closure', file: root, target: edge.target, form: dynamic ? 'dynamic' : 'static', line, column, via});
      }
    }
  }
}

const identity = ({rule, file, target, form, phase, member, scope}) => JSON.stringify([rule, file, target, form, phase ?? '', member ?? '', scope ?? '']);
const compactSite = ({file, target, form, line, column}) => [file, line, column, form, target];

function ledger(findings) {
  const rows = new Map();
  for(const finding of findings) {
    const id = identity(finding);
    if(!rows.has(id)) rows.set(id, {sites: [], ...(finding.via && {via: finding.via.map(compactSite)})});
    rows.get(id).sites.push([finding.line, finding.column]);
  }
  return [...rows].sort(([a], [b]) => compare(a, b));
}

export function scan(dir = repo, {closure = true, edgesOnly = false} = {}) {
  const root = resolve(dir);
  const ts = loadCompiler();
  const workspace = createWorkspace(root, ts);
  const {edges, findings} = sourceScanner(ts, workspace, edgesOnly)();
  const files = workspace.sources.map(({fileName}) => workspace.rel(fileName)).sort(compare);
  if(closure && !edgesOnly) addClosure(files, edges, findings);
  return {files, edges, findings};
}

function snapshot(findings) {
  return {schema, commit: frozenCommit, rows: ledger(findings)};
}

function jsonReport({schema, commit, rows}) {
  const intern = (table, index, row) => {
    const key = JSON.stringify(row);
    if(!index.has(key)) {
      index.set(key, table.length);
      table.push(row);
    }
    return index.get(key);
  };
  const files = [], spans = [], paths = [];
  const fileIndex = new Map(), spanIndex = new Map(), pathIndex = new Map();
  const encodeFile = (file) => intern(files, fileIndex, file);
  const entries = rows.map(([id, {sites, via}]) => {
    const [rule, file, target, ...rest] = JSON.parse(id);
    const to = target.startsWith('src/') || target === 'sw.ts' ? encodeFile(target) : target;
    let path = -1;
    for(const [from, line, column, form, target] of via ?? []) {
      const span = intern(spans, spanIndex, [encodeFile(from), line, column, form, encodeFile(target)]);
      path = intern(paths, pathIndex, [path, span]);
    }
    return [[rule, encodeFile(file), to, ...rest], sites, ...(path === -1 ? [] : [path])];
  });
  const lines = (table) => `[\n${table.map((row) => `  ${JSON.stringify(row)}`).join(',\n')}\n]`;
  return `{"schema":${schema},"commit":${JSON.stringify(commit)},"files":${JSON.stringify(files)},\n"spans":${lines(spans)},\n"paths":${lines(paths)},\n"rows":${lines(entries)}\n}\n`;
}

function readBaseline(path) {
  const baseline = JSON.parse(readFileSync(path, 'utf8'));
  if(baseline.schema !== schema || baseline.commit !== frozenCommit || !Array.isArray(baseline.rows) || !Array.isArray(baseline.files)) {
    throw new Error(`Unrecognized boundary baseline at ${path}`);
  }
  const counts = new Map();
  for(const [id, sites] of baseline.rows) {
    if(!Array.isArray(id) || id.length !== 7 || !Array.isArray(sites) || !sites.length) throw new Error('Invalid boundary row');
    const [rule, from, to, ...rest] = id;
    const file = baseline.files[from];
    const target = typeof to === 'number' ? baseline.files[to] : to;
    const key = JSON.stringify([rule, file, target, ...rest]);
    if(typeof file !== 'string' || typeof target !== 'string' || counts.has(key)) throw new Error(`Invalid boundary identity: ${key}`);
    counts.set(key, sites.length);
  }
  return counts;
}

function check(current, baseline) {
  let regressed = 0, removed = 0;
  for(const [id, {sites, via}] of current.rows) {
    const allowance = baseline.get(id) ?? 0;
    if(sites.length < allowance) removed += allowance - sites.length;
    baseline.delete(id);
    if(sites.length <= allowance) continue;
    ++regressed;
    const [rule, file, target, form, phase, member, scope] = JSON.parse(id);
    const locations = sites.map((site) => site.join(':')).join(', ');
    const detail = [form, phase, member, scope].filter(Boolean).join(', ');
    console.error(`${file}:${locations} [${rule}] ${target} (${detail}): ${allowance} → ${sites.length}`);
    if(via) console.error(`  via ${via.map(([from, line, column, kind]) => `${from}:${line}:${column} -${kind}-> `).join('')}${via.at(-1)[4]}`);
  }
  for(const count of baseline.values()) removed += count;
  return {regressed, removed};
}

function freeze() {
  const dir = mkdtempSync(join(tmpdir(), 'p6-boundary-'));
  try {
    const archive = join(dir, 'source.tar');
    execFileSync('git', ['archive', '--output', archive, frozenCommit, 'src', 'sw.ts', 'tsconfig.json'], {cwd: repo});
    execFileSync('tar', ['-xf', archive, '-C', dir]);
    const {findings} = scan(dir);
    const baseline = snapshot(findings);
    writeFileSync(join(repo, baselinePath), jsonReport(baseline));
    console.log(`P6 boundary: froze ${baseline.rows.length} identities from ${frozenCommit}`);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
}

function main() {
  const {values} = parseArgs({options: {
    check: {type: 'boolean'}, json: {type: 'boolean'}, freeze: {type: 'boolean'},
    root: {type: 'string'}, baseline: {type: 'string'}
  }});
  if(values.freeze) {
    if(Object.keys(values).length !== 1) throw new Error('--freeze cannot be combined with another option');
    freeze();
    return;
  }
  const root = resolve(values.root ?? repo);
  const {files, edges, findings} = scan(root);
  const current = snapshot(findings);
  if(values.json) process.stdout.write(jsonReport(current));
  if(values.check) {
    const baseline = resolve(root, values.baseline ?? baselinePath);
    const {regressed, removed} = check(current, readBaseline(baseline));
    console.error(`P6 boundary ${regressed ? 'FAIL' : 'PASS'}: ${files.length} files; ${edges.length} local symbol edges; ${current.rows.length} debt identities; ${regressed} new/increased; ${removed} removed occurrences`);
    if(regressed) process.exitCode = 1;
  } else if(!values.json) {
    console.log(`P6 boundary: ${files.length} files; ${edges.length} local symbol edges; ${current.rows.length} debt identities`);
  }
}

if(process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main();
  } catch(error) {
    console.error(`P6 boundary: ${error.message}`);
    process.exitCode = 2;
  }
}
