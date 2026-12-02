import type { JsonKernel, JsonPlugin, StreamApi, StreamParseOptions } from '../../types';
import { JsonParseError } from '../../errors';
import { stringifyJson } from '../core/stringify.plugin';

function parseChunk(
  text: string,
  options: StreamParseOptions,
  where: string
): { ok: boolean; value?: unknown } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (e) {
    if (options.skipInvalid) return { ok: false };
    throw new JsonParseError(`Invalid JSON ${where}: ${(e as Error).message}`, {
      input: text.slice(0, 100),
    });
  }
}

/**
 * Yields every top-level object/array found in the stream (concatenated or
 * whitespace/comma separated). Values may span any number of chunks.
 */
async function* parseStream(
  readable: ReadableStream<Uint8Array> | NodeJS.ReadableStream,
  options: StreamParseOptions = {}
): AsyncIterable<unknown> {
  const decoder = new TextDecoder();
  let buffer = '';
  // Scanner state persists across chunks; `scanned` is how far `buffer` has
  // been examined so characters are never counted twice.
  let scanned = 0;
  let depth = 0;
  let inString = false;
  let escape = false;
  let startIndex = 0;
  let valueIndex = 0;

  const reader = 'getReader' in readable ? readable.getReader() : createNodeReader(readable);

  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });

      for (let i = scanned; i < buffer.length; i++) {
        const char = buffer[i];

        if (inString) {
          if (escape) {
            escape = false;
          } else if (char === '\\') {
            escape = true;
          } else if (char === '"') {
            inString = false;
          }
          continue;
        }

        if (char === '"') {
          inString = true;
          continue;
        }

        if (char === '{' || char === '[') {
          if (depth === 0) {
            startIndex = i;
          }
          depth++;
        } else if ((char === '}' || char === ']') && depth > 0) {
          depth--;
          if (depth === 0) {
            const parsed = parseChunk(
              buffer.slice(startIndex, i + 1),
              options,
              `at value #${valueIndex}`
            );
            valueIndex++;
            if (parsed.ok) yield parsed.value;
          }
        }
      }

      if (depth === 0) {
        // Everything outside a value has been examined; drop it.
        buffer = '';
        scanned = 0;
      } else {
        // Keep only the value currently being read.
        buffer = buffer.slice(startIndex);
        startIndex = 0;
        scanned = buffer.length;
      }

      if (done) break;
    }

    if (depth !== 0 && !options.skipInvalid) {
      throw new JsonParseError(`Unexpected end of stream inside value #${valueIndex}`, {
        input: buffer.slice(0, 100),
      });
    }
  } finally {
    if ('releaseLock' in reader) {
      reader.releaseLock();
    }
  }
}

async function stringifyToStream(
  data: unknown,
  writable: WritableStream<Uint8Array> | NodeJS.WritableStream
): Promise<void> {
  const encoder = new TextEncoder();
  // Same semantics as json.stringify (CircularReferenceError, BigInt, top-level undefined → null)
  const json = stringifyJson(data, { indent: 2 });

  if ('getWriter' in writable) {
    const writer = writable.getWriter();
    try {
      await writer.write(encoder.encode(json));
    } finally {
      await writer.close();
    }
  } else {
    return new Promise((resolve, reject) => {
      writable.write(json, 'utf8', (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }
}

async function* parseJsonlStream(
  readable: ReadableStream<Uint8Array> | NodeJS.ReadableStream,
  options: StreamParseOptions = {}
): AsyncIterable<unknown> {
  const decoder = new TextDecoder();
  let buffer = '';
  let lineNumber = 0;

  const reader = 'getReader' in readable ? readable.getReader() : createNodeReader(readable);

  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });

      const lines = buffer.split('\n');
      buffer = done ? '' : (lines.pop() ?? '');

      for (const line of lines) {
        lineNumber++;
        const trimmed = line.trim();
        if (trimmed) {
          const parsed = parseChunk(trimmed, options, `on line ${lineNumber}`);
          if (parsed.ok) yield parsed.value;
        }
      }

      if (done) break;
    }
  } finally {
    if ('releaseLock' in reader) {
      reader.releaseLock();
    }
  }
}

async function stringifyJsonlToStream(
  data: unknown[],
  writable: WritableStream<Uint8Array> | NodeJS.WritableStream
): Promise<void> {
  const encoder = new TextEncoder();

  if ('getWriter' in writable) {
    const writer = writable.getWriter();
    try {
      for (const item of data) {
        await writer.write(encoder.encode(stringifyJson(item) + '\n'));
      }
    } finally {
      await writer.close();
    }
  } else {
    return new Promise((resolve, reject) => {
      const write = (chunk: string) => {
        return new Promise<void>((res, rej) => {
          writable.write(chunk, 'utf8', (err) => {
            if (err) rej(err);
            else res();
          });
        });
      };

      (async () => {
        for (const item of data) {
          await write(stringifyJson(item) + '\n');
        }
        resolve();
      })().catch(reject);
    });
  }
}

function createNodeReader(readable: NodeJS.ReadableStream) {
  const chunks: Uint8Array[] = [];
  let pending: {
    resolve: (value: { done: boolean; value: Uint8Array }) => void;
    reject: (error: unknown) => void;
  } | null = null;
  let done = false;
  let failure: { error: unknown } | null = null;

  const onData = (chunk: Buffer | string) => {
    const uint8 =
      typeof chunk === 'string' ? new TextEncoder().encode(chunk) : new Uint8Array(chunk);
    if (pending) {
      pending.resolve({ done: false, value: uint8 });
      pending = null;
    } else {
      chunks.push(uint8);
    }
  };
  const onEnd = () => {
    done = true;
    if (pending) {
      pending.resolve({ done: true, value: new Uint8Array() });
      pending = null;
    }
  };
  const onError = (error: unknown) => {
    // Surface stream errors to the consumer instead of ending silently.
    failure = { error };
    if (pending) {
      pending.reject(error);
      pending = null;
    }
  };

  readable.on('data', onData);
  readable.on('end', onEnd);
  readable.on('error', onError);

  return {
    async read(): Promise<{ done: boolean; value: Uint8Array }> {
      if (chunks.length > 0) {
        return { done: false, value: chunks.shift()! };
      }
      if (failure) {
        throw failure.error;
      }
      if (done) {
        return { done: true, value: new Uint8Array() };
      }
      return new Promise((resolve, reject) => {
        pending = { resolve, reject };
      });
    },
    releaseLock() {
      readable.removeListener('data', onData);
      readable.removeListener('end', onEnd);
      readable.removeListener('error', onError);
    },
  };
}

export function createStreamPlugin(): JsonPlugin {
  return {
    name: 'stream',
    version: '1.0.0',

    install(kernel: JsonKernel) {
      const streamApi: StreamApi = {
        parse: parseStream,
        stringify: stringifyToStream,
        parseLines: parseJsonlStream,
        stringifyLines: stringifyJsonlToStream,
      };

      kernel.register('stream', streamApi as unknown as Function, 'stream');
    },
  };
}

export const streamPlugin = createStreamPlugin();
