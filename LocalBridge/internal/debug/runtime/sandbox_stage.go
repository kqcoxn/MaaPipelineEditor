package runtime

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"hash"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	goruntime "runtime"
	"slices"
	"strings"
	"sync"

	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/debug/protocol"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/logger"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/mfw"
)

var (
	sandboxDefaultPipelineFiles = []string{"default_pipeline.jsonc", "default_pipeline.json"}
	sandboxAssetLinkDirs        = []string{"image", "model"}
)

type sandboxMatchedBundle struct {
	index   int
	relPath string
}

// sandboxStagePlan 描述一次调试运行的资源包指纹及按需沙盒构建计划。
// 当 sandbox 模式的目标画布文件命中磁盘上某个 bundle 的 pipeline 文件时，
// 通过惰性物化临时目录替换该文件，避免 MaaFramework 从磁盘加载旧版同名节点并残留已删除字段；
// 同时按需计算磁盘指纹，使共享 Resource 在未变更时零 IO 复用、在任意关联文件变更时准确重载，
// 无 Agent 路径则完全跳过目录指纹扫描。
type sandboxStagePlan struct {
	Staged         bool
	TargetPipeline map[string]interface{}

	baseResolutions []mfw.ResourceBundleResolution
	matches         []sandboxMatchedBundle
	targetBytes     []byte
	stateKey        string
}

func planSandboxBundleStage(
	root string,
	req protocol.RunRequest,
	resolutions []mfw.ResourceBundleResolution,
) (*sandboxStagePlan, error) {
	plan := &sandboxStagePlan{
		baseResolutions: resolutions,
	}
	if len(resolutions) == 0 {
		return plan, nil
	}

	if req.Profile.SavePolicy == "sandbox" {
		selectedFileID, selectedSourcePath := resolveRunSource(req)
		if targetFile := findGraphFileSnapshot(req, selectedFileID, selectedSourcePath); targetFile != nil && targetFile.Pipeline != nil {
			targetCandidate := strings.TrimSpace(targetFile.Path)
			if targetCandidate == "" {
				targetCandidate = strings.TrimSpace(selectedSourcePath)
			}
			if targetCandidate != "" {
				if targetAbsPath, err := resolveSandboxTargetAbsPath(root, targetCandidate); err == nil {
					matches := matchSandboxBundles(resolutions, targetAbsPath)
					if len(matches) > 0 {
						targetBytes, err := json.Marshal(targetFile.Pipeline)
						if err != nil {
							return nil, fmt.Errorf("序列化沙盒目标文件失败: %w", err)
						}
						plan.Staged = true
						plan.TargetPipeline = targetFile.Pipeline
						plan.matches = matches
						plan.targetBytes = targetBytes
					}
				}
			}
		}
	}

	return plan, nil
}

// StateKey 按需计算并缓存本次调试运行对应的资源包内容指纹。
// 仅在需要与 AgentPool 共享 Resource 同步时调用，避免无 Agent 场景产生不必要的全量目录扫描。
func (p *sandboxStagePlan) StateKey() string {
	if p == nil {
		return computeBundleStateKey(nil, nil, nil)
	}
	if p.stateKey == "" {
		p.stateKey = computeBundleStateKey(p.baseResolutions, p.matches, p.targetBytes)
	}
	return p.stateKey
}

// Materialize 按需物化沙盒临时目录；非 sandbox 替换场景零开销直接透传原始 resolutions。
func (p *sandboxStagePlan) Materialize() ([]mfw.ResourceBundleResolution, func(), error) {
	if p == nil || !p.Staged {
		if p == nil {
			return nil, nil, nil
		}
		return p.baseResolutions, nil, nil
	}

	stageBaseDir, err := os.MkdirTemp("", "mpe-debug-sandbox-*")
	if err != nil {
		return nil, nil, fmt.Errorf("创建沙盒临时目录失败: %w", err)
	}

	links := make([]string, 0, len(p.matches)*len(sandboxAssetLinkDirs))
	var cleanupOnce sync.Once
	cleanup := func() {
		cleanupOnce.Do(func() {
			allLinksRemoved := true
			for _, link := range links {
				if removeErr := os.Remove(link); removeErr != nil && !os.IsNotExist(removeErr) {
					allLinksRemoved = false
					logger.Warn("DebugVNext", "清理沙盒目录链接失败 (%s): %v", link, removeErr)
				}
			}
			// 仅在所有指向真实 image/model 的目录链接已移除后再递归删除临时目录，绝不误伤用户资源。
			if allLinksRemoved {
				if removeErr := os.RemoveAll(stageBaseDir); removeErr != nil {
					logger.Warn("DebugVNext", "清理沙盒临时目录失败 (%s): %v", stageBaseDir, removeErr)
				}
			}
		})
	}

	effective := make([]mfw.ResourceBundleResolution, len(p.baseResolutions))
	copy(effective, p.baseResolutions)

	stagedByRoot := make(map[string]string, len(p.matches))
	for _, match := range p.matches {
		origRes := p.baseResolutions[match.index]
		dedupKey := origRes.ResolvedPath + "\x00" + match.relPath
		if existingDir, ok := stagedByRoot[dedupKey]; ok {
			effective[match.index].ResolvedPath = existingDir
			continue
		}

		stageBundleDir := filepath.Join(stageBaseDir, fmt.Sprintf("bundle-%d", match.index))
		createdLinks, stageErr := stageBundleWithTargetPipeline(
			origRes.ResolvedPath,
			stageBundleDir,
			match.relPath,
			p.targetBytes,
		)
		links = append(links, createdLinks...)
		if stageErr != nil {
			cleanup()
			return nil, nil, fmt.Errorf("构造沙盒资源包失败 [%s]: %w", origRes.DisplayLabel(), stageErr)
		}
		stagedByRoot[dedupKey] = stageBundleDir
		effective[match.index].ResolvedPath = stageBundleDir
	}

	return effective, cleanup, nil
}

func matchSandboxBundles(resolutions []mfw.ResourceBundleResolution, targetAbsPath string) []sandboxMatchedBundle {
	matches := make([]sandboxMatchedBundle, 0, 1)
	for i, res := range resolutions {
		pipelineDir := filepath.Join(res.ResolvedPath, "pipeline")
		if rel, ok := relativePathWithinDir(pipelineDir, targetAbsPath); ok {
			matches = append(matches, sandboxMatchedBundle{index: i, relPath: rel})
		}
	}
	return matches
}

// computeBundleStateKey 为资源包列表计算轻量内容指纹：
// 统计每个 bundle 的 default_pipeline、pipeline/**/*.json(c) 以及 image/、model/ 文件元数据，
// 若某 pipeline 文件处于沙盒替换状态，则跳过其磁盘元数据并纳入目标快照内容哈希。
func computeBundleStateKey(
	resolutions []mfw.ResourceBundleResolution,
	matches []sandboxMatchedBundle,
	targetBytes []byte,
) string {
	h := sha256.New()
	overrideByIndex := make(map[int]string, len(matches))
	for _, match := range matches {
		overrideByIndex[match.index] = match.relPath
	}

	var numBuf [16]byte
	writeFileStat := func(label string, info fs.FileInfo) {
		writeHashField(h, label)
		binary.LittleEndian.PutUint64(numBuf[0:8], uint64(info.Size()))
		binary.LittleEndian.PutUint64(numBuf[8:16], uint64(info.ModTime().UnixNano()))
		h.Write(numBuf[:])
	}

	for i, res := range resolutions {
		writeHashField(h, res.ResolvedPath)
		for _, defaultFile := range sandboxDefaultPipelineFiles {
			if info, err := os.Stat(filepath.Join(res.ResolvedPath, defaultFile)); err == nil && !info.IsDir() {
				writeFileStat("default:"+defaultFile, info)
			}
		}

		overrideRel, hasOverride := overrideByIndex[i]
		origPipelineDir := filepath.Join(res.ResolvedPath, "pipeline")
		_ = walkPipelineJSONFiles(origPipelineDir, func(rel, _ string, info fs.FileInfo) error {
			if hasOverride && sameRelativePath(rel, overrideRel) {
				return nil
			}
			writeFileStat("pipeline:"+filepath.ToSlash(rel), info)
			return nil
		})
		for _, assetDir := range sandboxAssetLinkDirs {
			origAssetDir := filepath.Join(res.ResolvedPath, assetDir)
			_ = walkBundleFiles(origAssetDir, nil, true, func(rel, _ string, info fs.FileInfo) error {
				writeFileStat("asset:"+assetDir+":"+filepath.ToSlash(rel), info)
				return nil
			})
		}
		if hasOverride {
			writeHashField(h, "override:"+filepath.ToSlash(overrideRel))
		}
	}

	prefix := "disk:"
	if len(matches) > 0 {
		prefix = "sandbox:"
		h.Write(targetBytes)
	}
	return prefix + hex.EncodeToString(h.Sum(nil))
}

func writeHashField(h hash.Hash, value string) {
	h.Write([]byte(value))
	h.Write([]byte{0})
}

func stageBundleWithTargetPipeline(
	origBundleRoot string,
	stageBundleRoot string,
	targetRelPath string,
	targetBytes []byte,
) ([]string, error) {
	if err := os.MkdirAll(stageBundleRoot, 0o755); err != nil {
		return nil, err
	}

	// 1. 原样复制 default_pipeline.jsonc / default_pipeline.json，完整保留用户默认属性语义。
	for _, defaultFile := range sandboxDefaultPipelineFiles {
		src := filepath.Join(origBundleRoot, defaultFile)
		info, err := os.Stat(src)
		if err != nil || info.IsDir() {
			continue
		}
		if err := copyRegularFile(src, filepath.Join(stageBundleRoot, defaultFile)); err != nil {
			return nil, err
		}
	}

	// 2. 零拷贝链接 image 与 model 目录，避免复制大体积素材和模型。
	createdLinks := make([]string, 0, len(sandboxAssetLinkDirs))
	for _, assetDir := range sandboxAssetLinkDirs {
		src := filepath.Join(origBundleRoot, assetDir)
		info, err := os.Stat(src)
		if err != nil || !info.IsDir() {
			continue
		}
		dst := filepath.Join(stageBundleRoot, assetDir)
		if err := createSandboxDirLink(src, dst); err != nil {
			return createdLinks, err
		}
		createdLinks = append(createdLinks, dst)
	}

	// 3. 复制原 bundle 的 pipeline 目录下其余 JSON/JSONC 文件，并写入沙盒目标文件快照。
	origPipelineDir := filepath.Join(origBundleRoot, "pipeline")
	stagePipelineDir := filepath.Join(stageBundleRoot, "pipeline")
	if err := os.MkdirAll(stagePipelineDir, 0o755); err != nil {
		return createdLinks, err
	}

	if err := walkPipelineJSONFiles(origPipelineDir, func(rel, absPath string, _ fs.FileInfo) error {
		if sameRelativePath(rel, targetRelPath) {
			return nil
		}
		return copyRegularFile(absPath, filepath.Join(stagePipelineDir, rel))
	}); err != nil {
		return createdLinks, err
	}

	targetDst := filepath.Join(stagePipelineDir, targetRelPath)
	if err := os.MkdirAll(filepath.Dir(targetDst), 0o755); err != nil {
		return createdLinks, err
	}
	if err := os.WriteFile(targetDst, targetBytes, 0o644); err != nil {
		return createdLinks, err
	}
	return createdLinks, nil
}

func walkPipelineJSONFiles(pipelineDir string, onFile func(rel, absPath string, info fs.FileInfo) error) error {
	return walkBundleFiles(pipelineDir, isPipelineJSONFile, false, onFile)
}

func walkBundleFiles(
	dir string,
	matchName func(name string) bool,
	followSubdirSymlinks bool,
	onFile func(rel, absPath string, info fs.FileInfo) error,
) error {
	info, err := os.Stat(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	if !info.IsDir() {
		return nil
	}

	rootDir := canonicalDirKey(dir)
	ancestors := map[string]struct{}{rootDir: {}}

	var walkDir func(currentDir string, relPrefix string) error
	walkDir = func(currentDir string, relPrefix string) error {
		entries, err := os.ReadDir(currentDir)
		if err != nil {
			return err
		}
		for _, entry := range entries {
			name := entry.Name()
			if strings.HasPrefix(name, ".") {
				continue
			}
			childPath := filepath.Join(currentDir, name)
			childRel := name
			if relPrefix != "" {
				childRel = filepath.Join(relPrefix, name)
			}

			if entry.IsDir() {
				childKey := canonicalDirKey(childPath)
				if _, seen := ancestors[childKey]; seen {
					continue
				}
				ancestors[childKey] = struct{}{}
				err := walkDir(childPath, childRel)
				delete(ancestors, childKey)
				if err != nil {
					return err
				}
				continue
			}

			if entry.Type()&fs.ModeSymlink != 0 {
				targetInfo, statErr := os.Stat(childPath)
				if statErr != nil {
					continue
				}
				if targetInfo.IsDir() {
					if !followSubdirSymlinks {
						continue
					}
					childKey := canonicalDirKey(childPath)
					if _, seen := ancestors[childKey]; seen {
						continue
					}
					ancestors[childKey] = struct{}{}
					err := walkDir(childKey, childRel)
					delete(ancestors, childKey)
					if err != nil {
						return err
					}
					continue
				}
				if matchName != nil && !matchName(name) {
					continue
				}
				if err := onFile(childRel, childPath, targetInfo); err != nil {
					return err
				}
				continue
			}

			if matchName != nil && !matchName(name) {
				continue
			}
			fileInfo, infoErr := entry.Info()
			if infoErr != nil || fileInfo.IsDir() {
				continue
			}
			if err := onFile(childRel, childPath, fileInfo); err != nil {
				return err
			}
		}
		return nil
	}

	return walkDir(rootDir, "")
}

func canonicalDirKey(dir string) string {
	abs, err := filepath.Abs(dir)
	if err != nil {
		abs = filepath.Clean(dir)
	}
	if resolved, err := filepath.EvalSymlinks(abs); err == nil {
		return filepath.Clean(resolved)
	}
	return filepath.Clean(abs)
}

func resolveSandboxTargetAbsPath(root string, candidate string) (string, error) {
	trimmed := strings.TrimSpace(candidate)
	if trimmed == "" {
		return "", fmt.Errorf("目标文件路径为空")
	}
	resolved := filepath.Clean(trimmed)
	if root != "" && !filepath.IsAbs(resolved) {
		resolved = filepath.Join(root, resolved)
	}
	abs, err := filepath.Abs(resolved)
	if err != nil {
		return "", err
	}
	return filepath.Clean(abs), nil
}

func relativePathWithinDir(baseDir, targetPath string) (string, bool) {
	baseAbs, err := filepath.Abs(baseDir)
	if err != nil {
		return "", false
	}
	targetAbs, err := filepath.Abs(targetPath)
	if err != nil {
		return "", false
	}
	baseClean := filepath.Clean(baseAbs)
	targetClean := filepath.Clean(targetAbs)

	if rel, ok := relativePathWithinCleanDir(baseClean, targetClean); ok {
		return rel, true
	}

	resolvedBase := resolvePathSymlinksBestEffort(baseClean)
	resolvedTarget := resolvePathSymlinksBestEffort(targetClean)
	if resolvedBase == baseClean && resolvedTarget == targetClean {
		return "", false
	}
	return relativePathWithinCleanDir(resolvedBase, resolvedTarget)
}

func relativePathWithinCleanDir(baseClean, targetClean string) (string, bool) {
	if goruntime.GOOS != "windows" {
		rel, err := filepath.Rel(baseClean, targetClean)
		if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return "", false
		}
		return rel, true
	}

	var parts []string
	cur := targetClean
	for {
		parent := filepath.Dir(cur)
		if parent == cur {
			return "", false
		}
		parts = append(parts, filepath.Base(cur))
		if strings.EqualFold(parent, baseClean) {
			slices.Reverse(parts)
			return filepath.Join(parts...), true
		}
		cur = parent
	}
}

func resolvePathSymlinksBestEffort(path string) string {
	clean := filepath.Clean(path)
	if resolved, err := filepath.EvalSymlinks(clean); err == nil {
		return filepath.Clean(resolved)
	}
	var missing []string
	cur := clean
	for {
		parent := filepath.Dir(cur)
		if parent == cur {
			return clean
		}
		missing = append(missing, filepath.Base(cur))
		if resolved, err := filepath.EvalSymlinks(parent); err == nil {
			slices.Reverse(missing)
			parts := make([]string, 0, 1+len(missing))
			parts = append(parts, resolved)
			parts = append(parts, missing...)
			return filepath.Clean(filepath.Join(parts...))
		}
		cur = parent
	}
}

func sameRelativePath(a, b string) bool {
	ca := filepath.Clean(a)
	cb := filepath.Clean(b)
	if goruntime.GOOS == "windows" {
		return strings.EqualFold(ca, cb)
	}
	return ca == cb
}

func isPipelineJSONFile(name string) bool {
	lower := strings.ToLower(name)
	return strings.HasSuffix(lower, ".json") || strings.HasSuffix(lower, ".jsonc")
}

func copyRegularFile(src, dst string) error {
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return err
	}
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()

	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		return err
	}
	return out.Close()
}
