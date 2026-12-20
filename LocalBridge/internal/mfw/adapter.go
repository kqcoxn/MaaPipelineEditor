package mfw

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"image"
	"image/png"
	"os"
	"runtime"
	"sync"
	"time"

	maa "github.com/MaaXYZ/maa-framework-go/v4"
	"github.com/MaaXYZ/maa-framework-go/v4/controller/adb"
	"github.com/MaaXYZ/maa-framework-go/v4/controller/win32"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/adbprocess"
	mpeconfig "github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/config"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/logger"
)

// ============================================================================
// MaaFW Adapter - 统一封装层
// ============================================================================

// MaaFWAdapter MaaFramework 统一适配器
// 封装 Controller、Resource、Tasker、Agent 的管理
type MaaFWAdapter struct {
	controller    *maa.Controller
	resource      *maa.Resource
	tasker        *maa.Tasker
	agentClient   *maa.AgentClient
	screenshotter *Screenshotter

	// 状态
	controllerConnected bool
	resourceLoaded      bool
	agentConnected      bool
	initialized         bool

	// 所有权标记
	ownsController bool // 是否拥有控制器（true=自己创建的，false=借用的共享控制器）
	releaseADB     func()
	ownsResource   bool // 是否拥有资源（true=自己创建的，false=借用的共享资源）

	// 元信息
	controllerType string // ADB/Win32/Linux
	deviceInfo     string // 设备名称/窗口名称

	// 事件回调
	contextSinkID int64
	taskerSinkID  int64

	mu sync.RWMutex
}

// NewMaaFWAdapter 创建新的 MaaFW 适配器
func NewMaaFWAdapter() *MaaFWAdapter {
	return &MaaFWAdapter{
		screenshotter: NewScreenshotter(),
	}
}

// ============================================================================
// Controller 管理
// ============================================================================

// ConnectADB 连接 ADB 控制器
// screencapMethods/inputMethods 为方法名数组, config 为配置 JSON，使用自带 MaaAgentBinary
func (a *MaaFWAdapter) ConnectADB(adbPath, address string, screencapMethods, inputMethods []string, config string) error {
	a.mu.Lock()
	defer a.mu.Unlock()

	logger.Debug("MaaFW", "连接 ADB 控制器: %s, %s", adbPath, address)

	// 解析截图方法
	var scMethod adb.ScreencapMethod
	for _, m := range screencapMethods {
		parsed, _ := adb.ParseScreencapMethod(m)
		scMethod |= parsed
	}

	// 解析输入方法
	var inMethod adb.InputMethod
	for _, m := range inputMethods {
		parsed, _ := adb.ParseInputMethod(m)
		inMethod |= parsed
	}

	// 创建 ADB 控制器
	agentPath := (&mpeconfig.Config{}).ResolvedMaaFWAgentDir()
	releaseADB := adbprocess.Acquire(adbPath)
	ctrl, err := maa.NewAdbController(adbPath, address, scMethod, inMethod, config, agentPath)
	if err != nil {
		releaseADB()
		return fmt.Errorf("创建 ADB 控制器失败: %w", err)
	}
	retained := false
	defer func() {
		if !retained {
			// 失败连接也必须等原生对象释放后才能回收它使用的 ADB。
			go destroyController(&ControllerInfo{Controller: ctrl, releaseADB: releaseADB})
		}
	}()

	// 连接
	connectJob, postErr := ctrl.PostConnect()
	if postErr != nil {
		return fmt.Errorf("发起连接失败: %w", postErr)
	}

	connectJob.Wait()
	if !connectJob.Success() {
		return fmt.Errorf("连接失败: %v", connectJob.Status())
	}

	// 清理旧控制器
	if err := a.destroyOwnedController(); err != nil {
		return err
	}

	retained = true
	a.releaseADB = releaseADB
	a.controller = ctrl
	a.controllerConnected = true
	a.ownsController = true
	a.controllerType = "ADB"
	a.deviceInfo = address
	a.screenshotter.SetController(ctrl)

	logger.Info("MaaFW", "ADB 控制器已连接")
	return nil
}

// ConnectWin32 连接 Win32 控制器
// screencapMethod/inputMethod 为方法名字符串
func (a *MaaFWAdapter) ConnectWin32(hwnd uintptr, screencapMethod, inputMethod string) error {
	a.mu.Lock()
	defer a.mu.Unlock()

	logger.Debug("MaaFW", "连接 Win32 控制器: HWND=%x", hwnd)

	// 解析截图方法
	scMethod, _ := win32.ParseScreencapMethod(screencapMethod)

	// 解析输入方法
	mouseMethod, _ := win32.ParseInputMethod(inputMethod)

	// 创建 Win32 控制器
	ctrl, err := maa.NewWin32Controller(nativeWindowHandle(hwnd), scMethod, mouseMethod, mouseMethod)
	if err != nil {
		return fmt.Errorf("创建 Win32 控制器失败: %w", err)
	}

	// 连接
	connectJob, postErr := ctrl.PostConnect()
	if postErr != nil {
		DestroyController(ctrl)
		return fmt.Errorf("发起连接失败: %w", postErr)
	}

	connectJob.Wait()
	if !connectJob.Success() {
		DestroyController(ctrl)
		return fmt.Errorf("连接失败: %v", connectJob.Status())
	}

	// 清理旧控制器
	if err := a.destroyOwnedController(); err != nil {
		_ = DestroyController(ctrl)
		return err
	}

	a.controller = ctrl
	a.controllerConnected = true
	a.ownsController = true
	a.controllerType = "Win32"
	a.deviceInfo = fmt.Sprintf("HWND:%x", hwnd)
	a.screenshotter.SetController(ctrl)

	logger.Info("MaaFW", "Win32 控制器已连接")
	return nil
}

// SetController 直接设置已连接的控制器，由调用者负责管理控制器生命周期
func (a *MaaFWAdapter) SetController(ctrl *maa.Controller, ctrlType, deviceInfo string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	// 同一实例重复设置时保留原所有权及 ADB 引用。
	ownsController := a.controller == ctrl && a.ownsController

	// 如果之前有自己创建的控制器，需要销毁
	if a.controller != nil && a.controller != ctrl && a.ownsController {
		if err := a.destroyOwnedController(); err != nil {
			logger.Warn("MaaFW", "替换控制器失败: %v", err)
			return
		}
	}

	a.controller = ctrl
	a.controllerConnected = ctrl != nil && ctrl.Connected()
	a.ownsController = ownsController
	a.controllerType = ctrlType
	a.deviceInfo = deviceInfo
	a.screenshotter.SetController(ctrl)
}

func (a *MaaFWAdapter) GetController() *maa.Controller {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.controller
}

// IsControllerConnected 检查控制器是否已连接
func (a *MaaFWAdapter) IsControllerConnected() bool {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.controllerConnected && a.controller != nil
}

// ============================================================================
// Resource 管理
// ============================================================================

// LoadResource 加载资源
func (a *MaaFWAdapter) LoadResource(path string) error {
	return a.LoadResources([]string{path})
}

// LoadResources 加载多个资源路径
type ResourceLoadProgressFunc func(index int, total int, resolution ResourceBundleResolution, status string, err error)

func (a *MaaFWAdapter) LoadResourcesWithProgress(paths []string, progress ResourceLoadProgressFunc) error {
	a.mu.Lock()
	defer a.mu.Unlock()

	if len(paths) == 0 {
		return fmt.Errorf("资源路径不能为空")
	}
	resolutions, err := ResolveResourceBundlePaths(paths)
	if err != nil {
		return err
	}
	return a.loadResolvedResourcesLocked(resolutions, progress)
}

func (a *MaaFWAdapter) loadResolvedResourcesLocked(resolutions []ResourceBundleResolution, progress ResourceLoadProgressFunc) error {
	if len(resolutions) == 0 {
		return fmt.Errorf("资源路径不能为空")
	}

	paths := make([]string, 0, len(resolutions))
	for _, resolution := range resolutions {
		paths = append(paths, resolution.InputPath)
	}
	logger.Debug("MaaFW", "加载资源: %v", paths)

	res, err := maa.NewResource()
	if err != nil {
		return fmt.Errorf("创建资源失败: %w", err)
	}

	for i, resolution := range resolutions {
		if progress != nil {
			progress(i, len(resolutions), resolution, "starting", nil)
		}
		logger.Debug("MaaFW", "加载资源包 [%d/%d]: %s (%s)", i+1, len(resolutions), resolution.DisplayLabel(), resolution.Strategy.Description())
		if err := loadResolvedResourceBundle(res, resolution); err != nil {
			res.Destroy()
			if progress != nil {
				progress(i, len(resolutions), resolution, "failed", err)
			}
			return err
		}
		if progress != nil {
			progress(i, len(resolutions), resolution, "succeeded", nil)
		}
	}

	if a.resource != nil {
		a.resource.Destroy()
	}

	a.resource = res
	a.ownsResource = true
	a.resourceLoaded = true

	logger.Debug("MaaFW", "资源已加载(共 %d 个路径)", len(resolutions))
	return nil
}

func (a *MaaFWAdapter) LoadResources(paths []string) error {
	return a.LoadResourcesWithProgress(paths, nil)
}

func (a *MaaFWAdapter) LoadResolvedResources(resolutions []ResourceBundleResolution) error {
	return a.LoadResolvedResourcesWithProgress(resolutions, nil)
}

func (a *MaaFWAdapter) LoadResolvedResourcesWithProgress(resolutions []ResourceBundleResolution, progress ResourceLoadProgressFunc) error {
	a.mu.Lock()
	defer a.mu.Unlock()

	return a.loadResolvedResourcesLocked(resolutions, progress)
}

// ReloadResolvedResources 在保留既有 Resource 实例（含已注册的 Custom Handler）的前提下清空并重新加载资源。
func (a *MaaFWAdapter) ReloadResolvedResources(resolutions []ResourceBundleResolution) error {
	a.mu.Lock()
	defer a.mu.Unlock()

	if len(resolutions) == 0 {
		return fmt.Errorf("资源路径不能为空")
	}
	if a.resource == nil {
		return a.loadResolvedResourcesLocked(resolutions, nil)
	}
	if err := a.resource.Clear(); err != nil {
		return fmt.Errorf("清空资源失败: %w", err)
	}
	a.resourceLoaded = false
	for i, resolution := range resolutions {
		logger.Debug("MaaFW", "重载资源包 [%d/%d]: %s (%s)", i+1, len(resolutions), resolution.DisplayLabel(), resolution.Strategy.Description())
		if err := loadResolvedResourceBundle(a.resource, resolution); err != nil {
			return err
		}
	}
	a.resourceLoaded = true
	return nil
}

// CheckResourceBundles 按 MaaFramework 实际加载路径预检资源包，并在检查后立即释放资源。
func CheckResourceBundles(paths []string) (string, error) {
	hash, _, err := CheckResourceBundlesDetailed(paths)
	return hash, err
}

func prepareResourceLoadPath(path string) (string, func(), error) {
	if runtime.GOOS != "windows" || !ContainsNonASCII(path) {
		return path, nil, nil
	}

	shortPath, err := GetShortPathName(path)
	if err == nil && shortPath != path && !ContainsNonASCII(shortPath) {
		return shortPath, nil, nil
	}

	originalDir, err := os.Getwd()
	if err != nil {
		return path, nil, nil
	}
	if err := os.Chdir(path); err != nil {
		return path, nil, nil
	}
	return ".", func() {
		if err := os.Chdir(originalDir); err != nil {
			logger.Warn("MaaFW", "恢复工作目录失败: %v", err)
		}
	}, nil
}

// SetResource 直接设置已加载的资源
func (a *MaaFWAdapter) SetResource(res *maa.Resource) {
	a.mu.Lock()
	defer a.mu.Unlock()

	if a.resource != nil && a.resource != res {
		a.resource.Destroy()
	}

	a.resource = res
	a.resourceLoaded = res != nil
}

// GetResource 获取资源
func (a *MaaFWAdapter) GetResource() *maa.Resource {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.resource
}

// SetBorrowedResource 设置借用的外部 Resource（不拥有所有权，Destroy 时不释放）
func (a *MaaFWAdapter) SetBorrowedResource(res *maa.Resource) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.resource != nil && a.ownsResource {
		a.resource.Destroy()
	}
	a.resource = res
	a.ownsResource = false
	a.resourceLoaded = res != nil
}

// IsResourceLoaded 检查资源是否已加载
func (a *MaaFWAdapter) IsResourceLoaded() bool {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.resourceLoaded && a.resource != nil
}

// GetNodeJSON 获取节点 JSON 数据
func (a *MaaFWAdapter) GetNodeJSON(nodeName string) (string, bool) {
	a.mu.RLock()
	defer a.mu.RUnlock()

	if a.resource == nil {
		return "", false
	}
	jsonStr, err := a.resource.GetNodeJSON(nodeName)
	if err != nil {
		return "", false
	}
	return jsonStr, true
}

// ============================================================================
// Tasker 管理
// ============================================================================

// InitTasker 初始化 Tasker
// 必须在 Controller 和 Resource 都准备好之后调用
func (a *MaaFWAdapter) GetNode(nodeName string) (*maa.Node, bool) {
	a.mu.RLock()
	defer a.mu.RUnlock()

	if a.resource == nil {
		return nil, false
	}
	node, err := a.resource.GetNode(nodeName)
	if err != nil || node == nil {
		return nil, false
	}
	return node, true
}

func (a *MaaFWAdapter) OverridePipeline(override interface{}) error {
	a.mu.RLock()
	resource := a.resource
	a.mu.RUnlock()

	if resource == nil {
		return fmt.Errorf("资源未加载")
	}
	return resource.OverridePipeline(override)
}

func (a *MaaFWAdapter) InitTasker() error {
	a.mu.Lock()
	defer a.mu.Unlock()

	if a.controller == nil || !a.controllerConnected {
		return fmt.Errorf("控制器未连接")
	}
	if a.resource == nil || !a.resourceLoaded {
		return fmt.Errorf("资源未加载")
	}

	// DirectHit 流程不会主动截图，但坐标动作仍依赖控制器缓存图像的边界。
	// 每次准备执行环境时取得当前分辨率的一帧，避免依赖用户先打开截图预览。
	if _, err := a.screenshotter.Capture(); err != nil {
		return fmt.Errorf("初始化任务截图失败: %w", err)
	}

	// 创建 Tasker
	logger.Debug("MaaFW", "创建 Tasker...")
	tasker, err := maa.NewTasker()
	if err != nil {
		return fmt.Errorf("创建 Tasker 失败: %w", err)
	}
	logger.Debug("MaaFW", "Tasker 创建成功,指针: %p", tasker)

	// 绑定资源
	if err := tasker.BindResource(a.resource); err != nil {
		tasker.Destroy()
		return fmt.Errorf("绑定资源失败: %w", err)
	}

	// 绑定控制器
	if err := tasker.BindController(a.controller); err != nil {
		tasker.Destroy()
		return fmt.Errorf("绑定控制器失败: %w", err)
	}

	// 检查初始化状态
	if !tasker.Initialized() {
		tasker.Destroy()
		return fmt.Errorf("Tasker 初始化失败")
	}

	// 清理旧 Tasker
	if a.tasker != nil {
		if err := a.tasker.Destroy(); err != nil {
			_ = tasker.Destroy()
			return fmt.Errorf("释放旧 Tasker 失败: %w", err)
		}
	}

	a.tasker = tasker
	a.initialized = true

	logger.Debug("MaaFW", "Tasker 已初始化")
	return nil
}

// DestroyTasker releases a finished tasker before its external Agent clients.
func (a *MaaFWAdapter) DestroyTasker() {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.tasker != nil {
		if err := a.tasker.Destroy(); err != nil {
			logger.Warn("MaaFW", "释放 Tasker 失败: %v", err)
			return
		}
		a.tasker = nil
	}
	a.initialized = false
}

// GetTasker 获取 Tasker
func (a *MaaFWAdapter) GetTasker() *maa.Tasker {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.tasker
}

// IsInitialized 检查是否已初始化
func (a *MaaFWAdapter) IsInitialized() bool {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.initialized && a.tasker != nil && a.tasker.Initialized()
}

// RunTask 运行任务（同步等待完成）
func (a *MaaFWAdapter) RunTask(entry string, override ...interface{}) (*maa.TaskJob, error) {
	logger.Info("MaaFW", "运行任务: %s", entry)

	taskJob, err := a.PostTask(entry, override...)
	if err != nil {
		return nil, err
	}

	// 同步等待任务完成
	taskJob.Wait()

	logger.Info("MaaFW", "任务完成: %s", entry)
	return taskJob, nil
}

// PostTask 提交任务
func (a *MaaFWAdapter) PostTask(entry string, override ...interface{}) (*maa.TaskJob, error) {
	a.mu.RLock()
	tasker := a.tasker
	a.mu.RUnlock()

	if tasker == nil {
		return nil, fmt.Errorf("Tasker 未初始化")
	}

	return postTaskWithMaaFWDiagnostics(entry, func() (*maa.TaskJob, error) {
		if len(override) > 0 {
			return tasker.PostTask(entry, override[0])
		}
		return tasker.PostTask(entry)
	})
}

// StopTask 停止当前任务
func (a *MaaFWAdapter) PostRecognition(recType maa.RecognitionType, recParam maa.RecognitionParam, img image.Image) (*maa.TaskJob, error) {
	a.mu.RLock()
	tasker := a.tasker
	a.mu.RUnlock()

	if tasker == nil {
		return nil, fmt.Errorf("Tasker 未初始化")
	}
	if img == nil {
		return nil, fmt.Errorf("识别输入图像为空")
	}
	taskJob, postErr := tasker.PostRecognition(recType, recParam, img)
	if postErr != nil {
		return nil, fmt.Errorf("提交识别任务失败: %w", postErr)
	}
	return taskJob, nil
}

func (a *MaaFWAdapter) PostAction(actionType maa.ActionType, actionParam maa.ActionParam, box maa.Rect, recoDetail *maa.RecognitionDetail) (*maa.TaskJob, error) {
	a.mu.RLock()
	tasker := a.tasker
	a.mu.RUnlock()

	if tasker == nil {
		return nil, fmt.Errorf("Tasker 未初始化")
	}
	taskJob, postErr := tasker.PostAction(actionType, actionParam, box, recoDetail)
	if postErr != nil {
		return nil, fmt.Errorf("提交动作任务失败: %w", postErr)
	}
	return taskJob, nil
}

func (a *MaaFWAdapter) StopTask() error {
	return a.PostStop()
}

// PostStop 发送停止信号
func (a *MaaFWAdapter) PostStop() error {
	stopJob, err := a.RequestStop()
	if err != nil || stopJob == nil {
		return err
	}
	stopJob.Wait()
	if err := stopJob.Error(); err != nil {
		return err
	}
	if !stopJob.Success() {
		return fmt.Errorf("停止任务失败: %s", stopJob.Status())
	}
	return nil
}

// RequestStop submits cancellation without waiting for an uninterruptible
// native action. Keep the runtime alive until the stop job finishes and the
// tasker is idle; PostStop can unblock the original job before callbacks return.
func (a *MaaFWAdapter) RequestStop() (*maa.TaskJob, error) {
	a.mu.RLock()
	defer a.mu.RUnlock()

	if a.tasker == nil {
		return nil, nil
	}

	stopJob, postErr := a.tasker.PostStop()
	if postErr != nil {
		return nil, fmt.Errorf("发送停止信号失败: %w", postErr)
	}
	if err := stopJob.Error(); err != nil {
		return nil, err
	}
	if status := stopJob.Status(); status.Invalid() || status.Failure() {
		return nil, fmt.Errorf("发送停止信号失败: %s", status)
	}
	return stopJob, nil
}

// ============================================================================
// Agent 管理
// ============================================================================

// ConnectAgent 连接 Agent
func (a *MaaFWAdapter) ConnectAgent(identifier string) error {
	a.mu.Lock()
	defer a.mu.Unlock()

	logger.Debug("MaaFW", "开始连接 Agent: identifier=%s, Tasker指针=%p, 资源指针=%p", identifier, a.tasker, a.resource)

	// 检查是否已连接且状态正常
	if a.agentClient != nil && a.agentConnected && a.agentClient.Connected() && a.agentClient.Alive() {
		logger.Debug("MaaFW", "Agent 已连接且状态正常，跳过重连")
		return nil
	}

	// 清理旧的异常连接
	if a.agentClient != nil {
		logger.Debug("MaaFW", "清理异常的 Agent 连接")
		a.agentClient.Disconnect()
		a.agentClient.Destroy()
		a.agentClient = nil
		a.agentConnected = false
	}

	// 创建 AgentClient
	client, err := maa.NewAgentClient(maa.WithIdentifier(identifier))
	if err != nil {
		return fmt.Errorf("创建 AgentClient 失败: %w", err)
	}
	a.agentClient = client

	// 绑定资源
	if a.resource == nil {
		client.Destroy()
		a.agentClient = nil
		return fmt.Errorf("资源未加载")
	}
	if err := client.BindResource(a.resource); err != nil {
		client.Destroy()
		a.agentClient = nil
		return fmt.Errorf("绑定资源到 Agent 失败: %w", err)
	}

	// 注册 Tasker 事件回传
	if a.tasker != nil {
		logger.Debug("MaaFW", "正在注册 Tasker Sink 到 Agent")
		if err := client.RegisterTaskerSink(*a.tasker); err != nil {
			logger.Warn("MaaFW", "注册 Tasker Sink 失败: %v", err)
		} else {
			logger.Debug("MaaFW", "Tasker Sink 注册成功")
		}
	} else {
		logger.Warn("MaaFW", "Tasker 为 nil,跳过注册 Tasker Sink")
	}

	// 连接
	logger.Debug("MaaFW", "正在连接 Agent...")
	if err := client.Connect(); err != nil {
		client.Destroy()
		a.agentClient = nil
		return fmt.Errorf("Agent 连接失败: %w", err)
	}

	// 使用超时检查连接状态
	logger.Debug("MaaFW", "Agent.Connect() 成功,检查连接状态(超时5秒)...")
	connected := false
	for i := 0; i < 50; i++ {
		if client.Connected() {
			connected = true
			break
		}
		time.Sleep(100 * time.Millisecond)
	}

	if !connected {
		logger.Warn("MaaFW", "Agent 连接状态检查超时,强制断开")
		_ = client.Disconnect()
		client.Destroy()
		a.agentClient = nil
		return fmt.Errorf("Agent 连接状态异常(超时)")
	}

	a.agentConnected = true
	logger.Info("MaaFW", "Agent 已连接")
	return nil
}

// DisconnectAgent 断开 Agent 连接
func (a *MaaFWAdapter) DisconnectAgent() {
	a.mu.Lock()
	defer a.mu.Unlock()

	if a.agentClient != nil {
		_ = a.agentClient.Disconnect()
		a.agentClient.Destroy()
		a.agentClient = nil
	}
	a.agentConnected = false
}

// IsAgentConnected 检查 Agent 是否已连接及本地连接状态和服务端响应状态
func (a *MaaFWAdapter) IsAgentConnected() bool {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.agentConnected && a.agentClient != nil && a.agentClient.Connected() && a.agentClient.Alive()
}

// GetAgentClient 获取 AgentClient
func (a *MaaFWAdapter) GetAgentClient() *maa.AgentClient {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.agentClient
}

// ============================================================================
// 事件回调管理
// ============================================================================

// AddContextSink 添加上下文事件监听器
func (a *MaaFWAdapter) AddContextSink(sink maa.ContextEventSink) int64 {
	a.mu.Lock()
	defer a.mu.Unlock()

	if a.tasker == nil {
		return 0
	}

	sinkID := a.tasker.AddContextSink(sink)
	if sinkID > 0 {
		a.contextSinkID = sinkID
	}
	return sinkID
}

// RemoveContextSink 移除上下文事件监听器
func (a *MaaFWAdapter) RemoveContextSink(sinkID int64) {
	a.mu.Lock()
	defer a.mu.Unlock()

	if a.tasker != nil && sinkID > 0 {
		a.tasker.RemoveContextSink(sinkID)
	}
}

// ClearContextSinks 清除所有上下文事件监听器
func (a *MaaFWAdapter) ClearContextSinks() {
	a.mu.Lock()
	defer a.mu.Unlock()

	if a.tasker != nil {
		a.tasker.ClearContextSinks()
	}
	a.contextSinkID = 0
}

// AddTaskerSink 添加 Tasker 事件监听器
func (a *MaaFWAdapter) AddTaskerSink(sink maa.TaskerEventSink) int64 {
	a.mu.Lock()
	defer a.mu.Unlock()

	if a.tasker == nil {
		return 0
	}

	sinkID := a.tasker.AddSink(sink)
	if sinkID > 0 {
		a.taskerSinkID = sinkID
	}
	return sinkID
}

// RemoveTaskerSink 移除 Tasker 事件监听器
func (a *MaaFWAdapter) RemoveTaskerSink(sinkID int64) {
	a.mu.Lock()
	defer a.mu.Unlock()

	if a.tasker != nil && sinkID > 0 {
		a.tasker.RemoveSink(sinkID)
	}
}

// ============================================================================
// 截图功能
// ============================================================================

// GetScreenshotter 获取截图器
func (a *MaaFWAdapter) GetScreenshotter() *Screenshotter {
	return a.screenshotter
}

// Screencap 截图并返回 Base64 编码的 PNG
func (a *MaaFWAdapter) Screencap() (string, error) {
	return a.screenshotter.CaptureBase64()
}

// ScreencapImage 截图并返回 image.Image
func (a *MaaFWAdapter) ScreencapImage() (image.Image, error) {
	return a.screenshotter.Capture()
}

// ============================================================================
// 清理
// ============================================================================

// Destroy 销毁适配器，释放所有资源
func (a *MaaFWAdapter) Destroy() {
	a.mu.Lock()
	defer a.mu.Unlock()

	logger.Debug("MaaFW", "销毁 MaaFW 适配器")

	// 断开 Agent
	if a.agentClient != nil {
		_ = a.agentClient.Disconnect()
		if err := a.agentClient.Destroy(); err != nil {
			logger.Warn("MaaFW", "释放 Agent 失败: %v", err)
			return
		}
		a.agentClient = nil
	}
	a.agentConnected = false

	// 销毁 Tasker
	if a.tasker != nil {
		if err := a.tasker.Destroy(); err != nil {
			logger.Warn("MaaFW", "释放 Tasker 失败: %v", err)
			return
		}
		a.tasker = nil
	}
	a.initialized = false

	// 销毁 Resource（只销毁自己拥有的）
	if a.resource != nil && a.ownsResource {
		if err := a.resource.Destroy(); err != nil {
			logger.Warn("MaaFW", "释放 Resource 失败: %v", err)
			return
		}
	}
	a.resource = nil
	a.resourceLoaded = false

	// 只销毁自己拥有的 Controller，借用的不销毁
	if err := a.destroyOwnedController(); err != nil {
		logger.Warn("MaaFW", "释放 Controller 失败: %v", err)
		return
	}
	a.controller = nil
	a.controllerConnected = false
	a.ownsController = false

	// 清理截图器
	a.screenshotter.SetController(nil)

	logger.Debug("MaaFW", "MaaFW 适配器已销毁")
}

// 调用方持有 a.mu；原生销毁失败时保留 ADB 引用以便重试。
func (a *MaaFWAdapter) destroyOwnedController() error {
	if a.controller == nil || !a.ownsController {
		return nil
	}
	if err := DestroyController(a.controller); err != nil {
		return err
	}
	if a.releaseADB != nil {
		a.releaseADB()
		a.releaseADB = nil
	}
	return nil
}

// GetStatus 获取当前状态摘要
func (a *MaaFWAdapter) GetStatus() map[string]interface{} {
	a.mu.RLock()
	defer a.mu.RUnlock()

	return map[string]interface{}{
		"controller_connected": a.controllerConnected,
		"controller_type":      a.controllerType,
		"device_info":          a.deviceInfo,
		"resource_loaded":      a.resourceLoaded,
		"agent_connected":      a.agentConnected,
		"initialized":          a.initialized,
	}
}

// ============================================================================
// Screenshotter - 截图缓存器
// ============================================================================

// Screenshotter 截图缓存器
type Screenshotter struct {
	controller *maa.Controller
	lastImage  image.Image
	lastTime   time.Time
	cacheTTL   time.Duration
	mu         sync.RWMutex
}

// NewScreenshotter 创建截图缓存器
func NewScreenshotter() *Screenshotter {
	return &Screenshotter{
		cacheTTL: 100 * time.Millisecond, // 默认缓存 100ms
	}
}

// SetController 设置控制器
func (s *Screenshotter) SetController(ctrl *maa.Controller) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.controller = ctrl
	s.lastImage = nil
}

// SetCacheTTL 设置缓存有效期
func (s *Screenshotter) SetCacheTTL(ttl time.Duration) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.cacheTTL = ttl
}

// Capture 截图并返回 image.Image
func (s *Screenshotter) Capture() (image.Image, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.controller == nil {
		return nil, fmt.Errorf("控制器未设置")
	}

	// 检查缓存
	if s.lastImage != nil && time.Since(s.lastTime) < s.cacheTTL {
		return s.lastImage, nil
	}

	// 执行截图
	job, postErr := s.controller.PostScreencap()
	if postErr != nil {
		return nil, fmt.Errorf("发起截图失败: %w", postErr)
	}

	job.Wait()
	if !job.Success() {
		return nil, fmt.Errorf("截图失败: %v", job.Status())
	}

	// 获取缓存的图像
	img, err := s.controller.CacheImage()
	if err != nil || img == nil {
		return nil, fmt.Errorf("获取截图数据失败")
	}

	s.lastImage = img
	s.lastTime = time.Now()

	return img, nil
}

// CaptureBase64 截图并返回 Base64 编码的 PNG
func (s *Screenshotter) CaptureBase64() (string, error) {
	img, err := s.Capture()
	if err != nil {
		return "", err
	}

	// 编码为 PNG
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		return "", fmt.Errorf("PNG 编码失败: %w", err)
	}

	// Base64 编码
	return base64.StdEncoding.EncodeToString(buf.Bytes()), nil
}

// CaptureForce 强制截图（忽略缓存）
func (s *Screenshotter) CaptureForce() (image.Image, error) {
	s.mu.Lock()
	s.lastImage = nil
	s.mu.Unlock()

	return s.Capture()
}

// ClearCache 清除缓存
func (s *Screenshotter) ClearCache() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.lastImage = nil
}
