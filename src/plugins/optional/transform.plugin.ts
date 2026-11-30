import type { JsonKernel, JsonPlugin, MergeOptions, FlattenOptions } from '../../types';
import { isObject, isArray, hasOwn, setOwn } from '../../utils';

function mergeArrays(target: unknown[], source: unknown[], options: MergeOptions): unknown[] {
  switch (options.arrayMerge) {
    case 'concat':
      return [...target, ...source];
    case 'merge': {
      const result = [...target];
      for (let i = 0; i < source.length; i++) {
        result[i] = i < target.length ? deepMerge(target[i], source[i], options) : source[i];
      }
      return result;
    }
    case 'replace':
    default:
      return source;
  }
}

/**
 * Immutable deep merge. Keys are copied as own properties (`__proto__`,
 * `constructor`, ... are plain data and never modify a prototype).
 */
function deepMerge(target: unknown, source: unknown, options: MergeOptions = {}): unknown {
  const deep = options.deep ?? true;

  if (isArray(target) && isArray(source)) {
    return mergeArrays(target, source, options);
  }

  if (!isObject(target) || !isObject(source)) {
    return source;
  }

  const result: Record<string, unknown> = {};
  for (const key of Object.keys(target)) {
    setOwn(result, key, target[key]);
  }
  for (const key of Object.keys(source)) {
    const existing = hasOwn(result, key) ? result[key] : undefined;
    const incoming = source[key];
    if (
      deep &&
      ((isObject(existing) && isObject(incoming)) || (isArray(existing) && isArray(incoming)))
    ) {
      setOwn(result, key, deepMerge(existing, incoming, options));
    } else {
      setOwn(result, key, incoming);
    }
  }
  return result;
}

function flattenObject(
  obj: unknown,
  options: FlattenOptions = {}
): Record<string, unknown> {
  const { separator = '.', safe = false } = options || {};
  const result: Record<string, unknown> = {};

  function flatten(current: unknown, prefix: string = ''): void {
    if (isObject(current)) {
      for (const key of Object.keys(current)) {
        const newKey = prefix ? `${prefix}${separator}${key}` : key;
        if (safe && newKey.includes(separator)) {
          setOwn(result, newKey.replace(/\./g, '\\.'), current[key]);
        } else {
          flatten(current[key], newKey);
        }
      }
    } else if (isArray(current)) {
      for (let i = 0; i < current.length; i++) {
        const newKey = prefix ? `${prefix}[${i}]` : `[${i}]`;
        flatten(current[i], newKey);
      }
    } else {
      setOwn(result, prefix, current);
    }
  }

  flatten(obj);
  return result;
}

function unflattenObject(
  obj: Record<string, unknown>,
  separator: string = '.'
): unknown {
  const result: Record<string, unknown> = {};

  for (const key of Object.keys(obj)) {
    const parts = key.split(separator).filter((part) => part !== '');
    if (parts.length === 0) continue;
    let current: Record<string, unknown> = result;

    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i]!;
      // Only own properties are followed, so "__proto__" / "constructor.prototype"
      // segments create plain nested objects instead of reaching Object.prototype.
      if (!hasOwn(current, part) || !isObject(current[part])) {
        setOwn(current, part, {});
      }
      current = current[part] as Record<string, unknown>;
    }

    setOwn(current, parts[parts.length - 1]!, obj[key]);
  }

  return result;
}

function pickKeys(obj: unknown, keys: string[] | string): unknown {
  if (!isObject(obj)) return obj;

  const keysArray = Array.isArray(keys) ? keys : [keys];

  const result: Record<string, unknown> = {};
  for (const key of keysArray) {
    if (hasOwn(obj, key)) {
      setOwn(result, key, obj[key]);
    }
  }
  return result;
}

function omitKeys(obj: unknown, keys: string[] | string): unknown {
  if (!isObject(obj)) return obj;

  const keysArray = Array.isArray(keys) ? keys : [keys];

  const result: Record<string, unknown> = {};
  for (const key of Object.keys(obj)) {
    if (!keysArray.includes(key)) {
      setOwn(result, key, obj[key]);
    }
  }
  return result;
}

function sortObjectKeys(obj: unknown): unknown {
  if (isArray(obj)) {
    return obj.map(sortObjectKeys);
  }

  if (isObject(obj)) {
    const sorted: Record<string, unknown> = {};
    const keys = Object.keys(obj).sort();
    for (const key of keys) {
      setOwn(sorted, key, sortObjectKeys(obj[key]));
    }
    return sorted;
  }

  return obj;
}

/**
 * Maps every leaf value. `key` is the property name (or array index as a
 * string) holding the value; it is `''` for a primitive root.
 */
function mapObjectValues(
  obj: unknown,
  fn: (value: unknown, key: string) => unknown,
  key: string = ''
): unknown {
  if (isArray(obj)) {
    return obj.map((item, i) => mapObjectValues(item, fn, String(i)));
  }

  if (isObject(obj)) {
    const result: Record<string, unknown> = {};
    for (const k of Object.keys(obj)) {
      setOwn(result, k, mapObjectValues(obj[k], fn, k));
    }
    return result;
  }

  return fn(obj, key);
}

/**
 * Keeps leaf values for which `fn(value, key)` is truthy. Containers that end
 * up empty are dropped; `undefined` is returned when nothing matches.
 */
function filterObjectValues(
  obj: unknown,
  fn: (value: unknown, key: string) => boolean,
  key: string = ''
): unknown {
  if (isArray(obj)) {
    const result: unknown[] = [];
    for (let i = 0; i < obj.length; i++) {
      const filtered = filterObjectValues(obj[i], fn, String(i));
      if (filtered !== undefined) {
        result.push(filtered);
      }
    }
    return result.length > 0 ? result : undefined;
  }

  if (isObject(obj)) {
    const result: Record<string, unknown> = {};
    for (const k of Object.keys(obj)) {
      const filtered = filterObjectValues(obj[k], fn, k);
      if (filtered !== undefined) {
        setOwn(result, k, filtered);
      }
    }
    return Object.keys(result).length > 0 ? result : undefined;
  }

  return fn(obj, key) ? obj : undefined;
}

export function createTransformPlugin(): JsonPlugin {
  return {
    name: 'transform',
    version: '1.0.0',

    install(kernel: JsonKernel) {
      /** @example
       * ```ts
       * import { json } from '@oxog/json';
       * json.use(transformPlugin);
       *
       * // Simple merge
       * json.merge({ a: 1 }, { b: 2 });
       * // => { a: 1, b: 2 }
       *
       * // Deep merge
       * json.merge({ user: { name: 'John' } }, { user: { age: 30 } }, { deep: true });
       * // => { user: { name: 'John', age: 30 } }
       *
       * // Array merge with concat
       * json.merge({ items: [1] }, { items: [2] }, { arrayMerge: 'concat' });
       * // => { items: [1, 2] }
       * ```
       */
      kernel.register('merge', (...args: unknown[]): unknown => {
        const last = args[args.length - 1];
        const hasOptions = isObject(last) && (hasOwn(last, 'deep') || hasOwn(last, 'arrayMerge'));
        const options: MergeOptions = hasOptions ? (last as MergeOptions) : {};
        const objects = hasOptions ? args.slice(0, -1) : args;

        let result: unknown = {};
        for (const obj of objects) {
          result = deepMerge(result, obj, options);
        }
        return result;
      }, 'transform');

      /** @example
       * ```ts
       * import { json } from '@oxog/json';
       * json.use(transformPlugin);
       *
       * json.flatten({ user: { name: 'John', age: 30 } });
       * // => { 'user.name': 'John', 'user.age': 30 }
       *
       * // Custom separator
       * json.flatten({ a: { b: { c: 1 } } }, { separator: '_' });
       * // => { 'a_b_c': 1 }
       * ```
       */
      kernel.register('flatten', (obj: unknown, options?: FlattenOptions): Record<string, unknown> => {
        return flattenObject(obj, options);
      }, 'transform');

      /** @example
       * ```ts
       * import { json } from '@oxog/json';
       * json.use(transformPlugin);
       *
       * json.unflatten({ 'user.name': 'John', 'user.age': 30 });
       * // => { user: { name: 'John', age: 30 } }
       *
       * // Custom separator
       * json.unflatten({ 'a_b_c': 1 }, '_');
       * // => { a: { b: { c: 1 } } }
       * ```
       */
      kernel.register('unflatten', (obj: Record<string, unknown>, separator?: string): unknown => {
        return unflattenObject(obj, separator);
      }, 'transform');

      /** @example
       * ```ts
       * import { json } from '@oxog/json';
       * json.use(transformPlugin);
       *
       * // Pick multiple keys
       * json.pick({ name: 'John', age: 30, email: 'john@example.com' }, ['name', 'email']);
       * // => { name: 'John', email: 'john@example.com' }
       *
       * // Pick single key
       * json.pick({ name: 'John', age: 30 }, 'name');
       * // => { name: 'John' }
       * ```
       */
      kernel.register('pick', (obj: unknown, keys: string[] | string): unknown => {
        return pickKeys(obj, keys);
      }, 'transform');

      /** @example
       * ```ts
       * import { json } from '@oxog/json';
       * json.use(transformPlugin);
       *
       * // Omit multiple keys
       * json.omit({ name: 'John', age: 30, password: 'secret' }, ['password']);
       * // => { name: 'John', age: 30 }
       *
       * // Omit single key
       * json.omit({ name: 'John', age: 30, password: 'secret' }, 'password');
       * // => { name: 'John', age: 30 }
       * ```
       */
      kernel.register('omit', (obj: unknown, keys: string[] | string): unknown => {
        return omitKeys(obj, keys);
      }, 'transform');

      /** @example
       * ```ts
       * import { json } from '@oxog/json';
       * json.use(transformPlugin);
       *
       * json.sortKeys({ z: 1, a: 2, m: 3 });
       * // => { a: 2, m: 3, z: 1 }
       *
       * // Nested objects are also sorted
       * json.stringify(json.sortKeys({ b: { z: 1, a: 2 } }));
       * // => '{"b":{"a":2,"z":1}}'
       * ```
       */
      kernel.register('sortKeys', (obj: unknown): unknown => {
        return sortObjectKeys(obj);
      }, 'transform');

      /** @example
       * ```ts
       * import { json } from '@oxog/json';
       * json.use(transformPlugin);
       *
       * // Double all numbers
       * json.mapValues({ a: 1, b: 2, c: 3 }, (v) => typeof v === 'number' ? v * 2 : v);
       * // => { a: 2, b: 4, c: 6 }
       *
       * // Transform strings
       * json.mapValues({ name: 'john' }, (v) => typeof v === 'string' ? v.toUpperCase() : v);
       * // => { name: 'JOHN' }
       * ```
       */
      kernel.register('mapValues', (obj: unknown, fn: (value: unknown, key: string) => unknown): unknown => {
        return mapObjectValues(obj, (value, key) => fn(value, key));
      }, 'transform');

      /** @example
       * ```ts
       * import { json } from '@oxog/json';
       * json.use(transformPlugin);
       *
       * // Filter by value type
       * json.filterValues({ a: 1, b: 'text', c: 2 }, (v) => typeof v === 'number');
       * // => { a: 1, c: 2 }
       *
       * // Filter by key name
       * json.filterValues({ foo: 1, bar: 2, baz: 3 }, (v, k) => k.startsWith('b'));
       * // => { bar: 2, baz: 3 }
       * ```
       */
      kernel.register('filterValues', (obj: unknown, fn: (value: unknown, key: string) => boolean): unknown => {
        return filterObjectValues(obj, (value, key) => fn(value, key));
      }, 'transform');
    },
  };
}

export const transformPlugin = createTransformPlugin();
