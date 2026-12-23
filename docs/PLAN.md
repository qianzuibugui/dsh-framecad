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

- **规格冻结（2026-12-23）**：
  - `load_class`（light / general / heavy，默认 general）→ 拉杆策略：light=off；general=auto（height > 1200mm 时 on）；heavy=on（恒开）。截面系列推荐 light→20 / general→40 / heavy→45，**仅建议**（回执 + BOM 报告，不自动改 profile）。
  - 拉杆几何（启用时 1 根，`lib/braces.js`）：**后侧外面**斜撑——截面同框架型材（w 沿 Y 向外、h 垂直轴位于 XZ 面），背面贴包络后表面 y = D/2（立柱外表面），杆体 y ∈ [D/2, D/2+w]。轴端点在两后立柱中心线：A = (−(W/2−pw/2), zA)、B = (+(W/2−pw/2), zB)；zA = ph（立柱底上一节截面高）、zB = H − 2·ph（均节距对齐）。角度 θ = atan2(zB−zA, W−pw)，回执报告；超出 [30°, 45°] 给 ⚠ 建议（不拒绝——角度由 W/H 决定，几何上不可强制）。
  - 为什么外面：内贴面方案与梁端面 / 层板（y ≤ D/2 全深）干涉；外面方案层板 / 主板板 / 底脚全在 y ≤ D/2 或 z ≤ 0，天然避让，端部 Z 落在梁 / 托架带之间的净空即无干涉（与实物「拉杆端部避开横梁层」同理）。
  - 端部连接（简化口径）：每端 1 T 型螺母（恰填立柱外侧 Y 面槽，8×6 / 6×4 按系列）+ 1 同轴螺栓（头在杆外侧、杆穿杆件孔进槽，杆长 = w + 槽深）；螺栓孔 = 与轴端点同心的半圆槽口（开口在端面——实物为每端 2 螺栓 + 端部配件，简化为 1 螺栓同轴）。螺栓 X = 立柱中心线（T 型螺母须进槽），Z = 轴端点高（节距倍数）。
  - 净空校验（违反即错）：端面 Z 半展 ext = (h/2)·cosθ；zA − ext ≥ 0；zA + ext ≤ 最低层梁底；zB − ext ≥ 顶下邻层梁顶；zB + ext ≤ H − ph（顶层梁底）；zB − zA ≥ ph（太矮不撑）。
  - BOM：`braces` 段（count / policy / angle_deg / length_mm / t_nuts / screws / recommended_series）+ 斜撑计入切割清单与总长 / 总重；回读 solids 与干涉验收纳入拉杆件（每根 5 件：杆 + 2 T 型螺母 + 2 螺栓）。
- 明确边界：只做几何与稳定性粗判（拉杆存在性 + 净空），不做挠度 / 扭矩 / 屈曲校核（需厂商载荷表，文档明示）。
- 验收：GUI e2e 高框架 1200×1240×500 / 4040 / 2 层 / general → 自动拉杆 1 根、角度 ∈ [30°, 45°]、干涉 < 0.01 mm³、solids = 259；常规框架（H ≤ 1200）braces = 0。

### v0.6.0 交付增强

- ✅ 切割清单 CSV 导出（`fr_bom` + `lib/bomcsv.js`：按截面+长度分组的下料单，含余料提示——每根可裁/需根数/每根余料，stock_mm 默认 6000；纯 JS 不需 FreeCAD；UTF-8 BOM）。单一下料提示，未做混排嵌套优化。
- ✅ `fr_health` 增强：加 `execute_code` 空脚本探针（print 标记），确认 GUI dispatch 真能执行（不只 ping 通）。软信号（失败 ⚠ 不翻 ok）。GUI e2e 已验真实路径。
- **2D 展开图 SVG 规格冻结（2026-12-23）**：新工具 `fr_drawing` + `lib/drawing.js`（纯函数，纯 JS，不依赖 TechDraw GUI）。
  - 从 `computeLayout` 的布局参数生成**前视（X-Z）/ 侧视（Y-Z）**两幅正交线框图，并排 + 关键尺寸标注。
  - 前视：包络矩形 W×H；立柱 2 竖矩形（前后立柱投影重合画 2）；每层 X 梁横矩形（梁高 ph、跨 pw..W−pw）；斜拉杆对角线（`braceGeometry` ok 时，端点立柱中心线 zA→zB）；主板安装板矩形（board≠none，前表面 x/z 范围，虚线区分）。Y 梁前视为侧向边缘不画。
  - 侧视：包络矩形 D×H；立柱 2 竖矩形；每层 Y 梁横矩形。X 梁侧视边缘不画；斜拉杆在 X-Z 面、侧视不成对角，不画。
  - 尺寸标注：前视标 W（下）+ H（左）；侧视标 D（下）。H 共享只在前视标。层间距/接头编号引出线为后续可选（本片不做）。
  - 口径：示意线框（成员画外轮廓，非精确消隐工程图）；比例 scale = min(480/H, 820/max(W,D)) px/mm，viewBox 按内容自适应。
  - 验收：unit（SVG 含 svg/viewBox/front/side 组、W/H/D 标注、立柱/梁矩形数、拉杆线）+ host（fr_drawing 落盘 .svg、参数校验）。纯 JS 不需 FreeCAD，无需 e2e。

### v1.0.0 发布

- ✅ 随包 skill（`skills/framecad/SKILL.md`）：SOP（任务卡 → fr_health → fr_frame 生成 → BOM/CSV/SVG 复核 → GUI 视口复核）+ 四铁律 + code 分支 + 工具速查 + 坑；进 `files`（skills）。
- ✅ release 门禁（`scripts/release-check.mjs` + `npm run release:check`）：版本三处一致（package.json == CHANGELOG 顶 == market-entry versions[0]）→ unit / host → GUI e2e（FreeCAD 在线跑、离线 SKIP）；market-entry / CHANGELOG / README / DETAIL 同步。
- ✅ 发布准备：版本升 1.0.0（提交 c5c7f8e）；release:check 全过 4 门、unit 24 / host 8 / e2e 三跑绿。
- ⏳ 发布（对外动作，需用户 go-ahead）：git push → GitHub Release → 插件市场索引。本插件不自动 publish / push。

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
