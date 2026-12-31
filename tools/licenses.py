"""Builds the licenses folder shipped with Folio: the web side's licence
texts (unchanged since 1.5.0, kept in licenses/web) plus the Go modules
actually compiled into Folio.exe (read from the exe with `go version -m`).
usage: python3 tools/licenses.py Folio.exe OUTDIR"""
import pathlib, re, shutil, subprocess, sys

root = pathlib.Path(__file__).resolve().parent.parent
exe, out = sys.argv[1], pathlib.Path(sys.argv[2])
if out.exists():
    shutil.rmtree(out)
shutil.copytree(root / 'licenses' / 'web', out)
info = subprocess.run(['go', 'version', '-m', exe], capture_output=True, text=True, check=True).stdout
gover = info.split('\n')[0].split(': ')[1].strip()
modcache = pathlib.Path(subprocess.run(['go', 'env', 'GOMODCACHE'], capture_output=True, text=True, check=True).stdout.strip())
goroot = pathlib.Path(subprocess.run(['go', 'env', 'GOROOT'], capture_output=True, text=True, check=True).stdout.strip())
notes = (out / 'THIRD-PARTY-NOTICES.txt').read_text().rstrip() + '\n\n'
shutil.copyfile(goroot / 'LICENSE', out / 'go.txt')
notes += f'Go standard library and runtime ({gover})\n    licence: BSD-3-Clause\n    file: go.txt\n\n'
def esc(p):  # module cache escapes capitals as !lower
    return re.sub(r'[A-Z]', lambda m: '!' + m.group(0).lower(), p)
for line in info.splitlines():
    f = line.split('\t')
    if len(f) < 4 or f[1] != 'dep':
        continue
    mod, ver = f[2], f[3]
    d = modcache / f'{esc(mod)}@{ver}'
    lic = next((d / n for n in ('LICENSE', 'LICENSE.txt', 'LICENSE.md', 'COPYING', 'license') if (d / n).is_file()), None)
    if lic is None:
        sys.exit(f'no licence file for {mod}@{ver}')
    name = 'go_' + mod.replace('/', '_') + '.txt'
    shutil.copyfile(lic, out / name)
    first = lic.read_text(errors='replace')
    kind = 'MIT' if 'Permission is hereby granted' in first else 'Apache-2.0' if 'Apache License' in first else 'BSD-3-Clause' if 'Redistribution and use' in first and 'Neither the name' in first else 'BSD-2-Clause' if 'Redistribution and use' in first else 'see file'
    notes += f'{mod} {ver} (Go module)\n    licence: {kind}\n    file: {name}\n\n'
(out / 'THIRD-PARTY-NOTICES.txt').write_text(notes)
print(len(list(out.iterdir())), 'files in', out)
