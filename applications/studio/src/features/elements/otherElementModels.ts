import { ElementModelNode, type Node } from 'cleo'

/** Every other Element Model with elements in the tree `node` is in: what it can be aligned with, first placed first. */
export function otherElementModels(node: Node): ElementModelNode[] {
  let root: Node = node
  while (root.parent) root = root.parent
  const out: ElementModelNode[] = []
  const walk = (n: Node) => {
    if (n !== node && n instanceof ElementModelNode && n.elementCount > 0) out.push(n)
    for (const c of n.children) walk(c)
  }
  walk(root)
  return out
}
