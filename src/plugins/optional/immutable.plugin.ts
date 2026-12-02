import type { JsonKernel, JsonPlugin, PathSegment } from '../../types';
import { isObject, isArray, deepClone, hasOwn, setOwn } from '../../utils';
import { parsePath } from '../../utils/path-parser';

function deepFreeze<T>(obj: T): T {
  if (obj === null || typeof obj !== 'object') {
    return obj;
  }

  if (isArray(obj)) {
    Object.freeze(obj);
    for (const item of obj) {
      deepFreeze(item);
    }
  } else if (isObject(obj)) {
    Object.freeze(obj);
    for (const key of Object.keys(obj)) {
      deepFreeze(obj[key]);
    }
  }

  return obj;
}

function isFrozen(obj: unknown): boolean {
  if (obj === null || typeof obj !== 'object') {
    return true;
  }
  return Object.isFrozen(obj);
}

function immutableSetByPath(value: unknown, segments: PathSegment[], newValue: unknown): unknown {
  if (segments.length === 0) {
    return newValue;
  }

  const [segment, ...rest] = segments;
  const isNumeric =
    typeof segment === 'number' || (typeof segment === 'string' && /^\d+$/.test(segment));
  const index = typeof segment === 'number' ? segment : isNumeric ? parseInt(segment, 10) : -1;

  // Numeric segments index arrays (or create one when nothing exists yet);
  // on an existing object they stay ordinary object keys.
  if (isNumeric && index >= 0 && (isArray(value) || value === null || value === undefined)) {
    if (!isArray(value)) {
      const arr: unknown[] = [];
      arr[index] = immutableSetByPath(undefined, rest, newValue);
      return Object.freeze(arr);
    }

    const arr = [...value];
    if (rest.length === 0) {
      arr[index] = newValue;
    } else {
      arr[index] = immutableSetByPath(arr[index], rest, newValue);
    }
    return Object.freeze(arr);
  }

  if (isObject(value) || value === null || value === undefined) {
    const obj: Record<string, unknown> = {};
    if (isObject(value)) {
      for (const k of Object.keys(value)) setOwn(obj, k, value[k]);
    }
    const key = String(segment);
    setOwn(
      obj,
      key,
      rest.length === 0
        ? newValue
        : immutableSetByPath(hasOwn(obj, key) ? obj[key] : undefined, rest, newValue)
    );
    return Object.freeze(obj);
  }

  return value;
}

function immutableRemoveByPath(value: unknown, segments: PathSegment[]): unknown {
  if (segments.length === 0) {
    return undefined;
  }

  const [segment, ...rest] = segments;

  if (rest.length === 0) {
    if (isArray(value)) {
      const index = typeof segment === 'number' ? segment : parseInt(segment as string, 10);
      if (!isNaN(index) && index >= 0 && index < value.length) {
        const arr = [...value.slice(0, index), ...value.slice(index + 1)];
        return Object.freeze(arr);
      }
      return value;
    }

    if (isObject(value)) {
      const key = String(segment);
      if (!hasOwn(value, key)) return value;
      const result: Record<string, unknown> = {};
      for (const k of Object.keys(value)) {
        if (k !== key) setOwn(result, k, value[k]);
      }
      return Object.freeze(result);
    }

    return value;
  }

  if (isArray(value)) {
    const index = typeof segment === 'number' ? segment : parseInt(segment as string, 10);
    if (!isNaN(index) && index >= 0 && index < value.length) {
      const arr = [...value];
      arr[index] = immutableRemoveByPath(arr[index], rest);
      return Object.freeze(arr);
    }
    return value;
  }

  if (isObject(value)) {
    const key = String(segment);
    if (!hasOwn(value, key)) return value;
    const result: Record<string, unknown> = {};
    for (const k of Object.keys(value)) setOwn(result, k, value[k]);
    setOwn(result, key, immutableRemoveByPath(value[key], rest));
    return Object.freeze(result);
  }

  return value;
}

export function createImmutablePlugin(): JsonPlugin {
  return {
    name: 'immutable',
    version: '1.0.0',

    install(kernel: JsonKernel) {
      kernel.register(
        'freeze',
        <T>(obj: T): T => {
          return deepFreeze(obj);
        },
        'immutable'
      );

      kernel.register(
        'immutableSet',
        (obj: unknown, path: string, value: unknown): unknown => {
          const segments = parsePath(path);
          return immutableSetByPath(obj, segments, value);
        },
        'immutable'
      );

      kernel.register(
        'immutableRemove',
        (obj: unknown, path: string): unknown => {
          const segments = parsePath(path);
          return immutableRemoveByPath(obj, segments);
        },
        'immutable'
      );

      kernel.register(
        'clone',
        <T>(obj: T): T => {
          return deepClone(obj);
        },
        'immutable'
      );

      kernel.register(
        'isFrozen',
        (obj: unknown): boolean => {
          return isFrozen(obj);
        },
        'immutable'
      );
    },
  };
}

export const immutablePlugin = createImmutablePlugin();
