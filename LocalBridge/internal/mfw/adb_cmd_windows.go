//go:build windows

package mfw

import (
	"os/exec"
	"syscall"
)

func configureAdbCommand(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{
		HideWindow: true,
	}
}
