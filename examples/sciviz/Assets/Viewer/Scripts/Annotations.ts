import { Events, Input, UIListNode, UIPanelNode, UIRootNode, UITextInputNode, UITextNode, type ActionName, type Node, type TemplateName } from 'cleo'
import { attribute, child, eventListener, onEvent } from 'cleo/decorators'
import { PointerGesture } from '@/Prefabs/Common Controls/Core/Scripts/Pointer Gesture'
import { ViewerEvents, keepMouseFree } from '@/Prefabs/Common Controls/Core/Scripts/Viewer Events'
import { pickData } from '@/Viewer/Scripts/Data Pick'
import { setText, shown } from '@/Viewer/Scripts/Panel Kit'

/** A label pinned to the data. */
export interface Annotation {
  /** Its number, shown on its pin: 1, 2, 3... in the order they were placed. */
  number: number
  name: string
  /** Where it is pinned, in the world. */
  point: [number, number, number]
  /** The data node it is pinned to. */
  on: string
}

/** Sent when a label is placed, renamed or removed: the label (a copy). */
export const LABEL_ADDED = 'label:Added'
export const LABEL_CHANGED = 'label:Changed'
export const LABEL_REMOVED = 'label:Removed'

/**
 * Labelling: with the Label tool on, a click on the data pins a numbered label there and opens a field to name it
 * (Enter keeps the name). The list in the corner holds every label of the scene: Go flies the view to one, Edit names
 * it again, Remove takes it away. The labels last as long as the scene is open.
 *
 * A pin is a copy of the Label Pin template, a canvas in the world: it stays on the point however the view turns,
 * the same size on the screen, and what stands in front of it hides it.
 */
export default class AnnotationsNode extends UIRootNode {
  /** The template each pin is a copy of. */
  @attribute('Labels') pinTemplate: TemplateName = 'Label Pin'
  /** The name a new label starts with ({n}: its number). */
  @attribute('Labels') newName = 'Label {n}'
  /** A tap pins a label. */
  @attribute('Input') tapAction: ActionName = 'View Select'
  /** Closes the name field. */
  @attribute('Input') cancelAction: ActionName = 'Cancel'

  @child('Label List', UIListNode) private list: UIListNode | null = null
  @child('No Labels', UITextNode) private emptyText: UITextNode | null = null
  @child('Editor', UIPanelNode) private editor: UIPanelNode | null = null
  @child('Editor Title', UITextNode) private editorTitle: UITextNode | null = null
  @child('Name Field', UITextInputNode) private nameField: UITextInputNode | null = null

  private _labelsOn = false
  private _labels: Annotation[] = []
  private _labelPins = new Map<number, Node>()
  private _labelNext = 1
  private _labelEditing: Annotation | null = null
  private _labelPointer: PointerGesture | null = null

  onStart() {
    this._labelPointer = new PointerGesture()
    this.closeEditor()
    this.refreshList()
  }

  /** Every label, in the order they were placed (copies). */
  get labels(): Annotation[] { return this._labels.map(l => ({ ...l, point: [...l.point] as [number, number, number] })) }

  @onEvent('viewer:Tool') private _labelsOnTool(name: string) {
    this._labelsOn = name === 'label'
    if (!this._labelsOn) this.closeEditor()
  }

  onUpdate() {
    const pointer = this._labelPointer!
    pointer.update()
    if (this._labelEditing && Input.started(this.cancelAction) && !this.nameField?.editing) this.closeEditor()
    if (!this._labelsOn) return
    keepMouseFree()
    if ((pointer.clicked === 'left' || Input.started(this.tapAction)) && !Input.mouse.overUI) {
      const hit = pickData()
      if (hit) this.addLabel(hit.point, hit.node.name)
    }
  }

  /** Pin a label at `point` on the data node named `on`, and open its name field. */
  addLabel(point: ArrayLike<number>, on: string, name?: string): Annotation {
    const label: Annotation = {
      number: this._labelNext++,
      name: '',
      point: [point[0], point[1], point[2]],
      on,
    }
    label.name = name ?? this.newName.replace('{n}', String(label.number))
    this._labels.push(label)
    const pin = this.scene?.instantiate(this.pinTemplate, { name: `Label ${label.number}`, position: label.point }) ?? null
    if (pin) this._labelPins.set(label.number, pin)
    this.drawPin(label)
    this.refreshList()
    Events.emit(LABEL_ADDED, { ...label })
    if (name === undefined) this.openEditor(label)
    return label
  }

  /** Name label `number` again. */
  renameLabel(number: number, name: string): void {
    const label = this._labels.find(l => l.number === number)
    if (!label) return
    label.name = name.trim() || this.newName.replace('{n}', String(number))
    this.drawPin(label)
    this.refreshList()
    Events.emit(LABEL_CHANGED, { ...label })
  }

  /** Take label `number` away. */
  removeLabel(number: number): void {
    const at = this._labels.findIndex(l => l.number === number)
    if (at < 0) return
    const [label] = this._labels.splice(at, 1)
    this._labelPins.get(number)?.remove({ immediate: true })
    this._labelPins.delete(number)
    if (this._labelEditing?.number === number) this.closeEditor()
    this.refreshList()
    Events.emit(LABEL_REMOVED, { ...label })
  }

  /** Take every label away. */
  clearLabels(): void {
    for (const label of [...this._labels]) this.removeLabel(label.number)
  }

  // --- The name field ----------------------------------------------------------------------------------------

  private openEditor(label: Annotation): void {
    this._labelEditing = label
    setText(this.editorTitle, `Label ${label.number}`)
    const field = this.nameField
    if (field) {
      field.value = label.name
      field.focus()
      field.activate()
    }
    shown(this.editor, true)
  }

  private closeEditor(): void {
    this._labelEditing = null
    this.nameField?.blur()
    shown(this.editor, false)
  }

  private saveEditor(): void {
    const label = this._labelEditing
    if (label && this.nameField) this.renameLabel(label.number, this.nameField.value)
    this.closeEditor()
  }

  @eventListener('ui:Submitted', { where: { name: 'Name Field' } }) private _labelsSubmitted() { this.saveEditor() }
  @eventListener('ui:Pressed', { where: { name: 'Save' } }) private _labelsSave() { this.saveEditor() }
  @eventListener('ui:Pressed', { where: { name: 'Discard' } }) private _labelsDiscard() {
    if (this._labelEditing) this.removeLabel(this._labelEditing.number)
  }
  @eventListener('ui:Pressed', { where: { name: 'Clear Labels' } }) private _labelsClear() { this.clearLabels() }

  // --- The list ----------------------------------------------------------------------------------------------

  /** The list's buttons: each entry's Go, Edit and Remove. */
  @eventListener('ui:Pressed') private _labelsEntryPressed(button: Node) {
    if (!['Go', 'Edit', 'Remove'].includes(button.name)) return
    const label = this.labelOfEntry(button)
    if (!label) return
    if (button.name === 'Go') ViewerEvents.focus(label.point)
    else if (button.name === 'Edit') this.openEditor(label)
    else this.removeLabel(label.number)
  }

  /** The label whose list entry `node` is in. */
  private labelOfEntry(node: Node): Annotation | null {
    const list = this.list
    if (!list) return null
    for (let n: Node | null = node; n && n.parent; n = n.parent) {
      if (n.parent.id !== list.id) continue
      const index = list.entries.findIndex(e => e.id === n!.id)
      return index >= 0 ? this._labels[index] ?? null : null
    }
    return null
  }

  private refreshList(): void {
    this.list?.setItems(this._labels, (entry, label: Annotation) => {
      setText(entry.find('Number', UITextNode) ?? null, String(label.number))
      setText(entry.find('Name', UITextNode) ?? null, label.name)
    })
    shown(this.emptyText, this._labels.length === 0)
  }

  private drawPin(label: Annotation): void {
    const pin = this._labelPins.get(label.number)
    if (!pin) return
    setText(pin.find('Number', UITextNode) ?? null, String(label.number))
    setText(pin.find('Name', UITextNode) ?? null, label.name)
  }
}
