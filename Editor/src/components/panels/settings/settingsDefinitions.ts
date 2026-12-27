import {
  MAX_AI_CONTEXT_COMPACTION_THRESHOLD,
  MAX_AI_REQUEST_TIMEOUT_MINUTES,
  MAX_AI_TOOL_CALL_BUDGET,
  MAX_LIVE_SCREEN_FRAME_RATE,
  MIN_AI_CONTEXT_COMPACTION_THRESHOLD,
  MIN_AI_REQUEST_TIMEOUT_MINUTES,
  MIN_AI_TOOL_CALL_BUDGET,
  MIN_LIVE_SCREEN_FRAME_RATE,
  type ConfigCategory,
  type ConfigState,
} from "@/stores/app/configStore";
import { LARGE_GRAPH_NODE_COUNT } from "@/core/routing";
import { HANDLE_DIRECTION_OPTIONS } from "../../flow/nodes/constants";
import { getProviderOptions } from "@/utils/ai/providers";

/**配置项控件类型 */
export type ConfigItemType =
  | "switch"
  | "select"
  | "inputNumber"
  | "input"
  | "textarea"
  | "inputPassword"
  | "slider"
  | "button"
  | "custom";

/**配置项声明式定义 */
export interface ConfigItemDef {
  /**store 字段名（custom 类型可用虚拟 key） */
  key: keyof ConfigState["configs"] | string;
  /**所属 Tab 分区 */
  category: ConfigCategory;
  /**子分类标题；独立区块自行提供标题时留空 */
  section?: string;
  /**显示名称 */
  label: string;
  /**提示标题 */
  tipTitle: string;
  /**提示内容 */
  tipContent: string;
  /**控件类型 */
  type: ConfigItemType;
  /**select 选项 */
  options?: { value: unknown; label: string }[];
  /**switch 开启文本 */
  checkedChildren?: string;
  /**switch 关闭文本 */
  unCheckedChildren?: string;
  /**inputNumber/slider 最小值 */
  min?: number;
  /**inputNumber/slider 最大值 */
  max?: number;
  /**inputNumber/slider 步长 */
  step?: number;
  /**inputNumber 后缀 */
  addonAfter?: string;
  /**input/inputPassword 占位文本 */
  placeholder?: string;
  /**动态占位文本（优先级高于 placeholder，可根据其他配置项值动态变化） */
  dynamicPlaceholder?: (configs: ConfigState["configs"]) => string;
  /**动态提示内容（优先级高于 tipContent，可根据其他配置项值动态变化） */
  dynamicTipContent?: (configs: ConfigState["configs"]) => string;
  /**自定义渲染标识 */
  customRender?: string;
  /**条件显隐 */
  visible?: (configs: ConfigState["configs"]) => boolean;
  /**预配置守卫动作标识 */
  guardAction?: string;
  /**守卫引导弹窗标题 */
  guardPromptTitle?: string;
  /**守卫引导弹窗描述 */
  guardPromptDescription?: string;
  /**排序权重（越小越靠前） */
  order?: number;
  /**控件样式宽度 */
  controlWidth?: number;
  /**是否隐藏左侧标签（自定义区块占满整行时使用） */
  hideLabel?: boolean;
  /**自定义区块自行提供布局，不使用单项卡片容器 */
  standalone?: boolean;
}

/** 各 Provider 类型对应的配置示例 */
const AI_PROVIDER_EXAMPLES: Record<
  string,
  { url: string; key: string; models: string }
> = {
  custom: {
    url: "https://api.example.com/v1",
    key: "sk-xxxx",
    models: "deepseek-chat / qwen-plus",
  },
  openai: {
    url: "https://api.openai.com",
    key: "sk-proj-xxxx",
    models: "gpt-5 / gpt-4o",
  },
  anthropic: {
    url: "https://api.anthropic.com",
    key: "sk-ant-xxxx",
    models: "claude-sonnet / claude-haiku",
  },
  gemini: {
    url: "https://generativelanguage.googleapis.com",
    key: "AIzaSyXXXX",
    models: "gemini-2.5-flash / gemini-2.5-pro",
  },
};

const getAIExample = (configs: ConfigState["configs"]) =>
  AI_PROVIDER_EXAMPLES[configs.aiProviderType] || AI_PROVIDER_EXAMPLES.custom;

/**所有配置项定义 */
export const settingsDefinitions: ConfigItemDef[] = [
  // ==================== 导出 (export) ====================
  {
    key: "configHandlingMode",
    category: "export",
    section: "保存与协议",
    label: "配置保存方案",
    tipTitle: "配置保存方案",
    tipContent:
      "集成导出：配置嵌入 Pipeline 文件，适合单文件分享\n分离导出：配置存储至独立 .mpe.json 文件，便于版本管理\n不导出：不保存任何配置，导入时触发自动布局",
    type: "select",
    options: [
      { value: "integrated", label: "集成导出" },
      { value: "separated", label: "分离导出" },
      { value: "none", label: "不导出" },
    ],
    guardAction: "export",
    guardPromptTitle: "确认导出配置",
    guardPromptDescription:
      "首次导出时，请确认 Pipeline 配置的导出方式后再导出",
    order: 1,
  },
  {
    key: "pipelineProtocolVersion",
    category: "export",
    section: "保存与协议",
    label: "Pipeline 导出版本",
    tipTitle: "Pipeline 导出版本",
    tipContent:
      "v2：使用嵌套对象结构\n{ recognition: { type: 'X', param: {...} } }\n\nv1：参数平铺在节点根对象\n{ recognition: 'X', template: '...' }",
    type: "select",
    options: [
      { value: "v2", label: "v2" },
      { value: "v1", label: "v1" },
    ],
    guardAction: "export",
    guardPromptTitle: "确认导出配置",
    guardPromptDescription: "首次导出时，请确认 Pipeline 导出版本后再导出",
    order: 2,
  },
  {
    key: "nodeAttrExportStyle",
    category: "export",
    section: "导出内容与校验",
    label: "节点属性导出形式",
    tipTitle: "节点属性导出形式",
    tipContent:
      "对象形式：{ name: 'C', anchor: true, jump_back: true }\n前缀形式：'[Anchor][JumpBack]C'",
    type: "select",
    options: [
      { value: "prefix", label: "前缀形式" },
      { value: "object", label: "对象形式" },
    ],
    order: 3,
  },
  {
    key: "exportDefaultRecoAction",
    category: "export",
    section: "导出内容与校验",
    label: "导出默认识别/动作",
    tipTitle: "导出默认识别/动作",
    tipContent:
      "关闭时，导出时若节点的识别类型为 DirectHit 且无参数，则不导出 recognition 字段；\n若动作类型为 DoNothing 且无参数，则不导出 action 字段。\n两者独立检测。",
    type: "switch",
    checkedChildren: "导出",
    unCheckedChildren: "省略",
    order: 4,
  },
  {
    key: "exportEmptyParam",
    category: "export",
    section: "导出内容与校验",
    label: "子字段为空时占位",
    tipTitle: "子字段为空时占位",
    tipContent:
      "关闭时，若识别/动作的 param 为空对象，则不导出 param 键，仅保留 type。\n开启时，即使 param 为空也保留占位导出。（仅 v2 版本需要考虑）",
    type: "switch",
    checkedChildren: "占位",
    unCheckedChildren: "省略",
    order: 5,
  },
  {
    key: "jsonIndent",
    category: "export",
    section: "文件格式",
    label: "JSON 行缩进",
    tipTitle: "JSON 行缩进",
    tipContent:
      "导出 JSON 文件时每层缩进的空格数。\n默认为 4 空格，可设置为 2 或其他值。",
    type: "inputNumber",
    min: 0,
    max: 16,
    addonAfter: "空格",
    order: 6,
  },
  {
    key: "regexInputMode",
    category: "export",
    section: "文件格式",
    label: "正则编辑方式",
    tipTitle: "正则编辑方式",
    tipContent: String.raw`适用于 OCR expected、replace、文字识别验证及 PI 输入校验正则的表单。原始正则：输入 \d+；JSON 正则：输入 \\d+，不加外围双引号，文本中的双引号写成 \"。切换方式不改变正则内容，JSON 编辑器始终使用标准 JSON。`,
    type: "select",
    order: 6.5,
    options: [
      { value: "raw", label: "原始正则" },
      { value: "json", label: "JSON 正则" },
    ],
  },
  {
    key: "skipFieldValidation",
    category: "export",
    section: "导出内容与校验",
    label: "忽略字段校验",
    tipTitle: "忽略字段校验",
    tipContent:
      "开启后，导出时将跳过字段格式校验，即使节点内容不符合规范也会强制导出。\n适用于快速导出或调试场景。",
    type: "switch",
    checkedChildren: "忽略",
    unCheckedChildren: "校验",
    order: 7,
  },
  {
    key: "__fieldSort",
    category: "export",
    section: "文件格式",
    label: "字段排序配置",
    tipTitle: "字段排序配置",
    tipContent: "自定义导出时的字段排序顺序",
    type: "custom",
    customRender: "fieldSort",
    order: 8,
  },

  // ==================== 节点 (node) ====================
  {
    key: "nodeStyle",
    category: "node",
    section: "节点外观",
    label: "节点风格",
    tipTitle: "节点风格",
    tipContent:
      "切换节点的显示风格：现代风格具有分组标题和图标，经典风格为原始平铺展示，极简风格仅显示图标和名称",
    type: "select",
    options: [
      { value: "modern", label: "现代风格" },
      { value: "classic", label: "经典风格" },
      { value: "minimal", label: "极简风格" },
    ],
    order: 1,
  },
  {
    key: "showNodeShadows",
    category: "node",
    section: "节点外观",
    label: "显示节点阴影",
    tipTitle: "显示节点阴影",
    tipContent:
      "关闭时完全禁用节点及节点内部元素的阴影和阴影动画，可降低大量节点场景下的渲染开销。",
    type: "switch",
    checkedChildren: "显示",
    unCheckedChildren: "关闭",
    order: 2,
  },
  {
    key: "showNodeDetailFields",
    category: "node",
    section: "显示内容",
    label: "节点显示二级字段",
    tipTitle: "节点显示二级字段",
    tipContent:
      "关闭时节点仅显示识别类型和动作类型，隐藏所有参数细节。适合在节点数量较多时减少视觉干扰。",
    type: "switch",
    checkedChildren: "详细",
    unCheckedChildren: "精简",
    order: 3,
  },
  {
    key: "showNodeTemplateImages",
    category: "node",
    section: "显示内容",
    label: "显示模板图片",
    tipTitle: "显示模板图片",
    tipContent:
      "开启时，现代风格节点底部会显示 template 字段的图片缩略图。需要连接本地服务后生效。",
    type: "switch",
    checkedChildren: "显示",
    unCheckedChildren: "隐藏",
    order: 4,
  },
  {
    key: "showNodeFlowSection",
    category: "node",
    section: "显示内容",
    label: "显示后续目标节点",
    tipTitle: "显示后续目标节点",
    tipContent: "开启时，节点底部会按识别先后列出 next 和 on_error 的全部去向，序号和颜色与连线一致。",
    type: "switch",
    checkedChildren: "显示",
    unCheckedChildren: "隐藏",
    order: 5,
  },
  {
    key: "defaultHandleDirection",
    category: "node",
    section: "端点位置",
    label: "默认端点位置",
    tipTitle: "默认端点位置",
    tipContent:
      "新创建节点的默认端点位置\n左右：左侧输入，右侧输出（默认）\n右左：右侧输入，左侧输出\n上下：上方输入，下方输出\n下上：下方输入，上方输出",
    type: "select",
    options: HANDLE_DIRECTION_OPTIONS,
    order: 6,
  },
  {
    key: "__applyToAll",
    category: "node",
    section: "端点位置",
    label: "一键更改端点位置",
    tipTitle: "一键更改",
    tipContent: "将所有节点的端点位置更改为当前选中的默认位置",
    type: "custom",
    customRender: "applyToAll",
    order: 7,
  },
  {
    key: "enableNodeSnap",
    category: "node",
    section: "磁吸对齐",
    label: "节点磁吸对齐",
    tipTitle: "节点磁吸对齐",
    tipContent:
      "开启后拖拽节点时会自动对齐到其他节点的边缘和中心线，并显示对齐参考线",
    type: "switch",
    checkedChildren: "启用",
    unCheckedChildren: "关闭",
    order: 8,
  },
  {
    key: "snapOnlyInViewport",
    category: "node",
    section: "磁吸对齐",
    label: "仅磁吸可视节点",
    tipTitle: "仅磁吸可视节点",
    tipContent: "开启时仅与可视范围内的节点进行磁吸对齐",
    type: "switch",
    checkedChildren: "启用",
    unCheckedChildren: "关闭",
    visible: (configs) => configs.enableNodeSnap,
    order: 9,
  },

  // ==================== 连接 (connection) ====================
  {
    key: "edgePathMode",
    category: "connection",
    section: "连线外观",
    label: "边走线模式",
    tipTitle: "边走线模式",
    tipContent:
      `曲线：使用贝塞尔曲线连接节点，线条平滑流畅\n直角：使用阶梯状折线连接节点，路径规整清晰\n避让：绕开所有节点，去往同一处的线并成主干，其余的线分开排列；节点超过 ${LARGE_GRAPH_NODE_COUNT} 个时，远距离连线平时只显示两端，选中节点后展开`,
    type: "select",
    options: [
      { value: "avoid", label: "避让" },
      { value: "bezier", label: "曲线" },
      { value: "smoothstep", label: "直角" },
    ],
    order: 1,
  },
  {
    key: "showEdgeLabel",
    category: "connection",
    section: "连线外观",
    label: "显示边标签",
    tipTitle: "显示边标签",
    tipContent:
      "开启时连线上会显示识别的先后次序；避让模式下只有一个去向时不显示，几个节点合用主干时选中节点后显示。若影响观察或拖拽卡顿可关闭此选项。",
    type: "switch",
    checkedChildren: "显示",
    unCheckedChildren: "隐藏",
    order: 2,
  },
  {
    key: "showEdgeControlPoint",
    category: "connection",
    section: "连线交互",
    label: "边拖拽手柄",
    tipTitle: "边拖拽手柄",
    tipContent:
      "开启时可以拖拽连接线中间的手柄来调整路径形状，该效果不会保存。双击手柄可重置单条连接线，排版工具中可一键重置所有连接线。",
    type: "switch",
    checkedChildren: "显示",
    unCheckedChildren: "隐藏",
    order: 3,
  },
  {
    key: "enableEdgeAnimation",
    category: "connection",
    section: "连线外观",
    label: "连线流动动画",
    tipTitle: "连线流动动画",
    tipContent:
      "开启时通过流动虚线增强连接方向感；避让模式下只有选中的节点或连线会流动。若出现卡顿，可关闭此选项降低持续重绘开销。",
    type: "switch",
    checkedChildren: "开启",
    unCheckedChildren: "关闭",
    order: 4,
  },
  {
    key: "fieldPanelMode",
    category: "component",
    section: "编辑面板",
    label: "字段/连接面板模式",
    tipTitle: "字段/连接面板模式",
    tipContent:
      "固定模式：面板固定在右上角\n拖动模式：面板可拖动，切换选中时保持位置\n内嵌模式：字段面板嵌入在节点旁边，直接在画布中编辑",
    type: "select",
    options: [
      { value: "fixed", label: "固定" },
      { value: "draggable", label: "拖动" },
      { value: "inline", label: "内嵌" },
    ],
    order: 4,
  },
  {
    key: "inlinePanelScale",
    category: "component",
    section: "编辑面板",
    label: "内嵌面板缩放比例",
    tipTitle: "内嵌面板缩放比例",
    tipContent:
      "设置内嵌模式下字段面板的整体缩放大小，范围 0.5-1.0。可根据个人视图查阅缩放比例偏好调试，其他模式不起作用。",
    type: "inputNumber",
    min: 0.5,
    max: 1.0,
    step: 0.05,
    visible: (configs) => configs.fieldPanelMode === "inline",
    order: 5,
  },
  {
    key: "quickCreateNodeOnConnectBlank",
    category: "connection",
    section: "连线交互",
    label: "连接空白处时创建",
    tipTitle: "连接空白处时创建",
    tipContent:
      "从节点拖出连接线，如果终点落在画布空白处，则在落点直接弹出节点添加面板，方便继续选择要创建的节点类型。关闭后将保持原有行为。",
    type: "switch",
    checkedChildren: "开启",
    unCheckedChildren: "关闭",
    order: 6,
  },

  // ==================== 画布 (canvas) ====================
  {
    key: "canvasBackgroundMode",
    category: "canvas",
    section: "主题与背景",
    label: "画布背景",
    tipTitle: "画布背景",
    tipContent:
      "纯白：纯白色背景，适合喜欢明亮界面的用户\n护眼：淡蓝灰色背景(#f9fafd)，柔和不刺眼",
    type: "select",
    options: [
      { value: "eyecare", label: "护眼" },
      { value: "pure", label: "纯白" },
    ],
    order: 1,
  },
  {
    key: "isAutoFocus",
    category: "canvas",
    section: "视口与聚焦",
    label: "自动聚焦",
    tipTitle: "自动聚焦",
    tipContent: "开启时若出现新节点则自动移动视口以聚焦",
    type: "switch",
    checkedChildren: "启用",
    unCheckedChildren: "关闭",
    order: 2,
  },
  {
    key: "focusOpacity",
    category: "canvas",
    section: "视口与聚焦",
    label: "非聚焦节点不透明度",
    tipTitle: "非聚焦节点不透明度",
    tipContent:
      "选中节点或边时，非相关元素的透明度。设置为1时关闭此功能，小于1时只完全显示与选中元素直接关联的节点和边",
    type: "inputNumber",
    min: 0,
    max: 1,
    step: 0.1,
    order: 3,
  },
  {
    key: "enableCanvasMotionPause",
    category: "canvas",
    section: "交互性能",
    label: "交互期间暂停画布动画",
    tipTitle: "交互期间暂停画布动画",
    tipContent:
      "开启时，拖动节点、平移/缩放画布、拖动边控制点或创建连线期间暂停边流动和 Anchor 高亮脉冲，页面切换到后台时也会暂停。单选、框选和取消选择不会暂停动画。",
    type: "switch",
    checkedChildren: "开启",
    unCheckedChildren: "关闭",
    order: 4,
  },
  {
    key: "hideEdgesOnDrag",
    category: "canvas",
    section: "交互性能",
    label: "拖动时隐藏所有边",
    tipTitle: "拖动时隐藏所有边",
    tipContent:
      "拖动节点（含多选拖动）或平移/缩放画布时隐藏所有连线、连线标签和控制点，结束后恢复显示，以减少大图的绘制开销。默认关闭，可独立于动画暂停开关使用。",
    type: "switch",
    checkedChildren: "开启",
    unCheckedChildren: "关闭",
    order: 5,
  },
  {
    key: "enableLiveScreen",
    category: "component",
    section: "设备画面",
    label: "实时画面预览",
    tipTitle: "实时画面预览",
    tipContent:
      "连接设备后，在右上角自动显示实时设备屏幕。当字段/连接/JSON面板打开时自动隐藏。",
    type: "switch",
    checkedChildren: "启用",
    unCheckedChildren: "关闭",
    order: 4,
  },
  {
    key: "liveScreenRefreshRate",
    category: "component",
    section: "设备画面",
    label: "画面刷新率",
    tipTitle: "画面刷新率",
    tipContent:
      "设置设备屏幕每秒最多更新的画面张数。设备截图较慢时会自动降低实际帧率，避免请求堆积和界面卡顿。",
    type: "inputNumber",
    min: MIN_LIVE_SCREEN_FRAME_RATE,
    max: MAX_LIVE_SCREEN_FRAME_RATE,
    step: 1,
    addonAfter: "帧（张/秒）",
    controlWidth: 110,
    visible: (configs) => configs.enableLiveScreen,
    order: 5,
  },
  {
    key: "historyLimit",
    category: "component",
    section: "编辑历史",
    label: "历史记录上限",
    tipTitle: "历史记录上限",
    tipContent:
      "设置撤销/重做功能的最大历史记录数量，设置过大可能占用较多内存并产生卡顿",
    type: "inputNumber",
    min: 10,
    max: 10000,
    order: 6,
  },

  // ==================== 组件 (component) ====================

  {
    key: "saveFilesBeforeDebug",
    category: "component",
    section: "调试行为",
    label: "调试前保存文件",
    tipTitle: "调试前保存文件",
    tipContent: "开启后，在调试前会自动保存当前文件",
    type: "switch",
    checkedChildren: "启用",
    unCheckedChildren: "关闭",
    order: 1,
  },
  {
    key: "autoFocusNodeOnDebugRun",
    category: "component",
    section: "调试行为",
    label: "调试运行时自动居中节点",
    tipTitle: "调试运行时自动居中节点",
    tipContent:
      "开启后，从节点启动调试时会自动居中并缩放到目标节点。默认关闭，保持当前画布位置与缩放，不影响节点执行高亮或手动定位。",
    type: "switch",
    checkedChildren: "启用",
    unCheckedChildren: "关闭",
    order: 1.5,
  },
  {
    key: "showJsonPreviewButton",
    category: "component",
    section: "工具栏",
    label: "显示 JSON 预览按钮",
    tipTitle: "显示 JSON 预览按钮",
    tipContent: "控制右上角工具栏是否显示 JSON 预览按钮。",
    type: "switch",
    checkedChildren: "显示",
    unCheckedChildren: "隐藏",
    order: 2,
  },
  {
    key: "showOpenLocalButton",
    category: "component",
    section: "工具栏",
    label: "显示在本地打开按钮",
    tipTitle: "显示在本地打开按钮",
    tipContent: "控制右上角工具栏是否显示在本地打开按钮；仅在连接 LocalBridge 且当前文件有本地路径时生效。",
    type: "switch",
    checkedChildren: "显示",
    unCheckedChildren: "隐藏",
    order: 3,
  },
  {
    key: "useDarkMode",
    category: "canvas",
    section: "主题与背景",
    label: "深色模式",
    tipTitle: "深色模式",
    tipContent: "切换编辑器的深色/浅色主题",
    type: "switch",
    checkedChildren: "深色",
    unCheckedChildren: "浅色",
    order: 3,
  },

  // ==================== 本地服务 (local-service) ====================
  {
    key: "wsPort",
    category: "local-service",
    section: "服务与设备连接",
    label: "连接端口",
    tipTitle: "WebSocket 端口",
    tipContent: "本地服务端口，修改端口后需要重新连接",
    type: "inputNumber",
    min: 1024,
    max: 65535,
    order: 2,
  },
  {
    key: "wsAutoConnect",
    category: "local-service",
    section: "服务与设备连接",
    label: "自动连接",
    tipTitle: "自动连接",
    tipContent: "开启后，进入页面时会自动尝试连接本地通信服务",
    type: "switch",
    checkedChildren: "开启",
    unCheckedChildren: "关闭",
    order: 3,
  },
  {
    key: "autoConnectLastController",
    category: "local-service",
    section: "服务与设备连接",
    label: "自动连接上次控制器",
    tipTitle: "自动连接上次控制器",
    tipContent:
      "开启后，LocalBridge 连接成功时会自动尝试连接上一次成功连接的控制器。连接失败不会弹出提示，可在连接面板中手动重试。",
    type: "switch",
    checkedChildren: "开启",
    unCheckedChildren: "关闭",
    order: 4,
  },
  {
    key: "fileAutoReload",
    category: "local-service",
    section: "文件与搜索",
    label: "自动重载变更文件",
    tipTitle: "自动重载变更文件",
    tipContent:
      "开启后，当文件被外部修改时会自动重新加载文件内容，无需手动确认",
    type: "switch",
    checkedChildren: "开启",
    unCheckedChildren: "关闭",
    order: 5,
  },
  {
    key: "enableCrossFileSearch",
    category: "local-service",
    section: "文件与搜索",
    label: "启用跨文件搜索",
    tipTitle: "启用跨文件搜索",
    tipContent: "开启后，搜索时将在所有已打开的文件中搜索匹配项",
    type: "switch",
    checkedChildren: "开启",
    unCheckedChildren: "关闭",
    order: 6,
  },
  {
    key: "crossFileSearchFolderFilter",
    category: "local-service",
    section: "文件与搜索",
    label: "文件夹过滤",
    tipTitle: "文件夹过滤",
    tipContent:
      "前端过滤本地文件列表与跨文件搜索候选。填写相对于本地服务根目录的文件夹路径，多个目录可用逗号、分号或换行分隔；留空表示不过滤。",
    type: "textarea",
    placeholder: "例如：pipeline\npipeline/sub",
    order: 7,
  },
  {
    key: "screenshotResolutionMode",
    category: "local-service",
    section: "截图设置",
    label: "截图分辨率",
    tipTitle: "截图分辨率",
    tipContent:
      "设备截图与网页调试共用此缩放方式：\n默认：短边缩放至 720（maafw 默认）\n短边：将短边缩放至指定长度，长边按比例自适应\n长边：将长边缩放至指定长度，短边按比例自适应\n原始：不缩放，使用设备原始分辨率\n\nProject Interface 不接管 MPE 的实际控制器；此处设置仍决定网页调试的截图坐标系。ROI/OCR/模板匹配工具与调试运行会始终使用同一坐标系。",
    type: "select",
    options: [
      { value: "default", label: "默认 (短边 720)" },
      { value: "shortSide", label: "自定义短边" },
      { value: "longSide", label: "自定义长边" },
      { value: "expand", label: "Expand 参考分辨率" },
      { value: "raw", label: "原始分辨率" },
    ],
    controlWidth: 150,
    order: 7,
  },
  {
    key: "screenshotResolutionValue",
    category: "local-service",
    section: "截图设置",
    label: "分辨率长度",
    tipTitle: "分辨率长度",
    tipContent:
      "自定义短边/长边模式下的目标边长（像素），另一边按原始宽高比自动缩放。常用值：720、1280、1080、1920。",
    type: "inputNumber",
    min: 1,
    max: 8192,
    addonAfter: "px",
    visible: (configs) =>
      configs.screenshotResolutionMode === "shortSide" ||
      configs.screenshotResolutionMode === "longSide",
    order: 8,
  },

  ...(["Width", "Height"] as const).map((dimension) => ({
    key: `screenshotExpand${dimension}` as "screenshotExpandWidth" | "screenshotExpandHeight",
    category: "local-service" as const,
    section: "截图设置",
    label: dimension === "Width" ? "Expand 参考宽度" : "Expand 参考高度",
    tipTitle: "Expand 参考分辨率",
    tipContent: "保持截图宽高比，使输出宽高均不小于参考分辨率；不裁剪，不拉伸。",
    type: "inputNumber" as const,
    min: 1, max: 8192, addonAfter: "px", order: 9,
    visible: (configs: ConfigState["configs"]) => configs.screenshotResolutionMode === "expand",
  })),
  {
    key: "__backendConfig",
    category: "local-service",
    label: "后端配置",
    tipTitle: "本地服务配置",
    tipContent:
      "查看和修改后端服务的配置，包括监听端口、主机、文件根目录、排除目录、文件类型、最大扫描深度、最大文件数量、日志级别、日志目录、推送日志、Project Interface 入口路径等设置",
    type: "custom",
    customRender: "backendConfig",
    standalone: true,
    hideLabel: true,
    order: 10,
  },
  // ==================== AI (ai) ====================
  {
    key: "aiProviderType",
    category: "ai",
    section: "服务与模型",
    label: "API 类型",
    tipTitle: "API 服务类型",
    tipContent:
      "选择 AI 服务提供商类型。使用 OpenAI 兼容接口的第三方服务请选择“自定义”。",
    type: "select",
    options: getProviderOptions(),
    controlWidth: 200,
    order: 1,
  },
  {
    key: "aiApiUrl",
    category: "ai",
    section: "服务与模型",
    label: "API URL",
    tipTitle: "API URL",
    tipContent:
      "填写基础地址或完整端点。Provider 会根据地址补全对应的请求路径。",
    type: "input",
    placeholder: "例如: https://api.openai.com",
    dynamicPlaceholder: (configs) => `例如: ${getAIExample(configs).url}`,
    order: 2,
  },
  {
    key: "aiApiKey",
    category: "ai",
    section: "服务与模型",
    label: "API Key",
    tipTitle: "API Key",
    tipContent: "API Key 会使用 AES-GCM 加密后保存在浏览器本地，不会随配置导出。",
    type: "inputPassword",
    placeholder: "例如: sk-xxxx",
    dynamicPlaceholder: (configs) => `例如: ${getAIExample(configs).key}`,
    order: 3,
  },
  {
    key: "aiModel",
    category: "ai",
    section: "服务与模型",
    label: "模型",
    tipTitle: "模型名称",
    tipContent: "填写 Provider 对应的模型名称。",
    type: "input",
    placeholder: "例如: gpt-5 / claude-sonnet / gemini-2.5-flash",
    dynamicPlaceholder: (configs) => `例如: ${getAIExample(configs).models}`,
    order: 4,
  },
  {
    key: "aiTemperature",
    category: "ai",
    section: "服务与模型",
    label: "温度",
    tipTitle: "温度参数",
    tipContent: "控制 AI 输出的随机性，范围为 0 到 1。",
    type: "slider",
    min: 0,
    max: 1,
    step: 0.1,
    order: 5,
  },
  {
    key: "aiUseProxy",
    category: "ai",
    section: "请求与连接",
    label: "LocalBridge 代理",
    tipTitle: "LocalBridge 代理",
    tipContent:
      "开启后通过 LocalBridge 转发 AI 请求，可绕过浏览器 CORS 限制；关闭则由浏览器直接请求 API。",
    type: "switch",
    checkedChildren: "开启",
    unCheckedChildren: "关闭",
    order: 6,
  },
  {
    key: "aiContextCompactionThreshold",
    category: "ai",
    section: "上下文与工具",
    label: "上下文压缩阈值",
    tipTitle: "Harness 上下文压缩阈值",
    tipContent:
      "当一次 Harness Run 的请求上下文达到此 Token 数时，自动压缩较早的对话和工具结果，仅保留摘要与最近内容。也可以在输入框使用 /compact 手动压缩。",
    type: "inputNumber",
    min: MIN_AI_CONTEXT_COMPACTION_THRESHOLD,
    max: MAX_AI_CONTEXT_COMPACTION_THRESHOLD,
    step: 10_000,
    addonAfter: "tokens",
    controlWidth: 120,
    order: 7,
  },
  {
    key: "aiToolCallBudget",
    category: "ai",
    section: "上下文与工具",
    label: "工具调用预算",
    tipTitle: "单次 Harness Run 工具调用预算",
    tipContent:
      "限制一次 Harness Run 内最多执行的工具调用次数。默认 50 次，可根据任务复杂度调整；Run 启动后会固定本次预算。",
    type: "inputNumber",
    min: MIN_AI_TOOL_CALL_BUDGET,
    max: MAX_AI_TOOL_CALL_BUDGET,
    step: 1,
    addonAfter: "次",
    controlWidth: 120,
    order: 8,
  },
  {
    key: "aiRequestTimeoutMinutes",
    category: "ai",
    section: "请求与连接",
    label: "请求超时",
    tipTitle: "单次模型请求超时",
    tipContent:
      "限制每次模型请求从发送到响应结束的最长时间，不限制整个 Harness Run 的总时长。",
    type: "inputNumber",
    min: MIN_AI_REQUEST_TIMEOUT_MINUTES,
    max: MAX_AI_REQUEST_TIMEOUT_MINUTES,
    step: 1,
    addonAfter: "分钟",
    controlWidth: 100,
    order: 9,
  },
  {
    key: "__testConnection",
    category: "ai",
    section: "请求与连接",
    label: "连接测试",
    tipTitle: "测试 AI 连接",
    tipContent: "使用当前配置发送一条最小请求，检查 API 配置和传输链路。",
    type: "custom",
    customRender: "testConnection",
    order: 10,
  },

  // ==================== 管理 (management) ====================
  {
    key: "__exportConfig",
    category: "management",
    section: "配置备份",
    label: "导出配置",
    tipTitle: "导出/导入配置",
    tipContent:
      "导出当前设置为 JSON 文件，或从 JSON 文件导入设置。包括：编辑器配置、自定义节点模板、成就数据。",
    type: "custom",
    customRender: "exportConfig",
    order: 1,
  },
  {
    key: "__importConfig",
    category: "management",
    section: "配置备份",
    label: "导入配置",
    tipTitle: "导出/导入配置",
    tipContent:
      "导出当前设置为 JSON 文件，或从 JSON 文件导入设置。包括：编辑器配置、自定义节点模板、成就数据。",
    type: "custom",
    customRender: "importConfig",
    order: 2,
  },
  {
    key: "__resetDefaults",
    category: "management",
    section: "恢复设置",
    label: "重置默认值",
    tipTitle: "重置默认值",
    tipContent: "将所有配置项恢复为默认值",
    type: "custom",
    customRender: "resetDefaults",
    order: 3,
  },
];

/**Tab 分区定义 */
export const settingsTabs: {
  key: ConfigCategory;
  label: string;
  icon: string;
}[] = [
  { key: "export", label: "导出", icon: "ExportOutlined" },
  { key: "node", label: "节点", icon: "AppstoreOutlined" },
  { key: "connection", label: "连接", icon: "ShareAltOutlined" },
  { key: "canvas", label: "画布", icon: "LayoutOutlined" },
  { key: "component", label: "组件", icon: "CodeOutlined" },
  { key: "local-service", label: "本地服务", icon: "GlobalOutlined" },
  { key: "ai", label: "AI", icon: "RobotOutlined" },
  { key: "management", label: "管理", icon: "SettingOutlined" },
];
