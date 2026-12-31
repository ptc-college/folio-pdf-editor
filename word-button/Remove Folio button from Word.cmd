@echo off
rem Takes the "Create PDF with Folio" button off Word's Home tab.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Add-FolioToWord.ps1" -Remove
echo.
pause
