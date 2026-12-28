// 기능별 모드와 프로젝트 설정. 먼저 찾은 값을 쓴다: 이 PC의 프로젝트별 값 → .dcp.json → 이 PC의 기본값 → ask
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const FEATURES = { learning: '개념 학습', issues: '이슈 기록' };
const MODES = { auto: '자동', ask: '물어보기', off: '끄기' };
const PROJECT_FILE = '.dcp.json';
const DEFAULT_DIR = 'docs/issues';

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
  const places = [
    [root && user.projects?.[rootKey(root)], '이 PC의 이 프로젝트'],
    [project, PROJECT_FILE],
    [user, '이 PC의 기본값'],
    [{ learning: 'ask', issues: 'ask' }, 'DCP 기본값'],
  ];
  const config = { root };
  for (const feature of Object.keys(FEATURES)) {
    const [values, source] = places.find(([place]) => place?.[feature] !== undefined);
    const mode = values[feature];
    if (!Object.hasOwn(MODES, mode)) throw configError(`${source}의 ${feature} 값은 ${Object.keys(MODES).join(', ')} 중 하나여야 합니다`);
    config[feature] = { mode, source };
  }
  if (root) config.dir = issueDir(root, project.issueDir);
  config.watch = Array.isArray(project.watch) ? project.watch : [];
  return config;
}

// scope: user(이 PC의 이 프로젝트) · shared(.dcp.json) · global(이 PC의 기본값). mode가 null이면 값을 지운다.
function setMode(root, scope, feature, mode) {
  const file = scope === 'shared' ? path.join(root, PROJECT_FILE) : userFile();
  const config = readConfig(file);
  let target = config;
  if (scope === 'user') {
    config.projects ??= {};
    target = config.projects[rootKey(root)] ??= {};
  }
  if (mode === null) delete target[feature]; else target[feature] = mode;
  if (scope === 'user' && !Object.keys(target).length) delete config.projects[rootKey(root)];
  writeConfig(file, config);
}

function setIssueDir(root, dir) {
  const value = path.relative(root, issueDir(root, dir)).replaceAll('\\', '/');
  const file = path.join(root, PROJECT_FILE);
  writeConfig(file, { ...readConfig(file), issueDir: value });
}

module.exports = { FEATURES, MODES, findRoot, loadConfig, rootKey, setMode, setIssueDir };
