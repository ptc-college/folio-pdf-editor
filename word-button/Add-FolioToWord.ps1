# Adds a "Create PDF with Folio" button to Word's Home tab, for this Windows account.
#
# How: Word itself builds a small add-in template (Folio.dotm) holding the button's macro
# (FolioWord.bas), the button is added to it (customUI14.xml), and the template goes into Word's
# Startup folder, which Word loads every time it starts. Nothing else in Word changes.
#
# To let Word put the macro into the template, "Trust access to the VBA project object model" is
# switched on for a few seconds and then put back exactly as it was.
#
# Run it with "Add Folio button to Word.cmd" (double-click). To take the button away again, run
# "Remove Folio button from Word.cmd".

param([switch]$Remove)

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

function Say($text) { Write-Host $text }

# Adds the ribbon (customUI14.xml) to a saved .dotm: the file itself plus its relationship.
function Add-Ribbon([string]$dotm, [string]$xmlPath) {
    $zip = [System.IO.Compression.ZipFile]::Open($dotm, [System.IO.Compression.ZipArchiveMode]::Update)
    try {
        $old = $zip.GetEntry('customUI/customUI14.xml')
        if ($old) { $old.Delete() }
        $e = $zip.CreateEntry('customUI/customUI14.xml')
        $w = New-Object System.IO.StreamWriter($e.Open(), (New-Object System.Text.UTF8Encoding($false)))
        $w.Write([System.IO.File]::ReadAllText($xmlPath))
        $w.Close()

        $relsEntry = $zip.GetEntry('_rels/.rels')
        $r = New-Object System.IO.StreamReader($relsEntry.Open())
        $rels = $r.ReadToEnd()
        $r.Close()
        $type = 'http://schemas.microsoft.com/office/2007/relationships/ui/extensibility'
        if ($rels -notmatch [regex]::Escape($type)) {
            $rels = $rels.Replace('</Relationships>', '<Relationship Id="folioRibbon" Type="' + $type + '" Target="customUI/customUI14.xml"/></Relationships>')
            $relsEntry.Delete()
            $e2 = $zip.CreateEntry('_rels/.rels')
            $w2 = New-Object System.IO.StreamWriter($e2.Open(), (New-Object System.Text.UTF8Encoding($false)))
            $w2.Write($rels)
            $w2.Close()
        }
    } finally {
        $zip.Dispose()
    }
}

function Get-StartupFolder {
    $default = Join-Path $env:APPDATA 'Microsoft\Word\STARTUP'
    return $default
}

if ($env:FOLIO_TEST_RIBBON) {
    # used by the tests on a computer without Word: only the ribbon step
    Add-Ribbon $env:FOLIO_TEST_RIBBON (Join-Path $here 'customUI14.xml')
    exit 0
}

if (Get-Process WINWORD -ErrorAction SilentlyContinue) {
    Say 'Word is open. Save your work, close Word completely, then run this again.'
    exit 1
}

if ($Remove) {
    $f = Join-Path (Get-StartupFolder) 'Folio.dotm'
    if (Test-Path $f) {
        Remove-Item $f -Force
        Say 'The Folio button has been taken off. Restart Word to see the change.'
    } else {
        Say 'The Folio button was not installed.'
    }
    exit 0
}

$folio = Join-Path $env:LOCALAPPDATA 'Programs\Folio\Folio.exe'
if (-not (Test-Path $folio)) {
    Say "Folio isn't installed for this Windows account ($folio). Install Folio first."
    exit 1
}

Say 'Starting Word in the background to build the add-in...'
$word = $null
$doc = $null
$saved = @()
$tmp = Join-Path $env:TEMP ('Folio-' + [guid]::NewGuid().ToString('N') + '.dotm')
try {
    # allow Word to accept the macro for a moment (put back in "finally" below); Word reads this
    # setting when it starts, so it is set first, for each Word version on this account
    $vers = @(Get-ChildItem 'HKCU:\Software\Microsoft\Office' -ErrorAction SilentlyContinue |
        Where-Object { $_.PSChildName -match '^\d+\.\d+$' -and (Test-Path (Join-Path $_.PSPath 'Word')) } |
        ForEach-Object { $_.PSChildName })
    if ($vers.Count -eq 0) { $vers = @('16.0') }
    foreach ($v in $vers) {
        $key = "HKCU:\Software\Microsoft\Office\$v\Word\Security"
        if (-not (Test-Path $key)) { New-Item -Path $key -Force | Out-Null }
        $old = (Get-ItemProperty -Path $key -Name AccessVBOM -ErrorAction SilentlyContinue).AccessVBOM
        $saved += ,@($key, $old)
        Set-ItemProperty -Path $key -Name AccessVBOM -Value 1 -Type DWord
    }

    $word = New-Object -ComObject Word.Application
    $word.Visible = $false
    $word.DisplayAlerts = 0
    $startup = $word.StartupPath
    if (-not $startup) { $startup = Get-StartupFolder }

    $doc = $word.Documents.Add()
    try {
        [void]$doc.VBProject.VBComponents.Import((Join-Path $here 'FolioWord.bas'))
    } catch {
        throw "Word didn't allow the macro to be added. If your computer is managed by an organisation, its settings may block this. ($($_.Exception.Message))"
    }
    $doc.SaveAs2([string]$tmp, [int]15)   # 15 = Word macro-enabled template (.dotm)
    $doc.Close([int]0)
    $doc = $null
} finally {
    if ($doc) { try { $doc.Close([int]0) } catch {} }
    if ($word) { try { $word.Quit() } catch {}; [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($word) }
    foreach ($p in $saved) {
        if ($null -eq $p[1]) { Remove-ItemProperty -Path $p[0] -Name AccessVBOM -ErrorAction SilentlyContinue }
        else { Set-ItemProperty -Path $p[0] -Name AccessVBOM -Value $p[1] -Type DWord }
    }
}

Add-Ribbon $tmp (Join-Path $here 'customUI14.xml')
if (-not (Test-Path $startup)) { New-Item -ItemType Directory -Path $startup -Force | Out-Null }
$dest = Join-Path $startup 'Folio.dotm'
Copy-Item $tmp $dest -Force
Remove-Item $tmp -Force
Say ''
Say "Done. The Folio add-in is in $dest."
Say 'Close Word completely and open it again: the Home tab now ends with a Folio group holding "Create PDF with Folio" (keys: Alt, H, F, P).'
Say 'To take it away again, run "Remove Folio button from Word.cmd".'
exit 0
