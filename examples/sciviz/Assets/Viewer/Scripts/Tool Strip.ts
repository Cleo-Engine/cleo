import { UIButtonNode, UIRootNode, UITextNode } from 'cleo'
import { attribute, child, eventListener, onEvent } from 'cleo/decorators'
import { ViewerEvents } from '@/Prefabs/Common Controls/Core/Scripts/Viewer Events'
import { CHOICE_TINT, CHOSEN_TINT, setText } from '@/Viewer/Scripts/Panel Kit'

/** The pointer tools, by the `viewer:Tool` name each answers to ('' is the probe: the tool a scene starts with). */
export const TOOL = { probe: '', measure: 'measure', label: 'label' } as const

/**
 * The tools along the top of the view: Probe (point at the data to read it), Measure (click two points) and Label
 * (click to pin a note). One is on at a time; it says what it does under the buttons. The tools themselves listen
 * for `viewer:Tool`, so a key or a script of your own can switch them too (`ViewerEvents.tool('label')`).
 */
export default class ToolStripNode extends UIRootNode {
  @attribute('Words') probeHint = 'Point at the data to read what is there'
  @attribute('Words') measureHint = 'Click two points to measure between them. Esc clears'
  @attribute('Words') labelHint = 'Click the data to pin a label there'

  @child('Probe', UIButtonNode) private probeButton: UIButtonNode | null = null
  @child('Measure', UIButtonNode) private measureButton: UIButtonNode | null = null
  @child('Label', UIButtonNode) private labelButton: UIButtonNode | null = null
  @child('Tool Hint', UITextNode) private hint: UITextNode | null = null

  private _stripTool = ''

  onStart() { this.showTool() }

  /** The tool on now: '' (the probe), 'measure' or 'label'. */
  get tool(): string { return this._stripTool }

  @onEvent('viewer:Tool') private _stripOnTool(name: string) {
    this._stripTool = name || ''
    this.showTool()
  }

  @eventListener('ui:Pressed', { where: { name: 'Probe' } }) private _stripProbe() { ViewerEvents.tool(TOOL.probe) }
  @eventListener('ui:Pressed', { where: { name: 'Measure' } }) private _stripMeasure() {
    ViewerEvents.tool(this._stripTool === TOOL.measure ? TOOL.probe : TOOL.measure)
  }
  @eventListener('ui:Pressed', { where: { name: 'Label' } }) private _stripLabel() {
    ViewerEvents.tool(this._stripTool === TOOL.label ? TOOL.probe : TOOL.label)
  }

  private showTool(): void {
    const tool = this._stripTool
    const mark = (button: UIButtonNode | null, on: boolean) => { if (button) button.tint = on ? CHOSEN_TINT : CHOICE_TINT }
    mark(this.probeButton, tool === TOOL.probe || tool === 'probe')
    mark(this.measureButton, tool === TOOL.measure)
    mark(this.labelButton, tool === TOOL.label)
    setText(this.hint, tool === TOOL.measure ? this.measureHint : tool === TOOL.label ? this.labelHint : this.probeHint)
  }
}
