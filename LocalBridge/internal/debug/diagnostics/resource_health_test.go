package diagnostics

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/debug/protocol"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/mfw"
)

func TestCheckGraphHealth_DetectsResolverConflicts(t *testing.T) {
	service := NewService(nil, "")
	diagnostics := service.checkGraphHealth(protocol.ResourceHealthRequest{
		GraphSnapshot: protocol.GraphSnapshot{
			RootFileID: "main.json",
			Files: []protocol.GraphFileSnapshot{
				{
					FileID:   "main.json",
					Pipeline: map[string]interface{}{},
				},
			},
		},
		ResolverSnapshot: protocol.NodeResolverSnapshot{
			RootFileID: "main.json",
			Nodes: []protocol.NodeResolverSnapshotNode{
				{
					FileID:      "main.json",
					NodeID:      "node-a",
					RuntimeName: "Alpha",
				},
				{
					FileID:      "main.json",
					NodeID:      "node-b",
					RuntimeName: "Alpha",
				},
			},
			Edges: []protocol.NodeResolverSnapshotEdge{
				{
					EdgeID:          "edge-1",
					FromRuntimeName: "Alpha",
					ToRuntimeName:   "Missing",
				},
			},
		},
		Target: &protocol.NodeTarget{
			FileID:      "main.json",
			NodeID:      "node-a",
			RuntimeName: "Alpha",
		},
	})

	assertDiagnosticCode(t, diagnostics, "debug.resolver.runtime_duplicate")
	assertDiagnosticCode(t, diagnostics, "debug.resolver.edge_target_unknown")
}

func TestCheckGraphHealth_ReportsMissingTarget(t *testing.T) {
	service := NewService(nil, "")
	diagnostics := service.checkGraphHealth(protocol.ResourceHealthRequest{
		GraphSnapshot: protocol.GraphSnapshot{
			RootFileID: "main.json",
			Files: []protocol.GraphFileSnapshot{
				{
					FileID:   "main.json",
					Pipeline: map[string]interface{}{},
				},
			},
		},
		ResolverSnapshot: protocol.NodeResolverSnapshot{
			RootFileID: "main.json",
			Nodes: []protocol.NodeResolverSnapshotNode{
				{
					FileID:      "main.json",
					NodeID:      "node-a",
					RuntimeName: "Alpha",
				},
			},
		},
	})

	assertDiagnosticCode(t, diagnostics, "debug.target.missing")
}

func TestCheckGraphHealth_ReturnsReadyWhenStaticChecksPass(t *testing.T) {
	service := NewService(nil, "")
	tempDir := t.TempDir()
	filePath := filepath.Join(tempDir, "broken.json")
	if err := os.WriteFile(filePath, []byte("{ invalid"), 0o644); err != nil {
		t.Fatalf("WriteFile failed: %v", err)
	}
	diagnostics := service.checkGraphHealth(protocol.ResourceHealthRequest{
		GraphSnapshot: protocol.GraphSnapshot{
			RootFileID: "broken.json",
			Files: []protocol.GraphFileSnapshot{
				{
					FileID:   "broken.json",
					Path:     filePath,
					Pipeline: map[string]interface{}{},
				},
			},
		},
		ResolverSnapshot: protocol.NodeResolverSnapshot{
			RootFileID: "broken.json",
			Nodes: []protocol.NodeResolverSnapshotNode{
				{
					FileID:      "broken.json",
					NodeID:      "node-a",
					RuntimeName: "Alpha",
				},
			},
		},
		Target: &protocol.NodeTarget{
			FileID:      "broken.json",
			NodeID:      "node-a",
			RuntimeName: "Alpha",
		},
	})

	if len(diagnostics) != 1 {
		t.Fatalf("diagnostic count = %d, want 1", len(diagnostics))
	}
	if diagnostics[0].Code != "debug.graph.ready" {
		t.Fatalf("diagnostic code = %s, want debug.graph.ready", diagnostics[0].Code)
	}
}

func TestCheckResourceLoadDiagnostics_SkipsChecklistWhenLoadIsSkipped(t *testing.T) {
	service := NewService(nil, "")
	result := service.checkResourceLoadDiagnostics(nil, nil)

	assertDiagnosticCode(t, result.diagnostics, "debug.resource.load_skipped")
}

func TestCheckResourceLoadDiagnostics_SkipsChecklistWhenMaaFWUnavailable(t *testing.T) {
	service := NewService(nil, "")
	result := service.checkResourceLoadDiagnostics([]mfw.ResourceBundleResolution{
		{
			InputPath:    "C:/bundle",
			ResolvedPath: "C:/bundle",
		},
	}, nil)

	assertDiagnosticCode(t, result.diagnostics, "debug.resource.load_unavailable")
}

func TestCheckResourceLoadDiagnostics_PreservesEarlierBundles(t *testing.T) {
	service := NewService(nil, "")
	service.resourceLoadAvailableFn = func() bool { return true }

	var calledPaths []string
	service.resourceBundleChecker = func(paths []string) (string, []mfw.ResourceBundleResolution, error) {
		if paths[0] != "bundle-a" || len(paths) != len(calledPaths)+1 {
			t.Fatalf("checker must retain previous bundles: %v", paths)
		}
		calledPaths = append(calledPaths, paths[len(paths)-1])
		switch paths[len(paths)-1] {
		case "bundle-a":
			return "hash-a", []mfw.ResourceBundleResolution{{ResolvedPath: "bundle-a"}}, nil
		case "bundle-b":
			return "hash-b", []mfw.ResourceBundleResolution{{ResolvedPath: "bundle-b"}}, nil
		default:
			t.Fatalf("unexpected path %s", paths[0])
		}
		return "", nil, nil
	}

	result := service.checkResourceLoadDiagnostics([]mfw.ResourceBundleResolution{
		{ResolvedPath: "bundle-a"},
		{ResolvedPath: "bundle-b"},
	}, nil)

	if len(calledPaths) != 2 {
		t.Fatalf("checker call count = %d, want 2", len(calledPaths))
	}
	if calledPaths[0] != "bundle-a" || calledPaths[1] != "bundle-b" {
		t.Fatalf("checker calls = %v, want [bundle-a bundle-b]", calledPaths)
	}
	assertDiagnosticCode(t, result.diagnostics, "debug.resource.ready")
	if result.hash == "" {
		t.Fatal("hash is empty, want aggregate hash")
	}
}

func TestCheckResourceLoadDiagnostics_DeduplicatesResolvedBundles(t *testing.T) {
	service := NewService(nil, "")
	service.resourceLoadAvailableFn = func() bool { return true }

	callCount := 0
	service.resourceBundleChecker = func(paths []string) (string, []mfw.ResourceBundleResolution, error) {
		callCount++
		if len(paths) != 1 {
			t.Fatalf("checker received %d paths, want 1", len(paths))
		}
		return "hash-a", []mfw.ResourceBundleResolution{{ResolvedPath: "bundle-a"}}, nil
	}

	result := service.checkResourceLoadDiagnostics([]mfw.ResourceBundleResolution{
		{ResolvedPath: "bundle-a"},
		{ResolvedPath: "bundle-a"},
	}, nil)

	if callCount != 1 {
		t.Fatalf("checker call count = %d, want 1", callCount)
	}
	if len(result.resolutions) != 1 {
		t.Fatalf("resolution count = %d, want 1", len(result.resolutions))
	}
}

func TestBundlePipelineDiagnostics_DetectsPipelineJSONErrorsFromResolvedBundle(t *testing.T) {
	service := NewService(nil, "")
	bundleDir := createResourceBundleDir(t)
	filePath := filepath.Join(bundleDir, "pipeline", "broken.jsonc")
	if err := os.WriteFile(filePath, []byte("{ invalid"), 0o644); err != nil {
		t.Fatalf("WriteFile failed: %v", err)
	}

	diagnostics := service.checkBundlePipelineDiagnostics([]mfw.ResourceBundleResolution{
		{
			InputPath:    bundleDir,
			InputAbsPath: bundleDir,
			ResolvedPath: bundleDir,
		},
	})

	assertDiagnosticCode(t, diagnostics, "debug.resource.pipeline_json_invalid")
	assertDiagnosticSuggestion(t, diagnostics, "debug.resource.pipeline_json_invalid")
	assertDiagnosticCategory(t, diagnostics, "debug.resource.pipeline_json_invalid", "loading")
}

func TestBundlePipelineDiagnostics_DetectsDuplicateNodeNamesFromResolvedBundle(t *testing.T) {
	service := NewService(nil, "")
	bundleDir := createResourceBundleDir(t)
	filePath := filepath.Join(bundleDir, "pipeline", "duplicate.json")
	content := []byte(`{
  "NodeA": {},
  "NodeA": {},
  "$mpe": { "prefix": "" }
}`)
	if err := os.WriteFile(filePath, content, 0o644); err != nil {
		t.Fatalf("WriteFile failed: %v", err)
	}

	diagnostics := service.checkBundlePipelineDiagnostics([]mfw.ResourceBundleResolution{
		{
			InputPath:    bundleDir,
			InputAbsPath: bundleDir,
			ResolvedPath: bundleDir,
		},
	})

	assertDiagnosticCode(t, diagnostics, "debug.resource.pipeline_node_name_duplicate")
	assertDiagnosticSuggestion(t, diagnostics, "debug.resource.pipeline_node_name_duplicate")
	assertDiagnosticCategory(t, diagnostics, "debug.resource.pipeline_node_name_duplicate", "loading")
}

func TestBundlePipelineDiagnostics_DetectsDuplicateNodeNamesAcrossFilesInBundle(t *testing.T) {
	service := NewService(nil, "")
	bundleDir := createResourceBundleDir(t)
	firstPath := filepath.Join(bundleDir, "pipeline", "first.json")
	secondPath := filepath.Join(bundleDir, "pipeline", "sub", "second.json")
	if err := os.MkdirAll(filepath.Dir(secondPath), 0o755); err != nil {
		t.Fatalf("MkdirAll failed: %v", err)
	}
	if err := os.WriteFile(firstPath, []byte(`{"Shared": {}}`), 0o644); err != nil {
		t.Fatalf("WriteFile failed: %v", err)
	}
	if err := os.WriteFile(secondPath, []byte(`{"Shared": {}}`), 0o644); err != nil {
		t.Fatalf("WriteFile failed: %v", err)
	}

	diagnostics := service.checkBundlePipelineDiagnostics([]mfw.ResourceBundleResolution{{ResolvedPath: bundleDir}})
	diagnostic := findDiagnostic(t, diagnostics, "debug.resource.pipeline_node_name_duplicate")
	files, ok := diagnostic.Data["conflictFiles"].([]string)
	if !ok || len(files) != 2 {
		t.Fatalf("unexpected conflictFiles: %#v", diagnostic.Data["conflictFiles"])
	}
}

func TestResourcePreflightRetainsStaticLocationsWhenNativeLoadUnavailable(t *testing.T) {
	service := NewService(nil, "")
	bundleDir := createResourceBundleDir(t)
	for _, name := range []string{"first.json", "second.json"} {
		if err := os.WriteFile(filepath.Join(bundleDir, "pipeline", name), []byte(`{"Shared": {}}`), 0o644); err != nil {
			t.Fatalf("WriteFile failed: %v", err)
		}
	}

	result := service.CheckResourcePreflight(protocol.ResourcePreflightRequest{
		ResourcePaths: []string{bundleDir},
	})
	if result.Status != "failed" {
		t.Fatalf("status = %q, want failed", result.Status)
	}
	assertDiagnosticCode(t, result.Diagnostics, "debug.resource.pipeline_node_name_duplicate")
	assertDiagnosticCode(t, result.Diagnostics, "debug.resource.load_unavailable")
}

func TestBundlePipelineDiagnostics_NodeNamesAreCaseSensitive(t *testing.T) {
	service := NewService(nil, "")
	bundleDir := createResourceBundleDir(t)
	if err := os.WriteFile(filepath.Join(bundleDir, "pipeline", "upper.json"), []byte(`{"Node": {}}`), 0o644); err != nil {
		t.Fatalf("WriteFile failed: %v", err)
	}
	if err := os.WriteFile(filepath.Join(bundleDir, "pipeline", "lower.json"), []byte(`{"node": {}}`), 0o644); err != nil {
		t.Fatalf("WriteFile failed: %v", err)
	}

	diagnostics := service.checkBundlePipelineDiagnostics([]mfw.ResourceBundleResolution{{ResolvedPath: bundleDir}})
	assertDiagnosticMissing(t, diagnostics, "debug.resource.pipeline_node_name_duplicate")
}

func TestBundlePipelineDiagnostics_AllowsDuplicateNodeNamesAcrossBundles(t *testing.T) {
	service := NewService(nil, "")
	firstBundle := createResourceBundleDir(t)
	secondBundle := createResourceBundleDir(t)
	for _, bundleDir := range []string{firstBundle, secondBundle} {
		if err := os.WriteFile(filepath.Join(bundleDir, "pipeline", "nodes.json"), []byte(`{"Shared": {}}`), 0o644); err != nil {
			t.Fatalf("WriteFile failed: %v", err)
		}
	}

	diagnostics := service.checkBundlePipelineDiagnostics([]mfw.ResourceBundleResolution{
		{ResolvedPath: firstBundle},
		{ResolvedPath: secondBundle},
	})
	assertDiagnosticMissing(t, diagnostics, "debug.resource.pipeline_node_name_duplicate")
}

func TestBundlePipelineDiagnostics_ScansFilesOutsideGraphSnapshot(t *testing.T) {
	service := NewService(nil, "")
	bundleDir := createResourceBundleDir(t)
	filePath := filepath.Join(bundleDir, "pipeline", "sub", "extra.json")
	if err := os.MkdirAll(filepath.Dir(filePath), 0o755); err != nil {
		t.Fatalf("MkdirAll failed: %v", err)
	}
	content := []byte(`{
  "NodeB": {},
  "NodeB": {}
}`)
	if err := os.WriteFile(filePath, content, 0o644); err != nil {
		t.Fatalf("WriteFile failed: %v", err)
	}

	diagnostics := service.checkBundlePipelineDiagnostics([]mfw.ResourceBundleResolution{
		{
			InputPath:    bundleDir,
			InputAbsPath: bundleDir,
			ResolvedPath: bundleDir,
		},
		{
			InputPath:    bundleDir,
			InputAbsPath: bundleDir,
			ResolvedPath: bundleDir,
		},
	})

	assertDiagnosticCode(t, diagnostics, "debug.resource.pipeline_node_name_duplicate")
	assertDiagnosticMissing(t, diagnostics, "debug.graph.file_source_missing")
	assertDiagnosticMissing(t, diagnostics, "debug.graph.file_json_invalid")
}

func createResourceBundleDir(t *testing.T) string {
	t.Helper()
	bundleDir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(bundleDir, "pipeline"), 0o755); err != nil {
		t.Fatalf("MkdirAll failed: %v", err)
	}
	if err := os.MkdirAll(filepath.Join(bundleDir, "image"), 0o755); err != nil {
		t.Fatalf("MkdirAll failed: %v", err)
	}
	return bundleDir
}

func assertDiagnosticCode(
	t *testing.T,
	diagnostics []protocol.Diagnostic,
	code string,
) {
	t.Helper()
	for _, diagnostic := range diagnostics {
		if diagnostic.Code == code {
			return
		}
	}
	t.Fatalf("diagnostics do not contain %s: %+v", code, diagnostics)
}

func findDiagnostic(t *testing.T, diagnostics []protocol.Diagnostic, code string) protocol.Diagnostic {
	t.Helper()
	for _, diagnostic := range diagnostics {
		if diagnostic.Code == code {
			return diagnostic
		}
	}
	t.Fatalf("diagnostics do not contain %s: %+v", code, diagnostics)
	return protocol.Diagnostic{}
}

func assertDiagnosticSuggestion(
	t *testing.T,
	diagnostics []protocol.Diagnostic,
	code string,
) {
	t.Helper()
	for _, diagnostic := range diagnostics {
		if diagnostic.Code != code {
			continue
		}
		suggestion, _ := diagnostic.Data["suggestion"].(string)
		if suggestion == "" {
			t.Fatalf("diagnostic %s has empty suggestion: %+v", code, diagnostic)
		}
		return
	}
	t.Fatalf("diagnostics do not contain %s: %+v", code, diagnostics)
}

func assertDiagnosticCategory(
	t *testing.T,
	diagnostics []protocol.Diagnostic,
	code string,
	category string,
) {
	t.Helper()
	for _, diagnostic := range diagnostics {
		if diagnostic.Code != code {
			continue
		}
		value, _ := diagnostic.Data["category"].(string)
		if value != category {
			t.Fatalf(
				"diagnostic %s category = %q, want %q: %+v",
				code,
				value,
				category,
				diagnostic,
			)
		}
		return
	}
	t.Fatalf("diagnostics do not contain %s: %+v", code, diagnostics)
}

func TestCheckSingleResourceLoadDiagnostics_ExpandsStructuredLoadErrors(t *testing.T) {
	bundle := filepath.Join(t.TempDir(), "resource")
	brokenFile := filepath.Join(bundle, "pipeline", "main.json")
	resolution := mfw.ResourceBundleResolution{
		InputPath:    bundle,
		InputAbsPath: bundle,
		ResolvedPath: bundle,
	}
	service := NewService(nil, "")
	service.resourceBundleChecker = func(_ []string) (string, []mfw.ResourceBundleResolution, error) {
		return "", []mfw.ResourceBundleResolution{resolution}, &mfw.ResourceLoadError{
			Resolution: resolution,
			Details: []mfw.ResourceLoadDetailError{
				{
					Code:    "node_reference_not_found",
					File:    brokenFile,
					Node:    "NodeA",
					Pointer: "/NodeA/next",
					Field:   "next",
					Target:  "MissingNode",
				},
			},
		}
	}

	result := service.checkSingleResourceLoadDiagnostics(resolution, []mfw.ResourceBundleResolution{resolution})
	if len(result.diagnostics) != 1 {
		t.Fatalf("diagnostic count = %d, want 1: %+v", len(result.diagnostics), result.diagnostics)
	}
	diag := result.diagnostics[0]
	if diag.Code != "debug.resource.load_node_reference_not_found" {
		t.Fatalf("code = %q, want debug.resource.load_node_reference_not_found", diag.Code)
	}
	if diag.SourcePath != brokenFile || diag.FieldPath != "next" {
		t.Fatalf("unexpected location: source=%q field=%q", diag.SourcePath, diag.FieldPath)
	}
	if diag.Data["nodeName"] != "NodeA" || diag.Data["target"] != "MissingNode" {
		t.Fatalf("unexpected diagnostic data: %+v", diag.Data)
	}
	assertDiagnosticCategory(t, result.diagnostics, diag.Code, resourceHealthCategoryLoading)
	assertDiagnosticSuggestion(t, result.diagnostics, diag.Code)
}

func assertDiagnosticMissing(
	t *testing.T,
	diagnostics []protocol.Diagnostic,
	code string,
) {
	t.Helper()
	for _, diagnostic := range diagnostics {
		if diagnostic.Code == code {
			t.Fatalf("diagnostics unexpectedly contain %s: %+v", code, diagnostics)
		}
	}
}
