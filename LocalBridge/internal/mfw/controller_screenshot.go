package mfw

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"image"
	"image/png"
	"time"

	maa "github.com/MaaXYZ/maa-framework-go/v4"
)

type screenshotCaptureOutcome struct {
	image     image.Image
	failure   string
	err       error
	timestamp string
}

func (cm *ControllerManager) SetScreenshotResolution(controllerID string, resolution ScreenshotResolution) error {
	info, ctrl, err := cm.screenshotController(controllerID)
	if err != nil {
		return err
	}

	info.screenshotGate.acquireActiveOperation()
	defer info.screenshotGate.finishActiveOperation()
	return ApplyScreenshotResolution(ctrl, resolution)
}

func (cm *ControllerManager) Screencap(req *ScreencapRequest) (*ScreencapResult, error) {
	if req.VirtualDisplayID != "" {
		return cm.virtualDisplayScreencap(req)
	}

	info, ctrl, err := cm.screenshotController(req.ControllerID)
	if err != nil {
		return nil, err
	}

	if req.Background {
		return cm.backgroundScreencap(info, ctrl, req)
	}
	return cm.activeScreencap(info, ctrl, req)
}

func (cm *ControllerManager) virtualDisplayScreencap(req *ScreencapRequest) (*ScreencapResult, error) {
	rawPNG, width, height, err := cm.captureVirtualDisplayPNG(
		req.ControllerID,
		req.VirtualDisplayID,
		req.Resolution,
		req.OutputLongSide,
		req.Background,
	)
	if err != nil {
		return nil, err
	}
	return &ScreencapResult{
		ControllerID: req.ControllerID,
		Success:      true,
		ImageData:    encodePNGDataURL(rawPNG),
		Width:        width,
		Height:       height,
		Timestamp:    time.Now().Format(time.RFC3339),
	}, nil
}

func (cm *ControllerManager) backgroundScreencap(
	info *ControllerInfo,
	ctrl *maa.Controller,
	req *ScreencapRequest,
) (*ScreencapResult, error) {
	flight, ok := info.screenshotGate.beginBackground()
	if !ok {
		return nil, ErrScreencapSkipped
	}

	outcome := executeScreencap(ctrl, req)
	cm.touchController(info)
	if claimed := info.screenshotGate.finishBackground(flight, outcome); claimed {
		return nil, ErrScreencapSkipped
	}
	return buildScreencapResult(req, outcome)
}

func (cm *ControllerManager) activeScreencap(
	info *ControllerInfo,
	ctrl *maa.Controller,
	req *ScreencapRequest,
) (*ScreencapResult, error) {
	mode, flight := info.screenshotGate.beginActive()
	switch mode {
	case screenshotAcquireRejected:
		return nil, ErrScreencapBusy
	case screenshotAcquireTakeover:
		<-flight.done
		defer info.screenshotGate.finishActive()
		if req.Resolution != nil {
			outcome := executeScreencap(ctrl, req)
			cm.touchController(info)
			return buildScreencapResult(req, outcome)
		}
		return buildScreencapResult(req, flight.outcome)
	case screenshotAcquireOwned:
		outcome := executeScreencap(ctrl, req)
		cm.touchController(info)
		info.screenshotGate.finishActive()
		return buildScreencapResult(req, outcome)
	default:
		return nil, ErrScreencapBusy
	}
}

// CaptureImage serves active screenshot consumers that need the decoded image.
func (cm *ControllerManager) CaptureImage(controllerID string, force bool) (image.Image, error) {
	return cm.CaptureImageWithOptions(controllerID, force, nil, "")
}

// CaptureImageWithOptions 获取解码后的截图，支持可选截图分辨率和 ADB 虚拟显示器目标。
func (cm *ControllerManager) CaptureImageWithOptions(
	controllerID string,
	force bool,
	res *ScreenshotResolution,
	virtualDisplayID string,
) (image.Image, error) {
	if virtualDisplayID != "" {
		return cm.captureVirtualDisplayImage(controllerID, virtualDisplayID, res, false)
	}

	info, ctrl, err := cm.screenshotController(controllerID)
	if err != nil {
		return nil, err
	}

	mode, flight := info.screenshotGate.beginActive()
	switch mode {
	case screenshotAcquireRejected:
		return nil, ErrScreencapBusy
	case screenshotAcquireTakeover:
		<-flight.done
		defer info.screenshotGate.finishActive()
		// 显式指定截图分辨率时不能直接复用无分辨率约束的后台帧，在已独占门锁下应用分辨率并刷新一帧。
		if res != nil {
			return cm.captureFreshWithResolution(info, ctrl, *res)
		}
		return imageFromScreencapOutcome(flight.outcome)
	case screenshotAcquireOwned:
		defer info.screenshotGate.finishActive()
		if res != nil {
			return cm.captureFreshWithResolution(info, ctrl, *res)
		}
		outcome := cachedOrFreshScreenshot(ctrl, force)
		cm.touchController(info)
		return imageFromScreencapOutcome(outcome)
	default:
		return nil, ErrScreencapBusy
	}
}

// CapturePNGWithOptions 获取 PNG 编码后的截图与尺寸；虚拟屏原尺寸命中时直出原始 PNG 字节流避免多余编解码。
func (cm *ControllerManager) CapturePNGWithOptions(
	controllerID string,
	force bool,
	res *ScreenshotResolution,
	virtualDisplayID string,
) ([]byte, image.Rectangle, error) {
	if virtualDisplayID != "" {
		rawPNG, w, h, err := cm.captureVirtualDisplayPNG(controllerID, virtualDisplayID, res, 0, false)
		if err != nil {
			return nil, image.Rectangle{}, err
		}
		return rawPNG, image.Rect(0, 0, w, h), nil
	}

	img, err := cm.CaptureImageWithOptions(controllerID, force, res, "")
	if err != nil {
		return nil, image.Rectangle{}, err
	}
	var buf bytes.Buffer
	if err := fastPNGEncoder.Encode(&buf, img); err != nil {
		return nil, image.Rectangle{}, fmt.Errorf("编码截图 PNG 失败: %w", err)
	}
	return buf.Bytes(), img.Bounds(), nil
}

func (cm *ControllerManager) captureFreshWithResolution(
	info *ControllerInfo,
	ctrl *maa.Controller,
	res ScreenshotResolution,
) (image.Image, error) {
	if err := ApplyScreenshotResolution(ctrl, res); err != nil {
		return nil, err
	}
	outcome := captureControllerImage(ctrl, true)
	cm.touchController(info)
	return imageFromScreencapOutcome(outcome)
}

// LastVirtualDisplayResolution 返回指定虚拟显示器最近一次全尺寸截帧时使用的分辨率配置。
func (cm *ControllerManager) LastVirtualDisplayResolution(controllerID, virtualDisplayID string) (ScreenshotResolution, bool) {
	info, _, _, err := cm.connectedAdbController(controllerID)
	if err != nil {
		return ScreenshotResolution{}, false
	}
	frame, ok := info.virtualDisplays.getLastFrame(virtualDisplayID)
	if !ok || frame.Resolution == nil {
		return ScreenshotResolution{}, false
	}
	return *frame.Resolution, true
}

func (cm *ControllerManager) captureVirtualDisplayPNG(
	controllerID string,
	virtualDisplayID string,
	res *ScreenshotResolution,
	outputLongSide int32,
	background bool,
) ([]byte, int, int, error) {
	info, adbPath, address, err := cm.connectedAdbController(controllerID)
	if err != nil {
		return nil, 0, 0, err
	}
	if !info.virtualScreencapMu.TryLock() {
		if background {
			return nil, 0, 0, ErrScreencapSkipped
		}
		return nil, 0, 0, ErrScreencapBusy
	}
	defer info.virtualScreencapMu.Unlock()

	rawPNG, geom, err := captureAdbVirtualDisplayPNG(adbPath, address, virtualDisplayID, res, outputLongSide)
	if err != nil {
		return nil, 0, 0, err
	}
	if outputLongSide <= 0 {
		info.virtualDisplays.setLastFrame(virtualDisplayID, geom, res)
	}
	cm.touchController(info)
	return rawPNG, geom.ScaledWidth, geom.ScaledHeight, nil
}

func (cm *ControllerManager) captureVirtualDisplayImage(
	controllerID string,
	virtualDisplayID string,
	res *ScreenshotResolution,
	waitOnBusy bool,
) (image.Image, error) {
	info, adbPath, address, err := cm.connectedAdbController(controllerID)
	if err != nil {
		return nil, err
	}
	if waitOnBusy {
		info.virtualScreencapMu.Lock()
	} else if !info.virtualScreencapMu.TryLock() {
		return nil, ErrScreencapBusy
	}
	defer info.virtualScreencapMu.Unlock()

	img, err := captureAdbVirtualDisplayImage(adbPath, address, virtualDisplayID, res)
	if err != nil {
		return nil, err
	}
	cm.touchController(info)
	return img, nil
}

func (cm *ControllerManager) screenshotController(controllerID string) (*ControllerInfo, *maa.Controller, error) {
	cm.mu.RLock()
	info, exists := cm.controllers[controllerID]
	cm.mu.RUnlock()

	if !exists {
		return nil, nil, ErrControllerNotFound
	}
	if !info.Connected {
		return nil, nil, ErrNotConnected
	}
	ctrl, ok := info.Controller.(*maa.Controller)
	if !ok || ctrl == nil {
		return nil, nil, ErrNotConnected
	}
	return info, ctrl, nil
}

func executeScreencap(ctrl *maa.Controller, req *ScreencapRequest) screenshotCaptureOutcome {
	if req.Resolution != nil {
		if err := ApplyScreenshotResolution(ctrl, *req.Resolution); err != nil {
			return screenshotCaptureOutcome{err: err, timestamp: time.Now().Format(time.RFC3339)}
		}
	}
	return captureControllerImage(ctrl, !req.UseCache)
}

func cachedOrFreshScreenshot(ctrl *maa.Controller, force bool) screenshotCaptureOutcome {
	if !force {
		if outcome := captureControllerImage(ctrl, false); outcome.image != nil {
			return outcome
		}
	}
	return captureControllerImage(ctrl, true)
}

func captureControllerImage(ctrl *maa.Controller, refresh bool) screenshotCaptureOutcome {
	if refresh {
		job, postErr := ctrl.PostScreencap()
		if postErr != nil {
			return screenshotCaptureOutcome{
				err:       NewMFWError(ErrCodeOperationFail, "failed to post screencap", map[string]interface{}{"reason": postErr.Error()}),
				timestamp: time.Now().Format(time.RFC3339),
			}
		}
		job.Wait()
		if !job.Success() {
			return screenshotCaptureOutcome{
				failure:   "screencap job failed",
				timestamp: time.Now().Format(time.RFC3339),
			}
		}
	}

	img, err := ctrl.CacheImage()
	if err != nil || img == nil {
		return screenshotCaptureOutcome{
			failure:   "no image captured",
			timestamp: time.Now().Format(time.RFC3339),
		}
	}
	return screenshotCaptureOutcome{
		image:     img,
		timestamp: time.Now().Format(time.RFC3339),
	}
}

func buildScreencapResult(req *ScreencapRequest, outcome screenshotCaptureOutcome) (*ScreencapResult, error) {
	if outcome.err != nil {
		return nil, outcome.err
	}
	if outcome.failure != "" {
		return &ScreencapResult{
			ControllerID: req.ControllerID,
			Success:      false,
			Error:        outcome.failure,
			Timestamp:    outcome.timestamp,
		}, nil
	}

	img := resizeImageToLongSide(outcome.image, req.OutputLongSide)
	var buffer bytes.Buffer
	if err := png.Encode(&buffer, img); err != nil {
		return nil, NewMFWError(ErrCodeOperationFail, "failed to encode image", nil)
	}

	bounds := img.Bounds()
	return &ScreencapResult{
		ControllerID: req.ControllerID,
		Success:      true,
		ImageData:    "data:image/png;base64," + base64.StdEncoding.EncodeToString(buffer.Bytes()),
		Width:        bounds.Dx(),
		Height:       bounds.Dy(),
		Timestamp:    outcome.timestamp,
	}, nil
}

func imageFromScreencapOutcome(outcome screenshotCaptureOutcome) (image.Image, error) {
	if outcome.err != nil {
		return nil, outcome.err
	}
	switch outcome.failure {
	case "screencap job failed":
		return nil, fmt.Errorf("截图失败")
	case "no image captured":
		return nil, fmt.Errorf("读取截图缓存失败")
	case "":
		return outcome.image, nil
	default:
		return nil, fmt.Errorf("%s", outcome.failure)
	}
}
