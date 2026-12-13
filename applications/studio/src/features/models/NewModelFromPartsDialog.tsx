import { useEffect, useMemo, useState } from 'react'
import { Button, Field, Modal, ModalFooter, ModalHeader, TextInput, Toggle } from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import { NO_PARTS, defaultPartName, extractRefusal, partsSummary, pruneParts, savePlan } from './partSelection'
import { closePartSave, loadPartSavePrefs, storePartSavePrefs, usePartSaveRequest } from './partSaveDialog'
import { useModelParts } from './useModelParts'

// "New model from parts": the model tab's Save of its selected parts as a model asset of their own (or one per part),
// kept in this model or taken out of it. Opened from the Parts panel, the viewport's part menu and their keys
// (partSaveDialog.ts); mounted with the Parts panel.

export default function NewModelFromPartsDialog() {
  const request = usePartSaveRequest()
  if (!request) return null
  return <Dialog key={request.parts.map(p => `${p.nodeId}#${p.submesh ?? '*'}`).join(',') + String(request.extract)} />
}

function Dialog() {
  const request = usePartSaveRequest()!
  const { activeTab, saveModelParts } = useCleoEngine()
  const parts = useModelParts()
  const sel = useMemo(() => pruneParts(parts.index, { parts: request.parts, primary: null }), [parts.index, request.parts])
  const plan = useMemo(() => savePlan(parts.index, sel), [parts.index, sel])
  const summary = partsSummary(parts.index, plan)
  const refusal = extractRefusal(parts.index, plan)
  const prefs = useMemo(loadPartSavePrefs, [])
  const several = summary.parts > 1
  const [name, setName] = useState(() => defaultPartName(activeTab.title || 'Model', parts.index, plan))
  const [extract, setExtract] = useState(request.extract && !refusal)
  const [perPart, setPerPart] = useState(several && prefs.perPart)
  const [open, setOpen] = useState(prefs.open)
  const [busy, setBusy] = useState(false)

  // The tab closed, or the parts went: nothing left to save.
  useEffect(() => { if (!parts.active || !plan.length) closePartSave() }, [parts.active, plan.length])

  const save = async () => {
    setBusy(true)
    try {
      storePartSavePrefs({ perPart: several ? perPart : prefs.perPart, open })
      const ids = await saveModelParts(sel.parts, {
        name, perPart: several && perPart, extract, open,
        record: parts.record,
      })
      if (ids && extract) parts.select(NO_PARTS)
      if (ids) closePartSave()
    } finally {
      setBusy(false)
    }
  }

  const count = perPart && several ? summary.parts : 1
  return (
    <Modal onClose={closePartSave} className='w-[420px]'>
      <ModalHeader title='New model from parts'
        aside={<span>{summary.parts} part{summary.parts === 1 ? '' : 's'} · {summary.triangles.toLocaleString()} tris</span>} />
      <div className='px-4 py-3 space-y-3 text-ui'>
        <Field label='Name'>
          <TextInput value={perPart && several ? '' : name} onChange={setName} disabled={perPart && several} autoFocus
            placeholder={perPart && several ? 'Each model is named after its part' : undefined} />
        </Field>
        <div className='flex flex-col items-start gap-2'>
          <Toggle label='Remove from this model' checked={extract} disabled={!!refusal}
            title={refusal ?? undefined} onChange={setExtract} />
          {several && <Toggle label='One model per part' checked={perPart} onChange={setPerPart} />}
          <Toggle label='Open it' checked={open} onChange={setOpen} />
        </div>
      </div>
      <ModalFooter>
        <Button onClick={closePartSave}>Cancel</Button>
        <Button variant='success' className='font-semibold disabled:opacity-40'
          disabled={busy || !plan.length || (!(perPart && several) && !name.trim())}
          onClick={() => void save()}>
          {busy ? 'Saving…' : count > 1 ? `Save ${count} models` : 'Save model'}
        </Button>
      </ModalFooter>
    </Modal>
  )
}
