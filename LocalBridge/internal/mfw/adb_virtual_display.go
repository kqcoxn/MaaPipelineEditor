package mfw

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"image"
	"image/png"
	"os/exec"
	"strings"
	"sync"
	"time"
	"unsafe"

	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/adbprocess"
)

const (
	adbVirtualDisplayListTimeout      = 5 * time.Second
	adbVirtualDisplayScreencapTimeout = 8 * time.Second
	adbDumpsysMaxStdoutBytes          = 8 * 1024 * 1024
	adbScreencapMaxStdoutBytes        = 32 * 1024 * 1024
	adbCommandMaxStderrBytes          = 4 * 1024
	maxVirtualDisplayIDLength         = 64
)

var (
	pngSignature      = []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}
	adbCommandRunner  = executeAdbCommand
	acquireAdbProcess = adbprocess.Acquire
	fastPNGEncoder    = png.Encoder{CompressionLevel: png.BestSpeed}
)

type adbCommandOutput struct {
	stdout          []byte
	stderr          []byte
	stdoutTruncated bool
	stderrTruncated bool
}

type limitedBuffer struct {
	mu        sync.Mutex
	buf       bytes.Buffer
	limit     int
	truncated bool
	onTrunc   func()
}

func (l *limitedBuffer) Write(p []byte) (int, error) {
	l.mu.Lock()
	rem := max(0, l.limit-l.buf.Len())
	if rem > 0 {
		_, _ = l.buf.Write(p[:min(len(p), rem)])
	}
	var trigger func()
	if len(p) > rem && !l.truncated {
		l.truncated = true
		trigger = l.onTrunc
	}
	l.mu.Unlock()

	if trigger != nil {
		trigger()
	}
	return len(p), nil
}

func (l *limitedBuffer) snapshot() ([]byte, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return append([]byte(nil), l.buf.Bytes()...), l.truncated
}

func executeAdbCommand(
	ctx context.Context,
	adbPath string,
	args []string,
	maxStdout int,
	maxStderr int,
) (adbCommandOutput, error) {
	runCtx, cancel := context.WithCancel(ctx)
	defer cancel()

	cmd := exec.CommandContext(runCtx, adbPath, args...)
	cmd.WaitDelay = 500 * time.Millisecond
	configureAdbCommand(cmd)

	outBuf := &limitedBuffer{limit: maxStdout, onTrunc: cancel}
	errBuf := &limitedBuffer{limit: maxStderr}
	cmd.Stdout = outBuf
	cmd.Stderr = errBuf

	err := cmd.Run()
	stdout, stdoutTrunc := outBuf.snapshot()
	stderr, stderrTrunc := errBuf.snapshot()
	return adbCommandOutput{
		stdout:          stdout,
		stderr:          stderr,
		stdoutTruncated: stdoutTrunc,
		stderrTruncated: stderrTrunc,
	}, err
}

func runAdbCommand(
	adbPath string,
	address string,
	timeout time.Duration,
	maxStdout int,
	args ...string,
) (adbCommandOutput, bool, error) {
	return runAdbCommandContext(context.Background(), adbPath, address, timeout, maxStdout, args...)
}

func runAdbCommandContext(
	parent context.Context,
	adbPath string,
	address string,
	timeout time.Duration,
	maxStdout int,
	args ...string,
) (adbCommandOutput, bool, error) {
	if strings.TrimSpace(adbPath) == "" || strings.TrimSpace(address) == "" {
		return adbCommandOutput{}, false, fmt.Errorf("ADB 控制器连接信息不完整")
	}
	if parent == nil {
		parent = context.Background()
	}
	if err := parent.Err(); err != nil {
		return adbCommandOutput{}, errors.Is(err, context.DeadlineExceeded), err
	}

	release := acquireAdbProcess(adbPath)
	defer release()

	ctx, cancel := context.WithTimeout(parent, timeout)
	defer cancel()

	fullArgs := append([]string{"-s", address}, args...)
	out, err := adbCommandRunner(ctx, adbPath, fullArgs, maxStdout, adbCommandMaxStderrBytes)
	timedOut := errors.Is(ctx.Err(), context.DeadlineExceeded) || errors.Is(err, context.DeadlineExceeded)
	return out, timedOut, err
}

func isValidVirtualDisplayID(id string) bool {
	if len(id) == 0 || len(id) > maxVirtualDisplayIDLength {
		return false
	}
	for i := 0; i < len(id); i++ {
		if id[i] < '0' || id[i] > '9' {
			return false
		}
	}
	return true
}

// ValidateVirtualDisplayID 校验非空 Android 虚拟显示器 ID（仅允许十进制数字）。
func ValidateVirtualDisplayID(id string) error {
	if !isValidVirtualDisplayID(id) {
		return fmt.Errorf("无效的虚拟显示器 ID: %q（仅支持十进制数字）", id)
	}
	return nil
}

// VirtualDisplayIDFromControllerOptions 从控制器选项中解析可选的 Android 虚拟显示器 ID。
func VirtualDisplayIDFromControllerOptions(options map[string]interface{}) (string, error) {
	if options == nil {
		return "", nil
	}
	for _, key := range []string{"virtualDisplayId", "virtual_display_id"} {
		raw, exists := options[key]
		if !exists || raw == nil {
			continue
		}
		strID, ok := raw.(string)
		if !ok {
			return "", fmt.Errorf("virtualDisplayId 必须是十进制字符串")
		}
		if strID == "" {
			return "", nil
		}
		if err := ValidateVirtualDisplayID(strID); err != nil {
			return "", err
		}
		return strID, nil
	}
	return "", nil
}

func listAdbVirtualDisplays(adbPath, address string) ([]AdbVirtualDisplayInfo, error) {
	entries, err := listAdbVirtualDisplayEntries(adbPath, address)
	if err != nil {
		return nil, err
	}
	return sfEntriesToInfos(entries), nil
}

func sfEntriesToInfos(entries []sfVirtualDisplayEntry) []AdbVirtualDisplayInfo {
	result := make([]AdbVirtualDisplayInfo, len(entries))
	for i := range entries {
		result[i] = entries[i].AdbVirtualDisplayInfo
	}
	return result
}

func listAdbVirtualDisplayEntries(adbPath, address string) ([]sfVirtualDisplayEntry, error) {
	return listAdbVirtualDisplayEntriesContext(context.Background(), adbPath, address)
}

func listAdbVirtualDisplayEntriesContext(ctx context.Context, adbPath, address string) ([]sfVirtualDisplayEntry, error) {
	// 完整 dumpsys SurfaceFlinger 包含 Composition Display State（提供虚拟屏实际分辨率与 layerStack）；
	// 若输出超出上限或超时，则回退到轻量的 --displays。
	out, timedOut, err := runAdbCommandContext(
		ctx,
		adbPath,
		address,
		adbVirtualDisplayListTimeout,
		adbDumpsysMaxStdoutBytes,
		"shell", "dumpsys", "SurfaceFlinger",
	)
	if ctx != nil && ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if out.stdoutTruncated || timedOut {
		out, timedOut, err = runAdbCommandContext(
			ctx,
			adbPath,
			address,
			adbVirtualDisplayListTimeout,
			adbDumpsysMaxStdoutBytes,
			"shell", "dumpsys", "SurfaceFlinger", "--displays",
		)
		if ctx != nil && ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if out.stdoutTruncated {
			return nil, fmt.Errorf("dumpsys SurfaceFlinger 输出超出大小上限，无法完整解析虚拟显示器")
		}
	}
	if err != nil {
		if timedOut {
			return nil, fmt.Errorf("枚举虚拟显示器超时（%s）", adbVirtualDisplayListTimeout)
		}
		return nil, fmt.Errorf("执行 dumpsys SurfaceFlinger 失败（依赖设备系统支持）: %s", formatAdbError(err, out.stderr, out.stdout))
	}
	return parseSurfaceFlingerVirtualDisplayEntries(bytesToReadOnlyString(out.stdout))
}

func bytesToReadOnlyString(b []byte) string {
	if len(b) == 0 {
		return ""
	}
	return unsafe.String(unsafe.SliceData(b), len(b))
}

func truncateUTF8(s string, maxBytes int) string {
	if len(s) <= maxBytes {
		return s
	}
	n := maxBytes
	for n > 0 && (s[n]&0xC0) == 0x80 {
		n--
	}
	return s[:n] + "..."
}

func captureRawAdbVirtualDisplayPNG(
	adbPath string,
	address string,
	displayID string,
) ([]byte, int, int, error) {
	if err := ValidateVirtualDisplayID(displayID); err != nil {
		return nil, 0, 0, err
	}

	out, timedOut, err := runAdbCommand(
		adbPath,
		address,
		adbVirtualDisplayScreencapTimeout,
		adbScreencapMaxStdoutBytes,
		"exec-out", "screencap", "-p", "-d", displayID,
	)
	if out.stdoutTruncated {
		return nil, 0, 0, fmt.Errorf("虚拟显示器截图数据超出大小上限")
	}
	if err != nil {
		if timedOut {
			return nil, 0, 0, fmt.Errorf("虚拟显示器截图超时（%s），请检查设备连接状态", adbVirtualDisplayScreencapTimeout)
		}
		return nil, 0, 0, fmt.Errorf(
			"虚拟显示器截图失败（目标可能已失效或受系统 screencap/FLAG_SECURE 限制）: %s",
			formatAdbError(err, out.stderr, out.stdout),
		)
	}
	if len(out.stdout) == 0 {
		if detail := formatAdbError(nil, out.stderr, nil); detail != "" {
			return nil, 0, 0, fmt.Errorf("虚拟显示器截图返回空数据（目标可能已失效，或当前 Android 版本的 screencap 不支持截取虚拟显示器）: %s", detail)
		}
		return nil, 0, 0, fmt.Errorf("虚拟显示器截图返回空数据（目标可能已失效，或当前 Android 版本的 screencap 不支持截取虚拟显示器）")
	}

	w, h, err := validatePNGBytes(out.stdout)
	if err != nil {
		if detail := formatAdbError(nil, out.stderr, out.stdout); detail != "" {
			return nil, 0, 0, fmt.Errorf("虚拟显示器截图返回无效 PNG（依赖系统 screencap 支持）: %v (%s)", err, detail)
		}
		return nil, 0, 0, fmt.Errorf("虚拟显示器截图返回无效 PNG（依赖系统 screencap 支持）: %v", err)
	}
	return out.stdout, w, h, nil
}

func captureAdbVirtualDisplayPNG(
	adbPath string,
	address string,
	displayID string,
	res *ScreenshotResolution,
	outputLongSide int32,
) ([]byte, virtualDisplayFrameGeometry, error) {
	raw, w, h, err := captureRawAdbVirtualDisplayPNG(adbPath, address, displayID)
	if err != nil {
		return nil, virtualDisplayFrameGeometry{}, err
	}

	tw, th := resolveScreenshotTargetSize(w, h, res, outputLongSide)
	geom := virtualDisplayFrameGeometry{
		RawWidth:     w,
		RawHeight:    h,
		ScaledWidth:  tw,
		ScaledHeight: th,
	}
	if tw == w && th == h {
		return raw, geom, nil
	}

	img, err := png.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, virtualDisplayFrameGeometry{}, fmt.Errorf("虚拟显示器截图 PNG 解码失败: %w", err)
	}
	var buf bytes.Buffer
	if err := fastPNGEncoder.Encode(&buf, resizeImageToSize(img, tw, th)); err != nil {
		return nil, virtualDisplayFrameGeometry{}, fmt.Errorf("虚拟显示器截图缩放编码失败: %w", err)
	}
	return buf.Bytes(), geom, nil
}

func captureAdbVirtualDisplayImage(
	adbPath string,
	address string,
	displayID string,
	res *ScreenshotResolution,
) (image.Image, error) {
	raw, w, h, err := captureRawAdbVirtualDisplayPNG(adbPath, address, displayID)
	if err != nil {
		return nil, err
	}
	img, err := png.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, fmt.Errorf("虚拟显示器截图 PNG 解码失败: %w", err)
	}
	if res == nil {
		return img, nil
	}
	tw, th := resolveScreenshotTargetSize(w, h, res, 0)
	if tw == w && th == h {
		return img, nil
	}
	return resizeImageToSize(img, tw, th), nil
}

// validatePNGBytes 校验 PNG 魔数、IHDR 尺寸及全部块边界与 IDAT/IEND 完整性。
func validatePNGBytes(raw []byte) (int, int, error) {
	if len(raw) < 33 ||
		!bytes.Equal(raw[:8], pngSignature) ||
		binary.BigEndian.Uint32(raw[8:12]) != 13 ||
		string(raw[12:16]) != "IHDR" {
		return 0, 0, fmt.Errorf("缺少有效 PNG 文件头或 IHDR 块")
	}

	w := int(binary.BigEndian.Uint32(raw[16:20]))
	h := int(binary.BigEndian.Uint32(raw[20:24]))
	if w <= 0 || h <= 0 {
		return 0, 0, fmt.Errorf("PNG 尺寸无效: %dx%d", w, h)
	}

	var hasIDAT, hasIEND bool
	for off := 8; off+12 <= len(raw); {
		next := uint64(off) + 12 + uint64(binary.BigEndian.Uint32(raw[off:off+4]))
		if next > uint64(len(raw)) {
			return 0, 0, fmt.Errorf("PNG 块数据不完整")
		}
		switch string(raw[off+4 : off+8]) {
		case "IDAT":
			hasIDAT = true
		case "IEND":
			hasIEND = true
			off = len(raw)
			continue
		}
		off = int(next)
	}
	if !hasIDAT || !hasIEND {
		return 0, 0, fmt.Errorf("PNG 缺少完整图像数据或结束块")
	}
	return w, h, nil
}

func encodePNGDataURL(raw []byte) string {
	const prefix = "data:image/png;base64,"
	buf := make([]byte, len(prefix)+base64.StdEncoding.EncodedLen(len(raw)))
	copy(buf, prefix)
	base64.StdEncoding.Encode(buf[len(prefix):], raw)
	return unsafe.String(unsafe.SliceData(buf), len(buf))
}

func formatAdbError(err error, stderr, stdout []byte) string {
	for _, b := range [][]byte{stderr, stdout} {
		if len(b) == 0 || bytes.HasPrefix(b, pngSignature) || bytes.IndexByte(b[:min(len(b), 512)], 0) >= 0 {
			continue
		}
		for rem := string(b[:min(len(b), 512)]); rem != ""; {
			var line string
			line, rem, _ = strings.Cut(rem, "\n")
			if line = strings.TrimSpace(line); line != "" {
				return truncateUTF8(line, 200)
			}
		}
	}
	if err != nil {
		return err.Error()
	}
	return ""
}
