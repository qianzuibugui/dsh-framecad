/**
 * dsh-framecad —— 统一回执信封（自带实现，与 dsh-freecad-plugin 零耦合）。
 * 每个工具每条返回路径显式声明 ok/code；code 必须在 CODES 里且语义与助手一致。
 */
import { rpcFailCode } from './rpc.js';

export const CODES = Object.freeze({
    OK: { ok: true, summary: '调用成功' },
    FRAME_PASS: { ok: true, summary: '框架生成 PASS：装配已建、STEP/FCStd 已导出并回读校验、孔位节距对齐、BOM 已写' },
    INVALID_ARGS: { ok: false, summary: '参数缺失或非法：必填没给 / 数值非有限或非正 / 枚举不认识 / 层数越界' },
    RPC_UNREACHABLE: { ok: false, summary: 'addon RPC 不可达：FreeCAD 没开、addon 没起或端口不对' },
    RPC_TIMEOUT: { ok: false, summary: 'GUI 线程任务超时（宿主兜底杀进程）' },
    RPC_FAILED: { ok: false, summary: 'RPC 调用返回错误（addon 侧失败或 Python 启不来）' },
    FRAME_FAILED: { ok: false, summary: '框架生成失败（脚本执行 / 几何校验 / 导出失败）' },
    FRAME_VERIFY_FAILED: { ok: false, summary: '框架回读校验失败（重开后实体数 / 包围盒与源不一致）' },
    BOM_PASS: { ok: true, summary: '切割清单 CSV 已写（纯 JS 本地计算，不需 FreeCAD 在线）' },
    BOM_FAILED: { ok: false, summary: '切割清单生成失败（参数校验 / CSV 落盘）' },
    DRAWING_PASS: { ok: true, summary: '2D 展开图 SVG 已写（纯 JS 本地计算，不需 FreeCAD / TechDraw）' },
    TOOL_INTERNAL_ERROR: { ok: false, summary: '工具内部错误（未声明 code 的异常兜底）' },
});

export function rpcReceiptCode(kind) {
    return rpcFailCode(kind);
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

/** 从 execute_code 的 message 文本里取标记行 JSON（FRAMECAD_JSON / FRAMECAD_ERR）。 */
export function parseExecMarker(fullText, jsonMarker, errMarker) {
    const text = String(fullText ?? '');
    const j = jsonMarker ? text.indexOf(jsonMarker) : -1;
    if (j >= 0) {
        try {
            return { state: 'json', value: JSON.parse(text.slice(j + jsonMarker.length).split('\n')[0]) };
        } catch (e) {
            return { state: 'parse_failed', message: e instanceof Error ? e.message : String(e) };
        }
    }
    const em = errMarker ? text.indexOf(errMarker) : -1;
    if (em >= 0) {
        const raw = text.slice(em + errMarker.length).split('\n')[0];
        try {
            const obj = JSON.parse(raw);
            if (obj && typeof obj === 'object' && typeof obj.message === 'string')
                return { state: 'err', message: obj.message };
        } catch { /* 旧文本载荷 */ }
        return { state: 'err', message: raw };
    }
    return { state: 'none' };
}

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
