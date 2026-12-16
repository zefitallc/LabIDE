'use strict';

// Интерактивный редактор блок-схем (SVG) в духе draw.io:
// перемещение блоков, добавление/удаление, соединение стрелками,
// редактирование текста, масштаб, экспорт SVG/PNG с тёмной темой.

const NS = 'http://www.w3.org/2000/svg';
const GRID = 8;

export const DIAGRAM_COLORS = {
  bg: '#0b111a',
  text: '#dbe5f2',
  accent: '#4fd1c5',
  edge: '#7c9cff',
  label: '#9aabc2',
  terminator: { fill: '#12262b', stroke: '#4fd1c5' },
  io: { fill: '#1a2433', stroke: '#7c9cff' },
  process: { fill: '#141d2b', stroke: '#3a5474' },
  decision: { fill: '#2a2136', stroke: '#a78bfa' },
  hexagon: { fill: '#2a2416', stroke: '#fbbf24' },
  function: { fill: '#12251f', stroke: '#4ade80' }
};

const SHAPE_SIZES = {
  terminator: { w: 130, h: 48 },
  process: { w: 180, h: 56 },
  io: { w: 200, h: 58 },
  decision: { w: 150, h: 104 },
  hexagon: { w: 180, h: 66 },
  function: { w: 210, h: 58 }
};

// Предопределённый процесс (функция): прямоугольник с двумя вертикальными линиями.
const NODE_SHAPES = ['terminator', 'io', 'decision', 'process', 'hexagon', 'function'];

const SIDES = ['top', 'right', 'bottom', 'left'];
const MONO = { stroke: '#000000', text: '#000000', fill: 'none' };

const DEFAULT_TEXT = {
  terminator: 'Начало',
  process: 'Действие',
  io: 'Ввод / вывод',
  decision: 'Условие?',
  hexagon: 'Цикл',
  function: 'Функция'
};

let measureCtx = null;
function measureText(text, font) {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
}

function svgEl(tag, attrs) {
  const el = document.createElementNS(NS, tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === null || value === undefined) continue;
      el.setAttribute(key, String(value));
    }
  }
  return el;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function snap(v) {
  return Math.round(v / GRID) * GRID;
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

function wrapLines(text, maxWidth, font) {
  const paragraphs = String(text ?? '').split('\n');
  const out = [];
  const pushWord = (word) => {
    if (!word) return;
    let rest = word;
    while (rest) {
      let lo = 1;
      let hi = rest.length;
      let fit = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (measureText(rest.slice(0, mid), font) <= maxWidth) {
          fit = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      if (fit <= 0) fit = 1;
      out.push(rest.slice(0, fit));
      rest = rest.slice(fit);
    }
  };
  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) {
      out.push('');
      continue;
    }
    let line = '';
    for (const word of words) {
      const test = line ? `${line} ${word}` : word;
      if (measureText(test, font) <= maxWidth) {
        line = test;
      } else {
        if (line) out.push(line);
        if (measureText(word, font) > maxWidth) {
          pushWord(word);
          line = out.pop() || '';
        } else {
          line = word;
        }
      }
    }
    if (line) out.push(line);
  }
  return out;
}

function fitNodeText(text, node, maxWidth, maxHeight) {
  const sizes = [14, 13.5, 13, 12, 11, 10];
  let best = null;
  for (const size of sizes) {
    const font = `600 ${size}px "Segoe UI", "Inter", sans-serif`;
    const lines = wrapLines(text, maxWidth, font);
    const lineHeight = Math.round(size * 1.28);
    const total = lines.length * lineHeight;
    best = { lines, size, lineHeight, font, total };
    if (total <= maxHeight && lines.every((l) => measureText(l, font) <= maxWidth)) break;
  }
  const maxLines = Math.max(1, Math.floor(maxHeight / best.lineHeight));
  if (best.lines.length > maxLines) {
    best.lines = best.lines.slice(0, maxLines);
    const last = best.lines[best.lines.length - 1] || '';
    best.lines[best.lines.length - 1] = `${last.replace(/\s+$/, '')}…`;
  }
  return best;
}

function pointsToPath(points, radius = 10) {
  if (!points || points.length < 2) return '';
  const pts = points.map((p) => ({ x: p.x, y: p.y }));
  let d = `M ${round1(pts[0].x)} ${round1(pts[0].y)}`;
  for (let i = 1; i < pts.length - 1; i += 1) {
    const prev = pts[i - 1];
    const cur = pts[i];
    const next = pts[i + 1];
    const lenIn = Math.hypot(cur.x - prev.x, cur.y - prev.y);
    const lenOut = Math.hypot(next.x - cur.x, next.y - cur.y);
    if (lenIn < 0.5 || lenOut < 0.5) {
      d += ` L ${round1(cur.x)} ${round1(cur.y)}`;
      continue;
    }
    const r = Math.min(radius, lenIn / 2, lenOut / 2);
    const inX = cur.x - ((cur.x - prev.x) / lenIn) * r;
    const inY = cur.y - ((cur.y - prev.y) / lenIn) * r;
    const outX = cur.x + ((next.x - cur.x) / lenOut) * r;
    const outY = cur.y + ((next.y - cur.y) / lenOut) * r;
    d += ` L ${round1(inX)} ${round1(inY)}`;
    d += ` Q ${round1(cur.x)} ${round1(cur.y)} ${round1(outX)} ${round1(outY)}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${round1(last.x)} ${round1(last.y)}`;
  return d;
}

function orthogonalizePolyline(points) {
  if (!points || points.length < 2) return points || [];
  const out = [points[0]];
  for (let i = 1; i < points.length; i += 1) {
    const a = out[out.length - 1];
    const b = points[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (Math.abs(dx) < 0.5 || Math.abs(dy) < 0.5) {
      if (Math.hypot(dx, dy) > 0.5) out.push(b);
      continue;
    }
    let horizontalFirst;
    if (out.length >= 2) {
      const prev = out[out.length - 2];
      const pdx = a.x - prev.x;
      const pdy = a.y - prev.y;
      horizontalFirst = Math.abs(pdx) >= Math.abs(pdy);
    } else {
      horizontalFirst = Math.abs(dx) >= Math.abs(dy);
    }
    const corner = horizontalFirst ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
    if (Math.hypot(corner.x - a.x, corner.y - a.y) > 0.5) out.push(corner);
    if (Math.hypot(b.x - corner.x, b.y - corner.y) > 0.5) out.push(b);
  }
  return simplifyPolyline(out);
}

function simplifyPolyline(points) {  if (!points || points.length < 3) return points || [];
  const out = [points[0]];
  for (let i = 1; i < points.length; i += 1) {
    const p = points[i];
    while (out.length >= 2) {
      const a = out[out.length - 2];
      const b = out[out.length - 1];
      const cross = (b.x - a.x) * (p.y - b.y) - (b.y - a.y) * (p.x - b.x);
      const dot = (b.x - a.x) * (p.x - b.x) + (b.y - a.y) * (p.y - b.y);
      if (Math.abs(cross) < 0.5 && dot > 0) {
        out.pop();
      } else {
        break;
      }
    }
    out.push(p);
  }
  return out;
}

function projectOnPolyline(points, point) {
  if (!points || points.length === 0) return { x: point.x, y: point.y, index: 0 };
  if (points.length === 1) return { x: points[0].x, y: points[0].y, index: 0 };
  let best = { x: points[0].x, y: points[0].y, index: 0, dist: Infinity };
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    let t = len2 ? ((point.x - a.x) * dx + (point.y - a.y) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const x = a.x + dx * t;
    const y = a.y + dy * t;
    const dist = Math.hypot(point.x - x, point.y - y);
    if (dist < best.dist) best = { x, y, index: i - 1, dist };
  }
  return best;
}

function pointAtFraction(points, fraction) {  if (!points || points.length === 0) return { x: 0, y: 0 };
  if (points.length === 1) return { ...points[0] };
  const lengths = [];
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    const len = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    lengths.push(len);
    total += len;
  }
  if (total === 0) return { ...points[0] };
  let target = total * fraction;
  for (let i = 0; i < lengths.length; i += 1) {
    if (target <= lengths[i] || i === lengths.length - 1) {
      const t = lengths[i] ? target / lengths[i] : 0;
      return {
        x: points[i].x + (points[i + 1].x - points[i].x) * t,
        y: points[i].y + (points[i + 1].y - points[i].y) * t
      };
    }
    target -= lengths[i];
  }
  return { ...points[points.length - 1] };
}

// Позиция точки на ломаной в долях от 0 до 1 — для перемещения подписи стрелки.
function fractionOnPolyline(points, point) {
  if (!points || points.length < 2) return 0.5;
  const projected = projectOnPolyline(points, point);
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  if (!total) return 0.5;
  let passed = 0;
  for (let i = 1; i <= projected.index; i += 1) {
    passed += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  const from = points[projected.index];
  passed += Math.hypot(projected.x - from.x, projected.y - from.y);
  return passed / total;
}

export class DiagramEditor {
  constructor(host, options = {}) {
    this.host = host;
    this.onChange = options.onChange || (() => {});
    this.onSelection = options.onSelection || (() => {});
    this.onError = options.onError || (() => {});
    this.onView = options.onView || (() => {});
    this.arrowsOnTop = options.arrowsOnTop !== false;
    this.orthogonal = options.orthogonal !== false;
    this.enabled = true;
    this.graph = { nodes: [], edges: [] };
    this.view = { x: 40, y: 40, scale: 1 };
    this.selection = null;
    this.history = [];
    this.future = [];
    this.historyLimit = 80;
    this.uid = 1;
    this.drag = null;
    this.pending = null;
    this.editOverlay = null;
    this.contextMenu = null;
    this._menuOutside = (e) => {
      if (this.contextMenu && !this.contextMenu.contains(e.target)) this._closeContextMenu();
    };
    this._frame = 0;
    this._build();
    this._bind();
  }

  // ---------- построение DOM ----------

  _build() {
    this.svg = svgEl('svg', {
      class: 'diagram-svg',
      tabindex: '0',
      'xmlns': NS,
      'shape-rendering': 'geometricPrecision'
    });
    this.defs = svgEl('defs');
    this.defs.innerHTML =
      '<marker id="labide-arrow" viewBox="0 0 10 10" refX="8.6" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">' +
      `  <path d="M 0 0 L 10 5 L 0 10 Z" fill="${DIAGRAM_COLORS.edge}"></path>` +
      '</marker>';

    this.bgHit = svgEl('rect', { class: 'diagram-hit-bg', x: 0, y: 0, width: '100%', height: '100%', fill: 'transparent' });
    this.viewport = svgEl('g', { class: 'diagram-viewport' });
    this.edgesLayer = svgEl('g', { class: 'layer-edges' });
    this.nodesLayer = svgEl('g', { class: 'layer-nodes' });
    this.labelsLayer = svgEl('g', { class: 'layer-labels' });
    this.uiLayer = svgEl('g', { class: 'layer-ui' });
    this.viewport.appendChild(this.edgesLayer);
    this.viewport.appendChild(this.nodesLayer);
    this.viewport.appendChild(this.labelsLayer);
    this.viewport.appendChild(this.uiLayer);
    this.svg.appendChild(this.defs);
    this.svg.appendChild(this.bgHit);
    this.svg.appendChild(this.viewport);
    this.host.appendChild(this.svg);
    this._applyLayerOrder();
    this._applyView();
  }

  // Применение палитры из редактора дизайна: обновляем маркер стрелок и всю схему.
  refreshDesign() {
    const markerPath = this.defs && this.defs.querySelector('#labide-arrow path');
    if (markerPath) markerPath.setAttribute('fill', DIAGRAM_COLORS.edge);
    const monoPath = this.defs && this.defs.querySelector('#labide-arrow-mono path');
    if (monoPath) monoPath.setAttribute('fill', MONO.stroke);
    this.render();
  }

  _applyLayerOrder() {
    const v = this.viewport;
    const first = this.arrowsOnTop ? this.nodesLayer : this.edgesLayer;
    const second = this.arrowsOnTop ? this.edgesLayer : this.nodesLayer;
    v.appendChild(first);
    v.appendChild(second);
    v.appendChild(this.labelsLayer);
    v.appendChild(this.uiLayer);
  }

  setArrowsOnTop(value) {
    this.arrowsOnTop = !!value;
    this._applyLayerOrder();
    return this.arrowsOnTop;
  }

  toggleArrowsOnTop() {
    return this.setArrowsOnTop(!this.arrowsOnTop);
  }

  setOrthogonal(value) {
    this.orthogonal = !!value;
    this.render();
    this._emitChange();
    return this.orthogonal;
  }

  toggleOrthogonal() {
    return this.setOrthogonal(!this.orthogonal);
  }

  _displayRoute(edge, a, b) {
    const points = this._route(edge, a, b);
    return this.orthogonal ? orthogonalizePolyline(points) : points;
  }

  _bind() {
    this.svg.addEventListener('pointerdown', (e) => this._onPointerDown(e));
    this.svg.addEventListener('pointermove', (e) => this._onPointerMove(e));
    this.svg.addEventListener('pointerup', (e) => this._onPointerUp(e));
    this.svg.addEventListener('pointercancel', (e) => this._onPointerUp(e));
    this.svg.addEventListener('dblclick', (e) => this._onDoubleClick(e));
    this.svg.addEventListener('wheel', (e) => this._onWheel(e), { passive: false });
    this.svg.addEventListener('contextmenu', (e) => this._onContextMenu(e));
    this._keyHandler = (e) => this._onKeyDown(e);
    document.addEventListener('keydown', this._keyHandler);
  }

  _isActive() {
    return this.enabled && this.host.offsetParent !== null;
  }

  // ---------- граф ----------

  setGraph(graph, opts = {}) {
    const nodes = Array.isArray(graph && graph.nodes) ? graph.nodes : [];
    const edges = Array.isArray(graph && graph.edges) ? graph.edges : [];
    this.graph = {
      nodes: nodes.map((n, index) => {
        const shape = NODE_SHAPES.includes(n.shape) ? n.shape : 'process';
        const def = SHAPE_SIZES[shape];
        return {
          id: String(n.id || `n${index}`),
          shape,
          text: String(n.text ?? ''),
          x: Number.isFinite(Number(n.x)) ? Number(n.x) : 0,
          y: Number.isFinite(Number(n.y)) ? Number(n.y) : 0,
          w: Math.max(50, Number.isFinite(Number(n.w)) ? Number(n.w) : def.w),
          h: Math.max(36, Number.isFinite(Number(n.h)) ? Number(n.h) : def.h)
        };
      }),
      edges: []
    };
    const ids = new Set(this.graph.nodes.map((n) => n.id));
    const usedEdgeIds = new Set();
    for (const e of edges) {
      if (!e || !ids.has(String(e.from)) || !ids.has(String(e.to))) continue;
      let id = String(e.id || `e${usedEdgeIds.size}`);
      while (usedEdgeIds.has(id)) id = `${id}_`;
      usedEdgeIds.add(id);
      this.graph.edges.push({
        id,
        from: String(e.from),
        to: String(e.to),
        label: String(e.label ?? ''),
        labelT: Math.min(0.94, Math.max(0.06, Number.isFinite(Number(e.labelT)) ? Number(e.labelT) : 0.5)),
        fromSide: SIDES.includes(e.fromSide) ? e.fromSide : null,
        toSide: SIDES.includes(e.toSide) ? e.toSide : null,
        points: Array.isArray(e.points)
          ? e.points
              .filter((p) => p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)))
              .map((p) => ({ x: Number(p.x), y: Number(p.y) }))
          : []
      });
    }
    this._ensureEdgeSides();
    let max = 0;
    for (const n of this.graph.nodes) {
      const m = /^n(\d+)$/.exec(n.id);
      if (m) max = Math.max(max, Number(m[1]) + 1);
    }
    this.uid = Math.max(this.uid, max, this.graph.nodes.length + 1);
    this.selection = null;
    if (!opts.keepHistory) {
      this.history = [];
      this.future = [];
    }
    this.render();
    if (opts.fit !== false) this.fit();
    this.onSelection(null);
    this._emitChange();
  }

  getGraph() {
    return {
      nodes: this.graph.nodes.map((n) => ({
        id: n.id,
        shape: n.shape,
        text: n.text,
        x: round1(n.x),
        y: round1(n.y),
        w: round1(n.w),
        h: round1(n.h)
      })),
      edges: this.graph.edges.map((e) => ({ ...e }))
    };
  }
  getStats() {
    return {
      nodes: this.graph.nodes.length,
      edges: this.graph.edges.length,
      decisions: this.graph.nodes.filter((n) => n.shape === 'decision').length
    };
  }

  _emitChange() {
    this.onChange(this.getStats());
  }

  _newId(prefix, raw) {
    const used = new Set(this.graph.nodes.map((n) => n.id).concat(this.graph.edges.map((e) => e.id)));
    let id;
    do {
      id = `${prefix}${this.uid++}`;
    } while (used.has(id));
    return id;
  }

  _nodeMap() {
    return new Map(this.graph.nodes.map((n) => [n.id, n]));
  }

  _record() {
    this.history.push(JSON.stringify(this.graph));
    if (this.history.length > this.historyLimit) this.history.shift();
    this.future = [];
  }

  undo() {
    if (!this.history.length) return;
    this.future.push(JSON.stringify(this.graph));
    this.graph = JSON.parse(this.history.pop());
    this._afterUndo();
  }

  redo() {
    if (!this.future.length) return;
    this.history.push(JSON.stringify(this.graph));
    this.graph = JSON.parse(this.future.pop());
    this._afterUndo();
  }

  _afterUndo() {
    if (this.selection) {
      const exists =
        this.selection.type === 'node'
          ? this.graph.nodes.some((n) => n.id === this.selection.id)
          : this.graph.edges.some((e) => e.id === this.selection.id);
      if (!exists) this.selection = null;
    }
    this.render();
    this.onSelection(this.selection);
    this._emitChange();
  }

  // ---------- координаты и вид ----------

  _applyView() {
    this.viewport.setAttribute(
      'transform',
      `translate(${round1(this.view.x)} ${round1(this.view.y)}) scale(${this.view.scale})`
    );
    this.onView(this.view.scale);
  }

  _screenToWorld(clientX, clientY) {
    const rect = this.svg.getBoundingClientRect();
    return {
      x: (clientX - rect.left - this.view.x) / this.view.scale,
      y: (clientY - rect.top - this.view.y) / this.view.scale
    };
  }

  _viewCenter() {
    const rect = this.svg.getBoundingClientRect();
    return this._screenToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
  }

  zoomBy(factor, clientX, clientY) {
    const rect = this.svg.getBoundingClientRect();
    const cx = clientX === undefined ? rect.left + rect.width / 2 : clientX;
    const cy = clientY === undefined ? rect.top + rect.height / 2 : clientY;
    const world = this._screenToWorld(cx, cy);
    const next = clamp(this.view.scale * factor, 0.15, 3);
    this.view.x = cx - rect.left - world.x * next;
    this.view.y = cy - rect.top - world.y * next;
    this.view.scale = next;
    this._applyView();
    this._renderSelectionOnly();
  }

  fit() {
    const rect = this.svg.getBoundingClientRect();
    if (!rect.width || !rect.height) {
      requestAnimationFrame(() => this.fit());
      return;
    }
    if (!this.graph.nodes.length) {
      this.view = { x: 40, y: rect.height / 2, scale: 1 };
      this._applyView();
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of this.graph.nodes) {
      minX = Math.min(minX, n.x - n.w / 2);
      maxX = Math.max(maxX, n.x + n.w / 2);
      minY = Math.min(minY, n.y - n.h / 2);
      maxY = Math.max(maxY, n.y + n.h / 2);
    }
    const pad = 50;
    const bw = Math.max(1, maxX - minX);
    const bh = Math.max(1, maxY - minY);
    const scale = clamp(Math.min((rect.width - pad * 2) / bw, (rect.height - pad * 2) / bh), 0.15, 1.4);
    this.view.scale = scale;
    this.view.x = (rect.width - bw * scale) / 2 - minX * scale;
    this.view.y = (rect.height - bh * scale) / 2 - minY * scale;
    this._applyView();
    this._renderSelectionOnly();
  }

  // ---------- отрисовка ----------

  render() {
    this.edgesLayer.textContent = '';
    this.nodesLayer.textContent = '';
    this.labelsLayer.textContent = '';
    this.uiLayer.textContent = '';
    const map = this._nodeMap();
    for (const edge of this.graph.edges) {
      const parts = this._edgeElements(edge, map, true);
      for (const part of parts) this.edgesLayer.appendChild(part);
      const label = this._edgeLabelElement(edge, map, true);
      if (label) this.labelsLayer.appendChild(label);
    }
    for (const node of this.graph.nodes) {
      this.nodesLayer.appendChild(this._nodeElement(node, this._isSelected('node', node.id)));
    }
    this._renderSelection(map);
    this._applyView();
  }

  _scheduleRender() {
    if (this._frame) return;
    this._frame = requestAnimationFrame(() => {
      this._frame = 0;
      this.render();
    });
  }

  _isSelected(type, id) {
    return !!this.selection && this.selection.type === type && this.selection.id === id;
  }

  _nodeElement(node, selected, monochrome) {
    const colors = monochrome
      ? { fill: MONO.fill, stroke: MONO.stroke }
      : DIAGRAM_COLORS[node.shape] || DIAGRAM_COLORS.process;
    const g = svgEl('g', {
      class: `diagram-node${selected ? ' selected' : ''}`,
      'data-node-id': node.id,
      transform: `translate(${round1(node.x)} ${round1(node.y)})`
    });
    const w = node.w;
    const h = node.h;
    let shape;
    let extra = null;
    if (node.shape === 'terminator') {
      shape = svgEl('rect', {
        x: -w / 2, y: -h / 2, width: w, height: h, rx: h / 2, ry: h / 2,
        fill: colors.fill, stroke: colors.stroke, 'stroke-width': 2
      });
    } else if (node.shape === 'decision') {
      shape = svgEl('polygon', {
        points: `0,${-h / 2} ${w / 2},0 0,${h / 2} ${-w / 2},0`,
        fill: colors.fill, stroke: colors.stroke, 'stroke-width': 2
      });
    } else if (node.shape === 'io') {
      const slant = Math.min(20, w / 5);
      shape = svgEl('polygon', {
        points: `${-w / 2 + slant},${-h / 2} ${w / 2},${-h / 2} ${w / 2 - slant},${h / 2} ${-w / 2},${h / 2}`,
        fill: colors.fill, stroke: colors.stroke, 'stroke-width': 2
      });
    } else if (node.shape === 'hexagon') {
      const side = Math.min(26, w / 4);
      shape = svgEl('polygon', {
        points:
          `${-w / 2 + side},${-h / 2} ` +
          `${w / 2 - side},${-h / 2} ` +
          `${w / 2},0 ` +
          `${w / 2 - side},${h / 2} ` +
          `${-w / 2 + side},${h / 2} ` +
          `${-w / 2},0`,
        fill: colors.fill, stroke: colors.stroke, 'stroke-width': 2
      });
    } else if (node.shape === 'function') {
      const inset = Math.min(18, w / 6);
      shape = svgEl('rect', {
        x: -w / 2, y: -h / 2, width: w, height: h, rx: 8, ry: 8,
        fill: colors.fill, stroke: colors.stroke, 'stroke-width': 2
      });
      extra = [-w / 2 + inset, w / 2 - inset].map((x) =>
        svgEl('line', {
          x1: x, y1: -h / 2, x2: x, y2: h / 2,
          stroke: colors.stroke, 'stroke-width': 2
        })
      );
    } else {
      shape = svgEl('rect', {
        x: -w / 2, y: -h / 2, width: w, height: h, rx: 8, ry: 8,
        fill: colors.fill, stroke: colors.stroke, 'stroke-width': 2
      });
    }
    g.appendChild(shape);
    if (extra) for (const el of extra) g.appendChild(el);

    const maxWidth = node.shape === 'decision'
      ? w * 0.62
      : node.shape === 'io'
        ? w - 36
        : node.shape === 'hexagon'
          ? w - 46
          : node.shape === 'function'
            ? w - 2 * Math.min(18, w / 6) - 24
            : w - 26;
    const maxHeight = node.shape === 'decision' ? h * 0.58 : h - 16;
    const fitted = fitNodeText(node.text || '', node, maxWidth, maxHeight);
    const text = svgEl('text', {
      x: 0, y: 0,
      'text-anchor': 'middle',
      fill: monochrome ? MONO.text : DIAGRAM_COLORS.text,
      'font-family': '"Segoe UI", "Inter", sans-serif',
      'font-size': fitted.size,
      'font-weight': 600,
      'pointer-events': 'none'
    });
    const startY = -((fitted.lines.length - 1) * fitted.lineHeight) / 2;
    fitted.lines.forEach((line, index) => {
      const tspan = svgEl('tspan', {
        x: 0,
        y: round1(startY + index * fitted.lineHeight),
        'dominant-baseline': 'middle'
      });
      tspan.textContent = line || ' ';
      text.appendChild(tspan);
    });
    g.appendChild(text);
    const title = svgEl('title');
    title.textContent = node.text || '';
    g.appendChild(title);
    return g;
  }

  _portPosition(node, side) {
    if (side === 'top') return { x: node.x, y: node.y - node.h / 2 };
    if (side === 'bottom') return { x: node.x, y: node.y + node.h / 2 };
    if (side === 'left') return { x: node.x - node.w / 2, y: node.y };
    return { x: node.x + node.w / 2, y: node.y };
  }

  _sideNormal(side) {
    if (side === 'top') return { x: 0, y: -1 };
    if (side === 'bottom') return { x: 0, y: 1 };
    if (side === 'left') return { x: -1, y: 0 };
    return { x: 1, y: 0 };
  }

  _nearestSide(node, point) {
    const nx = (point.x - node.x) / Math.max(1, node.w / 2);
    const ny = (point.y - node.y) / Math.max(1, node.h / 2);
    if (Math.abs(nx) > Math.abs(ny)) return nx >= 0 ? 'right' : 'left';
    return ny >= 0 ? 'bottom' : 'top';
  }

  _autoSides(a, b) {
    const dy = b.y - a.y;
    const dx = b.x - a.x;
    if (dy > (a.h + b.h) / 2 + 6) return ['bottom', 'top'];
    if (dy < -(a.h + b.h) / 2 - 6) return ['right', 'right'];
    if (Math.abs(dx) > 1) return dx > 0 ? ['right', 'left'] : ['left', 'right'];
    return ['bottom', 'top'];
  }

  _ensureEdgeSides() {
    const map = this._nodeMap();
    for (const edge of this.graph.edges) {
      const a = map.get(edge.from);
      const b = map.get(edge.to);
      if (!a || !b) continue;
      const auto = this._autoSides(a, b);
      if (!SIDES.includes(edge.fromSide)) edge.fromSide = auto[0];
      if (!SIDES.includes(edge.toSide)) edge.toSide = auto[1];
    }
  }

  _route(edge, a, b) {
    const auto = this._autoSides(a, b);
    const fromSide = SIDES.includes(edge.fromSide) ? edge.fromSide : auto[0];
    const toSide = SIDES.includes(edge.toSide) ? edge.toSide : auto[1];
    const s = this._portPosition(a, fromSide);
    const e = this._portPosition(b, toSide);
    if (Array.isArray(edge.points) && edge.points.length) {
      const pts = [s];
      for (const p of edge.points) {
        if (p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))) {
          pts.push({ x: Number(p.x), y: Number(p.y) });
        }
      }
      pts.push(e);
      const cleanedPts = [];
      for (const p of pts) {
        const last = cleanedPts[cleanedPts.length - 1];
        if (!last || Math.abs(last.x - p.x) > 0.2 || Math.abs(last.y - p.y) > 0.2) cleanedPts.push(p);
      }
      return cleanedPts;
    }
    const sn = this._sideNormal(fromSide);
    const en = this._sideNormal(toSide);
    const stub = 18;
    const s1 = { x: s.x + sn.x * stub, y: s.y + sn.y * stub };
    const e1 = { x: e.x + en.x * stub, y: e.y + en.y * stub };
    const verticalFrom = fromSide === 'top' || fromSide === 'bottom';
    const verticalTo = toSide === 'top' || toSide === 'bottom';
    const points = [s, s1];
    if (verticalFrom && verticalTo) {
      const midY = (s1.y + e1.y) / 2;
      points.push({ x: s1.x, y: midY }, { x: e1.x, y: midY });
    } else if (!verticalFrom && !verticalTo) {
      const midX = (s1.x + e1.x) / 2;
      points.push({ x: midX, y: s1.y }, { x: midX, y: e1.y });
    } else if (verticalFrom) {
      points.push({ x: s1.x, y: e1.y });
    } else {
      points.push({ x: e1.x, y: s1.y });
    }
    points.push(e1, e);
    const cleaned = [];
    for (const p of points) {
      const last = cleaned[cleaned.length - 1];
      if (!last || Math.abs(last.x - p.x) > 0.2 || Math.abs(last.y - p.y) > 0.2) cleaned.push(p);
    }
    return simplifyPolyline(cleaned);
  }

  _edgeElements(edge, map, interactive, monochrome) {
    const a = map.get(edge.from);
    const b = map.get(edge.to);
    if (!a || !b) return [];
    const points = this._displayRoute(edge, a, b);
    const d = pointsToPath(points);
    const parts = [];
    if (interactive) {
      parts.push(
        svgEl('path', {
          d,
          fill: 'none',
          stroke: 'transparent',
          'stroke-width': 16,
          'data-edge-id': edge.id,
          class: 'edge-hit',
          style: 'cursor:pointer'
        })
      );
    }
    const selected = interactive && this._isSelected('edge', edge.id);
    if (selected && interactive) {
      parts.push(
        svgEl('path', {
          d,
          fill: 'none',
          stroke: DIAGRAM_COLORS.accent,
          'stroke-width': 6,
          opacity: 0.28,
          'pointer-events': 'none'
        })
      );
    }
    parts.push(
      svgEl('path', {
        d,
        fill: 'none',
        stroke: monochrome ? MONO.stroke : selected ? DIAGRAM_COLORS.accent : DIAGRAM_COLORS.edge,
        'stroke-width': selected ? 2.6 : monochrome ? 2 : 1.9,
        'marker-end': monochrome ? 'url(#labide-arrow-mono)' : 'url(#labide-arrow)',
        'data-edge-id': interactive ? edge.id : null,
        class: 'edge-line'
      })
    );
    return parts;
  }

  _edgeLabelPoint(edge, map) {
    const a = map.get(edge.from);
    const b = map.get(edge.to);
    if (!a || !b) return null;
    return pointAtFraction(this._displayRoute(edge, a, b), edge.labelT);
  }

  _edgeLabelElement(edge, map, interactive, monochrome) {
    if (!edge.label) return null;
    const point = this._edgeLabelPoint(edge, map);
    if (!point) return null;
    const font = '600 12px "Segoe UI", "Inter", sans-serif';
    const width = measureText(edge.label, font);
    const g = svgEl('g', {
      class: 'edge-label',
      'data-edge-id': interactive ? edge.id : null,
      style: interactive ? 'cursor:grab' : null
    });
    if (!monochrome) {
      g.appendChild(
        svgEl('rect', {
          x: round1(point.x - width / 2 - 5),
          y: round1(point.y - 10),
          width: round1(width + 10),
          height: 20,
          rx: 5,
          fill: DIAGRAM_COLORS.bg,
          opacity: 0.94
        })
      );
    }
    const text = svgEl('text', {
      x: round1(point.x),
      y: round1(point.y + (monochrome ? -4 : 4)),
      'text-anchor': 'middle',
      fill: monochrome ? MONO.text : DIAGRAM_COLORS.label,
      'font-family': '"Segoe UI", "Inter", sans-serif',
      'font-size': 12,
      'font-weight': 600
    });
    text.textContent = edge.label;
    g.appendChild(text);
    return g;
  }

  _renderSelection(map) {
    if (!this.selection) return;
    const inv = 1 / this.view.scale;
    if (this.selection.type === 'node') {
      const node = map.get(this.selection.id);
      if (!node) return;
      this.uiLayer.appendChild(
        svgEl('rect', {
          x: round1(node.x - node.w / 2 - 5 * inv),
          y: round1(node.y - node.h / 2 - 5 * inv),
          width: round1(node.w + 10 * inv),
          height: round1(node.h + 10 * inv),
          rx: round1(9 * inv),
          fill: 'none',
          stroke: DIAGRAM_COLORS.accent,
          'stroke-width': 1.6 * inv,
          'stroke-dasharray': `${6 * inv} ${4 * inv}`,
          'pointer-events': 'none'
        })
      );
      const sides = ['top', 'right', 'bottom', 'left'];
      for (const side of sides) {
        const p = this._portPosition(node, side);
        const port = svgEl('circle', {
          cx: round1(p.x),
          cy: round1(p.y),
          r: 6.5 * inv,
          fill: DIAGRAM_COLORS.accent,
          stroke: DIAGRAM_COLORS.bg,
          'stroke-width': 2 * inv,
          'data-port': side,
          'data-node-id': node.id,
          class: 'diagram-port',
          style: 'cursor:crosshair'
        });
        this.uiLayer.appendChild(port);
      }
      const hs = 12 * inv;
      this.uiLayer.appendChild(
        svgEl('rect', {
          x: round1(node.x + node.w / 2 - 2 * inv),
          y: round1(node.y + node.h / 2 - 2 * inv),
          width: round1(hs),
          height: round1(hs),
          rx: round1(2 * inv),
          fill: DIAGRAM_COLORS.accent,
          stroke: DIAGRAM_COLORS.bg,
          'stroke-width': 1.5 * inv,
          'data-resize': node.id,
          class: 'diagram-resize',
          style: 'cursor:nwse-resize'
        })
      );
    } else if (this.selection.type === 'edge') {
      const edge = this.graph.edges.find((e) => e.id === this.selection.id);
      const a = edge && map.get(edge.from);
      const b = edge && map.get(edge.to);
      if (!a || !b) return;
      const basePoints = this._route(edge, a, b);
      const points = this._displayRoute(edge, a, b);
      this.uiLayer.appendChild(
        svgEl('path', {
          d: pointsToPath(points),
          fill: 'none',
          stroke: DIAGRAM_COLORS.accent,
          'stroke-width': 5 * inv,
          opacity: 0.25,
          'pointer-events': 'none'
        })
      );
      const endpoints = [
        { point: points[0], end: 'from' },
        { point: points[points.length - 1], end: 'to' }
      ];
      for (const item of endpoints) {
        this.uiLayer.appendChild(
          svgEl('circle', {
            cx: round1(item.point.x),
            cy: round1(item.point.y),
            r: 6.5 * inv,
            fill: DIAGRAM_COLORS.accent,
            stroke: DIAGRAM_COLORS.bg,
            'stroke-width': 1.8 * inv,
            'data-edge-end': item.end,
            'data-edge-id': edge.id,
            class: 'edge-endpoint',
            style: 'cursor:crosshair'
          })
        );
      }
      for (let i = 1; i < basePoints.length - 1; i += 1) {
        this.uiLayer.appendChild(
          svgEl('circle', {
            cx: round1(basePoints[i].x),
            cy: round1(basePoints[i].y),
            r: 5 * inv,
            fill: '#fbbf24',
            stroke: DIAGRAM_COLORS.bg,
            'stroke-width': 1.5 * inv,
            'data-waypoint-index': i - 1,
            'data-edge-id': edge.id,
            class: 'edge-waypoint',
            style: 'cursor:move'
          })
        );
      }
    }
  }

  _renderSelectionOnly() {
    this.uiLayer.textContent = '';
    this._renderSelection(this._nodeMap());
  }

  _renderConnectPorts(excludeId) {
    this._renderSelectionOnly();
    const inv = 1 / this.view.scale;
    for (const node of this.graph.nodes) {
      if (excludeId && node.id === excludeId) continue;
      for (const side of SIDES) {
        const p = this._portPosition(node, side);
        this.uiLayer.appendChild(
          svgEl('circle', {
            cx: round1(p.x),
            cy: round1(p.y),
            r: 5.5 * inv,
            fill: DIAGRAM_COLORS.accent,
            stroke: DIAGRAM_COLORS.bg,
            'stroke-width': 1.8 * inv,
            opacity: 0.92,
            'data-port': side,
            'data-node-id': node.id,
            class: 'diagram-port',
            style: 'cursor:crosshair'
          })
        );
      }
    }
  }

  _targetAt(clientX, clientY, excludeId) {
    const elements = document.elementsFromPoint(clientX, clientY);
    for (const el of elements) {
      if (!(el instanceof Element)) continue;
      const port = el.closest('[data-port]');
      if (port) {
        const id = port.getAttribute('data-node-id');
        if (id === excludeId) continue;
        return { nodeId: id, side: port.getAttribute('data-port') };
      }
      const nodeEl = el.closest('[data-node-id]');
      if (nodeEl) {
        const id = nodeEl.getAttribute('data-node-id');
        if (id === excludeId) continue;
        return { nodeId: id, side: null };
      }
    }
    return null;
  }

  _drawPending(world) {
    const temp = this.uiLayer.querySelector('.temp-edge');
    if (!temp || !this.pending) return;
    const fromNode = this._nodeMap().get(this.pending.nodeId);
    if (!fromNode) return;
    const start = this._portPosition(fromNode, this.pending.side);
    const d = pointsToPath([start, world], 6);
    temp.setAttribute('d', d);
  }

  // ---------- выбор и редактирование ----------

  select(type, id) {
    this.selection = type && id ? { type, id } : null;
    this._renderSelectionOnly();
    this.onSelection(this.selection);
  }

  deleteSelection() {    if (!this.selection) return;
    this._record();
    if (this.selection.type === 'node') {
      const id = this.selection.id;
      this.graph.nodes = this.graph.nodes.filter((n) => n.id !== id);
      this.graph.edges = this.graph.edges.filter((e) => e.from !== id && e.to !== id);
    } else {
      this.graph.edges = this.graph.edges.filter((e) => e.id !== this.selection.id);
    }
    this.selection = null;
    this.render();
    this.onSelection(null);
    this._emitChange();
  }

  addNode(shape, at) {
    const kind = NODE_SHAPES.includes(shape) ? shape : 'process';
    const def = SHAPE_SIZES[kind];
    const center = at || this._viewCenter();
    let x = snap(center.x);
    let y = snap(center.y);
    for (let i = 0; i < 40; i += 1) {
      const clash = this.graph.nodes.some(
        (n) => Math.abs(n.x - x) < (n.w + def.w) / 2 + 16 && Math.abs(n.y - y) < (n.h + def.h) / 2 + 16
      );
      if (!clash) break;
      x += 48;
      y += 32;
    }
    this._record();
    const node = {
      id: this._newId('n'),
      shape: kind,
      text: DEFAULT_TEXT[kind],
      x,
      y,
      w: def.w,
      h: def.h
    };
    this.graph.nodes.push(node);
    this.selection = { type: 'node', id: node.id };
    this.render();
    this.onSelection(this.selection);
    this._emitChange();
    this._startTextEdit(node.id);
  }

  duplicateSelection() {
    if (!this.selection || this.selection.type !== 'node') return;
    const source = this.graph.nodes.find((n) => n.id === this.selection.id);
    if (!source) return;
    this._record();
    const copy = { ...source, id: this._newId('n'), x: source.x + 32, y: source.y + 32 };
    this.graph.nodes.push(copy);
    this.selection = { type: 'node', id: copy.id };
    this.render();
    this.onSelection(this.selection);
    this._emitChange();
  }

  _addWaypoint(edgeId, clientX, clientY) {
    const edge = this.graph.edges.find((e) => e.id === edgeId);
    if (!edge) return;
    const map = this._nodeMap();
    const a = map.get(edge.from);
    const b = map.get(edge.to);
    if (!a || !b) return;
    const current = this._route(edge, a, b);
    const world = this._screenToWorld(clientX, clientY);
    const projected = projectOnPolyline(current, world);
    const insertIndex = Math.max(0, Math.min(current.length - 2, projected.index));
    this._record();
    if (!Array.isArray(edge.points)) edge.points = [];
    if (!edge.points.length) {
      edge.points = current.slice(1, -1).map((p) => ({ x: p.x, y: p.y }));
    }
    edge.points.splice(insertIndex, 0, { x: projected.x, y: projected.y });
    this.selection = { type: 'edge', id: edge.id };
    this.render();
    this.onSelection(this.selection);
    this._emitChange();
  }

  _removeWaypoint(edgeId, index) {
    const edge = this.graph.edges.find((e) => e.id === edgeId);
    if (!edge) return;
    const map = this._nodeMap();
    const a = map.get(edge.from);
    const b = map.get(edge.to);
    if (!a || !b) return;
    this._record();
    if (!Array.isArray(edge.points) || !edge.points.length) {
      const current = this._route(edge, a, b);
      edge.points = current.slice(1, -1).map((p) => ({ x: p.x, y: p.y }));
    }
    edge.points.splice(index, 1);
    if (!edge.points.length) delete edge.points;
    this.selection = { type: 'edge', id: edge.id };
    this.render();
    this.onSelection(this.selection);
    this._emitChange();
  }

  _startTextEdit(nodeId) {
    const node = this.graph.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    this._openEditor({
      kind: 'node',
      id: nodeId,
      value: node.text,
      x: node.x - node.w / 2,
      y: node.y - node.h / 2,
      w: node.w,
      h: node.h,
      font: '600 14px "Segoe UI", sans-serif'
    });
  }

  _startEdgeLabelEdit(edgeId) {
    const edge = this.graph.edges.find((e) => e.id === edgeId);
    if (!edge) return;
    const point = this._edgeLabelPoint(edge, this._nodeMap()) || { x: 0, y: 0 };
    this._openEditor({
      kind: 'edge',
      id: edgeId,
      value: edge.label,
      x: point.x - 70,
      y: point.y - 16,
      w: 140,
      h: 34,
      font: '600 13px "Segoe UI", sans-serif'
    });
  }

  _openEditor(cfg) {
    this._closeEditor(false);
    const overlay = document.createElement('textarea');
    overlay.className = 'diagram-inline-editor';
    overlay.value = cfg.value || '';
    overlay.spellcheck = false;
    const scale = this.view.scale;
    const width = Math.max(110, cfg.w * scale);
    const height = Math.max(34, cfg.h * scale);
    overlay.style.left = `${this.view.x + cfg.x * scale}px`;
    overlay.style.top = `${this.view.y + cfg.y * scale}px`;
    overlay.style.width = `${width}px`;
    overlay.style.height = `${height}px`;
    overlay.style.font = cfg.font;
    this.host.appendChild(overlay);
    this.editOverlay = { ...cfg, el: overlay };
    const commit = (save) => this._closeEditor(save);
    overlay.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        commit(false);
      } else if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        commit(true);
      }
    });
    overlay.addEventListener('blur', () => commit(true));
    overlay.focus();
    overlay.select();
  }

  commitEditing() {
    this._closeEditor(true);
  }

  _closeEditor(save) {    const overlay = this.editOverlay;
    if (!overlay) return;
    this.editOverlay = null;
    const value = overlay.el.value;
    overlay.el.remove();
    if (!save) return;
    if (value === overlay.value) return;
    this._record();
    if (overlay.kind === 'node') {
      const node = this.graph.nodes.find((n) => n.id === overlay.id);
      if (node) node.text = value;
    } else {
      const edge = this.graph.edges.find((e) => e.id === overlay.id);
      if (edge) edge.label = value;
    }
    this.render();
    this._emitChange();
  }

  // ---------- события ----------

  _onPointerDown(e) {
    if (!this._isActive()) return;
    this._closeContextMenu();
    this._closeEditor(true);
    const target = e.target;
    const port = target.closest && target.closest('[data-port]');
    if (port) {
      e.preventDefault();
      this.svg.setPointerCapture(e.pointerId);
      this.pending = {
        nodeId: port.getAttribute('data-node-id'),
        side: port.getAttribute('data-port'),
        pointerId: e.pointerId
      };
      this._renderConnectPorts(this.pending.nodeId);
      const temp = svgEl('path', {
        class: 'temp-edge',
        fill: 'none',
        stroke: DIAGRAM_COLORS.accent,
        'stroke-width': 2,
        'stroke-dasharray': '6 4',
        'pointer-events': 'none'
      });
      this.uiLayer.appendChild(temp);
      const world = this._screenToWorld(e.clientX, e.clientY);
      this._drawPending(world);
      return;
    }
    const waypoint = target.closest && target.closest('[data-waypoint-index]');
    if (waypoint) {
      const edgeId = waypoint.getAttribute('data-edge-id');
      const edge = this.graph.edges.find((ed) => ed.id === edgeId);
      if (!edge) return;
      const map = this._nodeMap();
      const a = map.get(edge.from);
      const b = map.get(edge.to);
      if (!a || !b) return;
      if (!Array.isArray(edge.points) || !edge.points.length) {
        const route = this._route(edge, a, b);
        edge.points = route.slice(1, -1).map((p) => ({ x: p.x, y: p.y }));
      }
      this.selection = { type: 'edge', id: edge.id };
      this.drag = {
        type: 'waypoint',
        id: edge.id,
        index: Number(waypoint.getAttribute('data-waypoint-index')),
        pointerId: e.pointerId,
        recorded: false
      };
      return;
    }
    const edgeEnd = target.closest && target.closest('[data-edge-end]');
    if (edgeEnd) {
      e.preventDefault();
      const edgeId = edgeEnd.getAttribute('data-edge-id');
      const edge = this.graph.edges.find((ed) => ed.id === edgeId);
      if (!edge) return;
      this.selection = { type: 'edge', id: edgeId };
      this._renderConnectPorts(null);
      this.svg.setPointerCapture(e.pointerId);
      const temp = svgEl('path', {
        class: 'temp-edge',
        fill: 'none',
        stroke: DIAGRAM_COLORS.accent,
        'stroke-width': 2,
        'stroke-dasharray': '6 4',
        'pointer-events': 'none'
      });
      this.uiLayer.appendChild(temp);
      this.drag = {
        type: 'edge-end',
        id: edgeId,
        end: edgeEnd.getAttribute('data-edge-end'),
        pointerId: e.pointerId
      };
      return;
    }
    const resize = target.closest && target.closest('[data-resize]');
    if (resize) {
      e.preventDefault();
      const node = this.graph.nodes.find((n) => n.id === resize.getAttribute('data-resize'));
      if (!node) return;
      this.svg.setPointerCapture(e.pointerId);
      this.drag = {
        type: 'resize',
        id: node.id,
        pointerId: e.pointerId,
        start: this._screenToWorld(e.clientX, e.clientY),
        w0: node.w,
        h0: node.h,
        x0: node.x,
        y0: node.y,
        recorded: false
      };
      return;
    }
    const nodeEl = target.closest && target.closest('[data-node-id]');
    if (nodeEl) {
      const id = nodeEl.getAttribute('data-node-id');
      const node = this.graph.nodes.find((n) => n.id === id);
      if (!node) return;
      this.selection = { type: 'node', id };
      this._renderSelectionOnly();
      this.onSelection(this.selection);
      this.drag = {
        type: 'node',
        id,
        pointerId: e.pointerId,
        start: this._screenToWorld(e.clientX, e.clientY),
        x0: node.x,
        y0: node.y,
        recorded: false,
        moved: false
      };
      this.svg.focus();
      return;
    }
    const labelEl = target.closest && target.closest('.edge-label');
    if (labelEl) {
      e.preventDefault();
      const edgeId = labelEl.getAttribute('data-edge-id');
      this.selection = { type: 'edge', id: edgeId };
      this._renderSelectionOnly();
      this.onSelection(this.selection);
      this.drag = {
        type: 'label',
        id: edgeId,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        recorded: false
      };
      this.svg.focus();
      return;
    }
    const edgeEl = target.closest && target.closest('[data-edge-id]');
    if (edgeEl) {
      this.selection = { type: 'edge', id: edgeEl.getAttribute('data-edge-id') };
      this._renderSelectionOnly();
      this.onSelection(this.selection);
      return;
    }
    // фон: снимаем выделение и начинаем панорамирование
    if (this.selection) {
      this.selection = null;
      this._renderSelectionOnly();
      this.onSelection(null);
    }
    if (e.button === 0 || e.button === 1) {
      e.preventDefault();
      this.svg.setPointerCapture(e.pointerId);
      this.drag = {
        type: 'pan',
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        vx: this.view.x,
        vy: this.view.y
      };
    }
  }

  _onPointerMove(e) {
    if (!this.drag && !this.pending) return;
    if (this.drag && this.drag.pointerId !== e.pointerId && this.pending && this.pending.pointerId !== e.pointerId) return;
    if (this.pending) {
      const world = this._screenToWorld(e.clientX, e.clientY);
      this._drawPending(world);
      return;
    }
    if (this.drag.type === 'pan') {
      this.view.x = this.drag.vx + (e.clientX - this.drag.startX);
      this.view.y = this.drag.vy + (e.clientY - this.drag.startY);
      this._applyView();
      return;
    }
    if (this.drag.type === 'edge-end') {
      const world = this._screenToWorld(e.clientX, e.clientY);
      const edge = this.graph.edges.find((ed) => ed.id === this.drag.id);
      const map = this._nodeMap();
      const a = edge && map.get(edge.from);
      const b = edge && map.get(edge.to);
      if (edge && a && b) {
        const points = this._route(edge, a, b);
        const fixed = this.drag.end === 'from' ? points[points.length - 1] : points[0];
        const temp = this.uiLayer.querySelector('.temp-edge');
        if (temp) temp.setAttribute('d', pointsToPath([fixed, world], 6));
      }
      return;
    }
    if (this.drag.type === 'waypoint') {
      const edge = this.graph.edges.find((ed) => ed.id === this.drag.id);
      if (!edge || !Array.isArray(edge.points)) return;
      if (!this.drag.recorded) {
        this._record();
        this.drag.recorded = true;
        try {
          this.svg.setPointerCapture(this.drag.pointerId);
        } catch {
          /* ignore */
        }
      }
      const world = this._screenToWorld(e.clientX, e.clientY);
      if (edge.points[this.drag.index]) {
        edge.points[this.drag.index] = { x: round1(world.x), y: round1(world.y) };
        this._scheduleRender();
      }
      return;
    }
    if (this.drag.type === 'label') {
      const edge = this.graph.edges.find((ed) => ed.id === this.drag.id);
      const map = this._nodeMap();
      const a = edge && map.get(edge.from);
      const b = edge && map.get(edge.to);
      if (!edge || !a || !b) return;
      if (!this.drag.recorded) {
        if (Math.hypot(e.clientX - this.drag.startX, e.clientY - this.drag.startY) < 3) return;
        this._record();
        this.drag.recorded = true;
        try {
          this.svg.setPointerCapture(this.drag.pointerId);
        } catch {
          /* ignore */
        }
      }
      const world = this._screenToWorld(e.clientX, e.clientY);
      const fraction = fractionOnPolyline(this._displayRoute(edge, a, b), world);
      edge.labelT = Math.min(0.94, Math.max(0.06, fraction));
      this._scheduleRender();
      return;
    }
    const world = this._screenToWorld(e.clientX, e.clientY);
    const node = this.graph.nodes.find((n) => n.id === this.drag.id);
    if (!node) return;
    if (this.drag.type === 'node') {
      const dx = world.x - this.drag.start.x;
      const dy = world.y - this.drag.start.y;
      if (!this.drag.recorded) {
        if (Math.hypot(dx, dy) < 2) return;
        this._record();
        this.drag.recorded = true;
        try {
          this.svg.setPointerCapture(this.drag.pointerId);
        } catch {
          /* ignore */
        }
      }
      node.x = snap(this.drag.x0 + dx);
      node.y = snap(this.drag.y0 + dy);
      this._scheduleRender();
    } else if (this.drag.type === 'resize') {
      const dx = world.x - this.drag.start.x;
      const dy = world.y - this.drag.start.y;
      if (!this.drag.recorded) {
        if (Math.hypot(dx, dy) < 2) return;
        this._record();
        this.drag.recorded = true;
      }
      node.w = Math.max(70, snap(this.drag.w0 + dx));
      node.h = Math.max(40, snap(this.drag.h0 + dy));
      node.x = snap(this.drag.x0 + dx / 2);
      node.y = snap(this.drag.y0 + dy / 2);
      this._scheduleRender();
    }
  }

  _onPointerUp(e) {
    if (this.drag && this.drag.type === 'edge-end') {
      const drag = this.drag;
      this.drag = null;
      const temp = this.uiLayer.querySelector('.temp-edge');
      if (temp) temp.remove();
      const edge = this.graph.edges.find((ed) => ed.id === drag.id);
      if (!edge) {
        this._renderSelectionOnly();
        return;
      }
      const opposite = drag.end === 'from' ? edge.to : edge.from;
      const target = this._targetAt(e.clientX, e.clientY, opposite);
      if (target) {
        const targetNode = this.graph.nodes.find((n) => n.id === target.nodeId);
        const world = this._screenToWorld(e.clientX, e.clientY);
        const side = target.side || (targetNode ? this._nearestSide(targetNode, world) : 'top');
        this._record();
        if (drag.end === 'from') {
          edge.from = target.nodeId;
          edge.fromSide = side;
        } else {
          edge.to = target.nodeId;
          edge.toSide = side;
        }
        this.selection = { type: 'edge', id: edge.id };
        this.render();
        this.onSelection(this.selection);
        this._emitChange();
      } else {
        this._renderSelectionOnly();
      }
      return;
    }
    if (this.pending) {
      const pending = this.pending;
      this.pending = null;
      const temp = this.uiLayer.querySelector('.temp-edge');
      if (temp) temp.remove();
      const elements = document.elementsFromPoint(e.clientX, e.clientY);
      let targetId = null;
      let targetSide = null;
      for (const el of elements) {
        if (!(el instanceof Element)) continue;
        const port = el.closest('[data-port]');
        if (port && port.getAttribute('data-node-id') !== pending.nodeId) {
          targetId = port.getAttribute('data-node-id');
          targetSide = port.getAttribute('data-port');
          break;
        }
        const nodeEl = el.closest('[data-node-id]');
        if (nodeEl && nodeEl.getAttribute('data-node-id') !== pending.nodeId) {
          targetId = nodeEl.getAttribute('data-node-id');
          break;
        }
      }
      if (targetId) {
        const targetNode = this.graph.nodes.find((n) => n.id === targetId);
        const world = this._screenToWorld(e.clientX, e.clientY);
        const toSide = targetSide || (targetNode ? this._nearestSide(targetNode, world) : 'top');
        this._record();
        const edge = {
          id: this._newId('e'),
          from: pending.nodeId,
          to: targetId,
          label: '',
          labelT: 0.5,
          fromSide: pending.side,
          toSide
        };
        this.graph.edges.push(edge);
        this.selection = { type: 'edge', id: edge.id };
        this.render();
        this.onSelection(this.selection);
        this._emitChange();
      } else {
        this._renderSelectionOnly();
      }
      this.drag = null;
      return;
    }
    if (this.drag) {
      const recorded = this.drag.recorded;
      const changed = this.drag.type === 'node' || this.drag.type === 'resize' || this.drag.type === 'waypoint' || this.drag.type === 'label';
      this.drag = null;
      if (changed && recorded) {
        this.render();
        this._emitChange();
      }
    }
  }

  // Правая кнопка по стрелке: быстрые подписи «да» / «нет», свой текст и удаление.
  _closeContextMenu() {
    if (this.contextMenu) {
      this.contextMenu.remove();
      this.contextMenu = null;
    }
    document.removeEventListener('mousedown', this._menuOutside);
  }

  _onContextMenu(e) {
    if (!this._isActive()) return;
    e.preventDefault();
    e.stopPropagation();
    const edgeEl = e.target.closest && e.target.closest('[data-edge-id]');
    if (!edgeEl) {
      this._closeContextMenu();
      return;
    }
    const edgeId = edgeEl.getAttribute('data-edge-id');
    const edge = this.graph.edges.find((item) => item.id === edgeId);
    if (!edge) return;
    this._closeEditor(true);
    this._closeContextMenu();
    this.selection = { type: 'edge', id: edgeId };
    this.render();
    this.onSelection(this.selection);

    const menu = document.createElement('div');
    menu.className = 'context-menu diagram-context-menu';
    const title = document.createElement('div');
    title.className = 'diagram-menu-title';
    title.textContent = 'Подпись стрелки';
    menu.appendChild(title);
    const addItem = (label, action, disabled) => {
      const button = document.createElement('button');
      button.textContent = label;
      if (disabled) {
        button.disabled = true;
        button.style.opacity = '0.45';
        button.style.cursor = 'default';
      } else {
        button.onclick = () => {
          this._closeContextMenu();
          action();
        };
      }
      menu.appendChild(button);
    };
    addItem('да', () => this._setEdgeLabel(edgeId, 'да'));
    addItem('нет', () => this._setEdgeLabel(edgeId, 'нет'));
    addItem('Своя подпись…', () => this._startEdgeLabelEdit(edgeId));
    addItem('Убрать подпись', () => this._setEdgeLabel(edgeId, ''), !edge.label);
    menu.style.visibility = 'hidden';
    document.body.appendChild(menu);
    const x = Math.max(4, Math.min(e.clientX, window.innerWidth - menu.offsetWidth - 8));
    const y = Math.max(4, Math.min(e.clientY, window.innerHeight - menu.offsetHeight - 8));
    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;
    menu.style.visibility = '';
    this.contextMenu = menu;
    setTimeout(() => document.addEventListener('mousedown', this._menuOutside), 0);
  }

  _setEdgeLabel(edgeId, label) {
    const edge = this.graph.edges.find((item) => item.id === edgeId);
    if (!edge || edge.label === label) return;
    this._record();
    edge.label = label;
    this.render();
    this._emitChange();
  }

  _onDoubleClick(e) {
    if (!this._isActive()) return;
    const waypoint = e.target.closest && e.target.closest('[data-waypoint-index]');
    if (waypoint) {
      e.preventDefault();
      const edgeId = waypoint.getAttribute('data-edge-id');
      const index = Number(waypoint.getAttribute('data-waypoint-index'));
      this._removeWaypoint(edgeId, index);
      return;
    }
    if (e.target.closest && e.target.closest('[data-edge-end]')) return;
    const nodeEl = e.target.closest && e.target.closest('[data-node-id]');
    if (nodeEl) {
      e.preventDefault();
      const id = nodeEl.getAttribute('data-node-id');
      this.selection = { type: 'node', id };
      this._renderSelectionOnly();
      this.onSelection(this.selection);
      this._startTextEdit(id);
      return;
    }
    const edgeEl = e.target.closest && e.target.closest('[data-edge-id]');
    if (edgeEl) {
      e.preventDefault();
      const edgeId = edgeEl.getAttribute('data-edge-id');
      if (e.target.closest && e.target.closest('.edge-label')) {
        this._startEdgeLabelEdit(edgeId);
      } else {
        this._addWaypoint(edgeId, e.clientX, e.clientY);
      }
      return;
    }
    const world = this._screenToWorld(e.clientX, e.clientY);
    this.addNode('process', world);
  }

  _onWheel(e) {
    if (!this._isActive()) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    this.zoomBy(factor, e.clientX, e.clientY);
  }

  _onKeyDown(e) {
    if (!this._isActive()) return;
    if (this.contextMenu) {
      if (e.key === 'Escape') {
        e.preventDefault();
        this._closeContextMenu();
      }
      return;
    }
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (this.selection) {
        e.preventDefault();
        this.deleteSelection();
      }
      return;
    }
    if (mod && !e.shiftKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      this.undo();
      return;
    }
    if (mod && ((e.shiftKey && e.key.toLowerCase() === 'z') || e.key.toLowerCase() === 'y')) {
      e.preventDefault();
      this.redo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      this.duplicateSelection();
      return;
    }
    if (e.key === 'Escape') {
      if (this.editOverlay) return;
      if (this.selection) {
        e.preventDefault();
        this.select(null, null);
      }
    }
  }

  // ---------- экспорт ----------

  _bounds() {
    if (!this.graph.nodes.length) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of this.graph.nodes) {
      minX = Math.min(minX, n.x - n.w / 2);
      maxX = Math.max(maxX, n.x + n.w / 2);
      minY = Math.min(minY, n.y - n.h / 2);
      maxY = Math.max(maxY, n.y + n.h / 2);
    }
    return { minX, minY, maxX, maxY };
  }

  getExportSvg(margin = 44) {
    const bounds = this._bounds();
    if (!bounds) return null;
    const width = Math.ceil(bounds.maxX - bounds.minX + margin * 2);
    const height = Math.ceil(bounds.maxY - bounds.minY + margin * 2);
    const root = svgEl('svg', {
      xmlns: 'http://www.w3.org/2000/svg',
      'xmlns:xlink': 'http://www.w3.org/1999/xlink',
      width,
      height,
      viewBox: `0 0 ${width} ${height}`
    });
    // Экспорт: прозрачный фон, все элементы чёрные.
    const defs = svgEl('defs');
    defs.innerHTML =
      '<marker id="labide-arrow-mono" viewBox="0 0 10 10" refX="8.6" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">' +
      '  <path d="M 0 0 L 10 5 L 0 10 Z" fill="#000000"></path>' +
      '</marker>';
    root.appendChild(defs);
    const g = svgEl('g', {
      transform: `translate(${round1(margin - bounds.minX)} ${round1(margin - bounds.minY)})`
    });
    const map = this._nodeMap();
    const edgesG = svgEl('g');
    const nodesG = svgEl('g');
    const labelsG = svgEl('g');
    for (const edge of this.graph.edges) {
      for (const part of this._edgeElements(edge, map, false, true)) edgesG.appendChild(part);
      const label = this._edgeLabelElement(edge, map, false, true);
      if (label) labelsG.appendChild(label);
    }
    for (const node of this.graph.nodes) {
      nodesG.appendChild(this._nodeElement(node, false, true));
    }
    if (this.arrowsOnTop) {
      g.appendChild(nodesG);
      g.appendChild(edgesG);
    } else {
      g.appendChild(edgesG);
      g.appendChild(nodesG);
    }
    g.appendChild(labelsG);
    root.appendChild(g);
    const text = `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(root)}`;
    return { text, width, height };
  }

  async getExportPngBase64(scale = 2) {
    const exp = this.getExportSvg(44);
    if (!exp) return null;
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Не удалось отрисовать схему в PNG'));
      image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(exp.text)}`;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(exp.width * scale);
    canvas.height = Math.ceil(exp.height * scale);
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('Не удалось получить PNG');
    const buffer = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < buffer.length; i += chunk) {
      binary += String.fromCharCode.apply(null, buffer.subarray(i, i + chunk));
    }
    return { base64: btoa(binary), width: canvas.width, height: canvas.height };
  }
}
