import type { JsonKernel, JsonPlugin, Json5Options } from '../../types';
import { CircularReferenceError, JsonParseError, MaxDepthError } from '../../errors';
import { setOwn } from '../../utils';

const DEFAULT_MAX_DEPTH = 512;
const HEX_DIGITS = /^[0-9a-fA-F]+$/;
// Same language as /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/, whose `\d+\.?\d*` split a
// digit run every possible way (quadratic time on a long invalid number).
const DECIMAL_LITERAL = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const IDENTIFIER_START = /^[\p{L}\p{Nl}$_]$/u;
const IDENTIFIER_PART = /^[\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}$_\u200C\u200D]$/u;

export interface Parse5Options {
  /** Maximum nesting depth (default 512); exceeding it throws `MaxDepthError`. */
  maxDepth?: number;
}

class Json5Parser {
  private text = '';
  private pos = 0;
  private depth = 0;
  private maxDepth = DEFAULT_MAX_DEPTH;

  parse(text: string, options: Parse5Options = {}): unknown {
    if (typeof text !== 'string') {
      throw new JsonParseError(
        `Expected a string to parse, got ${text === null ? 'null' : typeof text}`
      );
    }
    this.text = text;
    this.pos = 0;
    this.depth = 0;
    this.maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;

    this.skipWhitespaceAndComments();
    const result = this.parseValue();
    this.skipWhitespaceAndComments();

    if (this.pos < this.text.length) {
      throw new JsonParseError('Unexpected character after JSON5 value', {
        position: this.pos,
      });
    }

    return result;
  }

  private skipWhitespaceAndComments(): void {
    while (this.pos < this.text.length) {
      const ch = this.text[this.pos];

      if (
        ch === ' ' ||
        ch === '\n' ||
        ch === '\r' ||
        ch === '\t' ||
        ch === '\v' ||
        ch === '\f' ||
        ch === '\u00A0' ||
        ch === '\u2028' ||
        ch === '\u2029'
      ) {
        this.pos++;
      } else if (ch === '/' && this.pos + 1 < this.text.length) {
        if (this.text[this.pos + 1] === '/') {
          this.pos += 2;
          while (
            this.pos < this.text.length &&
            this.text[this.pos] !== '\n' &&
            this.text[this.pos] !== '\r'
          ) {
            this.pos++;
          }
        } else if (this.text[this.pos + 1] === '*') {
          const start = this.pos;
          const end = this.text.indexOf('*/', this.pos + 2);
          if (end === -1) {
            throw new JsonParseError('Unterminated block comment', { position: start });
          }
          this.pos = end + 2;
        } else {
          break;
        }
      } else {
        break;
      }
    }
  }

  private peek(): string {
    return this.text[this.pos] ?? '';
  }

  private advance(): string {
    return this.text[this.pos++] ?? '';
  }

  private parseValue(): unknown {
    this.skipWhitespaceAndComments();
    const ch = this.peek();

    if (ch === '{') return this.parseObject();
    if (ch === '[') return this.parseArray();
    if (ch === '"' || ch === "'") return this.parseString();
    if (ch === '-' || ch === '+' || ch === '.' || (ch >= '0' && ch <= '9'))
      return this.parseNumber();
    if (ch === 't' || ch === 'f') return this.parseBoolean();
    if (ch === 'n') return this.parseNull();
    if (ch === 'I' || ch === 'N') return this.parseSpecialNumber();

    throw new JsonParseError(`Unexpected character '${ch}'`, { position: this.pos });
  }

  private enter(): void {
    if (this.depth >= this.maxDepth) {
      throw new MaxDepthError(this.maxDepth);
    }
    this.depth++;
  }

  private parseObject(): Record<string, unknown> {
    this.enter();
    const obj: Record<string, unknown> = {};
    this.advance();

    this.skipWhitespaceAndComments();
    if (this.peek() === '}') {
      this.advance();
      this.depth--;
      return obj;
    }

    while (true) {
      this.skipWhitespaceAndComments();

      if (this.peek() === '}') {
        this.advance();
        break;
      }

      const key = this.parseKey();

      this.skipWhitespaceAndComments();
      if (this.peek() !== ':') {
        throw new JsonParseError('Expected ":"', { position: this.pos });
      }
      this.advance();

      this.skipWhitespaceAndComments();
      const value = this.parseValue();
      setOwn(obj, key, value);

      this.skipWhitespaceAndComments();
      const next = this.peek();

      if (next === '}') {
        this.advance();
        break;
      }

      if (next !== ',') {
        throw new JsonParseError('Expected "," or "}"', { position: this.pos });
      }
      this.advance();
    }

    this.depth--;
    return obj;
  }

  private parseKey(): string {
    const ch = this.peek();

    if (ch === '"' || ch === "'") {
      return this.parseString();
    }

    // An ECMAScript 5.1 IdentifierName: Unicode letters, digits and \uXXXX escapes.
    let identifier = '';
    while (this.pos < this.text.length) {
      let c: string;
      let size: number;
      const escaped = this.text[this.pos] === '\\';
      if (escaped) {
        const hex = this.text.slice(this.pos + 2, this.pos + 6);
        if (this.text[this.pos + 1] !== 'u' || hex.length !== 4 || !HEX_DIGITS.test(hex)) {
          throw new JsonParseError('Invalid \\u escape in key', { position: this.pos });
        }
        c = String.fromCharCode(parseInt(hex, 16));
        size = 6;
      } else {
        c = String.fromCodePoint(this.text.codePointAt(this.pos)!);
        size = c.length;
      }
      if (!(identifier ? IDENTIFIER_PART : IDENTIFIER_START).test(c)) {
        if (escaped) {
          throw new JsonParseError('Invalid character in key', { position: this.pos });
        }
        break;
      }
      identifier += c;
      this.pos += size;
    }

    if (!identifier) {
      throw new JsonParseError('Expected key', { position: this.pos });
    }

    return identifier;
  }

  private parseArray(): unknown[] {
    this.enter();
    const arr: unknown[] = [];
    this.advance();

    this.skipWhitespaceAndComments();
    if (this.peek() === ']') {
      this.advance();
      this.depth--;
      return arr;
    }

    while (true) {
      this.skipWhitespaceAndComments();

      if (this.peek() === ']') {
        this.advance();
        break;
      }

      const value = this.parseValue();
      arr.push(value);

      this.skipWhitespaceAndComments();
      const next = this.peek();

      if (next === ']') {
        this.advance();
        break;
      }

      if (next !== ',') {
        throw new JsonParseError('Expected "," or "]"', { position: this.pos });
      }
      this.advance();
    }

    this.depth--;
    return arr;
  }

  private parseString(): string {
    const quote = this.advance();
    let result = '';

    while (this.pos < this.text.length) {
      const ch = this.advance();

      if (ch === quote) {
        return result;
      }

      if (ch === '\\') {
        const escaped = this.advance();
        switch (escaped) {
          case "'":
            result += "'";
            break;
          case '"':
            result += '"';
            break;
          case '\\':
            result += '\\';
            break;
          case '/':
            result += '/';
            break;
          case 'b':
            result += '\b';
            break;
          case 'f':
            result += '\f';
            break;
          case 'n':
            result += '\n';
            break;
          case 'r':
            result += '\r';
            break;
          case 't':
            result += '\t';
            break;
          case 'v':
            result += '\v';
            break;
          case '0':
            result += '\0';
            break;
          case 'x':
          case 'u': {
            const size = escaped === 'x' ? 2 : 4;
            const hex = this.text.slice(this.pos, this.pos + size);
            if (hex.length !== size || !HEX_DIGITS.test(hex)) {
              throw new JsonParseError(`Invalid \\${escaped} escape`, { position: this.pos });
            }
            this.pos += size;
            result += String.fromCharCode(parseInt(hex, 16));
            break;
          }
          case '\r':
            // Line continuation: `\` + CRLF counts as one line terminator
            if (this.text[this.pos] === '\n') this.pos++;
            break;
          case '\n':
          case '\u2028':
          case '\u2029':
            break;
          default:
            result += escaped;
        }
      } else if (ch === '\n' || ch === '\r') {
        throw new JsonParseError('Unescaped line terminator in string', { position: this.pos - 1 });
      } else {
        result += ch;
      }
    }

    throw new JsonParseError('Unterminated string', { position: this.pos });
  }

  private parseNumber(): number {
    const start = this.pos;
    let sign = 1;

    if (this.peek() === '+' || this.peek() === '-') {
      if (this.advance() === '-') sign = -1;
      if (this.text.startsWith('Infinity', this.pos)) {
        this.pos += 8;
        return sign * Infinity;
      }
      if (this.text.startsWith('NaN', this.pos)) {
        this.pos += 3;
        return NaN;
      }
    }

    if (
      this.peek() === '0' &&
      (this.text[this.pos + 1] === 'x' || this.text[this.pos + 1] === 'X')
    ) {
      this.pos += 2;
      const digitsStart = this.pos;
      while (this.pos < this.text.length && HEX_DIGITS.test(this.text[this.pos]!)) {
        this.pos++;
      }
      const digits = this.text.slice(digitsStart, this.pos);
      if (!digits) {
        throw new JsonParseError('Invalid hexadecimal number', { position: start });
      }
      return sign * parseInt(digits, 16);
    }

    const bodyStart = this.pos;
    while (this.pos < this.text.length && /[0-9.eE+-]/.test(this.text[this.pos]!)) {
      const c = this.text[this.pos]!;
      // A sign is only part of the number right after an exponent marker.
      if ((c === '+' || c === '-') && !/[eE]/.test(this.text[this.pos - 1] ?? '')) break;
      this.pos++;
    }
    const body = this.text.slice(bodyStart, this.pos);
    if (!DECIMAL_LITERAL.test(body)) {
      throw new JsonParseError(`Invalid number "${this.text.slice(start, this.pos)}"`, {
        position: start,
      });
    }
    return sign * parseFloat(body);
  }

  private parseBoolean(): boolean {
    if (this.text.slice(this.pos, this.pos + 4) === 'true') {
      this.pos += 4;
      return true;
    }
    if (this.text.slice(this.pos, this.pos + 5) === 'false') {
      this.pos += 5;
      return false;
    }
    throw new JsonParseError('Unexpected character', { position: this.pos });
  }

  private parseNull(): null {
    if (this.text.slice(this.pos, this.pos + 4) === 'null') {
      this.pos += 4;
      return null;
    }
    throw new JsonParseError('Unexpected character', { position: this.pos });
  }

  private parseSpecialNumber(): number {
    if (this.text.slice(this.pos, this.pos + 8) === 'Infinity') {
      this.pos += 8;
      return Infinity;
    }
    if (this.text.slice(this.pos, this.pos + 9) === '-Infinity') {
      this.pos += 9;
      return -Infinity;
    }
    if (this.text.slice(this.pos, this.pos + 3) === 'NaN') {
      this.pos += 3;
      return NaN;
    }
    throw new JsonParseError('Unexpected character', { position: this.pos });
  }
}

function stringifyJson5(value: unknown, options: Json5Options = {}): string {
  // `space` is the json5 package's name for the indent
  const indentOption = options.indent ?? options.space;
  const indent = typeof indentOption === 'number' ? ' '.repeat(indentOption) : (indentOption ?? '');
  const quote = options.quote ?? '"';
  const ascii = options.ascii === true;
  let currentIndent = '';
  /** Objects and arrays being written (the current path), to detect cycles */
  const path = new Set<object>();
  /** Values an object member is left out for, like JSON.stringify */
  const omitted = (v: unknown): boolean =>
    v === undefined || typeof v === 'function' || typeof v === 'symbol';

  function stringify(v: unknown, depth: number, key = ''): string {
    // Like JSON.stringify (and json.stringify): toJSON() first, so a Date becomes its ISO string
    if (
      v !== null &&
      (typeof v === 'object' || typeof v === 'bigint') &&
      typeof (v as { toJSON?: unknown }).toJSON === 'function'
    ) {
      v = (v as { toJSON: (key: string) => unknown }).toJSON(key);
    }
    if (v === null) return 'null';
    if (v === undefined) return 'null';
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    if (typeof v === 'number') {
      if (Number.isNaN(v)) return 'NaN';
      if (!Number.isFinite(v)) return v > 0 ? 'Infinity' : '-Infinity';
      return String(v);
    }
    // A bare number, as json.stringify writes it
    if (typeof v === 'bigint') return String(v);
    if (typeof v === 'string') {
      let result = quote;
      const chars = [...v];
      for (let i = 0; i < chars.length; i++) {
        const ch = chars[i]!;
        switch (ch) {
          case '\b':
            result += '\\b';
            break;
          case '\f':
            result += '\\f';
            break;
          case '\n':
            result += '\\n';
            break;
          case '\r':
            result += '\\r';
            break;
          case '\t':
            result += '\\t';
            break;
          case '\v':
            result += '\\v';
            break;
          case '\0':
            // `\0` followed by a digit would be a (forbidden) legacy octal escape
            result += /[0-9]/.test(chars[i + 1] ?? '') ? '\\x00' : '\\0';
            break;
          case '\\':
            result += '\\\\';
            break;
          case quote:
            result += '\\' + quote;
            break;
          default:
            if (ascii && ch > '\x7e') {
              for (let unit = 0; unit < ch.length; unit++) {
                result += '\\u' + ch.charCodeAt(unit).toString(16).padStart(4, '0');
              }
            } else {
              result += ch;
            }
        }
      }
      result += quote;
      return result;
    }

    if (typeof v === 'object' && path.has(v)) {
      throw new CircularReferenceError({ path: key });
    }

    if (Array.isArray(v)) {
      if (v.length === 0) return '[]';
      path.add(v);
      if (indent) currentIndent += indent;
      const items = v.map((item, i) => currentIndent + stringify(item, depth + 1, String(i)));
      if (indent) currentIndent = currentIndent.slice(0, -indent.length);
      path.delete(v);
      return (
        '[' +
        (indent ? '\n' : '') +
        items.join(',' + (indent ? '\n' : '')) +
        (indent ? '\n' + currentIndent : '') +
        ']'
      );
    }

    if (typeof v === 'object') {
      const obj = v as Record<string, unknown>;
      const keys = Object.keys(obj).filter((key) => !omitted(obj[key]));
      if (keys.length === 0) return '{}';
      path.add(obj);
      if (indent) currentIndent += indent;
      const items = keys.map((key) => {
        const keyStr = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(key) ? key : stringify(key, depth + 1);
        return (
          currentIndent + keyStr + ':' + (indent ? ' ' : '') + stringify(obj[key], depth + 1, key)
        );
      });
      if (indent) currentIndent = currentIndent.slice(0, -indent.length);
      path.delete(obj);
      return (
        '{' +
        (indent ? '\n' : '') +
        items.join(',' + (indent ? '\n' : '')) +
        (indent ? '\n' + currentIndent : '') +
        '}'
      );
    }

    return 'null';
  }

  return stringify(value, 0);
}

export function createJson5Plugin(): JsonPlugin {
  return {
    name: 'json5',
    version: '1.0.0',

    install(kernel: JsonKernel) {
      const parser = new Json5Parser();

      /** @example
       * ```ts
       * import { json } from '@oxog/json';
       * json.use(json5Plugin);
       *
       * // Parse JSON5 with comments
       * json.parse5(`
       *   {
       *     // This is a comment
       *     name: 'John',    // unquoted keys
       *     age: 30,         // trailing commas
       *   }
       * `);
       * // => { name: 'John', age: 30 }
       *
       * // Single quotes
       * json.parse5("{'name': 'John'}");
       * // => { name: 'John' }
       *
       * // Special numbers
       * json.parse5('{ value: Infinity }');
       * // => { value: Infinity }
       * ```
       */
      kernel.register(
        'parse5',
        (text: string, options?: Parse5Options): unknown => {
          return parser.parse(text, options);
        },
        'json5'
      );

      /** @example
       * ```ts
       * import { json } from '@oxog/json';
       * json.use(json5Plugin);
       *
       * // Stringify with single quotes
       * json.stringify5({ name: 'John' }, { quote: "'" });
       * // => "{name: 'John'}"
       *
       * // Pretty print
       * json.stringify5({ name: 'John', age: 30 }, { indent: 2 });
       * // => "{\n  name: 'John',\n  age: 30\n}"
       * ```
       */
      kernel.register(
        'stringify5',
        (value: unknown, options?: Json5Options): string => {
          return stringifyJson5(value, options);
        },
        'json5'
      );
    },
  };
}

export const json5Plugin = createJson5Plugin();
