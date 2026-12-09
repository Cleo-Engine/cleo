import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { captionDirection, captionText, CaptionStore, parseCaptionSettings, captionStore } from '../src/audio/captions';
import { Captions, configureCaptions } from '../src/audio/captionsApi';
import { parseDialogue, dialogueSampleIds } from '../src/audio/dialogue/dialogueData';
import { captionAt, lineDuration, splitBySentence } from '../src/audio/dialogue/dialogueTimeline';
import { DialogueNode } from '../src/core/scene/nodes/dialogueNode';
import { Node } from '../src/core/scene/nodes/node';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';
import { AudioManager } from '../src/audio/audioManager';
import { DIALOGUE_CHANNEL } from '../src/audio/audioEvents';
import { getChannel } from '../src/core/events/hub';
import { resetPlayerPrefs, playerPref } from '../src/core/save/playerPrefs';

/**
 * Dialogue and captions: the caption store (dialogue first, the limit, repeats counted, expiry, the side a sound came
 * from), the player's caption choice over the project's defaults, the dialogue data and its timeline (a caption's
 * segments over the voice, cut at its sentences), and the Dialogue node playing lines in order, firing its events,
 * captioning each line as its voice goes.
 */

describe('the caption store', () => {
    let now = 0;
    const store = () => { const s = new CaptionStore(() => now); s.settings = { ...parseCaptionSettings({}), enabled: true, maxLines: 2 }; return s; };
    beforeEach(() => { now = 0; });

    it('shows dialogue before sounds, the newest kept past the limit, none while off', () => {
        const s = store();
        s.show('rain', { kind: 'sfx' });
        s.show('Hello', { speaker: 'Mara' });
        expect(s.visible().map(e => e.text)).toEqual(['Hello', 'rain']);
        s.show('Over here', { speaker: 'Tom' });
        s.show('Hurry', { speaker: 'Mara' });
        expect(s.visible().map(e => e.text)).toEqual(['Over here', 'Hurry']);
        s.settings = { ...s.settings, enabled: false };
        expect(s.visible()).toEqual([]);
    });

    it('counts a sound repeated while it shows, and lets it expire', () => {
        const s = store();
        const a = s.show('door creaks', { kind: 'sfx' });
        now = 1;
        expect(s.show('door creaks', { kind: 'sfx' })).toBe(a);
        expect(captionText(s.visible()[0], true)).toBe('[door creaks] x2');
        now = 10;
        expect(s.visible()).toEqual([]);
    });

    it('updates a line in place, and says which side a sound came from', () => {
        const s = store();
        const id = s.show('First part', { speaker: 'Mara' });
        s.update(id, 'Second part');
        expect(captionText(s.visible()[0], true)).toBe('Mara: Second part');
        // Facing -Z: +X is to the right, -X to the left, +Z behind.
        expect(captionDirection([0, 0, 0], [0, 0, -1], [10, 0, 0])).toBe('right');
        expect(captionDirection([0, 0, 0], [0, 0, -1], [-10, 0, 0])).toBe('left');
        expect(captionDirection([0, 0, 0], [0, 0, -1], [0, 0, 10])).toBe('behind');
        expect(captionDirection([0, 0, 0], [0, 0, -1], [0, 0, -10])).toBeNull();
    });
});

describe('the player’s caption choice', () => {
    afterEach(() => { resetPlayerPrefs(); configureCaptions(undefined); });

    it('starts from the project’s defaults and keeps what the player sets over them', () => {
        configureCaptions({ enabled: true, size: 'large' });
        expect([Captions.enabled, Captions.size]).toEqual([true, 'large']);
        Captions.enabled = false;
        Captions.size = 'small';
        expect(playerPref('captions.enabled', true)).toBe(false);
        configureCaptions({ enabled: true, size: 'medium', maxLines: 4 });
        expect([Captions.enabled, Captions.size, Captions.settings.maxLines]).toEqual([false, 'small', 4]);
    });
});

describe('dialogue data and timing', () => {
    const d = parseDialogue({
        speakers: [{ id: 'mara', name: 'Mara', color: '#ff0000' }],
        lines: [
            { id: 'l1', speaker: 'mara', text: 'Over here! Quickly.', sampleId: 'v1.wav', segments: [{ start: 0, end: 0.8, text: 'Over here!' }, { start: 0.8, end: 1.6, text: 'Quickly.' }] },
            { id: 'l2', speaker: 'mara', text: 'Silent line', hold: 1.5 },
        ],
    });

    it('reads a dialogue tolerantly, and lists its voices', () => {
        expect(d.mode).toBe('sequence');
        expect(d.lines[1].sampleId).toBe('');
        expect(dialogueSampleIds(d)).toEqual(['v1.wav']);
        expect(parseDialogue({ speakers: [{}], lines: [{}] }).speakers[0].name).toBe('Speaker 1');
    });

    it('shows the segment over the voice, and lasts its voice or its hold', () => {
        expect(captionAt(d.lines[0], 0.1)).toBe('Over here!');
        expect(captionAt(d.lines[0], 1)).toBe('Quickly.');
        expect(captionAt(d.lines[1], 0.5)).toBe('Silent line');
        expect(lineDuration(d.lines[0], 1.6)).toBeCloseTo(1.6);
        expect(lineDuration(d.lines[1], 0)).toBe(1.5);
        const parts = splitBySentence('Hello there. How are you? Fine!', 3);
        expect(parts.map(p => p.text)).toEqual(['Hello there.', 'How are you?', 'Fine!']);
        expect(parts[0].start).toBe(0);
        expect(parts[2].end).toBeCloseTo(3, 2);
    });
});

describe('a Dialogue node', () => {
    let now = 0;
    const voices = new Map<number, { alive: boolean; seek: number }>();
    let next = 1;
    beforeEach(() => {
        now = 0; voices.clear(); next = 1;
        captionStore.setClock(() => now);
        captionStore.settings = { ...parseCaptionSettings({}), enabled: true };
        captionStore.clear();
        vi.spyOn(performance, 'now').mockImplementation(() => now * 1000);
        const sound = {
            duration: 1.6, slices: [],
            voiceAlive: (id: number) => !!voices.get(id)?.alive,
            seek: (id: number) => voices.get(id)?.seek ?? 0,
            stopVoice: (id: number) => { const v = voices.get(id); if (v) v.alive = false; },
        };
        vi.spyOn(AudioManager.Instance, 'getSound').mockImplementation(((id: string) => (id === 'v1.wav' ? sound : undefined)) as any);
        vi.spyOn(AudioManager.Instance, 'playAt').mockImplementation((() => { const id = next++; voices.set(id, { alive: true, seek: 0 }); return id; }) as any);
    });
    afterEach(() => { vi.restoreAllMocks(); captionStore.clear(); });

    const talk = () => new DialogueNode('Talk', {
        dialogueName: 'Intro', spatial: false,
        dialogue: {
            gap: 0.5,
            speakers: [{ id: 'mara', name: 'Mara', color: '#ff0000', node: '' }],
            lines: [
                { id: 'l1', speaker: 'mara', text: 'Over here! Quickly.', sampleId: 'v1.wav', segments: [{ start: 0, end: 0.8, text: 'Over here!' }, { start: 0.8, end: 1.6, text: 'Quickly.' }], event: 'Wave' } as any,
                { id: 'l2', speaker: 'mara', text: 'Silent line', hold: 1 } as any,
            ],
        },
    });

    it('plays its lines in order, captioned as the voice goes, and fires its events', () => {
        const log: string[] = [];
        const offs = ['DialogueStart', 'Line', 'Wave', 'LineEnd', 'DialogueEnd'].map(n => getChannel(DIALOGUE_CHANNEL).on(n, (i: any) => log.push(`${n}:${i.line}`)));
        const node = talk();
        node.frame(false);
        node.play();
        expect(captionText(captionStore.visible()[0], true)).toBe('Mara: Over here!');
        const step = (seconds: number) => { for (let t = 0; t < seconds; t += 0.05) { now += 0.05; const v = voices.get(1); if (v) v.seek = Math.min(1.6, v.seek + 0.05); node.frame(false); } };
        step(1);
        expect(captionStore.visible()[0].text).toBe('Quickly.');
        voices.get(1)!.alive = false;
        step(1.3);
        // The gap, then the silent line for its hold.
        expect(node.currentLine?.id).toBe('l2');
        step(1.2);
        expect(node.isPlaying).toBe(false);
        expect(node.finished).toBe(true);
        expect(log).toEqual(['DialogueStart:l1', 'Line:l1', 'Wave:l1', 'LineEnd:l1', 'Line:l2', 'LineEnd:l2', 'DialogueEnd:']);
        for (const off of offs) off();
    });

    it('plays one line, skips, stops, and keeps its settings through a save', async () => {
        const node = talk();
        node.frame(false);
        node.playLine('l2');
        expect(node.currentLine?.id).toBe('l2');
        node.skip();
        expect(node.isPlaying).toBe(false);
        node.play();
        node.stop();
        expect(captionStore.visible()).toEqual([]);
        const root = new Node('root');
        parseNodeJson(root, await node.serialize());
        const back = root.children[0] as DialogueNode;
        expect([back.dialogueName, back.spatial, back.dialogue.lines.length, back.dialogue.gap]).toEqual(['Intro', false, 2, 0.5]);
    });

    it('fires on the channel it names, and a line event that names one goes there', async () => {
        const log: string[] = [];
        const offs = [
            getChannel('cutscene').on('*', (i: any) => log.push(`cutscene ${i.event}`)),
            getChannel('fx').on('Wave', (i: any) => log.push(`fx ${i.event}:${i.line}`)),
            getChannel(DIALOGUE_CHANNEL).on('Line', () => log.push('dialogue Line')),
        ];
        const node = talk();
        node.dialogue = { ...node.dialogue, lines: node.dialogue.lines.map(l => l.id === 'l1' ? { ...l, event: 'fx:Wave' } : l) };
        node.channel = 'cutscene';
        node.frame(false);
        node.play();
        expect(log).toEqual(['cutscene DialogueStart', 'cutscene Line', 'fx Wave:l1']);
        const root = new Node('root');
        parseNodeJson(root, await node.serialize());
        expect((root.children[0] as DialogueNode).eventChannel).toBe('cutscene');
        node.channel = '';
        expect(node.eventChannel).toBe(DIALOGUE_CHANNEL);
        node.stop();
        for (const off of offs) off();
    });
});
