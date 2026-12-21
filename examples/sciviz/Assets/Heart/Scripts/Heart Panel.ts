import { UIRootNode, UISliderNode, UITextNode, UIToggleNode, VOLUME_TRANSFER_PRESETS, VolumeScanNode, type Node, type NodeName } from 'cleo'
import { attribute, child, eventListener } from 'cleo/decorators'
import { formatNumber, fractionOf, markChoice, setSlider, setText, setToggle, valueAt } from '@/Viewer/Scripts/Panel Kit'

/** The colour maps the panel offers, by button name: the engine's transfer presets. */
const COLOUR_MAPS: Record<string, string> = { 'MRI': 'mri', 'Greyscale': 'grey', 'Hot Iron': 'hotIron', 'Spectrum': 'spectrum' }
/** The label colours the panel offers, by button name (linear RGB). */
const LABEL_COLOURS: Record<string, [number, number, number]> = {
  'Red': [0.8, 0.04, 0.03], 'Gold': [1, 0.55, 0.02], 'Cyan': [0.02, 0.55, 0.9], 'Green': [0.08, 0.65, 0.15],
}
const MODES: Record<string, 'tissue' | 'brightest' | 'surface'> = { 'Tissue': 'tissue', 'Brightest': 'brightest', 'Surface': 'surface' }
const DENSITY = [0.25, 4]

/**
 * The heart scene's panel: which case shows (step through the twenty, or play through them), how the scan is drawn
 * (see-through tissue, the brightest value along each view, or its surface; a colour map; the window of values that
 * spans dark to bright), three slice planes, a clip that cuts the scan away from the front, and its labels.
 *
 * Every control writes a property of the Volume Scan node, so a script of your own can do what the panel does:
 * `heart.mode = 'surface'`, `heart.axialShown = true`.
 */
export default class HeartPanelNode extends UIRootNode {
  /** The Volume Scan node the panel drives. */
  @attribute('Panel') scanNode: NodeName = 'Heart'
  /** The cases' names, in the order of the node's sequence (its Scans). */
  @attribute('Panel') caseNames: string[] = []
  /** Cases a second while playing through them. */
  @attribute('Panel', { min: 0.5, max: 10, step: 0.5 }) casesPerSecond = 2

  @child('Case Name', UITextNode) private caseName: UITextNode | null = null
  @child('Case Count', UITextNode) private caseCount: UITextNode | null = null
  @child('Play Cases', UIToggleNode) private playToggle: UIToggleNode | null = null
  @child('Window Text', UITextNode) private windowText: UITextNode | null = null
  @child('Auto Window', UIToggleNode) private autoWindow: UIToggleNode | null = null

  private _heart: VolumeScanNode | null = null
  private _heartHeaderOf = ''
  private _heartSince = 1
  /** The colour map and label colour last picked (the buttons lit). */
  private _heartMap = 'MRI'
  private _heartLabelColour = 'Red'

  onStart() {
    this._heart = this.scene?.findNode(this.scanNode) as VolumeScanNode ?? null
    if (this._heart && !(this._heart instanceof VolumeScanNode)) this._heart = null
    if (this._heart) this._heart.scansPerSecond = this.casesPerSecond
    this.refresh()
  }

  /** The scan the panel drives. */
  get heart(): VolumeScanNode | null { return this._heart }

  /** The cases, as the node's sequence lists them. */
  get cases(): readonly string[] {
    const h = this._heart
    if (!h) return []
    return h.volumeSequence.length ? h.volumeSequence : h.volumeId ? [h.volumeId] : []
  }

  /** Which case shows (0-based). */
  get caseIndex(): number {
    const h = this._heart
    if (!h) return -1
    return h.animate ? h.scanIndex : Math.max(0, this.cases.indexOf(h.volumeId))
  }

  /** Show case `index` (wrapping round), stopping a play-through. */
  showCase(index: number): void {
    const h = this._heart, cases = this.cases
    if (!h || !cases.length) return
    h.animate = false
    h.volumeId = cases[((index % cases.length) + cases.length) % cases.length]
    this.refresh()
  }

  onUpdate(delta: number) {
    this._heartSince += delta
    // The scan's header changes when another case is read: the controls that follow it, again.
    const header = this._heart?.header
    const key = header ? `${this._heart!.stream.assetId}` : ''
    if (key !== this._heartHeaderOf || this._heartSince >= 0.5) { this._heartHeaderOf = key; this._heartSince = 0; this.refresh() }
  }

  // --- Controls ----------------------------------------------------------------------------------------------

  @eventListener('ui:Pressed') private _heartPressed(button: Node) {
    const h = this._heart
    if (!h) return
    const row = button.parent?.name ?? ''
    if (button.name === 'Previous Case') this.showCase(this.caseIndex - 1)
    else if (button.name === 'Next Case') this.showCase(this.caseIndex + 1)
    else if (row === 'Mode' && MODES[button.name]) h.mode = MODES[button.name]
    else if (row === 'Colour Map' && COLOUR_MAPS[button.name]) {
      const preset = VOLUME_TRANSFER_PRESETS.find(p => p.id === COLOUR_MAPS[button.name])
      if (preset) h.transfer = JSON.parse(JSON.stringify(preset.gradient))
      this._heartMap = button.name
    } else if (row === 'Label Colour' && LABEL_COLOURS[button.name]) {
      for (const label of h.labelViews()) h.labelLooks = { ...h.labelLooks, [String(label.value)]: { ...h.labelLooks[String(label.value)], colour: LABEL_COLOURS[button.name] } }
      this._heartLabelColour = button.name
    } else return
    this.refresh()
  }

  @eventListener('ui:ValueChanged') private _heartChanged(widget: Node, value: number | boolean) {
    const h = this._heart
    if (!h) return
    const range = this.valueRange()
    switch (widget.name) {
      case 'Play Cases': h.animate = !!value && this.cases.length > 1; h.scansPerSecond = this.casesPerSecond; break
      case 'Auto Window': h.windowFromAsset = !!value; break
      case 'Window Centre': { const w = h.resolvedWindow(); h.windowFromAsset = false; h.windowWidth = w.width; h.windowCentre = valueAt(Number(value), range[0], range[1]); break }
      case 'Window Width': { const w = h.resolvedWindow(); h.windowFromAsset = false; h.windowCentre = w.centre; h.windowWidth = Math.max(1, valueAt(Number(value), 0, range[1] - range[0])); break }
      case 'Density': h.density = DENSITY[0] * Math.pow(DENSITY[1] / DENSITY[0], Number(value)); break
      case 'Surface Level': h.isoFromAsset = false; h.isoValue = valueAt(Number(value), range[0], range[1]); break
      case 'Show Scan': h.volumeShown = !!value; break
      case 'Axial': h.axialShown = !!value; break
      case 'Coronal': h.coronalShown = !!value; break
      case 'Sagittal': h.sagittalShown = !!value; break
      case 'Axial At': h.axial = Number(value); break
      case 'Coronal At': h.coronal = Number(value); break
      case 'Sagittal At': h.sagittal = Number(value); break
      case 'Clip': h.cropEnabled = !!value; this.applyClip(this.find('Clip Depth', UISliderNode)?.value ?? 0.5); break
      case 'Clip Depth': h.cropEnabled = true; this.applyClip(Number(value)); break
      case 'Show Labels': h.labelsShown = !!value; break
      case 'Only Labelled': h.unlabelledShown = !value; break
      case 'Label Opacity': h.labelOpacity = Number(value); break
      default: return
    }
    this.refresh()
  }

  /** Cut the scan away from the front (the patient's face, +Z): `depth` 0 keeps it whole, 1 cuts it all. */
  private applyClip(depth: number): void {
    const h = this._heart, box = h?.localBounds()
    if (!h || !box) return
    h.cropMin = [box.min[0], box.min[1], box.min[2]]
    h.cropMax = [box.max[0], box.max[1], valueAt(1 - depth, box.min[2], box.max[2])]
  }

  /** The values the scan holds. */
  private valueRange(): [number, number] {
    const header = this._heart?.header
    return header ? [header.valueMin, header.valueMax] : [0, 1]
  }

  // --- Showing -----------------------------------------------------------------------------------------------

  private refresh(): void {
    const h = this._heart
    if (!h) return
    const cases = this.cases, index = this.caseIndex
    setText(this.caseName, this.caseNames[index] ?? h.name)
    setText(this.caseCount, cases.length ? `${index + 1} of ${cases.length}` : '')
    setToggle(this.playToggle, h.animate)
    markChoice(this.find('Mode') ?? null, Object.keys(MODES).find(k => MODES[k] === h.mode) ?? '')
    markChoice(this.find('Colour Map') ?? null, this._heartMap)
    markChoice(this.find('Label Colour') ?? null, this._heartLabelColour)

    const range = this.valueRange(), w = h.resolvedWindow()
    setToggle(this.autoWindow, h.windowFromAsset)
    setSlider(this.find('Window Centre', UISliderNode) ?? null, fractionOf(w.centre, range[0], range[1]))
    setSlider(this.find('Window Width', UISliderNode) ?? null, fractionOf(w.width, 0, range[1] - range[0]))
    setText(this.windowText, `${formatNumber(w.centre - w.width / 2)} to ${formatNumber(w.centre + w.width / 2)}`)
    setSlider(this.find('Density', UISliderNode) ?? null, Math.log(h.density / DENSITY[0]) / Math.log(DENSITY[1] / DENSITY[0]))
    setSlider(this.find('Surface Level', UISliderNode) ?? null, fractionOf(h.resolvedIso(), range[0], range[1]))

    setToggle(this.find('Show Scan', UIToggleNode) ?? null, h.volumeShown)
    setToggle(this.find('Axial', UIToggleNode) ?? null, h.axialShown)
    setToggle(this.find('Coronal', UIToggleNode) ?? null, h.coronalShown)
    setToggle(this.find('Sagittal', UIToggleNode) ?? null, h.sagittalShown)
    setSlider(this.find('Axial At', UISliderNode) ?? null, h.axial)
    setSlider(this.find('Coronal At', UISliderNode) ?? null, h.coronal)
    setSlider(this.find('Sagittal At', UISliderNode) ?? null, h.sagittal)
    setToggle(this.find('Clip', UIToggleNode) ?? null, h.cropEnabled)

    setToggle(this.find('Show Labels', UIToggleNode) ?? null, h.labelsShown)
    setToggle(this.find('Only Labelled', UIToggleNode) ?? null, !h.unlabelledShown)
    setSlider(this.find('Label Opacity', UISliderNode) ?? null, h.labelOpacity)
  }
}
