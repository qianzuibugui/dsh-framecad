/**
 * dsh-framecad —— 2D 展开图 SVG（v0.6.0，纯函数，可单测）。
 *
 * 从 computeLayout 的布局参数生成前视（X-Z）/ 侧视（Y-Z）两幅正交线框图 + 关键尺寸标注，
 * 不依赖 TechDraw GUI。口径：示意线框（成员画外轮廓矩形，非精确消隐工程图）。
 *  - 前视：包络 W×H；立柱 2 竖矩形（前后立柱投影重合）；每层 X 梁横矩形；
 *    斜拉杆对角线（braceGeometry ok 时）；主板安装板矩形（board≠none，虚线）。
 *    Y 梁前视为侧向边缘不画。
 *  - 侧视：包络 D×H；立柱 2 竖矩形；每层 Y 梁横矩形。X 梁边缘不画；
 *    斜拉杆在 X-Z 面、侧视不成对角，不画。
 *  - 尺寸：前视 W（下）+ H（左）；侧视 D（下）。H 共享只在前视标。
 *  - 比例 scale = min(480/H, 820/max(W,D)) px/mm；viewBox 按内容自适应。
 *
 * 接头编号引出线 / 层间距标注为后续可选（本片不做）。
 */
import { profileDef } from './profiles.js';
import { computeBraces, braceGeometry } from './braces.js';
import { formFactor } from './motherboard.js';

const PANEL_H = 480;      // 目标面板内容高（px）
const MAX_PANEL_W = 820;  // 单面板内容宽上限（px）
const M_L = 64, M_T = 56, M_R = 40, M_B = 64;  // 边距
const GAP = 96;           // 面板间距

const r2 = (n) => Number(n.toFixed(2));

function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * @param {object} args 框架参数（width/height/depth/profile/levels/board/...）
 * @param {object} layout computeLayout 的回执（tiers/parts）
 * @returns {string} SVG 文本（无 XML 声明，可直接内嵌或存 .svg）
 */
export function buildDrawingSvg(args, layout) {
    const p = profileDef(args.profile);
    if (!p) throw new Error('未知型材截面: ' + String(args.profile));
    const W = args.width, H = args.height, D = args.depth;
    const pw = p.w, ph = p.h;
    const scale = Math.min(PANEL_H / H, MAX_PANEL_W / Math.max(W, D));
    const frontW = W * scale, sideW = D * scale, panelH = H * scale;
    const viewW = M_L + frontW + GAP + sideW + M_R;
    const viewH = M_T + panelH + M_B;
    const OX_S = M_L + frontW + GAP;          // 侧视原点 x
    const fz = (z) => M_T + (H - z) * scale;  // world z → svg y（翻转）
    const out = [];
    out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${r2(viewW)} ${r2(viewH)}" font-family="sans-serif" font-size="13">`);
    out.push(`<text x="${M_L}" y="30" fill="#222">FrameCAD 展开图 · ${esc(p.name)} · ${W}×${H}×${D}mm · 前视(X-Z) / 侧视(Y-Z)</text>`);

    // ---- 前视（X-Z）----
    out.push(`<g id="front" stroke="#444" fill="none">`);
    out.push(`<rect x="${M_L}" y="${M_T}" width="${r2(frontW)}" height="${r2(panelH)}" stroke="#000"/>`); // 包络
    // 立柱 2 竖矩形
    out.push(`<rect x="${M_L}" y="${M_T}" width="${r2(pw * scale)}" height="${r2(panelH)}"/>`);
    out.push(`<rect x="${r2(M_L + (W - pw) * scale)}" y="${M_T}" width="${r2(pw * scale)}" height="${r2(panelH)}"/>`);
    // 每层 X 梁横矩形
    for (const t of layout.tiers) {
        out.push(`<rect x="${r2(M_L + pw * scale)}" y="${r2(fz(t.z + ph / 2))}" width="${r2((W - 2 * pw) * scale)}" height="${r2(ph * scale)}"/>`);
    }
    // 主板安装板（board≠none，前表面，虚线）
    const ff = (args.board ?? 'none') !== 'none' ? formFactor(args.board) : null;
    if (ff) {
        const bottomZ = layout.tiers[0].z;
        out.push(`<rect x="${r2(M_L + ((W - ff.width) / 2) * scale)}" y="${r2(fz(bottomZ + ff.height))}" width="${r2(ff.width * scale)}" height="${r2(ff.height * scale)}" stroke="#16a" stroke-dasharray="6 3"/>`);
        out.push(`<text x="${r2(M_L + (W / 2) * scale)}" y="${r2(fz(bottomZ + ff.height / 2))}" fill="#16a" stroke="none" text-anchor="middle">${esc(ff.name.toUpperCase())} 板</text>`);
    }
    // 斜拉杆对角线（与 fr_frame 一致：仅 load_class 策略启用时画）
    const g = braceGeometry(args);
    if (computeBraces(args, layout).enabled && g.ok) {
        out.push(`<line x1="${r2(M_L + (pw / 2) * scale)}" y1="${r2(fz(g.zA))}" x2="${r2(M_L + (W - pw / 2) * scale)}" y2="${r2(fz(g.zB))}" stroke="#d33" stroke-width="3"/>`);
        out.push(`<text x="${r2(M_L + (W / 2) * scale)}" y="${r2(fz((g.zA + g.zB) / 2) - 6)}" fill="#d33" stroke="none" text-anchor="middle">拉杆 ${g.theta_deg}°</text>`);
    }
    out.push(`</g>`);
    out.push(`<text x="${r2(M_L + frontW / 2)}" y="${r2(M_T - 8)}" fill="#222" text-anchor="middle">前视 X-Z</text>`);
    // W 标注（下）
    const dimY = M_T + panelH + 26;
    out.push(`<g stroke="#666" fill="#333">`);
    out.push(`<line x1="${M_L}" y1="${dimY}" x2="${r2(M_L + frontW)}" y2="${dimY}"/>`);
    out.push(`<line x1="${M_L}" y1="${dimY - 4}" x2="${M_L}" y2="${dimY + 4}"/><line x1="${r2(M_L + frontW)}" y1="${dimY - 4}" x2="${r2(M_L + frontW)}" y2="${dimY + 4}"/>`);
    out.push(`<text x="${r2(M_L + frontW / 2)}" y="${r2(dimY + 16)}" text-anchor="middle" stroke="none">W ${W}</text>`);
    // H 标注（左）
    out.push(`<line x1="${M_L - 26}" y1="${M_T}" x2="${M_L - 26}" y2="${r2(M_T + panelH)}"/>`);
    out.push(`<line x1="${M_L - 30}" y1="${M_T}" x2="${M_L - 22}" y2="${M_T}"/><line x1="${M_L - 30}" y1="${r2(M_T + panelH)}" x2="${M_L - 22}" y2="${r2(M_T + panelH)}"/>`);
    out.push(`<text x="${M_L - 34}" y="${r2(M_T + panelH / 2)}" text-anchor="end" stroke="none">H ${H}</text>`);
    out.push(`</g>`);

    // ---- 侧视（Y-Z）----
    out.push(`<g id="side" stroke="#444" fill="none">`);
    out.push(`<rect x="${r2(OX_S)}" y="${M_T}" width="${r2(sideW)}" height="${r2(panelH)}" stroke="#000"/>`);
    out.push(`<rect x="${r2(OX_S)}" y="${M_T}" width="${r2(ph * scale)}" height="${r2(panelH)}"/>`);
    out.push(`<rect x="${r2(OX_S + (D - ph) * scale)}" y="${M_T}" width="${r2(ph * scale)}" height="${r2(panelH)}"/>`);
    for (const t of layout.tiers) {
        out.push(`<rect x="${r2(OX_S + ph * scale)}" y="${r2(fz(t.z + ph / 2))}" width="${r2((D - 2 * ph) * scale)}" height="${r2(ph * scale)}"/>`);
    }
    out.push(`</g>`);
    out.push(`<text x="${r2(OX_S + sideW / 2)}" y="${r2(M_T - 8)}" fill="#222" text-anchor="middle">侧视 Y-Z</text>`);
    // D 标注（下）
    out.push(`<g stroke="#666" fill="#333">`);
    out.push(`<line x1="${r2(OX_S)}" y1="${dimY}" x2="${r2(OX_S + sideW)}" y2="${dimY}"/>`);
    out.push(`<line x1="${r2(OX_S)}" y1="${dimY - 4}" x2="${r2(OX_S)}" y2="${dimY + 4}"/><line x1="${r2(OX_S + sideW)}" y1="${dimY - 4}" x2="${r2(OX_S + sideW)}" y2="${dimY + 4}"/>`);
    out.push(`<text x="${r2(OX_S + sideW / 2)}" y="${r2(dimY + 16)}" text-anchor="middle" stroke="none">D ${D}</text>`);
    out.push(`</g>`);

    out.push(`</svg>`);
    return out.join('\n');
}
