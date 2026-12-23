/**
 * dsh-framecad —— 工具规格层（GUI 通道：FreeCADMCP addon XML-RPC）。
 *
 * 全部 fr_* 工具（名单以 TOOL_ORDER 为准）：
 *   fr_health：ping + get_rpc_status + execute_code 空脚本探针（RPC 可达性 / addon 版本 / GUI dispatch / 真能执行）
 *   fr_frame：W/H/D + 层数 + 截面 → 框架装配（.FCStd + STEP）+ BOM + 验收
 *   fr_bom：切割清单 CSV 下料单（纯 JS 本地计算，不需 FreeCAD 在线）
 *   fr_drawing：2D 展开图 SVG（前视/侧视线框 + 尺寸标注，纯 JS，不需 FreeCAD / TechDraw）
 * createToolSpecs(ctx, config) → specs（按 TOOL_ORDER 排序）；tests/host.mjs 无宿主验证工具面。
 * 测试接缝：cfg.rpcImpl 可注入假 RPC（不依赖 FreeCAD）。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { rpcCall, __resetPythonCache } from './rpc.js';
import { ok, fail, invalidArgs, guardToolExecute, renderOne, ANY_SCHEMA, rpcReceiptCode, parseExecMarker } from './envelope.js';
import { validateFrameArgs, computeLayout, computeBom, buildFrameScript } from './frame.js';
import { computeConnectors } from './connectors.js';
import { computePanels } from './panels.js';
import { computeMotherboard } from './motherboard.js';
import { computeBraces, braceGeometry, profileSeries, LOAD_CLASS_DEFAULT } from './braces.js';
import { buildBomCsv, STOCK_MM_DEFAULT } from './bomcsv.js';
import { buildDrawingSvg } from './drawing.js';
import { profileDef } from './profiles.js';
import { readConfigValue } from './config.js';

export const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const NL = String.fromCharCode(10);

export const TOOL_ORDER = Object.freeze(['fr-health', 'fr-frame', 'fr-bom', 'fr-drawing']);

export function createToolSpecs(_ctx, config = {}) {
    const cfg = config ?? {};
    const rpcHost = () => String(readConfigValue(cfg.rpcHost, '127.0.0.1') || '127.0.0.1');
    const rpcPort = () => Number(readConfigValue(cfg.rpcPort, 9875)) || 9875;
    const python = () => String(readConfigValue(cfg.python, '') || '');
    const exportsDir = () => readConfigValue(cfg.exportsDir, '');
    const rpcImpl = typeof cfg.rpcImpl === 'function' ? cfg.rpcImpl : null;
    const rpc = (method, args, timeoutMs) => rpcImpl
        ? rpcImpl(method, args, timeoutMs)
        : rpcCall(method, args, { host: rpcHost(), port: rpcPort(), python: python() || undefined, timeoutMs });
    const specs = [];
    const reg = (key, spec) => specs.push({ key, spec: { ...spec, execute: guardToolExecute(key, spec.execute) } });

    reg('fr-health', {
        name: 'fr_health',
        description: '【FrameCAD 健康检查】ping + get_rpc_status + execute_code 空脚本探针：FreeCAD GUI + FreeCADMCP addon 是否就绪（addon/协议版本、GUI dispatch 状态、且确认真能执行代码——不只 ping 通）。探针为软信号（失败给 ⚠ 不翻 ok）。只做 GUI 通道，不依赖无头 freecadcmd。',
        parameters: {},
        output: { schema: ANY_SCHEMA, render: renderOne },
        isConcurrencySafe: () => true,
        timeoutMs: 30000,
        async execute() {
            const ping = await rpc('ping', [], 8000);
            if (!ping.ok)
                return fail('RPC_UNREACHABLE',
                    '✗ addon RPC 不可达（' + rpcHost() + ':' + rpcPort() + '）: ' + ping.error +
                    '。修法：确认 FreeCAD 正在运行、FreeCADMCP addon 已加载且 auto_start_rpc=true；或在插件配置里改 rpcHost/rpcPort。',
                    { details: { reason: 'unreachable' } });
            const st = await rpc('get_rpc_status', [], 8000);
            if (!st.ok)
                return fail('RPC_FAILED', '✗ ping 通但 get_rpc_status 失败: ' + st.error, { details: { reason: 'status_failed' } });
            const s = st.result ?? {};
            const gd = s.gui_dispatch ?? {};
            // GUI dispatch 执行探针：ping/status 通之外，再跑一次 execute_code 空脚本，确认真能执行（软信号）
            const t0 = Date.now();
            const probe = await rpc('execute_code', ['print("FRAMECAD_PROBE_OK")'], 8000);
            const probeMs = Date.now() - t0;
            let probeLine;
            if (!probe.ok)
                probeLine = '⚠ GUI dispatch 执行探针失败（' + String(probe.kind ?? '?') + '）：ping/status 通但 execute_code 不可用，fr_frame 可能跑不起来: ' + String(probe.error ?? '');
            else {
                const pr = probe.result && typeof probe.result === 'object' ? probe.result : {};
                const pmsg = [pr.message, pr.output, pr.error].map((x) => String(x ?? '')).join('\n');
                if (pr.success === false || pmsg.includes('Traceback') || !pmsg.includes('FRAMECAD_PROBE_OK'))
                    probeLine = '⚠ GUI dispatch 执行探针异常：execute_code 往返但脚本未正常输出（success=' + String(pr.success) + '）: ' + pmsg.slice(0, 200);
                else
                    probeLine = 'GUI dispatch 执行探针: ✓（execute_code 往返 ' + probeMs + 'ms）';
            }
            const lines = [
                '✓ FreeCAD GUI + addon RPC 可达（' + rpcHost() + ':' + rpcPort() + '）',
                'addon: ' + String(s.addon_version ?? '?') + ' · protocol: ' + String(s.protocol_version ?? '?'),
                'GUI dispatch: ' + String(gd.state ?? '?') + (gd.ready ? ' · ready' : '') + (gd.queued_tasks !== undefined ? ' · queue=' + String(gd.queued_tasks) : ''),
                probeLine,
            ];
            return ok('OK', lines.join(NL), { ping: ping.result, status: s, probe: { ok: probe.ok, ms: probeMs } });
        },
    });

    reg('fr-frame', {
        name: 'fr_frame',
        description: '【框架生成】铝型材框架契约 op：width/height/depth（mm，20mm 节距整数倍）+ levels（搁板层数，顶层另计）+ profile（2020/2040/2060/4040/4545/4080）+ shelf（none / panel，默认 panel）+ panel_thickness（默认 18mm）+ board（none / atx / matx / itx，默认 none）+ load_class（light / general / heavy，默认 general：决定后侧外面对角拉杆——light 不撑、general 高度 > 1200mm 自动撑、heavy 恒撑；另给截面系列建议，仅报告）→ GUI 线程建装配（.FCStd + STEP，含按接头实放的角托架/T 型螺母/螺栓连接件、搁板层层板与安装件、立柱底脚、主板安装板与支架/T 型螺母、对角拉杆）+ BOM 清单（切割长度/连接件实放计数/层板与底脚/主板安装件/对角拉杆/总重）；验收：回读实体数（型材+连接件+层板/底脚+主板安装件+拉杆）、型材包围盒与干涉 < 0.01 mm³。只做几何与稳定性粗判，不做挠度/扭矩/屈曲校核。',
        parameters: {
            width: { type: 'number', description: '外包络宽 W（mm，20mm 节距整数倍）' },
            height: { type: 'number', description: '外包络高 H（mm，20mm 节距整数倍）' },
            depth: { type: 'number', description: '外包络深 D（mm，20mm 节距整数倍）' },
            profile: { type: 'string', description: '型材截面：2020 / 2040 / 2060 / 4040 / 4545 / 4080（默认 2020）' },
            levels: { type: 'integer', description: '搁板层数（不含顶层，共 levels+1 层横梁），默认 2，范围 1–8' },
            shelf: { type: 'string', description: '层板：none（不铺板）/ panel（搁板层各铺一块，默认 panel）' },
            panel_thickness: { type: 'number', description: '层板厚度（mm，默认 18）' },
            board: { type: 'string', description: '主板安装板：none（默认）/ atx（305×244）/ matx（244×244）/ itx（170×170）——竖直贴前侧梁内表面，支架节距对齐' },
            load_class: { type: 'string', description: '载荷分级：light（不撑）/ general（高度 > 1200mm 自动加后侧外面对角拉杆，默认）/ heavy（恒撑）——截面系列建议 light→20 / general→40 / heavy→45 仅报告；不做载荷校核' },
            name: { type: 'string', description: '文档 / 文件基名（默认 Frame）' },
            out_dir: { type: 'string', description: '输出目录（默认 config.exportsDir 再退当前目录）' },
            timeout: { type: 'number', description: 'GUI 线程超时秒（默认 300，上限 1800）' },
        },
        output: { schema: ANY_SCHEMA, render: renderOne },
        isConcurrencySafe: () => false,
        timeoutMs: 1830000,
        async execute(args = {}) {
            const params = {
                width: args.width, height: args.height, depth: args.depth,
                profile: args.profile ?? '2020', levels: args.levels ?? 2,
                shelf: args.shelf ?? 'panel', panel_thickness: args.panel_thickness ?? 18,
                board: args.board ?? 'none',
                load_class: args.load_class ?? LOAD_CLASS_DEFAULT,
                name: String(args.name ?? 'Frame').trim() || 'Frame',
            };
            const v = validateFrameArgs(params);
            if (!v.ok) return invalidArgs(v.errors.join('；'));
            if (args.timeout !== undefined && args.timeout !== null &&
                !(Number.isFinite(args.timeout) && args.timeout > 0 && args.timeout <= 1800))
                return invalidArgs('timeout 必须是 1–1800 的数（秒）');
            const dir = resolve(args.out_dir ? String(args.out_dir) : (exportsDir() ? String(exportsDir()) : process.cwd()));
            const fcstd = join(dir, params.name + '.FCStd');
            const step = join(dir, params.name + '.step');
            const bomPath = join(dir, params.name + '.bom.json');
            const layout = computeLayout(params);
            const bom = computeBom(params, layout);
            const script = buildFrameScript(params, layout, { dir, fcstd, step });
            const r = await rpc('execute_code', [script], (Number(args.timeout) || 300) * 1000);
            if (!r.ok)
                return fail(rpcReceiptCode(r.kind), '✗ 框架生成失败 [' + r.kind + ']: ' + r.error, { meta: { kind: r.kind } });
            const res0 = r.result && typeof r.result === 'object' ? r.result : {};
            const msg = [res0.message, res0.output, res0.error].map((x) => String(x ?? '')).join('\n');
            const parsed = parseExecMarker(msg, 'FRAMECAD_JSON', 'FRAMECAD_ERR');
            if (parsed.state === 'err')
                return fail('FRAME_FAILED', '✗ 框架脚本执行失败: ' + parsed.message, { details: { reason: 'script_error' } });
            if (parsed.state !== 'json')
                return fail('FRAME_FAILED', '✗ 框架脚本没有产出 FRAMECAD_JSON 标记（exec 可能报错）', { details: { reason: 'no_receipt' } });
            const res = parsed.value ?? {};
            if (res.ok !== true)
                return fail('FRAME_VERIFY_FAILED',
                    '✗ 框架回读校验未通过: solids=' + String(res.solids) + '（期望 ' + (layout.parts.length + computeConnectors(params, layout).parts.length + computePanels(params, layout).parts.length + computeMotherboard(params, layout).parts.length + computeBraces(params, layout).parts.length) + '）· connectors=' + String(res.connectors ?? '?') + ' · panels=' + String(res.panels ?? '?') + ' · board_parts=' + String(res.board_parts ?? '?') + ' · braces=' + String(res.braces ?? '?') + ' · interference=' + String(res.interference ?? '?') + ' · bbox=' + JSON.stringify(res.bbox ?? null),
                    { result: res, details: { reason: 'verify_failed' } });
            try {
                writeFileSync(bomPath, JSON.stringify({ ...bom, files: { fcstd, step } }, null, 2), 'utf8');
            } catch (e) {
                return fail('FRAME_FAILED', '✗ BOM 落盘失败: ' + String(e && e.message ? e.message : e), { result: res });
            }
            const cutLines = bom.cuts.map((c) => '· ' + c.profile + ' ×' + c.length + 'mm ×' + c.qty).join(NL);
            const actSeries = profileSeries(params.profile);
            const recSeries = bom.braces.recommended_series;
            const seriesRank = { '20': 0, '40': 1, '45': 2 };
            const seriesBelow = recSeries && seriesRank[actSeries] < seriesRank[recSeries];
            const lines = [
                '✓ 框架生成 PASS: ' + params.name + '（' + params.profile + ' · ' + params.width + '×' + params.height + '×' + params.depth + 'mm · ' + layout.counts.tiers + ' 层）',
                '· 零件 ' + layout.parts.length + ' 件（立柱 ' + layout.counts.posts + ' + 横梁 ' + layout.counts.beams + '）+ 连接件 ' + res.connectors + ' 件 + 层板 ' + res.panels + ' 块 + 底脚 ' + res.feet + ' 个 · 回读 solids=' + res.solids + ' · bbox=' + JSON.stringify(res.bbox) + ' · 干涉 ' + res.interference + ' mm³',
                '· FCStd: ' + fcstd, '· STEP: ' + step, '· BOM: ' + bomPath,
                '· 切割清单:', cutLines,
                '· 连接件（实放）: 角托架 ' + bom.connectors.corner_brackets + ' · T 型螺母 ' + bom.connectors.t_nuts + ' · 螺栓 ' + bom.connectors.screws,
                (bom.board.form_factor
                    ? '· 主板安装板: ' + bom.board.form_factor.toUpperCase() + '（' + bom.board.width + '×' + bom.board.height + 'mm）· T 型螺母 ' + bom.board.t_nuts + ' · 支架 ' + bom.board.standoffs
                    : '· 无主板安装板'),
                (bom.panels.count > 0
                    ? '· 层板 ' + bom.panels.count + ' 块（' + bom.panels.thickness_mm + 'mm）· 安装件 T 型螺母 ' + bom.panels.t_nuts + ' · 螺栓 ' + bom.panels.screws + ' · 底脚 ' + bom.panels.feet + ' 个'
                    : '· 无层板 · 底脚 ' + bom.panels.feet + ' 个'),
                (bom.braces.count > 0
                    ? '· 对角拉杆: 后侧外面 1 根（' + bom.braces.angle_deg + '° · 长 ' + bom.braces.length_mm + 'mm）· T 型螺母 ' + bom.braces.t_nuts + ' · 螺栓 ' + bom.braces.screws + ' · ' + bom.braces.reason
                    : '· 无对角拉杆（' + bom.braces.reason + '）'),
                '· 载荷分级 ' + bom.braces.load_class + ' → 截面建议 ' + recSeries + ' 系列及以上（当前 ' + params.profile + ' = ' + actSeries + ' 系列' + (seriesBelow ? ' · 低于建议 ⚠）' : ' · 符合）') + '，不做载荷校核',
                '· 总长 ' + bom.total_length_mm + 'mm · 预估重量 ' + bom.weight_kg + 'kg（线密度 ' + profileDef(params.profile).line_density + ' kg/m）',
            ];
            return ok('FRAME_PASS', lines.join(NL), { result: res, bom, layout: { tiers: layout.tiers, counts: layout.counts } });
        },
    });

    reg('fr-bom', {
        name: 'fr_bom',
        description: '【切割清单 CSV】铝型材框架下料单（纯 JS 计算，不需 FreeCAD 在线）：给与 fr_frame 相同的框架参数 → 本地算布局/BOM → 写 <name>.bom.csv（按截面+长度分组的切割清单 + 余料提示：每根可裁/需根数/每根余料，原料长度 stock_mm 默认 6000mm）。落盘加 UTF-8 BOM（Excel/WPS 中文兼容）。余料为单一下料提示（每种长度单独占一根原料），未做混排嵌套优化。',
        parameters: {
            width: { type: 'number', description: '外包络宽 W（mm，20mm 节距整数倍）' },
            height: { type: 'number', description: '外包络高 H（mm，20mm 节距整数倍）' },
            depth: { type: 'number', description: '外包络深 D（mm，20mm 节距整数倍）' },
            profile: { type: 'string', description: '型材截面：2020 / 2040 / 2060 / 4040 / 4545 / 4080（默认 2020）' },
            levels: { type: 'integer', description: '搁板层数（不含顶层，共 levels+1 层横梁），默认 2，范围 1–8' },
            shelf: { type: 'string', description: '层板：none（不铺板）/ panel（搁板层各铺一块，默认 panel）' },
            panel_thickness: { type: 'number', description: '层板厚度（mm，默认 18）' },
            board: { type: 'string', description: '主板安装板：none（默认）/ atx（305×244）/ matx（244×244）/ itx（170×170）' },
            load_class: { type: 'string', description: '载荷分级：light / general（默认）/ heavy——影响 BOM 的 braces 段与截面建议' },
            stock_mm: { type: 'number', description: '原料长度（mm，默认 6000）——余料提示按此算每根可裁/需根数' },
            name: { type: 'string', description: '文档 / 文件基名（默认 Frame）' },
            out_dir: { type: 'string', description: '输出目录（默认 config.exportsDir 再退当前目录）' },
        },
        output: { schema: ANY_SCHEMA, render: renderOne },
        isConcurrencySafe: () => true,
        timeoutMs: 30000,
        async execute(args = {}) {
            const params = {
                width: args.width, height: args.height, depth: args.depth,
                profile: args.profile ?? '2020', levels: args.levels ?? 2,
                shelf: args.shelf ?? 'panel', panel_thickness: args.panel_thickness ?? 18,
                board: args.board ?? 'none',
                load_class: args.load_class ?? LOAD_CLASS_DEFAULT,
                name: String(args.name ?? 'Frame').trim() || 'Frame',
            };
            const v = validateFrameArgs(params);
            if (!v.ok) return invalidArgs(v.errors.join('；'));
            const stockRaw = args.stock_mm;
            const stock = stockRaw !== undefined && stockRaw !== null ? Number(stockRaw) : STOCK_MM_DEFAULT;
            if (!(Number.isFinite(stock) && stock > 0)) return invalidArgs('stock_mm 必须是有限正数（mm），实际 ' + String(stockRaw));
            const dir = resolve(args.out_dir ? String(args.out_dir) : (exportsDir() ? String(exportsDir()) : process.cwd()));
            const csvPath = join(dir, params.name + '.bom.csv');
            const layout = computeLayout(params);
            const bom = computeBom(params, layout);
            const csv = '\ufeff' + buildBomCsv(bom, { stock_mm: stock });
            try {
                writeFileSync(csvPath, csv, 'utf8');
            } catch (e) {
                return fail('BOM_FAILED', '✗ CSV 落盘失败: ' + String(e && e.message ? e.message : e), { details: { reason: 'write_failed' } });
            }
            const cutLines = bom.cuts.map((c) => '· ' + c.profile + ' ×' + c.length + 'mm ×' + c.qty + '（小计 ' + c.length * c.qty + 'mm）').join(NL);
            const lines = [
                '✓ 切割清单 PASS: ' + params.name + '（' + params.profile + ' · ' + params.width + '×' + params.height + '×' + params.depth + 'mm · ' + layout.counts.tiers + ' 层）',
                '· CSV: ' + csvPath + '（UTF-8 BOM，Excel/WPS 中文兼容）',
                '· 切割 ' + bom.cuts.length + ' 种 / 共 ' + bom.total_length_mm + 'mm / 预估 ' + bom.weight_kg + 'kg · 原料 ' + stock + 'mm/根（余料为单一下料提示，未做混排优化）',
                '· 切割清单:', cutLines,
            ];
            return ok('BOM_PASS', lines.join(NL), { bom, csv: csvPath, stock_mm: stock });
        },
    });

    reg('fr-drawing', {
        name: 'fr_drawing',
        description: '【2D 展开图 SVG】铝型材框架前视/侧视线框图（纯 JS，不需 FreeCAD / TechDraw）：给与 fr_frame 相同的框架参数 → 本地算布局 → 写 <name>.svg（前视 X-Z + 侧视 Y-Z 正交线框 + W/H/D 尺寸标注；含立柱/横梁/斜拉杆/主板安装板示意）。示意线框口径（成员画外轮廓，非精确消隐工程图）。',
        parameters: {
            width: { type: 'number', description: '外包络宽 W（mm，20mm 节距整数倍）' },
            height: { type: 'number', description: '外包络高 H（mm，20mm 节距整数倍）' },
            depth: { type: 'number', description: '外包络深 D（mm，20mm 节距整数倍）' },
            profile: { type: 'string', description: '型材截面：2020 / 2040 / 2060 / 4040 / 4545 / 4080（默认 2020）' },
            levels: { type: 'integer', description: '搁板层数（不含顶层，共 levels+1 层横梁），默认 2，范围 1–8' },
            shelf: { type: 'string', description: '层板：none（不铺板）/ panel（搁板层各铺一块，默认 panel）' },
            panel_thickness: { type: 'number', description: '层板厚度（mm，默认 18）' },
            board: { type: 'string', description: '主板安装板：none（默认）/ atx（305×244）/ matx（244×244）/ itx（170×170）' },
            load_class: { type: 'string', description: '载荷分级：light / general（默认）/ heavy——影响是否画斜拉杆' },
            name: { type: 'string', description: '文档 / 文件基名（默认 Frame）' },
            out_dir: { type: 'string', description: '输出目录（默认 config.exportsDir 再退当前目录）' },
        },
        output: { schema: ANY_SCHEMA, render: renderOne },
        isConcurrencySafe: () => true,
        timeoutMs: 30000,
        async execute(args = {}) {
            const params = {
                width: args.width, height: args.height, depth: args.depth,
                profile: args.profile ?? '2020', levels: args.levels ?? 2,
                shelf: args.shelf ?? 'panel', panel_thickness: args.panel_thickness ?? 18,
                board: args.board ?? 'none',
                load_class: args.load_class ?? LOAD_CLASS_DEFAULT,
                name: String(args.name ?? 'Frame').trim() || 'Frame',
            };
            const v = validateFrameArgs(params);
            if (!v.ok) return invalidArgs(v.errors.join('；'));
            const dir = resolve(args.out_dir ? String(args.out_dir) : (exportsDir() ? String(exportsDir()) : process.cwd()));
            const svgPath = join(dir, params.name + '.svg');
            const layout = computeLayout(params);
            const svg = buildDrawingSvg(params, layout);
            writeFileSync(svgPath, svg, 'utf8');
            const g = braceGeometry(params);
            const lines = [
                '✓ 展开图 PASS: ' + params.name + '（' + params.profile + ' · ' + params.width + '×' + params.height + '×' + params.depth + 'mm · ' + layout.counts.tiers + ' 层）',
                '· SVG: ' + svgPath,
                '· 前视 X-Z + 侧视 Y-Z 线框 · W/H/D 标注' + (g.ok ? ' · 含拉杆 ' + g.theta_deg + '°' : ' · 无拉杆'),
            ];
            return ok('DRAWING_PASS', lines.join(NL), { svg: svgPath });
        },
    });

    const rank = new Map(TOOL_ORDER.map((k, i) => [k, i]));
    return specs.sort((a, b) => (rank.get(a.key) ?? 999) - (rank.get(b.key) ?? 999));
}

export const __internals = { VERSION, __resetPythonCache };
