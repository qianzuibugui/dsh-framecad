/**
 * dsh-framecad —— 插件配置 schema。
 * 只留 freecadcmd 定位与导出目录两个覆盖项；其余靠探测兜底。
 */
export const Config = {
    freecadCmdExe: {
        type: 'string',
        default: '',
        description: 'freecadcmd.exe 绝对路径（可选；不给则按 环境变量 FC_FREECAD_CMD → 安装目录扫描 探测）',
    },
    exportsDir: {
        type: 'string',
        default: '',
        description: '默认导出目录（可选；不给则用当前工作目录）',
    },
};
