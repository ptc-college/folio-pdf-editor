Attribute VB_Name = "Folio"
' Folio: "Create PDF with Folio" on Word's Home tab.
' The button saves the document if needed, then hands it to Folio, which opens its
' Create PDF from Word window for it (bookmarks from headings, fonts embedded, PDF settings).
Option Explicit

' Called by the ribbon button (customUI14.xml, onAction="FolioCreatePdf")
Public Sub FolioCreatePdf(control As Object)
    FolioCreatePdfNow
End Sub

' Can also be run from View > Macros, or put on the Quick Access Toolbar
Public Sub FolioCreatePdfNow()
    Dim d As Document
    Dim exe As String
    Dim sh As Object
    ' WScript.Shell and FileSystemObject take any characters (Greek, Hebrew...) in names;
    ' VBA's own Shell, Dir and Environ only take the computer's 8-bit code page.
    Set sh = CreateObject("WScript.Shell")
    If Documents.Count = 0 Then
        MsgBox "Open the document you want to make into a PDF first.", vbInformation, "Create PDF with Folio"
        Exit Sub
    End If
    Set d = ActiveDocument
    exe = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Programs\Folio\Folio.exe"
    If Not CreateObject("Scripting.FileSystemObject").FileExists(exe) Then
        MsgBox "Folio isn't installed for this Windows account (it wasn't found at " & exe & ").", vbExclamation, "Create PDF with Folio"
        Exit Sub
    End If
    If d.Path = "" Then
        MsgBox "Folio makes the PDF from the saved document. Choose where to save it first.", vbInformation, "Create PDF with Folio"
        If Dialogs(wdDialogFileSaveAs).Show <> -1 Then Exit Sub
    ElseIf Not d.Saved Then
        d.Save
    End If
    If d.Path = "" Then Exit Sub
    If LCase$(Left$(d.FullName, 4)) = "http" Then
        MsgBox "This document is saved only online (in OneDrive or SharePoint), so Folio can't open it. " & _
               "Save a copy to a folder on this computer (File > Save a Copy), then try again.", vbExclamation, "Create PDF with Folio"
        Exit Sub
    End If
    sh.Run """" & exe & """ """ & d.FullName & """", 1, False
End Sub
