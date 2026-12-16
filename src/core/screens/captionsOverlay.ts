/**
 * The captions on screen: plain DOM over the application, drawn from the caption store (audio/captions.ts) whenever it
 * changes and as its entries expire. Mounted by the player beside the touch controls, and by Studio over its viewport
 * while the application plays. Bottom-centre, a line per caption, a speaker's name in their colour, on a band as opaque
 * as the settings say.
 */

import { captionStore, captionText, type CaptionStore } from '../../audio/captions';

const SIZES = { small: 15, medium: 19, large: 25 } as const;

/** Mount the captions in `parent` (positioned: the overlay fills it). Returns the function that takes them off. */
export function mountCaptions(parent: HTMLElement, store: CaptionStore = captionStore): () => void {
    const doc = parent.ownerDocument;
    const root = doc.createElement('div');
    root.setAttribute('data-cleo-captions', '');
    Object.assign(root.style, {
        position: 'absolute', left: '0', right: '0', bottom: '6%', display: 'flex', flexDirection: 'column',
        alignItems: 'center', gap: '4px', pointerEvents: 'none', zIndex: '30', padding: '0 6%',
    } as Partial<CSSStyleDeclaration>);
    parent.appendChild(root);

    let shownKey = '';
    const render = () => {
        const s = store.settings;
        const entries = store.visible();
        const key = JSON.stringify([s, entries.map(e => [e.id, e.text, e.count, e.direction])]);
        if (key === shownKey) return;
        shownKey = key;
        root.replaceChildren();
        for (const e of entries) {
            const line = doc.createElement('div');
            Object.assign(line.style, {
                maxWidth: '100%', padding: '3px 10px', borderRadius: '4px', textAlign: 'center',
                font: `500 ${SIZES[s.size]}px/1.35 system-ui, -apple-system, "Segoe UI", sans-serif`,
                color: e.kind === 'sfx' ? '#d8d8d8' : '#ffffff', fontStyle: e.kind === 'sfx' ? 'italic' : 'normal',
                background: `rgba(0, 0, 0, ${s.background})`, textShadow: s.background < 0.3 ? '0 1px 3px #000, 0 0 2px #000' : 'none',
            } as Partial<CSSStyleDeclaration>);
            if (e.kind === 'dialogue' && s.speakerNames && e.speaker) {
                const name = doc.createElement('span');
                name.textContent = `${e.speaker}: `;
                name.style.color = e.color ?? '#f2c14e';
                name.style.fontWeight = '700';
                line.appendChild(name);
                line.appendChild(doc.createTextNode(e.text));
            } else {
                line.textContent = captionText(e, false);
            }
            root.appendChild(line);
        }
    };
    const off = store.onChange(render);
    // Expiry is time, not a change: look again a few times a second.
    const timer = setInterval(render, 200);
    render();
    return () => { off(); clearInterval(timer); root.remove(); };
}
