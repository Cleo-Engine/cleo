import { UIRootNode, isUINodeType, type Node } from 'cleo'

/**
 * Whether `node`'s position, rotation and scale mean anything. Not for screen-space UI, which the anchor solve lays
 * out and which ignores its node transform; a world-space Canvas is the exception, since its position is the point
 * it projects from. What decides the Transform card, and whether Align, Distribute and transform copy and paste are
 * offered.
 */
export function usesNodeTransform(node: Node): boolean {
  if (!isUINodeType(node.nodeType)) return true
  return node instanceof UIRootNode && node.space === 'world'
}
