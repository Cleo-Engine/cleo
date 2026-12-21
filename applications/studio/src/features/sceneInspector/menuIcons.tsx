import Glyph from './iconBase';

// The Scene panel's menu rows (its right-click menu and the menu bar's Edit entries). 24-unit glyphs drawn in the
// row's 14 px icon column.

/** Swap with parent: one arrow up, one down. */
export const SwapIcon = () => (<Glyph><path d='M8 20V5' /><path d='M4.5 8.5 8 5l3.5 3.5' /><path d='M16 4v15' /><path d='M12.5 15.5 16 19l3.5-3.5' /></Glyph>);

/** Group under new node: a frame round two boxes. */
export const GroupIcon = () => (<Glyph><rect x='3' y='3' width='18' height='18' rx='2' strokeDasharray='3 2.5' /><rect x='7' y='7' width='5' height='5' rx='1' /><rect x='12' y='12' width='5' height='5' rx='1' /></Glyph>);

/** Select the parent: an arrow up (the scene tree's selected row, in its parent's guide column). */
export const ParentArrowIcon = () => (<Glyph strokeWidth='2.4'><path d='M12 21V4' /><path d='M5.5 10.5 12 4l6.5 6.5' /></Glyph>);

/** Move to top level: an arrow up to a bar. */
export const TopLevelIcon = () => (<Glyph><path d='M5 4h14' /><path d='M12 20V8' /><path d='M7.5 12.5 12 8l4.5 4.5' /></Glyph>);

/** Duplicate: two boxes, a plus in the front one. */
export const DuplicateIcon = () => (<Glyph><rect x='8' y='8' width='12' height='12' rx='2' /><path d='M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3' /><path d='M14 11v6M11 14h6' /></Glyph>);

/** Copy: two boxes. */
export const CopyNodeIcon = () => (<Glyph><rect x='8' y='8' width='12' height='12' rx='2' /><path d='M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3' /></Glyph>);

/** Cut: scissors. */
export const CutIcon = () => (<Glyph><circle cx='6' cy='17' r='3' /><circle cx='18' cy='17' r='3' /><path d='M8.2 15 18 4M15.8 15 6 4' /></Glyph>);

/** Paste: a clipboard. */
export const PasteIcon = () => (<Glyph><path d='M9 4h6v3H9Z' /><path d='M15 5h3a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h3' /></Glyph>);

/** Add child: a node with a plus below it. */
export const AddChildIcon = () => (<Glyph><rect x='4' y='3' width='8' height='6' rx='1.5' /><path d='M8 9v8h4' /><path d='M17 14v6M14 17h6' /></Glyph>);

/** Select children: a parent box and its two children ticked. */
export const SelectChildrenIcon = () => (<Glyph><rect x='4' y='3' width='8' height='5' rx='1.5' /><path d='M8 8v10h3M8 13h3' /><path d='M14 13l2 2 4-4M14 18.5l2 2 4-4' /></Glyph>);

/** Expand all below: chevrons opening down. */
export const ExpandAllIcon = () => (<Glyph><path d='m6 6 6 5 6-5' /><path d='m6 13 6 5 6-5' /></Glyph>);

/** Collapse all below: chevrons closing up. */
export const CollapseAllIcon = () => (<Glyph><path d='m6 11 6-5 6 5' /><path d='m6 18 6-5 6 5' /></Glyph>);

/** Copy node path: a path of three dots, a slash between. */
export const NodePathIcon = () => (<Glyph><circle cx='4.5' cy='12' r='1.5' /><path d='M9 17 12 7' /><circle cx='16' cy='12' r='1.5' /><path d='M20 17l2-10' /></Glyph>);

/** Unpack template: a box opening. */
export const UnpackIcon = () => (<Glyph><path d='M4 9h16v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1Z' /><path d='M4 9 6 4h4M20 9l-2-5h-4' /><path d='M12 17V11M9.5 13.5 12 11l2.5 2.5' /></Glyph>);

/** Revert overrides: an arrow turning back. */
export const RevertIcon = () => (<Glyph><path d='M4 10h11a5 5 0 0 1 0 10h-3' /><path d='M8 6 4 10l4 4' /></Glyph>);

/** Make variant: a template box with a branch off it. */
export const VariantIcon = () => (<Glyph><rect x='3' y='3' width='8' height='8' rx='1.5' /><path d='M7 11v4a3 3 0 0 0 3 3h3' /><rect x='13' y='14' width='8' height='8' rx='1.5' /></Glyph>);

/** Save as template: a box with an arrow into it. */
export const SaveTemplateIcon = () => (<Glyph><path d='M4 10h16v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1Z' /><path d='M12 3v10M8.5 9.5 12 13l3.5-3.5' /></Glyph>);

/** Eject from template: a dashed template box with an arrow leaving it. */
export const EjectIcon = () => (<Glyph><rect x='3' y='3' width='12' height='12' rx='1.5' strokeDasharray='3 2.5' /><path d='M11 11l9 9' /><path d='M14 20h6v-6' /></Glyph>);

/** Lock in viewport: a padlock. */
export const LockIcon = () => (<Glyph><rect x='5' y='11' width='14' height='9' rx='2' /><path d='M8 11V8a4 4 0 0 1 8 0v3' /></Glyph>);

/** Align / Distribute: boxes on a shared line. */
export const AlignIcon = () => (<Glyph><path d='M4 20h16' /><rect x='5' y='9' width='5' height='11' rx='1' /><rect x='14' y='13' width='5' height='7' rx='1' /></Glyph>);

/** Isolate: a node in a frame, the rest left out. */
export const IsolateIcon = () => (<Glyph><path d='M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4' /><path d='M12 7.5 16 9.75v4.5L12 16.5l-4-2.25v-4.5Z' /></Glyph>);
