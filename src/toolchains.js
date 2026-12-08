'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const https = require('https');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
let TOOLS_DIR = path.join(ROOT, 'tools');

function setToolsDir(dir) {
  if (dir) TOOLS_DIR = path.resolve(dir);
  return TOOLS_DIR;
}

const DOWNLOADS = {
  w64devkit: 'https://github.com/skeeto/w64devkit/releases/download/v2.12.0/w64devkit-x64-2.12.0.7z.exe',
  uasm: 'https://github.com/Terraspace/UASM/releases/download/v2.60/uasm260_x64.zip',
  golink: 'https://www.godevtool.com/Golink.zip',
  jdk: 'https://api.adoptium.net/v3/binary/latest/21/ga/windows/x64/jdk/hotspot/normal/eclipse?project=jdk'
};

function isFile(p) {
  try {
    return !!p && fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function firstExisting(list) {
  for (const p of list) {
    if (isFile(p)) return p;
  }
  return '';
}

function where(name) {
  try {
    const r = spawnSync('where.exe', [name], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 6000
    });
    return String(r.stdout || '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(isFile);
  } catch {
    return [];
  }
}

function probe(file, args, timeout = 6000) {
  try {
    const r = spawnSync(file, args, {
      encoding: 'utf8',
      windowsHide: true,
      timeout,
      maxBuffer: 4 * 1024 * 1024
    });
    return {
      text: `${r.stdout || ''}\n${r.stderr || ''}`.trim(),
      code: typeof r.status === 'number' ? r.status : -1
    };
  } catch {
    return { text: '', code: -1 };
  }
}

function firstLine(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find(Boolean) || '';
}

function versionOf(text, re) {
  const m = String(text || '').match(re);
  return m ? m[1] : '';
}

function jdkCandidates() {
  const found = [];
  if (process.env.JAVA_HOME) found.push(path.join(process.env.JAVA_HOME, 'bin', 'javac.exe'));
  found.push(...where('javac.exe'));

  // JDK, установленная приложением в tools\jdk (архив Adoptium с вложенной папкой).
  const bundledRoot = path.join(TOOLS_DIR, 'jdk');
  try {
    found.push(path.join(bundledRoot, 'bin', 'javac.exe'));
    for (const entry of fs.readdirSync(bundledRoot, { withFileTypes: true })) {
      if (entry.isDirectory()) found.push(path.join(bundledRoot, entry.name, 'bin', 'javac.exe'));
    }
  } catch {
    /* ignore */
  }

  const roots = [
    'C:\\Program Files\\Java',
    'C:\\Program Files\\Eclipse Adoptium',
    'C:\\Program Files\\Microsoft',
    'C:\\Program Files\\Amazon Corretto',
    'C:\\Program Files\\Zulu',
    'C:\\Program Files\\BellSoft',
    'C:\\Program Files\\Semeru',
    path.join(os.homedir(), '.jdks'),
    path.join(os.homedir(), '.gradle', 'jdks')
  ];

  for (const root of roots) {
    let entries = [];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const base = path.join(root, entry.name);
      found.push(path.join(base, 'bin', 'javac.exe'));
      try {
        for (const sub of fs.readdirSync(base, { withFileTypes: true })) {
          if (sub.isDirectory()) found.push(path.join(base, sub.name, 'bin', 'javac.exe'));
        }
      } catch {
        /* ignore */
      }
    }
  }
  return [...new Set(found)].filter(isFile);
}

function vswherePath() {
  const roots = [
    process.env['ProgramFiles(x86)'],
    process.env.ProgramFiles,
    'C:\\Program Files (x86)',
    'C:\\Program Files'
  ].filter(Boolean);
  for (const root of roots) {
    const p = path.join(root, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
    if (isFile(p)) return p;
  }
  return '';
}

function findVisualStudio() {
  const vswhere = vswherePath();
  if (vswhere) {
    const r = spawnSync(
      vswhere,
      [
        '-latest',
        '-products',
        '*',
        '-requires',
        'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
        '-property',
        'installationPath'
      ],
      { encoding: 'utf8', windowsHide: true, timeout: 15000 }
    );
    const p = String(r.stdout || '').trim().split(/\r?\n/)[0];
    if (p && fs.existsSync(p)) return p;
  }
  // Fallback: common install locations.
  const guesses = [
    'C:\\Program Files\\Microsoft Visual Studio\\2022\\Community',
    'C:\\Program Files\\Microsoft Visual Studio\\2022\\Professional',
    'C:\\Program Files\\Microsoft Visual Studio\\2022\\BuildTools',
    'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools',
    'C:\\Program Files\\Microsoft Visual Studio\\18\\Community',
    'C:\\Program Files\\Microsoft Visual Studio\\18\\BuildTools'
  ];
  for (const g of guesses) {
    if (fs.existsSync(path.join(g, 'VC', 'Auxiliary', 'Build'))) return g;
  }
  return '';
}

function findVsTools(vsPath) {
  const out = { cl: '', ml: '', ml64: '', link: '', vcvars32: '', vcvars64: '' };
  if (!vsPath) return out;
  out.vcvars64 = firstExisting([path.join(vsPath, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat')]);
  out.vcvars32 = firstExisting([path.join(vsPath, 'VC', 'Auxiliary', 'Build', 'vcvars32.bat')]);

  const msvcRoot = path.join(vsPath, 'VC', 'Tools', 'MSVC');
  let versions = [];
  try {
    versions = fs
      .readdirSync(msvcRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort()
      .reverse();
  } catch {
    return out;
  }

  for (const ver of versions) {
    const base = path.join(msvcRoot, ver, 'bin');
    const candidates = {
      cl: [
        path.join(base, 'Hostx64', 'x64', 'cl.exe'),
        path.join(base, 'Hostx86', 'x86', 'cl.exe')
      ],
      ml64: [
        path.join(base, 'Hostx64', 'x64', 'ml64.exe'),
        path.join(base, 'Hostx86', 'x64', 'ml64.exe')
      ],
      ml: [
        path.join(base, 'Hostx64', 'x86', 'ml.exe'),
        path.join(base, 'Hostx86', 'x86', 'ml.exe')
      ],
      link: [
        path.join(base, 'Hostx64', 'x64', 'link.exe'),
        path.join(base, 'Hostx86', 'x86', 'link.exe')
      ]
    };
    for (const key of Object.keys(candidates)) {
      if (!out[key]) out[key] = firstExisting(candidates[key]);
    }
    if (out.cl && out.ml64 && out.ml && out.link) break;
  }
  return out;
}

function findDosbox() {
  const direct = [
    ...where('dosbox.exe'),
    ...where('dosbox-x.exe'),
    'C:\\Program Files\\DOSBox-0.74-3\\DOSBox.exe',
    'C:\\Program Files (x86)\\DOSBox-0.74-3\\DOSBox.exe',
    'C:\\Program Files\\DOSBox-X\\dosbox-x.exe',
    'C:\\Program Files\\DOSBox-X\\dosbox-x.exe'
  ];
  const found = firstExisting(direct);
  if (found) return found;

  for (const base of ['C:\\Program Files', 'C:\\Program Files (x86)']) {
    try {
      for (const d of fs.readdirSync(base, { withFileTypes: true })) {
        if (!d.isDirectory() || !/dosbox/i.test(d.name)) continue;
        for (const exe of ['DOSBox.exe', 'dosbox.exe', 'dosbox-x.exe', 'DOSBox-X.exe']) {
          const p = path.join(base, d.name, exe);
          if (isFile(p)) return p;
        }
      }
    } catch {
      /* ignore */
    }
  }
  return '';
}

function toolInfo(p, version = '') {
  return { path: p || '', version, ok: isFile(p) };
}

function detectAll(settings) {
  const s = settings || {};
  const overrides = s.tools || {};

  const gpp = firstExisting([
    overrides.gpp,
    path.join(TOOLS_DIR, 'w64devkit', 'bin', 'g++.exe'),
    ...where('g++.exe')
  ]);
  const clang = firstExisting([overrides.clang, ...where('clang++.exe')]);

  const vsPath = findVisualStudio();
  const vs = findVsTools(vsPath);
  const cl = firstExisting([overrides.cl, vs.cl]);
  const vcvars64 = firstExisting([overrides.vcvars64, vs.vcvars64]);
  const vcvars32 = firstExisting([overrides.vcvars32, vs.vcvars32]);
  const ml64 = firstExisting([overrides.ml64, vs.ml64]);
  const ml = firstExisting([overrides.ml, vs.ml]);
  const link = firstExisting([overrides.link, vs.link]);

  const javac = firstExisting([overrides.javac, ...jdkCandidates()]);
  const java = firstExisting([
    overrides.java,
    javac ? path.join(path.dirname(javac), 'java.exe') : '',
    ...where('java.exe')
  ]);

  const windir = process.env.WINDIR || process.env.SystemRoot || 'C:\\Windows';
  const csc = firstExisting([
    overrides.csc,
    vsPath ? path.join(vsPath, 'MSBuild', 'Current', 'Bin', 'Roslyn', 'csc.exe') : '',
    path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(windir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
    ...where('csc.exe')
  ]);

  const uasm = firstExisting([
    overrides.uasm,
    path.join(TOOLS_DIR, 'uasm', 'uasm64.exe'),
    ...where('uasm64.exe'),
    ...where('uasm.exe')
  ]);
  const golink = firstExisting([
    overrides.golink,
    path.join(TOOLS_DIR, 'golink', 'GoLink.exe'),
    ...where('GoLink.exe'),
    ...where('golink.exe')
  ]);
  const dosbox = firstExisting([overrides.dosbox, findDosbox()]);

  const gppVer = gpp ? versionOf(probe(gpp, ['--version']).text, /(\d+\.\d+\.\d+)/) : '';
  const clangVer = clang ? versionOf(probe(clang, ['--version']).text, /(\d+\.\d+\.\d+)/) : '';
  const javacOut = javac ? probe(javac, ['-version']).text : '';
  const javaVer = versionOf(javacOut, /(?:javac|openjdk)\s+([\d.]+)/i) || versionOf(javacOut, /(\d+\.\d+\.\d+)/);
  const uasmVer = uasm ? versionOf(probe(uasm, []).text, /UASM\s+v?([\d.]+)/i) : '';
  const golinkVer = golink ? versionOf(probe(golink, []).text, /Version\s+([\d.]+)/i) : '';
  const cscVer = csc ? versionOf(probe(csc, ['/?']).text, /version\s+([\d.]+)/i) : '';
  const dosboxVer = '';

  const tools = {
    gpp: toolInfo(gpp, gppVer),
    clang: toolInfo(clang, clangVer),
    cl: toolInfo(cl, ''),
    vcvars64: toolInfo(vcvars64, ''),
    vcvars32: toolInfo(vcvars32, ''),
    ml64: toolInfo(ml64, ''),
    ml: toolInfo(ml, ''),
    link: toolInfo(link, ''),
    javac: toolInfo(javac, javaVer),
    java: toolInfo(java, javaVer),
    csc: toolInfo(csc, cscVer),
    uasm: toolInfo(uasm, uasmVer),
    golink: toolInfo(golink, golinkVer),
    dosbox: toolInfo(dosbox, dosboxVer),
    vsPath: { path: vsPath, ok: !!vsPath }
  };

  // ---- C++ ----
  let cpp = { ok: false, kind: '', label: 'не найден', detail: 'Установите MinGW-w64 или Visual Studio Build Tools' };
  if (gpp) {
    cpp = { ok: true, kind: 'gcc', path: gpp, label: `g++ ${gppVer || ''}`.trim(), detail: gpp };
  } else if (clang) {
    cpp = { ok: true, kind: 'clang', path: clang, label: `clang++ ${clangVer || ''}`.trim(), detail: clang };
  } else if (cl && vcvars64) {
    cpp = { ok: true, kind: 'msvc', path: cl, label: 'MSVC (Visual Studio)', detail: cl };
  }

  // ---- Java ----
  let javaLang = { ok: false, javac: '', java: '', label: 'не найден', detail: 'Установите JDK 17+' };
  if (javac && java) {
    javaLang = {
      ok: true,
      javac,
      java,
      label: `JDK ${javaVer || ''}`.trim(),
      detail: path.dirname(path.dirname(javac))
    };
  } else if (javac) {
    javaLang = { ok: false, javac, java: '', label: 'javac есть, java не найден', detail: javac };
  }

  // ---- C# ----
  const csharp = csc
    ? { ok: true, csc, label: `C# csc ${cscVer || ''}`.trim(), detail: csc }
    : { ok: false, csc: '', label: 'не найден', detail: 'Установите .NET Framework 4.8 или Visual Studio' };

  // ---- MASM ----
  const engine = s.masmEngine === 'msvc' ? 'msvc' : 'uasm';
  const msvcEngineOk = !!(ml64 && link && vcvars64);
  const uasmEngineOk = !!(uasm && golink);
  let kind = '';
  if (engine === 'uasm' && uasmEngineOk) kind = 'uasm';
  else if (engine === 'msvc' && msvcEngineOk) kind = 'msvc';
  else if (uasmEngineOk) kind = 'uasm';
  else if (msvcEngineOk) kind = 'msvc';

  let masm64 = { ok: false, kind: '', label: 'не найден', detail: 'Установите UASM + GoLink или Visual Studio Build Tools' };
  if (kind === 'uasm') {
    masm64 = {
      ok: true,
      kind,
      assembler: uasm,
      linker: golink,
      label: `UASM ${uasmVer || ''} + GoLink`.replace(/\s+/g, ' ').trim(),
      detail: uasm
    };
  } else if (kind === 'msvc') {
    masm64 = {
      ok: true,
      kind,
      assembler: ml64,
      linker: link,
      vcvars: vcvars64,
      label: 'ml64 + link (Visual Studio)',
      detail: ml64
    };
  }

  let masm32 = { ok: false, kind: '', label: 'не найден', detail: 'Установите UASM + GoLink или Visual Studio Build Tools' };
  if (kind === 'uasm') {
    masm32 = {
      ok: true,
      kind,
      assembler: uasm,
      linker: golink,
      label: `UASM ${uasmVer || ''} + GoLink (x86)`.replace(/\s+/g, ' ').trim(),
      detail: uasm
    };
  } else if (kind === 'msvc' && ml && link && vcvars32) {
    masm32 = {
      ok: true,
      kind: 'msvc',
      assembler: ml,
      linker: link,
      vcvars: vcvars32,
      label: 'ml + link (Visual Studio, x86)',
      detail: ml
    };
  }

  const masm16 = {
    ok: !!uasm,
    assembler: uasm,
    dosbox,
    kind: 'uasm16',
    label: uasm ? `UASM ${uasmVer || ''} · DOS` : 'не найден',
    detail: uasm
  };

  return {
    tools,
    langs: { cpp, java: javaLang, csharp, masm64, masm32, masm16 },
    checks: {
      cpp: cpp.ok,
      java: javaLang.ok,
      csharp: csharp.ok,
      masm: masm64.ok,
      masm16: masm16.ok,
      dosbox: !!dosbox
    }
  };
}

function download(url, dest, onDelta) {
  return new Promise((resolve, reject) => {
    const go = (u, redirects) => {
      if (redirects > 8) return reject(new Error('Слишком много перенаправлений'));
      const req = https.get(
        u,
        { headers: { 'User-Agent': 'LabIDE/1.0 (educational app)' } },
        (res) => {
          const code = res.statusCode || 0;
          if ([301, 302, 303, 307, 308].includes(code) && res.headers.location) {
            res.resume();
            const next = new URL(res.headers.location, u).toString();
            return go(next, redirects + 1);
          }
          if (code !== 200) {
            res.resume();
            return reject(new Error(`HTTP ${code}: ${u}`));
          }
          const total = Number(res.headers['content-length'] || 0);
          let received = 0;
          const file = fs.createWriteStream(dest);
          res.on('data', (chunk) => {
            received += chunk.length;
            if (onDelta) onDelta(received, total);
          });
          res.on('error', reject);
          file.on('error', reject);
          file.on('finish', () => file.close(() => resolve(dest)));
          res.pipe(file);
        }
      );
      req.on('error', reject);
      req.setTimeout(45000, () => req.destroy(new Error('Тайм-аут загрузки')));
    };
    go(url, 0);
  });
}

function extractZip(zip, dest) {
  fs.mkdirSync(dest, { recursive: true });
  const r = spawnSync('tar.exe', ['-xf', zip, '-C', dest], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 180000
  });
  if (r.status !== 0) {
    const r2 = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        `Expand-Archive -LiteralPath '${zip.replace(/'/g, "''")}' -DestinationPath '${dest.replace(/'/g, "''")}' -Force`
      ],
      { encoding: 'utf8', windowsHide: true, timeout: 180000 }
    );
    if (r2.status !== 0) throw new Error(firstLine(r2.stderr) || 'Не удалось распаковать архив');
  }
}

async function installMissing(onProgress) {
  fs.mkdirSync(TOOLS_DIR, { recursive: true });
  const tmp = path.join(TOOLS_DIR, '_download');
  fs.mkdirSync(tmp, { recursive: true });
  const report = (step, label, phase, percent, message) => {
    if (onProgress) onProgress({ step, label, phase, percent, message });
  };
  const results = [];

  const steps = [
    {
      id: 'w64devkit',
      label: 'MinGW-w64 (C++)',
      installed: () => isFile(path.join(TOOLS_DIR, 'w64devkit', 'bin', 'g++.exe')),
      run: async () => {
        const sfx = path.join(tmp, 'w64devkit.exe');
        let last = -1;
        await download(DOWNLOADS.w64devkit, sfx, (got, total) => {
          const pct = total ? Math.round((got / total) * 90) : 0;
          if (pct !== last) {
            last = pct;
            report('w64devkit', 'MinGW-w64 (C++)', 'download', pct, `${Math.round(got / 1048576)} МБ из ${Math.round(total / 1048576)} МБ`);
          }
        });
        report('w64devkit', 'MinGW-w64 (C++)', 'extract', 92, 'Распаковка…');
        const r = spawnSync(sfx, ['-y', `-o${TOOLS_DIR}`], {
          cwd: TOOLS_DIR,
          windowsHide: true,
          timeout: 300000
        });
        if (r.status !== 0 || !isFile(path.join(TOOLS_DIR, 'w64devkit', 'bin', 'g++.exe'))) {
          throw new Error('Не удалось распаковать w64devkit');
        }
      }
    },
    {
      id: 'jdk',
      label: 'JDK (Java 21)',
      installed: () => jdkCandidates().length > 0,
      run: async () => {
        const zip = path.join(tmp, 'jdk.zip');
        let last = -1;
        await download(DOWNLOADS.jdk, zip, (got, total) => {
          const pct = total ? Math.round((got / total) * 90) : 0;
          if (pct !== last) {
            last = pct;
            report('jdk', 'JDK (Java 21)', 'download', pct, `${Math.round(got / 1048576)} МБ из ${Math.round((total || 0) / 1048576)} МБ`);
          }
        });
        report('jdk', 'JDK (Java 21)', 'extract', 92, 'Распаковка…');
        extractZip(zip, path.join(TOOLS_DIR, 'jdk'));
        if (!jdkCandidates().length) throw new Error('javac.exe не найден после распаковки JDK');
      }
    },
    {
      id: 'uasm',
      label: 'UASM (MASM-совместимый ассемблер)',
      installed: () => isFile(path.join(TOOLS_DIR, 'uasm', 'uasm64.exe')),
      run: async () => {
        const zip = path.join(tmp, 'uasm.zip');
        await download(DOWNLOADS.uasm, zip, (got, total) => {
          const pct = total ? Math.round((got / total) * 100) : 0;
          report('uasm', 'UASM (MASM-совместимый ассемблер)', 'download', pct, `${Math.round(got / 1048576)} МБ`);
        });
        report('uasm', 'UASM (MASM-совместимый ассемблер)', 'extract', 100, 'Распаковка…');
        extractZip(zip, path.join(TOOLS_DIR, 'uasm'));
        if (!isFile(path.join(TOOLS_DIR, 'uasm', 'uasm64.exe'))) throw new Error('uasm64.exe не найден после распаковки');
      }
    },
    {
      id: 'golink',
      label: 'GoLink (линковщик)',
      installed: () => isFile(path.join(TOOLS_DIR, 'golink', 'GoLink.exe')),
      run: async () => {
        const zip = path.join(tmp, 'golink.zip');
        await download(DOWNLOADS.golink, zip, (got) => {
          report('golink', 'GoLink (линковщик)', 'download', 50, `${Math.round(got / 1024)} КБ`);
        });
        report('golink', 'GoLink (линковщик)', 'extract', 80, 'Распаковка…');
        extractZip(zip, path.join(TOOLS_DIR, 'golink'));
        if (!isFile(path.join(TOOLS_DIR, 'golink', 'GoLink.exe'))) throw new Error('GoLink.exe не найден после распаковки');
      }
    },
    {
      id: 'dosbox',
      label: 'DOSBox (для 16-битных программ)',
      installed: () => !!findDosbox(),
      run: async () => {
        const winget = where('winget.exe')[0] || 'winget.exe';
        report('dosbox', 'DOSBox (для 16-битных программ)', 'download', 20, 'Установка через winget…');
        const r = spawnSync(
          winget,
          [
            'install',
            '-e',
            '--id',
            'DOSBox.DOSBox',
            '--accept-package-agreements',
            '--accept-source-agreements',
            '--silent'
          ],
          { encoding: 'utf8', windowsHide: true, timeout: 600000 }
        );
        report('dosbox', 'DOSBox (для 16-битных программ)', 'extract', 90, 'Проверка установки…');
        if (!findDosbox()) {
          throw new Error(
            firstLine(r.stderr) ||
              'Не удалось установить DOSBox автоматически. Скачайте с https://www.dosbox.com и укажите путь в настройках.'
          );
        }
      }
    }
  ];

  for (const step of steps) {
    try {
      if (step.installed()) {
        report(step.id, step.label, 'done', 100, 'Уже установлено');
        results.push({ id: step.id, label: step.label, ok: true, skipped: true });
        continue;
      }
      await step.run();
      report(step.id, step.label, 'done', 100, 'Готово');
      results.push({ id: step.id, label: step.label, ok: true });
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      report(step.id, step.label, 'error', 0, message);
      results.push({ id: step.id, label: step.label, ok: false, error: message });
    }
  }

  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* ignore */
  }

  return results;
}

module.exports = {
  ROOT,
  TOOLS_DIR,
  setToolsDir,
  DOWNLOADS,
  detectAll,
  installMissing,
  isFile,
  where,
  probe
};
