/**
 * dsh-framecad —— 铝型材截面库（JIS H 4100 / 工业 20 系列通则）。
 *
 * 每个截面：外形 w×h、槽宽 slot_w、槽深 slot_depth、壁厚 wall、螺栓规格 bolt、
 * 线密度 line_density（kg/m）。截面轮廓 = 外矩形四边各开一个居中矩形槽
 * （与厂商 DXF 的 T 槽轮廓同形：槽宽 6/8mm、20mm 节距通则）。
 *
 * profilePoints() 返回轮廓顶点（XY 平面，中心原点，逆时针），供脚本生成
 * Part.makePolygon + Face 拉伸；纯函数可单测。
 */
export const PROFILE_LIBRARY = Object.freeze({
    '2020': Object.freeze({ name: '2020', w: 20, h: 20, slot_w: 6, slot_depth: 4, wall: 2, bolt: 'M5', line_density: 0.52 }),
    '2040': Object.freeze({ name: '2040', w: 20, h: 40, slot_w: 6, slot_depth: 4, wall: 2, bolt: 'M5', line_density: 1.04 }),
    '2060': Object.freeze({ name: '2060', w: 20, h: 60, slot_w: 6, slot_depth: 4, wall: 2, bolt: 'M5', line_density: 1.56 }),
    '4040': Object.freeze({ name: '4040', w: 40, h: 40, slot_w: 8, slot_depth: 6, wall: 3, bolt: 'M8', line_density: 1.6 }),
    '4545': Object.freeze({ name: '4545', w: 45, h: 45, slot_w: 8, slot_depth: 6, wall: 3, bolt: 'M8', line_density: 2.05 }),
    '4080': Object.freeze({ name: '4080', w: 40, h: 80, slot_w: 8, slot_depth: 6, wall: 3, bolt: 'M8', line_density: 2.66 }),
});

/** 标准孔距节距（mm）：T 型螺母 / 连接件孔位按 20mm 节距对齐。 */
export const PITCH_MM = 20;

export function profileDef(name) {
    return PROFILE_LIBRARY[String(name ?? '').trim()] ?? null;
}

export function profileNames() {
    return Object.keys(PROFILE_LIBRARY);
}

/**
 * 生成截面轮廓顶点（[x, y]，中心原点，逆时针）。
 * 四边各一个居中矩形槽：槽宽 slot_w、深 slot_depth。
 * 校验：槽宽 < 边长、槽深 < 边长/2，否则抛错。
 */
export function profilePoints(name) {
    const p = profileDef(name);
    if (!p) throw new Error('未知型材截面: ' + String(name) + '（可选 ' + profileNames().join(' / ') + '）');
    const { w, h, slot_w, slot_depth } = p;
    if (slot_w >= Math.min(w, h)) throw new Error('槽宽 ' + slot_w + ' ≥ 最小边长 ' + Math.min(w, h));
    if (slot_depth >= Math.min(w, h) / 2) throw new Error('槽深 ' + slot_depth + ' ≥ 最小边长一半');
    const x0 = -w / 2, x1 = w / 2, y0 = -h / 2, y1 = h / 2;
    const sx = slot_w / 2; // 槽半宽
    // 逆时针：下边（左→右，槽朝上）→ 右边（下→上，槽朝左）→ 上边（右→左，槽朝下）→ 左边（上→下，槽朝右）
    return [
        [x0, y0],
        [-sx, y0], [-sx, y0 + slot_depth], [sx, y0 + slot_depth], [sx, y0],
        [x1, y0],
        [x1, -sx], [x1 - slot_depth, -sx], [x1 - slot_depth, sx], [x1, sx],
        [x1, y1],
        [sx, y1], [sx, y1 - slot_depth], [-sx, y1 - slot_depth], [-sx, y1],
        [x0, y1],
        [x0, sx], [x0 + slot_depth, sx], [x0 + slot_depth, -sx], [x0, -sx],
    ];
}

/** 截面轮廓的 Python 字面量（Part.makePolygon 用）。 */
export function profilePointsPy(name) {
    return JSON.stringify(profilePoints(name).map(([x, y]) => [Number(x.toFixed(4)), Number(y.toFixed(4))]));
}

/** 截面截面积（mm²）：外矩形减 4 个槽。 */
export function profileArea(name) {
    const p = profileDef(name);
    if (!p) throw new Error('未知型材截面: ' + String(name));
    return p.w * p.h - 4 * p.slot_w * p.slot_depth;
}
