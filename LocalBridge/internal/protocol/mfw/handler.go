package mfw

import (
	"encoding/json"
	stderrors "errors"
	"fmt"

	maa "github.com/MaaXYZ/maa-framework-go/v4"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/errors"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/logger"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/mfw"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/server"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/pkg/models"
)

// MaaFramework协议处理器
type MFWHandler struct {
	service *mfw.Service
}

const requestScreencapPath = "/etl/mfw/request_screencap"

// 创建MFW协议处理器
func NewMFWHandler(service *mfw.Service) *MFWHandler {
	return &MFWHandler{
		service: service,
	}
}

// 返回处理的路由前缀
func (h *MFWHandler) GetRoutePrefix() []string {
	return []string{"/etl/mfw/"}
}

// 处理消息
func (h *MFWHandler) Handle(msg models.Message, conn *server.Connection) *models.Message {
	path := msg.Path
	if path != requestScreencapPath {
		logger.Debug("MFW", "处理MFW消息: %s", path)
	}

	// 检查 MFW 服务是否已初始化
	if !h.service.IsInitialized() {
		if path == "/etl/mfw/refresh_ios_devices" {
			conn.Send(models.Message{Path: "/lte/mfw/ios_devices", Data: map[string]any{"success": false, "error": "MaaFramework 未初始化，请检查依赖安装和服务启动日志"}})
			return nil
		}
		if path == "/etl/mfw/refresh_harmonyos_devices" {
			conn.Send(models.Message{Path: "/lte/mfw/harmonyos_devices", Data: map[string]any{"success": false, "devices": []any{}, "error": "MaaFramework 未初始化，请检查依赖安装和服务启动日志"}})
			return nil
		}
		if path == "/etl/mfw/refresh_browser_pages" {
			conn.Send(models.Message{Path: "/lte/mfw/browser_pages", Data: map[string]any{"success": false, "pages": []any{}, "error": "MaaFramework 未初始化，请检查依赖安装和服务启动日志"}})
			return nil
		}
		if path == listAdbVirtualDisplaysPath {
			h.sendAdbVirtualDisplaysError(conn, msg, "MaaFramework 未初始化，请检查依赖安装和服务启动日志")
			return nil
		}
		logger.Warn("MFW", "服务未初始化，拒绝请求")
		logger.Error("MFW", "MaaFramework 未初始化，请检查服务初始化日志；依赖缺失时运行 'mpelb deps reinstall mfw' 后重启服务")
		h.sendMFWError(conn, mfw.ErrCodeNotInitialized,
			"MaaFramework 未初始化",
			"请检查服务初始化日志；依赖缺失时运行 'mpelb deps reinstall mfw' 后重启服务")
		return nil
	}

	// 根据路由分发到不同的处理器
	switch path {
	case "/etl/mfw/refresh_ios_devices":
		go h.handleRefreshIOSDevices(conn, msg)
	case "/etl/mfw/create_ios_controller":
		go h.handleCreateIOSController(conn, msg)
	// 设备相关路由
	case "/etl/mfw/refresh_adb_devices":
		h.handleRefreshAdbDevices(conn, msg)
	case listAdbVirtualDisplaysPath:
		go h.handleListAdbVirtualDisplays(conn, msg)
	case "/etl/mfw/refresh_win32_windows":
		h.handleRefreshWin32Windows(conn, msg)
	case "/etl/mfw/refresh_linux_sockets":
		h.handleRefreshLinuxSockets(conn, msg)
	case "/etl/mfw/refresh_harmonyos_devices":
		go h.handleRefreshHarmonyOSDevices(conn, msg)
	case "/etl/mfw/refresh_browser_pages":
		go h.handleRefreshBrowserPages(conn, msg)

	// 控制器相关路由
	case "/etl/mfw/create_adb_controller":
		go h.handleCreateAdbController(conn, msg)
	case "/etl/mfw/create_win32_controller":
		go h.handleCreateWin32Controller(conn, msg)
	case "/etl/mfw/create_playcover_controller":
		go h.handleCreatePlayCoverController(conn, msg)
	case "/etl/mfw/create_gamepad_controller":
		go h.handleCreateGamepadController(conn, msg)
	case "/etl/mfw/create_linux_controller":
		go h.handleCreateLinuxController(conn, msg)
	case "/etl/mfw/create_macos_controller":
		go h.handleCreateMacosController(conn, msg)
	case "/etl/mfw/create_custom_controller":
		go h.handleCreateCustomController(conn, msg)
	case "/etl/mfw/create_harmonyos_controller":
		go h.handleCreateHarmonyOSController(conn, msg)
	case "/etl/mfw/create_browser_controller":
		go h.handleCreateBrowserController(conn, msg)
	case "/etl/mfw/create_ipc_controller":
		go h.handleCreateIPCController(conn, msg)
	case "/etl/mfw/disconnect_controller":
		go h.handleDisconnectController(conn, msg)
	case requestScreencapPath:
		// 截图可能受设备或驱动影响而耗时，不能阻塞 WebSocket 读循环。
		go h.handleScreencap(conn, msg)
	case "/etl/mfw/controller_click":
		h.handleControllerClick(conn, msg)
	case "/etl/mfw/controller_swipe":
		h.handleControllerSwipe(conn, msg)
	case "/etl/mfw/controller_input_text":
		h.handleControllerInputText(conn, msg)
	case "/etl/mfw/controller_start_app":
		h.handleControllerStartApp(conn, msg)
	case "/etl/mfw/controller_stop_app":
		h.handleControllerStopApp(conn, msg)
	case "/etl/mfw/controller_click_key":
		h.handleControllerClickKey(conn, msg)
	case "/etl/mfw/controller_touch_gamepad":
		h.handleControllerTouchGamepad(conn, msg)

	// 新增控制器操作路由
	case "/etl/mfw/controller_scroll":
		h.handleControllerScroll(conn, msg)
	case "/etl/mfw/controller_key_down":
		h.handleControllerKeyDown(conn, msg)
	case "/etl/mfw/controller_key_up":
		h.handleControllerKeyUp(conn, msg)
	case "/etl/mfw/controller_click_v2":
		h.handleControllerClickV2(conn, msg)
	case "/etl/mfw/controller_swipe_v2":
		h.handleControllerSwipeV2(conn, msg)
	case "/etl/mfw/controller_shell":
		h.handleControllerShell(conn, msg)
	case "/etl/mfw/controller_inactive":
		h.handleControllerInactive(conn, msg)

	// 探索模式：执行单节点动作
	case "/etl/mfw/execute_action":
		h.handleExecuteAction(conn, msg)

	// 任务相关路由
	case "/etl/mfw/submit_task":
		h.handleSubmitTask(conn, msg)
	case "/etl/mfw/query_task_status":
		h.handleQueryTaskStatus(conn, msg)
	case "/etl/mfw/stop_task":
		h.handleStopTask(conn, msg)

	// 资源相关路由
	case "/etl/mfw/load_resource":
		h.handleLoadResource(conn, msg)
	case "/etl/mfw/register_custom_recognition":
		h.handleRegisterCustomRecognition(conn, msg)
	case "/etl/mfw/register_custom_action":
		h.handleRegisterCustomAction(conn, msg)

	default:
		logger.Warn("MFW", "未知的MFW路由: %s", path)
		h.sendError(conn, errors.NewInvalidRequestError("未知的MFW路由: "+path))
	}

	return nil
}

// 设备相关处理方法
func (h *MFWHandler) handleRefreshAdbDevices(conn *server.Connection, msg models.Message) {
	logger.Info("MFW", "刷新ADB设备列表")
	devices, err := h.service.DeviceManager().RefreshAdbDevices()
	if err != nil {
		logger.Error("MFW", "刷新ADB设备列表失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeDeviceNotFound, "刷新设备列表失败", err.Error())
		return
	}

	// 发送设备列表响应
	response := models.Message{
		Path: "/lte/mfw/adb_devices",
		Data: map[string]interface{}{
			"devices": devices,
		},
	}
	conn.Send(response)
}

func (h *MFWHandler) handleRefreshWin32Windows(conn *server.Connection, msg models.Message) {
	logger.Info("MFW", "刷新Win32窗体列表")
	windows, err := h.service.DeviceManager().RefreshWin32Windows()
	if err != nil {
		logger.Error("MFW", "刷新Win32窗体列表失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeDeviceNotFound, "刷新窗体列表失败", err.Error())
		return
	}

	// 发送窗体列表响应
	response := models.Message{
		Path: "/lte/mfw/win32_windows",
		Data: map[string]interface{}{
			"windows": windows,
		},
	}
	conn.Send(response)
}

func (h *MFWHandler) handleRefreshLinuxSockets(conn *server.Connection, msg models.Message) {
	logger.Info("MFW", "刷新Linux列表")
	sockets, err := h.service.DeviceManager().RefreshLinuxSockets()
	if err != nil {
		logger.Error("MFW", "刷新Linux列表失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeDeviceNotFound, "刷新Linux列表", err.Error())
		return
	}

	// 发送窗体列表响应
	response := models.Message{
		Path: "/lte/mfw/linux_sockets",
		Data: map[string]interface{}{
			"compositors": sockets,
		},
	}
	conn.Send(response)
}

// 控制器相关处理方法
func (h *MFWHandler) handleCreateAdbController(conn *server.Connection, msg models.Message) {
	release, err := h.service.AcquireControllerSetup()
	if err != nil {
		h.sendMFWError(conn, "controller_busy", err.Error(), "")
		return
	}
	defer release()

	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	adbPath, _ := dataMap["adb_path"].(string)
	address, _ := dataMap["address"].(string)
	screencapMethods, _ := dataMap["screencap_methods"].([]interface{})
	inputMethods, _ := dataMap["input_methods"].([]interface{})
	config, _ := dataMap["config"].(string)

	// 转换方法列表
	screencapMethodsStr := h.convertInterfaceSliceToStringSlice(screencapMethods)
	inputMethodsStr := h.convertInterfaceSliceToStringSlice(inputMethods)

	controllerID, err := h.service.ControllerManager().CreateAdbController(
		adbPath, address, screencapMethodsStr, inputMethodsStr, config,
	)
	if err != nil {
		logger.Error("MFW", "创建ADB控制器失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeControllerCreateFail, "控制器创建失败", err.Error())
		return
	}

	// 自动连接控制器
	if err := h.service.ControllerManager().ConnectController(controllerID); err != nil {
		logger.Error("MFW", "连接ADB控制器失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeControllerConnectFail, "控制器连接失败", err.Error())
		return
	}
	controllerInfo, _ := h.service.ControllerManager().GetController(controllerID)
	warning := ""
	if controllerInfo != nil {
		warning = controllerInfo.Warning
	}

	// 发送控制器创建响应
	response := models.Message{
		Path: "/lte/mfw/controller_created",
		Data: map[string]interface{}{
			"success":       true,
			"controller_id": controllerID,
			"type":          "adb",
			"input_methods": inputMethodsStr,
			"warning":       warning,
		},
	}
	conn.Send(response)
}

func (h *MFWHandler) handleCreateWin32Controller(conn *server.Connection, msg models.Message) {
	release, err := h.service.AcquireControllerSetup()
	if err != nil {
		h.sendMFWError(conn, "controller_busy", err.Error(), "")
		return
	}
	defer release()

	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	hwnd, _ := dataMap["hwnd"].(string)
	screencapMethod, _ := dataMap["screencap_method"].(string)
	inputMethod, _ := dataMap["input_method"].(string)
	keyboardMethod, _ := dataMap["keyboard_method"].(string)

	controllerID, err := h.service.ControllerManager().CreateWin32Controller(
		hwnd, screencapMethod, inputMethod, keyboardMethod,
	)
	if err != nil {
		logger.Error("MFW", "创建Win32控制器失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeControllerCreateFail, "控制器创建失败", err.Error())
		return
	}

	// 自动连接控制器
	if err := h.service.ControllerManager().ConnectController(controllerID); err != nil {
		logger.Error("MFW", "连接Win32控制器失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeControllerConnectFail, "控制器连接失败", err.Error())
		return
	}

	// 发送控制器创建响应
	response := models.Message{
		Path: "/lte/mfw/controller_created",
		Data: map[string]interface{}{
			"success":       true,
			"controller_id": controllerID,
			"type":          "win32",
		},
	}
	conn.Send(response)
}

func (h *MFWHandler) handleCreatePlayCoverController(conn *server.Connection, msg models.Message) {
	release, err := h.service.AcquireControllerSetup()
	if err != nil {
		h.sendMFWError(conn, "controller_busy", err.Error(), "")
		return
	}
	defer release()

	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	address, _ := dataMap["address"].(string)
	uuid, _ := dataMap["uuid"].(string)

	controllerID, err := h.service.ControllerManager().CreatePlayCoverController(
		address, uuid,
	)
	if err != nil {
		logger.Error("MFW", "创建PlayCover控制器失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeControllerCreateFail, "控制器创建失败", err.Error())
		return
	}

	// 自动连接控制器
	if err := h.service.ControllerManager().ConnectController(controllerID); err != nil {
		logger.Error("MFW", "连接PlayCover控制器失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeControllerConnectFail, "控制器连接失败", err.Error())
		return
	}

	// 发送控制器创建响应
	response := models.Message{
		Path: "/lte/mfw/controller_created",
		Data: map[string]interface{}{
			"success":       true,
			"controller_id": controllerID,
			"type":          "playcover",
		},
	}
	conn.Send(response)
}

func (h *MFWHandler) handleCreateGamepadController(conn *server.Connection, msg models.Message) {
	release, err := h.service.AcquireControllerSetup()
	if err != nil {
		h.sendMFWError(conn, "controller_busy", err.Error(), "")
		return
	}
	defer release()

	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	hwnd, _ := dataMap["hwnd"].(string)
	gamepadType, _ := dataMap["gamepad_type"].(string)
	screencapMethod, _ := dataMap["screencap_method"].(string)

	controllerID, err := h.service.ControllerManager().CreateGamepadController(
		hwnd, gamepadType, screencapMethod,
	)
	if err != nil {
		logger.Error("MFW", "创建Gamepad控制器失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeControllerCreateFail, "控制器创建失败", err.Error())
		return
	}

	// 自动连接控制器
	if err := h.service.ControllerManager().ConnectController(controllerID); err != nil {
		logger.Error("MFW", "连接Gamepad控制器失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeControllerConnectFail, "控制器连接失败", err.Error())
		return
	}

	// 发送控制器创建响应
	response := models.Message{
		Path: "/lte/mfw/controller_created",
		Data: map[string]interface{}{
			"success":       true,
			"controller_id": controllerID,
			"type":          "gamepad",
		},
	}
	conn.Send(response)
}

func (h *MFWHandler) handleCreateLinuxController(conn *server.Connection, msg models.Message) {
	release, err := h.service.AcquireControllerSetup()
	if err != nil {
		h.sendMFWError(conn, "controller_busy", err.Error(), "")
		return
	}
	defer release()

	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	raw, err := json.Marshal(dataMap)
	var options mfw.LinuxControllerOptions
	if err != nil || json.Unmarshal(raw, &options) != nil {
		h.sendError(conn, errors.NewInvalidRequestError("Linux 控制器参数格式错误"))
		return
	}
	controllerID, err := h.service.ControllerManager().CreateLinuxController(options)
	if err != nil {
		logger.Error("MFW", "创建Linux控制器失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeControllerCreateFail, "控制器创建失败", err.Error())
		return
	}

	// 自动连接控制器
	if err := h.service.ControllerManager().ConnectController(controllerID); err != nil {
		logger.Error("MFW", "连接Linux控制器失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeControllerConnectFail, "控制器连接失败", err.Error())
		return
	}

	// 发送控制器创建响应
	response := models.Message{
		Path: "/lte/mfw/controller_created",
		Data: map[string]interface{}{
			"success":       true,
			"controller_id": controllerID,
			"type":          "linux",
		},
	}
	conn.Send(response)
}

func (h *MFWHandler) handleCreateMacosController(conn *server.Connection, msg models.Message) {
	release, err := h.service.AcquireControllerSetup()
	if err != nil {
		h.sendMFWError(conn, "controller_busy", err.Error(), "")
		return
	}
	defer release()

	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	// MaaFramework macOS 控制器要求 CGWindowID，而不是进程 PID。
	windowID, _ := dataMap["window_id"].(string)
	screencapMethod, _ := dataMap["screencap_method"].(string)
	inputMethod, _ := dataMap["input_method"].(string)

	controllerID, err := h.service.ControllerManager().CreateMacosController(windowID, screencapMethod, inputMethod)
	if err != nil {
		logger.Error("MFW", "创建macOS控制器失败: %v", err)
		if mfwErr, ok := err.(*mfw.MFWError); ok {
			h.sendMFWError(conn, mfwErr.Code, mfwErr.Message, mfwErr.Detail)
		} else {
			h.sendMFWError(conn, mfw.ErrCodeControllerCreateFail, "控制器创建失败", err.Error())
		}
		return
	}

	if err := h.service.ControllerManager().ConnectController(controllerID); err != nil {
		logger.Error("MFW", "连接macOS控制器失败: %v", err)
		if mfwErr, ok := err.(*mfw.MFWError); ok {
			h.sendMFWError(conn, mfwErr.Code, mfwErr.Message, mfwErr.Detail)
		} else {
			h.sendMFWError(conn, mfw.ErrCodeControllerConnectFail, "控制器连接失败", err.Error())
		}
		return
	}

	conn.Send(models.Message{
		Path: "/lte/mfw/controller_created",
		Data: map[string]interface{}{
			"success":       true,
			"controller_id": controllerID,
			"type":          "macos",
		},
	})
}

func (h *MFWHandler) handleDisconnectController(conn *server.Connection, msg models.Message) {
	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	controllerID, _ := dataMap["controller_id"].(string)

	err := h.service.ControllerManager().DisconnectController(controllerID)
	if err != nil && !stderrors.Is(err, mfw.ErrControllerNotFound) {
		logger.Error("MFW", "断开控制器失败: %v", err)
		// 拒绝断开（例如设备被任务占用）不代表控制器已经丢失。
		conn.Send(models.Message{
			Path: "/lte/mfw/controller_status",
			Data: map[string]interface{}{
				"controller_id": controllerID,
				"error":         err.Error(),
			},
		})
		return
	}

	// 发送控制器状态更新
	response := models.Message{
		Path: "/lte/mfw/controller_status",
		Data: map[string]interface{}{
			"controller_id": controllerID,
			"connected":     false,
		},
	}
	conn.Send(response)
}

func (h *MFWHandler) handleScreencap(conn *server.Connection, msg models.Message) {
	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	controllerID, _ := dataMap["controller_id"].(string)
	requestID, _ := dataMap["request_id"].(string)
	useCache, _ := dataMap["use_cache"].(bool)
	background, _ := dataMap["background"].(bool)

	var virtualDisplayID string
	if rawVirtualID, exists := dataMap["virtual_display_id"]; exists && rawVirtualID != nil {
		strID, ok := rawVirtualID.(string)
		if !ok {
			conn.Send(models.Message{
				Path: "/lte/mfw/screencap_result",
				Data: map[string]interface{}{
					"request_id":    requestID,
					"controller_id": controllerID,
					"success":       false,
					"error":         "virtual_display_id 必须是十进制字符串",
				},
			})
			return
		}
		virtualDisplayID = strID
	}

	resolution, err := mfw.ParseOptionalScreenshotResolution(dataMap)
	if err != nil {
		conn.Send(models.Message{
			Path: "/lte/mfw/screencap_result",
			Data: map[string]interface{}{
				"request_id":    requestID,
				"controller_id": controllerID,
				"success":       false,
				"error":         err.Error(),
			},
		})
		return
	}

	req := &mfw.ScreencapRequest{
		ControllerID:     controllerID,
		UseCache:         useCache,
		Background:       background,
		Resolution:       resolution,
		VirtualDisplayID: virtualDisplayID,
	}
	if value, ok := dataMap["output_long_side"].(float64); ok && value > 0 {
		req.OutputLongSide = int32(value)
	}

	result, err := h.service.ControllerManager().Screencap(req)
	if err != nil {
		if err != mfw.ErrScreencapBusy && err != mfw.ErrScreencapSkipped {
			logger.Error("MFW", "截图失败: %v", err)
		}
		conn.Send(models.Message{
			Path: "/lte/mfw/screencap_result",
			Data: map[string]interface{}{
				"request_id":    requestID,
				"controller_id": controllerID,
				"success":       false,
				"error":         err.Error(),
			},
		})
		return
	}

	// 发送截图结果
	response := models.Message{
		Path: "/lte/mfw/screencap_result",
		Data: map[string]interface{}{
			"request_id":    requestID,
			"controller_id": controllerID,
			"success":       result.Success,
			"image":         result.ImageData,
			"width":         result.Width,
			"height":        result.Height,
			"error":         result.Error,
		},
	}
	conn.Send(response)
}

func (h *MFWHandler) handleControllerClick(conn *server.Connection, msg models.Message) {
	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	controllerID, _ := dataMap["controller_id"].(string)
	x, _ := dataMap["x"].(float64)
	y, _ := dataMap["y"].(float64)

	result, err := h.service.ControllerManager().Click(controllerID, int32(x), int32(y))
	if err != nil {
		logger.Error("MFW", "点击操作失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeOperationFailed, "点击操作失败", err.Error())
		return
	}

	h.sendControllerOperationResult(conn, result)
}

func (h *MFWHandler) handleControllerSwipe(conn *server.Connection, msg models.Message) {
	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	controllerID, _ := dataMap["controller_id"].(string)
	x1, _ := dataMap["x1"].(float64)
	y1, _ := dataMap["y1"].(float64)
	x2, _ := dataMap["x2"].(float64)
	y2, _ := dataMap["y2"].(float64)
	duration, _ := dataMap["duration"].(float64)

	result, err := h.service.ControllerManager().Swipe(controllerID, int32(x1), int32(y1), int32(x2), int32(y2), int32(duration))
	if err != nil {
		logger.Error("MFW", "滑动操作失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeOperationFailed, "滑动操作失败", err.Error())
		return
	}

	h.sendControllerOperationResult(conn, result)
}

func (h *MFWHandler) handleControllerInputText(conn *server.Connection, msg models.Message) {
	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	controllerID, _ := dataMap["controller_id"].(string)
	text, _ := dataMap["text"].(string)

	result, err := h.service.ControllerManager().InputText(controllerID, text)
	if err != nil {
		logger.Error("MFW", "输入文本失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeOperationFailed, "输入文本失败", err.Error())
		return
	}

	h.sendControllerOperationResult(conn, result)
}

func (h *MFWHandler) handleControllerStartApp(conn *server.Connection, msg models.Message) {
	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	controllerID, _ := dataMap["controller_id"].(string)
	packageName, _ := dataMap["package"].(string)

	result, err := h.service.ControllerManager().StartApp(controllerID, packageName)
	if err != nil {
		logger.Error("MFW", "启动应用失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeOperationFailed, "启动应用失败", err.Error())
		return
	}

	h.sendControllerOperationResult(conn, result)
}

func (h *MFWHandler) handleControllerStopApp(conn *server.Connection, msg models.Message) {
	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	controllerID, _ := dataMap["controller_id"].(string)
	packageName, _ := dataMap["package"].(string)

	result, err := h.service.ControllerManager().StopApp(controllerID, packageName)
	if err != nil {
		logger.Error("MFW", "停止应用失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeOperationFailed, "停止应用失败", err.Error())
		return
	}

	h.sendControllerOperationResult(conn, result)
}

func (h *MFWHandler) handleControllerClickKey(conn *server.Connection, msg models.Message) {
	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	controllerID, _ := dataMap["controller_id"].(string)
	keycode, _ := dataMap["keycode"].(float64)

	result, err := h.service.ControllerManager().ClickGamepadKey(controllerID, int32(keycode))
	if err != nil {
		logger.Error("MFW", "点击按键失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeOperationFailed, "点击按键失败", err.Error())
		return
	}

	h.sendControllerOperationResult(conn, result)
}

func (h *MFWHandler) handleControllerTouchGamepad(conn *server.Connection, msg models.Message) {
	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	controllerID, _ := dataMap["controller_id"].(string)
	contact, _ := dataMap["contact"].(float64)
	x, _ := dataMap["x"].(float64)
	y, _ := dataMap["y"].(float64)
	pressure, _ := dataMap["pressure"].(float64)
	action, _ := dataMap["action"].(string)

	result, err := h.service.ControllerManager().TouchGamepadControl(
		controllerID, int32(contact), int32(x), int32(y), int32(pressure), action,
	)
	if err != nil {
		logger.Error("MFW", "手柄触摸操作失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeOperationFailed, "手柄触摸操作失败", err.Error())
		return
	}

	h.sendControllerOperationResult(conn, result)
}

func (h *MFWHandler) handleControllerScroll(conn *server.Connection, msg models.Message) {
	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	controllerID, _ := dataMap["controller_id"].(string)
	dx, _ := dataMap["dx"].(float64)
	dy, _ := dataMap["dy"].(float64)

	result, err := h.service.ControllerManager().Scroll(controllerID, int32(dx), int32(dy))
	if err != nil {
		logger.Error("MFW", "滚动操作失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeOperationFailed, "滚动操作失败", err.Error())
		return
	}

	h.sendControllerOperationResult(conn, result)
}

func (h *MFWHandler) handleControllerKeyDown(conn *server.Connection, msg models.Message) {
	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	controllerID, _ := dataMap["controller_id"].(string)
	keycode, _ := dataMap["keycode"].(float64)

	result, err := h.service.ControllerManager().KeyDown(controllerID, int32(keycode))
	if err != nil {
		logger.Error("MFW", "按键按下失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeOperationFailed, "按键按下失败", err.Error())
		return
	}

	h.sendControllerOperationResult(conn, result)
}

func (h *MFWHandler) handleControllerKeyUp(conn *server.Connection, msg models.Message) {
	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	controllerID, _ := dataMap["controller_id"].(string)
	keycode, _ := dataMap["keycode"].(float64)

	result, err := h.service.ControllerManager().KeyUp(controllerID, int32(keycode))
	if err != nil {
		logger.Error("MFW", "按键释放失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeOperationFailed, "按键释放失败", err.Error())
		return
	}

	h.sendControllerOperationResult(conn, result)
}

func (h *MFWHandler) handleControllerClickV2(conn *server.Connection, msg models.Message) {
	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	controllerID, _ := dataMap["controller_id"].(string)
	x, _ := dataMap["x"].(float64)
	y, _ := dataMap["y"].(float64)
	contact, _ := dataMap["contact"].(float64)
	pressure, _ := dataMap["pressure"].(float64)

	result, err := h.service.ControllerManager().ClickV2(controllerID, int32(x), int32(y), int32(contact), int32(pressure))
	if err != nil {
		logger.Error("MFW", "点击V2操作失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeOperationFailed, "点击V2操作失败", err.Error())
		return
	}

	h.sendControllerOperationResult(conn, result)
}

func (h *MFWHandler) handleControllerSwipeV2(conn *server.Connection, msg models.Message) {
	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	controllerID, _ := dataMap["controller_id"].(string)
	x1, _ := dataMap["x1"].(float64)
	y1, _ := dataMap["y1"].(float64)
	x2, _ := dataMap["x2"].(float64)
	y2, _ := dataMap["y2"].(float64)
	duration, _ := dataMap["duration"].(float64)
	contact, _ := dataMap["contact"].(float64)
	pressure, _ := dataMap["pressure"].(float64)

	result, err := h.service.ControllerManager().SwipeV2(controllerID, int32(x1), int32(y1), int32(x2), int32(y2), int32(duration), int32(contact), int32(pressure))
	if err != nil {
		logger.Error("MFW", "滑动V2操作失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeOperationFailed, "滑动V2操作失败", err.Error())
		return
	}

	h.sendControllerOperationResult(conn, result)
}

func (h *MFWHandler) handleControllerShell(conn *server.Connection, msg models.Message) {
	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	controllerID, _ := dataMap["controller_id"].(string)
	command, _ := dataMap["command"].(string)
	timeout, _ := dataMap["timeout"].(float64)

	result, err := h.service.ControllerManager().Shell(controllerID, command, int32(timeout))
	if err != nil {
		logger.Error("MFW", "Shell命令执行失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeOperationFailed, "Shell命令执行失败", err.Error())
		return
	}

	h.sendControllerOperationResult(conn, result)
}

func (h *MFWHandler) handleControllerInactive(conn *server.Connection, msg models.Message) {
	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	controllerID, _ := dataMap["controller_id"].(string)

	result, err := h.service.ControllerManager().Inactive(controllerID)
	if err != nil {
		logger.Error("MFW", "恢复控制器状态失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeOperationFailed, "恢复控制器状态失败", err.Error())
		return
	}

	h.sendControllerOperationResult(conn, result)
}

// handleExecuteAction 执行单节点动作（探索模式）
// 通过创建临时 Resource 和 Tasker 执行单个 Pipeline 节点
func (h *MFWHandler) handleExecuteAction(conn *server.Connection, msg models.Message) {
	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	controllerID, _ := dataMap["controller_id"].(string)
	resourcePath, _ := dataMap["resource_path"].(string)
	entryNode, _ := dataMap["entry"].(string)
	pipelineOverride, _ := dataMap["pipeline_override"].(map[string]interface{})

	logger.Debug("MFW", "探索模式执行动作请求: controller=%s, resource=%s, entry=%s",
		controllerID, resourcePath, entryNode)

	// 参数验证
	if controllerID == "" {
		h.sendMFWError(conn, mfw.ErrCodeInvalidParameter, "缺少必需参数", "controller_id 不能为空")
		return
	}
	if resourcePath == "" {
		h.sendMFWError(conn, mfw.ErrCodeInvalidParameter, "缺少必需参数", "resource_path 不能为空")
		return
	}
	if entryNode == "" {
		h.sendMFWError(conn, mfw.ErrCodeInvalidParameter, "缺少必需参数", "entry 不能为空")
		return
	}

	// 获取控制器
	controllerInfo, err := h.service.ControllerManager().GetController(controllerID)
	if err != nil {
		h.sendMFWError(conn, mfw.ErrCodeControllerNotFound, "控制器不存在", err.Error())
		return
	}

	controller, ok := controllerInfo.Controller.(*maa.Controller)
	if !ok || controller == nil {
		h.sendMFWError(conn, mfw.ErrCodeControllerNotFound, "控制器实例不可用", controllerID)
		return
	}

	// 创建临时适配器
	adapter := mfw.NewMaaFWAdapter()
	defer adapter.Destroy()

	// 设置控制器
	adapter.SetController(controller, controllerInfo.Type, controllerInfo.UUID)

	// 加载资源
	if err := adapter.LoadResources([]string{resourcePath}); err != nil {
		logger.Error("MFW", "加载资源失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeResourceLoadFailed, "加载资源失败", err.Error())
		return
	}

	// 初始化 Tasker
	if err := adapter.InitTasker(); err != nil {
		logger.Error("MFW", "初始化 Tasker 失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeTaskSubmitFailed, "初始化 Tasker 失败", err.Error())
		return
	}

	// 如果有 pipeline_override，跳过节点验证（允许执行临时节点）
	// 否则验证入口节点是否存在
	if pipelineOverride == nil {
		if _, exists := adapter.GetNodeJSON(entryNode); !exists {
			h.sendMFWError(conn, mfw.ErrCodeInvalidParameter, "入口节点不存在",
				fmt.Sprintf("节点 '%s' 在资源中不存在", entryNode))
			return
		}
	}

	// 提交任务
	var taskJob *maa.TaskJob
	if pipelineOverride != nil {
		logger.Debug("MFW", "使用 pipeline_override 执行节点")
		taskJob, err = adapter.PostTask(entryNode, pipelineOverride)
	} else {
		taskJob, err = adapter.PostTask(entryNode)
	}

	if err != nil || taskJob == nil {
		logger.Error("MFW", "提交任务失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeTaskSubmitFailed, "提交任务失败", err.Error())
		return
	}

	// 等待任务完成
	taskJob.Wait()

	// 发送成功响应
	response := models.Message{
		Path: "/lte/mfw/execute_action_result",
		Data: map[string]interface{}{
			"success": true,
			"message": "节点执行完成",
		},
	}
	conn.Send(response)
}

// 任务相关处理方法
func (h *MFWHandler) handleSubmitTask(conn *server.Connection, msg models.Message) {
	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	controllerID, _ := dataMap["controller_id"].(string)
	resourceID, _ := dataMap["resource_id"].(string)
	entry, _ := dataMap["entry"].(string)
	pipelineOverride, _ := dataMap["pipeline_override"].(map[string]interface{})

	taskID, err := h.service.TaskManager().SubmitTask(controllerID, resourceID, entry, pipelineOverride)
	if err != nil {
		logger.Error("MFW", "提交任务失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeTaskSubmitFailed, "任务提交失败", err.Error())
		return
	}

	// 发送任务提交响应
	response := models.Message{
		Path: "/lte/mfw/task_submitted",
		Data: map[string]interface{}{
			"task_id":       taskID,
			"controller_id": controllerID,
			"resource_id":   resourceID,
			"entry":         entry,
		},
	}
	conn.Send(response)
}

func (h *MFWHandler) handleQueryTaskStatus(conn *server.Connection, msg models.Message) {
	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	taskIDFloat, _ := dataMap["task_id"].(float64)
	taskID := int64(taskIDFloat)

	status, err := h.service.TaskManager().GetTaskStatus(taskID)
	if err != nil {
		logger.Error("MFW", "查询任务状态失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeTaskSubmitFailed, "任务不存在", err.Error())
		return
	}

	// 发送任务状态响应
	response := models.Message{
		Path: "/lte/mfw/task_status",
		Data: map[string]interface{}{
			"task_id": taskID,
			"status":  status,
		},
	}
	conn.Send(response)
}

func (h *MFWHandler) handleStopTask(conn *server.Connection, msg models.Message) {
	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	taskIDFloat, _ := dataMap["task_id"].(float64)
	taskID := int64(taskIDFloat)

	err := h.service.TaskManager().StopTask(taskID)
	if err != nil {
		logger.Error("MFW", "停止任务失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeTaskSubmitFailed, "任务不存在", err.Error())
		return
	}

	// 发送任务状态响应
	response := models.Message{
		Path: "/lte/mfw/task_status",
		Data: map[string]interface{}{
			"task_id": taskID,
			"status":  "stopped",
		},
	}
	conn.Send(response)
}

// 资源相关处理方法
func (h *MFWHandler) handleLoadResource(conn *server.Connection, msg models.Message) {
	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendError(conn, errors.NewInvalidRequestError("请求数据格式错误"))
		return
	}

	resourcePath, _ := dataMap["resource_path"].(string)

	resourceID, resourceHash, resolution, err := h.service.ResourceManager().LoadResource(resourcePath)
	if err != nil {
		logger.Error("MFW", "加载资源失败: %v", err)
		h.sendMFWError(conn, mfw.ErrCodeResourceLoadFailed, "资源加载失败", err.Error())
		return
	}

	// 发送资源加载响应
	response := models.Message{
		Path: "/lte/mfw/resource_loaded",
		Data: map[string]interface{}{
			"resource_id":            resourceID,
			"resource_hash":          resourceHash,
			"resource_path":          resolution.ResolvedPath,
			"input_resource_path":    resourcePath,
			"resource_resolution":    resolution.DiagnosticData(),
			"resolved_resource_path": resolution.ResolvedPath,
		},
	}
	conn.Send(response)
}

func (h *MFWHandler) handleRegisterCustomRecognition(conn *server.Connection, msg models.Message) {
	// TODO: 自定义识别注册功能暂未实现
	logger.Warn("MFW", "自定义识别注册功能暂未实现")
	h.sendMFWError(conn, mfw.ErrCodeResourceLoadFailed, "功能未实现", "自定义识别注册功能暂未实现")
}

func (h *MFWHandler) handleRegisterCustomAction(conn *server.Connection, msg models.Message) {
	// TODO: 自定义动作注册功能暂未实现
	logger.Warn("MFW", "自定义动作注册功能暂未实现")
	h.sendMFWError(conn, mfw.ErrCodeResourceLoadFailed, "功能未实现", "自定义动作注册功能暂未实现")
}

// 辅助方法
func (h *MFWHandler) convertInterfaceSliceToStringSlice(input []interface{}) []string {
	if input == nil {
		return []string{}
	}
	result := make([]string, 0, len(input))
	for _, v := range input {
		if str, ok := v.(string); ok {
			result = append(result, str)
		}
	}
	return result
}

func (h *MFWHandler) sendError(conn *server.Connection, err *errors.LBError) {
	errorMsg := models.Message{
		Path: "/error",
		Data: err.ToErrorData(),
	}
	conn.Send(errorMsg)
}

func (h *MFWHandler) sendMFWError(conn *server.Connection, code, message string, detail interface{}) {
	errorMsg := models.Message{
		Path: "/error",
		Data: map[string]interface{}{
			"code":    code,
			"message": message,
			"detail":  detail,
		},
	}
	conn.Send(errorMsg)
}

func (h *MFWHandler) sendControllerOperationResult(conn *server.Connection, result *mfw.ControllerOperationResult) {
	response := models.Message{
		Path: "/lte/mfw/controller_operation_result",
		Data: map[string]interface{}{
			"controller_id": result.ControllerID,
			"operation":     result.Operation,
			"success":       result.Success,
			"status":        result.Status,
		},
	}
	conn.Send(response)
}
