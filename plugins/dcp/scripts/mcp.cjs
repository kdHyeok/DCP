const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { findRoot, PRESETS } = require('./config.cjs');
const { status, mode } = require('./dcp.cjs');
const { name, version } = require('../.codex-plugin/plugin.json');

const cwdInput = { type: 'string', description: 'Absolute path of the current Codex chat working directory' };
const modes = [...Object.keys(PRESETS), 'default'];
const tools = [
  {
    name: 'dcp_status',
    title: 'DCP 상태 확인',
    description: 'Use for "dcp status" or "dcp". Pass the chat working directory. Reply with one short plain-text line. No panel, browser, or table.',
    inputSchema: {
      type: 'object',
      properties: { cwd: cwdInput },
      required: ['cwd'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'set_dcp_mode',
    title: 'DCP 모드 변경',
    description: 'Only when explicitly requested, apply dcp dev, dcp stu, dcp off or dcp default to this chat. For project, shared or global changes use the settings skill.',
    inputSchema: {
      type: 'object',
      properties: { cwd: cwdInput, mode: { type: 'string', enum: modes } },
      required: ['cwd', 'mode'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
];

const message = (text) => ({ content: [{ type: 'text', text }] });

function callTool({ name, arguments: args, _meta }) {
  // 채팅 ID는 호스트에서만 받는다.
  const sessionId = _meta?.threadId ?? _meta?.sessionId;
  const cwd = args?.cwd;
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd) ||
      (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(cwd)) ||
      !fs.statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) {
    throw Error('현재 채팅의 로컬 작업 폴더를 확인할 수 없습니다.');
  }
  const root = findRoot(cwd);
  if (name === 'set_dcp_mode') {
    if (!modes.includes(args.mode)) throw Error('개발, 학습, 끄기 중 하나를 선택해 주세요.');
    return message(mode(root, [args.mode, '--session'], sessionId));
  }
  if (name !== 'dcp_status') throw Error('지원하지 않는 DCP 도구입니다.');
  const { preset, issues, learning } = status(root, sessionId);
  const label = preset === 'off' ? '꺼짐' : `${PRESETS[preset]?.label ?? '직접 설정'} 모드`;
  const recent = issues.recent[0];
  return message(`${label} · 미해결 이슈 ${issues.open}개 · 학습 대기 ${learning.pending}개` +
    (recent ? ` · 최근 이슈 ${recent.id} ${recent.title}` : ''));
}

const versions = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25', '2026-07-28'];
const handlers = {
  initialize: ({ protocolVersion }) => ({
    protocolVersion: versions.includes(protocolVersion) ? protocolVersion : '2025-11-25',
    capabilities: { tools: {} },
    serverInfo: { name, version },
  }),
  ping: () => ({}),
  'tools/list': () => ({ tools }),
  'tools/call': (params) => {
    try { return callTool(params); } catch (error) { return { ...message(error.message), isError: true }; }
  },
};

// shortcut: stdio로 도구 두 개만 지원한다. 서버 기능을 넓히면 MCP SDK로 옮긴다.
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let request;
  try { request = JSON.parse(line); } catch { return; }
  if (request?.jsonrpc !== '2.0' || !Object.hasOwn(request, 'id')) return;
  const { id, method, params = {} } = request;
  const reply = (body) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...body }) + '\n');
  if (!Object.hasOwn(handlers, method)) return reply({ error: { code: -32601, message: 'Method not found' } });
  try { reply({ result: handlers[method](params) }); } catch {
    reply({ error: { code: -32602, message: 'Invalid DCP request' } });
  }
});
