// A small XML reader for IDS files (ids.ts): elements, attributes, text, CDATA and the five entities plus numeric
// character references; comments, processing instructions and the doctype skipped. Names lose their namespace prefix
// (`xs:restriction` is `restriction`). Pure, so it runs in a worker and in Node, where there is no DOMParser.

export interface XmlNode {
    /** Its name without a namespace prefix. */
    name: string;
    attrs: Record<string, string>;
    children: XmlNode[];
    /** Its own text, trimmed (the text of its children not included). */
    text: string;
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decode(s: string): string {
    return s.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (_, e: string) =>
        e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e]);
}

const local = (name: string) => name.slice(name.indexOf(':') + 1);

/** The document's root element; throws on XML it cannot read. */
export function parseXml(source: string): XmlNode {
    const root: XmlNode = { name: '#document', attrs: {}, children: [], text: '' };
    const stack: XmlNode[] = [root];
    const texts: string[][] = [[]];
    let i = 0;
    const n = source.length;
    while (i < n) {
        const lt = source.indexOf('<', i);
        const textEnd = lt < 0 ? n : lt;
        if (textEnd > i) texts[texts.length - 1].push(decode(source.slice(i, textEnd)));
        if (lt < 0) break;
        if (source.startsWith('<!--', lt)) {
            const end = source.indexOf('-->', lt + 4);
            if (end < 0) throw new Error('An XML comment is not closed');
            i = end + 3;
        } else if (source.startsWith('<![CDATA[', lt)) {
            const end = source.indexOf(']]>', lt + 9);
            if (end < 0) throw new Error('An XML CDATA section is not closed');
            texts[texts.length - 1].push(source.slice(lt + 9, end));
            i = end + 3;
        } else if (source[lt + 1] === '?' || source[lt + 1] === '!') {
            const end = source.indexOf('>', lt);
            if (end < 0) throw new Error('An XML declaration is not closed');
            i = end + 1;
        } else if (source[lt + 1] === '/') {
            const end = source.indexOf('>', lt);
            if (end < 0) throw new Error('An XML end tag is not closed');
            const name = local(source.slice(lt + 2, end).trim());
            const node = stack.pop();
            const text = texts.pop();
            if (!node || node === root || node.name !== name) throw new Error(`The XML end tag </${name}> does not close an element`);
            node.text = (text ?? []).join('').trim();
            i = end + 1;
        } else {
            // A start tag: its name, its attributes (quoted values may hold '>'), and whether it closes itself.
            let j = lt + 1;
            while (j < n && !/[\s/>]/.test(source[j])) j++;
            const node: XmlNode = { name: local(source.slice(lt + 1, j)), attrs: {}, children: [], text: '' };
            const attr = /\s*([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)')/y;
            for (;;) {
                attr.lastIndex = j;
                const m = attr.exec(source);
                if (!m) break;
                node.attrs[local(m[1])] = decode(m[3] ?? m[4] ?? '');
                j = attr.lastIndex;
            }
            while (j < n && /\s/.test(source[j])) j++;
            const selfClosing = source[j] === '/';
            const end = source.indexOf('>', j);
            if (end < 0) throw new Error(`The XML tag <${node.name}> is not closed`);
            stack[stack.length - 1].children.push(node);
            if (!selfClosing) { stack.push(node); texts.push([]); }
            i = end + 1;
        }
    }
    if (stack.length !== 1) throw new Error(`The XML element <${stack[stack.length - 1].name}> is not closed`);
    const top = root.children[0];
    if (!top) throw new Error('The file holds no XML element');
    return top;
}

/** The children of `node` named `name`. */
export function childrenNamed(node: XmlNode | undefined, name: string): XmlNode[] {
    return node ? node.children.filter(c => c.name === name) : [];
}

/** The first child of `node` named `name`. */
export function childNamed(node: XmlNode | undefined, name: string): XmlNode | undefined {
    return node?.children.find(c => c.name === name);
}
