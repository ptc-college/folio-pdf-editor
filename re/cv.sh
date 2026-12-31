#!/bin/bash
# cv.sh REGEX-of-files : compact view of all main funcs in those source files
E=/tmp/tmp.jeC20maDoy/base.exe; cd ~/re
for f in $(./funcs $E list main. | grep -E "folio/($1)\.go" | awk '{print $3}' | awk '!s[$0]++'); do ./funcs $E dis "$f" | python3 compact.py; done 2>&1 | awk '!/^====/ || !seen[$0]++' | grep -v '^#\(path\|strings\|binary\|file\|io\|errors\|mutex\|file_posix\|builder\|utf16\):[0-9]* *$'
