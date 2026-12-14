package events

import (
	"encoding/json"
	"fmt"
	"strings"
	"sync"

	maa "github.com/MaaXYZ/maa-framework-go/v4"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/debug/artifact"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/debug/protocol"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/logger"
)

type EmitFunc func(protocol.Event)

type Normalizer struct {
	sessionID string
	runID     string
	resolver  resolverIndex
	policy    protocol.ArtifactPolicy
	artifacts *artifact.Store
	emit      EmitFunc

	mu          sync.Mutex
	currentNode string

	bootstrapPending bool
	bootstrapActive  bool
}

func NewNormalizer(
	sessionID string,
	runID string,
	resolver protocol.NodeResolverSnapshot,
	policy protocol.ArtifactPolicy,
	artifacts *artifact.Store,
	emit EmitFunc,
) *Normalizer {
	return &Normalizer{
		sessionID: sessionID,
		runID:     runID,
		resolver:  newResolverIndex(resolver),
		policy:    policy,
		artifacts: artifacts,
		emit:      emit,
	}
}

func (n *Normalizer) OnTaskerTask(tasker *maa.Tasker, status maa.EventStatus, detail maa.TaskerTaskDetail) {
	effectiveStatus := status
	if detail.Status.Cancelled() {
		effectiveStatus = maa.EventStatusCancelled
	}

	if effectiveStatus == maa.EventStatusStarting {
		n.mu.Lock()
		n.bootstrapPending = true
		n.bootstrapActive = false
		n.currentNode = ""
		n.mu.Unlock()
	}

	event := n.baseEvent("task", "Tasker.Task", effectiveStatus)
	event.TaskID = detail.TaskID
	event.Data = map[string]interface{}{
		"entry": detail.Entry,
		"uuid":  detail.UUID,
		"hash":  detail.Hash,
	}
	if detail.Status != maa.StatusInvalid {
		event.Status = detail.Status.String()
		event.Data["status"] = detail.Status.String()
	}
	if detail.Reason != "" {
		event.Data["reason"] = detail.Reason
	}

	if isTerminalEventStatus(effectiveStatus) {
		if ref := n.storeTaskDetail(tasker, detail.TaskID); ref != nil {
			event.DetailRef = ref.ID
		}
		n.finishBootstrap()
	}

	n.publish(event)
}

func (n *Normalizer) OnContextTask(_ *maa.Context, status maa.EventStatus, detail maa.ContextTaskDetail) {
	event := n.baseEvent("task", "Context.Task", status)
	event.TaskID = detail.TaskID
	event.Data = map[string]interface{}{
		"entry":   detail.Entry,
		"subTask": true,
	}
	attachContextCorrelation(event.Data, detail.ContextEventDetail)
	n.publish(event)
}

func (n *Normalizer) OnNodeTransition(_ *maa.Context, detail maa.NodeTransitionDetail) {
	event := protocol.Event{
		SessionID:    n.sessionID,
		RunID:        n.runID,
		Source:       "maafw",
		Timestamp:    eventTimestamp(),
		TaskID:       detail.TaskID,
		Kind:         "transition",
		MaaFWMessage: "Node.Transition",
		Phase:        "completed",
		Node:         n.resolver.node(detail.To),
		Data: map[string]interface{}{
			"fromNodeId": detail.FromNodeID,
			"toNodeId":   detail.ToNodeID,
			"from":       detail.From,
			"to":         detail.To,
		},
	}
	if detail.JumpBack {
		event.Data["jumpBack"] = true
	}
	if detail.RecognitionID != 0 {
		event.Data["recognitionId"] = detail.RecognitionID
	}
	if edge := n.resolver.edge(detail.From, detail.To, detail.Reason); edge != nil {
		event.Edge = edge
	}
	attachContextCorrelation(event.Data, detail.ContextEventDetail)
	n.publish(event)
}

func (n *Normalizer) OnNodePipelineNode(ctx *maa.Context, status maa.EventStatus, detail maa.NodePipelineNodeDetail) {
	event := n.baseEvent("node", "Node.PipelineNode", status)
	event.TaskID = detail.TaskID
	event.Node = n.nodeForPipelineEvent(status, detail.Name)
	event.Data = map[string]interface{}{
		"nodeId": detail.NodeID,
		"focus":  detail.Focus,
	}
	attachContextCorrelation(event.Data, detail.ContextEventDetail)
	attachRuntimeMetadata(ctx, &event, detail.Name)
	n.publish(event)
}

func (n *Normalizer) OnNodeRecognitionNode(_ *maa.Context, status maa.EventStatus, detail maa.NodeRecognitionNodeDetail) {
	event := n.baseEvent("recognition", "Node.RecognitionNode", status)
	event.TaskID = detail.TaskID
	event.Node = n.resolver.node(detail.Name)
	event.Data = map[string]interface{}{
		"nodeId": detail.NodeID,
		"focus":  detail.Focus,
	}
	attachContextCorrelation(event.Data, detail.ContextEventDetail)
	n.publish(event)
}

func (n *Normalizer) OnNodeActionNode(_ *maa.Context, status maa.EventStatus, detail maa.NodeActionNodeDetail) {
	event := n.baseEvent("action", "Node.ActionNode", status)
	event.TaskID = detail.TaskID
	event.Node = n.resolver.node(detail.Name)
	event.Data = map[string]interface{}{
		"nodeId": detail.NodeID,
		"focus":  detail.Focus,
	}
	attachContextCorrelation(event.Data, detail.ContextEventDetail)
	n.publish(event)
}

func (n *Normalizer) OnNodeNextList(ctx *maa.Context, status maa.EventStatus, detail maa.NodeNextListDetail) {
	event := n.baseEvent("next-list", "Node.NextList", status)
	event.TaskID = detail.TaskID
	event.Node = n.nodeForNextListEvent(detail.Name)
	event.Data = map[string]interface{}{
		"next":  normalizeNextList(detail.List),
		"focus": detail.Focus,
	}
	if detail.ListID != 0 {
		event.Data["listId"] = detail.ListID
	}
	if detail.NodeID != 0 {
		event.Data["nodeId"] = detail.NodeID
	}
	if detail.Round != 0 {
		event.Data["round"] = detail.Round
	}
	if detail.ListType != "" {
		event.Data["listType"] = detail.ListType
	}
	if detail.SelectedIndex != nil {
		event.Data["selectedIndex"] = *detail.SelectedIndex
	}
	if detail.RecognitionID != 0 {
		event.Data["recognitionId"] = detail.RecognitionID
	}
	attachContextCorrelation(event.Data, detail.ContextEventDetail)
	attachRuntimeMetadata(ctx, &event, detail.Name)
	n.publish(event)
}

func (n *Normalizer) OnNodeRecognition(ctx *maa.Context, status maa.EventStatus, detail maa.NodeRecognitionDetail) {
	event := n.baseEvent("recognition", "Node.Recognition", status)
	event.TaskID = detail.TaskID
	event.Node = n.resolver.node(detail.Name)
	event.Data = map[string]interface{}{
		"recognitionId": detail.RecognitionID,
		"focus":         detail.Focus,
	}
	if detail.Anchor != "" {
		event.Data["anchor"] = detail.Anchor
	}
	if parsed := parseRawJSON(detail.Pipeline); parsed != nil {
		event.Data["pipeline"] = parsed
	}
	attachContextCorrelation(event.Data, detail.ContextEventDetail)
	attachRuntimeMetadata(ctx, &event, detail.Name)

	n.mu.Lock()
	currentNode := n.currentNode
	n.mu.Unlock()
	if currentNode != "" {
		event.Data["parentNode"] = currentNode
	}

	if isTerminalEventStatus(status) {
		if imageStatus := resolveRecognitionImageStatus(ctx, detail); imageStatus != "" {
			event.Data["imageStatus"] = imageStatus
		}
		if ref := n.storeRecognitionDetail(ctx, detail.RecognitionID, event.Data["imageStatus"]); ref != nil {
			event.DetailRef = ref.ID
			mergeRecognitionDetailEventData(event.Data, ref.Data)
			if screenshotRef, ok := ref.Data["screenshotRef"].(string); ok {
				event.ScreenshotRef = screenshotRef
			}
		}
	}

	n.publish(event)
}

func (n *Normalizer) OnNodeAction(ctx *maa.Context, status maa.EventStatus, detail maa.NodeActionDetail) {
	event := n.baseEvent("action", "Node.Action", status)
	event.TaskID = detail.TaskID
	event.Node = n.resolver.node(detail.Name)
	event.Data = map[string]interface{}{
		"actionId": detail.ActionID,
		"focus":    detail.Focus,
	}
	if detail.RecognitionID != 0 {
		event.Data["recognitionId"] = detail.RecognitionID
	}
	if parsed := parseRawJSON(detail.Pipeline); parsed != nil {
		event.Data["pipeline"] = parsed
	}
	attachContextCorrelation(event.Data, detail.ContextEventDetail)
	attachRuntimeMetadata(ctx, &event, detail.Name)

	if isTerminalEventStatus(status) {
		if ref := n.storeActionDetail(ctx, detail.ActionID, event.Data["pipeline"]); ref != nil {
			event.DetailRef = ref.ID
		}
	}

	n.publish(event)
}

func (n *Normalizer) baseEvent(kind string, baseMessage string, status maa.EventStatus) protocol.Event {
	return protocol.Event{
		SessionID:    n.sessionID,
		RunID:        n.runID,
		Source:       "maafw",
		Timestamp:    eventTimestamp(),
		Kind:         kind,
		MaaFWMessage: maafwMessage(baseMessage, status),
		Phase:        eventPhase(status),
	}
}

func (n *Normalizer) publish(event protocol.Event) {
	if n.emit != nil {
		n.emit(event)
	}
}

func (n *Normalizer) finishBootstrap() {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.bootstrapPending = false
	n.bootstrapActive = false
	if n.currentNode == protocol.TaskerBootstrapRuntimeName {
		n.currentNode = ""
	}
}

func (n *Normalizer) nodeForPipelineEvent(status maa.EventStatus, runtimeName string) *protocol.EventNode {
	n.mu.Lock()
	defer n.mu.Unlock()

	if status == maa.EventStatusStarting {
		if n.bootstrapPending && n.resolver.hasNode(runtimeName) {
			n.bootstrapPending = false
			n.bootstrapActive = false
			n.currentNode = runtimeName
			return n.resolver.node(runtimeName)
		}
		if n.bootstrapPending && !n.resolver.hasNode(runtimeName) {
			n.bootstrapActive = true
			n.currentNode = protocol.TaskerBootstrapRuntimeName
			return protocol.NewTaskerBootstrapEventNode()
		}

		n.currentNode = runtimeName
		return n.resolver.node(runtimeName)
	}

	if n.bootstrapActive {
		return protocol.NewTaskerBootstrapEventNode()
	}
	return n.resolver.node(runtimeName)
}

func (n *Normalizer) nodeForNextListEvent(runtimeName string) *protocol.EventNode {
	n.mu.Lock()
	defer n.mu.Unlock()

	if n.bootstrapPending || n.bootstrapActive {
		n.bootstrapActive = true
		n.currentNode = protocol.TaskerBootstrapRuntimeName
		return protocol.NewTaskerBootstrapEventNode()
	}
	return n.resolver.node(runtimeName)
}

type detailRef struct {
	ID   string
	Data map[string]interface{}
}

func mergeRecognitionDetailEventData(eventData map[string]interface{}, detailData map[string]interface{}) {
	if eventData == nil || detailData == nil {
		return
	}
	for _, key := range []string{"id", "name", "algorithm", "hit", "box", "rawImageRef", "drawImageRefs", "imageStatus"} {
		if value, ok := detailData[key]; ok {
			eventData[key] = value
		}
	}
}

func (n *Normalizer) storeTaskDetail(tasker *maa.Tasker, taskID int64) *detailRef {
	if tasker == nil || n.artifacts == nil {
		return nil
	}
	detail, err := tasker.GetTaskDetail(taskID)
	if err != nil {
		logger.Warn("DebugVNext", "读取任务详情失败: %v", err)
		return nil
	}
	if detail == nil {
		return nil
	}
	data := SummarizeTaskDetail(detail)
	ref, err := n.artifacts.AddJSON(n.sessionID, "task-detail", data)
	if err != nil {
		logger.Warn("DebugVNext", "写入任务详情 artifact 失败: %v", err)
		return nil
	}
	return &detailRef{ID: ref.ID, Data: data}
}

func (n *Normalizer) storeRecognitionDetail(ctx *maa.Context, recognitionID int64, imageStatus interface{}) *detailRef {
	tasker := taskerFromContext(ctx)
	if tasker == nil || n.artifacts == nil {
		return nil
	}
	detail, err := tasker.GetRecognitionDetail(recognitionID)
	if err != nil {
		logger.Warn("DebugVNext", "读取识别详情失败: %v", err)
		return nil
	}
	if detail == nil {
		return nil
	}

	data := SummarizeRecognitionDetail(detail)
	if statusText, ok := imageStatus.(string); ok && statusText != "" {
		data["imageStatus"] = statusText
	}
	if n.policy.IncludeRawImage && detail.Raw != nil {
		if ref, err := n.artifacts.AddPNG(n.sessionID, "recognition-raw-image", detail.Raw); err == nil {
			data["rawImageRef"] = ref.ID
			data["screenshotRef"] = ref.ID
		} else {
			logger.Warn("DebugVNext", "写入识别原图 artifact 失败: %v", err)
		}
	}
	if n.policy.IncludeDrawImage && len(detail.Draws) > 0 {
		drawRefs := make([]string, 0, len(detail.Draws))
		for _, img := range detail.Draws {
			if img == nil {
				continue
			}
			ref, err := n.artifacts.AddPNG(n.sessionID, "recognition-draw-image", img)
			if err != nil {
				logger.Warn("DebugVNext", "写入识别绘制图 artifact 失败: %v", err)
				continue
			}
			drawRefs = append(drawRefs, ref.ID)
			if _, ok := data["screenshotRef"]; !ok {
				data["screenshotRef"] = ref.ID
			}
		}
		if len(drawRefs) > 0 {
			data["drawImageRefs"] = drawRefs
		}
	}

	ref, err := n.artifacts.AddJSON(n.sessionID, "recognition-detail", data)
	if err != nil {
		logger.Warn("DebugVNext", "写入识别详情 artifact 失败: %v", err)
		return nil
	}
	return &detailRef{ID: ref.ID, Data: data}
}

func (n *Normalizer) storeActionDetail(ctx *maa.Context, actionID int64, pipeline interface{}) *detailRef {
	tasker := taskerFromContext(ctx)
	if tasker == nil || n.artifacts == nil {
		return nil
	}
	detail, err := tasker.GetActionDetail(actionID)
	if err != nil {
		logger.Warn("DebugVNext", "读取动作详情失败: %v", err)
		return nil
	}
	if detail == nil {
		return nil
	}

	data := SummarizeActionDetail(detail)
	if pipeline != nil {
		data["pipeline"] = pipeline
	}
	ref, err := n.artifacts.AddJSON(n.sessionID, "action-detail", data)
	if err != nil {
		logger.Warn("DebugVNext", "写入动作详情 artifact 失败: %v", err)
		return nil
	}
	return &detailRef{ID: ref.ID, Data: data}
}

func attachContextCorrelation(data map[string]interface{}, detail maa.ContextEventDetail) {
	if data == nil {
		return
	}
	if detail.ContextID != 0 {
		data["contextId"] = detail.ContextID
	}
	if detail.ParentTaskID != 0 {
		data["parentTaskId"] = detail.ParentTaskID
	}
	if detail.TaskParent != nil {
		data["taskParent"] = map[string]interface{}{
			"kind": detail.TaskParent.Kind,
			"id":   detail.TaskParent.ID,
		}
	}
	if detail.Parent != nil {
		data["parent"] = map[string]interface{}{
			"kind": detail.Parent.Kind,
			"id":   detail.Parent.ID,
		}
	}
	if detail.Reason != "" {
		data["reason"] = detail.Reason
	}
}

func parseRawJSON(raw json.RawMessage) interface{} {
	if len(raw) == 0 {
		return nil
	}
	var parsed interface{}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil
	}
	return parsed
}

func resolveRecognitionImageStatus(ctx *maa.Context, detail maa.NodeRecognitionDetail) string {
	if tasker := taskerFromContext(ctx); tasker != nil && detail.RecognitionID != 0 {
		if status, err := tasker.GetRecognitionImageStatus(detail.RecognitionID); err == nil && strings.TrimSpace(status) != "" {
			return strings.TrimSpace(status)
		}
	}
	if len(detail.RecognitionDetails) > 0 {
		var payload map[string]interface{}
		if err := json.Unmarshal(detail.RecognitionDetails, &payload); err == nil {
			if status, ok := payload["image_status"].(string); ok && strings.TrimSpace(status) != "" {
				return strings.TrimSpace(status)
			}
		}
	}
	return ""
}

func taskerFromContext(ctx *maa.Context) *maa.Tasker {
	if ctx == nil {
		return nil
	}
	return ctx.GetTasker()
}

type resolverIndex struct {
	nodes map[string]protocol.EventNode
	edges map[string]protocol.EventEdge
}

func newResolverIndex(snapshot protocol.NodeResolverSnapshot) resolverIndex {
	nodes := make(map[string]protocol.EventNode, len(snapshot.Nodes))
	for _, node := range snapshot.Nodes {
		nodes[node.RuntimeName] = protocol.EventNode{
			RuntimeName: node.RuntimeName,
			FileID:      node.FileID,
			NodeID:      node.NodeID,
			Label:       node.DisplayName,
		}
	}

	edges := make(map[string]protocol.EventEdge, len(snapshot.Edges))
	for _, edge := range snapshot.Edges {
		key := edgeKey(edge.FromRuntimeName, edge.ToRuntimeName)
		edges[key] = protocol.EventEdge{
			FromRuntimeName: edge.FromRuntimeName,
			ToRuntimeName:   edge.ToRuntimeName,
			EdgeID:          edge.EdgeID,
			Reason:          edge.Reason,
		}
	}

	return resolverIndex{nodes: nodes, edges: edges}
}

func (r resolverIndex) node(runtimeName string) *protocol.EventNode {
	if node, ok := r.nodes[runtimeName]; ok {
		return &node
	}
	return &protocol.EventNode{RuntimeName: runtimeName}
}

func (r resolverIndex) hasNode(runtimeName string) bool {
	if strings.TrimSpace(runtimeName) == "" {
		return false
	}
	_, ok := r.nodes[runtimeName]
	return ok
}

func (r resolverIndex) edge(from string, to string, reason string) *protocol.EventEdge {
	if edge, ok := r.edges[edgeKey(from, to)]; ok {
		if reason != "" {
			edge.Reason = reason
		}
		return &edge
	}
	if from == "" && to == "" {
		return nil
	}
	return &protocol.EventEdge{
		FromRuntimeName: from,
		ToRuntimeName:   to,
		Reason:          reason,
	}
}

func edgeKey(from string, to string) string {
	return from + "\x00" + to
}

func normalizeNextList(items []maa.NextItem) []map[string]interface{} {
	result := make([]map[string]interface{}, 0, len(items))
	for _, item := range items {
		result = append(result, map[string]interface{}{
			"name":     item.Name,
			"jumpBack": item.JumpBack,
			"anchor":   item.Anchor,
		})
	}
	return result
}

func SummarizeTaskDetail(detail *maa.TaskDetail) map[string]interface{} {
	if detail == nil {
		return map[string]interface{}{}
	}
	nodes := make([]map[string]interface{}, 0, len(detail.Nodes))
	for _, node := range detail.Nodes {
		node, _ := node.GetDetail()
		if node == nil {
			continue
		}
		nodeData := map[string]interface{}{
			"id":           node.ID,
			"name":         node.Name,
			"runCompleted": node.RunCompleted,
		}
		if node.Recognition != nil {
			nodeData["recognition"] = SummarizeRecognitionDetail(node.Recognition)
		}
		if node.Action != nil {
			nodeData["action"] = SummarizeActionDetail(node.Action)
		}
		nodes = append(nodes, nodeData)
	}
	return map[string]interface{}{
		"id":     detail.ID,
		"entry":  detail.Entry,
		"status": detail.Status.String(),
		"nodes":  nodes,
	}
}

func SummarizeRecognitionDetail(detail *maa.RecognitionDetail) map[string]interface{} {
	if detail == nil {
		return map[string]interface{}{}
	}
	data := map[string]interface{}{
		"id":        detail.ID,
		"name":      detail.Name,
		"algorithm": detail.Algorithm,
		"hit":       detail.Hit,
		"box":       detail.Box,
	}
	if strings.TrimSpace(detail.DetailJson) != "" {
		data["detailJson"] = detail.DetailJson
		data["detail"] = parseDetailJSON(detail.DetailJson)
	}
	if len(detail.CombinedResult) > 0 {
		combined := make([]map[string]interface{}, 0, len(detail.CombinedResult))
		for _, item := range detail.CombinedResult {
			if item != nil {
				combined = append(combined, SummarizeRecognitionDetail(item))
			}
		}
		data["combinedResult"] = combined
	}
	return data
}

func SummarizeActionDetail(detail *maa.ActionDetail) map[string]interface{} {
	if detail == nil {
		return map[string]interface{}{}
	}
	data := map[string]interface{}{
		"id":      detail.ID,
		"name":    detail.Name,
		"action":  detail.Action,
		"box":     detail.Box,
		"success": detail.Success,
	}
	if strings.TrimSpace(detail.DetailJson) != "" {
		data["detailJson"] = detail.DetailJson
		data["detail"] = parseDetailJSON(detail.DetailJson)
	}
	return data
}

func parseDetailJSON(raw string) interface{} {
	var parsed interface{}
	if err := json.Unmarshal([]byte(raw), &parsed); err != nil {
		return raw
	}
	return parsed
}

func maafwMessage(base string, status maa.EventStatus) string {
	suffix := eventStatusSuffix(status)
	if suffix == "" {
		return base
	}
	return fmt.Sprintf("%s.%s", base, suffix)
}

func isTerminalEventStatus(status maa.EventStatus) bool {
	return status == maa.EventStatusSucceeded ||
		status == maa.EventStatusFailed ||
		status == maa.EventStatusCancelled
}

func eventStatusSuffix(status maa.EventStatus) string {
	switch status {
	case maa.EventStatusStarting:
		return "Starting"
	case maa.EventStatusSucceeded:
		return "Succeeded"
	case maa.EventStatusFailed:
		return "Failed"
	case maa.EventStatusCancelled:
		return "Cancelled"
	default:
		return ""
	}
}

func eventPhase(status maa.EventStatus) string {
	switch status {
	case maa.EventStatusStarting:
		return "starting"
	case maa.EventStatusSucceeded:
		return "succeeded"
	case maa.EventStatusFailed:
		return "failed"
	case maa.EventStatusCancelled:
		return "cancelled"
	default:
		return ""
	}
}
