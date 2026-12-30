// 이슈 읽기·검색·검사·생성 함수. 명령줄(dcp.cjs)과 훅(hooks/issues.cjs)이 함께 쓴다.
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const TEMPLATE = path.join(__dirname, '../skills/troubleshooting/template.md');
const ENUMS = {
  status: ['조사중', '해결', '보류', '재발'],
  type: ['버그', '화면', '성능', '환경', '데이터', '보안'],
  severity: ['높음', '보통', '낮음'],
  portfolio: ['아니오', '후보', '발행'],
};
const LISTS = ['refs', 'files', 'signatures', 'errors', 'tags', 'commits'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const FILE = /^(I-\d{4,})-.+\.md$/;
const read = (file) => fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');

// ---------- 문자열 처리 ----------

// 비밀값과 개인정보로 보이는 문자열을 가린다. 패턴 검사라 모두 찾지는 못하고 이미지 속 글자는 보지 않는다.
function mask(text) {
  return String(text)
    .replaceAll(os.homedir(), '~')
    .replaceAll(os.homedir().replaceAll('\\', '/'), '~')
    .replace(/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]+/g, '[토큰]')
    .replace(/\b(?:sk-[\w-]{16,}|AIza[\w-]{30,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|AKIA[A-Z0-9]{16}|xox[abprs]-[\w-]{10,})/g, '[키]')
    .replace(/\b(Bearer|Basic)\s+[\w.~+/=-]{12,}/gi, '$1 [토큰]')
    // "token: string" 같은 코드는 두고, 붙여 쓴 대입이나 숫자가 섞인 값만 가린다.
    .replace(/\b([\w-]*(?:password|passwd|secret|token|api[_-]?key)=["']?)(?!\[)[^\s"',;&]{6,}/gi, '$1[비밀값]')
    .replace(/\b([\w-]*(?:password|passwd|secret|token|api[_-]?key)["']?\s*[=:]\s*["']?)(?=[^\s"',;&]*\d)[^\s"',;&]{6,}/gi, '$1[비밀값]')
    .replace(/\b\d{4}[- ]\d{4}[- ]\d{4}[- ]\d{3,4}\b/g, '[카드번호]')
    .replace(/\b01[016789][- ]?\d{3,4}[- ]?\d{4}\b/g, '[전화번호]')
    .replace(/[\w.+-]+@[\w-]+\.[a-z]{2,}(?:\.[a-z]{2,})?/gi, '[이메일]');
}

const plain = (text) => String(text).replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');

// 실행할 때마다 바뀌는 경로·줄 번호·시각·숫자를 지운다.
function normalize(text) {
  return plain(text)
    .replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, '#')
    .replace(/(?:file:\/+)?(?:[A-Za-z]:)?(?:[\\/][^\s\\/:"'()<>|]+)+[\\/]([^\s\\/:"'()<>|]+)/g, '$1')
    .replace(/0x[0-9a-f]+|\b(?=[0-9a-f]*\d)[0-9a-f]{12,}\b/gi, '#')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const FRAMEWORK = /^(?:java|javax|jdk|sun|kotlin|kotlinx|android|androidx|dalvik|junit|org\.junit|org\.gradle|com\.android|org\.springframework)\./;
const NOISE = /^(?:(?:Process exited with |Exit )code:? ?\d+|Wall time:.*|Output:|FAILURE: Build failed.*|BUILD FAILED.*|\* What went wrong:|\* Try:.*|> Task .*|\d+ tests? completed.*|Traceback \(most recent call last\):)$/i;

// 핵심 메시지 한 줄과 프로젝트 코드의 첫 위치를 고른다. 한 출력에 실패가 여럿이면 첫 실패만 대표로 쓴다.
function describeError(output) {
  const lines = plain(output).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const useful = lines.filter((line) => !NOISE.test(line));
  const failedTest = useful.find((line) => /\S+ > .+ FAILED$|^FAILED \S+::|^✖ .+/.test(line));
  const typed = useful.find((line) => !/^at /.test(line)
    && /(?:\w*(?:Exception|Error))\b\s*(?::|\[|$)|^e: |\berror(?:\[\w+\])?:|constraint failed/i.test(line));
  const wrongAt = lines.findIndex((line) => /^\* What went wrong:/i.test(line));
  const wrong = wrongAt < 0 ? undefined : lines[wrongAt + 1];
  const loose = useful.find((line) => /error|failed|failure|cannot|not found|denied|오류|실패|누락|끊긴/i.test(line));
  const message = typed ?? wrong ?? loose ?? useful[0] ?? lines[0] ?? '출력 없음';
  const frame = useful
    .map((line) => line.match(/^at (?:async )?([\w$.<>]+) ?\((.+)\)$/))
    .find((match) => match && !FRAMEWORK.test(match[1]) && !/node:|node_modules/.test(match[2]));
  return { message: message.slice(0, 300), place: (failedTest ?? (frame ? `${frame[1]} ${frame[2]}` : '')).slice(0, 200) };
}

function fingerprint(output) {
  const { message, place } = describeError(output);
  return crypto.createHash('sha256').update(`${normalize(message)}|${normalize(place)}`).digest('hex').slice(0, 12);
}

// 폴더 생성은 원자적이라 두 프로세스가 동시에 성공하지 않는다. 10초가 지난 잠금은 중단된 작업으로 보고 치운다.
function withLock(lock, work) {
  const deadline = Date.now() + 3000;
  for (;;) {
    try { fs.mkdirSync(lock); break; } catch (error) {
      // Windows는 삭제 중인 폴더에 EPERM을 돌려준다.
      if (!['EEXIST', 'EPERM'].includes(error.code)) throw error;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 10000) fs.rmdirSync(lock); } catch {}
      if (Date.now() > deadline) throw Error('다른 작업의 잠금을 기다리다 시간이 지났습니다');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  try { return work(); } finally { fs.rmdirSync(lock); }
}

// ---------- 이슈 읽기 ----------

function unquote(value) {
  if (/^".*"$/s.test(value)) { try { return JSON.parse(value); } catch {} }
  return /^(["']).*\1$/s.test(value) ? value.slice(1, -1) : value;
}

function parseHeader(content) {
  const block = content.match(/^---\n([\s\S]*?)\n---(?:\n|$)/)?.[1];
  if (block === undefined) return null;
  const header = {};
  for (const line of block.split('\n')) {
    const match = line.match(/^(\w+):\s*(.*)$/);
    if (!match) continue;
    const [, key, raw] = match;
    header[key] = LISTS.includes(key)
      ? (raw.replace(/^\[|\]$/g, '').match(/"(?:[^"\\]|\\.)*"|[^,]+/g) ?? []).map((item) => unquote(item.trim())).filter(Boolean)
      : unquote(raw.trim());
  }
  return header;
}

const uncomment = (text) => text.replace(/<!--[\s\S]*?-->/g, '').trim();
const section = (content, name) =>
  content.split(/^## /m).find((part) => part.startsWith(name))?.split('\n').slice(1).join('\n').trim() ?? '';

const SUMMARY = ['증상', '원인', '해결', '하지 말 것', '확인 명령'];

// "- 이름: 값" 줄을 읽는다. 값은 다음 줄로 이어질 수 있다.
function readFields(text, names) {
  const fields = {};
  let key;
  for (const line of text.split('\n')) {
    const match = line.match(/^- ([^:]+):\s*(.*)$/);
    if (match && names.includes(match[1])) { key = match[1]; fields[key] = match[2].trim(); }
    else if (key && line.trim()) fields[key] = `${fields[key]} ${line.trim()}`.trim();
  }
  return fields;
}

// 이슈 파일은 <이슈 폴더>/<날짜>/I-0001-제목.md에 있다.
function issuePaths(root) {
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root).filter((name) => DATE.test(name)).flatMap((date) =>
    fs.readdirSync(path.join(root, date)).filter((name) => FILE.test(name)).map((name) => ({ id: name.match(FILE)[1], date, name })))
    .sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
}

function loadIssues(root) {
  return issuePaths(root).map(({ id, date, name }) => {
    const file = path.join(root, date, name);
    const content = read(file);
    const header = parseHeader(content);
    const lists = Object.fromEntries(LISTS.map((key) => [key, header?.[key] ?? []]));
    return { title: '', status: '', ...header, ...lists, id: header?.id ?? id, fileId: id, date, path: `${date}/${name}`,
      file, content, valid: header !== null, summary: readFields(section(content, '빠른 요약'), SUMMARY), mtime: fs.statSync(file).mtimeMs };
  });
}

// ---------- 검색 ----------

const STOPWORDS = new Set(['error', 'failed', 'exception', 'the', 'and', 'for', 'with', 'was', 'not', 'java', 'kotlin', 'lang']);
const tokens = (text) => [...new Set(normalize(text).split(/[^\p{L}\p{N}_]+/u).filter((word) => word.length > 1 && !STOPWORDS.has(word)))];

// 사람이나 AI가 직접 찾을 때 쓴다. 번호는 정확히, 문장은 겹치는 낱말 순으로 찾는다.
function search(query, issues) {
  const key = query.trim().toLowerCase();
  const exact = issues.filter((issue) => [issue.id, ...issue.refs, ...issue.signatures].some((value) => value.toLowerCase() === key));
  if (exact.length) return exact;
  // "F1"이나 "utf8"처럼 숫자가 있는 한 낱말은 숫자를 지우지 않고 그대로 찾는다. F1이 F13과 섞이지 않는다.
  if (/^\S*\d\S*$/.test(key)) {
    const words = (text) => text.toLowerCase().split(/[^\p{L}\p{N}_#-]+/u);
    return issues.filter((issue) => words(issue.content).includes(key));
  }
  const words = tokens(query);
  // "810 !== 900"처럼 숫자와 기호뿐이면 적힌 그대로 찾는다.
  if (!words.length) return key ? issues.filter((issue) => issue.content.toLowerCase().includes(key)) : [];
  return issues.map((issue) => {
    const strong = normalize([issue.title, ...issue.tags, ...issue.errors, ...Object.values(issue.summary)].join(' '));
    const weak = normalize(issue.content);
    const hits = words.map((word) => strong.includes(word) ? 1 : weak.includes(word) ? 0.4 : 0);
    return { issue, score: hits.reduce((sum, hit) => sum + hit, 0) / words.length };
  }).filter((row) => row.score >= 0.4).sort((a, b) => b.score - a.score).map((row) => row.issue);
}

// 훅이 실패 직후에 쓴다. 엉뚱한 해결책을 끼워 넣지 않도록 직접 검색보다 엄격하다.
function matchFailure(output, signature, issues) {
  const exact = issues.filter((issue) => issue.signatures.includes(signature));
  const haystack = normalize(output);
  const words = new Set(tokens(output));
  const similar = issues.filter((issue) => !exact.includes(issue) && issue.errors.some((error) => {
    const wanted = tokens(error);
    if (wanted.length < 3) return false;
    return haystack.includes(normalize(error)) || wanted.filter((word) => words.has(word)).length / wanted.length >= 0.8;
  }));
  return { exact, similar };
}

function brief(issue) {
  const rows = SUMMARY
    .filter((name) => issue.summary[name]).map((name) => `  - ${name}: ${issue.summary[name].slice(0, 300)}`);
  return [`${issue.id} [${issue.status}] ${issue.title} → ${issue.file}`, ...rows].join('\n');
}

// ---------- 목록·검사·생성 ----------

function writeList(root) {
  const cell = (value) => String(value ?? '').replaceAll('|', '\\|').replaceAll('\n', ' ');
  const row = (issue) => `| [${issue.id}](<${issue.path}>) | ${
    [issue.title, issue.status, issue.type, issue.severity, issue.refs.join(', '), issue.created, issue.portfolio].map(cell).join(' | ')} |`;
  const issues = loadIssues(root).reverse();
  if (!issues.length) return;
  const table = (rows) => rows.length
    ? ['| 번호 | 제목 | 상태 | 분류 | 심각도 | 관련 | 발생 | 포폴 |', '|---|---|---|---|---|---|---|---|', ...rows.map(row)]
    : ['없음'];
  const text = ['# 이슈 목록', '', 'DCP가 자동으로 만든다. 직접 고치지 않는다.', '',
    '## 해결되지 않음', '', ...table(issues.filter((issue) => issue.status !== '해결')), '',
    '## 해결됨', '', ...table(issues.filter((issue) => issue.status === '해결')), ''].join('\n');
  const file = path.join(root, '목록.md');
  if (!fs.existsSync(file) || read(file) !== text) fs.writeFileSync(file, text);
}

// 사람에게 보여 줄 후보는 빈 절이나 근거 없는 전후 비교를 허용하지 않는다.
function checkPortfolio(issue, evidence, need) {
  need(issue.status === '해결', '포폴 후보는 해결된 이슈만 됩니다');
  const steps = section(issue.content, '2. 원인 파악 과정');
  need(/^\|\s*\d+\s*\|/m.test(steps), '포폴 후보는 2. 원인 파악 과정의 표에 가설과 결과가 필요합니다');
  for (const name of ['1. 문제', '3. 원인', '4. 해결 시도', '5. 해결과 검증', '7. 배운 점과 예방책'])
    need(uncomment(section(issue.content, name)), `포폴 후보는 ${name} 절을 채워야 합니다`);
  need(IMAGE.test(evidence) || /^\|.*\d.*\|/m.test(evidence), '포폴 후보는 전과 후에 이미지나 수치 표가 필요합니다');
  const memo = readFields(uncomment(section(issue.content, '포트폴리오 메모')), ['내 역할', '선택 이유']);
  need(memo['내 역할'], '포트폴리오 메모의 내 역할이 비었습니다. 사용자에게 듣지 못했으면 "미확인"으로 적으세요');
  need(memo['선택 이유'], '포트폴리오 메모의 선택 이유가 비었습니다');
  if (issue.portfolio === '발행') need(!/^미확인/.test(memo['내 역할'] ?? ''), '발행하려면 사용자에게 내 역할을 확인하세요');
}

const IMAGE = /!\[[^\]]*\]\([^)]+\)/;
const hasShot = (evidence, shot) => new RegExp(`!\\[[^\\]]*\\]\\(<?(?:[^)>]*/)?${shot}(?:-\\d+)?\\.\\w+>?\\)`).test(evidence);

function checkIssue(issue) {
  const errors = [];
  const need = (ok, message) => { if (!ok) errors.push(`${issue.path} → ${message}`); };
  need(issue.valid, '머리말(---)이 없습니다');
  if (!issue.valid) return errors;
  need(issue.id === issue.fileId, 'id와 파일 이름의 번호가 다릅니다');
  need(issue.title, 'title이 비었습니다');
  for (const [key, values] of Object.entries(ENUMS)) need(values.includes(issue[key]), `${key}는 ${values.join(' | ')} 중 하나입니다`);
  need(issue.created === issue.date, 'created와 폴더 날짜가 다릅니다');
  need(issue.summary['증상'], '빠른 요약의 증상이 비었습니다');
  const evidence = uncomment(section(issue.content, '6. 전과 후'));
  const missing = issue.type === '화면' ? ['전', '후'].filter((shot) => !hasShot(evidence, shot)) : [];
  if (issue.status === '해결') {
    need(DATE.test(issue.resolved ?? ''), '해결된 이슈에는 resolved 날짜가 필요합니다');
    for (const name of SUMMARY.slice(1)) need(issue.summary[name], `빠른 요약의 ${name} 항목이 비었습니다`);
    if (issue.type === '화면') need(!missing.length || /미수집:[ \t]*\S/.test(evidence), `화면 문제는 전과 후에 ${missing.join('·')} 이미지가 필요합니다. capture로 찍거나 "미수집: 이유"를 적으세요`);
    else need(IMAGE.test(evidence) || /미수집|해당 없음|\|.*\|/.test(evidence), '전과 후에 이미지나 수치 표를 넣거나 "미수집: 이유"를 적으세요');
  }
  if (['후보', '발행'].includes(issue.portfolio)) {
    need(!missing.length, `화면 문제는 ${missing.join('·')} 이미지가 없으면 포폴 후보가 될 수 없습니다`);
    checkPortfolio(issue, evidence, need);
  }
  if (issue.portfolio === '발행') need(issue.published, '발행한 이슈에는 published 주소가 필요합니다');
  for (const [, target] of issue.content.replace(/```[\s\S]*?```/g, '').matchAll(/\]\(<?([^)>]+)>?\)/g)) {
    if (/^(?:https?:|#|mailto:)/.test(target)) continue;
    let file = target.split('#')[0];
    try { file = decodeURIComponent(file); } catch {}
    need(fs.existsSync(path.join(path.dirname(issue.file), file)), `끊긴 링크 ${target}`);
  }
  need(mask(issue.content) === issue.content, '비밀값·개인정보·사용자 폴더 경로로 보이는 문자열이 있습니다');
  return errors;
}

function today() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
}

function createIssue(root, { title, type = '버그', severity = '보통', refs = [], signatures = [], errors = [] }) {
  if (!title) throw Error('제목이 필요합니다');
  const slug = mask(title).normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-/, '').slice(0, 40).replace(/-$/, '');
  if (!slug) throw Error('제목에 글자나 숫자가 필요합니다');
  fs.mkdirSync(root, { recursive: true });
  const created = today();
  const list = (values) => `[${values.map((value) => JSON.stringify(mask(value))).join(', ')}]`;
  const name = mask(title).replace(/\s+/g, ' ').trim();
  const file = withLock(path.join(root, '.lock'), () => {
    const last = Math.max(0, ...issuePaths(root).map((issue) => Number(issue.id.slice(2))));
    const id = `I-${String(last + 1).padStart(4, '0')}`;
    const values = { id, title: /[:#"'\[\]{}&*!|>%@`\\]/.test(name) ? JSON.stringify(name) : name, type, severity, created,
      refs: list(refs), signatures: `[${signatures.join(', ')}]`, errors: list(errors) };
    const target = path.join(root, created, `${id}-${slug}.md`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, read(TEMPLATE).replace(/\{\{(\w+)\}\}/g, (_, key) => values[key] ?? ''));
    return target;
  });
  writeList(root);
  return file;
}

module.exports = { ENUMS, plain, mask, describeError, fingerprint, withLock, loadIssues, search, matchFailure, brief, writeList, checkIssue, createIssue };
