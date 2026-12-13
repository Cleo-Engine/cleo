// Whether a stored scene keeps any placed copy as its link (templateInstances.ts): a node carrying
// `instance: { template, patch }` in place of the copy's subtree. The folder codec and the bundle writer read it to
// stamp a newer format on such scenes, and they run in the project worker, which cannot load `cleo`: no imports.

/** Whether a serialized node tree holds a placed copy stored as its link. */
export function holdsCopyLinks(root: any): boolean {
  if (!root || typeof root !== 'object') return false
  const link = root.instance
  if (link && typeof link === 'object' && typeof link.template === 'string') return true
  const kids = root.children
  if (Array.isArray(kids)) for (const child of kids) if (holdsCopyLinks(child)) return true
  return false
}
