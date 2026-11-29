import { describe, it, expect, afterEach } from 'vitest';
import { Scene } from '../src/core/scene/scene';
import { Node } from '../src/core/scene/nodes/node';
import { CharacterNode } from '../src/core/scene/nodes/characterNode';
import { ControllerNode } from '../src/core/scene/nodes/controllerNode';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';
import { clearTemplates, registerTemplates } from '../src/core/scene/templates';
import { parseSequence } from '../src/sequencer/parse';
import { readControlledId, upgradeControlJson } from '../src/core/scene/nodes/controlLegacy';
import '../src/cleo';

// "possess" became "control" (player contract 58). Scenes, templates and sequences saved before then carry the old
// spellings, and nothing about a miss is loud: a controller that lost its target just drives nothing. Every reader
// of the old keys is pinned here.

const transform = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };

/** A Character and the Controller driving it, as saved before the rename. */
function legacyPair(): any {
    return {
        id: 'root-1', name: 'Hero', type: 'node', ...transform,
        children: [
            { id: 'char-1', name: 'Character', type: 'character', ...transform, children: [], driveWhenUnpossessed: true },
            { id: 'ctrl-1', name: 'Brain', type: 'controller', ...transform, children: [],
              possessedId: 'char-1', aimSource: 'possessed', controlSource: 'ai' },
        ],
    };
}

afterEach(() => clearTemplates());

describe('control data saved before the rename', () => {
    it('loads a controller that names its target by possessedId and aims from the possessed rig', async () => {
        const scene = new Scene();
        parseNodeJson(scene.root, legacyPair());
        const controller = scene.getNodesByName('Brain')[0] as ControllerNode;
        const character = scene.getNodesByName('Character')[0] as CharacterNode;
        expect(controller.controlledId).toBe('char-1');
        expect(controller.aimSource).toBe('controlled');
        expect(character.driveWithoutController).toBe(true);
        scene.start();
        expect(controller.controlled).toBe(character);
        expect(character.controller).toBe(controller);

        // And writes only the new names back.
        const json = await (scene.root.children[0] as Node).serialize();
        const text = JSON.stringify(json);
        expect(text).not.toMatch(/possess|Unpossessed/);
        const saved = json.children.find((c: any) => c.type === 'controller');
        expect(saved.controlledId).toBe('char-1');
        expect(saved.aimSource).toBe('controlled');
        expect(json.children.find((c: any) => c.type === 'character').driveWithoutController).toBe(true);
    });

    it('loads a 2D body saved with driveWhenUnpossessed', () => {
        const scene = new Scene();
        parseNodeJson(scene.root, {
            id: 'b', name: 'Body', type: 'characterBody2D', ...transform, children: [],
            characterBody2D: { size: [1, 1], driveWhenUnpossessed: true },
        });
        expect((scene.getNodesByName('Body')[0] as any).driveWithoutController).toBe(true);
    });

    it('gives each copy of an old template its own character', () => {
        // The id remap runs on the saved JSON before it is parsed: without the old key in its list, every copy's
        // controller would point at the first copy's character, and a crowd would move as one.
        registerTemplates([{ id: 'tpl-hero', name: 'Hero', node: legacyPair() }]);
        const scene = new Scene();
        scene.start();
        const a = scene.instantiate('Hero')!;
        const b = scene.instantiate('Hero')!;
        const ctrlOf = (root: Node) => root.children.find(c => c instanceof ControllerNode) as ControllerNode;
        const charOf = (root: Node) => root.children.find(c => c instanceof CharacterNode) as CharacterNode;
        expect(ctrlOf(a).controlledId).toBe(charOf(a).id);
        expect(ctrlOf(b).controlledId).toBe(charOf(b).id);
        expect(charOf(a).id).not.toBe(charOf(b).id);
    });

    it('reads a Sequencer possess track as a control track', () => {
        const seq = parseSequence({
            version: 1, name: 'Cut', duration: 10, fps: 30, clock: 'game', loop: false,
            slots: [{ id: 'pc', name: 'PC' }, { id: 'hero', name: 'Hero' }],
            tracks: [{ id: 't1', type: 'possess', slot: 'pc', sections: [{ id: 's1', start: 1, end: 4, pawn: 'hero' }] }],
        });
        expect(seq.tracks).toHaveLength(1);
        expect(seq.tracks[0]).toMatchObject({ type: 'control', slot: 'pc', sections: [{ id: 's1', controlled: 'hero' }] });
    });

    it('upgrades a whole subtree of JSON in place', () => {
        const json = upgradeControlJson(legacyPair());
        expect(JSON.stringify(json)).not.toMatch(/possess|Unpossessed/);
        expect(readControlledId(json.children[1])).toBe('char-1');
        expect(json.children[1].aimSource).toBe('controlled');
        expect(json.children[0].driveWithoutController).toBe(true);
        // A new key wins over an old one on the same node.
        expect(readControlledId({ controlledId: 'new', possessedId: 'old' })).toBe('new');
    });
});
