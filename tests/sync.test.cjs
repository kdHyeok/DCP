'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { sync } = require('../plugins/dcp-sync/scripts/sync.cjs');
const { settings, plugins, validate, json } = require('../plugins/dcp-sync/scripts/settings.cjs');
const { github, blobId } = require('../plugins/dcp-sync/scripts/github.cjs');

function machine(t, id) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dcp-sync-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const specs = settings(home, 'win32');
  const device = { file: 'devices/win32-' + id.repeat(12) + '.json', text: json({ codex: { 'p@q': '1.0' } }) };
  return { home, specs, device };
}
function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
function store() {
  const data = new Map();
  return {
    repo: 'owner/my-environment', ref: 0, id: '123', files: new Map(), read: file => data.get(file),
    push(changes) {
      for (const { file, text } of changes) {
        this.files.set(file, { sha: blobId(text), type: 'blob', mode: '100644', size: Buffer.byteLength(text) });
        data.set(file, text);
      }
      return ++this.ref;
    },
  };
}
function apply(pc, remote, action, only) {
  const input = { ...pc, remote, action, only };
  const first = sync(input);
  return sync({ ...input, apply: first.preview });
}

test('두 PC의 첫 동기화, 변경분 전송, 충돌 보존, 선택 복구와 백업', t => {
  const a = machine(t, 'a'), b = machine(t, 'b'), remote = store();
  const { target, file } = a.specs[0], other = b.specs[0].target;
  write(target, '설정 A\r\n');
  const preview = sync({ ...a, remote, action: 'push' });
  assert.deepEqual(preview.selected, [file, a.device.file]);
  assert.equal(remote.ref, 0);
  assert.equal(fs.existsSync(path.join(a.home, '.dcp')), false);
  apply(a, remote, 'push');
  assert.deepEqual(apply(a, remote, 'push').selected, []);
  assert.equal(remote.ref, 1);
  const diff = sync({ ...b, remote, action: 'diff' });
  assert.equal(diff.files[0].status, 'pull');
  assert.equal(diff.devices.length, 1);
  assert.equal(fs.existsSync(other), false);
  apply(b, remote, 'pull');
  assert.equal(fs.readFileSync(other, 'utf8'), '설정 A\r\n');
  write(target, '수정 A');
  assert.deepEqual(apply(a, remote, 'push').selected, [file]);
  write(other, '수정 B');
  assert.equal(sync({ ...b, remote, action: 'diff' }).files[0].status, 'conflict');
  assert.deepEqual(apply(b, remote, 'pull').selected, []);
  assert.equal(fs.readFileSync(other, 'utf8'), '수정 B');
  const result = apply(b, remote, 'pull', file);
  assert.equal(fs.readFileSync(other, 'utf8'), '수정 A');
  assert.equal(fs.readFileSync(path.join(result.backup, file), 'utf8'), '수정 B');
  fs.unlinkSync(other);
  assert.equal(sync({ ...b, remote, action: 'diff' }).files[0].status, 'missing-local');
  assert.deepEqual(apply(b, remote, 'pull').selected, []);
  assert.equal(remote.read(file), '수정 A');
  assert.deepEqual(apply(b, remote, 'pull', file).selected, [file]);
});

test('현재 PC에서 바뀐 버전, 추가 및 누락된 플러그인을 양방향으로 비교한다', t => {
  const pc = machine(t, 'a'), remote = store();
  apply(pc, remote, 'push');
  pc.device.text = json({ codex: { 'p@q': '2.0', 'new@q': '3.0' } });
  const view = sync({ ...pc, remote, action: 'diff' });
  assert.equal(view.devices[0].thisDevice, true);
  assert.deepEqual(view.devices[0].different.codex, [
    { name: 'p@q', here: '2.0', there: '1.0' }, { name: 'new@q', here: '3.0', there: null },
  ]);
  const other = machine(t, 'b');
  other.device.text = json({ codex: {} });
  const comparison = sync({ ...other, remote, action: 'diff' });
  assert.deepEqual(comparison.devices[0].different.codex, [{ name: 'p@q', here: null, there: '1.0' }]);
});

test('미리보기 이후 수정되면 중단하고 임의 경로와 기밀 파일을 제외한다', t => {
  const pc = machine(t, 'a'), remote = store();
  const input = { ...pc, remote, action: 'push' };
  const { target, file } = pc.specs[0];
  write(target, 'a');
  const { preview } = sync(input);
  write(target, 'b');
  assert.throws(() => sync({ ...input, apply: preview }), /미리보기/);
  assert.throws(() => sync({ ...input, only: '../auth.json' }), /대상/);
  assert.throws(() => sync({ ...input, action: 'full' }), /사용법/);
  write(target, 'API_KEY = "dummy-value"');
  assert.equal(sync(input).files[0].status, 'blocked');
  assert.throws(() => sync({ ...input, only: file }), /변경 불가/);
  apply(pc, remote, 'push');
  assert.equal(remote.read(file), undefined);
  assert.throws(() => validate('-----BEGIN PRIVATE KEY-----'));
  assert.throws(() => validate('{"password": "fake"}'));
});

test('원격 설정 전체를 검증한 뒤에만 pull로 파일을 작성한다', t => {
  const pc = machine(t, 'a'), remote = store();
  remote.push([{ file: pc.specs[0].file, text: 'a' }, { file: pc.specs[1].file, text: 'token=dummy-value' }]);
  assert.throws(() => apply(pc, remote, 'pull'), /민감/);
  assert.equal(fs.existsSync(pc.specs[0].target), false);
});

test('Codex 활성 플러그인과 Claude 사용자 플러그인의 이름과 버전만 수집한다', t => {
  const { home } = machine(t, 'a');
  write(path.join(home, '.codex/config.toml'), '[plugins."one@local"]\nenabled = true\n[plugins."two@local"]\nenabled = false\n[other]\nenabled = true\n');
  for (const v of ['1.9.0', '1.10.0']) fs.mkdirSync(path.join(home, '.codex/plugins/cache/local/one', v), { recursive: true });
  write(path.join(home, '.claude/plugins/installed_plugins.json'), json({ plugins: { 'c@d': [{ scope: 'user', version: '1.1', path: 'hidden' }] } }));
  assert.deepEqual(plugins(home), { codex: { 'one@local': '1.10.0' }, claude: { 'c@d': '1.1' } });
});

test('키보드 매핑의 PowerShell 경로는 대상 PC 홈으로 복구한다', () => {
  const a = settings('C:\\Users\\Alice', 'win32').at(-1);
  const b = settings('C:\\Users\\Bob', 'win32').at(-1);
  const here = json({ remapShortcuts: { global: [{ runProgramFilePath: 'C:\\Users\\Alice\\AppData\\Local\\Microsoft\\WindowsApps\\pwsh.exe' }] } });
  const encoded = a.encode(here);
  assert.doesNotMatch(encoded, /Alice/);
  assert.equal(b.decode(encoded), here.replace('Alice', 'Bob'));
  assert.equal(b.encode(b.decode(encoded)), encoded);
});

test('GitHub API는 본인 비공개 레포만 허용하고 다른 PC의 커밋을 강제 교체하지 않는다', () => {
  const meta = { owner: { id: 1 }, private: true, visibility: 'private', full_name: 'test/my-environment', default_branch: 'main', id: 10 };
  const request = (url, method, body) => {
    if (url === 'user') return { id: 1, login: 'test' };
    if (url.endsWith('my-environment')) return { ...meta };
    if (url.endsWith('/git/ref/heads/main')) return { object: { sha: 'old' } };
    if (url.endsWith('/git/commits/old')) return { tree: { sha: 'tree' } };
    if (url.endsWith('/git/trees/tree?recursive=1')) return { tree: [] };
    if (url.endsWith('/git/trees')) {
      assert.equal(body.base_tree, 'tree');
      assert.equal(body.tree[0].content, '테스트');
      return { sha: 'newtree' };
    }
    if (url.endsWith('/git/commits')) {
      assert.deepEqual(body.parents, ['old']);
      return { sha: 'new' };
    }
    assert.equal(method, 'PATCH');
    assert.equal(body.force, false);
    throw new Error('non-fast-forward');
  };
  const initialize = () => github('.', 'my-environment', request);
  const repo = initialize();
  assert.throws(() => repo.push([{ file: 'file', text: '테스트' }]), /non-fast-forward/);
  meta.private = false;
  assert.throws(initialize, /비공개/);
  assert.throws(() => repo.push([{ file: 'file', text: '테스트' }]), /비공개/);
  meta.private = true;
  meta.owner.id = 2;
  assert.throws(initialize, /비공개/);
});

test('GitHub 트리와 블롭 API로 두 기기 간 한글 파일을 왕복하고 기존 파일을 유지한다', t => {
  const a = machine(t, 'a'), b = machine(t, 'b');
  const blobs = new Map();
  function save(text) {
    const sha = blobId(text);
    blobs.set(sha, Buffer.from(text).toString('base64'));
    return { type: 'blob', mode: '100644', sha, size: Buffer.byteLength(text) };
  }
  const files = new Map([['README.md', save('원본')]]);
  let head = 'first';
  const request = (url, method, body) => {
    const prefix = 'repos/test/my-environment';
    if (url === 'user') return { id: 1, login: 'test' };
    if (url === prefix) return { private: true, visibility: 'private', owner: { id: 1 }, full_name: 'test/my-environment', default_branch: 'main', id: 2 };
    if (url === prefix + '/git/ref/heads/main') return { object: { sha: head } };
    if (url === prefix + '/git/commits/' + head) return { tree: { sha: 'tree' } };
    if (url === prefix + '/git/trees/tree?recursive=1') return { tree: Array.from(files, ([path, entry]) => ({ path, ...entry })) };
    if (url.startsWith(prefix + '/git/blobs/')) return { content: blobs.get(url.split('/').at(-1)), encoding: 'base64' };
    if (url === prefix + '/git/trees') {
      assert.equal(method, 'POST');
      assert.equal(body.base_tree, 'tree');
      for (const item of body.tree) files.set(item.path, save(item.content));
      return { sha: 'changed' };
    }
    if (url === prefix + '/git/commits') {
      assert.equal(body.tree, 'changed');
      assert.deepEqual(body.parents, [head]);
      return { sha: 'second' };
    }
    assert.equal(url, prefix + '/git/refs/heads/main');
    assert.equal(method, 'PATCH');
    assert.equal(body.force, false);
    head = body.sha;
    return { object: { sha: head } };
  };
  const connect = () => github('.', 'my-environment', request);
  const example = '\uFEFF테스트\r\n한글 🐱\r\n';
  write(a.specs[0].target, example);
  assert.equal(apply(a, connect(), 'push').head, 'second');
  assert.equal(connect().read('README.md'), '원본');
  assert.deepEqual(apply(b, connect(), 'pull').selected, [a.specs[0].file]);
  assert.equal(fs.readFileSync(b.specs[0].target, 'utf8'), example);
  assert.equal(sync({ ...b, remote: connect(), action: 'diff' }).files[0].status, 'same');
});

test('양쪽 마켓플레이스에서 독립된 동기화 스킬을 찾는다', () => {
  for (const [market, host] of [['.agents/plugins', '.codex-plugin'], ['.claude-plugin', '.claude-plugin']]) {
    const entry = require('../' + market + '/marketplace.json').plugins.find(plugin => plugin.name === 'dcp-sync');
    const root = path.resolve(__dirname, '..', entry.source.path || entry.source);
    const plugin = require(path.join(root, host, 'plugin.json'));
    assert.equal(plugin.name, 'dcp-sync');
    assert.equal(plugin.version, require(path.join(root, 'plugin.json')).version);
    const skill = fs.readFileSync(path.join(root, 'skills/sync/SKILL.md'), 'utf8');
    for (const action of ['push', 'pull', 'diff']) assert.ok(skill.includes('dcp ' + action));
  }
});
