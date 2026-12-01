import { useEffect, useState, useSyncExternalStore } from 'react'
import { foliageRuleKey, type TerrainFoliageRule } from 'cleo'

// "Edit in the landscape material editor" from the Landscape-mode plant popup: the material's tab opens, and the
// plant's card is scrolled to and outlined for a moment. The ask outlives the tab's opening (its panel mounts a render
// or more later), so it waits here until a list holding that plant takes it.

let wanted: string | null = null
const listeners = new Set<() => void>()
const emit = () => { for (const l of [...listeners]) l() }

/** Ask the next plant list that holds `ruleKey` (foliageRuleKey) to show that plant. */
export function requestFoliageRuleFocus(ruleKey: string): void {
  wanted = ruleKey
  emit()
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
const read = () => wanted

/** OUTLINE_MS after a list took the ask, the outline goes. */
const OUTLINE_MS = 2400

/**
 * For a list of plant cards (each `data-foliage-rule={foliageRuleKey}`): the key of the plant to outline now, or
 * null. Takes the ask when this list holds the plant, and scrolls its card into view.
 */
export function useFoliageRuleFocus(rules: readonly TerrainFoliageRule[]): string | null {
  const ask = useSyncExternalStore(subscribe, read, read)
  const [outlined, setOutlined] = useState<string | null>(null)
  useEffect(() => {
    if (!ask || !rules.some(r => foliageRuleKey(r) === ask)) return
    wanted = null
    setOutlined(ask)
  }, [ask, rules])
  useEffect(() => {
    if (!outlined) return
    const show = (behavior: ScrollBehavior) =>
      document.querySelector(`[data-foliage-rule="${CSS.escape(outlined)}"]`)?.scrollIntoView({ block: 'center', behavior })
    // After the card has rendered, and again while a tab that just opened settles (its panel mounts, the cards'
    // pictures arrive and push the list down).
    const raf = requestAnimationFrame(() => show('smooth'))
    const settle = [300, 800].map(ms => setTimeout(() => show('auto'), ms))
    const t = setTimeout(() => setOutlined(null), OUTLINE_MS)
    return () => { cancelAnimationFrame(raf); settle.forEach(clearTimeout); clearTimeout(t) }
  }, [outlined])
  return outlined
}
