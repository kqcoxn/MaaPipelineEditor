package mfw

import (
	"fmt"
	"strconv"
	"strings"
)

type sfHeaderKind uint8

const (
	sfHeaderUnknown sfHeaderKind = iota
	sfHeaderVirtual
	sfHeaderPhysical
)

type sfVirtualDisplayEntry struct {
	AdbVirtualDisplayInfo
	LayerStack    int
	HasLayerStack bool
}

func parseSurfaceFlingerVirtualDisplays(output string) ([]AdbVirtualDisplayInfo, error) {
	entries, err := parseSurfaceFlingerVirtualDisplayEntries(output)
	if err != nil {
		return nil, err
	}
	return sfEntriesToInfos(entries), nil
}

func parseSurfaceFlingerVirtualDisplayEntries(output string) ([]sfVirtualDisplayEntry, error) {
	result := []sfVirtualDisplayEntry{}
	blocks := 0

	var (
		curID       string
		curVHead    bool
		curHeadName string
		curStart    = -1
	)

	flush := func(end int) error {
		if curStart < 0 {
			return nil
		}
		info, ok, err := parseSFBlock(curID, curVHead, curHeadName, output[curStart:end])
		curStart = -1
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
				if !result[i].HasLayerStack && info.HasLayerStack {
					result[i].LayerStack = info.LayerStack
					result[i].HasLayerStack = true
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
		line := strings.TrimSuffix(output[pos:lineEnd], "\r")
		if len(line) > 0 && line[0] != ' ' && line[0] != '\t' {
			if err := flush(pos); err != nil {
				return nil, err
			}
			if id, kind, headName, ok := parseSFHeader(line); ok {
				blocks++
				if kind != sfHeaderPhysical {
					curID = id
					curVHead = kind == sfHeaderVirtual
					curHeadName = headName
					curStart = pos
				}
			}
		}
		pos = lineEnd + 1
	}

	if err := flush(len(output)); err != nil {
		return nil, err
	}
	if blocks == 0 {
		if strings.TrimSpace(output) == "" {
			return nil, fmt.Errorf("dumpsys SurfaceFlinger 返回空输出")
		}
		return nil, fmt.Errorf(
			"无法从 dumpsys SurfaceFlinger 输出识别显示器列表（依赖 Android 系统支持）: %s",
			formatAdbError(nil, []byte(output), nil),
		)
	}
	return result, nil
}

func parseSFHeader(line string) (string, sfHeaderKind, string, bool) {
	s, vHead := line, false
	if len(s) > 8 && strings.EqualFold(s[:7], "virtual") && (s[7] == ' ' || s[7] == '\t') {
		vHead = true
		s = strings.TrimLeft(s[8:], " \t")
	}
	if !strings.HasPrefix(s, "Display") || len(s) <= 8 || (s[7] != ' ' && s[7] != '\t') {
		return "", sfHeaderUnknown, "", false
	}
	s = strings.TrimLeft(s[8:], " \t")

	n := 0
	for n < len(s) && s[n] >= '0' && s[n] <= '9' {
		n++
	}
	if n == 0 || (n < len(s) && isWordByte(s[n])) {
		return "", sfHeaderUnknown, "", false
	}

	rest := s[n:]
	isVirt := vHead ||
		containsASCIIFold(rest, "(virtual)") ||
		containsASCIIFold(rest, "(virtual,") ||
		containsASCIIFold(rest, "virtual display")

	if !isVirt && (containsASCIIFold(rest, "(physical)") || containsASCIIFold(rest, "(physical,")) {
		return s[:n], sfHeaderPhysical, "", true
	}

	headName := ""
	kind := sfHeaderUnknown
	if isVirt {
		kind = sfHeaderVirtual
		if containsASCIIFold(rest, "(virtual,") {
			if _, after, ok := strings.Cut(rest, `"`); ok {
				if q, _, ok := strings.Cut(after, `"`); ok {
					headName = strings.TrimSpace(q)
				}
			}
		}
	}
	return s[:n], kind, headName, true
}

func parseSFBlock(id string, vHead bool, headName, body string) (sfVirtualDisplayEntry, bool, error) {
	var qName, uName string
	var dims [4][2]int // 0:active 1:kv 2:single 3:rect
	var layerStack int
	var hasLayerStack bool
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
			if line[i] == '"' {
				if end := strings.IndexByte(line[i+1:], '"'); end >= 0 {
					i += end + 2
				} else {
					break
				}
				continue
			}
			if !isAlphaByte(line[i]) {
				i++
				continue
			}

			st := i
			for i < len(line) && isWordByte(line[i]) {
				i++
			}
			key := line[st:i]
			rest := strings.TrimLeft(line[i:], " \t")
			if len(rest) == 0 || (rest[0] != '=' && rest[0] != ':') {
				continue
			}

			sep := rest[0]
			val := strings.TrimLeft(rest[1:], " \t")

			switch {
			case strings.EqualFold(key, "isvirtual"):
				if hasWordFold(val, "false") {
					return sfVirtualDisplayEntry{}, false, nil
				}
				vTrue = vTrue || hasWordFold(val, "true")

			case strings.EqualFold(key, "type") && hasWordFold(val, "virtual"):
				vTrue = true

			case !hasLayerStack && strings.EqualFold(key, "layerstack"):
				if v, n := scanNonNegInt(val); n > 0 && (n == len(val) || !isWordByte(val[n])) {
					layerStack = v
					hasLayerStack = true
				}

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
				trimmed := strings.TrimLeft(strings.TrimLeft(val, "{["), " \t")
				if w, h := parsePair(trimmed, true); w > 0 {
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
					if w, h := parsePair(line[i:], false); w >= 10 && h >= 10 {
						dims[0] = [2]int{w, h}
						break
					}
				}
			}
		}
	}

	if !vTrue {
		return sfVirtualDisplayEntry{}, false, nil
	}
	if !isValidVirtualDisplayID(id) {
		return sfVirtualDisplayEntry{}, false, fmt.Errorf("解析到无效的虚拟显示器 ID: %q", id)
	}

	// 独立拷贝短字符串，避免结果或缓存长期固定数 MB 的 dumpsys 原始缓冲区。
	name := strings.Clone(firstNonEmpty(qName, uName, headName))
	var w, h int
	for _, p := range dims {
		if p[0] > 0 && p[1] > 0 {
			w, h = p[0], p[1]
			break
		}
	}
	return sfVirtualDisplayEntry{
		AdbVirtualDisplayInfo: AdbVirtualDisplayInfo{ID: strings.Clone(id), Name: name, Width: w, Height: h},
		LayerStack:            layerStack,
		HasLayerStack:         hasLayerStack,
	}, true, nil
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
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

func parsePair(s string, allowSpace bool) (int, int) {
	w, n1 := scanPosInt(s)
	if n1 == 0 {
		return 0, 0
	}

	r := s[n1:]
	hasSpace := len(r) > 0 && (r[0] == ' ' || r[0] == '\t')
	r = strings.TrimLeft(r, " \t")

	switch {
	case len(r) > 0 && (r[0] == 'x' || r[0] == 'X' || r[0] == ','):
		r = strings.TrimLeft(r[1:], " \t")
	case strings.HasPrefix(r, "×"):
		r = strings.TrimLeft(r[len("×"):], " \t")
	case allowSpace && hasSpace:
		// 兼容 size=[1280 720] 等空格分隔格式
	default:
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
	p := strings.FieldsFunc(v[1:end], func(r rune) bool {
		return r == ',' || r == '-' || r == ' ' || r == '\t'
	})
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
	v, i := scanNonNegInt(s)
	if i == 0 || v <= 0 {
		return 0, 0
	}
	return v, i
}

func scanNonNegInt(s string) (int, int) {
	v, i := 0, 0
	for i < len(s) && s[i] >= '0' && s[i] <= '9' && i < 9 {
		v = v*10 + int(s[i]-'0')
		i++
	}
	if i == 0 {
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
	for _, sub := range subs {
		if containsASCIIFold(s, sub) {
			return true
		}
	}
	return false
}

// containsASCIIFold 执行零分配 ASCII 大小写不敏感子串查找（sub 须为全小写 ASCII）。
func containsASCIIFold(s, sub string) bool {
	n := len(sub)
	if n == 0 || len(s) < n {
		return false
	}
	first := sub[0]
	limit := len(s) - n
	for i := 0; i <= limit; i++ {
		if toLowerASCII(s[i]) != first {
			continue
		}
		j := 1
		for j < n && toLowerASCII(s[i+j]) == sub[j] {
			j++
		}
		if j == n {
			return true
		}
	}
	return false
}

func toLowerASCII(b byte) byte {
	if b >= 'A' && b <= 'Z' {
		return b + ('a' - 'A')
	}
	return b
}

func hasWordFold(s, w string) bool {
	return len(s) >= len(w) &&
		strings.EqualFold(s[:len(w)], w) &&
		(len(s) == len(w) || !isWordByte(s[len(w)]))
}

func isAlphaByte(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z')
}

func isWordByte(b byte) bool {
	return isAlphaByte(b) || (b >= '0' && b <= '9') || b == '_'
}
