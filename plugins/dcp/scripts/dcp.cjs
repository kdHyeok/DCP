// DCP 명령줄 도구: 모드 확인·변경과 이슈 생성·검색·검사.
const { FEATURES, MODES, findRoot, loadConfig, setMode, setIssueDir } = require('./config.cjs');
const { ENUMS, brief, checkIssue, createIssue, loadIssues, search, writeList } = require('./issues.cjs');

const HELP = `사용법 (프로젝트 폴더에서 실행)

모드
  node dcp.cjs mode                          현재 모드와 그 값이 정해진 곳을 보여 준다
  node dcp.cjs mode <기능> <모드> [범위]       기능: learning(학습) | issues(이슈)
                                             모드: auto(자동) | ask(물어보기) | off(끄기) | default(설정 지우기)
                                             범위: 없음 = 이 PC의 이 프로젝트, --global = 이 PC의 모든 프로젝트, --shared = .dcp.json(커밋용)
이슈
  node dcp.cjs new "제목" [--type 버그] [--severity 보통] [--refs F13,#42] [--sig 지문,지문] [--error "핵심 오류 문구"]
  node dcp.cjs find "오류 문구 | 낱말 | 관련 번호 | I-0001 | 지문"
  node dcp.cjs check                         형식, 링크, 증거, 개인정보 패턴을 검사하고 목록을 갱신한다
  node dcp.cjs dir <폴더>                     이슈 폴더를 바꾼다. 기존 이슈는 옮기지 않는다 (.dcp.json)`;

const fail = (message) => { throw Error(message); };

// 영어 값과 한국어 이름을 모두 받는다.
function pick(names, value, extra = {}) {
  const found = Object.entries({ ...names, ...extra }).find(([key, label]) => value === key || label.split(' ').includes(value));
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

function status(root) {
  const config = loadConfig(root);
  const rows = Object.entries(FEATURES).map(([key, label]) => `${label}(${key}): ${MODES[config[key].mode]}(${config[key].mode}) ← ${config[key].source}`);
  return [...rows, root ? `이슈 폴더: ${config.dir}` : '프로젝트 밖이라 이슈는 기록하지 않는다'].join('\n');
}

function mode(root, args) {
  const scopes = args.filter((arg) => arg.startsWith('--'));
  const [feature, value, ...rest] = args.filter((arg) => !arg.startsWith('--'));
  if (!args.length) return status(root);
  if (!value || rest.length || scopes.length > 1 || scopes.some((scope) => !['--global', '--shared'].includes(scope))) fail(HELP);
  const scope = scopes[0]?.slice(2) ?? 'user';
  if (!root && scope !== 'global') fail('프로젝트 폴더가 아닙니다. 모든 프로젝트에 적용하려면 --global을 붙이세요.');
  const key = pick(FEATURES, feature);
  const next = pick(MODES, value, { default: '기본' });
  setMode(root, scope, key, next === 'default' ? null : next);
  const applied = loadConfig(root)[key];
  const hidden = next !== 'default' && applied.mode !== next;
  return `${status(root)}${hidden ? `\n주의: 저장했지만 이 프로젝트에서는 "${applied.source}" 값이 우선한다.` : ''}`;
}

function main([command, ...args]) {
  if (!command || command === 'help') return HELP;
  const root = findRoot(process.cwd());
  if (command === 'mode') return mode(root, args);
  if (!['new', 'find', 'check', 'dir'].includes(command)) fail(HELP);
  if (!root) fail('프로젝트를 찾을 수 없습니다. git 저장소나 .dcp.json이 있는 폴더에서 실행하세요.');
  if (command === 'dir') {
    if (args.length !== 1) fail(HELP);
    setIssueDir(root, args[0]);
    return status(root);
  }
  const { dir } = loadConfig(root);
  if (command === 'new') {
    const { sig, error, refs, type, severity } = options(args.slice(1), ['type', 'severity', 'refs', 'sig', 'error']);
    for (const [key, value] of Object.entries({ type, severity })) if (value && !ENUMS[key].includes(value)) fail(`${key}는 ${ENUMS[key].join(' | ')} 중 하나입니다`);
    const split = (value) => value ? value.split(',').map((item) => item.trim()).filter(Boolean) : [];
    return createIssue(dir, { title: args[0], type, severity, refs: split(refs), signatures: split(sig), errors: error ? [error] : [] });
  }
  const issues = loadIssues(dir);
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

try { console.log(main(process.argv.slice(2))); } catch (error) { console.error(error.message); process.exitCode = 1; }
