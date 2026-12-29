'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');

const json = data => JSON.stringify(data, null, 2) + '\n';
function read(file) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 262144) throw new Error('일반 파일 또는 크기 확인 필요: ' + path.basename(file));
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(file));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

function validate(text) {
  if (text === null) return;
  if (typeof text !== 'string' || Buffer.byteLength(text) > 262144 || text.includes('\0') ||
      /-----BEGIN [\w ]*PRIVATE KEY-----|(?:github_pat_|gh[pousr]_|sk-|AKIA)[\w-]{12,}|bearer\s+[a-z0-9._~+/=-]{8,}|https?:\/\/[^\s/]+:[^\s/]+@|(?:passw(?:ord|d)|access[_-]?key|api[_-]?key|token|secret|authorization|cookie)["']?\s*[:=]\s*["']?\S+/i.test(text)) {
    throw new Error('민감 정보 의심 또는 지원하지 않는 텍스트');
  }
}

function settings(home, platform = process.platform) {
  const file = (name, relative) => ({ file: name, target: path.join(home, relative) });
  const result = [
    file('codex/AGENTS.md', '.codex/AGENTS.md'),
    file('claude/CLAUDE.md', '.claude/CLAUDE.md'),
  ];
  if (platform === 'win32') {
    const local = 'AppData/Local/';
    const keys = file('windows/keyboard.json', local + 'Microsoft/PowerToys/Keyboard Manager/default.json');
    // Expand only this known shortcut path, never arbitrary variables from a repository.
    const marker = '%LOCALAPPDATA%\\Microsoft\\WindowsApps\\pwsh.exe';
    const pwsh = path.win32.join(home, 'AppData/Local/Microsoft/WindowsApps/pwsh.exe');
    function remap(text, from, to) {
      const data = JSON.parse(text.replace(/^\uFEFF/, ''), (key, value) => {
        if (key === 'runProgramFilePath' && value === from) return to;
        if (typeof value === 'string' && /^(?:[a-z]:\\Users\\|\\\\)/i.test(value))
          throw new Error('기기별 단축키 경로 검토 필요');
        return value;
      });
      if (!data?.remapShortcuts) throw new Error('키보드 매핑 형식 오류');
      return json(data);
    }
    keys.encode = text => remap(text, pwsh, marker);
    keys.decode = text => remap(text, marker, pwsh);
    result.push(
      file('windows/profile.ps1', 'Documents/PowerShell/profile.ps1'),
      file('windows/terminal.json', local + 'Packages/Microsoft.WindowsTerminal_8wekyb3d8bbwe/LocalState/settings.json'),
      keys,
    );
  }
  return result;
}

function plugins(home) {
  const config = read(path.join(home, '.codex/config.toml')) || '';
  const codex = {};
  for (const body of config.split(/(?=^\[)/m)) {
    const match = /^\[plugins\."([a-z0-9][\w.-]*)@([a-z0-9][\w.-]*)"\]\s*$/im.exec(body);
    if (!match) continue;
    const [, name, source] = match;
    if (!/^enabled\s*=\s*true\s*(?:#.*)?$/m.test(body)) continue;
    const dir = path.join(home, '.codex/plugins/cache', source, name);
    const versions = fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true })
      .filter(e => e.isDirectory() && /^\d+(?:\.\d+)+(?:[-+][\w.-]+)?$/.test(e.name))
      .map(e => e.name).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })) : [];
    codex[name + '@' + source] = versions.at(-1) || null;
  }
  const installed = read(path.join(home, '.claude/plugins/installed_plugins.json'));
  const claude = {};
  for (const [key, records] of Object.entries(installed ? JSON.parse(installed).plugins : {})) {
    if (!/^[\w.-]+@[\w.-]+$/.test(key)) continue;
    const version = records.find(record => record.scope === 'user')?.version;
    if (typeof version === 'string' && /^[\w.+-]+$/.test(version)) claude[key] = version;
  }
  return { codex, claude };
}

function inventory(home) {
  const versions = { node: process.versions.node };
  try {
    versions.git = execFileSync('git', ['--version'], { encoding: 'utf8', windowsHide: true }).match(/\d+[\w.]+/)[0];
  } catch { versions.git = null; }
  if (process.platform === 'win32') {
    const script = [
      "$ErrorActionPreference='Stop'",
      "$apps=Get-AppxPackage | Where-Object Name -in 'Microsoft.PowerShell','Microsoft.WindowsTerminal','OpenAI.Codex'",
      "$apps | ForEach-Object { $_.Name + '=' + $_.Version }",
      "Get-ItemProperty 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Uninstall/*' -ErrorAction SilentlyContinue | Where-Object DisplayName -like 'PowerToys*' | ForEach-Object { 'PowerToys=' + $_.DisplayVersion }",
    ].join('; ');
    const lines = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
      { encoding: 'utf8', windowsHide: true, stdio: 'pipe' });
    for (const line of lines.split(/\r?\n/)) {
      const pair = /^([\w.]+)=([\d.]+)$/.exec(line);
      if (pair) versions[pair[1]] = pair[2];
    }
  }
  const device = createHash('sha256').update(os.hostname()).digest('hex').slice(0, 12);
  return {
    file: 'devices/' + process.platform + '-' + device + '.json',
    text: json({ platform: process.platform, release: os.release(), arch: os.arch(), versions, ...plugins(home) }),
  };
}

module.exports = { settings, inventory, plugins, read, validate, json };
