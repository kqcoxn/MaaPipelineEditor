//go:build windows

package runtime

import (
	"encoding/binary"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf16"

	"golang.org/x/sys/windows"
)

// createSandboxDirLink 在 Windows 上优先创建 NTFS 目录联接（无需管理员权限或开发者模式），
// 仅在目标卷不支持联接（如 UNC 路径）时回退到符号链接。
func createSandboxDirLink(targetDir, linkPath string) error {
	absTarget, err := filepath.Abs(targetDir)
	if err != nil {
		return fmt.Errorf("解析链接目标目录失败: %w", err)
	}
	absTarget = filepath.Clean(absTarget)

	junctionErr := createWindowsJunction(absTarget, linkPath)
	if junctionErr == nil {
		return nil
	}
	if symErr := os.Symlink(absTarget, linkPath); symErr == nil {
		return nil
	} else {
		return fmt.Errorf("创建目录链接失败 (junction=%v, symlink=%v)", junctionErr, symErr)
	}
}

func createWindowsJunction(absTarget, linkPath string) error {
	reparseBuf, err := buildMountPointReparseBuffer(absTarget)
	if err != nil {
		return err
	}
	if err := os.Mkdir(linkPath, 0o755); err != nil {
		return err
	}

	linkPtr, err := windows.UTF16PtrFromString(linkPath)
	if err != nil {
		_ = os.Remove(linkPath)
		return err
	}

	handle, err := windows.CreateFile(
		linkPtr,
		windows.GENERIC_WRITE,
		0,
		nil,
		windows.OPEN_EXISTING,
		windows.FILE_FLAG_BACKUP_SEMANTICS|windows.FILE_FLAG_OPEN_REPARSE_POINT,
		0,
	)
	if err != nil {
		_ = os.Remove(linkPath)
		return err
	}

	var bytesReturned uint32
	ioctlErr := windows.DeviceIoControl(
		handle,
		windows.FSCTL_SET_REPARSE_POINT,
		&reparseBuf[0],
		uint32(len(reparseBuf)),
		nil,
		0,
		&bytesReturned,
		nil,
	)
	_ = windows.CloseHandle(handle)
	if ioctlErr != nil {
		// 必须先关闭独占句柄，否则 Windows 上 os.Remove 会因共享冲突失败，连带导致回退 Symlink 失败。
		_ = os.Remove(linkPath)
		return ioctlErr
	}
	return nil
}

func buildMountPointReparseBuffer(absTarget string) ([]byte, error) {
	printName, substituteName, err := normalizeWindowsJunctionTarget(absTarget)
	if err != nil {
		return nil, err
	}

	subUTF16 := utf16.Encode([]rune(substituteName))
	printUTF16 := utf16.Encode([]rune(printName))

	subByteLen := len(subUTF16) * 2
	printByteLen := len(printUTF16) * 2
	// MountPointReparseBuffer 头部 8 字节 + SubstituteName + NUL(2) + PrintName + NUL(2)
	reparseDataLen := 8 + subByteLen + 2 + printByteLen + 2
	totalLen := 8 + reparseDataLen
	if totalLen > windows.MAXIMUM_REPARSE_DATA_BUFFER_SIZE {
		return nil, fmt.Errorf("目录联接目标路径过长 (%d bytes)", totalLen)
	}

	buf := make([]byte, totalLen)
	binary.LittleEndian.PutUint32(buf[0:4], windows.IO_REPARSE_TAG_MOUNT_POINT)
	binary.LittleEndian.PutUint16(buf[4:6], uint16(reparseDataLen))
	binary.LittleEndian.PutUint16(buf[6:8], 0) // Reserved

	binary.LittleEndian.PutUint16(buf[8:10], 0)                   // SubstituteNameOffset
	binary.LittleEndian.PutUint16(buf[10:12], uint16(subByteLen)) // SubstituteNameLength
	binary.LittleEndian.PutUint16(buf[12:14], uint16(subByteLen+2))
	binary.LittleEndian.PutUint16(buf[14:16], uint16(printByteLen))

	offset := 16
	for _, r := range subUTF16 {
		binary.LittleEndian.PutUint16(buf[offset:offset+2], r)
		offset += 2
	}
	offset += 2 // SubstituteName NUL terminator
	for _, r := range printUTF16 {
		binary.LittleEndian.PutUint16(buf[offset:offset+2], r)
		offset += 2
	}
	// PrintName NUL terminator 已由 make 零初始化
	return buf, nil
}

// normalizeWindowsJunctionTarget 校验并归一化目录联接目标路径。
// NTFS Mount Point 仅支持本地盘符路径；UNC（如 \\server\share 或 \\?\UNC\...）等路径直接返回错误，
// 避免 FSCTL_SET_REPARSE_POINT 写入损坏的联接而跳过外层 os.Symlink 回退。
func normalizeWindowsJunctionTarget(absTarget string) (printName string, substituteName string, err error) {
	trimmed := strings.TrimPrefix(absTarget, `\\?\`)
	if len(trimmed) < 2 || !isASCIILetter(trimmed[0]) || trimmed[1] != ':' || (len(trimmed) > 2 && trimmed[2] != '\\') {
		return "", "", fmt.Errorf("目录联接仅支持本地盘符路径: %s", absTarget)
	}
	return trimmed, `\??\` + trimmed, nil
}

func isASCIILetter(ch byte) bool {
	return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z')
}
