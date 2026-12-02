import type { JsonKernel, JsonPlugin } from '../../types';
import { JsonPathError } from '../../errors';
import { isObject, isArray, hasOwn, deepEqual } from '../../utils';

/**
 * JSONPath subset:
 *   $                     root
 *   .name  ['name']       child member (own properties only)
 *   .*  [*]               all children
 *   ..name  ..*  ..[0]    descendants (document order)
 *   [0]  [-1]             array index (negative counts from the end)
 *   [start:end:step]      array slice (negative bounds allowed, step > 0)
 *   [0,2]  ['a','b']      unions
 *   [?(@.a.b op value)]   filters with ==, !=, <, <=, >, >= (strict comparison)
 *   [?(@.a)]              existence filter
 *
 * Unsupported or malformed syntax throws `JsonPathError` instead of silently
 * returning a wrong result.
 */

type Selector =
  | { kind: 'name'; name: string }
  | { kind: 'wildcard' }
  | { kind: 'index'; index: number }
  | { kind: 'slice'; start?: number | undefined; end?: number | undefined; step: number }
  | {
      kind: 'union';
      items: Array<{ kind: 'name'; name: string } | { kind: 'index'; index: number }>;
    }
  | { kind: 'filter'; filter: Filter };

interface Segment {
  descendant: boolean;
  selector: Selector;
}

type Filter =
  | { type: 'exists'; path: string[] }
  | { type: 'compare'; path: string[]; op: string; value: unknown };

const NAME_START = /[A-Za-z_$]/;
const NAME_CHAR = /[A-Za-z0-9_$]/;
// Linear-time: the dotted path is unambiguous and the operator list is fixed.
const FILTER_REGEX = /^@((?:\.[A-Za-z_$][A-Za-z0-9_$]*)+)\s*(?:(==|!=|<=|>=|<|>)\s*(.+))?$/;

const compiledCache = new Map<string, Segment[]>();

function fail(message: string, expression: string): never {
  throw new JsonPathError(message, { expression });
}

function compile(expression: string): Segment[] {
  const cached = compiledCache.get(expression);
  if (cached) return cached;

  if (typeof expression !== 'string') {
    fail('JSONPath expression must be a string', String(expression));
  }

  const segments: Segment[] = [];
  const len = expression.length;
  let i = 0;

  const skipWs = (): void => {
    while (i < len && /\s/.test(expression[i]!)) i++;
  };

  const readName = (): string => {
    const start = i;
    if (i < len && NAME_START.test(expression[i]!)) {
      i++;
      while (i < len && NAME_CHAR.test(expression[i]!)) i++;
    }
    if (start === i) fail(`Expected a member name at position ${i}`, expression);
    return expression.slice(start, i);
  };

  const readString = (): string => {
    const quote = expression[i];
    i++;
    let out = '';
    while (i < len && expression[i] !== quote) {
      if (expression[i] === '\\' && i + 1 < len) {
        out += expression[i + 1];
        i += 2;
      } else {
        out += expression[i];
        i++;
      }
    }
    if (i >= len) fail('Unterminated string in JSONPath expression', expression);
    i++; // closing quote
    return out;
  };

  const readInt = (): number | undefined => {
    const start = i;
    if (expression[i] === '-') i++;
    while (i < len && expression[i]! >= '0' && expression[i]! <= '9') i++;
    const text = expression.slice(start, i);
    if (text === '') return undefined;
    if (text === '-') fail(`Invalid number at position ${start}`, expression);
    return parseInt(text, 10);
  };

  const readBracket = (): Selector => {
    i++; // '['
    skipWs();

    if (expression[i] === '?') {
      i++;
      skipWs();
      if (expression[i] !== '(') fail('Expected "(" after "?" in filter', expression);
      i++;
      let depth = 1;
      const start = i;
      let quote: string | null = null;
      while (i < len && depth > 0) {
        const c = expression[i]!;
        if (quote) {
          if (c === '\\') i++;
          else if (c === quote) quote = null;
        } else if (c === '"' || c === "'") quote = c;
        else if (c === '(') depth++;
        else if (c === ')') depth--;
        i++;
      }
      if (depth !== 0) fail('Unterminated filter expression', expression);
      const filter = parseFilter(expression.slice(start, i - 1).trim(), expression);
      skipWs();
      if (expression[i] !== ']') fail('Expected "]" after filter', expression);
      i++;
      return { kind: 'filter', filter };
    }

    if (expression[i] === '*') {
      i++;
      skipWs();
      if (expression[i] !== ']') fail('Expected "]" after "*"', expression);
      i++;
      return { kind: 'wildcard' };
    }

    // Slice: [start:end:step]
    const save = i;
    const first = readInt();
    skipWs();
    if (expression[i] === ':') {
      i++;
      skipWs();
      const end = readInt();
      skipWs();
      let step = 1;
      if (expression[i] === ':') {
        i++;
        skipWs();
        const s = readInt();
        if (s !== undefined) step = s;
        skipWs();
      }
      if (step <= 0) fail('Slice step must be a positive integer', expression);
      if (expression[i] !== ']') fail('Expected "]" after slice', expression);
      i++;
      return { kind: 'slice', start: first, end, step };
    }
    i = save;

    // Index, name or union
    const items: Array<{ kind: 'name'; name: string } | { kind: 'index'; index: number }> = [];
    while (true) {
      skipWs();
      const c = expression[i];
      if (c === '"' || c === "'") {
        items.push({ kind: 'name', name: readString() });
      } else if (c === '-' || (c !== undefined && c >= '0' && c <= '9')) {
        items.push({ kind: 'index', index: readInt()! });
      } else {
        fail(`Unsupported bracket expression at position ${i}`, expression);
      }
      skipWs();
      if (expression[i] === ',') {
        i++;
        continue;
      }
      if (expression[i] === ']') {
        i++;
        break;
      }
      fail(`Expected "," or "]" at position ${i}`, expression);
    }
    return items.length === 1 ? items[0]! : { kind: 'union', items };
  };

  skipWs();
  if (expression[i] === '$') i++;

  while (i < len) {
    skipWs();
    if (i >= len) break;
    const c = expression[i];

    if (c === '.') {
      let descendant = false;
      if (expression[i + 1] === '.') {
        descendant = true;
        i += 2;
      } else {
        i++;
      }
      if (expression[i] === '*') {
        i++;
        segments.push({ descendant, selector: { kind: 'wildcard' } });
      } else if (expression[i] === '[' && descendant) {
        segments.push({ descendant, selector: readBracket() });
      } else {
        segments.push({ descendant, selector: { kind: 'name', name: readName() } });
      }
    } else if (c === '[') {
      segments.push({ descendant: false, selector: readBracket() });
    } else if (segments.length === 0 && c !== undefined && NAME_START.test(c)) {
      // Leading member name without "$." (e.g. "store.books")
      segments.push({ descendant: false, selector: { kind: 'name', name: readName() } });
    } else {
      fail(`Unexpected character "${c}" at position ${i}`, expression);
    }
  }

  if (compiledCache.size > 1000) {
    const firstKey = compiledCache.keys().next().value;
    if (firstKey !== undefined) compiledCache.delete(firstKey);
  }
  compiledCache.set(expression, segments);
  return segments;
}

function parseFilter(expr: string, expression: string): Filter {
  const match = FILTER_REGEX.exec(expr);
  if (!match) {
    fail(`Unsupported filter expression "${expr}"`, expression);
  }
  const path = match[1]!.slice(1).split('.');
  if (match[2] === undefined) {
    return { type: 'exists', path };
  }
  const raw = match[3]!.trim();
  let value: unknown;
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
    if (raw.length < 2) fail(`Invalid literal "${raw}" in filter`, expression);
    value = raw.slice(1, -1);
  } else if (raw === 'true') {
    value = true;
  } else if (raw === 'false') {
    value = false;
  } else if (raw === 'null') {
    value = null;
  } else if (raw !== '' && Number.isFinite(Number(raw))) {
    value = Number(raw);
  } else {
    fail(`Invalid literal "${raw}" in filter`, expression);
  }
  return { type: 'compare', path, op: match[2], value };
}

function resolveFilterPath(item: unknown, path: string[]): { found: boolean; value: unknown } {
  let current = item;
  for (const key of path) {
    if (isObject(current) && hasOwn(current, key)) {
      current = current[key];
    } else {
      return { found: false, value: undefined };
    }
  }
  return { found: true, value: current };
}

function matchesFilter(item: unknown, filter: Filter): boolean {
  const { found, value } = resolveFilterPath(item, filter.path);
  if (filter.type === 'exists') return found;
  if (!found) return filter.op === '!=';

  const expected = filter.value;
  switch (filter.op) {
    case '==':
      return deepEqual(value, expected);
    case '!=':
      return !deepEqual(value, expected);
    default: {
      // Ordering comparisons only between two numbers or two strings.
      const comparable =
        (typeof value === 'number' && typeof expected === 'number') ||
        (typeof value === 'string' && typeof expected === 'string');
      if (!comparable) return false;
      const a = value;
      const b = expected;
      if (filter.op === '<') return a < b;
      if (filter.op === '<=') return a <= b;
      if (filter.op === '>') return a > b;
      return a >= b;
    }
  }
}

function normalizeIndex(index: number, length: number): number {
  return index < 0 ? length + index : index;
}

function applySelector(node: unknown, selector: Selector, out: unknown[]): void {
  switch (selector.kind) {
    case 'name':
      if (isObject(node) && hasOwn(node, selector.name)) {
        out.push(node[selector.name]);
      }
      return;
    case 'wildcard':
      if (isArray(node)) {
        for (const item of node) out.push(item);
      } else if (isObject(node)) {
        for (const key of Object.keys(node)) out.push(node[key]);
      }
      return;
    case 'index':
      if (isArray(node)) {
        const index = normalizeIndex(selector.index, node.length);
        if (index >= 0 && index < node.length) out.push(node[index]);
      }
      return;
    case 'slice': {
      if (!isArray(node)) return;
      const length = node.length;
      const clamp = (n: number): number => Math.min(Math.max(normalizeIndex(n, length), 0), length);
      const start = selector.start === undefined ? 0 : clamp(selector.start);
      const end = selector.end === undefined ? length : clamp(selector.end);
      for (let i = start; i < end; i += selector.step) out.push(node[i]);
      return;
    }
    case 'union':
      for (const item of selector.items) applySelector(node, item, out);
      return;
    case 'filter':
      if (isArray(node)) {
        for (const item of node) if (matchesFilter(item, selector.filter)) out.push(item);
      } else if (isObject(node)) {
        for (const key of Object.keys(node)) {
          if (matchesFilter(node[key], selector.filter)) out.push(node[key]);
        }
      }
      return;
  }
}

/** Node itself followed by all its descendants in document order (iterative, no recursion limit). */
const EXIT = Symbol('exit');

function descendantsOrSelf(node: unknown): unknown[] {
  const result: unknown[] = [];
  // Containers on the current path: a reference back to one of them is a cycle and is
  // not followed (shared, non-circular references are still visited every time).
  const ancestors = new Set<object>();
  const stack: unknown[] = [node];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === EXIT) {
      ancestors.delete(stack.pop() as object);
      continue;
    }
    const children: unknown[] | undefined = isArray(current)
      ? current
      : isObject(current)
        ? Object.keys(current).map((k) => current[k])
        : undefined;
    if (children) {
      if (ancestors.has(current as object)) continue;
      ancestors.add(current as object);
      stack.push(current, EXIT);
    }
    result.push(current);
    if (children) for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  return result;
}

export function queryPath(data: unknown, expression: string): unknown[] {
  const segments = compile(expression);
  let nodes: unknown[] = [data];
  for (const segment of segments) {
    const next: unknown[] = [];
    for (const node of nodes) {
      if (segment.descendant) {
        for (const d of descendantsOrSelf(node)) applySelector(d, segment.selector, next);
      } else {
        applySelector(node, segment.selector, next);
      }
    }
    nodes = next;
    if (nodes.length === 0) break;
  }
  return nodes.filter((n) => n !== undefined);
}

export function createPathPlugin(): JsonPlugin {
  return {
    name: 'path',
    version: '1.0.0',

    install(kernel: JsonKernel) {
      /**
       * Query JSON data using JSONPath expressions
       * @example
       * json.query({user: {name: "John"}}, "$.user.name") returns ["John"]
       * @example
       * json.query({items: [{id: 1}, {id: 2}]}, "$.items[*].id") returns [1, 2]
       * @example
       * json.query({a: {b: {c: 1}}}, "$..c") returns [1]
       */
      kernel.register(
        'query',
        (data: unknown, expression: string): unknown[] => {
          return queryPath(data, expression);
        },
        'path'
      );
    },
  };
}

export const pathPlugin = createPathPlugin();
