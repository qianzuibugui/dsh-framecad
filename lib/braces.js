/**
 * dsh-framecad —— 对角拉杆与载荷分级（v0.5.0，纯函数，可单测）。
 *
 * load_class（light / general / heavy，默认 general）→ 拉杆策略：
 *  - light：off（不撑）；
 *  - general：auto——height > BRACE_AUTO_HEIGHT_MM（1200）时 on；
 *  - heavy：on（恒撑）。
 * 另给截面系列建议（light→20 / general→40 / heavy→45），仅报告不自动应用。
 *
 * 拉杆几何（启用时后侧外面 1 根对角，规格冻结见 docs/PLAN.md v0.5.0）：
 *  - 截面同框架型材：w 沿 Y（向外）、h 垂直轴位于 XZ 面；背面贴包络后表面
 *    y = D/2（立柱外表面），杆体 y ∈ [D/2, D/2 + w]。外面方案与层板（y ≤ D/2
 *    全深）/ 主板安装板（前侧）/ 底脚（z ≤ 0）天然避让。
 *  - 轴端点在两后立柱中心线：A = (−(W/2 − pw/2), zA)、B = (+(W/2 − pw/2), zB)；
 *    zA = ph、zB = H − 2·ph（均 20mm 节距对齐）。角度 θ = atan2(zB−zA, W−pw)；
 *    超出 [30°, 45°] 仅 ⚠ 建议（角度由 W/H 决定，几何上不可强制）。
 *  - 端部连接（简化口径）：每端 1 T 型螺母（恰填立柱外侧 Y 面槽）+ 1 同轴螺栓；
 *    螺栓孔 = 与轴端点同心的半圆槽口（开口在端面；实物为每端 2 螺栓 + 端部配件）。
 *    螺栓 X = 立柱中心线（T 型螺母须进槽），Z = 轴端点高。
 *  - 净空校验（违反即错）：端面 Z 半展 ext = (h/2)·cosθ；
 *    zA − ext ≥ 0；zA + ext ≤ 最低层梁底；zB − ext ≥ 顶下邻层梁顶；zB + ext ≤ H − ph；
 *    zB − zA ≥ ph（太矮不撑）。
 *
 * 边界（冻结）：只做几何存在性与净空粗判，不做挠度 / 扭矩 / 屈曲校核。
 *
 * 几何表示同 connectors.js：box {corner, size}、cyl {origin, axis, radius, height}、
 * screw {origin, axis, u, v, head_r, head_h, shaft_r, shaft_h}；
 * 拉杆杆件 = 3D 截面顶点 points + axis + length（复用 frame.js 多边形拉伸口径）+ holes。
 */
import { profileDef, profileNames, profilePoints } from './profiles.js';
import { connectorParams, CONNECTOR_CLEARANCE_MM, CONNECTOR_SHAFT_UNDER_MM, CONNECTOR_TNUT_HOLE_UNDER_MM, CONNECTOR_TNUT_LEN_MM } from './connectors.js';

export const LOAD_CLASSES = Object.freeze(['light', 'general', 'heavy']);
export const LOAD_CLASS_DEFAULT = 'general';
/** general 自动加撑的高度阈值（mm）。 */
export const BRACE_AUTO_HEIGHT_MM = 1200;
/** 推荐角度区间（度）：仅建议，超出给 ⚠ 不拒绝。 */
export const BRACE_ANGLE_MIN_DEG = 30;
export const BRACE_ANGLE_MAX_DEG = 45;
/** 截面系列建议：light→20 / general→40 / heavy→45（仅报告）。 */
export const RECOMMENDED_SERIES = Object.freeze({ light: '20', general: '40', heavy: '45' });

const r4 = (n) => Number(n.toFixed(4));

/** 截面系列：45 系列（w ≥ 45 且槽宽 8）/ 40 系列（槽宽 8）/ 其余 20 系列。 */
export function profileSeries(name) {
    const p = profileDef(name);
    if (!p) return null;
    if (p.slot_w >= 8 && p.w >= 45) return '45';
    if (p.slot_w >= 8) return '40';
    return '20';
}

/** 拉杆策略：'on' | 'off'（light=off；general=auto@>1200；heavy=on）。 */
export function bracePolicy(loadClass, height) {
    if (loadClass === 'heavy') return 'on';
    if (loadClass === 'light') return 'off';
    return Number(height) > BRACE_AUTO_HEIGHT_MM ? 'on' : 'off';
}

function policyReason(loadClass, height) {
    if (loadClass === 'heavy') return 'heavy 恒加撑';
    if (loadClass === 'light') return 'light 不加撑';
    return Number(height) > BRACE_AUTO_HEIGHT_MM
        ? 'height > ' + BRACE_AUTO_HEIGHT_MM + 'mm 自动加撑'
        : 'height ≤ ' + BRACE_AUTO_HEIGHT_MM + 'mm 无需加撑';
}

/**
 * 拉杆几何 + 净空校验（纯函数；层中心线公式与 computeLayout 同源）。
 * 返回 { ok, errors, xA, xB, xSpan, zA, zB, zSpan, theta_deg, length_mm, ext }。
 */
export function braceGeometry(args) {
    const p = profileDef(args.profile);
    if (!p) return { ok: false, errors: ['未知型材截面: ' + String(args.profile) + '（可选 ' + profileNames().join(' / ') + '）'] };
    const pw = p.w, ph = p.h;
    const W = args.width, H = args.height;
    const xA = -(W / 2 - pw / 2), xB = W / 2 - pw / 2; // 后立柱中心线
    const xSpan = W - pw;
    const zA = ph, zB = H - 2 * ph;
    const zSpan = zB - zA;
    const errors = [];
    if (zSpan < ph) errors.push('高度太矮放不下对角拉杆（端点落差 ' + zSpan + 'mm < 型材高 ' + ph + 'mm）');
    const theta = zSpan > 0 ? Math.atan2(zSpan, xSpan) : 0;
    const ext = (p.h / 2) * Math.cos(theta); // 端面 Z 半展
    const tiers = [];
    for (let i = 1; i <= args.levels + 1; i++)
        tiers.push(i === args.levels + 1 ? H - ph / 2 : ph / 2 + (H - ph) * i / (args.levels + 1));
    if (errors.length === 0) {
        if (zA - ext < -1e-9) errors.push('拉杆下端伸出立柱底（zA ' + zA + ' − 半展 ' + ext.toFixed(2) + ' < 0）');
        if (zA + ext > tiers[0] - ph / 2 + 1e-9) errors.push('拉杆下端与最低层梁干涉（端面顶 ' + (zA + ext).toFixed(2) + ' > 梁底 ' + (tiers[0] - ph / 2).toFixed(2) + '）');
        const prevZ = tiers[tiers.length - 2];
        if (zB - ext < prevZ + ph / 2 - 1e-9) errors.push('拉杆上端与顶下邻层梁干涉（端面底 ' + (zB - ext).toFixed(2) + ' < 梁顶 ' + (prevZ + ph / 2).toFixed(2) + '）');
        if (zB + ext > H - ph + 1e-9) errors.push('拉杆上端与顶层梁干涉（端面顶 ' + (zB + ext).toFixed(2) + ' > 梁底 ' + (H - ph) + '）');
    }
    return {
        ok: errors.length === 0, errors,
        xA, xB, xSpan, zA, zB, zSpan,
        theta_deg: Number(((theta * 180) / Math.PI).toFixed(2)),
        length_mm: Number(Math.hypot(xSpan, zSpan).toFixed(2)),
        ext: r4(ext),
    };
}

/** 螺栓回转用正交基（与 connectors.js / panels.js 同口径）。 */
function screwFrame(axis) {
    const ref = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    let u = cross(axis, ref);
    const len = Math.hypot(...u);
    u = u.map((x) => r4(x / len));
    return { u, v: cross(u, axis).map(r4) };
}

function makeScrew(origin, axis, headR, headH, shaftR, shaftH) {
    const { u, v } = screwFrame(axis);
    return { origin, axis, u, v, head_r: headR, head_h: headH, shaft_r: shaftR, shaft_h: shaftH };
}

/**
 * 计算对角拉杆。返回 { parts, counts, enabled, policy, reason, load_class,
 * recommended_series, angle_deg, length_mm }：
 *  kind 'brace' → {points, axis, length, holes}；'brace_tnut' → {box, hole}；
 *  'brace_screw' → 回转台阶参数。off 时 parts 为空、angle_deg / length_mm 为 null。
 */
export function computeBraces(args, layout) {
    const loadClass = args.load_class ?? LOAD_CLASS_DEFAULT;
    const policy = bracePolicy(loadClass, args.height);
    const base = {
        enabled: policy === 'on',
        policy,
        reason: policyReason(loadClass, args.height),
        load_class: loadClass,
        recommended_series: RECOMMENDED_SERIES[loadClass] ?? null,
        angle_deg: null,
        length_mm: null,
    };
    if (!base.enabled)
        return { parts: [], counts: { braces: 0, t_nuts: 0, screws: 0 }, ...base };
    const g = braceGeometry(args);
    if (!g.ok) throw new Error('拉杆几何校验失败: ' + g.errors.join('；'));
    const p = profileDef(args.profile);
    const cp = connectorParams(args.profile);
    const D = args.depth;
    const theta = Math.atan2(g.zSpan, g.xSpan); // 精确角（theta_deg 是报告用舍入值）
    const cosT = Math.cos(theta), sinT = Math.sin(theta);
    const holeR = cp.hole_dia / 2 + CONNECTOR_CLEARANCE_MM;
    const tnutHoleR = cp.hole_dia / 2 - CONNECTOR_TNUT_HOLE_UNDER_MM;
    const screwR = cp.hole_dia / 2 - CONNECTOR_SHAFT_UNDER_MM;
    // 截面顶点：P = A + (w/2 + px)·ŷ + py·ĥ，ĥ = (−sinθ, 0, cosθ) ⊥ 轴；拉伸沿 â = (cosθ, 0, sinθ)。
    // 顶点 / 轴 / 长度保持全精度：toFixed 舍入会让顶点偏离旋转平面 ~1e-4，超过 OCCT 平面度容差（1e-7），
    // Part.Face 会报 "Failed to create face from wire"（整数坐标的立柱 / 横梁不受影响——舍入是精确的）。
    const length = Math.hypot(g.xSpan, g.zSpan);
    const points = profilePoints(args.profile).map(([px, py]) => [
        g.xA - py * sinT,
        D / 2 + p.w / 2 + px,
        g.zA + py * cosT,
    ]);
    const parts = [];
    // 螺栓孔：与轴端点同心的半圆槽口（轴向 Y，穿杆件全深 + 余量）
    const ends = [[g.xA, g.zA], [g.xB, g.zB]];
    const holes = ends.map(([hx, hz]) => ({
        origin: [hx, D / 2 + p.w + 0.5, hz],
        axis: [0, -1, 0], radius: holeR, height: p.w + 1,
    }));
    parts.push({ name: 'Brace_1', kind: 'brace', points, axis: [cosT, 0, sinT], length, holes });
    // 每端 1 T 型螺母（恰填立柱外侧 Y 面槽）+ 1 同轴螺栓
    let nT = 0, nS = 0;
    for (const [hx, hz] of ends) {
        parts.push({
            name: 'BraceTnut_' + ++nT, kind: 'brace_tnut',
            box: { corner: [hx - cp.slot_w / 2, D / 2 - cp.slot_depth, hz - CONNECTOR_TNUT_LEN_MM / 2], size: [cp.slot_w, cp.slot_depth, CONNECTOR_TNUT_LEN_MM] },
            hole: { origin: [hx, D / 2 + 0.5, hz], axis: [0, -1, 0], radius: tnutHoleR, height: cp.slot_depth + 1 },
        });
        parts.push({
            name: 'BraceScrew_' + ++nS, kind: 'brace_screw',
            ...makeScrew([hx, D / 2 + p.w + 3, hz], [0, -1, 0], screwR + 2, 3, screwR, p.w + cp.slot_depth),
        });
    }
    return {
        parts,
        counts: { braces: 1, t_nuts: nT, screws: nS },
        ...base,
        angle_deg: g.theta_deg,
        length_mm: g.length_mm,
    };
}
