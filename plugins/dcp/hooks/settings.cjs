const fs = require('node:fs');
const path = require('node:path');

const shortcut = /^\/?dcp(?:[ \t]+(?:status|(?:dev|stu|off|default)(?:[ \t]+--(?:session|project|global|shared))?))?$/i;

try {
  const input = JSON.parse(fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
  if (input?.hook_event_name === 'UserPromptSubmit' && typeof input.prompt === 'string' && shortcut.test(input.prompt.trim())) {
    const skill = path.join(__dirname, '../skills/settings/SKILL.md');
    fs.writeSync(1, JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'UserPromptSubmit',
        additionalContext: `현재 요청은 DCP 설정 명령이다. dcp:settings 스킬(${skill})을 적용한다. 상태는 텍스트 한 줄로만 답한다. 별도 범위가 없는 모드 전환은 이 채팅(--session)에만 적용한다. 설정만 조회하거나 바꾸는 턴에는 이슈 기록과 개념 학습을 시작하지 않는다.`,
      },
    }) + '\n');
  }
} catch {
  process.stderr.write('DCP: 설정 훅 입력을 읽을 수 없습니다.\n');
  process.exitCode = 1;
}
