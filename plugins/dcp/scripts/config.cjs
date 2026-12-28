// 기능별 모드와 프로젝트 설정. 먼저 찾은 값을 쓴다: 이 PC의 프로젝트별 값 → .dcp.json → 이 PC의 기본값 → DCP 기본값
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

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

// 설정이 깨졌을 때 기본값으로 돌아가면 끈 기능이 다시 켜지므로 오류로 알린다.
function readConfig(file) {
  if (!fs.existsSync(file)) return {};
  let value;
  try { value = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw configError(`설정 파일이 올바른 JSON이 아닙니다: ${file}`);
  return value;
}

function writeConfig(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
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

function loadConfig(root) {
  const user = readConfig(userFile());
  const project = root ? readConfig(path.join(root, PROJECT_FILE)) : {};
  const config = { root };
  for (const [feature, { modes, fallback }] of Object.entries(FEATURES)) {
    const places = [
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

// scope: user(이 PC의 이 프로젝트) · shared(.dcp.json) · global(이 PC의 기본값)
// modes: { 기능: 모드 }. null이면 그 범위의 설정을 지운다.
function setModes(root, scope, modes) {
  const file = scope === 'shared' ? path.join(root, PROJECT_FILE) : userFile();
  const config = readConfig(file);
  let target = config;
  if (scope === 'user') {
    config.projects ??= {};
    target = config.projects[rootKey(root)] ??= {};
  }
  for (const [feature, mode] of Object.entries(modes)) {
    if (mode === null) delete target[feature]; else target[feature] = mode;
  }
  if (scope === 'user' && !Object.keys(target).length) delete config.projects[rootKey(root)];
  writeConfig(file, config);
}

function setIssueDir(root, dir) {
  const value = path.relative(root, issueDir(root, dir)).replaceAll('\\', '/');
  const file = path.join(root, PROJECT_FILE);
  writeConfig(file, { ...readConfig(file), issueDir: value });
}

module.exports = { FEATURES, MODES, PRESETS, currentPreset, findRoot, loadConfig, rootKey, setModes, setIssueDir };
