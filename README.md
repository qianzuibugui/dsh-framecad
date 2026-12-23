# FrameCAD（dsh-framecad）

铝型材框架设计插件：给外形尺寸、层数与截面，生成立柱+横梁装配（`.FCStd` + STEP）与 BOM 切割清单。

**当前版本：v0.5.0**（2 个 `fr_*` 工具 · 1 读 + 1 写）

## 独立性

- 与 `dsh-freecad-plugin` **完全独立**：不 import 其任何代码，独立的 market-entry / CHANGELOG / 测试。
- 走 **FreeCADMCP addon GUI 通道**（自带精简 RPC 客户端，一次 spawn 直连，无 daemon）：需要 FreeCAD 正在运行且 addon 已加载（`auto_start_rpc`）。
- 工具面：`fr_health`（RPC/addon 就绪探测）、`fr_frame`（框架契约 op）。

## 快速开始

```text
fr_health
fr_frame(width=1200, height=800, depth=600, profile="2020", levels=2, name="Shelf")
```

输出：`Shelf.FCStd` + `Shelf.step` + `Shelf.bom.json`（切割清单 / 连接件实放计数 / 层板与底脚 / 主板安装板 / 对角拉杆 / 总重）。装配含按接头实放的角托架、T 型螺母与螺栓（简化模型，孔位按 20mm 节距对齐），搁板层默认各铺一块层板（`shelf=none` 关闭，`panel_thickness` 默认 18mm），立柱底各一个底脚。

## 规则

- 尺寸一律 20mm 节距整数倍（T 型螺母 / 连接件孔位对齐通则）。
- 型材截面库：2020 / 2040 / 2060 / 4040 / 4545 / 4080（槽宽、壁厚、线密度内置）。
- 验收：回读 STEP 的实体数（型材 + 连接件）须与布局一致，型材包围盒须等于包络，连接件与型材干涉 < 0.01 mm³，否则 `FRAME_VERIFY_FAILED`。
- 层板板底贴 X 梁顶面，安装点距梁端面 20mm（节距对齐）；层板厚度须小于层间距 − 型材高。
- 载荷分级 `load_class`：light 不撑 / general 高度 > 1200mm 自动撑 / heavy 恒撑——后侧外面 1 根对角拉杆（截面同框架，端部 T 型螺母进立柱外侧槽）；截面系列建议（20/40/45）仅报告。只做几何与净空粗判，**不做挠度 / 扭矩 / 屈曲校核**。

## 开发

```bash
npm test            # unit + host
npm run test:e2e    # GUI e2e：需 FreeCAD 在线 + FreeCADMCP addon
```
