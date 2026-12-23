/**
 * dsh-framecad —— 配置 schema（GUI 通道）。
 *
 * 字段声明为 `.volatile()`：宿主 Settings 表单只暴露 volatile 字段，编辑后原地
 * 更新、不重启插件；运行期由 tool-specs 的 readConfigValue 每次现读 `.get()`。
 * schemastery 包名在 DSH 版本间有带 scope / 不带 scope 两种形态：动态 import
 * 优先，失败退回 createRequire；解析不到时 Config = undefined（插件仍可加载）。
 */
import { createRequire } from 'node:module';

const SM_NAMES = ['@deepseek-ai/schemastery', 'schemastery'];

function pickSchema(mod) {
    const candidate = mod && typeof mod === 'object' && 'default' in mod ? mod.default : mod;
    if (candidate && (typeof candidate === 'function' || typeof candidate === 'object') &&
        typeof candidate.object === 'function')
        return candidate;
    return undefined;
}

let z;
for (const id of SM_NAMES) {
    try {
        const mod = await import(/* webpackIgnore: true */ id);
        z = pickSchema(mod);
        if (z) break;
    } catch { /* 试下一个名字 */ }
}
if (!z) {
    try {
        const req = createRequire(import.meta.url);
        for (const id of SM_NAMES) {
            try {
                z = pickSchema(req(id));
                if (z) break;
            } catch { /* 试下一个名字 */ }
        }
    } catch { /* createRequire 不可用：保持无 schema */ }
}

/** 配置 schema（schemastery 不可用时为 undefined）。 */
export const Config = z
    ? z.object({
        freecadExe: z.string().default('').description('FreeCAD.exe 绝对路径（仅用于 fr_health 提示；留空不探测）').volatile(),
        exportsDir: z.string().default('').description('默认导出目录；留空由工具参数或当前目录决定').volatile(),
        rpcHost: z.string().default('127.0.0.1').description('FreeCADMCP addon 监听地址').volatile(),
        rpcPort: z.natural().min(1).max(65535).default(9875).description('FreeCADMCP addon XML-RPC 端口').volatile(),
        python: z.string().default('').description('运行 RPC 客户端片段的 Python；留空自动探测').volatile(),
    })
    : undefined;

/** 兼容 volatile 引用（.get()）与普通值（测试直接传对象）。 */
export function readConfigValue(value, fallback) {
    let current = value;
    if (current !== null && typeof current === 'object' && typeof current.get === 'function')
        current = current.get();
    return current === undefined || current === null ? fallback : current;
}
