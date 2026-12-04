import type { JsonError as JsonErrorType } from './errors';

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export type JsonObject = { [key: string]: JsonValue };
export type JsonArray = JsonValue[];
export type JsonPrimitive = string | number | boolean | null;
export type JsonPath = string;

export interface JsonResult<T = JsonValue> {
  ok: boolean;
  value?: T;
  error?: JsonErrorType;
}

export interface ParseOptions {
  /** Same semantics as the `JSON.parse` reviver (returning `undefined` removes the property). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mirrors JSON.parse's reviver
  reviver?: (this: any, key: string, value: any) => unknown;
  /** Maximum nesting depth (default 512); exceeding it throws `MaxDepthError`. */
  maxDepth?: number;
  /** Maximum input length in UTF-16 code units (default 10 MiB); exceeding it throws `MaxLengthError`. */
  maxLength?: number;
  /**
   * @deprecated Has no effect: `parse` always enforces strict RFC 8259 JSON.
   * Use the `json5` or `repair` plugins for lenient input.
   */
  strict?: boolean;
}

export interface StringifyOptions {
  indent?: number | string;
  /** Same semantics as the `JSON.stringify` replacer function (`this` is the holder). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mirrors JSON.stringify's replacer
  replacer?: (this: any, key: string, value: any) => unknown;
  circular?: string | false;
  sortKeys?: boolean;
}

export type JsonPatchOperation =
  | { op: 'add'; path: string; value: JsonValue }
  | { op: 'remove'; path: string }
  | { op: 'replace'; path: string; value: JsonValue }
  | { op: 'move'; from: string; path: string }
  | { op: 'copy'; from: string; path: string }
  | { op: 'test'; path: string; value: JsonValue };

export interface ValidationResult {
  valid: boolean;
  errors: ValidationError[];
}

export interface ValidationError {
  path: string;
  message: string;
  keyword: string;
  params?: Record<string, unknown>;
}

export interface JsonSchema {
  $schema?: string;
  $id?: string;
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;

  title?: string;
  description?: string;
  default?: unknown;
  examples?: unknown[];

  multipleOf?: number;
  maximum?: number;
  exclusiveMaximum?: number | boolean;
  minimum?: number;
  exclusiveMinimum?: number | boolean;

  maxLength?: number;
  minLength?: number;
  pattern?: string;
  format?: string;

  items?: JsonSchema | JsonSchema[];
  additionalItems?: JsonSchema | boolean;
  maxItems?: number;
  minItems?: number;
  uniqueItems?: boolean;
  contains?: JsonSchema;

  maxProperties?: number;
  minProperties?: number;
  required?: string[];
  properties?: Record<string, JsonSchema>;
  patternProperties?: Record<string, JsonSchema>;
  additionalProperties?: JsonSchema | boolean;
  dependencies?: Record<string, JsonSchema | string[]>;
  propertyNames?: JsonSchema;

  if?: JsonSchema;
  then?: JsonSchema;
  else?: JsonSchema;

  allOf?: JsonSchema[];
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  not?: JsonSchema;

  definitions?: Record<string, JsonSchema>;
  $defs?: Record<string, JsonSchema>;

  $ref?: string;

  contentEncoding?: string;
  contentMediaType?: string;

  [key: string]: unknown;
}

export interface JsonPlugin<TContext = unknown> {
  name: string;
  version: string;
  dependencies?: string[];
  install: (kernel: JsonKernel<TContext>) => void;
  onInit?: (context: TContext) => void | Promise<void>;
  onDestroy?: () => void | Promise<void>;
  onError?: (error: Error) => void;
}

export interface JsonKernel<TContext = unknown> {
  /** Loads plugins; preset arrays may be passed directly or spread. */
  use(...plugins: Array<JsonPlugin<TContext> | readonly JsonPlugin<TContext>[]>): void;
  register(name: string, method: Function, pluginName?: string): void;
  unregister(name: string): void;
  has(name: string): boolean;
  get<T extends Function>(name: string): T | undefined;
  emit(event: string, data?: unknown): void;
  on(event: string, handler: (...args: unknown[]) => void): void;
  off(event: string, handler: (...args: unknown[]) => void): void;
  getContext(): TContext;
  setContext(context: TContext): void;
}

/* eslint-disable @typescript-eslint/no-explicit-any -- parsed JSON is untyped, like JSON.parse */

/** Options for the stream plugin's `parse` / `parseLines`. */
export interface StreamParseOptions {
  /**
   * Skip values/lines that are not valid JSON instead of throwing a
   * `JsonParseError` (the behaviour before 1.1.0). Default: `false`.
   */
  skipInvalid?: boolean;
}

/** `json.stream` (stream plugin). */
export interface StreamApi {
  parse(
    readable: ReadableStream<Uint8Array> | NodeJS.ReadableStream,
    options?: StreamParseOptions
  ): AsyncIterable<any>;
  stringify(
    data: unknown,
    writable: WritableStream<Uint8Array> | NodeJS.WritableStream
  ): Promise<void>;
  parseLines(
    readable: ReadableStream<Uint8Array> | NodeJS.ReadableStream,
    options?: StreamParseOptions
  ): AsyncIterable<any>;
  stringifyLines(
    data: unknown[],
    writable: WritableStream<Uint8Array> | NodeJS.WritableStream
  ): Promise<void>;
}

/** A patch operation as accepted by `patch` (loosely typed `op` strings are validated at runtime). */
export type JsonPatchInput =
  | JsonPatchOperation
  | { op: string; path: string; [key: string]: unknown };

/**
 * Signatures of the methods registered by the bundled plugins. They are only
 * callable after the corresponding plugin is loaded (core plugins are
 * preloaded on the default `json` export); before that, calling one throws a
 * `PluginError` naming the plugin to load. `name in instance` tells whether a
 * method is currently registered.
 */
export interface JsonMethods {
  // parse / stringify / query (core)
  parse(text: string, options?: ParseOptions): any;
  safeParse(text: string, options?: ParseOptions): JsonResult<any>;
  stringify(value: unknown, options?: StringifyOptions): string;
  set(obj: unknown, path: string, value: unknown): any;
  remove(obj: unknown, path: string): any;
  paths(obj: unknown): string[];
  // path
  query(data: unknown, expression: string): any[];
  // transform
  merge(...args: unknown[]): any;
  flatten(obj: unknown, options?: FlattenOptions): Record<string, unknown>;
  unflatten(obj: Record<string, unknown>, separator?: string): any;
  pick(obj: unknown, keys: string[] | string): any;
  omit(obj: unknown, keys: string[] | string): any;
  sortKeys(obj: unknown): any;
  mapValues(obj: unknown, fn: (value: any, key: string) => unknown): any;
  filterValues(obj: unknown, fn: (value: any, key: string) => boolean): any;
  // diff / patch
  diff(before: unknown, after: unknown): JsonPatchOperation[];
  patch(obj: unknown, operations: readonly JsonPatchInput[]): any;
  validatePatch(operations: readonly unknown[]): { valid: boolean; errors?: string[] };
  reversePatch(operations: readonly JsonPatchInput[], original: unknown): JsonPatchOperation[];
  // schema
  validate(data: unknown, schema: JsonSchema): ValidationResult;
  compile(schema: JsonSchema): (data: unknown) => ValidationResult;
  is<T = unknown>(data: unknown, schema: JsonSchema): data is T;
  // repair / json5 / type
  repair(text: string): string;
  parse5(text: string, options?: { maxDepth?: number }): any;
  stringify5(value: unknown, options?: Json5Options): string;
  infer(data: unknown, options?: InferOptions): string;
  // stream
  stream: StreamApi;
  // immutable
  freeze<T>(obj: T): T;
  immutableSet(obj: unknown, path: string, value: unknown): any;
  immutableRemove(obj: unknown, path: string): any;
  clone<T>(obj: T): T;
  isFrozen(obj: unknown): boolean;
}

/**
 * What `createJson()` (and the default `json` export) returns: the kernel plus
 * every method registered by loaded plugins.
 *
 * `get`/`has` are overloaded because the core `query` plugin registers
 * `get(obj, path, fallback?)` / `has(obj, path)`, which take precedence over
 * the kernel's `get(name)` / `has(name)` lookups once it is loaded.
 */
export type JsonInstance<TContext = unknown> = Omit<JsonKernel<TContext>, 'get' | 'has'> &
  JsonMethods & {
    get<T extends Function>(name: string): T | undefined;
    get(obj: unknown, path: string, fallback?: unknown): any;
    has(name: string): boolean;
    has(obj: unknown, path: string): boolean;
    /** Unloads a plugin and the methods it registered. */
    unload(name: string): void;
    /** Runs every plugin's `onInit` hook once. */
    init(): Promise<void>;
    /** Calls a registered method by name. */
    call<T = unknown>(name: string, ...args: unknown[]): T;
    listPlugins(): string[];
    getPlugin(name: string): JsonPlugin<TContext> | undefined;
    getConfig(): JsonConfig;
  } & Record<string, any>;

/* eslint-enable @typescript-eslint/no-explicit-any */

export interface JsonConfig {
  parse?: ParseOptions;
  stringify?: StringifyOptions;
  plugins?: JsonPlugin[];
  onError?: (error: Error) => void;
}

export interface InferOptions {
  /**
   * Name of the generated type (default `'Root'`). An object root becomes
   * `interface <name>`; an array or primitive root becomes `type <name> = ...;`
   * when `name` or `export` is set, and a bare type expression otherwise.
   * An empty string counts as unset. Anything that is not a valid TypeScript
   * type name (`my-type`, `1abc`, a reserved word such as `class`, a built-in
   * type such as `string`) throws a `TypeError`.
   */
  name?: string;
  /** Prefix the generated declaration with `export`. */
  export?: boolean;
  /**
   * @deprecated Has no effect and never had one; it is ignored by `infer()`.
   * Arrays always get a union element type when their items differ
   * (`(number | string)[]`).
   */
  union?: boolean;
}

export interface Json5Options {
  indent?: number | string;
  quote?: '"' | "'";
  ascii?: boolean;
  space?: string;
}

export interface FlattenOptions {
  separator?: string;
  safe?: boolean;
}

export interface MergeOptions {
  deep?: boolean;
  arrayMerge?: 'replace' | 'concat' | 'merge';
}

export type PathSegment = string | number;

export interface EventEmitter {
  on(event: string, handler: (...args: unknown[]) => void): void;
  off(event: string, handler: (...args: unknown[]) => void): void;
  emit(event: string, data?: unknown): void;
}
