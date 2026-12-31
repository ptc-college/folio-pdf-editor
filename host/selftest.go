//go:build selftest

// A self-test build drives the real frontend through the real host bindings:
// go build -tags desktop,production,selftest …; run with FOLIO_SELFTEST_DIR set
// to a folder holding basic.pdf and form.pdf. Results land in that folder.
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

func init() { selfTest = runSelfTest }

const phase1JS = `(async () => {
  const DIR = __DIR__;
  const R = { steps: [] };
  const ok = (name, cond, extra) => R.steps.push({ name, ok: !!cond, extra: extra === undefined ? undefined : String(extra) });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); } return null; };
  try {
    const F = await until(() => window.__folioApp);
    const H = F.host();
    ok('frontend uses the native host', H.kind === 'windows');
    ok('user name', typeof (await H.userName()) === 'string');
    const before = await H.loadSettings();
    await H.saveSettings({ ...before, author: 'Self Test' });
    ok('settings round trip', (await H.loadSettings()).author === 'Self Test');
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
    const meta = { id: 'selftest', kind: 'signature', label: 'Test', width: 1, height: 1, created: new Date().toISOString() };
    await H.saveSignature(meta, png);
    ok('signature listed', (await H.listSignatures()).some((m) => m.id === 'selftest'));
    const back = await H.readSignature('selftest');
    ok('signature bytes round trip', back.length === png.length && back.every((b, i) => b === png[i]));
    await H.deleteSignature('selftest');
    ok('signature deleted', !(await H.listSignatures()).some((m) => m.id === 'selftest'));
    ok('launch files consumed once', Array.isArray(await H.launchFiles()));

    await F.commands.openPaths([DIR + '/basic.pdf']);
    const s = await until(() => F.active());
    ok('document opened through the file handler', s && s.state.pages.length === 3, s && s.name);
    ok('page rendered', !!(await until(() => document.querySelector('[data-testid="page-0"] canvas, [data-testid="page-0"] img'))));
    const warn = await s.writeTo(DIR + '/out/copy.pdf');
    ok('saved a copy through chunked writes', await H.fileExists(DIR + '/out/copy.pdf'), warn.join('; '));
    const copy = await H.readFile(DIR + '/out/copy.pdf');
    ok('copy is a PDF', copy.length > 1000 && String.fromCharCode(...copy.subarray(0, 5)) === '%PDF-', copy.length);
    const big = new Uint8Array(9 * 1024 * 1024 + 123);
    for (let i = 0; i < big.length; i++) big[i] = (i * 31 + (i >> 9)) & 255;
    await H.writeFile(DIR + '/out/big.bin', big);
    const big2 = await H.readFile(DIR + '/out/big.bin');
    let same = big2.length === big.length;
    for (let i = 0; same && i < big.length; i += 4093) same = big2[i] === big[i];
    ok('9 MB write and read back', same && big2[big.length - 1] === big[big.length - 1], big2.length);
    await H.writeFile(DIR + '/out/big.bin', big.subarray(0, 10));
    ok('re-read after overwrite is fresh', (await H.readFile(DIR + '/out/big.bin')).length === 10);
    try {
      await H.readFile(DIR + '/missing.pdf');
      ok('missing file reports an error', false);
    } catch (e) {
      ok('missing file reports an error', /can.t be found/i.test(String(e)), e);
    }
    try {
      await H.writeFile('/nonexistent-folder-xyz/a.pdf', new Uint8Array(3));
      ok('write to a missing folder reports an error', false);
    } catch (e) {
      ok('write to a missing folder reports an error', /does not exist/i.test(String(e)), e);
    }
  } catch (e) {
    R.error = String((e && e.stack) || e);
  }
  window.runtime.EventsEmit('selftest:result', JSON.stringify(R));
})();`

const phase2JS = `(async () => {
  const F = window.__folioApp;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 100 && F.sessions.get().length < 2; i++) await sleep(100);
  const s = F.active();
  // an edit makes the document dirty, so closing must ask first
  s.store.commit({ ...s.state, pages: [...s.state.pages] }, 'Self-test edit');
  window.runtime.EventsEmit('selftest:phase2', JSON.stringify({ sessions: F.sessions.get().map((x) => x.name), active: s.name, dirty: s.dirty }));
})();`

const phase3JS = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let dlg = null;
  for (let i = 0; i < 50 && !dlg; i++) { dlg = document.querySelector('[role="dialog"], [role="alertdialog"]'); if (!dlg) await sleep(100); }
  const text = dlg ? dlg.textContent : '';
  const btn = dlg && [...dlg.querySelectorAll('button')].find((b) => /don.t save/i.test(b.textContent));
  window.runtime.EventsEmit('selftest:phase3', JSON.stringify({ dialog: text.slice(0, 200), hasDontSave: !!btn }));
  await sleep(300);
  if (btn) btn.click();
})();`

func runSelfTest(a *App) {
	dir := os.Getenv("FOLIO_SELFTEST_DIR")
	if dir == "" {
		return
	}
	os.MkdirAll(filepath.Join(dir, "out"), 0o755)
	write := func(name string, v string) {
		os.WriteFile(filepath.Join(dir, name), []byte(v), 0o644)
	}
	done := make(chan struct{}, 3)
	runtime.EventsOn(a.ctx, "selftest:result", func(d ...interface{}) {
		write("phase1.json", fmt.Sprint(d...))
		done <- struct{}{}
	})
	runtime.EventsOn(a.ctx, "selftest:phase2", func(d ...interface{}) {
		write("phase2.json", fmt.Sprint(d...))
		done <- struct{}{}
	})
	runtime.EventsOn(a.ctx, "selftest:phase3", func(d ...interface{}) {
		write("phase3.json", fmt.Sprint(d...))
		done <- struct{}{}
	})
	q, _ := json.Marshal(dir)
	time.Sleep(1500 * time.Millisecond)
	runtime.WindowExecJS(a.ctx, strings.Replace(phase1JS, "__DIR__", string(q), 1))
	select {
	case <-done:
	case <-time.After(90 * time.Second):
		write("phase1.json", `{"error":"timeout"}`)
	}
	time.Sleep(500 * time.Millisecond)
	shot("1-opened")

	// a second launch hands its file to this window
	a.secondInstance(options.SecondInstanceData{Args: []string{"form.pdf"}, WorkingDirectory: dir})
	time.Sleep(1500 * time.Millisecond)
	runtime.WindowExecJS(a.ctx, phase2JS)
	select {
	case <-done:
	case <-time.After(30 * time.Second):
		write("phase2.json", `{"error":"timeout"}`)
	}
	shot("2-second-file")

	// the close button asks the frontend, which offers to save
	prevented := a.beforeClose(a.ctx)
	write("close-prevented.txt", fmt.Sprint(prevented))
	time.Sleep(800 * time.Millisecond)
	shot("3-close-prompt")
	runtime.WindowExecJS(a.ctx, phase3JS)
	select {
	case <-done:
	case <-time.After(20 * time.Second):
		write("phase3.json", `{"error":"timeout"}`)
	}
	// "Don't save" calls Quit; if the app is still running after this, the test fails
	time.Sleep(10 * time.Second)
	write("still-running.txt", "true")
}

func shot(name string) {
	dir := os.Getenv("FOLIO_SELFTEST_DIR")
	_ = exec.Command("import", "-window", "root", filepath.Join(dir, "shot-"+name+".png")).Run()
}
