/**
 * dsh-framecad 单元测试（纯函数，无 FreeCAD 依赖）。
 * 跑法：node tests/unit.mjs
 */
import assert from 'node:assert/strict';
import { PROFILE_LIBRARY, profileDef, profilePoints, profilePointsPy, profileArea, PITCH_MM } from '../lib/profiles.js';
import { validateFrameArgs, computeLayout, computeBom, buildFrameScript } from '../lib/frame.js';
import { connectorParams, computeConnectors, assertPitchAlignment, CONNECTOR_ARM_MM, CONNECTOR_HOLE_OFFSETS } from '../lib/connectors.js';
import { computePanels, PANEL_DEFAULT_THICKNESS_MM } from '../lib/panels.js';
import { computeMotherboard, FORM_FACTORS, boardStandoffX } from '../lib/motherboard.js';
import { RPC_SNIPPET, rpcFailCode, findPython } from '../lib/rpc.js';
import { ok, fail, invalidArgs, parseExecMarker } from '../lib/envelope.js';

let passed = 0;
const failures = [];
const t = (name, fn) => {
    try { fn(); passed++; console.error('✓ ' + name); }
    catch (e) { failures.push(name + ': ' + (e && e.message ? e.message : String(e))); console.error('✗ ' + name); }
};

t('profiles: 截面库 6 个，槽宽/螺栓与通则一致', () => {
    assert.deepEqual(Object.keys(PROFILE_LIBRARY).sort(), ['2020', '2040', '2060', '4040', '4080', '4545']);
    assert.equal(profileDef('2020').slot_w, 6);
    assert.equal(profileDef('2020').bolt, 'M5');
    assert.equal(profileDef('4040').slot_w, 8);
    assert.equal(profileDef('4040').bolt, 'M8');
    assert.equal(profileDef('9999'), null);
    assert.equal(PITCH_MM, 20);
});

t('profiles: profilePoints 20 顶点、中心原点、四槽居中', () => {
    const pts = profilePoints('2020');
    assert.equal(pts.length, 20);
    assert.deepEqual(pts[0], [-10, -10]);
    // 下边槽：从 (-3,-10) 进到 (-3,-6) 再到 (3,-6) 出来
    assert.deepEqual(pts[1], [-3, -10]);
    assert.deepEqual(pts[2], [-3, -6]);
    assert.deepEqual(pts[3], [3, -6]);
    assert.deepEqual(pts[4], [3, -10]);
    // 右边槽：(20? x=10) 从 (10,-3) 进到 (6,-3) 到 (6,3) 出来
    assert.deepEqual(pts[7], [6, -3]);
    assert.deepEqual(pts[8], [6, 3]);
    assert.throws(() => profilePoints('9999'), /未知型材截面/);
    assert.equal(typeof profilePointsPy('4040'), 'string');
    assert.equal(profileArea('2020'), 20 * 20 - 4 * 6 * 4);
});

t('frame: validateFrameArgs 拒绝非节距/非法层数/未知截面/过小尺寸', () => {
    assert.equal(validateFrameArgs({ width: 1200, height: 800, depth: 600, profile: '2020', levels: 2 }).ok, true);
    assert.equal(validateFrameArgs({ width: 1210, height: 800, depth: 600, profile: '2020', levels: 2 }).ok, false);
    assert.equal(validateFrameArgs({ width: 1200, height: 800, depth: 600, profile: '9999', levels: 2 }).ok, false);
    assert.equal(validateFrameArgs({ width: 1200, height: 800, depth: 600, profile: '2020', levels: 0 }).ok, false);
    assert.equal(validateFrameArgs({ width: 1200, height: 800, depth: 600, profile: '2020', levels: 9 }).ok, false);
    assert.equal(validateFrameArgs({ width: 40, height: 800, depth: 600, profile: '2020', levels: 2 }).ok, false);
    assert.equal(validateFrameArgs({ width: 1200, height: 200, depth: 600, profile: '4040', levels: 8 }).ok, false);
    // 梁长 < 角托架臂长 60（width 80 = 2×20 + 40）拒绝；层间距 55 < 60 拒绝
    assert.equal(validateFrameArgs({ width: 80, height: 800, depth: 600, profile: '2020', levels: 2 }).ok, false);
    assert.equal(validateFrameArgs({ width: 1200, height: 240, depth: 600, profile: '2020', levels: 3 }).ok, false);
    assert.equal(CONNECTOR_ARM_MM, 60);
    // 层板：shelf 非法 / 厚度过大（顶到上一层梁）拒绝
    assert.equal(validateFrameArgs({ width: 400, height: 600, depth: 300, profile: '2020', levels: 2, shelf: 'wood' }).ok, false);
    assert.equal(validateFrameArgs({ width: 400, height: 600, depth: 300, profile: '2020', levels: 2, panel_thickness: 180 }).ok, false);
    assert.equal(validateFrameArgs({ width: 400, height: 600, depth: 300, profile: '2020', levels: 2, panel_thickness: 170 }).ok, true);
    assert.equal(validateFrameArgs({ width: 400, height: 600, depth: 300, profile: '2020', levels: 2, shelf: 'none', panel_thickness: 180 }).ok, true);
    assert.equal(PANEL_DEFAULT_THICKNESS_MM, 18);
    // 主板安装板：非法规格 / 层间高不够 / 板宽超内宽 拒绝
    assert.equal(validateFrameArgs({ width: 440, height: 440, depth: 360, profile: '2020', levels: 2, board: 'atx' }).ok, true);
    assert.equal(validateFrameArgs({ width: 440, height: 440, depth: 360, profile: '2020', levels: 2, board: 'eatx' }).ok, false);
    assert.equal(validateFrameArgs({ width: 440, height: 440, depth: 360, profile: '2020', levels: 1, board: 'atx' }).ok, false);
    assert.equal(validateFrameArgs({ width: 320, height: 600, depth: 300, profile: '2020', levels: 2, board: 'atx' }).ok, false);
});

t('frame: computeLayout 立柱 4 + 每层 4 梁，梁长按立柱对应向尺寸留间隙', () => {
    const layout = computeLayout({ width: 400, height: 600, depth: 300, profile: '2020', levels: 2 });
    assert.equal(layout.counts.posts, 4);
    assert.equal(layout.counts.tiers, 3);
    assert.equal(layout.counts.beams, 12);
    const post = layout.parts.find((p) => p.kind === 'post' && p.x > 0 && p.y > 0);
    assert.equal(post.length, 600);
    assert.deepEqual([post.x, post.y], [190, 140]);
    const bx = layout.parts.find((p) => p.kind === 'x');
    assert.equal(bx.length, 400 - 40); // W − 2×pw
    assert.equal(bx.x, -(400 / 2 - 20));
    const by = layout.parts.find((p) => p.kind === 'y');
    assert.equal(by.length, 300 - 40); // D − 2×ph（2020 ph=20）
    assert.equal(by.y, -(300 / 2 - 20));
    // 2040：Y 梁按 ph=40 留间隙，X 梁 Y 中心对准立柱中心
    const l40 = computeLayout({ width: 400, height: 600, depth: 400, profile: '2040', levels: 1 });
    const by40 = l40.parts.find((p) => p.kind === 'y');
    assert.equal(by40.length, 400 - 80);
    assert.equal(by40.y, -(400 / 2 - 40));
    const bx40 = l40.parts.find((p) => p.kind === 'x');
    assert.equal(Math.abs(bx40.y), 400 / 2 - 20); // 立柱中心 ±(D/2 − ph/2) = ±180
});

t('frame: computeBom 切割合并 + 连接件实放计数 + 总重', () => {
    const args = { width: 400, height: 600, depth: 300, profile: '2020', levels: 2 };
    const bom = computeBom(args, computeLayout(args));
    assert.equal(bom.cuts.find((c) => c.length === 600).qty, 4);
    assert.equal(bom.cuts.find((c) => c.length === 360).qty, 6); // X 梁 2×3 层
    assert.equal(bom.cuts.find((c) => c.length === 260).qty, 6); // Y 梁 2×3 层
    assert.equal(bom.connectors.corner_brackets, 24); // 12 梁 × 2 端
    assert.equal(bom.connectors.t_nuts, 96); // 每接头 4 个（两臂各 2 孔）
    assert.equal(bom.connectors.screws, 96);
    assert.equal(bom.connectors.per_joint.t_nuts, 4);
    assert.equal(bom.connectors.estimate, undefined); // 不再是估算
    assert.equal(bom.panels.count, 2); // 搁板层数 = levels（顶层不铺）
    assert.equal(bom.panels.thickness_mm, 18);
    assert.equal(bom.panels.t_nuts, 8); // 每块板 2 根 X 梁 × 2 安装点
    assert.equal(bom.panels.screws, 8);
    assert.equal(bom.panels.feet, 4);
    assert.equal(bom.total_length_mm, 4 * 600 + 6 * 360 + 6 * 260);
    assert.equal(bom.weight_kg, Number((bom.total_length_mm / 1000 * 0.52).toFixed(2)));
});

t('frame: buildFrameScript 含截面面生成 / 拉伸 / 连接件实放 / 存盘 / 导出 / 干涉验收 + 标记协议', () => {
    const args = { width: 400, height: 600, depth: 300, profile: '2020', levels: 2, name: 'TestFrame' };
    const script = buildFrameScript(args, computeLayout(args), { dir: 'C:/out', fcstd: 'C:/out/TestFrame.FCStd', step: 'C:/out/TestFrame.step' });
    assert.ok(script.includes('Part.makePolygon'));
    assert.ok(script.includes('face.extrude'));
    assert.ok(script.includes('Part.makeBox')); // 角托架 / T 型螺母
    assert.ok(script.includes('Part.makeCylinder')); // 孔 / 螺栓
    assert.ok(script.includes('_inter')); // 干涉验收
    assert.ok(script.includes('_PART_NAMES'));
    assert.ok(script.includes('_ok = _sols == ' + (16 + 216 + 2 + 16 + 4))); // 型材 16 + 连接件 216 + 层板 2 + 安装件 16 + 底脚 4
    assert.ok(script.includes('Panel_1'));
    assert.ok(script.includes('Foot_1'));
    assert.ok(script.includes('doc.saveAs'));
    assert.ok(script.includes('Part.export'));
    assert.ok(script.includes('Part.read'));
    assert.ok(script.includes('FRAMECAD_JSON'));
    assert.ok(script.includes('FRAMECAD_ERR'));
    assert.ok(script.startsWith('try:'));
    assert.ok(script.includes('except Exception:'));
});

t('connectors: 参数按截面系列（20 系列 4mm/M5、40 系列 6mm/M8）', () => {
    const p20 = connectorParams('2020');
    assert.equal(p20.plate_t, 4);
    assert.equal(p20.hole_dia, 5);
    assert.equal(p20.slot_w, 6);
    assert.equal(p20.slot_depth, 4);
    const p40 = connectorParams('4040');
    assert.equal(p40.plate_t, 6);
    assert.equal(p40.hole_dia, 8);
    assert.equal(p40.slot_w, 8);
    assert.equal(p40.slot_depth, 6);
    assert.deepEqual(CONNECTOR_HOLE_OFFSETS, [20, 40]);
    assert.throws(() => connectorParams('9999'), /未知型材截面/);
});

t('connectors: 接头实放计数与节距对齐（24 接头 → 24 托架 / 96 T 型螺母 / 96 螺栓）', () => {
    const args = { width: 400, height: 600, depth: 300, profile: '2020', levels: 2 };
    const cc = computeConnectors(args, computeLayout(args));
    assert.deepEqual(cc.counts, { joints: 24, brackets: 24, t_nuts: 96, screws: 96, per_joint: { brackets: 1, t_nuts: 4, screws: 4 } });
    assert.equal(cc.parts.length, 216);
    assert.equal(assertPitchAlignment(cc, '2020'), true);
    // 每件 1 个 solid 的构造：托架 2 box + 4 孔，T 型螺母 box + 1 孔，螺栓 杆 + 头
    const b = cc.parts.find((x) => x.kind === 'bracket');
    assert.equal(b.boxes.length, 2);
    assert.equal(b.holes.length, 4);
    const tn = cc.parts.find((x) => x.kind === 'tnut');
    assert.equal(tn.box.size[1], 4); // 槽深方向恰填槽
    assert.equal(tn.box.size[2], 6); // 槽宽方向恰填槽
    const sc = cc.parts.find((x) => x.kind === 'screw');
    assert.equal(sc.shaft_h, 4 + 4); // 板厚 + 槽深
    assert.equal(sc.head_h, 3);
    assert.equal(sc.head_r, sc.shaft_r + 2); // 头比杆大 2
    // T 型螺母孔 < 槽半宽（否则切穿侧面成双 solid），且 > 螺栓杆
    const tn2 = cc.parts.find((x) => x.kind === 'tnut');
    assert.ok(tn2.hole.radius < 6 / 2, 'T 型螺母孔半径须小于槽半宽');
    assert.ok(tn2.hole.radius > sc.shaft_r, 'T 型螺母孔须大于螺栓杆');
    // 回转正交基：u ⊥ axis、v ⊥ axis、单位长
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    assert.ok(Math.abs(dot(sc.u, sc.axis)) < 1e-9 && Math.abs(dot(sc.v, sc.axis)) < 1e-9);
    assert.ok(Math.abs(Math.hypot(...sc.u) - 1) < 1e-9 && Math.abs(Math.hypot(...sc.v) - 1) < 1e-9);
});

t('connectors: 托架两板在接缝处重叠（fuse 成单 solid），不侵入型材', () => {
    const args = { width: 600, height: 800, depth: 500, profile: '4040', levels: 2 };
    const cc = computeConnectors(args, computeLayout(args));
    assert.equal(cc.counts.joints, 24);
    for (const b of cc.parts.filter((x) => x.kind === 'bracket')) {
        const [a, c] = b.boxes;
        const overlap = ['x', 'y', 'z'].every((_, i) =>
            Math.min(a.corner[i] + a.size[i], c.corner[i] + c.size[i]) - Math.max(a.corner[i], c.corner[i]) > 0);
        assert.ok(overlap, '托架两板未重叠: ' + JSON.stringify(b.boxes));
    }
    // 4040：T 型螺母截面恰填 8×6 槽，螺栓杆长 = 6 + 6
    const tn = cc.parts.find((x) => x.kind === 'tnut');
    assert.deepEqual([...tn.box.size].sort((x, y) => x - y), [6, 8, 20]);
    const sc = cc.parts.find((x) => x.kind === 'screw');
    assert.equal(sc.shaft_h, 12); // 板厚 6 + 槽深 6
    assert.equal(assertPitchAlignment(cc, '4040'), true);
});

t('panels: 层板尺寸/板底贴梁顶/安装点节距对齐，底脚在立柱底', () => {
    const args = { width: 600, height: 800, depth: 500, profile: '4040', levels: 2 };
    const ex = computePanels(args, computeLayout(args));
    assert.deepEqual(ex.counts, { panels: 2, t_nuts: 8, screws: 8, feet: 4, thickness_mm: 18 });
    const panel = ex.parts.find((x) => x.kind === 'panel');
    assert.deepEqual(panel.box.size, [600 - 80, 500, 18]); // (W−2·pw) × D × t
    const tier = computeLayout(args).tiers[0];
    assert.equal(panel.box.corner[2], tier.z + 20); // 板底 = 层中心 + ph/2
    assert.equal(panel.holes.length, 4); // 2 根 X 梁 × 2 安装点
    // 安装点距梁端面 20mm，y 对准 X 梁中心线 ±(D/2 − ph/2)
    assert.deepEqual(panel.holes.map((h) => h.origin).sort((a, b) => a[0] - b[0]),
        [[-240, -230, panel.box.corner[2] + 18.5], [-240, 230, panel.box.corner[2] + 18.5],
         [240, -230, panel.box.corner[2] + 18.5], [240, 230, panel.box.corner[2] + 18.5]]);
    const tn = ex.parts.find((x) => x.kind === 'panel_tnut');
    assert.deepEqual([...tn.box.size].sort((a, b) => a - b), [6, 8, 20]); // 恰填槽 8×6
    const foot = ex.parts.find((x) => x.kind === 'foot');
    assert.deepEqual(foot.plate.size, [60, 60, 6]); // max(pw,ph)+20 × 板厚 6
    assert.equal(foot.plate.corner[2], -6);
    assert.equal(foot.stem, undefined); // 端盖实心，无插槽杆
});

t('panels: shelf=none 只出底脚；自定义厚度透传', () => {
    const args = { width: 400, height: 600, depth: 300, profile: '2020', levels: 2, shelf: 'none' };
    const ex = computePanels(args, computeLayout(args));
    assert.deepEqual(ex.counts, { panels: 0, t_nuts: 0, screws: 0, feet: 4, thickness_mm: null });
    const args2 = { ...args, shelf: 'panel', panel_thickness: 25 };
    assert.equal(computePanels(args2, computeLayout(args2)).parts.find((x) => x.kind === 'panel').box.size[2], 25);
});

t('motherboard: 规格尺寸 + 支架 x 节距吸附（ATX 120 / mATX 100 / ITX 60）', () => {
    assert.deepEqual([FORM_FACTORS.atx.width, FORM_FACTORS.atx.height], [305, 244]);
    assert.deepEqual([FORM_FACTORS.matx.width, FORM_FACTORS.matx.height], [244, 244]);
    assert.deepEqual([FORM_FACTORS.itx.width, FORM_FACTORS.itx.height], [170, 170]);
    assert.equal(boardStandoffX(305, 30.5), 120);
    assert.equal(boardStandoffX(244, 30.5), 100);
    assert.equal(boardStandoffX(170, 30.5), 60);
});

t('motherboard: ATX 安装板贴前梁内表面、支架行取板高内层中心线、T 型螺母恰填槽', () => {
    const args = { width: 440, height: 440, depth: 360, profile: '2020', levels: 2, board: 'atx', shelf: 'none' };
    const layout = computeLayout(args);
    const mb = computeMotherboard(args, layout);
    assert.deepEqual(mb.counts, { form_factor: 'atx', width: 305, height: 244, t_nuts: 4, standoffs: 4 });
    const plate = mb.parts.find((x) => x.kind === 'board_plate');
    assert.deepEqual(plate.box.size, [305, 3, 244]);
    assert.equal(plate.box.corner[1], -(360 / 2 - 20)); // 前梁内表面朝中心一侧
    assert.equal(plate.box.corner[2], layout.tiers[0].z); // 板底对准最低层
    assert.equal(plate.holes.length, 4);
    const st = mb.parts.filter((x) => x.kind === 'board_standoff');
    assert.deepEqual([...new Set(st.map((s) => s.origin[0]))].sort((a, b) => a - b), [-120, 120]);
    assert.deepEqual([...new Set(st.map((s) => s.origin[2]))].sort((a, b) => a - b), [150, 290]);
    assert.ok(st.every((s) => s.origin[1] === -(360 / 2 - 20) + 3 + 10 && s.height === 3 + 10 + 4)); // 伸出 10 + 穿板 3 + 进槽 4
    const tn = mb.parts.find((x) => x.kind === 'board_tnut');
    assert.deepEqual([...tn.box.size].sort((a, b) => a - b), [4, 6, 20]); // 恰填槽深 4 × 槽宽 6
    // board=none → 空
    assert.deepEqual(computeMotherboard({ ...args, board: 'none' }, layout).parts, []);
});

t('motherboard: BOM board 段 + 脚本含 BoardPlate 与 solids 计数', () => {
    const args = { width: 440, height: 440, depth: 360, profile: '2020', levels: 2, board: 'atx', shelf: 'none', name: 'Case' };
    const bom = computeBom(args, computeLayout(args));
    assert.deepEqual(bom.board, { form_factor: 'atx', width: 305, height: 244, t_nuts: 4, standoffs: 4 });
    const script = buildFrameScript(args, computeLayout(args), { dir: 'C:/out', fcstd: 'C:/out/Case.FCStd', step: 'C:/out/Case.step' });
    assert.ok(script.includes('BoardPlate_1'));
    assert.ok(script.includes('_ok = _sols == ' + (16 + 216 + 4 + 9))); // 型材+连接件+底脚4+主板安装件9
});

t('envelope: parseExecMarker 取 JSON 标记 / ERR 载荷 / 无标记', () => {
    assert.deepEqual(parseExecMarker('noise\nFRAMECAD_JSON{"ok": true, "solids": 16}', 'FRAMECAD_JSON', 'FRAMECAD_ERR'),
        { state: 'json', value: { ok: true, solids: 16 } });
    assert.deepEqual(parseExecMarker('FRAMECAD_ERR{"message": "boom"}', 'FRAMECAD_JSON', 'FRAMECAD_ERR'),
        { state: 'err', message: 'boom' });
    assert.equal(parseExecMarker('nothing', 'FRAMECAD_JSON', 'FRAMECAD_ERR').state, 'none');
});

t('rpc: 片段用 xmlrpc.client + stdin JSON 负载；findPython 返回字符串', () => {
    assert.ok(RPC_SNIPPET.includes('xmlrpc.client'));
    assert.ok(RPC_SNIPPET.includes('json.load(sys.stdin)'));
    assert.equal(typeof findPython(), 'string');
    assert.equal(rpcFailCode('unreachable'), 'RPC_UNREACHABLE');
    assert.equal(rpcFailCode('timeout'), 'RPC_TIMEOUT');
    assert.equal(rpcFailCode('weird'), 'RPC_FAILED');
});

t('envelope: ok/fail 码表语义校验 + invalidArgs', () => {
    assert.deepEqual(ok('FRAME_PASS', 'ok'), { text: 'ok', ok: true, code: 'FRAME_PASS' });
    assert.throws(() => ok('FRAME_FAILED', 'x'), /ok 语义/);
    assert.throws(() => fail('NOPE', 'x'), /未知结果码/);
    assert.equal(invalidArgs('bad').code, 'INVALID_ARGS');
});

console.log('');
console.log('UNIT: ' + passed + ' passed, ' + failures.length + ' failed');
if (failures.length) {
    for (const f of failures) console.log('  ✗ ' + f);
    process.exit(1);
}
console.log('UNIT_DONE');
process.exit(0);
