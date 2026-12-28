// Claude Code 전용 제어판과 슬래시 명령. 모드를 읽고 바꾸는 일은 모두 scripts/dcp.cjs가 한다.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Scope, Status, View } from '../../types'

const PANE = 'dcp'
const EMPTY: View = { status: null, error: '' }
const view = atom({ plugin: 'dcp', key: 'view' } as const, EMPTY, { shape: 'view-1' })
const scope = atom({ plugin: 'dcp', key: 'scope' } as const, 'user')
const isBandShown = atom({ plugin: 'dcp', key: 'isBandShown' } as const, true)

const PRESET_HINTS: Record<string, string> = {
  dev: '문제가 생기면 묻지 않고 이슈로 기록한다. 학습 질문은 하지 않는다.',
  stu: '모르는 개념을 확인하면서 문제를 해결한다. 이슈는 물어보고 기록한다.',
  off: 'DCP가 아무것도 하지 않는다.',
}

const HINTS: Record<string, string> = {
  issues: '반복된 실패와 해결 과정을 문서로 남긴다',
  troubleshooting: '실패하면 과거 해결법을 찾아 AI에게 알려 준다',
  learning: '구현에 쓰인 CS 개념을 학습 목록에 쌓는다',
}

const SCOPES: { scope: Scope; label: string }[] = [
  { scope: 'user', label: '이 프로젝트' },
  { scope: 'global', label: '모든 프로젝트' },
  { scope: 'shared', label: '저장소 공유' },
]

// 오류도 값으로 돌려줘 화면과 명령이 이유를 보여 줄 수 있게 한다.
async function dcp($: EngineInterface, args: string[]): Promise<{ isOk: boolean; text: string }> {
  try {
    const { exitCode, stdout, stderr } = await $.process.run(['node', `${$.plugin.root}/scripts/dcp.cjs`, ...args], { timeoutMs: 10000 })
    return exitCode === 0 ? { isOk: true, text: stdout.trim() } : { isOk: false, text: stderr.trim() }
  } catch (error) {
    return { isOk: false, text: `DCP 도구를 실행하지 못했습니다: ${String(error)}` }
  }
}

async function refresh($: EngineInterface) {
  const { isOk, text } = await dcp($, ['status'])
  await update($, view, () => (isOk ? { status: JSON.parse(text) as Status, error: '' } : { status: null, error: text }))
}

async function setMode($: EngineInterface, args: string[]) {
  const result = await dcp($, ['mode', ...args])
  await refresh($)
  return result
}

async function toggleBand($: EngineInterface) {
  const isShown = !(await read($, isBandShown))
  await update($, isBandShown, () => isShown)
  await $.store.set('isBandShown', isShown)
  return isShown
}

const words = (args: string) => args.trim().split(/\s+/).filter(Boolean)
const presetLabel = (status: Status) => status.presets.find(one => one.key === status.preset)?.label ?? '직접 설정'
const answer = ({ isOk, text }: { isOk: boolean; text: string }) =>
  isOk && text !== '' ? { text, context: [`DCP 모드가 바뀌었다. 앞서 전달된 모드 대신 이 값을 따른다.\n${text}`] } : { text }

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    try {
      await $.command.register({ name: 'dcp', description: 'DCP 모드 전환: dev 이슈 기록, stu 모르는 것 확인. 값이 없으면 제어판', argumentHint: '[dev|stu|off]', immediate: true })
      const saved = await $.store.get('isBandShown')
      await update($, isBandShown, () => saved !== false)
      await refresh($)
    } catch {
      // 제어판이 고장 나도 세션과 기록 훅은 그대로 돌아가야 한다.
    }
    return next(e)
  })

  on('command.run', { command: 'dcp' }, async ($, e) => {
    const args = words(e.args)
    if (args[0] === 'band') return { text: (await toggleBand($)) ? '입력창 위 DCP 표시를 켰습니다.' : '입력창 위 DCP 표시를 껐습니다.' }
    if (args.length > 0) return answer(await setMode($, args))
    await refresh($)
    const { isPlaced } = await $.ui.open({ id: PANE, title: 'DCP' })
    // 화면을 그릴 곳이 없으면 글로 보여 준다.
    return { text: isPlaced ? 'DCP 제어판을 열었습니다.' : (await dcp($, ['mode'])).text }
  })

  on('turn.complete', async ($, e, next) => {
    await refresh($).catch(() => undefined)
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const { status, error } = await read($, view)
    if (e.props.hasSurvey || !(await read($, isBandShown)) || (status === null && error === '')) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="row" alignItems="center" gap={2}>
        <Text bold>DCP</Text>
        {status === null && <Text color="error">설정 오류</Text>}
        {status !== null && <Text dimColor={status.preset === 'off'}>{presetLabel(status)} 모드</Text>}
        {status !== null && status.issues.open > 0 && <Text color="warning">미해결 {status.issues.open}</Text>}
        <Box flexGrow={1} />
        <Button key="open" plain label="제어판" onPress={() => $.ui.open({ id: PANE, title: 'DCP' })} />
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const { status, error } = await read($, view)
    if (status === null) {
      return (
        <Box flexDirection="column" gap={1}>
          <Text color="error">{error || '상태를 읽는 중입니다.'}</Text>
          <Button key="retry" label="다시 읽기" onPress={() => refresh($)} />
        </Box>
      )
    }
    const picked: Scope = status.project === null ? 'global' : await read($, scope)
    const shown = await read($, isBandShown)
    const press = async (...values: string[]) => {
      const { isOk, text } = await setMode($, [...values, ...(picked === 'user' ? [] : [`--${picked}`])])
      // 저장은 됐지만 더 앞선 설정에 가려진 경우도 알린다.
      if (!isOk || text.includes('주의:')) $.ui.toast(text)
    }

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="column">
          <Text bold>{status.project ?? '프로젝트 밖'}</Text>
          <Box flexDirection="row" alignItems="center" gap={1} flexWrap="wrap">
            <Text dimColor>바꿀 범위</Text>
            {SCOPES.filter(one => status.project !== null || one.scope === 'global').map(one => (
              <Button
                key={`scope-${one.scope}`}
                label={one.label}
                variant={one.scope === picked ? 'primary' : 'secondary'}
                onPress={() => update($, scope, () => one.scope)}
              />
            ))}
          </Box>
        </Box>

        <Box flexDirection="column">
          <Text bold>모드: {presetLabel(status)}</Text>
          <Box flexDirection="row" alignItems="center" gap={1} flexWrap="wrap">
            {status.presets.map(one => (
              <Button
                key={`preset-${one.key}`}
                label={one.label}
                variant={one.key === status.preset ? 'primary' : 'secondary'}
                onPress={() => press(one.key)}
              />
            ))}
          </Box>
          <Text dimColor>{PRESET_HINTS[status.preset ?? ''] ?? '아래에서 기능별로 고른 상태다.'}</Text>
        </Box>

        <Text dimColor>기능별 조정</Text>
        {status.features.map(feature => (
          <Box key={feature.key} flexDirection="column">
            <Text bold>{feature.label}</Text>
            <Text dimColor>{HINTS[feature.key] ?? ''}</Text>
            <Box flexDirection="row" alignItems="center" gap={1} flexWrap="wrap">
              {feature.modes.map(one => (
                <Button
                  key={`${feature.key}-${one.mode}`}
                  label={one.label}
                  variant={one.mode === feature.mode ? 'primary' : 'secondary'}
                  onPress={() => press(feature.key, one.mode)}
                />
              ))}
              <Text dimColor>{feature.source}</Text>
            </Box>
          </Box>
        ))}

        <Box flexDirection="column">
          <Text bold>이슈 {status.issues.total}건 · 미해결 {status.issues.open}건</Text>
          {status.issues.dir !== null && <Text dimColor>{status.issues.dir}/</Text>}
          {status.issues.recent.map(issue => (
            <Text dimColor={issue.status === '해결'} wrap="truncate-end">
              {issue.date} {issue.id} [{issue.status}] {issue.title}
            </Text>
          ))}
        </Box>

        <Box flexDirection="row" alignItems="center" gap={1} flexWrap="wrap">
          <Text bold>나중에 배울 개념 {status.learning.pending}개</Text>
          {status.learning.pending > 0 && (
            <Button
              key="explain"
              label="설명 듣기"
              onPress={() => $.command.run({ command: 'dcp:understanding', args: '학습 목록에서 최근에 쌓인 개념부터 설명해줘' })}
            />
          )}
        </Box>

        <Button key="band" plain dimColor label={shown ? '입력창 위 표시 숨기기' : '입력창 위 표시 보이기'} onPress={() => toggleBand($)} />
      </Box>
    )
  })
}
