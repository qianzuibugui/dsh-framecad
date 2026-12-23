/**
 * dsh-framecad —— 切割清单 CSV 生成（v0.6.0，纯函数，可单测）。
 *
 * 下料单：按 截面+长度 分组的切割行（与 computeBom 的 cuts 同源），每行附余料提示——
 * 按原料长度 stock_mm（默认 6000mm）算「每根可裁 / 需根数 / 每根余料」。
 * 余料为单一下料提示（每种长度单独占一根原料），未做混排嵌套优化——文档明示。
 * 返回不带 BOM 的 UTF-8 文本（BOM 由调用方落盘时加，保函数纯文本可单测）。
 * CRLF 行尾（Windows Excel/WPS 友好）。
 */
export const STOCK_MM_DEFAULT = 6000;

const esc = (s) => {
    const str = String(s);
    return /[",\r\n]/.test(str) ? '"' + str.replace(/"/g, '""') + '"' : str;
};

/**
 * @param {object} bom computeBom 的回执（用 cuts / total_length_mm / weight_kg）
 * @param {{stock_mm?: number}} opts 原料长度（默认 STOCK_MM_DEFAULT）
 * @returns {string} CSV 文本（无 BOM，CRLF）
 */
export function buildBomCsv(bom, opts = {}) {
    const stockRaw = Number(opts.stock_mm);
    const stock = Number.isFinite(stockRaw) && stockRaw > 0 ? stockRaw : STOCK_MM_DEFAULT;
    const lines = [];
    lines.push(['截面', '长度(mm)', '数量', '小计(mm)', '每根可裁(' + stock + 'mm)', '需根数', '每根余料(mm)'].map(esc).join(','));
    for (const c of bom.cuts) {
        const perBar = Math.floor(stock / c.length);
        const ok = perBar >= 1;
        const bars = ok ? Math.ceil(c.qty / perBar) : c.qty;          // 单根长于原料 → 每根一件
        const offcut = ok ? stock - perBar * c.length : stock - c.length; // 负余料显Flag「长于原料」
        lines.push([c.profile, c.length, c.qty, c.length * c.qty, ok ? perBar : 0, bars, offcut].map(esc).join(','));
    }
    lines.push('');
    lines.push(['总长(mm)', bom.total_length_mm].map(esc).join(','));
    lines.push(['预估重量(kg)', bom.weight_kg].map(esc).join(','));
    lines.push(['原料长度(mm/根)', stock].map(esc).join(','));
    return lines.join('\r\n') + '\r\n';
}