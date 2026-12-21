// The MQTT 3.1.1 packets a data source needs to listen to a broker over WebSocket: connect (with a user name and a
// password or token), subscribe, receive what is published (at QoS 0 and 1, acknowledging the latter), keep the link
// alive, and disconnect. Pure: bytes in, bytes out; the transport (transports.ts) owns the socket.

const enc = new TextEncoder();
const dec = new TextDecoder();

/** MQTT's variable-length "remaining length". */
function varint(n: number): number[] {
    const out: number[] = [];
    do {
        let byte = n % 128;
        n = Math.floor(n / 128);
        if (n > 0) byte |= 0x80;
        out.push(byte);
    } while (n > 0);
    return out;
}

function utf8(s: string): number[] {
    const b = enc.encode(s);
    return [b.length >> 8, b.length & 0xff, ...b];
}

function packet(first: number, body: number[]): Uint8Array {
    return new Uint8Array([first, ...varint(body.length), ...body]);
}

export interface MqttConnectOptions {
    clientId: string;
    username?: string;
    password?: string;
    /** Seconds between pings the broker expects. */
    keepAlive: number;
}

export function encodeConnect(o: MqttConnectOptions): Uint8Array {
    let flags = 0x02; // clean session
    if (o.username) flags |= 0x80;
    if (o.password) flags |= 0x40;
    const body = [...utf8('MQTT'), 4, flags, o.keepAlive >> 8, o.keepAlive & 0xff, ...utf8(o.clientId)];
    if (o.username) body.push(...utf8(o.username));
    if (o.password) body.push(...utf8(o.password));
    return packet(0x10, body);
}

export function encodeSubscribe(packetId: number, topics: readonly string[], qos: 0 | 1 = 1): Uint8Array {
    const body = [packetId >> 8, packetId & 0xff];
    for (const t of topics) body.push(...utf8(t), qos);
    return packet(0x82, body);
}

export function encodePuback(packetId: number): Uint8Array {
    return packet(0x40, [packetId >> 8, packetId & 0xff]);
}

export const PINGREQ = new Uint8Array([0xc0, 0x00]);
export const DISCONNECT = new Uint8Array([0xe0, 0x00]);

/** A message the broker published. */
export interface MqttPublish { kind: 'publish'; topic: string; payload: Uint8Array; qos: number; packetId: number }

export type MqttPacket =
    | { kind: 'connack'; returnCode: number }
    | { kind: 'suback'; packetId: number; granted: number[] }
    | MqttPublish
    | { kind: 'pingresp' }
    | { kind: 'other'; type: number };

/**
 * Splits the bytes a broker sends into packets: a WebSocket message may hold several, or part of one, so what is left
 * over waits for the next.
 */
export class MqttReader {
    private _buffer = new Uint8Array(0);

    public push(bytes: Uint8Array): MqttPacket[] {
        const joined = new Uint8Array(this._buffer.length + bytes.length);
        joined.set(this._buffer);
        joined.set(bytes, this._buffer.length);
        const out: MqttPacket[] = [];
        let at = 0;
        for (;;) {
            if (joined.length - at < 2) break;
            let length = 0, mult = 1, i = at + 1, done = false;
            for (; i < joined.length && i < at + 5; i++) {
                length += (joined[i] & 0x7f) * mult;
                mult *= 128;
                if ((joined[i] & 0x80) === 0) { done = true; i++; break; }
            }
            if (!done || joined.length - i < length) break;
            out.push(decode(joined[at], joined.subarray(i, i + length)));
            at = i + length;
        }
        this._buffer = joined.slice(at);
        return out;
    }
}

function decode(first: number, body: Uint8Array): MqttPacket {
    const type = first >> 4;
    switch (type) {
        case 2: return { kind: 'connack', returnCode: body[1] ?? 255 };
        case 3: {
            const qos = (first >> 1) & 0x03;
            const topicLength = (body[0] << 8) | body[1];
            const topic = dec.decode(body.subarray(2, 2 + topicLength));
            let at = 2 + topicLength;
            let packetId = 0;
            if (qos > 0) { packetId = (body[at] << 8) | body[at + 1]; at += 2; }
            return { kind: 'publish', topic, payload: body.slice(at), qos, packetId };
        }
        case 9: return { kind: 'suback', packetId: (body[0] << 8) | body[1], granted: [...body.subarray(2)] };
        case 13: return { kind: 'pingresp' };
        default: return { kind: 'other', type };
    }
}

/** Whether `topic` matches subscription `filter` (`+` one level, `#` the rest). */
export function topicMatches(filter: string, topic: string): boolean {
    const f = filter.split('/'), t = topic.split('/');
    for (let i = 0; i < f.length; i++) {
        if (f[i] === '#') return true;
        if (i >= t.length) return false;
        if (f[i] !== '+' && f[i] !== t[i]) return false;
    }
    return f.length === t.length;
}
