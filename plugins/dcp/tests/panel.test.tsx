// 실행: claude plugin test plugins/dcp
import { expect, mock, test } from 'claude-code/testing'

const STATUS = {
  project: '시험',
  preset: 'dev',
  presets: [{ key: 'dev', label: '개발' }, { key: 'stu', label: '학습' }, { key: 'off', label: '끄기' }],
  features: [
    { key: 'issues', label: '이슈 기록', mode: 'ask', source: 'DCP 기본값', modes: [{ mode: 'auto', label: '자동' }, { mode: 'ask', label: '물어보기' }, { mode: 'off', label: '끄기' }] },
    { key: 'troubleshooting', label: '트러블슈팅', mode: 'on', source: 'DCP 기본값', modes: [{ mode: 'on', label: '켜기' }, { mode: 'off', label: '끄기' }] },
    { key: 'learning', label: '개념 학습', mode: 'off', source: 'DCP 기본값', modes: [{ mode: 'auto', label: '자동' }, { mode: 'ask', label: '물어보기' }, { mode: 'off', label: '끄기' }] },
  ],
  issues: { dir: '이슈', total: 2, open: 1, recent: [{ id: 'I-0002', title: '못 푼 문제', status: '조사중', date: '2026-12-28' }] },
  learning: { pending: 3 },
}
const PANE = {
  plugin: 'dcp', component: 'Pane', requestId: 'dcp',
  props: { title: 'DCP', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const
const BAND = { plugin: 'dcp', component: 'AbovePrompt', props: { hasSurvey: false, bodyColumns: 100 } } as const
const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const

// 엔진과 dcp.cjs를 대신한다. 실행된 인자를 돌려준다.
function engine(on: any, reply: (args: string[]) => { exitCode: number; stdout: string; stderr: string }) {
  const calls: string[][] = []
  mock.store(on)
  on('command.register', (_: any, e: any) => ({ value: { command: e.name } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('process.run', (_: any, e: any) => {
    const args = e.argv.slice(2)
    calls.push(args)
    return { value: { ...reply(args), isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return calls
}
const fine = (args: string[]) => ({ exitCode: 0, stdout: args[0] === 'status' ? JSON.stringify(STATUS) : '모드: 학습(stu)\n', stderr: '' })
// 시험에서는 출처와 표시 위치를 엔진이 채운다.
const run = ($: any, command: { command: string; args: string }) => $.command.run(command)
const START = { cwd: '/', surface: 'desktop', isInteractive: true } as const

test('제어판 버튼이 고른 범위로 모드를 바꾼다', async ($, on) => {
  const calls = engine(on, fine)
  await $.session.start(START)
  for (const surface of SURFACES) {
    calls.length = 0
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /I-0002/ })).toBeDefined()
    await ui.press({ key: 'scope-user' })
    await ui.press({ key: 'preset-stu' })
    await ui.press({ key: 'issues-auto' })
    await ui.press({ key: 'scope-global' })
    await ui.press({ key: 'troubleshooting-off' })
    expect(calls.filter(args => args[0] === 'mode')).toEqual([['mode', 'stu'], ['mode', 'issues', 'auto'], ['mode', 'troubleshooting', 'off', '--global']])
    await ui.unmount()
  }
})

test('/dcp dev, /dcp stu로 모드를 바꾸고 AI에게도 알린다', async ($, on) => {
  const calls = engine(on, fine)
  await $.session.start(START)
  calls.length = 0
  const { text, context } = await run($, { command: 'dcp', args: 'stu' })
  expect(text).toMatch(/학습/)
  expect(String(context)).toMatch(/학습/)
  await run($, { command: 'dcp', args: 'dev --global' })
  await run($, { command: 'dcp', args: '이슈 끄기' })
  expect(calls.filter(args => args[0] === 'mode')).toEqual([['mode', 'stu'], ['mode', 'dev', '--global'], ['mode', '이슈', '끄기']])
})

test('입력창 위 표시는 숨기고 다시 켤 수 있다', async ($, on) => {
  engine(on, fine)
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  await $.session.start(START)
  for (const surface of SURFACES) {
    let ui = await $.ui.mount({ ...BAND, surface } as any)
    expect(await ui.find({ type: 'Text', text: /개발 모드/ })).toBeDefined()
    await ui.unmount()
    await run($, { command: 'dcp', args: 'band' })
    ui = await $.ui.mount({ ...BAND, surface } as any)
    expect(await ui.find({ type: 'Text', text: /개발 모드/ })).toBeUndefined()
    await ui.unmount()
    await run($, { command: 'dcp', args: 'band' })
  }
})

test('설정이 깨지면 이유와 다시 읽기를 보여 준다', async ($, on) => {
  engine(on, () => ({ exitCode: 1, stdout: '', stderr: '설정 파일이 올바른 JSON이 아닙니다' }))
  await $.session.start(START)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /올바른 JSON/ })).toBeDefined()
  expect(await ui.find({ key: 'retry' })).toBeDefined()
  await ui.unmount()
})
