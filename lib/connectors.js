/**
 * dsh-framecad —— 连接件简化模型库（v0.2.0，纯函数，可单测）。
 *
 * 简化模型口径（不追求厂商实物外观，只保证孔位节距与干涉判据）：
 *  - 角托架：两块板贴在型材外侧面，L 形（梁臂沿梁轴 + 立柱臂沿 Z），
 *    每臂 2 个孔，孔位距梁端面 / 层中心为 20mm 节距倍数。
 *  - T 型螺母：长 20mm（1 节距）的小块，截面恰填满槽口（slot_w × slot_depth），
 *    孔轴沿槽深方向，与螺栓同轴。
 *  - 螺栓：圆柱杆 + 圆盘头，杆长 = 板厚 + 槽深，穿过托架孔进入 T 型螺母孔。
 * 全部连接件只与型材「贴面」或「填槽」，不侵入型材实体——生成脚本里用
 * common() 体积求和验收干涉 < 0.01 mm³。
 *
 * 几何表示（供 frame.js 发 Python）：
 *  - box: {corner, size}（Part.makeBox 的角点 + 边长）
 *  - cyl: {origin, axis, radius, height}（Part.makeCylinder 的基点 + 轴 + 半径 + 高）
 *  - screw: {origin, axis, u, v, head_r, head_h, shaft_r, shaft_h}（台阶剖面绕轴回转成形；
 *    fuse 两个同轴圆柱在 OCCT 里会留下 2 个 solid，回转才是单 solid）
 * 托架 = 2 个 box fuse 后 cut 4 个孔；T 型螺母 = 1 个 box cut 1 个孔；
 * 螺栓 = 回转台阶。每件一个 Part::Feature（1 个 solid）。
 */
import { profileDef, profileNames, PITCH_MM } from './profiles.js';

/** 角托架臂长（mm）：3 个节距。 */
export const CONNECTOR_ARM_MM = 60;
/** 每臂孔数。 */
export const CONNECTOR_HOLES_PER_ARM = 2;
/** 孔距参考面（梁端面 / 层中心）的节距偏移（mm）。 */
export const CONNECTOR_HOLE_OFFSETS = [20, 40];
/** T 型螺母沿型材轴向长度（mm）：1 个节距。 */
export const CONNECTOR_TNUT_LEN_MM = 20;
/** 孔径相对螺栓的间隙半径（mm）。 */
export const CONNECTOR_CLEARANCE_MM = 0.25;
/** 螺栓杆半径比公称小（mm）：保证与 T 型螺母孔有间隙、且不大于槽半宽。 */
export const CONNECTOR_SHAFT_UNDER_MM = 0.3;
/** T 型螺母孔半径比公称小（mm）：须 < 槽半宽（40 系列 M8：3.9 < 4.0），否则孔切穿侧面把螺母切成两半。 */
export const CONNECTOR_TNUT_HOLE_UNDER_MM = 0.1;
/** 托架两板在接缝处重叠（mm），保证 fuse 成单个 solid。 */
export const CONNECTOR_SEAM_OVERLAP_MM = 2;

const r4 = (n) => Number(n.toFixed(4));

/** 螺栓回转用的正交基：u ⊥ axis，v = u × axis（本地 X→u、Y→axis、Z→v）。 */
function screwFrame(axis) {
    const ref = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    let u = cross(axis, ref);
    const len = Math.hypot(...u);
    u = u.map((x) => r4(x / len));
    return { u, v: cross(u, axis).map(r4) };
}

/** 螺栓：origin = 头外表面中心点，axis = 头→杆方向（指向型材内部）。 */
function makeScrew(origin, axis, headR, headH, shaftR, shaftH) {
    const { u, v } = screwFrame(axis);
    return { origin, axis, u, v, head_r: headR, head_h: headH, shaft_r: shaftR, shaft_h: shaftH };
}

/**
 * 连接件参数（按截面系列）：20 系列（槽宽 6）板厚 4mm、M5；
 * 40 系列（槽宽 8）板厚 6mm、M8。
 */
export function connectorParams(profileName) {
    const p = profileDef(profileName);
    if (!p) throw new Error('未知型材截面: ' + String(profileName) + '（可选 ' + profileNames().join(' / ') + '）');
    const m = /^M(\d+)$/.exec(p.bolt);
    if (!m) throw new Error('截面 ' + p.name + ' 的螺栓规格无法解析: ' + p.bolt);
    return {
        profile: p.name,
        arm: CONNECTOR_ARM_MM,
        plate_t: p.slot_w >= 8 ? 6 : 4,
        hole_dia: Number(m[1]),
        clearance: CONNECTOR_CLEARANCE_MM,
        tnut_len: CONNECTOR_TNUT_LEN_MM,
        bolt: p.bolt,
        slot_w: p.slot_w,
        slot_depth: p.slot_depth,
        pitch: PITCH_MM,
    };
}

/**
 * 一个接头（梁端 × 立柱）的连接件：1 角托架 + 4 T 型螺母 + 4 螺栓。
 * kind 'x'：X 梁端（梁轴 X，端面 x = sx×(W/2−pw)，贴面 = 外侧 Y 面）；
 * kind 'y'：Y 梁端（梁轴 Y，端面 y = sy×(D/2−ph)，贴面 = 外侧 X 面）。
 * sx / sy：立柱所在的象限（±1）；z：层中心高。
 * 返回 { joint, parts }（parts 带全局序号由调用方补 name）。
 */
function jointParts(params, { width: W, depth: D }, kind, sx, sy, z) {
    const p = profileDef(params.profile);
    const pw = p.w, ph = p.h;
    const t = params.plate_t;
    const holeR = params.hole_dia / 2 + params.clearance;                    // 托架孔（带间隙）
    const tnutHoleR = params.hole_dia / 2 - CONNECTOR_TNUT_HOLE_UNDER_MM;   // T 型螺母孔（< 槽半宽）
    const screwR = params.hole_dia / 2 - CONNECTOR_SHAFT_UNDER_MM;          // 螺栓杆（< T 型螺母孔）
    const boxes = [];
    const holes = [];
    const tnuts = [];
    const screws = [];
    const holePos = []; // {along, lateral}：沿梁轴的孔位（梁端面偏移）与层中心偏移，供单测核节距

    if (kind === 'x') {
        const endX = sx * (W / 2 - pw);          // 梁端面
        const postCx = sx * (W / 2 - pw / 2);    // 立柱 X 中心
        const faceY = sy * D / 2;                // 外侧 Y 面
        const y0 = sy > 0 ? faceY : faceY - t;   // 托架板 Y 角点
        const yIn = sy > 0 ? faceY + t : faceY - t; // 板外表面
        const axisY = [0, -sy, 0];
        // 梁臂板：沿 X 从梁端面内伸 arm，再重叠 seam 进立柱侧；宽 = ph（与梁同深）
        boxes.push({
            corner: [sx > 0 ? endX - params.arm + CONNECTOR_SEAM_OVERLAP_MM : endX - CONNECTOR_SEAM_OVERLAP_MM, y0, z - ph / 2],
            size: [params.arm, t, ph],
        });
        // 立柱臂板：X 居中于立柱，Z 以层中心为中伸 arm
        boxes.push({ corner: [postCx - pw / 2, y0, z - params.arm / 2], size: [pw, t, params.arm] });
        for (const off of CONNECTOR_HOLE_OFFSETS) {
            const hx = endX - sx * off;
            holes.push({ origin: [hx, yIn, z], axis: axisY, radius: holeR, height: t + 1 });
            holePos.push({ along: off, lateral: 0 });
            tnuts.push({
                box: { corner: [hx - params.tnut_len / 2, sy > 0 ? faceY - params.slot_depth : faceY, z - params.slot_w / 2], size: [params.tnut_len, params.slot_depth, params.slot_w] },
                hole: { origin: [hx, sy > 0 ? faceY + 0.5 : faceY - 0.5, z], axis: axisY, radius: tnutHoleR, height: params.slot_depth + 1 },
            });
            screws.push(makeScrew([hx, sy > 0 ? yIn + 3 : yIn - 3, z], axisY, screwR + 2, 3, screwR, t + params.slot_depth));
        }
        for (const dz of [-PITCH_MM, PITCH_MM]) {
            const hz = z + dz;
            holes.push({ origin: [postCx, yIn, hz], axis: axisY, radius: holeR, height: t + 1 });
            holePos.push({ along: 0, lateral: dz });
            tnuts.push({
                box: { corner: [postCx - params.slot_w / 2, sy > 0 ? faceY - params.slot_depth : faceY, hz - params.tnut_len / 2], size: [params.slot_w, params.slot_depth, params.tnut_len] },
                hole: { origin: [postCx, sy > 0 ? faceY + 0.5 : faceY - 0.5, hz], axis: axisY, radius: tnutHoleR, height: params.slot_depth + 1 },
            });
            screws.push(makeScrew([postCx, sy > 0 ? yIn + 3 : yIn - 3, hz], axisY, screwR + 2, 3, screwR, t + params.slot_depth));
        }
    } else { // kind === 'y'
        const endY = sy * (D / 2 - ph);          // 梁端面
        const postCy = sy * (D / 2 - ph / 2);    // 立柱 Y 中心
        const faceX = sx * W / 2;                // 外侧 X 面
        const x0 = sx > 0 ? faceX : faceX - t;   // 托架板 X 角点
        const xIn = sx > 0 ? faceX + t : faceX - t; // 板外表面
        const axisX = [-sx, 0, 0];
        // 梁臂板：沿 Y 从梁端面内伸 arm，再重叠 seam 进立柱侧
        boxes.push({
            corner: [x0, sy > 0 ? endY - params.arm + CONNECTOR_SEAM_OVERLAP_MM : endY - CONNECTOR_SEAM_OVERLAP_MM, z - ph / 2],
            size: [t, params.arm, ph],
        });
        // 立柱臂板：Y 居中于立柱，Z 以层中心为中伸 arm
        boxes.push({ corner: [x0, postCy - ph / 2, z - params.arm / 2], size: [t, ph, params.arm] });
        for (const off of CONNECTOR_HOLE_OFFSETS) {
            const hy = endY - sy * off;
            holes.push({ origin: [xIn, hy, z], axis: axisX, radius: holeR, height: t + 1 });
            holePos.push({ along: off, lateral: 0 });
            tnuts.push({
                box: { corner: [sx > 0 ? faceX - params.slot_depth : faceX, hy - params.tnut_len / 2, z - params.slot_w / 2], size: [params.slot_depth, params.tnut_len, params.slot_w] },
                hole: { origin: [sx > 0 ? faceX + 0.5 : faceX - 0.5, hy, z], axis: axisX, radius: tnutHoleR, height: params.slot_depth + 1 },
            });
            screws.push(makeScrew([sx > 0 ? xIn + 3 : xIn - 3, hy, z], axisX, screwR + 2, 3, screwR, t + params.slot_depth));
        }
        for (const dz of [-PITCH_MM, PITCH_MM]) {
            const hz = z + dz;
            holes.push({ origin: [xIn, postCy, hz], axis: axisX, radius: holeR, height: t + 1 });
            holePos.push({ along: 0, lateral: dz });
            tnuts.push({
                box: { corner: [sx > 0 ? faceX - params.slot_depth : faceX, postCy - params.slot_w / 2, hz - params.tnut_len / 2], size: [params.slot_depth, params.slot_w, params.tnut_len] },
                hole: { origin: [sx > 0 ? faceX + 0.5 : faceX - 0.5, postCy, hz], axis: axisX, radius: tnutHoleR, height: params.slot_depth + 1 },
            });
            screws.push(makeScrew([sx > 0 ? xIn + 3 : xIn - 3, postCy, hz], axisX, screwR + 2, 3, screwR, t + params.slot_depth));
        }
    }
    return {
        joint: { kind, sx, sy, z: r4(z), holePos },
        bracket: { boxes, holes },
        tnuts,
        screws,
    };
}

/**
 * 计算全框架连接件：每层 4 根梁 × 2 端 = 8 个接头。
 * 返回 { parts: [{name, kind, ...}], joints, counts }：
 *  kind 'bracket' → {boxes, holes}；'tnut' → {box, hole}；'screw' → 回转台阶参数。
 */
export function computeConnectors(args, layout) {
    const params = connectorParams(args.profile);
    const parts = [];
    const joints = [];
    let nBracket = 0, nTnut = 0, nScrew = 0;
    for (const tier of layout.tiers) {
        for (const [kind, sx, sy] of [
            ['x', -1, -1], ['x', -1, 1], ['x', 1, -1], ['x', 1, 1],
            ['y', -1, -1], ['y', -1, 1], ['y', 1, -1], ['y', 1, 1],
        ]) {
            const j = jointParts(params, args, kind, sx, sy, tier.z);
            joints.push(j.joint);
            parts.push({ name: 'Bracket_' + ++nBracket, kind: 'bracket', boxes: j.bracket.boxes, holes: j.bracket.holes });
            for (const tn of j.tnuts) parts.push({ name: 'Tnut_' + ++nTnut, kind: 'tnut', box: tn.box, hole: tn.hole });
            for (const sc of j.screws) parts.push({ name: 'Screw_' + ++nScrew, kind: 'screw', ...sc });
        }
    }
    return {
        parts, joints,
        counts: {
            joints: joints.length,
            brackets: nBracket,
            t_nuts: nTnut,
            screws: nScrew,
            per_joint: { brackets: 1, t_nuts: CONNECTOR_HOLES_PER_ARM * 2, screws: CONNECTOR_HOLES_PER_ARM * 2 },
        },
    };
}

/** 孔位节距自检：所有孔距参考面为 20mm 倍数且 ≥ 槽深（生成时调用，失败抛错）。 */
export function assertPitchAlignment(connectors, profileName) {
    const p = profileDef(profileName);
    for (const j of connectors.joints)
        for (const h of j.holePos) {
            const d = Math.abs(h.along || h.lateral);
            if (d % PITCH_MM !== 0 || d < p.slot_depth)
                throw new Error('连接件孔位节距不对齐: 接头 ' + JSON.stringify(j) + ' 孔距 ' + d + 'mm');
        }
    return true;
}
