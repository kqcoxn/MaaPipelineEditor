package mfw

import (
	"sync"
	"time"
)

// ADB设备信息
type AdbDeviceInfo struct {
	AdbPath                   string   `json:"adb_path"`
	Address                   string   `json:"address"`
	Name                      string   `json:"name"`
	ScreencapMethods          []string `json:"screencap_methods"`
	InputMethods              []string `json:"input_methods"`
	AvailableScreencapMethods []string `json:"available_screencap_methods"`
	AvailableInputMethods     []string `json:"available_input_methods"`
	Config                    string   `json:"config"`
}

// Android 虚拟显示器信息（ID 为 SurfaceFlinger 十进制字符串，避免浮点精度丢失）
type AdbVirtualDisplayInfo struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
}

// Win32窗体信息
type Win32WindowInfo struct {
	Hwnd             string   `json:"hwnd"`
	ClassName        string   `json:"class_name"`
	WindowName       string   `json:"window_name"`
	ScreencapMethods []string `json:"screencap_methods"`
	InputMethods     []string `json:"input_methods"`
}

// PlayCover设备信息 (macOS上运行iOS应用)
type PlayCoverDeviceInfo struct {
	Address string `json:"address"` // PlayCover 应用地址
	UUID    string `json:"uuid"`    // 设备唯一标识符
	Name    string `json:"name"`    // 设备显示名称
}

// Gamepad设备信息
type GamepadDeviceInfo struct {
	Hwnd             string   `json:"hwnd"`              // 窗口句柄(可选,用于截图)
	GamepadType      string   `json:"gamepad_type"`      // 手柄类型: Xbox360 / DualShock4
	ScreencapMethods []string `json:"screencap_methods"` // Win32截图方法列表
}

// Linux信息
type LinuxCompositorInfo struct {
	SocketPath string `json:"socket_path"` // 套接字路径
}

// HarmonyOS (HDC) 设备信息
type HarmonyOSDeviceInfo struct {
	Name             string   `json:"name"`
	HdcPath          string   `json:"hdc_path"`
	Serial           string   `json:"serial"`
	ScreencapMethods []string `json:"screencap_methods"`
	InputMethods     []string `json:"input_methods"`
	Config           string   `json:"config"`
}

// Browser 候选网页信息
type BrowserPageInfo struct {
	TargetID string `json:"target_id"`
	Title    string `json:"title"`
	URL      string `json:"url"`
}

// 控制器实例信息
type ControllerInfo struct {
	ControllerID   string    `json:"controller_id"`
	Type           string    `json:"type"` // ADB/Win32/Linux/Browser/HarmonyOS/IPC/Custom
	Controller     any       `json:"-"`    // *maa.Controller
	Connected      bool      `json:"connected"`
	UUID           string    `json:"uuid"`
	CreatedAt      time.Time `json:"created_at"`
	LastActiveAt   time.Time `json:"last_active_at"`
	InputMethods   []string  `json:"input_methods,omitempty"`
	AgentPath      string    `json:"agent_path,omitempty"`
	Warning            string    `json:"warning,omitempty"`
	adbPath            string
	address            string
	screenshotGate     screenshotGate
	virtualScreencapMu sync.Mutex
	virtualDisplays    virtualDisplayCache
	lifecycleMu        sync.Mutex
	releaseADB         func()
}

// 资源实例信息
type ResourceInfo struct {
	ResourceID string `json:"resource_id"`
	Resource   any    `json:"-"` // *maa.Resource
	Path       string `json:"path"`
	Loaded     bool   `json:"loaded"`
	Hash       string `json:"hash"`
}

// 任务实例信息
type TaskInfo struct {
	TaskID       int64                  `json:"task_id"`
	ControllerID string                 `json:"controller_id"`
	ResourceID   string                 `json:"resource_id"`
	Tasker       any                    `json:"-"` // *maa.Tasker
	Entry        string                 `json:"entry"`
	Override     map[string]interface{} `json:"override"`
	Status       string                 `json:"status"`
	SubmittedAt  time.Time              `json:"submitted_at"`
}

type ScreenshotResolution struct {
	TargetExpand    [2]int32
	TargetLongSide  int32
	TargetShortSide int32
	UseRawSize      bool
}

// 截图请求
type ScreencapRequest struct {
	ControllerID     string
	UseCache         bool
	Background       bool
	Resolution       *ScreenshotResolution
	OutputLongSide   int32
	VirtualDisplayID string
}

// 截图结果
type ScreencapResult struct {
	ControllerID string `json:"controller_id"`
	Success      bool   `json:"success"`
	ImageData    string `json:"image_data"` // Base64编码的PNG图像
	Width        int    `json:"width"`
	Height       int    `json:"height"`
	Timestamp    string `json:"timestamp"`
	Error        string `json:"error,omitempty"`
}

// 控制器操作类型
type ControllerOperation string

const (
	OpClick     ControllerOperation = "click"
	OpClickV2   ControllerOperation = "click_v2"
	OpSwipe     ControllerOperation = "swipe"
	OpSwipeV2   ControllerOperation = "swipe_v2"
	OpInputText ControllerOperation = "input_text"
	OpClickKey  ControllerOperation = "click_key"
	OpKeyDown   ControllerOperation = "key_down"
	OpKeyUp     ControllerOperation = "key_up"
	OpStartApp  ControllerOperation = "start_app"
	OpStopApp   ControllerOperation = "stop_app"
	OpTouchDown ControllerOperation = "touch_down"
	OpTouchMove ControllerOperation = "touch_move"
	OpTouchUp   ControllerOperation = "touch_up"
	OpScreencap ControllerOperation = "screencap"
	OpScroll    ControllerOperation = "scroll"
	OpShell     ControllerOperation = "shell"
	OpInactive  ControllerOperation = "inactive"
)

// 控制器操作结果
type ControllerOperationResult struct {
	ControllerID string              `json:"controller_id"`
	Operation    ControllerOperation `json:"operation"`
	JobID        int64               `json:"job_id"`
	Success      bool                `json:"success"`
	Status       string              `json:"status"` // Success/Failure/Pending/Running
	Error        string              `json:"error,omitempty"`
}
