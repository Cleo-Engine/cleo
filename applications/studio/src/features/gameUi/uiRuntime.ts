import { featureFactory } from 'cleo'
import { sourceLabel } from 'cleo'
import type { BindingSource, RichRun, UIColor, UITheme } from 'cleo'

/**
 * What the UI layer reads of the Game UI feature as it draws: the theme, the string tables' version, the player's text
 * size, the locale's direction, rich text. Asked of the feature (its `uiRuntime` factory), never imported: the published
 * player's UI layer sees only the runtime engine, which leaves the feature's own names out.
 */
export interface UIRuntime {
  theme(): UITheme
  themeVersion(): number
  themeToken(name: string): UIColor | number | undefined
  stringsVersion(): number
  textScale(): number
  isRTL(): boolean
  parseRichText(source: string): RichRun[]
  /** How a key or a button reads in the player's language (the strings' `input.key.Space`), else its own name. */
  inputLabel(source: BindingSource): string
}

/** Without the feature there is no UI to draw; these keep a stray call harmless. */
const ABSENT: UIRuntime = {
  theme: () => ({}),
  themeVersion: () => 0,
  themeToken: () => undefined,
  stringsVersion: () => 0,
  textScale: () => 1,
  isRTL: () => false,
  parseRichText: source => [{ text: source }],
  inputLabel: sourceLabel,
}

let found: UIRuntime | null = null

/** The feature's runtime, found once it is installed. */
export function uiRuntime(): UIRuntime {
  if (found) return found
  const factory = featureFactory<() => UIRuntime>('uiRuntime')
  if (!factory) return ABSENT
  found = factory()
  return found
}
