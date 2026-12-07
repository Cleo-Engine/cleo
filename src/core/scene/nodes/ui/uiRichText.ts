/**
 * Rich text for a Text with `richText` on: a small allow-list of tags, never HTML. What a tag says becomes a run's
 * style; anything that is not one of these tags is shown as written, so a player's name with a `<` in it is safe.
 *
 *   <b>bold</b>  <i>italic</i>  <u>underlined</u>  <s>struck</s>
 *   <color=#ffcc00>gold</color>  <color=$accent>a theme token</color>
 *   <size=24>bigger</size>  <size=150%>half again</size>
 *   <action=Jump>  the key or button bound to an input action, as a key cap
 *   <br>  a line break
 */

export interface RichRun {
    text: string;
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    strike?: boolean;
    /** A CSS colour (`#rrggbb`) or a theme token (`$accent`). */
    color?: string;
    /** Pixels, or a percentage of the text's size (`150%`). */
    size?: string;
    /** An input action whose binding this run shows, as a key cap. */
    action?: string;
    /** A line break. */
    br?: boolean;
}

const TAG = /<(\/?)(b|i|u|s|color|size|action|br)(?:=([^>]{1,64}))?\s*\/?>/gi;
const COLOR = /^(#[0-9a-f]{3,8}|\$[\w-]{1,40})$/i;
const SIZE = /^\d{1,3}(\.\d+)?%?$/;

/** The runs of a rich text, in order. Tags it does not know, or with values it does not take, are shown as text. */
export function parseRichText(source: string): RichRun[] {
    const runs: RichRun[] = [];
    const stack: { tag: string; value?: string }[] = [];
    const current = (): Omit<RichRun, 'text'> => {
        const style: Omit<RichRun, 'text'> = {};
        for (const s of stack) {
            if (s.tag === 'b') style.bold = true;
            else if (s.tag === 'i') style.italic = true;
            else if (s.tag === 'u') style.underline = true;
            else if (s.tag === 's') style.strike = true;
            else if (s.tag === 'color') style.color = s.value;
            else if (s.tag === 'size') style.size = s.value;
        }
        return style;
    };
    const push = (text: string) => { if (text) runs.push({ text, ...current() }); };
    let at = 0;
    TAG.lastIndex = 0;
    for (let m = TAG.exec(source); m; m = TAG.exec(source)) {
        const [whole, close, rawTag, value] = m;
        const tag = rawTag.toLowerCase();
        // A closing tag closes one that is open; any other is shown as written.
        const valid = close ? !value && stack.some(s => s.tag === tag)
            : tag === 'color' ? !!value && COLOR.test(value.trim())
            : tag === 'size' ? !!value && SIZE.test(value.trim())
            : tag === 'action' ? !!value && /^[\w/ .-]{1,64}$/.test(value.trim())
            : !value;
        if (!valid) continue;
        push(source.slice(at, m.index));
        at = m.index + whole.length;
        if (tag === 'br') { runs.push({ text: '', br: true }); continue; }
        if (tag === 'action') { runs.push({ text: '', action: value!.trim(), ...current() }); continue; }
        if (close) {
            for (let i = stack.length - 1; i >= 0; i--) if (stack[i].tag === tag) { stack.splice(i, 1); break; }
        } else stack.push({ tag, value: value?.trim() });
    }
    push(source.slice(at));
    return runs;
}

/** The text a rich text shows, its tags gone (an action as its name): for measuring, and for assistive tech. */
export function richTextPlain(source: string): string {
    return parseRichText(source).map(r => r.br ? '\n' : r.action ? `[${r.action}]` : r.text).join('');
}
