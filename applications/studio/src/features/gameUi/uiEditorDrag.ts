/**
 * Whether an HTML drag (a palette item, a template, a model, a material) is passing over the window. While one is,
 * UI mode's elements stop taking the pointer, so the drop lands on the viewport underneath and its own handlers
 * place it: the UI overlay is a sibling of the viewport's element, not inside it, and handles no drops itself.
 *
 * Ended by the drop or the drag's end, and by the first pointer move after it, since the browser sends none while a
 * drag lasts: a file dragged in from outside and taken away again ends with no event on this page at all. `dragleave`
 * is not used: Chromium often gives it no related target even between two elements of the page.
 */
export function nextDragOver(current: boolean, type: string): boolean {
  if (type === 'dragstart' || type === 'dragenter' || type === 'dragover') return true
  if (type === 'drop' || type === 'dragend' || type === 'pointermove') return false
  return current
}

/** The window events {@link nextDragOver} reads. */
export const DRAG_OVER_EVENTS = ['dragstart', 'dragenter', 'drop', 'dragend', 'pointermove'] as const

/** The rule that lets a drag reach the viewport through every element of the UI editor layer while it lasts. */
export const DRAG_PASS_THROUGH_CSS = '[data-ui-editor-layer] *{pointer-events:none !important}'
