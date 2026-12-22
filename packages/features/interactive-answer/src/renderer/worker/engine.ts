import { generate } from '@babel/generator';
import variant from '@jitl/quickjs-singlefile-browser-release-sync';
import { DefaultIntrinsics, newQuickJSWASMModuleFromVariant, type QuickJSRuntime } from 'quickjs-emscripten-core';
import { byteLength } from '../../contracts/format.js';
import { compileAnswer } from '../jsx/compiler.js';
import { callbacks, validateFrame, type Frame, type Reply, type Run } from '../jsx/protocol.js';

// The only input to the guest is JSON. In particular there is no native callback, console,
// module loader, clock, network, tool dispatcher or reference to the renderer in this VM.
const bootstrap = `(program => {
  "use strict";
  const parse = JSON.parse, encode = value => JSON.stringify(value, (key, v) => {
    if (typeof v === "number" && !Number.isFinite(v) || typeof v === "function" ||
        typeof v === "undefined" || typeof v === "symbol") throw Error("data");
    return v;
  });
  const own = Object.hasOwn;
  Object.defineProperty(Function.prototype, "constructor", { value: undefined, configurable: false });
  for (const name of ["eval", "Function", "Date", "Promise", "Proxy", "WebAssembly"]) delete globalThis[name];
  Math.random = undefined;
  let values, handlers, changing = false;
  return raw => {
    const input = parse(raw);
    if (input.event) {
      changing = true;
      handlers[input.event.handler](input.event.value);
      changing = false;
      input.state = parse(encode(values));
    }
    handlers = [];
    values = Object.create(null);
    const setters = new Map(), bindings = Object.create(null), views = [];
    let fps = 0;
    function state(key, initial) {
      const value = own(input.state,key) ? input.state[key] : initial;
      values[key] = value;
      const set = next => {
        if (!changing) throw Error("render");
        values[key] = typeof next === "function" ? next(values[key]) : next;
      };
      setters.set(set,key);
      return [value,set];
    }
    function h(tag, props, site, ...children) {
      // Rebuild chart callback arguments from guest data. No event object or
      // host record crosses the boundary, even for a multi-dataset scatter.
      if (own(props, "data") && own(props, "onClick") && props.onClick !== undefined) {
        const click = props.onClick;
        if (typeof click !== "function" || props.onSelect !== undefined) throw Error("callback");
        delete props.onClick;
        props.onSelect = tag !== "ScatterChart" ? i => click(props.data[i], i) : index => {
          for (let i = 0; i < props.data.length; i++) {
            const group = props.data[i];
            if (index < group.data.length) return click(group.data[index], group.name, i, index);
            index -= group.data.length;
          }
        };
      }
      let interactive = false;
      for (const k of Object.keys(props)) {
        // JSX treats an undefined optional prop as absent. Required props
        // are still checked on the resulting frame.
        if (props[k] === undefined) { delete props[k]; continue; }
        const callback = ${JSON.stringify(callbacks)}.includes(k);
        if (callback !== (typeof props[k] === "function")) throw Error("callback");
        if (!callback) continue;
        interactive = true;
        if (setters.has(props[k])) bindings[handlers.length] = setters.get(props[k]);
        props[k] = handlers.push(props[k]) - 1;
      }
      return {tag,props,...(interactive ? {site} : {}),children:children.flat(24).filter(c => c != null && typeof c !== "boolean")};
    }
    program(state, (key,node) => { views.push({key,node}); }, k => {
      if (!own(input.resources,k)) throw Error("resource");
      return input.resources[k];
    }, rate => { fps = rate; return input.seconds; }, h);
    return encode({views,bindings,state:values,fps});
  };
})`;

function createGuest(runtime: QuickJSRuntime, code: string, refs: string[]) {
  let deadline = performance.now() + 100;
  runtime.setInterruptHandler(() => performance.now() >= deadline);
  const vm = runtime.newContext({ intrinsics: { ...DefaultIntrinsics, Date: false, Proxy: false,
    Promise: false, RegExp: false, TypedArrays: false } });
  const close = () => vm.dispose();
  const factory = vm.evalCode(`${bootstrap}((state,view,resource,clock,__h)=>{${code}\n})`,
    'answer.js', { type: 'global', strict: true });
  if (factory.error) {
    factory.error.dispose();
    close();
    throw Error('init');
  }
  const fn = factory.value;
  return {
    dispose() { fn.dispose(); close(); },
    render({ state, seconds, resources: available, event, tick }: Run) {
      // Only resource() reads enter the VM. A host control can name a turn resource directly.
      const resources = Object.fromEntries(refs.map(ref => [ref, available[ref]]));
      const json = JSON.stringify({ state, seconds, resources, event });
      if (byteLength(json) > 175000) throw Error('input');
      deadline = performance.now() + (event ? 40 : tick ? 12 : 100);
      runtime.setInterruptHandler(() => performance.now() >= deadline);
      const input = vm.newString(json);
      try {
        const result = vm.callFunction(fn, vm.undefined, input);
        if (result.error) {
          result.error.dispose();
          throw Error(performance.now() >= deadline ? 'budget' : 'execution');
        }
        try {
          if (vm.typeof(result.value) !== 'string') throw Error('output');
          const output = vm.getString(result.value);
          if (byteLength(output) > 262144 || performance.now() >= deadline) throw Error('budget');
          return validateFrame(JSON.parse(output) as Frame, available);
        } finally { result.value.dispose(); }
      } finally { input.dispose(); }
    },
  };
}

export async function createEngine() {
  const engine = await newQuickJSWASMModuleFromVariant(variant);
  // Keep the last committed callbacks usable while checking an appended program.
  // Both contexts share one runtime and therefore one heap budget.
  const runtime = engine.newRuntime();
  runtime.setMemoryLimit(16 * 1024 * 1024);
  runtime.setMaxStackSize(512 * 1024);
  let guest: ReturnType<typeof createGuest> | undefined;
  let committed = '';
  let attempted = 0;
  function reset() { guest?.dispose(); guest = undefined; committed = ''; attempted = 0; }
  return {
    dispose() { reset(); runtime.dispose(); },
    run(input: Run): Reply {
      try {
        if (byteLength(JSON.stringify(input.resources)) > 131072) throw Error('resources');
        if (input.event || input.tick) {
          if (!guest || !input.source.startsWith(committed)) throw Error('stale');
        } else if (!guest || input.source !== committed) {
          const next = compileAnswer(input.source, input.final, committed.length, attempted);
          attempted = input.source.lastIndexOf('\n') + 1;
          if (!next) return { type: 'pending' };
          if (next.refs.some(ref => !Object.hasOwn(input.resources, ref))) {
            if (!input.final) return { type: 'pending' };
            throw Error('missing resource');
          }
          const code = generate(next.file, { comments: false, compact: true }).code;
          const candidate = createGuest(runtime, code, next.refs);
          try {
            const frame = candidate.render(input);
            guest?.dispose();
            guest = candidate;
            committed = next.source;
            return { type: 'frame', frame, committed };
          } catch (error) {
            candidate.dispose();
            if (!input.final && error instanceof Error && error.message === 'execution') return { type: 'pending' };
            throw error;
          }
        }
        return { type: 'frame', frame: guest.render(input), committed };
      } catch {
        reset();
        return { type: 'failed' };
      }
    },
  };
}
