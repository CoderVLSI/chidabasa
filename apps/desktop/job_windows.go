//go:build windows

package main

import (
	"os/exec"
	"syscall"
	"unsafe"
)

// killWithParent puts llama-server in a Windows job object that is closed when this program
// exits, so closing the console window also stops the model server.
var job syscall.Handle

func killWithParent(cmd *exec.Cmd) {
	k32 := syscall.NewLazyDLL("kernel32.dll")
	create := k32.NewProc("CreateJobObjectW")
	setInfo := k32.NewProc("SetInformationJobObject")
	assign := k32.NewProc("AssignProcessToJobObject")
	if job == 0 {
		h, _, _ := create.Call(0, 0)
		if h == 0 {
			return
		}
		// JOBOBJECT_EXTENDED_LIMIT_INFORMATION with JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE (0x2000)
		type basic struct {
			PerProcessUserTimeLimit int64
			PerJobUserTimeLimit     int64
			LimitFlags              uint32
			MinimumWorkingSetSize   uintptr
			MaximumWorkingSetSize   uintptr
			ActiveProcessLimit      uint32
			Affinity                uintptr
			PriorityClass           uint32
			SchedulingClass         uint32
		}
		type ioCounters struct{ a, b, c, d, e, f uint64 }
		type extended struct {
			Basic                 basic
			IoInfo                ioCounters
			ProcessMemoryLimit    uintptr
			JobMemoryLimit        uintptr
			PeakProcessMemoryUsed uintptr
			PeakJobMemoryUsed     uintptr
		}
		var info extended
		info.Basic.LimitFlags = 0x2000
		r, _, _ := setInfo.Call(h, 9, uintptr(unsafe.Pointer(&info)), unsafe.Sizeof(info))
		if r == 0 {
			return
		}
		job = syscall.Handle(h)
	}
	ph, err := syscall.OpenProcess(0x0001|0x0100, false, uint32(cmd.Process.Pid)) // TERMINATE | SET_QUOTA
	if err != nil {
		return
	}
	assign.Call(uintptr(job), uintptr(ph))
	syscall.CloseHandle(ph)
}
