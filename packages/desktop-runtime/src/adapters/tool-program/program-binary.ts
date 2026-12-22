import { zipSync } from 'fflate';
import type { QuickJSContext, QuickJSHandle } from 'quickjs-emscripten-core';
import { TOOL_PROGRAM_FILE_BYTES } from '../../ports/tool-program-runtime.js';

const maxEntries = 512;

// Validate the guest's offsets and filenames before passing any views to the ZIP writer.
function archiveBytes(parts: unknown, bytes: Uint8Array) {
  if (!Array.isArray(parts) || parts.length > maxEntries) throw new Error('Invalid ZIP directory.');
  const entries = Object.create(null) as Record<string, Uint8Array>;
  let offset = 0;
  for (const [name, length] of parts) {
    if (typeof name !== 'string' || name.length > 512 || /[\\:]/u.test(name) || name.includes('\0')
      || name.split('/').some(segment => !segment || segment === '..' || segment === '.' || segment === '__proto__')
      || Object.hasOwn(entries, name)) throw new Error('Expected a unique relative ZIP entry name.');
    if (!Number.isSafeInteger(length) || length < 0 || offset + length > bytes.length) throw new Error('Invalid ZIP entry size.');
    entries[name] = bytes.subarray(offset, offset + length);
    offset += length;
  }
  if (offset !== bytes.length) throw new Error('Invalid ZIP content length.');
  const archive = zipSync(entries, { level: 6 });
  if (archive.length > TOOL_PROGRAM_FILE_BYTES) throw new Error('ZIP exceeds 8 MiB.');
  return archive;
}

// Keep buffers inside the disposable worker. The only way out is a normal, policy-checked tool call.
export function installProgramBinary(vm: QuickJSContext, write?: (name: string, bytes: Uint8Array) => QuickJSHandle) {
  const bridge = vm.newFunction('binary', (operation, value, buffer) => {
    const op = vm.getString(operation);
    // The QuickJS string bridge is NUL-terminated. Quote text on both sides so
    // binary strings (notably atob output) survive embedded zero bytes.
    const arg = JSON.parse(vm.getString(value));
    if (op === 'encode') return vm.newArrayBuffer(new TextEncoder().encode(arg).buffer);
    if (op === 'atob') return vm.newString(JSON.stringify(atob(arg)));
    if (op === 'btoa') return vm.newString(btoa(arg));
    return vm.getArrayBuffer(buffer).consume(({ value: bytes }) => {
      if (op === 'decode') return vm.newString(JSON.stringify(new TextDecoder('utf-8', { fatal: arg === 'fatal' }).decode(bytes)));
      if (bytes.byteLength > TOOL_PROGRAM_FILE_BYTES) throw new Error('Binary data exceeds 8 MiB.');
      if (op === 'write' && write) return write(arg, bytes.slice());
      if (op !== 'zip') throw new Error('Unsupported binary operation.');
      return vm.newArrayBuffer(archiveBytes(arg, bytes).buffer);
    });
  });
  try {
    vm.unwrapResult(vm.evalCode(binaryFactory)).consume(factory =>
      vm.unwrapResult(vm.callFunction(factory, vm.undefined, bridge, write ? vm.true : vm.false)).dispose());
  } finally { bridge.dispose(); }
}

const binaryFactory = `((call, writable) => {
  function bytes(data) {
    if (typeof data === 'string') return new Uint8Array(call('encode', JSON.stringify(data)));
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    throw new TypeError('Expected a string, ArrayBuffer or typed array');
  }
  function buffer(data) {
    const view = bytes(data);
    return view.byteLength === view.buffer.byteLength ? view.buffer : view.slice().buffer;
  }
  globalThis.TextEncoder = class TextEncoder {
    get encoding() { return 'utf-8'; }
    encode(text = '') { return bytes(String(text)); }
  };
  globalThis.TextDecoder = class TextDecoder {
    constructor(label = 'utf-8', options = {}) {
      if (!/^utf-?8$/i.test(label)) throw new RangeError('Only UTF-8 is supported.');
      this.encoding = 'utf-8';
      this.fatal = !!options.fatal;
    }
    decode(data = new Uint8Array(), options = {}) {
      if (options.stream) throw new Error('Streaming decode is unavailable.');
      return JSON.parse(call('decode', JSON.stringify(this.fatal ? 'fatal' : ''), buffer(data)));
    }
  };
  globalThis.atob = value => JSON.parse(call('atob', JSON.stringify(String(value))));
  globalThis.btoa = value => call('btoa', JSON.stringify(String(value)));
  if (writable) globalThis.files = Object.freeze({
    writeText: (file_path, content) => tools.write_file({file_path, content: String(content)}),
    writeBytes: async (name, data) => {
      const result = JSON.parse(await call('write', JSON.stringify(String(name)), buffer(data)));
      if (result.error) throw Object.assign(new Error(result.content), { data: result.error });
      // A successful write may have hook context appended or a replacement
      // message. Keep that feedback without misreporting a failed write.
      const [line] = result.content.split('\\n', 1);
      try {
        const receipt = JSON.parse(line);
        if (typeof receipt?.path === 'string' && Number.isSafeInteger(receipt.size)) {
          return line === result.content ? receipt : { ...result, path: receipt.path, size: receipt.size };
        }
      } catch { /* The hook returned text. */ }
      return result;
    },
  });
  globalThis.createZip = () => {
    const entries = new Map();
    let size = 0;
    function toBytes() {
      const joined = new Uint8Array(size);
      const parts = [];
      let offset = 0;
      for (const [path, data] of entries) {
        joined.set(data, offset);
        parts.push([path, data.length]);
        offset += data.length;
      }
      return new Uint8Array(call('zip', JSON.stringify(parts), joined.buffer));
    }
    return {
      add(path, data) {
        if (typeof path !== 'string' || entries.has(path)) throw new Error('Expected a unique ZIP entry name.');
        const view = bytes(data);
        if (entries.size >= ${maxEntries} || size + view.byteLength > ${TOOL_PROGRAM_FILE_BYTES}) throw new Error('ZIP exceeds 512 files or 8 MiB.');
        entries.set(path, view.slice());
        size += view.byteLength;
      },
      toBytes,
      ...(writable ? { save: name => files.writeBytes(name, toBytes()) } : {}),
    };
  };
})`;
