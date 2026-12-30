const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { after, beforeEach, test } = require('node:test');

const scripts = path.resolve(__dirname, '../plugins/dcp/scripts');
const { findBrowser, pickDevice, pickWindow } = require(path.join(scripts, 'capture.cjs'));
const temps = [];
let project;
let file;

const cli = (...args) => spawnSync(process.execPath, [path.join(scripts, 'dcp.cjs'), ...args], { cwd: project, encoding: 'utf8', env: { ...process.env, CODEX_THREAD_ID: '' } });
const write = (change) => fs.writeFileSync(file, change(fs.readFileSync(file, 'utf8')));
const shots = () => path.join(path.dirname(file), '증거/I-0001');

beforeEach(() => {
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'dcp 캡처-'));
  temps.push(project);
  fs.writeFileSync(path.join(project, '.dcp.json'), '{}');
  file = cli('new', '버튼이 합계를 가림', '--type', '화면').stdout.trim();
});
after(() => temps.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

test('기기와 창은 하나로 정해질 때만 찍는다', () => {
  const two = 'List of devices attached\nemulator-5554\tdevice\nR3\tdevice\nX\toffline\n';
  assert.equal(pickDevice('List of devices attached\nemulator-5554\tdevice\n'), 'emulator-5554');
  assert.equal(pickDevice(two, 'R3'), 'R3');
  assert.throws(() => pickDevice(two), /여러 대/);
  assert.throws(() => pickDevice(two, 'X'), /연결되지 않은/);
  assert.throws(() => pickDevice('List of devices attached\n'), /없습니다/);
  const windows = [{ handle: 1, title: '가계부' }, { handle: 2, title: '가계부 - 설정' }, { handle: 3, title: '비밀 메신저' }, { handle: 4, title: '접힌 창', minimized: true }];
  assert.equal(pickWindow(windows, '가계부'), 1);
  assert.equal(pickWindow(windows, '설정'), 2);
  assert.throws(() => pickWindow(windows, '가계'), /2개/);
  assert.throws(() => pickWindow(windows, '접힌'), /최소화/);
  assert.throws(() => pickWindow(windows, '없는 창'), (error) => !error.message.includes('메신저'));
});

test('잘못된 캡처 명령은 증거를 남기지 않고 실패한다', () => {
  for (const args of [['I-0009', '전', 'web', 'http://x'], ['I-0001', '중간', 'web', 'http://x'], ['I-0001', '전', 'screen'], ['I-0001', '전', 'web'], ['I-0001', '전', 'window'],
    ['I-0001', '전', 'web', 'javascript:1'], ['I-0001', '전', 'web', 'http://x', '--gif', '11'], ['I-0001', '전', 'web', 'http://x', '--size', '1'], ['I-0001', '전', 'window', 'x', '--do', 'y']]) {
    assert.equal(cli('capture', ...args).status, 1, args.join(' '));
  }
  assert.ok(!fs.existsSync(shots()));
});

test('화면 문제는 전후 이미지나 이유가 있어야 해결되고, 이미지가 없으면 포폴 후보가 못 된다', () => {
  write((text) => ['증상', '원인', '해결', '하지 말 것', '확인 명령'].reduce((body, name) => body.replace(`- ${name}:`, `- ${name}: 내용`), text)
    .replace('status: 조사중', 'status: 해결').replace('resolved:', 'resolved: 2026-12-30'));
  assert.match(cli('check').stderr, /전·후 이미지가 필요/);
  fs.mkdirSync(shots(), { recursive: true });
  for (const name of ['전.png', '후-2.gif']) fs.writeFileSync(path.join(shots(), name), 'x');
  write((text) => text.replace('## 7.', '![고치기 전](증거/I-0001/전.png)\n\n## 7.'));
  assert.match(cli('check').stderr, /에 후 이미지가 필요/);
  write((text) => text.replace('## 7.', '미수집: 기기가 없음\n\n## 7.'));
  assert.equal(cli('check').status, 0);
  write((text) => text.replace('portfolio: 아니오', 'portfolio: 후보'));
  assert.match(cli('check').stderr, /후 이미지가 없으면 포폴 후보가 될 수 없습니다/);
});

test('포폴 후보는 과정과 메모까지 채워야 하고, 발행하려면 역할을 확인해야 한다', () => {
  write((text) => ['증상', '원인', '해결', '하지 말 것', '확인 명령'].reduce((body, name) => body.replace(`- ${name}:`, `- ${name}: 내용`), text)
    .replace('type: 화면', 'type: 버그').replace('status: 조사중', 'status: 해결').replace('resolved:', 'resolved: 2026-12-30').replace('portfolio: 아니오', 'portfolio: 후보')
    .replace('## 7.', '미수집: 안 찍음\n\n## 7.'));
  const { stderr } = cli('check');
  for (const text of ['1. 문제', '2. 원인', '3. 원인', '4. 해결', '5. 해결', '7. 배운', '수치 표', '내 역할', '선택 이유']) assert.ok(stderr.includes(text), text);
  write((text) => text.replace(/^(## [13457]\..*)$/gm, '$1\n\n내용').replace('|---|---|---|---|', '|---|---|---|---|\n| 1 | 가설 | 확인 | 채택 |')
    .replace('미수집: 안 찍음', '| 항목 | 전 | 후 |\n|---|---|---|\n| 합계 | 810 | 900 |').replace('- 내 역할:', '- 내 역할: 미확인').replace('- 선택 이유:', '- 선택 이유: 다른 방법보다 단순함'));
  assert.equal(cli('check').stderr, '');
  write((text) => text.replace('portfolio: 후보', 'portfolio: 발행').replace('published:', 'published: https://example.com'));
  assert.match(cli('check').stderr, /내 역할을 확인/);
});

const hasBrowser = (() => { try { return Boolean(findBrowser()); } catch { return false; } })();
test('웹 화면을 찍고, 콘솔 오류를 가려서 알리고, 이미 찍은 증거는 덮어쓰지 않는다', { skip: !hasBrowser && 'Chrome이나 Edge가 없음' }, () => {
  const html = path.join(project, '화면.html');
  fs.writeFileSync(html, '<meta charset=utf-8><button onclick="console.error(\'합계 오류 a@example.com\')">담기</button>');
  const url = pathToFileURL(html).href;
  const click = "document.querySelector('button').click()";
  for (const name of ['전.png', '전-2.png']) {
    const { status, stdout, stderr } = cli('capture', 'I-0001', '전', 'web', url, '--do', click, '--size', '640x360');
    assert.equal(status, 0, stderr);
    assert.match(stdout, /콘솔 오류 1건[\s\S]*합계 오류 \[이메일\]/);
    const png = fs.readFileSync(path.join(shots(), name));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [640, 360]);
  }
  assert.match(cli('capture', 'I-0001', '후', 'web', url, '--do', 'nope()').stderr, /--do 실행 오류/);
  assert.match(cli('capture', 'I-0001', '후', 'web', 'http://127.0.0.1:9/').stderr, /페이지를 열지 못했습니다/);
  assert.deepEqual(fs.readdirSync(shots()).sort(), ['전-2.png', '전.png']);
});
