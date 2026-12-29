const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { after, beforeEach, test } = require('node:test');

const plugin = path.resolve(__dirname, '../plugins/dcp');
const HOOK = path.join(plugin, 'hooks/issues.cjs');
const TOOL = path.join(plugin, 'scripts/dcp.cjs');
const { describeError, fingerprint, mask } = require(path.join(plugin, 'scripts/issues.cjs'));
const temps = [];
let home;
let project;

// 매번 빈 홈과 한글·공백 경로의 프로젝트를 써서 실제 ~/.dcp를 건드리지 않는다.
beforeEach(() => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dcp-issues-'));
  temps.push(base);
  home = path.join(base, 'home');
  project = path.join(base, '내 프로젝트');
  fs.mkdirSync(home);
  fs.mkdirSync(path.join(project, '.git'), { recursive: true });
  fs.mkdirSync(path.join(project, 'src'));
});
after(() => temps.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

const env = () => ({ ...process.env, HOME: home, USERPROFILE: home, CODEX_THREAD_ID: '' });
function run(hook_event_name, fields = {}, session = 'a', cwd = project) {
  const result = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name, session_id: session, cwd, ...fields }), encoding: 'utf8', env: env() });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout ? JSON.parse(result.stdout) : null;
}
const cli = (...args) => spawnSync(process.execPath, [TOOL, ...args], { cwd: path.join(project, 'src'), encoding: 'utf8', env: env() });
const ok = (...args) => { const result = cli(...args); assert.equal(result.status, 0, result.stderr); return result.stdout; };
const fail = (error, { command = 'npm test', session, cwd } = {}) =>
  run('PostToolUseFailure', { tool_name: 'Bash', tool_input: { command }, error }, session, cwd)?.hookSpecificOutput.additionalContext;
const codex = (tool_response, command = 'npm test') =>
  run('PostToolUse', { tool_name: 'Bash', tool_input: { command }, tool_response })?.hookSpecificOutput.additionalContext;
const stop = (session, fields) => run('Stop', fields, session);
const logs = () => {
  const dir = path.join(home, '.dcp/state');
  return fs.existsSync(dir) ? fs.readdirSync(dir).map((name) => path.join(dir, name, 'failures.jsonl')).filter(fs.existsSync).map((file) => fs.readFileSync(file, 'utf8')).join('') : '';
};
const issueFiles = (dir = '이슈') => fs.readdirSync(path.join(project, dir)).filter((name) => /^\d{4}-\d{2}-\d{2}$/.test(name)).flatMap((date) =>
  fs.readdirSync(path.join(project, dir, date)).filter((name) => /^I-/.test(name)).sort().map((name) => path.join(project, dir, date, name)));

const FAIL = (line, was) => `Exit code 1
CartTest > 할인을 두 번 적용하지 않는다 FAILED
    org.opentest4j.AssertionFailedError: expected: <900> but was: <${was}>
        at java.base/java.lang.reflect.Method.invoke(Method.java:580)
        at shop.CartTest.discount(CartTest.kt:${line})`;

function solve(file) {
  let text = fs.readFileSync(file, 'utf8').replace('status: 조사중', 'status: 해결').replace('resolved:', 'resolved: 2026-12-28').replace('## 7.', '미수집: 화면 없는 계산\n\n## 7.');
  for (const name of ['증상', '원인', '해결', '하지 말 것', '확인 명령']) text = text.replace(`- ${name}:`, `- ${name}: ${name} 내용`);
  fs.writeFileSync(file, text);
}

test('fingerprints ignore lines, numbers and folders but separate different failures', () => {
  assert.equal(fingerprint(FAIL(1, 810)), fingerprint(FAIL(99, 7)));
  assert.notEqual(fingerprint(FAIL(1, 810)), fingerprint(FAIL(1, 810).replace('할인을', '쿠폰을')));
  assert.equal(fingerprint("Error: Cannot find module 'C:\\Users\\a\\x\\lib.js'"), fingerprint("Error: Cannot find module 'D:\\w\\y\\lib.js'"));
  assert.equal(fingerprint('Exit code 1\nTypeError: x is not a function'), fingerprint('Process exited with code 1\nOutput:\nTypeError: x is not a function'));
  assert.match(describeError('Traceback (most recent call last):\n  File "a.py", line 3\nValueError: bad').message, /^ValueError/);
});

test('secrets are masked while ordinary code is untouched', () => {
  const text = mask(`Bearer abcdefghijklmnop1234 1234-5678-9012-3456 010-1234-5678 me@example.com password=hunter2222 ${os.homedir()}`);
  for (const leak of ['abcdefghijklmnop', '1234-5678', '010-1234', 'me@', 'hunter2222', os.homedir()]) assert.ok(!text.includes(leak), leak);
  assert.doesNotMatch(mask('API_KEY=abcdefgh "secret": "abc123def"'), /abcdefgh|abc123def/);
  const code = 'expected: <900> but was: <810> 2026-12-28 @Test token() com.app.Token { token: string; password: value }';
  assert.equal(mask(code), code);
});

test('only watched commands are stored, masked, outside the project', () => {
  assert.equal(fail('Exit code 1', { command: 'grep nothing a.txt' }), undefined);
  assert.equal(fail('Exit code 1\n과거 이슈 없음', { command: `node "${TOOL}" check` }), undefined);
  assert.equal(logs(), '');
  fail('Exit code 1\nError: denied password=hunter2222', { command: 'cd src && npm test' });
  assert.match(logs(), /denied/);
  assert.doesNotMatch(logs(), /hunter2222/);
  assert.deepEqual(fs.readdirSync(project).sort(), ['.git', 'src']);
});

test('failures hidden behind a successful tool call are found by their output', () => {
  for (const output of ['all good\n12 passed, 0 errors', 'ℹ tests 3\nℹ fail 0', 'Tests: 4 passed, 4 total', '===== 3 passed in 0.1s =====', 'src/error.ts compiled']) codex(output);
  codex({ stdout: 'BUILD SUCCESSFUL', stderr: '' }, 'gradlew test | tail -5');
  assert.equal(logs(), '');
  // Codex는 출력 문자열만 주고 Claude Code는 stdout과 stderr를 나눠 준다.
  const failures = ['ℹ tests 3\nℹ fail 1\n✖ adds', 'Tests:       1 failed, 3 passed, 4 total', '\x1b[31m      Tests  2 failed | 1 passed (3)', '===== 1 failed, 2 passed in 0.1s =====',
    '--- FAIL: TestCart (0.00s)', 'a.ts(1,2): error TS2322: Type mismatch', 'Main.java:3: error: missing return', 'e: file.kt: unresolved reference', 'TypeError [ERR_X]: bad', 'command timed out after 1000 milliseconds\n',
    { stdout: FAIL(1, 2).replace('Exit code 1\n', ''), stderr: '' }, { stdout: '', stderr: 'npm error code 1' }];
  failures.forEach((output) => codex(output));
  assert.equal(logs().trim().split('\n').length, failures.length);
  assert.match(codex('TypeError [ERR_X]: bad'), /2번째/);
});

test('ask mode asks before recording, auto mode records, and a later session recalls the fix', () => {
  const signature = fingerprint(FAIL(12, 810));
  assert.equal(fail(FAIL(12, 810)), undefined);
  assert.equal(stop(), null, 'one failure is not enough');
  assert.match(fail(FAIL(13, 810)), /2번째/);
  assert.equal(stop('a', { background_tasks: [{ id: 'x' }] }), null);
  assert.equal(stop('a', { stop_hook_active: true }), null);
  const first = stop();
  assert.equal(first.decision, 'block');
  assert.match(first.reason, /기록 \/ 건너뛰기/);
  assert.equal(stop(), null, 'the same failure is raised once');
  assert.deepEqual(fs.readdirSync(project).sort(), ['.git', 'src'], 'asking writes nothing');

  ok('new', '할인 중복 적용', '--sig', signature, '--error', 'expected: <900> but was: <810>', '--refs', 'F13');
  const [file] = issueFiles();
  assert.match(stop().reason, /증상/, 'the edited issue is checked');
  solve(file);
  assert.match(ok('check'), /1건 검사 통과/);
  fs.utimesSync(file, new Date(Date.now() - 60000), new Date(Date.now() - 60000));

  const recalled = fail(FAIL(70, 5), { session: 'later' });
  assert.match(recalled, /I-0001 \[해결\]/);
  assert.match(recalled, /하지 말 것: 하지 말 것 내용/);
  assert.match(stop('later').reason, /재발 기록[\s\S]*한 번 묻고[\s\S]*I-0001/);
  assert.equal(stop('later'), null);

  ok('mode', 'issues', 'auto');
  for (let i = 0; i < 2; i++) fail('Exit code 1\nRangeError: page out of bounds', { session: 'later' });
  const auto = stop('later').reason;
  assert.match(auto, /승인을 묻지 말고/);
  assert.doesNotMatch(auto, /건너뛰기/);
});

test('an unrelated failure never receives a past fix', () => {
  ok('new', '할인 오류', '--sig', 'aaaaaaaaaaaa', '--error', 'expected: <900> but was: <810>');
  assert.equal(fail('Exit code 1\nSQLiteException: FOREIGN KEY constraint failed'), undefined);
});

function inject(skill, cwd = project, hook_event_name = 'UserPromptSubmit', session_id) {
  const result = spawnSync(process.execPath, [path.join(plugin, 'hooks', `${skill}.cjs`)], { input: JSON.stringify({ hook_event_name, cwd, session_id }), encoding: 'utf8', env: env() });
  return { ...result, text: result.stdout && JSON.parse(result.stdout).hookSpecificOutput.additionalContext };
}

test('off stops the instructions and every issue hook, and only for that feature', () => {
  assert.match(inject('troubleshooting').text, /현재 모드: 이슈 기록 = 물어보기\(ask\), 트러블슈팅 = 켜기\(on\)/);
  ok('mode', '이슈', '끄기');
  ok('mode', '트러블슈팅', '끄기');
  for (let i = 0; i < 3; i++) assert.equal(fail(FAIL(1, 2)), undefined);
  assert.equal(stop(), null);
  assert.equal(logs(), '');
  // 대화 중에 끄면 앞서 넣은 지침이 남으므로 한 줄로만 알린다.
  assert.match(inject('troubleshooting').text, /^DCP 이슈 기록, 트러블슈팅: 꺼짐\..{0,60}$/);
  assert.equal(inject('troubleshooting', project, 'SessionStart').stdout, '');
  assert.match(inject('understanding').text, /현재 모드: 개념 학습 = 물어보기/);
  assert.ok(!fs.existsSync(path.join(project, '.dcp.json')), 'personal modes stay out of the repository');
  ok('mode', 'issues', 'auto');
  assert.match(inject('troubleshooting').text, /이슈 기록 = 자동\(auto\), 트러블슈팅 = 끄기\(off\)/);
  ok('mode', 'learning', 'off');
  assert.match(inject('understanding').text, /^DCP 개념 학습: 꺼짐/);
});

test('recording and past-fix lookup switch separately', () => {
  ok('new', '할인 오류', '--sig', fingerprint(FAIL(1, 2)), '--error', 'x');
  ok('mode', 'issues', 'off');
  assert.match(fail(FAIL(1, 2)), /I-0001/);
  fail('Exit code 1\nRangeError: a');
  fail('Exit code 1\nRangeError: a');
  assert.equal(stop(), null, 'nothing is requested while recording is off');
  ok('mode', 'issues', 'auto');
  ok('mode', 'troubleshooting', 'off');
  assert.equal(fail(FAIL(1, 2)), undefined, 'no past fix while lookup is off');
  assert.match(stop().reason, /RangeError/);
});

test('dev records without asking, stu checks concepts, off stops everything', () => {
  const preset = () => JSON.parse(ok('status')).preset;
  assert.equal(preset(), 'stu', 'the defaults are the study mode');
  assert.match(ok('mode', 'dev'), /^모드: 개발\(dev\)\n이슈 기록: 자동\(auto\), 트러블슈팅: 켜기\(on\), 개념 학습: 끄기\(off\)\n$/);
  assert.match(inject('understanding').text, /^DCP 개념 학습: 꺼짐/);
  assert.match(inject('troubleshooting').text, /이슈 기록 = 자동\(auto\)/);
  ok('mode', '학습');
  assert.equal(preset(), 'stu');
  assert.match(inject('understanding').text, /개념 학습 = 물어보기/);
  ok('mode', 'issues', 'off');
  assert.match(ok('mode'), /^모드: 직접 설정/);
  ok('mode', 'off');
  assert.equal(fail(FAIL(1, 2)), undefined);
  assert.match(ok('mode', 'dev', '--global'), /주의: .+이 PC의 이 프로젝트/, 'the project choice still wins');
  ok('mode', 'default');
  assert.equal(preset(), 'dev');
});

const chat = (id, ...args) => spawnSync(process.execPath, [TOOL, ...args], {
  cwd: project, encoding: 'utf8', env: { ...env(), CODEX_THREAD_ID: id },
});

test('Codex modes isolate CLI, learning and issue hooks by chat in one project', () => {
  assert.equal(chat('a', 'mode', 'off', '--project').status, 0);
  assert.match(chat('a', 'mode', 'dev').stdout, /이 채팅/);
  assert.match(chat('b', 'mode', 'stu', '--session').stdout, /이 채팅/);
  const preset = (id) => JSON.parse(chat(id, 'status').stdout).preset;
  assert.equal(preset('a'), 'dev');
  assert.equal(preset('b'), 'stu');
  assert.equal(preset('new'), 'off');
  assert.match(inject('understanding', project, 'UserPromptSubmit', 'a').text, /^DCP 개념 학습: 꺼짐/);
  assert.match(inject('understanding', project, 'SessionStart', 'b').text, /개념 학습 = 물어보기/);
  for (const session of ['a', 'b']) {
    fail(FAIL(10, 2), { session });
    fail(FAIL(11, 2), { session });
  }
  assert.match(stop('a').reason, /승인을 묻지 말고/);
  assert.match(stop('b').reason, /기록 \/ 건너뛰기/);
  assert.equal(chat('a', 'mode', 'default').status, 0);
  assert.equal(preset('a'), 'off');
  assert.equal(preset('b'), 'stu');
  assert.equal(cli('mode', 'dev', '--session').status, 1);
  assert.equal(chat('../x', 'mode', 'dev').status, 1);
  assert.equal(chat('a', 'mode', 'dev', '--session', '--global').status, 1);
  assert.equal(JSON.parse(ok('status')).preset, 'off');
});

test('Codex text tools share the CLI thread without UI or unscoped writes', async (t) => {
  ok('new', '테스트 이슈');
  fs.mkdirSync(path.join(home, '.dcp'), { recursive: true });
  fs.writeFileSync(path.join(home, '.dcp/learning.md'), '- [ ] TCP | 네트워크 | 연결 | 2026-12-28\n');
  const manifest = require('../plugins/dcp/.codex-plugin/plugin.json');
  const server = require(path.join(plugin, manifest.mcpServers)).mcpServers.dcp;
  const proc = spawn(server.command, server.args, { cwd: path.resolve(plugin, server.cwd), env: env() });
  t.after(() => proc.kill());
  const lines = require('node:readline').createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
  let id = 0;
  async function request(method, params) {
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n');
    const reply = JSON.parse((await lines.next()).value);
    assert.equal(reply.id, id);
    assert.equal(reply.error, undefined);
    return reply.result;
  }
  const call = (threadId, mode, cwd = project) => request('tools/call', {
    name: mode ? 'set_dcp_mode' : 'dcp_status', arguments: { cwd, mode }, _meta: { threadId },
  });
  const info = await request('initialize', { protocolVersion: '2025-11-25' });
  assert.equal(info.serverInfo.version, manifest.version);
  const { tools } = await request('tools/list');
  assert.deepEqual(info.capabilities, { tools: {} });
  assert.ok(tools.every(tool => !tool._meta));
  const text = async (...args) => (await call(...args)).content[0].text;
  assert.deepEqual(await call('a'), { content: [{ type: 'text', text: '학습 모드 · 미해결 이슈 1개 · 학습 대기 1개 · 최근 이슈 I-0001 테스트 이슈' }] });
  assert.match(await text('a', 'dev'), /개발/);
  assert.equal(JSON.parse(chat('a', 'status').stdout).preset, 'dev');
  assert.match(await text('b'), /^학습 모드/);
  assert.match(await text('a', 'default'), /학습/);
  assert.match(await text('b', 'off', home), /끄기/);
  assert.match(await text('b'), /^꺼짐/);
  for (const args of [[undefined, 'off'], ['a', '--global'], ['../x', 'dev'], ['a', 'dev', '.']]) {
    assert.equal((await call(...args)).isError, true);
  }
  assert.ok(!fs.existsSync(path.join(home, '.dcp/config.json')));
});

test('status lists unsolved issues first and works outside a project', () => {
  ok('new', '첫 문제');
  solve(issueFiles()[0]);
  ok('new', '둘째 문제');
  const { issues } = JSON.parse(ok('status'));
  assert.deepEqual([issues.total, issues.open, issues.recent.map((issue) => issue.id)], [2, 1, ['I-0002', 'I-0001']]);
  const outside = spawnSync(process.execPath, [TOOL, 'status'], { cwd: home, encoding: 'utf8', env: env() });
  assert.equal(JSON.parse(outside.stdout).project, null);
});

test('modes resolve from personal project, shared file, global, then default', () => {
  const issues = () => /이슈 기록.+/.exec(ok('mode'))[0];
  assert.match(issues(), /ask.+DCP 기본값/);
  ok('mode', 'issues', 'off', '--global');
  assert.match(issues(), /off.+이 PC의 기본값/);
  ok('mode', 'issues', 'auto', '--shared');
  assert.match(issues(), /auto.+\.dcp\.json/);
  assert.match(ok('mode', 'issues', 'ask', '--global'), /주의: .+\.dcp\.json/);
  ok('mode', 'issues', 'off');
  assert.match(issues(), /off.+이 PC의 이 프로젝트/);
  ok('mode', 'issues', 'default');
  assert.match(issues(), /auto.+\.dcp\.json/);
  const user = JSON.parse(fs.readFileSync(path.join(home, '.dcp/config.json'), 'utf8'));
  assert.deepEqual(user, { issues: 'ask', projects: {} });
  for (const args of [['issues', 'maybe'], ['troubleshooting', 'auto'], ['other', 'auto'], ['issues'], ['issues', 'auto', '--team']]) assert.equal(cli('mode', ...args).status, 1, args.join(' '));
});

test('a broken setting is reported instead of silently turning a feature back on', () => {
  for (const text of ['{oops', '[]', '{"issues":"sometimes"}']) {
    fs.writeFileSync(path.join(project, '.dcp.json'), text);
    const result = inject('troubleshooting');
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^DCP: .*\.dcp\.json/);
    assert.equal(cli('mode', 'issues', 'auto', '--shared').status, text === '{"issues":"sometimes"}' ? 0 : 1);
  }
});

test('folders without git or .dcp.json are not treated as projects', () => {
  fs.rmdirSync(path.join(project, '.git'));
  for (let i = 0; i < 2; i++) assert.equal(fail(FAIL(1, 2)), undefined);
  assert.equal(stop(), null);
  assert.equal(cli('mode', 'issues', 'auto').status, 1);
  assert.match(ok('mode', 'issues', 'auto', '--global'), /이슈 기록: 자동/);
  assert.match(ok('mode'), /프로젝트 밖/);
  assert.match(inject('understanding').text, /현재 모드/);
});

test('a custom folder and extra watched commands work, but not outside the project', () => {
  fs.writeFileSync(path.join(project, '.dcp.json'), JSON.stringify({ keep: 1, watch: ['\\bmytool\\b', '('] }));
  ok('dir', './docs/issues/');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(project, '.dcp.json'), 'utf8')), { keep: 1, watch: ['\\bmytool\\b', '('], issueDir: 'docs/issues' });
  ok('new', '사용자 도구 실패');
  assert.equal(issueFiles('docs/issues').length, 1);
  assert.match(fs.readFileSync(path.join(project, 'docs/issues/목록.md'), 'utf8'), /I-0001/);
  fail('Exit code 1\nError: custom', { command: 'mytool build', cwd: path.join(project, 'src') });
  assert.match(logs(), /custom/);
  const before = fs.readFileSync(path.join(project, '.dcp.json'), 'utf8');
  for (const dir of ['../밖', '.', '..']) assert.equal(cli('dir', dir).status, 1, dir);
  assert.equal(fs.readFileSync(path.join(project, '.dcp.json'), 'utf8'), before);
});

test('find matches ids exactly and words loosely', () => {
  ok('new', '외래 키 오류로 저장 실패', '--error', 'FOREIGN KEY constraint failed 810 !== 900', '--refs', 'F13,ARC-04,#42');
  for (const query of ['F13', 'arc-04', '#42', 'I-0001', 'FOREIGN KEY constraint failed', '외래 키 오류', '810 !== 900']) assert.match(ok('find', query), /I-0001/, query);
  ok('new', 'Say "hi": utf8 깨짐 C:\\a', '--error', 'path C:\\a');
  assert.match(ok('find', 'utf8'), /I-0002 \[조사중\] Say "hi": utf8 깨짐 C:\\a →/);
  for (const query of ['F1', '#4', '카메라 권한 거부', '811 !== 900']) assert.match(ok('find', query), /과거 이슈 없음/, query);
});

test('check reports missing summaries, links, evidence and private data', () => {
  ok('new', '화면 오류');
  const [file] = issueFiles();
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('status: 조사중', 'status: 해결') + '\n![전](증거/없음.png)\n010-1234-5678\n');
  const result = cli('check');
  assert.equal(result.status, 1);
  for (const text of ['증상', 'resolved', '전과 후', '증거/없음.png', '개인정보']) assert.ok(result.stderr.includes(text), text);
});

test('issues created at the same time get different numbers', async () => {
  await Promise.all([1, 2, 3, 4, 5].map((n) => new Promise((done) =>
    spawn(process.execPath, [TOOL, 'new', `동시 ${n}`], { cwd: project, env: env() }).on('close', done))));
  assert.deepEqual(issueFiles().map((file) => path.basename(file).slice(0, 6)), ['I-0001', 'I-0002', 'I-0003', 'I-0004', 'I-0005']);
});

test('session start lists only open issues', () => {
  assert.equal(run('SessionStart', { source: 'startup' }), null);
  ok('new', '아직 못 푼 문제');
  assert.match(run('SessionStart', { source: 'startup' }).hookSpecificOutput.additionalContext, /미해결 1건[\s\S]*I-0001 아직 못 푼 문제/);
});

test('bad input fails without echoing it', () => {
  for (const input of ['', 'DO_NOT_ECHO_ME', 'null', '{}', '{"hook_event_name":"Stop","session_id":"../x"}']) {
    const result = spawnSync(process.execPath, [HOOK], { input, encoding: 'utf8', env: env() });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^DCP:/);
    assert.ok(!result.stderr.includes('DO_NOT_ECHO_ME'));
  }
});

test('shared issue hooks avoid Claude-only events and every registered issue command runs', () => {
  const load = (file) => JSON.parse(fs.readFileSync(path.join(plugin, file), 'utf8'));
  const claudeManifest = load('.claude-plugin/plugin.json');
  const shared = load('hooks/hooks.json').hooks;
  const claudeOnly = load(claudeManifest.hooks).hooks;
  assert.ok(!shared.PostToolUseFailure);
  assert.deepEqual(Object.keys(claudeOnly), ['PostToolUseFailure']);
  const copy = path.join(path.dirname(project), '플러그인 사본');
  fs.cpSync(plugin, copy, { recursive: true });
  for (const [event, groups] of [...Object.entries(shared), ...Object.entries(claudeOnly)]) {
    for (const { command } of groups.flatMap((group) => group.hooks).filter((hook) => hook.command.includes('issues.cjs'))) {
      for (const name of ['PLUGIN_ROOT', 'CLAUDE_PLUGIN_ROOT']) {
        const variables = { ...env(), [name]: copy };
        if (name !== 'PLUGIN_ROOT') delete variables.PLUGIN_ROOT;
        const result = spawnSync(command, { shell: true, env: variables, encoding: 'utf8',
          input: JSON.stringify({ hook_event_name: event, session_id: 's', cwd: project, tool_input: { command: 'ls' } }) });
        assert.equal(result.status, 0, `${event}: ${result.stderr}`);
      }
    }
  }
});

test('Codex routes DCP shortcuts through the settings skill, including while off', () => {
  const { command } = require('../plugins/dcp/hooks/codex.json').hooks.UserPromptSubmit[0].hooks[0];
  const copy = path.join(path.dirname(project), '플러그인 사본');
  fs.cpSync(plugin, copy, { recursive: true });
  ok('mode', 'off');
  const configPath = path.join(home, '.dcp/config.json');
  const before = fs.readFileSync(configPath, 'utf8');
  const invoke = (input) => spawnSync(command, { shell: true, env: { ...env(), PLUGIN_ROOT: copy }, encoding: 'utf8', input });
  const submit = (prompt) => {
    const result = invoke(JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt }));
    assert.equal(result.status, 0, result.stderr);
    return result.stdout ? JSON.parse(result.stdout).hookSpecificOutput : null;
  };
  for (const prompt of ['dcp', 'dcp status', '/dcp dev', 'dcp stu --global', ' dcp default --shared ', 'dcp off']) {
    const result = submit(prompt);
    assert.equal(result.hookEventName, 'UserPromptSubmit');
    assert.match(result.additionalContext, /dcp:settings/);
    assert.ok(result.additionalContext.includes(path.join(copy, 'skills/settings/SKILL.md')));
  }
  for (const prompt of ['dcp dev를 설명해줘', 'dcp off; git status', 'dcp dev\n--global', 'Explain "dcp off"', undefined]) {
    assert.equal(submit(prompt), null);
  }
  const invalid = invoke('private input');
  assert.equal(invalid.status, 1);
  assert.doesNotMatch(invalid.stderr + invalid.stdout, /private input/);
  assert.equal(fs.readFileSync(configPath, 'utf8'), before);
});
