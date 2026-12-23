# Changelog

## [0.1.0] - 2026-12-23

### Added

- **首版（独立 bundle，与 dsh-freecad-plugin 零耦合）**：
  - `fr_health`：freecadcmd.exe 探测（config → `FC_FREECAD_CMD` → 安装目录扫描）。
  - `fr_frame`：铝型材框架契约 op——W/H/D（20mm 节距整数倍）+ levels + profile → 立柱+横梁装配（`.FCStd` + STEP）+ BOM 切割清单（连接件估算 + 总重）；回读实体数与包围盒验收。
  - 自带无头通道 `lib/headless.js`（`FC_HL_JSON` 标记 + `.result.json` 双通道兜底、8MB 上限、超时杀进程）；型材截面库 `lib/profiles.js`（2020/2040/2060/4040/4545/4080，参数化槽形轮廓）。
