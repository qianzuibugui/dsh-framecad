/**
 * dsh-framecad —— 框架布局 / BOM / 无头脚本生成（纯函数，可单测）。
 *
 * 约定：W×H×D 为外包络（mm），立柱外表面与包络齐平；横梁为 butt 接（梁长 =
 * 包络 − 2×型材宽，梁端面与立柱内表面贴合）；tier 中心高度在 [ph/2, H−ph/2]
 * 均匀分布（L 个搁板层 + 顶层，共 L+1 层）；尺寸一律 20mm 节距整数倍
 * （T 型螺母 / 连接件孔位对齐通则）。型材截面 w 沿 X、h 沿 Y（2040 立柱深 40 朝前后）。
 */
import { profileDef, profileNames, profilePoints, PITCH_MM } from './profiles.js';

export const FRAME_MIN_LEVELS = 1;
export const FRAME_MAX_LEVELS = 8;

export function isFinitePositive(v) {
    return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

export function validateFrameArgs(args = {}) {
    const errs = [];
    const num = (name) => {
        const v = args[name];
        if (!isFinitePositive(v)) errs.push(name + ' 必须是有限正数（mm），实际 ' + String(v));
        else if (Number(v % PITCH_MM) !== 0) errs.push(name + ' 必须是 ' + PITCH_MM + 'mm 节距整数倍，实际 ' + v);
    };
    num('width'); num('height'); num('depth');
    if (!profileDef(args.profile)) errs.push('profile 不认识: ' + String(args.profile) + '（可选 ' + profileNames().join(' / ') + '）');
    if (!Number.isInteger(args.levels) || args.levels < FRAME_MIN_LEVELS || args.levels > FRAME_MAX_LEVELS)
        errs.push('levels 必须是整数 ' + FRAME_MIN_LEVELS + '–' + FRAME_MAX_LEVELS + '，实际 ' + String(args.levels));
    if (errs.length) return { ok: false, errors: errs };
    const p = profileDef(args.profile);
    if (args.width < 2 * p.w + PITCH_MM) errs.push('width 至少 ' + (2 * p.w + PITCH_MM) + 'mm（两根立柱 + 一节距），实际 ' + args.width);
    if (args.depth < 2 * p.h + PITCH_MM) errs.push('depth 至少 ' + (2 * p.h + PITCH_MM) + 'mm（两根立柱 Y 向尺寸 + 一节距），实际 ' + args.depth);
    if (args.height < p.h + PITCH_MM * 2) errs.push('height 至少 ' + (p.h + PITCH_MM * 2) + 'mm，实际 ' + args.height);
    if (errs.length) return { ok: false, errors: errs };
    const span = (args.height - p.h) / (args.levels + 1);
    if (span < p.h + PITCH_MM) errs.push('层间距 ' + span.toFixed(1) + 'mm 小于型材高 + 一节距（' + (p.h + PITCH_MM) + 'mm），levels 太多或 height 太小');
    return { ok: errs.length === 0, errors: errs };
}

/**
 * 计算布局：立柱 4 根（长 height）+ 每层 2 根 X 梁 + 2 根 Y 梁。
 * 返回 {tiers: [{z}], parts: [{name, kind, length, placement}], counts}（placement = 3D 坐标，供脚本用）。
 */
export function computeLayout(args) {
    const p = profileDef(args.profile);
    const { width: W, height: H, depth: D, levels: L } = args;
    const tiers = [];
    for (let i = 1; i <= L + 1; i++) {
        const z = i === L + 1 ? H - p.h / 2 : p.h / 2 + (H - p.h) * i / (L + 1);
        tiers.push({ z: Number(z.toFixed(4)), kind: i === L + 1 ? 'top' : 'shelf' });
    }
    const parts = [];
    for (const sx of [-1, 1]) for (const sy of [-1, 1])
        parts.push({ name: 'Post_' + (parts.length + 1), kind: 'post', length: H, x: sx * (W / 2 - p.w / 2), y: sy * (D / 2 - p.h / 2), z: 0 });
    for (const tier of tiers) {
        // X 梁：长 W−2×pw（立柱 X 向尺寸），Y 向对准立柱中心 ±(D/2 − ph/2)
        for (const sy of [-1, 1])
            parts.push({ name: 'BeamX_' + (parts.length + 1), kind: 'x', length: W - 2 * p.w, x: -(W / 2 - p.w), y: sy * (D / 2 - p.h / 2), z: tier.z });
        // Y 梁：长 D−2×ph（立柱 Y 向尺寸），X 向对准立柱中心 ±(W/2 − pw/2)
        for (const sx of [-1, 1])
            parts.push({ name: 'BeamY_' + (parts.length + 1), kind: 'y', length: D - 2 * p.h, x: sx * (W / 2 - p.w / 2), y: -(D / 2 - p.h), z: tier.z });
    }
    return { tiers, parts, counts: { posts: 4, beams: parts.length - 4, tiers: tiers.length } };
}

/**
 * BOM：切割清单（按 截面+长度 合并）+ 连接件估算 + 总重。
 * 连接件估算：每根梁端 1 个角托架，2 个 T 型螺母 + 2 颗螺栓（估算口径，标注 estimate）。
 */
export function computeBom(args, layout) {
    const p = profileDef(args.profile);
    const byKey = new Map();
    for (const part of layout.parts) {
        const key = p.name + '|' + part.length;
        const row = byKey.get(key) ?? { profile: p.name, length: part.length, qty: 0 };
        row.qty += 1;
        byKey.set(key, row);
    }
    const cuts = [...byKey.values()].sort((a, b) => a.length - b.length);
    const totalLength = cuts.reduce((s, c) => s + c.length * c.qty, 0);
    const joints = layout.counts.beams * 2; // 每根梁两端
    return {
        profile: p.name, bolt: p.bolt,
        cuts,
        connectors: {
            corner_brackets: joints, t_nuts: joints * 2, screws: joints * 2,
            estimate: '每梁端 1 角托架 + 2 T 型螺母 + 2 螺栓（估算口径）',
        },
        total_length_mm: totalLength,
        weight_kg: Number((totalLength / 1000 * p.line_density).toFixed(2)),
    };
}

function facePointsPy(name, orient, origin) {
    // orient: post → XY 面（x=剖面 x，y=剖面 y），extrude +Z
    //         x → YZ 面（y=剖面 x（深），z=剖面 y（高）），extrude +X
    //         y → XZ 面（x=剖面 x（宽），z=剖面 y（高）），extrude +Y
    const pts = profilePoints(name).map(([px, py]) => {
        if (orient === 'post') return [origin[0] + px, origin[1] + py, origin[2]];
        if (orient === 'x') return [origin[0], origin[1] + px, origin[2] + py];
        return [origin[0] + px, origin[1], origin[2] + py];
    });
    return JSON.stringify(pts.map((v) => v.map((n) => Number(n.toFixed(4)))));
}

const AXIS = { post: '[0, 0, 1]', x: '[1, 0, 0]', y: '[0, 1, 0]' };

/**
 * 生成 GUI 通道脚本：建文档 → 按布局拉伸型材 → 存 FCStd → 导 STEP → 回读校验 → print 标记。
 * 标记：FRAMECAD_JSON{...}（成功）/ FRAMECAD_ERR{message}（异常兜底）——execute_code 的
 * message 文本里由 parseExecMarker 取。期望：solids == parts 数，STEP 包围盒 ≈ W×D×H（容差 1mm）。
 */
export function buildFrameScript(args, layout, outPaths) {
    const p = profileDef(args.profile);
    const partCalls = layout.parts.map((part) => {
        const orient = part.kind === 'post' ? 'post' : part.kind;
        const origin = [part.x, part.y, part.z];
        return `_add_part(${JSON.stringify(part.name)}, ${facePointsPy(args.profile, orient, origin)}, ${AXIS[orient]}, ${part.length})`;
    }).join('\n');
    const bodyLines = [
        'import FreeCAD, Part, os, json, traceback',
        'def _add_part(name, pts, axis, length):',
        '    wire = Part.makePolygon([FreeCAD.Vector(*p) for p in pts] + [FreeCAD.Vector(*pts[0])])',
        '    face = Part.Face(wire)',
        '    shape = face.extrude(FreeCAD.Vector(*axis) * length)',
        '    obj = doc.addObject("Part::Feature", name)',
        '    obj.Shape = shape',
        '    return obj',
        `doc = FreeCAD.newDocument(${JSON.stringify(args.name)})`,
        ...partCalls.split('\n'),
        'doc.recompute()',
        'solids = sum(len(o.Shape.Solids) for o in doc.Objects if hasattr(o, "Shape") and o.Shape)',
        'bb = None',
        'for _o in doc.Objects:',
        '    if hasattr(_o, "Shape") and _o.Shape and _o.Shape.Solids:',
        '        _b = _o.Shape.BoundBox',
        '        bb = [_b.XMin, _b.YMin, _b.ZMin, _b.XMax, _b.YMax, _b.ZMax] if bb is None else [min(bb[0], _b.XMin), min(bb[1], _b.YMin), min(bb[2], _b.ZMin), max(bb[3], _b.XMax), max(bb[4], _b.YMax), max(bb[5], _b.ZMax)]',
        `os.makedirs(${JSON.stringify(outPaths.dir)}, exist_ok=True)`,
        `doc.saveAs(${JSON.stringify(outPaths.fcstd)})`,
        `Part.export([o for o in doc.Objects if hasattr(o, "Shape") and o.Shape and o.Shape.Solids], ${JSON.stringify(outPaths.step)})`,
        '_chk = Part.read(' + JSON.stringify(outPaths.step) + ')',
        '_sols = len(_chk.Solids)',
        '_bb = _chk.BoundBox',
        '_ok = _sols == ' + layout.parts.length + ' and abs(_bb.XLength - ' + args.width + ') < 1 and abs(_bb.YLength - ' + args.depth + ') < 1 and abs(_bb.ZLength - ' + args.height + ') < 1',
        'print("FRAMECAD_JSON" + json.dumps({"ok": _ok, "doc": doc.Name, "parts": ' + layout.parts.length + ', "solids": _sols, "bbox": [_bb.XLength, _bb.YLength, _bb.ZLength], "fcstd": ' + JSON.stringify(outPaths.fcstd) + ', "step": ' + JSON.stringify(outPaths.step) + '}, ensure_ascii=True))',
    ];
    return 'try:\n' + bodyLines.map((l) => '    ' + l).join('\n') + '\n' +
        'except Exception:\n    print("FRAMECAD_ERR" + json.dumps({"message": traceback.format_exc()}, ensure_ascii=True))\n';
}
