package mfw

import (
	"fmt"
	"path/filepath"
	"strings"

	maa "github.com/MaaXYZ/maa-framework-go/v4"
)

// ResourceLoadDetailError 表示 MaaFramework MaaResourceGetLoadDetail 返回的单条诊断项。
type ResourceLoadDetailError struct {
	Code    string         `json:"code"`
	File    string         `json:"file,omitempty"`
	Node    string         `json:"node,omitempty"`
	Pointer string         `json:"pointer,omitempty"`
	Field   string         `json:"field,omitempty"`
	Target  string         `json:"target,omitempty"`
	Raw     map[string]any `json:"raw,omitempty"`
}

// ResourceLoadError 包装 MaaFramework 资源加载失败时的状态与结构化诊断信息。
type ResourceLoadError struct {
	Resolution ResourceBundleResolution
	Status     maa.Status
	Details    []ResourceLoadDetailError
}

func (e *ResourceLoadError) Error() string {
	base := fmt.Sprintf("资源加载失败 [%s]: %v", e.Resolution.DisplayLabel(), e.Status)
	if len(e.Details) == 0 {
		return base
	}
	summary := e.Details[0].FormatMessage()
	if len(e.Details) == 1 {
		return fmt.Sprintf("%s（%s）", base, summary)
	}
	return fmt.Sprintf("%s（%s；共 %d 处错误）", base, summary, len(e.Details))
}

// FormatMessage 生成可读的单条资源加载错误描述。
func (d ResourceLoadDetailError) FormatMessage() string {
	parts := make([]string, 0, 4)
	if d.File != "" {
		parts = append(parts, filepath.Base(d.File))
	}
	if d.Node != "" {
		parts = append(parts, "节点 "+d.Node)
	}
	if d.Field != "" {
		parts = append(parts, "字段 "+d.Field)
	} else if d.Pointer != "" {
		parts = append(parts, "位置 "+d.Pointer)
	}

	reason := describeResourceLoadCode(d.Code, d.Target)
	if len(parts) == 0 {
		return reason
	}
	return fmt.Sprintf("%s: %s", strings.Join(parts, " / "), reason)
}

// Suggestion 返回面向用户的修复建议。
func (d ResourceLoadDetailError) Suggestion() string {
	switch d.Code {
	case "path_not_found":
		return "检查该资源路径是否存在，以及目录结构是否符合 MaaFramework Bundle 规范。"
	case "json_read_failed":
		return "检查目标 JSON/JSONC 文件编码、语法错误或读取权限后重新加载。"
	case "invalid_pipeline_root":
		return "确认 Pipeline 文件顶层是一个 JSON 对象（以节点名为键）。"
	case "empty_node_name":
		return "移除或补全空的节点名称。"
	case "duplicate_node":
		return "同一 Bundle 下不允许重名节点，请重命名重复的节点或拆分到不同覆盖 Bundle。"
	case "invalid_node":
		return "检查该节点的识别、动作或字段类型是否符合 MaaFramework Pipeline 协议。"
	case "node_reference_not_found":
		return "确认引用的目标节点或锚点已定义，或检查节点名称拼写与资源加载顺序。"
	case "invalid_regex":
		return "检查该字段中的正则表达式语法（如未闭合的括号或非法转义）并修正。"
	case "inference_backend_unavailable":
		return "检查推理后端（ONNX Runtime / 硬件加速设备）是否可用，或在配置中切换为 CPU 推理。"
	default:
		return "检查该 bundle 目录结构、Pipeline 配置与运行时版本是否匹配后重试。"
	}
}

func (d ResourceLoadDetailError) DiagnosticData() map[string]any {
	data := map[string]any{
		"maafwCode": d.Code,
	}
	if d.File != "" {
		data["file"] = d.File
	}
	if d.Node != "" {
		data["nodeName"] = d.Node
		data["runtimeName"] = d.Node
	}
	if d.Pointer != "" {
		data["pointer"] = d.Pointer
	}
	if d.Field != "" {
		data["field"] = d.Field
	}
	if d.Target != "" {
		data["target"] = d.Target
	}
	return data
}

func describeResourceLoadCode(code, target string) string {
	switch code {
	case "path_not_found":
		return "资源路径不存在"
	case "json_read_failed":
		return "文件读取或 JSON/JSONC 解析失败"
	case "invalid_pipeline_root":
		return "Pipeline 根节点格式错误"
	case "empty_node_name":
		return "节点名为空"
	case "duplicate_node":
		return "节点名称重复"
	case "invalid_node":
		return "节点配置无效"
	case "node_reference_not_found":
		if target != "" {
			return fmt.Sprintf("引用的节点 %q 不存在", target)
		}
		return "引用的节点不存在"
	case "invalid_regex":
		if target != "" {
			return fmt.Sprintf("正则表达式 %q 无效", target)
		}
		return "正则表达式无效"
	case "inference_backend_unavailable":
		return "推理后端不可用"
	case "load_failed":
		return "资源加载失败"
	default:
		if code == "" {
			return "资源加载失败"
		}
		return fmt.Sprintf("资源加载失败 (%s)", code)
	}
}

func parseResourceLoadDetailErrors(rawErrors []map[string]any) []ResourceLoadDetailError {
	if len(rawErrors) == 0 {
		return nil
	}
	details := make([]ResourceLoadDetailError, 0, len(rawErrors))
	for _, item := range rawErrors {
		if len(item) == 0 {
			continue
		}
		detail := ResourceLoadDetailError{
			Code:    stringField(item, "code"),
			File:    normalizeDiagnosticFilePath(stringField(item, "file")),
			Node:    stringField(item, "node"),
			Pointer: stringField(item, "pointer"),
			Field:   stringField(item, "field"),
			Target:  stringField(item, "target"),
			Raw:     item,
		}
		details = append(details, detail)
	}
	return details
}

func stringField(m map[string]any, key string) string {
	if m == nil {
		return ""
	}
	value, _ := m[key].(string)
	return strings.TrimSpace(value)
}

func normalizeDiagnosticFilePath(file string) string {
	if file == "" {
		return ""
	}
	return filepath.Clean(filepath.FromSlash(file))
}
