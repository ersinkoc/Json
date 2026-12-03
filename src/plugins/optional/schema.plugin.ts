import type {
  JsonKernel,
  JsonPlugin,
  JsonSchema,
  ValidationResult,
  ValidationError,
} from '../../types';
import {
  isObject,
  isArray,
  isString,
  isNumber,
  isBoolean,
  isNull,
  hasOwn,
  deepEqual,
} from '../../utils';

// Cache for compiled regex patterns
const regexCache = new Map<string, RegExp>();

function getRegex(pattern: string): RegExp {
  let regex = regexCache.get(pattern);
  if (!regex) {
    regex = new RegExp(pattern);
    regexCache.set(pattern, regex);
  }
  return regex;
}

// Pre-compiled regex patterns for format validators (performance optimization)
// Same language as /^[^\s@]+@[^\s@]+\.[^\s@]+$/, which took quadratic time on a
// long dotted domain: the lookahead checks the rest once, the dot search backtracks once.
const EMAIL_REGEX = /^[^\s@]+@(?=[^\s@]+$)[^\s@]+\.[^\s@]/;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HOSTNAME_REGEX =
  /^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
const IPV4_REGEX =
  /^(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/;
const IPV6_SEGMENT_REGEX = /^[0-9a-fA-F]{1,4}$/;

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** `true` when "YYYY-MM-DD" names a real calendar day (Date.parse rolls 02-30 over to 03-01). */
function isCalendarDate(value: string): boolean {
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  if (month < 1 || month > 12 || day < 1) return false;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return day <= (month === 2 && leap ? 29 : DAYS_IN_MONTH[month - 1]!);
}

/** RFC 4291 §2.2 text forms: eight groups, one "::" for one or more zero groups, optional trailing IPv4. */
function isIPv6(value: string): boolean {
  let groups = value;
  let embedded = 0;
  const lastColon = value.lastIndexOf(':');
  if (lastColon !== -1 && value.slice(lastColon + 1).includes('.')) {
    // A trailing dotted IPv4 address stands for the last two groups.
    if (!IPV4_REGEX.test(value.slice(lastColon + 1))) return false;
    groups = value.slice(0, lastColon + 1) + '0';
    embedded = 1;
  }
  const halves = groups.split('::');
  if (halves.length > 2) return false;
  const split = (part: string): string[] => (part === '' ? [] : part.split(':'));
  const all = halves.flatMap(split);
  if (!all.every((group) => IPV6_SEGMENT_REGEX.test(group))) return false;
  const count = all.length + embedded;
  return halves.length === 2 ? count <= 7 : count === 8;
}

const formatValidators: Record<string, (value: string) => boolean> = {
  email: (value) => EMAIL_REGEX.test(value),
  uri: (value) => {
    try {
      new URL(value);
      return true;
    } catch {
      return false;
    }
  },
  date: (value) => DATE_REGEX.test(value) && isCalendarDate(value) && !isNaN(Date.parse(value)),
  'date-time': (value) =>
    DATETIME_REGEX.test(value) && isCalendarDate(value) && !isNaN(Date.parse(value)),
  uuid: (value) => UUID_REGEX.test(value),
  regex: (value) => {
    try {
      new RegExp(value);
      return true;
    } catch {
      return false;
    }
  },
  hostname: (value) => HOSTNAME_REGEX.test(value) && value.length <= 253,
  ipv4: (value) => IPV4_REGEX.test(value),
  ipv6: isIPv6,
};

function getType(value: unknown): string {
  if (isNull(value)) return 'null';
  if (isArray(value)) return 'array';
  if (isBoolean(value)) return 'boolean';
  if (isNumber(value)) return Number.isInteger(value) ? 'integer' : 'number';
  if (isString(value)) return 'string';
  if (typeof value === 'number') return 'NaN';
  if (typeof value === 'object') return 'object';
  // undefined, function, bigint, symbol: not JSON, so no JSON Schema type matches
  return typeof value;
}

type SchemaLike = JsonSchema | boolean;

interface ValidationContext {
  root: SchemaLike;
  refDepth: number;
}

const MAX_REF_DEPTH = 100;

function childPath(path: string, key: string | number): string {
  return `${path}/${String(key).replace(/~/g, '~0').replace(/\//g, '~1')}`;
}

/** Canonical serialization (sorted keys) used for uniqueItems. */
function canonical(value: unknown): string {
  if (isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (isObject(value)) {
    return (
      '{' +
      Object.keys(value)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canonical(value[k]))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(value) ?? 'undefined';
}

/** Resolves a local reference ("#", "#/definitions/x", "#/$defs/x", ...). */
function resolveRef(ref: string, root: SchemaLike): SchemaLike | undefined {
  if (ref === '#') return root;
  if (!ref.startsWith('#/')) return undefined;
  let current: unknown = root;
  for (const raw of ref.slice(2).split('/')) {
    const token = decodeURIComponent(raw).replace(/~1/g, '/').replace(/~0/g, '~');
    if ((isObject(current) || isArray(current)) && hasOwn(current, token)) {
      current = (current as Record<string, unknown>)[token];
    } else {
      return undefined;
    }
  }
  return isObject(current) || typeof current === 'boolean' ? current : undefined;
}

/** Number of decimal places of a finite number as written by String() ("1.5e-7" → 8). */
function decimalPlaces(n: number): number {
  const match = /^-?\d*(?:\.(\d+))?(?:e([+-]\d+))?$/i.exec(String(n));
  if (!match) return Number.POSITIVE_INFINITY;
  return Math.max(0, (match[1]?.length ?? 0) - Number(match[2] ?? 0));
}

function isMultipleOf(value: number, divisor: number): boolean {
  if (!(divisor > 0) || !Number.isFinite(divisor) || !Number.isFinite(value)) return false;
  if (Number.isInteger(divisor)) {
    // `%` is exact on doubles, also beyond 2^53; a non-integer is no integer multiple.
    return Number.isInteger(value) && value % divisor === 0;
  }
  // Decimal divisor (0.01): scale both to integers. value * 10^d must itself be an
  // integer (up to rounding error) or value has more decimals than the divisor allows.
  const places = decimalPlaces(divisor);
  if (places <= 20) {
    const scale = 10 ** places;
    const scaled = value * scale;
    const rounded = Math.round(scaled);
    if (Math.abs(scaled - rounded) > 4 * Number.EPSILON * Math.max(1, Math.abs(scaled)))
      return false;
    return rounded % Math.round(divisor * scale) === 0;
  }
  const quotient = value / divisor;
  if (!Number.isFinite(quotient)) return false;
  return (
    Math.abs(quotient - Math.round(quotient)) <=
    4 * Number.EPSILON * Math.max(1, Math.abs(quotient))
  );
}

/** String length in Unicode code points, as JSON Schema defines it (a surrogate pair counts once). */
function codePointLength(value: string): number {
  let length = value.length;
  for (let i = 0; i < value.length - 1; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        length--;
        i++;
      }
    }
  }
  return length;
}

function validateAgainstSchema(
  data: unknown,
  schemaLike: SchemaLike,
  path: string = '',
  ctx: ValidationContext = { root: schemaLike, refDepth: 0 }
): ValidationError[] {
  const errors: ValidationError[] = [];

  if (schemaLike === true) return errors;
  if (schemaLike === false) {
    errors.push({
      path,
      message: 'No value is allowed here (schema is false)',
      keyword: 'false schema',
    });
    return errors;
  }
  const schema = schemaLike;

  if (typeof schema.$ref === 'string') {
    const target = resolveRef(schema.$ref, ctx.root);
    if (target === undefined) {
      // Fail closed: an unresolvable reference must not validate everything.
      errors.push({
        path,
        message: `Cannot resolve $ref "${schema.$ref}" (only local "#/..." references are supported)`,
        keyword: '$ref',
        params: { $ref: schema.$ref },
      });
      return errors;
    }
    if (ctx.refDepth >= MAX_REF_DEPTH) {
      errors.push({
        path,
        message: `$ref nesting exceeds ${MAX_REF_DEPTH}`,
        keyword: '$ref',
        params: { $ref: schema.$ref },
      });
      return errors;
    }
    // Draft 4-7 semantics: siblings of $ref are ignored.
    return validateAgainstSchema(data, target, path, {
      root: ctx.root,
      refDepth: ctx.refDepth + 1,
    });
  }

  if (schema.type !== undefined) {
    const actualType = getType(data);
    const expectedTypes = Array.isArray(schema.type) ? schema.type : [schema.type];

    let typeMatch = false;
    for (const expected of expectedTypes) {
      if (expected === actualType) {
        typeMatch = true;
        break;
      }
      if (expected === 'number' && actualType === 'integer') {
        typeMatch = true;
        break;
      }
      if (expected === 'integer' && actualType === 'number' && Number.isInteger(data)) {
        typeMatch = true;
        break;
      }
    }

    if (!typeMatch) {
      errors.push({
        path,
        message: `Expected type ${expectedTypes.join(' or ')}, got ${actualType}`,
        keyword: 'type',
      });
    }
  }

  if (schema.enum !== undefined) {
    if (!schema.enum.some((candidate) => deepEqual(candidate, data))) {
      errors.push({
        path,
        message: `Value must be one of: ${schema.enum.join(', ')}`,
        keyword: 'enum',
      });
    }
  }

  if (schema.const !== undefined) {
    if (!deepEqual(data, schema.const)) {
      errors.push({
        path,
        message: `Value must be ${JSON.stringify(schema.const)}`,
        keyword: 'const',
      });
    }
  }

  if (isString(data)) {
    const length =
      schema.minLength !== undefined || schema.maxLength !== undefined ? codePointLength(data) : 0;
    if (schema.minLength !== undefined && length < schema.minLength) {
      errors.push({
        path,
        message: `String must have at least ${schema.minLength} characters`,
        keyword: 'minLength',
        params: { minLength: schema.minLength },
      });
    }

    if (schema.maxLength !== undefined && length > schema.maxLength) {
      errors.push({
        path,
        message: `String must have at most ${schema.maxLength} characters`,
        keyword: 'maxLength',
        params: { maxLength: schema.maxLength },
      });
    }

    if (schema.pattern !== undefined) {
      const regex = getRegex(schema.pattern);
      if (!regex.test(data)) {
        errors.push({
          path,
          message: `String must match pattern: ${schema.pattern}`,
          keyword: 'pattern',
          params: { pattern: schema.pattern },
        });
      }
    }

    if (schema.format !== undefined && hasOwn(formatValidators, schema.format)) {
      const validator = formatValidators[schema.format];
      if (validator && !validator(data)) {
        errors.push({
          path,
          message: `String must be a valid ${schema.format}`,
          keyword: 'format',
          params: { format: schema.format },
        });
      }
    }
  }

  if (isNumber(data)) {
    if (schema.minimum !== undefined && data < schema.minimum) {
      errors.push({
        path,
        message: `Value must be >= ${schema.minimum}`,
        keyword: 'minimum',
        params: { minimum: schema.minimum },
      });
    }

    if (schema.maximum !== undefined && data > schema.maximum) {
      errors.push({
        path,
        message: `Value must be <= ${schema.maximum}`,
        keyword: 'maximum',
        params: { maximum: schema.maximum },
      });
    }

    if (schema.exclusiveMinimum !== undefined) {
      const min =
        typeof schema.exclusiveMinimum === 'number' ? schema.exclusiveMinimum : schema.minimum;
      if (min !== undefined && data <= min) {
        errors.push({
          path,
          message: `Value must be > ${min}`,
          keyword: 'exclusiveMinimum',
          params: { exclusiveMinimum: min },
        });
      }
    }

    if (schema.exclusiveMaximum !== undefined) {
      const max =
        typeof schema.exclusiveMaximum === 'number' ? schema.exclusiveMaximum : schema.maximum;
      if (max !== undefined && data >= max) {
        errors.push({
          path,
          message: `Value must be < ${max}`,
          keyword: 'exclusiveMaximum',
          params: { exclusiveMaximum: max },
        });
      }
    }

    if (schema.multipleOf !== undefined && !isMultipleOf(data, schema.multipleOf)) {
      errors.push({
        path,
        message: `Value must be a multiple of ${schema.multipleOf}`,
        keyword: 'multipleOf',
        params: { multipleOf: schema.multipleOf },
      });
    }
  }

  if (isArray(data)) {
    if (schema.minItems !== undefined && data.length < schema.minItems) {
      errors.push({
        path,
        message: `Array must have at least ${schema.minItems} items`,
        keyword: 'minItems',
        params: { minItems: schema.minItems },
      });
    }

    if (schema.maxItems !== undefined && data.length > schema.maxItems) {
      errors.push({
        path,
        message: `Array must have at most ${schema.maxItems} items`,
        keyword: 'maxItems',
        params: { maxItems: schema.maxItems },
      });
    }

    if (schema.uniqueItems === true) {
      const seen = new Set<string>();
      for (const item of data) {
        const key = canonical(item);
        if (seen.has(key)) {
          errors.push({
            path,
            message: 'Array items must be unique',
            keyword: 'uniqueItems',
          });
          break;
        }
        seen.add(key);
      }
    }

    if (schema.items !== undefined) {
      if (Array.isArray(schema.items)) {
        // Tuple form: extra items are governed by additionalItems (default: allowed).
        const tuple = schema.items as SchemaLike[];
        for (let i = 0; i < data.length; i++) {
          if (i < tuple.length) {
            errors.push(...validateAgainstSchema(data[i], tuple[i]!, childPath(path, i), ctx));
          } else if (schema.additionalItems !== undefined) {
            errors.push(
              ...validateAgainstSchema(data[i], schema.additionalItems, childPath(path, i), ctx)
            );
          }
        }
      } else {
        for (let i = 0; i < data.length; i++) {
          errors.push(...validateAgainstSchema(data[i], schema.items, childPath(path, i), ctx));
        }
      }
    }

    if (schema.contains !== undefined) {
      let containsMatch = false;
      for (let i = 0; i < data.length; i++) {
        const itemErrors = validateAgainstSchema(data[i], schema.contains, childPath(path, i), ctx);
        if (itemErrors.length === 0) {
          containsMatch = true;
          break;
        }
      }
      if (!containsMatch) {
        errors.push({
          path,
          message: 'Array must contain at least one item matching the schema',
          keyword: 'contains',
        });
      }
    }
  }

  if (isObject(data)) {
    if (schema.minProperties !== undefined && Object.keys(data).length < schema.minProperties) {
      errors.push({
        path,
        message: `Object must have at least ${schema.minProperties} properties`,
        keyword: 'minProperties',
        params: { minProperties: schema.minProperties },
      });
    }

    if (schema.maxProperties !== undefined && Object.keys(data).length > schema.maxProperties) {
      errors.push({
        path,
        message: `Object must have at most ${schema.maxProperties} properties`,
        keyword: 'maxProperties',
        params: { maxProperties: schema.maxProperties },
      });
    }

    if (schema.required !== undefined) {
      for (const reqKey of schema.required) {
        if (!hasOwn(data, reqKey)) {
          errors.push({
            path,
            message: `Required property "${reqKey}" is missing`,
            keyword: 'required',
            params: { missingProperty: reqKey },
          });
        }
      }
    }

    if (schema.properties !== undefined) {
      for (const key of Object.keys(data)) {
        if (hasOwn(schema.properties, key)) {
          errors.push(
            ...validateAgainstSchema(
              data[key],
              schema.properties[key] as SchemaLike,
              childPath(path, key),
              ctx
            )
          );
        }
      }
    }

    if (schema.propertyNames !== undefined) {
      for (const key of Object.keys(data)) {
        const nameErrors = validateAgainstSchema(key, schema.propertyNames, path, ctx);
        if (nameErrors.length > 0) {
          errors.push({
            path,
            message: `Property name "${key}" is invalid`,
            keyword: 'propertyNames',
            params: { propertyName: key },
          });
        }
      }
    }

    if (schema.dependencies !== undefined) {
      for (const [key, dependency] of Object.entries(schema.dependencies)) {
        if (!hasOwn(data, key)) continue;
        if (Array.isArray(dependency)) {
          for (const required of dependency) {
            if (!hasOwn(data, required)) {
              errors.push({
                path,
                message: `Property "${required}" is required when "${key}" is present`,
                keyword: 'dependencies',
                params: { property: key, missingProperty: required },
              });
            }
          }
        } else {
          errors.push(...validateAgainstSchema(data, dependency, path, ctx));
        }
      }
    }

    if (schema.additionalProperties !== undefined) {
      const patternKeys = schema.patternProperties ? Object.keys(schema.patternProperties) : [];

      for (const key of Object.keys(data)) {
        const isProp = schema.properties !== undefined && hasOwn(schema.properties, key);
        const isPattern = patternKeys.some((p) => getRegex(p).test(key));

        // Check if this key is NOT in properties and NOT in patternProperties
        if (!isProp && !isPattern) {
          if (schema.additionalProperties === false) {
            errors.push({
              path,
              message: `Additional property "${key}" is not allowed`,
              keyword: 'additionalProperties',
              params: { additionalProperty: key },
            });
          } else if (isObject(schema.additionalProperties)) {
            errors.push(
              ...validateAgainstSchema(
                data[key],
                schema.additionalProperties,
                childPath(path, key),
                ctx
              )
            );
          }
        }
      }
    }

    if (schema.patternProperties !== undefined) {
      for (const key of Object.keys(data)) {
        for (const [pattern, patternSchema] of Object.entries(schema.patternProperties)) {
          if (getRegex(pattern).test(key)) {
            errors.push(
              ...validateAgainstSchema(data[key], patternSchema, childPath(path, key), ctx)
            );
          }
        }
      }
    }
  }

  if (schema.allOf !== undefined) {
    for (let i = 0; i < schema.allOf.length; i++) {
      const subSchema = schema.allOf[i];
      if (subSchema) {
        errors.push(...validateAgainstSchema(data, subSchema, path, ctx));
      }
    }
  }

  if (schema.anyOf !== undefined) {
    const anyOfErrors: ValidationError[][] = [];
    let anyValid = false;

    for (const subSchema of schema.anyOf) {
      const subErrors = validateAgainstSchema(data, subSchema, path, ctx);
      anyOfErrors.push(subErrors);
      if (subErrors.length === 0) {
        anyValid = true;
        break;
      }
    }

    if (!anyValid) {
      errors.push({
        path,
        message: 'Value must match at least one schema in anyOf',
        keyword: 'anyOf',
      });
    }
  }

  if (schema.oneOf !== undefined) {
    let matchCount = 0;

    for (const subSchema of schema.oneOf) {
      const subErrors = validateAgainstSchema(data, subSchema, path, ctx);
      if (subErrors.length === 0) {
        matchCount++;
      }
    }

    if (matchCount !== 1) {
      errors.push({
        path,
        message: 'Value must match exactly one schema in oneOf',
        keyword: 'oneOf',
        params: { matchingSchemas: matchCount },
      });
    }
  }

  if (schema.not !== undefined) {
    const notErrors = validateAgainstSchema(data, schema.not, path, ctx);
    if (notErrors.length === 0) {
      errors.push({
        path,
        message: 'Value must not match the schema in "not"',
        keyword: 'not',
      });
    }
  }

  if (schema.if !== undefined) {
    // Evaluate the 'if' schema
    const ifErrors = validateAgainstSchema(data, schema.if, path, ctx);
    const ifValid = ifErrors.length === 0;

    // If 'if' is valid and 'then' exists, validate against 'then'
    if (ifValid && schema.then !== undefined) {
      errors.push(...validateAgainstSchema(data, schema.then, path, ctx));
    }
    // If 'if' is NOT valid and 'else' exists, validate against 'else'
    else if (!ifValid && schema.else !== undefined) {
      errors.push(...validateAgainstSchema(data, schema.else, path, ctx));
    }
  }

  return errors;
}

export function createSchemaPlugin(): JsonPlugin {
  return {
    name: 'schema',
    version: '1.0.0',

    install(kernel: JsonKernel) {
      /** @example
       * ```ts
       * import { json } from '@oxog/json';
       * json.use(schemaPlugin);
       *
       * // Simple validation
       * const result = json.validate(
       *   { name: 'John', age: 30 },
       *   {
       *     type: 'object',
       *     properties: {
       *       name: { type: 'string' },
       *       age: { type: 'number', minimum: 0 }
       *     },
       *     required: ['name', 'age']
       *   }
       * );
       * // => { valid: true, errors: [] }
       *
       * // Invalid data
       * json.validate({ name: 'John' }, {
       *   type: 'object',
       *   required: ['name', 'age']
       * });
       * // => { valid: false, errors: [{ path: '', message: 'Required property "age" is missing' }] }
       * ```
       */
      kernel.register(
        'validate',
        (data: unknown, schema: JsonSchema): ValidationResult => {
          const errors = validateAgainstSchema(data, schema);
          return {
            valid: errors.length === 0,
            errors,
          };
        },
        'schema'
      );

      /** @example
       * ```ts
       * import { json } from '@oxog/json';
       * json.use(schemaPlugin);
       *
       * // Compile schema for repeated validation
       * const validator = json.compile({
       *   type: 'object',
       *   properties: {
       *     email: { type: 'string', format: 'email' }
       *   }
       * });
       *
       * validator({ email: 'test@example.com' }); // => { valid: true, errors: [] }
       * validator({ email: 'invalid' });          // => { valid: false, errors: [...] }
       * ```
       */
      kernel.register(
        'compile',
        (schema: JsonSchema): ((data: unknown) => ValidationResult) => {
          return (data: unknown): ValidationResult => {
            const errors = validateAgainstSchema(data, schema);
            return {
              valid: errors.length === 0,
              errors,
            };
          };
        },
        'schema'
      );

      /** @example
       * ```ts
       * import { json } from '@oxog/json';
       * json.use(schemaPlugin);
       *
       * interface User {
       *   name: string;
       *   age: number;
       * }
       *
       * const data: unknown = { name: 'John', age: 30 };
       *
       * // Type guard
       * if (json.is<User>(data, {
       *   type: 'object',
       *   properties: {
       *     name: { type: 'string' },
       *     age: { type: 'number' }
       *   },
       *   required: ['name', 'age']
       * })) {
       *   // data is now typed as User
       *   console.log(data.name.toUpperCase());
       * }
       * ```
       */
      kernel.register(
        'is',
        <T>(data: unknown, schema: JsonSchema): data is T => {
          const errors = validateAgainstSchema(data, schema);
          return errors.length === 0;
        },
        'schema'
      );
    },
  };
}

export const schemaPlugin = createSchemaPlugin();
