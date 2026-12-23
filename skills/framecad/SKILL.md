---
name: framecad
description: 铝型材框架设计（dsh-framecad，4 个 fr_* 工具，走 FreeCADMCP addon GUI 通道 + 纯 JS 交付工具）。做铝型材框架/货架/机架/工作台/开放式 PC 机箱、要 BOM 切割清单（CSV 下料单 + 余料提示）或 2D 展开图（前视/侧视线框 + 尺寸标注）时用：给外形尺寸 + 层数 + 截面，fr_frame 生成立柱+横梁装配（.FCStd + STEP，含按接头实放的连接件/层板/主板安装板/对角拉杆）+ BOM；fr_bom / fr_drawing 纯 JS 出 CSV / SVG（不需 FreeCAD）。尺寸一律 20mm 节距整数倍。与 dsh-freecad-plugin 完全独立，不共享代码。
---

# FrameCAD 铝型材框架（dsh-framecad）

> 当前版本：v1.0.0 · 4 个 `fr_*` 工具

四条铁律先记：

1. **先 `fr_health`**（GUI 通道工具 `fr_frame` 的前置）：RPC 不通就什么都别做，按回执修法走。
2. **单位永远是 mm，且 20mm 节距整数倍**：W/H/D 一律毫米、必须对齐 20mm 节距（T 型螺母 / 连接件孔位对齐通则）；非节距 → `INVALID_ARGS`。
3. **纯 JS 工具不需 FreeCAD**：`fr_bom`（CSV）/ `fr_drawing`（SVG）本地算——FreeCAD 没开也能出下料单与展开图。
4. **生成后必验收**：`fr_frame` 回读 solids / 包围盒 / 干涉（< 0.01 mm³）达标才放行；`FRAME_VERIFY_FAILED` 别交付。

## 回执信封：按 code 分支，不用匹配中文

每个工具回执末尾有 `envelope: ok=… · code=…`：

- **`ok=false` 看 `code`**：`INVALID_ARGS`（改参数重试）/ `RPC_UNREACHABLE`（先 `fr_health`，确认 FreeCAD + addon `auto_start_rpc=true`、端口 9875）/ `RPC_TIMEOUT` / `RPC_FAILED` / `FRAME_FAILED`（脚本执行 / 几何校验失败）/ `FRAME_VERIFY_FAILED`（回读实体数 / 包围盒与源不一致）/ `BOM_FAILED` / `TOOL_INTERNAL_ERROR`。
- **`ok=true` 的子状态码**：`OK`（fr_health）/ `FRAME_PASS`（fr_frame）/ `BOM_PASS`（fr_bom）/ `DRAWING_PASS`（fr_drawing）。
- **fr_health 探针是软信号**：ping / status 通即 `ok=true`；`execute_code` 执行探针失败给 ⚠ 行（不翻 ok）——看到 ⚠ 说明 GUI dispatch 真不能执行，`fr_frame` 跑不起来（`fr_bom` / `fr_drawing` 不受影响）。
- 完整码表见 `lib/envelope.js` 的 `CODES`。

## 流水线

### 1. 任务卡（动手前跟用户确认）

- 框架名 / 文档名；外包络 **W×H×D**（mm，20mm 节距整数倍）；截面（2020 / 2040 / 2060 / 4040 / 4545 / 4080）；层数 `levels`（搁板层数，顶层另计）；层板 `shelf`（none / panel）+ `panel_thickness`；主板 `board`（none / atx / matx / itx）；载荷分级 `load_class`（light / general / heavy）。
- 用途定工具：要装配（.FCStd + STEP）→ `fr_frame`；要下料单 → `fr_bom`；要展开图 → `fr_drawing`。
- **完成判据**：用户确认了任务卡——名称 / 尺寸 / 截面 / 层数 / 层板 / 主板 / 载荷分级 / 用途都定下来。

### 2. 健康检查（GUI 通道前置）

```
fr_health
```

→ ✓ RPC 可达 + addon / protocol 版本 + GUI dispatch + 执行探针 ✓。探针 ⚠ 或 RPC 不通 → 先修（FreeCAD 没开 / addon 没起 / 端口不对），别往下走。纯 JS 工具（`fr_bom` / `fr_drawing`）可跳过这步。

- **完成判据**：`fr_health` `ok=true` 且探针 ✓（或本次只用纯 JS 工具）。

### 3. 生成

```
fr_frame(width=1200, height=800, depth=600, profile="2020", levels=2, shelf="panel", panel_thickness=18, board="none", load_class="general", name="Shelf")
```

→ GUI 线程建装配 + STEP / FCStd + BOM。校验自动跑：节距 / 截面 / 层数 / 梁长 ≥ 60 / 层间距 / 层板厚度 / 主板安装条件 / 拉杆净空——非法 → `INVALID_ARGS`（按错误改）。

- **拉杆**：`load_class` light 不撑 / general 高度 > 1200mm 自动撑 / heavy 恒撑（后侧外面 1 根对角，端部 T 型螺母进立柱外侧槽）。截面系列建议（20 / 40 / 45）仅报告。
- **完成判据**：`code=FRAME_PASS`，回读 solids / 包围盒 / 干涉达标。

### 4. 复核（BOM / CSV / SVG）

- `fr_frame` 回执已带切割清单 + 连接件 / 层板 / 主板 / 拉杆实放计数 + 总重。
- 要 **CSV 下料单**：`fr_bom`（同参）→ `<name>.bom.csv`（按截面 + 长度分组 + 余料提示：每根可裁 / 需根数 / 每根余料，`stock_mm` 默认 6000；UTF-8 BOM）。余料为单一下料提示，未做混排嵌套优化。
- 要 **2D 展开图**：`fr_drawing`（同参）→ `<name>.svg`（前视 X-Z + 侧视 Y-Z 线框 + W/H/D 标注；含立柱 / 横梁 / 拉杆 / 主板板示意）。示意线框口径（非精确消隐工程图）。
- **完成判据**：CSV / SVG 落盘，切割行数与布局一致。

### 5. GUI 视口复核（精调用 dsh-freecad-plugin）

- dsh-framecad **无视口截图能力**；要看 / 精调生成的装配，用 `dsh-freecad-plugin` 打开 `.FCStd`（`fc_rt_see` 视口核对、`fc_measure` 量测）。
- **完成判据**：视口核对无明显错误（或用户接受数值回执）。

## 工具速查

| 工具 | 用途 | 读/写 | 通道 |
|---|---|---|---|
| `fr_health` | RPC / addon 就绪探测 + `execute_code` 执行探针（软信号） | 读 | GUI |
| `fr_frame` | W/H/D + 层数 + 截面 + 层板 + 主板 + 载荷分级 → 装配 + STEP/FCStd + BOM + 回读验收 | 写 | GUI |
| `fr_bom` | 切割清单 CSV 下料单 + 余料提示（stock_mm 默认 6000） | 写 | 纯 JS |
| `fr_drawing` | 2D 展开图 SVG（前视 / 侧视线框 + W/H/D 标注） | 写 | 纯 JS |

## 坑

- **FreeCAD 没开 / addon 没起**：`fr_health` 给修法（RPC `127.0.0.1:9875`，addon `auto_start_rpc=true`）。`fr_bom` / `fr_drawing` 不受影响（纯 JS）。
- **尺寸非 20mm 节距整数倍** → `INVALID_ARGS`：先把 W/H/D 对齐节距。
- **GUI 线程约束**：`fr_frame` 同步占 GUI 线程，FreeCAD 窗口卡住是正常——等它跑完，别反复重试堆积任务。
- **拉杆净空**：启用时校验端面半展不侵入梁带；矮框架 + heavy 可能报「太矮 / 与梁干涉」——加高 height 或减 levels。
- **简化模型**：连接件 / 层板 / 主板安装板 / 拉杆都只保证孔位节距与干涉判据，不追求厂商实物外观。
- **不做载荷校核**：承重 / 扭矩 / 挠度 / 屈曲都不做（需厂商载荷表）；载荷分级只做几何与净空粗判。
- **fr_bom 余料**是单一下料提示（每种长度单独占一根原料），未做混排嵌套优化；单根长于原料时负余料显Flag。

## 发布与部署

- **门禁**：`npm run release:check`（版本三处一致 → unit / host → GUI e2e；FreeCAD 在线时跑 e2e、离线则 SKIP 警告）。
- **测试**：`npm test`（unit + host）/ `npm run test:e2e`（GUI，需 FreeCAD 在线）/ `npm run test:all`。
- **发布**：GitHub Release + 插件市场索引（手动；本插件不自动 publish、不自动 push）。