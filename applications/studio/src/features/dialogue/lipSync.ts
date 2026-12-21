import { AudioManager, mouthFromCues, voiceKey } from 'cleo'
import type { DialogueLine, LineMouth } from 'cleo'

// Lip sync in Studio: a dialogue line's voice turned into the mouth shapes it says, timed, and kept on the line
// (DialogueLine.mouth), which the speaker's face says it with in the application (engine
// animation/face/mouthShapes.ts). Baked here, once per line, from the voice and the line's words; what speaks it needs
// nothing but the shapes.

/** Where a line's mouth stands: no voice to bake from, not baked, baked, or baked from another voice or other words. */
export type MouthState = 'silent' | 'none' | 'baked' | 'stale'

export function mouthStateOf(line: Pick<DialogueLine, 'sampleId' | 'slice' | 'text' | 'mouth'>): MouthState {
  if (!line.sampleId) return 'silent'
  const m = line.mouth
  if (!m) return 'none'
  const voiceFits = !m.voice || m.voice === voiceKey(line.sampleId, line.slice)
  const wordsFit = m.words === undefined || m.words === line.text.trim()
  return voiceFits && wordsFit ? 'baked' : 'stale'
}

/** The lines a "Bake all" bakes: those with a voice whose mouth is missing or stale. */
export function linesToBake<L extends Pick<DialogueLine, 'id' | 'sampleId' | 'slice' | 'text' | 'mouth'>>(lines: readonly L[]): L[] {
  return lines.filter(l => { const s = mouthStateOf(l); return s === 'none' || s === 'stale' })
}

/** Mono samples at 16 kHz or more from decoded audio, cut to [start, end) seconds: what the lip sync reads. */
export function speechSamples(buffer: Pick<AudioBuffer, 'numberOfChannels' | 'sampleRate' | 'length' | 'getChannelData'>, cut?: { start: number; end: number }): { samples: Float32Array; sampleRate: number } {
  const rate = buffer.sampleRate
  const from = cut ? Math.max(0, Math.floor(cut.start * rate)) : 0
  const to = cut ? Math.min(buffer.length, Math.ceil(cut.end * rate)) : buffer.length
  const n = Math.max(0, to - from)
  const out = new Float32Array(n)
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c)
    for (let i = 0; i < n; i++) out[i] += data[from + i] / buffer.numberOfChannels
  }
  // Below 16 kHz the recognizer cannot read it: doubled until it is there (a phone recording, an old sample).
  let samples = out, sampleRate = rate
  while (sampleRate < 16000 && samples.length) {
    const up = new Float32Array(samples.length * 2)
    for (let i = 0; i < samples.length; i++) {
      up[i * 2] = samples[i]
      up[i * 2 + 1] = i + 1 < samples.length ? (samples[i] + samples[i + 1]) / 2 : samples[i]
    }
    samples = up
    sampleRate *= 2
  }
  return { samples, sampleRate }
}

let decodeCtx: OfflineAudioContext | null = null

/** A sample's audio decoded, or null when it has none or the browser cannot decode its format. */
async function decodeSample(sampleId: string): Promise<AudioBuffer | null> {
  const source = AudioManager.Instance.getSource(sampleId)
  if (!source) return null
  decodeCtx ??= new OfflineAudioContext(1, 1, 44100)
  // A copy: decodeAudioData detaches what it is given, and these bytes are the sample's own (saved and published).
  try { return await decodeCtx.decodeAudioData(source.bytes.slice().buffer as ArrayBuffer) } catch { return null }
}

/**
 * The mouth a line's voice says: its sample (the slice of it, when it names one) decoded and read with the line's
 * words. Throws with a reason when the voice cannot be read.
 */
export async function bakeLineMouth(line: Pick<DialogueLine, 'sampleId' | 'slice' | 'text'>, slices: readonly { name: string; start: number; end: number }[]): Promise<LineMouth> {
  if (!line.sampleId) throw new Error('the line has no voice')
  const buffer = await decodeSample(line.sampleId)
  if (!buffer) throw new Error('its voice cannot be decoded')
  const cut = line.slice ? slices.find(s => s.name === line.slice) : undefined
  if (line.slice && !cut) throw new Error(`its voice has no slice "${line.slice}"`)
  const { samples, sampleRate } = speechSamples(buffer, cut)
  if (!samples.length) throw new Error('its voice is empty')
  const { analyzeSpeech } = await import('./lipSyncEngine')
  const cues = await analyzeSpeech(samples, sampleRate, line.text)
  return mouthFromCues(cues, { voice: voiceKey(line.sampleId, line.slice), words: line.text.trim() })
}
