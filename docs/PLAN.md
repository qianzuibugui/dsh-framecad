# FrameCAD 开发计划

> 当前版本：v0.1.0（骨架已装 profile 实测通过：`fr_health` + `fr_frame` 生成 1200×800×600 / 2020 / 2 层框架，STEP 回读 + BOM 落盘）。

## 原则（从旋钮复刻 18 轮教训沉淀）

1. **先编号规格，后建模**：每个里程碑先冻结参数表（带来源标记 measured/estimated/assumed），再写生成器。
2. **一轮只改一个变量**：垂直切片，每片只加一个能力；改完立即跑 headless e2e。
3. **量测先行**：型材尺寸以厂商规格表为准（槽宽 6/8mm、20mm 节距），不目测估算。
4. **无头优先**：不依赖 FreeCADMCP addon；GUI 侧只做着色/精调，不进主链路。

## 里程碑

### v0.2.0 连接件与孔位（先做）

- 角托架 / T 型螺母 / 端板简化模型库（`lib/connectors.js`）：按截面系列参数化，孔位按 20mm 节距对齐。
- `fr_frame` 生成时按接头放置连接件（每梁端 1 托架 + 2 T 型螺母），BOM 计数改为实放计数（去掉 estimate 标注）。
- 验收判据新增：连接件与型材干涉 0；孔位节距对齐检查（梁长 % 20 == 0 已有，新增连接件中心距立柱端面 ≥ 槽深）。
- 验收：headless e2e 生成 4040 框架，断言连接件实体数 = BOM 计数，干涉检查全 0。

### v0.3.0 层板与底脚

- 层板安装：按节距开槽的平板（厚度参数），搁板层数与层板一一对应；底脚 / 调平脚简化模型。
- `fr_frame` 新增参数：`shelf`（none / panel，默认 panel）、`panel_thickness`（默认 18mm）。
- 验收：层板与横梁干涉 0；层板孔位与 T 型螺母对齐。

### v0.4.0 对角拉杆与载荷分级

- `load_class`（light / general / heavy）：决定默认截面推荐（20 / 40 / 45mm 系列）与是否强制对角拉杆。
- 高度 > 1200mm 或载荷为 heavy 时自动加对角拉杆（斜撑，角度 30–45°），BOM 计入。
- 明确边界：只做几何与稳定性粗判（拉杆存在性），不做挠度 / 扭矩校核（需厂商载荷表，文档明示）。

### v0.5.0 交付增强

- 切割清单 CSV 导出（`fr_bom`：按长度分组的下料单，含余料提示）。
- 2D 展开图 SVG（纯 Python 从布局参数生成前视/侧视线框图 + 尺寸标注，不依赖 TechDraw GUI）。
- `fr_health` 增强：报告 freecadcmd 版本号，锁定支持版本矩阵。

### v1.0.0 发布

- 随包 skill（`framecad`）：SOP（尺寸 → 节距校验 → 生成 → BOM 复核 → GUI 精调）。
- release 门禁：`npm run release:check`（版本三处一致 → unit / host / headless e2e）；market-entry / CHANGELOG / README 同步。
- 发布：GitHub Release + 插件市场索引。

## 明确不做

- 承重 / 扭矩 / 屈曲校核（厂商载荷表依赖，不承诺安全）。
- GUI 通道 / 视口交互 / TechDraw 工程图（GUI-only，留给 dsh-freecad-plugin）。
- 定制连接件 CNC 设计（只做标准件简化模型）。
- 曲面 / 自由造型（铝型材框架是规则网格，不需要）。

## 风险

| 风险 | 缓解 |
|---|---|
| FreeCAD 版本 API 漂移（PartDesign/Assembly） | e2e 锁版本；`fr_health` 报告版本号 |
| freecadcmd 冷启动延迟（~1–2s/调用） | 框架一次生成一条脚本批量建模，不按件调用 |
| 连接件模型与厂商实物偏差 | 只做简化几何 + 孔位节距，文档标注"简化模型" |
| 同文档并发写覆盖 | 回执警告（与 fc_headless 同纪律），调用方串行 |
