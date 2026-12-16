import React, { useMemo, useState } from 'react'
import type { UIStringTables } from 'cleo'
import { Button, FileButton, Hint, NameInput, Section, TextInput, Toggle } from '@cleo/app-kit/ui'
import { OptionsPageBody } from '@cleo/app-kit/ui/OptionsShell'
import { Glyph } from '@cleo/app-kit/ui/icons'
import { useCleoEngine } from '../EngineContext'
import { DeleteIcon } from '../topbarIcons'

// Options ▸ Project ▸ Text: the application's string tables (its languages, which run right to left, and every key's
// text in each), kept in the project's settings and in a published application's config; the engine's uiStrings.ts
// reads them. A Text with a Text key shows its key's text in the player's language; UI mode previews any language, or
// the pseudo one.

const PlusIcon = () => <Glyph><path d='M12 5v14M5 12h14' /></Glyph>
const StarIcon = () => <Glyph><path d='M12 4l2.4 5 5.6.6-4.2 3.8 1.2 5.6L12 16.2 7 19l1.2-5.6L4 9.6 9.6 9z' /></Glyph>
const ExportIcon = () => <Glyph><path d='M12 15V4M8 8l4-4 4 4M5 15v4h14v-4' /></Glyph>
const ImportIcon = () => <Glyph><path d='M12 4v11M8 11l4 4 4-4M5 15v4h14v-4' /></Glyph>

/** A small square icon button with its tooltip. */
function IconButton({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }) {
  return <Button size='icon' variant='ghost' className='h-7 w-7 p-1' title={title} onClick={onClick}>{children}</Button>
}

/** The tables as a CSV a translator can fill: a `key` column, then one per language. */
export function stringsToCsv(tables: UIStringTables): string {
  const locales = tables.locales ?? []
  const cell = (s: string) => /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  const rows = [['key', ...locales].map(cell).join(',')]
  for (const [key, row] of Object.entries(tables.entries ?? {}))
    rows.push([key, ...locales.map(l => row[l] ?? '')].map(cell).join(','))
  return rows.join('\n') + '\n'
}

/** A CSV's rows of cells: quoted cells may hold commas, quotes (doubled) and line breaks. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += ch
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows.filter(r => r.some(c => c.trim()))
}

/**
 * A translator's CSV merged into the tables: its languages joined to the table's, each key's cells written over (an
 * empty cell keeps what was there). The first row names the columns: `key`, then a language each.
 */
export function mergeStringsCsv(tables: UIStringTables, csv: string): UIStringTables {
  const [head, ...rows] = parseCsv(csv)
  if (!head || head[0]?.trim().toLowerCase() !== 'key') return tables
  const columns = head.slice(1).map(l => l.trim())
  const locales = [...(tables.locales ?? [])]
  for (const l of columns) if (l && !locales.includes(l)) locales.push(l)
  const entries: Record<string, Record<string, string>> = { ...(tables.entries ?? {}) }
  for (const r of rows) {
    const key = r[0]?.trim()
    if (!key) continue
    const next = { ...(entries[key] ?? {}) }
    columns.forEach((l, i) => { const text = r[i + 1]; if (l && text) next[l] = text })
    entries[key] = next
  }
  return { ...tables, locales, entries }
}

export default function UIStringsOptions() {
  const { projectSettings, setProjectSettings } = useCleoEngine()
  const tables: UIStringTables = projectSettings.strings ?? {}
  const locales = tables.locales ?? []
  const rtl = tables.rtl ?? []
  const entries = tables.entries ?? {}
  const [newLocale, setNewLocale] = useState('')
  const [filter, setFilter] = useState('')
  const keys = useMemo(() => {
    const f = filter.trim().toLowerCase()
    return Object.keys(entries).sort((a, b) => a.localeCompare(b))
      .filter(k => !f || k.toLowerCase().includes(f) || Object.values(entries[k]).some(t => t.toLowerCase().includes(f)))
  }, [entries, filter])

  const write = (next: UIStringTables) => setProjectSettings(prev => ({ ...prev, strings: next }))
  const addLocale = () => {
    const l = newLocale.trim()
    if (!l || locales.includes(l)) return
    write({ ...tables, locales: [...locales, l] })
    setNewLocale('')
  }
  const uniqueKey = () => {
    for (let k = 1; ; k++) if (!(`key.${k}` in entries)) return `key.${k}`
  }

  return (
    <OptionsPageBody>
      <Section title='Languages'>
        <Hint>The languages the application has text in, written as tags (en, fr, pt-BR). The first is the default; a published application starts in the one closest to the player's own.</Hint>
        <div className='flex flex-col gap-1 py-1'>
          {locales.map((l, i) => (
            <div key={l} className='flex items-center gap-2'>
              <span className='w-24 truncate text-xs'>{l}</span>
              <Toggle checked={rtl.includes(l)} label='Right to left'
                title={`${l} is written right to left: its text runs that way`}
                onChange={on => write({ ...tables, rtl: on ? [...rtl, l] : rtl.filter(r => r !== l) })} />
              {i > 0 && <IconButton title={`Make ${l} the default language`}
                onClick={() => write({ ...tables, locales: [l, ...locales.filter(x => x !== l)] })}><StarIcon /></IconButton>}
              <IconButton title={`Remove ${l} and its text`} onClick={() => {
                const nextEntries: Record<string, Record<string, string>> = {}
                for (const [k, row] of Object.entries(entries)) { const { [l]: _gone, ...rest } = row; nextEntries[k] = rest }
                write({ locales: locales.filter(x => x !== l), rtl: rtl.filter(x => x !== l), entries: nextEntries })
              }}><DeleteIcon /></IconButton>
            </div>
          ))}
          <div className='flex items-center gap-1'>
            <TextInput className='w-28' placeholder='Tag, as fr' value={newLocale} onChange={setNewLocale}
              onKeyDown={e => { if (e.key === 'Enter') addLocale() }} />
            <IconButton title='Add the language' onClick={addLocale}><PlusIcon /></IconButton>
          </div>
        </div>
      </Section>
      <Section title='Strings'>
        <Hint>
          Each key's text in every language. A Text with that key in its Text key row shows it, and a button whose label is a key shows its text.
          {' '}<code>{'{name}'}</code> is filled by a script (<code>{"UI.translate('coins', { count })"}</code>); keys ending
          {' '}<code>.one</code>, <code>.other</code>... are a key's plural forms.
        </Hint>
        <div className='flex items-center gap-1 py-1'>
          <TextInput className='flex-1' placeholder='Find a key or text' value={filter} onChange={setFilter} />
          <IconButton title='A new key' onClick={() => write({ ...tables, entries: { ...entries, [uniqueKey()]: {} } })}><PlusIcon /></IconButton>
          <IconButton title='Export the strings as a CSV, for a translator' onClick={() => {
            const url = URL.createObjectURL(new Blob([stringsToCsv(tables)], { type: 'text/csv' }))
            const a = document.createElement('a')
            a.href = url
            a.download = 'strings.csv'
            a.click()
            setTimeout(() => URL.revokeObjectURL(url), 1000)
          }}><ExportIcon /></IconButton>
          <FileButton variant='ghost' size='icon' className='h-7 w-7 p-1' accept='.csv,text/csv'
            title='Import a translated CSV: its languages join these, its cells fill each key'
            onFiles={async files => { const f = files[0]; if (f) write(mergeStringsCsv(tables, await f.text())) }}>
            <ImportIcon />
          </FileButton>
        </div>
        {keys.length > 0 && (
          <div className='overflow-x-auto'>
            <table className='w-full border-separate border-spacing-1 text-xs'>
              <thead>
                <tr>
                  <th className='text-left font-normal text-muted-foreground'>Key</th>
                  {locales.map(l => <th key={l} className='text-left font-normal text-muted-foreground'>{l}</th>)}
                  <th />
                </tr>
              </thead>
              <tbody>
                {keys.map(key => (
                  <tr key={key}>
                    <td className='min-w-[8rem]'>
                      <NameInput value={key}
                        validate={name => !name.trim() ? 'A key needs a name' : name !== key && name in entries ? 'Another key has this name' : null}
                        onCommit={name => {
                          const next: Record<string, Record<string, string>> = {}
                          for (const [k, row] of Object.entries(entries)) next[k === key ? name.trim() : k] = row
                          write({ ...tables, entries: next })
                        }} />
                    </td>
                    {locales.map(l => (
                      <td key={l} className='min-w-[10rem]'>
                        <TextInput dir={rtl.includes(l) ? 'rtl' : undefined} value={entries[key]?.[l] ?? ''}
                          placeholder={l === locales[0] ? '' : entries[key]?.[locales[0]] ?? ''}
                          onChange={text => write({ ...tables, entries: { ...entries, [key]: { ...entries[key], [l]: text } } })} />
                      </td>
                    ))}
                    <td>
                      <IconButton title={`Delete the key ${key}`} onClick={() => {
                        const { [key]: _gone, ...rest } = entries
                        write({ ...tables, entries: rest })
                      }}><DeleteIcon /></IconButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!locales.length && <Hint>Add a language first: each key has a text per language.</Hint>}
      </Section>
    </OptionsPageBody>
  )
}
