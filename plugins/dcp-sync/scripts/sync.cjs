'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash, randomUUID } = require('node:crypto');
const { parseArgs } = require('node:util');
const { github, blobId } = require('./github.cjs');
const { settings, inventory, read, validate, json } = require('./settings.cjs');

function direction(local, remote, base) {
  if (local === remote) return 'same';
  if (local === null) return base ? 'missing-local' : 'pull';
  if (remote === null) return base ? 'missing-remote' : 'push';
  if (base === remote) return 'push';
  if (base === local) return 'pull';
  return 'conflict';
}

function safePath(home, target) {
  const relative = path.relative(home, target);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('홈 경로 밖의 파일');
  let current = home;
  for (const segment of relative.split(path.sep)) {
    current = path.join(current, segment);
    if (fs.lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink())
      throw new Error('심볼릭 링크 또는 연결 지점은 건너뛰세요.');
  }
}

function replace(file, text, previous) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.' + randomUUID() + '.tmp';
  fs.writeFileSync(tmp, text, { flag: 'wx', mode: 0o600 });
  try {
    if (read(file) !== previous) throw new Error('작업 중 로컬 파일이 변경됐습니다. diff를 다시 실행하세요.');
    fs.renameSync(tmp, file);
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
}

function inspect(home, remote, specs, device) {
  const dir = path.join(home, '.dcp/sync', remote.id);
  const state = path.join(dir, 'base.json');
  safePath(home, state);
  const original = read(state);
  const base = original ? JSON.parse(original) : {};
  const rows = [...specs, device].map(item => {
    const { file, target, encode } = item;
    const entry = remote.files.get(file);
    const row = { ...item, remote: entry?.sha ?? null, base: base[file] ?? null };
    try {
      if (entry && (entry.mode !== '100644' || entry.type !== 'blob' || entry.size > 262144))
        throw new Error('원격 파일 형식 또는 크기 확인 필요');
      if (target) safePath(home, target);
      row.raw = target ? read(target) : item.text;
      row.text = encode && row.raw !== null ? encode(row.raw) : row.raw;
      validate(row.text);
      row.local = blobId(row.text);
      row.status = direction(row.local, row.remote, row.base);
      if (!target && row.status !== 'same') row.status = 'push';
    } catch (e) {
      row.status = 'blocked';
      row.reason = e.message.startsWith('민감') ? '민감 정보 의심' : '파일 경로·크기·형식 확인 필요';
    }
    return row;
  });
  return { dir, state, original, base, rows };
}

function compareDevices(remote, device) {
  const current = JSON.parse(device.text);
  const others = [];
  for (const file of remote.files.keys()) {
    if (!/^devices\/\w+-[a-f0-9]{12}\.json$/.test(file)) continue;
    if (file === device.file && remote.files.get(file).sha === blobId(device.text)) continue;
    const peer = JSON.parse(remote.read(file));
    const different = {};
    for (const section of ['versions', 'codex', 'claude']) {
      const entries = [];
      const here = current[section] || {};
      const there = peer[section] || {};
      for (const name of new Set([...Object.keys(here), ...Object.keys(there)])) {
        if (!/^[\w.@+-]{1,120}$/.test(name)) continue;
        const value = Object.hasOwn(there, name) ? there[name] : undefined;
        if (value != null && (typeof value !== 'string' || !/^\d[\w.+-]{0,50}$/.test(value))) continue;
        if (value !== here[name]) entries.push({ name, here: here[name] ?? null, there: value ?? null });
      }
      if (entries.length) different[section] = entries;
    }
    others.push({ file, thisDevice: file === device.file, different });
  }
  return others;
}

function sync({ home, remote, specs, device, action, only, apply }) {
  if (!['diff', 'push', 'pull'].includes(action)) throw new Error('사용법: sync.cjs diff | push | pull');
  if (action === 'diff' && (apply || only)) throw new Error('diff는 읽기 전용입니다.');
  const { dir, state, original, base, rows } = inspect(home, remote, specs, device);
  const selection = only?.split(',');
  if (selection?.some(name => !rows.some(row => row.file === name)))
    throw new Error('관리 대상에 없는 파일입니다.');
  const chosen = rows.filter(row => {
    if (action === 'diff' || (selection && !selection.includes(row.file))) return false;
    if (row.status === action) return true;
    if (!selection || !row.target) return false;
    return row.status === 'conflict' || row.status === (action === 'push' ? 'missing-remote' : 'missing-local');
  });
  if (selection && chosen.length !== new Set(selection).size)
    throw new Error('선택에 변경 불가 항목이 있습니다. diff를 다시 확인하세요.');
  const output = {
    repo: remote.repo, head: remote.ref, action,
    files: rows.map(({ file, status, reason }) => ({ file, status, reason })),
  };
  if (action !== 'push') output.devices = compareDevices(remote, device);
  if (action === 'diff') return output;

  const token = createHash('sha256').update(json([
    remote.id, remote.ref, action, chosen.map(row => row.file),
    rows.map(row => [row.file, row.status, row.base, row.remote, blobId(row.raw)]),
  ])).digest('hex').slice(0, 16);
  output.selected = chosen.map(row => row.file);
  if (!apply) return { ...output, preview: token };
  if (apply !== token) throw new Error('미리보기 이후 변경이 있습니다. 다시 비교하세요.');

  let head = remote.ref;
  if (action === 'push') {
    if (chosen.length) head = remote.push(chosen);
  } else {
    // Validate all incoming files before touching any local settings.
    for (const row of chosen) {
      const text = remote.read(row.file);
      validate(text);
      row.incoming = row.decode ? row.decode(text) : text;
      validate(row.incoming);
      if (row.encode && row.encode(row.incoming) !== text) throw new Error('키보드 매핑 검증 실패');
    }
    const backup = path.join(dir, 'backups', Date.now() + '-' + randomUUID());
    for (const row of chosen) {
      safePath(home, row.target);
      if (row.raw !== null) {
        const copy = path.join(backup, row.file);
        safePath(home, copy);
        fs.mkdirSync(path.dirname(copy), { recursive: true, mode: 0o700 });
        fs.writeFileSync(copy, row.raw, { flag: 'wx', mode: 0o600 });
        output.backup = backup;
      }
    }
    for (const row of chosen) replace(row.target, row.incoming, row.raw);
  }
  for (const row of rows) {
    if (row.status === 'same') base[row.file] = row.remote;
    if (chosen.includes(row)) base[row.file] = action === 'push' ? row.local : row.remote;
  }
  if (json(base) !== original) replace(state, json(base), original);
  return { ...output, applied: true, head };
}

if (require.main === module) {
  try {
    const { values, positionals } = parseArgs({
      options: { apply: { type: 'string' }, only: { type: 'string' } }, allowPositionals: true,
    });
    if (positionals.length !== 1 || !['diff', 'push', 'pull'].includes(positionals[0]))
      throw new Error('사용법: sync.cjs diff | push | pull [--only 파일1,파일2] [--apply 미리보기ID]');
    const home = os.homedir();
    const root = path.join(home, '.dcp/sync');
    const result = sync({
      home, remote: github(root), specs: settings(home), device: inventory(home),
      action: positionals[0], ...values,
    });
    console.log(json(result));
  } catch (e) {
    console.error('DCP Sync:', e.message);
    process.exitCode = 1;
  }
}

module.exports = { sync, direction };
