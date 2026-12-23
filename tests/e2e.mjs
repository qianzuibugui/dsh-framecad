/**
 * GUI e2e：需 FreeCAD GUI 在线 + FreeCADMCP addon（127.0.0.1:9875）。
 * 生成 4040 框架（600×800×500 · 2 层，v0.2.0 验收口径），断言 .FCStd / .step / .bom.json 落盘、
 * 回读实体数（型材 + 连接件实放）与包围盒正确、连接件与型材干涉 < 0.01 mm³、
 * BOM 连接件计数 = 回读连接件数。RPC 不可达时明确失败（GUI 通道唯一前置条件）。
 * 跑法：node tests/e2e.mjs
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createToolSpecs } from '../lib/tool-specs.js';

const dir = mkdtempSync(path.join(os.tmpdir(), 'framecad-e2e-'));
try {
    const specs = createToolSpecs({ get: () => undefined }, {});
    const health = specs.find((s) => s.spec.name === 'fr_health').spec;
    const h = await health.execute({});
    assert.equal(h.ok, true, 'fr_health 失败（GUI/addon 未就绪）: ' + h.text);

    const frame = specs.find((s) => s.spec.name === 'fr_frame').spec;
    const r = await frame.execute({
        width: 600, height: 800, depth: 500, profile: '4040', levels: 2,
        name: 'E2EFrame', out_dir: dir, timeout: 300,
    });
    assert.equal(r.ok, true, 'fr_frame 失败: ' + r.text);
    assert.equal(r.code, 'FRAME_PASS');
    assert.equal(r.result.parts, 4 + 4 * 3); // 4 立柱 + 3 层 × 4 梁
    assert.equal(r.result.connectors, 24 * 9); // 24 接头 ×（1 托架 + 4 T 型螺母 + 4 螺栓）
    assert.equal(r.result.panels, 2); // 搁板层数 = levels（顶层不铺）
    assert.equal(r.result.feet, 4);
    assert.equal(r.result.braces, 0); // H = 800 ≤ 1200：general 不自动撑
    assert.equal(r.result.solids, r.result.parts + r.result.connectors + r.result.panels + r.result.panels * 8 + r.result.feet); // + 安装件（每块板 4 T 型螺母 + 4 螺栓）
    assert.ok(r.result.interference < 0.01, '连接件与型材干涉超标: ' + r.result.interference);
    assert.ok(Math.abs(r.result.bbox[0] - 600) < 1 && Math.abs(r.result.bbox[1] - 500) < 1 && Math.abs(r.result.bbox[2] - 800) < 1,
        'bbox 与包络不符: ' + JSON.stringify(r.result.bbox));

    for (const [f, min] of [['E2EFrame.FCStd', 1000], ['E2EFrame.step', 1000], ['E2EFrame.bom.json', 100]]) {
        assert.ok(existsSync(path.join(dir, f)), '缺产物 ' + f);
        assert.ok(statSync(path.join(dir, f)).size > min, f + ' 体积异常');
    }
    const bom = JSON.parse(readFileSync(path.join(dir, 'E2EFrame.bom.json'), 'utf8'));
    assert.equal(bom.profile, '4040');
    assert.equal(bom.cuts.find((c) => c.length === 800).qty, 4);
    assert.equal(bom.cuts.find((c) => c.length === 520).qty, 6); // X 梁 600 − 2×40
    assert.equal(bom.cuts.find((c) => c.length === 420).qty, 6); // Y 梁 500 − 2×40
    assert.equal(bom.connectors.corner_brackets, 24);
    assert.equal(bom.connectors.t_nuts, 96);
    assert.equal(bom.connectors.screws, 96);
    assert.equal(bom.panels.count, 2);
    assert.equal(bom.panels.thickness_mm, 18);
    assert.equal(bom.panels.t_nuts, 8);
    assert.equal(bom.panels.screws, 8);
    assert.equal(bom.panels.feet, 4);
    assert.ok(bom.weight_kg > 0);
    assert.equal(bom.braces.count, 0);
    console.log('E2E_GUI_PASS: 框架 600×800×500 4040×2 层生成（GUI 通道）+ 连接件 216 件 + 层板 2 块 + 底脚 4 个 + 干涉 ' + r.result.interference + ' + STEP 回读 + BOM 落盘');

    // 第二跑：2020 开放式机箱（无层板 + ATX 主板安装板）
    const r2 = await frame.execute({
        width: 440, height: 440, depth: 360, profile: '2020', levels: 2,
        shelf: 'none', board: 'atx', name: 'E2ECase', out_dir: dir, timeout: 300,
    });
    assert.equal(r2.ok, true, 'fr_frame（机箱）失败: ' + r2.text);
    assert.equal(r2.code, 'FRAME_PASS');
    assert.equal(r2.result.panels, 0);
    assert.equal(r2.result.board_parts, 9); // 1 安装板 + 4 T 型螺母 + 4 支架
    assert.equal(r2.result.solids, 16 + 216 + 4 + 9);
    assert.equal(r2.result.braces, 0); // H = 440 ≤ 1200：不撑
    assert.ok(r2.result.interference < 0.01, '机箱干涉超标: ' + r2.result.interference);
    const bom2 = JSON.parse(readFileSync(path.join(dir, 'E2ECase.bom.json'), 'utf8'));
    assert.deepEqual(bom2.board, { form_factor: 'atx', width: 305, height: 244, t_nuts: 4, standoffs: 4 });
    console.log('E2E_GUI_CASE_PASS: 2020 开放式机箱 440×440×360 + ATX 主板安装板 9 件 + 干涉 ' + r2.result.interference);

    // 第三跑：v0.5.0 高框架自动对角拉杆（1200×1240×500 · 4040 · 2 层 · general → H > 1200 自动撑）
    const r3 = await frame.execute({
        width: 1200, height: 1240, depth: 500, profile: '4040', levels: 2,
        name: 'E2EBraced', out_dir: dir, timeout: 300,
    });
    assert.equal(r3.ok, true, 'fr_frame（拉杆）失败: ' + r3.text);
    assert.equal(r3.code, 'FRAME_PASS');
    assert.equal(r3.result.braces, 1); // 后侧外面 1 根对角
    assert.ok(r3.result.brace_angle_deg >= 30 && r3.result.brace_angle_deg <= 45,
        '拉杆角度超出 30–45° 建议区间: ' + r3.result.brace_angle_deg);
    assert.equal(r3.result.solids, 16 + 216 + 2 + 16 + 4 + 5); // 型材+连接件+层板2+安装件16+底脚4+拉杆5
    assert.ok(r3.result.interference < 0.01, '拉杆干涉超标: ' + r3.result.interference);
    const bom3 = JSON.parse(readFileSync(path.join(dir, 'E2EBraced.bom.json'), 'utf8'));
    assert.equal(bom3.braces.count, 1);
    assert.equal(bom3.braces.policy, 'on');
    assert.equal(bom3.braces.load_class, 'general');
    assert.equal(bom3.braces.length_mm, 1612.45); // hypot(1160, 1120)
    assert.equal(bom3.braces.t_nuts, 2);
    assert.equal(bom3.braces.screws, 2);
    assert.equal(bom3.cuts.find((c) => c.qty === 1 && c.length === 1612.45).length, 1612.45);
    console.log('E2E_GUI_BRACED_PASS: 高框架 1200×1240×500 4040×2 层自动对角拉杆（' + r3.result.brace_angle_deg + '° · 长 1612.45mm · 5 件）+ 干涉 ' + r3.result.interference);
    console.log('E2E_GUI_DONE');
} finally {
    rmSync(dir, { recursive: true, force: true });
}
