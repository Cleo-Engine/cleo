import { afterEach, describe, expect, it } from 'vitest';
import { Node, VideoNode, UIVideoNode } from '../src/cleo';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';
import {
    cueAt, isVideoTextureId, parseWebVtt, resetVideoSource, resolveVideoSource, setVideoSourceResolver, videoIdOfTexture,
    videoTextureId,
} from '../src/core/assets/videoSources';

// Video (the `video` feature): where a video plays from and its captions (core/assets/videoSources.ts), and what the
// Video and UI Video nodes save. Playback itself needs a page (a <video> element) and is checked in a browser.

afterEach(() => setVideoSourceResolver(null));

describe('video sources', () => {
    it('names a video\'s picture as a texture id, and reads it back', () => {
        expect(videoTextureId('abc')).toBe('video:abc');
        expect(isVideoTextureId('video:abc')).toBe(true);
        expect(isVideoTextureId('abc')).toBe(false);
        expect(videoIdOfTexture('video:abc')).toBe('abc');
        expect(videoIdOfTexture('tex-1')).toBeNull();
    });

    it('asks the host once per video, takes a bare URL or one with captions, and forgets on reset', async () => {
        const asked: string[] = [];
        setVideoSourceResolver(async id => {
            asked.push(id);
            if (id === 'a') return 'blob:a';
            if (id === 'b') return { url: 'blob:b', captions: [{ start: 0, end: 1, text: 'hi' }] };
            return null;
        });
        expect(await resolveVideoSource('a')).toEqual({ url: 'blob:a' });
        expect(await resolveVideoSource('a')).toEqual({ url: 'blob:a' });
        expect((await resolveVideoSource('b'))?.captions?.[0].text).toBe('hi');
        expect(await resolveVideoSource('missing')).toBeNull();
        expect(await resolveVideoSource('')).toBeNull();
        expect(asked).toEqual(['a', 'b', 'missing']);
        resetVideoSource('a');
        await resolveVideoSource('a');
        expect(asked).toEqual(['a', 'b', 'missing', 'a']);
    });

    it('turns a failing host into no video', async () => {
        setVideoSourceResolver(async () => { throw new Error('gone'); });
        expect(await resolveVideoSource('x')).toBeNull();
    });

    it('a new host forgets what the old one said', async () => {
        setVideoSourceResolver(async () => 'blob:old');
        expect((await resolveVideoSource('v'))?.url).toBe('blob:old');
        setVideoSourceResolver(async () => 'blob:new');
        expect((await resolveVideoSource('v'))?.url).toBe('blob:new');
    });
});

describe('captions', () => {
    const vtt = [
        'WEBVTT',
        '',
        'NOTE a comment that is not a cue',
        '',
        '1',
        '00:00:01.000 --> 00:00:03.500 align:center',
        '<v Mara>Where were you?</v>',
        '',
        '00:04.250 --> 00:06.000',
        'Out <i>there</i> &amp; back.',
        'Two lines.',
        '',
        '00:00:09,000 --> 00:00:08,000',
        'Ends before it starts: skipped.',
    ].join('\r\n');

    it('reads WebVTT cues: times, text, the voice as the speaker, tags and entities dropped', () => {
        const cues = parseWebVtt(vtt);
        expect(cues).toEqual([
            { start: 1, end: 3.5, text: 'Where were you?', speaker: 'Mara' },
            { start: 4.25, end: 6, text: 'Out there & back.\nTwo lines.' },
        ]);
    });

    it('reads SRT\'s comma timestamps too', () => {
        const cues = parseWebVtt('1\n00:00:02,500 --> 00:00:04,000\nHello\n');
        expect(cues).toEqual([{ start: 2.5, end: 4, text: 'Hello' }]);
    });

    it('finds the cue showing at a time, and none between cues', () => {
        const cues = parseWebVtt(vtt);
        expect(cueAt(cues, 0.5)).toBeNull();
        expect(cueAt(cues, 2)?.speaker).toBe('Mara');
        expect(cueAt(cues, 3.6)).toBeNull();
        expect(cueAt(cues, 5)?.text).toMatch(/^Out there/);
        expect(cueAt(undefined, 1)).toBeNull();
    });
});

describe('the Video node', () => {
    it('saves only what differs from a new one, and reads it all back', async () => {
        const root = new Node('root');
        const plain = new VideoNode('tv', { videoId: 'v1' });
        root.addChild(plain);
        expect((plain as any)._serializePayload()).toEqual({ video: { videoId: 'v1' } });

        const tuned = new VideoNode('screen', {
            videoId: 'v2', playOnStart: false, loop: false, muted: true, volume: 0.5, playbackRate: 2, bus: 'voice',
            spatial: true, refDistance: 3, maxDistance: 40, rolloffFactor: 2, distanceModel: 'linear',
            showIn: 'emission', pauseWhenUnseen: true, captions: false,
        });
        root.addChild(tuned);
        const json = JSON.parse(JSON.stringify(await tuned.serialize()));
        const host = new Node('host');
        parseNodeJson(host, json);
        const read = host.children[0] as VideoNode;
        expect(read).toBeInstanceOf(VideoNode);
        expect(read.videoId).toBe('v2');
        expect(read.playOnStart).toBe(false);
        expect(read.loop).toBe(false);
        expect(read.muted).toBe(true);
        expect(read.volume).toBe(0.5);
        expect(read.playbackRate).toBe(2);
        expect(read.bus).toBe('voice');
        expect(read.spatial).toBe(true);
        expect([read.distanceModel, read.refDistance, read.maxDistance, read.rolloffFactor]).toEqual(['linear', 3, 40, 2]);
        expect(read.showIn).toBe('emission');
        expect(read.pauseWhenUnseen).toBe(true);
        expect(read.captions).toBe(false);
        expect(read.textureId).toBe('video:v2');
    });

    it('keeps its settings in range', () => {
        const node = new VideoNode('v', { volume: 3, playbackRate: 100, showIn: 'nowhere' as any, bus: '' });
        expect(node.volume).toBe(1);
        expect(node.playbackRate).toBe(16);
        expect(node.showIn).toBe('none');
        expect(node.bus).toBe('sfx');
        node.playbackRate = 0;
        expect(node.playbackRate).toBe(0.0625);
    });

    it('with no page, waits to play: intent kept, nothing loaded', () => {
        const node = new VideoNode('v', { videoId: 'v1' });
        new Node('root').addChild(node);
        node.play({ offset: 4 });
        expect(node.isPlaying).toBe(true);
        expect(node.playhead).toBe(4);
        expect(node.ready).toBe(false);
        expect(node.duration).toBe(0);
        node.pause();
        expect(node.isPlaying).toBe(false);
    });
});

describe('the UI Video node', () => {
    it('saves its video and settings in its UI payload, and reads them back', async () => {
        const node = new UIVideoNode('menu bg');
        node.videoId = 'v3';
        node.fit = 'contain';
        node.loop = false;
        node.bus = 'music';
        node.volume = 0.25;
        const json = JSON.parse(JSON.stringify(await node.serialize()));
        expect(json.ui).toMatchObject({ videoId: 'v3', fit: 'contain', loop: false, bus: 'music', volume: 0.25 });
        const host = new Node('host');
        parseNodeJson(host, json);
        const back = host.children[0] as UIVideoNode;
        expect(back).toBeInstanceOf(UIVideoNode);
        expect([back.videoId, back.fit, back.loop, back.bus, back.volume, back.playOnStart]).toEqual(['v3', 'contain', false, 'music', 0.25, true]);
    });

    it('starts on the UI bus, covering a 320 × 180 box', () => {
        const node = new UIVideoNode();
        expect(node.bus).toBe('ui');
        expect(node.fit).toBe('cover');
        expect(node.offsetMax).toEqual([320, 180]);
    });
});
