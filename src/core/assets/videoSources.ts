// Where a video asset's file is played from. A `<video>` element plays a URL, so the host turns a video asset id into
// one: Studio an object URL over its stored copy, a published application a URL over the bytes it packed. The Video
// node asks here by id and never knows which. The host hands over the video's captions with it, when it has some.
//
// A video's picture reaches materials, sprites and UI as a texture: `video:<assetId>`, written by the Video node that
// plays it (src/modules/video). Slots name that id as they name any texture.
//
// A leaf: it imports nothing, so a feature module can read it without reaching any other core module.

/** @experimental One caption of a video: what is said from `start` to `end` (seconds into the video), and by whom. */
export interface VideoCue {
    start: number;
    end: number;
    text: string;
    speaker?: string;
}

/** @experimental Where a video asset plays from, and its captions. */
export interface ResolvedVideo {
    url: string;
    captions?: readonly VideoCue[];
    /**
     * Another URL to play it from, asked for when the browser cannot play `url` (a page whose browser will not play a
     * video through a service worker): slower to start, or costlier, but sure. Null: none.
     */
    fallback?: () => Promise<string | null>;
}

/**
 * @experimental Where a video asset plays from (a URL alone, or with its captions), or null when there is none (a
 * missing asset, a build without it).
 */
export type VideoSourceResolver = (videoId: string) => Promise<ResolvedVideo | string | null>;

let resolver: VideoSourceResolver | null = null;
const resolved = new Map<string, Promise<ResolvedVideo | null>>();

/**
 * @experimental Where video assets are played from from now on (null: nowhere). URLs already resolved are forgotten,
 * so a node that asks again gets the new host's.
 */
export function setVideoSourceResolver(resolve: VideoSourceResolver | null): void {
    resolver = resolve;
    resolved.clear();
}

/** @experimental Where video asset `videoId` plays from, resolved once and kept until reset. */
export function resolveVideoSource(videoId: string): Promise<ResolvedVideo | null> {
    if (!videoId) return Promise.resolve(null);
    let source = resolved.get(videoId);
    if (!source) {
        const resolve = resolver;
        source = resolve
            ? resolve(videoId).then(r => (typeof r === 'string' ? (r ? { url: r } : null) : r && r.url ? r : null), () => null)
            : Promise.resolve(null);
        resolved.set(videoId, source);
    }
    return source;
}

/**
 * @experimental A WebVTT file's cues (what a `.vtt` caption file holds): each cue's times and text, a `<v Name>`
 * voice span read as its speaker, other tags dropped. Cues it cannot read are skipped.
 */
export function parseWebVtt(text: string): VideoCue[] {
    const cues: VideoCue[] = [];
    const blocks = text.replace(/\r\n?/g, '\n').split(/\n{2,}/);
    for (const block of blocks) {
        const lines = block.split('\n').filter(l => l.trim() !== '');
        const at = lines.findIndex(l => l.includes('-->'));
        if (at < 0) continue;
        const [from, rest] = lines[at].split('-->');
        const start = vttTime(from), end = vttTime((rest ?? '').trim().split(/\s+/)[0] ?? '');
        if (start === null || end === null || end <= start) continue;
        let speaker: string | undefined;
        const body = lines.slice(at + 1).join('\n').replace(/<v(?:\.[^\s>]*)?\s+([^>]+)>/g, (_m, name: string) => {
            speaker ??= name.trim();
            return '';
        });
        const plain = body.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').trim();
        if (plain) cues.push({ start, end, text: plain, ...(speaker ? { speaker } : {}) });
    }
    return cues.sort((a, b) => a.start - b.start);
}

/** A WebVTT timestamp (`01:02.500`, `1:01:02.500`; SRT's comma read too) in seconds, or null. */
function vttTime(s: string): number | null {
    const m = /^\s*(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})\s*$/.exec(s);
    if (!m) return null;
    return (Number(m[1] ?? 0) * 3600) + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000;
}

/** @experimental The cue showing at `time` seconds into a video (the last to start, of those it falls in), or null. */
export function cueAt(cues: readonly VideoCue[] | undefined, time: number): VideoCue | null {
    if (!cues) return null;
    let found: VideoCue | null = null;
    for (const cue of cues) {
        if (cue.start > time) break;
        if (time < cue.end) found = cue;
    }
    return found;
}

/** @experimental Forget the URL resolved for `videoId` (its file changed), or for every video. */
export function resetVideoSource(videoId?: string): void {
    if (videoId === undefined) resolved.clear(); else resolved.delete(videoId);
}

/** @experimental What a video's texture id starts with. */
export const VIDEO_TEXTURE_PREFIX = 'video:';

/** @experimental The texture id video asset `videoId`'s picture is shown under: what a material slot names to show it. */
export function videoTextureId(videoId: string): string {
    return VIDEO_TEXTURE_PREFIX + videoId;
}

/** @experimental Whether `textureId` names a video's picture (written by a Video node, with no bytes of its own). */
export function isVideoTextureId(textureId: string): boolean {
    return textureId.startsWith(VIDEO_TEXTURE_PREFIX);
}

/** @experimental The video asset a video texture id shows, or null for any other texture id. */
export function videoIdOfTexture(textureId: string): string | null {
    return isVideoTextureId(textureId) ? textureId.slice(VIDEO_TEXTURE_PREFIX.length) : null;
}
