import type { JsonKernel, JsonPlugin, PathSegment } from '../../types';
import { parsePath, stringifyPath } from '../../utils/path-parser';
import { isObject, isArray, isUndefined } from '../../utils/type-checks';
import { hasOwn, setOwn } from '../../utils/safe';
import { deepClone } from '../../utils/deep-clone';

// Cached regex for numeric string detection
const NUMERIC_REGEX = /^\d+$/;

// Path segment cache to avoid re-parsing the same paths
const pathCache = new Map<string, PathSegment[]>();

function getCachedSegments(path: string): PathSegment[] {
  let segments = pathCache.get(path);
  if (!segments) {
    segments = parsePath(path);
    // Limit cache size to prevent memory issues
    if (pathCache.size > 1000) {
      const firstKey = pathCache.keys().next().value;
      if (firstKey !== undefined) pathCache.delete(firstKey);
    }
    pathCache.set(path, segments);
  }
  return segments;
}

function toIndex(segment: PathSegment): number {
  if (typeof segment === 'number') return segment;
  return NUMERIC_REGEX.test(segment) ? parseInt(segment, 10) : -1;
}

/**
 * Resolves one step. Only own properties are followed, so `constructor`,
 * `__proto__`, `toString`, ... are never read from the prototype chain.
 */
function step(current: unknown, segment: PathSegment): { found: boolean; value: unknown } {
  if (isArray(current)) {
    const index = toIndex(segment);
    if (index >= 0 && index < current.length) {
      return { found: true, value: current[index] };
    }
    return { found: false, value: undefined };
  }
  if (isObject(current)) {
    const key = String(segment);
    if (hasOwn(current, key)) {
      return { found: true, value: current[key] };
    }
  }
  return { found: false, value: undefined };
}

function getByPath(value: unknown, segments: PathSegment[]): unknown {
  let current = value;
  for (const segment of segments) {
    const next = step(current, segment);
    if (!next.found) return undefined;
    current = next.value;
  }
  return current;
}

function hasByPath(value: unknown, segments: PathSegment[]): boolean {
  let current = value;
  for (const segment of segments) {
    const next = step(current, segment);
    if (!next.found) return false;
    current = next.value;
  }
  return true;
}

function setByPath(value: unknown, segments: PathSegment[], newValue: unknown): unknown {
  function setRecursive(current: unknown, segs: PathSegment[]): unknown {
    if (segs.length === 0) {
      return newValue;
    }

    const [segment, ...rest] = segs as [PathSegment, ...PathSegment[]];
    const index = toIndex(segment);

    // Existing arrays are indexed; a missing container is created as an array
    // only when the segment is numeric. Existing objects keep numeric-looking
    // keys as object keys (they are never converted into arrays).
    if (isArray(current) || (index >= 0 && (current === null || current === undefined))) {
      if (index < 0) {
        return current;
      }
      const arr = isArray(current) ? [...current] : [];
      arr[index] = setRecursive(arr[index], rest);
      return arr;
    }

    if (isObject(current) || current === null || current === undefined) {
      const obj: Record<string, unknown> = {};
      if (isObject(current)) {
        for (const k of Object.keys(current)) setOwn(obj, k, current[k]);
      }
      const key = String(segment);
      setOwn(obj, key, setRecursive(hasOwn(obj, key) ? obj[key] : undefined, rest));
      return obj;
    }

    return current;
  }

  // The result never shares structure with the input.
  return setRecursive(deepClone(value), segments);
}

function removeByPath(value: unknown, segments: PathSegment[]): unknown {
  if (segments.length === 0) {
    return undefined;
  }

  function removeRecursive(current: unknown, segs: PathSegment[]): unknown {
    const [segment, ...rest] = segs as [PathSegment, ...PathSegment[]];
    const next = step(current, segment);
    if (!next.found) {
      // Nothing to remove: return the value unchanged (no keys are created).
      return current;
    }

    if (isArray(current)) {
      const index = toIndex(segment);
      if (rest.length === 0) {
        return [...current.slice(0, index), ...current.slice(index + 1)];
      }
      const result = [...current];
      result[index] = removeRecursive(next.value, rest);
      return result;
    }

    const obj = current as Record<string, unknown>;
    const key = String(segment);
    const result: Record<string, unknown> = {};
    for (const k of Object.keys(obj)) {
      if (k === key && rest.length === 0) continue;
      setOwn(result, k, k === key ? removeRecursive(next.value, rest) : obj[k]);
    }
    return result;
  }

  return removeRecursive(deepClone(value), segments);
}

function collectPaths(value: unknown, prefix: PathSegment[] = [], paths: string[] = []): string[] {
  if (prefix.length > 0) {
    paths.push(stringifyPath(prefix));
  }

  if (isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      collectPaths(value[i], [...prefix, i], paths);
    }
  } else if (isObject(value)) {
    for (const key of Object.keys(value)) {
      collectPaths(value[key], [...prefix, key], paths);
    }
  }

  return paths;
}

export function createQueryPlugin(): JsonPlugin {
  return {
    name: 'query',
    version: '1.0.0',

    install(kernel: JsonKernel) {
      /** @example
       * ```ts
       * import { json } from '@oxog/json';
       *
       * // Get nested property
       * json.get({ user: { name: 'John' } }, 'user.name');
       * // => 'John'
       *
       * // Array access
       * json.get({ items: [{ id: 1 }] }, 'items[0].id');
       * // => 1
       *
       * // With fallback
       * json.get({ user: {} }, 'user.name', 'Anonymous');
       * // => 'Anonymous'
       * ```
       */
      kernel.register(
        'get',
        (...args: unknown[]): unknown => {
          // `get(name)` is the kernel's method lookup, which this overload shadows
          if (args.length === 1 && typeof args[0] === 'string') return kernel.get(args[0]);
          const [obj, path, fallback] = args as [unknown, string, unknown];
          const segments = getCachedSegments(path);
          const result = getByPath(obj, segments);
          return isUndefined(result) ? fallback : result;
        },
        'query'
      );

      /** @example
       * ```ts
       * import { json } from '@oxog/json';
       *
       * // Set nested property
       * json.set({ user: {} }, 'user.name', 'John');
       * // => { user: { name: 'John' } }
       *
       * // Array index
       * json.set({ items: [] }, 'items[0]', { id: 1 });
       * // => { items: [{ id: 1 }] }
       *
       * // Create nested path
       * json.set({}, 'a.b.c', 'value');
       * // => { a: { b: { c: 'value' } } }
       * ```
       */
      kernel.register(
        'set',
        (obj: unknown, path: string, value: unknown): unknown => {
          const segments = getCachedSegments(path);
          return setByPath(obj, segments, value);
        },
        'query'
      );

      /** @example
       * ```ts
       * import { json } from '@oxog/json';
       *
       * json.has({ user: { name: 'John' } }, 'user.name');
       * // => true
       *
       * json.has({ user: {} }, 'user.age');
       * // => false
       *
       * json.has({ items: [1, 2, 3] }, 'items[2]');
       * // => true
       * ```
       */
      kernel.register(
        'has',
        (...args: unknown[]): boolean => {
          // `has(name)` is the kernel's method lookup, which this overload shadows
          if (args.length === 1 && typeof args[0] === 'string') return kernel.has(args[0]);
          const [obj, path] = args as [unknown, string];
          const segments = getCachedSegments(path);
          return hasByPath(obj, segments);
        },
        'query'
      );

      /** @example
       * ```ts
       * import { json } from '@oxog/json';
       *
       * json.remove({ user: { name: 'John', age: 30 } }, 'user.age');
       * // => { user: { name: 'John' } }
       *
       * json.remove({ items: [1, 2, 3] }, 'items[1]');
       * // => { items: [1, 3] }
       * ```
       */
      kernel.register(
        'remove',
        (obj: unknown, path: string): unknown => {
          const segments = getCachedSegments(path);
          return removeByPath(obj, segments);
        },
        'query'
      );

      /** @example
       * ```ts
       * import { json } from '@oxog/json';
       *
       * json.paths({ user: { name: 'John', age: 30 } });
       * // => ['user', 'user.name', 'user.age']
       *
       * json.paths({ items: [{ id: 1 }, { id: 2 }] });
       * // => ['items', 'items[0]', 'items[0].id', 'items[1]', 'items[1].id']
       * ```
       */
      kernel.register(
        'paths',
        (obj: unknown): string[] => {
          return collectPaths(obj);
        },
        'query'
      );
    },
  };
}

export const queryPlugin = createQueryPlugin();
