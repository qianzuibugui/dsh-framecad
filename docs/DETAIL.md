# FrameCAD 详情（v0.5.0）

铝型材框架设计插件：参数化生成立柱+横梁框架装配、导出 STEP/FCStd、写 BOM 切割清单。

## 通道

- **仅 FreeCADMCP addon GUI 通道**：`lib/rpc.js` 自带精简实现（Python 片段经 stdin 收 JSON 负载直连 XML-RPC，一次 spawn 一次调用，无 daemon）；`fr_health` 探 ping + `get_rpc_status`。
- 不依赖 `dsh-freecad-plugin` 的任何代码；架子生成是一次性批量活，一次只跑一个插件时无通道冲突。

## 工具面

| 工具 | 模式 | 说明 |
|---|---|---|
| `fr_health` | 读 | ping + `get_rpc_status`（RPC 可达性 / addon 版本 / GUI dispatch） |
| `fr_frame` | 写 | W/H/D（20mm 节距整数倍）+ levels + profile + shelf/panel_thickness + board + load_class → GUI 线程建装配 + STEP/FCStd + BOM；回读实体数与包围盒验收 |

## 领域模型

- 截面库 `lib/profiles.js`：2020 / 2040 / 2060 / 4040 / 4545 / 4080（w/h、槽宽、槽深、壁厚、螺栓、线密度）；截面轮廓 = 外矩形四边各开居中矩形槽。
- 布局 `lib/frame.js`：立柱外表面与包络齐平；横梁 butt 接（梁长 = 包络 − 2×立柱对应向尺寸）；层中心在 [ph/2, H−ph/2] 均匀分布。
- 连接件 `lib/connectors.js`：每梁端 1 角托架 + 4 T 型螺母 + 4 螺栓（简化模型，孔位 20mm 节距对齐）。
- 层板与底脚 `lib/panels.js`：搁板层各一块板（板底贴 X 梁顶面）+ 每立柱底 1 底脚。
- 主板安装板 `lib/motherboard.js`：竖直板贴前侧 X 梁内表面，支架节距对齐（board=atx/matx/itx）。
- 对角拉杆 `lib/braces.js`：load_class（light/general/heavy）决定后侧外面斜撑——light 不撑 / general H>1200 自动撑 / heavy 恒撑；截面同框架，每端 T 型螺母进立柱外侧槽 + 同轴螺栓；截面系列建议仅报告。
- BOM：按截面+长度合并切割清单（含斜撑）；连接件 / 层板 / 主板安装件 / 拉杆实放计数（与生成脚本同源）；总重按线密度（仅型材）。

## 已知边界

- 不做承重 / 扭矩 / 挠度校核（需厂商载荷表）；连接件为简化模型（孔位节距与干涉判据保证，不追求厂商实物外观）。
- 无视口截图能力（GUI 工具 `fc_rt_see` 在 freecad 插件里）；精调请用 `dsh-freecad-plugin` 打开生成的 `.FCStd`。
- GUI 通道需要 FreeCAD 正在运行且 FreeCADMCP addon 已加载（`auto_start_rpc`）；`fr_health` 探测失败给修法。
