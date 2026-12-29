/**
 * 置顶公告内容
 */
export interface PinnedNotice {
  title?: string; // 公告标题
  content: string[]; // 公告内容列表
  type?: "info" | "warning" | "success"; // 公告类型
}

/**
 * 更新日志顶部展示的精选内容
 */
export interface FeaturedNewsItem {
  title: string;
  summary?: string;
  category: string;
  date?: string;
  url: string;
}

/**
 * 更新内容分类
 */
export interface UpdateCategory {
  features?: string[]; // 新功能
  fixes?: string[]; // Bug修复
  perfs?: string[]; // 性能优化/体验优化
  maafw?: string[]; // MaaFramework 依赖与协议适配
}

/**
 * 更新日志数据类型
 * @param version - 版本号
 * @param date - 发布日期 (YYYY-MM-DD)
 * @param type - 更新类型: major(重大更新) | feature(新功能) | fix(问题修复)
 * @param updates - 更新内容，按类型分类
 */
export interface UpdateLogItem {
  version: string;
  date: string;
  type: "major" | "feature" | "fix" | "perf";
  maafwVersion?: string; // 此版本对应的 MaaFramework 版本，展示在更新类型标签右侧
  updates: UpdateCategory;
}

/**
 * 预告内容
 */
export interface ForecastItem {
  theme?: string;
  title: string;
  description?: string;
}

export interface ForecastSection {
  notice: string;
  title: string;
  items: ForecastItem[];
}

/**
 * 置顶公告内容配置
 * 此部分内容将始终显示在更新日志顶部
 */
export const pinnedNotice: PinnedNotice = {
  title: "置顶公告",
  type: "info",
  content: [
    "**第一次使用？请务必完整预览** [快速上手](https://mpe.codax.site/docs/guide/start/quick-start.html) **以确保您了解如何使用。**",
    "**MPE Desktop 已上线**！性能更强，管理更方便。可在桌面端管理项目、安装配套环境并启动编辑器。详情请参阅 [MPE Desktop 桌面应用](https://mpe.codax.site/docs/guide/start/desktop.html)",
    "MPE 已深度集成至 **VSCode 插件**，详见 [VSCode 嵌入文档](https://mpe.codax.site/docs/guide/mse/overview.html)",
  ],
};

/**
 * 精选内容配置
 * 数组顺序即展示顺序，留空时不显示精选内容区域
 */
export const featuredNews: FeaturedNewsItem[] = [
  {
    title: "MPE 2.0：行至此刻",
    summary: "从 YAMaaPE 到 MPE 2.0，回望一路走来的探索、转变与初心",
    category: "开发文档",
    date: "2026-09-25",
    url: "https://mpe.codax.site/docs/resources/reports/mpe-2.html",
  },
  {
    title: "回到手感：1.9.3 性能更新",
    summary:
      "从真实大规模 Pipeline 出发，拆解 MPE 如何减少无效计算并改善编辑响应。",
    category: "技术报告",
    date: "2026-09-04",
    url: "https://mpe.codax.site/docs/resources/reports/perf193.html",
  },
];

export const longTermPreview: ForecastSection = {
  title: "长期预告",
  notice: "不绑定具体版本，仅方向性规划，可能随时增删或调整。",
  items: [
    {
      theme: "AI",
      title: "MPE Harness 功能开发",
      description: "使用 AI 操作 MPE！",
    },
    {
      theme: "工具",
      title: "客制化业务增强",
      description: "支持按键工具、导入图片、自定义分辨率等",
    },
    {
      theme: "维护",
      title: "功能优化与问题修复",
      description: "长期细节优化与即时修复 bug，随最新版本发布",
    },
  ],
};

export const nextPreview: ForecastSection = {
  title: "Next Version 至 v2.4.0",
  notice: "预告内容会随开发进度与实际需求调整，不代表最终承诺。",
  items: [
    {
      theme: "随缘更新",
      title: "随缘更新",
      description: "如有需求请在群内或 issue 反馈",
    },
  ],
};

export const updateLogs: UpdateLogItem[] = [
  {
    version: "2.3.0",
    date: "2026-12-29",
    type: "major",
    maafwVersion: "6.1.0-rc.1",
    updates: {
      features: [
        "🔀 重做避让走线并设为默认模式：全图统一采用正交折线绕开节点，同源/同目标连线自动并干、无关连线分车道排布减少交叉；区分主线与分支样式，选中节点或连线后加粗流动，自环改为出口旁回环",
        "📐 重做自动布局：沿流程从左向右排布并拉直主线，按识别先后自上而下排列分支，多入口分段排布并按实际走线撑开拥挤通道；多处引用的外部节点/Anchor 自动就近分置并在存盘中记录归属",
        "🪪 优化节点卡片与去向列表：底部去向按识别先后标序号并与连线一一对应（自环标 ↻）；参数对齐排布并转为易读格式（悬停看原值），标红 enabled: false / inverse: true，外部节点与 Anchor 直接展示来源文件和跳转目标",
        "🔭 新增画布远景视图：缩放低于 0.45 时卡片切换为大字节点名、连线加粗并隐藏序号，便于大图全局浏览（导出图片保持正常样式）",
      ],
      perfs: [
        "自动布局计算迁移至后台 Worker 线程执行，减少大图排版时的界面卡顿",
        "节点超过 300 个时自动开启视口按需渲染，远距离连线平时折叠为两端短桩，选中节点或连线后展开",
        "连接本地服务加载模板图片导致卡片增高时，自动对未手动拖动过的自动布局画布重排一次以避免节点重叠",
        "优化自动布局与大图打开时的初始视口定位，整图放不下时优先从入口区域看起并放宽缩放下限",
      ],
      fixes: [
        "修复保存非当前文件时写入的文件名元数据（filename）错误使用当前激活文件名的问题",
      ],
    },
  },
  {
    version: "2.2.2",
    date: "2026-12-21",
    type: "feature",
    maafwVersion: "6.1.0-rc.1",
    updates: {
      features: [
        "📱 FlowScope 调试与 MPE Recorder 完整接入 ADB Android 虚拟显示器，支持在调试与录制中选定虚拟屏执行截图与操作",
        "🌐 新增 Browser 浏览器控制器支持（Attach / Endpoint / Launch 三种 CDP 连接模式、页面枚举与 Mouse/Touch 输入）",
        "🔍 HarmonyOS（HDC）控制器支持自动扫描发现在线设备",
      ],
      fixes: [
        "修复 sandbox 调试模式下命中资源包文件时残留旧版节点或已删除字段的问题，并完善共享资源指纹同步与软链/Windows 路径回退",
        "修复悬浮胶囊焦点残留导致无法自动收起的问题",
      ],
      maafw: [
        "适配 MaaFramework v6.1.0-rc.1，Go Binding 升级至 v4.2.0",
        "ProjectInterface V2 协议与可视化编辑器新增 Browser 控制器配置支持，补全触点与压力字段的 Browser 行为说明",
      ],
    },
  },
  {
    version: "2.2.1",
    date: "2026-12-17",
    type: "fix",
    maafwVersion: "6.1.0-beta.2",
    updates: {
      fixes: [
        "修复截图工具保存模板无反应及连续点击报错的问题",
        "修复桌面端以管理员权限运行时无法弹出文件保存与选择窗口的问题",
      ],
    },
  },
  {
    version: "2.2.0",
    date: "2026-12-14",
    type: "major",
    maafwVersion: "6.1.0-beta.2",
    updates: {
      features: [
        "🧭 调试器接入运行时观测能力：支持按需开启 CaptureConfig 捕获并查看节点执行期实际生效的 Pipeline 配置，支持展示识别图像缓存状态、子任务关联（Context.Task）与节点流转（Node.Transition）信息",
        "🩺 资源加载失败接入结构化精准诊断：加载或体检失败时直接展示出错文件、节点、字段、错误码与修复建议",
        "🔌 新增 HarmonyOS（HDC）、IPC 与 Custom 原生动态库控制器连接支持（加载外部动态库前提供安全信任确认）",
        "🪟 Win32 连接支持“延迟绑定（连接本机）”冷启动模式，可配合 StartApp 与 BindTarget 节点完整调试",
        "📱 支持 ADB Android 虚拟显示器选择与手动截图",
      ],
      perfs: [
        "按调试产物策略精细控制识别原图与绘制图采集开关，减少非调试运行与长时间调试的内存开销",
        "诊断日志导出兼容 MaaFramework 新的 .log.gz 轮转备份命名与 MaaTrace 会话文件（events.jsonl）",
        "优化连接器面板布局与交互体验",
      ],
      maafw: [
        "全面适配 MaaFramework v6.0.0 与 v6.1.0-beta.2，Go Binding 升级至 v4.1.0",
        "新增 BindTarget 动作，OCR 新增 condition 数值比较与 engine（WeChatOCR）字段，点击/长按/滑动/触控/滚轮动作新增取点方式（target_method / begin_method / end_method）",
        "Linux 控制器新增 ExtImage（推荐）与 Weston 截图方式，macOS 控制器新增 Gesture 实验性后台手势输入方式",
        "ProjectInterface V2 升级至 v2.12.1，支持 Custom 控制器及其 platforms 宿主平台声明与 Linux ExtImage / wlr_socket_path",
        "完整适配任务与节点 Cancelled（6000）终态，避免外部停止时等待卡死或误判失败",
      ],
    },
  },
  {
    version: "2.1.3",
    date: "2026-11-16",
    type: "feature",
    maafwVersion: "5.16.1",
    updates: {
      features: ["🍎 新增 iOS 真机控制器，支持 iPhone / iPad 连接与调试"],
      fixes: ["修复前后端通信协议版本未同步更新的问题"],
      maafw: [
        "支持 PI iOS 控制器配置",
        "完善 macOS / PlayCover 应用启停与 iOS 输入说明",
        "修正 JumpBack 错误处理说明",
        "更新 Go Binding 依赖",
      ],
    },
  },
  {
    version: "2.1.1",
    date: "2026-11-5",
    type: "perf",
    maafwVersion: "5.15.0",
    updates: {
      perfs: [
        "完善 mpelb 关闭流程，优化退出速度",
        "优化桌面端更细检测逻辑与速度",
      ],
      fixes: [
        "修复图片同路径替换后前端更新不及时的问题",
        "修正 mpelb 清理完成日志的记录时机，补充控制器断开耗时与异常退出状态",
      ],
      maafw: [
        "适配 Custom 识别 index 选择多结果",
        "支持 PI 预设配置预任务及控制器过滤，输入选项支持文件和文件夹选择",
        "为 Agent 与预任务子进程提供 PI_USER_DATA_DIR 用户数据目录",
        "Go Binding 依赖升级至 v4 正式版，优化 lb 稳定性",
      ],
    },
  },
  {
    version: "2.1.0",
    date: "2026-10-10",
    type: "major",
    maafwVersion: "5.14.3",
    updates: {
      features: [
        "🎥 新增 MPE Recorder 流程录制模块，提供即时 OCR 填充与模板自动裁剪，点击屏幕即可快速交互式生成流程类 Pipeline",
        "✂️ 新增模板二次编辑面板，可对已有模板进行裁剪与绿幕添加",
        "🍬 新增时间与数组粘贴语法糖，整理已有语法，详见[文档](https://mpe.codax.site/docs/guide/trait/parser.html#%E8%AF%AD%E6%B3%95%E7%B3%96)",
      ],
      perfs: [
        "新增正则显示与编辑方式配置项，可调整按原始正则或 JSON 正则书写",
        "优化自环结构展示效果",
        "优化弹出类面板位置锚定，提升交互体验",
        "优化桌面端启动器样式与交互体验",
        "优化桌面端更新顺序，允许中断更新",
      ],
      maafw: [
        "推理接口由 CoreML 调整为 WebGPU",
        "补充多资源包同名模板覆盖规则与等待画面静止的目标区域说明",
      ],
    },
  },
  {
    version: "2.0.7",
    date: "2026-10-5",
    type: "perf",
    maafwVersion: "5.14.2",
    updates: {
      perfs: ["优化重载文件与切换文件时的视口定位"],
      fixes: ["修复退出 lb 进程后 adb 残留的问题"],
    },
  },
  {
    version: "2.0.6",
    date: "2026-10-2",
    type: "perf",
    maafwVersion: "5.14.2",
    updates: {
      features: [
        "🫂 分组新增自适应内容大小功能",
        "📂 Interface 入口持久化支持分项目保存，可在导入面板与配置面板快捷选择",
      ],
      perfs: [
        "优化混合排版效果",
        "优化配置交互体验",
        "未连接设备时小工具提供设备面板跳转按钮",
      ],
      fixes: [
        "修复 Pipeline 导入面板在 Windows 系统下路径异常的问题",
        "修复有分组时自动排序会造成节点混乱的问题",
        "修复节点图片过多时预览裁剪问题",
      ],
    },
  },
  {
    version: "2.0.5",
    date: "2026-9-30",
    type: "fix",
    maafwVersion: "5.14.2",
    updates: {
      perfs: [
        "优化桌面端远程监测失败后的重试逻辑",
        "优化保存前持久化内容的新值读取逻辑",
        "提升调试与 Agent 运行的稳定性，降低 LocalBridge 异常退出的风险（MFW-Go-Binding）",
      ],
      fixes: [
        "修复桌面端重试更新后错误状态未及时更新的问题",
        "修复设置密文配置时会自动乱码无法输入的问题",
        "修复设备连接超时后资源未正常释放的问题（MFW-Go-Binding）",
        "修复 any 与 string[] 类型字段会被过早错误解析问题",
        "修复节点编辑器节点对象或缩进设置变化后丢失稿件状态的问题",
        "修复创建文件弹窗源文件变化后正在输入的文件名会恢复成默认值的问题",
      ],
    },
  },
  {
    version: "2.0.4",
    date: "2026-9-29",
    type: "perf",
    maafwVersion: "5.14.0",
    updates: {
      perfs: [
        "优化日志导出范围，减少无意义的限制",
        "为桌面端本体更新添加进度提示，提供中断检测操作",
        "优化桌面端组件样式",
      ],
      fixes: ["修复停止任务时可能导致 lb 异常退出的问题"],
    },
  },
  {
    version: "2.0.3",
    date: "2026-9-27",
    type: "fix",
    maafwVersion: "5.14.0",
    updates: {
      perfs: [
        "优化 agent 连接机制，延长硬时限并加入中断检测",
        "优化桌面端版本获取与缓存机制，独立启动器与前后端更新检查配置",
        "优化等待动画交互体验",
        "优化桌面端交互效果",
      ],
      fixes: [
        "修复 PI Agent 客户端创建时资源绑定失败无错误处理的问题",
        "修复外部脚本卡住时无中断与恢复手段的问题",
        "修复桌面端打包范围不全的问题",
      ],
    },
  },
  {
    version: "2.0.1",
    date: "2026-9-26",
    type: "fix",
    maafwVersion: "5.14.0",
    updates: {
      perfs: [
        "优化依赖下载时的进度提示",
        "桌面端与 LB 下载时支持自动读取系统代理",
      ],
      fixes: ["修复调试时导致 lb 崩溃的问题"],
    },
  },
  {
    version: "2.0.0",
    date: "2026-9-25",
    type: "major",
    maafwVersion: "5.14.0",
    updates: {
      features: [
        "🤯 MPE Desktop 重构归来，震撼美味！",
        "📱 现已全面支持 PI，内置 Interface Editor 与 MPE MfwTaskRunner ，编辑后丝滑切换任务执行",
        "📸 新增文字识别验证小工具，可在字段面板一键仿真",
      ],
      perfs: ["优化 MPE Harness 对 PI 与新字段的支持"],
      fixes: [
        "修复设备自动重连时的输入输出参数问题",
        "修复识图小工具索引错误的问题",
      ],
      maafw: [
        "TouchDown / KeyDown 支持 auto_up，可在任务停止或结束时自动释放仍按住的触点与按键",
        "修复新连接设备后，DirectHit 固定坐标动作首次执行失败的问题",
        "focus 支持任意 JSON，导入导出保留原始类型和空值",
        "PI welcome 支持多公告数组编辑与逐项国际化",
        "补齐 PI Win32 键盘 Interception 配置校验",
      ],
    },
  },
  {
    version: "1.10.1",
    date: "2026-9-14",
    type: "fix",
    updates: {
      fixes: ["修复部分情况下无法恢复页面画布缓存的问题"],
    },
  },
  {
    version: "1.10.0",
    date: "2026-9-11",
    type: "major",
    updates: {
      features: [
        "🚨 调试面板提供字段级静态错误检查",
        "💊 新增灵动胶囊小组件，信息查看更便捷（现已接入调试等功能，支持快速停止等操作）",
        "🏆 新增成就系统，别笑，你也过不了第二关！",
        "🔔 调试面板支持节点通知",
        "🎨 新增操作时隐藏边渲染选项（默认关闭，可在设置中开启，开启后将在拖动画布、节点时大幅提升性能）",
      ],
      perfs: [
        "调试时聚焦入口节点功能可进行配置（默认关闭）",
        "优化 MacOS 设备搜索界面的交互体验",
        "使用 cmd 作为 MacOS 系统快捷组合键",
        "优化节点量较大时拖动画布的流畅度",
        "神经网络 expected 支持标签名和混合数组",
        "截图支持 Expand 模式",
        "Win32 控制器支持 AnchoredTouch 输入方式与独立配置键盘输入方式",
        "Linux 统一控制器支持 PipeWire 截图配置与 Libei 输入配置",
        "StopApp 支持留空以终止当前控制器窗口所属进程",
        "支持 focus.trace 字段编辑",
        "更新 PI 协议定义",
        "密码输入支持掩码显示，拦截包含密码的不安全调试执行",
        "完善 Win32 应用动作字段说明",
        "更新 mpelb 时自动更新到 mpe 当前版本推荐依赖，提供重新安装指令",
      ],
      fixes: [
        "调试前校验 checkbox 选择数量",
        "修复页面缓存失效的问题",
        "修复粘贴节点后 next 链表出现空占位的问题",
      ],
    },
  },
  {
    version: "1.9.3",
    date: "2026-9-4",
    type: "perf",
    updates: {
      features: [
        "⏸ 新增操作时暂停动画选项，智能平衡性能（默认开启，可在配置中关闭）",
      ],
      perfs: [
        "大幅优化操作画布时的渲染性能",
        "添加高复杂度功能的过渡动画，提升操作体验",
        "MPE Harness 可配置工具调用上限（默认 50），并补充若干批量工具",
        "MPE Harness 可自动或手动压缩上下文内容",
        "优化更新日志面板阅读体验",
      ],
      fixes: [
        "修复部分情况下调试节点时开始节点错误的问题",
        "修复根目录来源覆盖错误与监听死锁问题",
        "修复关闭图片预览后无法操作画布的问题",
        "修复更改本地图片后未及时刷新渲染的问题",
        "修复调试模块沙盒模式无法覆盖 DirectHit 与 DoNothing 的问题",
        "修复 MacOS 原生控制器方案索引错误问题",
      ],
    },
  },
  {
    version: "1.9.2",
    date: "2026-8-30",
    type: "feature",
    updates: {
      features: [
        "🧠 新增记录上次连接的控制器功能，开启后自动回复控制器连接（默认开启，可在配置中关闭）",
        "🔍 控制器列表新增搜索功能",
        "🌒  新增“显示节点阴影”选项（默认开启，可在配置中关闭）",
      ],
      fixes: ["修复截图竟态问题，优化冲突排解方案"],
    },
  },
  {
    version: "1.9.1",
    date: "2026-8-28",
    type: "fix",
    updates: {
      perfs: [
        "优化资源预检与提示交互",
        "优化日志导出的范围与敏感内容保护",
        "允许在根目录外加载 interface，独立 interface 相关资源检测",
        "本地文件目录仅索引 pipeline 文件夹下的资源，指定 interface 后仅索引",
        "优化多资源情况下的文件目录标识",
      ],
      fixes: [
        "修复重启 localbridge 后无法继续调试的问题",
        "修复打开调试面板前无法调试的问题",
        "修复临时文件与本地文件跨文件冲突无法被检测的问题",
        "修复 OCR 小工具同步 ROI 功能无法使用的问题",
      ],
    },
  },
  {
    version: "1.9.0",
    date: "2026-8-26",
    type: "major",
    updates: {
      features: [
        "✈️ 调试日志面板添加 MLA 链接与日志快捷打包功能",
        "🚗 agent 支持自动挡唤起",
        "⚙️ 支持读取 interface，并可与调试功能深度配合",
      ],
      perfs: [
        "优化调试时 mfw 错误的上报提示",
        "优化实时渲染视图交互体验",
        "优化日志导出按钮交互体验与导出范围",
        "优化更新日志面板视觉引导",
      ],
      fixes: ["修复分离导出模式配置文件无隐藏前缀的问题"],
    },
  },
  {
    version: "1.8.1",
    date: "2026-8-23",
    type: "perf",
    updates: {
      features: [
        "📤 新增在本地打开按钮，方便快捷跳转回 vscode 等编辑工具",
        "📦 新增日志一键打包功能，一步即可反馈",
      ],
      perfs: [
        "更新 ADB 设备方法，增加可用方法支持并优化控制器连接反馈",
        "优化页面动态变化时兜底，减少渲染异常",
        "优化调试面板缓存加载机制",
        "优化资源体检面板交互与排错体验",
        "右上文件工具显示内容可配置",
      ],
      fixes: [
        "修复点击邻接面板后页面崩溃的问题",
        "修复调试模块节点线面板切换节点会导致调试面板收起的问题",
      ],
    },
  },
  {
    version: "1.8.0",
    date: "2026-8-20",
    type: "major",
    updates: {
      features: ["🤖 MPE Harness (Infra BETA)"],
      perfs: ["提供边动画关闭配置项", "新手答题通关后提示可跳过方案"],
      fixes: [
        "修复 mac 系统下字段面板无法滚动的问题",
        "修复调试模块打开 agent 配置时崩溃的问题",
        "修复 iframe 模式无法保存配置的问题",
        "修复 iframe 模式无法跳转外部文件的问题",
      ],
    },
  },
  {
    version: "1.7.6",
    date: "2026-8-10",
    type: "perf",
    updates: {
      perfs: ["搜索功能可检索字段值", "优化 IFrame 交互体验"],
      fixes: ["修复右键粘贴时无法快捷连接的的问题"],
    },
  },
  {
    version: "1.7.4",
    date: "2026-7-15",
    type: "fix",
    updates: {
      perfs: ["更新 Win32 输入方法解析以兼容 Interception 驱动"],
      fixes: [
        "修复各场景下截图分辨率表现不一致的问题",
        "修复在打开 Devtools 的情况下拖拽节点会崩溃的问题",
        "修复连接空白处时创建时没有自动连接新节点的问题",
      ],
    },
  },
  {
    version: "1.7.3",
    date: "2026-7-4",
    type: "fix",
    updates: {
      perfs: ["日志面板可复制", "适配 ppocr v6 包新目录结构"],
      fixes: [
        "修复仅调试动作时无法忽略 inverse 字段的问题",
        "修复控制器截图分辨率竞态问题",
        "修复修复空文件夹无法被索引的问题",
      ],
    },
  },
  {
    version: "1.7.2",
    date: "2026-7-1",
    type: "perf",
    updates: {
      perfs: [
        "日志面板收到消息时自动切换到最新通知的模块",
        "识别失败时，保留原始截图供前端展示",
      ],
      fixes: ["修复部分情况下小工具预览图无法放大的问题"],
    },
  },
  {
    version: "1.7.1",
    date: "2026-6-30",
    type: "perf",
    updates: {
      perfs: [
        "lb 安装时支持同步安装 mfw runtime 与 ocr，在未配置指定目录时自动使用",
        "添加使用协议与友情提示",
      ],
    },
  },
  {
    version: "1.7.0",
    date: "2026-6-28",
    type: "feature",
    updates: {
      features: [
        "🤔 俺寻思功能已上线，长按 w 或 icon 可快速跳转至对应文档，覆盖主要功能模块",
        "🔬 新增快速模板匹配工具，可迅速验证各预制下模板在当前图片中的效果",
        "🔼 各小工具支持自行上传图片作为底图，未连接设备可用",
        "🔼 OCR 小工具支持同步填充识别 ROI",
        "📐 支持自定义取图分辨率",
        "🫳 邻接信息面板支持拖动调序与输入添加",
        "📒 调试模块新增 maafw.log 面板",
      ],
      perfs: ["OCR 工具会固定快照作为识别源"],
      fixes: [
        "修复了手动输入 ROI 后小工具解析异常的问题",
        "修复本地文件面板交互失效的问题",
      ],
    },
  },
  {
    version: "1.6.2",
    date: "2026-6-21",
    type: "perf",
    updates: {
      perfs: [
        "优化调试面板交互体验",
        "从 lb 打开新文件默认填充真实文件名",
        "覆盖式导入时支持撤销操作",
      ],
      fixes: [
        "修复粘贴功能可能产生虚节点的问题",
        "修复调试面板无法自动加载详情图片的问题",
        "修复调试功能资源加载失败后无法自动重载的问题",
      ],
    },
  },
  {
    version: "1.6.1",
    date: "2026-6-4",
    type: "perf",
    updates: {
      features: [
        "🎯 节点可显示后续目标节点，可在设置面板切换是否显示",
        "📽️ 实时画面模块新增折叠功能",
      ],
      perfs: [
        "还原连接线路径时会自动进行 external 节点的就近连接重计算",
        "优化资源健康检查相关术语",
        "优化新手题目",
      ],
      fixes: [
        "修复调试功能入口节点可能无法被正常识别的问题",
        "修复 adb 不填写 extra 无法连接的问题",
        "修复 on_error 无法连接至自身的问题",
      ],
    },
  },
  {
    version: "1.6.0",
    date: "2026-5-31",
    type: "perf",
    updates: {
      features: [
        "🔃 外部节点与锚点节点可同时存在多个，支持持久化",
        "📑 新增节点操作日志，支持快速跳转",
        "👾 新增新手引导，速来领取你的通关证书！",
      ],
      perfs: [
        "优化前端加载速度",
        "路径读取支持任意平台正反斜杠混用",
        "调试事件线 trace 支持毫秒级时间戳",
      ],
      fixes: [
        "修复调试模块无法识别 agent custom 的问题",
        "修复调试模块点击 JSON 查看时错误出现图片的问题",
        "修复多资源加载会导致预期外的重名节点提示问题",
      ],
    },
  },
  {
    version: "1.5.3",
    date: "2026-5-11",
    type: "fix",
    updates: {
      fixes: [
        "修复定位组内节点时会偏移的问题",
        "修复多资源加载会导致预期外的重名节点提示问题",
      ],
    },
  },
  {
    version: "1.5.2",
    date: "2026-5-5",
    type: "feature",
    updates: {
      features: [
        "👾 调试模块新增 override 模块",
        "🛂 调试模块新增资源体检功能，可检查资源目录是否存在问题",
      ],
      perfs: ["在合适的情况下，资源路径会根据根目录被自动检索与加载"],
      fixes: [
        "修复调试结束时会引发 agent 中断的问题",
        "修复部分情况下调试并非引用指定文件的问题",
      ],
    },
  },
  {
    version: "1.5.1",
    date: "2026-5-3",
    type: "fix",
    updates: {
      features: [
        "🚷 文件检索可配置过滤文件夹，减少无关文件干扰",
        "⌨️ WlRoots 支持 Win32 虚拟键入（by heipiao233）",
      ],
      perfs: [
        "执行调试时若需加载初次加载资源等待，等待后自动执行",
        "切换调试记录后会自动加载可预览截图",
      ],
      fixes: [
        "修复调试模块不统计识别命中的问题",
        "修复调试日志不显示其他文件节点的问题",
      ],
    },
  },
  {
    version: "1.5.0",
    date: "2026-5-2",
    type: "major",
    updates: {
      features: [
        "🎚️ 全新 MPE FlowScope 调试模块，支持可视入口、单节点调试、单识别运行调试、双模式节点时间线、日志级事件线、性能分析、图像汇总、交互式target、过滤检索、AI总结等功能",
      ],
      perfs: [
        "连接 LB 后，从本地导入行为改为唤起本地文件面板",
        "优化日志模块 UI/UX 体验",
        "拆分顶部工具栏，优化页面视觉占用",
      ],
      fixes: [
        "修复 OpenAI 兼容 URL 解析逻辑，支持基础地址和完整端点",
        "修复 MPE 保存到本地后 LB 提示外部文件更改警告的问题",
        "修复再次打开页面时配置不检测已更改项的问题",
      ],
    },
  },
  {
    version: "1.4.3",
    date: "2026-4-26",
    type: "feature",
    updates: {
      features: [
        "🤖 AI 服务兼容 OpenAI、Claude、Gemini、第三方四种模式，提供 APIKEY 加密与 LB 本地跨 CORS 服务",
        "👾 模拟器支持手动指定路径与连接",
      ],
      perfs: [
        "优化配置面板使用体验，独立文件配置面板",
        "连接面板内自定义项持久化保存",
      ],
      fixes: ["修复分组内边避让模式行为异常的问题"],
    },
  },
  {
    version: "1.4.2",
    date: "2026-4-22",
    type: "perf",
    updates: {
      features: [
        "🎏 自动布局功能支持对选中节点局部排版",
        "👾 新增“子字段为空时占位”配置项，可自由切换是否保留空 v2 param 字段",
      ],
      perfs: ["优化同位置面板互斥交互体验", "优化右侧组件层级体验"],
      fixes: [
        "修复导入可嵌套二值坐标列表类字段时，若不嵌套会导致解析为字符串列表的问题",
        "修复字段面板过长时会出现双滚动条的问题",
        "修复最新开发版提示版本过旧的问题",
      ],
    },
  },
  {
    version: "1.4.1",
    date: "2026-4-8",
    type: "feature",
    updates: {
      features: [
        "🐧 新增 WlRoots、MacOS 控制方式",
        "💬 支持 WaitFreezes 系列 Focus 字段",
      ],
      perfs: ["设备连接面板仅显示当前平台方案"],
      fixes: ["修复使用本地保存时，字段顺序无视配置顺序的问题"],
    },
  },
  {
    version: "1.4.0",
    date: "2026-4-5",
    type: "major",
    updates: {
      features: [
        "🤖 新增 AI 流程探索模式，寻路等流程类任务引导式直达",
        "📔 AI 历史信息面板可具体查看 Token 用量、实际提示词等信息",
        "🌟 Anchor 节点支持高亮索引与可跨文件快捷跳转",
        "🥂 右键节点面板可粘贴复制项，直接生成在指针位置",
      ],
      perfs: [
        "优化节点字段智能填充效果",
        "优化 OCR 加载失败时的提示",
        "优化节点添加面板排序，精简左侧节点列表",
        "优化配置面板字段顺序，提升可读性",
      ],
      fixes: [
        "修复调试模式下自动保存多文件引起的路径污染问题",
        "修复实时画面在本地服务断开或设备关闭时仍然留存的问题",
      ],
    },
  },
  {
    version: "1.3.1",
    date: "2026-3-25",
    type: "feature",
    updates: {
      features: [
        "🥢 自定义排序功能同步影响字段面板与节点渲染，字段顺序对应一致",
        "🍡 拖拽连接到空白处时，可唤醒新增节点面板（默认开启，可在设置面板关闭）",
        "♿ 多选右键菜单支持更多局部批量操作",
      ],
    },
  },
  {
    version: "1.3.0",
    date: "2026-3-17",
    type: "major",
    updates: {
      features: [
        "📐 新增直角走线与避让走线模式，可在设置面板切换",
        "👩‍💻 新增节点 JSON 编辑器，支持格式化、智能提示等 IDE 级交互，内置 mfw 字段补全",
        "👍 新增自定义字段排序功能，默认使用 MaaEnd 推荐方案",
      ],
      perfs: ["模态框内不再监听撤销等全局快捷键"],
      fixes: [
        "修复部分情况下删除边后次序未及时更新的问题",
        "修复删除重复节点名后未及时更新状态的问题",
      ],
    },
  },
  {
    version: "1.2.3",
    date: "2026-3-8",
    type: "feature",
    updates: {
      features: [
        "🐍 新增前驱与后继关系面板，支持跳转与顺序查看",
        "🦕 适配 DirectHit 系列字段",
      ],
      fixes: [
        "修复删除本地文件后仍然无法使用本地服务创建同名文件的问题",
        "修复部分字段与文档不一致的问题",
        "修正部分文案问题",
      ],
    },
  },
  {
    version: "1.2.2",
    date: "2026-3-5",
    type: "feature",
    updates: {
      features: [
        "♿ 支持 WithPseudoMinimize 系列截图方式",
        "🐈 新增节点列表与统计面板，支持搜索与跳转",
      ],
      fixes: [
        "修复分离模式下非 Pipeline 节点的位置信息无法读取的问题",
        "修复无法引用跨资源包的图片的问题",
      ],
    },
  },
  {
    version: "1.2.1",
    date: "2026-3-2",
    type: "feature",
    updates: {
      features: [
        "🦕 适配 color_filter、shell_timeout 字段，适配 Screencap 系列动作",
        "🪟 支持 WithWindowPos 系列输入方案",
        "🧲 磁吸对齐功能支持仅可视范围内的节点（默认开启，可在设置面板关闭）",
        "🙃 支持负数 roi/target 渲染与提示",
      ],
      fixes: [
        "修正 cmd-cmd 字段的解析错误",
        "修复重复连接 agent 时服务崩溃的问题",
      ],
    },
  },
  {
    version: "1.2.0",
    date: "2026-2-23",
    type: "major",
    updates: {
      features: [
        "😎 现在可以指定 pipeline 导出的协议版本了！",
        "🤐 新增忽略字段校验选项，在字段类型与预设不一致时可跳过校验",
        "🗂️ 分离模式下“保存到本地”功能拆分为“全部保存”、“仅 Pipeline”与“仅配置”",
        "🫰 现在可以指定导出的 json 缩进量了",
      ],
      perfs: [
        "优化自动布局方案",
        "优化 delay 系列默认值",
        "固定导出时的节点字段排序",
        "优化文件列表排序稳定性",
        "添加 lb 启动目录安全检查机制",
        "优化保存文件逻辑，显式反馈丢失数据",
      ],
      fixes: [
        "修复通过 lb 保存到本地时节点数据可能丢失的问题",
        "修复由 on_error 到外部与 anchor jumpback 的渲染问题",
        "修复 bool 类型字段在面板渲染异常问题",
        "修复多个节点拖入分组框后只绑定一个节点的问题",
        "修复快速连接时节点位置可能异常的问题",
        "修复分组框与便签节点再次导入时的尺寸异常问题",
        "修复 lb 无法监测文件修改、删除、重命名与新增目录等问题",
        "修复修改 lb 配置后失效的问题",
        "修复同步多个本地文件时的丢失问题",
        "修复节点导入与导出顺序不一致的问题",
      ],
    },
  },
  {
    version: "1.1.4",
    date: "2026-2-20",
    type: "fix",
    updates: {
      perfs: ["调整 OCR 小工具默认方案"],
      fixes: ["临时修复 anchor 字段类型解析错误"],
    },
  },
  {
    version: "1.1.3",
    date: "2026-2-18",
    type: "fix",
    updates: {
      fixes: [
        "修复 Any 类型字段无法解析列表等数据类型的问题",
        "修复 debug 模式自动保存会把所有的打开文件使用相同配置进行保存的问题",
      ],
    },
  },
  {
    version: "1.1.2",
    date: "2026-2-14",
    type: "perf",
    updates: {
      perfs: [
        "选区类小工具点选时 w/h 默认为 1",
        "统一便签与分组的默认名称，允许同名",
        "调试单个节点时支持自动保存",
        "优化便签右键菜单",
        "便签常亮，不参与聚焦功能",
      ],
      fixes: [
        "修复组内移动节点时绑定异常的问题",
        "修复组内复制节点时位置异常的问题",
      ],
    },
  },
  {
    version: "1.1.1",
    date: "2026-2-11",
    type: "fix",
    updates: {
      fixes: [
        "修复 all_of/any_of 无法使用字符串作为节点名称引用的问题",
        "修复本地服务无法导入 jsonc 格式内容的问题",
        "修复 Anchor 节点端点异常的问题",
      ],
    },
  },
  {
    version: "1.1.0",
    date: "2026-2-11",
    type: "major",
    updates: {
      features: [
        "🗒️ 新增便签节点，开启区域注释新姿势！",
        "🗂️ 新增节点分组功能，让节点管理更明晰！",
        "🖥️ 新增实时渲染窗口，连接设备后定时同步设备内容（可在设置中关闭）",
        "🧲 新增节点拖动时对齐参考线与磁吸功能，拯救所有强迫症！（默认关闭，可自行开启）",
        "🔍 JSON 预览添加搜索功能，支持高亮显示与上下跳转",
        "🎨 取色工具支持范围预览",
        "🔤 新增节点字段收起选项",
      ],
      fixes: ["修复分离导出时外部节点位置丢失问题"],
    },
  },
  {
    version: "1.0.3",
    date: "2026-2-4",
    type: "fix",
    updates: {
      fixes: ["停用 shell-timeout 字段以临时规避 v1 协议兼容性问题"],
    },
  },
  {
    version: "1.0.2",
    date: "2026-2-1",
    type: "feature",
    updates: {
      features: [
        "🦕 支持 Shell 动作，更新 Scroll-target/offset、Click/LongPress/Swipe-concat/pressure 字段，同步各字段描述",
        "🧰 字段小工具全面梳理与适配各字段绑定，您可以更便捷的使用小工具测量与填写字段值了",
      ],
      perfs: ["连接 LB 服务时自动开启图片渲染（不影响现有配置）"],
      fixes: ["修复嵌套数组类型的实时解析问题"],
    },
  },
  {
    version: "1.0.1",
    date: "2026-1-25",
    type: "fix",
    updates: {
      features: ["🧩 新增默认识别/动作导出配置项"],
      perfs: ["添加调试记录轮转机制"],
      fixes: [
        "修复了重复识别单个节点时仅有一条记录的问题",
        "修复了单节点系列调试功能不显示记录的问题",
        "修复调试失败时 LB 会直接崩溃的问题",
      ],
    },
  },
  {
    version: "1.0.0",
    date: "2026-1-21",
    type: "major",
    updates: {
      features: [
        "📇 LB 新增打开日志文件夹命令",
        "📜 前端新增日志窗口，可以快捷查看后端日志",
        "⚡ 支持 LB 热重载，更改配置后无需手动重启",
      ],
      perfs: [
        "调试 on_error 不再截图（现有截图需自行删除）",
        "新建文件后自动同步文件路径",
        "优化搜索模块布局",
      ],
      fixes: [],
    },
  },
  {
    version: "0.16.1",
    date: "2026-1-19",
    type: "fix",
    updates: {
      features: ["🐛 调试功能支持单节点与单识别/动作测试"],
      perfs: ["调试执行前检查当前文件是否有本地路径并提示"],
      fixes: [
        "修复了连接失效后前后端状态不同步的问题",
        "修复了自行停止调试后无法重新调试的问题",
      ],
    },
  },
  {
    version: "0.16.0",
    date: "2026-1-16",
    type: "major",
    updates: {
      features: [
        "🐛 调试功能支持 agent 连接与多资源加载",
        "🎮 适配 Gamepad 控制器",
      ],
      perfs: [
        "添加连接超时检查机制",
        "优化 LB 错误提示方案",
        "优化 LB 日志输出分级",
        "LB 快捷链接附带端口配置",
      ],
      fixes: [
        "修复了部分情况下调整边顺序后无实际影响的问题",
        "修复了 ocr threshold 类型问题",
      ],
    },
  },
  {
    version: "0.15.3",
    date: "2026-1-15",
    type: "feature",
    updates: {
      features: [
        "🎯 现在可以在连接 LocalBridge 时跨文件搜索与跳转了",
        "👍 外部节点与Anchor节点新增节点名下拉提示，连接 LocalBridge 时可跨文件提示",
      ],
      perfs: [
        "优化导出时的顺序处理方案",
        "freeze 系列字段调整为渐进式交互逻辑",
      ],
    },
  },
  {
    version: "0.15.2",
    date: "2026-1-12",
    type: "fix",
    updates: {
      fixes: ["修复了导出时 template 字段报错的问题"],
    },
  },
  {
    version: "0.15.1",
    date: "2026-1-11",
    type: "feature",
    updates: {
      features: [
        "🐛 现在可以节点级灵活调整端点位置了，上下左右任意搭配，可持久化",
        "🖼 连接 LB 服务后支持现代风格节点与 template 悬停显示图片（节点显示可配置是否启用，默认关闭）",
        "🎯 Template 字段连接 LB 后支持图片文件快速选择，搭配截图小工具灵活处理新旧图片",
        "📥 调试启动前自动保存所有打开的文件到本地（默认开启，可在调试配置中关闭）",
      ],
      perfs: ["🐞 重构调试功能，现在可更清晰的查看节点执行情况"],
    },
  },
  {
    version: "0.14.2",
    date: "2026-1-2",
    type: "feature",
    updates: {
      features: [
        "🐛 新增内嵌式字段/连接面板模式，可自由调节缩放比例，让交互逻辑更便捷（可在设置面板切换）",
        "🦕 新增极简风格节点样式（可在设置面板切换）",
        "🍎 LocalBridge 适配 PlayCover 控制器连接",
      ],
      perfs: ["👍 jumpback 现在改为了入口端点，节点逻辑关系更清晰"],
      fixes: [
        "修复了外部节点与 Anchor 节点也会拼接前缀的问题",
        "修复了选中状态下节点与连接可能虚创建的问题",
        "修复不显示使用本地服务导出的问题",
      ],
    },
  },
  {
    version: "0.14.1",
    date: "2026-1-1",
    type: "fix",
    updates: {
      features: ["👐 现在字段与连接面板可以拖动了，可在设置面板切换模式"],
      fixes: [
        "修复了部分操作导致交互卡顿的问题",
        "修复了 JSON 预览窗口可能挡住布局工具栏的问题",
      ],
    },
  },
  {
    version: "0.14.0",
    date: "2026-1-1",
    type: "feature",
    updates: {
      features: [
        "🔧 新增 roi 偏移小工具",
        "🧰 新增独立工具箱，字段小工具都可以单独使用了！（原字段位置的快捷填充入口依旧保留）",
        "🎨 颜色小工具新增 HSV 与 GRAY 模式",
        "🌉 使用 LocalBridge 快捷打开界面时可以自动连接了！",
        "✨ 画布新增柔和淡灰色护眼模式（默认打开，可在配置面板切换）",
        "🚀 配置导入导出支持节点模板，更快在版本与设备之间迁移！",
      ],
      perfs: [
        "👍 重构小工具系列面板样式，交互更加自然！",
        "🎯 全新的 JSON 交互方案，更加简约、直观、好用",
      ],
      fixes: ["修复了首次打开小工具可能无法显示截图的问题"],
    },
  },
  {
    version: "0.13.1",
    date: "2025-12-29",
    type: "feature",
    updates: {
      features: [
        "➕ 适配 And、Or 识别类型",
        "🦕 添加快捷复制 reco json 功能，更丝滑的使用组合逻辑识别",
        "🔧 添加配置导出功能，现在可以快速同步使用设备与版本的偏好了！",
      ],
    },
  },
  {
    version: "0.13.0",
    date: "2025-12-24",
    type: "major",
    updates: {
      features: [
        "🔧 配置文件可以独立保存了，支持三模式切换！",
        "📍 新增节点右键菜单，更快捷的处理整体级操作！",
        "🐛 调试功能初步实装，支持进度可视、暂停、断点等操作（仍在完善中，目前仅建议尝鲜，欢迎提供建议与想法！）",
      ],
      perfs: [
        "导出文件后自动添加路径配置",
        "自动将 TemplateMatch-method: 1 迁移为 10001",
      ],
      fixes: ["修复了以文件形式仍然无法导入空文件的问题"],
    },
  },
  {
    version: "0.12.0",
    date: "2025-12-21",
    type: "feature",
    updates: {
      features: [
        "🧰 小工具支持 Action 系列字段了！（target、begin、end、dx、dy）",
        "🌉 本地服务所有配置项可以在前端可视化更改了！",
      ],
      perfs: [
        "优化了 focus 渲染显示",
        "优化了连接半透明状态的表现",
        "提高前端 OCR 精度，持久化模型加载",
        "移除了不必要的节点顺序持久化",
        "导入空文件时自动解析为空 JSON",
      ],
      fixes: ["修复了意外断开重连后，控制器不存在也无法关闭连接的问题"],
    },
  },
  {
    version: "0.11.4",
    date: "2025-12-20",
    type: "fix",
    updates: {
      features: ["支持全量 focus 子字段快捷配置"],
      perfs: ["JSON的导入与导出与原顺序相同了！", "优化 LB 导出交互体验"],
      fixes: [
        "修复了字段工具无法重新截图的问题",
        "修复了本地服务无法索引中文路径的问题",
      ],
    },
  },
  {
    version: "0.11.2",
    date: "2025-12-18",
    type: "fix",
    updates: {
      features: ["📄 未连接本地服务时也可以直接导出为文件了！"],
      fixes: ["修复了无法高亮全部的关键路径的问题"],
    },
  },
  {
    version: "0.11.1",
    date: "2025-12-16",
    type: "feature",
    updates: {
      features: [
        "🦕 适配 repeat、repeat_delay、repeat_wait_freezes 字段",
        "👀 新增聚焦透明度功能，可自由调控不透明度与是否启用，让节点关系更清晰！",
        "🔍 新增路径高亮功能，高亮显示指定起始与结束路径上的所有节点，快捷梳理可达路径",
        "☝️ 连接可以自由拖拽曲率了，可以通过连接中点的手柄改变连接的形态",
      ],
    },
  },
  {
    version: "0.11.0",
    date: "2025-12-15",
    type: "feature",
    updates: {
      features: [
        "🔗 新增分享链接功能，一键分享你的 Pipeline",
        "🍟 适配 on_error jump_back 节点属性",
      ],
    },
  },
  {
    version: "0.10.4",
    date: "2025-12-14",
    type: "feature",
    updates: {
      features: ["🤖 节点级 AI 预测，使用大模型起草你的新节点！"],
      fixes: [
        "修复了运行目录确认后无法更改的问题，文件索引逻辑：指定 --root 参数优先于运行 mpelb 的目录，无其他配置项。",
      ],
    },
  },
  {
    version: "0.10.3",
    date: "2025-12-14",
    type: "feature",
    updates: {
      features: [
        "🧰 新增**字段截图小工具**，支持 expected 字段 OCR、template 字段截图、颜色拾取、roi 字段划选区域等功能，启动 LocalBridge 并连接到你的模拟器即可享用！",
        "🖥️ 新增设备连接面板，**支持全输出输出模式模拟器与Win32窗口连接**",
      ],
      perfs: ["优化嵌套列表的编辑体验", "优化本地服务交互体验"],
    },
  },
  {
    version: "0.9.1",
    date: "2025-12-11",
    type: "feature",
    updates: {
      features: [
        "🔃 新增**自动同步本地文件变更配置**，双向协同，效率翻倍！",
        "📜 新增**自定义模板**功能，可在选中节点后在字段面板左上角按钮添加，详情请参考[文档节点模板面板部分](https://mpe.codax.site/docs/guide/core/node-template-panel.html)。",
      ],
      fixes: [
        "修复了变更通知没有确认按钮的问题，变更确认面板一定要有确认✍️✍️✍️",
      ],
    },
  },
  {
    version: "0.9.0",
    date: "2025-12-10",
    type: "major",
    updates: {
      features: [
        "🌉 正式版 LocalBridge 已上线！现已支持极致😎的**本地文件传输**功能，详情请参考[文档本地服务部分](https://mpe.codax.site/docs/guide/server/deploy.html)。",
        "🎯 现在可以在配置面板自由选择节点属性的导出形式了！",
        "🖱️ 为字段面板与连接面板添加了删除节点与连接按键",
      ],
      perfs: [
        "🗺️ 关闭或切换面板时会自动保存视口位置，下次打开时会自动恢复",
        "👍优化节点渲染性能",
      ],
      fixes: ["修复锚点节点无法保存位置的问题"],
    },
  },
  {
    version: "0.8.5",
    date: "2025-12-7",
    type: "fix",
    updates: {
      fixes: ["修复无法导入异构数组式 jump_back 的问题"],
    },
  },
  {
    version: "0.8.4",
    date: "2025-12-7",
    type: "feature",
    updates: {
      features: [
        "⭐ 全新**现代主题**（可在设置面板切回旧版主题）",
        "🔧 排版栏新增节点间距缩放工具（配合迁移新主题）",
        "⭐ 全新**右键节点模板预览与添加面板**",
        "🔍 新增**节点搜索**功能（with AI 🤖）",
        "🤖 添加 AI 对话记录面板与相关配置",
      ],
      perfs: [
        "自动迁移 interrupt 与 is_sub 字段",
        "大幅提升节点较多时拖拽面板的渲染性能",
      ],
    },
  },
  {
    version: "0.8.1",
    date: "2025-12-4",
    type: "major",
    updates: {
      features: [
        "单节点内部可混合协议导入",
        "提供 MFW 快照版本选择功能",
        "适配 anchor、maxHit、scroll、order_by 字段更新",
        "将 interrupt 连接与端点更新为 jump_back",
        "新增边编辑器，可调节连接顺序",
        "新增重定向节点模板，视为 Anchor 到的位置",
      ],
      fixes: ["修复潜在的选中状态失效或历史记录异常"],
      perfs: ["优化页面响应式显示"],
    },
  },
  {
    version: "0.7.2",
    date: "2025-11-22",
    type: "feature",
    updates: {
      features: [
        "新增可视化更新日志弹窗",
        "新增撤回与重做功能",
        "新增导出为图片功能",
        "新增本地通信框架，支持与外部程序实时通信",
        "支持通过文件系统与外部程序进行数据交互",
      ],
      fixes: ["修复列表同时出现加减号图标时图标变小的问题"],
    },
  },
  {
    version: "0.7.0",
    date: "2025-11-15",
    type: "major",
    updates: {
      features: [
        "新增历史版本快速跳转功能",
        "支持 attach 字段配置",
        "target_offset 字段现在支持数组格式 [x, y]",
        "新增 Touch Down/Move/Up 和 Key Down/Up 系列触控与按键动作",
        "支持 JSONC 格式文件导入（支持注释）",
        "支持从文件管理器拖拽导入 Pipeline 文件",
      ],
      perfs: ["统一了不同协议版本的导入方式"],
      fixes: [
        "修复旧版本配置文件无法导入的问题",
        "修复文件导入时不解析配置的问题",
      ],
    },
  },
  {
    version: "0.5.5",
    date: "2025-10-21",
    type: "fix",
    updates: {
      features: ["新增大小写自动校正功能"],
      perfs: ["优化识别类型与动作类型的校验机制"],
      fixes: ["修复 extras 字段未修改时无法导出的问题"],
    },
  },
  {
    version: "0.5.4",
    date: "2025-10-19",
    type: "feature",
    updates: {
      features: ["新增 MaaFramework 版本提示"],
      perfs: [
        "优化自动布局算法，提升节点排列效果",
        "数字数组现在支持中文逗号分隔",
        "优化响应式标题显示",
        "改进自动布局行为，导入 MPE 导出的文件时保持原有布局",
        "兼容旧版本 action-Key 字段",
        "优化一级字段下拉菜单的排列顺序",
      ],
    },
  },
  {
    version: "0.5.3",
    date: "2025-09-16",
    type: "major",
    updates: {
      features: ["新增暗色/夜间模式支持", "新增 Star 提醒功能"],
      perfs: ["优化在线使用提示", "精简版本发布说明内容"],
    },
  },
  {
    version: "0.5.2",
    date: "2025-09-14",
    type: "feature",
    updates: {
      features: ["新增无延迟节点模板", "支持 MaaFramework 4.5 的 Swipe 新特性"],
      fixes: [
        "修复 wait_freezes 字段的解析与编译错误",
        "修复复制节点时名称异常的问题",
      ],
      perfs: ["调整无延迟节点模板的显示位置"],
    },
  },
];
