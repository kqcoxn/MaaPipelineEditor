package mfw

import (
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/logger"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/mfw"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/server"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/pkg/models"
)

const (
	listAdbVirtualDisplaysPath   = "/etl/mfw/list_adb_virtual_displays"
	adbVirtualDisplaysResultPath = "/lte/mfw/adb_virtual_displays"
)

func sendAdbVirtualDisplays(conn *server.Connection, requestID, controllerID string, displays []mfw.AdbVirtualDisplayInfo, errMsg string) {
	if displays == nil {
		displays = []mfw.AdbVirtualDisplayInfo{}
	}
	data := map[string]interface{}{"request_id": requestID, "controller_id": controllerID, "success": errMsg == "", "displays": displays}
	if errMsg != "" {
		data["error"] = errMsg
	}
	conn.Send(models.Message{Path: adbVirtualDisplaysResultPath, Data: data})
}

func (h *MFWHandler) sendAdbVirtualDisplaysError(conn *server.Connection, msg models.Message, errMsg string) {
	dataMap, _ := msg.Data.(map[string]interface{})
	reqID, _ := dataMap["request_id"].(string)
	ctrlID, _ := dataMap["controller_id"].(string)
	sendAdbVirtualDisplays(conn, reqID, ctrlID, nil, errMsg)
}

func (h *MFWHandler) handleListAdbVirtualDisplays(conn *server.Connection, msg models.Message) {
	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendAdbVirtualDisplaysError(conn, msg, "请求数据格式错误")
		return
	}
	reqID, _ := dataMap["request_id"].(string)
	ctrlID, _ := dataMap["controller_id"].(string)
	if ctrlID == "" {
		sendAdbVirtualDisplays(conn, reqID, "", nil, "缺少 controller_id")
		return
	}
	displays, err := h.service.ControllerManager().ListAdbVirtualDisplays(ctrlID)
	if err != nil {
		logger.Warn("MFW", "枚举 Android 虚拟显示器失败: controller=%s err=%v", ctrlID, err)
		sendAdbVirtualDisplays(conn, reqID, ctrlID, nil, err.Error())
		return
	}
	sendAdbVirtualDisplays(conn, reqID, ctrlID, displays, "")
}
