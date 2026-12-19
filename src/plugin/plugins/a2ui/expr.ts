/*
 * Small, safe expression evaluator for A2UI `{"@expr":"..."}` dynamic props.
 *
 * Hand-written tokenizer + recursive-descent parser + AST evaluator: no eval,
 * no Function, no property access syntax, no loops. Trigonometry and inverse
 * trigonometry use radians. JSON Pointer paths are read explicitly with
 * `path("/pointer")` (never bare `/`, which is division in expressions).
 * Repeat item scope is available via `path("@item.field")`, `path("@index")`,
 * `item("field")`, `item()` and `index()`.
 *
 * Invalid syntax, unknown functions, division/modulo by zero, non-finite
 * results and type errors resolve to `undefined` and report one diagnostic
 * through `onDiagnostic`; they never throw into the renderer.
 */

import {getByPointer, isPlainObject} from './pointer';

export type ExprDiagnostic = {expr: string; message: string};

export type ExprContext = {
  dataModel?: any;
  hasItem?: boolean;
  item?: any;
  index?: number;
  onDiagnostic?: (diagnostic: ExprDiagnostic) => void;
};

type TokenKind = 'number' | 'string' | 'ident' | 'op' | 'eof';
type Token = {kind: TokenKind; value: any; pos: number};

const MAX_EXPR_LENGTH = 2000;
const MAX_TOKENS = 240;
const MAX_PARSE_DEPTH = 64;
const MAX_EVAL_DEPTH = 64;
const MAX_ARGS = 32;

export type ExprNode =
  | {type: 'number'; value: number}
  | {type: 'string'; value: string}
  | {type: 'boolean'; value: boolean}
  | {type: 'null'}
  | {type: 'identifier'; name: string}
  | {type: 'unary'; op: string; arg: ExprNode}
  | {type: 'binary'; op: string; left: ExprNode; right: ExprNode}
  | {type: 'logical'; op: '&&' | '||'; left: ExprNode; right: ExprNode}
  | {type: 'conditional'; test: ExprNode; consequent: ExprNode; alternate: ExprNode}
  | {type: 'call'; name: string; args: ExprNode[]};

class ExprSyntaxError extends Error {
  pos: number;
  constructor(message: string, pos: number) {
    super(message);
    this.pos = pos;
  }
}

const TWO_CHAR_OPS = new Set(['**', '==', '!=', '<=', '>=', '&&', '||']);
const THREE_CHAR_OPS = new Set(['===', '!==']);
const ONE_CHAR_OPS = new Set(['+', '-', '*', '/', '%', '<', '>', '!', '?', ':', '(', ')', ',']);

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9';
}

function isIdentStart(ch: string): boolean {
  return /[A-Za-z_]/.test(ch);
}

function isIdentPart(ch: string): boolean {
  return /[A-Za-z0-9_]/.test(ch);
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const length = source.length;
  while(i < length) {
    const ch = source[i];
    if(/\s/.test(ch)) {
      i++;
      continue;
    }
    if(tokens.length >= MAX_TOKENS) throw new ExprSyntaxError('表达式过长（token 数超过上限）', i);

    if(isDigit(ch) || (ch === '.' && isDigit(source[i + 1] ?? ''))) {
      const start = i;
      if(ch !== '.') {
        while(i < length && isDigit(source[i])) i++;
        if(source[i] === '.') {
          i++;
          while(i < length && isDigit(source[i])) i++;
        }
      } else {
        i++;
        while(i < length && isDigit(source[i])) i++;
      }
      if(source[i] === 'e' || source[i] === 'E') {
        const safe = i;
        i++;
        if(source[i] === '+' || source[i] === '-') i++;
        if(isDigit(source[i] ?? '')) {
          while(i < length && isDigit(source[i])) i++;
        } else {
          i = safe;
        }
      }
      const raw = source.slice(start, i);
      const value = Number(raw);
      if(!Number.isFinite(value)) throw new ExprSyntaxError(`非法数字：${raw}`, start);
      tokens.push({kind: 'number', value, pos: start});
      continue;
    }

    if(ch === '"' || ch === "'") {
      const quote = ch;
      const start = i;
      i++;
      let out = '';
      let closed = false;
      while(i < length) {
        const c = source[i];
        if(c === quote) {
          closed = true;
          i++;
          break;
        }
        if(c === '\\') {
          const next = source[i + 1];
          if(next === undefined) break;
          if(next === 'n') out += '\n';
          else if(next === 't') out += '\t';
          else if(next === 'r') out += '\r';
          else if(next === '\\') out += '\\';
          else if(next === '"') out += '"';
          else if(next === "'") out += "'";
          else if(next === 'u') {
            const hex = source.slice(i + 2, i + 6);
            if(/^[0-9a-fA-F]{4}$/.test(hex)) {
              out += String.fromCharCode(parseInt(hex, 16));
              i += 4;
            } else {
              throw new ExprSyntaxError('非法 unicode 转义', i);
            }
          } else out += next;
          i += 2;
          continue;
        }
        out += c;
        i++;
      }
      if(!closed) throw new ExprSyntaxError('字符串缺少结束引号', start);
      tokens.push({kind: 'string', value: out, pos: start});
      continue;
    }

    if(isIdentStart(ch)) {
      const start = i;
      i++;
      while(i < length && isIdentPart(source[i])) i++;
      tokens.push({kind: 'ident', value: source.slice(start, i), pos: start});
      continue;
    }

    const three = source.slice(i, i + 3);
    if(THREE_CHAR_OPS.has(three)) {
      tokens.push({kind: 'op', value: three, pos: i});
      i += 3;
      continue;
    }
    const two = source.slice(i, i + 2);
    if(TWO_CHAR_OPS.has(two)) {
      tokens.push({kind: 'op', value: two, pos: i});
      i += 2;
      continue;
    }
    if(ONE_CHAR_OPS.has(ch)) {
      tokens.push({kind: 'op', value: ch, pos: i});
      i++;
      continue;
    }
    throw new ExprSyntaxError(`无法识别的字符：${ch}`, i);
  }
  tokens.push({kind: 'eof', value: null, pos: length});
  return tokens;
}

class Parser {
  private tokens: Token[];
  private index = 0;
  private depth = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private peek(): Token {
    return this.tokens[this.index];
  }

  private next(): Token {
    return this.tokens[this.index++];
  }

  private isOp(value: string): boolean {
    const token = this.peek();
    return token.kind === 'op' && token.value === value;
  }

  private expectOp(value: string): void {
    const token = this.peek();
    if(token.kind !== 'op' || token.value !== value) {
      throw new ExprSyntaxError(`期望 "${value}"`, token.pos);
    }
    this.index++;
  }

  private enter(): void {
    this.depth++;
    if(this.depth > MAX_PARSE_DEPTH) {
      throw new ExprSyntaxError('表达式嵌套过深', this.peek().pos);
    }
  }

  private leave(): void {
    this.depth--;
  }

  parse(): ExprNode {
    const node = this.parseConditional();
    const tail = this.peek();
    if(tail.kind !== 'eof') throw new ExprSyntaxError(`多余的内容：${String(tail.value)}`, tail.pos);
    return node;
  }

  private parseConditional(): ExprNode {
    this.enter();
    try {
      const test = this.parseLogicalOr();
      if(this.isOp('?')) {
        this.next();
        const consequent = this.parseConditional();
        this.expectOp(':');
        const alternate = this.parseConditional();
        return {type: 'conditional', test, consequent, alternate};
      }
      return test;
    } finally {
      this.leave();
    }
  }

  private parseLogicalOr(): ExprNode {
    let left = this.parseLogicalAnd();
    while(this.isOp('||')) {
      this.next();
      const right = this.parseLogicalAnd();
      left = {type: 'logical', op: '||', left, right};
    }
    return left;
  }

  private parseLogicalAnd(): ExprNode {
    let left = this.parseEquality();
    while(this.isOp('&&')) {
      this.next();
      const right = this.parseEquality();
      left = {type: 'logical', op: '&&', left, right};
    }
    return left;
  }

  private parseEquality(): ExprNode {
    let left = this.parseComparison();
    while(true) {
      const token = this.peek();
      if(token.kind === 'op' && (token.value === '==' || token.value === '===' || token.value === '!=' || token.value === '!==')) {
        this.next();
        const right = this.parseComparison();
        left = {type: 'binary', op: token.value === '===' ? '==' : (token.value === '!==' ? '!=' : token.value), left, right};
      } else {
        break;
      }
    }
    return left;
  }

  private parseComparison(): ExprNode {
    let left = this.parseAdditive();
    while(true) {
      const token = this.peek();
      if(token.kind === 'op' && (token.value === '<' || token.value === '<=' || token.value === '>' || token.value === '>=')) {
        this.next();
        const right = this.parseAdditive();
        left = {type: 'binary', op: token.value, left, right};
      } else {
        break;
      }
    }
    return left;
  }

  private parseAdditive(): ExprNode {
    let left = this.parseMultiplicative();
    while(true) {
      const token = this.peek();
      if(token.kind === 'op' && (token.value === '+' || token.value === '-')) {
        this.next();
        const right = this.parseMultiplicative();
        left = {type: 'binary', op: token.value, left, right};
      } else {
        break;
      }
    }
    return left;
  }

  private parseMultiplicative(): ExprNode {
    let left = this.parseUnary();
    while(true) {
      const token = this.peek();
      if(token.kind === 'op' && (token.value === '*' || token.value === '/' || token.value === '%')) {
        this.next();
        const right = this.parseUnary();
        left = {type: 'binary', op: token.value, left, right};
      } else {
        break;
      }
    }
    return left;
  }

  private parseUnary(): ExprNode {
    const token = this.peek();
    if(token.kind === 'op' && (token.value === '+' || token.value === '-' || token.value === '!')) {
      this.next();
      this.enter();
      try {
        const arg = this.parseUnary();
        return {type: 'unary', op: token.value, arg};
      } finally {
        this.leave();
      }
    }
    return this.parsePower();
  }

  private parsePower(): ExprNode {
    const base = this.parsePrimary();
    if(this.isOp('**')) {
      this.next();
      this.enter();
      try {
        const exponent = this.parseUnary();
        return {type: 'binary', op: '**', left: base, right: exponent};
      } finally {
        this.leave();
      }
    }
    return base;
  }

  private parsePrimary(): ExprNode {
    this.enter();
    try {
      const token = this.peek();
      if(token.kind === 'number') {
        this.next();
        return {type: 'number', value: token.value};
      }
      if(token.kind === 'string') {
        this.next();
        return {type: 'string', value: token.value};
      }
      if(token.kind === 'ident') {
        this.next();
        if(token.value === 'true') return {type: 'boolean', value: true};
        if(token.value === 'false') return {type: 'boolean', value: false};
        if(token.value === 'null') return {type: 'null'};
        if(this.isOp('(')) {
          this.next();
          const args: ExprNode[] = [];
          if(!this.isOp(')')) {
            while(true) {
              if(args.length >= MAX_ARGS) throw new ExprSyntaxError('函数参数过多', this.peek().pos);
              args.push(this.parseConditional());
              if(this.isOp(',')) {
                this.next();
                continue;
              }
              break;
            }
          }
          this.expectOp(')');
          return {type: 'call', name: token.value, args};
        }
        return {type: 'identifier', name: token.value};
      }
      if(token.kind === 'op' && token.value === '(') {
        this.next();
        const inner = this.parseConditional();
        this.expectOp(')');
        return inner;
      }
      throw new ExprSyntaxError(`意外的符号：${String(token.value ?? 'EOF')}`, token.pos);
    } finally {
      this.leave();
    }
  }
}

export function parseExpression(source: string): ExprNode {
  if(typeof source !== 'string') throw new ExprSyntaxError('表达式不是字符串', 0);
  if(source.length > MAX_EXPR_LENGTH) throw new ExprSyntaxError('表达式过长', 0);
  const tokens = tokenize(source.trim());
  return new Parser(tokens).parse();
}

function truthy(value: any): boolean {
  return !(value === false || value === null || value === undefined || value === 0 || value === '' || (typeof value === 'number' && Number.isNaN(value)));
}

function finite(value: any): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function getItemField(item: any, field: any): any {
  if(field === undefined || field === null || field === true || field === '$' || field === '') return item;
  if(typeof field !== 'string' && typeof field !== 'number') return undefined;
  if(item === null || item === undefined) return undefined;
  const key = String(field);
  if(key === '$') return item;
  if(key.startsWith('/')) return getByPointer(item, key);
  if(typeof item !== 'object') {
    if(key === 'length' && typeof item === 'string') return item.length;
    return undefined;
  }
  if(key in (item as any)) return (item as any)[key];
  if(key.includes('.')) {
    let cursor: any = item;
    for(const part of key.split('.')) {
      if(cursor === null || cursor === undefined || typeof cursor !== 'object') return undefined;
      cursor = cursor[part];
    }
    return cursor;
  }
  return undefined;
}

class Evaluator {
  private source: string;
  private context: ExprContext;
  private depth = 0;
  private reported = false;

  constructor(source: string, context: ExprContext) {
    this.source = source;
    this.context = context;
  }

  fail(message: string): undefined {
    if(!this.reported) {
      this.reported = true;
      try {
        this.context.onDiagnostic?.({expr: this.source, message});
      } catch {}
    }
    return undefined;
  }

  evaluate(node: ExprNode): any {
    this.depth++;
    try {
      if(this.depth > MAX_EVAL_DEPTH) return this.fail('表达式求值嵌套过深');
      return this.evalNode(node);
    } catch(error: any) {
      return this.fail(String(error?.message ?? error));
    } finally {
      this.depth--;
    }
  }

  private number(value: any, label = '操作数'): number | undefined {
    if(!finite(value)) return this.fail(`${label}不是有限数字`);
    return value;
  }

  private evalArgs(args: ExprNode[]): any[] | undefined {
    const out: any[] = [];
    for(const arg of args) {
      out.push(this.evaluate(arg));
    }
    return out;
  }

  private evalNode(node: ExprNode): any {
    switch(node.type) {
      case 'number':
      case 'string':
      case 'boolean':
        return node.value;
      case 'null':
        return null;
      case 'identifier': {
        if(node.name === 'pi' || node.name === 'PI') return Math.PI;
        if(node.name === 'e' || node.name === 'E') return Math.E;
        if(node.name === 'true') return true;
        if(node.name === 'false') return false;
        if(node.name === 'null') return null;
        return this.fail(`未知标识符：${node.name}（路径请用 path("/...")）`);
      }
      case 'unary': {
        const value = this.evaluate(node.arg);
        if(node.op === '!') return !truthy(value);
        const number = this.number(value);
        if(number === undefined) return undefined;
        return node.op === '-' ? -number : number;
      }
      case 'logical': {
        const left = this.evaluate(node.left);
        if(node.op === '&&') return truthy(left) ? this.evaluate(node.right) : left;
        return truthy(left) ? left : this.evaluate(node.right);
      }
      case 'conditional': {
        const test = this.evaluate(node.test);
        return truthy(test) ? this.evaluate(node.consequent) : this.evaluate(node.alternate);
      }
      case 'binary':
        return this.evalBinary(node);
      case 'call':
        return this.evalCall(node.name, node.args);
      default:
        return this.fail('未知表达式节点');
    }
  }

  private evalBinary(node: Extract<ExprNode, {type: 'binary'}>): any {
    const left = this.evaluate(node.left);
    const right = this.evaluate(node.right);
    const op = node.op;
    if(op === '==') return this.looseEqual(left, right);
    if(op === '!=') return !this.looseEqual(left, right);
    if(op === '+' && (typeof left === 'string' || typeof right === 'string')) {
      if(left === undefined || left === null || right === undefined || right === null) {
        return this.fail('字符串拼接的操作数为空');
      }
      if(typeof left === 'object' || typeof right === 'object') return this.fail('字符串拼接需要基础值');
      return String(left) + String(right);
    }
    if(op === '<' || op === '<=' || op === '>' || op === '>=') {
      if(typeof left === 'string' && typeof right === 'string') {
        if(op === '<') return left < right;
        if(op === '<=') return left <= right;
        if(op === '>') return left > right;
        return left >= right;
      }
      // Allow comparisons of finite numbers and numeric strings (data models
      // often store quantities as strings); other types are invalid.
      const a = this.comparableNumber(left);
      const b = this.comparableNumber(right);
      if(a === undefined || b === undefined) return this.fail('比较运算需要数字或字符串');
      if(op === '<') return a < b;
      if(op === '<=') return a <= b;
      if(op === '>') return a > b;
      return a >= b;
    }
    const a = this.number(left, '左操作数');
    if(a === undefined) return undefined;
    const b = this.number(right, '右操作数');
    if(b === undefined) return undefined;
    let result: number;
    switch(op) {
      case '+': result = a + b; break;
      case '-': result = a - b; break;
      case '*': result = a * b; break;
      case '/':
        if(b === 0) return this.fail('除数不能为 0');
        result = a / b;
        break;
      case '%':
        if(b === 0) return this.fail('取模除数不能为 0');
        result = a % b;
        break;
      case '**':
        result = Math.pow(a, b);
        break;
      default:
        return this.fail(`不支持的运算符：${op}`);
    }
    if(!Number.isFinite(result)) return this.fail('运算结果不是有限数字');
    return result;
  }

  private comparableNumber(value: any): number | undefined {
    if(finite(value)) return value;
    if(typeof value === 'string' && value.trim() !== '') {
      const parsed = Number(value);
      if(Number.isFinite(parsed)) return parsed;
    }
    return undefined;
  }

  private looseEqual(left: any, right: any): boolean {
    if(left === right) return true;
    if(left === null || left === undefined || right === null || right === undefined) return false;
    if(typeof left === 'number' && typeof right === 'string' && right.trim() !== '') return left === Number(right);
    if(typeof right === 'number' && typeof left === 'string' && left.trim() !== '') return right === Number(left);
    if(typeof left === 'boolean' && typeof right === 'number') return (left ? 1 : 0) === right;
    if(typeof right === 'boolean' && typeof left === 'number') return (right ? 1 : 0) === left;
    return false;
  }

  private evalCall(name: string, args: ExprNode[]): any {
    if(name === 'if') {
      if(args.length !== 3) return this.fail('if 需要 3 个参数');
      return truthy(this.evaluate(args[0])) ? this.evaluate(args[1]) : this.evaluate(args[2]);
    }
    if(name === 'path') {
      if(args.length !== 1) return this.fail('path 需要 1 个字符串参数');
      const pointer = this.evaluate(args[0]);
      if(typeof pointer !== 'string') return this.fail('path 参数必须是字符串，例如 path("/cpu")');
      if(pointer === '@item' || pointer === '@item.$') return this.context.item;
      if(pointer === '@index') return this.context.index;
      if(pointer.startsWith('@item.')) return getItemField(this.context.item, pointer.slice(6));
      if(pointer.startsWith('@item/')) return getItemField(this.context.item, pointer.slice(5));
      if(pointer.startsWith('/')) return getByPointer(this.context.dataModel, pointer);
      return this.fail(`path() 需要 / 开头的 JSON Pointer 或 @item/@index：${pointer}`);
    }
    if(name === 'item') {
      if(args.length > 1) return this.fail('item 最多 1 个参数');
      if(!this.context.hasItem) return undefined;
      if(args.length === 0) return this.context.item;
      const field = this.evaluate(args[0]);
      return getItemField(this.context.item, field);
    }
    if(name === 'index') {
      if(args.length !== 0) return this.fail('index 不需要参数');
      if(this.context.index === undefined) return undefined;
      return this.context.index;
    }
    const values = this.evalArgs(args);
    if(values === undefined) return undefined;
    const nums = (): number[] | undefined => {
      const out: number[] = [];
      for(const value of values) {
        if(!finite(value)) {
          this.fail(`${name}() 的参数必须是有限数字`);
          return undefined;
        }
        out.push(value);
      }
      return out;
    };
    switch(name) {
      case 'min':
      case 'max': {
        if(values.length === 0) return this.fail(`${name}() 至少需要 1 个参数`);
        const list = nums();
        if(!list) return undefined;
        return name === 'min' ? Math.min(...list) : Math.max(...list);
      }
      case 'abs': {
        if(values.length !== 1) return this.fail('abs 需要 1 个参数');
        const list = nums();
        return list ? Math.abs(list[0]) : undefined;
      }
      case 'round': {
        if(values.length < 1 || values.length > 2) return this.fail('round 需要 1 或 2 个参数');
        const list = nums();
        if(!list) return undefined;
        const digits = list.length === 2 ? Math.trunc(list[1]) : 0;
        if(digits < 0 || digits > 10) return this.fail('round 小数位需在 0–10');
        const factor = Math.pow(10, digits);
        const rounded = Math.round((list[0] + Number.EPSILON) * factor) / factor;
        return Number.isFinite(rounded) ? rounded : undefined;
      }
      case 'floor':
      case 'ceil':
      case 'sqrt':
      case 'sin':
      case 'cos':
      case 'tan':
      case 'asin':
      case 'acos':
      case 'atan': {
        if(values.length !== 1) return this.fail(`${name} 需要 1 个参数`);
        const list = nums();
        if(!list) return undefined;
        const x = list[0];
        if(name === 'sqrt' && x < 0) return this.fail('sqrt 参数不能为负数');
        if((name === 'asin' || name === 'acos') && (x < -1 || x > 1)) return this.fail(`${name} 参数需在 [-1,1]`);
        if(name === 'tan' && Math.abs(Math.cos(x)) < 1e-12) return this.fail('tan 在该角度无定义（弧度制）');
        const result = (Math as any)[name](x);
        if(!Number.isFinite(result)) return this.fail(`${name}() 结果不是有限数字`);
        return result;
      }
      case 'atan2': {
        if(values.length !== 2) return this.fail('atan2 需要 2 个参数');
        const list = nums();
        return list ? Math.atan2(list[0], list[1]) : undefined;
      }
      case 'pow': {
        if(values.length !== 2) return this.fail('pow 需要 2 个参数');
        const list = nums();
        if(!list) return undefined;
        const result = Math.pow(list[0], list[1]);
        return Number.isFinite(result) ? result : this.fail('pow() 结果不是有限数字');
      }
      case 'clamp': {
        if(values.length !== 3) return this.fail('clamp 需要 3 个参数');
        const list = nums();
        if(!list) return undefined;
        const [value, min, max] = list;
        if(min > max) return this.fail('clamp 的 min 不能大于 max');
        return Math.min(max, Math.max(min, value));
      }
      case 'len': {
        if(values.length !== 1) return this.fail('len 需要 1 个参数');
        const value = values[0];
        if(value === null || value === undefined) return 0;
        if(typeof value === 'string' || Array.isArray(value)) return value.length;
        if(isPlainObject(value)) return Object.keys(value).length;
        return this.fail('len 只支持字符串、数组、对象或空值');
      }
      default:
        return this.fail(`未知函数：${name}`);
    }
  }
}

/** Parse and evaluate a safe expression; returns undefined + diagnostic on error. */
export function evaluateExpression(source: string, context: ExprContext = {}): any {
  let ast: ExprNode;
  try {
    ast = parseExpression(source);
  } catch(error: any) {
    try {
      context.onDiagnostic?.({expr: String(source), message: String(error?.message ?? error)});
    } catch {}
    return undefined;
  }
  const evaluator = new Evaluator(String(source), context);
  const result = evaluator.evaluate(ast);
  if(typeof result === 'number' && !Number.isFinite(result)) return undefined;
  return result;
}

/** Exposed whitelist for documentation/tests. */
export const EXPR_FUNCTIONS = Object.freeze([
  'min', 'max', 'abs', 'round', 'floor', 'ceil', 'sqrt', 'sin', 'cos', 'tan',
  'asin', 'acos', 'atan', 'atan2', 'pow', 'clamp', 'len', 'if',
  'path', 'item', 'index'
]);
