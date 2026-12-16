import { describe, it, expect, afterEach } from 'vitest';
import './helpers/features';
import { parseRichText, richTextPlain } from '../src/core/scene/nodes/ui/uiRichText';
import {
    formatNumber, inputLabel, inputLabelKey, isRTL, matchUILocale, pseudoLocalize, resetUILocale, setUIHostLocale, setUILocale,
    setUIStrings, setUITextScale, translate, uiLocale, uiStringsVersion, uiTextScale,
} from '../src/core/scene/nodes/ui/uiStrings';
import { UITextNode } from '../src/core/scene/nodes/ui/uiContent';
import { UIButtonNode, UIKeyCaptureNode } from '../src/core/scene/nodes/ui/uiWidgets';
import { InputSystem } from '../src/input/inputSystem';
import { resetScriptModules } from '../src/core/scripting/scriptRuntime';
import { getChannel, UI_CHANNEL } from '../src/core/events/hub';
import type { BindingSource } from '../src/input/inputSources';
import '../src/cleo';

// Round 8: rich text, string tables in every language, the player's text size, and rebinding keys from an application's
// menu.

const TABLES = {
    locales: ['en', 'fr', 'ar'],
    rtl: ['ar'],
    entries: {
        greeting: { en: 'Hello, {name}', fr: 'Bonjour, {name}' },
        'coins.one': { en: '{count} coin', fr: '{count} pièce' },
        'coins.other': { en: '{count} coins', fr: '{count} pièces' },
        onlyEnglish: { en: 'Only in English' },
        Resume: { en: 'Resume', fr: 'Reprendre' },
    },
};

afterEach(() => {
    setUIHostLocale('');
    setUIStrings(null);
    setUITextScale(1);
    InputSystem.instance.cancelRebind();
    InputSystem.instance.setMap(undefined);
});

describe('rich text', () => {
    it('reads the allow-listed tags into styled runs', () => {
        const runs = parseRichText('a <b>bold <i>both</i></b> <color=#ff0000>red</color><br><size=150%>big</size>');
        expect(runs.map(r => r.text)).toEqual(['a ', 'bold ', 'both', ' ', 'red', '', 'big']);
        expect(runs[2]).toMatchObject({ bold: true, italic: true });
        expect(runs[4].color).toBe('#ff0000');
        expect(runs[5].br).toBe(true);
        expect(runs[6].size).toBe('150%');
    });

    it('shows anything else as written, so a name with a < in it is safe', () => {
        expect(richTextPlain('<script>x</script> <color=red>a</color> 1 < 2')).toBe('<script>x</script> <color=red>a</color> 1 < 2');
        expect(parseRichText('<img src=x onerror=y>')).toEqual([{ text: '<img src=x onerror=y>' }]);
    });

    it('takes theme tokens as colours and an action as a key cap of its own', () => {
        const runs = parseRichText('Press <action=Jump> <color=$accent>now</color>');
        expect(runs[1]).toEqual({ text: '', action: 'Jump' });
        expect(runs[3].color).toBe('$accent');
        expect(richTextPlain('Press <action=Jump>')).toBe('Press [Jump]');
    });
});

describe('string tables', () => {
    it('translates a key with its parameters in the current locale, falling back to the default', () => {
        setUIStrings(TABLES);
        expect(uiLocale()).toBe('en');
        expect(translate('greeting', { name: 'Ada' })).toBe('Hello, Ada');
        setUILocale('fr');
        expect(translate('greeting', { name: 'Ada' })).toBe('Bonjour, Ada');
        expect(translate('onlyEnglish')).toBe('Only in English');
        expect(translate('missing', undefined, 'as written')).toBe('as written');
        expect(translate('missing')).toBe('missing');
    });

    it('picks the plural form for count the language\'s way', () => {
        setUIStrings(TABLES);
        expect(translate('coins', { count: 1 })).toBe('1 coin');
        expect(translate('coins', { count: 3 })).toBe('3 coins');
        setUILocale('fr');
        // French counts 0 as one.
        expect(translate('coins', { count: 0 })).toBe('0 pièce');
    });

    it('pseudo-localizes every string, keeping its parameters and tags', () => {
        setUIStrings(TABLES);
        setUILocale('pseudo');
        const out = translate('greeting', { name: 'Ada' });
        expect(out.startsWith('[Hé')).toBe(true);
        expect(out).toContain('Ada');
        expect(pseudoLocalize('<color=#fff>on</color> {count}')).toMatch(/^\[<color=#fff>öñ<\/color> \{count\}~+\]$/);
    });

    it('knows which locales run right to left, and matches the player\'s languages', () => {
        setUIStrings({ ...TABLES, locales: ['en', 'pt', 'ar'] });
        expect(isRTL('ar')).toBe(true);
        expect(isRTL('en')).toBe(false);
        expect(matchUILocale(['pt-BR', 'en'])).toBe('pt');
        expect(matchUILocale(['de'])).toBe('en');
    });

    it('writes numbers the locale\'s way', () => {
        setUIStrings({ locales: ['de'] });
        expect(formatNumber(1234.5)).toBe('1.234,5');
    });

    it('starts a play session in the host\'s locale, whatever a script chose', () => {
        setUIStrings(TABLES);
        setUIHostLocale('fr');
        expect(uiLocale()).toBe('fr');
        setUILocale('ar');
        resetScriptModules();
        expect(uiLocale()).toBe('fr');
        setUIHostLocale('xx');
        expect(uiLocale()).toBe('en');
        resetUILocale();
        expect(uiLocale()).toBe('en');
    });

    it('moves its version with the tables, the locale and the text size', () => {
        const v = uiStringsVersion();
        setUIStrings(TABLES);
        setUILocale('fr');
        setUITextScale(1.5);
        expect(uiStringsVersion()).toBe(v + 3);
        setUITextScale(9);
        expect(uiTextScale()).toBe(3);
    });
});

describe('a Text and a Button in the player\'s language', () => {
    it('shows its key\'s text, or its own when the table has none', () => {
        setUIStrings(TABLES);
        const t = new UITextNode('t');
        t.text = 'Hi';
        expect(t.displayText).toBe('Hi');
        t.textKey = 'greeting';
        setUILocale('fr');
        expect(t.displayText).toBe('Bonjour, {name}');
        t.textKey = 'gone';
        expect(t.displayText).toBe('Hi');
        const b = new UIButtonNode('b');
        b.label = 'Resume';
        expect(b.displayLabel).toBe('Reprendre');
    });

    it('fills its key placeholders from its params, in whatever language is on', () => {
        setUIStrings(TABLES);
        const t = new UITextNode('t');
        t.textKey = 'coins';
        t.textParams = { count: 1 };
        expect(t.displayText).toBe('1 coin');
        const rev = t.revision;
        t.textParams = { count: 1 };
        expect(t.revision).toBe(rev);
        t.textParams = { count: 3 };
        expect(t.revision).toBeGreaterThan(rev);
        expect(t.displayText).toBe('3 coins');
        setUILocale('fr');
        expect(t.displayText).toBe('3 pièces');
        t.textKey = 'greeting';
        t.textParams = { name: 'Ada', bad: {} as unknown as string };
        expect(t.displayText).toBe('Bonjour, Ada');
        expect(t.textParams).toEqual({ name: 'Ada' });
        t.textParams = null;
        expect(t.displayText).toBe('Bonjour, {name}');
    });

    it('saves its text fields only when set, and reads them back', async () => {
        const t = new UITextNode('t');
        const plain = (await t.serialize()).ui;
        expect(plain.textKey).toBeUndefined();
        expect(plain.overflow).toBeUndefined();
        t.textKey = 'greeting';
        t.textParams = { name: 'Ada', count: 2 };
        t.richText = true;
        t.overflow = 'ellipsis';
        t.maxLines = 2;
        t.shrinkToFit = true;
        t.minFontSize = 10;
        t.announce = true;
        const json = await t.serialize();
        const back = new UITextNode('back');
        (back as any)._parsePayload(json.ui);
        expect([back.textKey, back.richText, back.overflow, back.maxLines, back.shrinkToFit, back.minFontSize, back.announce])
            .toEqual(['greeting', true, 'ellipsis', 2, true, 10, true]);
        expect(back.textParams).toEqual({ name: 'Ada', count: 2 });
        expect(plain.textParams).toBeUndefined();
    });
});

describe('rebinding', () => {
    const input = () => InputSystem.instance;

    it('replaces the binding of the new source\'s device, keeping the others and every map\'s state', () => {
        input().setMap(undefined);
        input().disableMap('Gameplay');
        const v = input().bindingsVersion;
        expect(input().rebind('Jump', { device: 'key', code: 'KeyJ' })).toBe(true);
        expect(input().bindingFor('Jump', { device: 'keyboard' })).toEqual({ device: 'key', code: 'KeyJ' });
        expect(input().bindingFor('Jump', { device: 'gamepad' })).toEqual({ device: 'gamepad', button: 'a' });
        expect(input().isMapEnabled('Gameplay')).toBe(false);
        expect(input().bindingsVersion).toBeGreaterThan(v);
        expect(input().rebind('Nope', { device: 'key', code: 'KeyJ' })).toBe(false);
    });

    it('rebinds one part of a Move, adds a slot that is not there, and resets to the authored map', () => {
        input().setMap(undefined);
        input().rebind('Move', { device: 'key', code: 'KeyI' }, { part: 'up' });
        expect(input().bindingFor('Move', { part: 'up', device: 'keyboard' })).toEqual({ device: 'key', code: 'KeyI' });
        expect(input().bindingFor('Move', { part: 'up', device: 'keyboard', slot: 1 })).toEqual({ device: 'key', code: 'ArrowUp' });
        input().rebind('Jump', { device: 'key', code: 'KeyK' }, { slot: 1 });
        expect(input().bindingFor('Jump', { device: 'keyboard', slot: 1 })).toEqual({ device: 'key', code: 'KeyK' });
        input().resetBindings();
        expect(input().bindingFor('Move', { part: 'up', device: 'keyboard' })).toEqual({ device: 'key', code: 'KeyW' });
        expect(input().bindingFor('Jump', { device: 'keyboard', slot: 1 })).toBeNull();
    });

    it('a new play session starts from the authored bindings', () => {
        input().setMap(undefined);
        input().rebind('Jump', { device: 'key', code: 'KeyJ' });
        resetScriptModules();
        expect(input().bindingFor('Jump', { device: 'keyboard' })).toEqual({ device: 'key', code: 'Space' });
    });
});

describe('the name of a key', () => {
    it('reads in the language of the player when the strings name it, and as itself otherwise', () => {
        const shift: BindingSource = { device: 'key', code: 'ShiftLeft' };
        const fire: BindingSource = { device: 'mouse', button: 'left' };
        expect([inputLabelKey(shift), inputLabelKey(fire), inputLabelKey({ device: 'gamepad', button: 'a' })])
            .toEqual(['input.key.ShiftLeft', 'input.mouse.left', 'input.gamepad.a']);
        setUIStrings({ locales: ['en', 'es'], entries: { 'input.key.ShiftLeft': { es: 'Mayús izq.' } } });
        setUILocale('en');
        expect([inputLabel(shift), inputLabel(fire)]).toEqual(['Left Shift', 'Left Mouse']);
        setUILocale('es');
        expect([inputLabel(shift), inputLabel(fire)]).toEqual(['Mayús izq.', 'Left Mouse']);
        // A Key Capture shows it so.
        InputSystem.instance.setMap(undefined);
        const key = new UIKeyCaptureNode('k');
        key.action = 'Sprint';
        InputSystem.instance.rebind('Sprint', shift);
        expect(key.displayText).toBe('Mayús izq.');
        InputSystem.instance.resetBindings();
    });
});

describe('a Key Capture', () => {
    const press = (source: BindingSource) => (InputSystem.instance as any)._rebindResolve(source);

    it('shows its binding, waits for the next key, binds it and says so', async () => {
        InputSystem.instance.setMap(undefined);
        const k = new UIKeyCaptureNode('k');
        k.action = 'Jump';
        expect(k.displayText).toBe('Space');
        const heard: unknown[][] = [];
        const off = getChannel(UI_CHANNEL).on('Rebound', (...args: unknown[]) => { heard.push(args); });
        const done = k.capture();
        expect(k.capturing).toBe(true);
        expect(k.displayText).toBe('Press a key');
        press({ device: 'key', code: 'KeyF' });
        expect(await done).toBe(true);
        expect(k.capturing).toBe(false);
        expect(k.displayText).toBe('F');
        expect(heard[0]?.slice(1)).toEqual(['Jump', { device: 'key', code: 'KeyF' }]);
        off?.();
    });

    it('binds nothing when Escape is pressed, or the wait is cancelled', async () => {
        InputSystem.instance.setMap(undefined);
        const k = new UIKeyCaptureNode('k');
        k.action = 'Jump';
        const first = k.capture();
        press({ device: 'key', code: 'Escape' });
        expect(await first).toBe(false);
        const second = k.capture();
        k.cancel();
        expect(await second).toBe(false);
        expect(k.binding).toEqual({ device: 'key', code: 'Space' });
    });

    it('rebinds a pad\'s button for a gamepad row, and saves its fields', async () => {
        InputSystem.instance.setMap(undefined);
        const k = new UIKeyCaptureNode('k');
        k.action = 'Jump';
        k.device = 'gamepad';
        const done = k.capture();
        press({ device: 'gamepad', button: 'b' });
        expect(await done).toBe(true);
        expect(InputSystem.instance.bindingFor('Jump', { device: 'keyboard' })).toEqual({ device: 'key', code: 'Space' });
        expect(k.displayText).toBe('B');
        k.part = 'up';
        k.slot = 1;
        const json = await k.serialize();
        const back = new UIKeyCaptureNode('back');
        (back as any)._parsePayload(json.ui);
        expect([back.action, back.device, back.part, back.slot]).toEqual(['Jump', 'gamepad', 'up', 1]);
    });
});
