/**
 * dsh-framecad —— 主板安装板（v0.4.0 PC 机箱模式，纯函数，可单测）。
 *
 * 开放式机架实战做法（嘉立创 XM009282 等）：主板不直装型材，用安装板/导轨
 * 承托，支架 + T 型螺母进槽。这里做简化版：竖直安装板（XZ 平面，贴前侧 X 梁
 * 内表面）+ 支架（圆柱，沿 Y 穿板孔进梁内槽 T 型螺母）。板孔与支架 x 位置
 * 按 20mm 节距对齐（距板边 = 板宽/2 − 30.5 标准孔边距后吸附到节距），
 * 支架行取板高范围内的各层梁中心线。主板本体不建模（用标准铜柱固定到板上）。
 *
 * 几何表示同 connectors.js：box {corner, size}、cyl {origin, axis, radius, height}。
 */
import { profileDef, profileNames, PITCH_MM } from './profiles.js';
import { connectorParams } from './connectors.js';

/** 主板规格（mm，Intel ATX / mATX / Mini-ITX 标准板尺寸；孔边距 30.5mm 为 ATX 通则）。 */
export const FORM_FACTORS = Object.freeze({
    atx: Object.freeze({ name: 'atx', width: 305, height: 244, hole_edge: 30.5 }),
    matx: Object.freeze({ name: 'matx', width: 244, height: 244, hole_edge: 30.5 }),
    itx: Object.freeze({ name: 'itx', width: 170, height: 170, hole_edge: 30.5 }),
});
export const BOARD_MODES = Object.freeze(['none', 'atx', 'matx', 'itx']);
export const BOARD_PLATE_THICKNESS_MM = 3;
export const BOARD_STANDOFF_RADIUS_MM = 2.5;
export const BOARD_STANDOFF_PROTRUDE_MM = 10; // 支架自板前表面伸出（主板铜柱侧）

const r4 = (n) => Number(n.toFixed(4));

export function formFactor(name) {
    return FORM_FACTORS[String(name ?? '').trim()] ?? null;
}

/** 支架 x 位置：距板边 hole_edge 后吸附到 20mm 节距。 */
export function boardStandoffX(boardWidth, holeEdge) {
    const v = boardWidth / 2 - holeEdge;
    const snapped = Math.round(v / PITCH_MM) * PITCH_MM;
    return Math.max(PITCH_MM, Math.min(snapped, boardWidth / 2 - PITCH_MM));
}

/**
 * 计算主板安装板：板底对准最低层梁中心线，支架行 = 板高范围内的层中心线。
 * 返回 { parts: [{name, kind, ...}], counts }：
 *  kind 'board_plate' → {box, holes}；'board_tnut' → {box, hole}；'board_standoff' → cyl。
 */
export function computeMotherboard(args, layout) {
    if ((args.board ?? 'none') === 'none')
        return { parts: [], counts: { form_factor: null, width: null, height: null, t_nuts: 0, standoffs: 0 } };
    const ff = formFactor(args.board);
    if (!ff) throw new Error('未知主板规格: ' + String(args.board) + '（可选 ' + BOARD_MODES.join(' / ') + '）');
    const p = profileDef(args.profile);
    if (!p) throw new Error('未知型材截面: ' + String(args.profile) + '（可选 ' + profileNames().join(' / ') + '）');
    const cp = connectorParams(args.profile);
    const bottomZ = layout.tiers[0].z;
    const boardTop = bottomZ + ff.height;
    const rows = layout.tiers.filter((t) => t.z <= boardTop + 1e-9);
    const yFace = -(args.depth / 2 - p.h); // 前侧 X 梁内表面
    const sx = boardStandoffX(ff.width, ff.hole_edge);
    const standoffR = BOARD_STANDOFF_RADIUS_MM;
    const tnutHoleR = standoffR + 0.2;
    const parts = [];
    const plate = {
        name: 'BoardPlate_1', kind: 'board_plate',
        // 板贴梁内表面朝中心一侧：y ∈ [yFace, yFace + 板厚]（梁体在 y ≤ yFace）
        box: { corner: [-ff.width / 2, yFace, bottomZ], size: [ff.width, BOARD_PLATE_THICKNESS_MM, ff.height] },
        holes: [],
    };
    let nTnut = 0, nStandoff = 0;
    for (const row of rows) {
        for (const hx of [-sx, sx]) {
            plate.holes.push({ origin: [hx, yFace + BOARD_PLATE_THICKNESS_MM + 0.5, row.z], axis: [0, -1, 0], radius: standoffR + 0.25, height: BOARD_PLATE_THICKNESS_MM + 1 });
            parts.push({
                name: 'BoardTnut_' + ++nTnut, kind: 'board_tnut',
                box: { corner: [hx - 10, yFace - cp.slot_depth, row.z - cp.slot_w / 2], size: [20, cp.slot_depth, cp.slot_w] },
                hole: { origin: [hx, yFace + 0.5, row.z], axis: [0, -1, 0], radius: tnutHoleR, height: cp.slot_depth + 1 },
            });
            parts.push({
                name: 'BoardStandoff_' + ++nStandoff, kind: 'board_standoff',
                // 自板面（朝中心）伸出 10mm，穿板孔止于 T 型螺母（同轴）
                origin: [hx, yFace + BOARD_PLATE_THICKNESS_MM + BOARD_STANDOFF_PROTRUDE_MM, row.z],
                axis: [0, -1, 0], radius: standoffR,
                height: BOARD_PLATE_THICKNESS_MM + BOARD_STANDOFF_PROTRUDE_MM + cp.slot_depth,
            });
        }
    }
    parts.push(plate);
    return {
        parts,
        counts: { form_factor: ff.name, width: ff.width, height: ff.height, t_nuts: nTnut, standoffs: nStandoff },
    };
}
