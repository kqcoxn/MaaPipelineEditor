//go:build !windows

package mfw

import "os/exec"

func configureAdbCommand(_ *exec.Cmd) {}
