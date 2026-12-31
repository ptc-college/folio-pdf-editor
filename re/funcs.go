package main

import (
	"debug/gosym"
	"debug/pe"
	"encoding/binary"
	"fmt"
	"os"
	"sort"
	"strings"

	"golang.org/x/arch/arm64/arm64asm"
)

func main() {
	f, _ := pe.Open(os.Args[1])
	raw, _ := os.ReadFile(os.Args[1])
	base := uint64(0x100000000)
	text := f.Section(".text")
	rdata := f.Section(".rdata")
	data := f.Section(".data")
	pcOff := 0x25bc000
	rdEnd := int(rdata.Offset + rdata.Size)
	tab := raw[pcOff:rdEnd]
	textStart := base + uint64(text.VirtualAddress)
	lt := gosym.NewLineTable(tab, textStart)
	st, err := gosym.NewTable(nil, lt)
	if err != nil {
		panic(err)
	}
	mode := os.Args[2]
	funcs := st.Funcs
	sort.Slice(funcs, func(i, j int) bool { return funcs[i].Entry < funcs[j].Entry })
	name := map[uint64]string{}
	for _, fn := range funcs {
		name[fn.Entry] = fn.Name
	}
	va2off := func(va uint64) (int, bool) {
		for _, s := range f.Sections {
			sv := base + uint64(s.VirtualAddress)
			if va >= sv && va < sv+uint64(s.Size) {
				return int(uint64(s.Offset) + va - sv), true
			}
		}
		return 0, false
	}
	_ = data
	if mode == "list" {
		for _, fn := range funcs {
			file, line, _ := st.PCToLine(fn.Entry)
			fmt.Printf("%x %5d %s %s:%d\n", fn.Entry, fn.End-fn.Entry, fn.Name, file, line)
		}
		return
	}
	// dis PREFIX : disassemble functions whose name starts with PREFIX
	pre := os.Args[3]
	sum := mode == "sum"
	for _, fn := range funcs {
		if !strings.HasPrefix(fn.Name, pre) {
			continue
		}
		fmt.Printf("\n==== %s\n", fn.Name)
		off, _ := va2off(fn.Entry)
		var adrp = map[arm64asm.Reg]uint64{}
		lastLine := -1
		pendingStr := ""
		for pc := fn.Entry; pc < fn.End; pc += 4 {
			o := off + int(pc-fn.Entry)
			w := binary.LittleEndian.Uint32(raw[o:])
			inst, err := arm64asm.Decode(raw[o : o+4])
			file, line, _ := st.PCToLine(pc)
			if line != lastLine {
				if sum && pendingStr != "" {
					fmt.Printf("    str? %q\n", pendingStr)
					pendingStr = ""
				}
				fmt.Printf("  -- %s:%d\n", file[strings.LastIndex(file, "/")+1:], line)
				lastLine = line
			}
			if err != nil {
				fmt.Printf("%x: .word %08x\n", pc, w)
				continue
			}
			s := inst.String()
			note := ""
			switch inst.Op {
			case arm64asm.ADRP:
				if r, ok := inst.Args[0].(arm64asm.Reg); ok {
					if pcr, ok := inst.Args[1].(arm64asm.PCRel); ok {
						adrp[r] = (pc &^ 0xfff) + uint64(int64(pcr))
					}
				}
			case arm64asm.ADD:
				if r, ok := inst.Args[1].(arm64asm.RegSP); ok {
					if v, ok2 := adrp[arm64asm.Reg(r)]; ok2 {
						if imm, ok3 := inst.Args[2].(arm64asm.ImmShift); ok3 {
							var x uint64
							fmt.Sscanf(strings.TrimPrefix(imm.String(), "#"), "0x%x", &x)
							if x == 0 {
								fmt.Sscanf(strings.TrimPrefix(imm.String(), "#"), "%d", &x)
							}
							addr := v + x
							note = fmt.Sprintf("  ; =%x", addr)
							if n, ok := name[addr]; ok {
								note += " " + n
							} else if so, ok := va2off(addr); ok && so+60 < len(raw) {
								b := raw[so : so+200]
								pr := 0
								for _, c := range b {
									if c >= 32 && c < 127 {
										pr++
									} else {
										break
									}
								}
								if pr >= 3 {
									note += fmt.Sprintf(" %q", string(b[:pr]))
								}
							}
						}
					}
				}
			case arm64asm.BL, arm64asm.B:
				if pcr, ok := inst.Args[0].(arm64asm.PCRel); ok {
					t := uint64(int64(pc) + int64(pcr))
					if n, ok := name[t]; ok {
						note = "  ; " + n
					}
				}
			}
			if sum {
				if pendingStr != "" && (inst.Op == arm64asm.MOVZ || inst.Op == arm64asm.MOV || inst.Op == arm64asm.ORR) {
					var n int
					if _, e := fmt.Sscanf(s[strings.LastIndex(s, "#")+1:], "0x%x", &n); e != nil {
						fmt.Sscanf(s[strings.LastIndex(s, "#")+1:], "%d", &n)
					}
					if n > 0 && n < len(pendingStr) {
						fmt.Printf("    str %q\n", pendingStr[:n])
						pendingStr = ""
						continue
					}
				}
				if strings.Contains(note, "\"") {
					q := note[strings.Index(note, "\""):]
					var u string
					fmt.Sscanf(q, "%q", &u)
					pendingStr = u
					continue
				}
				if (inst.Op == arm64asm.BL || inst.Op == arm64asm.B) && note != "" && !strings.Contains(note, "runtime.morestack") {
					if pendingStr != "" {
						fmt.Printf("    str? %q\n", pendingStr)
						pendingStr = ""
					}
					fmt.Printf("    %s\n", strings.TrimPrefix(note, "  ; "))
				}
				if strings.Contains(note, "main.") && inst.Op == arm64asm.ADD {
					fmt.Printf("    ref %s\n", note)
				}
				continue
			}
			fmt.Printf("%x: %s%s\n", pc, s, note)
		}
	}
}
