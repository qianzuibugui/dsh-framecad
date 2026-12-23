/**
 * 工具面测试（无需 FreeCAD / 无需宿主进程）：验证 lib/tool-specs.js 的 createToolSpecs 产出。
 * 跑法：node tests/host.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createToolSpecs, VERSION } from '../lib/tool-specs.js';
import { profileDef } from '../lib/profiles.js';
import { parseSkillFrontmatter, readBundledSkill, createBundledSkillProvider, registerBundledSkill, BUNDLED_SKILL_PROVIDER } from '../lib/skill.js';

let passed = 0;
const failures = [];
const t = (name, fn) => {
    try { fn(); passed++; console.error('✓ ' + name); }
    catch (e) { failures.push(name + ': ' + (e && e.message ? e.message : String(e))); console.error('✗ ' + name); }
};
const asyncQueue = [];
const ta = (name, fn) => asyncQueue.push([name, fn]);

const specs = createToolSpecs({ get: () => undefined }, {});
const names = specs.map((s) => s.spec.name);
const byName = (name) => specs.find((s) => s.spec.name === name);

t('host: 工具面 4 个，名字唯一', () => {
    assert.deepEqual([...names].sort(), ['fr_bom', 'fr_drawing', 'fr_frame', 'fr_health']);
    assert.equal(new Set(specs.map((s) => s.key)).size, specs.length);
});

t('host: 每个工具都有完整契约字段', () => {
    for (const { key, spec } of specs) {
        assert.ok(typeof key === 'string' && key.length > 0, 'key');
        assert.ok(typeof spec.name === 'string' && spec.name.length > 0, key + ' name');
        assert.ok(typeof spec.description === 'string' && spec.description.length > 0, key + ' description');
        assert.ok(spec.parameters && typeof spec.parameters === 'object' && !Array.isArray(spec.parameters), key + ' parameters');
        assert.ok(spec.output && spec.output.schema, key + ' output.schema');
        assert.equal(typeof spec.output.render, 'function', key + ' output.render');
        assert.equal(typeof spec.execute, 'function', key + ' execute');
        assert.ok(Number.isFinite(spec.timeoutMs) && spec.timeoutMs > 0, key + ' timeoutMs');
        assert.equal(typeof spec.isConcurrencySafe, 'function', key + ' isConcurrencySafe');
        assert.equal(typeof spec.isConcurrencySafe(), 'boolean', key + ' isConcurrencySafe()');
    }
});

t('host: VERSION 与 package.json 一致', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    assert.equal(VERSION, pkg.version);
    assert.equal(VERSION, '1.0.0');
});

ta('host: fr_frame 参数校验（节距 / 截面 / 层数 / timeout）不发起无头进程', async () => {
    const f = byName('fr_frame');
    const bad1 = await f.spec.execute({ width: 1210, height: 800, depth: 600, profile: '2020', levels: 2 });
    assert.equal(bad1.code, 'INVALID_ARGS');
    assert.ok(bad1.text.includes('20mm 节距'));
    const bad2 = await f.spec.execute({ width: 1200, height: 800, depth: 600, profile: '9999', levels: 2 });
    assert.equal(bad2.code, 'INVALID_ARGS');
    const bad3 = await f.spec.execute({ width: 1200, height: 800, depth: 600, profile: '2020', levels: 99 });
    assert.equal(bad3.code, 'INVALID_ARGS');
    const bad4 = await f.spec.execute({ width: 1200, height: 800, depth: 600, profile: '2020', levels: 2, timeout: 9999 });
    assert.equal(bad4.code, 'INVALID_ARGS');
    const bad5 = await f.spec.execute({ width: 1200, height: 800, depth: 600, profile: '2020', levels: 2, load_class: 'ultra' });
    assert.equal(bad5.code, 'INVALID_ARGS');
});

ta('host: fr_health 注入假 RPC：ping+status+探针 ok / ping 失败 → RPC_UNREACHABLE / 探针失败软 ⚠', async () => {
    const good = createToolSpecs({ get: () => undefined }, {
        rpcImpl: async (method) => {
            if (method === 'ping') return { ok: true, result: 'pong' };
            if (method === 'execute_code') return { ok: true, result: { success: true, message: 'FRAMECAD_PROBE_OK', output: '', error: '' } };
            return { ok: true, result: { addon_version: 't', protocol_version: '7', gui_dispatch: { state: 'healthy', ready: true, queued_tasks: 0 } } };
        },
    });
    const h = good.find((s) => s.spec.name === 'fr_health').spec;
    const r = await h.execute({});
    assert.equal(r.ok, true);
    assert.ok(r.text.includes('addon: t'));
    assert.ok(r.text.includes('执行探针: ✓'), '探针 ✓ 行缺失: ' + r.text);
    assert.equal(r.probe.ok, true);
    // 探针失败（execute_code 不可用）：ping/status 仍通 → ok=true 但给 ⚠ 软信号
    const probeBad = createToolSpecs({ get: () => undefined }, {
        rpcImpl: async (method) => {
            if (method === 'ping') return { ok: true, result: 'pong' };
            if (method === 'execute_code') return { ok: false, kind: 'timeout', error: 'exec timed out' };
            return { ok: true, result: { addon_version: 't', protocol_version: '7', gui_dispatch: { state: 'healthy', ready: true } } };
        },
    });
    const r3 = await probeBad.find((s) => s.spec.name === 'fr_health').spec.execute({});
    assert.equal(r3.ok, true, '探针失败不应翻 ok（软信号）');
    assert.ok(r3.text.includes('⚠'), '探针失败应给 ⚠: ' + r3.text);
    const bad = createToolSpecs({ get: () => undefined }, {
        rpcImpl: async () => ({ ok: false, kind: 'unreachable', error: 'Connection refused' }),
    });
    const r2 = await bad.find((s) => s.spec.name === 'fr_health').spec.execute({});
    assert.equal(r2.ok, false);
    assert.equal(r2.code, 'RPC_UNREACHABLE');
    assert.ok(profileDef('2020')); // 截面库可达
});

ta('host: fr_frame 注入假 RPC：execute_code 返回 FRAMECAD_JSON → FRAME_PASS + 连接件实放 BOM 落盘', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'framecad-host-'));
    try {
        const fake = createToolSpecs({ get: () => undefined }, {
            rpcImpl: async (method, args) => {
                assert.equal(method, 'execute_code');
                assert.ok(String(args[0]).includes('Part.makePolygon'));
                assert.ok(String(args[0]).includes('Part.makeBox')); // 连接件实放
                assert.ok(String(args[0]).includes('_inter')); // 干涉验收
                assert.ok(String(args[0]).includes('Panel_1')); // 层板实放
                return { ok: true, result: { success: true, message: 'FRAMECAD_JSON{"ok": true, "doc": "HostFrame", "parts": 16, "connectors": 216, "panels": 2, "feet": 4, "board_parts": 0, "braces": 0, "brace_angle_deg": null, "solids": 254, "interference": 0, "bbox": [400, 300, 600], "fcstd": "' + path.join(dir, 'HostFrame.FCStd').replace(/\\/g, '/') + '", "step": "' + path.join(dir, 'HostFrame.step').replace(/\\/g, '/') + '"}' } };
            },
        });
        const r = await fake.find((s) => s.spec.name === 'fr_frame').spec.execute({
            width: 400, height: 600, depth: 300, profile: '2020', levels: 2, name: 'HostFrame', out_dir: dir,
        });
        assert.equal(r.ok, true, r.text);
        assert.equal(r.code, 'FRAME_PASS');
        assert.equal(r.bom.cuts.find((c) => c.length === 600).qty, 4);
        assert.equal(r.bom.connectors.corner_brackets, 24);
        assert.equal(r.bom.connectors.t_nuts, 96);
        assert.equal(r.bom.connectors.screws, 96);
        assert.equal(r.bom.panels.count, 2);
        assert.equal(r.bom.panels.feet, 4);
        assert.equal(r.bom.board.form_factor, null);
        assert.equal(r.bom.braces.count, 0); // 400×600×300 general：H ≤ 1200 不撑
        assert.ok(existsSync(path.join(dir, 'HostFrame.bom.json')));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

ta('host: fr_bom 纯 JS 写 CSV（不需 FreeCAD）：BOM_PASS + 文件带 UTF-8 BOM + 切割行/余料', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'framecad-bom-'));
    try {
        const f = byName('fr_bom');
        const r = await f.spec.execute({ width: 400, height: 600, depth: 300, profile: '2020', levels: 2, name: 'Cut', out_dir: dir, stock_mm: 6000 });
        assert.equal(r.ok, true, r.text);
        assert.equal(r.code, 'BOM_PASS');
        assert.ok(existsSync(path.join(dir, 'Cut.bom.csv')), 'CSV 未落盘');
        const buf = readFileSync(path.join(dir, 'Cut.bom.csv'));
        assert.equal(buf[0], 0xEF); assert.equal(buf[1], 0xBB); assert.equal(buf[2], 0xBF); // UTF-8 BOM
        const text = buf.toString('utf8');
        assert.ok(text.includes('截面,长度(mm),数量,小计(mm)'), '表头缺失');
        assert.ok(text.includes('2020,600,4,2400,10,1,0'), '立柱行缺失/余料错: ' + text);
        assert.equal(r.bom.cuts.length, 3); // 600 / 360 / 260 三种
        // 参数非法：stock_mm 非正
        const bad = await f.spec.execute({ width: 400, height: 600, depth: 300, profile: '2020', levels: 2, stock_mm: -5 });
        assert.equal(bad.code, 'INVALID_ARGS');
        // 框架参数非法透传
        const bad2 = await f.spec.execute({ width: 410, height: 600, depth: 300, profile: '2020', levels: 2 });
        assert.equal(bad2.code, 'INVALID_ARGS');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

ta('host: fr_drawing 纯 JS 写 SVG（不需 FreeCAD）：DRAWING_PASS + 文件含前视/侧视组 + 拉杆', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'framecad-dwg-'));
    try {
        const f = byName('fr_drawing');
        const r = await f.spec.execute({ width: 1200, height: 1240, depth: 500, profile: '4040', levels: 2, name: 'Dwg', out_dir: dir });
        assert.equal(r.ok, true, r.text);
        assert.equal(r.code, 'DRAWING_PASS');
        assert.ok(existsSync(path.join(dir, 'Dwg.svg')), 'SVG 未落盘');
        const text = readFileSync(path.join(dir, 'Dwg.svg'), 'utf8');
        assert.ok(text.startsWith('<svg'));
        assert.ok(text.includes('id="front"') && text.includes('id="side"'));
        assert.ok(text.includes('拉杆'), '高框架应含拉杆');
        // 参数非法透传
        const bad = await f.spec.execute({ width: 410, height: 600, depth: 300, profile: '2020', levels: 2 });
        assert.equal(bad.code, 'INVALID_ARGS');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

ta('host: 随包 skill 注册——frontmatter 解析 / SKILL.md 读取 / provider async / registerProvider 挂载 / 非法回退 null', async () => {
    // frontmatter 解析
    const fm = parseSkillFrontmatter('---\nname: x-y\ndescription: desc\n---\nbody-here');
    assert.equal(fm.meta.name, 'x-y');
    assert.equal(fm.meta.description, 'desc');
    assert.ok(fm.body.includes('body-here'));
    assert.deepEqual(parseSkillFrontmatter('no frontmatter').meta, {});
    // 随包 SKILL.md 真文件
    const sk = readBundledSkill();
    assert.ok(sk, '随包 skills/framecad/SKILL.md 应可读且 frontmatter 合法');
    assert.equal(sk.name, 'framecad');
    assert.ok(sk.description.length > 10);
    assert.ok(sk.content.includes('FrameCAD'));
    // 非法回退：name 带空格 / 缺 description → null
    const dir = mkdtempSync(path.join(os.tmpdir(), 'framecad-skill-'));
    try {
        writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: Bad Name\ndescription: d\n---\nx\n', 'utf8');
        assert.equal(readBundledSkill(path.join(dir, 'SKILL.md')), null);
        writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: ok-name\n---\nx\n', 'utf8');
        assert.equal(readBundledSkill(path.join(dir, 'SKILL.md')), null);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
    // provider：list/get 必须 async（宿主 .then()）+ 形状
    const prov = createBundledSkillProvider();
    assert.ok(prov);
    assert.equal(prov.name, BUNDLED_SKILL_PROVIDER);
    const p1 = prov.list(); assert.ok(p1 instanceof Promise);
    const list = await p1;
    assert.equal(list.length, 1);
    assert.equal(list[0].name, 'framecad');
    assert.equal(list[0].source, 'bundled');
    assert.equal(list[0].provider, BUNDLED_SKILL_PROVIDER);
    const g1 = prov.get(); assert.ok(g1 instanceof Promise);
    const got = await g1;
    assert.ok(got.content.includes('FrameCAD'));
    // registerBundledSkill：ctx.inject(['skills']) → c.skills.registerProvider(thunk)
    let registered = null;
    const warned = [];
    registerBundledSkill({
        inject: (deps, cb) => cb({ skills: { registerProvider: (thunk) => { registered = thunk(); } } }),
        logger: { warn: (m) => warned.push(m) },
    });
    assert.ok(registered, 'registerProvider 应被调用');
    assert.deepEqual(warned, []);
    const lp = await registered.list();
    assert.equal(lp[0].name, 'framecad');
});

for (const [name, fn] of asyncQueue) {
    try { await fn(); passed++; console.error('✓ ' + name); }
    catch (e) { failures.push(name + ': ' + (e && e.message ? e.message : String(e))); console.error('✗ ' + name); }
}
console.log('');
console.log('HOST: ' + passed + ' passed, ' + failures.length + ' failed');
if (failures.length) {
    for (const f of failures) console.log('  ✗ ' + f);
    process.exit(1);
}
console.log('HOST_DONE');
process.exit(0);
