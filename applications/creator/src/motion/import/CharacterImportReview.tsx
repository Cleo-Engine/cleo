import { useEffect, useState } from 'react';
import { Button, DocScope, Field, FileButton, Modal, ModalFooter, ModalHeader, SectionTitle, TextInput, Toggle, cn, hintClass } from '@cleo/app-kit/ui';
import { matchMissing } from './importReview';
import { useReviewRequest } from './reviewStore';

// The import review, as Studio reviews a model before importing it (features/models/ModelImportModal.tsx): what the
// model is (rigged, or static to rig here), its skeleton, clips and face shapes, its materials and the maps each
// draws, images it names that were not in the upload (pick them here), and wrinkle maps found by name. Nothing is
// stored until Add. Mounted once (index.tsx); core/creatorImports.ts asks through reviewStore.ts.

const IMAGE_ACCEPT = '.png,.jpg,.jpeg,.tga,.bmp,.webp,.tif,.tiff';

export function CharacterImportReview() {
  const request = useReviewRequest();
  const review = request?.review;
  const [name, setName] = useState('');
  const [folder, setFolder] = useState('');
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [makeMaterials, setMakeMaterials] = useState(true);
  const [extra, setExtra] = useState<File[]>([]);
  const [ignored, setIgnored] = useState(0);

  useEffect(() => {
    setName(review?.name ?? '');
    setFolder('');
    setHidden(new Set());
    setMakeMaterials(true);
    setExtra([]);
    setIgnored(0);
  }, [review]);

  if (!request || !review) return null;
  const linked = new Set(extra.map(f => f.name.toLowerCase()));
  const stillMissing = review.missing.filter(n => !linked.has(n.toLowerCase()));
  const close = () => request.settle(null);
  const add = () => request.settle({
    name: name.trim() || review.name, folder: folder.trim().replace(/^\/+|\/+$/g, ''), hiddenClips: [...hidden], makeMaterials, extra,
  });
  const pickMissing = (files: File[]) => {
    const { files: matched, ignored: skipped } = matchMissing(review.missing, files);
    setExtra(prev => [...prev.filter(p => !matched.some(m => m.name.toLowerCase() === p.name.toLowerCase())), ...matched]);
    setIgnored(skipped);
  };
  const toggleClip = (clip: string, keep: boolean) => setHidden(prev => {
    const next = new Set(prev);
    if (keep) next.delete(clip); else next.add(clip);
    return next;
  });

  return (
    <Modal onClose={close} className='w-[520px]'>
     <DocScope page='creator/motion' section='adding-a-character'>
      <ModalHeader title='Add a character' aside={review.fileName} doc='creator/motion#adding-a-character' />
      <div className='px-4 py-3 space-y-4 text-ui'>
        <div className='space-y-1.5'>
          <Field label='Name'>
            <TextInput value={name} onChange={setName} autoFocus onKeyDown={e => { if (e.key === 'Enter') add(); }} />
          </Field>
          <Field label='Folder'>
            <TextInput value={folder} onChange={setFolder} placeholder='/Characters' list='cleo-character-folders'
                       title='A folder under /Characters (empty: /Characters itself); a new one is made' />
            <datalist id='cleo-character-folders'>{request.folders.map(f => <option key={f} value={f} />)}</datalist>
          </Field>
        </div>

        <div>
          <SectionTitle title='Model' className='mb-1' />
          <div className='rounded border border-control bg-surface px-2 py-1.5 space-y-0.5'>
            <div>{review.rigged
              ? <>A rigged model: <b>{review.bones}</b> bones, posed at once.</>
              : <>A static model (no mesh bound to a skeleton): it opens in <b>Rig mode</b>, which gives it bones and weights.</>}</div>
            <div className={hintClass}>
              {review.meshes} mesh{review.meshes === 1 ? '' : 'es'} · {review.materials.length} material{review.materials.length === 1 ? '' : 's'}
              {review.morphs ? ` · ${review.morphs} face shape${review.morphs === 1 ? '' : 's'}` : ''}
            </div>
          </div>
        </div>

        {review.clips.length > 0 && (
          <div>
            <SectionTitle title='Clips' className='mb-1' />
            <div className='max-h-36 overflow-y-auto rounded border border-control bg-surface px-2 py-1 space-y-0.5'>
              {review.clips.map(c => (
                <Toggle key={c} label={c} doc={false} checked={!hidden.has(c)} onChange={v => toggleClip(c, v)} />
              ))}
            </div>
            <div className={cn(hintClass, 'mt-1')}>Unticked clips stay with the character but are not sent to Studio.</div>
          </div>
        )}

        <div>
          <div className='flex items-center justify-between mb-1'>
            <SectionTitle title='Materials' />
            <Toggle label='Make materials' checked={makeMaterials} onChange={setMakeMaterials}
                    title='A Material asset for each of the model’s materials, under /Materials, editable here and sent to Studio with the character' />
          </div>
          {review.materials.length === 0
            ? <p className='text-muted'>The model has no materials of its own.</p>
            : (
              <div className='max-h-48 overflow-y-auto space-y-1'>
                {review.materials.map((m, i) => (
                  <div key={`${m.name}:${i}`} className='rounded border border-control bg-surface px-2 py-1'>
                    <div className='truncate font-medium' title={m.name}>{m.name}</div>
                    {m.slots.length === 0
                      ? <div className={hintClass}>No maps: colours only.</div>
                      : m.slots.map(s => {
                        const ok = !s.missing || linked.has(s.image.toLowerCase());
                        return (
                          <div key={s.slot} className='flex items-center gap-2 text-ui-sm'>
                            <span className='w-24 shrink-0 text-muted'>{s.label}</span>
                            <span className={cn('min-w-0 flex-1 truncate', !ok && 'text-warning')} title={s.image}>{s.image}</span>
                            {!ok && <span className='shrink-0 text-ui-xs text-warning'>missing</span>}
                          </div>
                        );
                      })}
                  </div>
                ))}
              </div>
            )}
          {review.missing.length > 0 && (
            <div className='mt-2 space-y-1'>
              <div className='flex items-center justify-between gap-2'>
                <p className='text-ui-sm text-warning'>
                  {stillMissing.length
                    ? `The model names ${stillMissing.length} image${stillMissing.length === 1 ? '' : 's'} that ${stillMissing.length === 1 ? 'was' : 'were'} not in your upload.`
                    : 'Every image the model names is here.'}
                </p>
                <FileButton multiple accept={IMAGE_ACCEPT} onFiles={pickMissing}>Select images…</FileButton>
              </div>
              {ignored > 0 && <p className={hintClass}>{ignored} chosen file{ignored === 1 ? '' : 's'} matched no missing name and {ignored === 1 ? 'was' : 'were'} left out.</p>}
            </div>
          )}
        </div>

        {(review.wrinkles.normal || review.wrinkles.mask) && (
          <div>
            <SectionTitle title='Wrinkles' className='mb-1' />
            <div className='rounded border border-control bg-surface px-2 py-1 text-ui-sm space-y-0.5'>
              {review.wrinkles.normal && <div className='flex gap-2'><span className='w-24 shrink-0 text-muted'>Wrinkle map</span><span className='truncate'>{review.wrinkles.normal}</span></div>}
              {review.wrinkles.mask && <div className='flex gap-2'><span className='w-24 shrink-0 text-muted'>Regions</span><span className='truncate'>{review.wrinkles.mask}</span></div>}
              <div className={hintClass}>The face creases with these (Face ▸ Wrinkles).</div>
            </div>
          </div>
        )}
      </div>
      <ModalFooter>
        <Button onClick={close}>Cancel</Button>
        <Button variant='primary' onClick={add}>Add</Button>
      </ModalFooter>
     </DocScope>
    </Modal>
  );
}
