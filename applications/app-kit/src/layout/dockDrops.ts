/**
 * Whether a drop belongs to this dock: dropped panels and groups name the dock they were dragged from (`viewId`). A
 * dock inside another dock's panel (the Options panels' sections, layout/OptionsDock.tsx) must never take the other's
 * panels, nor give its own away. dockview already refuses most of these; DockShell states the same rule once for
 * every drop. A drop with no panel data (a file, an asset) is the dock's own business.
 */
export function isOwnDrop(api: { readonly id: string }, data: { readonly viewId: string } | undefined): boolean {
  return !data || data.viewId === api.id;
}
