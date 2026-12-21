import { FieldTypeEnum } from "../fieldTypes";
import type { FieldType } from "../types";

/**
 * 动作字段 Schema 定义
 */
export const actionFieldSchema: Record<string, FieldType> = {
  autoUp: {
    key: "auto_up",
    type: FieldTypeEnum.Bool,
    default: false,
    desc: "任务停止、正常结束或控制器销毁时，自动抬起仍按住的触点或按键。可选，默认 false；仅用于 TouchDown / KeyDown。已执行对应 TouchUp / KeyUp 的输入不会重复抬起。",
  },
  // 点击相关
  clickTarget: {
    key: "target",
    type: [
      FieldTypeEnum.XYWH,
      FieldTypeEnum.IntPair,
      FieldTypeEnum.True,
      FieldTypeEnum.String,
    ],
    default: [0, 0, 0, 0],
    desc: "点击目标的位置。可选，默认 true 。true: 目标为本节点中刚刚识别到的位置（即自身）。string: 填写节点名，目标为之前执行过的某节点识别到的位置。array<int, 2>: 固定坐标点 [x, y]。array<int, 4>: 固定坐标区域 [x, y, w, h]，会在矩形内随机选取一点（越靠近中心概率越高，边概率相对较低），若希望全屏可设为 [0, 0, 0, 0] 。",
  },
  targetOffset: {
    key: "target_offset",
    type: [FieldTypeEnum.XYWH, FieldTypeEnum.IntPair],
    default: [0, 0, 0, 0],
    desc: "在 target 的基础上额外移动再作为点击目标，四个值分别相加。可选，默认 [0, 0, 0, 0] 。",
  },
  targetMethod: {
    key: "target_method",
    type: FieldTypeEnum.String,
    options: ["Gaussian", "Uniform", "UniformInset", "Center"],
    default: "Gaussian",
    desc: "应用偏移后在目标矩形内取点的方法。可选，默认 Gaussian。Gaussian：中心概率更高的高斯随机点；Uniform：矩形内均匀随机；UniformInset：四周各内缩 1/4 后均匀随机（避开边缘）；Center：固定取中心像素。",
  },

  // 长按相关
  longPressTarget: {
    key: "target",
    type: [
      FieldTypeEnum.XYWH,
      FieldTypeEnum.IntPair,
      FieldTypeEnum.True,
      FieldTypeEnum.String,
    ],
    default: [0, 0, 0, 0],
    desc: "长按目标的位置。可选，默认 true 。true: 目标为本节点中刚刚识别到的位置（即自身）。string: 填写节点名，目标为之前执行过的某节点识别到的位置。array<int, 2>: 固定坐标点 [x, y]。array<int, 4>: 固定坐标区域 [x, y, w, h]，会在矩形内随机选取一点（越靠近中心概率越高，边概率相对较低），若希望全屏可设为 [0, 0, 0, 0] 。",
  },
  longPressDuration: {
    key: "duration",
    unit: "ms",
    type: FieldTypeEnum.Int,
    default: 1000,
    step: 100,
    desc: "长按持续时间，单位毫秒。可选，默认 1000 。",
  },

  // 滑动相关
  begin: {
    key: "begin",
    type: [
      FieldTypeEnum.XYWH,
      FieldTypeEnum.IntPair,
      FieldTypeEnum.True,
      FieldTypeEnum.String,
    ],
    default: [0, 0, 0, 0],
    desc: "滑动起点。可选，默认 true 。true: 目标为本节点中刚刚识别到的位置（即自身）。string: 填写节点名，目标为之前执行过的某节点识别到的位置。array<int, 2>: 固定坐标点 [x, y]。array<int, 4>: 固定坐标区域 [x, y, w, h]，会在矩形内随机选取一点（越靠近中心概率越高，边概率相对较低），若希望全屏可设为 [0, 0, 0, 0] 。",
  },
  beginOffset: {
    key: "begin_offset",
    type: FieldTypeEnum.XYWH,
    default: [0, 0, 0, 0],
    desc: "在 begin 的基础上额外移动再作为起点，四个值分别相加。可选，默认 [0, 0, 0, 0] 。",
  },
  beginMethod: {
    key: "begin_method",
    type: FieldTypeEnum.String,
    options: ["Gaussian", "Uniform", "UniformInset", "Center"],
    default: "Gaussian",
    desc: "应用 begin_offset 后在滑动起点矩形内取点的方法。可选，默认 Gaussian。取值与规则同 target_method（Gaussian | Uniform | UniformInset | Center）。",
  },
  end: {
    key: "end",
    type: [
      FieldTypeEnum.PositionList,
      FieldTypeEnum.XYWH,
      FieldTypeEnum.IntPair,
      FieldTypeEnum.True,
      FieldTypeEnum.String,
    ],
    default: [[0, 0, 0, 0]],
    desc: "滑动终点。可选，默认 true 。支持非空终点列表（v4.5.x+），触点按顺序经过各个途经点且途中保持按下。",
  },
  endOffset: {
    key: "end_offset",
    type: [FieldTypeEnum.XYWHList, FieldTypeEnum.XYWH],
    default: [[0, 0, 0, 0]],
    desc: "在 end 的基础上额外移动再作为终点，四个值分别相加。可选，默认 [0, 0, 0, 0] 。",
  },
  endMethod: {
    key: "end_method",
    type: FieldTypeEnum.String,
    options: ["Gaussian", "Uniform", "UniformInset", "Center"],
    default: "Gaussian",
    desc: "应用 end_offset 后在所有途经点和终点矩形内统一使用的取点方法。可选，默认 Gaussian。取值与规则同 target_method（Gaussian | Uniform | UniformInset | Center）。",
  },
  swipeDuration: {
    key: "duration",
    unit: "ms",
    type: [FieldTypeEnum.IntList, FieldTypeEnum.Int],
    default: [1000],
    step: 100,
    desc: "滑动持续时间，单位毫秒。可选，默认 200 。",
  },
  endHold: {
    key: "end_hold",
    unit: "ms",
    type: [FieldTypeEnum.IntList, FieldTypeEnum.Int],
    default: [200],
    step: 100,
    desc: "到达每段终点后等待的毫秒数，等待结束后继续移动或抬起。列表较短时，后续终点沿用最后一项。可选，默认 0。",
  },
  onlyHover: {
    key: "only_hover",
    type: FieldTypeEnum.Bool,
    default: true,
    desc: "仅鼠标悬停移动，无按下/抬起动作。可选，默认 false。",
  },
  scrollTarget: {
    key: "target",
    type: [
      FieldTypeEnum.XYWH,
      FieldTypeEnum.IntPair,
      FieldTypeEnum.True,
      FieldTypeEnum.String,
    ],
    default: [0, 0, 0, 0],
    desc: "滚动目标的位置，鼠标会先移动到该位置再进行滚动。可选，默认 true 。 true: 目标为本节点中刚刚识别到的位置（即自身）。 string: 填写节点名，目标为之前执行过的某节点识别到的位置。也支持 [Anchor]锚点名 格式引用锚点对应的节点 💡 v5.9。若引用的前置节点或锚点识别结果为空，则视为动作失败。 array<int, 2>: 固定坐标点 [x, y]。 array<int, 4>: 固定坐标区域 [x, y, w, h]，会在矩形内随机选取一点（越靠近中心概率越高，边缘概率相对较低），若希望全屏可设为 [0, 0, 0, 0] 。",
  },
  scrollTargetOffset: {
    key: "target_offset",
    type: [FieldTypeEnum.XYWH, FieldTypeEnum.IntPair],
    default: [0, 0, 0, 0],
    desc: "在 target 的基础上额外移动再作为滚动目标，四个值分别相加。可选，默认 [0, 0, 0, 0] 。",
  },
  dx: {
    key: "dx",
    type: FieldTypeEnum.Int,
    default: 0,
    desc: "水平滚动距离，正值向右滚动，负值向左滚动。可选，默认 0 。",
  },
  dy: {
    key: "dy",
    type: FieldTypeEnum.Int,
    default: 0,
    desc: "垂直滚动距离，正值向上滚动，负值向下滚动。可选，默认 0 。",
  },
  swipes: {
    key: "swipes",
    type: FieldTypeEnum.ObjectList,
    required: true,
    default: [{}],
    desc: "多个滑动的数组。必选。每条滑动按 starting 指定时间开始；使用同一触点编号的路径时段（含各段 end_hold）必须互不重叠。子项支持 starting、begin、begin_offset、begin_method、end、end_offset、end_method、duration、end_hold、only_hover、contact、pressure。若 contact 为 0，默认使用数组索引作为触点编号。",
  },

  // 触控相关
  contact: {
    key: "contact",
    type: FieldTypeEnum.Int,
    default: [1],
    step: 1,
    desc: "触点编号，用于区分不同的触控点。可选，默认 0 。Adb 控制器：表示手指编号（0 为第一根手指，1 为第二根手指，以此类推）；iOS 真机支持 0..4 五个触点；Win32 控制器：表示鼠标按键编号（0 为左键，1 为右键，2 为中键，3 为 XBUTTON1，4 为 XBUTTON2）；Browser 控制器 Mouse 模式用 0/1/2 表示左/右/中键，Touch 模式用 0..9 表示手指编号。",
  },
  touchTarget: {
    key: "target",
    type: [
      FieldTypeEnum.XYWH,
      FieldTypeEnum.IntPair,
      FieldTypeEnum.True,
      FieldTypeEnum.String,
    ],
    default: [0, 0, 0, 0],
    desc: "触控目标的位置。可选，默认 true。true: 目标为本节点中刚刚识别到的位置（即自身）。string: 填写节点名，目标为之前执行过的某节点识别到的位置。array<int, 2>: 固定坐标点 [x, y]。array<int, 4>: 固定坐标区域 [x, y, w, h]，会在矩形内随机选取一点（越靠近中心概率越高，边概率相对较低），若希望全屏可设为 [0, 0, 0, 0] 。",
  },
  pressure: {
    key: "pressure",
    type: FieldTypeEnum.Int,
    default: [1],
    step: 1,
    desc: "触控压力，范围取决于控制器实现。可选，默认 0。iOS 和 Browser 控制器忽略触点压力，此值不影响注入结果。",
  },

  // 按键相关
  clickKey: {
    key: "key",
    type: [FieldTypeEnum.IntList, FieldTypeEnum.Int],
    required: true,
    default: [1],
    step: 1,
    desc: "要单击的键，仅支持对应控制器的虚拟按键码。必选。iOS 使用映射后的 Android keycode，如 Home 3、锁屏 26、音量 24/25；未映射按键会失败。",
  },
  longPressKey: {
    key: "key",
    type: FieldTypeEnum.Int,
    required: true,
    default: 1,
    desc: "要按下或松开的键，仅支持对应控制器的虚拟按键码。必选。",
  },
  longPressKeyDuration: {
    key: "duration",
    unit: "ms",
    type: FieldTypeEnum.Int,
    default: 1000,
    step: 100,
    desc: "长按持续时间，单位毫秒。可选，默认 1000 。",
  },

  // 输入相关
  inputText: {
    key: "input_text",
    type: FieldTypeEnum.String,
    required: true,
    default: "",
    desc: "要输入的文本，部分控制器仅支持 ASCII。必选。iOS 仅接受美式键盘 ASCII、Tab 和换行；含中文等不支持的字符时整体失败，不通过剪贴板输入。",
  },

  // 应用与目标绑定相关
  bindTargetWin32: {
    key: "win32",
    type: FieldTypeEnum.Any,
    default: { method: "Window", window_regex: "" },
    desc: "Win32 绑定目标配置对象。method 默认 Window（需至少填写 class_regex 或 window_regex 之一，仅当唯一窗口匹配时绑定）；method 为 Desktop 时绑定主显示器并忽略窗口正则。",
    params: [
      {
        key: "method",
        type: FieldTypeEnum.String,
        options: ["Window", "Desktop"],
        default: "Window",
        desc: "绑定方式。Window 按正则表达式查找顶层可见窗口；Desktop 绑定主显示器并忽略窗口筛选条件。",
      },
      {
        key: "class_regex",
        type: FieldTypeEnum.String,
        default: "",
        desc: "用于匹配顶层可见窗口类名的正则表达式。",
      },
      {
        key: "window_regex",
        type: FieldTypeEnum.String,
        default: "",
        desc: "用于匹配顶层可见窗口标题的正则表达式。",
      },
    ],
  },
  bindTimeout: {
    key: "bind_timeout",
    unit: "ms",
    type: FieldTypeEnum.Int,
    default: 20000,
    step: 1000,
    desc: "等待目标窗口出现的最长毫秒数。可选，默认 20000；填 0 表示只查找一次。",
  },
  package: {
    key: "package",
    type: FieldTypeEnum.String,
    required: true,
    default: "",
    desc: "启动入口。必选。ADB 使用包名或 activity，例如 com.hypergryph.arknights。Win32 使用可执行文件命令行，可携带参数；含空格的程序路径需用双引号包裹。macOS 和 PlayCover 支持 .app 绝对路径或 bundle ID，建议填写绝对路径；iOS 真机填写 Bundle Identifier，例如 com.apple.mobilesafari。",
  },
  stopPackage: {
    key: "package",
    type: FieldTypeEnum.String,
    default: "",
    desc: "要关闭的应用。ADB 填包名。Win32 填进程可执行文件名，例如 game.exe，将终止所有同名进程；留空时终止当前控制器窗口所属进程。macOS 填 .app 绝对路径或 bundle ID，请求应用退出；PlayCover 关闭当前连接的应用并忽略 package；iOS 真机填 Bundle Identifier。",
  },

  // 命令相关
  exec: {
    key: "exec",
    type: FieldTypeEnum.String,
    required: true,
    default: "",
    desc: "执行的程序路径。必选。",
  },
  commandArgs: {
    key: "args",
    type: [FieldTypeEnum.StringList],
    default: [""],
    desc: "执行的参数。可选。 支持部分运行期参数替换： {ENTRY}: 任务入口名。 {NODE}: 当前节点名。 {IMAGE}: 截图保存到文件的路径。该文件在进程退出前删除，若要持久保存请自行复制。 {BOX}: 识别命中的目标，格式为 [x, y, w, h]。 {RESOURCE_DIR}: 最后一次加载的资源文件夹路径。 {LIBRARY_DIR}: MaaFW 库所在的文件夹路径。",
  },
  detach: {
    key: "detach",
    type: FieldTypeEnum.Bool,
    default: true,
    desc: "分离子进程，即不等待子进程执行完成，直接继续执行后面的任务。可选，默认 false。",
  },
  cmd: {
    key: "cmd",
    type: FieldTypeEnum.String,
    required: true,
    default: "",
    desc: "要执行的 shell 命令。必选。对 ADB、HarmonyOS 控制器以及实现了 shell 的自定义控制器有效。例如 getprop ro.build.version.sdk。",
  },
  shellTimeout: {
    key: "shell_timeout",
    unit: "ms",
    allowNegativeOne: true,
    type: FieldTypeEnum.Int,
    default: 20000,
    step: 1000,
    desc: "命令执行超时时间，毫秒。可选，默认 20000（20 秒）。设置为 -1 表示无限等待，永不超时。命令输出可以通过 MaaTaskerGetActionDetail 在动作详情中获取。",
  },

  // Screencap 截图相关
  screencapFilename: {
    key: "filename",
    type: FieldTypeEnum.String,
    default: "",
    desc: "保存截图的文件名（不含扩展名）。可选，默认使用 时间戳_节点名 格式。",
  },
  screencapFormat: {
    key: "format",
    type: FieldTypeEnum.String,
    options: ["png", "jpg", "jpeg"],
    default: "jpg",
    desc: "图片格式。可选，默认 png（无损）。可选值：png | jpg | jpeg",
  },
  screencapQuality: {
    key: "quality",
    type: FieldTypeEnum.Int,
    default: 80,
    step: 10,
    desc: "图片质量（0-100），仅对 jpg/jpeg 格式有效。可选，默认 100。png 格式始终为无损压缩，此字段无效。",
  },

  // 自定义动作相关
  customAction: {
    key: "custom_action",
    type: FieldTypeEnum.String,
    required: true,
    default: "",
    desc: "动作名，同注册接口传入的识别器名。同时会通过 MaaCustomActionCallback.custom_action_name 传出。必选。",
  },
  customActionParam: {
    key: "custom_action_param",
    type: FieldTypeEnum.Any,
    default: {},
    desc: "动作参数，任意类型，会通过 MaaCustomActionCallback.custom_action_param 传出。可选，默认空 json，即 {} 。",
  },
  customTarget: {
    key: "target",
    type: [
      FieldTypeEnum.XYWH,
      FieldTypeEnum.IntPair,
      FieldTypeEnum.True,
      FieldTypeEnum.String,
    ],
    default: [0, 0, 0, 0],
    desc: "目标的位置，会通过 MaaCustomActionCallback.box 传出。可选，默认 true 。true: 目标为本节点中刚刚识别到的位置（即自身）。string: 填写节点名，目标为之前执行过的某节点识别到的位置。array<int, 2>: 固定坐标点 [x, y]。array<int, 4>: 固定坐标区域 [x, y, w, h]，会在矩形内随机选取一点（越靠近中心概率越高，边概率相对较低），若希望全屏可设为 [0, 0, 0, 0] 。",
  },
};

/**
 * 动作字段 Schema 键列表
 */
export const actionFieldSchemaKeyList = Array.from(
  new Set(Object.values(actionFieldSchema).map((field) => field.key)),
);

/**
 * Swipes 内部字段键列表
 * 用于 MultiSwipe 动作中 swipes 数组元素的内部字段排序
 */
export const swipeFieldSchemaKeyList = [
  "starting",
  "begin",
  "begin_offset",
  "begin_method",
  "end",
  "end_offset",
  "end_method",
  "duration",
  "end_hold",
  "only_hover",
  "contact",
  "pressure",
];
