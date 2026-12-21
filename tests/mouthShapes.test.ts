import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mouthAt, mouthFromCues, parseLineMouth, MOUTH_SHAPES, MOUTH_SHAPE_VISEMES } from '../src/animation/face/mouthShapes';
import { faceControlInfo } from '../src/animation/face/faceControls';
import { parseDialogue } from '../src/audio/dialogue/dialogueData';
import { DialogueNode } from '../src/core/scene/nodes/dialogueNode';
import { Node } from '../src/core/scene/nodes/node';
import { AudioManager } from '../src/audio/audioManager';
import { captionStore, parseCaptionSettings } from '../src/audio/captions';

/**
 * Lip sync: a line's mouth shapes, timed (as Studio bakes them from its voice), become visemes with a short blend at
 * each change; a Dialogue node has its speaker's face say each line, or open the jaw with the voice where the line
 * was never baked, and the face lets go when the line ends.
 */

describe('mouth shapes', () => {
    it('are each made of visemes', () => {
        for (const shape of MOUTH_SHAPES)
            for (const control of Object.keys(MOUTH_SHAPE_VISEMES[shape])) expect(faceControlInfo(control)?.group, control).toBe('visemes');
        expect(MOUTH_SHAPE_VISEMES.X).toEqual({});
    });

    it('are joined from cues: one span per run of a shape, gaps and the start at rest', () => {
        const m = mouthFromCues([
            { start: 0.2, end: 0.3, value: 'A' }, { start: 0.3, end: 0.4, value: 'A' }, { start: 0.4, end: 0.6, value: 'D' },
            { start: 0.8, end: 0.9, value: 'F' }, { start: 0.9, end: 1, value: 'Q' },
        ], { voice: 'v.wav#hi', words: 'Hi' });
        expect(m).toEqual({ shapes: 'XADXF', times: [0, 0.2, 0.4, 0.6, 0.8, 0.9], voice: 'v.wav#hi', words: 'Hi' });
        expect(mouthFromCues([])).toEqual({ shapes: '', times: [] });
    });

    it('are read back from saved data, dropping what is not one', () => {
        expect(parseLineMouth({ shapes: 'XAD', times: [0, 0.2, 0.4, 0.6] })).toEqual({ shapes: 'XAD', times: [0, 0.2, 0.4, 0.6] });
        expect(parseLineMouth({ shapes: 'XA', times: [0, 0.2] })).toBeUndefined();          // one time short
        expect(parseLineMouth({ shapes: 'AD', times: [0, 0.4, 0.2] })).toBeUndefined();     // out of order
        expect(parseLineMouth(null)).toBeUndefined();
        const d = parseDialogue({ lines: [{ id: 'a', mouth: { shapes: 'D', times: [0, 1] } }, { id: 'b', mouth: 'nope' }] });
        expect(d.lines[0].mouth).toEqual({ shapes: 'D', times: [0, 1] });
        expect(d.lines[1]).not.toHaveProperty('mouth');
    });

    it('give the visemes at a time, blended across a change of shape', () => {
        const m = { shapes: 'AD', times: [0, 0.5, 1] };
        expect(Object.fromEntries(mouthAt(m, 0.2))).toEqual({ viseme_PP: 1 });
        expect(Object.fromEntries(mouthAt(m, 0.8))).toEqual({ viseme_aa: 1 });
        const at = mouthAt(m, 0.5);
        expect(at.get('viseme_PP')! + at.get('viseme_aa')!).toBeCloseTo(1);
        expect(at.get('viseme_aa')).toBeCloseTo(0.5, 1);
        expect(mouthAt(m, 1.2).size).toBe(0);
        expect(mouthAt({ shapes: 'X', times: [0, 1] }, 0.5).size).toBe(0);
    });
});

describe('a Dialogue node saying its lines', () => {
    let now = 0;
    const voices = new Map<number, { alive: boolean; seek: number }>();
    let level = 0;
    beforeEach(() => {
        now = 0; voices.clear(); level = 0;
        captionStore.setClock(() => now);
        captionStore.settings = { ...parseCaptionSettings({}), enabled: false };
        vi.spyOn(performance, 'now').mockImplementation(() => now * 1000);
        const sound = {
            duration: 1, slices: [],
            voiceAlive: (id: number) => !!voices.get(id)?.alive,
            seek: (id: number) => voices.get(id)?.seek ?? 0,
            voiceLevel: () => level,
            stopVoice: (id: number) => { const v = voices.get(id); if (v) v.alive = false; },
        };
        vi.spyOn(AudioManager.Instance, 'getSound').mockImplementation(((id: string) => (id ? sound : undefined)) as any);
        let next = 1;
        vi.spyOn(AudioManager.Instance, 'playAt').mockImplementation((() => { const id = next++; voices.set(id, { alive: true, seek: 0 }); return id; }) as any);
    });
    afterEach(() => { vi.restoreAllMocks(); captionStore.clear(); });

    /** A scene: a speaker named Mara with a face that records what it is told to say, and a Dialogue node beside her. */
    function scene(lines: object[]) {
        const root = new Node('Town');
        const mara = new Node('Mara');
        const said: (Record<string, number> | null)[] = [];
        // Her face as the Dialogue node finds it: through Node.faceControllerOf, which a script's own `face` member
        // cannot hide (Node.face reads it too).
        const face = { setSpeech: (m: Map<string, number> | null) => said.push(m ? Object.fromEntries(m) : null) };
        const real = Node.faceControllerOf;
        vi.spyOn(Node, 'faceControllerOf').mockImplementation((n: Node) => (n === mara ? face as any : real(n)));
        const talk = new DialogueNode('Talk', { spatial: false, dialogue: { speakers: [{ id: 'm', name: 'Mara', color: '#ff0000', node: 'Mara' }], lines: lines as any } });
        root.addChild(mara); root.addChild(talk);
        return { talk, said };
    }
    const step = (talk: DialogueNode, seconds: number) => {
        for (let t = 0; t < seconds - 1e-9; t += 0.05) { now += 0.05; const v = voices.get(1); if (v) v.seek += 0.05; talk.frame(false); }
    };

    it('has the speaker\'s face say a baked line, and lets go when it ends', () => {
        const { talk, said } = scene([{ id: 'l', speaker: 'm', text: 'Ah', sampleId: 'v.wav', mouth: { shapes: 'XD', times: [0, 0.2, 1] } }]);
        talk.frame(false);
        talk.play();
        step(talk, 0.5);
        expect(said.at(-1)).toEqual({ viseme_aa: 1 });
        expect(said.some(s => s && Object.keys(s).length === 0)).toBe(true);    // at rest before the shape
        voices.get(1)!.alive = false;
        step(talk, 2.5);
        expect(said.at(-1)).toBeNull();
    });

    it('opens the jaw with the voice on a line never baked, or baked from another voice', () => {
        const stale = scene([{ id: 'l', speaker: 'm', text: 'Ah', sampleId: 'v.wav', mouth: { shapes: 'D', times: [0, 1], voice: 'other.wav' } }]);
        stale.talk.frame(false);
        stale.talk.play();
        level = 0;
        step(stale.talk, 0.1);
        expect(stale.said.at(-1)).toEqual({});
        stale.talk.stop();
        voices.clear();

        const { talk, said } = scene([{ id: 'l', speaker: 'm', text: 'Ah', sampleId: 'v.wav' }]);
        talk.frame(false);
        talk.play();
        level = 0.4;
        step(talk, 0.1);
        expect(said.at(-1)!.viseme_aa).toBeGreaterThan(0.5);
        level = 0;
        step(talk, 0.1);
        expect(said.at(-1)).toEqual({});
    });
});
