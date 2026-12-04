import { describe, it, expect, afterEach, vi } from 'vitest';
import './helpers/features';
import { Scene } from '../src/core/scene/scene';
import { UIRootNode } from '../src/core/scene/nodes/ui/uiRoot';
import { UIPanelNode } from '../src/core/scene/nodes/ui/uiContainers';
import { UIButtonNode, UISliderNode, UIToggleNode, UITextInputNode } from '../src/core/scene/nodes/ui/uiWidgets';
import { UIEvents } from '../src/core/scene/nodes/ui/uiEvents';
import { attachScriptFactory } from '../src/core/scene/nodes/nodeScripting';
import { compileScript } from '../src/core/scripting/scriptRuntime';
import { Events, getChannel, resetScriptChannels, UI_CHANNEL } from '../src/core/events';
import { Logger } from '../src/core/logger';
import '../src/cleo';

// Widgets send ui:* events at themselves after their own handler, bubbling up: one controller on a menu's root
// hears every widget under it, with no handler assigned from outside.

const scenes: Scene[] = [];
afterEach(() => { for (const s of scenes.splice(0)) s.dispose(); resetScriptChannels(); vi.restoreAllMocks(); });

/** Menu (root) > Card (panel) > Resume, Quit (buttons), Volume (slider), Subtitles (toggle), Name (text field). */
function menu() {
    const scene = new Scene();
    scenes.push(scene);
    const root = new UIRootNode('Menu');
    const card = new UIPanelNode('Card');
    const resume = new UIButtonNode('Resume');
    const quit = new UIButtonNode('Quit');
    const volume = new UISliderNode('Volume');
    const subtitles = new UIToggleNode('Subtitles');
    const name = new UITextInputNode('Name');
    root.addChild(card);
    for (const widget of [resume, quit, volume, subtitles, name]) card.addChild(widget);
    scene.addNode(root);
    return { scene, root, card, resume, quit, volume, subtitles, name };
}

describe('widget events', () => {
    it('a press is heard at the button and by every ancestor, with the button first', () => {
        const { root, card, resume } = menu();
        const heard: string[] = [];
        root.addEventListener(UIEvents.Pressed, (button: UIButtonNode) => heard.push(`root ${button.name} ${Events.current!.phase}`));
        card.addEventListener(UIEvents.Pressed, (button: UIButtonNode) => heard.push(`card ${button.name}`));
        resume.press();
        expect(heard).toEqual(['card Resume', 'root Resume bubble']);
        expect(Events.current).toBeNull();
    });

    it('runs the button\'s own onPress first, then the event', () => {
        const { root, resume } = menu();
        const order: string[] = [];
        (resume as any).onPress = () => order.push('handler');
        root.addEventListener('ui:Pressed', () => order.push('event'));
        resume.press();
        expect(order).toEqual(['handler', 'event']);
    });

    it('a disabled button sends nothing', () => {
        const { root, resume } = menu();
        let heard = 0;
        root.addEventListener('ui:Pressed', () => heard++);
        resume.disabled = true;
        resume.press();
        expect(heard).toBe(0);
    });

    it('a where filter picks one button by name', () => {
        const { root, resume, quit } = menu();
        const heard: string[] = [];
        root.addEventListener('ui:Pressed', (b: UIButtonNode) => heard.push(b.name), { where: { name: 'Quit' } });
        resume.press();
        quit.press();
        expect(heard).toEqual(['Quit']);
    });

    it('slider, toggle and text field send ValueChanged with the new value, and the field Submitted', () => {
        const { root, volume, subtitles, name } = menu();
        const changes: [string, unknown][] = [];
        const submits: [string, unknown][] = [];
        root.addEventListener('ui:ValueChanged', (w: any, value: unknown) => changes.push([w.name, value]));
        root.addEventListener('ui:Submitted', (w: any, value: unknown) => submits.push([w.name, value]));
        volume.setValueFromFraction(1);
        volume.setValueFromFraction(1);   // no change, no event
        subtitles.toggle();
        name.setValueFromInput('Ana');
        name.submit();
        expect(changes).toEqual([['Volume', 1], ['Subtitles', true], ['Name', 'Ana']]);
        expect(submits).toEqual([['Name', 'Ana']]);
    });

    it('assigning value sends nothing: only the player, or a script acting as them, does', () => {
        const { root, volume, subtitles, name } = menu();
        let heard = 0;
        root.addEventListener('ui:ValueChanged', () => heard++);
        volume.value = 0.9;
        subtitles.checked = true;
        name.value = 'typed by a script';
        expect(heard).toBe(0);
    });

    it('a read-only field neither changes nor sends', () => {
        const { root, name } = menu();
        let heard = 0;
        root.addEventListener('ui:ValueChanged', () => heard++);
        name.readOnly = true;
        name.setValueFromInput('x');
        expect(heard).toBe(0);
    });

    it('a listener that throws is reported, and the press returns', () => {
        const { root, resume } = menu();
        const errors = vi.spyOn(Logger, 'error').mockImplementation(() => {});
        root.addEventListener('ui:Pressed', () => { throw new Error('menu broke'); });
        expect(() => resume.press()).not.toThrow();
        expect(errors).toHaveBeenCalled();
    });

    it('is sent on the ui channel, which delivers deferred events while the game is paused', () => {
        expect(UIEvents.Pressed.startsWith(`${UI_CHANNEL}:`)).toBe(true);
        expect(getChannel(UI_CHANNEL).pausable).toBe(false);
        const { resume } = menu();
        const anywhere: string[] = [];
        Events.on('ui:Pressed', (b: UIButtonNode) => anywhere.push(b.name));
        resume.press();
        expect(anywhere).toEqual(['Resume']);
    });

    it('a press nobody listens to builds no event', () => {
        const { resume } = menu();
        const dispatch = vi.spyOn(getChannel(UI_CHANNEL), 'dispatchAt');
        resume.press();
        expect(dispatch).not.toHaveBeenCalled();
    });
});

describe('a controller script on the root', () => {
    it('hears its buttons through @eventListener with a where filter, with no onPress assigned', () => {
        const { scene, root, resume, quit } = menu();
        attachScriptFactory(root, compileScript(`import { UIRootNode } from 'cleo'
import { eventListener } from 'cleo/decorators'
export default class PauseMenu extends UIRootNode {
  log = []
  @eventListener('ui:Pressed', { where: { name: 'Resume' } }) resume() { this.log.push('resume') }
  @eventListener('ui:Pressed', { where: { name: 'Quit' } }) quit() { this.log.push('quit') }
}`));
        scene.start();
        resume.press();
        quit.press();
        resume.press();
        expect((root as any).log).toEqual(['resume', 'quit', 'resume']);
        expect(Object.prototype.hasOwnProperty.call(resume, 'onPress')).toBe(false);
    });
});
