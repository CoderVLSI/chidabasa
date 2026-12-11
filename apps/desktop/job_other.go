//go:build !windows

package main

import "os/exec"

// On Linux and macOS, Ctrl+C reaches llama-server too, since it shares the terminal.
func killWithParent(cmd *exec.Cmd) {}
