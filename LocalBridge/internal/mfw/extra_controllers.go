package mfw

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	maa "github.com/MaaXYZ/maa-framework-go/v4"
	"github.com/MaaXYZ/maa-framework-go/v4/controller/harmonyos"
	"github.com/google/uuid"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/logger"
)

type CustomControllerOptions struct {
	LibraryPath string `json:"library_path"`
	Config      string `json:"config"`
	Name        string `json:"name,omitempty"`
}

func (options CustomControllerOptions) validate() (string, string, error) {
	libraryPath := strings.TrimSpace(options.LibraryPath)
	if libraryPath == "" || strings.ContainsRune(libraryPath, 0) {
		return "", "", fmt.Errorf("自定义控制器动态库路径不能为空或包含 NUL")
	}
	raw := strings.TrimSpace(options.Config)
	if raw == "" {
		raw = "{}"
	}
	if strings.ContainsRune(raw, 0) || !strings.HasPrefix(raw, "{") || !json.Valid([]byte(raw)) {
		return "", "", fmt.Errorf("自定义控制器配置必须是合法的 JSON 对象")
	}
	return libraryPath, raw, nil
}

// CreateCustomController 从原生动态库创建自定义控制器。
func (cm *ControllerManager) CreateCustomController(options CustomControllerOptions) (string, error) {
	libraryPath, configJSON, err := options.validate()
	if err != nil {
		return "", NewMFWError(ErrCodeInvalidParameter, err.Error(), nil)
	}
	ctrl, err := maa.NewCustomControllerFromLibrary(libraryPath, configJSON)
	if err != nil {
		return "", NewMFWError(ErrCodeControllerCreateFail, "创建自定义控制器失败: "+err.Error(), nil)
	}

	controllerID := uuid.New().String()
	info := &ControllerInfo{
		ControllerID: controllerID,
		Type:         "Custom",
		Controller:   ctrl,
		Connected:    false,
		CreatedAt:    time.Now(),
		LastActiveAt: time.Now(),
	}
	cm.mu.Lock()
	cm.controllers[controllerID] = info
	cm.mu.Unlock()
	logger.Debug("MFW", "自定义控制器已创建: %s (%s)", controllerID, libraryPath)
	return controllerID, nil
}

type HarmonyOSControllerOptions struct {
	HdcPath          string   `json:"hdc_path"`
	Serial           string   `json:"serial"`
	ScreencapMethods []string `json:"screencap_methods"`
	InputMethods     []string `json:"input_methods"`
	Config           string   `json:"config"`
	Name             string   `json:"name,omitempty"`
}

func (options HarmonyOSControllerOptions) nativeParams() (string, string, harmonyos.ScreencapMethod, harmonyos.InputMethod, string, error) {
	hdcPath := strings.TrimSpace(options.HdcPath)
	if hdcPath == "" {
		hdcPath = "hdc"
	}
	if strings.ContainsRune(hdcPath, 0) {
		return "", "", 0, 0, "", fmt.Errorf("HDC 路径不能包含 NUL")
	}
	serial := strings.TrimSpace(options.Serial)
	if strings.ContainsRune(serial, 0) {
		return "", "", 0, 0, "", fmt.Errorf("HarmonyOS 设备序列号不能包含 NUL")
	}
	screencap := harmonyos.ScreencapDefault
	if len(options.ScreencapMethods) > 0 {
		screencap = harmonyos.ScreencapNone
		for _, method := range options.ScreencapMethods {
			switch method {
			case "SnapshotDisplayAndRecv":
				screencap |= harmonyos.ScreencapSnapshotDisplayAndRecv
			case "ScreenCap":
				screencap |= harmonyos.ScreencapScreenCap
			default:
				return "", "", 0, 0, "", fmt.Errorf("不支持的 HarmonyOS 截图方式: %s", method)
			}
		}
	}
	input := harmonyos.InputDefault
	if len(options.InputMethods) > 0 {
		input = harmonyos.InputNone
		for _, method := range options.InputMethods {
			switch method {
			case "HdcShell":
				input |= harmonyos.InputHdcShell
			default:
				return "", "", 0, 0, "", fmt.Errorf("不支持的 HarmonyOS 输入方式: %s", method)
			}
		}
	}
	raw := strings.TrimSpace(options.Config)
	if raw != "" && (strings.ContainsRune(raw, 0) || !strings.HasPrefix(raw, "{") || !json.Valid([]byte(raw))) {
		return "", "", 0, 0, "", fmt.Errorf("HarmonyOS 配置必须是合法的 JSON 对象")
	}
	return hdcPath, serial, screencap, input, raw, nil
}

// CreateHarmonyOSController 创建 HarmonyOS HDC 控制器。
func (cm *ControllerManager) CreateHarmonyOSController(options HarmonyOSControllerOptions) (string, error) {
	hdcPath, serial, screencap, input, configJSON, err := options.nativeParams()
	if err != nil {
		return "", NewMFWError(ErrCodeInvalidParameter, err.Error(), nil)
	}
	ctrl, err := maa.NewHarmonyOSController(hdcPath, serial, screencap, input, configJSON, "")
	if err != nil {
		return "", NewMFWError(ErrCodeControllerCreateFail, "创建 HarmonyOS 控制器失败: "+err.Error(), nil)
	}

	controllerID := uuid.New().String()
	info := &ControllerInfo{
		ControllerID: controllerID,
		Type:         "HarmonyOS",
		Controller:   ctrl,
		Connected:    false,
		CreatedAt:    time.Now(),
		LastActiveAt: time.Now(),
	}
	cm.mu.Lock()
	cm.controllers[controllerID] = info
	cm.mu.Unlock()
	logger.Debug("MFW", "HarmonyOS 控制器已创建: %s (serial=%s)", controllerID, serial)
	return controllerID, nil
}

func harmonyOSScreencapMethodNames(methods harmonyos.ScreencapMethod) []string {
	ordered := []struct {
		value harmonyos.ScreencapMethod
		name  string
	}{
		{harmonyos.ScreencapSnapshotDisplayAndRecv, "SnapshotDisplayAndRecv"},
		{harmonyos.ScreencapScreenCap, "ScreenCap"},
	}
	return adbMethodNames(uint64(methods), ordered)
}

func harmonyOSInputMethodNames(methods harmonyos.InputMethod) []string {
	ordered := []struct {
		value harmonyos.InputMethod
		name  string
	}{
		{harmonyos.InputHdcShell, "HdcShell"},
	}
	return adbMethodNames(uint64(methods), ordered)
}

// RefreshHarmonyOSDevices 扫描本机在线 HarmonyOS (HDC) 设备。
func (dm *DeviceManager) RefreshHarmonyOSDevices(specifiedHDC string) ([]HarmonyOSDeviceInfo, error) {
	hdcPath := strings.TrimSpace(specifiedHDC)
	if strings.ContainsRune(hdcPath, 0) {
		return nil, fmt.Errorf("HDC 路径不能包含 NUL")
	}

	var (
		devices []*maa.HarmonyOSDevice
		err     error
	)
	if hdcPath != "" {
		devices, err = maa.FindHarmonyOSDevices(hdcPath)
	} else {
		devices, err = maa.FindHarmonyOSDevices()
	}
	if err != nil {
		return nil, fmt.Errorf("查找 HarmonyOS 设备失败: %w", err)
	}

	result := make([]HarmonyOSDeviceInfo, 0, len(devices))
	for _, dev := range devices {
		if dev == nil {
			continue
		}
		sc := harmonyOSScreencapMethodNames(dev.ScreencapMethod)
		if len(sc) == 0 {
			sc = []string{"SnapshotDisplayAndRecv", "ScreenCap"}
		}
		in := harmonyOSInputMethodNames(dev.InputMethod)
		if len(in) == 0 {
			in = []string{"HdcShell"}
		}
		cfg := strings.TrimSpace(dev.Config)
		if cfg == "" {
			cfg = "{}"
		}
		result = append(result, HarmonyOSDeviceInfo{
			Name:             dev.Name,
			HdcPath:          dev.HDCPath,
			Serial:           dev.HDCSerial,
			ScreencapMethods: sc,
			InputMethods:     in,
			Config:           cfg,
		})
	}
	logger.Info("MFW", "发现 %d 个 HarmonyOS 设备", len(result))
	return result, nil
}

type IPCControllerOptions struct {
	Connection string `json:"connection"`
	Name       string `json:"name,omitempty"`
}

func (options IPCControllerOptions) validate() (string, error) {
	connection := strings.TrimSpace(options.Connection)
	if connection == "" || strings.ContainsRune(connection, 0) {
		return "", fmt.Errorf("IPC 连接描述符不能为空或包含 NUL")
	}
	return connection, nil
}

// CreateIPCController 通过 Provider 连接串创建 IPC 控制器。
func (cm *ControllerManager) CreateIPCController(options IPCControllerOptions) (string, error) {
	connection, err := options.validate()
	if err != nil {
		return "", NewMFWError(ErrCodeInvalidParameter, err.Error(), nil)
	}
	ctrl, err := maa.NewIPCController(connection)
	if err != nil {
		return "", NewMFWError(ErrCodeControllerCreateFail, "创建 IPC 控制器失败: "+err.Error(), nil)
	}

	controllerID := uuid.New().String()
	info := &ControllerInfo{
		ControllerID: controllerID,
		Type:         "IPC",
		Controller:   ctrl,
		Connected:    false,
		CreatedAt:    time.Now(),
		LastActiveAt: time.Now(),
	}
	cm.mu.Lock()
	cm.controllers[controllerID] = info
	cm.mu.Unlock()
	logger.Debug("MFW", "IPC 控制器已创建: %s", controllerID)
	return controllerID, nil
}
