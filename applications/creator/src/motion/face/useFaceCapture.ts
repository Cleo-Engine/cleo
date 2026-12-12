// Reference ▸ Face's reading: the face read off the linked clip, kept beside it (`face.bin`) and loaded with it,
// read again on request. Lives with the workspace, so a read keeps going while the panel is hidden; its card in the
// progress popup follows it and can stop it.

import { useEffect, useMemo, useRef, useState } from 'react';
import { getCreatorFiles, putCreatorFile } from '@cleo/app-kit/creatorLibrary';
import { jobCard } from '@cleo/app-kit/feedback/jobCard';
import { FACE_FILE, packFace, unpackFace, type FaceCaptureRaw } from './faceCapture';

export interface FaceCaptureState {
  /** The face read off the linked clip, or null when it has not been read. */
  raw: FaceCaptureRaw | null;
  /** How far a read has got (0..1), or null when none is running. */
  progress: number | null;
  error: string | null;
  /** Read the face on the clip's video times `from`..`to`; resolves with the reading (null when stopped). */
  capture: (from: number, to: number) => Promise<FaceCaptureRaw | null>;
  cancel: () => void;
}

const isAbort = (e: unknown) => (e as { name?: string })?.name === 'AbortError';

export function useFaceCapture(videoId: string | undefined, blob: Blob | null): FaceCaptureState {
  const [raw, setRaw] = useState<FaceCaptureRaw | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  // The clip's kept reading comes back with it.
  useEffect(() => {
    setRaw(null); setError(null);
    abort.current?.abort(); abort.current = null; setProgress(null);
    if (!videoId) return;
    let alive = true;
    void (async () => {
      const [kept] = await getCreatorFiles(videoId, [FACE_FILE]);
      const r = kept ? await unpackFace(kept.blob) : null;
      if (alive && r) setRaw(r);
    })();
    return () => { alive = false; };
  }, [videoId]);

  // Kept the same object between renders unless something it reports changed.
  return useMemo<FaceCaptureState>(() => {
    const capture = async (from: number, to: number): Promise<FaceCaptureRaw | null> => {
      if (!videoId || !blob) return null;
      abort.current?.abort();
      const ctrl = new AbortController();
      abort.current = ctrl;
      setProgress(0); setError(null);
      const card = jobCard({ title: 'Reading the face', onCancel: () => ctrl.abort() });
      try {
        // The tracker and its runtime load only once a face is read.
        const { trackFace } = await import('./faceTracker');
        const r = await trackFace(blob, from, to, {
          signal: ctrl.signal,
          progress: (d, n) => {
            setProgress(n ? Math.min(1, d / n) : 0);
            card.progress(n ? d / n : 0, n ? `Frame ${d} of ${n}` : undefined);
          },
        });
        if (ctrl.signal.aborted) { card.cancelled(); return null; }
        setRaw(r);
        void putCreatorFile(videoId, { name: FACE_FILE, mime: 'application/octet-stream', blob: packFace(r) });
        card.done();
        return r;
      } catch (e) {
        if (isAbort(e) || ctrl.signal.aborted) card.cancelled();
        else {
          const message = String((e as Error)?.message ?? e);
          setError(message);
          card.failed(message);
        }
        return null;
      } finally {
        if (abort.current === ctrl) { abort.current = null; setProgress(null); }
      }
    };

    return { raw, progress, error, capture, cancel: () => abort.current?.abort() };
  }, [videoId, blob, raw, progress, error]);
}
