package mfw

import (
	"fmt"
	"strings"
	"time"

	maa "github.com/MaaXYZ/maa-framework-go/v4"
	"github.com/MaaXYZ/maa-framework-go/v4/controller/browser"
	"github.com/google/uuid"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/logger"
)

const (
	browserMinViewport = 1
	browserMaxViewport = 16384
)

// BrowserControllerOptions 定义浏览器控制器的连接与输入参数。
type BrowserControllerOptions struct {
	Mode        string `json:"mode"`
	TargetID    string `json:"target_id,omitempty"`
	UserDataDir string `json:"user_data_dir,omitempty"`
	Endpoint    string `json:"endpoint,omitempty"`
	URL         string `json:"url,omitempty"`
	Executable  string `json:"executable,omitempty"`
	Headless    bool   `json:"headless,omitempty"`
	Width       int32  `json:"width,omitempty"`
	Height      int32  `json:"height,omitempty"`
	InputMethod string `json:"input_method,omitempty"`
	Name        string `json:"name,omitempty"`
}

func (options BrowserControllerOptions) buildConnection(forDiscovery bool) (browser.Connection, error) {
	modeName := strings.TrimSpace(options.Mode)
	if modeName == "" {
		modeName = "Attach"
	}
	var mode browser.ConnectionMode
	switch modeName {
	case "Attach":
		mode = browser.ConnectionAttach
	case "Launch":
		mode = browser.ConnectionLaunch
	case "Endpoint":
		mode = browser.ConnectionEndpoint
	default:
		return browser.Connection{}, fmt.Errorf("不支持的浏览器连接模式: %s", modeName)
	}

	userDataDir := strings.TrimSpace(options.UserDataDir)
	endpoint := strings.TrimSpace(options.Endpoint)
	url := strings.TrimSpace(options.URL)
	executable := strings.TrimSpace(options.Executable)
	for _, field := range []struct {
		name  string
		value string
	}{
		{"user_data_dir", userDataDir},
		{"endpoint", endpoint},
		{"url", url},
		{"executable", executable},
	} {
		if strings.ContainsRune(field.value, 0) {
			return browser.Connection{}, fmt.Errorf("浏览器连接参数 %s 不能包含 NUL", field.name)
		}
	}

	if forDiscovery && mode == browser.ConnectionLaunch {
		return browser.Connection{}, fmt.Errorf("Launch 模式无需枚举已有浏览器页面")
	}
	if mode == browser.ConnectionEndpoint && endpoint == "" {
		return browser.Connection{}, fmt.Errorf("Endpoint 模式必须填写 CDP 调试地址")
	}

	conn := browser.Connection{
		Mode: mode,
	}
	switch mode {
	case browser.ConnectionAttach:
		conn.UserDataDir = userDataDir
	case browser.ConnectionEndpoint:
		conn.Endpoint = endpoint
	case browser.ConnectionLaunch:
		if !forDiscovery {
			if url == "" {
				return browser.Connection{}, fmt.Errorf("Launch 模式必须填写目标页面 URL")
			}
			if (options.Width != 0) != (options.Height != 0) {
				return browser.Connection{}, fmt.Errorf("Launch 模式的视口宽度与高度必须成对指定")
			}
			if options.Width != 0 {
				if options.Width < browserMinViewport || options.Width > browserMaxViewport ||
					options.Height < browserMinViewport || options.Height > browserMaxViewport {
					return browser.Connection{}, fmt.Errorf("视口尺寸必须在 %d 到 %d 之间", browserMinViewport, browserMaxViewport)
				}
			}
		}
		conn.URL = url
		conn.UserDataDir = userDataDir
		conn.Executable = executable
		conn.Headless = options.Headless
		conn.Width = options.Width
		conn.Height = options.Height
	}
	return conn, nil
}

func (options BrowserControllerOptions) nativeParams() (string, browser.Connection, browser.InputMethod, error) {
	conn, err := options.buildConnection(false)
	if err != nil {
		return "", browser.Connection{}, 0, err
	}

	inputName := strings.TrimSpace(options.InputMethod)
	if inputName == "" {
		inputName = "Mouse"
	}
	var input browser.InputMethod
	switch inputName {
	case "Mouse":
		input = browser.InputMouse
	case "Touch":
		input = browser.InputTouch
	default:
		return "", browser.Connection{}, 0, fmt.Errorf("不支持的浏览器输入方式: %s", inputName)
	}

	targetID := strings.TrimSpace(options.TargetID)
	if strings.ContainsRune(targetID, 0) {
		return "", browser.Connection{}, 0, fmt.Errorf("target_id 不能包含 NUL")
	}
	if conn.Mode == browser.ConnectionLaunch {
		if targetID != "" {
			return "", browser.Connection{}, 0, fmt.Errorf("Launch 模式不应指定 target_id")
		}
	} else if targetID == "" {
		return "", browser.Connection{}, 0, fmt.Errorf("%s 模式必须选择或填写页面 Target ID", strings.TrimSpace(options.Mode))
	}

	return targetID, conn, input, nil
}

// RefreshBrowserPages 枚举 Attach 或 Endpoint 模式下的 HTTP(S) 页面。
func (dm *DeviceManager) RefreshBrowserPages(options BrowserControllerOptions) ([]BrowserPageInfo, error) {
	conn, err := options.buildConnection(true)
	if err != nil {
		return nil, err
	}
	pages, err := maa.FindBrowserPages(conn)
	if err != nil {
		return nil, fmt.Errorf("枚举浏览器页面失败: %w", err)
	}
	result := make([]BrowserPageInfo, 0, len(pages))
	for _, page := range pages {
		if page == nil {
			continue
		}
		result = append(result, BrowserPageInfo{
			TargetID: page.TargetID,
			Title:    page.Title,
			URL:      page.URL,
		})
	}
	logger.Info("MFW", "发现 %d 个浏览器页面", len(result))
	return result, nil
}

// CreateBrowserController 创建 Browser CDP 控制器。
func (cm *ControllerManager) CreateBrowserController(options BrowserControllerOptions) (string, error) {
	targetID, conn, input, err := options.nativeParams()
	if err != nil {
		return "", NewMFWError(ErrCodeInvalidParameter, err.Error(), nil)
	}
	ctrl, err := maa.NewBrowserController(targetID, conn, input)
	if err != nil {
		return "", NewMFWError(ErrCodeControllerCreateFail, "创建浏览器控制器失败: "+err.Error(), nil)
	}

	controllerID := uuid.New().String()
	info := &ControllerInfo{
		ControllerID: controllerID,
		Type:         "Browser",
		Controller:   ctrl,
		Connected:    false,
		CreatedAt:    time.Now(),
		LastActiveAt: time.Now(),
	}
	cm.mu.Lock()
	cm.controllers[controllerID] = info
	cm.mu.Unlock()
	logger.Debug("MFW", "Browser 控制器已创建: %s (mode=%s)", controllerID, options.Mode)
	return controllerID, nil
}
