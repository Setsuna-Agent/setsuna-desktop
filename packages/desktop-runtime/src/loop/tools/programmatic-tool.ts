import { runtimeText, type RuntimeInterfaceLanguage, type RuntimeToolDefinition } from '@setsuna-desktop/contracts';
import { TOOL_PROGRAM_VALUE_BYTES, type ToolProgramRuntime } from '../../ports/tool-program-runtime.js';
import { ToolCallScheduler } from './tool-call-scheduler.js';
import { abortable } from '../core/runtime-turn-errors.js';

export const RUN_CODE_TOOL_NAME = 'run_code';

export function runCodeDefinition(language?: RuntimeInterfaceLanguage, canvas = false, writable = false): RuntimeToolDefinition {
  const text = runtimeText(language);
  return {
    name: RUN_CODE_TOOL_NAME,
    description: text(
      'Run isolated JavaScript to compose tools and filter large intermediate results. Use await tools.NAME(args); returns {content, tool_call_id, result_id?}; for JSON use result.data. read_file.text preserves raw ranges. Commands return data {status,sessionId,exitCode,signal,terminationReason,stdout,stderr,truncated,noMatches} even for nonzero exits; check exitCode. Tool errors throw. Check error.data for conflicts or rate limits. Only text(...), print(...) or console.log(...) enters model context. ALL_TOOLS lists allowed names/descriptions. store(key, value) and load(key) explicitly retain JSON across this thread’s calls (2 MiB/value, 4 MiB/thread, 128 keys); values are volatile and idle threads may be evicted. Ordinary variables never persist. Use search_tools first for unknown schemas. Native tool calls remain available. No Node, filesystem, network or imports. Up to 64 calls, 6 concurrent safe reads, 120 seconds, 64 KiB printed output. Writes and approvals use normal policy; a failed program may have effects, so inspect before retrying. Await all calls. Example: const r = await tools.read_file({file_path:"README.md"}); print(r.content.slice(0,1000));',
      '执行隔离 JavaScript，组合工具并筛选大型中间结果。使用 await tools.工具名(参数)，返回 {content, tool_call_id, result_id?}，JSON 可直接读 result.data，read_file 的 result.text 保留原始片段。命令返回 data {status,sessionId,exitCode,signal,terminationReason,stdout,stderr,truncated,noMatches}，非零退出需检查 exitCode，工具异常可从 error.data 读取冲突或限流信息；仅 text(...)、print(...) 或 console.log(...) 的内容进入模型上下文。ALL_TOOLS 列出允许工具的名称与描述。通过 store(key, value)/load(key) 显式跨调用保留本线程 JSON 数据（单值 2 MiB、线程 4 MiB、128 个键）；数据不跨重启，闲置线程可能淘汰。普通变量不保留。未知工具先用 search_tools 获取结构，也可继续直接调用工具。没有 Node、文件系统、网络或 import。最多 64 次调用、6 个安全读取并发、120 秒、64 KiB 输出。写入与审批遵循原有策略；程序失败可能已有副作用，重试前检查。必须 await 所有调用。示例：const r = await tools.read_file({file_path:"README.md"}); print(r.content.slice(0,1000));',
    ) + text(
      ' UTF-8 TextEncoder/TextDecoder and atob/btoa are available. For ZIPs use const zip=createZip(); zip.add(path,textOrBytes); zip.toBytes().',
      ' 支持 UTF-8 TextEncoder/TextDecoder、atob/btoa。创建 ZIP 用 const zip=createZip(); zip.add(path,textOrBytes); zip.toBytes()。',
    ) + (writable ? text(
      ' await files.writeText(path,text) uses write_file. await files.writeBytes(name,bytes) and await zip.save(name) create new workspace-root files only (8 MiB, 512 ZIP entries).',
      ' await files.writeText(path,text) 走 write_file。await files.writeBytes(name,bytes) 和 await zip.save(name) 仅可在工作区根目录新建文件（8 MiB，ZIP 最多 512 项）。',
    ) : '') + (canvas ? text(
      ' Use design.row({gap:8,paddingX:16,paddingY:4,children:[design.icon("star",{size:18}),design.text("Title",{size:16,weight:600,color:"#111111",lineHeightPx:24})]}) to build plain design_edit fields. Also frame, column, rect, image(assetPath,options), divider. Use const c=createCanvas(w,h), ctx=c.getContext("2d") for paths, gradients, text or ImageData. const assetPath=await c.toImageAsset("art.png") imports a PNG via design_asset. Pass assetPath to design_edit or print it.',
      ' 用 design.row({gap:8,paddingX:16,paddingY:4,children:[design.icon("star",{size:18}),design.text("标题",{size:16,weight:600,lineHeightPx:24})]}) 生成 design_edit 的 fields。另有 frame、column、rect、image(assetPath,options)、divider。用 const c=createCanvas(w,h), ctx=c.getContext("2d") 绘制路径、渐变、文字或操作 ImageData。const assetPath=await c.toImageAsset("art.png") 通过 design_asset 导入 PNG。将 assetPath 传给 design_edit 或用 text 输出。',
    ) : ''),
    inputSchema: { type: 'object', properties: { code: { type: 'string', maxLength: 32_768 } }, required: ['code'], additionalProperties: false },
  };
}

export async function runToolProgram(input: {
  arguments: unknown;
  runtime: ToolProgramRuntime;
  toolNames: string[];
  sessionId?: string;
  toolCatalog?: Array<{ name: string; description: string }>;
  signal: AbortSignal;
  canRunInParallel(name: string, args: unknown): Promise<boolean>;
  callTool(name: string, args: unknown, signal: AbortSignal, observationStep: number, binary?: Uint8Array): Promise<{ content: string; tool_call_id: string; result_id?: string; data?: unknown; error?: unknown }>;
}): Promise<string> {
  const code = input.arguments && typeof input.arguments === 'object' ? (input.arguments as Record<string, unknown>).code : undefined;
  if (typeof code !== 'string' || !code.trim() || Buffer.byteLength(code) > 32_768) throw new Error('run_code requires code within 32 KiB.');
  const controller = new AbortController();
  const signal = AbortSignal.any([input.signal, controller.signal]);
  const scheduler = new ToolCallScheduler(6, signal);
  const activeCalls = new Set<AbortController>();
  // Classification can await policy. Serialize admission so an exclusive call remains
  // a barrier even when a later read has a faster policy lookup.
  let admission = Promise.resolve();
  try {
    return await input.runtime.execute({ code, toolNames: input.toolNames, sessionId: input.sessionId, toolCatalog: input.toolCatalog, signal,
      callTool: (name, args, submittedStep, binary) => new Promise((resolve, reject) => {
        // Preserve the worker's submission step through policy and execution queues.
        // A result completed here may not yet have been delivered to the program.
        admission = admission.then(async () => {
          signal.throwIfAborted();
          const parallel = await abortable(input.canRunInParallel(name, args), signal);
          void scheduler.run(parallel, async () => {
            // Program teardown cancels unfinished calls. A returned shell session still belongs to the turn.
            const call = new AbortController();
            activeCalls.add(call);
            try {
              const result = await input.callTool(name, args, AbortSignal.any([input.signal, call.signal]), submittedStep, binary);
              if (Buffer.byteLength(JSON.stringify(result)) > TOOL_PROGRAM_VALUE_BYTES) {
                if (!result.data || typeof result.data !== 'object') throw new Error('Result too large; request a smaller range.');
                const data = { ...result.data } as Record<string, unknown>;
                // Drop the larger stream first. A short diagnostic is often the only clue to a failed command.
                const streams = ['stdout', 'stderr'].map(key => ({
                  key, bytes: typeof data[key] === 'string' ? Buffer.byteLength(data[key]) : 0,
                })).sort((a, b) => b.bytes - a.bytes);
                for (const { key, bytes } of streams) {
                  if (!bytes) continue;
                  data[key] = '';
                  data.omittedBytes = Number(data.omittedBytes ?? 0) + bytes;
                  data.truncated = true;
                  const reduced = { ...result, data };
                  if (Buffer.byteLength(JSON.stringify(reduced)) <= TOOL_PROGRAM_VALUE_BYTES) return reduced;
                }
                throw new Error('Result too large; request a smaller range.');
              }
              return result;
            } finally { activeCalls.delete(call); }
          }).then(resolve, reject);
        }).catch(reject);
      }),
    });
  } finally {
    controller.abort(new Error('Tool program ended.'));
    for (const call of activeCalls) call.abort(signal.reason);
    await admission;
    await scheduler.close();
  }
}
