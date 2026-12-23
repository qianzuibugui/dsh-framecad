/**
 * 工具面测试（无需 FreeCAD / 无需宿主进程）：验证 lib/tool-specs.js 的 createToolSpecs 产出。
 * 跑法：node tests/host.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createToolSpecs, VERSION } from '../lib/tool-specs.js';
import { findFreecadCmd, __resetFreecadCmdCache } from '../lib/headless.js';
import { profileDef } from '../lib/profiles.js';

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

t('host: 工具面 2 个，名字唯一', () => {
    assert.deepEqual([...names].sort(), ['fr_frame', 'fr_health']);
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
    assert.equal(VERSION, '0.1.0');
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
});

ta('host: freecadcmd 探测层：existsImpl 全否 → null（fr_health 据此报 HEADLESS_CHANNEL）', async () => {
    __resetFreecadCmdCache();
    assert.equal(findFreecadCmd({ configured: 'C:/cfg/freecadcmd.exe', existsImpl: () => false }), null);
    assert.ok(profileDef('2020')); // 截面库可达
    __resetFreecadCmdCache();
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
