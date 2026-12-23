# FrameCAD 开发计划

> 当前版本：v0.4.0（`fr_health` + `fr_frame`：框架 + 连接件实放 + 层板/底脚 + 主板安装板，GUI e2e PASS；GUI-only：自带精简 RPC 客户端，一次 spawn 直连 FreeCADMCP addon，无 daemon、不 import dsh-freecad-plugin 任何代码）。

## 前置条件（GUI-only 通道）

- FreeCAD GUI 正在运行，FreeCADMCP addon 已加载且 `auto_start_rpc=true`（RPC 127.0.0.1:9875）。
- Python 探测链：`config.python` → `FC_PYTHON` → 常见安装路径 → PATH 的 `python`。
- `fr_health` 探测失败时按回执修法排查（FreeCAD 未开 / addon 未起 / 端口不对）。
- 生成是一次性批量活，调用方串行；生成前不占用已打开文档（脚本内 `newDocument`）。

## 原则（从旋钮复刻 18 轮教训沉淀）

1. **先编号规格，后建模**：每个里程碑先冻结参数表（带来源标记 measured/estimated/assumed），再写生成器。
2. **一轮只改一个变量**：垂直切片，每片只加一个能力；改完先跑 `npm test`（unit + host），GUI 在线时补 `npm run test:e2e`。
3. **量测先行**：型材尺寸以厂商规格表为准（槽宽 6/8mm、槽深 4/6mm、20mm 节距），不目测估算。
4. **GUI 通道优先**：架子生成是一次性批量活，一次只跑一个插件时无 daemon 抢占问题；精简 RPC 客户端（一次 spawn 直连 addon）够用，不做持久 daemon。
5. **视口复核**：GUI e2e 通过后，调用方在 FreeCAD 视口看一眼（`fc_rt_see` 类复核）再交付，不只信数值回执。

## 里程碑

### v0.2.0 连接件与孔位（先做）

- 连接件简化模型库（`lib/connectors.js`）：角托架 / T 型螺母 / 螺栓，按截面系列参数化（20 系列板厚 4mm / 40 系列 6mm，螺栓 M5 / M8），臂长 60mm（3 节距），孔位按 20mm 节距对齐。简化模型口径：两臂板贴外侧面、T 型螺母填槽、螺栓穿孔过槽——只做孔位节距与干涉判据，不追求厂商实物外观。
- `fr_frame` 生成时按接头实放连接件（每梁端 1 角托架 + 4 T 型螺母 + 4 螺栓，两臂各 2 孔），BOM 计数改为实放计数（去掉 estimate 标注）。
- 验收判据新增：连接件与型材干涉 < 0.01 mm³（脚本内 common 体积求和）；孔位距梁端面 / 层中心为 20mm 倍数且 ≥ 槽深（单测 + 生成时校验）；回读 solids = 型材件数 + 连接件件数。
- 附带收紧校验：梁长 ≥ 角托架臂长 60mm；层间距 ≥ max(型材高 + 一节距，60mm)。
- 验收：GUI e2e 生成 4040 框架（600×800×500 / 2 层），断言连接件实体数 = BOM 计数、干涉全 0、包围盒（仅型材）= 包络。

### v0.3.0 层板与底脚

- 层板安装：按节距开槽的平板（厚度参数），搁板层数与层板一一对应；底脚 / 调平脚简化模型。
- `fr_frame` 新增参数：`shelf`（none / panel，默认 panel）、`panel_thickness`（默认 18mm）。
- 验收：层板与横梁干涉 0；层板孔位与 T 型螺母对齐；GUI e2e 断言层板实体数 = 搁板层数。

### v0.4.0 PC 机箱模式（主板安装板）

- `board`（none / atx / matx / itx）：竖直安装板贴前侧 X 梁内表面，支架 x 位置 20mm 节距对齐、支架行取板高内层中心线，T 型螺母恰填梁内槽；BOM `board` 段。
- 后续补：显卡支撑支架、电源托架（调研共性：显卡 C 型支架 / 电源不限向托架）。
- 验收：GUI e2e 2020 开放式机箱（440×440×360 / ATX / shelf=none），安装板 9 件、干涉 0。

### v0.5.0 对角拉杆与载荷分级

- `load_class`（light / general / heavy）：决定默认截面推荐（20 / 40 / 45mm 系列）与是否强制对角拉杆。
- 高度 > 1200mm 或载荷为 heavy 时自动加对角拉杆（斜撑，角度 30–45°），BOM 计入。
- 明确边界：只做几何与稳定性粗判（拉杆存在性），不做挠度 / 扭矩校核（需厂商载荷表，文档明示）。

### v0.6.0 交付增强

- 切割清单 CSV 导出（`fr_bom`：按长度分组的下料单，含余料提示）。
- 2D 展开图 SVG（纯 JS 从布局参数生成前视 / 侧视线框图 + 尺寸标注，不依赖 TechDraw GUI）；接头编号引出线为后续可选（TechDraw GUI 通道，评估后再定）。
- `fr_health` 增强：加 `execute_code` 空脚本探针，确认 GUI dispatch 真能执行（不只 ping 通）。

### v1.0.0 发布

- 随包 skill（`framecad`）：SOP（尺寸 → 节距校验 → 生成 → BOM 复核 → GUI 视口复核）。
- release 门禁：`npm run release:check`（版本三处一致 → unit / host / GUI e2e）；market-entry / CHANGELOG / README 同步。
- 发布：GitHub Release + 插件市场索引。

## 明确不做

- 承重 / 扭矩 / 屈曲校核（厂商载荷表依赖，不承诺安全）。
- 定制连接件 CNC 设计（只做标准件简化模型）。
- 曲面 / 自由造型（铝型材框架是规则网格，不需要）。

## 风险

| 风险 | 缓解 |
|---|---|
| FreeCAD 版本 API 漂移（Part / execute_code） | e2e 锁版本（FreeCAD 26.3 / addon 0.1.34 / protocol 7）；`fr_health` 报告 addon/协议版本 |
| GUI 通道需要 FreeCAD 在线 + addon | `fr_health` 探测失败给修法；一次只跑一个插件时无 daemon 抢占 |
| 连接件模型与厂商实物偏差 | 只做简化几何 + 孔位节距，文档标注"简化模型" |
| 同文档并发写覆盖 | 调用方串行；生成前不占用已打开文档 |
