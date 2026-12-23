/**
 * dsh-framecad —— 统一回执信封（自带实现，与 dsh-freecad-plugin 零耦合）。
 * 每个工具每条返回路径显式声明 ok/code；code 必须在 CODES 里且语义与助手一致，
 * 写错直接抛 TypeError（开发期错误）。
 */
import { headlessFailCode } from './headless.js';

export const CODES = Object.freeze({
    OK: { ok: true, summary: '调用成功' },
    FRAME_PASS: { ok: true, summary: '框架生成 PASS：装配已建、STEP/FCStd 已导出并回读校验、孔位节距对齐、BOM 已写' },
    FRAME_OK: { ok: true, summary: '框架已生成（校验通过）' },
    INVALID_ARGS: { ok: false, summary: '参数缺失或非法：必填没给 / 数值非有限或非正 / 枚举不认识 / 层数越界' },
    HEADLESS_CHANNEL: { ok: false, summary: 'freecadcmd 通道不可用：未找到 freecadcmd.exe' },
    HEADLESS_TIMEOUT: { ok: false, summary: 'freecadcmd 执行超时' },
    HEADLESS_NO_RESULT: { ok: false, summary: 'freecadcmd 未产出结果标记（脚本可能在 emit 前崩溃）' },
    HEADLESS_SPAWN: { ok: false, summary: 'spawn freecadcmd 失败' },
    HEADLESS_INTERNAL: { ok: false, summary: '无头通道内部错误' },
    FRAME_FAILED: { ok: false, summary: '框架生成失败（脚本执行 / 几何校验 / 导出失败）' },
    FRAME_VERIFY_FAILED: { ok: false, summary: '框架回读校验失败（重开后实体数 / 包围盒与源不一致）' },
    TOOL_INTERNAL_ERROR: { ok: false, summary: '工具内部错误（未声明 code 的异常兜底）' },
});

export function headlessReceiptCode(kind) {
    // kind 'script'（脚本自报 ok:false）折成 FRAME_FAILED；其余走 HEADLESS_*。
    return kind === 'script' ? 'FRAME_FAILED' : headlessFailCode(kind);
}

function build(okFlag, code, text, extra) {
    const meta = CODES[code];
    if (!meta) throw new TypeError('未知结果码: ' + String(code));
    if (meta.ok !== okFlag) throw new TypeError('结果码 ' + code + ' 的 ok 语义是 ' + String(meta.ok) + '，不能用 ' + (okFlag ? 'ok()' : 'fail()'));
    const ex = extra !== null && typeof extra === 'object' && !Array.isArray(extra) ? extra : {};
    return { ...ex, text: String(text ?? ''), ok: okFlag, code };
}

export function ok(code, text, extra) { return build(true, code, text, extra); }
export function fail(code, text, extra) { return build(false, code, text, extra); }

export function invalidArgs(text) {
    const t = String(text ?? '');
    return { text: t.startsWith('✗') ? t : '✗ ' + t, ok: false, code: 'INVALID_ARGS' };
}

/** 工具出口包装：异常折成 TOOL_INTERNAL_ERROR，成功回执追加 envelope 行（renderOne 用）。 */
export function guardToolExecute(key, fn) {
    return async (...args) => {
        try {
            const r = await fn(...args);
            if (r && typeof r === 'object' && typeof r.code === 'string' && typeof r.ok === 'boolean') return r;
            return fail('TOOL_INTERNAL_ERROR', '✗ ' + key + ' 返回了无 code 的回执', { details: { reason: 'no_envelope' } });
        } catch (e) {
            return fail('TOOL_INTERNAL_ERROR', '✗ ' + key + ' 内部错误: ' + (e instanceof Error ? e.message : String(e)));
        }
    };
}

export const ANY_SCHEMA = { type: 'json' };
export function renderOne(_args, value) {
    const v = value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
    let text = String(v.text ?? '');
    if (typeof v.code === 'string')
        text += '\nenvelope: ok=' + String(v.ok) + ' · code=' + v.code;
    return [{ type: 'text', text }];
}
