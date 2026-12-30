// DCP 명령줄 도구: 모드 확인·변경과 이슈 생성·검색·검사.
const path = require('node:path');
const { FEATURES, MODES, PRESETS, currentPreset, findRoot, loadConfig, setModes, setIssueDir } = require('./config.cjs');
const pendingConcepts = require('./learning.cjs');
const { TARGETS, capture } = require('./capture.cjs');
const { ENUMS, brief, checkIssue, createIssue, loadIssues, search, writeList } = require('./issues.cjs');

const HELP = `사용법 (프로젝트 폴더에서 실행)

모드
  node dcp.cjs mode                          현재 모드와 그 값이 정해진 곳을 보여 준다
  node dcp.cjs mode <모드> [범위]             dev(개발): 이슈를 묻지 않고 기록, 학습 질문 없음
                                             stu(학습): 모르는 개념을 확인하며 해결, 이슈는 물어보고 기록
                                             off(끄기) | default(기본, 설정 지우기)
  node dcp.cjs mode <기능> <값> [범위]         기능 하나만 바꾼다. issues(이슈) | learning(학습): auto(자동) | ask(물어보기) | off(끄기)
                                             troubleshooting(트러블슈팅): on(켜기) | off(끄기), 공통: default(기본)
                                             --session = 이 채팅(Codex 기본), --project = 개인 프로젝트(일반 터미널 기본)
                                             --global = 이 PC의 모든 프로젝트, --shared = .dcp.json(커밋용)
이슈
  node dcp.cjs new "제목" [--type 버그] [--severity 보통] [--refs F13,#42] [--sig 지문,지문] [--error "핵심 오류 문구"]
  node dcp.cjs find "오류 문구 | 낱말 | 관련 번호 | I-0001 | 지문"
  node dcp.cjs capture <I-0001> <전|후> web <주소> [--gif 초] [--do "자바스크립트"] [--size 1280x800]
  node dcp.cjs capture <I-0001> <전|후> android [--gif 초] [--do "adb shell 명령"] [--device 기기]
  node dcp.cjs capture <I-0001> <전|후> window "창 제목" [--gif 초]
                                             화면을 이슈의 증거 폴더에 저장한다. --gif는 1~10초, 없으면 이미지 한 장
  node dcp.cjs check                         형식, 링크, 증거, 개인정보 패턴을 검사하고 목록을 갱신한다
  node dcp.cjs status                        모드, 이슈, 학습 목록을 JSON으로 출력한다 (제어판용)
  node dcp.cjs dir <폴더>                     이슈 폴더를 바꾼다. 기존 이슈는 옮기지 않는다 (.dcp.json)`;

const fail = (message) => { throw Error(message); };

// 영어 값과 한국어 이름을 모두 받는다. "이슈 기록"은 "이슈"로도 고를 수 있다.
function pick(names, value) {
  const found = Object.entries(names).find(([key, label]) => value === key || label.split(' ').includes(value));
  return found?.[0] ?? fail(`알 수 없는 값입니다: ${value}\n\n${HELP}`);
}

function options(args, allowed) {
  const result = {};
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i].replace(/^--/, '');
    if (!args[i].startsWith('--') || !allowed.includes(name) || args[i + 1] === undefined) fail(`옵션을 확인하세요: ${args[i]}\n\n${HELP}`);
    result[name] = args[i + 1];
  }
  return result;
}

function presetLabel(config) {
  const name = currentPreset(config);
  return name ? `${PRESETS[name].label}(${name})` : '직접 설정';
}

function describe(root, sessionId) {
  const config = loadConfig(root, sessionId);
  const rows = Object.entries(FEATURES).map(([key, { label }]) => `${label}(${key}): ${MODES[config[key].mode]}(${config[key].mode}) ← ${config[key].source}`);
  return [`모드: ${presetLabel(config)}`, ...rows, root ? `이슈 폴더: ${config.dir}` : '프로젝트 밖이라 이슈는 기록하지 않는다'].join('\n');
}

function status(root, sessionId) {
  const config = loadConfig(root, sessionId);
  const issues = root ? loadIssues(config.dir) : [];
  const open = issues.filter((issue) => issue.status !== '해결');
  return {
    project: root && path.basename(root),
    preset: currentPreset(config),
    presets: Object.entries(PRESETS).map(([key, { label }]) => ({ key, label })),
    features: Object.entries(FEATURES).map(([key, { label, modes }]) => ({ key, label, mode: config[key].mode, source: config[key].source,
      modes: modes.map((mode) => ({ mode, label: MODES[mode] })) })),
    issues: { dir: root && path.relative(root, config.dir), total: issues.length, open: open.length,
      recent: [...open.reverse(), ...issues.filter((issue) => issue.status === '해결').reverse()].slice(0, 5)
        .map(({ id, title, status, date }) => ({ id, title, status, date })) },
    learning: { pending: pendingConcepts().names.length },
  };
}

const labels = (items) => Object.fromEntries(Object.entries(items).map(([name, { label }]) => [name, label]));

function mode(root, args, sessionId) {
  const scopes = args.filter((arg) => arg.startsWith('--'));
  const values = args.filter((arg) => !arg.startsWith('--'));
  if (!args.length) return describe(root, sessionId);
  if (!values.length || values.length > 2 || scopes.length > 1 || scopes.some((scope) => !['--session', '--project', '--global', '--shared'].includes(scope))) fail(HELP);
  const scope = scopes[0]?.slice(2) ?? (sessionId ? 'session' : 'project');
  if (!root && ['project', 'shared'].includes(scope)) fail('프로젝트 폴더가 아닙니다. 모든 프로젝트에 적용하려면 --global을 붙이세요.');
  let next;
  if (values.length === 1) {
    const name = pick({ ...labels(PRESETS), default: '기본' }, values[0]);
    next = Object.fromEntries(Object.keys(FEATURES).map((feature) => [feature, PRESETS[name]?.[feature] ?? null]));
  } else {
    const feature = pick(labels(FEATURES), values[0]);
    const value = pick({ ...Object.fromEntries(FEATURES[feature].modes.map((name) => [name, MODES[name]])), default: '기본' }, values[1]);
    next = { [feature]: value === 'default' ? null : value };
  }
  setModes(root, scope, next, sessionId);
  const applied = loadConfig(root, sessionId);
  const hidden = Object.keys(next).filter((feature) => next[feature] !== null && applied[feature].mode !== next[feature]);
  const lines = Object.keys(next).map((feature) => `${FEATURES[feature].label}: ${MODES[applied[feature].mode]}(${applied[feature].mode})`);
  return [`모드: ${presetLabel(applied)}${scope === 'session' ? ' · 이 채팅' : ''}`, lines.join(', '),
    ...hidden.map((feature) => `주의: 저장했지만 이 프로젝트에서는 ${FEATURES[feature].label}에 "${applied[feature].source}" 값이 우선한다.`)].join('\n');
}

function main([command, ...args]) {
  if (!command || command === 'help') return HELP;
  const root = findRoot(process.cwd());
  const sessionId = process.env.CODEX_THREAD_ID;
  if (command === 'status') return JSON.stringify(status(root, sessionId));
  if (command === 'mode') return mode(root, args, sessionId);
  if (!['new', 'find', 'check', 'dir', 'capture'].includes(command)) fail(HELP);
  if (!root) fail('프로젝트를 찾을 수 없습니다. git 저장소나 .dcp.json이 있는 폴더에서 실행하세요.');
  if (command === 'dir') {
    if (args.length !== 1) fail(HELP);
    setIssueDir(root, args[0]);
    return describe(root, sessionId);
  }
  const { dir } = loadConfig(root);
  if (command === 'new') {
    const { sig, error, refs, type, severity } = options(args.slice(1), ['type', 'severity', 'refs', 'sig', 'error']);
    for (const [key, value] of Object.entries({ type, severity })) if (value && !ENUMS[key].includes(value)) fail(`${key}는 ${ENUMS[key].join(' | ')} 중 하나입니다`);
    const split = (value) => value ? value.split(',').map((item) => item.trim()).filter(Boolean) : [];
    return createIssue(dir, { title: args[0], type, severity, refs: split(refs), signatures: split(sig), errors: error ? [error] : [] });
  }
  const issues = loadIssues(dir);
  if (command === 'capture') {
    const [id, shot, target, ...others] = args;
    const issue = issues.find((item) => item.id === id) ?? fail(`이슈를 찾을 수 없습니다: ${id ?? ''}`);
    if (!['전', '후'].includes(shot) || !Object.hasOwn(TARGETS, target ?? '')) fail(HELP);
    const value = target === 'android' ? undefined : others.shift();
    return capture(issue, shot, target, value, options(others, ['gif', 'do', 'size', 'device']));
  }
  if (command === 'find') {
    if (!args.length) fail(HELP);
    const found = search(args.join(' '), issues);
    if (!found.length) return '과거 이슈 없음';
    return found.slice(0, 5).map(brief).join('\n\n') + (found.length > 5 ? `\n\n외 ${found.length - 5}건` : '');
  }
  writeList(dir);
  const errors = issues.flatMap(checkIssue);
  const ids = issues.map((issue) => issue.id);
  for (const id of new Set(ids.filter((value, index) => ids.indexOf(value) !== index))) errors.push(`${id} → 중복 번호`);
  if (errors.length) fail(errors.join('\n'));
  return `이슈 ${issues.length}건 검사 통과`;
}

if (require.main === module) {
  (async () => console.log(await main(process.argv.slice(2))))().catch((error) => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { status, mode };
