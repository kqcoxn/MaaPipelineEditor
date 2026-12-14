package diagnostics

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/debug/protocol"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/debug/runutil"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/mfw"
)

const (
	resourceHealthCategoryResolution = "resolution"
	resourceHealthCategoryLoading    = "loading"
	resourceHealthCategoryGraph      = "graph"
)

type resourceHealthLoadCheckResult struct {
	diagnostics []protocol.Diagnostic
	hash        string
	resolutions []mfw.ResourceBundleResolution
}

func (s *Service) CheckResourceHealth(
	req protocol.ResourceHealthRequest,
) protocol.ResourceHealthResult {
	startedAt := time.Now()
	paths := runutil.NonEmptyResourcePaths(req.ResourcePaths)
	result := protocol.ResourceHealthResult{
		RequestID:     strings.TrimSpace(req.RequestID),
		ResourcePaths: paths,
		Status:        "failed",
		CheckedAt:     startedAt.UTC().Format(time.RFC3339Nano),
	}

	resolutions, resourceDiagnostics := s.resolveResources(paths)
	resolutionDiagnostics := annotateResourceHealthDiagnostics(
		resourceDiagnostics,
		resourceHealthCategoryResolution,
		resourceResolutionSuggestion,
	)
	loadResult := s.checkResourceLoadDiagnostics(
		resolutions,
		resolutionDiagnostics,
	)
	graphDiagnostics := s.checkGraphHealth(req)

	result.Diagnostics = append(result.Diagnostics, resolutionDiagnostics...)
	result.Diagnostics = append(result.Diagnostics, loadResult.diagnostics...)
	result.Diagnostics = append(result.Diagnostics, graphDiagnostics...)
	result.DurationMS = time.Since(startedAt).Milliseconds()
	if !HasBlockingDiagnostic(result.Diagnostics) {
		result.Status = "ready"
		result.Hash = loadResult.hash
	}
	return result
}

func (s *Service) CheckResourcePreflight(
	req protocol.ResourcePreflightRequest,
) protocol.ResourcePreflightResult {
	startedAt := time.Now()
	paths := runutil.NonEmptyResourcePaths(req.ResourcePaths)
	result := protocol.ResourcePreflightResult{
		RequestID:     strings.TrimSpace(req.RequestID),
		ResourcePaths: paths,
		Status:        "failed",
		CheckedAt:     startedAt.UTC().Format(time.RFC3339Nano),
	}

	resolutions, resourceDiagnostics := s.resolveResources(paths)
	resolutionDiagnostics := annotateResourceHealthDiagnostics(
		resourceDiagnostics,
		resourceHealthCategoryResolution,
		resourceResolutionSuggestion,
	)
	loadResult := s.checkResourceLoadDiagnostics(resolutions, resolutionDiagnostics)
	result.Diagnostics = append(result.Diagnostics, resolutionDiagnostics...)
	result.Diagnostics = append(result.Diagnostics, loadResult.diagnostics...)
	result.DurationMS = time.Since(startedAt).Milliseconds()
	if !HasBlockingDiagnostic(result.Diagnostics) {
		result.Status = "ready"
		result.Hash = loadResult.hash
	}
	return result
}

func (s *Service) checkResourceLoadDiagnostics(
	resolutions []mfw.ResourceBundleResolution,
	resolutionDiagnostics []protocol.Diagnostic,
) resourceHealthLoadCheckResult {
	staticDiagnostics := s.checkBundlePipelineDiagnostics(resolutions)
	switch {
	case len(resolutions) == 0:
		return resourceHealthLoadCheckResult{
			diagnostics: []protocol.Diagnostic{newResourceHealthDiagnostic(
				resourceHealthCategoryLoading,
				"warning",
				"debug.resource.load_skipped",
				"资源路径为空，已跳过 MaaFW 真实加载。",
				"先在调试配置里补充资源路径，或等待 LocalBridge 扫描出资源包后重新体检。",
			)},
		}
	case HasBlockingDiagnostic(resolutionDiagnostics):
		return resourceHealthLoadCheckResult{
			diagnostics: []protocol.Diagnostic{newResourceHealthDiagnostic(
				resourceHealthCategoryLoading,
				"warning",
				"debug.resource.load_skipped",
				"资源路径解析未通过，已跳过 MaaFW 真实加载。",
				"先修复资源路径解析错误，再重新体检。",
			)},
		}
	case s.resourceLoadAvailableFn == nil || !s.resourceLoadAvailableFn():
		return resourceHealthLoadCheckResult{
			diagnostics: append(staticDiagnostics, newResourceHealthDiagnostic(
				resourceHealthCategoryLoading,
				"error",
				"debug.resource.load_unavailable",
				"MaaFramework 未初始化，无法执行资源真实加载。",
				"先连接 LocalBridge 并完成 MaaFramework 初始化，再重新体检。",
			)),
		}
	}

	loadDiagnostics := make([]protocol.Diagnostic, 0)
	loadDiagnostics = append(loadDiagnostics, staticDiagnostics...)
	checkedResolutions := uniqueResourceHealthResolutions(resolutions)
	hashes := make([]string, 0, len(checkedResolutions))
	for index, resolution := range checkedResolutions {
		single := s.checkSingleResourceLoadDiagnostics(resolution, checkedResolutions[:index+1])
		loadDiagnostics = append(loadDiagnostics, single.diagnostics...)
		hashes = append(hashes, single.hash)
		if HasBlockingDiagnostic(single.diagnostics) {
			break
		}
	}
	// Static parsing is advisory when the actual MaaFW loader accepts the
	// complete sequence (e.g. JSON duplicate keys or parser/default differences).
	if !HasBlockingDiagnostic(loadDiagnostics[len(staticDiagnostics):]) {
		for i := range staticDiagnostics {
			if loadDiagnostics[i].Severity == "error" {
				loadDiagnostics[i].Severity = "warning"
			}
		}
	}
	return resourceHealthLoadCheckResult{
		diagnostics: loadDiagnostics,
		hash:        aggregateResourceHealthHash(checkedResolutions, hashes),
		resolutions: checkedResolutions,
	}
}

func (s *Service) checkSingleResourceLoadDiagnostics(
	resolution mfw.ResourceBundleResolution,
	loadSequence []mfw.ResourceBundleResolution,
) resourceHealthLoadCheckResult {
	checker := s.resourceBundleChecker
	if checker == nil {
		checker = mfw.CheckResourceBundlesDetailed
	}

	paths := make([]string, 0, len(loadSequence))
	for _, item := range loadSequence {
		paths = append(paths, item.ResolvedPath)
	}
	hash, checkedResolutions, err := checker(paths)
	if err != nil {
		diagnostics := buildResourceLoadFailureDiagnostics(resolution, checkedResolutions, err)
		return resourceHealthLoadCheckResult{
			diagnostics: diagnostics,
			resolutions: []mfw.ResourceBundleResolution{resolution},
		}
	}

	return resourceHealthLoadCheckResult{
		diagnostics: []protocol.Diagnostic{withResourceHealthMeta(protocol.Diagnostic{
			Severity:   "info",
			Code:       "debug.resource.ready",
			Message:    "MaaFW 已成功加载该资源目录。",
			SourcePath: resolution.ResolvedPath,
			Data: map[string]interface{}{
				"bundlePath":   resolution.ResolvedPath,
				"inputPath":    resolution.InputPath,
				"inputAbsPath": resolution.InputAbsPath,
				"resolvedPath": resolution.ResolvedPath,
				"hash":         hash,
				"resolutions":  resourceHealthResolutionData(checkedResolutions),
			},
		}, resourceHealthCategoryLoading, "")},
		hash:        hash,
		resolutions: checkedResolutions,
	}
}

func (s *Service) checkGraphHealth(
	req protocol.ResourceHealthRequest,
) []protocol.Diagnostic {
	diagnostics := make([]protocol.Diagnostic, 0)
	graphSnapshot := req.GraphSnapshot
	resolverSnapshot := req.ResolverSnapshot
	resolutions, _ := s.resolveResources(req.ResourcePaths)
	resolverSnapshot.Nodes = effectiveResourceResolverNodes(resolverSnapshot.Nodes, resolutions, resolverSnapshot.RootFileID)

	fileIDs := make(map[string]struct{}, len(graphSnapshot.Files))
	if strings.TrimSpace(graphSnapshot.RootFileID) == "" {
		diagnostics = append(diagnostics, newResourceHealthDiagnostic(
			resourceHealthCategoryGraph,
			"error",
			"debug.graph.root_missing",
			"graph snapshot 缺少 rootFileId。",
			"确认当前编辑器存在根文件，再重新体检。",
		))
	}
	if len(graphSnapshot.Files) == 0 {
		diagnostics = append(diagnostics, newResourceHealthDiagnostic(
			resourceHealthCategoryGraph,
			"error",
			"debug.graph.empty",
			"当前图快照为空，无法确认调试合法性。",
			"先在当前图中创建或导入至少一个 Pipeline 节点，再重新体检。",
		))
	}

	rootFileFound := false
	for index, file := range graphSnapshot.Files {
		fieldPrefix := fmt.Sprintf("graphSnapshot.files[%d]", index)
		fileID := strings.TrimSpace(file.FileID)
		if fileID == "" {
			diagnostics = append(diagnostics, newResourceHealthFieldDiagnostic(
				resourceHealthCategoryGraph,
				"error",
				"debug.graph.file_id_missing",
				"graph snapshot 存在缺少 fileId 的文件项。",
				fmt.Sprintf("%s.fileId", fieldPrefix),
				"补齐文件标识后重新体检。",
			))
			continue
		}
		if _, exists := fileIDs[fileID]; exists {
			diagnostics = append(diagnostics, withResourceHealthMeta(protocol.Diagnostic{
				Severity:  "warning",
				Code:      "debug.graph.file_duplicate",
				Message:   "graph snapshot 中存在重复的 fileId。",
				FieldPath: fmt.Sprintf("%s.fileId", fieldPrefix),
				FileID:    fileID,
			}, resourceHealthCategoryGraph, "确认当前文件列表没有重复导出项后重新体检。"))
		}
		fileIDs[fileID] = struct{}{}
		if fileID == graphSnapshot.RootFileID {
			rootFileFound = true
		}
		if file.Pipeline == nil {
			diagnostics = append(diagnostics, newResourceHealthFieldDiagnostic(
				resourceHealthCategoryGraph,
				"error",
				"debug.graph.pipeline_missing",
				"graph snapshot 中存在缺少 pipeline 的文件项。",
				fmt.Sprintf("%s.pipeline", fieldPrefix),
				"先修复对应文件的 Pipeline 数据，再重新体检。",
			))
		}
	}
	if graphSnapshot.RootFileID != "" && len(graphSnapshot.Files) > 0 && !rootFileFound {
		diagnostics = append(diagnostics, withResourceHealthMeta(protocol.Diagnostic{
			Severity:  "error",
			Code:      "debug.graph.root_not_found",
			Message:   "graph snapshot 的 rootFileId 不在文件列表中。",
			FieldPath: "graphSnapshot.rootFileId",
			FileID:    graphSnapshot.RootFileID,
		}, resourceHealthCategoryGraph, "确认当前根文件仍在调试快照内后重新体检。"))
	}

	if strings.TrimSpace(resolverSnapshot.RootFileID) == "" {
		diagnostics = append(diagnostics, newResourceHealthDiagnostic(
			resourceHealthCategoryGraph,
			"error",
			"debug.resolver.root_missing",
			"resolver snapshot 缺少 rootFileId。",
			"重新生成当前图的 resolver snapshot 后再体检。",
		))
	} else if graphSnapshot.RootFileID != "" && resolverSnapshot.RootFileID != graphSnapshot.RootFileID {
		diagnostics = append(diagnostics, withResourceHealthMeta(protocol.Diagnostic{
			Severity: "error",
			Code:     "debug.resolver.root_mismatch",
			Message:  "graph snapshot 与 resolver snapshot 的 rootFileId 不一致。",
			Data: map[string]interface{}{
				"graphRootFileId":    graphSnapshot.RootFileID,
				"resolverRootFileId": resolverSnapshot.RootFileID,
			},
		}, resourceHealthCategoryGraph, "先刷新当前图和 resolver 导出，再重新体检。"))
	}

	if len(resolverSnapshot.Nodes) == 0 {
		diagnostics = append(diagnostics, newResourceHealthDiagnostic(
			resourceHealthCategoryGraph,
			"error",
			"debug.resolver.empty",
			"当前图没有可映射到运行时的 Pipeline 节点。",
			"确认当前图里存在可导出的 Pipeline 节点后重新体检。",
		))
	}

	runtimeIndex := make(map[string]protocol.NodeResolverSnapshotNode, len(resolverSnapshot.Nodes))
	nodeIndex := make(map[string]protocol.NodeResolverSnapshotNode, len(resolverSnapshot.Nodes))
	for index, node := range resolverSnapshot.Nodes {
		fieldPrefix := fmt.Sprintf("resolverSnapshot.nodes[%d]", index)
		fileID := strings.TrimSpace(node.FileID)
		nodeID := strings.TrimSpace(node.NodeID)
		runtimeName := node.RuntimeName
		if fileID == "" {
			diagnostics = append(diagnostics, newResourceHealthFieldDiagnostic(
				resourceHealthCategoryGraph,
				"error",
				"debug.resolver.file_id_missing",
				"resolver snapshot 存在缺少 fileId 的节点。",
				fmt.Sprintf("%s.fileId", fieldPrefix),
				"补齐该节点的 fileId 后重新体检。",
			))
			continue
		}
		if nodeID == "" {
			diagnostics = append(diagnostics, newResourceHealthFieldDiagnostic(
				resourceHealthCategoryGraph,
				"error",
				"debug.resolver.node_id_missing",
				"resolver snapshot 存在缺少 nodeId 的节点。",
				fmt.Sprintf("%s.nodeId", fieldPrefix),
				"补齐该节点的 nodeId 后重新体检。",
			))
			continue
		}
		if runtimeName == "" {
			diagnostics = append(diagnostics, newResourceHealthFieldDiagnostic(
				resourceHealthCategoryGraph,
				"error",
				"debug.resolver.runtime_missing",
				"resolver snapshot 存在缺少 runtimeName 的节点。",
				fmt.Sprintf("%s.runtimeName", fieldPrefix),
				"补齐该节点的 runtimeName 后重新体检。",
			))
			continue
		}

		nodeKey := resourceHealthNodeKey(fileID, nodeID)
		if previous, exists := nodeIndex[nodeKey]; exists {
			diagnostics = append(diagnostics, withResourceHealthMeta(protocol.Diagnostic{
				Severity:   "error",
				Code:       "debug.resolver.node_duplicate",
				Message:    "resolver snapshot 中存在重复的 fileId / nodeId 组合。",
				FileID:     fileID,
				NodeID:     nodeID,
				SourcePath: node.SourcePath,
				Data: map[string]interface{}{
					"runtimeName":         runtimeName,
					"previousRuntimeName": previous.RuntimeName,
					"previousSourcePath":  previous.SourcePath,
				},
			}, resourceHealthCategoryGraph, "确认节点 ID 没有重复，或重新导出 resolver snapshot 后再体检。"))
		} else {
			nodeIndex[nodeKey] = node
		}

		runtimeKey := runtimeName
		if previous, exists := runtimeIndex[runtimeKey]; exists {
			diagnostics = append(diagnostics, withResourceHealthMeta(protocol.Diagnostic{
				Severity:   "warning",
				Code:       "debug.resolver.runtime_duplicate",
				Message:    "resolver snapshot 中同一运行时名称有多个来源，节点定位可能存在歧义。",
				FileID:     fileID,
				NodeID:     nodeID,
				SourcePath: node.SourcePath,
				Data: map[string]interface{}{
					"runtimeName":        runtimeName,
					"previousFileId":     previous.FileID,
					"previousNodeId":     previous.NodeID,
					"previousSourcePath": previous.SourcePath,
				},
			}, resourceHealthCategoryGraph, "确认资源加载顺序与节点来源；跨 Bundle 同名覆盖合法，同一 Bundle 跨文件重名由 MaaFW 加载检查判定。"))
		} else {
			runtimeIndex[runtimeKey] = node
		}
	}

	for index, edge := range resolverSnapshot.Edges {
		fieldPrefix := fmt.Sprintf("resolverSnapshot.edges[%d]", index)
		fromRuntimeName := edge.FromRuntimeName
		toRuntimeName := edge.ToRuntimeName
		if fromRuntimeName == "" {
			diagnostics = append(diagnostics, newResourceHealthFieldDiagnostic(
				resourceHealthCategoryGraph,
				"error",
				"debug.resolver.edge_source_missing",
				"resolver snapshot 存在缺少起点 runtimeName 的边。",
				fmt.Sprintf("%s.fromRuntimeName", fieldPrefix),
				"补齐边的起点 runtimeName 后重新体检。",
			))
		} else if _, exists := runtimeIndex[fromRuntimeName]; !exists {
			diagnostics = append(diagnostics, withResourceHealthMeta(protocol.Diagnostic{
				Severity:  "warning",
				Code:      "debug.resolver.edge_source_unknown",
				Message:   "resolver edge 的起点 runtimeName 不存在。",
				FieldPath: fmt.Sprintf("%s.fromRuntimeName", fieldPrefix),
				Data: map[string]interface{}{
					"runtimeName": fromRuntimeName,
					"edgeId":      edge.EdgeID,
				},
			}, resourceHealthCategoryGraph, "修复该边指向的起点节点后重新体检。"))
		}
		if toRuntimeName == "" {
			diagnostics = append(diagnostics, newResourceHealthFieldDiagnostic(
				resourceHealthCategoryGraph,
				"error",
				"debug.resolver.edge_target_missing",
				"resolver snapshot 存在缺少终点 runtimeName 的边。",
				fmt.Sprintf("%s.toRuntimeName", fieldPrefix),
				"补齐边的终点 runtimeName 后重新体检。",
			))
		} else if _, exists := runtimeIndex[toRuntimeName]; !exists && edge.Reason != "anchor" {
			diagnostics = append(diagnostics, withResourceHealthMeta(protocol.Diagnostic{
				Severity:  "warning",
				Code:      "debug.resolver.edge_target_unknown",
				Message:   "resolver 快照中未找到连线终点，节点是否可用由资源加载和运行时决定。",
				FieldPath: fmt.Sprintf("%s.toRuntimeName", fieldPrefix),
				Data: map[string]interface{}{
					"runtimeName": toRuntimeName,
					"edgeId":      edge.EdgeID,
				},
			}, resourceHealthCategoryGraph, "修复该边指向的终点节点后重新体检。"))
		}
	}

	diagnostics = append(diagnostics, s.checkGraphTarget(req, resolverSnapshot.Nodes)...)
	if len(diagnostics) == 0 {
		diagnostics = append(diagnostics, newResourceHealthDiagnostic(
			resourceHealthCategoryGraph,
			"info",
			"debug.graph.ready",
			"流程图校验通过。",
			"",
		))
	}
	return diagnostics
}

func (s *Service) checkGraphTarget(
	req protocol.ResourceHealthRequest,
	nodes []protocol.NodeResolverSnapshotNode,
) []protocol.Diagnostic {
	if req.Target == nil {
		return []protocol.Diagnostic{newResourceHealthDiagnostic(
			resourceHealthCategoryGraph,
			"error",
			"debug.target.missing",
			"当前调试上下文缺少目标节点。",
			"在中控台选择可调试节点，或先把节点设为调试入口后重新体检。",
		)}
	}

	target := *req.Target
	if strings.TrimSpace(target.FileID) == "" ||
		strings.TrimSpace(target.NodeID) == "" ||
		strings.TrimSpace(target.RuntimeName) == "" {
		return []protocol.Diagnostic{withResourceHealthMeta(protocol.Diagnostic{
			Severity:   "error",
			Code:       "debug.target.incomplete",
			Message:    "当前目标节点信息不完整。",
			FileID:     target.FileID,
			NodeID:     target.NodeID,
			SourcePath: target.SourcePath,
		}, resourceHealthCategoryGraph, "重新选择调试目标，确保目标节点能解析到完整的 fileId / nodeId / runtimeName。")}
	}

	found := false
	for _, node := range nodes {
		if node.RuntimeName == target.RuntimeName && node.FileID == target.FileID && node.NodeID == target.NodeID {
			found = true
			break
		}
	}
	if !found {
		return []protocol.Diagnostic{withResourceHealthMeta(protocol.Diagnostic{
			Severity:   "error",
			Code:       "debug.target.not_in_resolver",
			Message:    "目标节点不在 resolver snapshot 中。",
			FileID:     target.FileID,
			NodeID:     target.NodeID,
			SourcePath: target.SourcePath,
			Data: map[string]interface{}{
				"runtimeName": target.RuntimeName,
			},
		}, resourceHealthCategoryGraph, "重新选择入口节点，或修复节点 JSON / prefix / runtimeName 映射后重新体检。")}
	}
	return nil
}

func annotateResourceHealthDiagnostics(
	diagnostics []protocol.Diagnostic,
	category string,
	suggestion func(protocol.Diagnostic) string,
) []protocol.Diagnostic {
	if len(diagnostics) == 0 {
		return nil
	}
	annotated := make([]protocol.Diagnostic, 0, len(diagnostics))
	for _, diagnostic := range diagnostics {
		annotated = append(annotated, withResourceHealthMeta(
			diagnostic,
			category,
			suggestion(diagnostic),
		))
	}
	return annotated
}

func resourceResolutionSuggestion(diagnostic protocol.Diagnostic) string {
	switch diagnostic.Code {
	case "debug.resource.resolved":
		return "若解析结果不是预期 bundle 根目录，请在调试配置里改成更精确的资源路径。"
	case "debug.resource.duplicate":
		return "删除重复路径，只保留一个 bundle 根目录后重新体检。"
	case "debug.resource.empty":
		return "先在调试配置里补充资源路径，或等待 LocalBridge 扫描出资源包后重新体检。"
	default:
		return "检查资源路径是否指向正确的 bundle 根目录；若存在歧义，请改成更精确的绝对路径后重新体检。"
	}
}

func newResourceHealthDiagnostic(
	category string,
	severity string,
	code string,
	message string,
	suggestion string,
) protocol.Diagnostic {
	return withResourceHealthMeta(protocol.Diagnostic{
		Severity: severity,
		Code:     code,
		Message:  message,
	}, category, suggestion)
}

func newResourceHealthFieldDiagnostic(
	category string,
	severity string,
	code string,
	message string,
	fieldPath string,
	suggestion string,
) protocol.Diagnostic {
	return withResourceHealthMeta(protocol.Diagnostic{
		Severity:  severity,
		Code:      code,
		Message:   message,
		FieldPath: fieldPath,
	}, category, suggestion)
}

func withResourceHealthMeta(
	diagnostic protocol.Diagnostic,
	category string,
	suggestion string,
) protocol.Diagnostic {
	data := make(map[string]interface{}, len(diagnostic.Data)+2)
	for key, value := range diagnostic.Data {
		data[key] = value
	}
	data["category"] = category
	if suggestion != "" {
		data["suggestion"] = suggestion
	}
	diagnostic.Data = data
	return diagnostic
}

func buildResourceLoadFailureDiagnostics(
	resolution mfw.ResourceBundleResolution,
	checkedResolutions []mfw.ResourceBundleResolution,
	err error,
) []protocol.Diagnostic {
	var loadErr *mfw.ResourceLoadError
	if errors.As(err, &loadErr) && len(loadErr.Details) > 0 {
		diagnostics := make([]protocol.Diagnostic, 0, len(loadErr.Details))
		for _, detail := range loadErr.Details {
			data := detail.DiagnosticData()
			data["bundlePath"] = resolution.ResolvedPath
			data["inputPath"] = resolution.InputPath
			data["inputAbsPath"] = resolution.InputAbsPath
			data["resolvedPath"] = resolution.ResolvedPath
			data["resolutions"] = resourceHealthResolutionData(checkedResolutions)

			sourcePath := resolution.ResolvedPath
			if detail.File != "" {
				sourcePath = detail.File
			}
			fieldPath := detail.Field
			if fieldPath == "" {
				fieldPath = detail.Pointer
			}
			code := "debug.resource.load_failed"
			if detail.Code != "" {
				code = "debug.resource.load_" + detail.Code
			}
			diagnostics = append(diagnostics, withResourceHealthMeta(protocol.Diagnostic{
				Severity:   "error",
				Code:       code,
				Message:    detail.FormatMessage(),
				FieldPath:  fieldPath,
				SourcePath: sourcePath,
				Data:       data,
			}, resourceHealthCategoryLoading, detail.Suggestion()))
		}
		return diagnostics
	}

	return []protocol.Diagnostic{withResourceHealthMeta(protocol.Diagnostic{
		Severity:   "error",
		Code:       "debug.resource.load_failed",
		Message:    err.Error(),
		SourcePath: resolution.ResolvedPath,
		Data: map[string]interface{}{
			"bundlePath":   resolution.ResolvedPath,
			"inputPath":    resolution.InputPath,
			"inputAbsPath": resolution.InputAbsPath,
			"resolvedPath": resolution.ResolvedPath,
			"resolutions":  resourceHealthResolutionData(checkedResolutions),
		},
	}, resourceHealthCategoryLoading, "检查该 bundle 目录结构、Lib 目录与资源版本是否匹配后重新体检。")}
}

func resourceHealthNodeKey(fileID string, nodeID string) string {
	return fileID + "\x00" + nodeID
}

func resourceHealthResolutionData(
	resolutions []mfw.ResourceBundleResolution,
) []map[string]interface{} {
	if len(resolutions) == 0 {
		return nil
	}
	items := make([]map[string]interface{}, 0, len(resolutions))
	for _, resolution := range resolutions {
		items = append(items, resolution.DiagnosticData())
	}
	return items
}

func uniqueResourceHealthResolutions(
	resolutions []mfw.ResourceBundleResolution,
) []mfw.ResourceBundleResolution {
	if len(resolutions) == 0 {
		return nil
	}
	unique := make([]mfw.ResourceBundleResolution, 0, len(resolutions))
	seen := make(map[string]struct{}, len(resolutions))
	for _, resolution := range resolutions {
		key := resolvedPathKey(resolution.ResolvedPath)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		unique = append(unique, resolution)
	}
	return unique
}

func aggregateResourceHealthHash(
	resolutions []mfw.ResourceBundleResolution,
	hashes []string,
) string {
	if len(resolutions) == 0 || len(hashes) == 0 || len(resolutions) != len(hashes) {
		return ""
	}
	if len(hashes) == 1 {
		return hashes[0]
	}
	hasher := sha256.New()
	for index, resolution := range resolutions {
		_, _ = hasher.Write([]byte(resolution.ResolvedPath))
		_, _ = hasher.Write([]byte{0})
		_, _ = hasher.Write([]byte(hashes[index]))
		_, _ = hasher.Write([]byte{'\n'})
	}
	return hex.EncodeToString(hasher.Sum(nil))
}
