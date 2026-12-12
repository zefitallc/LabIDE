'use strict';

// Построение блок-схемы по исходному коду (C/C++/Java).
// Модуль не зависит от Electron: принимает текст, возвращает Mermaid-описание.

const MANIPULATORS =
  /^(?:std::)?(?:endl|ends|flush|fixed|scientific|hex|dec|oct|left|right|internal|showpoint|noshowpoint|boolalpha|noboolalpha|showbase|uppercase|nouppercase|setw\s*\(.*\)|setprecision\s*\(.*\)|setfill\s*\(.*\))$/;

const TYPE_PREFIX = new RegExp(
  '^(?:const\\s+)?(?:unsigned\\s+|signed\\s+)?' +
    '(?:long\\s+long|long\\s+double|long|short|int|float|double|char|bool|string|std::string|wstring|auto|size_t|decimal|uint|ulong|ushort|sbyte|byte|object|dynamic|' +
    'String|boolean|var|let|final)\\b\\s+(.+)$',
  'i'
);

// ---------- лексические помощники ----------

export function stripComments(src) {
  let out = '';
  let i = 0;
  let state = 'code';
  const s = String(src || '');
  while (i < s.length) {
    const c = s[i];
    const n = s[i + 1];
    if (state === 'code') {
      if (c === '/' && n === '/') {
        state = 'line';
        i += 2;
        continue;
      }
      if (c === '/' && n === '*') {
        state = 'block';
        i += 2;
        continue;
      }
      if (c === '"') {
        state = 'str';
        out += c;
        i += 1;
        continue;
      }
      if (c === "'") {
        state = 'char';
        out += c;
        i += 1;
        continue;
      }
      out += c;
      i += 1;
    } else if (state === 'line') {
      if (c === '\n') {
        state = 'code';
        out += '\n';
      }
      i += 1;
    } else if (state === 'block') {
      if (c === '*' && n === '/') {
        state = 'code';
        i += 2;
      } else {
        if (c === '\n') out += '\n';
        i += 1;
      }
    } else if (state === 'str' || state === 'char') {
      out += c;
      if (c === '\\') {
        out += n || '';
        i += 2;
        continue;
      }
      if ((state === 'str' && c === '"') || (state === 'char' && c === "'")) state = 'code';
      i += 1;
    }
  }
  return out.replace(/^[ \t]*#.*$/gm, '');
}

function findMatching(src, start, open, close) {
  let depth = 0;
  for (let i = start; i < src.length; i += 1) {
    const c = src[i];
    if (c === '"' || c === "'") {
      const quote = c;
      i += 1;
      while (i < src.length) {
        if (src[i] === '\\') {
          i += 2;
          continue;
        }
        if (src[i] === quote) break;
        i += 1;
      }
      continue;
    }
    if (c === open) depth += 1;
    else if (c === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export function findMainBody(src) {
  const re = /\bmain\s*\(/gi;
  let m;
  while ((m = re.exec(src))) {
    const openParen = src.indexOf('(', m.index);
    if (openParen < 0) continue;
    const closeParen = findMatching(src, openParen, '(', ')');
    if (closeParen < 0) continue;
    let brace = closeParen + 1;
    while (brace < src.length && /\s/.test(src[brace])) brace += 1;
    // Пропускаем const/noexcept/throws и т.п.
    let guard = 0;
    while (brace < src.length && src[brace] !== '{' && guard < 120) {
      if (src[brace] === ';') break;
      brace += 1;
      guard += 1;
    }
    if (src[brace] !== '{') continue;
    const closeBrace = findMatching(src, brace, '{', '}');
    if (closeBrace < 0) continue;
    return src.slice(brace + 1, closeBrace);
  }
  return null;
}

function splitTopLevel(text, sep) {
  const out = [];
  let cur = '';
  let depth = 0;
  const s = String(text || '');
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (c === '"' || c === "'") {
      const quote = c;
      cur += c;
      i += 1;
      while (i < s.length) {
        cur += s[i];
        if (s[i] === '\\') {
          i += 1;
          if (i < s.length) cur += s[i];
        } else if (s[i] === quote) break;
        i += 1;
      }
      continue;
    }
    if (c === '(' || c === '[' || c === '{') depth += 1;
    else if (c === ')' || c === ']' || c === '}') depth -= 1;
    if (depth === 0 && s.startsWith(sep, i)) {
      out.push(cur);
      cur = '';
      i += sep.length - 1;
    } else {
      cur += c;
    }
  }
  out.push(cur);
  return out;
}

function collapse(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripOuterParens(text) {
  let s = String(text || '').trim();
  while (s.startsWith('(') && s.endsWith(')')) {
    const end = findMatching(s, 0, '(', ')');
    if (end !== s.length - 1) break;
    s = s.slice(1, -1).trim();
  }
  return s;
}

function cleanCond(text) {
  let s = collapse(stripOuterParens(text));
  s = s.replace(/&&/g, ' и ').replace(/\|\|/g, ' или ');
  s = s.replace(/!(?!=)\s*/g, 'не ');
  s = s.replace(/std::/g, '');
  s = s.replace(/\s+/g, ' ').trim();
  return s.length > 140 ? `${s.slice(0, 137)}…` : s;
}

function unquote(str) {
  const s = String(str || '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    const body = s.slice(1, -1);
    return body
      .replace(/\\n/g, ' ')
      .replace(/\\t/g, ' ')
      .replace(/\\r/g, '')
      .replace(/\\"/g, '"')
      .replace(/\\'/g, "'")
      .replace(/\\\\/g, '\\');
  }
  return null;
}

function isStringLiteral(str) {
  const s = String(str || '').trim();
  return (s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"));
}

function cleanExpr(expr) {
  return collapse(String(expr || '').replace(/std::/g, '').replace(/this\s*->\s*/g, ''));
}

function exprPartsToText(parts) {
  const chunks = [];
  for (const raw of parts) {
    const p = String(raw || '').trim();
    if (!p || MANIPULATORS.test(p)) continue;
    if (isStringLiteral(p)) chunks.push(unquote(p));
    else chunks.push(cleanExpr(p));
  }
  return chunks.join('').replace(/\s+/g, ' ').trim();
}

function parseCallArgs(inner) {
  return splitTopLevel(inner, ',')
    .map((x) => x.trim())
    .filter(Boolean);
}

function printfToText(inner) {
  const args = parseCallArgs(inner);
  if (!args.length) return '';
  const format = isStringLiteral(args[0]) ? unquote(args[0]) : '';
  const rest = args.slice(1).map((a) => cleanExpr(a));
  let idx = 0;
  const filled = format.replace(/%[-+ 0#]*\d*(?:\.\d+)?[hlL]*[diouxXeEfgGcs]/g, (m) => {
    if (m === '%%') return '%';
    const value = rest[idx] !== undefined ? rest[idx] : '';
    idx += 1;
    return value;
  });
  const tail = rest.slice(idx);
  const text = `${filled}${tail.length ? ` ${tail.join(', ')}` : ''}`.trim();
  return text;
}

function stripAddress(arg) {
  return cleanExpr(String(arg || '').replace(/^\s*&\s*/, ''));
}

// Ищет «=» на верхнем уровне (не ==, <=, >=, += и т.п.). Возвращает [левая, правая] или null.
function splitAssign(text) {
  const s = String(text || '');
  let depth = 0;
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (c === '"' || c === "'") {
      const quote = c;
      i += 1;
      while (i < s.length) {
        if (s[i] === '\\') {
          i += 2;
          continue;
        }
        if (s[i] === quote) break;
        i += 1;
      }
      continue;
    }
    if (c === '(' || c === '[' || c === '{') depth += 1;
    else if (c === ')' || c === ']' || c === '}') depth -= 1;
    else if (c === '=' && depth === 0) {
      const prev = s[i - 1] || '';
      const next = s[i + 1] || '';
      if (next === '=' || '=!<>+-*/%&|^'.includes(prev)) continue;
      return [s.slice(0, i), s.slice(i + 1)];
    }
  }
  return null;
}

// Выражение целиком является вызовом функции: foo(...), obj.method(...), std::sort(...).
function isFunctionCall(expr) {
  const t = collapse(expr).replace(/;$/, '');
  if (!t) return false;
  if (/^(?:new|delete|sizeof|typeid|static_cast|reinterpret_cast|const_cast|dynamic_cast)\b/.test(t)) return false;
  const head = /^[A-Za-z_$][\w$]*(?:\s*(?:\.|->|::)\s*[A-Za-z_$][\w$]*)*\s*(?:<[^()]*>)?\s*\(/.exec(t);
  if (!head) return false;
  const open = t.indexOf('(', head[0].length - 1);
  if (open < 0) return false;
  return findMatching(t, open, '(', ')') === t.length - 1;
}

// ---------- разбор простых операторов ----------

function classifySimple(text, lang) {
  const stmt = collapse(text);
  if (!stmt) return { kind: 'skip' };

  if (/^(?:std::)?system\s*\(/i.test(stmt)) return { kind: 'skip' };
  if (/^(?:std::)?srand\s*\(/i.test(stmt)) return { kind: 'skip' };
  if (/^(?:std::)?ios\s*::\s*sync_with_stdio/i.test(stmt)) return { kind: 'skip' };
  if (/^(?:setlocale|locale::global)\s*\(/i.test(stmt)) return { kind: 'skip' };
  if (/^(?:System\.)?Console\.(?:OutputEncoding|InputEncoding)\s*=/i.test(stmt)) return { kind: 'skip' };

  // Ввод C++
  let m = /^(?:std::)?cin\s*>>\s*([\s\S]+)$/i.exec(stmt);
  if (m) {
    const vars = splitTopLevel(m[1], '>>')
      .map((v) => cleanExpr(v))
      .filter(Boolean);
    if (vars.length) return { kind: 'in', text: `Ввод: ${vars.join(', ')}` };
    return { kind: 'skip' };
  }
  m = /^(?:std::)?getline\s*\(\s*(?:std::)?cin\s*,\s*([^)]+)\)/i.exec(stmt);
  if (m) return { kind: 'in', text: `Ввод: ${cleanExpr(m[1])}` };

  // Ввод C
  m = /^(?:scanf|std::scanf|fscanf\s*\(\s*stdin\s*,)\s*\(([\s\S]*)\)$/i.exec(stmt);
  if (m) {
    const args = parseCallArgs(m[1]);
    const vars = args.slice(1).map(stripAddress).filter(Boolean);
    if (vars.length) return { kind: 'in', text: `Ввод: ${vars.join(', ')}` };
    return { kind: 'skip' };
  }

  // Ввод Java
  m = /^(.*?)=\s*[A-Za-z_$][\w$]*\s*\.\s*next\w*\s*\(\s*\)/i.exec(stmt);
  if (m) {
    const left = m[1].trim();
    const varMatch = /([A-Za-z_$][\w$]*)\s*$/.exec(left);
    if (varMatch) return { kind: 'in', text: `Ввод: ${varMatch[1]}` };
    return { kind: 'skip' };
  }
  if (/^[A-Za-z_$][\w$]*\s+[A-Za-z_$][\w$]*\s*=\s*new\s+Scanner\b/i.test(stmt)) return { kind: 'skip' };

  // Вывод C++
  m = /^(?:std::)?cout\s*<<\s*([\s\S]+)$/i.exec(stmt);
  if (m) {
    const txt = exprPartsToText(splitTopLevel(m[1], '<<'));
    if (txt) return { kind: 'out', text: `Вывод: ${txt}` };
    return { kind: 'skip' };
  }

  // Вывод C
  m = /^(?:std::)?(?:printf|puts)\s*\(([\s\S]*)\)$/i.exec(stmt);
  if (m) {
    const txt = printfToText(m[1]);
    if (txt) return { kind: 'out', text: `Вывод: ${txt}` };
    return { kind: 'skip' };
  }

  // Ввод C#
  if (/(?:System\.)?Console\.(?:ReadLine|Read|ReadKey)\s*\(/i.test(stmt)) {
    const eq = stmt.indexOf('=');
    if (eq > 0) {
      const left = stmt.slice(0, eq).trim();
      const v = /([A-Za-z_$][\w$]*)\s*$/.exec(left);
      if (v) return { kind: 'in', text: `Ввод: ${v[1]}` };
    }
    return { kind: 'skip' };
  }

  // Вывод C#
  m = /^(?:System\.)?Console\.(?:WriteLine|Write)\s*\(([\s\S]*)\)$/i.exec(stmt);
  if (m) {
    const inner = m[1].trim();
    const txt = exprPartsToText(splitTopLevel(inner, '+'));
    return { kind: 'out', text: `Вывод:${txt ? ` ${txt}` : ''}` };
  }

  // Вывод Java
  m = /^System\.out\.(?:print|println|printf)\s*\(([\s\S]*)\)$/i.exec(stmt);
  if (m) {
    const inner = m[1].trim();
    const txt = exprPartsToText(splitTopLevel(inner, '+'));
    return { kind: 'out', text: `Вывод:${txt ? ` ${txt}` : ''}` };
  }

  // Объявления: без инициализации пропускаем, с инициализацией показываем присваивание
  const decl = TYPE_PREFIX.exec(stmt);
  const declRest = decl ? decl[1].trim() : '';
  const expr = decl ? declRest : stmt;

  // Вызов функции: j = minIdx(...), obj.method(...), sort(a, a + n);
  const assignment = splitAssign(expr);
  const callPart = assignment ? assignment[1] : decl ? '' : expr;
  if (callPart && isFunctionCall(callPart)) {
    return { kind: 'func', text: cleanExpr(expr) };
  }

  if (decl) {
    if (declRest.includes('=')) {
      return { kind: 'process', text: cleanExpr(declRest) };
    }
    return { kind: 'skip' };
  }

  if (/^(?:using|typedef|import|package|#)/i.test(stmt)) return { kind: 'skip' };

  return { kind: 'process', text: cleanExpr(stmt) };
}

// ---------- синтаксический разбор ----------

class Parser {
  constructor(src) {
    this.s = String(src || '');
    this.i = 0;
  }

  eof() {
    return this.i >= this.s.length;
  }

  skipWs() {
    while (!this.eof() && /\s/.test(this.s[this.i])) this.i += 1;
  }

  startsWithWord(word) {
    this.skipWs();
    const rest = this.s.slice(this.i);
    const m = new RegExp(`^${word}\\b`).exec(rest);
    return !!m;
  }

  readWord() {
    this.skipWs();
    const m = /^[A-Za-z_$][\w$]*/.exec(this.s.slice(this.i));
    if (!m) return '';
    this.i += m[0].length;
    return m[0];
  }

  readParen() {
    this.skipWs();
    if (this.s[this.i] !== '(') {
      const idx = this.s.indexOf('(', this.i);
      if (idx < 0) throw new Error('Ожидалась «(»');
      this.i = idx;
    }
    const end = findMatching(this.s, this.i, '(', ')');
    if (end < 0) throw new Error('Не закрыта скобка «(»');
    const inner = this.s.slice(this.i + 1, end);
    this.i = end + 1;
    return inner;
  }

  readUntilSemicolon() {
    let depth = 0;
    let i = this.i;
    for (; i < this.s.length; i += 1) {
      const c = this.s[i];
      if (c === '"' || c === "'") {
        const quote = c;
        i += 1;
        while (i < this.s.length) {
          if (this.s[i] === '\\') {
            i += 2;
            continue;
          }
          if (this.s[i] === quote) break;
          i += 1;
        }
        continue;
      }
      if (c === '(' || c === '[' || c === '{') depth += 1;
      else if (c === ')' || c === ']' || c === '}') depth -= 1;
      else if (c === ';' && depth === 0) break;
    }
    const text = this.s.slice(this.i, i);
    this.i = i < this.s.length ? i + 1 : i;
    return text;
  }

  asBlock(node) {
    if (!node) return { type: 'block', items: [] };
    if (node.type === 'block') return node;
    return { type: 'block', items: [node] };
  }

  parseBlock(stopAtBrace) {
    const items = [];
    while (!this.eof()) {
      this.skipWs();
      if (this.eof()) break;
      if (stopAtBrace && this.s[this.i] === '}') {
        this.i += 1;
        break;
      }
      if (this.s[this.i] === ';') {
        this.i += 1;
        continue;
      }
      const before = this.i;
      const st = this.parseStatement();
      if (!st) {
        this.i = Math.max(this.i, before + 1);
        continue;
      }
      items.push(st);
    }
    return { type: 'block', items };
  }

  parseStatement() {
    this.skipWs();
    if (this.eof()) return null;
    if (this.s[this.i] === '{') {
      this.i += 1;
      return this.parseBlock(true);
    }
    const save = this.i;
    const word = this.readWord();
    if (!word) {
      this.i = save;
      const simple = this.readUntilSemicolon();
      return simple.trim() ? { type: 'simple', text: simple } : null;
    }
    const lower = word.toLowerCase();
    if (lower === 'if') return this.parseIf();
    if (lower === 'while') {
      const cond = this.readParen();
      const body = this.asBlock(this.parseStatement());
      return { type: 'while', cond, body };
    }
    if (lower === 'for') return this.parseFor();
    if (lower === 'foreach') {
      const header = this.readParen();
      const body = this.asBlock(this.parseStatement());
      return { type: 'while', cond: `foreach (${header})`, body };
    }
    if (lower === 'do') return this.parseDo();
    if (lower === 'switch') return this.parseSwitch();
    if (lower === 'return') {
      const text = this.readUntilSemicolon();
      return { type: 'return', text: text.trim() };
    }
    if (lower === 'break') {
      this.readUntilSemicolon();
      return { type: 'break' };
    }
    if (lower === 'continue') {
      this.readUntilSemicolon();
      return { type: 'continue' };
    }

    this.i = save;
    const simple = this.readUntilSemicolon();
    return simple.trim() ? { type: 'simple', text: simple } : null;
  }

  parseIf() {
    const cond = this.readParen();
    const thenBlock = this.asBlock(this.parseStatement());
    let elseBlock = null;
    this.skipWs();
    if (/^else\b/.test(this.s.slice(this.i))) {
      this.i += 4;
      elseBlock = this.asBlock(this.parseStatement());
    }
    return { type: 'if', cond, then: thenBlock, else: elseBlock };
  }

  parseFor() {
    const inner = this.readParen();
    const parts = splitTopLevel(inner, ';');
    const init = (parts[0] || '').trim();
    const cond = (parts[1] || '').trim();
    const inc = (parts[2] || '').trim();
    const body = this.asBlock(this.parseStatement());
    return { type: 'for', init, cond, inc, body };
  }

  parseDo() {
    const body = this.asBlock(this.parseStatement());
    this.skipWs();
    if (/^while\b/.test(this.s.slice(this.i))) this.i += 5;
    const cond = this.readParen();
    this.skipWs();
    if (this.s[this.i] === ';') this.i += 1;
    return { type: 'do', cond, body };
  }

  parseSwitch() {
    const expr = this.readParen();
    this.skipWs();
    if (this.s[this.i] !== '{') throw new Error('Ожидалась «{» после switch');
    const end = findMatching(this.s, this.i, '{', '}');
    if (end < 0) throw new Error('Не закрыта «{» в switch');
    const content = this.s.slice(this.i + 1, end);
    this.i = end + 1;
    return { type: 'switch', expr, cases: parseSwitchCases(content) };
  }
}

function parseSwitchCases(content) {
  const marks = [];
  let depth = 0;
  for (let i = 0; i < content.length; i += 1) {
    const c = content[i];
    if (c === '"' || c === "'") {
      const quote = c;
      i += 1;
      while (i < content.length) {
        if (content[i] === '\\') {
          i += 2;
          continue;
        }
        if (content[i] === quote) break;
        i += 1;
      }
      continue;
    }
    if (c === '{' || c === '(' || c === '[') depth += 1;
    else if (c === '}' || c === ')' || c === ']') depth -= 1;
    if (depth !== 0) continue;
    const rest = content.slice(i);
    const before = content[i - 1];
    if (before && !/[\s;{}]/.test(before)) continue;
    let m = /^case\b([\s\S]*?):/.exec(rest);
    if (m) {
      marks.push({ label: m[1].trim(), start: i + m[0].length });
      i += m[0].length - 1;
      continue;
    }
    m = /^default\s*:/.exec(rest);
    if (m) {
      marks.push({ label: 'default', start: i + m[0].length });
      i += m[0].length - 1;
    }
  }
  const cases = [];
  for (let idx = 0; idx < marks.length; idx += 1) {
    const mark = marks[idx];
    const end = idx + 1 < marks.length ? marks[idx + 1].start - (marks[idx + 1].label === 'default' ? 0 : 0) : content.length;
    // Обрезаем кусок так, чтобы не включать следующий case/default.
    let sliceEnd = end;
    if (idx + 1 < marks.length) {
      const nextIdx = content.lastIndexOf('case', marks[idx + 1].start);
      const nextDef = content.lastIndexOf('default', marks[idx + 1].start);
      const cut = Math.max(nextIdx, nextDef);
      if (cut > mark.start) sliceEnd = cut;
    }
    const bodySrc = content.slice(mark.start, sliceEnd);
    const block = new Parser(bodySrc).parseBlock(false);
    cases.push({ label: mark.label === 'default' ? 'по умолчанию' : mark.label, body: block });
  }
  return cases;
}

// ---------- генерация Mermaid ----------

function sanitizeLabel(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '#quot;')
    .replace(/\s+/g, ' ')
    .trim();
}

function shapeForKind(kind) {
  if (kind === 'in' || kind === 'out') return 'io';
  if (kind === 'func') return 'function';
  return 'process';
}

function classForShape(shape) {
  if (shape === 'io') return 'io';
  if (shape === 'function') return 'func';
  return 'proc';
}

class DiagramBuilder {
  constructor() {
    this.lines = ['flowchart TD'];
    this.classes = [];
    this.count = 0;
    this.nodes = 0;
    this.decisions = 0;
    this.loops = 0;
    this.io = 0;
    this.graphNodes = [];
    this.graphEdges = [];
  }

  node(shape, text, cls) {
    const id = `n${this.count++}`;
    const t = sanitizeLabel(text);
    let line;
    if (shape === 'stadium') line = `  ${id}(["${t}"])`;
    else if (shape === 'io') line = `  ${id}[/"${t}"/]`;
    else if (shape === 'decision') line = `  ${id}{"${t}"}`;
    else if (shape === 'function') line = `  ${id}[["${t}"]]`;
    else line = `  ${id}["${t}"]`;
    this.lines.push(line);
    if (cls) this.classes.push(`  class ${id} ${cls};`);
    this.nodes += 1;
    if (shape === 'decision') this.decisions += 1;
    if (shape === 'io') this.io += 1;
    const kind = shape === 'stadium' ? 'terminator' : shape === 'io' ? 'io' : shape === 'decision' ? 'decision' : shape === 'function' ? 'function' : 'process';
    this.graphNodes.push({ id, shape: kind, text: String(text || '') });
    return id;
  }

  edge(from, to, label) {
    if (!from || !to) return;
    const lab = label ? `|${sanitizeLabel(label)}|` : '';
    this.lines.push(`  ${from} -->${lab} ${to}`);
    this.graphEdges.push({
      id: `e${this.graphEdges.length}`,
      from,
      to,
      label: String(label || '')
    });
  }

  finish() {
    const lines = [...this.lines];
    if (this.classes.length) {
      lines.push('  classDef startEnd fill:#12262b,stroke:#4fd1c5,stroke-width:2px,color:#dbe5f2;');
      lines.push('  classDef io fill:#1a2433,stroke:#7c9cff,stroke-width:1.5px,color:#dbe5f2;');
      lines.push('  classDef proc fill:#141d2b,stroke:#3a5474,stroke-width:1.5px,color:#dbe5f2;');
      lines.push('  classDef func fill:#12251f,stroke:#4ade80,stroke-width:1.5px,color:#dbe5f2;');
      lines.push('  classDef dec fill:#2a2136,stroke:#a78bfa,stroke-width:1.5px,color:#dbe5f2;');
      lines.push(...this.classes);
    }
    return {
      mermaid: lines.join('\n'),
      stats: {
        nodes: this.nodes,
        decisions: this.decisions,
        loops: this.loops,
        io: this.io
      },
      graph: {
        nodes: this.graphNodes.map((n) => ({ ...n })),
        edges: this.graphEdges.map((e) => ({ ...e }))
      }
    };
  }
}

function connect(builder, entries, to, labelOverride) {
  for (const e of entries) {
    builder.edge(e.from, to, labelOverride !== undefined ? labelOverride : e.label);
  }
}

function buildDiagram(items) {
  const b = new DiagramBuilder();
  const start = b.node('stadium', 'Начало', 'startEnd');
  const end = b.node('stadium', 'Конец', 'startEnd');
  const ctx = { end, loops: [], switchDepth: 0 };

  const emitBlock = (block, entries) => {
    let current = entries;
    const list = block && block.items ? block.items : [];
    for (const item of list) {
      if (!current.length) return [];
      current = emitItem(item, current);
    }
    return current;
  };

  const emitItem = (item, entries) => {
    if (item.type === 'simple') {
      const cls = classifySimple(item.text);
      if (cls.kind === 'skip') return entries;
      const shape = shapeForKind(cls.kind);
      const node = b.node(shape, cls.text, classForShape(shape));
      connect(b, entries, node);
      return [{ from: node }];
    }
    if (item.type === 'return') {
      connect(b, entries, ctx.end);
      return [];
    }
    if (item.type === 'break') {
      if (ctx.switchDepth > 0) return [];
      const loop = ctx.loops[ctx.loops.length - 1];
      if (loop) loop.breaks.push(...entries);
      return [];
    }
    if (item.type === 'continue') {
      const loop = ctx.loops[ctx.loops.length - 1];
      if (loop) loop.continues.push(...entries);
      return [];
    }
    if (item.type === 'block') return emitBlock(item, entries);
    if (item.type === 'if') {
      const cond = b.node('decision', cleanCond(item.cond), 'dec');
      connect(b, entries, cond);
      const thenExits = emitBlock(item.then, [{ from: cond, label: 'да' }]);
      const elseExits = item.else
        ? emitBlock(item.else, [{ from: cond, label: 'нет' }])
        : [{ from: cond, label: 'нет' }];
      return [...thenExits, ...elseExits];
    }
    if (item.type === 'while') {
      const cond = b.node('decision', cleanCond(item.cond), 'dec');
      b.loops += 1;
      connect(b, entries, cond);
      const frame = { breaks: [], continues: [] };
      ctx.loops.push(frame);
      const bodyExits = emitBlock(item.body, [{ from: cond, label: 'да' }]);
      ctx.loops.pop();
      for (const e of [...bodyExits, ...frame.continues]) b.edge(e.from, cond);
      return [...frame.breaks, { from: cond, label: 'нет' }];
    }
    if (item.type === 'for') {
      let current = entries;
      if (item.init) {
        const cls = classifySimple(item.init);
        if (cls.kind !== 'skip') {
          const shape = shapeForKind(cls.kind);
          const initNode = b.node(shape, cls.text, classForShape(shape));
          connect(b, current, initNode);
          current = [{ from: initNode }];
        }
      }
      const condText = item.cond ? cleanCond(item.cond) : 'условие';
      const cond = b.node('decision', condText, 'dec');
      b.loops += 1;
      connect(b, current, cond);
      const frame = { breaks: [], continues: [] };
      ctx.loops.push(frame);
      const bodyExits = emitBlock(item.body, [{ from: cond, label: 'да' }]);
      ctx.loops.pop();
      let incNode = null;
      if (item.inc) {
        const cls = classifySimple(item.inc);
        if (cls.kind !== 'skip') {
          const shape = shapeForKind(cls.kind);
          incNode = b.node(shape, cls.text, classForShape(shape));
        }
      }
      if (incNode) {
        for (const e of [...bodyExits, ...frame.continues]) b.edge(e.from, incNode);
        b.edge(incNode, cond);
      } else {
        for (const e of [...bodyExits, ...frame.continues]) b.edge(e.from, cond);
      }
      return [...frame.breaks, { from: cond, label: 'нет' }];
    }
    if (item.type === 'do') {
      const firstIndex = b.count;
      const bodyExits = emitBlock(item.body, entries);
      const cond = b.node('decision', cleanCond(item.cond), 'dec');
      b.loops += 1;
      const frame = { breaks: [], continues: [] };
      ctx.loops.push(frame);
      for (const e of [...bodyExits, ...frame.continues]) b.edge(e.from, cond);
      ctx.loops.pop();
      const firstNode = `n${firstIndex}`;
      b.edge(cond, firstNode, 'да');
      return [...frame.breaks, { from: cond, label: 'нет' }];
    }
    if (item.type === 'switch') {
      const cond = b.node('decision', `switch (${cleanExpr(item.expr)})`, 'dec');
      connect(b, entries, cond);
      ctx.switchDepth += 1;
      const exits = [];
      for (const c of item.cases || []) {
        const caseExits = emitBlock(c.body, [{ from: cond, label: c.label }]);
        exits.push(...caseExits);
      }
      ctx.switchDepth -= 1;
      if (!(item.cases || []).some((c) => c.label === 'по умолчанию')) {
        exits.push({ from: cond, label: 'иначе' });
      }
      return exits;
    }
    return entries;
  };

  const exits = emitBlock({ type: 'block', items }, [{ from: start }]);
  for (const e of exits) b.edge(e.from, ctx.end, e.label);
  return b.finish();
}

// ---------- публичный API ----------

export function generateFlowchart(source, options = {}) {
  const lang = String(options.lang || '').toLowerCase();
  if (lang === 'asm' || /\.asm$/i.test(options.file || '')) {
    return {
      ok: false,
      error: 'Блок-схемы строятся для C/C++ и Java. Для MASM схема не поддерживается.'
    };
  }
  const clean = stripComments(source);
  const body = findMainBody(clean);
  if (!body) {
    return {
      ok: false,
      error:
        'Не удалось найти main(). Убедитесь, что в файле есть функция main() с телом в фигурных скобках (C/C++) или public static void main (Java).'
    };
  }
  let items;
  try {
    items = new Parser(body).parseBlock(false).items;
  } catch (err) {
    return { ok: false, error: `Ошибка разбора кода: ${err.message}` };
  }
  if (!items.length) {
    return { ok: false, error: 'В теле main() не найдено операторов для схемы.' };
  }
  try {
    const built = buildDiagram(items);
    return { ok: true, mermaid: built.mermaid, stats: built.stats, graph: built.graph };
  } catch (err) {
    return { ok: false, error: `Не удалось построить схему: ${err.message}` };
  }
}

export { classifySimple, cleanCond };
