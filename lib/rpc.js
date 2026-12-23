/**
 * dsh-framecad —— GUI 通道（自带实现，与 dsh-freecad-plugin 零耦合）。
 *
 * Node → 随包 Python 片段（xmlrpc.client stdlib，经 stdin 收 JSON 负载）
 * → FreeCADMCP addon（默认 127.0.0.1:9875）。
 *
 * 只做一次性调用（无持久 daemon）：架子生成是一次性批量活，不需要热通道；
 * 一次只跑一个插件时无 daemon 抢占问题。两条纪律沿用：
 *   - 不抛异常：所有失败折成 {ok:false, kind, error}（kind → envelope RPC_*）。
 *   - stdout 用 StringDecoder 增量解码（多字节 UTF-8 跨 chunk 不炸）。
 * Python 探测顺序：config.python → FC_PYTHON → 常见安装路径 → PATH 的 python。
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';

function pythonCandidates() {
    const list = [];
    if (process.env.FC_PYTHON) list.push(process.env.FC_PYTHON);
    const local = process.env.LOCALAPPDATA;
    if (local) {
        for (const v of ['Python314', 'Python313', 'Python312', 'Python311', 'Python310'])
            list.push(path.join(local, 'Programs', 'Python', v, 'python.exe'));
    }
    const programFiles = process.env['ProgramFiles'] || 'C:\\Program Files';
    for (const v of ['Python313', 'Python312', 'Python311', 'Python310'])
        list.push(path.join(programFiles, v, 'python.exe'));
    list.push('C:\\Python313\\python.exe', 'C:\\Python312\\python.exe', 'C:\\Python311\\python.exe');
    return list;
}

let pythonFound = null;

/** 找到第一个存在的 Python；都找不到时返回 'python'（交给 PATH，失败由 error 事件给出）。 */
export function findPython() {
    if (pythonFound) return pythonFound;
    for (const p of pythonCandidates()) {
        try { if (p && existsSync(p)) { pythonFound = p; return p; } } catch { /* 下一个 */ }
    }
    return 'python';
}

export function __resetPythonCache() { pythonFound = null; }

/** 随包 Python 片段：从 stdin 读 {method, args, host, port, timeout_ms}，调 XML-RPC 后打印一行 JSON。 */
export const RPC_SNIPPET = [
    'import sys, json, xmlrpc.client',
    'payload = json.load(sys.stdin)',
    'srv = xmlrpc.client.ServerProxy("http://" + payload["host"] + ":" + str(payload["port"]))',
    'try:',
    '    r = getattr(srv, payload["method"])(*payload["args"])',
    '    print(json.dumps({"ok": True, "result": r}, ensure_ascii=True, default=str))',
    'except Exception as e:',
    '    print(json.dumps({"ok": False, "error": str(e)}, ensure_ascii=True))',
].join('\n');

function msg(e) { return e instanceof Error ? e.message : String(e); }

export function rpcFailCode(kind) {
    switch (String(kind ?? '')) {
        case 'unreachable': return 'RPC_UNREACHABLE';
        case 'timeout': return 'RPC_TIMEOUT';
        case 'internal':
        default: return 'RPC_FAILED';
    }
}

/**
 * 一次性 XML-RPC 调用。opts: {host?, port?, python?, timeoutMs?}
 * 返回 {ok:true, result} | {ok:false, kind, error}，不抛异常。
 * kind: 'unreachable'（连接失败 / RPC Fault）/ 'timeout'（宿主兜底杀进程）/ 'internal'（spawn 失败）。
 */
export function rpcCall(method, args, opts = {}) {
    const timeoutMs = Math.max(1000, Number(opts.timeoutMs) || 30000);
    const python = opts.python || findPython();
    const payload = JSON.stringify({
        method, args, host: String(opts.host || '127.0.0.1'), port: Number(opts.port || 9875),
    });
    return new Promise((resolve) => {
        let child;
        try {
            child = spawn(python, ['-c', RPC_SNIPPET], {
                env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
                stdio: ['pipe', 'pipe', 'pipe'],
                windowsHide: true,
            });
        } catch (e) {
            resolve({ ok: false, kind: 'internal', error: 'spawn 失败: ' + msg(e) });
            return;
        }
        const decoder = new StringDecoder('utf8');
        const chunks = [];
        let bytes = 0;
        let settled = false;
        const done = (r) => { if (!settled) { settled = true; clearTimeout(killer); resolve(r); } };
        const killer = setTimeout(() => {
            try { child.kill(); } catch { /* 已退出 */ }
            done({ ok: false, kind: 'timeout', error: 'RPC 调用超时（' + timeoutMs + 'ms），已终止' });
        }, timeoutMs + 8000);
        child.stdout.on('data', (d) => {
            bytes += d.length;
            if (bytes > 8 * 1024 * 1024) return; // 上限：丢弃超量输出
            chunks.push(decoder.write(d));
        });
        child.on('error', (e) => done({ ok: false, kind: 'internal', error: '无法启动 Python（' + python + '）: ' + msg(e) }));
        child.on('close', () => {
            const text = chunks.join('') + decoder.end();
            const lines = text.split('\n').map((s) => s.trim()).filter(Boolean);
            const last = lines.length ? lines[lines.length - 1] : '';
            try {
                const parsed = JSON.parse(last);
                if (parsed && parsed.ok === true) return done({ ok: true, result: parsed.result });
                return done({ ok: false, kind: 'unreachable', error: String(parsed && parsed.error ? parsed.error : 'RPC 调用失败（无错误文本）') });
            } catch {
                return done({ ok: false, kind: 'unreachable', error: 'RPC 响应解析失败（FreeCAD/addon 未就绪？）: ' + String(last).slice(0, 200) });
            }
        });
        try { child.stdin.end(payload); } catch { /* close 事件兜底 */ }
    });
}
