import { describe, it, expect, afterEach, vi } from 'vitest';
import { Node } from '../src/core/scene/nodes/node';
import { Scene } from '../src/core/scene/scene';
import {
    Events, EventChannel, ANY_EVENT, getChannel, resetScriptChannels, sendEvent, targetListenerCount, hasScriptListeners,
    eventNames, isChannelName,
} from '../src/core/events';
import { GameEvents } from '../src/core/scripting/scriptEvents';
import '../src/cleo';

// Listening to a whole channel ('lights:*') and to several names at once: in the hub, on channels, at nodes.

afterEach(() => { resetScriptChannels(); vi.restoreAllMocks(); });

let n = 0;
const fresh = () => new EventChannel(`w${n++}`);

/** root > mid > leaf, in a started scene. */
function chain() {
    const scene = new Scene();
    const root = new Node('root'), mid = new Node('mid'), leaf = new Node('leaf');
    root.addChild(mid);
    mid.addChild(leaf);
    scene.addNode(root);
    scene.start();
    return { scene, root, mid, leaf };
}

describe('a whole channel', () => {
    it('hears every event of its channel and no other, with the real name', () => {
        const heard: string[] = [];
        Events.on('lights:*', (v: number) => heard.push(`${Events.current!.name}=${v}`));
        Events.emit('lights:Flash', 1);
        Events.emit('lights:Strobe', 2);
        Events.emit('fx:Flash', 3);
        Events.emit('Flash', 4);
        expect(heard).toEqual(['Flash=1', 'Strobe=2']);
    });

    it('runs with the event\'s own listeners by priority, the event\'s own first on a tie', () => {
        const c = fresh();
        const order: string[] = [];
        c.on('*', () => order.push('any 0'));
        c.on('E', () => order.push('own 0'));
        c.on('*', () => order.push('any 5'), { priority: 5 });
        c.on('E', () => order.push('own -1'), { priority: -1 });
        c.on('E', () => order.push('own 5'), { priority: 5 });
        c.emit('E');
        expect(order).toEqual(['own 5', 'any 5', 'own 0', 'any 0', 'own -1']);
    });

    it('once, where and stopImmediatePropagation behave as for a named listener', () => {
        const c = fresh();
        const heard: string[] = [];
        c.on('*', () => heard.push('once'), { once: true });
        c.on('*', (p: { team: string }) => heard.push(`red ${Events.current!.name}`), { where: { team: 'red' } });
        c.emit('A', { team: 'blue' });
        c.emit('B', { team: 'red' });
        expect(heard).toEqual(['once', 'red B']);
        c.on('Stop', () => { Events.current!.stopImmediatePropagation(); }, { priority: 10 });
        c.emit('Stop', { team: 'red' });
        expect(heard).toEqual(['once', 'red B']);
    });

    it('counts towards hasListeners, and goes away cleanly', () => {
        const c = fresh();
        expect(c.hasListeners('Anything')).toBe(false);
        const off = c.on('*', () => undefined);
        expect(c.hasListeners('Anything')).toBe(true);
        expect(c.hasListeners('*')).toBe(true);
        expect(c.listeners.wild).toBe(1);
        off();
        expect(c.hasListeners('Anything')).toBe(false);
        expect(c.listeners.wild).toBe(0);
        expect(c.listeners.count()).toBe(0);
    });

    it('is never sent: every way to send refuses it', () => {
        const c = getChannel('nosend');
        c.on('*', () => undefined);
        expect(() => Events.emit('nosend:*')).toThrow(/cannot be sent/);
        expect(() => Events.emit('*')).toThrow(/cannot be sent/);
        expect(() => c.emit('*')).toThrow(/cannot be sent/);
        expect(() => c.emitOne('*', 1)).toThrow(/cannot be sent/);
        expect(() => c.fire('*', [], null)).toThrow(/cannot be sent/);
        expect(() => c.publish('*')).toThrow(/cannot be sent/);
        expect(() => c.post('*')).toThrow(/cannot be sent/);
        expect(() => Events.post('nosend:*')).toThrow(/cannot be sent/);
        expect(() => sendEvent('nosend:*', [], null)).toThrow(/cannot be sent/);
        expect(() => GameEvents.emit('nosend:*')).toThrow(/cannot be sent/);
        const { leaf } = chain();
        expect(() => leaf.dispatchEvent('nosend:*')).toThrow(/cannot be sent/);
        // The name is still a name elsewhere: only the whole of it is the wildcard.
        const heard: string[] = [];
        c.on('a*b', () => heard.push('a*b'));
        c.emit('a*b');
        expect(heard).toEqual(['a*b']);
    });

    it('hears deferred and awaited events too', async () => {
        const c = fresh();
        const heard: string[] = [];
        c.on('*', async () => { heard.push(`any ${Events.current?.name ?? '?'}`); });
        c.on('Later', () => heard.push('own'), { priority: 1 });
        c.post('Later');
        expect(heard).toEqual([]);
        c.flush();
        expect(heard).toEqual(['own', 'any Later']);
        await c.emitAsync('Awaited');
        expect(heard).toEqual(['own', 'any Later', 'any Awaited']);
    });

    it('a listener added or removed during an event follows the list rules', () => {
        const c = fresh();
        const heard: string[] = [];
        let offB: () => void = () => undefined;
        c.on('E', () => { heard.push('a'); c.on('*', () => heard.push('late')); offB(); });
        offB = c.on('*', () => heard.push('b'));
        c.emit('E');
        expect(heard).toEqual(['a']);
        c.emit('E');
        expect(heard).toEqual(['a', 'a', 'late']);
    });
});

describe('several names at once', () => {
    it('subscribe to each, once per name, and one function stops them all', () => {
        const heard: string[] = [];
        const off = Events.on(['lights:Flash', 'fx:Flash', 'lights:Flash'], () => heard.push(Events.current!.qualifiedName));
        Events.emit('lights:Flash');
        Events.emit('fx:Flash');
        expect(heard).toEqual(['lights:Flash', 'fx:Flash']);
        off();
        Events.emit('lights:Flash');
        Events.emit('fx:Flash');
        expect(heard).toHaveLength(2);
        expect(hasScriptListeners()).toBe(false);
    });

    it('once is per name, off takes a list, and an empty list is refused', () => {
        const heard: string[] = [];
        Events.once(['A', 'B'], () => heard.push(Events.current!.name));
        Events.emit('A'); Events.emit('A'); Events.emit('B'); Events.emit('B');
        expect(heard).toEqual(['A', 'B']);
        const fn = () => heard.push('x');
        Events.on(['C', 'D'], fn);
        expect(Events.off(['C', 'D'], fn)).toBe(true);
        Events.emit('C');
        expect(heard).toEqual(['A', 'B']);
        expect(() => Events.on([], fn)).toThrow(/empty list/);
        expect(eventNames(['x', 'x', 'y'])).toEqual(['x', 'y']);
    });

    it('GameEvents and this.listen take lists too', () => {
        const heard: unknown[] = [];
        const off = GameEvents.on(['Won', 'quest:Won'], p => heard.push(p));
        GameEvents.emit('Won', 1);
        GameEvents.emit('quest:Won', 2);
        off();
        const { root, scene } = chain();
        root.listen(['A', 'combat:*'], p => heard.push(p));
        Events.emit('A', 3);
        Events.emit('combat:Hit', 4);
        expect(heard).toEqual([1, 2, 3, 4]);
        root.despawn();
        Events.emit('combat:Hit', 5);
        expect(heard).toEqual([1, 2, 3, 4]);
        scene.dispose();
    });
});

describe('at a node', () => {
    it('a wildcard listener hears capture, target, bubble and descend', () => {
        const { root, mid, leaf } = chain();
        const order: string[] = [];
        root.addEventListener('hits:*', () => order.push(`root ${Events.current!.phase} ${Events.current!.name}`), { capture: true });
        mid.addEventListener('hits:*', () => order.push(`mid ${Events.current!.phase} ${Events.current!.name}`));
        leaf.addEventListener('hits:*', () => order.push(`leaf ${Events.current!.phase} ${Events.current!.name}`));
        leaf.dispatchEvent('hits:Punch');
        expect(order).toEqual(['root capture Punch', 'leaf target Punch', 'mid bubble Punch']);
        order.length = 0;
        mid.sendEvent('hits:Order', [], { down: true });
        expect(order).toEqual(['mid target Order', 'leaf descend Order']);
    });

    it('is counted per channel, and the counts go back to 0', () => {
        const { leaf, mid, scene } = chain();
        const before = targetListenerCount('hits2');
        const off = leaf.addEventListener(['hits2:*', 'hits2:Punch'], () => undefined);
        expect(targetListenerCount('hits2', 'Kick')).toBe(1);
        expect(targetListenerCount('hits2', 'Punch')).toBe(2);
        expect(getChannel('hits2').hasListeners('Kick')).toBe(true);
        const heard: string[] = [];
        mid.addEventListener('hits2:*', () => heard.push(Events.current!.name));
        leaf.dispatchEvent('hits2:Kick');
        expect(heard).toEqual(['Kick']);
        off();
        expect(leaf.removeEventListener(['hits2:*'], () => undefined)).toBe(false);
        expect(targetListenerCount('hits2', 'Kick')).toBe(1);
        scene.dispose();
        expect(targetListenerCount('hits2')).toBe(before);
        expect(getChannel('hits2').hasListeners('Kick')).toBe(false);
    });
});

describe('routes', () => {
    it('forward a whole channel, each event under its own name or one name', () => {
        const heard: string[] = [];
        Events.on('stage:*', () => heard.push(`stage ${Events.current!.name}`));
        Events.on('log:Light', () => heard.push('log'));
        Events.route('lights:*', 'stage:*');
        Events.route('lights:*', 'log:Light');
        Events.emit('lights:Flash');
        Events.emit('lights:Dim');
        expect(heard).toEqual(['stage Flash', 'log', 'stage Dim', 'log']);
    });

    it('refuse a named event to a whole channel, and a channel onto itself', () => {
        expect(() => Events.route('lights:Flash', 'stage:*')).toThrow(/only a whole channel/);
        expect(() => Events.route('lights:*', 'lights:Other')).toThrow(/onto itself/);
    });
});

describe('helpers', () => {
    it('isChannelName and ANY_EVENT', () => {
        expect(ANY_EVENT).toBe('*');
        expect(isChannelName('lights')).toBe(true);
        expect(isChannelName('two words')).toBe(false);
        expect(isChannelName('')).toBe(false);
    });
});
