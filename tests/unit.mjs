/**
 * dsh-framecad 单元测试（纯函数，无 FreeCAD 依赖）。
 * 跑法：node tests/unit.mjs
 */
import assert from 'node:assert/strict';
import { PROFILE_LIBRARY, profileDef, profilePoints, profilePointsPy, profileArea, PITCH_MM } from '../lib/profiles.js';
import { validateFrameArgs, computeLayout, computeBom, buildFrameScript } from '../lib/frame.js';
import { parseHeadlessMarker, buildScript, freecadCmdCandidates, headlessFailCode } from '../lib/headless.js';
import { ok, fail, invalidArgs } from '../lib/envelope.js';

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

t('frame: computeBom 切割合并 + 连接件估算 + 总重', () => {
    const args = { width: 400, height: 600, depth: 300, profile: '2020', levels: 2 };
    const bom = computeBom(args, computeLayout(args));
    assert.equal(bom.cuts.find((c) => c.length === 600).qty, 4);
    assert.equal(bom.cuts.find((c) => c.length === 360).qty, 6); // X 梁 2×3 层
    assert.equal(bom.cuts.find((c) => c.length === 260).qty, 6); // Y 梁 2×3 层
    assert.equal(bom.connectors.corner_brackets, 24); // 12 梁 × 2 端
    assert.equal(bom.connectors.t_nuts, 48);
    assert.equal(bom.total_length_mm, 4 * 600 + 6 * 360 + 6 * 260);
    assert.equal(bom.weight_kg, Number((bom.total_length_mm / 1000 * 0.52).toFixed(2)));
});

t('frame: buildFrameScript 含截面面生成 / 拉伸 / 存盘 / 导出 / 回读校验', () => {
    const args = { width: 400, height: 600, depth: 300, profile: '2020', levels: 2, name: 'TestFrame' };
    const script = buildFrameScript(args, computeLayout(args), { dir: 'C:/out', fcstd: 'C:/out/TestFrame.FCStd', step: 'C:/out/TestFrame.step' });
    assert.ok(script.includes('Part.makePolygon'));
    assert.ok(script.includes('face.extrude'));
    assert.ok(script.includes('doc.saveAs'));
    assert.ok(script.includes('Part.export'));
    assert.ok(script.includes('Part.read'));
    assert.ok(script.includes('fc_hl_emit'));
});

t('headless: parseHeadlessMarker 取最后一个标记行', () => {
    assert.deepEqual(parseHeadlessMarker('noise\nFC_HL_JSON{"ok": true}\nFC_HL_JSON{"ok": false, "error": "x"}\n'), { ok: false, error: 'x' });
    assert.equal(parseHeadlessMarker('no marker'), null);
    assert.equal(parseHeadlessMarker('FC_HL_JSON{bad json}'), null);
});

t('headless: buildScript 带 gbk 重配置 + 双通道 emit + 异常兜底', () => {
    const s = buildScript('print("hi")');
    assert.ok(s.includes('reconfigure(encoding="utf-8"'));
    assert.ok(s.includes('FC_HL_JSON'));
    assert.ok(s.includes('.result.json'));
    assert.ok(s.includes('except Exception:'));
    assert.ok(s.includes('    print("hi")'));
});

t('headless: freecadCmdCandidates 优先级 config → env → 扫描', () => {
    const list = freecadCmdCandidates('C:/cfg/freecadcmd.exe', { 'ProgramFiles': 'C:/PF', 'LOCALAPPDATA': 'C:/LA' });
    assert.equal(list[0].p, 'C:/cfg/freecadcmd.exe');
    const withEnv = freecadCmdCandidates('', { FC_FREECAD_CMD: 'C:/env/freecadcmd.exe', 'ProgramFiles': 'C:/PF' });
    assert.equal(withEnv[0].p, 'C:/env/freecadcmd.exe');
    assert.equal(headlessFailCode('timeout'), 'HEADLESS_TIMEOUT');
    assert.equal(headlessFailCode('weird'), 'HEADLESS_INTERNAL');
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
