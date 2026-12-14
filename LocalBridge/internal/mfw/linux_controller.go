package mfw

import (
	"encoding/json"
	"fmt"
	"strings"

	"github.com/MaaXYZ/maa-framework-go/v4/controller/linux"
)

type LinuxControllerOptions struct {
	SocketPath       string `json:"socket_path"`
	WestonSocketPath string `json:"weston_socket_path,omitempty"`
	ScreencapMethod  string `json:"screencap_method"`
	InputMethod      string `json:"input_method"`
	UseWin32VKCode   bool   `json:"use_win32_vk_code"`
	PipeWireNodeID   uint32 `json:"pw_node_id"`
	EISSocketPath    string `json:"eis_socket_path"`
	UInputPath       string `json:"uinput_path"`
	UInputWidth      int32  `json:"uinput_screen_width"`
	UInputHeight     int32  `json:"uinput_screen_height"`
}

func (options LinuxControllerOptions) NativeConfig() (string, error) {
	screencap, ok := map[string]linux.ScreencapMethod{
		"Wlr":      linux.ScreencapWlr,
		"ExtImage": linux.ScreencapExtImage,
		"PipeWire": linux.ScreencapPipeWire,
		"Weston":   linux.ScreencapWeston,
	}[options.ScreencapMethod]
	if !ok {
		return "", fmt.Errorf("不支持的 Linux 截图方式: %s", options.ScreencapMethod)
	}
	input, ok := map[string]linux.InputMethod{
		"None":   linux.InputNone,
		"Wlr":    linux.InputWlr,
		"UInput": linux.InputUInput,
		"Libei":  linux.InputLibei,
	}[options.InputMethod]
	if !ok {
		return "", fmt.Errorf("不支持的 Linux 输入方式: %s", options.InputMethod)
	}
	socketPath := strings.TrimSpace(options.SocketPath)
	westonSocketPath := strings.TrimSpace(options.WestonSocketPath)
	if westonSocketPath == "" && screencap == linux.ScreencapWeston {
		westonSocketPath = socketPath
	}

	if (screencap == linux.ScreencapWlr || screencap == linux.ScreencapExtImage || input == linux.InputWlr) && socketPath == "" {
		return "", fmt.Errorf("%s 需要 Wayland socket 路径", options.ScreencapMethod)
	}
	if screencap == linux.ScreencapWeston && westonSocketPath == "" {
		return "", fmt.Errorf("Weston 需要 Weston Wayland socket 路径")
	}
	if screencap == linux.ScreencapPipeWire && options.PipeWireNodeID == 0 {
		return "", fmt.Errorf("PipeWire daemon 直连需要有效的节点 ID；不接受其他进程的 portal FD")
	}
	if input == linux.InputLibei && strings.TrimSpace(options.EISSocketPath) == "" {
		return "", fmt.Errorf("Libei 需要 EIS socket 路径")
	}
	if options.UInputWidth < 0 || options.UInputHeight < 0 {
		return "", fmt.Errorf("UInput 屏幕尺寸不能为负数")
	}
	config := map[string]any{
		"screencap_method":  uint64(screencap),
		"input_method":      uint64(input),
		"wlr_socket_path":   socketPath,
		"use_win32_vk_code": options.UseWin32VKCode,
	}
	if screencap == linux.ScreencapWeston {
		config["weston_socket_path"] = westonSocketPath
	}
	if screencap == linux.ScreencapPipeWire {
		config["pw_node_id"] = options.PipeWireNodeID
	}
	if input == linux.InputLibei {
		config["eis_socket_path"] = options.EISSocketPath
	}
	if input == linux.InputUInput {
		if options.UInputPath != "" {
			config["uinput_path"] = options.UInputPath
		}
		if options.UInputWidth > 0 {
			config["uinput_screen_width"] = options.UInputWidth
		}
		if options.UInputHeight > 0 {
			config["uinput_screen_height"] = options.UInputHeight
		}
	}
	raw, err := json.Marshal(config)
	return string(raw), err
}
