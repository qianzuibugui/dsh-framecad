/**
 * dsh-framecad —— 框架布局 / BOM / GUI 脚本生成（纯函数，可单测）。
 *
 * 约定：W×H×D 为外包络（mm），立柱外表面与包络齐平；横梁为 butt 接（梁长 =
 * 包络 − 2×型材宽，梁端面与立柱内表面贴合）；tier 中心高度在 [ph/2, H−ph/2]
 * 均匀分布（L 个搁板层 + 顶层，共 L+1 层）；尺寸一律 20mm 节距整数倍
 * （T 型螺母 / 连接件孔位对齐通则）。型材截面 w 沿 X、h 沿 Y（2040 立柱深 40 朝前后）。
 * 连接件按接头实放（lib/connectors.js）：每梁端 1 角托架 + 4 T 型螺母 + 4 螺栓。
 */
import { profileDef, profileNames, profilePoints, PITCH_MM } from './profiles.js';
import { computeConnectors, CONNECTOR_ARM_MM } from './connectors.js';
import { computePanels, SHELF_MODES, PANEL_DEFAULT_THICKNESS_MM } from './panels.js';
import { computeMotherboard, formFactor, BOARD_MODES } from './motherboard.js';
import { computeBraces, braceGeometry, bracePolicy, LOAD_CLASSES, LOAD_CLASS_DEFAULT } from './braces.js';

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
    if (args.shelf !== undefined && args.shelf !== null && !SHELF_MODES.includes(args.shelf))
        errs.push('shelf 必须是 ' + SHELF_MODES.join(' / ') + '，实际 ' + String(args.shelf));
    if (args.panel_thickness !== undefined && args.panel_thickness !== null &&
        !(typeof args.panel_thickness === 'number' && Number.isFinite(args.panel_thickness) && args.panel_thickness > 0))
        errs.push('panel_thickness 必须是有限正数（mm），实际 ' + String(args.panel_thickness));
    if (args.board !== undefined && args.board !== null && !BOARD_MODES.includes(args.board))
        errs.push('board 必须是 ' + BOARD_MODES.join(' / ') + '，实际 ' + String(args.board));
    if (args.load_class !== undefined && args.load_class !== null && !LOAD_CLASSES.includes(args.load_class))
        errs.push('load_class 必须是 ' + LOAD_CLASSES.join(' / ') + '，实际 ' + String(args.load_class));
    if (errs.length) return { ok: false, errors: errs };
    const p = profileDef(args.profile);
    if (args.width < 2 * p.w + CONNECTOR_ARM_MM) errs.push('width 至少 ' + (2 * p.w + CONNECTOR_ARM_MM) + 'mm（两根立柱 + 角托架臂长 ' + CONNECTOR_ARM_MM + 'mm），实际 ' + args.width);
    if (args.depth < 2 * p.h + CONNECTOR_ARM_MM) errs.push('depth 至少 ' + (2 * p.h + CONNECTOR_ARM_MM) + 'mm（两根立柱 Y 向尺寸 + 角托架臂长 ' + CONNECTOR_ARM_MM + 'mm），实际 ' + args.depth);
    if (args.height < p.h + PITCH_MM * 2) errs.push('height 至少 ' + (p.h + PITCH_MM * 2) + 'mm，实际 ' + args.height);
    if (errs.length) return { ok: false, errors: errs };
    const span = (args.height - p.h) / (args.levels + 1);
    const minSpan = Math.max(p.h + PITCH_MM, CONNECTOR_ARM_MM);
    if (span < minSpan) errs.push('层间距 ' + span.toFixed(1) + 'mm 小于 ' + minSpan + 'mm（max(型材高 + 一节距，角托架臂长 ' + CONNECTOR_ARM_MM + 'mm)），levels 太多或 height 太小');
    if ((args.shelf ?? 'panel') === 'panel') {
        const t = args.panel_thickness ?? PANEL_DEFAULT_THICKNESS_MM;
        if (t >= span - p.h) errs.push('panel_thickness ' + t + 'mm 须小于层间距 − 型材高（' + (span - p.h).toFixed(1) + 'mm），否则层板会顶到上一层梁');
    }
    if ((args.board ?? 'none') !== 'none') {
        const ff = formFactor(args.board);
        if (ff.width > args.width - 2 * p.w) errs.push('board ' + ff.name + ' 宽 ' + ff.width + 'mm 超出内宽 ' + (args.width - 2 * p.w) + 'mm（立柱内表面之间）');
        // 层中心线高度（与 computeLayout 同公式），板底对准最低层、须留 ≥2 行支架且板顶低于顶层梁
        const tierZ = [];
        for (let i = 1; i <= args.levels + 1; i++)
            tierZ.push(i === args.levels + 1 ? args.height - p.h / 2 : p.h / 2 + (args.height - p.h) * i / (args.levels + 1));
        if (tierZ[tierZ.length - 1] - tierZ[0] - p.h / 2 < ff.height)
            errs.push('board ' + ff.name + ' 高 ' + ff.height + 'mm 超出层间可用高度 ' + (tierZ[tierZ.length - 1] - tierZ[0] - p.h / 2).toFixed(1) + 'mm（最低层到顶层梁）');
        if (tierZ.filter((z) => z <= tierZ[0] + ff.height + 1e-9).length < 2)
            errs.push('board ' + ff.name + ' 板高范围内只有 1 行梁，支架不足 2 行（levels 提高或 height 增大）');
    }
    // 拉杆净空校验（load_class 启用时；几何与 computeBraces 同源）
    if (bracePolicy(args.load_class ?? LOAD_CLASS_DEFAULT, args.height) === 'on') {
        const g = braceGeometry(args);
        for (const e of g.errors) errs.push('拉杆：' + e);
    }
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
 * BOM：切割清单（按 截面+长度 合并）+ 连接件实放计数 + 总重。
 * 连接件计数与生成脚本同源（computeConnectors），不是估算。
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
    const conn = computeConnectors(args, layout);
    const panels = computePanels(args, layout);
    const board = computeMotherboard(args, layout);
    const braces = computeBraces(args, layout);
    const cuts = [...byKey.values()];
    if (braces.enabled) cuts.push({ profile: p.name, length: braces.length_mm, qty: 1 });
    cuts.sort((a, b) => a.length - b.length);
    const totalLength = cuts.reduce((s, c) => s + c.length * c.qty, 0);
    return {
        profile: p.name, bolt: p.bolt,
        cuts,
        connectors: {
            corner_brackets: conn.counts.brackets,
            t_nuts: conn.counts.t_nuts,
            screws: conn.counts.screws,
            per_joint: conn.counts.per_joint,
            basis: '实放（按接头生成：每梁端 1 角托架 + ' + conn.counts.per_joint.t_nuts + ' T 型螺母 + ' + conn.counts.per_joint.screws + ' 螺栓）',
        },
        panels: {
            count: panels.counts.panels,
            thickness_mm: panels.counts.thickness_mm,
            t_nuts: panels.counts.t_nuts,
            screws: panels.counts.screws,
            feet: panels.counts.feet,
        },
        board: {
            form_factor: board.counts.form_factor,
            width: board.counts.width,
            height: board.counts.height,
            t_nuts: board.counts.t_nuts,
            standoffs: board.counts.standoffs,
        },
        braces: {
            count: braces.counts.braces,
            policy: braces.policy,
            load_class: braces.load_class,
            angle_deg: braces.angle_deg,
            length_mm: braces.length_mm,
            t_nuts: braces.counts.t_nuts,
            screws: braces.counts.screws,
            recommended_series: braces.recommended_series,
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
 * message 文本里由 parseExecMarker 取。期望：solids == 型材件数 + 连接件件数 + 层板/安装件/底脚件数，
 * 型材包围盒 ≈ W×D×H（容差 1mm），连接件与型材干涉 < 0.01 mm³。
 */
export function buildFrameScript(args, layout, outPaths) {
    const p = profileDef(args.profile);
    const connectors = computeConnectors(args, layout);
    const extras = computePanels(args, layout);
    const boardParts = computeMotherboard(args, layout).parts;
    const braces = computeBraces(args, layout);
    const partCalls = layout.parts.map((part) => {
        const orient = part.kind === 'post' ? 'post' : part.kind;
        const origin = [part.x, part.y, part.z];
        return `_add_part(${JSON.stringify(part.name)}, ${facePointsPy(args.profile, orient, origin)}, ${AXIS[orient]}, ${part.length})`;
    }).join('\n');
    const boxPy = (b) => 'Part.makeBox(' + b.size.map((n) => Number(n.toFixed(4))).join(', ') +
        ', FreeCAD.Vector(' + b.corner.map((n) => Number(n.toFixed(4))).join(', ') + '))';
    const cylPy = (c) => 'Part.makeCylinder(' + Number(c.radius.toFixed(4)) + ', ' + Number(c.height.toFixed(4)) +
        ', FreeCAD.Vector(' + c.origin.map((n) => Number(n.toFixed(4))).join(', ') + '), FreeCAD.Vector(' + c.axis.join(', ') + '))';
    // 连接件调用逐行生成（托架：多 box fuse 后逐孔 cut；T 型螺母：box cut 孔；螺栓：回转台阶）
    const conLines = [];
    for (const cp of connectors.parts) {
        if (cp.kind === 'bracket') {
            conLines.push('_shape = ' + boxPy(cp.boxes[0]) + '.fuse(' + boxPy(cp.boxes[1]) + ')');
            for (const h of cp.holes) conLines.push('_shape = _shape.cut(' + cylPy(h) + ')');
            conLines.push('_add_obj(' + JSON.stringify(cp.name) + ', _shape)');
        } else if (cp.kind === 'tnut') {
            conLines.push('_add_obj(' + JSON.stringify(cp.name) + ', ' + boxPy(cp.box) + '.cut(' + cylPy(cp.hole) + '))');
        } else {
            const vec = (a) => '[' + a.map((n) => Number(n.toFixed(4))).join(', ') + ']';
            conLines.push('_add_obj(' + JSON.stringify(cp.name) + ', _screw_shape(' + vec(cp.origin) + ', ' + vec(cp.axis) + ', ' + vec(cp.u) + ', ' + vec(cp.v) + ', ' + cp.head_r + ', ' + cp.head_h + ', ' + cp.shaft_r + ', ' + cp.shaft_h + '))');
        }
    }
    // 层板 / 安装件 / 底脚（与连接件同批：纳入干涉验收与 solids 计数）
    for (const ep of extras.parts) {
        if (ep.kind === 'panel') {
            let expr = boxPy(ep.box);
            for (const h of ep.holes) expr += '.cut(' + cylPy(h) + ')';
            conLines.push('_add_obj(' + JSON.stringify(ep.name) + ', ' + expr + ')');
        } else if (ep.kind === 'panel_tnut') {
            conLines.push('_add_obj(' + JSON.stringify(ep.name) + ', ' + boxPy(ep.box) + '.cut(' + cylPy(ep.hole) + '))');
        } else if (ep.kind === 'panel_screw') {
            const vec = (a) => '[' + a.map((n) => Number(n.toFixed(4))).join(', ') + ']';
            conLines.push('_add_obj(' + JSON.stringify(ep.name) + ', _screw_shape(' + vec(ep.origin) + ', ' + vec(ep.axis) + ', ' + vec(ep.u) + ', ' + vec(ep.v) + ', ' + ep.head_r + ', ' + ep.head_h + ', ' + ep.shaft_r + ', ' + ep.shaft_h + '))');
        } else { // foot：底板（顶面贴立柱底面）
            conLines.push('_add_obj(' + JSON.stringify(ep.name) + ', ' + boxPy(ep.plate) + ')');
        }
    }
    // 主板安装板（与连接件同批：纳入干涉验收与 solids 计数）
    for (const bp of boardParts) {
        if (bp.kind === 'board_plate') {
            let expr = boxPy(bp.box);
            for (const h of bp.holes) expr += '.cut(' + cylPy(h) + ')';
            conLines.push('_add_obj(' + JSON.stringify(bp.name) + ', ' + expr + ')');
        } else if (bp.kind === 'board_tnut') {
            conLines.push('_add_obj(' + JSON.stringify(bp.name) + ', ' + boxPy(bp.box) + '.cut(' + cylPy(bp.hole) + '))');
        } else { // board_standoff
            conLines.push('_add_obj(' + JSON.stringify(bp.name) + ', ' + cylPy(bp) + ')');
        }
    }
    // 对角拉杆（与连接件同批：纳入干涉验收与 solids 计数）
    for (const bp of braces.parts) {
        if (bp.kind === 'brace') {
            const ptsJson = JSON.stringify(bp.points);
            conLines.push('_bp = ' + ptsJson);
            conLines.push('_wire = Part.makePolygon([FreeCAD.Vector(*p) for p in _bp] + [FreeCAD.Vector(*_bp[0])])');
            conLines.push('_shape = Part.Face(_wire).extrude(FreeCAD.Vector(*' + JSON.stringify(bp.axis) + ') * ' + bp.length + ')');
            for (const h of bp.holes) conLines.push('_shape = _shape.cut(' + cylPy(h) + ')');
            conLines.push('_add_obj(' + JSON.stringify(bp.name) + ', _shape)');
        } else if (bp.kind === 'brace_tnut') {
            conLines.push('_add_obj(' + JSON.stringify(bp.name) + ', ' + boxPy(bp.box) + '.cut(' + cylPy(bp.hole) + '))');
        } else { // brace_screw
            const vec = (a) => '[' + a.map((n) => Number(n.toFixed(4))).join(', ') + ']';
            conLines.push('_add_obj(' + JSON.stringify(bp.name) + ', _screw_shape(' + vec(bp.origin) + ', ' + vec(bp.axis) + ', ' + vec(bp.u) + ', ' + vec(bp.v) + ', ' + bp.head_r + ', ' + bp.head_h + ', ' + bp.shaft_r + ', ' + bp.shaft_h + '))');
        }
    }
    const bodyLines = [
        'import FreeCAD, Part, os, json, traceback',
        'def _add_part(name, pts, axis, length):',
        '    wire = Part.makePolygon([FreeCAD.Vector(*p) for p in pts] + [FreeCAD.Vector(*pts[0])])',
        '    face = Part.Face(wire)',
        '    shape = face.extrude(FreeCAD.Vector(*axis) * length)',
        '    obj = doc.addObject("Part::Feature", name)',
        '    obj.Shape = shape',
        '    return obj',
        'def _add_obj(name, shape):',
        '    obj = doc.addObject("Part::Feature", name)',
        '    obj.Shape = shape',
        '    return obj',
        'def _screw_shape(origin, axis, u, v, head_r, head_h, shaft_r, shaft_h):',
        '    _pts = [(0, 0), (head_r, 0), (head_r, head_h), (shaft_r, head_h), (shaft_r, head_h + shaft_h), (0, head_h + shaft_h)]',
        '    _wire = Part.makePolygon([FreeCAD.Vector(_x, _y, 0) for _x, _y in _pts] + [FreeCAD.Vector(0, 0, 0)])',
        '    _rev = Part.Face(_wire).revolve(FreeCAD.Vector(0, 0, 0), FreeCAD.Vector(0, 1, 0), 360)',
        '    _m = FreeCAD.Matrix(u[0], axis[0], v[0], origin[0], u[1], axis[1], v[1], origin[1], u[2], axis[2], v[2], origin[2], 0, 0, 0, 1)',
        '    return _rev.transformShape(_m)',
        `doc = FreeCAD.newDocument(${JSON.stringify(args.name)})`,
        ...partCalls.split('\n'),
        ...conLines,
        'doc.recompute()',
        '_PART_NAMES = ' + JSON.stringify(layout.parts.map((x) => x.name)),
        '_CON_NAMES = ' + JSON.stringify([...connectors.parts.map((x) => x.name), ...extras.parts.map((x) => x.name), ...boardParts.map((x) => x.name), ...braces.parts.map((x) => x.name)]),
        '_ext = [o for o in doc.Objects if o.Name in _PART_NAMES]',
        '_con = [o for o in doc.Objects if o.Name in _CON_NAMES]',
        'bb = None',
        'for _o in _ext:',
        '    _b = _o.Shape.BoundBox',
        '    bb = [_b.XMin, _b.YMin, _b.ZMin, _b.XMax, _b.YMax, _b.ZMax] if bb is None else [min(bb[0], _b.XMin), min(bb[1], _b.YMin), min(bb[2], _b.ZMin), max(bb[3], _b.XMax), max(bb[4], _b.YMax), max(bb[5], _b.ZMax)]',
        '_ext_comp = Part.makeCompound([o.Shape for o in _ext])',
        '_inter = sum(_c.Shape.common(_ext_comp).Volume for _c in _con)',
        `os.makedirs(${JSON.stringify(outPaths.dir)}, exist_ok=True)`,
        `doc.saveAs(${JSON.stringify(outPaths.fcstd)})`,
        `Part.export([o for o in doc.Objects if hasattr(o, "Shape") and o.Shape and o.Shape.Solids], ${JSON.stringify(outPaths.step)})`,
        '_chk = Part.read(' + JSON.stringify(outPaths.step) + ')',
        '_sols = len(_chk.Solids)',
        '_ok = _sols == ' + (layout.parts.length + connectors.parts.length + extras.parts.length + boardParts.length + braces.parts.length) + ' and abs(bb[3] - bb[0] - ' + args.width + ') < 1 and abs(bb[4] - bb[1] - ' + args.depth + ') < 1 and abs(bb[5] - bb[2] - ' + args.height + ') < 1 and _inter < 0.01',
        'print("FRAMECAD_JSON" + json.dumps({"ok": _ok, "doc": doc.Name, "parts": ' + layout.parts.length + ', "connectors": ' + connectors.parts.length + ', "panels": ' + extras.counts.panels + ', "feet": ' + extras.counts.feet + ', "board_parts": ' + boardParts.length + ', "braces": ' + braces.counts.braces + ', "brace_angle_deg": ' + (braces.angle_deg === null ? 'None' : String(braces.angle_deg)) + ', "solids": _sols, "interference": round(_inter, 6), "bbox": [bb[3] - bb[0], bb[4] - bb[1], bb[5] - bb[2]], "fcstd": ' + JSON.stringify(outPaths.fcstd) + ', "step": ' + JSON.stringify(outPaths.step) + '}, ensure_ascii=True))',
    ];
    return 'try:\n' + bodyLines.map((l) => '    ' + l).join('\n') + '\n' +
        'except Exception:\n    print("FRAMECAD_ERR" + json.dumps({"message": traceback.format_exc()}, ensure_ascii=True))\n';
}
