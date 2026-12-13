import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { cn } from './cn';
import { headerClass } from './typography';
import { docTitleAffordance, useDocTooltip } from './DocTooltip';
import { DocRegion, useDocEntry } from '../docs/DocScope';
import { ChevronDownIcon } from './icons';
import { MOTION, motionEnabled } from './motion';

// The expandable section every inspector and panel is built from: a card whose header opens and closes its body.
// - The header is a fixed 28 px and sticks to the top of the scrolling panel while its open section scrolls past,
//   nested sections' headers stacking under their parent's (depth × 28 px).
// - The body is clipped only while it opens or is closed, so a dropdown inside an open section is never cut; a closed
//   body is inert (Tab skips its fields, screen readers skip it).
// - Alt+click on a header opens or closes every section in the same panel to match.
// - A section that starts closed builds its contents the first time it opens (`keepMounted` builds them at once).

interface CollapsableProps {
    title: string;
    children: React.ReactNode;
    /** Small glyph shown before the title. */
    icon?: React.ReactNode;
    /**
     * The glyph's colour, in place of the muted grey: a node's own card wears its node's category colour
     * (`ICON_CATEGORY_TEXT`, ui/iconCategories.ts), as its icon does in the scene tree.
     */
    iconClassName?: string;
    /** The glyph's colour as a CSS colour, for one that is not a class (a light's own colour). */
    iconColor?: string;
    /** Count/label pill shown after the title (e.g. shape or uniform count). */
    badge?: React.ReactNode;
    /** Header-right actions (buttons); clicks and keys here don't toggle the section. */
    right?: React.ReactNode;
    defaultOpen?: boolean;
    /** When set, the open/closed state is remembered in localStorage under this key. */
    persistKey?: string;
    className?: string;
    /**
     * Where the docs describe this section, when the title alone does not find it (a dynamic title, or
     * an entry on another page): a term, `page#anchor` or `page[#anchor]::Term`. `false` opts out.
     * The title's hover card is that entry — explanation belongs in the docs, not in a hint here.
     */
    doc?: string | false;
    /**
     * Controlled open state: the card shows this and reports a header click through `onOpenChange` (a card that
     * must open when something else happens, like a material extra being switched on). `persistKey` still
     * remembers what the click asked for. Absent: the card keeps its own state.
     */
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    /**
     * Build the contents even while the section has never been open: for contents whose effects must run while it
     * is closed. Without it, a section that starts closed builds them on first open (and keeps them after).
     */
    keepMounted?: boolean;
}

const storagePrefix = 'cleo.collapsable.';

// A layout effect in the browser (the clip must change before the frame is painted); a plain one where there is no DOM
// (static rendering in tests), which would only warn about the other.
const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/** The header's height, px: also the step between nested sticky headers. */
export const COLLAPSABLE_HEADER_PX = 28;

/** How many sections this one sits inside, for where its header sticks. */
const Depth = createContext(0);

/** The event Alt+click sends every section of a panel: `detail` is the state to take. */
const SET_EVENT = 'cleo-collapsable-set';

/**
 * Where an Alt+click reaches: the closest element marked `data-cleo-collapsable-scope`, else the dock panel the
 * section is in, else its parent.
 */
/**
 * The top padding of the panel that scrolls `el`: a sticky header stops at the padding's inner edge, so it is lifted
 * by that much to sit flush with the panel's top, with nothing scrolling past above it.
 */
function scrollerPaddingTop(el: HTMLElement): number {
    for (let p = el.parentElement; p; p = p.parentElement) {
        const style = getComputedStyle(p);
        if (/(auto|scroll)/.test(style.overflowY)) return parseFloat(style.paddingTop) || 0;
    }
    return 0;
}

function scopeOf(root: HTMLElement): HTMLElement | null {
    const parent = root.parentElement;
    if (!parent) return null;
    return parent.closest<HTMLElement>('[data-cleo-collapsable-scope], .dv-content-container') ?? parent;
}

export default function Collapsable({ title, children, icon, iconClassName, iconColor, badge, right, defaultOpen = true, persistKey,
                                      className, doc, open: openProp, onOpenChange, keepMounted = false }: CollapsableProps) {
    const contentId = useId();
    const depth = useContext(Depth);
    const storageKey = persistKey ? storagePrefix + persistKey : null;
    const entry = useDocEntry(title, doc);
    const tip = useDocTooltip(entry);
    const rootRef = useRef<HTMLDivElement>(null);
    const bodyRef = useRef<HTMLDivElement>(null);

    const [openState, setOpen] = useState<boolean>(() => {
        if (storageKey) {
            try { const v = localStorage.getItem(storageKey); if (v != null) return v === '1'; } catch { /* ignore */ }
        }
        return defaultOpen;
    });
    const open = openProp ?? openState;

    // Built on first open, kept after.
    const [built, setBuilt] = useState(open || keepMounted);
    if ((open || keepMounted) && !built) setBuilt(true);

    // Clipped while it opens (the rows grow from nothing) and while closed; visible once open, so menus inside spill.
    const [opening, setOpening] = useState(false);
    const firstRun = useRef(true);
    useBeforePaint(() => {
        if (firstRun.current) { firstRun.current = false; return; }
        if (!open || !motionEnabled()) { setOpening(false); return; }
        setOpening(true);
        const t = window.setTimeout(() => setOpening(false), MOTION.ms + 50);
        return () => window.clearTimeout(t);
    }, [open]);
    const clipped = !open || opening;

    // Flush with the top of the scrolling panel, whatever its padding.
    const [stickyLift, setStickyLift] = useState(0);
    useBeforePaint(() => {
        if (rootRef.current) setStickyLift(scrollerPaddingTop(rootRef.current));
    }, []);

    // A closed body takes no focus and is not read out.
    useEffect(() => {
        if (bodyRef.current) bodyRef.current.inert = !open;
    }, [open]);

    const apply = (next: boolean) => {
        if (storageKey) { try { localStorage.setItem(storageKey, next ? '1' : '0'); } catch { /* ignore */ } }
        if (openProp === undefined) setOpen(next);
        onOpenChange?.(next);
    };
    const applyRef = useRef(apply);
    applyRef.current = apply;
    const openRef = useRef(open);
    openRef.current = open;

    // Alt+click on another section of the panel sets this one too (a section already that way is left alone).
    useEffect(() => {
        const el = rootRef.current;
        if (!el) return;
        const onSet = (e: Event) => {
            const next = (e as CustomEvent<boolean>).detail;
            if (next !== openRef.current) applyRef.current(next);
        };
        el.addEventListener(SET_EVENT, onSet);
        return () => el.removeEventListener(SET_EVENT, onSet);
    }, []);

    const toggle = (all: boolean) => {
        const next = !open;
        const root = rootRef.current;
        const scope = all && root ? scopeOf(root) : null;
        if (!scope) { apply(next); return; }
        scope.querySelectorAll('[data-cleo-collapsable]').forEach(el => el.dispatchEvent(new CustomEvent(SET_EVENT, { detail: next })));
    };

    return (
        <div ref={rootRef} data-cleo-collapsable='' className={cn('w-full mb-2 rounded-md border border-border bg-surface-raised', className)}>
            <div
                className={cn('group sticky flex items-center gap-2 pl-1.5 pr-2 cursor-pointer select-none transition-colors',
                    // Opaque: a stuck header has the section's own rows scrolling under it.
                    open ? 'rounded-t-[5px] border-b border-border-subtle' : 'rounded-[5px]',
                    'bg-control hover:bg-control-hover')}
                style={{ height: COLLAPSABLE_HEADER_PX, top: depth * COLLAPSABLE_HEADER_PX - stickyLift, zIndex: 20 - Math.min(depth, 10) }}
                onClick={(e) => toggle(e.altKey)}
            >
                {/* The toggle itself: a real button, so Tab, Enter and Space work and `right` is not nested in it. */}
                <button
                    type='button'
                    className='flex min-w-0 items-center gap-2 rounded-sm outline-none focus-visible:ring-1 focus-visible:ring-accent'
                    aria-expanded={open}
                    aria-controls={contentId}
                    aria-describedby={tip.describedBy}
                    onClick={(e) => { e.stopPropagation(); toggle(e.altKey); }}
                    onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) tip.show(); }}
                    onBlur={tip.hide}
                >
                    <ChevronDownIcon className={cn('w-3 h-3 shrink-0 text-muted transition-transform duration-200 group-hover:text-fg',
                        '[[data-cleo-motion=off]_&]:transition-none', open ? '' : '-rotate-90')} />
                    {/* Sized HERE, not by the glyph: the node-type and UI-type icons (shared with the scene tree) carry no
                        width of their own, and one of them filled the whole card — the "huge" Nav Mesh section. */}
                    {icon && <span style={iconColor ? { color: iconColor } : undefined}
                        className={cn('shrink-0 inline-flex w-[15px] h-[15px] transition-colors [&>svg]:w-full [&>svg]:h-full',
                            iconClassName ?? (iconColor ? undefined : 'text-muted group-hover:text-fg'))}>{icon}</span>}
                    <span ref={tip.ref} {...tip.hoverProps} className={cn(headerClass, 'truncate', entry && docTitleAffordance)}>{title}</span>
                </button>
                {tip.card}
                {badge !== undefined && badge !== null && badge !== false && (
                    <span className='shrink-0 min-w-[18px] h-[18px] px-1.5 inline-flex items-center justify-center rounded-full bg-border-subtle text-ui-xs text-muted tabular-nums'>
                        {badge}
                    </span>
                )}
                <span className='flex-1' />
                {right && (
                    <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}
                          className='shrink-0 flex items-center gap-1'>{right}</span>
                )}
            </div>
            <div
                id={contentId}
                ref={bodyRef}
                aria-hidden={open ? undefined : true}
                // One column no wider than the section: an `auto` column would grow to its widest unbreakable content
                // (a long material or texture name), and the panel would then hide what sits right of it. Held to
                // the section's width, a long name ellipsises (its own `truncate`) instead.
                className='grid grid-cols-[minmax(0,1fr)] transition-[grid-template-rows] [[data-cleo-motion=off]_&]:transition-none'
                style={{ gridTemplateRows: open ? '1fr' : '0fr', transitionDuration: `${MOTION.ms}ms`, transitionTimingFunction: MOTION.easing }}
            >
                <div className={cn('min-h-0 min-w-0 rounded-b-[5px]', clipped && 'overflow-hidden')}>
                    <Depth.Provider value={depth + 1}>
                        <DocRegion entry={entry}>{built ? children : null}</DocRegion>
                    </Depth.Provider>
                </div>
            </div>
        </div>
    );
}
