import type { Node } from "./node";

/** A node by NAME path from `root` ("Buildings/Long House"); a single name matches anywhere, breadth-first. */
export function resolveNodePath(root: Node, path: string): Node | null {
    const parts = path.split('/').map(p => p.trim()).filter(Boolean);
    if (parts.length === 0) return null;
    if (parts.length === 1) {
        const queue: Node[] = [...root.children];
        while (queue.length > 0) {
            const n = queue.shift()!;
            if (n.name === parts[0]) return n;
            queue.push(...n.children);
        }
        return null;
    }
    let node: Node | undefined = root;
    for (const part of parts) {
        node = node?.children.find(c => c.name === part);
        if (!node) return null;
    }
    return node ?? null;
}
