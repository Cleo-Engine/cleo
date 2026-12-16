import React, { useState } from 'react'
import type { UIColor, UIStateName, UIStyle, UIStyleKey, UIStyleValues, UITheme } from 'cleo'
import { Button, ColorInput, FileButton, Field, Hint, NumberInput, Section, SegmentedControl, Select, TextInput, colorToHex } from '@cleo/app-kit/ui'
import { OptionsPageBody, OPTION_LABEL } from '@cleo/app-kit/ui/OptionsShell'
import { useCleoEngine } from '../EngineContext'
import { DeleteIcon } from '../topbarIcons'
import { Glyph } from '@cleo/app-kit/ui/icons'

const PlusIcon = () => <Glyph><path d='M12 5v14M5 12h14' /></Glyph>
const SwatchIcon = () => <Glyph><circle cx='12' cy='12' r='7' /><path d='M12 5a7 7 0 0 1 0 14z' fill='currentColor' /></Glyph>
const RulerIcon = () => <Glyph><rect x='3' y='8' width='18' height='8' rx='1' /><path d='M7 8v3M11 8v4M15 8v3M19 8v4' /></Glyph>

/** A small square icon button with its tooltip. */
function IconButton({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }) {
  return <Button size='icon' variant='ghost' className='h-7 w-7 p-1' title={title} onClick={onClick}>{children}</Button>
}

// Options ▸ Project ▸ UI theme: the project's styles (each a named look a UI element points at, with its states, a
// transition and sounds), the tokens they read, and the fonts the application loads. Kept in the project's settings and
// in a published application's config; the engine's uiTheme.ts reads it.

type Kind = 'color' | 'number' | 'vec2' | 'vec4' | 'text'

/** Each style value and how it is edited. */
export const STYLE_FIELDS: { key: UIStyleKey; label: string; kind: Kind }[] = [
  { key: 'tint', label: 'Color', kind: 'color' },
  { key: 'gradientColor', label: 'Gradient color', kind: 'color' },
  { key: 'gradientAngle', label: 'Gradient angle', kind: 'number' },
  { key: 'opacity', label: 'Opacity', kind: 'number' },
  { key: 'borderWidth', label: 'Border width', kind: 'number' },
  { key: 'borderColor', label: 'Border color', kind: 'color' },
  { key: 'borderRadius', label: 'Corner radius', kind: 'number' },
  { key: 'cornerRadii', label: 'Corners', kind: 'vec4' },
  { key: 'padding', label: 'Padding', kind: 'vec4' },
  { key: 'shadowColor', label: 'Shadow color', kind: 'color' },
  { key: 'shadowOffset', label: 'Shadow offset', kind: 'vec2' },
  { key: 'shadowBlur', label: 'Shadow blur', kind: 'number' },
  { key: 'shadowSpread', label: 'Shadow spread', kind: 'number' },
  { key: 'fontFamily', label: 'Font family', kind: 'text' },
  { key: 'fontSize', label: 'Font size', kind: 'number' },
  { key: 'fontWeight', label: 'Weight', kind: 'number' },
  { key: 'textColor', label: 'Text color', kind: 'color' },
  { key: 'letterSpacing', label: 'Letter spacing', kind: 'number' },
  { key: 'lineHeight', label: 'Line height', kind: 'number' },
]

/** A fresh value for a field just turned on. */
function startValue(kind: Kind): unknown {
  switch (kind) {
    case 'color': return [1, 1, 1, 1]
    case 'number': return 0
    case 'vec2': return [0, 0]
    case 'vec4': return [0, 0, 0, 0]
    case 'text': return ''
  }
}

const isToken = (v: unknown): v is string => typeof v === 'string' && v.startsWith('$')

/** A colour with alpha: the swatch, and the alpha as a number. */
function ColorField({ value, onChange }: { value: UIColor; onChange: (v: UIColor) => void }) {
  return (
    <div className='flex items-center gap-1'>
      <ColorInput color={colorToHex(value)} onChange={([r, g, b]) => onChange([r, g, b, value[3]])} />
      <NumberInput className='w-16' min={0} max={1} step={0.05} value={value[3]} title='Alpha'
        onChange={a => onChange([value[0], value[1], value[2], Math.min(1, Math.max(0, a))])} />
    </div>
  )
}

function ValueEditor({ kind, value, tokens, onChange }: { kind: Kind; value: unknown; tokens: string[]; onChange: (v: unknown) => void }) {
  const tokenChoice = (kind === 'color' || kind === 'number') && tokens.length > 0
  return (
    <div className='flex items-center gap-1'>
      {tokenChoice && (
        <Select className='w-28' value={isToken(value) ? value : ''} title='A token, or a value of its own'
          onChange={e => onChange(e.target.value || startValue(kind))}>
          <option value=''>Own value</option>
          {tokens.map(t => <option key={t} value={`$${t}`}>${t}</option>)}
        </Select>
      )}
      {!isToken(value) && kind === 'color' && <ColorField value={(value as UIColor) ?? [1, 1, 1, 1]} onChange={onChange} />}
      {!isToken(value) && kind === 'number' && <NumberInput className='w-20' value={Number(value) || 0} onChange={onChange} />}
      {kind === 'text' && <TextInput className='w-40' value={String(value ?? '')} onChange={onChange} />}
      {(kind === 'vec2' || kind === 'vec4') && Array.isArray(value) && (value as number[]).map((v, i) => (
        <NumberInput key={i} className='w-14' value={v} onChange={n => { const next = [...(value as number[])]; next[i] = n; onChange(next) }} />
      ))}
    </div>
  )
}

/** The values one block of a style sets (its base, or a state's), each switched on or off. */
function ValuesEditor({ values, tokens, colorTokens, onChange }: {
  values: UIStyleValues; tokens: string[]; colorTokens: string[]; onChange: (v: UIStyleValues) => void
}) {
  const set = (key: UIStyleKey, v: unknown) => {
    const next = { ...values } as Record<string, unknown>
    if (v === undefined) delete next[key]; else next[key] = v
    onChange(next as UIStyleValues)
  }
  return (
    <div className='flex flex-col gap-1'>
      {STYLE_FIELDS.map(f => {
        const on = f.key in values
        return (
          <div key={f.key} className='flex items-center gap-2'>
            <input type='checkbox' checked={on} title={on ? 'Set by this style: untick to leave it to the element' : 'Set it in this style'}
              onChange={e => set(f.key, e.target.checked ? startValue(f.kind) : undefined)} />
            <span className={`w-28 shrink-0 text-ui-sm ${on ? 'text-fg' : 'text-muted'}`}>{f.label}</span>
            {on && <ValueEditor kind={f.kind} value={(values as Record<string, unknown>)[f.key]}
              tokens={f.kind === 'color' ? colorTokens : tokens} onChange={v => set(f.key, v)} />}
          </div>
        )
      })}
    </div>
  )
}

type Block = 'base' | UIStateName

export default function UIThemeOptions() {
  const { projectSettings, setProjectSettings, soundSamples } = useCleoEngine()
  const theme: UITheme = projectSettings.uiTheme ?? {}
  const styles = theme.styles ?? {}
  const tokens = theme.tokens ?? {}
  const names = Object.keys(styles).sort((a, b) => a.localeCompare(b))
  const [selected, setSelected] = useState<string | null>(names[0] ?? null)
  const [block, setBlock] = useState<Block>('base')
  const current = selected && styles[selected] ? styles[selected] : null
  const numberTokens = Object.entries(tokens).filter(([, v]) => typeof v === 'number').map(([k]) => k)
  const colorTokens = Object.entries(tokens).filter(([, v]) => Array.isArray(v)).map(([k]) => k)

  const write = (next: UITheme) => setProjectSettings(prev => ({ ...prev, uiTheme: next }))
  const writeStyle = (name: string, style: UIStyle) => write({ ...theme, styles: { ...styles, [name]: style } })
  const uniqueName = (base: string, taken: Record<string, unknown>) => {
    if (!(base in taken)) return base
    for (let k = 2; ; k++) if (!(`${base} ${k}` in taken)) return `${base} ${k}`
  }

  return (
    <OptionsPageBody>
      <Section title='Styles'>
        <Hint>A style is a look a UI element points at (its Style row): what it sets, the element takes, unless the element sets it itself.</Hint>
        <div className='flex flex-wrap items-center gap-1 py-1'>
          {names.map(n => (
            <Button key={n} size='sm' variant={n === selected ? 'default' : 'ghost'} active={n === selected} onClick={() => setSelected(n)}>{n}</Button>
          ))}
          <IconButton title='A new style' onClick={() => {
            const name = uniqueName('Style', styles)
            writeStyle(name, {})
            setSelected(name)
          }}><PlusIcon /></IconButton>
        </div>
        {current && selected && (
          <div className='flex flex-col gap-2 rounded-md border border-border-subtle p-2'>
            <Field label='Name' labelClassName={OPTION_LABEL} doc={false}>
              <TextInput value={selected} onChange={name => {
                const clean = name.trim()
                if (!clean || clean === selected || clean in styles) return
                const next: Record<string, UIStyle> = {}
                for (const [k, v] of Object.entries(styles)) next[k === selected ? clean : k] = v.extends === selected ? { ...v, extends: clean } : v
                write({ ...theme, styles: next })
                setSelected(clean)
              }} />
            </Field>
            <Field label='Builds on' labelClassName={OPTION_LABEL} doc={false}>
              <Select value={current.extends ?? ''} onChange={e => writeStyle(selected, { ...current, extends: e.target.value || undefined })}>
                <option value=''>Nothing</option>
                {names.filter(n => n !== selected).map(n => <option key={n} value={n}>{n}</option>)}
              </Select>
            </Field>
            <Field label='Transition' labelClassName={OPTION_LABEL} doc={false}>
              <NumberInput className='w-20' min={0} step={0.05} value={current.transition ?? 0}
                title='Seconds a change of state takes to blend in'
                onChange={s => writeStyle(selected, { ...current, transition: Math.max(0, s) })} />
            </Field>
            {(['hover', 'press'] as const).map(moment => (
              <Field key={moment} label={moment === 'hover' ? 'Hover sound' : 'Press sound'} labelClassName={OPTION_LABEL} doc={false}>
                <Select value={current.sounds?.[moment] ?? ''}
                  onChange={e => writeStyle(selected, { ...current, sounds: { ...current.sounds, [moment]: e.target.value || undefined } })}>
                  <option value=''>None</option>
                  {soundSamples.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </Select>
              </Field>
            ))}
            <SegmentedControl<Block> size='sm' value={block}
              options={[{ value: 'base', label: 'Normal' }, { value: 'hover', label: 'Hover' }, { value: 'pressed', label: 'Pressed' },
                { value: 'focused', label: 'Focused' }, { value: 'disabled', label: 'Disabled' }]}
              onChange={setBlock} />
            <ValuesEditor
              values={block === 'base'
                ? Object.fromEntries(Object.entries(current).filter(([k]) => !['extends', 'states', 'transition', 'sounds'].includes(k))) as UIStyleValues
                : current.states?.[block] ?? {}}
              tokens={numberTokens} colorTokens={colorTokens}
              onChange={values => writeStyle(selected, block === 'base'
                ? { ...values, ...(current.extends ? { extends: current.extends } : {}), ...(current.states ? { states: current.states } : {}),
                    ...(current.transition ? { transition: current.transition } : {}), ...(current.sounds ? { sounds: current.sounds } : {}) }
                : { ...current, states: { ...current.states, [block]: values } })} />
            <div>
              <IconButton title={`Delete the style ${selected}`} onClick={() => {
                const next = { ...styles }
                delete next[selected]
                write({ ...theme, styles: next })
                setSelected(Object.keys(next)[0] ?? null)
              }}><DeleteIcon /></IconButton>
            </div>
          </div>
        )}
      </Section>

      <Section title='Tokens'>
        <Hint>Named colours and sizes a style reads as $name: change a token and every style using it follows.</Hint>
        {Object.entries(tokens).map(([name, value]) => (
          <div key={name} className='flex items-center gap-2 py-0.5'>
            <span className='w-28 shrink-0 truncate text-ui-sm'>${name}</span>
            {Array.isArray(value)
              ? <ColorField value={value as UIColor} onChange={v => write({ ...theme, tokens: { ...tokens, [name]: v } })} />
              : <NumberInput className='w-20' value={value as number} onChange={v => write({ ...theme, tokens: { ...tokens, [name]: v } })} />}
            <IconButton title={`Remove the token ${name}`} onClick={() => {
              const next = { ...tokens }
              delete next[name]
              write({ ...theme, tokens: next })
            }}><DeleteIcon /></IconButton>
          </div>
        ))}
        <div className='flex gap-1 py-1'>
          <IconButton title='A new colour token' onClick={() => write({ ...theme, tokens: { ...tokens, [uniqueName('color', tokens)]: [1, 1, 1, 1] } })}><SwatchIcon /></IconButton>
          <IconButton title='A new size token' onClick={() => write({ ...theme, tokens: { ...tokens, [uniqueName('size', tokens)]: 8 } })}><RulerIcon /></IconButton>
        </div>
      </Section>

      <Section title='Fonts'>
        <Hint>Font files the application loads, by the family a style or a Text names. Kept in the project, published with the application.</Hint>
        {(theme.fonts ?? []).map((f, i) => (
          <div key={i} className='flex items-center gap-2 py-0.5'>
            <TextInput className='w-48' value={f.family} onChange={family => write({ ...theme, fonts: (theme.fonts ?? []).map((g, k) => k === i ? { ...g, family } : g) })} />
            <span className='text-ui-xs text-muted'>{Math.round(f.src.length * 0.75 / 1024)} KB</span>
            <IconButton title={`Remove the font ${f.family}`} onClick={() => write({ ...theme, fonts: (theme.fonts ?? []).filter((_, k) => k !== i) })}><DeleteIcon /></IconButton>
          </div>
        ))}
        <FileButton accept='.ttf,.otf,.woff,.woff2' title='Import a font file' onFiles={async files => {
          const added = await Promise.all(Array.from(files).map(file => new Promise<{ family: string; src: string }>((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve({ family: file.name.replace(/\.[^.]+$/, ''), src: String(reader.result) })
            reader.onerror = () => reject(reader.error)
            reader.readAsDataURL(file)
          })))
          write({ ...theme, fonts: [...(theme.fonts ?? []), ...added] })
        }}>Import font</FileButton>
      </Section>
    </OptionsPageBody>
  )
}
