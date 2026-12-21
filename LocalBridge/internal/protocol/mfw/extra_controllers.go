package mfw

import (
	"encoding/json"

	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/mfw"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/server"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/pkg/models"
)

func (h *MFWHandler) handleCreateCustomController(conn *server.Connection, msg models.Message) {
	release, err := h.service.AcquireControllerSetup()
	if err != nil {
		h.sendMFWError(conn, "controller_busy", err.Error(), "")
		return
	}
	defer release()

	var options mfw.CustomControllerOptions
	raw, err := json.Marshal(msg.Data)
	if err == nil {
		err = json.Unmarshal(raw, &options)
	}
	if err != nil {
		h.sendMFWError(conn, mfw.ErrCodeInvalidParameter, "自定义控制器参数无效", err.Error())
		return
	}
	id, err := h.service.ControllerManager().CreateCustomController(options)
	if err != nil {
		h.sendMFWError(conn, mfw.ErrCodeControllerCreateFail, "自定义控制器创建失败", err.Error())
		return
	}
	if err = h.service.ControllerManager().ConnectController(id); err != nil {
		h.sendMFWError(conn, mfw.ErrCodeControllerConnectFail, "自定义控制器连接失败", err.Error())
		return
	}
	conn.Send(models.Message{Path: "/lte/mfw/controller_created", Data: map[string]any{"success": true, "controller_id": id, "type": "custom"}})
}

func (h *MFWHandler) handleRefreshHarmonyOSDevices(conn *server.Connection, msg models.Message) {
	var payload struct {
		HdcPath string `json:"hdc_path"`
	}
	if msg.Data != nil {
		raw, err := json.Marshal(msg.Data)
		if err == nil {
			err = json.Unmarshal(raw, &payload)
		}
		if err != nil {
			conn.Send(models.Message{
				Path: "/lte/mfw/harmonyos_devices",
				Data: map[string]any{"success": false, "devices": []mfw.HarmonyOSDeviceInfo{}, "error": "HarmonyOS 发现参数无效: " + err.Error()},
			})
			return
		}
	}
	devices, err := h.service.DeviceManager().RefreshHarmonyOSDevices(payload.HdcPath)
	data := map[string]any{"success": err == nil, "devices": devices}
	if err != nil {
		data["devices"] = []mfw.HarmonyOSDeviceInfo{}
		data["error"] = err.Error()
	}
	conn.Send(models.Message{Path: "/lte/mfw/harmonyos_devices", Data: data})
}

func (h *MFWHandler) handleCreateHarmonyOSController(conn *server.Connection, msg models.Message) {
	release, err := h.service.AcquireControllerSetup()
	if err != nil {
		h.sendMFWError(conn, "controller_busy", err.Error(), "")
		return
	}
	defer release()

	var options mfw.HarmonyOSControllerOptions
	raw, err := json.Marshal(msg.Data)
	if err == nil {
		err = json.Unmarshal(raw, &options)
	}
	if err != nil {
		h.sendMFWError(conn, mfw.ErrCodeInvalidParameter, "HarmonyOS 连接参数无效", err.Error())
		return
	}
	id, err := h.service.ControllerManager().CreateHarmonyOSController(options)
	if err != nil {
		h.sendMFWError(conn, mfw.ErrCodeControllerCreateFail, "HarmonyOS 控制器创建失败", err.Error())
		return
	}
	if err = h.service.ControllerManager().ConnectController(id); err != nil {
		h.sendMFWError(conn, mfw.ErrCodeControllerConnectFail, "HarmonyOS 控制器连接失败，请检查 HDC 与设备授权状态", err.Error())
		return
	}
	conn.Send(models.Message{Path: "/lte/mfw/controller_created", Data: map[string]any{"success": true, "controller_id": id, "type": "harmonyos"}})
}

func (h *MFWHandler) handleCreateIPCController(conn *server.Connection, msg models.Message) {
	release, err := h.service.AcquireControllerSetup()
	if err != nil {
		h.sendMFWError(conn, "controller_busy", err.Error(), "")
		return
	}
	defer release()

	var options mfw.IPCControllerOptions
	raw, err := json.Marshal(msg.Data)
	if err == nil {
		err = json.Unmarshal(raw, &options)
	}
	if err != nil {
		h.sendMFWError(conn, mfw.ErrCodeInvalidParameter, "IPC 连接参数无效", err.Error())
		return
	}
	id, err := h.service.ControllerManager().CreateIPCController(options)
	if err != nil {
		h.sendMFWError(conn, mfw.ErrCodeControllerCreateFail, "IPC 控制器创建失败", err.Error())
		return
	}
	if err = h.service.ControllerManager().ConnectController(id); err != nil {
		h.sendMFWError(conn, mfw.ErrCodeControllerConnectFail, "IPC 控制器连接失败，请检查 Provider 状态与连接串", err.Error())
		return
	}
	conn.Send(models.Message{Path: "/lte/mfw/controller_created", Data: map[string]any{"success": true, "controller_id": id, "type": "ipc"}})
}
