//go:build windows

package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	ole "github.com/go-ole/go-ole"
	"github.com/go-ole/go-ole/oleutil"
)

// Word's enumeration values used below
const (
	wdAlertsNone                 = 0
	msoAutomationSecurityForce   = 3 // msoAutomationSecurityForceDisable: no macros run
	wdDoNotSaveChanges           = 0
	wdRevisionsMarkupNone        = 0
	wdRevisionsMarkupAll         = 2
	wdRevisionsViewFinal         = 0
	wdFindStop                   = 0
	wdCollapseEnd                = 0
	wdExportFormatPDF            = 17
	wdExportOptimizeForPrint     = 0
	wdExportOptimizeForOnScreen  = 1
	wdExportAllDocument          = 0
	wdExportFromTo               = 3
	wdExportDocumentContent      = 0
	wdExportDocumentWithMarkup   = 7
	wdExportCreateWordBookmarks  = 2
	maxHeadingsPerStyle          = 20000
	maxNotesOrComments           = 100000
	wordTimeout                  = 20 * time.Minute
	dispEParamNotFound           = 0x80020004
)

func wordInstalled() bool {
	if err := ole.CoInitializeEx(0, ole.COINIT_APARTMENTTHREADED); err != nil && !alreadyInit(err) {
		return false
	}
	defer ole.CoUninitialize()
	_, err := ole.ClassIDFrom("Word.Application")
	return err == nil
}

// alreadyInit: CoInitializeEx answers S_FALSE when COM is already set up on
// this thread, which go-ole reports as an error.
func alreadyInit(err error) bool {
	var oe *ole.OleError
	return errors.As(err, &oe) && oe.Code() == 1
}

// com keeps every COM object it hands out so all of them can be released at
// the end, whichever way the conversion ends.
type com struct {
	objs []*ole.IDispatch
}

func (c *com) object(v *ole.VARIANT, err error) (*ole.IDispatch, error) {
	if err != nil {
		return nil, err
	}
	if v == nil || (v.VT != ole.VT_DISPATCH && v.VT != ole.VT_UNKNOWN) {
		if v != nil {
			ole.VariantClear(v)
		}
		return nil, errors.New("no object")
	}
	var d *ole.IDispatch
	if v.VT == ole.VT_DISPATCH {
		d = v.ToIDispatch()
	} else if u := v.ToIUnknown(); u != nil {
		d, err = u.QueryInterface(ole.IID_IDispatch)
		u.Release()
		if err != nil {
			return nil, err
		}
	}
	if d == nil {
		return nil, errors.New("no object")
	}
	c.objs = append(c.objs, d)
	return d, nil
}

// get reads a property that is an object.
func (c *com) get(obj *ole.IDispatch, name string, args ...interface{}) (*ole.IDispatch, error) {
	return c.object(obj.InvokeWithOptionalArgs(name, ole.DISPATCH_PROPERTYGET, args))
}

// call runs a method that returns an object.
func (c *com) call(obj *ole.IDispatch, name string, args ...interface{}) (*ole.IDispatch, error) {
	return c.object(obj.InvokeWithOptionalArgs(name, ole.DISPATCH_METHOD, args))
}

func (c *com) release() {
	for i := len(c.objs) - 1; i >= 0; i-- {
		if c.objs[i] != nil {
			c.objs[i].Release()
		}
	}
	c.objs = nil
}

func str(obj *ole.IDispatch, name string) string {
	v, err := oleutil.GetProperty(obj, name)
	if err != nil {
		return ""
	}
	defer ole.VariantClear(v)
	s, _ := v.Value().(string)
	return s
}

func num(obj *ole.IDispatch, name string) int {
	v, err := oleutil.GetProperty(obj, name)
	if err != nil {
		return 0
	}
	defer ole.VariantClear(v)
	switch n := v.Value().(type) {
	case int8:
		return int(n)
	case int16:
		return int(n)
	case int32:
		return int(n)
	case int64:
		return int(n)
	case uint8:
		return int(n)
	case uint16:
		return int(n)
	case uint32:
		return int(n)
	case uint64:
		return int(n)
	case int:
		return n
	case float32:
		return int(n)
	case float64:
		return int(n)
	case bool:
		if n {
			return 1
		}
	}
	return 0
}

func boolean(obj *ole.IDispatch, name string) bool {
	v, err := oleutil.GetProperty(obj, name)
	if err != nil {
		return false
	}
	defer ole.VariantClear(v)
	switch b := v.Value().(type) {
	case bool:
		return b
	case int16:
		return b != 0
	case int32:
		return b != 0
	}
	return false
}

// missing is the "argument left out" value for optional COM arguments.
func missing() *ole.VARIANT {
	return &ole.VARIANT{VT: ole.VT_ERROR, Val: dispEParamNotFound}
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o666)
	if err != nil {
		return err
	}
	if _, err := out.ReadFrom(in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}

type outcome struct {
	res *WordResult
	err error
}

// convertWord runs the conversion on a thread of its own (COM objects belong
// to the thread that made them) and gives up after wordTimeout.
func convertWord(path string, opt WordOptions, progress func(string)) (*WordResult, error) {
	if _, err := os.Stat(path); err != nil {
		return nil, friendly(err, path)
	}
	done := make(chan outcome, 1)
	go func() {
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()
		defer func() {
			if r := recover(); r != nil {
				done <- outcome{nil, fmt.Errorf("Word stopped unexpectedly: %v", r)}
			}
		}()
		res, err := convertWordCOM(path, opt, progress)
		done <- outcome{res, err}
	}()
	t := time.NewTimer(wordTimeout)
	defer t.Stop()
	select {
	case o := <-done:
		return o.res, o.err
	case <-t.C:
		return nil, errors.New("Word took too long to make the PDF")
	}
}

func convertWordCOM(path string, opt WordOptions, progress func(string)) (res *WordResult, err error) {
	if err := ole.CoInitializeEx(0, ole.COINIT_APARTMENTTHREADED); err != nil {
		if !alreadyInit(err) {
			return nil, fmt.Errorf("COM could not start: %w", err)
		}
	} else {
		defer ole.CoUninitialize()
	}
	c := &com{}
	defer c.release()

	progress("Starting Word")

	// If Word is already running with this document open and changed, the
	// PDF would be made from the saved file without those changes.
	if unk, e := oleutil.GetActiveObject("Word.Application"); e == nil {
		w, e := unk.QueryInterface(ole.IID_IDispatch)
		if e == nil {
			c.objs = append(c.objs, w)
			if docs, e := c.get(w, "Documents"); e == nil {
				n := num(docs, "Count")
				for i := 1; i <= n; i++ {
					d, e := c.call(docs, "Item", i)
					if e != nil {
						continue
					}
					if strings.EqualFold(filepath.Clean(str(d, "FullName")), filepath.Clean(path)) && !boolean(d, "Saved") {
						unk.Release()
						return nil, errUnsaved
					}
				}
			}
		}
		unk.Release()
	}

	unk, e := oleutil.CreateObject("Word.Application")
	if e != nil {
		return nil, errors.New("Microsoft Word isn’t installed on this computer (Folio uses it to lay out the document)")
	}
	word, e := unk.QueryInterface(ole.IID_IDispatch)
	unk.Release()
	if e != nil {
		return nil, errors.New("Microsoft Word could not be started")
	}
	c.objs = append(c.objs, word)
	docs, e := c.get(word, "Documents")
	if e != nil {
		return nil, errors.New("Microsoft Word could not be started")
	}
	// Word was already in use if it has documents open or is on screen;
	// then it must be left as it was, otherwise Folio closes it again.
	inUse := num(docs, "Count") > 0 || boolean(word, "Visible")
	alerts := num(word, "DisplayAlerts")
	security := num(word, "AutomationSecurity")
	oleutil.PutProperty(word, "DisplayAlerts", wdAlertsNone)
	oleutil.PutProperty(word, "AutomationSecurity", msoAutomationSecurityForce)
	defer func() {
		oleutil.PutProperty(word, "DisplayAlerts", alerts)
		oleutil.PutProperty(word, "AutomationSecurity", security)
		if !inUse {
			oleutil.CallMethod(word, "Quit", wdDoNotSaveChanges)
		}
	}()
	if !inUse {
		oleutil.PutProperty(word, "Visible", false)
	}
	res = newWordResult(str(word, "Version"))

	// Word works on a copy, so the user's file is never touched (bookmarks
	// are added) and a file open in Word can still be converted.
	ext := strings.ToLower(filepath.Ext(path))
	tmp, e := tempPath(ext)
	if e != nil {
		return nil, e
	}
	defer os.Remove(tmp)
	if e := copyFile(path, tmp); e != nil {
		return nil, friendly(e, path)
	}

	progress("Opening the document in Word")
	doc, e := c.call(docs, "Open", tmp,
		false, // ConfirmConversions
		false, // ReadOnly
		false, // AddToRecentFiles
		"",    // PasswordDocument: a wrong password fails instead of asking
		"",    // PasswordTemplate
		false, // Revert
		"",    // WritePasswordDocument
		"",    // WritePasswordTemplate
		missing(), // Format
		missing(), // Encoding
		false,     // Visible
	)
	if e != nil {
		if strings.Contains(strings.ToLower(e.Error()), "password") {
			return nil, errors.New("this document has a password: open it in Word, remove the password (or save a copy without it), and try again")
		}
		return nil, fmt.Errorf("Word could not open the document: %v", e)
	}
	defer oleutil.CallMethod(doc, "Close", wdDoNotSaveChanges)

	// show (or hide) tracked changes and comments in the PDF
	if win, e := c.get(doc, "ActiveWindow"); e == nil {
		if view, e := c.get(win, "View"); e == nil {
			if filter, e := c.get(view, "RevisionsFilter"); e == nil {
				if opt.Markup {
					oleutil.PutProperty(filter, "Markup", wdRevisionsMarkupAll)
				} else {
					oleutil.PutProperty(filter, "Markup", wdRevisionsMarkupNone)
					oleutil.PutProperty(filter, "View", wdRevisionsViewFinal)
				}
			}
		}
	}

	marks, e := c.get(doc, "Bookmarks")
	if e != nil {
		return nil, errors.New("Word could not add bookmarks to the document")
	}
	if opt.WordBookmarks {
		n := num(marks, "Count")
		for i := 1; i <= n; i++ {
			if b, e := c.call(marks, "Item", i); e == nil {
				res.WordBookmarks = append(res.WordBookmarks, str(b, "Name"))
			}
		}
	}
	addMark := func(name string, r *ole.IDispatch) error {
		_, e := c.call(marks, "Add", name, r)
		return e
	}

	if len(opt.Styles) > 0 {
		progress("Finding the headings")
		styles, e := c.get(doc, "Styles")
		count := 0
		for _, choice := range opt.Styles {
			if e != nil {
				break
			}
			level := choice.Level
			if level < 1 {
				level = 1
			} else if level > 9 {
				level = 9
			}
			var style *ole.IDispatch
			var se error
			if choice.Builtin >= 1 && choice.Builtin <= 9 {
				// wdStyleHeading1 is -2, wdStyleHeading9 is -10
				style, se = c.call(styles, "Item", -1-choice.Builtin)
			} else {
				style, se = c.call(styles, "Item", choice.Name)
			}
			if se != nil {
				continue
			}
			styleName := str(style, "NameLocal")
			rng, re := c.call(doc, "Range")
			if re != nil {
				continue
			}
			find, fe := c.get(rng, "Find")
			if fe != nil {
				continue
			}
			oleutil.CallMethod(find, "ClearFormatting")
			oleutil.PutProperty(find, "Text", "")
			oleutil.PutProperty(find, "Forward", true)
			oleutil.PutProperty(find, "Wrap", wdFindStop)
			oleutil.PutProperty(find, "Format", true)
			oleutil.PutProperty(find, "MatchWildcards", false)
			if _, pe := oleutil.PutProperty(find, "Style", style); pe != nil {
				continue
			}
			last := -1
			for i := 0; i < maxHeadingsPerStyle; i++ {
				v, xe := oleutil.CallMethod(find, "Execute")
				if xe != nil {
					break
				}
				found, _ := v.Value().(bool)
				ole.VariantClear(v)
				if !found {
					break
				}
				end := num(rng, "End")
				if end <= last {
					break
				}
				last = end
				text := ""
				if paras, pe := c.get(rng, "Paragraphs"); pe == nil && num(paras, "Count") >= 1 {
					if p, pe := c.call(paras, "Item", 1); pe == nil {
						if pr, pe := c.get(p, "Range"); pe == nil {
							text = cleanText(str(pr, "Text"))
						}
					}
				}
				if text != "" {
					count++
					name := fmt.Sprintf("FolioH%d_%05d", level, count)
					if addMark(name, rng) == nil {
						res.Headings = append(res.Headings, WordHeading{Name: name, Level: level, Text: text, Style: styleName})
					}
				}
				oleutil.CallMethod(rng, "Collapse", wdCollapseEnd)
			}
		}
	}

	if opt.Notes {
		progress("Linking the footnotes and endnotes")
		for _, k := range []struct{ kind, coll, prefix string }{
			{"foot", "Footnotes", "FolioF"},
			{"end", "Endnotes", "FolioE"},
		} {
			notes, e := c.get(doc, k.coll)
			if e != nil {
				continue
			}
			n := num(notes, "Count")
			for i := 1; i <= n && i < maxNotesOrComments; i++ {
				note, e := c.call(notes, "Item", i)
				if e != nil {
					continue
				}
				ref, e := c.get(note, "Reference")
				if e != nil {
					continue
				}
				mark := cleanText(str(ref, "Text"))
				if mark == "" || mark == "\x02" { // automatic number
					mark = fmt.Sprint(num(note, "Index"))
				}
				index := num(note, "Index")
				w := WordNote{Kind: k.kind, Index: index, Mark: mark}
				w.Ref = fmt.Sprintf("%sR_%05d", k.prefix, index)
				if addMark(w.Ref, ref) != nil {
					w.Ref = ""
				}
				if body, e := c.get(note, "Range"); e == nil {
					if chars, e := c.get(body, "Characters"); e == nil && num(chars, "Count") > 0 {
						if first, e := c.call(chars, "Item", 1); e == nil {
							name := fmt.Sprintf("%sN_%05d", k.prefix, index)
							if addMark(name, first) == nil {
								w.Note = name
							}
						}
					}
				}
				res.Notes = append(res.Notes, w)
			}
		}
	}

	if opt.Comments {
		progress("Reading the comments")
		if comments, e := c.get(doc, "Comments"); e == nil {
			n := num(comments, "Count")
			byStart := map[int]int{}
			for i := 1; i <= n && i < maxNotesOrComments; i++ {
				cm, e := c.call(comments, "Item", i)
				if e != nil {
					continue
				}
				body, e := c.get(cm, "Range")
				if e != nil {
					continue
				}
				w := WordComment{
					ID:       i,
					Author:   str(cm, "Author"),
					Initials: str(cm, "Initial"),
					Text:     strings.TrimSpace(strings.ReplaceAll(str(body, "Text"), "\r", "\n")),
				}
				byStart[num(body, "Start")] = i
				if v, e := oleutil.GetProperty(cm, "Date"); e == nil {
					if t, ok := v.Value().(time.Time); ok {
						w.Date = t.Format(time.RFC3339)
					}
					ole.VariantClear(v)
				}
				w.Done = boolean(cm, "Done")
				if anc, e := c.get(cm, "Ancestor"); e == nil {
					if ar, e := c.get(anc, "Range"); e == nil {
						w.Parent = byStart[num(ar, "Start")]
					}
				}
				if scope, e := c.get(cm, "Scope"); e == nil {
					start, end := num(scope, "Start"), num(scope, "End")
					w.Scope = cleanText(str(scope, "Text"))
					if r, e := c.call(doc, "Range", start, start); e == nil {
						name := fmt.Sprintf("FolioCS_%05d", i)
						if addMark(name, r) == nil {
							w.Start = name
						}
					}
					if r, e := c.call(doc, "Range", end, end); e == nil {
						name := fmt.Sprintf("FolioCE_%05d", i)
						if addMark(name, r) == nil {
							w.End = name
						}
					}
				}
				res.Comments = append(res.Comments, w)
			}
		}
	}

	progress("Word is making the PDF")
	pdf, e := tempPath(".pdf")
	if e != nil {
		return nil, e
	}
	rangeKind, from, to := wdExportAllDocument, 1, 1
	if opt.From > 0 && opt.To >= opt.From {
		rangeKind, from, to = wdExportFromTo, opt.From, opt.To
	}
	optimize := wdExportOptimizeForPrint
	if opt.Screen {
		optimize = wdExportOptimizeForOnScreen
	}
	item := wdExportDocumentContent
	if opt.Markup {
		item = wdExportDocumentWithMarkup
	}
	_, e = oleutil.CallMethod(doc, "ExportAsFixedFormat",
		pdf,
		wdExportFormatPDF,
		false, // OpenAfterExport
		optimize,
		rangeKind,
		from,
		to,
		item,
		opt.DocProps, // IncludeDocProps
		true,         // KeepIRM
		wdExportCreateWordBookmarks,
		opt.Tagged, // DocStructureTags
		false,      // BitmapMissingFonts: keep text as text (Folio embeds missing fonts)
		opt.PDFA,   // UseISO19005_1
	)
	if e != nil {
		os.Remove(pdf)
		return nil, fmt.Errorf("Word could not make the PDF: %v", e)
	}
	if st, e := os.Stat(pdf); e != nil || st.Size() == 0 {
		os.Remove(pdf)
		return nil, errors.New("Word did not write the PDF")
	}
	res.PDF = pdf
	return res, nil
}
