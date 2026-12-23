/**
 * dsh-framecad —— 层板与底脚（v0.3.0，纯函数，可单测）。
 *
 * 层板（shelf='panel'，默认）：只铺搁板层（顶层不铺），板尺寸 (W−2·pw) × D × panel_thickness，
 * 板底贴在 X 梁顶面（z = 层中心 + ph/2），Y 向覆盖完整梁宽、X 向止于立柱内表面——
 * 与型材只贴面不侵入。安装：每根 X 梁两端各 1 个安装点（距梁端面 20mm，节距对齐），
 * 板孔（带间隙）+ 梁顶槽 T 型螺母 + 螺栓（回转台阶，复用 connectors 的 makeScrew 口径）。
 * 底脚：每根立柱底 1 个——方形底板（边 = max(pw, ph) + 20，厚 = 托架板厚），
 * 顶面贴立柱底面（端盖实心，槽只在侧面——不做插槽杆，简化模型）。
 *
 * 几何表示同 connectors.js：box {corner, size}、cyl {origin, axis, radius, height}、
 * screw {origin, axis, u, v, head_r, head_h, shaft_r, shaft_h}。
 */
import { profileDef, profileNames, PITCH_MM } from './profiles.js';
import { connectorParams, CONNECTOR_CLEARANCE_MM, CONNECTOR_SHAFT_UNDER_MM, CONNECTOR_TNUT_HOLE_UNDER_MM } from './connectors.js';

export const SHELF_MODES = Object.freeze(['none', 'panel']);
export const PANEL_DEFAULT_THICKNESS_MM = 18;
/** 安装点距梁端面（mm）：1 个节距，与连接件孔位同口径。 */
export const PANEL_MOUNT_OFFSET_MM = 20;

const r4 = (n) => Number(n.toFixed(4));

/** 螺栓回转用的正交基（与 connectors.js 同口径）。 */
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
 * 计算层板 / 安装件 / 底脚。shelf='none' 时只出底脚。
 * 返回 { parts: [{name, kind, ...}], counts }：
 *  kind 'panel' → {box, holes}；'panel_tnut' → {box, hole}；
 *  'panel_screw' → 回转台阶参数；'foot' → {plate}。
 */
export function computePanels(args, layout) {
    const p = profileDef(args.profile);
    if (!p) throw new Error('未知型材截面: ' + String(args.profile) + '（可选 ' + profileNames().join(' / ') + '）');
    const cp = connectorParams(args.profile);
    const shelf = args.shelf ?? 'panel';
    const thickness = args.panel_thickness ?? PANEL_DEFAULT_THICKNESS_MM;
    const pw = p.w, ph = p.h;
    const holeR = cp.hole_dia / 2 + CONNECTOR_CLEARANCE_MM;
    const tnutHoleR = cp.hole_dia / 2 - CONNECTOR_TNUT_HOLE_UNDER_MM;
    const screwR = cp.hole_dia / 2 - CONNECTOR_SHAFT_UNDER_MM;
    const parts = [];
    let nPanel = 0, nTnut = 0, nScrew = 0, nFoot = 0;

    if (shelf === 'panel') {
        for (const tier of layout.tiers) {
            if (tier.kind !== 'shelf') continue; // 顶层不铺板
            const zBot = tier.z + ph / 2; // 板底 = X 梁顶面
            const zTop = zBot + thickness;
            const panel = {
                name: 'Panel_' + ++nPanel,
                kind: 'panel',
                box: { corner: [-(args.width / 2 - pw), -args.depth / 2, zBot], size: [args.width - 2 * pw, args.depth, thickness] },
                holes: [],
            };
            for (const sy of [-1, 1]) {
                const beamY = sy * (args.depth / 2 - ph / 2);
                for (const sx of [-1, 1]) {
                    const hx = sx * (args.width / 2 - pw - PANEL_MOUNT_OFFSET_MM);
                    panel.holes.push({ origin: [hx, beamY, zTop + 0.5], axis: [0, 0, -1], radius: holeR, height: thickness + 1 });
                    parts.push({
                        name: 'PanelTnut_' + ++nTnut, kind: 'panel_tnut',
                        box: { corner: [hx - 10, beamY - cp.slot_w / 2, zBot - cp.slot_depth], size: [20, cp.slot_w, cp.slot_depth] },
                        hole: { origin: [hx, beamY, zBot + 0.5], axis: [0, 0, -1], radius: tnutHoleR, height: cp.slot_depth + 1 },
                    });
                    parts.push({
                        name: 'PanelScrew_' + ++nScrew, kind: 'panel_screw',
                        ...makeScrew([hx, beamY, zTop + 3], [0, 0, -1], screwR + 2, 3, screwR, thickness + cp.slot_depth),
                    });
                }
            }
            parts.push(panel);
        }
    }
    // 底脚：每根立柱底 1 个（立柱长 height，底面 z=0）
    const footSide = Math.max(pw, ph) + 20;
    for (const post of layout.parts.filter((x) => x.kind === 'post')) {
        parts.push({
            name: 'Foot_' + ++nFoot, kind: 'foot',
            plate: { corner: [post.x - footSide / 2, post.y - footSide / 2, -cp.plate_t], size: [footSide, footSide, cp.plate_t] },
        });
    }
    return {
        parts,
        counts: { panels: nPanel, t_nuts: nTnut, screws: nScrew, feet: nFoot, thickness_mm: shelf === 'panel' ? thickness : null },
    };
}
