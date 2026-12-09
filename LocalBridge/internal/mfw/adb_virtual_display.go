package mfw

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"image/png"
	"os/exec"
	"strconv"
	"strings"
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
	stdout, stderr                   []byte
	stdoutTruncated, stderrTruncated bool
}

type limitedBuffer struct {
	buf       bytes.Buffer
	limit     int
	truncated bool
	onTrunc   func()
}

func (l *limitedBuffer) Write(p []byte) (int, error) {
	rem := max(0, l.limit-l.buf.Len())
	if rem > 0 {
		_, _ = l.buf.Write(p[:min(len(p), rem)])
	}
	if len(p) > rem && !l.truncated {
		l.truncated = true
		if l.onTrunc != nil {
			l.onTrunc()
		}
	}
	return len(p), nil
}

func executeAdbCommand(ctx context.Context, adbPath string, args []string, maxStdout, maxStderr int) (adbCommandOutput, error) {
	runCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	cmd := exec.CommandContext(runCtx, adbPath, args...)
	cmd.WaitDelay = 500 * time.Millisecond
	configureAdbCommand(cmd)
	outBuf, errBuf := &limitedBuffer{limit: maxStdout, onTrunc: cancel}, &limitedBuffer{limit: maxStderr}
	cmd.Stdout, cmd.Stderr = outBuf, errBuf
	err := cmd.Run()
	return adbCommandOutput{outBuf.buf.Bytes(), errBuf.buf.Bytes(), outBuf.truncated, errBuf.truncated}, err
}

func runAdbCommand(adbPath, address string, timeout time.Duration, maxStdout int, args ...string) (adbCommandOutput, bool, error) {
	if strings.TrimSpace(adbPath) == "" || strings.TrimSpace(address) == "" {
		return adbCommandOutput{}, false, fmt.Errorf("ADB 控制器连接信息不完整")
	}
	release := acquireAdbProcess(adbPath)
	defer release()
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	out, err := adbCommandRunner(ctx, adbPath, append([]string{"-s", address}, args...), maxStdout, adbCommandMaxStderrBytes)
	return out, errors.Is(ctx.Err(), context.DeadlineExceeded), err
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
	// 完整 dumpsys SurfaceFlinger 包含 Composition Display State（提供虚拟屏实际分辨率）；若超出上限则回退到 --displays。
	out, timedOut, err := runAdbCommand(adbPath, address, adbVirtualDisplayListTimeout, adbDumpsysMaxStdoutBytes, "shell", "dumpsys", "SurfaceFlinger")
	if out.stdoutTruncated {
		out, timedOut, err = runAdbCommand(adbPath, address, adbVirtualDisplayListTimeout, adbDumpsysMaxStdoutBytes, "shell", "dumpsys", "SurfaceFlinger", "--displays")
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
	return parseSurfaceFlingerVirtualDisplays(string(out.stdout))
}

func captureAdbVirtualDisplayPNG(adbPath, address, displayID string, res *ScreenshotResolution, outputLongSide int32) ([]byte, int, int, error) {
	if !isValidVirtualDisplayID(displayID) {
		return nil, 0, 0, fmt.Errorf("无效的虚拟显示器 ID: %q（仅支持十进制数字）", displayID)
	}
	out, timedOut, err := runAdbCommand(adbPath, address, adbVirtualDisplayScreencapTimeout, adbScreencapMaxStdoutBytes, "exec-out", "screencap", "-p", "-d", displayID)
	if out.stdoutTruncated {
		return nil, 0, 0, fmt.Errorf("虚拟显示器截图数据超出大小上限")
	}
	if err != nil {
		if timedOut {
			return nil, 0, 0, fmt.Errorf("虚拟显示器截图超时（%s），请检查设备连接状态", adbVirtualDisplayScreencapTimeout)
		}
		return nil, 0, 0, fmt.Errorf("虚拟显示器截图失败（目标可能已失效或受系统 screencap/FLAG_SECURE 限制）: %s", formatAdbError(err, out.stderr, out.stdout))
	}
	if len(out.stdout) == 0 {
		if d := formatAdbError(nil, out.stderr, nil); d != "" {
			return nil, 0, 0, fmt.Errorf("虚拟显示器截图返回空数据（目标可能已失效，或当前 Android 版本的 screencap 不支持截取虚拟显示器）: %s", d)
		}
		return nil, 0, 0, fmt.Errorf("虚拟显示器截图返回空数据（目标可能已失效，或当前 Android 版本的 screencap 不支持截取虚拟显示器）")
	}
	w, h, err := validatePNGBytes(out.stdout)
	if err != nil {
		if d := formatAdbError(nil, out.stderr, out.stdout); d != "" {
			return nil, 0, 0, fmt.Errorf("虚拟显示器截图返回无效 PNG（依赖系统 screencap 支持）: %v (%s)", err, d)
		}
		return nil, 0, 0, fmt.Errorf("虚拟显示器截图返回无效 PNG（依赖系统 screencap 支持）: %v", err)
	}
	tw, th := resolveScreenshotTargetSize(w, h, res, outputLongSide)
	if tw == w && th == h {
		return out.stdout, w, h, nil
	}
	img, err := png.Decode(bytes.NewReader(out.stdout))
	if err != nil {
		return nil, 0, 0, fmt.Errorf("虚拟显示器截图 PNG 解码失败: %w", err)
	}
	var buf bytes.Buffer
	if err := fastPNGEncoder.Encode(&buf, resizeImageToSize(img, tw, th)); err != nil {
		return nil, 0, 0, fmt.Errorf("虚拟显示器截图缩放编码失败: %w", err)
	}
	return buf.Bytes(), tw, th, nil
}

// validatePNGBytes 校验 PNG 魔数、IHDR 尺寸及全部块边界与 IDAT/IEND 完整性。
func validatePNGBytes(raw []byte) (int, int, error) {
	if len(raw) < 33 || !bytes.Equal(raw[:8], pngSignature) || binary.BigEndian.Uint32(raw[8:12]) != 13 || string(raw[12:16]) != "IHDR" {
		return 0, 0, fmt.Errorf("缺少有效 PNG 文件头或 IHDR 块")
	}
	w, h := int(binary.BigEndian.Uint32(raw[16:20])), int(binary.BigEndian.Uint32(raw[20:24]))
	if w <= 0 || h <= 0 {
		return 0, 0, fmt.Errorf("PNG 尺寸无效: %dx%d", w, h)
	}
	var hasIDAT, hasIEND bool
	for off := 8; off+12 <= len(raw); {
		next := uint64(off) + 12 + uint64(binary.BigEndian.Uint32(raw[off:off+4]))
		if next > uint64(len(raw)) {
			return 0, 0, fmt.Errorf("PNG 块数据不完整")
		}
		if typ := string(raw[off+4 : off+8]); typ == "IDAT" {
			hasIDAT = true
		} else if typ == "IEND" {
			hasIEND = true
			break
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
				if len(line) > 200 {
					return line[:200] + "..."
				}
				return line
			}
		}
	}
	if err != nil {
		return err.Error()
	}
	return ""
}

func parseSurfaceFlingerVirtualDisplays(output string) ([]AdbVirtualDisplayInfo, error) {
	result, blocks, curID, curVHead, curHeadName, curStart := []AdbVirtualDisplayInfo{}, 0, "", false, "", -1
	flush := func(end int) error {
		if curStart < 0 {
			return nil
		}
		info, ok, err := parseSFBlock(curID, curVHead, curHeadName, output[curStart:end])
		if err != nil || !ok {
			return err
		}
		for i := range result {
			if result[i].ID == curID {
				if result[i].Name == "" && info.Name != "" {
					result[i].Name = info.Name
				}
				if (result[i].Width == 0 || result[i].Height == 0) && info.Width > 0 && info.Height > 0 {
					result[i].Width, result[i].Height = info.Width, info.Height
				}
				return nil
			}
		}
		result = append(result, info)
		return nil
	}
	for pos := 0; pos < len(output); {
		nl := strings.IndexByte(output[pos:], '\n')
		lineEnd := len(output)
		if nl >= 0 {
			lineEnd = pos + nl
		}
		if line := strings.TrimSuffix(output[pos:lineEnd], "\r"); len(line) > 0 && line[0] != ' ' && line[0] != '\t' {
			if id, vHead, headName, ok := parseSFHeader(line); ok {
				if err := flush(pos); err != nil {
					return nil, err
				}
				blocks++
				curID, curVHead, curHeadName, curStart = id, vHead, headName, pos
			}
		}
		pos = lineEnd + 1
	}
	if err := flush(len(output)); err != nil {
		return nil, err
	}
	if blocks == 0 {
		if strings.TrimSpace(output) == "" {
			return nil, fmt.Errorf("dumpsys SurfaceFlinger --displays 返回空输出")
		}
		return nil, fmt.Errorf("无法从 dumpsys SurfaceFlinger 输出识别显示器列表（依赖 Android 系统支持）: %s", formatAdbError(nil, []byte(output), nil))
	}
	return result, nil
}

func parseSFHeader(line string) (string, bool, string, bool) {
	s, vHead := line, false
	if len(s) > 8 && strings.EqualFold(s[:7], "virtual") && (s[7] == ' ' || s[7] == '\t') {
		vHead, s = true, strings.TrimLeft(s[8:], " \t")
	}
	if !strings.HasPrefix(s, "Display") || len(s) <= 8 || (s[7] != ' ' && s[7] != '\t') {
		return "", false, "", false
	}
	s = strings.TrimLeft(s[8:], " \t")
	n := 0
	for n < len(s) && s[n] >= '0' && s[n] <= '9' {
		n++
	}
	if n == 0 || (n < len(s) && isWordByte(s[n])) {
		return "", false, "", false
	}
	rest := s[n:]
	low := strings.ToLower(rest)
	isVirt := vHead || strings.Contains(low, "(virtual)") || strings.Contains(low, "(virtual,") || strings.Contains(low, "virtual display")
	headName := ""
	if isVirt && strings.Contains(low, "(virtual,") {
		if _, after, ok := strings.Cut(rest, `"`); ok {
			if q, _, ok := strings.Cut(after, `"`); ok {
				headName = strings.TrimSpace(q)
			}
		}
	}
	return s[:n], isVirt, headName, true
}

func parseSFBlock(id string, vHead bool, headName, body string) (AdbVirtualDisplayInfo, bool, error) {
	var qName, uName string
	var dims [4][2]int // 0:active 1:kv 2:single 3:rect
	vTrue := vHead
	for rem := body; rem != ""; {
		var line string
		line, rem, _ = strings.Cut(rem, "\n")
		if strings.Contains(line, "- Output Layer ") {
			break
		}
		isActive := containsAnyFold(line, "activemode", "activeconfig", "active mode")
		var lw, lh int
		for i := 0; i < len(line); {
			if !isAlphaByte(line[i]) {
				i++
				continue
			}
			st := i
			for i < len(line) && isWordByte(line[i]) {
				i++
			}
			key, rest := line[st:i], strings.TrimLeft(line[i:], " \t")
			if len(rest) == 0 || (rest[0] != '=' && rest[0] != ':') {
				continue
			}
			sep, val := rest[0], strings.TrimLeft(rest[1:], " \t")
			switch {
			case strings.EqualFold(key, "isvirtual"):
				if hasWordFold(val, "false") {
					return AdbVirtualDisplayInfo{}, false, nil
				}
				vTrue = vTrue || hasWordFold(val, "true")
			case strings.EqualFold(key, "type") && hasWordFold(val, "virtual"):
				vTrue = true
			case sep == '=' && (key == "name" || key == "displayName"):
				if strings.HasPrefix(val, `"`) {
					if q, _, ok := strings.Cut(val[1:], `"`); ok && qName == "" {
						qName = strings.TrimSpace(q)
					}
				} else if uName == "" {
					tok := val
					if idx := strings.IndexAny(val, " \t,}\r"); idx >= 0 {
						tok = val[:idx]
					}
					if c := strings.TrimSpace(tok); c != "" && c != `""` {
						uName = c
					}
				}
			case eqAnyFold(key, "resolution", "mresolution", "dimensions", "size", "framebuffer"):
				if w, h := parsePair(strings.TrimLeft(strings.TrimLeft(val, "{["), " \t")); w > 0 {
					setDimSlot(&dims, isActive, w, h)
				}
			case eqAnyFold(key, "width", "displaywidth", "height", "displayheight"):
				if v, n := scanPosInt(val); n > 0 && (n == len(val) || !isWordByte(val[n])) {
					if key[len(key)-1]|0x20 == 'h' {
						lw = v
						if dims[2][0] == 0 {
							dims[2][0] = v
						}
					} else {
						lh = v
						if dims[2][1] == 0 {
							dims[2][1] = v
						}
					}
				}
			case dims[3][0] == 0 && eqAnyFold(key, "bounds", "mbounds", "layerstackspacerect", "displayspacerect", "viewport", "frame"):
				if w, h := parseRect(val); w > 0 {
					dims[3] = [2]int{w, h}
				}
			}
		}
		if lw > 0 && lh > 0 {
			setDimSlot(&dims, isActive, lw, lh)
		}
		if isActive && dims[0][0] == 0 {
			for i := 0; i < len(line); i++ {
				if line[i] >= '0' && line[i] <= '9' && (i == 0 || !isWordByte(line[i-1])) {
					if w, h := parsePair(line[i:]); w >= 10 && h >= 10 {
						dims[0] = [2]int{w, h}
						break
					}
				}
			}
		}
	}
	if !vTrue {
		return AdbVirtualDisplayInfo{}, false, nil
	}
	if !isValidVirtualDisplayID(id) {
		return AdbVirtualDisplayInfo{}, false, fmt.Errorf("解析到无效的虚拟显示器 ID: %q", id)
	}
	name, w, h := qName, 0, 0
	if name == "" {
		name = uName
	}
	if name == "" {
		name = headName
	}
	for _, p := range dims {
		if p[0] > 0 && p[1] > 0 {
			w, h = p[0], p[1]
			break
		}
	}
	return AdbVirtualDisplayInfo{ID: id, Name: name, Width: w, Height: h}, true, nil
}

func setDimSlot(dims *[4][2]int, active bool, w, h int) {
	slot := 1
	if active {
		slot = 0
	}
	if dims[slot][0] == 0 {
		dims[slot] = [2]int{w, h}
	}
}

func parsePair(s string) (int, int) {
	w, n1 := scanPosInt(s)
	if n1 == 0 {
		return 0, 0
	}
	r := s[n1:]
	if len(r) > 0 && (r[0] == ' ' || r[0] == '\t') {
		r = strings.TrimLeft(r, " \t")
		if len(r) > 0 && (r[0] == 'x' || r[0] == 'X' || r[0] == ',') {
			r = strings.TrimLeft(r[1:], " \t")
		} else if strings.HasPrefix(r, "×") {
			r = strings.TrimLeft(r[len("×"):], " \t")
		}
	} else if len(r) > 0 && (r[0] == 'x' || r[0] == 'X' || r[0] == ',') {
		r = strings.TrimLeft(r[1:], " \t")
	} else if strings.HasPrefix(r, "×") {
		r = strings.TrimLeft(r[len("×"):], " \t")
	} else {
		return 0, 0
	}
	if h, n2 := scanPosInt(r); n2 > 0 && (n2 == len(r) || !isWordByte(r[n2])) {
		return w, h
	}
	return 0, 0
}

func parseRect(v string) (int, int) {
	if len(v) >= 4 && strings.EqualFold(v[:4], "rect") {
		v = v[4:]
	}
	end := strings.IndexAny(v, ")]")
	if len(v) == 0 || (v[0] != '(' && v[0] != '[') || end < 0 {
		return 0, 0
	}
	p := strings.FieldsFunc(v[1:end], func(r rune) bool { return r == ',' || r == '-' || r == ' ' || r == '\t' })
	if len(p) != 4 || p[0] != "0" || p[1] != "0" {
		return 0, 0
	}
	w, ew := strconv.Atoi(p[2])
	h, eh := strconv.Atoi(p[3])
	if ew != nil || eh != nil || w <= 0 || h <= 0 {
		return 0, 0
	}
	return w, h
}

func scanPosInt(s string) (int, int) {
	v, i := 0, 0
	for i < len(s) && s[i] >= '0' && s[i] <= '9' && i < 9 {
		v, i = v*10+int(s[i]-'0'), i+1
	}
	if i == 0 || v <= 0 {
		return 0, 0
	}
	return v, i
}

func eqAnyFold(s string, targets ...string) bool {
	for _, t := range targets {
		if strings.EqualFold(s, t) {
			return true
		}
	}
	return false
}

func containsAnyFold(s string, subs ...string) bool {
	if len(s) < 10 {
		return false
	}
	low := strings.ToLower(s)
	for _, sub := range subs {
		if strings.Contains(low, sub) {
			return true
		}
	}
	return false
}

func hasWordFold(s, w string) bool {
	return len(s) >= len(w) && strings.EqualFold(s[:len(w)], w) && (len(s) == len(w) || !isWordByte(s[len(w)]))
}

func isAlphaByte(b byte) bool { return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') }
func isWordByte(b byte) bool  { return isAlphaByte(b) || (b >= '0' && b <= '9') || b == '_' }
