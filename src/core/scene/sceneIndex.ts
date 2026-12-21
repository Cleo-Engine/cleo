import type { Node } from './nodes/node';

function append(index: Map<string, Node[]>, key: string, node: Node): void {
    const list = index.get(key);
    if (list) list.push(node);
    else index.set(key, [node]);
}

/** Name and ID lookups include dormant nodes. Group queries include spawned nodes only. */
export class SceneIndex {
    private readonly names = new Map<string, Node[]>();
    private readonly ids = new Map<string, Node>();
    private groups?: Map<string, Node[]>;

    public rebuild(visited: Iterable<Node>): void {
        this.names.clear();
        this.ids.clear();
        this.invalidateGroups();
        for (const node of visited) {
            append(this.names, node.name, node);
            this.ids.set(node.id, node);
        }
    }

    public byName(name: string): Node[] {
        return [...(this.names.get(name) ?? [])];
    }

    public firstNamed(name: string): Node | undefined {
        return this.names.get(name)?.[0];
    }

    public byId(id: string): Node | undefined {
        return this.ids.get(id);
    }

    public invalidateGroups(): void {
        this.groups = undefined;
    }

    /** Built lazily. The caller supplies the current spawned set after refreshing the tree. */
    private members(name: string, spawned: Iterable<Node>): Node[] | undefined {
        if (!this.groups) {
            this.groups = new Map();
            for (const node of spawned) {
                for (const group of node.groups) append(this.groups, group, node);
            }
        }
        return this.groups.get(String(name ?? '').trim());
    }

    public inGroup(name: string, spawned: Iterable<Node>): Node[] {
        return [...(this.members(name, spawned) ?? [])];
    }

    public firstInGroup(name: string, spawned: Iterable<Node>): Node | undefined {
        return this.members(name, spawned)?.[0];
    }
}
