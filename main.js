'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, protocol } = require('electron');
const fs = require('fs');
const path = require('path');
const settingsStore = require('./src/settings');
const toolchains = require('./src/toolchains');
const runner = require('./src/runner');
const tests = require('./src/tests');

const ROOT = __dirname;
const IS_DEV = process.argv.includes('--dev');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true }
  }
]);

let win = null;
let settings = null;
let detection = null;
let lastTree = null;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8'
};

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function registerProtocol() {
  protocol.handle('app', (request) => {
    try {
      const url = new URL(request.url);
      let rel = decodeURIComponent(url.pathname || '/');
      if (rel === '/' || rel === '') rel = '/renderer/index.html';
      const full = path.normalize(path.join(ROOT, rel));
      if (!full.startsWith(ROOT + path.sep)) {
        return new Response('Forbidden', { status: 403 });
      }
      if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
        return new Response('Not found', { status: 404 });
      }
      const ext = path.extname(full).toLowerCase();
      return new Response(fs.readFileSync(full), {
        status: 200,
        headers: { 'content-type': MIME[ext] || 'application/octet-stream' }
      });
    } catch (err) {
      return new Response(`Protocol error: ${err.message}`, { status: 500 });
    }
  });
}

function persistDetectedTools() {
  const patch = {};
  for (const [key, value] of Object.entries(detection.tools)) {
    if (key === 'vsPath') continue;
    if (value && value.ok && value.path) patch[key] = value.path;
  }
  const merged = { ...settings.tools };
  for (const [key, value] of Object.entries(patch)) {
    if (!merged[key] || !toolchains.isFile(merged[key])) merged[key] = value;
  }
  settings = settingsStore.save({ tools: merged });
}

function refreshDetection() {
  detection = toolchains.detectAll(settings);
  persistDetectedTools();
  return detection;
}

function buildTree(root, depth = 0) {
  const SKIP = new Set(['node_modules', '.git', '.build', 'tools', '__pycache__', '.idea', '.vscode', '$RECYCLE.BIN']);
  const limit = 4000;
  let count = 0;
  const walk = (dir, level) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return [];
    }
    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name, 'ru');
    });
    const items = [];
    for (const entry of entries) {
      if (count >= limit) break;
      if (entry.name.startsWith('.') || SKIP.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const children = level < 6 ? walk(full, level + 1) : [];
        items.push({ name: entry.name, path: full, type: 'dir', children });
        count += 1;
      } else if (entry.isFile()) {
        items.push({ name: entry.name, path: full, type: 'file', size: 0 });
        count += 1;
      }
    }
    return items;
  };
  return { name: path.basename(root), path: root, type: 'dir', children: walk(root, depth) };
}

function registerIpc() {
  ipcMain.handle('app:init', async () => {
    settings = settingsStore.load();
    const fallbackWorkspace = settingsStore.defaults().workspace;
    if (!settings.workspace || !fs.existsSync(settings.workspace)) {
      try {
        fs.mkdirSync(fallbackWorkspace, { recursive: true });
      } catch {
        /* ignore */
      }
      settings = settingsStore.save({ workspace: fallbackWorkspace });
    }
    detection = toolchains.detectAll(settings);
    persistDetectedTools();
    lastTree = buildTree(settings.workspace);
    return {
      settings,
      detection,
      tree: lastTree,
      testsPath: null,
      appVersion: app.getVersion(),
      toolsDir: toolchains.TOOLS_DIR,
      isDev: IS_DEV
    };
  });

  ipcMain.handle('settings:save', async (_e, patch) => {
    settings = settingsStore.save(patch);
    detection = toolchains.detectAll(settings);
    persistDetectedTools();
    return { settings, detection };
  });

  ipcMain.handle('tools:check', async () => {
    detection = refreshDetection();
    return detection;
  });

  ipcMain.handle('tools:install', async () => {
    const results = await toolchains.installMissing((progress) => send('install:progress', progress));
    settings = settingsStore.load();
    detection = refreshDetection();
    return { results, detection };
  });

  ipcMain.handle('workspace:open', async () => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Открыть папку проекта',
      properties: ['openDirectory']
    });
    if (res.canceled || !res.filePaths[0]) return null;
    settings = settingsStore.save({ workspace: res.filePaths[0] });
    lastTree = buildTree(settings.workspace);
    return { settings, tree: lastTree };
  });

  ipcMain.handle('workspace:tree', async () => {
    lastTree = buildTree(settings.workspace);
    return lastTree;
  });

  ipcMain.handle('file:read', async (_e, filePath) => {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) throw new Error('Это не файл');
    if (stat.size > 8 * 1024 * 1024) throw new Error('Файл больше 8 МБ');
    const buf = fs.readFileSync(filePath);
    if (buf.includes(0)) throw new Error('Похоже, это двоичный файл');
    return {
      path: filePath,
      content: buf.toString('utf8').replace(/^\uFEFF/, ''),
      mtime: stat.mtimeMs,
      size: stat.size
    };
  });

  ipcMain.handle('file:write', async (_e, { path: filePath, content }) => {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const clean = String(content ?? '').replace(/^\uFEFF/, '');
    fs.writeFileSync(filePath, clean, 'utf8');
    return { path: filePath, size: Buffer.byteLength(clean, 'utf8') };
  });

  ipcMain.handle('file:create', async (_e, { path: filePath, content }) => {
    if (fs.existsSync(filePath)) throw new Error('Файл уже существует');
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, String(content ?? '').replace(/^\uFEFF/, ''), 'utf8');
    return { path: filePath };
  });

  ipcMain.handle('file:rename', async (_e, { from, to }) => {
    if (fs.existsSync(to)) throw new Error('Новое имя уже занято');
    fs.renameSync(from, to);
    return { from, to };
  });

  ipcMain.handle('file:delete', async (_e, filePath) => {
    await shell.trashItem(filePath);
    return true;
  });

  ipcMain.handle('file:reveal', async (_e, filePath) => {
    shell.showItemInFolder(filePath);
    return true;
  });

  ipcMain.handle('dialog:openFile', async () => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Открыть файл',
      properties: ['openFile'],
      filters: [
        { name: 'Исходный код', extensions: ['cpp', 'cc', 'cxx', 'c', 'h', 'hpp', 'java', 'cs', 'asm', 'inc', 'json', 'txt'] },
        { name: 'Все файлы', extensions: ['*'] }
      ]
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const filePath = res.filePaths[0];
    const buf = fs.readFileSync(filePath);
    return { path: filePath, content: buf.toString('utf8').replace(/^\uFEFF/, '') };
  });

  ipcMain.handle('dialog:openTool', async () => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Укажите исполняемый файл',
      properties: ['openFile'],
      filters: [{ name: 'Программы', extensions: ['exe', 'bat', 'cmd'] }]
    });
    if (res.canceled || !res.filePaths[0]) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('build:start', async (_e, opts) => {
    if (!opts || !opts.file) throw new Error('Не выбран файл');
    return runner.buildAndRun(opts, settings, detection, (payload) => send('proc:event', payload));
  });

  ipcMain.handle('proc:input', async (_e, { id, data, eof }) => runner.sendInput(id, data, eof));
  ipcMain.handle('proc:stop', async (_e, id) => runner.stop(id));

  ipcMain.handle('tests:read', async (_e, file) => tests.readTests(file));
  ipcMain.handle('tests:run', async (_e, opts) => {
    detection = toolchains.detectAll(settings);
    return tests.runTests(opts, settings, detection);
  });

  ipcMain.handle('export:save', async (_e, payload = {}) => {
    const format = payload.format === 'png' ? 'png' : 'svg';
    const filters =
      format === 'png'
        ? [{ name: 'PNG-изображение', extensions: ['png'] }]
        : [{ name: 'SVG-изображение', extensions: ['svg'] }];
    let dir = payload.dir && fs.existsSync(payload.dir) ? payload.dir : (settings && settings.workspace) || ROOT;
    const safeName = String(payload.defaultName || `diagram.${format}`).replace(/[\\/:*?"<>|]/g, '_');
    const res = await dialog.showSaveDialog(win, {
      title: format === 'png' ? 'Сохранить блок-схему (PNG)' : 'Сохранить блок-схему (SVG)',
      defaultPath: path.join(dir, safeName),
      filters
    });
    if (res.canceled || !res.filePath) return null;
    try {
      fs.writeFileSync(res.filePath, Buffer.from(String(payload.data || ''), 'base64'));
    } catch (err) {
      throw new Error(`Не удалось записать файл: ${err.message}`);
    }
    return res.filePath;
  });

  ipcMain.handle('shell:openExternal', async (_e, url) => {    if (!/^https?:\/\//i.test(url)) return false;
    await shell.openExternal(url);
    return true;
  });

  ipcMain.handle('app:version', async () => app.getVersion());
}

function createWindow() {
  win = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#0b0f16',
    show: false,
    title: 'LabIDE',
    icon: path.join(ROOT, 'renderer', 'assets', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  });

  win.setMenuBarVisibility(false);
  win.loadURL('app://bundle/renderer/index.html');

  win.once('ready-to-show', () => win.show());
  win.on('closed', () => {
    win = null;
  });
  win.webContents.on('did-fail-load', (_event, code, description) => {
    console.error('Не удалось загрузить интерфейс:', code, description);
  });

  win.webContents.on('console-message', (event) => {
    if (event && (event.level === 'error' || event.level === 'warning')) {
      console.log(`[renderer:${event.level}] ${event.message} (${event.sourceId}:${event.lineNumber})`);
    }
  });

  if (IS_DEV) win.webContents.openDevTools({ mode: 'detach' });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    toolchains.setToolsDir(app.isPackaged ? path.join(app.getPath('userData'), 'tools') : path.join(ROOT, 'tools'));
    registerProtocol();
    registerIpc();
    try {
      const fallbackTitle = `LabIDE ${app.getVersion()}`;
      app.setName('LabIDE');
      app.setAppUserModelId('ru.labide.app');
      if (!IS_DEV) app.setAboutPanelOptions({ applicationName: 'LabIDE', applicationVersion: fallbackTitle });
    } catch {
      /* ignore */
    }
    createWindow();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });

  app.on('window-all-closed', () => {
    runner.stopAll();
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => runner.stopAll());
}
