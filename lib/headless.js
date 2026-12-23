/**
 * dsh-framecad —— 无头通道（自带实现，与 dsh-freecad-plugin 零耦合）。
 *
 * Node spawn `freecadcmd.exe`（FreeCAD 自带的控制台二进制）跑一次性脚本，从 stdout
 * 解析结果标记。协议契约（FreeCAD 26.3 实测沉淀，与 freecad 插件的无头通道同源经验）：
 *   - freecadcmd 的 Python stdout 默认 **gbk**，PYTHONIOENCODING 对它无效——harness
 *     必须在脚本内 sys.stdout.reconfigure；结果标记一律 json.dumps(ensure_ascii=True)。
 *   - **未捕获异常 exit code 仍是 0**——失败检测只能靠结果标记，不能靠 exit code。
 *   - 重 stdout 下单次末尾 emit 可能丢标记——走双通道：stdout 标记 + `<script>.result.json`。
 *   - `freecadcmd doc.FCStd script.py`：文件参数先打开文档再跑脚本。
 *
 * 纯函数（candidates / parse / buildScript）零 IO，可单测；headlessRun 不抛异常，
 * 所有失败折成 {ok:false, kind, error}（kind → envelope CODES 的 HEADLESS_*）。
 */
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';

export const HEADLESS_MARKER = 'FC_HL_JSON';

export function headlessFailCode(kind) {
    switch (String(kind ?? '')) {
        case 'channel': return 'HEADLESS_CHANNEL';
        case 'timeout': return 'HEADLESS_TIMEOUT';
        case 'no_result': return 'HEADLESS_NO_RESULT';
        case 'spawn': return 'HEADLESS_SPAWN';
        case 'internal':
        default: return 'HEADLESS_INTERNAL';
    }
}

// 只缓存「找到了」的路径；没找到不缓存，装好 FreeCAD 后下次调用还能探到。
let cmdFound = null;

export function freecadCmdCandidates(cfgCmd, env = process.env) {
    const list = [];
    if (cfgCmd)
        list.push({ p: String(cfgCmd), source: 'config.freecadCmdExe' });
    if (env && env.FC_FREECAD_CMD)
        list.push({ p: String(env.FC_FREECAD_CMD), source: 'FC_FREECAD_CMD' });
    const bases = [];
    if (env && env['ProgramFiles']) bases.push(env['ProgramFiles']);
    if (env && env['ProgramFiles(x86)'] && env['ProgramFiles(x86)'] !== env['ProgramFiles']) bases.push(env['ProgramFiles(x86)']);
    if (env && env.LOCALAPPDATA) bases.push(path.join(env.LOCALAPPDATA, 'Programs'));
    for (const base of bases) {
        let names = [];
        try { names = readdirSync(base); } catch { names = []; }
        for (const name of names)
            if (/^freecad/i.test(name))
                list.push({ p: path.join(base, name, 'bin', 'freecadcmd.exe'), source: '安装目录扫描' });
    }
    return list;
}

export function findFreecadCmd(opts = {}) {
    if (cmdFound) return cmdFound;
    const exists = typeof opts.existsImpl === 'function' ? opts.existsImpl : existsSync;
    for (const c of freecadCmdCandidates(opts.configured, opts.env)) {
        if (exists(c.p)) {
            cmdFound = { path: c.p, source: c.source };
            return cmdFound;
        }
    }
    return null;
}

export function __resetFreecadCmdCache() { cmdFound = null; }

/** 从 stdout 文本里取最后一个 FC_HL_JSON 标记行并解析（无标记 → null）。 */
export function parseHeadlessMarker(text) {
    const lines = String(text ?? '').split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
        if (lines[i].startsWith(HEADLESS_MARKER)) {
            try { return JSON.parse(lines[i].slice(HEADLESS_MARKER.length)); }
            catch { return null; }
        }
    }
    return null;
}

/**
 * 把用户脚本包进 harness：gbk→utf-8 重配置 + 双通道 emit + 异常兜底。
 * emit(obj) 同时 print 标记行并写 `<script>.result.json`。
 */
export function buildScript(userCode) {
    const harness = [
        'import sys as _sys, json as _json, traceback as _tb',
        'try:',
        '    _sys.stdout.reconfigure(encoding="utf-8", errors="replace")',
        'except Exception:',
        '    pass',
        'def fc_hl_emit(obj):',
        '    line = "FC_HL_JSON" + _json.dumps(obj, ensure_ascii=True)',
        '    print(line)',
        '    try:',
        '        import os as _os',
        '        _rp = _os.path.splitext(__file__)[0] + ".result.json"',
        '        with open(_rp, "w", encoding="utf-8") as _f:',
        '            _f.write(_json.dumps(obj, ensure_ascii=True))',
        '    except Exception:',
        '        pass',
        'try:',
    ];
    const body = String(userCode ?? '').split(/\r?\n/).map((l) => '    ' + l).join('\n');
    const tail = [
        'except Exception:',
        '    fc_hl_emit({"ok": False, "error": _tb.format_exc()})',
    ];
    return harness.join('\n') + '\n' + body + '\n' + tail.join('\n') + '\n';
}

/**
 * 跑一次 freecadcmd。opts: {script, doc?, timeoutMs?, env?, spawnImpl?}
 * 返回 {ok, result?, kind?, error?, meta:{ms, path, source, resultFile?}}，不抛异常。
 */
export async function headlessRun(opts = {}) {
    const started = Date.now();
    const found = findFreecadCmd({ configured: opts.configured, env: opts.env });
    if (!found)
        return { ok: false, kind: 'channel', error: 'freecadcmd.exe 未找到：设 config.freecadCmdExe 或环境变量 FC_FREECAD_CMD 指向 FreeCAD bin 目录', meta: { ms: Date.now() - started } };
    const scriptPath = path.join(tmpdir(), 'framecad-' + process.pid + '-' + Date.now() + '.py');
    const resultPath = path.join(tmpdir(), 'framecad-' + process.pid + '-' + Date.now() + '.result.json');
    try { writeFileSync(scriptPath, buildScript(opts.script), 'utf8'); } catch (e) {
        return { ok: false, kind: 'spawn', error: '写临时脚本失败: ' + String(e && e.message ? e.message : e), meta: { ms: Date.now() - started } };
    }
    const args = [];
    if (opts.doc) args.push(String(opts.doc));
    args.push(scriptPath);
    const timeoutMs = Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : 300000;
    return await new Promise((resolve) => {
        let settled = false;
        const done = (v) => { if (!settled) { settled = true; resolve(v); } };
        let child;
        try {
            child = (opts.spawnImpl ?? spawn)(found.path, args, {
                env: { ...process.env, ...(opts.env ?? {}) },
                stdio: ['ignore', 'pipe', 'pipe'],
            });
        } catch (e) {
            cleanup();
            return done({ ok: false, kind: 'spawn', error: 'spawn freecadcmd 失败: ' + String(e && e.message ? e.message : e), meta: { ms: Date.now() - started, path: found.path, source: found.source } });
        }
        const decoder = new StringDecoder('utf8');
        const chunks = [];
        let bytes = 0;
        let truncated = false;
        const onData = (buf) => {
            bytes += buf.length;
            if (bytes > 8 * 1024 * 1024) { truncated = true; return; }
            chunks.push(decoder.write(buf));
        };
        child.stdout.on('data', onData);
        child.stderr.on('data', () => { /* 诊断噪声丢弃，失败只认结果标记 */ });
        const timer = setTimeout(() => {
            try { child.kill('SIGKILL'); } catch { /* ignore */ }
            cleanup();
            done({ ok: false, kind: 'timeout', error: 'freecadcmd 超时（' + timeoutMs + 'ms），已杀进程', meta: { ms: Date.now() - started, path: found.path, source: found.source } });
        }, timeoutMs);
        child.on('error', (e) => {
            clearTimeout(timer); cleanup();
            done({ ok: false, kind: 'spawn', error: 'freecadcmd 启动失败: ' + String(e && e.message ? e.message : e), meta: { ms: Date.now() - started, path: found.path, source: found.source } });
        });
        child.on('close', () => {
            clearTimeout(timer);
            const text = chunks.join('') + decoder.end();
            let parsed = parseHeadlessMarker(text);
            let fromFile = false;
            if (!parsed) {
                try {
                    if (existsSync(resultPath)) {
                        parsed = JSON.parse(readFileSync(resultPath, 'utf8'));
                        fromFile = true;
                    }
                } catch { /* 保持 no_result */ }
            }
            cleanup();
            if (!parsed)
                return done({ ok: false, kind: 'no_result', error: 'freecadcmd 未产出结果标记（exit code 不可信；' + (truncated ? 'stdout 超 8MB 已截断；' : '') + '脚本可能在 emit 前崩溃）', meta: { ms: Date.now() - started, path: found.path, source: found.source } });
            const meta = { ms: Date.now() - started, path: found.path, source: found.source, ...(fromFile ? { resultFile: resultPath, warning: 'stdout 标记丢失，从 result 文件恢复' } : {}) };
            if (parsed && parsed.ok === true) return done({ ok: true, result: parsed, meta });
            return done({ ok: false, kind: 'script', error: String(parsed && parsed.error ? parsed.error : '脚本返回 ok:false'), result: parsed, meta });
        });
        function cleanup() {
            try { if (existsSync(scriptPath)) unlinkSync(scriptPath); } catch { /* ignore */ }
            try { if (existsSync(resultPath)) unlinkSync(resultPath); } catch { /* ignore */ }
        }
    });
}
