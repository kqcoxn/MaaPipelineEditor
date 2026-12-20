package runtime

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	maa "github.com/MaaXYZ/maa-framework-go/v4"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/debug/artifact"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/debug/events"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/debug/protocol"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/debug/runutil"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/logger"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/mfw"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/utils"
)

type Runtime struct {
	sessionID     string
	runID         string
	mode          protocol.RunMode
	entry         string
	target        *protocol.NodeTarget
	input         *protocol.RunInput
	resolver      protocol.NodeResolverSnapshot
	override      map[string]interface{}
	policy        protocol.ArtifactPolicy
	resourcePaths []string

	adapter        *mfw.MaaFWAdapter
	virtualDisplay *mfw.VirtualDisplayController
	sandboxCleanup func()
	taskJob        *maa.TaskJob
	stopJob       *maa.TaskJob
	contextSinkID int64
	taskerSinkID  int64
	agentClients  []*maa.AgentClient
	agentPool     *AgentPool

	emit events.EmitFunc

	mu sync.Mutex
}

type Result struct {
	Status    string
	OK        bool
	Cancelled bool
	Err       error
}

func New(
	service *mfw.Service,
	root string,
	sessionID string,
	runID string,
	req protocol.RunRequest,
	artifacts *artifact.Store,
	agentPool *AgentPool,
	emit events.EmitFunc,
) (*Runtime, error) {
	entry, err := EntryForRequest(req)
	if err != nil {
		return nil, err
	}

	resourcePaths := normalizeResourcePaths(req.Profile.ResourcePaths)
	if len(resourcePaths) == 0 {
		return nil, fmt.Errorf("profile.resourcePaths 不能为空")
	}

	adapter := mfw.NewMaaFWAdapter()
	var virtualDisplay *mfw.VirtualDisplayController
	var ownedSandboxCleanup func()
	cleanup := func() {
		adapter.Destroy()
		if virtualDisplay != nil {
			_ = mfw.DestroyController(virtualDisplay.Controller)
		}
		if ownedSandboxCleanup != nil {
			ownedSandboxCleanup()
			ownedSandboxCleanup = nil
		}
	}

	controllerID, err := ControllerID(req)
	if err != nil {
		cleanup()
		return nil, err
	}
	controllerInfo, err := service.ControllerManager().GetController(controllerID)
	if err != nil {
		cleanup()
		return nil, fmt.Errorf("获取控制器失败: %w", err)
	}
	controller, ok := controllerInfo.Controller.(*maa.Controller)
	if !ok || controller == nil {
		cleanup()
		return nil, fmt.Errorf("控制器实例不可用: %s", controllerID)
	}
	if !controller.Connected() {
		cleanup()
		return nil, fmt.Errorf("控制器未连接: %s", controllerID)
	}
	resolution, err := mfw.ScreenshotResolutionFromControllerOptions(req.Profile.Controller.Options)
	if err != nil {
		cleanup()
		return nil, fmt.Errorf("解析调试截图分辨率失败: %w", err)
	}
	virtualDisplayID, err := mfw.VirtualDisplayIDFromControllerOptions(req.Profile.Controller.Options)
	if err != nil {
		cleanup()
		return nil, fmt.Errorf("解析调试虚拟显示器目标失败: %w", err)
	}
	activeController := controller
	if virtualDisplayID != "" {
		virtualDisplay, err = service.ControllerManager().NewAdbVirtualDisplayController(controllerID, virtualDisplayID)
		if err != nil {
			cleanup()
			return nil, fmt.Errorf("创建虚拟显示器调试控制器失败: %w", err)
		}
		if err := mfw.ApplyScreenshotResolution(virtualDisplay.Controller, resolution); err != nil {
			cleanup()
			return nil, fmt.Errorf("设置虚拟显示器调试截图分辨率失败: %w", err)
		}
		activeController = virtualDisplay.Controller
	} else if err := service.ControllerManager().SetScreenshotResolution(controllerID, resolution); err != nil {
		cleanup()
		return nil, fmt.Errorf("设置调试截图分辨率失败: %w", err)
	}
	adapter.SetController(activeController, controllerInfo.Type, controllerInfo.UUID)

	baseResolutions, err := mfw.ResolveResourceBundlePaths(resourcePaths)
	if err != nil {
		cleanup()
		return nil, fmt.Errorf("解析资源路径失败: %w", err)
	}
	stagePlan, err := planSandboxBundleStage(root, req, baseResolutions)
	if err != nil {
		cleanup()
		return nil, err
	}

	// 判断是否有启用的 agent，决定 Resource 的来源
	enabledAgents := filterEnabledAgents(req.Profile.Agents)
	usePoolResource := len(enabledAgents) > 0 && agentPool != nil
	var preparedAgents []protocol.AgentProfile

	if usePoolResource {
		preparedAgents = prepareEnabledAgents(enabledAgents)
		if len(preparedAgents) == 0 {
			cleanup()
			return nil, fmt.Errorf("没有可用的已启用 agent 配置")
		}
		// 先同步（必要时直接按目标沙盒/磁盘状态一次性创建）共享 Resource，
		// 避免首次 sandbox 运行时 EnsureBound 先加载磁盘再立即 Clear 重载的双重开销。
		if err := agentPool.SyncResource(baseResolutions, stagePlan.StateKey(), stagePlan.Materialize); err != nil {
			cleanup()
			return nil, fmt.Errorf("同步共享资源失败: %w", err)
		}
		// 通过 Pool 确保 agent 已绑定该共享 Resource。
		// Pool 拥有 Resource 生命周期，agent 连接不会因 Runtime 销毁而断开。
		for _, prepared := range preparedAgents {
			if _, ensureErr := agentPool.EnsureBound(prepared, resourcePaths); ensureErr != nil {
				if requiredAgent(prepared) {
					cleanup()
					return nil, fmt.Errorf("agent EnsureBound 失败: %w", ensureErr)
				}
			}
		}
		// 获取 Pool 的 Resource 供 Tasker 使用（与 agent 共享同一个 Resource）
		var poolResource *maa.Resource
		for _, prepared := range preparedAgents {
			if r := agentPool.GetResource(prepared); r != nil {
				poolResource = r
				break
			}
		}
		if poolResource == nil {
			cleanup()
			return nil, fmt.Errorf("agent pool resource 为空")
		}
		adapter.SetBorrowedResource(poolResource)

		// Connect agent（必须在 InitTasker 之前，确保 handlers 已注册到 Resource）
		for _, prepared := range preparedAgents {
			client, _ := agentPool.Acquire(prepared)
			if client == nil {
				continue
			}
			if !client.Connected() {
				if prepared.TimeoutMS > 0 {
					_ = client.SetTimeout(time.Duration(prepared.TimeoutMS) * time.Millisecond)
				}
				if err := connectAgent(prepared, client); err != nil {
					if requiredAgent(prepared) {
						cleanup()
						return nil, fmt.Errorf("agent 连接失败: %w", err)
					}
				}
			}
		}
	} else {
		// 无 agent 时，adapter 自己创建并拥有 Resource
		effectiveResolutions, stageCleanup, stageErr := stagePlan.Materialize()
		if stageErr != nil {
			cleanup()
			return nil, stageErr
		}
		ownedSandboxCleanup = stageCleanup

		emitResourceLoadDiagnostics(sessionID, runID, emit, "starting", resourcePaths, nil)
		if err := adapter.LoadResolvedResourcesWithProgress(effectiveResolutions, func(index int, total int, resolution mfw.ResourceBundleResolution, status string, err error) {
			diagResolution := resolution
			if index >= 0 && index < len(baseResolutions) {
				diagResolution = baseResolutions[index]
			}
			emitResourceLoadDiagnostic(sessionID, runID, emit, index, total, diagResolution, status, err)
		}); err != nil {
			cleanup()
			return nil, fmt.Errorf("加载资源失败: %w", err)
		}
	}

	override, overrideBundle, err := resolveRuntimeOverride(root, req, entry, stagePlan)
	if err != nil {
		cleanup()
		return nil, err
	}
	emitPipelineOverrideDiagnostics(sessionID, runID, emit, entry, overrideBundle)
	if err := adapter.InitTasker(); err != nil {
		cleanup()
		if virtualDisplay != nil {
			if scErr := virtualDisplay.LastScreencapError(); scErr != nil {
				return nil, fmt.Errorf("初始化任务截图失败: %w", scErr)
			}
		}
		return nil, fmt.Errorf("初始化 Tasker 失败: %w", err)
	}

	policy := protocol.ArtifactPolicy{}
	if req.ArtifactPolicy != nil {
		policy = *req.ArtifactPolicy
	}
	applyDebugObservationPolicy(policy)
	normalizer := events.NewNormalizer(sessionID, runID, req.ResolverSnapshot, policy, artifacts, emit)
	contextSinkID := adapter.AddContextSink(normalizer)
	taskerSinkID := adapter.AddTaskerSink(normalizer)

	r := &Runtime{
		sessionID:     sessionID,
		runID:         runID,
		mode:          req.Mode,
		entry:         entry,
		target:        req.Target,
		input:         req.Input,
		resolver:      req.ResolverSnapshot,
		override:      override,
		policy:        policy,
		resourcePaths:  resourcePaths,
		adapter:        adapter,
		virtualDisplay: virtualDisplay,
		sandboxCleanup: ownedSandboxCleanup,
		contextSinkID:  contextSinkID,
		taskerSinkID:  taskerSinkID,
		agentPool:     agentPool,
		emit:          emit,
	}

	if usePoolResource {
		// agent 已在 InitTasker 之前连接，记录到 Runtime
		for _, prepared := range preparedAgents {
			client, _ := agentPool.Acquire(prepared)
			if client != nil && client.Connected() && client.Alive() {
				r.agentClients = append(r.agentClients, client)
				r.emitAgentDiagnostic(prepared, "info", "debug.agent.connected", "agent 复用已有连接", nil, nil)
			}
		}
	} else if len(req.Profile.Agents) > 0 {
		if err := r.connectAgents(req.Profile.Agents); err != nil {
			r.Destroy()
			return nil, err
		}
	}

	return r, nil
}

func EntryForRequest(req protocol.RunRequest) (string, error) {
	switch req.Mode {
	case protocol.RunModeRunFromNode,
		protocol.RunModeSingleNodeRun,
		protocol.RunModeRecognitionOnly,
		protocol.RunModeActionOnly:
		if req.Target == nil {
			return "", fmt.Errorf("%s 缺少 target", req.Mode)
		}
		entry := strings.TrimSpace(req.Target.RuntimeName)
		if entry == "" {
			return "", fmt.Errorf("%s 缺少 target.runtimeName", req.Mode)
		}
		return entry, nil
	default:
		return "", fmt.Errorf("暂不支持 run mode: %s", req.Mode)
	}
}

func ControllerID(req protocol.RunRequest) (string, error) {
	options := req.Profile.Controller.Options
	for _, key := range []string{"controllerId", "controller_id"} {
		if value, ok := options[key].(string); ok && strings.TrimSpace(value) != "" {
			return strings.TrimSpace(value), nil
		}
	}
	return "", fmt.Errorf("缺少必需字段: profile.controller.options.controllerId")
}

func PipelineOverride(root string, req protocol.RunRequest) (map[string]interface{}, error) {
	overrideBundle, err := buildPipelineOverrideBundle(root, req)
	if err != nil {
		return nil, err
	}
	return overrideBundle.Merged, nil
}

type pipelineOverrideBundle struct {
	Entry           string
	Base            map[string]interface{}
	RequestOverride map[string]interface{}
	Merged          map[string]interface{}
}

func resolveRuntimeOverride(
	root string,
	req protocol.RunRequest,
	entry string,
	stagePlan *sandboxStagePlan,
) (map[string]interface{}, pipelineOverrideBundle, error) {
	if stagePlan == nil || !stagePlan.Staged {
		bundle, err := buildPipelineOverrideBundle(root, req)
		if err != nil {
			return nil, pipelineOverrideBundle{}, err
		}
		return bundle.Merged, bundle, nil
	}

	// 目标文件已通过沙盒临时资源包完整替换并加载，运行时只需叠加请求级临时覆写，
	// 避免整文件深拷贝、破坏 default_pipeline.json 继承或触发增量合并残留。
	requestMerged, err := mergeRequestOverrides(map[string]interface{}{}, req.Overrides)
	if err != nil {
		return nil, pipelineOverrideBundle{}, err
	}
	entryRequestOverride, err := collectEntryRequestOverride(entry, req.Overrides)
	if err != nil {
		return nil, pipelineOverrideBundle{}, err
	}

	diagMerged := map[string]interface{}{}
	if baseEntry, ok := stagePlan.TargetPipeline[entry].(map[string]interface{}); ok && baseEntry != nil {
		if entryRequestOverride != nil {
			diagMerged[entry] = deepMergeOverrideMap(baseEntry, entryRequestOverride)
		} else {
			diagMerged[entry] = baseEntry
		}
	} else if entryRequestOverride != nil {
		diagMerged[entry] = entryRequestOverride
	}

	return requestMerged, pipelineOverrideBundle{
		Entry:           entry,
		Base:            stagePlan.TargetPipeline,
		RequestOverride: entryRequestOverride,
		Merged:          diagMerged,
	}, nil
}

func buildPipelineOverrideBundle(root string, req protocol.RunRequest) (pipelineOverrideBundle, error) {
	selectedFileID, selectedSourcePath := resolveRunSource(req)
	entry, err := EntryForRequest(req)
	if err != nil {
		return pipelineOverrideBundle{}, err
	}

	var baseOverride map[string]interface{}
	materializeDefaults := false
	switch req.Profile.SavePolicy {
	case "sandbox":
		if file := findGraphFileSnapshot(req, selectedFileID, selectedSourcePath); file != nil {
			baseOverride = file.Pipeline
			materializeDefaults = true
			break
		}
		if selectedSourcePath == "" {
			return pipelineOverrideBundle{}, fmt.Errorf("sandbox 模式未找到目标文件快照: %s", selectedFileID)
		}
		override, err := loadPipelineOverrideFromDisk(root, selectedSourcePath)
		if err != nil {
			return pipelineOverrideBundle{}, err
		}
		baseOverride = override
	case "save-open-files", "use-disk":
		sourcePath, err := resolveRunSourcePath(root, req, selectedFileID, selectedSourcePath)
		if err != nil {
			return pipelineOverrideBundle{}, err
		}
		override, err := loadPipelineOverrideFromDisk(root, sourcePath)
		if err != nil {
			return pipelineOverrideBundle{}, err
		}
		baseOverride = override
	default:
		return pipelineOverrideBundle{}, fmt.Errorf("不支持的 savePolicy: %s", req.Profile.SavePolicy)
	}

	clonedBaseOverride, err := cloneOverride(baseOverride)
	if err != nil {
		return pipelineOverrideBundle{}, err
	}
	if materializeDefaults {
		materializePipelineDefaults(clonedBaseOverride)
	}
	requestOverride, err := collectEntryRequestOverride(entry, req.Overrides)
	if err != nil {
		return pipelineOverrideBundle{}, err
	}
	mergedOverride, err := mergeRequestOverrides(clonedBaseOverride, req.Overrides)
	if err != nil {
		return pipelineOverrideBundle{}, err
	}
	return pipelineOverrideBundle{
		Entry:           entry,
		Base:            baseOverride,
		RequestOverride: requestOverride,
		Merged:          mergedOverride,
	}, nil
}

func materializePipelineDefaults(override map[string]interface{}) {
	for runtimeName, value := range override {
		if strings.HasPrefix(runtimeName, "$") {
			continue
		}
		node, ok := value.(map[string]interface{})
		if !ok || node == nil {
			continue
		}
		if _, exists := node["recognition"]; !exists {
			node["recognition"] = map[string]interface{}{
				"type":  string(maa.RecognitionTypeDirectHit),
				"param": map[string]interface{}{},
			}
		}
		if _, exists := node["action"]; !exists {
			node["action"] = map[string]interface{}{
				"type":  string(maa.ActionTypeDoNothing),
				"param": map[string]interface{}{},
			}
		}
	}
}

func resolveRunSource(req protocol.RunRequest) (string, string) {
	fileID := strings.TrimSpace(req.GraphSnapshot.RootFileID)
	sourcePath := ""

	if strings.TrimSpace(req.Profile.Entry.FileID) != "" {
		fileID = strings.TrimSpace(req.Profile.Entry.FileID)
	}
	if strings.TrimSpace(req.Profile.Entry.SourcePath) != "" {
		sourcePath = strings.TrimSpace(req.Profile.Entry.SourcePath)
	}
	if req.Target != nil {
		if strings.TrimSpace(req.Target.FileID) != "" {
			fileID = strings.TrimSpace(req.Target.FileID)
		}
		if strings.TrimSpace(req.Target.SourcePath) != "" {
			sourcePath = strings.TrimSpace(req.Target.SourcePath)
		}
	}

	if sourcePath == "" {
		if file := findGraphFileSnapshot(req, fileID, ""); file != nil && strings.TrimSpace(file.Path) != "" {
			sourcePath = strings.TrimSpace(file.Path)
		}
	}

	return fileID, sourcePath
}

func findGraphFileSnapshot(
	req protocol.RunRequest,
	fileID string,
	sourcePath string,
) *protocol.GraphFileSnapshot {
	trimmedFileID := strings.TrimSpace(fileID)
	trimmedSourcePath := strings.TrimSpace(sourcePath)
	for i := range req.GraphSnapshot.Files {
		file := &req.GraphSnapshot.Files[i]
		if trimmedFileID != "" && strings.TrimSpace(file.FileID) == trimmedFileID {
			return file
		}
		if trimmedSourcePath != "" && strings.TrimSpace(file.Path) == trimmedSourcePath {
			return file
		}
	}
	return nil
}

func resolveRunSourcePath(
	root string,
	req protocol.RunRequest,
	fileID string,
	sourcePath string,
) (string, error) {
	if strings.TrimSpace(sourcePath) != "" {
		return normalizeRunSourcePath(root, sourcePath)
	}
	if file := findGraphFileSnapshot(req, fileID, ""); file != nil && strings.TrimSpace(file.Path) != "" {
		return normalizeRunSourcePath(root, file.Path)
	}
	if looksLikeJSONPath(fileID) {
		return normalizeRunSourcePath(root, fileID)
	}
	return "", fmt.Errorf("%s 模式要求目标文件已保存到磁盘", req.Profile.SavePolicy)
}

func normalizeRunSourcePath(root string, candidate string) (string, error) {
	trimmed := strings.TrimSpace(candidate)
	if trimmed == "" {
		return "", fmt.Errorf("目标文件路径为空")
	}

	resolved := filepath.Clean(trimmed)
	if root != "" && !filepath.IsAbs(resolved) {
		resolved = filepath.Join(root, resolved)
	}
	if root != "" {
		cleanRoot := filepath.Clean(root)
		rel, err := filepath.Rel(cleanRoot, resolved)
		if err != nil {
			return "", fmt.Errorf("无法校验目标文件路径: %w", err)
		}
		if rel == ".." || strings.HasPrefix(rel, fmt.Sprintf("..%c", filepath.Separator)) {
			return "", fmt.Errorf("目标文件不在工作区内: %s", resolved)
		}
	}
	return resolved, nil
}

func loadPipelineOverrideFromDisk(root string, candidate string) (map[string]interface{}, error) {
	resolved, err := normalizeRunSourcePath(root, candidate)
	if err != nil {
		return nil, err
	}
	data, err := os.ReadFile(resolved)
	if err != nil {
		return nil, fmt.Errorf("读取调试目标文件失败: %w", err)
	}

	var parsed map[string]interface{}
	if err := utils.ParseJSONC(data, &parsed); err != nil {
		return nil, fmt.Errorf("解析调试目标文件失败: %w", err)
	}
	if len(parsed) == 0 {
		return nil, fmt.Errorf("调试目标文件内容为空: %s", resolved)
	}
	return parsed, nil
}

func looksLikeJSONPath(value string) bool {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return false
	}
	lower := strings.ToLower(trimmed)
	if strings.HasSuffix(lower, ".json") || strings.HasSuffix(lower, ".jsonc") {
		return true
	}
	return strings.Contains(trimmed, "/") || strings.Contains(trimmed, `\`)
}

func (r *Runtime) Start() error {
	r.mu.Lock()
	defer r.mu.Unlock()

	if r.adapter == nil {
		return fmt.Errorf("runtime 已释放")
	}
	if r.taskJob != nil && !r.taskJob.Done() {
		return fmt.Errorf("debug run 已在执行中: %s", r.runID)
	}

	logger.Info("DebugVNext", "启动调试运行: session=%s run=%s mode=%s entry=%s", r.sessionID, r.runID, r.mode, r.entry)

	switch r.mode {
	case protocol.RunModeRunFromNode:
		return r.startTask(r.override)
	case protocol.RunModeSingleNodeRun:
		override, err := r.singleNodeOverride()
		if err != nil {
			return err
		}
		return r.startTask(override)
	case protocol.RunModeRecognitionOnly:
		return r.startDirectRecognition()
	case protocol.RunModeActionOnly:
		return r.startDirectAction()
	default:
		return fmt.Errorf("暂不支持 run mode: %s", r.mode)
	}
}

func (r *Runtime) Entry() string {
	return r.entry
}

func (r *Runtime) startTask(override map[string]interface{}) error {
	if !r.entryExists(override) {
		return fmt.Errorf("入口节点不存在: %s", r.entry)
	}
	var (
		job *maa.TaskJob
		err error
	)
	if len(override) > 0 {
		job, err = r.adapter.PostTask(r.entry, override)
	} else {
		job, err = r.adapter.PostTask(r.entry)
	}
	if err != nil {
		return err
	}
	if job == nil {
		return fmt.Errorf("提交任务失败")
	}
	if err := job.Error(); err != nil {
		return fmt.Errorf("提交任务失败: %w", err)
	}
	r.taskJob = job
	return nil
}

func (r *Runtime) startDirectRecognition() error {
	override, err := r.directModeOverride(protocol.RunModeRecognitionOnly)
	if err != nil {
		return err
	}
	return r.startTask(override)
}

func (r *Runtime) startDirectAction() error {
	override, err := r.directModeOverride(protocol.RunModeActionOnly)
	if err != nil {
		return err
	}
	return r.startTask(override)
}

func (r *Runtime) singleNodeOverride() (map[string]interface{}, error) {
	override, err := cloneOverride(r.override)
	if err != nil {
		return nil, err
	}
	node, ok := override[r.entry].(map[string]interface{})
	if !ok {
		if raw, exists := r.adapter.GetNodeJSON(r.entry); exists {
			var parsed map[string]interface{}
			if err := json.Unmarshal([]byte(raw), &parsed); err == nil {
				node = parsed
			}
		}
	}
	if node == nil {
		return nil, fmt.Errorf("无法构造单节点运行 override: %s", r.entry)
	}
	node["next"] = []interface{}{}
	node["on_error"] = []interface{}{}
	override[r.entry] = node
	return override, nil
}

func (r *Runtime) directModeOverride(mode protocol.RunMode) (map[string]interface{}, error) {
	override, err := r.singleNodeOverride()
	if err != nil {
		return nil, err
	}
	node, ok := override[r.entry].(map[string]interface{})
	if !ok || node == nil {
		return nil, fmt.Errorf("failed to build direct-mode override: %s", r.entry)
	}
	switch mode {
	case protocol.RunModeRecognitionOnly:
		node["action"] = map[string]interface{}{
			"type":  string(maa.ActionTypeDoNothing),
			"param": map[string]interface{}{},
		}
	case protocol.RunModeActionOnly:
		node["recognition"] = map[string]interface{}{
			"type":  string(maa.RecognitionTypeDirectHit),
			"param": map[string]interface{}{},
		}
		node["inverse"] = false
	default:
		return nil, fmt.Errorf("unsupported direct mode override: %s", mode)
	}
	override[r.entry] = node
	return override, nil
}

func (r *Runtime) connectAgents(agents []protocol.AgentProfile) error {
	resource := r.adapter.GetResource()

	for _, agent := range agents {
		if !agent.Enabled {
			continue
		}
		prepared, err := normalizeAgentProfile(agent)
		if err != nil {
			if requiredAgent(agent) {
				return err
			}
			r.emitAgentDiagnostic(agent, "warning", "debug.agent.prepare_failed", err.Error(), nil, nil)
			continue
		}

		client, err := r.acquireAgentClient(prepared)
		if err != nil {
			if requiredAgent(prepared) {
				return err
			}
			r.emitAgentDiagnostic(prepared, "warning", "debug.agent.create_failed", err.Error(), nil, nil)
			continue
		}

		// 如果 agent 已连接（来自 Pool 复用），需要先断开再重连，
		// 因为 handlers 只在 Connect() 时注册到当时绑定的 Resource 上。
		if client.Connected() {
			_ = client.Disconnect()
		}

		// 绑定到 Runtime 的 Resource（Tasker 使用的同一个）
		if resource != nil {
			if err := client.BindResource(resource); err != nil {
				if requiredAgent(prepared) {
					return err
				}
				r.emitAgentDiagnostic(prepared, "warning", "debug.agent.bind_failed", err.Error(), nil, nil)
				continue
			}
		}

		if prepared.TimeoutMS > 0 {
			if err := client.SetTimeout(time.Duration(prepared.TimeoutMS) * time.Millisecond); err != nil {
				if requiredAgent(prepared) {
					return err
				}
				r.emitAgentDiagnostic(prepared, "warning", "debug.agent.timeout_failed", err.Error(), nil, nil)
				continue
			}
		}

		// Connect 会将 agent server 的 custom handlers 注册到当前绑定的 Resource 上
		if err := connectAgent(prepared, client); err != nil {
			if requiredAgent(prepared) {
				return err
			}
			r.emitAgentDiagnostic(prepared, "warning", "debug.agent.connect_failed", err.Error(), nil, nil)
			continue
		}

		r.agentClients = append(r.agentClients, client)
		r.emitAgentDiagnostic(prepared, "info", "debug.agent.connected", "agent 已连接", nil, nil)
	}
	return nil
}

func (r *Runtime) emitAgentDiagnostic(agent protocol.AgentProfile, severity string, code string, message string, recognitions []string, actions []string) {
	if r.emit == nil {
		return
	}
	data := map[string]interface{}{
		"severity":  severity,
		"code":      code,
		"message":   message,
		"agentId":   agent.ID,
		"transport": agent.Transport,
	}
	if recognitions != nil {
		data["customRecognitions"] = recognitions
	}
	if actions != nil {
		data["customActions"] = actions
	}
	r.emit(protocol.Event{
		SessionID: r.sessionID,
		RunID:     r.runID,
		Source:    "localbridge",
		Kind:      "diagnostic",
		Phase:     "completed",
		Status:    severity,
		Data:      data,
	})
}

func (r *Runtime) acquireAgentClient(agent protocol.AgentProfile) (*maa.AgentClient, error) {
	if r.agentPool != nil {
		return r.agentPool.Acquire(agent)
	}
	return createAgentClient(agent)
}

func (r *Runtime) labelForRuntimeName(runtimeName string) string {
	for _, node := range r.resolver.Nodes {
		if node.RuntimeName == runtimeName {
			return node.DisplayName
		}
	}
	return ""
}

func (r *Runtime) entryExists(override map[string]interface{}) bool {
	if _, ok := override[r.entry]; ok {
		return true
	}
	if r.adapter == nil {
		return false
	}
	_, ok := r.adapter.GetNodeJSON(r.entry)
	return ok
}

func normalizeResourcePaths(paths []string) []string {
	return runutil.NonEmptyResourcePaths(paths)
}

func cloneOverride(override map[string]interface{}) (map[string]interface{}, error) {
	if override == nil {
		return map[string]interface{}{}, nil
	}
	data, err := json.Marshal(override)
	if err != nil {
		return nil, fmt.Errorf("序列化 pipeline override 失败: %w", err)
	}
	var cloned map[string]interface{}
	if err := json.Unmarshal(data, &cloned); err != nil {
		return nil, fmt.Errorf("复制 pipeline override 失败: %w", err)
	}
	if cloned == nil {
		return map[string]interface{}{}, nil
	}
	return cloned, nil
}

func mergeRequestOverrides(
	base map[string]interface{},
	overrides []protocol.PipelineOverride,
) (map[string]interface{}, error) {
	if len(overrides) == 0 {
		return base, nil
	}

	if base == nil {
		base = make(map[string]interface{}, len(overrides))
	}
	merged := base
	for _, override := range overrides {
		runtimeName := strings.TrimSpace(override.RuntimeName)
		if runtimeName == "" {
			return nil, fmt.Errorf("override 缺少 runtimeName")
		}
		if override.Pipeline == nil {
			return nil, fmt.Errorf("override[%s] 缺少 pipeline", runtimeName)
		}

		if existing, ok := merged[runtimeName].(map[string]interface{}); ok && existing != nil {
			merged[runtimeName] = deepMergeOverrideMap(existing, override.Pipeline)
			continue
		}
		merged[runtimeName] = deepMergeOverrideMap(map[string]interface{}{}, override.Pipeline)
	}
	return merged, nil
}

func deepMergeOverrideMap(
	base map[string]interface{},
	override map[string]interface{},
) map[string]interface{} {
	merged := make(map[string]interface{}, len(base)+len(override))
	for key, value := range base {
		merged[key] = value
	}
	for key, value := range override {
		overrideMap, overrideIsMap := value.(map[string]interface{})
		baseMap, baseIsMap := merged[key].(map[string]interface{})
		if overrideIsMap && baseIsMap {
			merged[key] = deepMergeOverrideMap(baseMap, overrideMap)
			continue
		}
		merged[key] = value
	}
	return merged
}

func collectEntryRequestOverride(
	entry string,
	overrides []protocol.PipelineOverride,
) (map[string]interface{}, error) {
	for _, override := range overrides {
		if strings.TrimSpace(override.RuntimeName) != entry {
			continue
		}
		return cloneOverride(override.Pipeline)
	}
	return nil, nil
}

func emitPipelineOverrideDiagnostics(
	sessionID string,
	runID string,
	emit events.EmitFunc,
	entry string,
	bundle pipelineOverrideBundle,
) {
	if emit == nil {
		return
	}
	emitPipelineOverrideDiagnostic(
		sessionID,
		runID,
		emit,
		"debug.override.base_pipeline",
		fmt.Sprintf(
			"Override 调试 [%s] 基础节点配置:\n%s",
			entry,
			formatOverrideNodeForDiagnostic(entry, bundle.Base),
		),
		entry,
	)
	emitPipelineOverrideDiagnostic(
		sessionID,
		runID,
		emit,
		"debug.override.request_override",
		fmt.Sprintf(
			"Override 调试 [%s] 请求覆盖配置:\n%s",
			entry,
			formatOverrideNodeMapForDiagnostic(bundle.RequestOverride),
		),
		entry,
	)
	emitPipelineOverrideDiagnostic(
		sessionID,
		runID,
		emit,
		"debug.override.merged_pipeline",
		fmt.Sprintf(
			"Override 调试 [%s] 合并后节点配置:\n%s",
			entry,
			formatOverrideNodeForDiagnostic(entry, bundle.Merged),
		),
		entry,
	)
}

func emitPipelineOverrideDiagnostic(
	sessionID string,
	runID string,
	emit events.EmitFunc,
	code string,
	message string,
	entry string,
) {
	emit(protocol.Event{
		SessionID: sessionID,
		RunID:     runID,
		Source:    "localbridge",
		Kind:      "diagnostic",
		Phase:     "completed",
		Status:    "info",
		Data: map[string]interface{}{
			"severity":    "info",
			"code":        code,
			"message":     message,
			"runtimeName": entry,
		},
	})
}

func formatOverrideNodeForDiagnostic(
	entry string,
	override map[string]interface{},
) string {
	if override == nil {
		return "(nil)"
	}
	node, ok := override[entry]
	if !ok {
		return "(missing)"
	}
	return formatOverrideNodeMapForDiagnostic(node)
}

func formatOverrideNodeMapForDiagnostic(value interface{}) string {
	if value == nil {
		return "(nil)"
	}
	data, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return fmt.Sprintf("(marshal error: %v)", err)
	}
	return string(data)
}

func createAgentClient(agent protocol.AgentProfile) (*maa.AgentClient, error) {
	switch agent.Transport {
	case "tcp":
		return maa.NewAgentClient(maa.WithTcpPort(uint16(agent.TCPPort)))
	default:
		return maa.NewAgentClient(maa.WithIdentifier(agent.Identifier))
	}
}

func connectAgent(agent protocol.AgentProfile, client *maa.AgentClient) error {
	return client.Connect()
}

func requiredAgent(agent protocol.AgentProfile) bool {
	return agent.Required == nil || *agent.Required
}

func filterEnabledAgents(agents []protocol.AgentProfile) []protocol.AgentProfile {
	var enabled []protocol.AgentProfile
	for _, agent := range agents {
		if agent.Enabled {
			enabled = append(enabled, agent)
		}
	}
	return enabled
}

func prepareEnabledAgents(agents []protocol.AgentProfile) []protocol.AgentProfile {
	prepared := make([]protocol.AgentProfile, 0, len(agents))
	for _, agent := range agents {
		normalized, err := normalizeAgentProfile(agent)
		if err != nil {
			continue
		}
		prepared = append(prepared, normalized)
	}
	return prepared
}

func emitResourceLoadDiagnostics(sessionID string, runID string, emit events.EmitFunc, status string, paths []string, err error) {
	if emit == nil {
		return
	}
	emit(protocol.Event{
		SessionID: sessionID,
		RunID:     runID,
		Source:    "localbridge",
		Kind:      "diagnostic",
		Phase:     "starting",
		Status:    status,
		Data: map[string]interface{}{
			"severity": "info",
			"code":     "debug.resource_load.starting",
			"message":  "开始按顺序加载 resource",
			"paths":    paths,
			"error":    errorString(err),
		},
	})
}

func emitResourceLoadDiagnostic(sessionID string, runID string, emit events.EmitFunc, index int, total int, resolution mfw.ResourceBundleResolution, status string, err error) {
	if emit == nil {
		return
	}
	severity := "info"
	phase := "completed"
	code := "debug.resource_load." + status
	if status == "starting" {
		phase = "starting"
	}
	if status == "failed" {
		severity = "error"
		phase = "failed"
	}
	data := resolution.DiagnosticData()
	data["severity"] = severity
	data["code"] = code
	data["message"] = "resource 加载" + status
	data["sourcePath"] = resolution.InputPath
	data["index"] = index
	data["total"] = total
	data["error"] = errorString(err)
	var loadErr *mfw.ResourceLoadError
	if status == "failed" && errors.As(err, &loadErr) && len(loadErr.Details) > 0 {
		data["message"] = loadErr.Error()
		data["loadErrors"] = loadErr.Details
	}
	emit(protocol.Event{
		SessionID: sessionID,
		RunID:     runID,
		Source:    "localbridge",
		Kind:      "diagnostic",
		Phase:     phase,
		Status:    status,
		Data:      data,
	})
	if status == "failed" && loadErr != nil && len(loadErr.Details) > 0 {
		for _, detail := range loadErr.Details {
			detailData := detail.DiagnosticData()
			detailData["severity"] = "error"
			detailCode := "debug.resource.load_failed"
			if detail.Code != "" {
				detailCode = "debug.resource.load_" + detail.Code
			}
			detailData["code"] = detailCode
			detailData["message"] = detail.FormatMessage()
			detailData["suggestion"] = detail.Suggestion()
			detailData["bundlePath"] = resolution.ResolvedPath
			sourcePath := resolution.ResolvedPath
			if detail.File != "" {
				sourcePath = detail.File
			}
			detailData["sourcePath"] = sourcePath
			if detail.Field != "" {
				detailData["fieldPath"] = detail.Field
			} else if detail.Pointer != "" {
				detailData["fieldPath"] = detail.Pointer
			}
			emit(protocol.Event{
				SessionID: sessionID,
				RunID:     runID,
				Source:    "localbridge",
				Kind:      "diagnostic",
				Phase:     "failed",
				Status:    "error",
				Data:      detailData,
			})
		}
	}
}

func errorString(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}
