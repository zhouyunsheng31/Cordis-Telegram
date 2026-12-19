/*
 * Small dependency-free semver range checker for plugin manifests.
 *
 * Supports the subset needed by plugin `apiVersion` / `dependencies`:
 *   exact (1.2.3), * / x, ^, ~, >=, >, <=, <, =,
 *   space/comma separated AND comparator sets, `||` for OR.
 * Prerelease tags are parsed and compared (a prerelease sorts before its
 * release), but range semantics are intentionally simple: the comparator is
 * evaluated against the parsed version including prerelease ordering.
 */

export type ParsedVersion = {
  major: number;
  minor: number;
  patch: number;
  prerelease: string;
  raw: string;
};

const VERSION_RE = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export function parseVersion(input: string): ParsedVersion | null {
  if(typeof input !== 'string') return null;
  const match = VERSION_RE.exec(input.trim());
  if(!match) return null;
  return {
    major: Number(match[1]),
    minor: match[2] === undefined ? 0 : Number(match[2]),
    patch: match[3] === undefined ? 0 : Number(match[3]),
    prerelease: match[4] ?? '',
    raw: input.trim()
  };
}

function comparePrerelease(left: string, right: string): number {
  if(left === right) return 0;
  if(!left) return 1; // release > prerelease
  if(!right) return -1;
  const leftParts = left.split('.');
  const rightParts = right.split('.');
  const length = Math.max(leftParts.length, rightParts.length);
  for(let i = 0; i < length; i++) {
    const a = leftParts[i];
    const b = rightParts[i];
    if(a === undefined) return -1;
    if(b === undefined) return 1;
    const aNum = /^\d+$/.test(a);
    const bNum = /^\d+$/.test(b);
    if(aNum && bNum) {
      const diff = Number(a) - Number(b);
      if(diff) return diff < 0 ? -1 : 1;
    } else if(aNum !== bNum) {
      return aNum ? -1 : 1;
    } else if(a !== b) {
      return a < b ? -1 : 1;
    }
  }
  return 0;
}

export function compareVersions(left: string | ParsedVersion, right: string | ParsedVersion): number {
  const a = typeof left === 'string' ? parseVersion(left) : left;
  const b = typeof right === 'string' ? parseVersion(right) : right;
  if(!a || !b) return 0;
  if(a.major !== b.major) return a.major < b.major ? -1 : 1;
  if(a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if(a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  return comparePrerelease(a.prerelease, b.prerelease);
}

type Comparator = {
  op: '>' | '>=' | '<' | '<=' | '=' | 'any';
  version?: ParsedVersion;
};

function isWildcardPart(part: string): boolean {
  return part === '*' || part === 'x' || part === 'X';
}

function parsePartial(part: string): {major?: number; minor?: number; patch?: number; prerelease?: string} | null {
  const match = /^v?(\d+|x|X|\*)(?:\.(\d+|x|X|\*))?(?:\.(\d+|x|X|\*))?(?:-([0-9A-Za-z.-]+))?$/.exec(part);
  if(!match) return null;
  const parsePart = (value: string | undefined) => {
    if(value === undefined || isWildcardPart(value)) return undefined;
    return Number(value);
  };
  return {
    major: parsePart(match[1]),
    minor: parsePart(match[2]),
    patch: parsePart(match[3]),
    prerelease: match[4]
  };
}

function makeVersion(major: number, minor: number, patch: number, prerelease = ''): ParsedVersion {
  return {major, minor, patch, prerelease, raw: `${major}.${minor}.${patch}${prerelease ? `-${prerelease}` : ''}`};
}

function parseComparator(token: string): Comparator[] | null {
  const trimmed = token.trim();
  if(!trimmed) return [];
  if(trimmed === '*' || trimmed === 'x' || trimmed === 'X') return [{op: 'any'}];

  const match = /^(\^|~|>=|<=|>|<|=)?\s*(.+)$/.exec(trimmed);
  if(!match) return null;
  const op: string = match[1] ?? '=';
  const partial = parsePartial(match[2]);
  if(!partial) return null;
  const {major, minor, patch, prerelease} = partial;

  if(major === undefined) return [{op: 'any'}];

  if(op === '^') {
    const lower = makeVersion(major, minor ?? 0, patch ?? 0, prerelease ?? '');
    let upper: ParsedVersion;
    if(major > 0) upper = makeVersion(major + 1, 0, 0);
    else if(minor !== undefined && minor > 0) upper = makeVersion(0, minor + 1, 0);
    else if(patch !== undefined) upper = makeVersion(0, 0, patch + 1);
    else if(minor !== undefined) upper = makeVersion(0, 1, 0);
    else upper = makeVersion(1, 0, 0);
    return [{op: '>=', version: lower}, {op: '<', version: upper}];
  }

  if(op === '~') {
    const lower = makeVersion(major, minor ?? 0, patch ?? 0, prerelease ?? '');
    const upper = minor !== undefined ? makeVersion(major, minor + 1, 0) : makeVersion(major + 1, 0, 0);
    return [{op: '>=', version: lower}, {op: '<', version: upper}];
  }

  if(op === '=') {
    if(minor === undefined) {
      return [
        {op: '>=', version: makeVersion(major, 0, 0)},
        {op: '<', version: makeVersion(major + 1, 0, 0)}
      ];
    }
    if(patch === undefined) {
      return [
        {op: '>=', version: makeVersion(major, minor, 0)},
        {op: '<', version: makeVersion(major, minor + 1, 0)}
      ];
    }
    return [{op: '=', version: makeVersion(major, minor, patch, prerelease ?? '')}];
  }

  // Range operators with partial versions are treated as full versions.
  return [{op: op as Comparator['op'], version: makeVersion(major, minor ?? 0, patch ?? 0, prerelease ?? '')}];
}

function parseComparatorSet(set: string): Comparator[] | null {
  const tokens = set.trim().split(/[\s,]+/).filter(Boolean);
  if(!tokens.length) return [{op: 'any'}];
  const comparators: Comparator[] = [];
  // Allow "> = 1.0.0" style spaces inside operator-less tokens only if already merged.
  for(const token of tokens) {
    const parsed = parseComparator(token);
    if(!parsed) return null;
    comparators.push(...parsed);
  }
  return comparators;
}

function testComparator(version: ParsedVersion, comparator: Comparator): boolean {
  if(comparator.op === 'any') return true;
  if(!comparator.version) return true;
  const cmp = compareVersions(version, comparator.version);
  switch(comparator.op) {
    case '>': return cmp > 0;
    case '>=': return cmp >= 0;
    case '<': return cmp < 0;
    case '<=': return cmp <= 0;
    case '=': return cmp === 0;
    default: return false;
  }
}

/**
 * Returns true when `version` satisfies `range`.
 * Invalid version or range returns false (callers can report a diagnostic).
 */
export function satisfiesVersionRange(version: string, range: string): boolean {
  const parsed = parseVersion(version);
  if(!parsed) return false;
  if(typeof range !== 'string') return false;
  const normalizedRange = range.trim();
  if(!normalizedRange) return false;
  const sets = normalizedRange.split('||');
  for(const set of sets) {
    const comparators = parseComparatorSet(set);
    if(!comparators) continue;
    if(comparators.every((comparator) => testComparator(parsed, comparator))) return true;
  }
  return false;
}

export function isValidVersion(value: string): boolean {
  return parseVersion(value) !== null;
}

export function isValidRange(range: string): boolean {
  if(typeof range !== 'string') return false;
  const sets = range.trim().split('||');
  if(!sets.length) return false;
  return sets.every((set) => parseComparatorSet(set) !== null);
}
