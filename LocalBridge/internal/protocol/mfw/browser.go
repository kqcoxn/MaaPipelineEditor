package mfw

import (
	"encoding/json"

	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/mfw"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/server"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/pkg/models"
)

func (h *MFWHandler) handleRefreshBrowserPages(conn *server.Connection, msg models.Message) {
	var options mfw.BrowserControllerOptions
	raw, err := json.Marshal(msg.Data)
	if err == nil {
		err = json.Unmarshal(raw, &options)
	}
	if err != nil {
		conn.Send(models.Message{
			Path: "/lte/mfw/browser_pages",
			Data: map[string]any{"success": false, "pages": []mfw.BrowserPageInfo{}, "error": "浏览器页面枚举参数无效: " + err.Error()},
		})
		return
	}
	pages, err := h.service.DeviceManager().RefreshBrowserPages(options)
	data := map[string]any{"success": err == nil, "pages": pages}
	if err != nil {
		data["pages"] = []mfw.BrowserPageInfo{}
		data["error"] = err.Error()
	}
	conn.Send(models.Message{Path: "/lte/mfw/browser_pages", Data: data})
}

func (h *MFWHandler) handleCreateBrowserController(conn *server.Connection, msg models.Message) {
	release, err := h.service.AcquireControllerSetup()
	if err != nil {
		h.sendMFWError(conn, "controller_busy", err.Error(), "")
		return
	}
	defer release()

	var options mfw.BrowserControllerOptions
	raw, err := json.Marshal(msg.Data)
	if err == nil {
		err = json.Unmarshal(raw, &options)
	}
	if err != nil {
		h.sendMFWError(conn, mfw.ErrCodeInvalidParameter, "浏览器连接参数无效", err.Error())
		return
	}
	id, err := h.service.ControllerManager().CreateBrowserController(options)
	if err != nil {
		h.sendMFWError(conn, mfw.ErrCodeControllerCreateFail, "浏览器控制器创建失败", err.Error())
		return
	}
	if err = h.service.ControllerManager().ConnectController(id); err != nil {
		h.sendMFWError(conn, mfw.ErrCodeControllerConnectFail, "浏览器控制器连接失败，请检查远程调试授权或 CDP 地址", err.Error())
		return
	}
	conn.Send(models.Message{Path: "/lte/mfw/controller_created", Data: map[string]any{"success": true, "controller_id": id, "type": "browser"}})
}
