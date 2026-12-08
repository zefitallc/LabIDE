'use strict';

const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const active = new Map();
let counter = 0;

function newRunId() {
  counter += 1;
  return `run_${Date.now().toString(36)}_${counter}`;
}

function safeName(name) {
  return String(name).replace(/[^\w.\-]+/g, '_');
}

function quote(s) {
  return `"${String(s).replace(/"/g, '\\"')}"`;
}

function quoteArg(s) {
  const str = String(s);
  return /\s/.test(str) || str.includes('"') ? quote(str) : str;
}

function splitArgs(text) {
  const out = [];
  let cur = '';
  let inQuote = false;
  let quoteChar = '';
  const src = String(text || '');
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inQuote) {
      if (ch === quoteChar) inQuote = false;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      inQuote = true;
      quoteChar = ch;
    } else if (/\s/.test(ch)) {
      if (cur) {
        out.push(cur);
        cur = '';
      }
    } else {
      cur += ch;
    }
  }
  if (cur) out.push(cur);
  return out;
}

function javaSourceInfo(file) {
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch {
    /* ignore */
  }
  const pkg = (text.match(/^\s*package\s+([\w.]+)\s*;/m) || [])[1] || '';
  const pub = (
    text.match(/\bpublic\s+(?:final\s+|abstract\s+|sealed\s+)?(?:class|interface|enum|record)\s+([A-Za-z_$][\w$]*)/) || []
  )[1];
  const any = (text.match(/\b(?:class|interface|enum|record)\s+([A-Za-z_$][\w$]*)/) || [])[1];
  const base = path.basename(file, path.extname(file)).replace(/[^\w$]/g, '_');
  const cls = pub || any || base;
  return { pkg, cls, fqn: pkg ? `${pkg}.${cls}` : cls };
}

function cmdStep(label, stage, commandLine, cwd) {
  return {
    label,
    stage,
    cmd: 'cmd.exe',
    args: ['/d', '/s', '/c', commandLine],
    cwd,
    display: commandLine
  };
}

function directStep(label, stage, cmd, args, cwd) {
  return { label, stage, cmd, args, cwd, display: [cmd, ...args].map(quoteArg).join(' ') };
}

function msvcLine(vcvars, exe, args) {
  const call = vcvars ? `call ${quote(vcvars)} >nul && ` : '';
  return `chcp 65001>nul & ${call}${quote(exe)} ${args.map(quoteArg).join(' ')}`;
}

function preparePlan(mode, file, settings, detection) {
  const cfg = detection.langs[mode];
  if (!cfg || !cfg.ok) {
    const label = { cpp: 'C++', java: 'Java', csharp: 'C#', masm64: 'MASM x64', masm32: 'MASM x86', masm16: 'MASM DOS' }[mode] || mode;
    throw new Error(`Инструменты для ${label} не найдены. Откройте «Инструменты» и установите компиляторы.`);
  }

  const dir = path.dirname(file);
  const base = safeName(path.basename(file, path.extname(file)));
  const buildDir = path.join(dir, '.build', base);
  fs.mkdirSync(buildDir, { recursive: true });
  const exe = path.join(buildDir, `${base}.exe`);
  const obj = path.join(buildDir, `${base}.obj`);
  const extra = {
    cpp: splitArgs(settings.extraFlags && settings.extraFlags.cpp),
    java: splitArgs(settings.extraFlags && settings.extraFlags.java),
    csharp: splitArgs(settings.extraFlags && settings.extraFlags.csharp),
    masm: splitArgs(settings.extraFlags && settings.extraFlags.masm)
  };
  const runArgs = splitArgs(settings.runArgs);
  const entry = String(settings.masmEntry || 'main').trim() || 'main';

  let steps = [];
  let run = null;
  let note = '';
  let plan = { mode, file, dir, buildDir, exe, obj, steps, run, cfg, note };

  if (mode === 'cpp') {
    steps.push(
      directStep(
        `Сборка C++ (${cfg.kind === 'msvc' ? 'cl' : cfg.kind === 'clang' ? 'clang++' : 'g++'})`,
        'compile',
        cfg.path,
        [
          ...(cfg.kind === 'msvc'
            ? ['/nologo', '/EHsc', '/std:c++17', '/utf-8', '/Zi', '/Od', `/Fe:${exe}`, `/Fo:${obj}`]
            : [
                '-std=c++17',
                '-O0',
                '-g',
                '-Wall',
                '-Wextra',
                '-finput-charset=UTF-8',
                '-fexec-charset=UTF-8',
                '-fdiagnostics-color=never',
                '-o',
                exe
              ]),
          file,
          ...extra.cpp
        ],
        dir
      )
    );
    // MSVC needs its environment; rebuild the step through vcvars.
    if (cfg.kind === 'msvc') {
      const args = steps[0].args;
      steps[0] = cmdStep(steps[0].label, 'compile', msvcLine(cfg.vcvars || detection.tools.vcvars64.path, cfg.path, args), dir);
    }
    run = { cmd: exe, args: runArgs, cwd: dir };
  } else if (mode === 'java') {
    const info = javaSourceInfo(file);
    plan.java = info;
    const classes = path.join(buildDir, 'classes');
    fs.mkdirSync(classes, { recursive: true });
    steps.push(
      directStep(
        'Компиляция Java (javac)',
        'compile',
        cfg.javac,
        [
          '-encoding',
          'UTF-8',
          '-J-Dstdout.encoding=UTF-8',
          '-J-Dstderr.encoding=UTF-8',
          '-J-Dfile.encoding=UTF-8',
          '-d',
          classes,
          file,
          ...extra.java
        ],
        dir
      )
    );
    run = {
      cmd: cfg.java,
      args: [
        '-Dfile.encoding=UTF-8',
        '-Dstdout.encoding=UTF-8',
        '-Dstderr.encoding=UTF-8',
        '-cp',
        classes,
        info.fqn,
        ...runArgs
      ],
      cwd: dir
    };
    plan.classes = classes;
  } else if (mode === 'csharp') {
    steps.push(
      directStep(
        'Компиляция C# (csc)',
        'compile',
        cfg.csc,
        [
          '/nologo',
          '/codepage:65001',
          '/target:exe',
          '/platform:anycpu',
          `/out:${exe}`,
          ...extra.csharp,
          file
        ],
        dir
      )
    );
    const bat = path.join(buildDir, 'run-csharp.bat');
    fs.writeFileSync(
      bat,
      `@echo off\r\nchcp 65001>nul\r\n"%~dp0${path.basename(exe)}" %*\r\n`,
      'ascii'
    );
    run = { cmd: 'cmd.exe', args: ['/d', '/c', bat, ...runArgs], cwd: dir };
    plan.bat = bat;
  } else if (mode === 'masm64' || mode === 'masm32') {
    const is64 = mode === 'masm64';
    const libs = String(settings.masmLibs || 'kernel32.dll')
      .split(/[;,\s]+/)
      .filter(Boolean)
      .map((lib) => (cfg.kind === 'msvc' ? lib.replace(/\.dll$/i, '.lib') : lib));
    if (!libs.length) libs.push(cfg.kind === 'msvc' ? 'kernel32.lib' : 'kernel32.dll');

    if (cfg.kind === 'uasm') {
      steps.push(
        directStep(
          `Ассемблирование (UASM, ${is64 ? 'x64' : 'x86'})`,
          'compile',
          cfg.assembler,
          [is64 ? '-win64' : '-coff', '-Fo', obj, file, ...extra.masm],
          dir
        )
      );
      steps.push(
        directStep('Компоновка (GoLink)', 'link', cfg.linker, [
          '/console',
          `/entry:${entry}`,
          obj,
          ...libs
        ], buildDir)
      );
    } else {
      const vcvars = cfg.vcvars || (is64 ? detection.tools.vcvars64.path : detection.tools.vcvars32.path);
      const asmArgs = is64
        ? ['/nologo', '/c', `/Fo${obj}`, file, ...extra.masm]
        : ['/nologo', '/c', '/coff', `/Fo${obj}`, file, ...extra.masm];
      steps.push(cmdStep(`Ассемблирование (${is64 ? 'ml64' : 'ml'})`, 'compile', msvcLine(vcvars, cfg.assembler, asmArgs), dir));
      const linkArgs = ['/nologo', '/subsystem:console', `/entry:${entry}`, `/out:${exe}`, obj, ...libs];
      steps.push(cmdStep('Компоновка (link)', 'link', msvcLine(vcvars, cfg.linker, linkArgs), dir));
    }
    run = { cmd: exe, args: runArgs, cwd: dir };
  } else if (mode === 'masm16') {
    steps.push(
      directStep('Ассемблирование (UASM, DOS MZ)', 'compile', cfg.assembler, [
        '-mz',
        '-Fo',
        exe,
        file,
        ...extra.masm
      ], dir)
    );
    plan.dosbox = cfg.dosbox;
    run = null;
    note = '16-битная программа запускается в DOSBox (окно эмулятора).';
  } else {
    throw new Error(`Неизвестный режим: ${mode}`);
  }

  plan.steps = steps;
  plan.run = run;
  return plan;
}

class Decoder {
  constructor() {
    this.utf8 = new TextDecoder('utf-8', { fatal: false });
    this.cp866 = new TextDecoder('ibm866');
    this.fallback = false;
  }

  push(buffer) {
    if (this.fallback) return this.cp866.decode(buffer);
    const text = this.utf8.decode(buffer, { stream: true });
    const bad = (text.match(/\uFFFD/g) || []).length;
    if (bad >= 2 && bad > text.length * 0.15) {
      this.fallback = true;
      return this.cp866.decode(buffer);
    }
    return text;
  }
}

function attachStream(child, streamName, emit, runId, stage) {
  const decoder = new Decoder();
  child[streamName].on('data', (buf) => {
    const text = decoder.push(buf);
    if (text) emit({ type: 'data', runId, stage, stream: streamName === 'stdout' ? 'stdout' : 'stderr', text });
  });
}

function stepSpawn(step) {
  return spawn(step.cmd, step.args, {
    cwd: step.cwd,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
  });
}

function runStepStreaming(step, runId, emit) {
  return new Promise((resolve) => {
    const started = Date.now();
    emit({
      type: 'stage',
      runId,
      stage: step.stage,
      label: step.label,
      command: step.display || ''
    });
    let child;
    try {
      child = stepSpawn(step);
    } catch (err) {
      emit({ type: 'data', runId, stage: step.stage, stream: 'stderr', text: `Не удалось запустить: ${err.message}\n` });
      emit({ type: 'stageEnd', runId, stage: step.stage, code: -1, duration: 0 });
      return resolve(-1);
    }
    active.set(runId, { child, stage: step.stage });
    attachStream(child, 'stdout', emit, runId, step.stage);
    attachStream(child, 'stderr', emit, runId, step.stage);
    child.on('error', (err) => {
      emit({ type: 'data', runId, stage: step.stage, stream: 'stderr', text: `${err.message}\n` });
    });
    child.on('close', (code) => {
      active.delete(runId);
      const duration = Date.now() - started;
      emit({ type: 'stageEnd', runId, stage: step.stage, code: typeof code === 'number' ? code : -1, duration });
      resolve(typeof code === 'number' ? code : -1);
    });
  });
}

function spawnProgram(plan, runId, emit) {
  const spec = plan.run;
  const started = Date.now();
  emit({ type: 'runStart', runId, command: [spec.cmd, ...spec.args].map(quoteArg).join(' ') });
  let child;
  try {
    child = spawn(spec.cmd, spec.args, {
      cwd: spec.cwd,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
    });
  } catch (err) {
    emit({ type: 'data', runId, stage: 'run', stream: 'stderr', text: `Не удалось запустить программу: ${err.message}\n` });
    emit({ type: 'exit', runId, code: -1, duration: 0 });
    emit({ type: 'done', runId, ok: false });
    return null;
  }

  active.set(runId, { child, stage: 'run' });
  attachStream(child, 'stdout', emit, runId, 'run');
  attachStream(child, 'stderr', emit, runId, 'run');

  child.stdin.on('error', () => {
    /* программа уже завершилась — игнорируем */
  });
  child.on('error', (err) => {
    emit({ type: 'data', runId, stage: 'run', stream: 'stderr', text: `${err.message}\n` });
  });
  child.on('close', (code) => {
    active.delete(runId);
    emit({
      type: 'exit',
      runId,
      code: typeof code === 'number' ? code : -1,
      duration: Date.now() - started
    });
    emit({ type: 'done', runId, ok: true });
  });
  return child;
}

function dosShortPath(p) {
  try {
    const target = String(p).replace(/'/g, "''");
    const script =
      `$fso = New-Object -ComObject Scripting.FileSystemObject; ` +
      `if (Test-Path -LiteralPath '${target}' -PathType Container) { $fso.GetFolder('${target}').ShortPath } else { $fso.GetFile('${target}').ShortPath }`;
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15000
    });
    const line = String(r.stdout || '').trim().split(/\r?\n/).pop() || '';
    if (line && fs.existsSync(line)) return line;
  } catch {
    /* DOSBox на некоторых системах не понимает Юникод в путях — используем короткий путь 8.3 */
  }
  return p;
}

function launchDosbox(plan, runId, emit) {
  if (!plan.dosbox) {
    emit({
      type: 'data',
      runId,
      stage: 'run',
      stream: 'system',
      text: 'DOSBox не найден. Установите DOSBox (https://www.dosbox.com) и укажите путь в «Инструментах».\n'
    });
    emit({ type: 'done', runId, ok: false, error: 'dosbox' });
    return false;
  }
  const exeName = path.basename(plan.exe);
  const mountDir = dosShortPath(path.dirname(plan.exe));
  const conf = [
    '[sdl]',
    'autolock=false',
    '',
    '[autoexec]',
    `mount c ${quote(mountDir)}`,
    'c:',
    exeName
  ].join('\r\n');
  const confPath = path.join(plan.buildDir, 'run-dosbox.conf');
  fs.writeFileSync(confPath, conf, 'ascii');
  const confArg = dosShortPath(confPath);
  const child = spawn(plan.dosbox, ['-conf', confArg, '-noconsole'], {
    cwd: plan.buildDir,
    detached: true,
    stdio: 'ignore',
    windowsHide: false
  });
  child.unref();
  emit({ type: 'data', runId, stage: 'run', stream: 'system', text: `Запущено в DOSBox: ${exeName}\n` });
  emit({ type: 'done', runId, ok: true, dosbox: true });
  return true;
}

async function buildAndRun(params, settings, detection, emit) {
  const runId = newRunId();
  const mode = params.mode;
  const file = params.file;
  emit({ type: 'start', runId, mode, file });

  let plan;
  try {
    plan = preparePlan(mode, file, settings, detection);
  } catch (err) {
    emit({ type: 'data', runId, stage: 'compile', stream: 'stderr', text: `${err.message}\n` });
    emit({ type: 'done', runId, ok: false, error: err.message });
    return { runId, ok: false };
  }

  emit({ type: 'plan', runId, steps: plan.steps.map((s) => ({ label: s.label, stage: s.stage })) });

  for (const step of plan.steps) {
    const code = await runStepStreaming(step, runId, emit);
    if (code !== 0) {
      emit({ type: 'done', runId, ok: false, buildFailed: true });
      return { runId, ok: false };
    }
  }

  if (!params.run) {
    emit({ type: 'done', runId, ok: true, built: true });
    return { runId, ok: true };
  }

  if (mode === 'masm16') {
    launchDosbox(plan, runId, emit);
    return { runId, ok: true };
  }

  spawnProgram(plan, runId, emit);
  return { runId, ok: true, started: true };
}

// ---- capturing helpers for the test runner ----

function captureStep(step, timeout = 120000) {
  return new Promise((resolve) => {
    const started = Date.now();
    let out = '';
    let err = '';
    let child;
    try {
      child = spawn(step.cmd, step.args, {
        cwd: step.cwd,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch (e) {
      return resolve({ code: -1, out: '', err: e.message, duration: 0 });
    }
    const dOut = new Decoder();
    const dErr = new Decoder();
    const timer = setTimeout(() => {
      try {
        spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
      } catch {
        /* ignore */
      }
    }, timeout);
    child.stdout.on('data', (b) => {
      out += dOut.push(b);
    });
    child.stderr.on('data', (b) => {
      err += dErr.push(b);
    });
    child.on('error', (e) => {
      err += e.message;
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: typeof code === 'number' ? code : -1, out, err, duration: Date.now() - started });
    });
  });
}

async function buildForTests(plan) {
  let out = '';
  for (const step of plan.steps) {
    const res = await captureStep(step);
    out += res.out + res.err;
    if (res.code !== 0) return { ok: false, code: res.code, output: out, failedStep: step.label };
  }
  return { ok: true, output: out };
}

function captureProgram(plan, input, timeout = 5000) {
  return new Promise((resolve) => {
    if (!plan.run) {
      return resolve({ ok: false, error: 'Для этого режима нет запуска через консоль (DOSBox).', stdout: '', stderr: '', code: null });
    }
    const spec = plan.run;
    const started = Date.now();
    let out = '';
    let err = '';
    let timedOut = false;
    let child;
    try {
      child = spawn(spec.cmd, spec.args, {
        cwd: spec.cwd,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe']
      });
    } catch (e) {
      return resolve({ ok: false, error: e.message, stdout: '', stderr: '', code: null });
    }
    const dOut = new Decoder();
    const dErr = new Decoder();
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
      } catch {
        /* ignore */
      }
    }, Math.max(500, timeout));
    child.stdout.on('data', (b) => {
      out += dOut.push(b);
    });
    child.stderr.on('data', (b) => {
      err += dErr.push(b);
    });
    child.stdin.on('error', () => {});
    child.on('error', (e) => {
      err += e.message;
    });
    if (input) child.stdin.write(input);
    child.stdin.end();
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        ok: true,
        stdout: out,
        stderr: err,
        code: typeof code === 'number' ? code : -1,
        timedOut,
        duration: Date.now() - started
      });
    });
  });
}

function sendInput(runId, data, eof) {
  const entry = active.get(runId);
  if (!entry || entry.stage !== 'run') return false;
  try {
    if (data) entry.child.stdin.write(data);
    if (eof) entry.child.stdin.end();
    return true;
  } catch {
    return false;
  }
}

function stop(runId) {  const entry = active.get(runId);
  if (!entry) return false;
  try {
    if (entry.child.pid) {
      spawn('taskkill', ['/pid', String(entry.child.pid), '/T', '/F'], { windowsHide: true });
    }
  } catch {
    /* ignore */
  }
  try {
    entry.child.kill();
  } catch {
    /* ignore */
  }
  return true;
}

function stopAll() {
  for (const id of [...active.keys()]) stop(id);
}

module.exports = {
  buildAndRun,
  preparePlan,
  buildForTests,
  captureStep,
  captureProgram,
  sendInput,
  stop,
  stopAll,
  splitArgs,
  javaSourceInfo
};
