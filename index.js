/**
 * dsh-framecad —— host 侧入口（独立 bundle，无头通道）。
 *
 * 全部 fr_* 工具（名单以 lib/tool-specs.js 的 TOOL_ORDER 为准）。
 * 与 dsh-freecad-plugin 的关系：完全独立——不 import 其任何代码，
 * 只用 freecadcmd 无头进程（FreeCAD 自带控制台二进制），不需要 FreeCADMCP addon。
 * 生成的 .FCStd / STEP 可用 dsh-freecad-plugin 的 GUI 工具打开精调。
 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import { createToolSpecs, VERSION } from './lib/tool-specs.js';
import { Config } from './lib/config.js';

export const name = 'dsh-framecad';
export const inject = ['tools'];
export { VERSION, Config };

export function apply(ctx, config) {
    for (const { key, spec } of createToolSpecs(ctx, config)) {
        try {
            ctx.effect(() => ctx.tools.register(defineTool(spec)), 'dsh-framecad: ' + key);
        }
        catch (e) {
            console.error('[dsh-framecad] tool registration failed (' + key + '): ' +
                (e instanceof Error ? e.message : String(e)));
        }
    }
}

export const __internals = { VERSION };
