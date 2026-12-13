import { useEffect, useRef, useState } from 'react';
import { Button } from '@cleo/app-kit/ui';
import { openCamera, recordCamera, type CameraRecording } from '../reference/cameraRecord';

// Reference ▸ Video ▸ Film: the camera's picture (shown as a mirror, filmed as it is), and Record / Stop. The
// clip filmed becomes the motion's reference, kept in the library like any loaded video.

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function CameraRecorder({ onFile, onClose }: { onFile: (file: File) => Promise<void>; onClose: () => void }) {
  const view = useRef<HTMLVideoElement>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState<CameraRecording | null>(null);
  const [started, setStarted] = useState(0);
  const [now, setNow] = useState(0);
  const [saving, setSaving] = useState(false);
  const recordingRef = useRef(recording);
  recordingRef.current = recording;

  // The camera, while the recorder is open.
  useEffect(() => {
    let alive = true, opened: MediaStream | null = null;
    openCamera()
      .then(s => { if (alive) { opened = s; setStream(s); } else s.getTracks().forEach(t => t.stop()); })
      .catch(e => { if (alive) setError(`The camera could not be opened: ${String((e as Error)?.message ?? e)}`); });
    return () => {
      alive = false;
      void recordingRef.current?.cancel();
      opened?.getTracks().forEach(t => t.stop());
    };
  }, []);
  useEffect(() => { if (view.current) view.current.srcObject = stream; }, [stream]);
  useEffect(() => {
    if (!recording) return;
    const id = window.setInterval(() => setNow(performance.now()), 250);
    return () => window.clearInterval(id);
  }, [recording]);

  const start = async () => {
    if (!stream) return;
    setError(null);
    try {
      const r = await recordCamera(stream);
      setStarted(performance.now()); setNow(performance.now());
      setRecording(r);
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    }
  };
  const stop = async () => {
    const r = recording;
    if (!r) return;
    setSaving(true);
    try {
      const file = await r.stop();
      setRecording(null);
      await onFile(file);
      onClose();
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className='pt-2'>
      <video ref={view} muted playsInline autoPlay className='w-full rounded bg-black' style={{ transform: 'scaleX(-1)' }}
             title='Shown as a mirror; the clip is filmed as the camera sees it' />
      <div className='flex items-center gap-1 pt-1'>
        {recording
          ? <Button size='sm' disabled={saving} title='Stop filming: the clip becomes the reference' onClick={() => void stop()}>{saving ? 'Saving…' : 'Stop'}</Button>
          : <Button size='sm' disabled={!stream} title='Start filming' onClick={() => void start()}>Record</Button>}
        {recording && (
          <span className='flex items-center gap-1 text-ui-xs text-danger-fg tabular-nums' title='Filming'>
            <span className='inline-block h-2 w-2 rounded-full' style={{ backgroundColor: 'currentColor' }} />{clock((now - started) / 1000)}
          </span>
        )}
        <div className='flex-1' />
        <Button size='sm' variant='ghost' disabled={saving} title={recording ? 'Stop and drop what was filmed' : 'Close the camera'} onClick={onClose}>
          {recording ? 'Discard' : 'Close'}
        </Button>
      </div>
      {error && <div className='pt-1 text-ui-xs text-danger-fg'>{error}</div>}
    </div>
  );
}
