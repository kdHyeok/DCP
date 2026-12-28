// 학습 목록은 모든 프로젝트에 주입되므로 형식에 맞는 줄의 개념 이름만, 다듬어서 돌려준다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MAX_NAME = 60;
const LINE = /^- \[ \] ([^|]+?) \| [^|]+ \| [^|]+ \| \d{4}-\d{2}-\d{2}\s*$/;

module.exports = function pendingConcepts() {
  const file = path.join(os.homedir(), '.dcp', 'learning.md');
  let names = [];
  try {
    names = fs.readFileSync(file, 'utf8').split(/\r?\n/)
      .map((line) => LINE.exec(line)?.[1].replace(/[\u0000-\u001f`<>]/g, '').trim().slice(0, MAX_NAME))
      .filter(Boolean);
  } catch {} // 파일이 없거나 읽을 수 없으면 빈 목록으로 본다.
  return { file, names };
};
