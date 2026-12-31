// Folio 1.7.0: notice when the file on disk changed after Folio opened it
// (another program, OneDrive syncing, another Folio window), before Save
// replaces it. The host's FileStamp gives size and modification time.
(() => {
  const stamps = new Map(); // lower-case path -> stamp when Folio last read or wrote it
  const key = (p) => String(p).toLowerCase();
  const stampOf = async (host, path) => {
    try {
      if (window.__folioStamp) return await window.__folioStamp(path); // browser tests
      if (host?.app?.FileStamp) return await host.app.FileStamp(path);
    } catch {}
    return null;
  };
  // called by the host adapter after it reads or writes a file
  window.__folioStampRead = async (path, host) => {
    window.__folioStampHost = host;
    const s = await stampOf(host, path);
    if (s) stamps.set(key(path), s);
  };
  // true if the file was changed on disk since Folio read or wrote it
  window.__folioDiskChanged = async (path) => {
    const known = stamps.get(key(path));
    if (!known) return false;
    const now = await stampOf(window.__folioStampHost, path);
    return !!now && now !== known;
  };
})();
