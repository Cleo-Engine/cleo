import type {
  UIRootNode, UIImageNode, UIButtonNode, UIProgressBarNode, UISliderNode, UIToggleNode, UITextInputNode, UITextNode,
  UIKeyCaptureNode,
  UISpacerNode, UIColor, UINode, UIScrollNode, UIGridNode, UIListNode, UIVideoNode,
} from 'cleo'

/** Each UI node type, by the class it parses to. */
interface UINodeTypes {
  uiRoot: UIRootNode
  uiSpacer: UISpacerNode
  uiScroll: UIScrollNode
  uiList: UIListNode
  uiGrid: UIGridNode
  uiImage: UIImageNode
  uiButton: UIButtonNode
  uiProgressBar: UIProgressBarNode
  uiSlider: UISliderNode
  uiToggle: UIToggleNode
  uiTextInput: UITextInputNode
  uiKeyCapture: UIKeyCaptureNode
  uiText: UITextNode
  uiVideo: UIVideoNode
}

/**
 * The face, size and line height of UI text that sets none of its own. Set on the UI layer's root element,
 * the one element Studio's viewport, Play, Play in window and the published player share, so a label looks the
 * same in all of them; the page around it differs (Studio's is monospace, a player page sets nothing). The movie
 * painter uses it too. System sans-serif: no font to ship.
 */
export const GAME_UI_FONT = {
  family: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
  size: 16,
  lineHeight: 'normal',
} as const

/**
 * Whether `node` is a UI node of `type`, asked by its type rather than with `instanceof`: the published player's
 * `cleo` is the runtime barrel, which leaves the UI classes to the UI feature (src/modules/gameUi), so this layer
 * names them as types only.
 */
export function isUI<K extends keyof UINodeTypes>(node: unknown, type: K): node is UINodeTypes[K] {
  return (node as { nodeType?: unknown } | null | undefined)?.nodeType === type
}

/**
 * Whether the page measures a content-sized element (its text, its label, its image). A Column, Row, Grid or Panel
 * that fits its content is sized by the engine from its children instead (UINode.preferredSize), never measured.
 */
export function measuredByPage(node: UINode): boolean {
  return isUI(node, 'uiText') || isUI(node, 'uiButton') || isUI(node, 'uiToggle') || isUI(node, 'uiTextInput') || isUI(node, 'uiImage')
}

/**
 * Where an element stacks among its siblings: its z order, except a root open as a screen (UI.screens), which draws
 * over every other root, the top screen highest.
 */
export function uiStackIndex(node: UINode): number {
  return isUI(node, 'uiRoot') && node.screenOrder > 0 ? SCREEN_STACK_BASE + node.screenOrder : node.zOrder
}
const SCREEN_STACK_BASE = 100000

/**
 * The colour laid over a button for the pointer: its pressed colour while the pointer holds it down, its hover colour
 * while the pointer is over it or while it holds the focus with the ring showing, else none. A disabled button shows its disabled colour instead, and none of these.
 * Drawn over the button's own colour, so the shipped translucent defaults lighten and darken whatever colour it is.
 */
export function buttonOverlay(node: UIButtonNode, forced?: 'normal' | 'hover' | 'pressed' | 'focused' | 'disabled'): UIColor | null {
  // A look forced while authoring (the inspector's Preview state) stands for the pointer and the focus.
  if (forced) return forced === 'pressed' ? node.pressedTint : forced === 'hover' || forced === 'focused' ? node.hoverTint : null
  if (node.disabled) return null
  if (node.held) return node.pressedTint
  // The focus ring's element is lit as if hovered, so a pad player sees which button Submit presses.
  if (node.hovered || (node.focused && node.focusVisible)) return node.hoverTint
  return null
}
