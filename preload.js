'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const handler = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('labide', {
  init: () => ipcRenderer.invoke('app:init'),
  saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
  openWorkspace: () => ipcRenderer.invoke('workspace:open'),
  tree: () => ipcRenderer.invoke('workspace:tree'),
  readFile: (filePath) => ipcRenderer.invoke('file:read', filePath),
  writeFile: (filePath, content) => ipcRenderer.invoke('file:write', { path: filePath, content }),
  createFile: (filePath, content) => ipcRenderer.invoke('file:create', { path: filePath, content }),
  rename: (from, to) => ipcRenderer.invoke('file:rename', { from, to }),
  remove: (filePath) => ipcRenderer.invoke('file:delete', filePath),
  reveal: (filePath) => ipcRenderer.invoke('file:reveal', filePath),
  pickFile: () => ipcRenderer.invoke('dialog:openFile'),
  pickTool: () => ipcRenderer.invoke('dialog:openTool'),
  build: (opts) => ipcRenderer.invoke('build:start', opts),
  stop: (runId) => ipcRenderer.invoke('proc:stop', runId),
  input: (runId, data, eof) => ipcRenderer.invoke('proc:input', { id: runId, data, eof }),
  readTests: (file) => ipcRenderer.invoke('tests:read', file),
  runTests: (opts) => ipcRenderer.invoke('tests:run', opts),
  checkTools: () => ipcRenderer.invoke('tools:check'),
  installTools: () => ipcRenderer.invoke('tools:install'),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  exportSave: (payload) => ipcRenderer.invoke('export:save', payload),
  version: () => ipcRenderer.invoke('app:version'),
  onProc: (cb) => subscribe('proc:event', cb),
  onInstall: (cb) => subscribe('install:progress', cb)
});
