package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	maa "github.com/MaaXYZ/maa-framework-go/v4"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/debug/artifact"
	debugdiagnostics "github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/debug/diagnostics"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/debug/protocol"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/debug/registry"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/debug/replay"
	debugrunner "github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/debug/runner"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/debug/runutil"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/debug/screenshot"
	debugsession "github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/debug/session"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/debug/trace"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/eventbus"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/logger"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/mfw"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/server"
	projectinterface "github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/service/projectinterface"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/pkg/models"
)

type Handler struct {
	service          *mfw.Service
	root             string
	sessions         *debugsession.Manager
	traces           *trace.Store
	artifacts        *artifact.Store
	diagnostics      *debugdiagnostics.Service
	runner           *debugrunner.Runner
	screenshots      *screenshot.Service
	traceReplay      *replay.Service
	capabilities     protocol.CapabilityManifest
	projectInterface *projectinterface.Service
	agentSupervisor  *projectinterface.Supervisor
	clientVersion    string
	contextLeaseMu   sync.Mutex
	sessionContexts  map[string]string
	contextLeases    map[string]int
	disposedContexts map[string]bool
	startups         startupOperations
}

func NewHandler(service *mfw.Service, root string, piService *projectinterface.Service, clientVersion string) *Handler {
	sessions := debugsession.NewManager()
	traces := trace.NewStore()
	artifacts := artifact.NewStore()
	handler := &Handler{
		service:          service,
		root:             root,
		sessions:         sessions,
		traces:           traces,
		artifacts:        artifacts,
		diagnostics:      debugdiagnostics.NewService(service, root),
		runner:           debugrunner.New(service, sessions, traces, artifacts, root),
		screenshots:      screenshot.NewService(service, artifacts),
		traceReplay:      replay.NewService(traces),
		capabilities:     registry.DefaultCapabilityManifest(),
		projectInterface: piService,
		agentSupervisor:  projectinterface.NewSupervisor(eventbus.GetGlobalBus()),
		clientVersion:    clientVersion,
		sessionContexts:  map[string]string{},
		contextLeases:    map[string]int{},
		disposedContexts: map[string]bool{},
	}
	eventbus.GetGlobalBus().Subscribe(projectinterface.EventContextDisposed, func(event eventbus.Event) {
		if contextID, ok := event.Data.(string); ok {
			handler.contextLeaseMu.Lock()
			handler.disposedContexts[contextID] = true
			active := handler.contextLeases[contextID] > 0
			handler.contextLeaseMu.Unlock()
			if !active {
				handler.agentSupervisor.StopContext(contextID)
			}
		}
	})
	eventbus.GetGlobalBus().Subscribe(projectinterface.EventContextResolved, func(event eventbus.Event) {
		if plan, ok := event.Data.(*projectinterface.RuntimePlan); ok {
			handler.agentSupervisor.AdoptContext(plan)
		}
	})
	return handler
}

func (h *Handler) Close() {
	h.startups.close()
	h.agentSupervisor.StopAll()
	h.runner.AgentPool().Close()
}

func (h *Handler) GetRoutePrefix() []string {
	return []string{"/mpe/debug/"}
}

func (h *Handler) Handle(msg models.Message, conn *server.Connection) *models.Message {
	logger.Debug("DebugVNext", "处理调试消息: %s", msg.Path)

	switch msg.Path {
	case "/mpe/debug/capabilities":
		h.send(conn, "/lte/debug/capabilities", h.capabilities)
	case "/mpe/debug/session/create":
		h.handleCreateSession(conn)
	case "/mpe/debug/session/destroy":
		h.handleDestroySession(conn, msg)
	case "/mpe/debug/session/snapshot":
		h.handleSessionSnapshot(conn, msg)
	case "/mpe/debug/run/start":
		h.handleRunStart(conn, msg)
	case "/mpe/debug/resource/preflight":
		h.handleResourcePreflight(conn, msg)
	case "/mpe/debug/resource/health":
		h.handleResourceHealth(conn, msg)
	case "/mpe/debug/run/stop":
		h.handleRunStop(conn, msg)
	case "/mpe/debug/artifact/get":
		h.handleArtifactGet(conn, msg)
	case "/mpe/debug/screenshot/capture":
		go h.handleScreenshotCapture(conn, msg)
	case "/mpe/debug/agent/test":
		h.handleAgentTest(conn, msg)
	case "/mpe/debug/agent/stop":
		h.handleAgentStop(conn, msg)
	case "/mpe/debug/trace/snapshot":
		h.handleTraceSnapshot(conn, msg)
	case "/mpe/debug/trace/replay/start":
		h.handleTraceReplayStart(conn, msg)
	case "/mpe/debug/trace/replay/seek":
		h.handleTraceReplaySeek(conn, msg)
	case "/mpe/debug/trace/replay/stop":
		h.handleTraceReplayStop(conn, msg)
	case "/mpe/debug/start", "/mpe/debug/stop":
		h.sendError(conn, "debug_legacy_route_removed", "旧调试路由已移除，请使用 debug-vNext 契约", map[string]string{
			"path": msg.Path,
		})
	default:
		h.sendError(conn, "debug_route_not_found", "未知的 debug-vNext 路由", map[string]string{
			"path": msg.Path,
		})
	}

	return nil
}

func (h *Handler) handleCreateSession(conn *server.Connection) {
	if !h.service.IsInitialized() {
		h.sendError(conn, "debug_not_initialized", "MaaFramework 未初始化，请先初始化服务", nil)
		return
	}

	snapshot := h.sessions.Create(h.capabilities)
	h.send(conn, "/lte/debug/session_created", snapshot)
}

func (h *Handler) handleDestroySession(conn *server.Connection, msg models.Message) {
	if !h.service.IsInitialized() {
		h.sendError(conn, "debug_not_initialized", "MaaFramework 未初始化，请先初始化服务", nil)
		return
	}

	sessionID, err := getSessionID(msg)
	if err != nil {
		h.sendError(conn, "debug_invalid_request", err.Error(), nil)
		return
	}

	h.traceReplay.StopSession(sessionID)
	h.startups.cancel("run:"+sessionID, nil)
	if err := h.runner.DisposeSession(sessionID); err != nil {
		h.sendError(conn, "debug_session_busy", err.Error(), map[string]string{"sessionId": sessionID})
		return
	}
	if err := h.sessions.Destroy(sessionID); err != nil {
		h.sendError(conn, "debug_session_not_found", err.Error(), nil)
		return
	}
	h.releaseSessionContext(sessionID)

	h.send(conn, "/lte/debug/session_destroyed", map[string]string{
		"sessionId": sessionID,
	})
}

func (h *Handler) handleSessionSnapshot(conn *server.Connection, msg models.Message) {
	if !h.service.IsInitialized() {
		h.sendError(conn, "debug_not_initialized", "MaaFramework 未初始化，请先初始化服务", nil)
		return
	}

	sessionID, err := getSessionID(msg)
	if err != nil {
		h.sendError(conn, "debug_invalid_request", err.Error(), nil)
		return
	}

	snapshot, err := h.sessions.Snapshot(sessionID)
	if err != nil {
		h.sendError(conn, "debug_session_not_found", err.Error(), nil)
		return
	}

	h.send(conn, "/lte/debug/session_snapshot", snapshot)
}

func (h *Handler) handleRunStart(conn *server.Connection, msg models.Message) {
	if !h.service.IsInitialized() {
		h.sendError(conn, "debug_not_initialized", "MaaFramework 未初始化，请先初始化服务", nil)
		return
	}

	req, err := decodeData[protocol.RunRequest](msg)
	if err != nil {
		h.sendError(conn, "debug_invalid_request", err.Error(), nil)
		return
	}
	if req.SessionID == "" {
		snapshot := h.sessions.Create(h.capabilities)
		req.SessionID = snapshot.SessionID
		h.send(conn, "/lte/debug/session_created", snapshot)
	} else {
		if _, err := h.sessions.Snapshot(req.SessionID); err != nil {
			// Session 状态保存在 LocalBridge 内存中，服务重启后前端可能仍带着旧 ID。
			// 启动调试是可恢复操作，此时创建新会话并通知前端使用新 ID。
			logger.Warn("DebugVNext", "run 请求使用了不存在的 session，创建新会话: stale=%s", req.SessionID)
			snapshot := h.sessions.Create(h.capabilities)
			req.SessionID = snapshot.SessionID
			h.send(conn, "/lte/debug/session_created", snapshot)
		}
	}

	release, err := h.service.AcquireExecution("调试器", controllerIDFromOptions(req.Profile.Controller.Options))
	if err != nil {
		h.sendError(conn, "debug_runtime_busy", err.Error(), nil)
		return
	}
	ctx, finish, err := h.startups.begin("run:"+req.SessionID, connectionDone(conn))
	if err != nil {
		release()
		h.sendError(conn, "debug_runtime_busy", err.Error(), nil)
		return
	}
	if snapshot, err := h.sessions.SetPreparing(req.SessionID, ""); err == nil {
		h.snapshotSender(conn)(snapshot)
	}
	go func() {
		defer finish()
		h.runPrepared(ctx, conn, req, release)
	}()
}

func (h *Handler) runPrepared(ctx context.Context, conn *server.Connection, req protocol.RunRequest, release func()) {
	transferred := false
	defer func() {
		if !transferred {
			h.agentSupervisor.StopContext(req.ProjectContextID)
			var snapshot debugsession.Snapshot
			var err error
			if ctx.Err() != nil {
				snapshot, err = h.sessions.SetIdle(req.SessionID)
			} else {
				snapshot, err = h.sessions.SetFailed(req.SessionID)
			}
			if err == nil {
				h.snapshotSender(conn)(snapshot)
			}
			release()
		}
	}()

	if err := h.prepareProjectInterfaceRun(ctx, &req); err != nil {
		if errors.Is(err, context.Canceled) {
			return
		}
		var agentErr *projectInterfaceAgentStartError
		if errors.As(err, &agentErr) {
			h.sendError(conn, "debug_pi_agent_start_failed", agentErr.Error(), map[string]interface{}{
				"agentId": agentErr.AgentID, "agentIndex": agentErr.AgentIndex,
				"childExec": agentErr.ChildExec, "childArgs": agentErr.ChildArgs,
				"workingDirectory": agentErr.WorkingDirectory, "failureStage": "start",
			})
		} else {
			h.sendError(conn, "debug_pi_context_failed", err.Error(), nil)
		}
		return
	}

	if err := validateRunRequest(req); err != nil {
		h.sendError(conn, "debug_invalid_request", err.Error(), nil)
		return
	}

	if ctx.Err() != nil {
		return
	}
	result, err := h.runner.Start(ctx, req, h.eventSender(conn), h.snapshotSender(conn), release)
	if err != nil {
		if errors.Is(err, context.Canceled) {
			return
		}
		detail := map[string]interface{}{"mode": req.Mode, "sessionId": req.SessionID}
		if strings.Contains(strings.ToLower(err.Error()), "agent") {
			detail["agentIds"] = enabledAgentIDs(req.Profile.Agents)
			detail["failureStage"] = "connect"
		}
		h.sendError(conn, "debug_run_start_failed", err.Error(), detail)
		return
	}
	transferred = true
	h.leaseSessionContext(result.SessionID, req.ProjectContextID)

	h.send(conn, "/lte/debug/run_started", map[string]interface{}{
		"sessionId": result.SessionID,
		"runId":     result.RunID,
		"mode":      result.Mode,
		"entry":     result.Entry,
		"startedAt": result.StartedAt,
		"session":   result.Session,
	})
	if ctx.Err() != nil {
		_ = h.runner.Stop(result.SessionID, result.RunID, "startup_canceled", h.eventSender(conn), h.snapshotSender(conn))
	}
}

func enabledAgentIDs(agents []protocol.AgentProfile) []string {
	result := make([]string, 0, len(agents))
	for _, agent := range agents {
		if agent.Enabled && strings.TrimSpace(agent.ID) != "" {
			result = append(result, strings.TrimSpace(agent.ID))
		}
	}
	return result
}

func (h *Handler) handleResourcePreflight(conn *server.Connection, msg models.Message) {
	req, err := decodeData[protocol.ResourcePreflightRequest](msg)
	if err != nil {
		h.sendError(conn, "debug_invalid_request", err.Error(), nil)
		return
	}
	if strings.TrimSpace(req.ProjectContextID) != "" {
		plan, contextErr := h.projectInterface.Context(req.ProjectContextID)
		if contextErr != nil {
			h.sendError(conn, "debug_pi_context_failed", contextErr.Error(), nil)
			return
		}
		req.ResourcePaths = plan.ResourcePaths
	}

	result := h.diagnostics.CheckResourcePreflight(req)
	h.send(conn, "/lte/debug/resource_preflight", result)
}

func (h *Handler) handleResourceHealth(conn *server.Connection, msg models.Message) {
	req, err := decodeData[protocol.ResourceHealthRequest](msg)
	if err != nil {
		h.sendError(conn, "debug_invalid_request", err.Error(), nil)
		return
	}
	if strings.TrimSpace(req.ProjectContextID) != "" {
		plan, contextErr := h.projectInterface.Context(req.ProjectContextID)
		if contextErr != nil {
			h.sendError(conn, "debug_pi_context_failed", contextErr.Error(), nil)
			return
		}
		req.ResourcePaths = plan.ResourcePaths
	}

	result := h.diagnostics.CheckResourceHealth(req)
	h.send(conn, "/lte/debug/resource_health", result)
}

func (h *Handler) handleRunStop(conn *server.Connection, msg models.Message) {
	req, err := decodeData[protocol.RunStopRequest](msg)
	if err != nil {
		h.sendError(conn, "debug_invalid_request", err.Error(), nil)
		return
	}

	if strings.TrimSpace(req.SessionID) == "" {
		h.sendError(conn, "debug_invalid_request", "缺少必需参数: sessionId", nil)
		return
	}

	if _, err := h.sessions.Snapshot(req.SessionID); err != nil {
		h.sendError(conn, "debug_session_not_found", err.Error(), nil)
		return
	}

	if h.startups.cancel("run:"+req.SessionID, func() {
		if snapshot, err := h.sessions.SetStopping(req.SessionID); err == nil {
			h.snapshotSender(conn)(snapshot)
		}
	}) {
		return
	}
	if err := h.runner.Stop(req.SessionID, req.RunID, req.Reason, h.eventSender(conn), h.snapshotSender(conn)); err != nil {
		h.sendError(conn, "debug_run_stop_failed", err.Error(), map[string]string{
			"sessionId": req.SessionID,
			"runId":     req.RunID,
		})
		return
	}

	h.send(conn, "/lte/debug/run_stop_requested", map[string]string{
		"sessionId": req.SessionID,
		"runId":     req.RunID,
		"reason":    req.Reason,
	})
}

func (h *Handler) handleArtifactGet(conn *server.Connection, msg models.Message) {
	req, err := decodeData[protocol.ArtifactGetRequest](msg)
	if err != nil {
		h.sendError(conn, "debug_invalid_request", err.Error(), nil)
		return
	}

	if strings.TrimSpace(req.SessionID) == "" {
		h.sendError(conn, "debug_invalid_request", "缺少必需参数: sessionId", nil)
		return
	}
	if strings.TrimSpace(req.ArtifactID) == "" {
		h.sendError(conn, "debug_invalid_request", "缺少必需参数: artifactId", nil)
		return
	}

	if _, err := h.sessions.Snapshot(req.SessionID); err != nil {
		h.sendError(conn, "debug_session_not_found", err.Error(), nil)
		return
	}

	payload, err := h.artifacts.Get(req.SessionID, req.ArtifactID)
	if err != nil {
		h.sendError(conn, "debug_artifact_not_found", err.Error(), map[string]string{
			"sessionId":  req.SessionID,
			"artifactId": req.ArtifactID,
		})
		return
	}
	h.send(conn, "/lte/debug/artifact", payload)
}

func (h *Handler) handleScreenshotCapture(conn *server.Connection, msg models.Message) {
	if !h.service.IsInitialized() {
		h.sendError(conn, "debug_not_initialized", "MaaFramework 未初始化，请先初始化服务", nil)
		return
	}

	req, err := decodeData[protocol.ScreenshotCaptureRequest](msg)
	if err != nil {
		h.sendError(conn, "debug_invalid_request", err.Error(), nil)
		return
	}

	sessionID := strings.TrimSpace(req.SessionID)
	if sessionID == "" {
		snapshot := h.sessions.Create(h.capabilities)
		sessionID = snapshot.SessionID
		h.send(conn, "/lte/debug/session_created", snapshot)
	} else if _, err := h.sessions.Snapshot(sessionID); err != nil {
		h.sendError(conn, "debug_session_not_found", err.Error(), nil)
		return
	}

	var resolution *mfw.ScreenshotResolution
	if len(req.ScreenshotResolution) > 0 {
		resolution, err = mfw.ParseOptionalScreenshotResolution(req.ScreenshotResolution)
		if err != nil {
			h.sendError(conn, "debug_invalid_request", err.Error(), nil)
			return
		}
	}
	virtualDisplayID := req.VirtualDisplayID
	if virtualDisplayID != "" {
		if err := mfw.ValidateVirtualDisplayID(virtualDisplayID); err != nil {
			h.sendError(conn, "debug_invalid_request", err.Error(), nil)
			return
		}
		if resolution == nil {
			defaultRes := mfw.DefaultScreenshotResolution()
			resolution = &defaultRes
		}
	}

	ref, bounds, err := h.screenshots.Capture(sessionID, strings.TrimSpace(req.ControllerID), req.Force, resolution, virtualDisplayID)
	if err != nil {
		h.sendError(conn, "debug_screenshot_failed", err.Error(), map[string]interface{}{
			"sessionId":    sessionID,
			"controllerId": req.ControllerID,
		})
		return
	}

	eventData := map[string]interface{}{
		"controllerId": req.ControllerID,
		"force":        req.Force,
		"width":        bounds.Dx(),
		"height":       bounds.Dy(),
	}
	if virtualDisplayID != "" {
		eventData["virtualDisplayId"] = virtualDisplayID
	}

	h.emitEvent(conn, protocol.Event{
		SessionID:     sessionID,
		Source:        "localbridge",
		Kind:          "screenshot",
		Phase:         "completed",
		Status:        "captured",
		ScreenshotRef: ref.ID,
		Data:          eventData,
	})
}

func (h *Handler) handleTraceSnapshot(conn *server.Connection, msg models.Message) {
	req, err := decodeData[protocol.TraceSnapshotRequest](msg)
	if err != nil {
		h.sendError(conn, "debug_invalid_request", err.Error(), nil)
		return
	}
	if _, err := h.sessions.Snapshot(strings.TrimSpace(req.SessionID)); err != nil {
		h.sendError(conn, "debug_session_not_found", err.Error(), nil)
		return
	}
	snapshot, err := h.traceReplay.Snapshot(req)
	if err != nil {
		h.sendError(conn, "debug_trace_snapshot_failed", err.Error(), nil)
		return
	}
	h.send(conn, "/lte/debug/trace_snapshot", snapshot)
}

func (h *Handler) handleTraceReplayStart(conn *server.Connection, msg models.Message) {
	req, err := decodeData[protocol.TraceReplayRequest](msg)
	if err != nil {
		h.sendError(conn, "debug_invalid_request", err.Error(), nil)
		return
	}
	if _, err := h.sessions.Snapshot(strings.TrimSpace(req.SessionID)); err != nil {
		h.sendError(conn, "debug_session_not_found", err.Error(), nil)
		return
	}
	status, err := h.traceReplay.Start(req)
	if err != nil {
		h.sendError(conn, "debug_trace_replay_failed", err.Error(), nil)
		return
	}
	h.send(conn, "/lte/debug/trace_replay_status", status)
}

func (h *Handler) handleTraceReplaySeek(conn *server.Connection, msg models.Message) {
	req, err := decodeData[protocol.TraceReplayRequest](msg)
	if err != nil {
		h.sendError(conn, "debug_invalid_request", err.Error(), nil)
		return
	}
	if _, err := h.sessions.Snapshot(strings.TrimSpace(req.SessionID)); err != nil {
		h.sendError(conn, "debug_session_not_found", err.Error(), nil)
		return
	}
	status, err := h.traceReplay.Seek(req)
	if err != nil {
		h.sendError(conn, "debug_trace_replay_failed", err.Error(), nil)
		return
	}
	h.send(conn, "/lte/debug/trace_replay_status", status)
}

func (h *Handler) handleTraceReplayStop(conn *server.Connection, msg models.Message) {
	req, err := decodeData[protocol.TraceReplayStopRequest](msg)
	if err != nil {
		h.sendError(conn, "debug_invalid_request", err.Error(), nil)
		return
	}
	if _, err := h.sessions.Snapshot(strings.TrimSpace(req.SessionID)); err != nil {
		h.sendError(conn, "debug_session_not_found", err.Error(), nil)
		return
	}
	status, err := h.traceReplay.Stop(req)
	if err != nil {
		h.sendError(conn, "debug_trace_replay_failed", err.Error(), nil)
		return
	}
	h.send(conn, "/lte/debug/trace_replay_status", status)
}

func validateRunRequest(req protocol.RunRequest) error {
	if !protocol.IsValidRunMode(req.Mode) {
		return fmt.Errorf("无效的 run mode: %s", req.Mode)
	}
	if strings.TrimSpace(req.Profile.ID) == "" {
		return fmt.Errorf("缺少必需字段: profile.id")
	}
	if strings.TrimSpace(req.Profile.Name) == "" {
		return fmt.Errorf("缺少必需字段: profile.name")
	}
	if !isSupportedController(req.Profile.Controller.Type) {
		if req.Profile.Controller.Type == "replay" || req.Profile.Controller.Type == "record" {
			return fmt.Errorf("controller.type %s 暂不可用: go-binding-dbg-controller-missing", req.Profile.Controller.Type)
		}
		return fmt.Errorf("无效的 controller.type: %s", req.Profile.Controller.Type)
	}
	if !isSupportedSavePolicy(req.Profile.SavePolicy) {
		return fmt.Errorf("无效的 savePolicy: %s", req.Profile.SavePolicy)
	}
	if runutil.UsesLiveController(req.Mode) && strings.TrimSpace(controllerIDFromOptions(req.Profile.Controller.Options)) == "" {
		return fmt.Errorf("缺少必需字段: profile.controller.options.controllerId")
	}
	if len(nonEmptyStrings(req.Profile.ResourcePaths)) == 0 {
		return fmt.Errorf("profile.resourcePaths 不能为空")
	}
	if strings.TrimSpace(req.GraphSnapshot.GeneratedAt) == "" {
		return fmt.Errorf("缺少必需字段: graphSnapshot.generatedAt")
	}
	if strings.TrimSpace(req.GraphSnapshot.RootFileID) == "" {
		return fmt.Errorf("缺少必需字段: graphSnapshot.rootFileId")
	}
	if len(req.GraphSnapshot.Files) == 0 {
		return fmt.Errorf("graphSnapshot.files 不能为空")
	}
	for i, file := range req.GraphSnapshot.Files {
		if strings.TrimSpace(file.FileID) == "" {
			return fmt.Errorf("缺少必需字段: graphSnapshot.files[%d].fileId", i)
		}
		if file.Pipeline == nil {
			return fmt.Errorf("缺少必需字段: graphSnapshot.files[%d].pipeline", i)
		}
	}
	if strings.TrimSpace(req.ResolverSnapshot.GeneratedAt) == "" {
		return fmt.Errorf("缺少必需字段: resolverSnapshot.generatedAt")
	}
	if strings.TrimSpace(req.ResolverSnapshot.RootFileID) == "" {
		return fmt.Errorf("缺少必需字段: resolverSnapshot.rootFileId")
	}
	if len(req.ResolverSnapshot.Nodes) == 0 {
		return fmt.Errorf("resolverSnapshot.nodes 不能为空")
	}
	for i, node := range req.ResolverSnapshot.Nodes {
		if strings.TrimSpace(node.FileID) == "" {
			return fmt.Errorf("缺少必需字段: resolverSnapshot.nodes[%d].fileId", i)
		}
		if strings.TrimSpace(node.NodeID) == "" {
			return fmt.Errorf("缺少必需字段: resolverSnapshot.nodes[%d].nodeId", i)
		}
		if strings.TrimSpace(node.RuntimeName) == "" {
			return fmt.Errorf("缺少必需字段: resolverSnapshot.nodes[%d].runtimeName", i)
		}
	}
	if protocol.RunModeRequiresTarget(req.Mode) {
		if req.Target == nil {
			return fmt.Errorf("%s 需要 target", req.Mode)
		}
		if !isCompleteTarget(*req.Target) {
			return fmt.Errorf("%s 需要完整的 target.fileId、target.nodeId 和 target.runtimeName", req.Mode)
		}
	}
	return nil
}

func (h *Handler) prepareProjectInterfaceRun(ctx context.Context, req *protocol.RunRequest) error {
	source := strings.TrimSpace(req.ConfigurationSource)
	if source == "" || source == "manual" {
		return nil
	}
	if source != "project_interface" {
		return fmt.Errorf("无效的 configurationSource: %s", source)
	}
	if strings.TrimSpace(req.ProjectContextID) == "" {
		return fmt.Errorf("PI 调试缺少 projectContextId")
	}
	plan, err := h.projectInterface.Context(req.ProjectContextID)
	if err != nil {
		return err
	}
	req.Profile.ResourcePaths = append([]string(nil), plan.ResourcePaths...)
	if plan.TaskName != "" && req.Mode == "run-from-node" && (req.Target == nil || req.Target.RuntimeName != plan.Entry) {
		return fmt.Errorf("PI 任务入口与启动目标不一致")
	}
	expectedType, _ := plan.Controller["type"].(string)
	if !strings.EqualFold(expectedType, req.Profile.Controller.Type) {
		return fmt.Errorf("已连接设备类型与 PI 控制器 %s 不匹配", expectedType)
	}
	if runutil.UsesLiveController(req.Mode) {
		controllerInfo, err := h.service.ControllerManager().GetController(controllerIDFromOptions(req.Profile.Controller.Options))
		if err != nil {
			return err
		}
		if !strings.EqualFold(expectedType, controllerInfo.Type) {
			return fmt.Errorf("设备实例与 PI 控制器 %s 不匹配", expectedType)
		}
	}
	piOverrides := make([]protocol.PipelineOverride, 0, len(plan.PipelineOverrides))
	for _, raw := range plan.PipelineOverrides {
		runtimeName, _ := raw["runtimeName"].(string)
		pipeline, _ := raw["pipeline"].(map[string]interface{})
		if strings.TrimSpace(runtimeName) != "" && pipeline != nil {
			piOverrides = append(piOverrides, protocol.PipelineOverride{RuntimeName: runtimeName, Pipeline: pipeline})
		}
	}
	req.Overrides = append(piOverrides, req.Overrides...)
	req.Profile.Agents = nil
	for _, agentPlan := range plan.Agents {
		if !agentPlan.Enabled {
			continue
		}
		agent, err := h.preparePIAgent(ctx, plan, agentPlan)
		if err != nil {
			h.agentSupervisor.StopAgentIfRunning(plan.ContextID, agentPlan.ID)
			return &projectInterfaceAgentStartError{
				AgentID: agentPlan.ID, AgentIndex: agentPlan.Index,
				ChildExec: agentPlan.ChildExec, ChildArgs: append([]string(nil), agentPlan.ChildArgs...),
				WorkingDirectory: plan.InterfaceRoot, Err: err,
			}
		}
		req.Profile.Agents = append(req.Profile.Agents, agent)
	}
	return nil
}

type projectInterfaceAgentStartError struct {
	AgentID          string
	AgentIndex       int
	ChildExec        string
	ChildArgs        []string
	WorkingDirectory string
	Err              error
}

func (e *projectInterfaceAgentStartError) Error() string {
	return fmt.Sprintf("Agent %s 启动或连接失败: %v", e.AgentID, e.Err)
}

func (e *projectInterfaceAgentStartError) Unwrap() error { return e.Err }

func (h *Handler) leaseSessionContext(sessionID, contextID string) {
	contextID = strings.TrimSpace(contextID)
	if contextID == "" {
		return
	}
	h.contextLeaseMu.Lock()
	previous := h.sessionContexts[sessionID]
	if previous == contextID {
		h.contextLeaseMu.Unlock()
		return
	}
	if previous != "" {
		h.contextLeases[previous]--
		if h.contextLeases[previous] <= 0 {
			delete(h.contextLeases, previous)
		}
	}
	h.sessionContexts[sessionID] = contextID
	h.contextLeases[contextID]++
	delete(h.disposedContexts, contextID)
	stopPrevious := previous != "" && h.contextLeases[previous] == 0
	h.contextLeaseMu.Unlock()
	if stopPrevious {
		h.agentSupervisor.StopContext(previous)
	}
}

func (h *Handler) releaseSessionContext(sessionID string) {
	h.contextLeaseMu.Lock()
	contextID := h.sessionContexts[sessionID]
	delete(h.sessionContexts, sessionID)
	if contextID != "" {
		h.contextLeases[contextID]--
		if h.contextLeases[contextID] <= 0 {
			delete(h.contextLeases, contextID)
		}
	}
	stop := contextID != "" && h.contextLeases[contextID] == 0
	if contextID != "" {
		delete(h.disposedContexts, contextID)
	}
	h.contextLeaseMu.Unlock()
	if stop {
		h.agentSupervisor.StopContext(contextID)
	}
}

func (h *Handler) preparePIAgent(ctx context.Context, plan *projectinterface.RuntimePlan, agentPlan projectinterface.AgentPlan) (protocol.AgentProfile, error) {
	required := true
	agent := protocol.AgentProfile{
		ID: agentPlan.ID, Enabled: true, Transport: "identifier", Identifier: agentPlan.Identifier,
		TimeoutMS: 2000, Required: &required,
	}
	scope := strings.Join([]string{plan.ProjectID, plan.Revision, plan.Language, plan.ControllerName, plan.ResourceName, fmt.Sprint(agentPlan.Index), agentPlan.ChildExec, strings.Join(agentPlan.ChildArgs, "\x00")}, "\x00")
	prepared, err := h.runner.AgentPool().PreparePIAgent(agent, plan.ResourcePaths, func(identifier string) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		return h.agentSupervisor.Ensure(plan, agentPlan, identifier, h.projectInterfaceEnvironment(plan))
	}, scope)
	if err == nil {
		err = h.runner.AgentPool().ConnectPrepared(prepared, func(client *maa.AgentClient) error {
			return h.agentSupervisor.ConnectAgent(ctx, plan.ContextID, agentPlan.ID, client, time.Duration(agent.TimeoutMS)*time.Millisecond)
		})
	}
	if err != nil {
		h.agentSupervisor.StopAgentIfRunning(plan.ContextID, agentPlan.ID)
	}
	return prepared, err
}

func (h *Handler) projectInterfaceEnvironment(plan *projectinterface.RuntimePlan) map[string]string {
	frameworkVersion := ""
	if h.service.IsInitialized() {
		frameworkVersion = maa.Version()
	}
	return projectinterface.RuntimeEnvironment(plan, h.clientVersion, frameworkVersion)
}

func controllerIDFromOptions(options map[string]interface{}) string {
	for _, key := range []string{"controllerId", "controller_id"} {
		if value, ok := options[key].(string); ok && strings.TrimSpace(value) != "" {
			return strings.TrimSpace(value)
		}
	}
	return ""
}

func createAgentClient(agent protocol.AgentProfile) (*maa.AgentClient, error) {
	switch agent.Transport {
	case "tcp":
		if agent.TCPPort <= 0 || agent.TCPPort > 65535 {
			return nil, fmt.Errorf("tcp agent 端口必须在 1-65535 范围内")
		}
		return maa.NewAgentClient(maa.WithTcpPort(uint16(agent.TCPPort)))
	case "identifier", "":
		identifier := strings.TrimSpace(agent.Identifier)
		if identifier == "" {
			return nil, fmt.Errorf("identifier agent 缺少 identifier")
		}
		return maa.NewAgentClient(maa.WithIdentifier(identifier))
	default:
		return nil, fmt.Errorf("不支持的 agent transport: %s", agent.Transport)
	}
}

func agentProfileLogLabel(agent protocol.AgentProfile) string {
	transport := agent.Transport
	if transport == "" {
		transport = "identifier"
	}
	if transport == "tcp" {
		return fmt.Sprintf("agentId=%s transport=tcp tcpPort=%d timeoutMs=%d", strings.TrimSpace(agent.ID), agent.TCPPort, agent.TimeoutMS)
	}
	return fmt.Sprintf("agentId=%s transport=%s identifier=%s timeoutMs=%d", strings.TrimSpace(agent.ID), transport, strings.TrimSpace(agent.Identifier), agent.TimeoutMS)
}

func nonEmptyStrings(values []string) []string {
	result := make([]string, 0, len(values))
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			result = append(result, strings.TrimSpace(value))
		}
	}
	return result
}

func resourceResolutionData(resolutions []mfw.ResourceBundleResolution) []map[string]interface{} {
	if len(resolutions) == 0 {
		return nil
	}
	items := make([]map[string]interface{}, 0, len(resolutions))
	for _, resolution := range resolutions {
		items = append(items, resolution.DiagnosticData())
	}
	return items
}

func isCompleteTarget(target protocol.NodeTarget) bool {
	return strings.TrimSpace(target.FileID) != "" &&
		strings.TrimSpace(target.NodeID) != "" &&
		strings.TrimSpace(target.RuntimeName) != ""
}

func isSupportedController(controllerType string) bool {
	switch controllerType {
	case "adb", "ios", "win32", "harmonyos", "ipc", "custom", "dbg":
		return true
	default:
		return false
	}
}

func isSupportedSavePolicy(savePolicy string) bool {
	switch savePolicy {
	case "sandbox", "save-open-files", "use-disk":
		return true
	default:
		return false
	}
}

func getSessionID(msg models.Message) (string, error) {
	dataMap, ok := msg.Data.(map[string]interface{})
	if !ok {
		return "", fmt.Errorf("请求数据格式错误")
	}
	if sessionID, ok := dataMap["sessionId"].(string); ok && sessionID != "" {
		return sessionID, nil
	}
	if sessionID, ok := dataMap["session_id"].(string); ok && sessionID != "" {
		return sessionID, nil
	}
	return "", fmt.Errorf("缺少必需参数: sessionId")
}

func decodeData[T any](msg models.Message) (T, error) {
	var decoded T
	data, err := json.Marshal(msg.Data)
	if err != nil {
		return decoded, fmt.Errorf("请求数据序列化失败: %w", err)
	}
	if string(data) == "null" {
		return decoded, fmt.Errorf("请求数据不能为空")
	}
	if err := json.Unmarshal(data, &decoded); err != nil {
		return decoded, fmt.Errorf("请求数据格式错误: %w", err)
	}
	return decoded, nil
}

func (h *Handler) send(conn *server.Connection, path string, data interface{}) {
	if err := conn.Send(models.Message{Path: path, Data: data}); err != nil {
		logger.Error("DebugVNext", "发送响应失败: %v", err)
	}
}

func (h *Handler) emitEvent(conn *server.Connection, event protocol.Event) {
	appended, err := h.traces.Append(event)
	if err != nil {
		logger.Warn("DebugVNext", "鍐欏叆 trace 澶辫触: %v", err)
		return
	}
	if appended.DetailRef != "" {
		h.artifacts.SetEventSeq(appended.SessionID, appended.DetailRef, appended.Seq)
	}
	if appended.ScreenshotRef != "" {
		h.artifacts.SetEventSeq(appended.SessionID, appended.ScreenshotRef, appended.Seq)
	}
	h.send(conn, "/lte/debug/event", appended)
}

func (h *Handler) sendError(conn *server.Connection, code string, message string, detail interface{}) {
	h.send(conn, "/lte/debug/error", map[string]interface{}{
		"code":    code,
		"message": message,
		"detail":  detail,
	})
}

func (h *Handler) eventSender(conn *server.Connection) debugrunner.EventSender {
	return func(event protocol.Event) {
		h.send(conn, "/lte/debug/event", event)
	}
}

func (h *Handler) snapshotSender(conn *server.Connection) debugrunner.SnapshotSender {
	return func(snapshot debugsession.Snapshot) {
		h.send(conn, "/lte/debug/session_snapshot", snapshot)
	}
}
