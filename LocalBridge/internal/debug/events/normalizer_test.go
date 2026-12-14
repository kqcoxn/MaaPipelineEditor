package events

import (
	"testing"

	maa "github.com/MaaXYZ/maa-framework-go/v4"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/debug/protocol"
)

func TestNormalizerMarksInitialBootstrapAsTasker(t *testing.T) {
	normalizer, emitted := newTestNormalizer()

	normalizer.OnTaskerTask(nil, maa.EventStatusStarting, maa.TaskerTaskDetail{
		TaskID: 1,
		Entry:  "A",
	})
	normalizer.OnNodePipelineNode(nil, maa.EventStatusStarting, maa.NodePipelineNodeDetail{
		TaskID: 1,
		Name:   "",
	})
	normalizer.OnNodeNextList(nil, maa.EventStatusSucceeded, maa.NodeNextListDetail{
		TaskID: 1,
		Name:   "",
		List: []maa.NextItem{
			{Name: "A"},
		},
	})
	normalizer.OnNodeRecognition(nil, maa.EventStatusSucceeded, maa.NodeRecognitionDetail{
		TaskID:        1,
		RecognitionID: 10,
		Name:          "A",
	})

	events := *emitted
	pipeline := events[1]
	if pipeline.Node == nil {
		t.Fatal("expected bootstrap pipeline node metadata")
	}
	if pipeline.Node.RuntimeName != protocol.TaskerBootstrapRuntimeName {
		t.Fatalf("unexpected bootstrap runtime name: %q", pipeline.Node.RuntimeName)
	}
	if pipeline.Node.Label != protocol.TaskerBootstrapLabel {
		t.Fatalf("unexpected bootstrap label: %q", pipeline.Node.Label)
	}
	if pipeline.Node.SyntheticKind != protocol.SyntheticNodeKindTaskerBootstrap {
		t.Fatalf("unexpected bootstrap synthetic kind: %q", pipeline.Node.SyntheticKind)
	}
	if pipeline.Node.FileID != "" || pipeline.Node.NodeID != "" {
		t.Fatalf("bootstrap node must not carry MPE mapping: %#v", pipeline.Node)
	}

	nextList := events[2]
	if nextList.Node == nil || nextList.Node.SyntheticKind != protocol.SyntheticNodeKindTaskerBootstrap {
		t.Fatalf("expected bootstrap next-list owner, got %#v", nextList.Node)
	}

	recognition := events[3]
	if recognition.Node == nil || recognition.Node.RuntimeName != "A" {
		t.Fatalf("recognition should preserve target node A, got %#v", recognition.Node)
	}
	if recognition.Node.NodeID != "node-a" {
		t.Fatalf("recognition target should stay mapped to node-a, got %#v", recognition.Node)
	}
	if recognition.Data["parentNode"] != protocol.TaskerBootstrapRuntimeName {
		t.Fatalf("recognition parent should be bootstrap, got %#v", recognition.Data["parentNode"])
	}
}

func TestNormalizerDoesNotMarkMappedFirstPipelineNodeAsBootstrap(t *testing.T) {
	normalizer, emitted := newTestNormalizer()

	normalizer.OnTaskerTask(nil, maa.EventStatusStarting, maa.TaskerTaskDetail{
		TaskID: 1,
		Entry:  "A",
	})
	normalizer.OnNodePipelineNode(nil, maa.EventStatusStarting, maa.NodePipelineNodeDetail{
		TaskID: 1,
		Name:   "A",
	})
	normalizer.OnNodeRecognition(nil, maa.EventStatusSucceeded, maa.NodeRecognitionDetail{
		TaskID:        1,
		RecognitionID: 10,
		Name:          "A",
	})

	events := *emitted
	pipeline := events[1]
	if pipeline.Node == nil || pipeline.Node.RuntimeName != "A" {
		t.Fatalf("expected mapped first pipeline node, got %#v", pipeline.Node)
	}
	if pipeline.Node.SyntheticKind != "" {
		t.Fatalf("mapped first pipeline node must not be synthetic: %#v", pipeline.Node)
	}

	recognition := events[2]
	if recognition.Data["parentNode"] != "A" {
		t.Fatalf("recognition parent should be real node A, got %#v", recognition.Data["parentNode"])
	}
}

func TestNormalizerDoesNotMarkLaterUnmappedNodeAsBootstrap(t *testing.T) {
	normalizer, emitted := newTestNormalizer()

	normalizer.OnTaskerTask(nil, maa.EventStatusStarting, maa.TaskerTaskDetail{
		TaskID: 1,
		Entry:  "A",
	})
	normalizer.OnNodePipelineNode(nil, maa.EventStatusStarting, maa.NodePipelineNodeDetail{
		TaskID: 1,
		Name:   "A",
	})
	normalizer.OnNodePipelineNode(nil, maa.EventStatusStarting, maa.NodePipelineNodeDetail{
		TaskID: 1,
		Name:   "MissingNode",
	})

	events := *emitted
	unmapped := events[2]
	if unmapped.Node == nil || unmapped.Node.RuntimeName != "MissingNode" {
		t.Fatalf("expected later runtime-only node, got %#v", unmapped.Node)
	}
	if unmapped.Node.SyntheticKind != "" {
		t.Fatalf("later unmapped node must not be bootstrap: %#v", unmapped.Node)
	}
}

func TestMergeRecognitionDetailEventData(t *testing.T) {
	eventData := map[string]interface{}{
		"recognitionId": int64(10),
		"focus":         false,
		"parentNode":    "A",
	}

	mergeRecognitionDetailEventData(eventData, map[string]interface{}{
		"id":             int64(10),
		"name":           "B",
		"algorithm":      "TemplateMatch",
		"hit":            true,
		"box":            []int{1, 2, 3, 4},
		"screenshotRef":  "shot-1",
		"combinedResult": []interface{}{},
	})

	if eventData["recognitionId"] != int64(10) || eventData["parentNode"] != "A" {
		t.Fatalf("existing recognition event fields should be preserved, got %#v", eventData)
	}
	if eventData["hit"] != true {
		t.Fatalf("hit should be copied from recognition detail, got %#v", eventData["hit"])
	}
	if eventData["algorithm"] != "TemplateMatch" {
		t.Fatalf("algorithm should be copied from recognition detail, got %#v", eventData["algorithm"])
	}
	if _, ok := eventData["screenshotRef"]; ok {
		t.Fatalf("artifact-only fields should not be copied into event data: %#v", eventData)
	}
}

func TestNormalizerNormalizesCancelledTaskAndNodeEvents(t *testing.T) {
	normalizer, emitted := newTestNormalizer()

	normalizer.OnTaskerTask(nil, maa.EventStatusStarting, maa.TaskerTaskDetail{
		TaskID: 1,
		Entry:  "A",
	})
	normalizer.OnNodePipelineNode(nil, maa.EventStatusCancelled, maa.NodePipelineNodeDetail{
		TaskID: 1,
		Name:   "A",
	})
	normalizer.OnTaskerTask(nil, maa.EventStatusFailed, maa.TaskerTaskDetail{
		TaskID: 1,
		Entry:  "A",
		Status: maa.StatusCancelled,
		Reason: "cancelled",
	})

	events := *emitted
	if len(events) != 3 {
		t.Fatalf("expected 3 events, got %d", len(events))
	}
	if events[1].Phase != "cancelled" || events[1].MaaFWMessage != "Node.PipelineNode.Cancelled" {
		t.Fatalf("unexpected cancelled node event: %#v", events[1])
	}
	if events[2].Phase != "cancelled" || events[2].MaaFWMessage != "Tasker.Task.Cancelled" || events[2].Status != "cancelled" {
		t.Fatalf("expected authoritative cancelled task event, got %#v", events[2])
	}
	if events[2].Data["reason"] != "cancelled" {
		t.Fatalf("expected cancelled reason in task event data, got %#v", events[2].Data)
	}
}

func TestNormalizerEmitsObservationEventsWithCorrelationAndPipeline(t *testing.T) {
	normalizer, emitted := newTestNormalizer()
	selected := 0
	normalizer.OnContextTask(nil, maa.EventStatusStarting, maa.ContextTaskDetail{
		ContextEventDetail: maa.ContextEventDetail{
			ContextID:    7,
			ParentTaskID: 1,
			TaskParent:   &maa.ExecutionRef{Kind: "action", ID: 99},
		},
		TaskID: 2,
		Entry:  "SubEntry",
	})
	normalizer.OnNodeNextList(nil, maa.EventStatusSucceeded, maa.NodeNextListDetail{
		ContextEventDetail: maa.ContextEventDetail{Reason: "matched"},
		TaskID:             1,
		ListID:             50,
		NodeID:             10,
		Round:              2,
		ListType:           "next",
		SelectedIndex:      &selected,
		RecognitionID:      300,
		Name:               "A",
		List:               []maa.NextItem{{Name: "B"}},
	})
	normalizer.OnNodeRecognition(nil, maa.EventStatusSucceeded, maa.NodeRecognitionDetail{
		ContextEventDetail: maa.ContextEventDetail{ContextID: 7, Reason: "matched"},
		TaskID:             1,
		RecognitionID:      300,
		Name:               "B",
		Pipeline:           []byte(`{"recognition":{"type":"OCR","param":{"expected":"OK"}}}`),
		RecognitionDetails: []byte(`{"image_status":"evicted"}`),
	})
	normalizer.OnNodeTransition(nil, maa.NodeTransitionDetail{
		ContextEventDetail: maa.ContextEventDetail{Reason: "jump_back"},
		TaskID:             1,
		FromNodeID:         10,
		ToNodeID:           11,
		From:               "A",
		To:                 "B",
		JumpBack:           true,
		RecognitionID:      300,
	})

	events := *emitted
	if len(events) != 4 {
		t.Fatalf("expected 4 events, got %d", len(events))
	}
	if events[0].MaaFWMessage != "Context.Task.Starting" || events[0].Data["parentTaskId"] != int64(1) {
		t.Fatalf("unexpected context task event: %#v", events[0])
	}
	if events[1].Data["listId"] != int64(50) || events[1].Data["round"] != uint64(2) || events[1].Data["selectedIndex"] != 0 {
		t.Fatalf("unexpected next-list metadata: %#v", events[1].Data)
	}
	if events[2].Data["imageStatus"] != "evicted" || events[2].Data["pipeline"] == nil {
		t.Fatalf("expected imageStatus and pipeline snapshot: %#v", events[2].Data)
	}
	if events[3].Kind != "transition" || events[3].Edge == nil || events[3].Edge.Reason != "jump_back" || events[3].Data["jumpBack"] != true {
		t.Fatalf("unexpected transition event: %#v", events[3])
	}
}

func newTestNormalizer() (*Normalizer, *[]protocol.Event) {
	emitted := make([]protocol.Event, 0)
	normalizer := NewNormalizer(
		"session-1",
		"run-1",
		protocol.NodeResolverSnapshot{
			Nodes: []protocol.NodeResolverSnapshotNode{
				{
					FileID:      "main.json",
					NodeID:      "node-a",
					RuntimeName: "A",
					DisplayName: "Alpha",
				},
			},
		},
		protocol.ArtifactPolicy{},
		nil,
		func(event protocol.Event) {
			emitted = append(emitted, event)
		},
	)
	return normalizer, &emitted
}
