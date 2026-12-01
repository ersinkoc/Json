/**
 * Own-property helpers used by every path/merge/patch/parse routine so that
 * keys such as `__proto__`, `constructor` and `prototype` are treated as plain
 * data and can never reach (or replace) `Object.prototype`.
 */

// eslint-disable-next-line @typescript-eslint/unbound-method -- intrinsic captured once and always invoked with .call()
const hasOwnProperty = Object.prototype.hasOwnProperty;

/** `true` when `key` is an own property of `obj` (never consults the prototype chain). */
export function hasOwn(obj: object, key: PropertyKey): boolean {
  return hasOwnProperty.call(obj, key);
}

/**
 * Assigns an own, enumerable data property. Unlike `obj[key] = value`, a key of
 * `__proto__` creates an ordinary property (as `JSON.parse` does) instead of
 * invoking the `Object.prototype.__proto__` setter.
 */
export function setOwn(obj: object, key: string, value: unknown): void {
  if (key === '__proto__') {
    Object.defineProperty(obj, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  } else {
    (obj as Record<string, unknown>)[key] = value;
  }
}

/** Structural equality for JSON values (objects compared by own enumerable keys). */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') {
    return Number.isNaN(a) && Number.isNaN(b);
  }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  const aIsArray = Array.isArray(a);
  if (aIsArray !== Array.isArray(b)) return false;
  if (aIsArray) {
    const arrA = a as unknown[];
    const arrB = b as unknown[];
    if (arrA.length !== arrB.length) return false;
    for (let i = 0; i < arrA.length; i++) {
      if (!deepEqual(arrA[i], arrB[i])) return false;
    }
    return true;
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!hasOwnProperty.call(b, key)) return false;
    if (
      !deepEqual(
        (a as Record<string, unknown>)[key],
        (b as Record<string, unknown>)[key],
      )
    ) {
      return false;
    }
  }
  return true;
}
