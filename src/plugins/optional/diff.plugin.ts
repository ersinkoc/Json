import type {
  JsonKernel,
  JsonPlugin,
  JsonPatchOperation,
  JsonValue,
} from "../../types";
import { JsonPatchError } from "../../errors";
import { isObject, isArray, hasOwn, setOwn, deepEqual } from "../../utils";
import { deepClone } from "../../utils/deep-clone";

// ---------------------------------------------------------------------------
// JSON Pointer (RFC 6901)
// ---------------------------------------------------------------------------

const pointerCache = new Map<string, string[]>();
const ARRAY_INDEX = /^(0|[1-9][0-9]*)$/;

/** Escapes a single reference token (`~` → `~0`, `/` → `~1`). */
export function escapePointerToken(token: string): string {
  return token.replace(/~/g, "~0").replace(/\//g, "~1");
}

/**
 * Parses an RFC 6901 JSON Pointer. `""` is the whole document and `"/"` is
 * the member named `""`.
 */
export function parsePointer(pointer: string): string[] {
  if (typeof pointer !== "string") {
    throw new JsonPatchError(`Invalid JSON Pointer: ${String(pointer)}`);
  }
  if (pointer === "") return [];
  const cached = pointerCache.get(pointer);
  if (cached) return cached;

  if (pointer[0] !== "/") {
    throw new JsonPatchError(
      `Invalid JSON Pointer "${pointer}": must be empty or start with "/"`,
    );
  }
  const tokens = pointer
    .slice(1)
    .split("/")
    .map((token) => {
      if (/~(?![01])/.test(token)) {
        throw new JsonPatchError(
          `Invalid JSON Pointer "${pointer}": "~" must be followed by 0 or 1`,
        );
      }
      return token.replace(/~1/g, "/").replace(/~0/g, "~");
    });

  if (pointerCache.size > 1000) {
    const firstKey = pointerCache.keys().next().value;
    if (firstKey !== undefined) pointerCache.delete(firstKey);
  }
  pointerCache.set(pointer, tokens);
  return tokens;
}

function arrayIndex(token: string, length: number, allowEnd: boolean, pointer: string): number {
  if (allowEnd && token === "-") return length;
  if (!ARRAY_INDEX.test(token)) {
    throw new JsonPatchError(`Invalid array index "${token}" in "${pointer}"`);
  }
  const index = Number(token);
  if (index > length || (!allowEnd && index === length)) {
    throw new JsonPatchError(`Array index ${index} out of bounds in "${pointer}"`);
  }
  return index;
}

/** Resolves a pointer using own properties only. Throws if it does not exist. */
function resolve(doc: unknown, tokens: string[], pointer: string): unknown {
  let current = doc;
  for (const token of tokens) {
    if (isArray(current)) {
      current = current[arrayIndex(token, current.length, false, pointer)];
    } else if (isObject(current) && hasOwn(current, token)) {
      current = current[token];
    } else {
      throw new JsonPatchError(`Path "${pointer}" does not exist`);
    }
  }
  return current;
}

function exists(doc: unknown, tokens: string[]): boolean {
  let current = doc;
  for (const token of tokens) {
    if (isArray(current)) {
      if (!ARRAY_INDEX.test(token) || Number(token) >= current.length) return false;
      current = current[Number(token)];
    } else if (isObject(current) && hasOwn(current, token)) {
      current = current[token];
    } else {
      return false;
    }
  }
  return true;
}

function getValueByPointer(data: unknown, pointer: string): unknown {
  const tokens = parsePointer(pointer);
  return exists(data, tokens) ? resolve(data, tokens, pointer) : undefined;
}

// ---------------------------------------------------------------------------
// Mutating primitives (applied to a private deep clone of the document)
// ---------------------------------------------------------------------------

function parentOf(doc: unknown, tokens: string[], pointer: string): unknown {
  const parent = resolve(doc, tokens.slice(0, -1), pointer);
  if (!isArray(parent) && !isObject(parent)) {
    throw new JsonPatchError(`Parent of "${pointer}" is not an object or array`);
  }
  return parent;
}

function addAt(doc: unknown, pointer: string, value: unknown): unknown {
  const tokens = parsePointer(pointer);
  if (tokens.length === 0) return value;
  const parent = parentOf(doc, tokens, pointer);
  const last = tokens[tokens.length - 1]!;
  if (isArray(parent)) {
    parent.splice(arrayIndex(last, parent.length, true, pointer), 0, value);
  } else {
    setOwn(parent as object, last, value);
  }
  return doc;
}

function removeAt(doc: unknown, pointer: string): unknown {
  const tokens = parsePointer(pointer);
  if (tokens.length === 0) return undefined;
  const parent = parentOf(doc, tokens, pointer);
  const last = tokens[tokens.length - 1]!;
  if (isArray(parent)) {
    parent.splice(arrayIndex(last, parent.length, false, pointer), 1);
  } else {
    if (!hasOwn(parent as object, last)) {
      throw new JsonPatchError(`Path "${pointer}" does not exist`);
    }
    delete (parent as Record<string, unknown>)[last];
  }
  return doc;
}

function replaceAt(doc: unknown, pointer: string, value: unknown): unknown {
  const tokens = parsePointer(pointer);
  if (tokens.length === 0) return value;
  const parent = parentOf(doc, tokens, pointer);
  const last = tokens[tokens.length - 1]!;
  if (isArray(parent)) {
    parent[arrayIndex(last, parent.length, false, pointer)] = value;
  } else {
    if (!hasOwn(parent as object, last)) {
      throw new JsonPatchError(`Path "${pointer}" does not exist`);
    }
    setOwn(parent as object, last, value);
  }
  return doc;
}

function isProperPrefix(prefix: string[], tokens: string[]): boolean {
  if (prefix.length >= tokens.length) return false;
  return prefix.every((token, i) => tokens[i] === token);
}

function requireField(op: Record<string, unknown>, field: string, index: number): void {
  if (!hasOwn(op, field)) {
    throw new JsonPatchError(
      `Operation ${index} (${String(op.op)}) is missing "${field}"`,
      { operation: op, index },
    );
  }
}

/** Applies one operation to `doc` (which is owned by the caller) and returns the new document. */
function applyOperation(doc: unknown, operation: JsonPatchOperation, index: number): unknown {
  if (!isObject(operation)) {
    throw new JsonPatchError(`Operation ${index} is not an object`, { operation, index });
  }
  const op = operation as unknown as Record<string, unknown>;
  requireField(op, "path", index);
  const path = op.path as string;

  try {
    switch (op.op) {
      case "add":
        requireField(op, "value", index);
        return addAt(doc, path, deepClone(op.value));
      case "remove":
        return removeAt(doc, path);
      case "replace":
        requireField(op, "value", index);
        return replaceAt(doc, path, deepClone(op.value));
      case "move": {
        requireField(op, "from", index);
        const from = op.from as string;
        if (from === path) {
          resolve(doc, parsePointer(from), from);
          return doc;
        }
        if (isProperPrefix(parsePointer(from), parsePointer(path))) {
          throw new JsonPatchError(
            `Cannot move "${from}" into its own child "${path}"`,
          );
        }
        const value = resolve(doc, parsePointer(from), from);
        return addAt(removeAt(doc, from), path, value);
      }
      case "copy": {
        requireField(op, "from", index);
        const from = op.from as string;
        const value = deepClone(resolve(doc, parsePointer(from), from));
        return addAt(doc, path, value);
      }
      case "test": {
        requireField(op, "value", index);
        const actual = resolve(doc, parsePointer(path), path);
        if (!deepEqual(actual, op.value)) {
          throw new JsonPatchError(`Test failed at path "${path}"`);
        }
        return doc;
      }
      default:
        throw new JsonPatchError(`Unknown operation "${String(op.op)}"`);
    }
  } catch (e) {
    if (e instanceof JsonPatchError && e.context?.operation === undefined) {
      throw new JsonPatchError(`Operation ${index}: ${e.message}`, {
        operation,
        index,
      });
    }
    throw e;
  }
}

/** RFC 6902 apply: atomic (the input is never mutated; any error aborts the whole patch). */
export function applyPatch(obj: unknown, operations: JsonPatchOperation[]): unknown {
  if (!isArray(operations)) {
    throw new JsonPatchError("Patch must be an array of operations");
  }
  let doc = deepClone(obj);
  for (let i = 0; i < operations.length; i++) {
    doc = applyOperation(doc, operations[i]!, i);
  }
  return doc;
}

// ---------------------------------------------------------------------------
// Diff
// ---------------------------------------------------------------------------

function generateDiff(
  before: unknown,
  after: unknown,
  path: string,
  operations: JsonPatchOperation[],
): void {
  if (before === after) {
    return;
  }

  if (before === undefined) {
    operations.push({ op: "add", path, value: after as JsonValue });
    return;
  }

  if (after === undefined) {
    operations.push({ op: "remove", path });
    return;
  }

  if (isArray(before) && isArray(after)) {
    if (before.length !== after.length) {
      operations.push({ op: "replace", path, value: after as JsonValue });
      return;
    }
    for (let i = 0; i < before.length; i++) {
      generateDiff(before[i], after[i], `${path}/${i}`, operations);
    }
    return;
  }

  if (isObject(before) && isObject(after)) {
    for (const key of Object.keys(before)) {
      const keyPath = `${path}/${escapePointerToken(key)}`;
      if (!hasOwn(after, key)) {
        operations.push({ op: "remove", path: keyPath });
      } else {
        generateDiff(before[key], after[key], keyPath, operations);
      }
    }
    for (const key of Object.keys(after)) {
      if (!hasOwn(before, key)) {
        operations.push({
          op: "add",
          path: `${path}/${escapePointerToken(key)}`,
          value: after[key] as JsonValue,
        });
      }
    }
    return;
  }

  if (typeof before === "number" && typeof after === "number" && Number.isNaN(before) && Number.isNaN(after)) {
    return;
  }

  operations.push({ op: "replace", path, value: after as JsonValue });
}

export function createDiffPlugin(): JsonPlugin {
  return {
    name: "diff",
    version: "1.0.0",

    install(kernel: JsonKernel) {
      /** @example
       * ```ts
       * import { json } from '@oxog/json';
       * json.use(diffPlugin);
       *
       * // Simple diff
       * json.diff({ name: 'John' }, { name: 'Jane' });
       * // => [{ op: 'replace', path: '/name', value: 'Jane' }]
       *
       * // Add operation
       * json.diff({ a: 1 }, { a: 1, b: 2 });
       * // => [{ op: 'add', path: '/b', value: 2 }]
       *
       * // Remove operation
       * json.diff({ a: 1, b: 2 }, { a: 1 });
       * // => [{ op: 'remove', path: '/b' }]
       * ```
       */
      kernel.register(
        "diff",
        (before: unknown, after: unknown): JsonPatchOperation[] => {
          const operations: JsonPatchOperation[] = [];
          generateDiff(before, after, "", operations);
          return operations;
        },
        'diff',
      );
    },
  };
}

export const diffPlugin = createDiffPlugin();

export function createPatchPlugin(): JsonPlugin {
  return {
    name: "patch",
    version: "1.0.0",
    dependencies: ["diff"],

    install(kernel: JsonKernel) {
      /** @example
       * ```ts
       * import { json } from '@oxog/json';
       * json.use(diffPlugin, patchPlugin);
       *
       * // Apply patches
       * json.patch({ name: 'John' }, [
       *   { op: 'replace', path: '/name', value: 'Jane' }
       * ]);
       * // => { name: 'Jane' }
       *
       * // Add property
       * json.patch({ a: 1 }, [
       *   { op: 'add', path: '/b', value: 2 }
       * ]);
       * // => { a: 1, b: 2 }
       *
       * // Remove property
       * json.patch({ a: 1, b: 2 }, [
       *   { op: 'remove', path: '/b' }
       * ]);
       * // => { a: 1 }
       * ```
       */
      kernel.register(
        "patch",
        (obj: unknown, operations: JsonPatchOperation[]): unknown => {
          return applyPatch(obj, operations);
        },
        'patch',
      );

      /** @example
       * ```ts
       * import { json } from '@oxog/json';
       * json.use(diffPlugin, patchPlugin);
       *
       * // Valid patch
       * json.validatePatch([{ op: 'add', path: '/b', value: 2 }]);
       * // => { valid: true }
       *
       * // Invalid patch (missing 'value')
       * json.validatePatch([{ op: 'add', path: '/b' }]);
       * // => { valid: false, errors: ['Operation 0: missing "value" field for add operation'] }
       * ```
       */
      kernel.register(
        "validatePatch",
        (
          operations: JsonPatchOperation[],
        ): { valid: boolean; errors?: string[] } => {
          const errors: string[] = [];
          const validOps = ["add", "remove", "replace", "move", "copy", "test"];

          for (let i = 0; i < operations.length; i++) {
            const operation = operations[i];
            if (!isObject(operation)) {
              errors.push(`Operation ${i}: must be an object`);
              continue;
            }
            const op = operation.op;

            if (!op) {
              errors.push(`Operation ${i}: missing "op" field`);
              continue;
            }

            if (!validOps.includes(op)) {
              errors.push(`Operation ${i}: invalid op "${op}"`);
            }

            if (!("path" in operation) || typeof operation.path !== "string") {
              errors.push(`Operation ${i}: missing or invalid "path" field`);
            } else if (operation.path !== "" && !operation.path.startsWith("/")) {
              errors.push(`Operation ${i}: "path" must be "" or start with "/"`);
            }

            if (
              (op === "add" || op === "replace" || op === "test") &&
              !("value" in operation)
            ) {
              errors.push(
                `Operation ${i}: missing "value" field for ${op} operation`,
              );
            }

            if ((op === "move" || op === "copy") && !("from" in operation)) {
              errors.push(
                `Operation ${i}: missing "from" field for ${op} operation`,
              );
            }
          }

          return errors.length === 0
            ? { valid: true }
            : { valid: false, errors };
        },
        'patch',
      );

      /** @example
       * ```ts
       * import { json } from '@oxog/json';
       * json.use(diffPlugin, patchPlugin);
       *
       * const original = { name: 'John', age: 30 };
       * const operations = [
       *   { op: 'replace', path: '/name', value: 'Jane' },
       *   { op: 'remove', path: '/age' }
       * ];
       *
       * // Get reverse patch
       * const reverse = json.reversePatch(operations, original);
       * // => [
       * // =>   { op: 'add', path: '/age', value: 30 },
       * // =>   { op: 'replace', path: '/name', value: 'John' }
       * // => ]
       * ```
       */
      kernel.register(
        "reversePatch",
        (
          operations: JsonPatchOperation[],
          original: unknown,
        ): JsonPatchOperation[] => {
          return reversePatch(operations, original);
        },
        'patch',
      );
    },
  };
}

export const patchPlugin = createPatchPlugin();

/**
 * Computes the inverse patch by replaying `operations` on a copy of
 * `original`, so every inverse reflects the state the operation actually saw.
 * Applying the result to `patch(original, operations)` yields `original`.
 */
function reversePatch(
  operations: JsonPatchOperation[],
  original: unknown,
): JsonPatchOperation[] {
  if (!isArray(operations)) {
    throw new JsonPatchError("Patch must be an array of operations");
  }
  let doc = deepClone(original);
  const inverses: JsonPatchOperation[][] = [];

  // Pointer at which an add/copy/move target actually landed ("-" resolved).
  const landed = (pointer: string): string => {
    const tokens = parsePointer(pointer);
    if (tokens.length === 0) return pointer;
    if (tokens[tokens.length - 1] !== "-") return pointer;
    const parent = resolve(doc, tokens.slice(0, -1), pointer);
    // "-" is only the end-of-array marker when the parent is an array.
    if (!isArray(parent)) return pointer;
    return [...tokens.slice(0, -1), String(parent.length)]
      .map((t) => "/" + escapePointerToken(t))
      .join("");
  };

  // Inverse of "put a value at pointer" (add semantics).
  const undoAdd = (pointer: string): JsonPatchOperation[] => {
    const tokens = parsePointer(pointer);
    if (tokens.length === 0) {
      return [{ op: "replace", path: "", value: deepClone(doc) as JsonValue }];
    }
    const parent = resolve(doc, tokens.slice(0, -1), pointer);
    const target = landed(pointer);
    if (isObject(parent) && hasOwn(parent, tokens[tokens.length - 1]!)) {
      return [
        {
          op: "replace",
          path: target,
          value: deepClone(resolve(doc, tokens, pointer)) as JsonValue,
        },
      ];
    }
    return [{ op: "remove", path: target }];
  };

  for (let i = 0; i < operations.length; i++) {
    const operation = operations[i]!;
    const op = operation as unknown as Record<string, unknown>;
    let inverse: JsonPatchOperation[] = [];
    if (isObject(operation) && typeof op.path === "string") {
      const path = op.path;
      switch (op.op) {
        case "add":
        case "copy":
          inverse = undoAdd(path);
          break;
        case "remove":
          inverse = [
            {
              op: "add",
              path,
              value: deepClone(getValueByPointer(doc, path)) as JsonValue,
            },
          ];
          break;
        case "replace":
          inverse = [
            {
              op: "replace",
              path,
              value: deepClone(getValueByPointer(doc, path)) as JsonValue,
            },
          ];
          break;
        case "move": {
          const from = typeof op.from === "string" ? op.from : "";
          if (from !== path) {
            // Undo the implicit overwrite at `path`, then move the value back.
            const overwritten = undoAdd(path).filter((o) => o.op === "replace");
            doc = applyOperation(doc, operation, i);
            let target = path;
            const tokens = parsePointer(path);
            const parent = tokens.length > 0 ? resolve(doc, tokens.slice(0, -1), path) : undefined;
            if (tokens[tokens.length - 1] === "-" && isArray(parent)) {
              target = [...tokens.slice(0, -1), String(parent.length - 1)]
                .map((t) => "/" + escapePointerToken(t))
                .join("");
            }
            inverses.push([
              { op: "move", from: target, path: from },
              ...overwritten.map(
                (o) =>
                  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- needed: without it `op` widens to string (TS2322)
                  ({
                    op: "add",
                    path: target,
                    value: (o as { value: JsonValue }).value,
                  }) as JsonPatchOperation,
              ),
            ]);
            continue;
          }
          break;
        }
        case "test":
          inverse = [{ op: "test", path, value: op.value as JsonValue }];
          break;
      }
    }
    doc = applyOperation(doc, operation, i);
    inverses.push(inverse);
  }

  const reversed: JsonPatchOperation[] = [];
  for (let i = inverses.length - 1; i >= 0; i--) {
    reversed.push(...inverses[i]!);
  }
  return reversed;
}
