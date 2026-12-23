#!/usr/bin/env node
/**
 * dsh-framecad —— v1.0.0 发布门禁（纯本地，不 publish、不 push）。
 *
 * 把发布前必须过的检查收成一个命令，本机与 CI 共用：
 *   1. 版本三处一致：package.json == CHANGELOG 顶部 [x.y.z] == market-entry versions[0]
 *      （给了 --expect <version> 时三者还必须等于它）；
 *   2. unit / host 两层测试全绿（都不需要 FreeCAD）；
 *   3. GUI e2e：FreeCAD 在线（RPC 127.0.0.1:9875 通）时跑、必须绿；离线则 SKIP（警告，
 *      上线后手动 npm run test:e2e）。--skip-e2e 强制跳过。
 *
 * 用法：
 *   node scripts/release-check.mjs
 *   node scripts/release-check.mjs --expect 1.0.0
 *   node scripts/release-check.mjs --skip-e2e
 *   node scripts/release-check.mjs --json
 *
 * 退出码：0 = 全过（含 e2e SKIP）；1 = 任一硬门失败；2 = 参数错误。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const NODE = process.execPath;
const RPC_HOST = '127.0.0.1';
const RPC_PORT = 9875; // 与 lib/rpc.js 默认一致

function parseArgs(argv) {
    const opts = { expect: null, json: false, skipE2e: false };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--json')
            opts.json = true;
        else if (a === '--skip-e2e')
            opts.skipE2e = true;
        else if (a === '--expect') {
            opts.expect = String(argv[++i] || '');
            if (!opts.expect)
                throw new Error('--expect 需要一个版本号参数');
        }
        else
            throw new Error('不认识的参数：' + a + '（支持 --expect <version> / --skip-e2e / --json）');
    }
    return opts;
}

function run(script, args = []) {
    const r = spawnSync(NODE, [path.join(ROOT, script), ...args], {
        cwd: ROOT, encoding: 'utf8', timeout: 600_000, windowsHide: true,
    });
    return { code: r.status === null ? 1 : r.status, out: String(r.stdout || '') + String(r.stderr || '') };
}

function probePort(host, port, timeoutMs = 1500) {
    return new Promise((resolve) => {
        const s = net.connect({ host, port });
        const done = (ok) => { s.destroy(); resolve(ok); };
        s.setTimeout(timeoutMs);
        s.on('connect', () => done(true));
        s.on('timeout', () => done(false));
        s.on('error', () => done(false));
    });
}

async function main() {
    let opts;
    try {
        opts = parseArgs(process.argv.slice(2));
    }
    catch (e) {
        process.stderr.write(String(e instanceof Error ? e.message : e) + '\n');
        process.exit(2);
    }

    const gates = [];
    const gate = (id, ok, detail, skipped = false) => {
        gates.push({ id, ok, detail, skipped });
        const tag = skipped ? 'SKIP' : (ok ? 'PASS' : 'FAIL');
        process.stdout.write('[' + tag + '] ' + id + ' — ' + detail + '\n');
    };

    // 1) 版本三处一致
    try {
        const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
        const version = String(pkg.version || '');
        if (!/^\d+\.\d+\.\d+$/.test(version))
            throw new Error('package.json version 不是 semver：' + version);
        const cl = /\[\s*(\d+\.\d+\.\d+)\s*\]/.exec(readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8'));
        const changelogVersion = cl ? cl[1] : null;
        const market = JSON.parse(readFileSync(path.join(ROOT, 'docs/market-entry.json'), 'utf8'));
        const marketVersion = market && Array.isArray(market.versions) && market.versions[0]
            ? String(market.versions[0].version || '') : null;
        const mismatches = [];
        if (changelogVersion !== version)
            mismatches.push('CHANGELOG 顶部 ' + String(changelogVersion) + ' ≠ ' + version);
        if (marketVersion !== version)
            mismatches.push('market-entry versions[0] ' + String(marketVersion) + ' ≠ ' + version);
        if (opts.expect && version !== opts.expect)
            mismatches.push('--expect ' + opts.expect + ' ≠ package.json ' + version);
        gate('version', mismatches.length === 0,
            mismatches.length ? mismatches.join('；') : 'package.json = CHANGELOG = market-entry = ' + version);
    }
    catch (e) {
        gate('version', false, String(e instanceof Error ? e.message : e));
    }

    // 2) unit / host（不需 FreeCAD）
    for (const t of ['tests/unit.mjs', 'tests/host.mjs']) {
        const r = run(t);
        const tail = r.out.trim().split('\n').filter(Boolean).slice(-2).join(' | ');
        gate(t.replace('tests/', '').replace('.mjs', ''), r.code === 0, r.code === 0 ? tail : '失败（exit ' + r.code + '）：' + tail);
    }

    // 3) GUI e2e（FreeCAD 在线时跑、必须绿；离线 SKIP）
    if (opts.skipE2e) {
        gate('e2e', true, '跳过（--skip-e2e）', true);
    }
    else {
        const online = await probePort(RPC_HOST, RPC_PORT);
        if (!online) {
            gate('e2e', true, 'SKIP：FreeCAD 未在线（' + RPC_HOST + ':' + RPC_PORT + ' 不通）——上线后手动 npm run test:e2e', true);
        }
        else {
            const r = run('tests/e2e.mjs');
            const tail = r.out.trim().split('\n').filter(Boolean).slice(-2).join(' | ');
            gate('e2e', r.code === 0, r.code === 0 ? tail : '失败（exit ' + r.code + '）：' + tail);
        }
    }

    const failed = gates.filter((g) => !g.ok && !g.skipped);
    const ok = failed.length === 0;
    const skipped = gates.filter((g) => g.skipped);
    if (opts.json) {
        process.stdout.write(JSON.stringify({ ok, gates }, null, 2) + '\n');
    }
    else {
        process.stdout.write('\nrelease:check ' + (ok ? 'PASS' : 'FAIL') +
            ' · ' + String(gates.length) + ' 门' +
            (skipped.length ? ' · 跳过：' + skipped.map((g) => g.id).join(', ') : '') +
            (failed.length ? ' · 未过：' + failed.map((g) => g.id).join(', ') : '') + '\n');
    }
    process.exit(ok ? 0 : 1);
}

main();