// The credits line: who made the maps on screen, in the corner over the application, as most map sources ask of whoever
// shows their tiles. Plain DOM beside the canvas, like the captions (core/screens/captionsOverlay.ts), so it reads at any
// render scale and its names link to their pages.

import type { MapCredit } from "../core/scene/nodes/mapTilesNode";

export class MapCreditsLine {
    private _root: HTMLElement | null = null;
    private _key = '';

    /** Show `credits` over `host` (the canvas's parent); none, or no page to show them in, takes the line away. */
    public show(host: HTMLElement | null, credits: readonly MapCredit[]): void {
        const key = credits.map(c => `${c.text}|${c.url}`).join('\n');
        if (!host || !key) { this.remove(); return; }
        if (key === this._key && this._root?.parentElement === host) return;
        this.remove();
        const doc = host.ownerDocument;
        const root = doc.createElement('div');
        root.setAttribute('data-cleo-map-credits', '');
        Object.assign(root.style, {
            position: 'absolute', right: '0', bottom: '0', maxWidth: '70%', padding: '2px 6px', zIndex: '20',
            font: '400 10px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif', color: '#fff',
            background: 'rgba(0, 0, 0, 0.55)', borderTopLeftRadius: '4px', pointerEvents: 'none', textAlign: 'right',
        } as Partial<CSSStyleDeclaration>);
        credits.forEach((c, i) => {
            if (i > 0) root.appendChild(doc.createTextNode(' · '));
            // Only a web page: the address is the project's own text.
            if (!/^https?:\/\//i.test(c.url)) { root.appendChild(doc.createTextNode(c.text)); return; }
            const link = doc.createElement('a');
            link.href = c.url;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.textContent = c.text;
            Object.assign(link.style, { color: 'inherit', textDecoration: 'none', pointerEvents: 'auto' } as Partial<CSSStyleDeclaration>);
            root.appendChild(link);
        });
        host.appendChild(root);
        this._root = root;
        this._key = key;
    }

    public remove(): void {
        this._root?.remove();
        this._root = null;
        this._key = '';
    }
}
