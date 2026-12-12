// A reference clip filmed here, from a camera on this computer: what the camera sees is encoded as it comes
// (with the microphone's sound when there is one) into an .mp4, or a .webm where this machine cannot encode
// one. The file then goes into the library like any loaded video.

import {
  BufferTarget, getFirstEncodableAudioCodec, getFirstEncodableVideoCodec, MediaStreamAudioTrackSource,
  MediaStreamVideoTrackSource, Mp4OutputFormat, Output, QUALITY_HIGH, WebMOutputFormat,
} from 'mediabunny';

/** The camera, and the microphone when there is one (the sound helps line speech up later). */
export async function openCamera(): Promise<MediaStream> {
  const video = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
  try {
    return await navigator.mediaDevices.getUserMedia({ video, audio: true });
  } catch {
    return navigator.mediaDevices.getUserMedia({ video, audio: false });
  }
}

export interface CameraRecording {
  /** Stop and return the file. */
  stop: () => Promise<File>;
  /** Stop and drop what was filmed. */
  cancel: () => Promise<void>;
}

/** Start filming `stream` (its tracks stay open: the caller stops them). */
export async function recordCamera(stream: MediaStream): Promise<CameraRecording> {
  const track = stream.getVideoTracks()[0];
  if (!track) throw new Error('The camera sent no picture.');
  const { width = 1280, height = 720 } = track.getSettings();
  // An .mp4 where this machine encodes H.264, else a .webm.
  const avc = await getFirstEncodableVideoCodec(['avc'], { width, height });
  const mp4 = !!avc;
  const format = mp4 ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat();
  const codec = avc ?? await getFirstEncodableVideoCodec(['vp9', 'vp8', 'av1'], { width, height });
  if (!codec) throw new Error('This computer cannot encode video.');
  const target = new BufferTarget();
  const output = new Output({ format, target });
  // An encoder that fails mid-way is kept and reported when the filming stops.
  let failed: unknown = null;
  const videoSource = new MediaStreamVideoTrackSource(track, { codec, bitrate: QUALITY_HIGH });
  videoSource.errorPromise.catch(e => { failed ??= e; });
  output.addVideoTrack(videoSource);
  const mic = stream.getAudioTracks()[0];
  if (mic) {
    const audioCodec = await getFirstEncodableAudioCodec(format.getSupportedAudioCodecs());
    if (audioCodec) {
      const audioSource = new MediaStreamAudioTrackSource(mic, { codec: audioCodec, bitrate: QUALITY_HIGH });
      audioSource.errorPromise.catch(e => { failed ??= e; });
      output.addAudioTrack(audioSource);
    }
  }
  await output.start();
  const startedAt = new Date();
  return {
    stop: async () => {
      if (failed) { await output.cancel().catch(() => {}); throw new Error(`Filming failed: ${String((failed as Error)?.message ?? failed)}`); }
      await output.finalize();
      const stamp = `${startedAt.getFullYear()}-${String(startedAt.getMonth() + 1).padStart(2, '0')}-${String(startedAt.getDate()).padStart(2, '0')} `
        + `${String(startedAt.getHours()).padStart(2, '0')}.${String(startedAt.getMinutes()).padStart(2, '0')}.${String(startedAt.getSeconds()).padStart(2, '0')}`;
      const type = mp4 ? 'video/mp4' : 'video/webm';
      return new File([target.buffer!], `Camera ${stamp}${mp4 ? '.mp4' : '.webm'}`, { type });
    },
    cancel: async () => { if (output.state === 'started') await output.cancel(); },
  };
}
