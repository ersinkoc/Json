import type { JsonKernel, JsonPlugin, StringifyOptions } from '../../types';
import { CircularReferenceError } from '../../errors';
import { isArray } from '../../utils';

// Characters that need escaping: quote, backslash, C0 controls and surrogates
// (lone surrogates are escaped like ES2019 well-formed JSON.stringify).
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const NEEDS_ESCAPE = /["\\\u0000-\u001f\ud800-\udfff]/;

type Replacer = (this: unknown, key: string, value: unknown) => unknown;

class Stringifier {
  /** Objects currently being serialized (ancestors only), for cycle detection. */
  private stack = new Set<object>();
  private keyPath: string[] = [];
  private indent: string;
  private currentIndent = '';
  private circular: string | false;
  private replacer?: Replacer | undefined;
  private sortKeys: boolean;

  constructor(options: StringifyOptions = {}) {
    this.indent =
      typeof options.indent === 'number'
        ? ' '.repeat(Math.max(0, options.indent))
        : (options.indent ?? '');
    this.circular = options.circular ?? false;
    this.replacer = options.replacer;
    this.sortKeys = options.sortKeys ?? false;
  }

  stringify(value: unknown): string {
    const holder: Record<string, unknown> = { '': value };
    return this.process(holder, '', value) ?? 'null';
  }

  /**
   * Applies `toJSON` and the replacer (like JSON.stringify), then serializes.
   * Returns `undefined` for values JSON cannot represent (functions, symbols,
   * undefined) so object members can be omitted.
   */
  private process(holder: unknown, key: string, value: unknown): string | undefined {
    if (
      value !== null &&
      (typeof value === 'object' || typeof value === 'bigint') &&
      typeof (value as { toJSON?: unknown }).toJSON === 'function'
    ) {
      value = (value as { toJSON: (key: string) => unknown }).toJSON(key);
    }
    if (this.replacer) {
      value = this.replacer.call(holder, key, value);
    }

    if (value === null) return 'null';

    switch (typeof value) {
      case 'string':
        return this.stringifyString(value);
      case 'number':
        return Number.isFinite(value) ? String(value) : 'null';
      case 'boolean':
        return value ? 'true' : 'false';
      case 'bigint':
        // Emitted as a bare JSON number (JSON.stringify would throw).
        return String(value);
      case 'object':
        return this.stringifyObject(value, key);
      default:
        // undefined, function, symbol
        return undefined;
    }
  }

  private stringifyString(str: string): string {
    if (!NEEDS_ESCAPE.test(str)) {
      return '"' + str + '"';
    }
    const chars: string[] = ['"'];
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      switch (code) {
        case 0x22:
          chars.push('\\"');
          break;
        case 0x5c:
          chars.push('\\\\');
          break;
        case 0x08:
          chars.push('\\b');
          break;
        case 0x0c:
          chars.push('\\f');
          break;
        case 0x0a:
          chars.push('\\n');
          break;
        case 0x0d:
          chars.push('\\r');
          break;
        case 0x09:
          chars.push('\\t');
          break;
        default:
          if (code < 0x20) {
            chars.push('\\u' + code.toString(16).padStart(4, '0'));
          } else if (code >= 0xd800 && code <= 0xdbff) {
            const next = str.charCodeAt(i + 1);
            if (next >= 0xdc00 && next <= 0xdfff) {
              chars.push(str[i]! + str[i + 1]!);
              i++;
            } else {
              chars.push('\\u' + code.toString(16));
            }
          } else if (code >= 0xdc00 && code <= 0xdfff) {
            chars.push('\\u' + code.toString(16));
          } else {
            chars.push(str[i]!);
          }
      }
    }
    chars.push('"');
    return chars.join('');
  }

  private stringifyObject(value: object, key: string): string {
    if (this.stack.has(value)) {
      if (this.circular === false) {
        throw new CircularReferenceError({ path: this.getPathString(key) });
      }
      return this.stringifyString(this.circular);
    }

    if (value instanceof Number || value instanceof String || value instanceof Boolean) {
      return this.process(undefined, key, value.valueOf()) ?? 'null';
    }
    if (value instanceof Error) {
      return this.stringifyString(value.message);
    }
    if (value instanceof RegExp) {
      return this.stringifyString(value.toString());
    }

    this.stack.add(value);
    this.keyPath.push(key);
    try {
      if (isArray(value)) {
        return this.stringifyArray(value);
      }
      if (value instanceof Map || value instanceof Set) {
        return this.stringifyArray(Array.from(value));
      }
      return this.stringifyPlainObject(value as Record<string, unknown>);
    } finally {
      this.stack.delete(value);
      this.keyPath.pop();
    }
  }

  private getPathString(key: string): string {
    return [...this.keyPath.slice(1), key].map((k) => '.' + k).join('') || '.';
  }

  private stringifyArray(arr: unknown[]): string {
    if (arr.length === 0) {
      return '[]';
    }

    const hasIndent = this.indent.length > 0;
    const previousIndent = this.currentIndent;
    if (hasIndent) this.currentIndent += this.indent;
    const items: string[] = [];

    for (let i = 0; i < arr.length; i++) {
      const str = this.process(arr, String(i), arr[i]) ?? 'null';
      items.push((hasIndent ? '\n' + this.currentIndent : '') + str);
    }

    this.currentIndent = previousIndent;

    if (hasIndent) {
      return '[' + items.join(',') + '\n' + this.currentIndent + ']';
    }
    return '[' + items.join(',') + ']';
  }

  private stringifyPlainObject(obj: Record<string, unknown>): string {
    const keys = Object.keys(obj);
    if (keys.length === 0) {
      return '{}';
    }

    if (this.sortKeys) {
      keys.sort();
    }

    const hasIndent = this.indent.length > 0;
    const previousIndent = this.currentIndent;
    if (hasIndent) this.currentIndent += this.indent;
    const items: string[] = [];

    for (const key of keys) {
      const valueStr = this.process(obj, key, obj[key]);
      if (valueStr === undefined) continue;
      items.push(
        (hasIndent ? '\n' + this.currentIndent : '') +
          this.stringifyString(key) +
          ':' +
          (hasIndent ? ' ' : '') +
          valueStr
      );
    }

    this.currentIndent = previousIndent;

    if (items.length === 0) {
      return '{}';
    }

    if (hasIndent) {
      return '{' + items.join(',') + '\n' + this.currentIndent + '}';
    }
    return '{' + items.join(',') + '}';
  }
}

/** The `stringify` method's semantics, for other plugins (e.g. stream). */
export function stringifyJson(value: unknown, options?: StringifyOptions): string {
  return new Stringifier(options ?? {}).stringify(value);
}

export function createStringifyPlugin(): JsonPlugin {
  return {
    name: 'stringify',
    version: '1.0.0',

    install(kernel: JsonKernel) {
      /** @example
       * ```ts
       * import { json } from '@oxog/json';
       *
       * // Basic stringify
       * json.stringify({ name: 'John' });
       * // => '{"name":"John"}'
       *
       * // Pretty print with indentation
       * json.stringify({ name: 'John' }, { indent: 2 });
       * // => '{\n  "name": "John"\n}'
       *
       * // Handle circular references
       * const obj = { self: null };
       * obj.self = obj;
       * json.stringify(obj, { circular: '[Circular]' });
       * // => '{"self":"[Circular]"}'
       *
       * // Sort keys
       * json.stringify({ z: 1, a: 2 }, { sortKeys: true });
       * // => '{"a":2,"z":1}'
       *
       * // With replacer function
       * json.stringify({ password: 'secret', name: 'John' }, {
       *   replacer: (key, value) => {
       *     if (key === 'password') return undefined;
       *     return value;
       *   }
       * });
       * // => '{"name":"John"}'
       * ```
       */
      kernel.register(
        'stringify',
        (value: unknown, options?: StringifyOptions): string => {
          const stringifier = new Stringifier(options ?? {});
          return stringifier.stringify(value);
        },
        'stringify'
      );
    },
  };
}

export const stringifyPlugin = createStringifyPlugin();
