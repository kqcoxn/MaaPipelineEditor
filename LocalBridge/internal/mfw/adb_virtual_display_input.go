package mfw

import (
	"context"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"
)

const (
	adbVirtualDisplayInputTimeout    = 5 * time.Second
	adbVirtualDisplayStartAppTimeout = 8 * time.Second
	adbInputMaxStdoutBytes           = 64 * 1024
)

func clampNonNegCoord(v int32) int32 {
	if v < 0 {
		return 0
	}
	return v
}

func requireVirtualLogicalID(logicalID int) error {
	if logicalID <= 0 {
		return fmt.Errorf("非法的虚拟显示器逻辑 ID: %d（拒绝向主屏 0 发送动作）", logicalID)
	}
	return nil
}

func runAdbVirtualDisplayShell(adbPath, address string, timeout time.Duration, shellArgs ...string) (string, error) {
	return runAdbVirtualDisplayShellContext(context.Background(), adbPath, address, timeout, shellArgs...)
}

func runAdbVirtualDisplayShellContext(ctx context.Context, adbPath, address string, timeout time.Duration, shellArgs ...string) (string, error) {
	args := make([]string, 0, len(shellArgs)+1)
	args = append(args, "shell")
	args = append(args, shellArgs...)
	out, timedOut, err := runAdbCommandContext(ctx, adbPath, address, timeout, adbInputMaxStdoutBytes, args...)
	if err != nil {
		if ctx != nil && ctx.Err() != nil {
			return "", ctx.Err()
		}
		if timedOut {
			return "", fmt.Errorf("虚拟显示器 ADB 命令执行超时（%s）", timeout)
		}
		return "", fmt.Errorf("虚拟显示器 ADB 命令执行失败: %s", formatAdbError(err, out.stderr, out.stdout))
	}
	if checkErr := checkAdbShellCommandOutput(out.stdout, out.stderr); checkErr != nil {
		return "", checkErr
	}
	return string(out.stdout), nil
}

func checkAdbShellCommandOutput(stdout, stderr []byte) error {
	for _, stream := range [][]byte{stderr, stdout} {
		if len(stream) == 0 {
			continue
		}
		for rem := bytesToReadOnlyString(stream); rem != ""; {
			var line string
			line, rem, _ = strings.Cut(rem, "\n")
			trimmed := strings.TrimSpace(line)
			if trimmed == "" {
				continue
			}
			if isAdbShellErrorLine(trimmed) {
				return fmt.Errorf("虚拟显示器输入命令被设备拒绝: %s", truncateUTF8(trimmed, 200))
			}
		}
	}
	return nil
}

func isAdbShellErrorLine(trimmed string) bool {
	return hasPrefixASCIIFold(trimmed, "error:") ||
		hasPrefixASCIIFold(trimmed, "error type ") ||
		hasPrefixASCIIFold(trimmed, "usage:") ||
		hasPrefixASCIIFold(trimmed, "unknown command") ||
		hasPrefixASCIIFold(trimmed, "invalid ") ||
		hasPrefixASCIIFold(trimmed, "exception") ||
		hasPrefixASCIIFold(trimmed, "unable to ") ||
		hasPrefixASCIIFold(trimmed, "failed to ") ||
		containsASCIIFold(trimmed, "securityexception") ||
		containsASCIIFold(trimmed, "illegalargumentexception") ||
		containsASCIIFold(trimmed, "illegalstateexception") ||
		containsASCIIFold(trimmed, "numberformatexception") ||
		containsASCIIFold(trimmed, "permission denial") ||
		containsASCIIFold(trimmed, "inaccessible or not found")
}

func hasPrefixASCIIFold(s, prefix string) bool {
	return len(s) >= len(prefix) && strings.EqualFold(s[:len(prefix)], prefix)
}

func adbVirtualDisplayTap(adbPath, address string, logicalID int, x, y int32) error {
	return adbVirtualDisplayTapContext(context.Background(), adbPath, address, logicalID, x, y)
}

func adbVirtualDisplayTapContext(ctx context.Context, adbPath, address string, logicalID int, x, y int32) error {
	if err := requireVirtualLogicalID(logicalID); err != nil {
		return err
	}
	_, err := runAdbVirtualDisplayShellContext(
		ctx,
		adbPath, address, adbVirtualDisplayInputTimeout,
		"input", "-d", strconv.Itoa(logicalID),
		"tap", strconv.Itoa(int(clampNonNegCoord(x))), strconv.Itoa(int(clampNonNegCoord(y))),
	)
	return err
}

func scaleVirtualDisplayPoint(x, y, scaledW, scaledH, rawW, rawH int) (int32, int32) {
	if scaledW <= 0 || scaledH <= 0 || rawW <= 0 || rawH <= 0 || (scaledW == rawW && scaledH == rawH) {
		return clampNonNegCoord(int32(x)), clampNonNegCoord(int32(y))
	}
	rx := int(math.Floor((float64(x) + 0.5) * float64(rawW) / float64(scaledW)))
	ry := int(math.Floor((float64(y) + 0.5) * float64(rawH) / float64(scaledH)))
	rx = max(0, min(rawW-1, rx))
	ry = max(0, min(rawH-1, ry))
	return int32(rx), int32(ry)
}

// ClickAdbVirtualDisplay 将缩放画面坐标系下的点击换算回虚拟屏原生像素坐标并定向发送。
func (cm *ControllerManager) ClickAdbVirtualDisplay(
	ctx context.Context,
	controllerID string,
	virtualDisplayID string,
	x, y, width, height int,
) error {
	if ctx != nil {
		if err := ctx.Err(); err != nil {
			return err
		}
	}
	if err := ValidateVirtualDisplayID(virtualDisplayID); err != nil {
		return err
	}
	info, adbPath, address, err := cm.connectedAdbController(controllerID)
	if err != nil {
		return err
	}
	frame, ok := info.virtualDisplays.getLastFrame(virtualDisplayID)
	if !ok {
		return fmt.Errorf("请先获取设备画面")
	}
	if width <= 0 || height <= 0 || width != frame.ScaledWidth || height != frame.ScaledHeight {
		return fmt.Errorf("设备画面尺寸已变化，请刷新画面后重新点击")
	}
	if x < 0 || y < 0 || x >= width || y >= height {
		return fmt.Errorf("点击位置超出画面范围")
	}

	logicalID, err := resolveAdbVirtualDisplayLogicalIDContext(ctx, adbPath, address, virtualDisplayID, &info.virtualDisplays)
	if err != nil {
		return err
	}

	rawX, rawY := scaleVirtualDisplayPoint(x, y, frame.ScaledWidth, frame.ScaledHeight, frame.RawWidth, frame.RawHeight)
	if err := adbVirtualDisplayTapContext(ctx, adbPath, address, logicalID, rawX, rawY); err != nil {
		if ctx == nil || ctx.Err() == nil {
			info.virtualDisplays.invalidateLogicalID(virtualDisplayID)
		}
		return err
	}
	cm.touchController(info)
	return nil
}

func adbVirtualDisplaySwipe(adbPath, address string, logicalID int, x1, y1, x2, y2, duration int32) error {
	if err := requireVirtualLogicalID(logicalID); err != nil {
		return err
	}
	timeout := adbVirtualDisplayInputTimeout
	args := []string{
		"input", "-d", strconv.Itoa(logicalID),
		"swipe",
		strconv.Itoa(int(clampNonNegCoord(x1))),
		strconv.Itoa(int(clampNonNegCoord(y1))),
		strconv.Itoa(int(clampNonNegCoord(x2))),
		strconv.Itoa(int(clampNonNegCoord(y2))),
	}
	if duration > 0 {
		args = append(args, strconv.Itoa(int(duration)))
		timeout += time.Duration(duration) * time.Millisecond
	}
	_, err := runAdbVirtualDisplayShell(adbPath, address, timeout, args...)
	return err
}

func adbVirtualDisplayMotionEvent(adbPath, address string, logicalID int, action string, x, y int32) error {
	if err := requireVirtualLogicalID(logicalID); err != nil {
		return err
	}
	_, err := runAdbVirtualDisplayShell(
		adbPath, address, adbVirtualDisplayInputTimeout,
		"input", "-d", strconv.Itoa(logicalID),
		"motionevent", action,
		strconv.Itoa(int(clampNonNegCoord(x))),
		strconv.Itoa(int(clampNonNegCoord(y))),
	)
	return err
}

func adbVirtualDisplayKeyEvent(adbPath, address string, logicalID int, keycode int32) error {
	if err := requireVirtualLogicalID(logicalID); err != nil {
		return err
	}
	if keycode < 0 {
		return fmt.Errorf("无效的按键码: %d", keycode)
	}
	_, err := runAdbVirtualDisplayShell(
		adbPath, address, adbVirtualDisplayInputTimeout,
		"input", "-d", strconv.Itoa(logicalID),
		"keyevent", strconv.Itoa(int(keycode)),
	)
	return err
}

func adbVirtualDisplayInputText(adbPath, address string, logicalID int, text string) error {
	encoded, err := encodeAdbInputText(text)
	if err != nil {
		return err
	}
	return adbVirtualDisplayInputTextEncoded(adbPath, address, logicalID, encoded)
}

func adbVirtualDisplayInputTextEncoded(adbPath, address string, logicalID int, encoded string) error {
	if err := requireVirtualLogicalID(logicalID); err != nil {
		return err
	}
	_, err := runAdbVirtualDisplayShell(
		adbPath, address, adbVirtualDisplayInputTimeout,
		"input", "-d", strconv.Itoa(logicalID),
		"text", shellSingleQuote(encoded),
	)
	return err
}

func adbVirtualDisplayStartApp(adbPath, address string, logicalID int, intent string) error {
	if err := requireVirtualLogicalID(logicalID); err != nil {
		return err
	}
	target := strings.TrimSpace(intent)
	if err := validateAppTarget(target); err != nil {
		return err
	}

	component := target
	if !strings.Contains(component, "/") {
		out, err := runAdbVirtualDisplayShell(
			adbPath, address, adbVirtualDisplayStartAppTimeout,
			"cmd", "package", "resolve-activity", "--brief",
			"-c", "android.intent.category.LAUNCHER",
			shellSingleQuote(component),
		)
		if err != nil {
			return fmt.Errorf("解析应用启动入口失败: %w", err)
		}
		resolved := parseResolvedActivityComponent(out)
		if resolved == "" {
			return fmt.Errorf("未找到包 %q 的可启动 Launcher Activity", component)
		}
		component = resolved
	}

	_, err := runAdbVirtualDisplayShell(
		adbPath, address, adbVirtualDisplayStartAppTimeout,
		"am", "start", "--display", strconv.Itoa(logicalID),
		"-n", shellSingleQuote(component),
	)
	return err
}

func validateAppTarget(target string) error {
	if target == "" {
		return fmt.Errorf("启动应用的 intent 不能为空")
	}
	if target[0] == '-' {
		return fmt.Errorf("启动应用的 intent 不能以 '-' 开头: %q", target)
	}
	for i := 0; i < len(target); i++ {
		b := target[i]
		if b <= 0x20 || b == 0x7f {
			return fmt.Errorf("启动应用的 intent 包含非法空白或控制字符")
		}
	}
	return nil
}

func parseResolvedActivityComponent(output string) string {
	var component string
	for rem := output; rem != ""; {
		var line string
		line, rem, _ = strings.Cut(rem, "\n")
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.ContainsAny(trimmed, " \t") || strings.HasPrefix(trimmed, "/") {
			continue
		}
		if pkg, act, ok := strings.Cut(trimmed, "/"); ok && pkg != "" && act != "" {
			component = trimmed
		}
	}
	return component
}

// encodeAdbInputText 将 ASCII 文本编码为 Android input text 接受的格式（空格转 %s）。
func encodeAdbInputText(text string) (string, error) {
	if text == "" {
		return "", fmt.Errorf("输入文本不能为空")
	}
	var b strings.Builder
	b.Grow(len(text))
	for _, r := range text {
		if r < 0x20 || r > 0x7e {
			return "", fmt.Errorf("虚拟显示器 ADB 文本输入仅支持可见 ASCII 字符")
		}
		if r == ' ' {
			b.WriteString("%s")
			continue
		}
		b.WriteRune(r)
	}
	return b.String(), nil
}

// shellSingleQuote 使用 POSIX 单引号转义参数，供 adb shell 远端 /bin/sh 安全解析。
func shellSingleQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}
