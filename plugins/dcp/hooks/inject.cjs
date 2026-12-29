const fs = require('node:fs');
const path = require('node:path');
const { FEATURES, MODES, findRoot, loadConfig } = require('../scripts/config.cjs');

// 훅 입력을 확인하고 스킬 지침, 현재 모드, extra()의 결과를 additionalContext로 출력한다.
// 기능이 모두 꺼져 있으면 지침을 넣지 않는다. 대화 중에 끈 경우 앞서 넣은 지침이 남아 있으므로 메시지마다 한 줄로 알린다.
// extra는 실패해도 지침 주입을 막지 않도록 스스로 예외를 처리해야 한다.
module.exports = function inject(skill, features, extra = () => '') {
  try {
    const input = JSON.parse(fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
    if (!input || !['SessionStart', 'UserPromptSubmit'].includes(input.hook_event_name)) {
      throw new Error('Unsupported hook event');
    }
    const config = loadConfig(findRoot(input.cwd ?? process.cwd()), input.session_id);
    const labels = features.map((feature) => FEATURES[feature].label);
    let parts;
    if (features.every((feature) => config[feature].mode === 'off')) {
      if (input.hook_event_name === 'SessionStart') return;
      parts = [`DCP ${labels.join(', ')}: 꺼짐. 이 대화에서 앞서 전달된 DCP ${skill} 지침은 따르지 않는다.`];
    } else {
      const text = fs.readFileSync(path.join(__dirname, '../skills', skill, 'SKILL.md'), 'utf8');
      const instructions = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim();
      if (!instructions) throw new Error('Empty instructions');
      const modes = features.map((feature, index) => `${labels[index]} = ${MODES[config[feature].mode]}(${config[feature].mode})`);
      parts = [instructions, `현재 모드: ${modes.join(', ')}`, extra()];
    }
    fs.writeSync(1, JSON.stringify({
      hookSpecificOutput: { hookEventName: input.hook_event_name, additionalContext: parts.filter(Boolean).join('\n\n') },
    }) + '\n');
  } catch (error) {
    process.stderr.write(`DCP: ${error.code === 'DCP_CONFIG' ? error.message : `훅 입력 또는 ${skill} 지침을 읽을 수 없습니다.`}\n`);
    process.exitCode = 1;
  }
};
