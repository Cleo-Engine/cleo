import { useCallback, useEffect, useState } from 'react';
import { studioProjectModel, studioProjectModels } from '@cleo/app-kit/creatorLibrary';
import { toast } from '@cleo/app-kit/feedback/toastStore';
import { jobCard } from '@cleo/app-kit/feedback/jobCard';
import { studioModelFile } from '../../core/studioModelImport';
import { hasSkinnedMesh, riggedSkeleton } from '../../core/riggedImport';
import { newCharacter, type CharacterDoc } from '../character';

// A Character made from a Studio model stays linked to it (CharacterDoc.studioSource): when the model changes in
// Studio -- checked when the character opens and whenever this window comes back into view -- the viewport offers
// to update it. Updating writes the model anew as the character's file and keeps what was made here: its clips by
// name (new ones added), the Material assets it wears by material name, its face; a skeleton rigged here is kept and
// its weights marked worth making again.

export interface StudioSourceState {
  /** The model changed in Studio since the character was made from it (or last updated). */
  changed: boolean;
  busy: boolean;
  update: () => Promise<void>;
  dismiss: () => void;
}

/**
 * `apply`: the new file in place of the old one (same name), and the document that goes with it; the workspace stores
 * the file and loads it.
 */
export function useStudioSource(character: CharacterDoc | null, characterId: string | null,
                                apply: (file: File, next: CharacterDoc) => Promise<void>): StudioSourceState {
  const src = character?.studioSource;
  const [changed, setChanged] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const check = useCallback(async () => {
    if (!src || !characterId) { setChanged(false); return; }
    try {
      const [m] = await studioProjectModels(src.projectId, [src.modelId]);
      setChanged(!!m && m.stamp !== src.stamp && m.stamp !== dismissed);
    } catch {
      // The project is not readable from here now (another site, a project Studio has not opened): nothing to say.
    }
  }, [src?.projectId, src?.modelId, src?.stamp, characterId, dismissed]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void check();
    const again = () => { if (document.visibilityState === 'visible') void check(); };
    window.addEventListener('focus', again);
    document.addEventListener('visibilitychange', again);
    return () => { window.removeEventListener('focus', again); document.removeEventListener('visibilitychange', again); };
  }, [check]);

  const update = useCallback(async () => {
    if (!src || !character) return;
    setBusy(true);
    const card = jobCard({ title: `Updating ${character.name} from Studio`, indeterminate: true });
    try {
      const rec = await studioProjectModel(src.projectId, src.modelId);
      if (!rec) throw new Error('The model is not in the Studio project any more.');
      const fileName = character.sourceFiles.find(n => /\.glb$/i.test(n)) ?? `${character.name}.glb`;
      const { file, parsed } = await studioModelFile(rec, fileName);
      let next: CharacterDoc = { ...character, sourceFiles: [file.name], studioSource: { ...src, stamp: rec.summary.stamp } };
      if (hasSkinnedMesh(parsed)) {
        // Its clips: the ones it had, renamed and hidden as they were, while the file still has them; new ones added.
        const { animations } = riggedSkeleton(parsed, file.name);
        const inFile = new Set(animations.map(a => a.name));
        const kept = character.clips.filter(c => inFile.has(c.source));
        const known = new Set(kept.map(c => c.source));
        const added = newCharacter(character.name, [file.name], animations.filter(a => !known.has(a.name))).clips;
        next = { ...next, clips: [...kept, ...added] };
      } else if (next.rig?.state === 'bound') {
        // Rigged here: the skeleton stays; the weights were made on the old shape.
        next = { ...next, rig: { ...next.rig, stale: true } };
      }
      await apply(file, next);
      setChanged(false);
      card.done();
      toast.success(`${character.name} is up to date with Studio.`);
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      card.failed(msg);
      toast.error(msg, { title: 'Could not update from Studio' });
    } finally {
      setBusy(false);
    }
  }, [src, character, apply]);

  const dismiss = useCallback(() => {
    setChanged(false);
    // Asked again only once the model changes again.
    if (src) void studioProjectModels(src.projectId, [src.modelId]).then(([m]) => { if (m) setDismissed(m.stamp); }).catch(() => {});
  }, [src]);

  return { changed, busy, update, dismiss };
}
