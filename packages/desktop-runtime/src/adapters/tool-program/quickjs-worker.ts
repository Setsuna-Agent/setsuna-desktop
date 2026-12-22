import { parentPort } from 'node:worker_threads';
import variant from '@jitl/quickjs-singlefile-cjs-release-sync';
import { newQuickJSWASMModuleFromVariant, type QuickJSDeferredPromise } from 'quickjs-emscripten-core';
import { TOOL_PROGRAM_MAX_CALLS, TOOL_PROGRAM_OUTPUT_BYTES, TOOL_PROGRAM_TIMEOUT_MS } from '../../ports/tool-program-runtime.js';
import { designBuilders } from './program-design.js';
import { installProgramBinary } from './program-binary.js';
import { installProgramCanvas } from './program-canvas.js';
import { ToolProgramState } from './program-state.js';

const port = parentPort;
if (!port) throw new Error('Tool programs require a managed worker.');
const pending = new Map<number, { resolve(value: string): void; reject(error: Error): void }>();
let started = false;
port.on('message', (message: { type: string; code: string; toolNames: string[]; toolCatalog?: Array<{ name: string; description: string }>; state?: [string, string][]; returnValue?: boolean; maxImageBytes?: number; id: number; value: string; error?: string }) => {
  if (message.type === 'result') {
    const call = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) call?.reject(new Error(message.error)); else call?.resolve(message.value);
  } else if (message.type === 'start' && !started) {
    started = true;
    execute(message.code, message.toolNames, message.state, message.toolCatalog, message.returnValue, message.maxImageBytes).then(
      output => port.postMessage({ type: 'done', output }),
      error => port.postMessage({ type: 'error', error: Buffer.from(error instanceof Error ? error.message : String(error))
        .subarray(0, TOOL_PROGRAM_OUTPUT_BYTES).toString() }),
    );
  }
});

function sourcePosition(code: string, wrapperLine: number, column: number) {
  // QuickJS counts LF lines and Unicode code points. A position in the closing wrapper points to EOF.
  const physicalLines = code.split('\n');
  const index = Math.max(0, wrapperLine - 2);
  const prefix = index >= physicalLines.length ? code : [
    ...physicalLines.slice(0, index), [...physicalLines[index]].slice(0, column - 1).join(''),
  ].join('\n');
  const lines = prefix.split(/\r\n|[\r\n\u2028\u2029]/u);
  return { line: lines.length, column: [...lines.at(-1)!].length + 1 };
}

async function execute(code: string, toolNames: string[], snapshot: [string, string][] = [], catalog: Array<{ name: string; description: string }> = [],
  returnValue = false, maxImageBytes = 0): Promise<string> {
  // NodeNext sees the CommonJS namespace; bundled and tsx imports may unwrap it.
  const engine = await newQuickJSWASMModuleFromVariant(variant.default ?? variant);
  const runtime = engine.newRuntime();
  const heapLimit = 64 * 1024 * 1024;
  runtime.setMemoryLimit(heapLimit);
  runtime.setMaxStackSize(1024 * 1024);
  const deadline = Date.now() + TOOL_PROGRAM_TIMEOUT_MS;
  runtime.setInterruptHandler(() => Date.now() > deadline);
  const vm = runtime.newContext();
  const deferred = new Set<QuickJSDeferredPromise>();
  const state = new ToolProgramState(snapshot);
  const lines: string[] = [];
  let bytes = 0;
  let pendingBytes = 0;
  let callCount = 0;
  let observationStep = 0;
  let alive = true;
  let pump = () => {};
  function submit(name: string, serialized: string, binary?: Uint8Array) {
    if (++callCount > TOOL_PROGRAM_MAX_CALLS) throw new Error('Tool program call limit exceeded.');
    if (Buffer.byteLength(serialized) > 256 * 1024) throw new Error('Tool arguments exceed 256 KiB.');
    // Reusing one view in a synchronous batch must not queue hundreds of MiB
    // of copies outside the guest heap while earlier writes wait for approval.
    const size = binary?.byteLength ?? 0;
    if (pendingBytes + size > heapLimit) throw new Error('Await outstanding binary writes before submitting more data.');
    const promise = vm.newPromise();
    pendingBytes += size;
    deferred.add(promise);
    const id = callCount;
    new Promise<string>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      port!.postMessage({ type: 'call', id, name, arguments: serialized, observationStep, binary });
    }).then(value => {
      if (alive) {
        // Host completion may race ahead of messages from this synchronous batch.
        // Only delivery into the VM makes the result available to subsequent code.
        observationStep++;
        const handle = vm.newString(value); promise.resolve(handle); handle.dispose();
      }
    }, error => {
      if (alive) { const handle = vm.newError(String(error)); promise.reject(handle); handle.dispose(); }
    }).finally(() => {
      pendingBytes -= size;
      if (alive) pump();
    });
    return promise.handle;
  }
  const call = vm.newFunction('__call', (name, args) => submit(vm.getString(name), vm.getString(args)));
  const print = vm.newFunction('print', value => {
    const line = vm.getString(value);
    bytes += Buffer.byteLength(line) + 1;
    if (bytes > TOOL_PROGRAM_OUTPUT_BYTES) throw new Error('Program output exceeds 64 KiB; print a smaller selection.');
    lines.push(line);
  });
  vm.setProp(vm.global, '__call', call);
  vm.setProp(vm.global, '__print', print);
  call.dispose(); print.dispose();
  const save = vm.newFunction('__store', (key, value) => {
    const name = vm.getString(key);
    const serialized = vm.getString(value);
    state.set(name, serialized);
  });
  const load = vm.newFunction('__load', key => {
    const value = state.get(vm.getString(key));
    return value === undefined ? vm.undefined : vm.newString(value);
  });
  vm.setProp(vm.global, '__store', save); vm.setProp(vm.global, '__load', load);
  save.dispose(); load.dispose();
  try {
    const bootstrap = `
      const tools = Object.create(null);
      for (const name of ${JSON.stringify(toolNames)}) {
        tools[name] = async (args = {}) => {
          const result = JSON.parse(await __call(name, JSON.stringify(args)));
          if (result.error) throw Object.assign(new Error(result.content), { data: result.error });
          if (name === 'read_file' && result.content?.startsWith('File: ')) {
            Object.defineProperty(result, 'text', { value: result.data?.text ?? result.content.slice(result.content.indexOf('\\n') + 1) });
            // Full JSON files keep the parsed value as .data. Ranges carry line metadata instead.
            if (result.data?.startLine === undefined) delete result.data;
          }
          // Raw fields are available to scripts without doubling printed output.
          if (result.data) Object.defineProperty(result, 'data', { enumerable: false });
          const content = (result.text ?? result.content)?.trimStart();
          if (content && !result.data) {
            try {
              // Keep printing the original envelope from duplicating the payload.
              Object.defineProperty(result, 'data', { value: JSON.parse(content) });
            } catch { /* Text and truncated tool output stay available in content. */ }
          }
          return result;
        };
      }
      Object.freeze(tools);
      const print = (...values) => { if (${!returnValue}) __print(values.map(value => typeof value === 'string' ? value : JSON.stringify(value)).join(' ')); };
      const text = print;
      const console = Object.freeze({ log: print });
      const store = (key, value) => { const encoded = JSON.stringify(value); if (encoded === undefined) throw new Error('store requires JSON-serializable data'); __store(key, encoded); };
      const load = key => { const encoded = __load(key); return encoded === undefined ? undefined : JSON.parse(encoded); };
      const ALL_TOOLS = Object.freeze(${JSON.stringify(catalog)}.map(tool => Object.freeze(tool)));
    `;
    vm.unwrapResult(vm.evalCode(bootstrap)).dispose();
    if (!returnValue) {
      installProgramBinary(vm, toolNames.includes('write_file') ? (file_path, bytes) =>
        submit('write_file', JSON.stringify({ file_path, byte_length: bytes.byteLength }), bytes) : undefined);
    }
    if (!returnValue && toolNames.includes('design_edit')) vm.unwrapResult(vm.evalCode(designBuilders)).dispose();
    if (!returnValue && toolNames.includes('design_asset') && maxImageBytes > 0) {
      installProgramCanvas(vm, maxImageBytes, (name, binary) => submit('design_asset', JSON.stringify({ action: 'image', name }), binary));
    }
    const evaluated = vm.evalCode(`(async () => {\n${code}\n})()`, 'tool-program.js');
    if (evaluated.error) {
      const error = vm.dump(evaluated.error);
      evaluated.error.dispose();
      const position = error?.name === 'SyntaxError' && /at tool-program\.js:(\d+):(\d+)/.exec(error.stack);
      if (position) {
        const { line, column } = sourcePosition(code, Number(position[1]), Number(position[2]));
        throw new Error(`${error.message} (line ${line}, column ${column})`);
      }
      throw new Error(error?.message ?? String(error));
    }
    const result = evaluated.value;
    try {
      return await new Promise<string>((resolve, reject) => {
        let scheduled = false;
        pump = () => {
          if (!alive) return;
          try {
            const jobs = runtime.executePendingJobs(128);
            if (jobs.error) { const error = vm.dump(jobs.error); jobs.error.dispose(); throw new Error(JSON.stringify(error)); }
            const state = vm.getPromiseState(result);
            if (state.type === 'fulfilled') {
              try {
                const output = returnValue ? vm.getString(state.value) : lines.join('\n') || 'Program completed without printed output.';
                if (Buffer.byteLength(output) > TOOL_PROGRAM_OUTPUT_BYTES) throw new Error('Program output exceeds 64 KiB.');
                resolve(output);
              } finally { state.value.dispose(); }
            }
            else if (state.type === 'rejected') {
              const error = vm.dump(state.error); state.error.dispose(); reject(new Error(JSON.stringify(error)));
            } else if (runtime.hasPendingJob() && !scheduled) {
              scheduled = true;
              setImmediate(() => { scheduled = false; pump(); });
            } else if (!runtime.hasPendingJob() && !pending.size) reject(new Error('Program is waiting on a promise with no active tool call.'));
          } catch (error) { reject(error); }
        };
        pump();
      });
    } finally { result.dispose(); }
  } finally {
    alive = false;
    // Flush one bounded snapshot; a store() loop must not flood the host IPC queue.
    // Forced termination may discard this execution's writes, as with other volatile state.
    port!.postMessage({ type: 'state', values: state.snapshot() });
    for (const promise of deferred) promise.dispose();
    vm.dispose(); runtime.dispose();
  }
}
