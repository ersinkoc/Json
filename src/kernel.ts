import type { JsonPlugin, JsonKernel, JsonConfig, JsonInstance } from './types';
import { PluginError } from './errors';

/**
 * Methods typed on `JsonInstance` (see `JsonMethods`) mapped to the bundled
 * plugin that registers them and that plugin's export name. Used to turn
 * "json.diff is not a function" into an error that says which plugin to load.
 */
const PLUGIN_METHODS: Readonly<Record<string, readonly [plugin: string, exportName: string]>> = {
  parse: ['parse', 'parsePlugin'],
  safeParse: ['parse', 'parsePlugin'],
  stringify: ['stringify', 'stringifyPlugin'],
  set: ['query', 'queryPlugin'],
  remove: ['query', 'queryPlugin'],
  paths: ['query', 'queryPlugin'],
  query: ['path', 'pathPlugin'],
  merge: ['transform', 'transformPlugin'],
  flatten: ['transform', 'transformPlugin'],
  unflatten: ['transform', 'transformPlugin'],
  pick: ['transform', 'transformPlugin'],
  omit: ['transform', 'transformPlugin'],
  sortKeys: ['transform', 'transformPlugin'],
  mapValues: ['transform', 'transformPlugin'],
  filterValues: ['transform', 'transformPlugin'],
  diff: ['diff', 'diffPlugin'],
  patch: ['patch', 'patchPlugin'],
  validatePatch: ['patch', 'patchPlugin'],
  reversePatch: ['patch', 'patchPlugin'],
  validate: ['schema', 'schemaPlugin'],
  compile: ['schema', 'schemaPlugin'],
  is: ['schema', 'schemaPlugin'],
  repair: ['repair', 'repairPlugin'],
  parse5: ['json5', 'json5Plugin'],
  stringify5: ['json5', 'json5Plugin'],
  infer: ['type', 'typePlugin'],
  stream: ['stream', 'streamPlugin'],
  freeze: ['immutable', 'immutablePlugin'],
  immutableSet: ['immutable', 'immutablePlugin'],
  immutableRemove: ['immutable', 'immutablePlugin'],
  clone: ['immutable', 'immutablePlugin'],
  isFrozen: ['immutable', 'immutablePlugin'],
};

/** The error thrown when a bundled plugin's method is used before the plugin is loaded. */
function missingPluginError(
  method: string,
  [plugin, exportName]: readonly [string, string]
): PluginError {
  const core = plugin === 'parse' || plugin === 'stringify' || plugin === 'query';
  // patchPlugin declares a dependency on diffPlugin, which must be loaded first.
  const plugins = plugin === 'patch' ? `diffPlugin, ${exportName}` : exportName;
  const load = core ? `.use(${plugins}) or .use(corePlugins)` : `.use(${plugins})`;
  const imports = core ? `${plugins}, corePlugins` : plugins;
  return new PluginError(
    `${method}() is provided by the "${plugin}" plugin, which is not loaded on this instance. ` +
      `Load it first with ${load} (import { ${imports} } from '@oxog/json/plugins').`,
    plugin,
    { method }
  );
}

const hasOwn = (obj: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(obj, key);

/**
 * Placeholder returned for a known plugin method that is not registered: calling
 * it (or, for `stream`, any of its methods) throws a {@link PluginError} naming
 * the plugin to load instead of "x is not a function".
 */
function missingPluginMethod(method: string): unknown {
  const owner = PLUGIN_METHODS[method]!;
  const failing = (name: string) => (): never => {
    throw missingPluginError(name, owner);
  };
  if (method === 'stream') {
    return Object.freeze({
      parse: failing('stream.parse'),
      stringify: failing('stream.stringify'),
      parseLines: failing('stream.parseLines'),
      stringifyLines: failing('stream.stringifyLines'),
    });
  }
  return failing(method);
}

type EventHandler = (...args: unknown[]) => void;

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { then?: unknown }).then === 'function';

class SimpleEventEmitter {
  private handlers: Map<string, Set<EventHandler>> = new Map();

  on(event: string, handler: EventHandler): void {
    if (!this.handlers.has(event)) {
      this.handlers.set(event, new Set());
    }
    const handlers = this.handlers.get(event);
    if (handlers) {
      handlers.add(handler);
    }
  }

  off(event: string, handler: EventHandler): void {
    const handlers = this.handlers.get(event);
    if (handlers) {
      handlers.delete(handler);
    }
  }

  /** Number of handlers registered for `event`. */
  protected listenerCount(event: string): number {
    return this.handlers.get(event)?.size ?? 0;
  }

  emit(event: string, data?: unknown): void {
    const handlers = this.handlers.get(event);
    if (handlers) {
      const report = (e: unknown): void => {
        console.error(`[@oxog/json] Error in event handler for "${event}":`, e);
      };
      for (const handler of handlers) {
        try {
          const result: unknown = handler(data);
          // An async handler's rejection is reported like a throw, not left unhandled.
          if (isThenable(result)) result.then(undefined, report);
        } catch (e) {
          report(e);
        }
      }
    }
  }
}

export class JsonKernelImpl<TContext = unknown>
  extends SimpleEventEmitter
  implements JsonKernel<TContext>
{
  private plugins: Map<string, JsonPlugin<TContext>> = new Map();
  public methods: Map<string, Function> = new Map();
  private methodOwners: Map<string, string> = new Map(); // Maps method name to plugin name
  private config: JsonConfig;
  private context: TContext;
  private initialized = false;

  constructor(config: JsonConfig = {}, context?: TContext) {
    super();
    this.config = config;
    this.context = context as TContext;
  }

  /** @example
   * ```ts
   * json.use(parsePlugin, stringifyPlugin, queryPlugin);
   * ```
   */
  use(...plugins: Array<JsonPlugin<TContext> | readonly JsonPlugin<TContext>[]>): void {
    // Presets are arrays of plugins: json.use(preset.full) and
    // json.use(...preset.full) are both accepted.
    const flat: JsonPlugin<TContext>[] = plugins.flat();
    for (const plugin of flat) {
      this.loadPlugin(plugin);
    }

    if (this.initialized) {
      for (const plugin of flat) {
        if (plugin.onInit) {
          this.reportAsyncHook(plugin.name, 'onInit', plugin.onInit(this.context));
        }
      }
    }
  }

  private loadPlugin(plugin: JsonPlugin<TContext>): void {
    if (!plugin || typeof plugin.install !== 'function' || typeof plugin.name !== 'string') {
      throw new PluginError(
        'Invalid plugin: expected an object with a name and an install() function',
        // eslint-disable-next-line @typescript-eslint/no-base-to-string -- describes whatever invalid value was passed
        String((plugin as { name?: unknown } | undefined)?.name ?? 'unknown')
      );
    }
    if (this.plugins.has(plugin.name)) {
      return;
    }

    if (plugin.dependencies) {
      for (const dep of plugin.dependencies) {
        if (!this.plugins.has(dep)) {
          throw new PluginError(`Plugin "${plugin.name}" requires plugin "${dep}"`, plugin.name);
        }
      }
    }

    try {
      plugin.install(this);
      this.plugins.set(plugin.name, plugin);
      this.emit('plugin:loaded', {
        name: plugin.name,
        version: plugin.version,
      });
    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e));
      if (plugin.onError) {
        plugin.onError(error);
      }
      throw new PluginError(
        `Failed to load plugin "${plugin.name}": ${error.message}`,
        plugin.name,
        { originalError: error }
      );
    }
  }

  /** @example
   * ```ts
   * json.unload('parse'); // Unload the parse plugin
   * ```
   */
  unload(name: string): void {
    const plugin = this.plugins.get(name);
    if (plugin) {
      // A throwing onDestroy does not stop the unload: the plugin is removed
      // and the others reinstalled first, then the error is rethrown.
      let destroyError: { error: unknown } | undefined;
      if (plugin.onDestroy) {
        try {
          this.reportAsyncHook(name, 'onDestroy', plugin.onDestroy());
        } catch (e) {
          destroyError = { error: e };
        }
      }
      this.plugins.delete(name);
      this.emit('plugin:unloaded', { name });

      // Clear all methods before reinstalling remaining plugins
      // This ensures clean state and proper re-registration
      this.methods.clear();
      this.methodOwners.clear();

      // Reinstall remaining plugins to re-register their methods
      for (const p of this.plugins.values()) {
        try {
          p.install(this);
        } catch (e) {
          // Report instead of silently leaving the plugin's methods missing.
          this.handleError(
            new PluginError(
              `Failed to reinstall plugin "${p.name}" after unloading "${name}": ${
                e instanceof Error ? e.message : String(e)
              }`,
              p.name,
              { originalError: e }
            )
          );
        }
      }
      if (destroyError) throw destroyError.error;
    }
  }

  async init(): Promise<void> {
    if (this.initialized) return;

    for (const plugin of this.plugins.values()) {
      if (plugin.onInit) {
        await plugin.onInit(this.context);
      }
    }

    this.initialized = true;
    this.emit('kernel:initialized');
  }

  /** @example
   * ```ts
   * json.register('customMethod', (a, b) => a + b);
   * json.call('customMethod', 1, 2); // 3
   * ```
   */
  register(name: string, method: Function, pluginName?: string): void {
    this.methods.set(name, method);
    if (pluginName) {
      this.methodOwners.set(name, pluginName);
    }
  }

  unregister(name: string): void {
    this.methods.delete(name);
    this.methodOwners.delete(name);
  }

  has(name: string): boolean {
    if (typeof name !== 'string') {
      // `has(obj, path)` is the query plugin's method; without it this would silently return false.
      throw missingPluginError('has', ['query', 'queryPlugin']);
    }
    return this.methods.has(name);
  }

  get<T extends Function>(name: string): T | undefined {
    if (typeof name !== 'string') {
      // `get(obj, path, fallback?)` is the query plugin's method; without it this would silently return undefined.
      throw missingPluginError('get', ['query', 'queryPlugin']);
    }
    return this.methods.get(name) as T | undefined;
  }

  getContext(): TContext {
    return this.context;
  }

  setContext(context: TContext): void {
    this.context = context;
  }

  getConfig(): JsonConfig {
    return this.config;
  }

  listPlugins(): string[] {
    return Array.from(this.plugins.keys());
  }

  getPlugin(name: string): JsonPlugin<TContext> | undefined {
    return this.plugins.get(name);
  }

  /** Hooks that cannot be awaited here report a rejection through {@link handleError}. */
  private reportAsyncHook(pluginName: string, hook: string, result: unknown): void {
    if (!isThenable(result)) return;
    result.then(undefined, (e: unknown) => {
      this.handleError(
        new PluginError(
          `Plugin "${pluginName}" ${hook} failed: ${e instanceof Error ? e.message : String(e)}`,
          pluginName,
          { originalError: e }
        )
      );
    });
  }

  /**
   * Reports an error nobody awaits: to `config.onError`, else to the 'error'
   * event, else to `console.error`. An error thrown (or rejected) by
   * `onError` itself is logged, never thrown back into the caller.
   */
  handleError(error: Error): void {
    const { onError } = this.config;
    if (onError) {
      const logHandlerError = (e: unknown): void => {
        console.error('[@oxog/json] Error in onError handler:', e);
      };
      try {
        const result: unknown = onError(error);
        if (isThenable(result)) result.then(undefined, logHandlerError);
      } catch (e) {
        logHandlerError(e);
      }
    } else if (this.listenerCount('error') > 0) {
      this.emit('error', error);
    } else {
      console.error('[@oxog/json]', error);
    }
  }

  call<T>(name: string, ...args: unknown[]): T {
    const method = this.methods.get(name);
    if (!method) {
      if (typeof name === 'string' && hasOwn(PLUGIN_METHODS, name)) {
        const error = missingPluginError(name, PLUGIN_METHODS[name]!);
        error.message = `Method "${name}" not found: ${error.message}`;
        throw error;
      }
      throw new Error(`Method "${name}" not found`);
    }
    return (method as (...params: unknown[]) => unknown)(...args) as T;
  }
}

/**
 * Creates a new JSON kernel instance with optional plugins
 * @example
 * ```ts
 * import { createJson, parsePlugin, stringifyPlugin } from '@oxog/json';
 *
 * // Create kernel with core plugins
 * const json = createJson({});
 * json.use(parsePlugin, stringifyPlugin);
 *
 * // Parse and stringify
 * const obj = json.parse('{"name":"John"}');
 * const str = json.stringify({ name: 'John' });
 * ```
 * @example
 * ```ts
 * // With custom configuration
 * const json = createJson({
 *   parse: { maxDepth: 100, maxLength: 1_000_000 }
 * });
 * ```
 */
export function createJson<TContext = unknown>(
  config: JsonConfig = {},
  context?: TContext
): JsonInstance<TContext> {
  const kernel = new JsonKernelImpl<TContext>(config, context);

  // Registered methods are looked up on every access (no caching), so
  // register/unregister/unload take effect immediately. Only the bound
  // versions of the kernel's own methods are cached.
  const boundCache = new Map<string | symbol, Function>();
  // Placeholders for bundled-plugin methods that are not loaded (they throw a
  // PluginError naming the plugin); a registered method always wins over them.
  const missingCache = new Map<string, unknown>();

  const handler: ProxyHandler<JsonKernelImpl<TContext>> = {
    get(target, prop) {
      if (typeof prop === 'string') {
        const method = target.methods.get(prop);
        if (method !== undefined) {
          return method;
        }
      }

      const value: unknown = Reflect.get(target, prop, target);
      if (value === undefined && typeof prop === 'string' && hasOwn(PLUGIN_METHODS, prop)) {
        let stub = missingCache.get(prop);
        if (stub === undefined) {
          stub = missingPluginMethod(prop);
          missingCache.set(prop, stub);
        }
        return stub;
      }
      if (typeof value === 'function') {
        let bound = boundCache.get(prop);
        if (!bound) {
          bound = value.bind(target) as Function;
          boundCache.set(prop, bound);
        }
        return bound;
      }
      return value;
    },
    has(target, prop) {
      return (typeof prop === 'string' && target.methods.has(prop)) || prop in target;
    },
  };

  return new Proxy(kernel, handler) as unknown as JsonInstance<TContext>;
}

export type { JsonKernel, JsonInstance };
