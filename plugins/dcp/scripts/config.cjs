// 설정 우선순위는 채팅 → 개인 프로젝트 → .dcp.json → 개인 기본값 → DCP 기본값이다.
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { withLock } = require('./issues.cjs');

const MODES = { auto: '자동', ask: '물어보기', on: '켜기', off: '끄기' };
const FEATURES = {
  issues: { label: '이슈 기록', modes: ['auto', 'ask', 'off'], fallback: 'ask' },
  troubleshooting: { label: '트러블슈팅', modes: ['on', 'off'], fallback: 'on' },
  learning: { label: '개념 학습', modes: ['auto', 'ask', 'off'], fallback: 'ask' },
};
// 작업 방식에 맞춰 세 기능을 한 번에 정하는 모드. 하나만 따로 바꾸면 어느 모드도 아닌 "직접 설정"이 된다.
const PRESETS = {
  dev: { label: '개발', issues: 'auto', troubleshooting: 'on', learning: 'off' },
  stu: { label: '학습', issues: 'ask', troubleshooting: 'on', learning: 'ask' },
  off: { label: '끄기', issues: 'off', troubleshooting: 'off', learning: 'off' },
};
const PROJECT_FILE = '.dcp.json';
const DEFAULT_DIR = '이슈';

const userFile = () => path.join(os.homedir(), '.dcp', 'config.json');
const rootKey = (root) => process.platform === 'win32' ? path.resolve(root).toLowerCase() : path.resolve(root);

function configError(message) {
  return Object.assign(new Error(message), { code: 'DCP_CONFIG' });
}

function sessionFile(sessionId) {
  if (typeof sessionId !== 'string' || !/^[\w-]{1,128}$/.test(sessionId)) {
    throw configError('현재 채팅을 확인할 수 없습니다. Codex 채팅에서 다시 실행해 주세요.');
  }
  return path.join(os.homedir(), '.dcp', 'sessions', `mode-${sessionId}.json`);
}

// 설정이 깨졌을 때 기본값으로 돌아가면 끈 기능이 다시 켜지므로 오류로 알린다.
function readConfig(file) {
  if (!fs.existsSync(file)) return {};
  let value;
  try { value = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw configError(`설정 파일이 올바른 JSON이 아닙니다: ${file}`);
  return value;
}

function editConfig(file, change) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  withLock(`${file}.lock`, () => {
    const config = readConfig(file);
    change(config);
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temp, JSON.stringify(config, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      fs.renameSync(temp, file);
    } finally {
      fs.rmSync(temp, { force: true });
    }
  });
}

// 가장 가까운 .dcp.json, 없으면 가장 가까운 .git이 프로젝트 루트다. 둘 다 없으면 null이다.
function findRoot(from) {
  let gitRoot = null;
  for (let dir = path.resolve(from); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, PROJECT_FILE))) return dir;
    if (!gitRoot && fs.existsSync(path.join(dir, '.git'))) gitRoot = dir;
    if (dir === path.dirname(dir)) return gitRoot;
  }
}

function issueDir(root, value = DEFAULT_DIR) {
  const dir = path.resolve(root, String(value));
  const inside = path.relative(root, dir);
  if (!inside || inside.split(path.sep)[0] === '..' || path.isAbsolute(inside)) throw configError('이슈 폴더는 프로젝트 안의 하위 폴더여야 합니다');
  return dir;
}

function loadConfig(root, sessionId) {
  const session = sessionId ? readConfig(sessionFile(sessionId)) : {};
  const user = readConfig(userFile());
  const project = root ? readConfig(path.join(root, PROJECT_FILE)) : {};
  const config = { root };
  for (const [feature, { modes, fallback }] of Object.entries(FEATURES)) {
    const places = [
      [session, '이 채팅'],
      [root && user.projects?.[rootKey(root)], '이 PC의 이 프로젝트'],
      [project, PROJECT_FILE],
      [user, '이 PC의 기본값'],
      [{ [feature]: fallback }, 'DCP 기본값'],
    ];
    const [values, source] = places.find(([place]) => place?.[feature] !== undefined);
    if (!modes.includes(values[feature])) throw configError(`${source}의 ${feature} 값은 ${modes.join(', ')} 중 하나여야 합니다`);
    config[feature] = { mode: values[feature], source };
  }
  if (root) config.dir = issueDir(root, project.issueDir);
  config.watch = Array.isArray(project.watch) ? project.watch : [];
  return config;
}

const currentPreset = (config) =>
  Object.keys(PRESETS).find((name) => Object.keys(FEATURES).every((feature) => config[feature].mode === PRESETS[name][feature])) ?? null;

// scope: session(이 채팅) · project(개인 프로젝트) · shared(.dcp.json) · global(개인 기본값)
// modes: { 기능: 모드 }. null이면 그 범위의 설정을 지운다.
function setModes(root, scope, modes, sessionId) {
  let file = userFile();
  if (scope === 'shared') file = path.join(root, PROJECT_FILE);
  if (scope === 'session') file = sessionFile(sessionId);
  editConfig(file, (config) => {
    let target = config;
    if (scope === 'project') {
      config.projects ??= {};
      target = config.projects[rootKey(root)] ??= {};
    }
    for (const [feature, mode] of Object.entries(modes)) {
      if (mode === null) delete target[feature]; else target[feature] = mode;
    }
    if (scope === 'project' && !Object.keys(target).length) delete config.projects[rootKey(root)];
  });
}

function setIssueDir(root, dir) {
  const value = path.relative(root, issueDir(root, dir)).replaceAll('\\', '/');
  const file = path.join(root, PROJECT_FILE);
  editConfig(file, (config) => { config.issueDir = value; });
}

module.exports = { FEATURES, MODES, PRESETS, currentPreset, findRoot, loadConfig, rootKey, setModes, setIssueDir };
