export type Feature = {
  key: string
  label: string
  mode: string
  source: string
  modes: { mode: string; label: string }[]
}

// `node scripts/dcp.cjs status`의 출력
export type Status = {
  project: string | null
  preset: string | null
  presets: { key: string; label: string }[]
  features: Feature[]
  issues: { dir: string | null; total: number; open: number; recent: { id: string; title: string; status: string; date: string }[] }
  learning: { pending: number }
}

export type View = { status: Status | null; error: string }
export type Scope = 'user' | 'global' | 'shared'

declare module 'claude-code' {
  interface PluginState {
    dcp: { view: Shaped<View>; scope: Scope; isBandShown: boolean }
  }
}
