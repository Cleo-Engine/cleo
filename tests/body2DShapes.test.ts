import { describe, it, expect } from 'vitest';
import './helpers/features';
import { Scene } from '../src/core/scene/scene';
import { Body2DNode } from '../src/core/scene/nodes/body2DNode';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';

// A Collider 2D's outline: a box by default (and saved as before, with no shape fields), or a circle, capsule or
// polygon that turns and scales with its node. What the world makes of them is tests/physics2dShapes.test.ts.

async function roundTrip(node: Body2DNode): Promise<Body2DNode> {
    const root = new Scene().root;
    parseNodeJson(root, JSON.parse(JSON.stringify(await node.serialize())));
    return root.children[0] as Body2DNode;
}

describe('Collider 2D shapes', () => {
    it('saves a box as before, with no shape fields', async () => {
        const box = new Body2DNode('Box', [3, 1]);
        const json = await box.serialize() as { body2D: Record<string, unknown> };
        expect(Object.keys(json.body2D).sort()).toEqual(['kind', 'size']);
        expect((await roundTrip(box)).shape).toBe('box');
    });

    it('saves and loads a circle, a capsule and a polygon', async () => {
        const ball = new Body2DNode('Ball');
        ball.shape = 'circle';
        ball.radius = 0.75;
        const back = await roundTrip(ball);
        expect([back.shape, back.radius]).toEqual(['circle', 0.75]);

        const pill = new Body2DNode('Pill', [1, 3]);
        pill.shape = 'capsule';
        const pillBack = await roundTrip(pill);
        expect([pillBack.shape, pillBack.size]).toEqual(['capsule', [1, 3]]);

        const rock = new Body2DNode('Rock');
        rock.shape = 'polygon';
        rock.points = [-1, 0, 1, 0, 0.5, 1, -0.5, 1];
        expect((await roundTrip(rock)).points).toEqual([-1, 0, 1, 0, 0.5, 1, -0.5, 1]);
    });

    it('loads an unknown shape or broken points as a box and its default corners', () => {
        const root = new Scene().root;
        parseNodeJson(root, { type: 'body2D', name: 'Odd', id: 'odd', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], children: [],
            body2D: { size: [2, 1], kind: 'solid', shape: 'star', points: [0, 0, 'x'] } });
        const odd = root.children[0] as Body2DNode;
        expect(odd.shape).toBe('box');
        expect(odd.points).toHaveLength(8);
    });

    it("meets a polygon's hull, and its box's corners when it has too few points", () => {
        const n = new Body2DNode('Poly');
        n.shape = 'polygon';
        // A corner pushed inward is left out.
        n.points = [-1, -1, 1, -1, 0, -0.5, 1, 1, -1, 1];
        expect(n.outline().length / 2).toBe(4);
        n.points = [0, 0, 1, 0];
        n.size = [2, 2];
        expect(n.outline()).toEqual([-1, -1, 1, -1, 1, 1, -1, 1]);
    });

    it('turns, scales and moves its outline with the node, and its bounds with it', () => {
        const scene = new Scene();
        const n = new Body2DNode('Pill', [1, 3]);
        n.shape = 'capsule';
        n.setPosition([10, 5, 0]);
        n.setRotation([0, 0, 90]);
        n.setScale([2, 2, 1]);
        scene.addNode(n);
        scene.root.updateTransforms(null);
        const b = n.bounds();
        // Lying down, twice the size: 6 long and 2 high, less the 12-gon's flats (sin 75, cos 15 of the radius).
        expect(b[2] - b[0]).toBeCloseTo(4 * (1 + 0.5 * Math.sin(75 * Math.PI / 180)), 6);
        expect(b[3] - b[1]).toBeCloseTo(2 * Math.cos(15 * Math.PI / 180), 6);
        expect((b[0] + b[2]) / 2).toBeCloseTo(10, 6);
        const v1 = n.worldOutline().version;
        expect(n.worldOutline().version).toBe(v1);
        n.size = [1, 4];
        expect(n.worldOutline().version).toBe(v1 + 1);
    });

    it('lets only a box fall: a shaped collider with mass stays where it is put', () => {
        const n = new Body2DNode('Ball');
        n.mass = 1;
        expect(n.isDynamic).toBe(true);
        n.shape = 'circle';
        expect(n.isDynamic).toBe(false);
        expect(n.isShaped).toBe(true);
    });
});
