/**
 * dsh-framecad —— 工具规格层。
 *
 * 全部 fr_* 工具（无头通道，零耦合于 dsh-freecad-plugin）：
 *   fr_health：freecadcmd 探测（found / unavailable + fix）
 *   fr_frame：W/H/D + 层数 + 截面 → 框架装配（.FCStd + STEP）+ BOM + 验收
 * createToolSpecs(ctx, config) → specs（按 TOOL_ORDER 排序）；tests/host.mjs 无宿主验证工具面。
 */
import { readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { findFreecadCmd, headlessRun, headlessFailCode, __resetFreecadCmdCache } from './headless.js';
import { ok, fail, invalidArgs, guardToolExecute, renderOne, ANY_SCHEMA, headlessReceiptCode } from './envelope.js';
import { validateFrameArgs, computeLayout, computeBom, buildFrameScript } from './frame.js';
import { profileDef } from './profiles.js';

export const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const NL = String.fromCharCode(10);

export const TOOL_ORDER = Object.freeze(['fr-health', 'fr-frame']);

export function createToolSpecs(_ctx, config = {}) {
    const cfg = config ?? {};
    const specs = [];
    const reg = (key, spec) => specs.push({ key, spec: { ...spec, execute: guardToolExecute(key, spec.execute) } });

    reg('fr-health', {
        name: 'fr_health',
        description: '【FrameCAD 健康检查】探测 freecadcmd.exe 是否可用（config → 环境变量 FC_FREECAD_CMD → 安装目录扫描）；found 时回执路径与来源，未找到给修法。无头通道唯一前置条件。',
        parameters: {},
        output: { schema: ANY_SCHEMA, render: renderOne },
        isConcurrencySafe: () => true,
        timeoutMs: 15000,
        async execute() {
            const hit = findFreecadCmd({ configured: cfg.freecadCmdExe });
            if (hit)
                return ok('OK', '✓ freecadcmd 可用: ' + hit.path + '（来源: ' + hit.source + '）', { found: true, path: hit.path, source: hit.source });
            return fail('HEADLESS_CHANNEL',
                '✗ freecadcmd.exe 未找到。修法：确认已安装 FreeCAD（bin 目录下应有 freecadcmd.exe）；或在插件配置里设 freecadCmdExe 指向它，或设环境变量 FC_FREECAD_CMD。',
                { found: false, details: { reason: 'not_found' } });
        },
    });

    reg('fr-frame', {
        name: 'fr_frame',
        description: '【框架生成】铝型材框架契约 op：width/height/depth（mm，20mm 节距整数倍）+ levels（搁板层数，顶层另计）+ profile（2020/2040/2060/4040/4545/4080）→ 生成立柱+横梁装配（.FCStd + STEP）+ BOM 清单（切割长度/连接件估算/总重）；验收：回读实体数与包围盒。',
        parameters: {
            width: { type: 'number', description: '外包络宽 W（mm，20mm 节距整数倍）' },
            height: { type: 'number', description: '外包络高 H（mm，20mm 节距整数倍）' },
            depth: { type: 'number', description: '外包络深 D（mm，20mm 节距整数倍）' },
            profile: { type: 'string', description: '型材截面：2020 / 2040 / 2060 / 4040 / 4545 / 4080（默认 2020）' },
            levels: { type: 'integer', description: '搁板层数（不含顶层，共 levels+1 层横梁），默认 2，范围 1–8' },
            name: { type: 'string', description: '文档 / 文件基名（默认 Frame）' },
            out_dir: { type: 'string', description: '输出目录（默认 config.exportsDir 再退当前目录）' },
            timeout: { type: 'number', description: 'freecadcmd 超时秒（默认 300，上限 1800）' },
        },
        output: { schema: ANY_SCHEMA, render: renderOne },
        isConcurrencySafe: () => false,
        timeoutMs: 1830000,
        async execute(args = {}) {
            const params = {
                width: args.width, height: args.height, depth: args.depth,
                profile: args.profile ?? '2020', levels: args.levels ?? 2,
                name: String(args.name ?? 'Frame').trim() || 'Frame',
            };
            const v = validateFrameArgs(params);
            if (!v.ok) return invalidArgs(v.errors.join('；'));
            if (args.timeout !== undefined && args.timeout !== null &&
                !(Number.isFinite(args.timeout) && args.timeout > 0 && args.timeout <= 1800))
                return invalidArgs('timeout 必须是 1–1800 的数（秒）');
            const dir = resolve(args.out_dir ? String(args.out_dir) : (cfg.exportsDir ? String(cfg.exportsDir) : process.cwd()));
            const fcstd = join(dir, params.name + '.FCStd');
            const step = join(dir, params.name + '.step');
            const bomPath = join(dir, params.name + '.bom.json');
            const layout = computeLayout(params);
            const bom = computeBom(params, layout);
            const script = buildFrameScript(params, layout, { dir, fcstd, step });
            const r = await headlessRun({
                script, configured: cfg.freecadCmdExe,
                timeoutMs: (Number(args.timeout) || 300) * 1000,
            });
            if (!r.ok) {
                const code = headlessReceiptCode(r.kind);
                return fail(code, '✗ 框架生成失败 [' + r.kind + ']: ' + r.error, { result: r.result ?? null, meta: r.meta });
            }
            const res = r.result ?? {};
            if (res.ok !== true) {
                return fail('FRAME_FAILED', '✗ 框架回读校验未通过: solids=' + String(res.solids) + '（期望 ' + layout.parts.length + '）· bbox=' + JSON.stringify(res.bbox ?? null),
                    { result: res, meta: r.meta, details: { reason: 'verify_failed' } });
            }
            const bomJson = JSON.stringify({ ...bom, files: { fcstd, step } }, null, 2);
            try {
                const { writeFileSync } = await import('node:fs');
                writeFileSync(bomPath, bomJson, 'utf8');
            } catch (e) {
                return fail('FRAME_FAILED', '✗ BOM 落盘失败: ' + String(e && e.message ? e.message : e), { result: res, meta: r.meta });
            }
            const cutLines = bom.cuts.map((c) => '· ' + c.profile + ' ×' + c.length + 'mm ×' + c.qty).join(NL);
            const lines = [
                '✓ 框架生成 PASS: ' + params.name + '（' + params.profile + ' · ' + params.width + '×' + params.height + '×' + params.depth + 'mm · ' + layout.counts.tiers + ' 层）',
                '· 零件 ' + layout.parts.length + ' 件（立柱 ' + layout.counts.posts + ' + 横梁 ' + layout.counts.beams + '）· 回读 solids=' + res.solids + ' · bbox=' + JSON.stringify(res.bbox),
                '· FCStd: ' + fcstd, '· STEP: ' + step, '· BOM: ' + bomPath,
                '· 切割清单:', cutLines,
                '· 连接件（估算）: 角托架 ' + bom.connectors.corner_brackets + ' · T 型螺母 ' + bom.connectors.t_nuts + ' · 螺栓 ' + bom.connectors.screws,
                '· 总长 ' + bom.total_length_mm + 'mm · 预估重量 ' + bom.weight_kg + 'kg（线密度 ' + profileDef(params.profile).line_density + ' kg/m）',
            ];
            return ok('FRAME_PASS', lines.join(NL), { result: res, bom, layout: { tiers: layout.tiers, counts: layout.counts }, meta: r.meta });
        },
    });

    const rank = new Map(TOOL_ORDER.map((k, i) => [k, i]));
    return specs.sort((a, b) => (rank.get(a.key) ?? 999) - (rank.get(b.key) ?? 999));
}

export const __internals = { VERSION, __resetFreecadCmdCache };
