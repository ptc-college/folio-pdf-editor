//go:build windows

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

func init() {
	// When a second copy of Folio is started (opening a PDF from Explorer),
	// it hands its files to the running window. Allowing any process to take
	// the foreground lets that window come to the front instead of flashing.
	const asfwAny = 0xFFFFFFFF // ASFW_ANY = (DWORD)-1
	_, _, _ = user32.NewProc("AllowSetForegroundWindow").Call(asfwAny)
}

func systemPrefersDark() bool {
	k, err := registry.OpenKey(registry.CURRENT_USER, `Software\Microsoft\Windows\CurrentVersion\Themes\Personalize`, registry.QUERY_VALUE)
	if err != nil {
		return false
	}
	defer k.Close()
	v, _, err := k.GetIntegerValue("AppsUseLightTheme")
	return err == nil && v == 0
}

func showFatal(msg string) {
	t, _ := windows.UTF16PtrFromString(msg)
	c, _ := windows.UTF16PtrFromString("Folio")
	const mbIconError = 0x10
	_, _ = windows.MessageBox(0, t, c, mbIconError)
}

func showInFolder(path string) error {
	path = filepath.Clean(path)
	if _, err := os.Stat(path); err != nil {
		return friendly(err, path)
	}
	explorer := filepath.Join(os.Getenv("WINDIR"), "explorer.exe")
	cmd := exec.Command(explorer)
	// explorer needs the quotes exactly here, so the command line is built by hand
	cmd.SysProcAttr = &syscall.SysProcAttr{CmdLine: `"` + explorer + `" /select,"` + path + `"`}
	return cmd.Start()
}

func displayName() string {
	n := uint32(256)
	buf := make([]uint16, n)
	if err := windows.GetUserNameEx(windows.NameDisplay, &buf[0], &n); err != nil {
		return ""
	}
	return windows.UTF16ToString(buf[:n])
}

// hideFile marks the temporary file written during a save as hidden, so it
// doesn't flash up in an open Explorer window.
func hideFile(path string) {
	setAttr(path, windows.FILE_ATTRIBUTE_HIDDEN, true)
}

func unhideFile(path string) {
	setAttr(path, windows.FILE_ATTRIBUTE_HIDDEN, false)
}

func setAttr(path string, attr uint32, on bool) {
	p, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return
	}
	cur, err := windows.GetFileAttributes(p)
	if err != nil {
		return
	}
	if on {
		cur |= attr
	} else {
		cur &^= attr
	}
	_ = windows.SetFileAttributes(p, cur)
}

func replaceFile(src, dst string) error {
	s, err := windows.UTF16PtrFromString(src)
	if err != nil {
		return err
	}
	d, err := windows.UTF16PtrFromString(dst)
	if err != nil {
		return err
	}
	return windows.MoveFileEx(s, d, windows.MOVEFILE_REPLACE_EXISTING|windows.MOVEFILE_WRITE_THROUGH)
}

var (
	user32            = windows.NewLazySystemDLL("user32.dll")
	procSetForeground = user32.NewProc("SetForegroundWindow")
	procIsVisible     = user32.NewProc("IsWindowVisible")
	// created once: Windows allows only a limited number of callbacks
	raiseOwnWindow = syscall.NewCallback(func(h uintptr, _ uintptr) uintptr {
		var wp uint32
		_, _ = windows.GetWindowThreadProcessId(windows.HWND(h), &wp)
		if wp != uint32(os.Getpid()) {
			return 1
		}
		if v, _, _ := procIsVisible.Call(h); v == 0 {
			return 1
		}
		_, _, _ = procSetForeground.Call(h)
		return 0
	})
)

// bringToFront raises Folio's own top-level window.
func bringToFront() {
	_ = windows.EnumWindows(raiseOwnWindow, unsafe.Pointer(nil))
}

// Signatures are stored encrypted to the Windows user account (DPAPI), so a
// copied file is useless on another account or computer.
func protect(data []byte) ([]byte, error) {
	if len(data) == 0 {
		return data, nil
	}
	in := windows.DataBlob{Size: uint32(len(data)), Data: &data[0]}
	var out windows.DataBlob
	name, _ := windows.UTF16PtrFromString("Folio signature")
	const uiForbidden = 0x1
	if err := windows.CryptProtectData(&in, name, nil, 0, nil, uiForbidden, &out); err != nil {
		return nil, err
	}
	defer windows.LocalFree(windows.Handle(unsafe.Pointer(out.Data)))
	return append([]byte(nil), unsafe.Slice(out.Data, out.Size)...), nil
}

func unprotect(data []byte) ([]byte, error) {
	if len(data) == 0 {
		return data, nil
	}
	in := windows.DataBlob{Size: uint32(len(data)), Data: &data[0]}
	var out windows.DataBlob
	const uiForbidden = 0x1
	if err := windows.CryptUnprotectData(&in, nil, nil, 0, nil, uiForbidden, &out); err != nil {
		return nil, err
	}
	defer windows.LocalFree(windows.Handle(unsafe.Pointer(out.Data)))
	return append([]byte(nil), unsafe.Slice(out.Data, out.Size)...), nil
}

const protectedExt = ".sig"

// listFonts reads the fonts installed for everyone (HKLM) and for this user
// only (HKCU; Windows 10 1809 and later install there by default, with full
// paths under %LOCALAPPDATA%\Microsoft\Windows\Fonts).
func listFonts() []FontEntry {
	dir := filepath.Join(os.Getenv("WINDIR"), "Fonts")
	var out []FontEntry
	read := func(root registry.Key) {
		k, err := registry.OpenKey(root, `SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts`, registry.QUERY_VALUE)
		if err != nil {
			return
		}
		defer k.Close()
		names, err := k.ReadValueNames(-1)
		if err != nil {
			return
		}
		for _, n := range names {
			p, _, err := k.GetStringValue(n)
			if err != nil || p == "" {
				continue
			}
			if !filepath.IsAbs(p) {
				p = filepath.Join(dir, p)
			}
			out = append(out, parseFontRegName(n, p)...)
		}
	}
	read(registry.LOCAL_MACHINE)
	read(registry.CURRENT_USER)
	return out
}

func openDocument(path string) error {
	verb, _ := windows.UTF16PtrFromString("open")
	file, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return err
	}
	return windows.ShellExecute(0, verb, file, nil, nil, windows.SW_SHOWNORMAL)
}
