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

func (h *MFWHandler) sendAdbVirtualDisplaysError(conn *server.Connection, msg models.Message, errMsg string) {
	requestID := ""
	controllerID := ""
	if dataMap, ok := msg.Data.(map[string]interface{}); ok {
		requestID, _ = dataMap["request_id"].(string)
		controllerID, _ = dataMap["controller_id"].(string)
	}
	conn.Send(models.Message{
		Path: adbVirtualDisplaysResultPath,
		Data: map[string]interface{}{
			"request_id":    requestID,
			"controller_id": controllerID,
			"success":       false,
			"displays":      []mfw.AdbVirtualDisplayInfo{},
			"error":         errMsg,
		},
	})
}

func (h *MFWHandler) handleListAdbVirtualDisplays(conn *server.Connection, msg models.Message) {
	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		h.sendAdbVirtualDisplaysError(conn, msg, "请求数据格式错误")
		return
	}

	requestID, _ := dataMap["request_id"].(string)
	controllerID, _ := dataMap["controller_id"].(string)
	if controllerID == "" {
		h.sendAdbVirtualDisplaysError(conn, msg, "缺少 controller_id")
		return
	}

	displays, err := h.service.ControllerManager().ListAdbVirtualDisplays(controllerID)
	if err != nil {
		logger.Warn("MFW", "枚举 Android 虚拟显示器失败: controller=%s err=%v", controllerID, err)
		conn.Send(models.Message{
			Path: adbVirtualDisplaysResultPath,
			Data: map[string]interface{}{
				"request_id":    requestID,
				"controller_id": controllerID,
				"success":       false,
				"displays":      []mfw.AdbVirtualDisplayInfo{},
				"error":         err.Error(),
			},
		})
		return
	}

	if displays == nil {
		displays = []mfw.AdbVirtualDisplayInfo{}
	}
	conn.Send(models.Message{
		Path: adbVirtualDisplaysResultPath,
		Data: map[string]interface{}{
			"request_id":    requestID,
			"controller_id": controllerID,
			"success":       true,
			"displays":      displays,
		},
	})
}
