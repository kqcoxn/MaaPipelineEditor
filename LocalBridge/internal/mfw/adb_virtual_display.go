package mfw

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"image/png"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	adbVirtualDisplayListTimeout      = 5 * time.Second
	adbVirtualDisplayScreencapTimeout = 8 * time.Second
	adbDumpsysMaxStdoutBytes          = 4 * 1024 * 1024
	adbScreencapMaxStdoutBytes        = 32 * 1024 * 1024
	adbCommandMaxStderrBytes          = 4 * 1024
	maxVirtualDisplayIDLength         = 64
)

var (
	pngSignature = []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}

	displayHeaderPattern        = regexp.MustCompile(`^(?:(Virtual)\s+)?Display\s+(\d+)\b(.*)$`)
	quotedDisplayNamePattern    = regexp.MustCompile(`(?:^|[\s,{])(?:displayName|name)\s*=\s*"([^"]*)"`)
	unquotedDisplayNamePattern  = regexp.MustCompile(`(?:^|[\s,{])(?:displayName|name)\s*=\s*([^\s,}]+)`)
	resolutionKeyValuePattern   = regexp.MustCompile(`(?i)\b(?:m?resolution|dimensions|size|framebuffer)\s*[:=]\s*\{?\s*(\d+)\s*(?:[xX×]|,\s*)\s*(\d+)\s*\}?\b`)
	widthHeightPairPattern      = regexp.MustCompile(`(?i)\b(?:display)?width\s*[:=]\s*(\d+)\b.*?\b(?:display)?height\s*[:=]\s*(\d+)\b`)
	singleWidthPattern          = regexp.MustCompile(`(?i)^\s*(?:display)?width\s*[:=]\s*(\d+)\s*,?$`)
	singleHeightPattern         = regexp.MustCompile(`(?i)^\s*(?:display)?height\s*[:=]\s*(\d+)\s*,?$`)
	rectDimensionsPattern       = regexp.MustCompile(`(?i)\b(?:m?bounds|layerStackSpaceRect|displaySpaceRect|viewport|frame)\s*[:=]\s*(?:Rect)?[\(\[]\s*0\s*,\s*0\s*(?:,|-)\s*(\d+)\s*,\s*(\d+)\s*[\)\]]`)
	genericWxHPattern           = regexp.MustCompile(`\b(\d{2,5})\s*[xX×]\s*(\d{2,5})\b`)
	explicitVirtualTruePattern  = regexp.MustCompile(`(?i)\b(?:isVirtual\s*[:=]\s*true|type\s*[:=]\s*VIRTUAL)\b`)
	explicitVirtualFalsePattern = regexp.MustCompile(`(?i)\bisVirtual\s*[:=]\s*false\b`)
)

type adbCommandOutput struct {
	stdout          []byte
	stderr          []byte
	stdoutTruncated bool
	stderrTruncated bool
}

// adbCommandRunner 便于测试注入，生产默认直接通过参数数组调用 exec.CommandContext。
var adbCommandRunner = executeAdbCommand

type limitedBuffer struct {
	buf       bytes.Buffer
	limit     int
	truncated bool
	onTrunc   func()
}

func (l *limitedBuffer) Write(p []byte) (int, error) {
	if l.limit <= 0 {
		if len(p) > 0 && !l.truncated {
			l.truncated = true
			if l.onTrunc != nil {
				l.onTrunc()
			}
		}
		return len(p), nil
	}

	remaining := l.limit - l.buf.Len()
	if remaining > 0 {
		toWrite := len(p)
		if toWrite > remaining {
			toWrite = remaining
		}
		_, _ = l.buf.Write(p[:toWrite])
	}
	if len(p) > remaining && !l.truncated {
		l.truncated = true
		if l.onTrunc != nil {
			l.onTrunc()
		}
	}
	return len(p), nil
}

func executeAdbCommand(
	ctx context.Context,
	adbPath string,
	args []string,
	maxStdout int,
	maxStderr int,
) (adbCommandOutput, error) {
	if strings.TrimSpace(adbPath) == "" {
		return adbCommandOutput{}, fmt.Errorf("ADB 路径为空")
	}

	runCtx, cancel := context.WithCancel(ctx)
	defer cancel()

	cmd := exec.CommandContext(runCtx, adbPath, args...)
	configureAdbCommand(cmd)

	stdoutBuf := &limitedBuffer{limit: maxStdout, onTrunc: cancel}
	stderrBuf := &limitedBuffer{limit: maxStderr}
	cmd.Stdout = stdoutBuf
	cmd.Stderr = stderrBuf

	err := cmd.Run()
	return adbCommandOutput{
		stdout:          stdoutBuf.buf.Bytes(),
		stderr:          stderrBuf.buf.Bytes(),
		stdoutTruncated: stdoutBuf.truncated,
		stderrTruncated: stderrBuf.truncated,
	}, err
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

func listAdbVirtualDisplays(adbPath, address string) ([]AdbVirtualDisplayInfo, error) {
	if strings.TrimSpace(adbPath) == "" || strings.TrimSpace(address) == "" {
		return nil, fmt.Errorf("ADB 控制器连接信息不完整")
	}

	ctx, cancel := context.WithTimeout(context.Background(), adbVirtualDisplayListTimeout)
	defer cancel()

	out, err := adbCommandRunner(
		ctx,
		adbPath,
		[]string{"-s", address, "shell", "dumpsys", "SurfaceFlinger", "--displays"},
		adbDumpsysMaxStdoutBytes,
		adbCommandMaxStderrBytes,
	)
	if out.stdoutTruncated {
		return nil, fmt.Errorf("dumpsys SurfaceFlinger 输出超出大小上限，无法完整解析虚拟显示器")
	}
	if err != nil {
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return nil, fmt.Errorf("枚举虚拟显示器超时（%s）", adbVirtualDisplayListTimeout)
		}
		return nil, fmt.Errorf("执行 dumpsys SurfaceFlinger 失败: %s", formatAdbError(err, out.stderr, out.stdout))
	}

	return parseSurfaceFlingerVirtualDisplays(string(out.stdout))
}

func captureAdbVirtualDisplayPNG(adbPath, address, displayID string) ([]byte, int, int, error) {
	if !isValidVirtualDisplayID(displayID) {
		return nil, 0, 0, fmt.Errorf("无效的虚拟显示器 ID: %q（仅支持十进制数字）", displayID)
	}
	if strings.TrimSpace(adbPath) == "" || strings.TrimSpace(address) == "" {
		return nil, 0, 0, fmt.Errorf("ADB 控制器连接信息不完整")
	}

	ctx, cancel := context.WithTimeout(context.Background(), adbVirtualDisplayScreencapTimeout)
	defer cancel()

	out, err := adbCommandRunner(
		ctx,
		adbPath,
		[]string{"-s", address, "exec-out", "screencap", "-p", "-d", displayID},
		adbScreencapMaxStdoutBytes,
		adbCommandMaxStderrBytes,
	)
	if out.stdoutTruncated {
		return nil, 0, 0, fmt.Errorf("虚拟显示器截图数据超出大小上限")
	}
	if err != nil {
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return nil, 0, 0, fmt.Errorf("虚拟显示器截图超时（%s），请检查设备连接状态", adbVirtualDisplayScreencapTimeout)
		}
		detail := formatAdbError(err, out.stderr, out.stdout)
		return nil, 0, 0, fmt.Errorf("虚拟显示器截图失败（目标可能已失效，请刷新虚拟显示器列表并重新选择）: %s", detail)
	}

	width, height, err := validatePNGBytes(out.stdout)
	if err != nil {
		detail := summarizeTextOutput(out.stderr)
		if detail == "" {
			detail = summarizeTextOutput(out.stdout)
		}
		if detail != "" {
			return nil, 0, 0, fmt.Errorf("虚拟显示器截图返回无效 PNG（目标可能已失效或环境不支持）: %v (%s)", err, detail)
		}
		return nil, 0, 0, fmt.Errorf("虚拟显示器截图返回无效 PNG（目标可能已失效或环境不支持）: %v", err)
	}

	return out.stdout, width, height, nil
}

func validatePNGBytes(raw []byte) (int, int, error) {
	if len(raw) < len(pngSignature) {
		return 0, 0, fmt.Errorf("输出为空或长度不足")
	}
	if !bytes.Equal(raw[:len(pngSignature)], pngSignature) {
		return 0, 0, fmt.Errorf("缺少 PNG 文件头签名")
	}

	img, err := png.Decode(bytes.NewReader(raw))
	if err != nil {
		return 0, 0, fmt.Errorf("PNG 解码失败: %w", err)
	}
	bounds := img.Bounds()
	width, height := bounds.Dx(), bounds.Dy()
	if width <= 0 || height <= 0 {
		return 0, 0, fmt.Errorf("PNG 尺寸无效: %dx%d", width, height)
	}
	return width, height, nil
}

func encodePNGDataURL(raw []byte) string {
	return "data:image/png;base64," + base64.StdEncoding.EncodeToString(raw)
}

type surfaceFlingerBlock struct {
	id            string
	headerVirtual bool
	headerRest    string
	lines         []string
}

func parseSurfaceFlingerVirtualDisplays(output string) ([]AdbVirtualDisplayInfo, error) {
	normalized := strings.ReplaceAll(output, "\r\n", "\n")
	trimmed := strings.TrimSpace(normalized)
	if trimmed == "" {
		return nil, fmt.Errorf("dumpsys SurfaceFlinger --displays 返回空输出")
	}

	rawLines := strings.Split(normalized, "\n")
	blocks := make([]surfaceFlingerBlock, 0)
	var current *surfaceFlingerBlock

	for _, line := range rawLines {
		if len(line) > 0 && line[0] != ' ' && line[0] != '\t' {
			if match := displayHeaderPattern.FindStringSubmatch(strings.TrimRight(line, " \t")); match != nil {
				if current != nil {
					blocks = append(blocks, *current)
				}
				headerRest := match[3]
				headerVirtual := strings.EqualFold(match[1], "Virtual") ||
					strings.Contains(strings.ToLower(headerRest), "(virtual)") ||
					strings.Contains(strings.ToLower(headerRest), "virtual display")
				current = &surfaceFlingerBlock{
					id:            match[2],
					headerVirtual: headerVirtual,
					headerRest:    headerRest,
					lines:         []string{line},
				}
				continue
			}
		}
		if current != nil {
			current.lines = append(current.lines, line)
		}
	}
	if current != nil {
		blocks = append(blocks, *current)
	}

	if len(blocks) == 0 {
		summary := summarizeTextOutput([]byte(trimmed))
		if summary != "" {
			return nil, fmt.Errorf("无法从 dumpsys SurfaceFlinger 输出识别显示器列表: %s", summary)
		}
		return nil, fmt.Errorf("无法从 dumpsys SurfaceFlinger 输出识别显示器列表")
	}

	seen := make(map[string]struct{})
	result := make([]AdbVirtualDisplayInfo, 0)

	for _, block := range blocks {
		if !isConfirmedVirtualBlock(block) {
			continue
		}
		if !isValidVirtualDisplayID(block.id) {
			return nil, fmt.Errorf("解析到无效的虚拟显示器 ID: %q", block.id)
		}
		if _, exists := seen[block.id]; exists {
			continue
		}
		seen[block.id] = struct{}{}

		name := extractDisplayName(block)
		width, height := extractDisplayDimensions(block)
		result = append(result, AdbVirtualDisplayInfo{
			ID:     block.id,
			Name:   name,
			Width:  width,
			Height: height,
		})
	}

	return result, nil
}

func isConfirmedVirtualBlock(block surfaceFlingerBlock) bool {
	body := strings.Join(block.lines, "\n")
	if explicitVirtualFalsePattern.MatchString(body) {
		return false
	}
	if block.headerVirtual {
		return true
	}
	return explicitVirtualTruePattern.MatchString(body)
}

func extractDisplayName(block surfaceFlingerBlock) string {
	for _, line := range block.lines {
		if match := quotedDisplayNamePattern.FindStringSubmatch(line); match != nil {
			return strings.TrimSpace(match[1])
		}
	}
	for _, line := range block.lines {
		if match := unquotedDisplayNamePattern.FindStringSubmatch(line); match != nil {
			candidate := strings.TrimSpace(match[1])
			if candidate != "" && candidate != `""` {
				return candidate
			}
		}
	}
	return ""
}

func extractDisplayDimensions(block surfaceFlingerBlock) (int, int) {
	// 1. 优先从 activeMode / activeConfig 所在行解析
	for _, line := range block.lines {
		lower := strings.ToLower(line)
		if strings.Contains(lower, "activemode") || strings.Contains(lower, "activeconfig") || strings.Contains(lower, "active mode") {
			if w, h, ok := parseDimensionFromLine(line, true); ok {
				return w, h
			}
		}
	}

	// 2. 其次查找显式 resolution / dimensions / size / framebuffer / width+height 字段
	for _, line := range block.lines {
		if w, h, ok := parseDimensionFromLine(line, false); ok {
			return w, h
		}
	}

	// 3. 兜底匹配分行 width/height 或 rect / bounds 字段
	var foundW, foundH int
	for _, line := range block.lines {
		if foundW == 0 {
			if match := singleWidthPattern.FindStringSubmatch(line); match != nil {
				if v, err := strconv.Atoi(match[1]); err == nil && v > 0 {
					foundW = v
				}
			}
		}
		if foundH == 0 {
			if match := singleHeightPattern.FindStringSubmatch(line); match != nil {
				if v, err := strconv.Atoi(match[1]); err == nil && v > 0 {
					foundH = v
				}
			}
		}
		if foundW > 0 && foundH > 0 {
			return foundW, foundH
		}
	}
	for _, line := range block.lines {
		if match := rectDimensionsPattern.FindStringSubmatch(line); match != nil {
			if w, h, ok := parsePositiveDimensionPair(match[1], match[2]); ok {
				return w, h
			}
		}
	}

	return 0, 0
}

func parseDimensionFromLine(line string, allowGenericWxH bool) (int, int, bool) {
	if match := resolutionKeyValuePattern.FindStringSubmatch(line); match != nil {
		if w, h, ok := parsePositiveDimensionPair(match[1], match[2]); ok {
			return w, h, true
		}
	}
	if match := widthHeightPairPattern.FindStringSubmatch(line); match != nil {
		if w, h, ok := parsePositiveDimensionPair(match[1], match[2]); ok {
			return w, h, true
		}
	}
	if allowGenericWxH {
		if match := genericWxHPattern.FindStringSubmatch(line); match != nil {
			if w, h, ok := parsePositiveDimensionPair(match[1], match[2]); ok {
				return w, h, true
			}
		}
	}
	return 0, 0, false
}

func parsePositiveDimensionPair(wStr, hStr string) (int, int, bool) {
	w, errW := strconv.Atoi(wStr)
	h, errH := strconv.Atoi(hStr)
	if errW != nil || errH != nil || w <= 0 || h <= 0 {
		return 0, 0, false
	}
	return w, h, true
}

func formatAdbError(err error, stderr, stdout []byte) string {
	if msg := summarizeTextOutput(stderr); msg != "" {
		return msg
	}
	if msg := summarizeTextOutput(stdout); msg != "" {
		return msg
	}
	if err != nil {
		return err.Error()
	}
	return "未知错误"
}

func summarizeTextOutput(raw []byte) string {
	if len(raw) == 0 || bytes.HasPrefix(raw, pngSignature) {
		return ""
	}
	// 仅在看起来是文本时截取首行摘要
	sample := raw
	if len(sample) > 512 {
		sample = sample[:512]
	}
	for _, b := range sample {
		if b == 0 {
			return ""
		}
	}
	text := strings.TrimSpace(string(sample))
	if text == "" {
		return ""
	}
	text = strings.ReplaceAll(text, "\r\n", "\n")
	lines := strings.Split(text, "\n")
	for _, line := range lines {
		line = strings.TrimSpace(line)
		if line != "" {
			if len(line) > 200 {
				return line[:200] + "..."
			}
			return line
		}
	}
	return ""
}
