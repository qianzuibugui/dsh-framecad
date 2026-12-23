/**
 * dsh-framecad —— host 侧入口（独立 bundle，GUI-only 通道）。
 *
 * 全部 fr_* 工具（名单以 lib/tool-specs.js 的 TOOL_ORDER 为准）。
 * 与 dsh-freecad-plugin 的关系：完全独立——不 import 其任何代码，
 * 自带精简 RPC 客户端直连 FreeCADMCP addon（一次 spawn 一次调用，无 daemon）。
 * 生成的 .FCStd / STEP 可用 dsh-freecad-plugin 的 GUI 工具打开精调。
 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import { createToolSpecs, VERSION } from './lib/tool-specs.js';
import { Config } from './lib/config.js';
import { registerBundledSkill } from './lib/skill.js';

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
    // 随包 skill 自动注册（可选能力；失败只告警，不影响工具面）。
    // 宿主 skills 注册表只认 registerProvider 挂上来的 provider，盘上 SKILL.md 不会自动进目录。
    registerBundledSkill(ctx);
}

export const __internals = { VERSION };
