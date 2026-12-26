// Desktopová appka pre Mac: okno s LyricsGenerator.html + server.py na pozadí (AI načasovanie).
// Stránka beží na app://lyrics (stála adresa → nastavenia a skladba sa pamätajú), /api/* ide do server.py.
const { app, BrowserWindow, Menu, dialog, nativeTheme, net, protocol, session, shell } = require('electron');
const { spawn } = require('node:child_process');
const { createServer } = require('node:net');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = fs.existsSync(path.join(__dirname, 'server.py')) ? __dirname : path.join(__dirname, '..');
const REQ = path.join(ROOT, 'requirements-mac.txt');
if (process.env.LYRICS_USERDATA) app.setPath('userData', process.env.LYRICS_USERDATA); // testy
const DATA = path.join(app.getPath('userData'), 'ai'); // prostredie Pythonu a modely
const VENV = path.join(DATA, 'venv'), PY = path.join(VENV, 'bin', 'python');
const READY = path.join(VENV, '.hotovo'); // obsah = requirements, s ktorými sa nainštalovalo
const PYTHONS = ['/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/Library/Frameworks/Python.framework/Versions/Current/bin/python3', '/usr/bin/python3'];

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

let win = null, server = null, install = { state: 'idle', message: '' };
const children = new Set();

function run(cmd, args, onLine) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: app.getPath('userData') });
    children.add(p);
    let tail = '';
    const take = d => { tail = (tail + d).slice(-2000); if (onLine) String(d).split('\n').forEach(l => l.trim() && onLine(l.trim())); };
    p.stdout.on('data', take); p.stderr.on('data', take);
    p.on('error', e => { children.delete(p); reject(e); });
    p.on('close', c => { children.delete(p); if (c === 0) resolve(tail); else reject(new Error(tail.trim().split('\n').pop() || `kód ${c}`)); });
  });
}

/* ---------- AI: inštalácia a server ---------- */
async function aiReady() {
  try {
    if (fs.readFileSync(READY, 'utf8') !== fs.readFileSync(REQ, 'utf8')) return false;
    await run(PY, ['-c', '']); // po aktualizácii Pythonu môže staré prostredie prestať fungovať
    return true;
  } catch { return false; }
}
async function doInstall() {
  if (install.state === 'running') return;
  install = { state: 'running', message: 'Hľadám Python…' };
  try {
    let py = null;
    for (const p of PYTHONS) {
      if (py || !fs.existsSync(p)) continue;
      try { await run(p, ['-c', 'import sys; sys.exit(sys.version_info < (3, 12))']); py = p; } catch { /* starý */ }
    }
    if (!py) throw new Error('chýba Python 3.12 alebo novší. V Termináli spusti: brew install python');
    stopServer();
    fs.mkdirSync(DATA, { recursive: true });
    install.message = 'Pripravujem prostredie…';
    await run(py, ['-m', 'venv', '--clear', VENV]);
    await run(PY, ['-m', 'pip', 'install', '--disable-pip-version-check', '--progress-bar', 'off', '-r', REQ], l => {
      const m = l.match(/^(Collecting|Downloading|Building|Installing)\s+(?:wheel for |collected packages)?\s*([\w.-]*)/);
      if (m) install.message = m[1] === 'Installing' ? 'Inštalujem balíky…' : `Sťahujem ${m[2].split('-')[0]}…`;
    });
    fs.copyFileSync(REQ, READY);
    install = { state: 'done', message: 'AI je nainštalovaná.' };
  } catch (e) {
    install = { state: 'error', message: e.message };
  }
}
const freePort = () => new Promise((resolve, reject) => {
  const s = createServer(); s.on('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
function stopServer() { if (server) { server.proc.kill(); server = null; } }
function startServer() {
  if (server) return server.ready;
  const s = server = {};
  s.ready = (async () => {
    const port = await freePort();
    s.proc = spawn(PY, [path.join(ROOT, 'server.py')], {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: { ...process.env, PORT: String(port), LYRICS_DATA: DATA, LYRICS_CHILD: '1', PYTHONUNBUFFERED: '1', PYTHONDONTWRITEBYTECODE: '1' },
    });
    s.proc.stderr.on('data', d => process.stderr.write(d));
    s.proc.on('exit', () => { s.dead = true; if (server === s) server = null; });
    for (let i = 0; i < 240 && !s.dead; i++) {
      try { if ((await net.fetch(`http://127.0.0.1:${port}/api/ping`)).ok) return port; } catch { /* ešte štartuje */ }
      await new Promise(r => setTimeout(r, 250));
    }
    throw new Error('server AI sa nespustil');
  })();
  s.ready.catch(() => { if (server === s) stopServer(); });
  return s.ready;
}

/* ---------- app://lyrics ---------- */
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
async function handle(req) {
  const { pathname } = new URL(req.url);
  if (pathname === '/') {
    return new Response(fs.readFileSync(path.join(ROOT, 'LyricsGenerator.html')), { headers: { 'content-type': 'text/html; charset=utf-8' } });
  }
  if (!pathname.startsWith('/api/')) return new Response('', { status: 404 });
  try {
    if (pathname === '/api/install') { if (req.method === 'POST') doInstall(); return json(install); }
    if (pathname === '/api/status' && !(await aiReady())) return json({ ok: true, align: false, canInstall: true, installing: install.state === 'running' });
    const port = await startServer();
    const init = { method: req.method };
    if (req.method === 'POST') init.body = await req.arrayBuffer();
    return await net.fetch(`http://127.0.0.1:${port}${pathname}`, init);
  } catch (e) {
    return json({ ok: false, state: 'error', message: e.message, error: e.message }, 500);
  }
}

/* ---------- okno a menu ---------- */
function freeName(dir, name) {
  const { name: base, ext } = path.parse(name);
  let f = path.join(dir, name);
  for (let i = 2; fs.existsSync(f); i++) f = path.join(dir, `${base} (${i})${ext}`);
  return f;
}
function createWindow() {
  win = new BrowserWindow({
    width: 1500, height: 960, minWidth: 900, minHeight: 640, title: 'Lyrics Generator', backgroundColor: '#060606',
    show: !process.env.LYRICS_HIDDEN,
    webPreferences: { backgroundThrottling: false }, // export beží naplno aj na pozadí
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://lyrics/')) e.preventDefault(); });
  win.on('closed', () => { win = null; });
  win.loadURL('app://lyrics/');
}
function buildMenu() {
  const it = (role, label) => ({ role, label });
  const sep = { type: 'separator' };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: app.name, submenu: [it('about', 'O aplikácii Lyrics Generator'), sep, it('hide', 'Skryť Lyrics Generator'), it('hideOthers', 'Skryť ostatné'), it('unhide', 'Zobraziť všetko'), sep, it('quit', 'Ukončiť Lyrics Generator')] },
    { label: 'Úpravy', submenu: [it('undo', 'Späť'), it('redo', 'Znova'), sep, it('cut', 'Vystrihnúť'), it('copy', 'Kopírovať'), it('paste', 'Vložiť'), it('selectAll', 'Vybrať všetko')] },
    { label: 'Zobraziť', submenu: [it('resetZoom', 'Skutočná veľkosť'), it('zoomIn', 'Zväčšiť'), it('zoomOut', 'Zmenšiť'), sep, it('togglefullscreen', 'Na celú obrazovku')] },
    { label: 'Okno', role: 'window', submenu: [it('minimize', 'Minimalizovať'), it('close', 'Zavrieť okno')] },
    { label: 'Pomocník', role: 'help', submenu: [{ label: 'Otvoriť priečinok s AI modelmi', click: () => { fs.mkdirSync(DATA, { recursive: true }); shell.openPath(DATA); } }] },
  ]));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    nativeTheme.themeSource = 'dark';
    protocol.handle('app', handle);
    session.defaultSession.on('will-download', (e, item) => item.setSavePath(freeName(app.getPath('downloads'), item.getFilename())));
    // Chromium inak odmietne priečinky ako Stiahnuté či Dokumenty; vybral ich sám používateľ
    session.defaultSession.on('file-system-access-restricted', (e, details, cb) => cb('allow'));
    app.setAboutPanelOptions({ applicationName: 'Lyrics Generator', applicationVersion: app.getVersion(), version: '', copyright: `Made by DejvoLD © ${new Date().getFullYear()}` });
    buildMenu();
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => { stopServer(); children.forEach(p => p.kill()); });
}
