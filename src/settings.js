'use strict';

const fs = require('fs');
const path = require('path');
const { app } = require('electron');

let cached = null;

function defaults() {
  const workspace =
    app && app.isPackaged
      ? path.join(app.getPath('documents'), 'LabIDE Workspace')
      : path.join(__dirname, '..', 'workspace');
  return {
    workspace,
    tools: {
      gpp: '',
      clang: '',
      cl: '',
      vcvars64: '',
      vcvars32: '',
      javac: '',
      java: '',
      csc: '',
      uasm: '',
      golink: '',
      ml: '',
      ml64: '',
      link: '',
      dosbox: ''
    },
    masmEngine: 'uasm',
    masmLibs: 'kernel32.dll',
    extraFlags: { cpp: '', java: '', csharp: '', masm: '' },
    runArgs: '',
    defaultAsmMode: 'masm64',
    autoSave: true,
    fontSize: 14,
    design: {
      bg: '#080c12',
      bgSoft: '#0d131c',
      panel: '#111926',
      panel2: '#0b1119',
      panel3: '#16202f',
      border: '#1e2a3b',
      borderSoft: '#172231',
      text: '#dbe5f2',
      textDim: '#9aabc2',
      muted: '#6f8098',
      accent: '#4fd1c5',
      accent2: '#7c9cff',
      onAccent: '#06232a'
    },
    lastFile: '',
    recent: []
  };
}

function settingsPath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function merge(base, patch) {
  if (patch === null || patch === undefined) return base;
  if (Array.isArray(base) || typeof base !== 'object') return patch;
  if (typeof patch !== 'object' || Array.isArray(patch)) return patch;
  const out = { ...base };
  for (const key of Object.keys(patch)) {
    out[key] = merge(base[key], patch[key]);
  }
  return out;
}

function load() {
  if (cached) return cached;
  const def = defaults();
  try {
    const raw = fs.readFileSync(settingsPath(), 'utf8').replace(/^\uFEFF/, '');
    const data = JSON.parse(raw);
    cached = merge(def, data);
  } catch {
    cached = def;
  }
  // Workspace must exist after a reinstall / cleanup.
  try {
    if (!fs.existsSync(cached.workspace)) cached.workspace = def.workspace;
  } catch {
    cached.workspace = def.workspace;
  }
  return cached;
}

function save(patch) {
  const current = load();
  const next = merge(current, patch || {});
  cached = next;
  const file = settingsPath();
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(next, null, 2), 'utf8');
  } catch (err) {
    console.error('Не удалось сохранить настройки:', err);
  }
  return next;
}

module.exports = { load, save, defaults, settingsPath };
