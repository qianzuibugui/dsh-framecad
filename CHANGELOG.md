# Changelog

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
