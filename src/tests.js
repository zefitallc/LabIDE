'use strict';

const fs = require('fs');
const path = require('path');
const { preparePlan, buildForTests, captureProgram, splitArgs } = require('./runner');

function testsPathFor(file) {
  const dir = path.dirname(file);
  const base = path.basename(file, path.extname(file));
  return path.join(dir, `${base}.tests.json`);
}

function readTests(file) {
  const p = testsPathFor(file);
  if (!fs.existsSync(p)) return { exists: false, path: p, tests: [] };
  const raw = fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
  let data;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    return { exists: true, path: p, tests: [], error: `Ошибка JSON: ${err.message}` };
  }
  const list = Array.isArray(data) ? data : Array.isArray(data.tests) ? data.tests : [];
  const tests = list.map((t, i) => ({
    name: String(t.name || `Тест ${i + 1}`),
    stdin: Array.isArray(t.stdin) ? t.stdin.join('\n') + (t.stdin.length ? '\n' : '') : String(t.stdin ?? ''),
    expected:
      t.expected === undefined || t.expected === null
        ? null
        : Array.isArray(t.expected)
          ? t.expected.join('\n')
          : String(t.expected),
    args: Array.isArray(t.args) ? t.args.map(String) : splitArgs(t.args || ''),
    timeout: Math.min(60000, Math.max(500, Number(t.timeout) || 5000)),
    expectExitCode: t.expectExitCode === undefined ? null : Number(t.expectExitCode)
  }));
  return { exists: true, path: p, tests, error: null };
}

function normalize(text) {
  return String(text ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n+$/g, '');
}

function clip(text, limit = 30000) {
  const s = String(text ?? '');
  return s.length > limit ? `${s.slice(0, limit)}\n… (обрезано, всего ${s.length} символов)` : s;
}

async function runTests(params, settings, detection) {
  const file = params.file;
  const mode = params.mode;
  const info = readTests(file);
  if (!info.exists) {
    return { ok: false, error: 'Файл тестов не найден', path: info.path, results: [] };
  }
  if (info.error) {
    return { ok: false, error: info.error, path: info.path, results: [] };
  }
  let list = info.tests;
  if (Number.isInteger(params.index)) list = list.filter((_, i) => i === params.index);
  if (!list.length) return { ok: false, error: 'В файле нет тестов', path: info.path, results: [] };

  let plan;
  try {
    plan = preparePlan(mode, file, settings, detection);
  } catch (err) {
    return { ok: false, error: err.message, path: info.path, results: [] };
  }

  if (mode === 'masm16') {
    return {
      ok: false,
      error: 'Автоматические тесты недоступны для 16-битного режима: программа запускается в DOSBox.',
      path: info.path,
      results: []
    };
  }

  const build = await buildForTests(plan);
  if (!build.ok) {
    return {
      ok: false,
      buildFailed: true,
      error: `Сборка не удалась (${build.failedStep})`,
      buildOutput: clip(build.output),
      path: info.path,
      results: list.map((t) => ({
        name: t.name,
        ok: false,
        error: 'Сборка не удалась',
        expected: clip(t.expected),
        actual: '',
        stderr: '',
        code: null
      }))
    };
  }

  const results = [];
  for (const t of list) {
    const runPlan = { ...plan, run: { ...plan.run, args: [...plan.run.args, ...t.args] } };
    const run = await captureProgram(runPlan, t.stdin, t.timeout);
    const actual = normalize(run.stdout);
    let ok;
    let reason = '';
    if (!run.ok) {
      ok = false;
      reason = run.error || 'не удалось запустить';
    } else if (t.expected !== null) {
      ok = actual === normalize(t.expected);
      if (!ok) reason = 'вывод не совпадает с ожидаемым';
    } else if (t.expectExitCode !== null) {
      ok = run.code === t.expectExitCode;
      if (!ok) reason = `код возврата ${run.code}, ожидался ${t.expectExitCode}`;
    } else {
      ok = run.code === 0 && !run.timedOut;
      if (run.timedOut) reason = 'превышено время ожидания';
      else if (run.code !== 0) reason = `код возврата ${run.code}`;
    }
    results.push({
      name: t.name,
      ok,
      reason,
      expected: clip(t.expected === null ? null : normalize(t.expected)),
      actual: clip(actual),
      stderr: clip(run.stderr),
      code: run.code,
      duration: run.duration || 0,
      timedOut: !!run.timedOut,
      input: clip(t.stdin, 4000)
    });
  }

  return {
    ok: results.every((r) => r.ok),
    path: info.path,
    results,
    buildOutput: build.output ? clip(build.output) : ''
  };
}

module.exports = { runTests, readTests, testsPathFor, normalize };
