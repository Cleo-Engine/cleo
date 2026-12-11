import React, { memo } from 'react';
import { ACTIVE_TINT, ICON_CATEGORY_TEXT, useDocEntry, useDocTooltip } from '@cleo/app-kit/ui';
import ExperimentalTag from '../projectFeatures/ExperimentalTag';
import { experimentalFeatureOfAddItem, experimentalTitle } from '../projectFeatures/featureUi';
import { NEW_NODE_MIME, addItemDocKey, type AddItem } from './addCatalog';
import { addItemCategory } from './nodeCategories';
import type { PaletteSectionId } from './addPaletteModel';

// The pieces of the Add palettes (AddNew.tsx): the rail's buttons and the list's rows.

/**
 * One button of the palette's rail: a section's glyph, its name and docs entry as the hover card. Active is the
 * section the list is in; disabled while a search finds nothing in it.
 */
export function RailButton({ label, doc, glyph, colourClass, active, disabled, onClick, buttonRef }: {
  label: string
  doc: string
  glyph: React.ReactNode
  /** The glyph's colour (a category's); none takes the button's own text colour. */
  colourClass?: string
  active: boolean
  disabled: boolean
  onClick: () => void
  buttonRef?: (el: HTMLButtonElement | null) => void
}) {
  const entry = useDocEntry(undefined, doc);
  const tip = useDocTooltip(entry);
  return (
    <button
      type='button'
      ref={(el) => { tip.ref(el); buttonRef?.(el); }}
      {...tip.hoverProps}
      aria-describedby={tip.describedBy}
      aria-label={label}
      aria-current={active || undefined}
      title={entry ? undefined : label}
      disabled={disabled}
      onClick={onClick}
      className={`relative shrink-0 flex items-center justify-center w-[24px] h-[24px] rounded-md transition-colors
        ${active ? ACTIVE_TINT : 'text-muted hover:text-fg hover:bg-fg/[0.06]'} disabled:opacity-30 disabled:pointer-events-none`}>
      <span className={`w-[16px] h-[16px] pointer-events-none ${colourClass ?? ''}`}>{glyph}</span>
      {tip.card}
    </button>
  );
}

export interface ItemRowProps {
  item: AddItem
  /** Its section: the same item can be listed twice, in Recent or Favourites and in its category. */
  section: PaletteSectionId
  rowId: string
  /** The keyboard's highlight (only while the search field has the focus). */
  highlighted: boolean
  locked: boolean
  onAdd: (item: AddItem) => void
  onMenu: (e: React.MouseEvent, item: AddItem, section: PaletteSectionId) => void
}

/**
 * One element of the list: its icon in the colour of the node it adds (as the scene tree will show it) and its
 * whole name. Click adds it, a drag carries it to the tree or the viewport, right-click pins it. Its row of the Add
 * catalog docs is the hover card (F1 opens it); the plain title is only for a build whose docs lack the row.
 */
export const ItemRow = memo(function ItemRow({ item, section, rowId, highlighted, locked, onAdd, onMenu }: ItemRowProps) {
  const experimental = experimentalFeatureOfAddItem(item.id);
  const entry = useDocEntry(undefined, addItemDocKey(item));
  const tip = useDocTooltip(entry);
  return (
    <button
      type='button'
      id={rowId}
      role='option'
      aria-selected={highlighted}
      tabIndex={-1}
      ref={tip.ref}
      {...tip.hoverProps}
      aria-describedby={tip.describedBy}
      title={entry ? undefined : experimental ? `${item.label} — ${experimentalTitle(experimental)}` : item.label}
      disabled={locked}
      draggable={!locked}
      onDragStart={(e) => {
        // Not also text/plain: the scene tree's reparent path falls back to it and would try to resolve
        // this item id as a node id.
        e.dataTransfer.setData(NEW_NODE_MIME, item.id);
        e.dataTransfer.effectAllowed = 'copy';
        e.dataTransfer.setDragImage(e.currentTarget, 10, 12);
      }}
      onClick={() => onAdd(item)}
      onContextMenu={(e) => onMenu(e, item, section)}
      className={`flex items-center gap-1.5 h-6 min-w-0 px-1.5 rounded-md text-left text-ui-sm scroll-mt-6 scroll-mb-1 cursor-pointer
        ${highlighted ? ACTIVE_TINT : 'text-fg hover:bg-fg/[0.06]'} disabled:opacity-50 disabled:cursor-default disabled:hover:bg-transparent`}>
      <span className={`w-[16px] h-[16px] shrink-0 pointer-events-none ${ICON_CATEGORY_TEXT[addItemCategory(item)]}`}><item.icon /></span>
      <span className='truncate min-w-0'>{item.label}</span>
      {experimental && <ExperimentalTag feature={experimental} variant='icon' className='ml-auto' />}
      {tip.card}
    </button>
  );
});
