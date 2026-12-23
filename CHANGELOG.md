# Changelog

## [1.0.0] - 2026-12-23

### Added

- **随包 skill `framecad`（`skills/framecad/SKILL.md`）**：SOP——任务卡（尺寸 / 截面 / 层数 / 层板 / 主板 / 载荷分级 / 用途）→ `fr_health`（GUI 通道前置）→ `fr_frame` 生成 → BOM / CSV / SVG 复核 → GUI 视口复核（精调用 dsh-freecad-plugin）。四条铁律 + 回执 code 分支 + 工具速查 + 坑 + 发布。进 package `files`（`skills`），随 bundle 装配可被 DSH 发现。
- **发布门禁 `npm run release:check`（`scripts/release-check.mjs`）**：版本三处一致（package.json == CHANGELOG 顶部 == market-entry versions[0]，`--expect` 可选）→ unit / host 全绿 → GUI e2e（FreeCAD 在线跑、必须绿；离线 SKIP 警告，`--skip-e2e` 强制跳过）。`--json` 机器可读；退出码 0 / 1 / 2。对齐 dsh-freecad-plugin 的 release:check 模式（无 docs-gen，e2e 替 docs 测试）。

### Changed

- 版本升 1.0.0；market-entry.json 全量同步（4 工具描述 + versions 倒序 1.0.0→0.1.0）；README / DETAIL 版本与发布说明同步。
- 发布：GitHub Release + 插件市场索引为手动对外动作（本插件不自动 publish / push）。

## [0.6.0] - 2026-12-23

### Added

- **fr_health 加 execute_code 空脚本探针**：ping + get_rpc_status 之外再跑一次 execute_code（print 标记），确认 GUI dispatch 真能执行（不只 ping 通）。软信号——探针失败给 ⚠ 行不翻 ok（ping/status 通即 ok=true），避免破坏只查可达性的调用方契约；回执带往返 ms。GUI e2e 已验真实路径。
- **fr_bom 切割清单 CSV（`lib/bomcsv.js`）**：新工具，纯 JS 本地计算（不需 FreeCAD 在线）。与 fr_frame 同参 → 写 `<name>.bom.csv`：按截面+长度分组的切割行 + 余料提示（每根可裁 / 需根数 / 每根余料，原料长度 stock_mm 默认 6000mm）。落盘加 UTF-8 BOM（Excel/WPS 中文兼容）。余料为单一下料提示（每种长度单独占一根原料），未做混排嵌套优化；单根长于原料时负余料显Flag。
- **fr_drawing 2D 展开图 SVG（`lib/drawing.js`）**：新工具，纯 JS（不需 FreeCAD / TechDraw）。与 fr_frame 同参 → 写 `<name>.svg`：前视（X-Z）+ 侧视（Y-Z）正交线框 + W/H/D 尺寸标注；含立柱 / 横梁 / 斜拉杆（按 load_class 门控）/ 主板安装板（虚线）示意。示意线框口径（成员画外轮廓，非精确消隐工程图）。接头编号引出线 / 层间距标注为后续可选。
- envelope 加 BOM_PASS / BOM_FAILED / DRAWING_PASS 码；TOOL_ORDER 加 fr-bom / fr-drawing。

### Changed

- 工具面 2 → 4（fr_health / fr_frame / fr_bom / fr_drawing）；fr_bom 与 fr_drawing 为纯 JS 交付工具，不需 FreeCAD 在线（unit + host 全验，无需 e2e）。

## [0.5.0] - 2026-12-23

### Added

- **对角拉杆与载荷分级（`lib/braces.js`）**：`fr_frame` 新增 `load_class`（light / general / heavy，默认 general）——light 不撑、general 高度 > 1200mm 自动撑、heavy 恒撑。拉杆为后侧外面 1 根对角：截面同框架型材（w 沿 Y 向外、h 垂直轴），背面贴包络后表面；轴端点在两后立柱中心线（zA = ph、zB = H − 2·ph，节距对齐）；每端 1 T 型螺母（恰填立柱外侧槽）+ 1 同轴螺栓（简化口径：孔为与轴端点同心的半圆槽口）。外面方案与层板 / 主板安装板 / 底脚天然避让，端部 Z 落在梁 / 托架带净空内。
- 截面系列建议（light→20 / general→40 / heavy→45）：仅回执 + BOM 报告，不自动改 profile；当前截面低于建议时给 ⚠。
- BOM 新增 `braces` 段（count / policy / load_class / angle_deg / length_mm / t_nuts / screws / recommended_series）；斜撑计入切割清单、总长与总重；回读 solids 与干涉验收纳入拉杆件（每根 5 件）。
- 拉杆角度 θ = atan2(zB−zA, W−pw) 回执报告；超出 [30°, 45°] 给 ⚠ 建议（角度由 W/H 决定，几何上不可强制，不拒绝）。

### Changed

- 校验：`load_class` 取值；启用时净空校验——端面 Z 半展 ext = (h/2)·cosθ 不侵入最低层 / 顶下邻层 / 顶层梁带，zB − zA ≥ ph（太矮不撑）。
- `docs/PLAN.md` v0.5.0 规格冻结（含「为什么外面」推导与简化口径标记）。
- 明确边界：只做几何存在性与净空粗判，不做挠度 / 扭矩 / 屈曲校核（需厂商载荷表）。

## [0.4.0] - 2026-12-23

### Added

- **PC 机箱模式：主板安装板（`lib/motherboard.js`）**：`fr_frame` 新增 `board`（none / atx / matx / itx，默认 none）。竖直安装板贴前侧 X 梁内表面，支架 x 位置按 20mm 节距对齐、支架行取板高范围内的层中心线，T 型螺母恰填梁内槽；主板本体不建模（标准铜柱固定到板上）。
- BOM 新增 `board` 段；回读 solids 计数与干涉验收纳入主板安装件。调研结论：2020 开放式机箱共性为 M4/M5 T 型螺母 + 支架导轨 + 显卡/电源支架（FrameCAD 当前只做安装板，显卡/电源支架后续补）。

### Changed

- 校验：`board` 取值、板宽 ≤ 立柱内宽、板高 ≤ 层间可用高、板高范围内 ≥ 2 行支架。
- `docs/PLAN.md` 里程碑调整：v0.4.0 = PC 机箱模式；对角拉杆与载荷分级顺延 v0.5.0，交付增强 v0.6.0。

## [0.3.0] - 2026-12-23

### Added

- **层板与底脚（`lib/panels.js`）**：`fr_frame` 新增 `shelf`（none / panel，默认 panel）与 `panel_thickness`（默认 18mm）。层板只铺搁板层，板底贴 X 梁顶面、每根 X 梁两端 1 安装点（距梁端面 20mm 节距对齐），板孔 + 梁顶槽 T 型螺母 + 螺栓；每根立柱底 1 底脚（方形底板 + 填槽圆柱杆）。
- BOM 新增 `panels` 段（层板数 / 厚度 / 安装件计数 / 底脚数）；回读 solids 计数与干涉验收纳入层板 / 安装件 / 底脚。

### Changed

- 校验：`shelf` 取值、`panel_thickness` 正数与「< 层间距 − 型材高」（否则顶到上一层梁）。

## [0.2.0] - 2026-12-23

### Added

- **连接件实放（`lib/connectors.js`）**：角托架 / T 型螺母 / 螺栓简化模型库，按截面系列参数化（20 系列板厚 4mm / M5、40 系列板厚 6mm / M8）；臂长 60mm（3 节距），孔位按 20mm 节距对齐。
- `fr_frame` 按接头实放连接件（每梁端 1 角托架 + 4 T 型螺母 + 4 螺栓）；BOM 连接件计数改为实放（去掉 estimate 标注）。
- 验收新增：连接件与型材干涉 < 0.01 mm³（脚本内 `common()` 体积求和）；回读 solids = 型材件数 + 连接件件数；型材包围盒验收改用仅型材对象（连接件外凸不计入包络）。

### Changed

- 校验收紧：梁长 ≥ 角托架臂长 60mm（width/depth 下限改为 2×型材宽/高 + 60）；层间距 ≥ max(型材高 + 一节距，60mm)。
- `docs/PLAN.md` 按 GUI-only 通道修订（里程碑验收改为 GUI e2e、补前置条件与视口复核原则）。

## [0.1.0] - 2026-12-23

### Added

- **首版（独立 bundle，与 dsh-freecad-plugin 零耦合）**：
  - `fr_health`：freecadcmd.exe 探测（config → `FC_FREECAD_CMD` → 安装目录扫描）。
  - `fr_frame`：铝型材框架契约 op——W/H/D（20mm 节距整数倍）+ levels + profile → 立柱+横梁装配（`.FCStd` + STEP）+ BOM 切割清单（连接件估算 + 总重）；回读实体数与包围盒验收。
  - 自带无头通道 `lib/headless.js`（`FC_HL_JSON` 标记 + `.result.json` 双通道兜底、8MB 上限、超时杀进程）；型材截面库 `lib/profiles.js`（2020/2040/2060/4040/4545/4080，参数化槽形轮廓）。
