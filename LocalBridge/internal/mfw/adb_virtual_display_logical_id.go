package mfw

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"time"
)

const adbDisplayDumpTimeout = 5 * time.Second

type logicalVirtualDisplay struct {
	DisplayID     int
	LayerStack    int
	HasLayerStack bool
	Name          string
	Width         int
	Height        int
	IsVirtual     bool
}

type virtualDisplayFrameGeometry struct {
	RawWidth     int
	RawHeight    int
	ScaledWidth  int
	ScaledHeight int
	Resolution   *ScreenshotResolution
}

// virtualDisplayCache 维护单个已连接 ADB 控制器会话内的虚拟屏元数据、逻辑 ID 映射与最新帧尺寸。
// 生命周期随 ControllerInfo 自动销毁；同一 64 位 SurfaceFlinger 虚拟屏 ID 在销毁前
// 对应的逻辑显示 ID 不变，动作失败或列表刷新发现其消失时主动清理。
type virtualDisplayCache struct {
	mu         sync.Mutex
	sfEntries  map[string]sfVirtualDisplayEntry
	logicalIDs map[string]int
	lastFrames map[string]virtualDisplayFrameGeometry
}

func (c *virtualDisplayCache) updateSFEntries(entries []sfVirtualDisplayEntry) {
	if c == nil {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()

	next := make(map[string]sfVirtualDisplayEntry, len(entries))
	for _, entry := range entries {
		next[entry.ID] = entry
	}
	c.sfEntries = next
	for id := range c.logicalIDs {
		if _, exists := next[id]; !exists {
			delete(c.logicalIDs, id)
		}
	}
	for id := range c.lastFrames {
		if _, exists := next[id]; !exists {
			delete(c.lastFrames, id)
		}
	}
}

func (c *virtualDisplayCache) getSFEntry(sfDisplayID string) (sfVirtualDisplayEntry, bool) {
	if c == nil {
		return sfVirtualDisplayEntry{}, false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	entry, ok := c.sfEntries[sfDisplayID]
	return entry, ok
}

func (c *virtualDisplayCache) getLogicalID(sfDisplayID string) (int, bool) {
	if c == nil {
		return 0, false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	id, ok := c.logicalIDs[sfDisplayID]
	return id, ok && id > 0
}

func (c *virtualDisplayCache) setLogicalID(sfDisplayID string, logicalID int) {
	if c == nil || logicalID <= 0 {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.logicalIDs == nil {
		c.logicalIDs = make(map[string]int, 2)
	}
	c.logicalIDs[sfDisplayID] = logicalID
}

func (c *virtualDisplayCache) setLastFrame(sfDisplayID string, frame virtualDisplayFrameGeometry, res *ScreenshotResolution) {
	if c == nil || sfDisplayID == "" || frame.RawWidth <= 0 || frame.RawHeight <= 0 || frame.ScaledWidth <= 0 || frame.ScaledHeight <= 0 {
		return
	}
	if res != nil {
		resCopy := *res
		frame.Resolution = &resCopy
	} else {
		frame.Resolution = nil
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.lastFrames == nil {
		c.lastFrames = make(map[string]virtualDisplayFrameGeometry, 2)
	}
	c.lastFrames[sfDisplayID] = frame
}

func (c *virtualDisplayCache) getLastFrame(sfDisplayID string) (virtualDisplayFrameGeometry, bool) {
	if c == nil {
		return virtualDisplayFrameGeometry{}, false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	frame, ok := c.lastFrames[sfDisplayID]
	if !ok || frame.RawWidth <= 0 || frame.RawHeight <= 0 || frame.ScaledWidth <= 0 || frame.ScaledHeight <= 0 {
		return virtualDisplayFrameGeometry{}, false
	}
	if frame.Resolution != nil {
		resCopy := *frame.Resolution
		frame.Resolution = &resCopy
	}
	return frame, true
}

func (c *virtualDisplayCache) invalidateLogicalID(sfDisplayID string) {
	if c == nil {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	delete(c.logicalIDs, sfDisplayID)
	delete(c.sfEntries, sfDisplayID)
}

func dumpAdbDisplayManagerContext(ctx context.Context, adbPath, address string) ([]logicalVirtualDisplay, bool, error) {
	out, timedOut, err := runAdbCommandContext(
		ctx,
		adbPath,
		address,
		adbDisplayDumpTimeout,
		adbDumpsysMaxStdoutBytes,
		"shell", "dumpsys", "display",
	)
	if err != nil && !out.stdoutTruncated {
		if ctx != nil && ctx.Err() != nil {
			return nil, false, ctx.Err()
		}
		if timedOut {
			return nil, false, fmt.Errorf("查询逻辑显示器列表超时（%s）", adbDisplayDumpTimeout)
		}
		return nil, false, fmt.Errorf("执行 dumpsys display 失败: %s", formatAdbError(err, out.stderr, out.stdout))
	}

	logicals := parseDisplayManagerVirtualDisplays(bytesToReadOnlyString(out.stdout))
	if len(logicals) == 0 && out.stdoutTruncated {
		return nil, true, fmt.Errorf("dumpsys display 输出超出大小上限，无法解析虚拟显示器逻辑 ID")
	}
	return logicals, out.stdoutTruncated, nil
}

// resolveAdbVirtualDisplayLogicalID 将 SurfaceFlinger 的 64 位虚拟屏 ID 映射为 DisplayManager 的逻辑显示 ID。
// 映射失败或虚拟屏共享主屏 layerStack=0 时返回错误，绝不静默回退到默认主屏。
func resolveAdbVirtualDisplayLogicalID(
	adbPath, address, sfDisplayID string,
	cache *virtualDisplayCache,
) (int, error) {
	return resolveAdbVirtualDisplayLogicalIDContext(context.Background(), adbPath, address, sfDisplayID, cache)
}

func resolveAdbVirtualDisplayLogicalIDContext(
	ctx context.Context,
	adbPath, address, sfDisplayID string,
	cache *virtualDisplayCache,
) (int, error) {
	if err := ValidateVirtualDisplayID(sfDisplayID); err != nil {
		return 0, err
	}
	if ctx != nil {
		if err := ctx.Err(); err != nil {
			return 0, err
		}
	}
	if id, ok := cache.getLogicalID(sfDisplayID); ok {
		return id, nil
	}

	// 若列表刷新已缓存带 layerStack 的 SurfaceFlinger 元数据，仅查询轻量的 dumpsys display，
	// 跳过耗时的完整 dumpsys SurfaceFlinger；不命中时再补充拉取最新 SurfaceFlinger。
	if cachedSF, ok := cache.getSFEntry(sfDisplayID); ok && cachedSF.HasLayerStack {
		if cachedSF.LayerStack == 0 {
			return 0, fmt.Errorf("虚拟显示器 %s 共享主屏 layerStack=0（镜像模式），不支持独立虚拟屏输入", sfDisplayID)
		}
		logicals, truncated, err := dumpAdbDisplayManagerContext(ctx, adbPath, address)
		if err != nil {
			return 0, err
		}
		if logicalID, matchErr := matchVirtualDisplayLogicalID(cachedSF, logicals); matchErr == nil {
			cache.setLogicalID(sfDisplayID, logicalID)
			return logicalID, nil
		}
		entries, sfErr := listAdbVirtualDisplayEntriesContext(ctx, adbPath, address)
		if sfErr != nil {
			if ctx != nil && ctx.Err() != nil {
				return 0, ctx.Err()
			}
			return 0, fmt.Errorf("查询虚拟显示器信息失败: %w", sfErr)
		}
		cache.updateSFEntries(entries)
		return finishVirtualDisplayLogicalMatch(sfDisplayID, entries, logicals, truncated, cache)
	}

	// 无缓存时并行拉取 SurfaceFlinger 与 DisplayManager，缩短首次动作冷启动耗时。
	var (
		entries   []sfVirtualDisplayEntry
		sfErr     error
		logicals  []logicalVirtualDisplay
		truncated bool
		dispErr   error
		wg        sync.WaitGroup
	)
	wg.Add(2)
	go func() {
		defer wg.Done()
		entries, sfErr = listAdbVirtualDisplayEntriesContext(ctx, adbPath, address)
	}()
	go func() {
		defer wg.Done()
		logicals, truncated, dispErr = dumpAdbDisplayManagerContext(ctx, adbPath, address)
	}()
	wg.Wait()

	if ctx != nil && ctx.Err() != nil {
		return 0, ctx.Err()
	}
	if sfErr != nil {
		return 0, fmt.Errorf("查询虚拟显示器信息失败: %w", sfErr)
	}
	cache.updateSFEntries(entries)
	if dispErr != nil {
		return 0, dispErr
	}
	return finishVirtualDisplayLogicalMatch(sfDisplayID, entries, logicals, truncated, cache)
}

func finishVirtualDisplayLogicalMatch(
	sfDisplayID string,
	entries []sfVirtualDisplayEntry,
	logicals []logicalVirtualDisplay,
	truncated bool,
	cache *virtualDisplayCache,
) (int, error) {
	var target *sfVirtualDisplayEntry
	for i := range entries {
		if entries[i].ID == sfDisplayID {
			target = &entries[i]
			break
		}
	}
	if target == nil {
		return 0, fmt.Errorf("未找到虚拟显示器 %s（可能已关闭或失效）", sfDisplayID)
	}
	logicalID, err := matchVirtualDisplayLogicalID(*target, logicals)
	if err != nil {
		if truncated {
			return 0, fmt.Errorf("dumpsys display 输出超出大小上限，未能定位虚拟显示器 %s 的逻辑 ID", sfDisplayID)
		}
		return 0, err
	}
	cache.setLogicalID(sfDisplayID, logicalID)
	return logicalID, nil
}

func parseDisplayManagerVirtualDisplays(output string) []logicalVirtualDisplay {
	result := parseLogicalDisplaysSection(output)
	for _, vp := range parseDisplayViewports(output) {
		merged := false
		for i := range result {
			if result[i].DisplayID == vp.DisplayID {
				if result[i].Name == "" && vp.Name != "" {
					result[i].Name = vp.Name
				}
				if (result[i].Width == 0 || result[i].Height == 0) && vp.Width > 0 && vp.Height > 0 {
					result[i].Width, result[i].Height = vp.Width, vp.Height
				}
				result[i].IsVirtual = result[i].IsVirtual || vp.IsVirtual
				merged = true
				break
			}
		}
		if !merged {
			result = append(result, vp)
		}
	}
	return result
}

func parseLogicalDisplaysSection(output string) []logicalVirtualDisplay {
	var result []logicalVirtualDisplay
	inSection := false
	sectionIndent := -1

	var cur logicalVirtualDisplay
	var primaryDeviceName string
	hasCur := false

	flush := func() {
		if !hasCur {
			return
		}
		if cur.IsVirtual && cur.DisplayID > 0 {
			if cur.Name == "" {
				cur.Name = primaryDeviceName
			}
			cur.Name = strings.Clone(cur.Name)
			result = append(result, cur)
		}
		hasCur = false
		primaryDeviceName = ""
	}

	for rem := output; rem != ""; {
		var rawLine string
		rawLine, rem, _ = strings.Cut(rem, "\n")
		line := strings.TrimSuffix(rawLine, "\r")
		trimmed := strings.TrimLeft(line, " \t")
		if trimmed == "" {
			continue
		}
		indent := len(line) - len(trimmed)

		if !inSection {
			if strings.HasPrefix(trimmed, "Logical Displays:") {
				inSection = true
				sectionIndent = indent
			}
			continue
		}

		if indent <= sectionIndent {
			flush()
			break
		}

		if id, ok := parseLogicalDisplayHeader(trimmed); ok {
			flush()
			cur = logicalVirtualDisplay{DisplayID: id}
			hasCur = true
			continue
		}
		if !hasCur {
			continue
		}

		if v, ok := parsePrefixedInt(trimmed, "mDisplayId="); ok {
			cur.DisplayID = v
		}
		if v, ok := parsePrefixedInt(trimmed, "mLayerStack="); ok {
			cur.LayerStack = v
			cur.HasLayerStack = true
		}
		if primaryDeviceName == "" && strings.HasPrefix(trimmed, "mPrimaryDisplayDevice=") {
			name := strings.TrimSpace(strings.TrimPrefix(trimmed, "mPrimaryDisplayDevice="))
			if name != "" && name != "null" && !strings.ContainsAny(name, "{}:") {
				primaryDeviceName = name
			}
		}
		if strings.Contains(trimmed, "type VIRTUAL") ||
			strings.Contains(trimmed, `uniqueId "virtual:`) ||
			strings.Contains(trimmed, "mUniqueId=virtual:") {
			cur.IsVirtual = true
		}
		if idx := strings.Index(trimmed, "DisplayInfo{"); idx >= 0 {
			infoStr := trimmed[idx+len("DisplayInfo{"):]
			if cur.Name == "" && strings.HasPrefix(infoStr, `"`) {
				if q, _, ok := strings.Cut(infoStr[1:], `"`); ok {
					cur.Name = strings.TrimSpace(q)
				}
			}
			if !cur.HasLayerStack {
				if v, ok := parseTokenInt(infoStr, "layerStack "); ok {
					cur.LayerStack = v
					cur.HasLayerStack = true
				}
			}
			if cur.Width == 0 || cur.Height == 0 {
				if w, h := parseNamedSize(infoStr, "real "); w > 0 {
					cur.Width, cur.Height = w, h
				} else if w, h := parseNamedSize(infoStr, "app "); w > 0 {
					cur.Width, cur.Height = w, h
				}
			}
		}
	}
	flush()
	return result
}

func parseDisplayViewports(output string) []logicalVirtualDisplay {
	var result []logicalVirtualDisplay
	const marker = "DisplayViewport{"
	for pos := 0; pos < len(output); {
		idx := strings.Index(output[pos:], marker)
		if idx < 0 {
			break
		}
		start := pos + idx + len(marker)
		end := strings.IndexByte(output[start:], '}')
		if end < 0 {
			break
		}
		body := output[start : start+end]
		pos = start + end + 1

		if !strings.Contains(body, "type=VIRTUAL") {
			continue
		}
		id, ok := parseTokenInt(body, "displayId=")
		if !ok || id <= 0 {
			continue
		}
		w, _ := parseTokenInt(body, "deviceWidth=")
		h, _ := parseTokenInt(body, "deviceHeight=")
		result = append(result, logicalVirtualDisplay{
			DisplayID: id,
			Name:      strings.Clone(parseVirtualUniqueIDName(body)),
			Width:     w,
			Height:    h,
			IsVirtual: true,
		})
	}
	return result
}

func parseLogicalDisplayHeader(trimmed string) (int, bool) {
	if !strings.HasPrefix(trimmed, "Display ") || !strings.HasSuffix(trimmed, ":") {
		return 0, false
	}
	raw := strings.TrimSpace(trimmed[len("Display ") : len(trimmed)-1])
	v, n := scanNonNegInt(raw)
	if n == 0 || (n < len(raw) && isWordByte(raw[n])) {
		return 0, false
	}
	return v, true
}

func parsePrefixedInt(s, prefix string) (int, bool) {
	if !strings.HasPrefix(s, prefix) {
		return 0, false
	}
	rest := strings.TrimSpace(s[len(prefix):])
	v, n := scanNonNegInt(rest)
	if n == 0 || (n < len(rest) && isWordByte(rest[n])) {
		return 0, false
	}
	return v, true
}

func parseTokenInt(s, token string) (int, bool) {
	idx := strings.Index(s, token)
	if idx < 0 {
		return 0, false
	}
	rest := strings.TrimLeft(s[idx+len(token):], " \t")
	v, n := scanNonNegInt(rest)
	if n == 0 || (n < len(rest) && isWordByte(rest[n])) {
		return 0, false
	}
	return v, true
}

func parseNamedSize(s, label string) (int, int) {
	idx := strings.Index(s, label)
	if idx < 0 {
		return 0, 0
	}
	return parsePair(strings.TrimLeft(s[idx+len(label):], " \t"), false)
}

func parseVirtualUniqueIDName(body string) string {
	idx := strings.Index(body, "uniqueId='virtual:")
	if idx < 0 {
		return ""
	}
	rest := body[idx+len("uniqueId='virtual:"):]
	raw, _, ok := strings.Cut(rest, "'")
	if !ok {
		return ""
	}
	parts := strings.Split(raw, ",")
	switch {
	case len(parts) >= 4:
		return strings.TrimSpace(strings.Join(parts[2:len(parts)-1], ","))
	case len(parts) == 3:
		return strings.TrimSpace(parts[2])
	default:
		return ""
	}
}

func matchVirtualDisplayLogicalID(sf sfVirtualDisplayEntry, logicals []logicalVirtualDisplay) (int, error) {
	candidates := make([]logicalVirtualDisplay, 0, len(logicals))
	hasAnyLayerStack := false
	for _, d := range logicals {
		if d.IsVirtual && d.DisplayID > 0 {
			candidates = append(candidates, d)
			if d.HasLayerStack {
				hasAnyLayerStack = true
			}
		}
	}
	if len(candidates) == 0 {
		return 0, fmt.Errorf("未在 dumpsys display 中找到虚拟显示器 %s 对应的逻辑显示器 ID", sf.ID)
	}

	if sf.HasLayerStack {
		if sf.LayerStack == 0 {
			return 0, fmt.Errorf("虚拟显示器 %s 共享主屏 layerStack=0（镜像模式），不支持独立虚拟屏输入", sf.ID)
		}
		var byStack []logicalVirtualDisplay
		for _, d := range candidates {
			if d.HasLayerStack && d.LayerStack == sf.LayerStack {
				byStack = append(byStack, d)
			}
		}
		if len(byStack) == 1 {
			return byStack[0].DisplayID, nil
		}
		if len(byStack) > 1 {
			return narrowLogicalCandidates(sf, byStack)
		}
		if hasAnyLayerStack {
			return 0, fmt.Errorf("未找到 layerStack=%d 对应的虚拟逻辑显示器（目标虚拟屏可能已失效）", sf.LayerStack)
		}
	}

	return narrowLogicalCandidates(sf, candidates)
}

func narrowLogicalCandidates(sf sfVirtualDisplayEntry, candidates []logicalVirtualDisplay) (int, error) {
	matched := candidates
	if sf.Name != "" {
		var byName []logicalVirtualDisplay
		for _, d := range matched {
			if d.Name == sf.Name {
				byName = append(byName, d)
			}
		}
		if len(byName) == 0 {
			return 0, fmt.Errorf("无法按名称 %q 匹配虚拟显示器 %s 的逻辑 ID", sf.Name, sf.ID)
		}
		matched = byName
		if len(matched) == 1 {
			return matched[0].DisplayID, nil
		}
	}

	if sf.Width > 0 && sf.Height > 0 {
		var bySize []logicalVirtualDisplay
		for _, d := range matched {
			if d.Width == sf.Width && d.Height == sf.Height {
				bySize = append(bySize, d)
			}
		}
		if len(bySize) == 1 {
			return bySize[0].DisplayID, nil
		}
		if len(bySize) > 1 {
			matched = bySize
		} else if sf.Name == "" {
			return 0, fmt.Errorf("无法按分辨率 %dx%d 匹配虚拟显示器 %s 的逻辑 ID", sf.Width, sf.Height, sf.ID)
		}
	}

	if len(matched) == 1 {
		return matched[0].DisplayID, nil
	}
	return 0, fmt.Errorf("存在多个候选虚拟逻辑显示器，无法唯一确定 %s 对应的逻辑显示 ID", sf.ID)
}
