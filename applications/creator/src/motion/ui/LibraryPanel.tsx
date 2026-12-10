import { Button, CloseIcon, Collapsable, LinkIcon, Slider } from '@cleo/app-kit/ui';
import { confirmDialog, promptDialog } from '@cleo/app-kit/feedback/dialogStore';
import { deleteCreatorAsset, renameCreatorAsset } from '@cleo/app-kit/creatorLibrary';
import { ListRow, PanelBody } from '../../app/workspace';
import type { CharacterDoc } from '../character';
import { POSE_DRAG_TYPE, libraryDrag, useMotion } from './motionContext';

// The Library tab: what the motion can borrow. The character's own clips (from its file) -- play one, and
// take any frame of it as a key -- and the saved poses for this character: put one on the frame at the
// playhead (or drag it onto the timeline), keep the frame as a new one, or update one from the frame.

export function LibraryPanel() {
  const {
    rig, character, libraryPoses, applyLibraryPose, saveFrameToLibrary, updateLibraryPose, libraryPick, setLibraryPick, doc, framePose,
  } = useMotion();
  const usedHere = new Set(doc.poses.map(p => p.assetId).filter(Boolean));
  const picked = libraryPoses.find(e => e.id === libraryPick) ?? null;
  const rename = async (id: string, current: string) => {
    const name = await promptDialog({ title: 'Rename library pose', defaultValue: current, validate: v => (v.trim() ? null : 'Give it a name.') });
    if (name?.trim()) await renameCreatorAsset(id, name.trim());
  };
  const remove = async (id: string, name: string) => {
    const ok = await confirmDialog({
      title: `Delete ${name}?`, tone: 'danger', confirmLabel: 'Delete',
      message: 'It leaves the library. Motions that use it keep their copy of it.',
    });
    if (ok) { await deleteCreatorAsset(id); setLibraryPick(null); }
  };
  return (
    <PanelBody>
      {character && <ClipsSection character={character} />}
      <Collapsable title='Saved poses' persistKey='cleo_creator_motion_library_poses'>
        {!libraryPoses.length && <div className='pb-1 text-ui-xs text-dim'>None yet for this character: pose a frame, then Save this frame.</div>}
        <div className='flex flex-col'>
          {libraryPoses.map(e => (
            <div key={e.id} draggable onDragStart={ev => { ev.dataTransfer.setData(POSE_DRAG_TYPE, libraryDrag(e.id)); ev.dataTransfer.effectAllowed = 'copy'; }}>
              <ListRow selected={e.id === picked?.id} onClick={() => setLibraryPick(e.id)}
                       title='Drag onto the timeline to put it at that time'
                       caption={usedHere.has(e.id) ? 'in this motion' : undefined}>
                {usedHere.has(e.id)
                  ? <span className='inline-flex min-w-0 items-center gap-1'><LinkIcon className='h-3 w-3 shrink-0 text-highlight' /><span className='truncate'>{e.name}</span></span>
                  : e.name}
              </ListRow>
            </div>
          ))}
        </div>
        <div className='flex flex-wrap gap-1 pt-2'>
          <Button size='sm' disabled={!picked || !rig} title='Put this pose on the frame at the playhead (a key is made there if there is none)'
                  onClick={() => picked && applyLibraryPose(picked.id)}>Apply to this frame</Button>
          <Button size='sm' disabled={!rig || !framePose} title='Keep the figure at the playhead as a new library pose' onClick={saveFrameToLibrary}>Save this frame…</Button>
        </div>
        {picked && (
          <div className='flex flex-wrap gap-1 pt-1'>
            <Button size='sm' disabled={!rig || !framePose} title={`Set “${picked.name}” to the figure at the playhead: every motion that uses it follows`}
                    onClick={() => updateLibraryPose(picked.id)}>Update from this frame</Button>
            <Button size='sm' variant='ghost' onClick={() => void rename(picked.id, picked.name)}>Rename</Button>
            <Button size='sm' variant='remove' onClick={() => void remove(picked.id, picked.name)}>Delete</Button>
          </div>
        )}
      </Collapsable>
    </PanelBody>
  );
}

/** The character's own clips: play one, rename it, keep it out of Studio, and take a frame of it as a key. */
function ClipsSection({ character }: { character: CharacterDoc }) {
  const { rig, view, setView, setCharacter, sourceClip, showSourceClip, sourceAnimations, clipTime, seekSourceClip, poseFromSourceClip } = useMotion();
  const clipLength = (source: string) => sourceAnimations.find(a => a.name === source)?.samplers.reduce((m, s) => Math.max(m, s.input[s.input.length - 1] ?? 0), 0) ?? 0;
  const setClip = (id: string, patch: Partial<CharacterDoc['clips'][number]>) =>
    setCharacter({ ...character, clips: character.clips.map(c => (c.id === id ? { ...c, ...patch } : c)) });
  const rename = async (id: string, current: string) => {
    const name = await promptDialog({ title: 'Rename clip', defaultValue: current });
    if (name?.trim()) setClip(id, { name: name.trim() });
  };
  const length = sourceClip ? clipLength(sourceClip) : 0;
  const previewing = view === 'clip' && !!sourceClip;
  return (
    <Collapsable title='Clips' persistKey='cleo_creator_motion_character_clips'>
      {character.clips.length === 0 && <span className='text-ui-xs text-dim'>The file has no clips.</span>}
      {character.clips.map(c => (
        <ListRow key={c.id} selected={previewing && sourceClip === c.source} onClick={() => showSourceClip(c.source)}
                 title='Play it on the character'
                 caption={`${clipLength(c.source).toFixed(2)} s${c.hidden ? ' · kept out of Studio' : ''}${c.name !== c.source ? ` · ${c.source}` : ''}`}
                 actions={<>
                   <Button size='sm' variant='ghost' title={c.hidden ? 'Send this clip to Studio again' : 'Keep this clip out of Studio'}
                           onClick={() => setClip(c.id, { hidden: !c.hidden })}>{c.hidden ? 'Show' : 'Hide'}</Button>
                   <Button size='sm' variant='ghost' title='Rename' onClick={() => void rename(c.id, c.name)}>Rename</Button>
                   <Button size='icon' variant='remove' title='Delete the clip (the uploaded file keeps it)'
                           onClick={() => setCharacter({ ...character, clips: character.clips.filter(x => x.id !== c.id) })}><span className='block h-3 w-3'><CloseIcon /></span></Button>
                 </>}>
          <span className={c.hidden ? 'text-dim' : undefined}>{c.name}</span>
        </ListRow>
      ))}
      {previewing && (<>
        <Slider label='Frame (s)' min={0} max={Math.max(0.01, length)} step={1 / 60} readout value={Math.min(clipTime, length)} onChange={seekSourceClip} />
        <div className='flex flex-wrap gap-1 pt-1'>
          <Button size='sm' disabled={!rig} title='A key at the playhead with the clip as it is at this frame' onClick={poseFromSourceClip}>Use this frame</Button>
          <Button size='sm' variant='ghost' onClick={() => setView('motion')}>Back to the motion</Button>
        </div>
      </>)}
    </Collapsable>
  );
}
