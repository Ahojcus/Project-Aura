#!/usr/bin/env node
// Checks the tools and dependencies that Aura needs.
//
//   node scripts/check-deps.mjs            Check and print warnings.
//   node scripts/check-deps.mjs --install  Install missing dependencies when possible.
//   node scripts/check-deps.mjs --strict   Exit with code 1 when a warning exists.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const flags = new Set(process.argv.slice(2));

if (flags.has('--help') || flags.has('-h')) {
  console.log('Usage: node scripts/check-deps.mjs [--install] [--strict]');
  process.exit(0);
}

const INSTALL = flags.has('--install') || flags.has('-i');
const STRICT = flags.has('--strict');
const isWin = process.platform === 'win32';

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const engines = pkg.engines || {};
const NODE_RANGE = engines.node || '>=18';
const NPM_RANGE = engines.npm || '>=9';
const CARGO_TOML = path.join(root, 'src-tauri', 'Cargo.toml');
const MIN_RUST = readMinRust();

function readMinRust() {
  try {
    const toml = fs.readFileSync(path.join(root, 'src-tauri', 'Cargo.toml'), 'utf8');
    const m = toml.match(/^\s*rust-version\s*=\s*"([^"]+)"/m);
    if (m) return m[1];
  } catch {
    // Use the fallback below.
  }
  return '1.90.0';
}

function parseVersion(value) {
  const m = String(value).match(/(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)];
}

function compare(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

const fmt = (v) => v.join('.');

function satisfiesOne(installed, range) {
  const r = range.trim();
  const min = parseVersion(r);
  if (!min) return true;
  const c = compare(installed, min);
  if (r.startsWith('^')) {
    if (c < 0) return false;
    if (min[0] > 0) return installed[0] === min[0];
    if (min[1] > 0) return installed[0] === 0 && installed[1] === min[1];
    return installed[0] === 0 && installed[1] === 0 && installed[2] === min[2];
  }
  if (r.startsWith('~')) return c >= 0 && installed[0] === min[0] && installed[1] === min[1];
  if (r.startsWith('>=')) return c >= 0;
  if (r.startsWith('>')) return c > 0;
  return c === 0;
}

function satisfies(installed, range) {
  return String(range)
    .split('||')
    .some((part) => satisfiesOne(installed, part.trim()));
}

function run(cmd, cmdArgs, opts = {}) {
  return spawnSync(cmd, cmdArgs, {
    cwd: root,
    encoding: 'utf8',
    timeout: 30000,
    ...opts,
  });
}

function runOk(cmd, cmdArgs, opts = {}) {
  const res = run(cmd, cmdArgs, opts);
  return !res.error && res.status === 0;
}

function detect(cmd, cmdArgs) {
  const res = run(cmd, cmdArgs);
  if (res.error || res.status !== 0) return null;
  const out = `${res.stdout || ''}${res.stderr || ''}`.trim();
  return out || null;
}

// npm on Windows is a .cmd file, and newer Node versions block a direct spawn of
// .cmd files. Run the npm script with node itself when it exists.
function runNpm(npmArgs, opts = {}) {
  if (isWin) {
    const cli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
    if (fs.existsSync(cli)) return run(process.execPath, [cli, ...npmArgs], opts);
    return run('npm.cmd', npmArgs, { ...opts, shell: true });
  }
  return run('npm', npmArgs, opts);
}

const lines = [];
let warningCount = 0;

function row(level, label, detail, hints = []) {
  const pad = label.padEnd(14);
  if (level === 'ok') {
    lines.push(`  [ok]   ${pad}${detail}`);
  } else if (level === 'skip') {
    lines.push(`  [skip] ${pad}${detail}`);
  } else {
    warningCount += 1;
    lines.push(`  [warn] ${pad}${detail}`);
    for (const hint of hints) lines.push(`         ${' '.repeat(14)}-> ${hint}`);
  }
}

// --- Node.js ---
const nodeVer = parseVersion(process.versions.node);
if (satisfies(nodeVer, NODE_RANGE)) {
  row('ok', 'Node.js', `v${process.versions.node}`);
} else {
  row('warn', 'Node.js', `v${process.versions.node} is not supported (needs ${NODE_RANGE}).`, [
    'Install Node.js 18 LTS or newer: https://nodejs.org',
    'Windows: winget install OpenJS.NodeJS.LTS',
  ]);
}

// --- npm ---
let npmOk = false;
const npmRes = runNpm(['--version']);
const npmOut = !npmRes.error && npmRes.status === 0 ? String(npmRes.stdout || '').trim() || null : null;
if (!npmOut) {
  row('warn', 'npm', 'npm was not found.', ['Install Node.js from https://nodejs.org. npm comes with it.']);
} else {
  const npmVer = parseVersion(npmOut);
  npmOk = true;
  if (satisfies(npmVer, NPM_RANGE)) {
    row('ok', 'npm', fmt(npmVer));
  } else {
    row('warn', 'npm', `npm ${fmt(npmVer)} is older than ${NPM_RANGE}.`, ['Update npm: npm install -g npm']);
  }
}

// --- Rust toolchain ---
let rustcOut = detect('rustc', ['--version']);
let cargoOut = detect('cargo', ['--version']);

if ((!rustcOut || !cargoOut) && INSTALL) {
  const winget = isWin ? detect('winget.exe', ['--version']) : null;
  if (winget) {
    console.log('Rust is missing. Installing rustup with winget...');
    run('winget.exe', [
      'install', '--id', 'Rustlang.Rustup', '--exact',
      '--accept-package-agreements', '--accept-source-agreements', '--silent',
    ], { stdio: 'inherit', timeout: 900000 });
    rustcOut = detect('rustc', ['--version']);
    cargoOut = detect('cargo', ['--version']);
  } else {
    console.log('Rust is missing, and winget is not available for the automatic install.');
  }
}

let rustReady = false;
if (!rustcOut || !cargoOut) {
  row('warn', 'Rust', 'rustc or cargo was not found.', [
    `Rust ${MIN_RUST} or newer is required.`,
    'Install Rust: https://rustup.rs  (Windows: winget install Rustlang.Rustup)',
    'Open a new terminal after the install, then run the check again.',
  ]);
} else {
  let rustVer = parseVersion(rustcOut);
  const minVer = parseVersion(MIN_RUST);
  const hadRustup = Boolean(detect('rustup', ['--version']));
  if (compare(rustVer, minVer) < 0 && INSTALL && hadRustup) {
    console.log(`Rust ${fmt(rustVer)} is older than ${MIN_RUST}. Running rustup update stable...`);
    run('rustup', ['update', 'stable'], { stdio: 'inherit', timeout: 900000 });
    rustcOut = detect('rustc', ['--version']);
    if (rustcOut) rustVer = parseVersion(rustcOut);
  }
  rustReady = true;
  if (compare(rustVer, minVer) >= 0) {
    row('ok', 'Rust', `${fmt(rustVer)} (needs ${MIN_RUST}+)`);
  } else {
    row('warn', 'Rust', `${fmt(rustVer)} is older than ${MIN_RUST}.`, [
      `Rust ${MIN_RUST} or newer is required by Tauri 2.`,
      hadRustup ? 'Update Rust: rustup update stable' : 'Install rustup from https://rustup.rs, then run: rustup update stable',
    ]);
  }
}

// --- npm packages ---
const declared = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
const pkgNames = Object.keys(declared);
const modulesDir = path.join(root, 'node_modules');

function readInstalledVersion(name) {
  try {
    const file = path.join(modulesDir, ...name.split('/'), 'package.json');
    return JSON.parse(fs.readFileSync(file, 'utf8')).version || null;
  } catch {
    return null;
  }
}

function scanNpmPackages() {
  const missing = [];
  const stale = [];
  for (const name of pkgNames) {
    const version = readInstalledVersion(name);
    if (!version) {
      missing.push(name);
      continue;
    }
    const v = parseVersion(version);
    const min = parseVersion(declared[name]);
    // Accept any version at or above the declared minimum. A newer major
    // version (Vite 6, TypeScript 6, ...) is fine and must not be flagged.
    if (!v || (min && compare(v, min) < 0)) {
      stale.push({ name, version, range: declared[name] });
    }
  }
  return { missing, stale };
}

let scan = scanNpmPackages();
if (INSTALL && npmOk && (!fs.existsSync(modulesDir) || scan.missing.length || scan.stale.length)) {
  console.log('Installing npm packages...');
  runNpm(['install', '--no-audit', '--no-fund'], { stdio: 'inherit', timeout: 900000 });
  scan = scanNpmPackages();
}

if (!fs.existsSync(modulesDir)) {
  row('warn', 'npm packages', 'node_modules is missing.', [
    'Install the packages: npm install',
    'Or run the full setup: npm run setup',
  ]);
} else if (scan.missing.length || scan.stale.length) {
  const issues = [];
  if (scan.missing.length) issues.push(`missing: ${scan.missing.join(', ')}`);
  if (scan.stale.length) {
    issues.push(scan.stale.map((s) => `${s.name} ${s.version} is older than the required ${s.range}`).join('; '));
  }
  row('warn', 'npm packages', issues.join('. '), INSTALL
    ? ['npm install did not solve all packages. Check the output above.']
    : ['Install or update the packages: npm install', 'Or run the full setup: npm run setup']);
} else {
  const vite = readInstalledVersion('vite');
  const ts = readInstalledVersion('typescript');
  const extra = [vite && `Vite ${vite}`, ts && `TypeScript ${ts}`].filter(Boolean).join(', ');
  row('ok', 'npm packages', `${pkgNames.length} installed${extra ? ` (${extra})` : ''}`);
}

// --- Rust crates ---
if (rustReady) {
  const metaArgs = ['metadata', '--manifest-path', CARGO_TOML, '--locked', '--offline', '--format-version', '1'];
  let cratesReady = runOk('cargo', metaArgs, { stdio: 'ignore', timeout: 60000 });
  if (!cratesReady && INSTALL) {
    console.log('Fetching Rust crates...');
    run('cargo', ['fetch', '--manifest-path', CARGO_TOML, '--locked'], { stdio: 'inherit', timeout: 900000 });
    cratesReady = runOk('cargo', metaArgs, { stdio: 'ignore', timeout: 60000 });
  }
  if (cratesReady) {
    row('ok', 'Rust crates', 'Cargo.lock and the crate cache are ready');
  } else {
    row('warn', 'Rust crates', 'Rust crates are not downloaded, or Cargo.lock is out of date.', [
      'Fetch the crates: cargo fetch --manifest-path src-tauri/Cargo.toml --locked',
    ]);
  }
} else {
  row('skip', 'Rust crates', 'Skipped because Rust is not available');
}

// --- Windows runtime dependencies ---
// Only minimum versions are checked. Newer Windows builds, newer WebView2
// versions and newer Node.js/Rust/Vite/TypeScript versions all pass.
if (isWin) {
  // Windows 10 version 1809 (build 17763) or newer.
  const release = os.release().split('.').map(Number);
  const build = release[2] || 0;
  if (release[0] > 10 || (release[0] === 10 && build >= 17763)) {
    row('ok', 'Windows', `${os.release()} (needs 10.0.17763+)`);
  } else {
    row('warn', 'Windows', `${os.release()} is older than Windows 10 version 1809 (build 17763).`, [
      'Aura needs Windows 10 version 1809 or newer. Update Windows.',
    ]);
  }

  // WebView2 Runtime. Every installed version works; Windows updates it.
  const WEBVIEW2_KEYS = [
    'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
    'HKLM\\SOFTWARE\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
    'HKCU\\Software\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
  ];
  const readWebView2 = () => {
    for (const key of WEBVIEW2_KEYS) {
      const res = run('reg.exe', ['query', key, '/v', 'pv']);
      if (res.error || res.status !== 0) continue;
      const m = String(res.stdout || '').match(/pv\s+REG_SZ\s+(\S+)/);
      if (m && m[1] && m[1] !== '0.0.0.0') return m[1];
    }
    return null;
  };
  const installWebView2 = () => {
    if (detect('winget.exe', ['--version'])) {
      console.log('Installing Microsoft Edge WebView2 Runtime with winget...');
      run('winget.exe', [
        'install', '--id', 'Microsoft.EdgeWebView2Runtime', '--exact',
        '--accept-package-agreements', '--accept-source-agreements', '--silent',
      ], { stdio: 'inherit', timeout: 900000 });
      if (readWebView2()) return true;
    }
    // Official Evergreen Bootstrapper as a fallback when winget is missing.
    console.log('Downloading the WebView2 bootstrapper...');
    const setup = path.join(os.tmpdir(), 'MicrosoftEdgeWebview2Setup.exe');
    const script = `$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -Uri 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile '${setup.replace(/'/g, "''")}' -UseBasicParsing`;
    const dl = run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], { timeout: 300000 });
    if (dl.error || dl.status !== 0 || !fs.existsSync(setup)) return false;
    run(setup, ['/silent', '/install'], { timeout: 600000 });
    try {
      fs.unlinkSync(setup);
    } catch {
      // Temp file already gone.
    }
    return Boolean(readWebView2());
  };

  let webview2 = readWebView2();
  if (!webview2 && INSTALL) {
    installWebView2();
    webview2 = readWebView2();
  }
  if (webview2) {
    row('ok', 'WebView2', `${webview2} (any version works)`);
  } else {
    row('warn', 'WebView2', 'The Microsoft Edge WebView2 Runtime was not found.', [
      'Aura needs it to show its windows.',
      'Install it: winget install Microsoft.EdgeWebView2Runtime',
      'Or download it: https://developer.microsoft.com/microsoft-edge/webview2/',
    ]);
  }
}

console.log('');
console.log('Aura dependency check');
for (const line of lines) console.log(line);
console.log('');
if (warningCount === 0) {
  console.log('All dependencies are ready.');
} else if (INSTALL) {
  console.log(`${warningCount} warning(s) remain. Read the hints above.`);
} else {
  console.log(`${warningCount} warning(s). Install the missing pieces: npm run setup`);
}
process.exit(STRICT && warningCount > 0 ? 1 : 0);
