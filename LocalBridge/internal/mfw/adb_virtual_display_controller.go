package mfw

import (
	"encoding/json"
	"fmt"
	"image"
	"strconv"
	"strings"
	"sync"
	"time"

	maa "github.com/MaaXYZ/maa-framework-go/v4"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/logger"
)

// VirtualDisplayController 封装调试运行期间使用的 ADB 虚拟显示器临时控制器。
// 截图走 adb exec-out screencap -p -d <sfDisplayID>，交互动作映射至逻辑显示器 ID 后
// 经 adb shell input -d <logicalID> / am start --display <logicalID> 定向执行；
// StopApp 与 Shell 仍转发给底层共享 ADB 控制器。
// 调用方在绑定它的 Tasker 释放后必须通过 DestroyController(h.Controller) 销毁临时控制器，
// 不会影响底层共享 ADB 控制器的生命周期。
type VirtualDisplayController struct {
	Controller *maa.Controller
	impl       *adbVirtualDisplayController
}

// LastScreencapError 返回最近一次虚拟显示器截图失败的具体原因。
func (h *VirtualDisplayController) LastScreencapError() error {
	if h == nil || h.impl == nil {
		return nil
	}
	return h.impl.lastScreencapError()
}

// LastActionError 返回最近一次虚拟显示器动作执行失败或被拦截的具体原因。
func (h *VirtualDisplayController) LastActionError() error {
	if h == nil || h.impl == nil {
		return nil
	}
	return h.impl.lastActionError()
}

// NewAdbVirtualDisplayController 为已连接的 ADB 控制器创建一个面向指定虚拟显示器的包装控制器。
func (cm *ControllerManager) NewAdbVirtualDisplayController(
	controllerID string,
	displayID string,
) (*VirtualDisplayController, error) {
	if err := ValidateVirtualDisplayID(displayID); err != nil {
		return nil, err
	}
	info, _, _, err := cm.connectedAdbController(controllerID)
	if err != nil {
		return nil, err
	}
	base, ok := info.Controller.(*maa.Controller)
	if !ok || base == nil || !base.Connected() {
		return nil, ErrNotConnected
	}

	impl := &adbVirtualDisplayController{
		cm:           cm,
		controllerID: controllerID,
		displayID:    displayID,
		base:         base,
		baseUUID:     info.UUID,
	}
	ctrl, err := maa.NewCustomController(impl)
	if err != nil {
		return nil, fmt.Errorf("创建虚拟显示器控制器失败: %w", err)
	}
	job, postErr := ctrl.PostConnect()
	if postErr != nil {
		_ = DestroyController(ctrl)
		return nil, fmt.Errorf("连接虚拟显示器控制器失败: %w", postErr)
	}
	job.Wait()
	if !job.Success() || !ctrl.Connected() {
		_ = DestroyController(ctrl)
		return nil, fmt.Errorf("连接虚拟显示器控制器失败: %v", job.Status())
	}

	return &VirtualDisplayController{
		Controller: ctrl,
		impl:       impl,
	}, nil
}

type adbVirtualDisplayController struct {
	cm           *ControllerManager
	controllerID string
	displayID    string
	base         *maa.Controller
	baseUUID     string

	errMu            sync.Mutex
	lastScreencapErr error
	lastActionErr    error

	inputMu     sync.Mutex
	touchActive bool
	lastTouchX  int32
	lastTouchY  int32
}

func (c *adbVirtualDisplayController) setLastScreencapError(err error) {
	c.errMu.Lock()
	c.lastScreencapErr = err
	c.errMu.Unlock()
}

func (c *adbVirtualDisplayController) lastScreencapError() error {
	c.errMu.Lock()
	defer c.errMu.Unlock()
	return c.lastScreencapErr
}

func (c *adbVirtualDisplayController) setLastActionError(err error) {
	c.errMu.Lock()
	c.lastActionErr = err
	c.errMu.Unlock()
}

func (c *adbVirtualDisplayController) lastActionError() error {
	c.errMu.Lock()
	defer c.errMu.Unlock()
	return c.lastActionErr
}

func (c *adbVirtualDisplayController) failAction(op string, err error) bool {
	c.setLastActionError(err)
	logger.Warn("MFW", "虚拟显示器调试动作 %s 失败 (display=%s): %v", op, c.displayID, err)
	return false
}

// resolveInputTargetLocked 在持有 inputMu 时校验 ADB 连接并懒解析/复用会话级逻辑显示器 ID 缓存。
func (c *adbVirtualDisplayController) resolveInputTargetLocked() (*ControllerInfo, string, string, int, error) {
	info, adbPath, address, err := c.cm.connectedAdbController(c.controllerID)
	if err != nil {
		return nil, "", "", 0, err
	}
	if logicalID, ok := info.virtualDisplays.getLogicalID(c.displayID); ok {
		return info, adbPath, address, logicalID, nil
	}
	logicalID, resolveErr := resolveAdbVirtualDisplayLogicalID(adbPath, address, c.displayID, &info.virtualDisplays)
	if resolveErr != nil {
		return nil, "", "", 0, resolveErr
	}
	logger.Info("MFW", "已映射 ADB 虚拟显示器逻辑 ID: sf=%s -> displayId=%d", c.displayID, logicalID)
	return info, adbPath, address, logicalID, nil
}

func (c *adbVirtualDisplayController) runAction(
	op string,
	fn func(adbPath, address string, logicalID int) error,
) bool {
	c.inputMu.Lock()
	defer c.inputMu.Unlock()
	return c.runActionLocked(op, fn)
}

func (c *adbVirtualDisplayController) runActionLocked(
	op string,
	fn func(adbPath, address string, logicalID int) error,
) bool {
	info, adbPath, address, logicalID, err := c.resolveInputTargetLocked()
	if err != nil {
		return c.failAction(op, err)
	}
	if err := fn(adbPath, address, logicalID); err != nil {
		// 动作被拒或执行失败时失效会话缓存，避免虚拟屏失效后复用陈旧逻辑 ID。
		info.virtualDisplays.invalidateLogicalID(c.displayID)
		return c.failAction(op, err)
	}
	c.setLastActionError(nil)
	c.cm.touchController(info)
	return true
}

func (c *adbVirtualDisplayController) runTouchAction(op, motion string, contact, x, y int32) bool {
	if contact != 0 {
		return c.failAction(op, fmt.Errorf("虚拟显示器纯 ADB 模式仅支持单指触控 (contact=0)，不支持 contact=%d", contact))
	}
	cx, cy := clampNonNegCoord(x), clampNonNegCoord(y)
	return c.runAction(op, func(adbPath, address string, logicalID int) error {
		if err := adbVirtualDisplayMotionEvent(adbPath, address, logicalID, motion, cx, cy); err != nil {
			return err
		}
		if motion == "DOWN" {
			c.touchActive = true
		}
		c.lastTouchX = cx
		c.lastTouchY = cy
		return nil
	})
}

func (c *adbVirtualDisplayController) Connect() bool {
	return c.base != nil && c.base.Connected()
}

func (c *adbVirtualDisplayController) Connected() bool {
	return c.base != nil && c.base.Connected()
}

func (c *adbVirtualDisplayController) RequestUUID() (string, bool) {
	if c.baseUUID != "" {
		return c.baseUUID, true
	}
	if c.base == nil {
		return "", false
	}
	uuid, err := c.base.GetUUID()
	if err != nil || uuid == "" {
		return "", false
	}
	return uuid, true
}

// GetFeature 返回 ControllerFeatureNone，由框架层按虚拟屏自身的原始截图分辨率
// 将目标分辨率坐标换算回虚拟屏原生像素坐标，避免受物理主屏尺寸影响。
func (c *adbVirtualDisplayController) GetFeature() maa.ControllerFeature {
	return maa.ControllerFeatureNone
}

func (c *adbVirtualDisplayController) Screencap() (image.Image, bool) {
	img, err := c.cm.captureVirtualDisplayImage(c.controllerID, c.displayID, nil, true)
	if err != nil {
		c.setLastScreencapError(err)
		logger.Warn("MFW", "虚拟显示器调试截图失败 (display=%s): %v", c.displayID, err)
		return nil, false
	}
	c.setLastScreencapError(nil)
	return img, true
}

func (c *adbVirtualDisplayController) StartApp(intent string) bool {
	target := strings.TrimSpace(intent)
	if err := validateAppTarget(target); err != nil {
		return c.failAction("StartApp", err)
	}
	return c.runAction("StartApp", func(adbPath, address string, logicalID int) error {
		return adbVirtualDisplayStartApp(adbPath, address, logicalID, target)
	})
}

func (c *adbVirtualDisplayController) StopApp(intent string) bool {
	if c.base == nil || !waitBaseControllerJob(c.base.PostStopApp(intent)) {
		return c.failAction("StopApp", fmt.Errorf("停止应用失败: %s", intent))
	}
	c.setLastActionError(nil)
	return true
}

func (c *adbVirtualDisplayController) Click(x, y int32) bool {
	return c.runAction("Click", func(adbPath, address string, logicalID int) error {
		return adbVirtualDisplayTap(adbPath, address, logicalID, x, y)
	})
}

func (c *adbVirtualDisplayController) Swipe(x1, y1, x2, y2, duration int32) bool {
	return c.runAction("Swipe", func(adbPath, address string, logicalID int) error {
		return adbVirtualDisplaySwipe(adbPath, address, logicalID, x1, y1, x2, y2, duration)
	})
}

func (c *adbVirtualDisplayController) TouchDown(contact, x, y, _ int32) bool {
	return c.runTouchAction("TouchDown", "DOWN", contact, x, y)
}

func (c *adbVirtualDisplayController) TouchMove(contact, x, y, _ int32) bool {
	return c.runTouchAction("TouchMove", "MOVE", contact, x, y)
}

func (c *adbVirtualDisplayController) TouchUp(contact int32) bool {
	if contact != 0 {
		return c.failAction("TouchUp", fmt.Errorf("虚拟显示器纯 ADB 模式仅支持单指触控 (contact=0)，不支持 contact=%d", contact))
	}
	c.inputMu.Lock()
	defer c.inputMu.Unlock()

	if !c.touchActive {
		return c.failAction("TouchUp", fmt.Errorf("虚拟显示器 TouchUp 缺少前序 TouchDown 坐标"))
	}
	x, y := c.lastTouchX, c.lastTouchY
	return c.runActionLocked("TouchUp", func(adbPath, address string, logicalID int) error {
		c.touchActive = false
		return adbVirtualDisplayMotionEvent(adbPath, address, logicalID, "UP", x, y)
	})
}

func (c *adbVirtualDisplayController) ClickKey(keycode int32) bool {
	if keycode < 0 {
		return c.failAction("ClickKey", fmt.Errorf("无效的按键码: %d", keycode))
	}
	return c.runAction("ClickKey", func(adbPath, address string, logicalID int) error {
		return adbVirtualDisplayKeyEvent(adbPath, address, logicalID, keycode)
	})
}

func (c *adbVirtualDisplayController) InputText(text string) bool {
	encoded, err := encodeAdbInputText(text)
	if err != nil {
		return c.failAction("InputText", err)
	}
	return c.runAction("InputText", func(adbPath, address string, logicalID int) error {
		return adbVirtualDisplayInputTextEncoded(adbPath, address, logicalID, encoded)
	})
}

func (c *adbVirtualDisplayController) KeyDown(keycode int32) bool {
	return c.failAction("KeyDown", fmt.Errorf("虚拟显示器纯 ADB 模式不支持独立的 KeyDown/KeyUp（含 LongPressKey，keycode=%d），已拦截以防误触物理主屏", keycode))
}

func (c *adbVirtualDisplayController) KeyUp(keycode int32) bool {
	return c.failAction("KeyUp", fmt.Errorf("虚拟显示器纯 ADB 模式不支持独立的 KeyDown/KeyUp（含 LongPressKey，keycode=%d），已拦截以防误触物理主屏", keycode))
}

func (c *adbVirtualDisplayController) Scroll(_, _ int32) bool {
	return c.failAction("Scroll", fmt.Errorf("虚拟显示器纯 ADB 模式不支持滚轮 Scroll 动作"))
}

func (c *adbVirtualDisplayController) RelativeMove(_, _ int32) bool {
	return c.failAction("RelativeMove", fmt.Errorf("虚拟显示器纯 ADB 模式不支持相对移动 RelativeMove 动作"))
}

func (c *adbVirtualDisplayController) Shell(cmd string, timeout int64) (string, bool) {
	if c.base == nil {
		return "", false
	}
	if !waitBaseControllerJob(c.base.PostShell(cmd, time.Duration(timeout)*time.Millisecond)) {
		return "", false
	}
	out, err := c.base.GetShellOutput()
	if err != nil {
		return "", false
	}
	c.setLastActionError(nil)
	return out, true
}

func (c *adbVirtualDisplayController) Inactive() bool {
	return true
}

func (c *adbVirtualDisplayController) GetInfo() (string, bool) {
	payload := map[string]string{
		"type":               "adb_virtual_display",
		"controller_id":      c.controllerID,
		"virtual_display_id": c.displayID,
	}
	if info, _, _, err := c.cm.connectedAdbController(c.controllerID); err == nil {
		if logicalID, ok := info.virtualDisplays.getLogicalID(c.displayID); ok {
			payload["logical_display_id"] = strconv.Itoa(logicalID)
		}
	}

	raw, err := json.Marshal(payload)
	if err != nil {
		return "{}", true
	}
	return string(raw), true
}

func waitBaseControllerJob(job *maa.Job, err error) bool {
	if err != nil || job == nil {
		return false
	}
	job.Wait()
	return job.Success()
}
