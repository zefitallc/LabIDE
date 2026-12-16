'use strict';

import { generateFlowchart } from './flowchart.js';
import { DiagramEditor, DIAGRAM_COLORS } from './diagram-editor.js';

const api = window.labide;
const $ = (id) => document.getElementById(id);

const state = {
  settings: null,
  detection: null,
  tree: null,
  tabs: new Map(),
  order: [],
  active: null,
  mode: 'cpp',
  editor: null,
  monaco: null,
  runId: null,
  buildRunning: false,
  programRunning: false,
  compileText: '',
  compileBase: '',
  problems: [],
  tests: { target: null, mode: 'cpp', path: null, tests: [], results: [], error: null, buildOutput: '', running: false, selected: -1 },
  expanded: new Set(),
  testsReloadTimer: null,
  bottomCollapsed: false,
  diagram: {
    open: false,
    target: null,
    editor: null,
    dirty: false,
    saveTimer: null,
    suppressChange: false
  },
  console: { allowRerun: false, pendingInput: '', programStarted: false },
  designDraft: null,
  designModalOpen: false,
  isDev: false
};

/* ---------- утилиты ---------- */
function toast(message, kind = 'info', timeout = 4200) {
  const host = $('toasts');
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = message;
  host.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(4px)';
    el.style.transition = 'opacity .2s, transform .2s';
    setTimeout(() => el.remove(), 220);
  }, timeout);
}

function extOf(p) {
  const m = String(p).match(/\.([^.\\/]+)$/);
  return m ? m[1].toLowerCase() : '';
}

function baseName(p) {
  return String(p).split(/[\\/]/).pop() || '';
}

function dirName(p) {
  const s = String(p);
  const i = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/'));
  return i >= 0 ? s.slice(0, i) : '';
}

function modeFor(path) {
  const ext = extOf(path);
  if (ext === 'cpp' || ext === 'cc' || ext === 'cxx' || ext === 'c') return 'cpp';
  if (ext === 'java') return 'java';
  if (ext === 'cs') return 'csharp';
  if (ext === 'asm' || ext === 'inc') return 'masm64';
  return null;
}

function monacoLangFor(path) {
  const ext = extOf(path);
  if (['cpp', 'cc', 'cxx', 'c', 'h', 'hpp'].includes(ext)) return 'cpp';
  if (ext === 'java') return 'java';
  if (ext === 'cs') return 'csharp';
  if (['asm', 'inc'].includes(ext)) return 'masm';
  if (ext === 'json') return 'json';
  return 'plaintext';
}

function setMode(mode, { persist = false } = {}) {
  state.mode = mode;
  $('modeSelect').value = mode;
  const labels = {
    cpp: 'C++',
    java: 'Java',
    csharp: 'C#',
    masm64: 'MASM 64 бит',
    masm32: 'MASM 32 бит',
    masm16: 'MASM 16 бит (DOS)'
  };
  $('statusMode').textContent = labels[mode] || mode;
  if (persist && mode.startsWith('masm')) {
    api.saveSettings({ defaultAsmMode: mode }).then((res) => {
      if (res && res.settings) state.settings = res.settings;
    }).catch(() => {});
  }
}

function fileIcon(name) {
  const ext = extOf(name);
  if (ext === 'cpp' || ext === 'cc' || ext === 'cxx' || ext === 'c' || ext === 'h' || ext === 'hpp') return { cls: 'ico-cpp', text: 'C+' };
  if (ext === 'java') return { cls: 'ico-java', text: 'JV' };
  if (ext === 'cs') return { cls: 'ico-cs', text: 'C#' };
  if (ext === 'asm' || ext === 'inc') return { cls: 'ico-asm', text: 'AS' };
  if (ext === 'json') return { cls: 'ico-json', text: '{}' };
  return { cls: 'ico-txt', text: '·' };
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/* ---------- диалоги ---------- */
function showModal(id) {
  $(id).hidden = false;
}
function hideModal(id) {
  if (id === 'designModal' && state.designModalOpen) revertDesignDraft();
  $(id).hidden = true;
  if (id === 'diagramModal') onDiagramModalHide();
}

let confirmResolver = null;
function confirmDialog(title, text, okLabel = 'Продолжить') {
  $('confirmTitle').textContent = title;
  $('confirmText').textContent = text;
  $('confirmOk').textContent = okLabel;
  showModal('confirmModal');
  return new Promise((resolve) => {
    confirmResolver = resolve;
    $('confirmOk').onclick = () => {
      hideModal('confirmModal');
      confirmResolver = null;
      resolve(true);
    };
    $('confirmCancel').onclick = () => {
      hideModal('confirmModal');
      confirmResolver = null;
      resolve(false);
    };
  });
}

/* ---------- шаблоны ---------- */
function javaClassName(name) {
  let base = String(name).replace(/\.java$/i, '').replace(/[^A-Za-z0-9_$]/g, '_');
  if (!base) base = 'Main';
  if (/^[0-9]/.test(base)) base = `_${base}`;
  return base;
}

function templateFor(type, fileName) {
  const base = baseName(fileName).replace(/\.[^.]+$/, '');
  if (type === 'cpp') {
    return `#include <iostream>\n\nint main() {\n    std::cout << "Привет, мир!" << std::endl;\n    return 0;\n}\n`;
  }
  if (type === 'java') {
    const cls = javaClassName(base);
    return `import java.util.Scanner;\n\npublic class ${cls} {\n    public static void main(String[] args) {\n        Scanner sc = new Scanner(System.in);\n        System.out.println("Привет, мир!");\n    }\n}\n`;
  }
  if (type === 'csharp') {
    return `using System;\nusing System.Text;\n\nclass Program\n{\n    static void Main()\n    {\n        Console.InputEncoding = Encoding.UTF8;\n        Console.OutputEncoding = Encoding.UTF8;\n\n        Console.Write("Введите имя: ");\n        string name = Console.ReadLine();\n        Console.WriteLine("Привет, " + name + "!");\n    }\n}\n`;
  }
  if (type === 'masm64') {
    return `; MASM, 64 бита (WinAPI), сборка: UASM + GoLink или ml64 + link\noption casemap:none\n\nextern GetStdHandle:PROC\nextern WriteFile:PROC\nextern ExitProcess:PROC\n\n.data\nmsg      db "Hello from MASM64!", 13, 10\nmsg_len  equ $ - msg\nwritten  dq 0\n\n.code\nmain PROC\n    sub rsp, 40\n    mov ecx, -11\n    call GetStdHandle\n    mov rcx, rax\n    lea rdx, msg\n    mov r8d, msg_len\n    lea r9, written\n    mov qword ptr [rsp+32], 0\n    call WriteFile\n    xor ecx, ecx\n    call ExitProcess\nmain ENDP\nEND\n`;
  }
  if (type === 'masm32') {
    return `; MASM, 32 бита (WinAPI), сборка: UASM + GoLink или ml + link\n.386\n.model flat, stdcall\noption casemap:none\n\nGetStdHandle PROTO STDCALL :DWORD\nWriteFile    PROTO STDCALL :DWORD, :DWORD, :DWORD, :DWORD, :DWORD\nExitProcess  PROTO STDCALL :DWORD\n\n.data\nmsg      db "Hello from MASM32!", 13, 10\nmsg_len  equ $ - msg\nwritten  dd 0\n\n.code\nmain PROC\n    push -11\n    call GetStdHandle\n    push 0\n    push OFFSET written\n    push msg_len\n    push OFFSET msg\n    push eax\n    call WriteFile\n    push 0\n    call ExitProcess\nmain ENDP\nEND main\n`;
  }
  if (type === 'masm16') {
    return `; MASM, 16 бит (DOS), сборка: UASM -mz, запуск в DOSBox\n.model small\n.stack 100h\n\n.data\nmsg db "Hello from 16-bit DOS MASM!", 13, 10, '$'\n\n.code\nmain PROC\n    mov ax, @data\n    mov ds, ax\n    mov ah, 09h\n    lea dx, msg\n    int 21h\n    mov ax, 4C00h\n    int 21h\nmain ENDP\nEND main\n`;
  }
  return '';
}

function defaultExpectedForMode(mode) {
  if (mode === 'java' || mode === 'cpp') return 'Привет, мир!';
  if (mode === 'csharp') return 'Введите имя: Привет, мир!';
  if (mode === 'masm64') return 'Hello from MASM64!';
  if (mode === 'masm32') return 'Hello from MASM32!';
  if (mode === 'masm16') return 'Hello from 16-bit DOS MASM!';
  return null;
}

function testsSkeleton() {
  return JSON.stringify(
    {
      _comment:
        'stdin — что ввести программе, expected — ожидаемый вывод (null — проверить только успешный запуск). Несколько тестов можно добавить в массив tests.',
      tests: [
        { name: 'Тест 1', stdin: '', expected: null, timeout: 5000 },
        { name: 'Тест 2', stdin: '5\n', expected: null, timeout: 5000 }
      ]
    },
    null,
    2
  ) + '\n';
}

/* ---------- Monaco ---------- */
const MASM_KEYWORDS = (
  'mov movsx movzx movsxd lea push pop pushf popf add sub adc sbb mul imul div idiv inc dec neg cmp test ' +
  'and or xor not shl shr sar rol ror rcl rcr sal ' +
  'jmp je jne jz jnz jg jge jl jle ja jae jb jbe jc jnc jo jno js jns jp jnp loop loope loopne ' +
  'call ret retn leave enter int nop hlt cli sti cld std rep repe repne ' +
  'invoke proc endp proto extern public assume include includelib option end label ' +
  'byte sbyte word sword dword sdword qword sqword tbyte real4 real8 real10 ptr offset addr type lengthof sizeof this ' +
  'db dw dd dq dt equ textequ catstr struct union ends rec macro endm local purge ' +
  'if endif else elseif while endw repeat until for forr break continue ' +
  'win64 flat stdcall c syscall fastcall'
).split(/\s+/);

function registerMasm(monaco) {
  monaco.languages.register({ id: 'masm', extensions: ['.asm', '.inc'], aliases: ['MASM', 'Assembly'] });
  monaco.languages.setLanguageConfiguration('masm', {
    comments: { lineComment: ';' },
    brackets: [['[', ']'], ['(', ')'], ['{', '}']],
    autoClosingPairs: [
      { open: '[', close: ']' },
      { open: '(', close: ')' },
      { open: '"', close: '"' },
      { open: "'", close: "'" }
    ]
  });
  monaco.languages.setMonarchTokensProvider('masm', {
    ignoreCase: true,
    defaultToken: '',
    tokenizer: {
      root: [
        [/;.*$/, 'comment'],
        [/"[^"]*"/, 'string'],
        [/'[^']*'/, 'string'],
        [/^\s*[A-Za-z_$?@][\w$?@]*\s*:/, 'type.identifier'],
        [/\b(?:0x[0-9a-f]+|[0-9][0-9a-f]*h|[0-9]+)\b/i, 'number'],
        [/\b(?:eax|ebx|ecx|edx|esi|edi|esp|ebp|ax|bx|cx|dx|si|di|sp|bp|al|ah|bl|bh|cl|ch|dl|dh|rax|rbx|rcx|rdx|rsi|rdi|rsp|rbp|r8|r9|r10|r11|r12|r13|r14|r15|cs|ds|es|ss|fs|gs|rip|eip)\b/i, 'variable.predefined'],
        [/\b(?:db|dw|dd|dq|dt|equ|textequ|byte|word|dword|qword|tbyte|real4|real8|real10|proc|endp|proto|macro|endm|struct|ends|segment|assume|include|includelib|option|extern|public|global|title|subtitle|end|model|stack|data|code|const)\b/i, 'keyword.directive'],
        [/[A-Za-z_$?@][\w$?@]*/, {
          cases: { '@keywords': 'keyword', '@default': 'identifier' }
        }],
        [/[{}()[\]]/, '@brackets'],
        [/[<>](?!@symbols)/, '@brackets'],
        [/@symbols/, 'operator'],
        [/[,:.]/, 'delimiter']
      ]
    },
    keywords: MASM_KEYWORDS,
    symbols: /[=><!~?:&|+\-*/^%]+/
  });
}

/* ---------- дизайн приложения ---------- */
const DESIGN_DEFAULTS = {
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
};

const DESIGN_FIELDS = [
  { key: 'bg', label: 'Фон приложения' },
  { key: 'panel', label: 'Панели' },
  { key: 'panel2', label: 'Фон редактора' },
  { key: 'text', label: 'Основной текст' },
  { key: 'textDim', label: 'Второстепенный текст' },
  { key: 'border', label: 'Границы' },
  { key: 'accent', label: 'Акцент' },
  { key: 'accent2', label: 'Второй акцент' }
];

function designPreset(overrides) {
  return { ...DESIGN_DEFAULTS, ...overrides };
}

const DESIGN_PRESETS = [
  {
    id: 'dark',
    name: 'Тёмная',
    colors: designPreset({})
  },
  {
    id: 'ocean',
    name: 'Океан',
    colors: designPreset({
      bg: '#06121c', bgSoft: '#0a1b29', panel: '#0d2030', panel2: '#081723', panel3: '#132c3d',
      border: '#1c3c52', borderSoft: '#102838', text: '#dff1ff', textDim: '#9dbcd4', muted: '#6f97b3',
      accent: '#38bdf8', accent2: '#60a5fa', onAccent: '#06212e'
    })
  },
  {
    id: 'amethyst',
    name: 'Аметист',
    colors: designPreset({
      bg: '#0e0a18', bgSoft: '#151027', panel: '#1b1430', panel2: '#120d21', panel3: '#241a3d',
      border: '#322450', borderSoft: '#201736', text: '#eee7ff', textDim: '#b6a6d4', muted: '#8d7dad',
      accent: '#c084fc', accent2: '#8b9cff', onAccent: '#1d0c2e'
    })
  },
  {
    id: 'light',
    name: 'Светлая',
    colors: designPreset({
      bg: '#f4f7fb', bgSoft: '#e9eef5', panel: '#ffffff', panel2: '#f8fafc', panel3: '#eef2f7',
      border: '#d5dde8', borderSoft: '#e3e9f1', text: '#172033', textDim: '#475569', muted: '#64748b',
      accent: '#2563eb', accent2: '#7c3aed', onAccent: '#ffffff'
    })
  }
];

function normalizeHex(value, fallback) {
  const raw = String(value || '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(raw)) return `#${raw.split('').map((c) => c + c).join('').toLowerCase()}`;
  if (/^[0-9a-f]{6}$/i.test(raw)) return `#${raw.toLowerCase()}`;
  return fallback;
}

function hexRgb(value) {
  const hex = normalizeHex(value, '#000000').slice(1);
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
}

function rgbHex(parts) {
  return `#${parts.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
}

function hexMix(a, b, t) {
  const x = hexRgb(a);
  const y = hexRgb(b);
  return rgbHex(x.map((v, i) => v + (y[i] - v) * t));
}

function hexAlpha(value, alpha) {
  const rgb = hexRgb(value);
  const a = Math.max(0, Math.min(255, Math.round(alpha * 255))).toString(16).padStart(2, '0');
  return `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}${a}`;
}

function monacoHex(value) {
  return normalizeHex(value, '#000000').slice(1);
}

function currentDesign() {
  const saved = state.settings && state.settings.design;
  return { ...DESIGN_DEFAULTS, ...(saved || {}) };
}

function diagramPalette(d) {
  return {
    bg: d.panel2,
    text: d.text,
    accent: d.accent,
    edge: d.accent2,
    label: d.textDim,
    terminator: { fill: hexMix(d.panel2, d.accent, 0.12), stroke: d.accent },
    io: { fill: hexMix(d.panel2, d.accent2, 0.12), stroke: d.accent2 },
    process: { fill: hexMix(d.panel2, d.textDim, 0.08), stroke: hexMix(d.textDim, d.panel2, 0.5) },
    decision: { fill: hexMix(d.panel2, '#a78bfa', 0.18), stroke: '#a78bfa' },
    hexagon: { fill: hexMix(d.panel2, '#fbbf24', 0.14), stroke: '#fbbf24' },
    function: { fill: hexMix(d.panel2, '#4ade80', 0.14), stroke: '#4ade80' }
  };
}

function applyDesign(design) {
  const d = { ...DESIGN_DEFAULTS, ...(design || {}) };
  const vars = {
    '--bg': d.bg,
    '--bg-soft': d.bgSoft,
    '--panel': d.panel,
    '--panel-2': d.panel2,
    '--panel-3': d.panel3,
    '--border': d.border,
    '--border-soft': d.borderSoft,
    '--text': d.text,
    '--text-dim': d.textDim,
    '--muted': d.muted,
    '--accent': d.accent,
    '--accent-2': d.accent2,
    '--on-accent': d.onAccent,
    '--accent-soft': hexAlpha(d.accent, 0.12)
  };
  const root = document.documentElement;
  for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, normalizeHex(value, value));
  Object.assign(DIAGRAM_COLORS, diagramPalette(d));
  if (state.diagram.editor) state.diagram.editor.refreshDesign();
  if (state.monaco) {
    defineTheme(state.monaco, d);
    state.monaco.editor.setTheme('lab-dark');
  }
}

function defineTheme(monaco, design) {
  const d = { ...DESIGN_DEFAULTS, ...(design || {}) };
  const accent = monacoHex(d.accent);
  const accent2 = monacoHex(d.accent2);
  monaco.editor.defineTheme('lab-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'comment', foreground: monacoHex(d.textDim), fontStyle: 'italic' },
      { token: 'keyword', foreground: accent2 },
      { token: 'keyword.directive', foreground: accent },
      { token: 'type.identifier', foreground: 'e2c97e' },
      { token: 'string', foreground: 'a8e6a1' },
      { token: 'number', foreground: 'e7a96a' },
      { token: 'variable.predefined', foreground: 'c9a4ff' },
      { token: 'identifier', foreground: monacoHex(d.text) },
      { token: 'delimiter', foreground: monacoHex(d.muted) }
    ],
    colors: {
      'editor.background': d.panel2,
      'editor.foreground': d.text,
      'editorLineNumber.foreground': hexMix(d.text, d.bg, 0.72),
      'editorLineNumber.activeForeground': hexMix(d.text, d.bg, 0.42),
      'editorCursor.foreground': d.accent,
      'editor.lineHighlightBackground': hexAlpha(d.accent, 0.06),
      'editor.selectionBackground': hexAlpha(d.accent2, 0.28),
      'editor.inactiveSelectionBackground': hexAlpha(d.accent2, 0.16),
      'editorIndentGuide.background1': hexAlpha(d.border, 0.9),
      'editorIndentGuide.activeBackground1': hexMix(d.border, d.textDim, 0.4),
      'editorWidget.background': d.panel,
      'editorWidget.border': d.border,
      'editorSuggestWidget.background': d.panel,
      'editorSuggestWidget.selectedBackground': hexMix(d.panel, d.accent, 0.14),
      'editorHoverWidget.background': d.panel,
      'editorHoverWidget.border': d.border,
      'editorBracketMatch.background': hexAlpha(d.accent, 0.14),
      'editorBracketMatch.border': d.accent,
      'scrollbarSlider.background': hexAlpha(d.border, 0.5),
      'scrollbarSlider.hoverBackground': hexMix(d.border, d.textDim, 0.25),
      'minimap.background': d.panel2,
      'editorGutter.background': d.panel2
    }
  });
}

async function setupMonaco() {
  await new Promise((resolve, reject) => {
    const workerByName = {
      typescript: 'ts.worker.js',
      javascript: 'ts.worker.js',
      json: 'json.worker.js',
      css: 'css.worker.js',
      scss: 'css.worker.js',
      less: 'css.worker.js',
      html: 'html.worker.js',
      handlebars: 'html.worker.js',
      razor: 'html.worker.js'
    };
    window.MonacoEnvironment = {
      getWorkerUrl: (moduleId, label) =>
        `app://bundle/renderer/vendor/monaco/vs/assets/${workerByName[label] || 'editor.worker.js'}`
    };
    window.require.config({ paths: { vs: 'app://bundle/renderer/vendor/monaco/vs' } });
    window.require(['vs/editor/editor.main'], resolve, reject);
  });
  const monaco = window.monaco;
  state.monaco = monaco;
  registerMasm(monaco);
  defineTheme(monaco, currentDesign());

  const editor = monaco.editor.create($('editor'), {
    theme: 'lab-dark',
    automaticLayout: true,
    fontSize: Number(state.settings.fontSize) || 14,
    fontFamily: "'Cascadia Code', 'JetBrains Mono', Consolas, 'Courier New', monospace",
    fontLigatures: true,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    smoothScrolling: true,
    cursorBlinking: 'smooth',
    cursorSmoothCaretAnimation: 'on',
    renderLineHighlight: 'all',
    padding: { top: 12, bottom: 24 },
    tabSize: 4,
    insertSpaces: true,
    renderWhitespace: 'selection',
    bracketPairColorization: { enabled: true },
    guides: { bracketPairs: true, indentation: true },
    overviewRulerBorder: false,
    fixedOverflowWidgets: true,
    wordWrap: 'off',
    lineNumbersMinChars: 4,
    scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 }
  });
  state.editor = editor;

  editor.onDidChangeCursorPosition((e) => {
    $('statusCursor').textContent = `Стр ${e.position.lineNumber}, Кол ${e.position.column}`;
  });

  const KeyMod = monaco.KeyMod;
  const KeyCode = monaco.KeyCode;
  editor.addCommand(KeyMod.CtrlCmd | KeyCode.KeyS, () => saveActive());
  editor.addCommand(KeyCode.F5, () => runActive(false));
  editor.addCommand(KeyMod.Shift | KeyCode.F5, () => stopRun());
  editor.addCommand(KeyMod.CtrlCmd | KeyCode.KeyB, () => runActive(true));
  editor.addCommand(KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.KeyD, () => openDiagram());
  editor.addCommand(KeyCode.F1, () => showHelp());
}

/* ---------- дерево файлов ---------- */
function renderTree() {
  const host = $('fileTree');
  host.innerHTML = '';
  if (!state.tree || !state.tree.children) return;
  renderTreeLevel(state.tree.children, host, 0);
}

function renderTreeLevel(items, container, level) {
  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'tree-row';
    row.dataset.path = item.path;
    if (item.path === state.active) row.classList.add('active');
    row.style.paddingLeft = `${6 + level * 0}px`;

    if (item.type === 'dir') {
      const chev = document.createElement('span');
      chev.className = 'chev';
      const open = state.expanded.has(item.path);
      chev.textContent = open ? '▾' : '▸';
      row.appendChild(chev);
      const ico = document.createElement('span');
      ico.className = 'ico';
      ico.textContent = open ? '▾' : '▸';
      ico.style.visibility = 'hidden';
      row.appendChild(ico);
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = item.name;
      row.appendChild(name);
      row.title = item.path;
      row.onclick = () => {
        if (state.expanded.has(item.path)) state.expanded.delete(item.path);
        else state.expanded.add(item.path);
        renderTree();
      };
      container.appendChild(row);
      if (open && item.children) {
        const childBox = document.createElement('div');
        childBox.className = 'tree-children';
        renderTreeLevel(item.children, childBox, level + 1);
        container.appendChild(childBox);
      }
    } else {
      const chev = document.createElement('span');
      chev.className = 'chev placeholder';
      chev.textContent = '▸';
      row.appendChild(chev);
      const { cls, text } = fileIcon(item.name);
      const ico = document.createElement('span');
      ico.className = `ico ${cls}`;
      ico.textContent = text;
      row.appendChild(ico);
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = item.name;
      row.appendChild(name);
      const ext = extOf(item.name);
      if (ext) {
        const tag = document.createElement('span');
        tag.className = 'ext';
        tag.textContent = ext;
        row.appendChild(tag);
      }
      row.title = item.path;
      row.onclick = () => openFile(item.path);
      row.oncontextmenu = (e) => {
        e.preventDefault();
        showFileMenu(e, item);
      };
      container.appendChild(row);
    }
  }
}

let fileMenu = null;
function showFileMenu(event, item) {
  closeFileMenu();
  const menu = document.createElement('div');
  menu.className = 'context-menu';
  const actions = [
    ['Открыть', () => openFile(item.path)],
    ['Показать в проводнике', () => api.reveal(item.path)],
    ['Копировать путь', async () => {
      try {
        await navigator.clipboard.writeText(item.path);
        toast('Путь скопирован', 'ok');
      } catch {
        toast('Не удалось скопировать путь', 'err');
      }
    }],
    ['Удалить', async () => {
      const ok = await confirmDialog('Удалить файл?', `${item.name} будет перемещён в корзину.`, 'Удалить');
      if (!ok) return;
      try {
        await api.remove(item.path);
        closeTab(item.path, true);
        await refreshTree();
        toast('Файл удалён', 'ok');
      } catch (err) {
        toast(`Не удалось удалить: ${err.message}`, 'err');
      }
    }]
  ];
  for (const [label, handler] of actions) {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = () => {
      closeFileMenu();
      handler();
    };
    menu.appendChild(b);
  }
  menu.style.left = `${event.clientX}px`;
  menu.style.top = `${event.clientY}px`;
  document.body.appendChild(menu);
  fileMenu = menu;
  setTimeout(() => document.addEventListener('mousedown', closeFileMenuOnce), 0);
}
function closeFileMenu() {
  if (fileMenu) {
    fileMenu.remove();
    fileMenu = null;
  }
  document.removeEventListener('mousedown', closeFileMenuOnce);
}
function closeFileMenuOnce(e) {
  if (fileMenu && !fileMenu.contains(e.target)) closeFileMenu();
}

async function refreshTree() {
  try {
    state.tree = await api.tree();
    renderTree();
    $('workspacePath').textContent = state.tree.path || '';
    $('workspacePath').title = state.tree.path || '';
  } catch (err) {
    toast(`Не удалось обновить дерево: ${err.message}`, 'err');
  }
}

/* ---------- вкладки и файлы ---------- */
function updateTabbar() {
  const bar = $('tabbar');
  bar.innerHTML = '';
  for (const path of state.order) {
    const tab = state.tabs.get(path);
    if (!tab) continue;
    const el = document.createElement('div');
    el.className = 'tab';
    if (path === state.active) el.classList.add('active');
    if (tab.dirty) el.classList.add('dirty');
    const { cls, text } = fileIcon(path);
    const ico = document.createElement('span');
    ico.className = `ico ${cls}`;
    ico.textContent = text;
    el.appendChild(ico);
    const name = document.createElement('span');
    name.className = 'tab-name';
    name.textContent = tab.name;
    el.appendChild(name);
    const dot = document.createElement('span');
    dot.className = 'tab-dot';
    el.appendChild(dot);
    const close = document.createElement('button');
    close.className = 'tab-close';
    close.textContent = '✕';
    close.title = 'Закрыть (Ctrl+W)';
    close.onclick = (e) => {
      e.stopPropagation();
      closeTab(path);
    };
    el.appendChild(close);
    el.onclick = () => activateTab(path);
    el.oncontextmenu = (e) => {
      e.preventDefault();
      showFileMenu(e, { name: tab.name, path, type: 'file' });
    };
    bar.appendChild(el);
  }
  $('welcome').hidden = state.order.length > 0;
}

function markDirty(path) {
  const tab = state.tabs.get(path);
  if (!tab) return;
  const dirty = tab.model.getValue() !== tab.savedContent;
  if (tab.dirty === dirty) return;
  tab.dirty = dirty;
  updateTabbar();
  if (path === state.active) updateWindowTitle();
}

function updateWindowTitle() {
  const tab = state.active ? state.tabs.get(state.active) : null;
  document.title = tab ? `${tab.dirty ? '● ' : ''}${tab.name} — LabIDE` : 'LabIDE';
}

async function openFile(path, opts = {}) {
  if (state.tabs.has(path)) {
    activateTab(path);
    return;
  }
  try {
    const res = await api.readFile(path);
    const lang = monacoLangFor(path);
    const model = state.monaco.editor.createModel(res.content, lang, state.monaco.Uri.file(path));
    const tab = {
      path,
      name: baseName(path),
      model,
      dirty: false,
      savedContent: res.content,
      viewState: null
    };
    model.onDidChangeContent(() => {
      markDirty(path);
      if (path.endsWith('.tests.json')) scheduleTestsReload();
    });
    state.tabs.set(path, tab);
    state.order.push(path);
    activateTab(path);
    if (opts.line) revealLine(opts.line);
    return tab;
  } catch (err) {
    toast(`Не удалось открыть файл: ${err.message}`, 'err');
    return null;
  }
}

function activateTab(path) {
  const tab = state.tabs.get(path);
  if (!tab) return;
  if (state.active && state.tabs.has(state.active) && state.active !== path) {
    const prev = state.tabs.get(state.active);
    prev.viewState = state.editor.saveViewState();
  }
  state.active = path;
  state.editor.setModel(tab.model);
  if (tab.viewState) state.editor.restoreViewState(tab.viewState);
  state.editor.focus();
  updateTabbar();
  updateWindowTitle();
  renderTree();
  const detected = modeFor(path);
  if (detected) {
    const mode = detected === 'masm64' ? state.settings.defaultAsmMode || 'masm64' : detected;
    setMode(mode);
  }
  if (detected) {
    state.tests.target = path;
    state.tests.mode = state.mode;
    state.tests.selected = -1;
    refreshTests();
  }
  api.saveSettings({ lastFile: path }).catch(() => {});
}

async function saveActive(silent = false) {
  if (!state.active) return false;
  const tab = state.tabs.get(state.active);
  if (!tab) return false;
  try {
    const value = tab.model.getValue();
    await api.writeFile(tab.path, value);
    tab.savedContent = value;
    tab.dirty = false;
    updateTabbar();
    updateWindowTitle();
    if (tab.path.endsWith('.tests.json')) refreshTests();
    if (!silent) toast('Сохранено', 'ok', 1600);
    return true;
  } catch (err) {
    toast(`Не удалось сохранить: ${err.message}`, 'err');
    return false;
  }
}

async function closeTab(path, force = false) {
  const tab = state.tabs.get(path);
  if (!tab) return true;
  if (tab.dirty && !force) {
    const ok = await confirmDialog('Закрыть без сохранения?', `В файле ${tab.name} есть несохранённые изменения.`, 'Закрыть');
    if (!ok) return false;
  }
  const idx = state.order.indexOf(path);
  tab.model.dispose();
  state.tabs.delete(path);
  state.order.splice(idx, 1);
  if (state.active === path) {
    const next = state.order[Math.min(idx, state.order.length - 1)] || null;
    state.active = null;
    if (next) activateTab(next);
    else {
      state.editor.setModel(null);
      updateTabbar();
      updateWindowTitle();
      $('welcome').hidden = false;
    }
  } else {
    updateTabbar();
  }
  return true;
}

function revealLine(line, column = 1) {
  if (!state.editor || !line) return;
  state.editor.setPosition({ lineNumber: line, column });
  state.editor.revealLineInCenter(line);
  state.editor.focus();
}

/* ---------- консоль ---------- */
function consoleAtBottom() {
  const out = $('consoleOut');
  return out.scrollTop + out.clientHeight >= out.scrollHeight - 30;
}
function scrollConsole(force = false) {
  const out = $('consoleOut');
  if (force || consoleAtBottom()) out.scrollTop = out.scrollHeight;
}

function appendSpan(text, cls) {
  const out = $('consoleOut');
  if (!text) return;
  const span = document.createElement('span');
  span.className = cls;
  span.textContent = text;
  out.appendChild(span);
  if (out.childNodes.length > 6000) {
    for (let i = 0; i < 1000; i += 1) out.removeChild(out.firstChild);
  }
  scrollConsole();
}

function consoleLine(text, cls = 'seg-out') {
  appendSpan(`${text}\n`, cls);
}

function classifyCompileLine(line) {
  if (/(^|\W)(error|fatal error|ошибка)(\W|$)/i.test(line)) return 'seg-err';
  if (/(^|\W)(warning|предупреждение)(\W|$)/i.test(line)) return 'seg-warn';
  return 'seg-out';
}

function appendCompileText(text) {
  const parts = String(text).split(/(\r?\n)/);
  for (const part of parts) {
    if (!part) continue;
    if (part === '\n' || part === '\r\n') appendSpan(part, 'seg-out');
    else appendSpan(part, classifyCompileLine(part));
  }
}

function clearConsole() {
  $('consoleOut').innerHTML = '';
}

function setLive(on) {
  $('liveDot').hidden = !on;
}

function setInputEnabled(on) {
  $('consoleInput').disabled = !on;
  $('btnSendInput').disabled = !on;
  $('btnEof').disabled = !on;
  if (on) {
    if (state.bottomCollapsed) toggleBottom(false);
    switchPanel('console');
    $('consoleInput').focus();
  }
}

function setConsolePlaceholder(text) {
  $('consoleInput').placeholder = text;
}

const CONSOLE_INPUT_PLACEHOLDER = 'Ввод программы: наберите строку и нажмите Enter…';
const CONSOLE_RERUN_PLACEHOLDER = 'Программа завершена. Введите данные и нажмите Enter — запустить снова…';

function setStopEnabled(on) {
  $('btnStop').disabled = !on;
}

function setBuildStatus(text, cls = '') {
  const el = $('statusBuild');
  el.textContent = text;
  el.classList.remove('busy');
  if (cls) el.classList.add(cls);
}

/* ---------- проблемы ---------- */
function parseProblems(text, baseDir) {
  const out = [];
  const seen = new Set();
  const lines = String(text || '').split(/\r?\n/);
  const gccRe = /^(.+?\.(?:cpp|cc|cxx|c|h|hpp|java|cs)):(\d+):(?:(\d+):)?\s*(fatal error|error|warning|ошибка|предупреждение)\s*[:：]\s*(.+)$/i;
  const msvcRe = /^(.+?\.(?:cpp|cc|cxx|c|h|hpp|java|cs|asm|inc))\((\d+)(?:,(\d+))?\)\s*[:：]\s*(?:(fatal error|error|warning|ошибка|предупреждение|Error|Warning)\s*([A-Za-z]\d+)?\s*[:：]\s*)?(.+)$/i;
  const linkRe = /^(?:.+?)?\b(error\s+[A-Z]+\d+|fatal error\s+[A-Z]+\d+)\s*[:：]\s*(.+)$/i;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    let m = line.match(gccRe);
    if (m) {
      const severity = /warning|предупреждение/i.test(m[4]) ? 'warning' : 'error';
      const file = m[1].includes(':') || m[1].startsWith('/') || m[1].startsWith('\\') ? m[1] : `${baseDir}\\${m[1]}`;
      const key = `${file}|${m[2]}|${m[5]}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({ file, line: Number(m[2]), col: Number(m[3] || 1), severity, message: m[5].trim(), raw: line });
      }
      continue;
    }
    m = line.match(msvcRe);
    if (m) {
      const sevText = (m[4] || '').toLowerCase();
      const severity = sevText.includes('warning') || sevText.includes('предупр') ? 'warning' : 'error';
      const file = m[1].includes(':') || m[1].startsWith('/') || m[1].startsWith('\\') ? m[1] : `${baseDir}\\${m[1]}`;
      const msg = `${m[5] ? `${m[5]}: ` : ''}${m[6]}`.trim();
      const key = `${file}|${m[2]}|${msg}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({ file, line: Number(m[2]), col: Number(m[3] || 1), severity, message: msg, raw: line });
      }
      continue;
    }
    m = line.match(linkRe);
    if (m) {
      const key = `link|${m[1]}|${m[2]}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({ file: '', line: 0, col: 0, severity: 'error', message: `${m[1]}: ${m[2]}`.trim(), raw: line });
      }
    }
  }
  return out;
}

function renderProblems() {
  const list = $('problemsList');
  const empty = $('problemsEmpty');
  list.innerHTML = '';
  const errors = state.problems.filter((p) => p.severity === 'error').length;
  const warnings = state.problems.length - errors;
  $('problemCount').textContent = String(state.problems.length);
  $('problemCount').className = `badge ${errors ? 'alert' : state.problems.length ? 'ok' : ''}`.trim();
  empty.hidden = state.problems.length > 0;
  for (const p of state.problems) {
    const row = document.createElement('div');
    row.className = `problem-row ${p.severity}`;
    const icon = document.createElement('span');
    icon.className = 'p-icon';
    icon.textContent = p.severity === 'error' ? '✖' : '⚠';
    row.appendChild(icon);
    const text = document.createElement('span');
    text.className = 'p-text';
    text.textContent = p.message;
    row.appendChild(text);
    const loc = document.createElement('span');
    loc.className = 'p-loc';
    loc.textContent = p.file ? `${baseName(p.file)}:${p.line}${p.col ? `:${p.col}` : ''}` : 'линковка';
    row.appendChild(loc);
    row.title = p.raw;
    if (p.file) {
      row.onclick = async () => {
        await openFile(p.file, { line: p.line });
      };
    }
    list.appendChild(row);
  }
  if (!state.problems.length && errors + warnings === 0) {
    empty.textContent = 'Ошибок и предупреждений нет. Соберите программу, чтобы увидеть сообщения компилятора.';
  }
}

function switchPanel(name) {
  document.querySelectorAll('.panel-tab').forEach((b) => b.classList.toggle('active', b.dataset.panel === name));
  document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${name}`));
  if (state.bottomCollapsed) toggleBottom(false);
}

/* ---------- сборка и запуск ---------- */
function mismatchMessage(path, mode) {
  const ext = extOf(path);
  if (mode === 'cpp' && !['cpp', 'cc', 'cxx', 'c'].includes(ext)) return 'Для режима C++ нужен файл .cpp / .c';
  if (mode === 'java' && ext !== 'java') return 'Для режима Java нужен файл .java';
  if (mode === 'csharp' && ext !== 'cs') return 'Для режима C# нужен файл .cs';
  if (mode.startsWith('masm') && !['asm', 'inc'].includes(ext)) return 'Для режима MASM нужен файл .asm';
  return '';
}

async function runActive(buildOnly) {
  if (!state.editor || !state.active) {
    toast('Сначала создайте или откройте файл', 'info');
    return;
  }
  if (state.buildRunning || state.programRunning) {
    toast('Сборка или программа уже выполняется', 'info');
    return;
  }
  const path = state.active;
  const mismatch = mismatchMessage(path, state.mode);
  if (mismatch) {
    toast(mismatch, 'err');
    return;
  }
  if (state.settings.autoSave !== false) {
    const saved = await saveActive(true);
    if (!saved && state.tabs.get(path)?.dirty) return;
  }
  const codeText = state.tabs.get(path)?.model.getValue() || '';
  if (state.mode === 'cpp' && /\bsystem\s*\(\s*["']pause/i.test(codeText)) {
    toast('В коде есть system("pause") — в LabIDE это может «зависнуть». Уберите вызов: консоль уже интерактивная.', 'info', 9000);
  }
  switchPanel('console');
  clearProblems();
  state.compileText = '';
  state.compileBase = dirName(path);
  consoleLine('', 'seg-out');
  consoleLine(`══ ${buildOnly ? 'Сборка' : 'Сборка и запуск'}: ${baseName(path)} · ${modeLabel(state.mode)} ══`, 'seg-run');

  try {
    const res = await api.build({ mode: state.mode, file: path, run: !buildOnly });
    if (res && res.runId) {
      state.runId = res.runId;
    }
  } catch (err) {
    state.buildRunning = false;
    setStopEnabled(false);
    setBuildStatus('Ошибка запуска', 'busy');
    consoleLine(`Не удалось запустить сборку: ${err.message}`, 'seg-err');
    toast(`Ошибка: ${err.message}`, 'err');
  }
}

function modeLabel(mode) {
  return {
    cpp: 'C++',
    java: 'Java',
    csharp: 'C#',
    masm64: 'MASM x64',
    masm32: 'MASM x86',
    masm16: 'MASM DOS'
  }[mode] || mode;
}

async function stopRun() {
  if (!state.runId) return;
  if (!state.buildRunning && !state.programRunning) return;
  consoleLine('■ Остановка…', 'seg-warn');
  await api.stop(state.runId);
}

function clearProblems() {
  state.problems = [];
  renderProblems();
}

function handleProcEvent(ev) {
  if (!ev || !ev.type) return;
  switch (ev.type) {
    case 'start': {
      state.runId = ev.runId;
      state.buildRunning = true;
      state.programRunning = false;
      state.console.programStarted = false;
      state.console.allowRerun = false;
      state.compileText = '';
      state.compileBase = dirName(ev.file || state.active || '');
      setStopEnabled(true);
      setInputEnabled(false);
      setLive(false);
      setBuildStatus('Сборка…', 'busy');
      break;
    }
    case 'stage': {
      consoleLine(`▸ ${ev.label}`, 'seg-cmd');
      if (ev.command) consoleLine(ev.command, 'seg-sys');
      setBuildStatus(ev.stage === 'link' ? 'Компоновка…' : 'Сборка…', 'busy');
      break;
    }
    case 'data': {
      const stage = ev.stage === 'run' ? 'run' : 'compile';
      if (stage === 'compile') {
        state.compileText += ev.text;
        appendCompileText(ev.text);
      } else if (ev.stream === 'system') {
        appendSpan(ev.text, 'seg-sys');
      } else {
        appendSpan(ev.text, ev.stream === 'stderr' ? 'seg-err' : 'seg-out');
      }
      break;
    }
    case 'stageEnd': {
      if (ev.code !== 0) {
        consoleLine(`✖ Этап завершён с кодом ${ev.code} (${formatMs(ev.duration)})`, 'seg-err');
      } else {
        consoleLine(`✓ Готово (${formatMs(ev.duration)})`, 'seg-sys');
      }
      break;
    }
    case 'runStart': {
      state.buildRunning = false;
      state.programRunning = true;
      state.console.programStarted = true;
      state.console.allowRerun = false;
      setConsolePlaceholder(CONSOLE_INPUT_PLACEHOLDER);
      setLive(true);
      setStopEnabled(true);
      setInputEnabled(true);
      if (state.console.pendingInput) {
        const pending = state.console.pendingInput;
        state.console.pendingInput = '';
        appendSpan(`› ${pending.replace(/\r?\n$/, '')}\n`, 'seg-in');
        api.input(ev.runId, pending, false);
      }
      setBuildStatus('Программа выполняется…', 'busy');
      consoleLine('▶ Программа запущена. Вводите данные в поле ниже.', 'seg-run');
      break;
    }
    case 'exit': {
      state.programRunning = false;
      setLive(false);
      setStopEnabled(false);
      const ok = ev.code === 0;
      consoleLine(
        `${ok ? '✓' : '✖'} Программа завершилась: код ${ev.code}, время ${formatMs(ev.duration)}`,
        ok ? 'seg-ok' : 'seg-err'
      );
      setBuildStatus(ok ? 'Готово' : `Код ${ev.code}`, ok ? '' : 'busy');
      state.console.allowRerun = true;
      setInputEnabled(true);
      setConsolePlaceholder(CONSOLE_RERUN_PLACEHOLDER);
      break;
    }
    case 'done': {
      state.buildRunning = false;
      const started = state.console.programStarted;
      state.console.programStarted = false;
      if (!started && !state.programRunning) {
        setStopEnabled(false);
        setLive(false);
        state.console.allowRerun = false;
        state.console.pendingInput = '';
        setInputEnabled(false);
        setConsolePlaceholder(CONSOLE_INPUT_PLACEHOLDER);
      }
      const base = state.compileBase;
      state.problems = parseProblems(state.compileText, base);
      renderProblems();
      if (ev.ok && !state.programRunning && !started) {
        setBuildStatus('Сборка успешна', '');
      }
      if (!ev.ok) {
        if (state.problems.length) {
          switchPanel('problems');
          toast(`Найдено проблем: ${state.problems.length}`, 'err');
        } else {
          toast('Сборка не удалась — подробности в консоли', 'err');
        }
        if (ev.error) consoleLine(ev.error, 'seg-err');
      } else if (state.problems.length) {
        switchPanel('problems');
      }
      break;
    }
    default:
      break;
  }
}

function formatMs(ms) {
  if (!ms && ms !== 0) return '';
  if (ms < 1000) return `${ms} мс`;
  return `${(ms / 1000).toFixed(2)} с`;
}

function sendInput(eof = false) {
  const input = $('consoleInput');
  const value = input.value;
  if (state.programRunning && state.runId) {
    if (!eof && value.length) {
      appendSpan(`› ${value}\n`, 'seg-in');
    }
    api.input(state.runId, eof ? '' : `${value}\n`, eof);
    if (eof) {
      consoleLine('EOF отправлен', 'seg-sys');
      setInputEnabled(false);
    } else {
      input.value = '';
      input.focus();
    }
    return;
  }
  // Программа уже завершилась: ввод запускает её заново с этой строкой.
  if (!state.console.allowRerun || eof) return;
  state.console.pendingInput = value.length ? `${value}\n` : '';
  state.console.allowRerun = false;
  input.value = '';
  setInputEnabled(false);
  setConsolePlaceholder(CONSOLE_INPUT_PLACEHOLDER);
  runActive(false);
}

/* ---------- тесты ---------- */
function scheduleTestsReload() {
  clearTimeout(state.testsReloadTimer);
  state.testsReloadTimer = setTimeout(() => refreshTests(), 600);
}

async function refreshTests() {
  const target = state.tests.target;
  if (!target) {
    renderTests();
    return;
  }
  try {
    const res = await api.readTests(target);
    if (state.tests.target !== target) return;
    if (!state.tests.running) state.tests.results = [];
    state.tests.path = res.path;
    state.tests.tests = res.tests || [];
    state.tests.error = res.error || null;
    state.tests.exists = !!res.exists;
    renderTests();
    updateTestsStatus();
  } catch (err) {
    state.tests.error = err.message;
    renderTests();
  }
}

function testStatus(i) {
  const r = state.tests.results[i];
  if (state.tests.running && !r) return 'running';
  if (!r) return 'pending';
  return r.ok ? 'pass' : 'fail';
}

function renderTests() {
  const list = $('testsList');
  list.innerHTML = '';
  const tests = state.tests.tests || [];
  if (state.tests.error) {
    const e = document.createElement('div');
    e.className = 'empty-state';
    e.textContent = state.tests.error;
    list.appendChild(e);
    return;
  }
  if (!tests.length) {
    const e = document.createElement('div');
    e.className = 'empty-state';
    e.textContent = state.tests.exists
      ? 'В файле тестов нет ни одного теста.'
      : `Тесты не найдены. Нажмите «Создать файл тестов», чтобы создать ${baseName(state.tests.target || '')}.tests.json.`;
    list.appendChild(e);
    return;
  }
  tests.forEach((t, i) => {
    const status = testStatus(i);
    const row = document.createElement('div');
    row.className = `test-row ${status === 'pending' ? '' : status}`;
    if (i === state.tests.selected) row.classList.add('selected');
    const mark = document.createElement('span');
    mark.className = 't-status';
    mark.textContent = status === 'pass' ? '✓' : status === 'fail' ? '✖' : status === 'running' ? '…' : '·';
    row.appendChild(mark);
    const name = document.createElement('span');
    name.className = 't-name';
    name.textContent = t.name;
    row.appendChild(name);
    const res = state.tests.results[i];
    if (res) {
      const time = document.createElement('span');
      time.className = 't-time';
      time.textContent = formatMs(res.duration);
      row.appendChild(time);
    }
    row.onclick = () => {
      state.tests.selected = i;
      renderTests();
      renderTestDetails();
    };
    list.appendChild(row);
  });
  renderTestDetails();
}

function diffBox(title, text, cls) {
  const box = document.createElement('div');
  box.className = `diff-box ${cls}`;
  const head = document.createElement('div');
  head.className = 'diff-head';
  head.textContent = title;
  box.appendChild(head);
  const pre = document.createElement('pre');
  pre.textContent = text === null || text === undefined || text === '' ? '—' : String(text);
  box.appendChild(pre);
  return box;
}

function renderTestDetails() {
  const host = $('testDetails');
  host.innerHTML = '';
  const idx = state.tests.selected;
  const t = state.tests.tests[idx];
  if (!t) {
    const e = document.createElement('div');
    e.className = 'empty-state';
    e.textContent = state.tests.error
      ? state.tests.error
      : 'Выберите тест, чтобы посмотреть вход, ожидаемый и фактический вывод.';
    host.appendChild(e);
    return;
  }
  const res = state.tests.results[idx];
  const meta = document.createElement('div');
  meta.className = 'test-meta';
  if (res) {
    const p1 = document.createElement('span');
    p1.className = `pill ${res.ok ? 'ok' : 'bad'}`;
    p1.textContent = res.ok ? 'Пройден' : 'Не пройден';
    meta.appendChild(p1);
    if (res.code !== null && res.code !== undefined) {
      const p2 = document.createElement('span');
      p2.className = 'pill';
      p2.textContent = `код ${res.code}`;
      meta.appendChild(p2);
    }
    if (res.duration) {
      const p3 = document.createElement('span');
      p3.className = 'pill';
      p3.textContent = formatMs(res.duration);
      meta.appendChild(p3);
    }
    if (res.timedOut) {
      const p4 = document.createElement('span');
      p4.className = 'pill bad';
      p4.textContent = 'тайм-аут';
      meta.appendChild(p4);
    }
  }
  host.appendChild(meta);
  if (res && res.reason) {
    const err = document.createElement('div');
    err.className = 'test-error';
    err.textContent = res.reason;
    host.appendChild(err);
  }
  if (!res && state.tests.buildOutput) {
    const err = document.createElement('div');
    err.className = 'test-error';
    err.textContent = 'Сборка не удалась — смотрите вывод компилятора в консоли.';
    host.appendChild(err);
  }
  const grid = document.createElement('div');
  grid.className = 'diff-grid';
  grid.appendChild(diffBox('Ввод (stdin)', t.stdin, 'input'));
  grid.appendChild(diffBox('Ожидаемый вывод', res ? res.expected : t.expected, 'expected'));
  grid.appendChild(diffBox('Фактический вывод', res ? res.actual : '—', 'actual'));
  if (res && res.stderr) grid.appendChild(diffBox('stderr', res.stderr, 'stderr'));
  host.appendChild(grid);
}

function updateTestsStatus() {
  const total = (state.tests.tests || []).length;
  const results = state.tests.results || [];
  const passed = results.filter((r) => r && r.ok).length;
  const failed = results.filter((r) => r && !r.ok).length;
  const badge = $('testsBadge');
  const status = $('statusTests');
  if (state.tests.running) {
    badge.textContent = '…';
    badge.className = 'badge subtle';
    status.textContent = 'Тесты: выполняется…';
    return;
  }
  if (!total) {
    badge.textContent = '—';
    badge.className = 'badge subtle';
    status.textContent = 'Тесты: —';
    $('testsSummary').textContent = '';
    return;
  }
  badge.textContent = `${passed}/${total}`;
  badge.className = `badge ${failed ? 'alert' : results.length === total ? 'ok' : 'subtle'}`;
  status.textContent = `Тесты: ${passed}/${total}${failed ? ` · провалено ${failed}` : ''}`;
  $('testsSummary').textContent = results.length ? `Пройдено ${passed} из ${total}` : `${total} тест(ов)`;
}

async function runTests(index = null) {
  const target = state.tests.target;
  if (!target) {
    toast('Сначала откройте исходный файл', 'info');
    return;
  }
  if (state.tests.running) return;
  const mode = state.tests.mode || state.mode;
  if (state.active === target) {
    const ok = await saveActive(true);
    if (!ok) return;
  }
  state.tests.running = true;
  state.tests.selected = index === null ? -1 : index;
  state.tests.results = [];
  $('testsSummary').textContent = 'Сборка и запуск тестов…';
  updateTestsStatus();
  renderTests();
  switchPanel('tests');
  setBuildStatus('Тесты…', 'busy');
  try {
    const res = await api.runTests({ file: target, mode, index: index === null ? undefined : index });
    state.tests.running = false;
    if (res.error && !res.results.length) {
      state.tests.error = res.error;
      state.tests.buildOutput = res.buildOutput || '';
      toast(res.error, 'err', 6000);
      renderTests();
      updateTestsStatus();
      setBuildStatus('Тесты не выполнены', 'busy');
      return;
    }
    state.tests.error = null;
    state.tests.buildOutput = res.buildOutput || '';
    if (index === null) {
      state.tests.results = res.results || [];
    } else {
      const arr = state.tests.results.slice();
      arr[index] = res.results[0];
      state.tests.results = arr;
    }
    const passed = state.tests.results.filter((r) => r.ok).length;
    const total = state.tests.results.length;
    renderTests();
    updateTestsStatus();
    setBuildStatus(res.ok ? 'Все тесты пройдены' : 'Есть проваленные тесты', res.ok ? '' : 'busy');
    toast(res.ok ? `Все тесты пройдены (${passed}/${total})` : `Пройдено ${passed} из ${total}`, res.ok ? 'ok' : 'err');
    if (!res.ok) {
      const firstBad = state.tests.results.findIndex((r) => !r.ok);
      if (firstBad >= 0) {
        state.tests.selected = firstBad;
        renderTests();
      }
    }
  } catch (err) {
    state.tests.running = false;
    state.tests.error = err.message;
    renderTests();
    updateTestsStatus();
    toast(`Ошибка тестов: ${err.message}`, 'err');
  }
}

async function createTestsFile() {
  const target = state.tests.target;
  if (!target) {
    toast('Сначала откройте исходный файл', 'info');
    return;
  }
  const path = target.replace(/\.[^.\\/]+$/, '.tests.json');
  try {
    if (await api.readFile(path).then(() => true).catch(() => false)) {
      await openFile(path);
      toast('Файл тестов уже существует', 'info');
      return;
    }
  } catch {
    /* ignore */
  }
  try {
    await api.createFile(path, testsSkeleton());
    await refreshTree();
    await openFile(path);
    await refreshTests();
    toast('Файл тестов создан', 'ok');
  } catch (err) {
    toast(`Не удалось создать тесты: ${err.message}`, 'err');
  }
}

function openTestsJson() {
  const target = state.tests.target;
  if (!target) return;
  const path = target.replace(/\.[^.\\/]+$/, '.tests.json');
  openFile(path).catch(() => {});
}

/* ---------- блок-схема ---------- */
let mermaidPromise = null;
let mermaidCounter = 0;

async function loadMermaid() {
  if (window.mermaid && typeof window.mermaid.render === 'function') return window.mermaid;
  if (mermaidPromise) return mermaidPromise;
  mermaidPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = './vendor/mermaid/mermaid.min.js';
    // Monaco использует AMD-загрузчик и выставляет window.define. Встроенные в Mermaid
    // UMD-модули начинают регистрироваться через define и конфликтуют с ним.
    const savedDefine = window.define;
    let restored = false;
    const restoreDefine = () => {
      if (restored) return;
      restored = true;
      try {
        window.define = savedDefine;
      } catch {
        /* ignore */
      }
    };
    try {
      window.define = undefined;
    } catch {
      /* ignore */
    }
    script.onload = () => {
      restoreDefine();
      try {
        window.mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: 'base',
          htmlLabels: false,
          flowchart: {
            htmlLabels: false,
            curve: 'linear',
            nodeSpacing: 40,
            rankSpacing: 46,
            useMaxWidth: false
          }
        });
        resolve(window.mermaid);
      } catch (err) {
        reject(err);
      }
    };
    script.onerror = () => {
      restoreDefine();
      reject(new Error('Не удалось загрузить библиотеку Mermaid'));
    };
    document.head.appendChild(script);
  });
  return mermaidPromise;
}

function diagramPathFor(file) {
  const dir = dirName(file);
  const base = baseName(file).replace(/\.[^.]+$/, '');
  return `${dir}\\.${base}.diagram.json`;
}

function updateDiagramStats(stats) {
  const s = stats || (state.diagram.editor ? state.diagram.editor.getStats() : { nodes: 0, edges: 0, decisions: 0 });
  $('diagramStats').textContent = s.nodes
    ? `Блоков: ${s.nodes} · связей: ${s.edges} · условий: ${s.decisions}`
    : 'Схема пуста';
}

function updateDiagramButtons() {
  const ed = state.diagram.editor;
  $('btnDiagramDelete').disabled = !(ed && ed.selection);
  $('btnDiagramUndo').disabled = !(ed && ed.history.length);
  $('btnDiagramRedo').disabled = !(ed && ed.future.length);
}

function updateArrowsTopButton() {
  const ed = state.diagram.editor;
  const on = ed ? ed.arrowsOnTop : true;
  const btn = $('btnDiagramArrowsTop');
  if (!btn) return;
  btn.classList.toggle('active', on);
  btn.textContent = on ? '↑ Стрелки поверх' : '↓ Стрелки под блоками';
  btn.title = on
    ? 'Стрелки поверх блоков (нажмите, чтобы опустить под блоки)'
    : 'Стрелки под блоками (нажмите, чтобы поднять поверх)';
}

function updateOrthoButton() {
  const ed = state.diagram.editor;
  const on = ed ? ed.orthogonal : true;
  const btn = $('btnDiagramOrtho');
  if (!btn) return;
  btn.classList.toggle('active', on);
  btn.title = on
    ? 'Сегменты стрелок строго горизонтальные и вертикальные (нажмите для свободных изгибов)'
    : 'Свободные изгибы стрелок (нажмите для горизонтальных/вертикальных сегментов)';
}

function ensureDiagramEditor() {
  if (state.diagram.editor) return state.diagram.editor;
  const editor = new DiagramEditor($('diagramCanvas'), {
    onChange: (stats) => {
      updateDiagramStats(stats);
      updateDiagramButtons();
      if (state.diagram.suppressChange) return;
      state.diagram.dirty = true;
      scheduleDiagramSave();
    },
    onSelection: () => updateDiagramButtons(),
    onView: (scale) => {
      $('diagramZoom').textContent = `${Math.round(scale * 100)}%`;
    }
  });
  state.diagram.editor = editor;
  editor.refreshDesign();
  if (state.isDev) window.__diagramEditor = editor;
  updateDiagramButtons();
  updateArrowsTopButton();
  updateOrthoButton();
  return editor;
}

function showDiagramLoading(on, text) {
  const el = $('diagramLoading');
  if (text) el.textContent = text;
  el.hidden = !on;
}

function diagramShowError(message) {
  const box = $('diagramError');
  box.textContent = message;
  box.hidden = false;
  $('diagramStats').textContent = '';
  $('diagramZoom').textContent = '—';
}

function diagramHideError() {
  $('diagramError').hidden = true;
}

function openDiagram() {
  const tab = state.active ? state.tabs.get(state.active) : null;
  if (!tab) {
    toast('Сначала откройте файл с кодом', 'info');
    return;
  }
  state.diagram.open = true;
  state.diagram.target = tab.path;
  state.diagram.dirty = false;
  $('diagramFile').textContent = `${tab.name} · ${modeLabel(state.mode)} · редактор блок-схем`;
  showModal('diagramModal');
  ensureDiagramEditor();
  diagramHideError();
  loadDiagramView(tab).catch((err) => {
    showDiagramLoading(false);
    diagramShowError(`Не удалось открыть схему: ${err.message}`);
  });
}

async function loadDiagramView(tab) {
  const editor = ensureDiagramEditor();
  diagramHideError();
  showDiagramLoading(true, 'Загружаем схему…');
  let loaded = false;
  try {
    const res = await api.readFile(diagramPathFor(tab.path));
    const data = JSON.parse(String(res.content || '').replace(/^\uFEFF/, ''));
    if (data && data.graph && Array.isArray(data.graph.nodes) && data.graph.nodes.length) {
      state.diagram.suppressChange = true;
      editor.setGraph(data.graph, { fit: true });
      if (data.layers && typeof data.layers.arrowsOnTop === 'boolean') {
        editor.setArrowsOnTop(data.layers.arrowsOnTop);
      }
      if (data.layers && typeof data.layers.orthogonal === 'boolean') {
        editor.setOrthogonal(data.layers.orthogonal);
      }
      state.diagram.suppressChange = false;
      state.diagram.dirty = false;
      updateDiagramStats(editor.getStats());
      updateArrowsTopButton();
      updateOrthoButton();
      loaded = true;
    }
  } catch {
    /* сохранённой схемы ещё нет — строим из кода */
  }
  if (!loaded) {
    await buildFromCode(tab, false);
  }
  showDiagramLoading(false);
  updateDiagramButtons();
}

async function renderMermaidLayout(definition) {
  const mermaid = await loadMermaid();
  const id = `labide_layout_${Date.now()}_${mermaidCounter++}`;
  const { svg } = await mermaid.render(id, definition);
  return svg;
}

function applyMermaidLayout(logical, svgText) {
  const nodes = (logical.nodes || []).map((n) => ({ ...n }));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const holder = document.createElement('div');
  holder.style.cssText =
    'position:absolute;left:-100000px;top:0;width:2000px;height:2000px;visibility:hidden;pointer-events:none;';
  holder.innerHTML = svgText;
  document.body.appendChild(holder);
  try {
    const svg = holder.querySelector('svg');
    if (svg) {
      svg.querySelectorAll('g.node').forEach((g) => {
        const m = /flowchart-(n\d+)/.exec(g.id || '');
        if (!m) return;
        const node = byId.get(m[1]);
        if (!node) return;
        try {
          const bb = g.getBBox();
          const tr = g.transform.baseVal.consolidate();
          if (!bb || !tr) return;
          node.x = tr.matrix.e;
          node.y = tr.matrix.f;
          node.w = Math.max(bb.width + 4, node.shape === 'terminator' ? 104 : 112);
          node.h = Math.max(bb.height + 4, node.shape === 'decision' ? 88 : 44);
        } catch {
          /* оставим резервную раскладку */
        }
      });
    }
  } finally {
    holder.remove();
  }
  let cursorY = 90;
  for (const node of nodes) {
    if (!Number.isFinite(node.x) || !Number.isFinite(node.y)) {
      node.x = 320;
      node.y = cursorY;
      cursorY += 100;
    }
    if (!Number.isFinite(node.w)) node.w = node.shape === 'decision' ? 150 : 180;
    if (!Number.isFinite(node.h)) node.h = node.shape === 'decision' ? 100 : 56;
  }
  return {
    nodes,
    edges: (logical.edges || []).map((e, i) => ({ ...e, id: e.id || `e${i}` }))
  };
}

function simpleColumnLayout(logical) {
  const nodes = (logical.nodes || []).map((n, i) => ({
    ...n,
    x: 340,
    y: 90 + i * 96,
    w: n.shape === 'decision' ? 150 : 180,
    h: n.shape === 'decision' ? 100 : 56
  }));
  return {
    nodes,
    edges: (logical.edges || []).map((e, i) => ({ ...e, id: e.id || `e${i}` }))
  };
}

async function buildFromCode(tab, markDirty) {
  const editor = ensureDiagramEditor();
  const result = generateFlowchart(tab.model.getValue(), { file: tab.path, lang: extOf(tab.path) });
  if (!result.ok) {
    state.diagram.suppressChange = true;
    editor.setGraph({ nodes: [], edges: [] }, { fit: false });
    state.diagram.suppressChange = false;
    diagramShowError(result.error);
    updateDiagramStats(editor.getStats());
    return false;
  }
  diagramHideError();
  showDiagramLoading(true, 'Строим схему из кода…');
  let graph;
  try {
    const svgText = await renderMermaidLayout(result.mermaid);
    graph = applyMermaidLayout(result.graph, svgText);
  } catch {
    graph = simpleColumnLayout(result.graph);
    toast('Не удалось автоматически разложить блоки — они расположены столбцом', 'info', 5000);
  }
  state.diagram.suppressChange = true;
  editor.setGraph(graph, { fit: true });
  state.diagram.suppressChange = false;
  showDiagramLoading(false);
  updateDiagramStats(editor.getStats());
  updateDiagramButtons();
  if (markDirty) {
    state.diagram.dirty = true;
    scheduleDiagramSave();
  }
  return true;
}

async function rebuildFromCode() {
  if (!state.diagram.target) return;
  const editor = state.diagram.editor;
  if (editor && editor.graph.nodes.length) {
    const ok = await confirmDialog(
      'Перестроить схему из кода?',
      'Текущая блок-схема будет заменена автоматически построенной. Сохранённые изменения также будут заменены.',
      'Перестроить'
    );
    if (!ok) return;
  }
  const tab = state.tabs.get(state.diagram.target);
  if (!tab) {
    toast('Исходный файл больше не открыт', 'err');
    return;
  }
  const ok = await buildFromCode(tab, true);
  if (ok) toast('Блок-схема перестроена по коду', 'ok');
}

function scheduleDiagramSave() {
  clearTimeout(state.diagram.saveTimer);
  state.diagram.saveTimer = setTimeout(() => {
    saveDiagram(true).catch(() => {});
  }, 1400);
}

async function saveDiagram(silent = false) {
  if (!state.diagram.target || !state.diagram.editor) return false;
  state.diagram.editor.commitEditing();
  if (!state.diagram.editor.graph.nodes.length) return false;
  const graph = state.diagram.editor.getGraph();
  const payload = {
    version: 1,
    source: state.diagram.target,
    updated: new Date().toISOString(),
    layers: {
      arrowsOnTop: !!state.diagram.editor.arrowsOnTop,
      orthogonal: !!state.diagram.editor.orthogonal
    },
    graph
  };
  try {
    await api.writeFile(diagramPathFor(state.diagram.target), JSON.stringify(payload, null, 2));
    state.diagram.dirty = false;
    clearTimeout(state.diagram.saveTimer);
    if (!silent) toast('Схема сохранена рядом с исходным файлом', 'ok');
    return true;
  } catch (err) {
    if (!silent) toast(`Не удалось сохранить схему: ${err.message}`, 'err');
    return false;
  }
}

function onDiagramModalHide() {
  state.diagram.open = false;
  if (state.diagram.editor) state.diagram.editor.commitEditing();
  if (state.diagram.dirty) saveDiagram(true).catch(() => {});
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function exportDiagram(format) {
  const editor = state.diagram.editor;
  if (!editor || !editor.graph.nodes.length) {
    toast('Схема пуста — нечего сохранять', 'info');
    return;
  }
  editor.commitEditing();
  const base = baseName(state.diagram.target || 'diagram').replace(/\.[^.]+$/, '');
  try {
    let data;
    if (format === 'svg') {
      const exp = editor.getExportSvg(44);
      data = bytesToBase64(new TextEncoder().encode(exp.text));
    } else {
      const png = await editor.getExportPngBase64(2);
      data = png.base64;
    }
    const saved = await api.exportSave({
      defaultName: `${base}.${format}`,
      data,
      format,
      dir: state.diagram.target ? dirName(state.diagram.target) : ''
    });
    if (saved) toast(`Сохранено: ${saved}`, 'ok', 6000);
  } catch (err) {
    toast(`Не удалось сохранить: ${err.message}`, 'err', 6000);
  }
}

function wireDiagramEvents() {
  $('btnDiagram').onclick = () => openDiagram();
  $('btnDiagramRebuild').onclick = () => rebuildFromCode();
  $('btnDiagramSave').onclick = () => saveDiagram(false);
  $('btnDiagramDelete').onclick = () => {
    const ed = state.diagram.editor;
    if (ed) ed.deleteSelection();
  };
  $('btnDiagramUndo').onclick = () => {
    const ed = state.diagram.editor;
    if (ed) ed.undo();
  };
  $('btnDiagramRedo').onclick = () => {
    const ed = state.diagram.editor;
    if (ed) ed.redo();
  };
  $('btnDiagramArrowsTop').onclick = () => {
    const ed = ensureDiagramEditor();
    ed.toggleArrowsOnTop();
    updateArrowsTopButton();
    state.diagram.dirty = true;
    scheduleDiagramSave();
  };
  $('btnDiagramOrtho').onclick = () => {
    const ed = ensureDiagramEditor();
    ed.toggleOrthogonal();
    updateOrthoButton();
    state.diagram.dirty = true;
    scheduleDiagramSave();
  };
  document.querySelectorAll('[data-add-shape]').forEach((btn) => {
    btn.onclick = () => {
      diagramHideError();
      const ed = ensureDiagramEditor();
      ed.addNode(btn.dataset.addShape);
      updateDiagramStats(ed.getStats());
    };
  });
  $('btnDiagramZoomIn').onclick = () => {
    const ed = state.diagram.editor;
    if (ed) ed.zoomBy(1.15);
  };
  $('btnDiagramZoomOut').onclick = () => {
    const ed = state.diagram.editor;
    if (ed) ed.zoomBy(1 / 1.15);
  };
  $('btnDiagramFit').onclick = () => {
    const ed = state.diagram.editor;
    if (ed) ed.fit();
  };
  $('btnExportSvg').onclick = () => exportDiagram('svg');
  $('btnExportPng').onclick = () => exportDiagram('png');
  updateDiagramButtons();
}

/* ---------- инструменты ---------- */
function toolPathFromDetection(key) {
  const d = state.detection;
  if (!d) return '';
  const t = d.tools[key];
  return t && t.ok ? t.path : '';
}

function renderToolGrid() {
  const host = $('toolGrid');
  host.innerHTML = '';
  const rows = [
    { key: 'gpp', name: 'C++ · MinGW (g++)', sub: 'портативный w64devkit', placeholder: 'путь к g++.exe' },
    { key: 'clang', name: 'C++ · clang++', sub: 'альтернатива g++', placeholder: 'путь к clang++.exe' },
    { key: 'cl', name: 'C++ · MSVC (cl)', sub: 'Visual Studio', placeholder: 'путь к cl.exe' },
    { key: 'javac', name: 'Java · javac', sub: 'JDK 17+', placeholder: 'путь к javac.exe' },
    { key: 'java', name: 'Java · java', sub: 'запуск программ', placeholder: 'путь к java.exe' },
    { key: 'csc', name: 'C# · csc', sub: '.NET Framework', placeholder: 'путь к csc.exe' },
    { key: 'uasm', name: 'MASM · UASM', sub: 'ассемблер MASM', placeholder: 'путь к uasm64.exe' },
    { key: 'golink', name: 'MASM · GoLink', sub: 'линковщик COFF', placeholder: 'путь к GoLink.exe' },
    { key: 'ml64', name: 'MASM · ml64', sub: 'Visual Studio, x64', placeholder: 'путь к ml64.exe' },
    { key: 'ml', name: 'MASM · ml', sub: 'Visual Studio, x86', placeholder: 'путь к ml.exe' },
    { key: 'link', name: 'MASM · link', sub: 'линковщик Visual Studio', placeholder: 'путь к link.exe' },
    { key: 'dosbox', name: 'DOSBox', sub: 'для 16-битных программ', placeholder: 'путь к DOSBox.exe' }
  ];
  const current = state.settings.tools || {};
  for (const row of rows) {
    const wrap = document.createElement('div');
    wrap.className = 'tool-row';
    const label = document.createElement('div');
    label.className = 'tool-name';
    label.textContent = row.name;
    const small = document.createElement('small');
    small.textContent = row.sub;
    label.appendChild(small);
    wrap.appendChild(label);

    const input = document.createElement('input');
    input.id = `tool_${row.key}`;
    input.placeholder = row.placeholder;
    input.value = current[row.key] || '';
    input.spellcheck = false;
    input.title = input.value || 'не указан';
    wrap.appendChild(input);

    const status = document.createElement('span');
    status.className = 'tool-status';
    status.dataset.key = row.key;
    wrap.appendChild(status);

    const browse = document.createElement('button');
    browse.className = 'icon-btn small';
    browse.textContent = '…';
    browse.title = 'Выбрать файл';
    browse.onclick = async () => {
      const p = await api.pickTool();
      if (p) {
        input.value = p;
        updateToolRowStatus(row.key);
      }
    };
    wrap.appendChild(browse);
    host.appendChild(wrap);
    updateToolRowStatus(row.key);
  }
}

function updateToolRowStatus(key) {
  const input = $(`tool_${key}`);
  const statusEl = document.querySelector(`.tool-status[data-key="${key}"]`);
  if (!input || !statusEl) return;
  const value = input.value.trim();
  const detected = state.detection && state.detection.tools[key];
  let ok = false;
  let text = 'не найден';
  if (value) {
    ok = true;
    text = 'указан';
  } else if (detected && detected.ok) {
    ok = true;
    text = detected.version ? `v${detected.version}` : 'найден';
  }
  statusEl.textContent = text;
  statusEl.className = `tool-status ${ok ? 'ok' : 'bad'}`;
}

function fillToolInputsFromSettings() {
  const current = state.settings.tools || {};
  for (const key of Object.keys(current)) {
    const input = $(`tool_${key}`);
    if (input) input.value = current[key] || '';
  }
  const flags = state.settings.extraFlags || {};
  $('flagCpp').value = flags.cpp || '';
  $('flagJava').value = flags.java || '';
  $('flagCsharp').value = flags.csharp || '';
  $('flagMasm').value = flags.masm || '';
  $('masmLibs').value = state.settings.masmLibs || '';
  $('masmEntry').value = state.settings.masmEntry || 'main';
  $('runArgs').value = state.settings.runArgs || '';
  $('masmEngine').value = state.settings.masmEngine || 'uasm';
  $('fontSize').value = state.settings.fontSize || 14;
}

function collectToolsPatch() {
  const tools = {};
  const keys = ['gpp', 'clang', 'cl', 'javac', 'java', 'csc', 'uasm', 'golink', 'ml64', 'ml', 'link', 'dosbox'];
  for (const key of keys) {
    const input = $(`tool_${key}`);
    if (input) tools[key] = input.value.trim();
  }
  return {
    tools,
    masmEngine: $('masmEngine').value,
    extraFlags: {
      cpp: $('flagCpp').value,
      java: $('flagJava').value,
      csharp: $('flagCsharp').value,
      masm: $('flagMasm').value
    },
    masmLibs: $('masmLibs').value,
    masmEntry: $('masmEntry').value,
    runArgs: $('runArgs').value,
    fontSize: Number($('fontSize').value) || 14
  };
}

function activeDesignPreset(design) {
  const preset = DESIGN_PRESETS.find((p) =>
    Object.keys(DESIGN_DEFAULTS).every((key) => p.colors[key] === design[key])
  );
  return preset ? preset.id : null;
}

function renderDesignPresets() {
  const host = $('designPresets');
  host.textContent = '';
  const activeId = activeDesignPreset(state.designDraft || currentDesign());
  for (const preset of DESIGN_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `design-preset${preset.id === activeId ? ' active' : ''}`;
    const swatches = document.createElement('span');
    swatches.className = 'swatches';
    for (const key of ['accent', 'accent2', 'bg']) {
      const swatch = document.createElement('span');
      swatch.className = 'swatch';
      swatch.style.background = preset.colors[key];
      swatches.appendChild(swatch);
    }
    const name = document.createElement('span');
    name.textContent = preset.name;
    btn.append(swatches, name);
    btn.onclick = () => {
      state.designDraft = { ...preset.colors };
      applyDesign(state.designDraft);
      renderDesignPresets();
      renderDesignGrid();
    };
    host.appendChild(btn);
  }
}

function renderDesignGrid() {
  const host = $('designGrid');
  host.textContent = '';
  const design = state.designDraft || currentDesign();
  for (const field of DESIGN_FIELDS) {
    const row = document.createElement('label');
    row.className = 'design-field';
    const input = document.createElement('input');
    input.type = 'color';
    input.value = normalizeHex(design[field.key], DESIGN_DEFAULTS[field.key]);
    const name = document.createElement('span');
    name.textContent = field.label;
    const code = document.createElement('code');
    code.textContent = input.value;
    input.oninput = () => {
      state.designDraft[field.key] = input.value;
      applyDesign(state.designDraft);
      code.textContent = input.value;
      const active = $('designPresets').querySelector('.design-preset.active');
      if (active) active.classList.remove('active');
    };
    row.append(input, name, code);
    host.appendChild(row);
  }
}

function openDesignModal() {
  state.designDraft = currentDesign();
  state.designModalOpen = true;
  renderDesignPresets();
  renderDesignGrid();
  applyDesign(state.designDraft);
  showModal('designModal');
}

function revertDesignDraft() {
  state.designModalOpen = false;
  state.designDraft = currentDesign();
  applyDesign(state.designDraft);
}

function resetDesignDraft() {
  state.designDraft = { ...DESIGN_DEFAULTS };
  applyDesign(state.designDraft);
  renderDesignPresets();
  renderDesignGrid();
}

async function saveDesignModal() {
  const design = { ...(state.designDraft || currentDesign()) };
  try {
    const res = await api.saveSettings({ design });
    state.settings = res.settings;
    state.designModalOpen = false;
    applyDesign(currentDesign());
    hideModal('designModal');
    renderDesignPresets();
    toast('Дизайн сохранён', 'ok');
  } catch (err) {
    toast(`Не удалось сохранить дизайн: ${err.message}`, 'err');
  }
}

async function openToolsModal() {
  fillToolInputsFromSettings();
  renderToolGrid();
  updateToolStatusUi();
  showModal('toolsModal');
}

async function saveToolsModal() {
  try {
    const patch = collectToolsPatch();
    const res = await api.saveSettings(patch);
    state.settings = res.settings;
    state.detection = res.detection;
    if (state.editor) state.editor.updateOptions({ fontSize: Number(state.settings.fontSize) || 14 });
    updateToolStatusUi();
    updateWelcomeTools();
    hideModal('toolsModal');
    toast('Настройки сохранены', 'ok');
    if (state.tests.target) refreshTests();
  } catch (err) {
    toast(`Не удалось сохранить настройки: ${err.message}`, 'err');
  }
}

async function recheckTools() {
  try {
    const patch = collectToolsPatch();
    const saved = await api.saveSettings(patch);
    state.settings = saved.settings;
    const detection = await api.checkTools();
    state.detection = detection;
    fillToolInputsFromSettings();
    renderToolGrid();
    updateToolStatusUi();
    updateWelcomeTools();
    toast('Проверка выполнена', 'ok');
  } catch (err) {
    toast(`Проверка не удалась: ${err.message}`, 'err');
  }
}

async function installTools() {
  const btn = $('btnInstall');
  if (btn.disabled) return;
  btn.disabled = true;
  btn.textContent = 'Загрузка…';
  try {
    const res = await api.installTools();
    state.detection = res.detection;
    const saved = await api.saveSettings({});
    state.settings = saved.settings;
    fillToolInputsFromSettings();
    renderToolGrid();
    updateToolStatusUi();
    updateWelcomeTools();
    const bad = (res.results || []).filter((r) => !r.ok);
    if (bad.length) {
      toast(`Не всё установилось: ${bad.map((b) => b.label).join(', ')}`, 'err', 7000);
    } else {
      toast('Инструменты готовы', 'ok');
    }
  } catch (err) {
    toast(`Установка не удалась: ${err.message}`, 'err', 7000);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Скачать недостающее';
  }
}

function handleInstallProgress(p) {
  const host = $('progressList');
  let item = host.querySelector(`[data-step="${p.step}"]`);
  if (!item) {
    item = document.createElement('div');
    item.className = 'progress-item';
    item.dataset.step = p.step;
    item.innerHTML = '<div class="pr-head"><span class="pr-label"></span><span class="pr-msg"></span></div><div class="progress-track"><div class="progress-bar"></div></div>';
    host.appendChild(item);
  }
  item.classList.toggle('error', p.phase === 'error');
  item.classList.toggle('done', p.phase === 'done');
  item.querySelector('.pr-label').textContent = p.label;
  item.querySelector('.pr-msg').textContent = p.message || p.phase;
  const bar = item.querySelector('.progress-bar');
  bar.style.width = `${Math.max(0, Math.min(100, p.percent || 0))}%`;
}

function updateToolStatusUi() {
  const d = state.detection;
  if (!d) return;
  const bits = [];
  if (d.langs.cpp.ok) bits.push(`C++: ${d.langs.cpp.label}`);
  else bits.push('C++: нет');
  if (d.langs.java.ok) bits.push(`Java: ${d.langs.java.label}`);
  else bits.push('Java: нет');
  if (d.langs.csharp.ok) bits.push(`C#: ${d.langs.csharp.label}`);
  else bits.push('C#: нет');
  if (d.langs.masm64.ok) bits.push(`MASM: ${d.langs.masm64.label}`);
  else bits.push('MASM: нет');
  const el = $('statusTool');
  el.textContent = bits.join('   ');
  const allOk = d.langs.cpp.ok && d.langs.java.ok && d.langs.csharp.ok && d.langs.masm64.ok;
  el.className = `status-item tool ${allOk ? 'ok' : 'bad'}`;
  el.title = 'Открыть настройки инструментов';
  updateWelcomeTools();
}

function updateWelcomeTools() {
  const d = state.detection;
  const host = $('welcomeTools');
  if (!d || !host) return;
  host.innerHTML = '';
  const items = [
    ['C++', d.langs.cpp.ok, d.langs.cpp.label],
    ['Java', d.langs.java.ok, d.langs.java.label],
    ['C#', d.langs.csharp.ok, d.langs.csharp.label],
    ['MASM 64', d.langs.masm64.ok, d.langs.masm64.label],
    ['MASM 32', d.langs.masm32.ok, d.langs.masm32.label],
    ['MASM 16 / DOSBox', d.langs.masm16.ok, d.langs.masm16.dosbox ? 'DOSBox найден' : 'DOSBox не найден']
  ];
  for (const [name, ok, label] of items) {
    const chip = document.createElement('span');
    chip.className = `tool-chip ${ok ? 'ok' : 'bad'}`;
    const b = document.createElement('b');
    b.textContent = name;
    chip.appendChild(b);
    chip.appendChild(document.createTextNode(ok ? label || 'готово' : 'не найден'));
    host.appendChild(chip);
  }
}

/* ---------- новый файл ---------- */
function suggestFileName(type) {
  const n = (state.order.length || 0) + 1;
  if (type === 'cpp') return `lab${n}.cpp`;
  if (type === 'java') return `Lab${n}.java`;
  if (type === 'csharp') return `Lab${n}.cs`;
  if (type === 'masm64') return `lab${n}_64.asm`;
  if (type === 'masm32') return `lab${n}_32.asm`;
  if (type === 'masm16') return `lab${n}_dos.asm`;
  return `file${n}.txt`;
}

function openNewFileModal() {
  const sel = $('newFileType');
  sel.value = state.mode === 'java' ? 'java' : state.mode === 'csharp' ? 'csharp' : state.mode;
  $('newFileName').value = suggestFileName(sel.value);
  updateNewFileNote();
  showModal('newFileModal');
  setTimeout(() => $('newFileName').focus(), 30);
}

function updateNewFileNote() {
  const type = $('newFileType').value;
  const notes = {
    cpp: 'Компилятор: g++ (MinGW) или cl. Файл сохраняется в UTF-8 без BOM.',
    java: 'Имя файла должно совпадать с именем public class (например, Lab1.java).',
    csharp: 'Компилятор csc (.NET Framework). Консольная программа C# (.cs).',
    masm64: 'Шаблон для Windows x64: вывод через kernel32.WriteFile, точка входа main.',
    masm32: 'Шаблон для Windows x86 (stdcall), точка входа main.',
    masm16: 'DOS-программа: собирается в MZ-файл, запускается в DOSBox.',
    txt: 'Пустой текстовый файл.'
  };
  $('newFileNote').textContent = notes[type] || '';
}

async function createNewFile() {
  let name = $('newFileName').value.trim();
  const type = $('newFileType').value;
  if (!name) {
    toast('Введите имя файла', 'err');
    return;
  }
  name = name.replace(/[\\/]/g, '');
  if (type === 'cpp' && !/\.(cpp|cc|cxx|c)$/i.test(name)) name += '.cpp';
  if (type === 'java' && !/\.java$/i.test(name)) name += '.java';
  if (type === 'csharp' && !/\.cs$/i.test(name)) name += '.cs';
  if (type.startsWith('masm') && !/\.asm$/i.test(name)) name += '.asm';
  if (type === 'txt' && !extOf(name)) name += '.txt';

  if (type === 'java') {
    const cls = javaClassName(name);
    if (baseName(name).replace(/\.java$/i, '') !== cls) {
      toast('Для Java имя файла должно быть допустимым именем класса (буквы, цифры, _), без дефисов', 'err', 6000);
      return;
    }
  }

  const full = `${state.settings.workspace.replace(/[\\/]$/, '')}\\${name}`;
  const content = templateFor(type, name);
  try {
    await api.createFile(full, content);
    await refreshTree();
    hideModal('newFileModal');
    await openFile(full);
    const detected = modeFor(full);
    if (detected) setMode(detected === 'masm64' ? type : detected);
    toast('Файл создан', 'ok');
  } catch (err) {
    toast(`Не удалось создать файл: ${err.message}`, 'err');
  }
}

/* ---------- справка ---------- */
function renderShortcuts() {
  const items = [
    ['Запустить (собрать и выполнить)', 'F5'],
    ['Только собрать', 'Ctrl + B'],
    ['Остановить', 'Shift + F5'],
    ['Сохранить файл', 'Ctrl + S'],
    ['Новый файл', 'Ctrl + N'],
    ['Открыть файл', 'Ctrl + O'],
    ['Открыть папку', 'Ctrl + Shift + O'],
    ['Закрыть вкладку', 'Ctrl + W'],
    ['Блок-схема по коду', 'Ctrl + Shift + D'],
    ['Свернуть/развернуть консоль', 'Ctrl + `'],
    ['Отправить ввод в программу', 'Enter'],
    ['Закрыть поток ввода (EOF)', 'Ctrl + D'],
    ['Справка', 'F1']
  ];
  const host = $('shortcuts');
  host.innerHTML = '';
  for (const [name, keys] of items) {
    const row = document.createElement('div');
    row.className = 'shortcut';
    const label = document.createElement('span');
    label.textContent = name;
    row.appendChild(label);
    const k = document.createElement('kbd');
    k.textContent = keys;
    row.appendChild(k);
    host.appendChild(row);
  }
}
function showHelp() {
  renderShortcuts();
  showModal('helpModal');
}

/* ---------- нижняя панель ---------- */
function toggleBottom(force) {
  const panel = $('bottomPanel');
  const collapsed = force === undefined ? !state.bottomCollapsed : force;
  state.bottomCollapsed = collapsed;
  panel.classList.toggle('collapsed', collapsed);
  $('btnToggleConsole').textContent = collapsed ? '▴' : '▾';
}

function setupResize() {
  const handle = $('resizeHandle');
  const panel = $('bottomPanel');
  let startY = 0;
  let startH = 0;
  handle.addEventListener('pointerdown', (e) => {
    if (state.bottomCollapsed) toggleBottom(false);
    startY = e.clientY;
    startH = panel.getBoundingClientRect().height;
    handle.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const next = Math.min(window.innerHeight - 220, Math.max(120, startH + (startY - ev.clientY)));
      panel.style.flexBasis = `${next}px`;
      panel.style.height = `${next}px`;
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
  });
}

/* ---------- привязка событий ---------- */
function wireEvents() {
  wireDiagramEvents();

  $('modeSelect').onchange = (e) => {
    const mode = e.target.value;
    setMode(mode, { persist: true });
    if (state.tests.target) state.tests.mode = mode;
  };

  $('btnRun').onclick = () => runActive(false);
  $('btnBuild').onclick = () => runActive(true);
  $('btnStop').onclick = () => stopRun();
  $('btnTests').onclick = () => {
    switchPanel('tests');
    if (state.tests.target) refreshTests();
  };
  $('btnDesign').onclick = () => openDesignModal();
  $('btnSaveDesign').onclick = () => saveDesignModal();
  $('btnDesignReset').onclick = () => resetDesignDraft();
  $('btnTools').onclick = () => openToolsModal();
  $('statusTool').onclick = () => openToolsModal();
  $('btnHelp').onclick = () => showHelp();

  $('btnNewFile').onclick = () => openNewFileModal();
  $('btnRefresh').onclick = () => refreshTree();
  $('workspacePath').onclick = () => openWorkspace();
  $('btnOpenFolder').onclick = () => openWorkspace();

  $('welcomeNew').onclick = () => openNewFileModal();
  $('welcomeOpen').onclick = () => openFileDialog();
  $('welcomeFolder').onclick = () => openWorkspace();

  $('btnSendInput').onclick = () => sendInput(false);
  $('consoleInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      sendInput(false);
    } else if (e.ctrlKey && (e.key === 'd' || e.key === 'D')) {
      e.preventDefault();
      sendInput(true);
    }
  });
  $('btnEof').onclick = () => sendInput(true);
  $('btnClearConsole').onclick = () => clearConsole();
  $('btnCopyConsole').onclick = async () => {
    try {
      await navigator.clipboard.writeText($('consoleOut').innerText);
      toast('Вывод скопирован', 'ok');
    } catch {
      toast('Не удалось скопировать', 'err');
    }
  };
  $('btnToggleConsole').onclick = () => toggleBottom();

  document.querySelectorAll('.panel-tab').forEach((b) => {
    b.onclick = () => switchPanel(b.dataset.panel);
  });

  $('btnRunTests').onclick = () => runTests(null);
  $('btnCreateTests').onclick = () => createTestsFile();
  $('btnOpenTests').onclick = () => openTestsJson();
  $('statusTests').onclick = () => switchPanel('tests');

  $('btnSaveTools').onclick = () => saveToolsModal();
  $('btnRecheck').onclick = () => recheckTools();
  $('btnInstall').onclick = () => installTools();

  $('newFileType').onchange = () => {
    $('newFileName').value = suggestFileName($('newFileType').value);
    updateNewFileNote();
  };
  $('btnCreateFile').onclick = () => createNewFile();
  $('newFileName').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') createNewFile();
  });

  document.querySelectorAll('[data-close]').forEach((b) => {
    b.onclick = () => hideModal(b.dataset.close);
  });
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('mousedown', (e) => {
      if (e.target === backdrop && backdrop.id !== 'confirmModal') {
        hideModal(backdrop.id);
      }
    });
  });

  window.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const key = (letter) =>
      (e.key && e.key.toLowerCase() === letter) || e.code === `Key${letter.toUpperCase()}`;
    const tag = (e.target && e.target.tagName) || '';
    const inField = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop:not([hidden])').forEach((m) => {
        if (m.id !== 'confirmModal') hideModal(m.id);
      });
      closeFileMenu();
      return;
    }
    if (e.key === 'F1') {
      e.preventDefault();
      showHelp();
      return;
    }
    if (state.diagram.open) {
      if (mod && key('s')) {
        e.preventDefault();
        saveDiagram(false);
      }
      return;
    }
    if (mod && e.shiftKey && key('d')) {
      e.preventDefault();
      openDiagram();
      return;
    }
    if (inField && !(e.key === 'F5' || (mod && key('s')))) return;
    if (e.key === 'F5' && e.shiftKey) {
      e.preventDefault();
      stopRun();
      return;
    }
    if (e.key === 'F5') {
      e.preventDefault();
      runActive(false);
      return;
    }
    if (mod && key('b')) {
      e.preventDefault();
      runActive(true);
      return;
    }
    if (mod && key('s')) {
      e.preventDefault();
      saveActive();
      return;
    }
    if (mod && key('n')) {
      e.preventDefault();
      openNewFileModal();
      return;
    }
    if (mod && e.shiftKey && key('o')) {
      e.preventDefault();
      openWorkspace();
      return;
    }
    if (mod && key('o')) {
      e.preventDefault();
      openFileDialog();
      return;
    }
    if (mod && key('w')) {
      e.preventDefault();
      if (state.active) closeTab(state.active);
      return;
    }
    if (mod && (e.key === '`' || e.code === 'Backquote')) {
      e.preventDefault();
      toggleBottom();
    }
  });

  window.addEventListener('resize', () => {
    if (state.editor) state.editor.layout();
  });
}

async function openWorkspace() {
  try {
    const res = await api.openWorkspace();
    if (!res) return;
    state.settings = res.settings;
    state.tree = res.tree;
    $('workspacePath').textContent = state.tree.path;
    $('workspacePath').title = state.tree.path;
    renderTree();
    toast('Папка проекта изменена', 'ok');
  } catch (err) {
    toast(`Не удалось открыть папку: ${err.message}`, 'err');
  }
}

async function openFileDialog() {
  try {
    const res = await api.pickFile();
    if (!res) return;
    const tab = await openFile(res.path);
    if (tab) toast(`Открыт ${baseName(res.path)}`, 'ok', 1500);
  } catch (err) {
    toast(`Не удалось открыть файл: ${err.message}`, 'err');
  }
}

/* ---------- инициализация ---------- */
async function boot() {
  wireBaseUi();
  try {
    const data = await api.init();
    state.settings = data.settings;
    state.detection = data.detection;
    state.tree = data.tree;
    state.isDev = !!data.isDev;
    $('workspacePath').textContent = state.tree.path || '';
    $('workspacePath').title = state.tree.path || '';
    document.title = `LabIDE ${data.appVersion || ''}`.trim();
    applyDesign(currentDesign());
    setMode(state.settings.defaultAsmMode || 'cpp');
    renderTree();
    updateToolStatusUi();
    renderProblems();
    renderTests();
    updateTestsStatus();

    await setupMonaco();

    wireEvents();
    setupResize();
    setMode('cpp');

    api.onProc(handleProcEvent);
    api.onInstall(handleInstallProgress);

    const last = state.settings.lastFile;
    if (last) {
      const exists = await api.readFile(last).then(() => true).catch(() => false);
      if (exists) {
        await openFile(last);
      }
    }
    updateToolStatusUi();

    const allOk = state.detection.langs.cpp.ok && state.detection.langs.java.ok && state.detection.langs.csharp.ok && state.detection.langs.masm64.ok;
    const attempted = localStorage.getItem('labide.autoinstall');
    if (!allOk && !attempted) {
      localStorage.setItem('labide.autoinstall', '1');
      toast('Не все инструменты найдены — запускаю установку', 'info', 6000);
      showModal('toolsModal');
      fillToolInputsFromSettings();
      renderToolGrid();
      setTimeout(() => installTools(), 350);
    }
  } catch (err) {
    console.error(err);
    toast(`Ошибка запуска: ${err.message}`, 'err', 10000);
  }
}

function wireBaseUi() {
  // Обработчики, не зависящие от Monaco, нужны сразу.
  $('statusTests').onclick = () => switchPanel('tests');
}

boot();
