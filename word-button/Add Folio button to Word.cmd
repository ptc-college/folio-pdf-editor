@echo off
rem Adds "Create PDF with Folio" to Word's Home tab. Close Word first.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Add-FolioToWord.ps1"
echo.
pause
