//go:build !windows

package runtime

import (
	"fmt"
	"os"
	"path/filepath"
)

func createSandboxDirLink(targetDir, linkPath string) error {
	absTarget, err := filepath.Abs(targetDir)
	if err != nil {
		return fmt.Errorf("解析链接目标目录失败: %w", err)
	}
	return os.Symlink(filepath.Clean(absTarget), linkPath)
}
