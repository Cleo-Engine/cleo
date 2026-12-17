import { afterEach, describe, expect, it, vi } from 'vitest';
import './helpers/features';
import { CleoEngine } from '../src/core/engine';
import { Events } from '../src/core/events/hub';
import { Scene } from '../src/core/scene/scene';
import { Node } from '../src/core/scene/nodes/node';
import { Body2DNode } from '../src/core/scene/nodes/body2DNode';
import { Camera2DNode } from '../src/core/scene/nodes/camera2DNode';

afterEach(() => {
    CleoEngine.instance?.shutdown();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('frame order', () => {
    it('brackets the headless simulation, gates gameplay delivery and hands physics the next scale', async () => {
        const engine = new CleoEngine({ headless: true, physics: { backend: 'cannon' } });
        await engine.initialize();
        const trace: string[] = [];
        const scene = new Scene();
        const player = new Node('Player'), camera = new Camera2DNode('Camera');
        scene.root.addChild(player);
        scene.root.addChild(new Body2DNode('Body'));
        scene.root.addChild(camera);
        engine.setScene(scene);
        vi.spyOn(engine.input, 'beginFrame').mockImplementation(dt => { trace.push('input ' + dt); });
        vi.spyOn(engine.input, 'endFrame').mockImplementation(() => { trace.push('end'); });
        vi.spyOn(engine.physics, 'update').mockImplementation(dt => { trace.push('physics ' + dt); });
        vi.spyOn(engine.physics, 'endFrame').mockImplementation((_, scale) => { trace.push('handoff ' + scale); });
        vi.spyOn(scene.physics2D!, 'step').mockImplementation(() => { trace.push('2D'); });
        vi.spyOn(camera, 'lateUpdate').mockImplementation(() => { trace.push('camera'); });
        scene.addLateUpdate(() => trace.push('late'));
        player.onUpdate = () => { trace.push('player'); engine.timeScale = 0.5; };
        const offGame = Events.on('frame-test', () => { trace.push('game'); });
        const offState = Events.on('engine:frame-test', () => { trace.push('state'); });
        engine.onUpdate = (_, time) => { trace.push('app ' + time); };
        try {
            engine.isPaused = false;
            Events.post('frame-test');
            Events.post('engine:frame-test');
            engine.stepFrame(0.25);
            expect(trace).toEqual(['input 0.25', 'physics 0.25', 'camera', 'late', 'state', 'handoff 1', 'app 250', 'end']);
            scene.start();
            player.after(0.01, () => trace.push('timer'));
            trace.length = 0;
            engine.isPaused = true;
            Events.post('engine:frame-test');
            engine.stepFrame(0.25);
            expect(trace).toEqual(['input 0.25', 'camera', 'late', 'state', 'app 250', 'end']);
            trace.length = 0;
            engine.isPaused = false;
            engine.timeScale = 2;
            Events.post('engine:frame-test');
            engine.stepFrame(0.25, { render: false });
            expect(trace).toEqual(['input 0.25', 'physics 0.5', 'timer', 'player', 'game', '2D', 'camera',
                'late', 'state', 'handoff 0.5', 'app 750', 'end']);
            trace.length = 0;
            engine.releaseScene();
            engine.stepFrame(0.25);
            expect(trace).toEqual(['input 0.25', 'physics 0.25', 'app 1000', 'end']);
        } finally {
            offGame();
            offState();
            engine.releaseScene();
            scene.dispose();
        }
    });
});
