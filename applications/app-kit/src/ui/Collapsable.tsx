import { useId, useState } from 'react';
import { cn } from './cn';
import { headerClass } from './typography';
import { docTitleAffordance, useDocTooltip } from './DocTooltip';
import { DocRegion, useDocEntry } from '../docs/DocScope';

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
    /** Header-right actions (buttons); clicks here don't toggle the section. */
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
}

const storagePrefix = 'cleo.collapsable.';

export default function Collapsable({ title, children, icon, iconClassName, iconColor, badge, right, defaultOpen = true, persistKey,
                                      className, doc, open: openProp, onOpenChange }: CollapsableProps) {
    const contentId = useId();
    const storageKey = persistKey ? storagePrefix + persistKey : null;
    const entry = useDocEntry(title, doc);
    const tip = useDocTooltip(entry);

    const [openState, setOpen] = useState<boolean>(() => {
        if (storageKey) {
            try { const v = localStorage.getItem(storageKey); if (v != null) return v === '1'; } catch { /* ignore */ }
        }
        return defaultOpen;
    });

    const open = openProp ?? openState;
    const toggle = () => {
        const next = !open;
        if (storageKey) { try { localStorage.setItem(storageKey, next ? '1' : '0'); } catch { /* ignore */ } }
        if (openProp === undefined) setOpen(next);
        onOpenChange?.(next);
    };

    return (
        <div className={cn('w-full mb-2', className)}>
            <div
                className='group flex items-center gap-2 px-2 py-1.5 border-t border-border rounded-t bg-control hover:bg-control-hover cursor-pointer select-none transition-colors'
                onClick={toggle}
                role='button'
                aria-expanded={open}
                aria-controls={contentId}
                aria-describedby={tip.describedBy}
                tabIndex={0}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } }}
                onFocus={(e) => { if (e.target === e.currentTarget && e.currentTarget.matches(':focus-visible')) tip.show(); }}
                onBlur={tip.hide}
            >
                <span className={cn('text-ui-sm text-muted transition-transform duration-200', open ? '' : '-rotate-90')}>▼</span>
                {/* Sized HERE, not by the glyph: the node-type and UI-type icons (shared with the scene tree) carry no
                    width of their own, and one of them filled the whole card — the "huge" Nav Mesh section. */}
                {icon && <span style={iconColor ? { color: iconColor } : undefined}
                    className={cn('shrink-0 inline-flex w-[15px] h-[15px] transition-colors [&>svg]:w-full [&>svg]:h-full',
                        iconClassName ?? (iconColor ? undefined : 'text-muted group-hover:text-fg'))}>{icon}</span>}
                <span ref={tip.ref} {...tip.hoverProps} className={cn(headerClass, 'truncate', entry && docTitleAffordance)}>{title}</span>
                {tip.card}
                {badge !== undefined && badge !== null && badge !== false && (
                    <span className='shrink-0 min-w-[18px] h-[18px] px-1.5 inline-flex items-center justify-center rounded-full bg-border-subtle text-ui-xs text-muted tabular-nums'>
                        {badge}
                    </span>
                )}
                <span className='flex-1' />
                {right && <span onClick={(e) => e.stopPropagation()} className='shrink-0 flex items-center gap-1'>{right}</span>}
            </div>
            <div
                id={contentId}
                className='grid transition-[grid-template-rows] duration-300 ease-in-out'
                style={{ gridTemplateRows: open ? '1fr' : '0fr' }}
            >
                <div className='overflow-hidden bg-surface-raised'>
                    <DocRegion entry={entry}>{children}</DocRegion>
                </div>
            </div>
        </div>
    );
}
