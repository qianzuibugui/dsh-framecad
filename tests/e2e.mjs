/**
 * GUI e2e：需 FreeCAD GUI 在线 + FreeCADMCP addon（127.0.0.1:9875）。
 * 生成一个小框架（2020 · 400×600×300 · 2 层），断言 .FCStd / .step / .bom.json 落盘、
 * 回读实体数与包围盒正确。RPC 不可达时明确失败（GUI 通道唯一前置条件）。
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
        width: 400, height: 600, depth: 300, profile: '2020', levels: 2,
        name: 'E2EFrame', out_dir: dir, timeout: 300,
    });
    assert.equal(r.ok, true, 'fr_frame 失败: ' + r.text);
    assert.equal(r.code, 'FRAME_PASS');
    assert.equal(r.result.parts, 4 + 4 * 3); // 4 立柱 + 3 层 × 4 梁
    assert.equal(r.result.solids, r.result.parts);
    assert.ok(Math.abs(r.result.bbox[0] - 400) < 1 && Math.abs(r.result.bbox[1] - 300) < 1 && Math.abs(r.result.bbox[2] - 600) < 1,
        'bbox 与包络不符: ' + JSON.stringify(r.result.bbox));

    for (const [f, min] of [['E2EFrame.FCStd', 1000], ['E2EFrame.step', 1000], ['E2EFrame.bom.json', 100]]) {
        assert.ok(existsSync(path.join(dir, f)), '缺产物 ' + f);
        assert.ok(statSync(path.join(dir, f)).size > min, f + ' 体积异常');
    }
    const bom = JSON.parse(readFileSync(path.join(dir, 'E2EFrame.bom.json'), 'utf8'));
    assert.equal(bom.profile, '2020');
    assert.equal(bom.cuts.find((c) => c.length === 600).qty, 4);
    assert.equal(bom.cuts.find((c) => c.length === 360).qty, 6);
    assert.equal(bom.cuts.find((c) => c.length === 260).qty, 6);
    assert.ok(bom.weight_kg > 0);
    console.log('E2E_GUI_PASS: 框架 400×600×300 2020×2 层生成（GUI 通道）+ STEP 回读 + BOM 落盘');
    console.log('E2E_GUI_DONE');
} finally {
    rmSync(dir, { recursive: true, force: true });
}
