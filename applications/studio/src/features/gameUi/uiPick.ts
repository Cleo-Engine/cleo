// What a right-click on game UI lists (UIPickList): every element under the point, topmost first, each once. Read from
// the page's own hit list (`document.elementsFromPoint`), which already leaves out what a click would pass through: an
// element locked against picking, a Canvas root. Pure over the elements, for the test.

/** Every UI element carries its node's id. */
export const UI_ELEMENT_SELECTOR = '[data-ui-id]'

interface ElementLike { closest(selector: string): { getAttribute(name: string): string | null } | null }

/** The node ids of the UI elements among `hits` (topmost first, as the page lists them), each once. */
export function elementsUnderPoint(hits: readonly ElementLike[]): string[] {
  const out: string[] = []
  for (const el of hits) {
    const id = el.closest(UI_ELEMENT_SELECTOR)?.getAttribute('data-ui-id')
    if (id && !out.includes(id)) out.push(id)
  }
  return out
}
