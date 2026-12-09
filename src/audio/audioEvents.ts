/**
 * What the sound does that game logic follows, as events: a Music node's sections, bars, beats and stingers, a Rhythm
 * node's judgements, a Dialogue node's lines. Each node fires on a channel of its own choosing (`channel`; by default
 * `music`, `rhythm` and `dialogue`): AT the node (so `@eventListener` on it or an ancestor hears it), then to the
 * channel's own listeners (`@onEvent('music:Bar')`, `@onEvent('rhythm:*')`). A name an author wrote (a dialogue
 * line's event) may say another channel: `'fx:Reveal'`.
 *
 * A leaf: it imports only the event hub, so the music player and the nodes can both use it.
 */

import { ANY_EVENT } from '../core/events/emitter';
import { isChannelName, resolveEvent, hasScriptListeners } from '../core/events/hub';

/** The channel a Music node fires on unless it names another. */
export const MUSIC_CHANNEL = 'music';
/** The channel a Rhythm node fires on unless it names another. */
export const RHYTHM_CHANNEL = 'rhythm';
/** The channel a Dialogue node fires on unless it names another. */
export const DIALOGUE_CHANNEL = 'dialogue';

/** The events a Music node fires of its own (an event track's events are named by the song). */
export const MUSIC_EVENTS = ['MusicStart', 'MusicEnd', 'Section', 'Transition', 'Bar', 'Beat', 'Stinger', 'Loop'] as const;
export type MusicEventName = typeof MUSIC_EVENTS[number];

/** The events a Rhythm node fires. */
export const RHYTHM_EVENTS = ['Hit', 'Miss', 'Judgement', 'ComboBreak', 'HoldStart', 'HoldEnd', 'ChartStart', 'ChartEnd'] as const;
export type RhythmEventName = typeof RHYTHM_EVENTS[number];

/** The events a Dialogue node fires of its own (a line's own event is named by the dialogue). */
export const DIALOGUE_EVENTS = ['DialogueStart', 'Line', 'LineEnd', 'DialogueEnd'] as const;
export type DialogueEventName = typeof DIALOGUE_EVENTS[number];

/** The channel `raw` names when it can name one, else `fallback`: how a node reads the Channel typed into it. */
export function eventChannelOr(raw: string | null | undefined, fallback: string): string {
    return typeof raw === 'string' && raw !== '' && isChannelName(raw) ? raw : fallback;
}

/** What a music event carries. */
export interface MusicEventInfo {
    source: 'music';
    /** The event's name ('Bar', 'Section', an event track's event…). */
    event: string;
    /** The music asset's name. */
    music: string;
    /** The node playing it (a MusicNode), or null for a player with none (Studio's preview). */
    node: object | null;
    /** The section playing (its name), '' between songs. */
    section: string;
    /** 1-based bar and beat within the section where it happened. */
    bar: number;
    beat: number;
    /** Audio-clock seconds it happened at. */
    time: number;
    /** A transition's sections, a stinger's name. */
    from?: string;
    to?: string;
    name?: string;
    /** An event track's event: its track (the name), its song beat (from 0 at bar 1), its value. */
    track?: string;
    songBeat?: number;
    value?: string | number;
    /** An event track's event that lasts: in beats, and in seconds. */
    length?: number;
    duration?: number;
}

/** What a dialogue event carries. */
export interface DialogueEventInfo {
    source: 'dialogue';
    event: string;
    /** The dialogue asset's name. */
    dialogue: string;
    /** The Dialogue node playing it. */
    node: object | null;
    /** The line's id, and its place in the dialogue ('' and -1 for the start and end). */
    line: string;
    index: number;
    /** Who says it (the speaker's name), and what (the whole caption). */
    speaker: string;
    text: string;
}

/** What a rhythm event carries (a Rhythm node judging a chart). */
export interface RhythmEventInfo {
    source: 'rhythm';
    /** The event's name ('Hit', 'Miss', 'ComboBreak'...). */
    event: string;
    /** The Rhythm node's name, and the node. */
    rhythm: string;
    node: object | null;
    /** The chart's name. */
    chart: string;
    /** The note's lane (its index), -1 for an event of the whole chart. */
    lane: number;
    /** The note's song beat. */
    beat: number;
    /** Perfect, Great, Good, Bad or Miss; null where there is none (ChartStart, a dropped hold's end). */
    judgement: 'Perfect' | 'Great' | 'Good' | 'Bad' | 'Miss' | null;
    /** Milliseconds the press was off (negative early), for a hit. */
    offset: number | null;
    /** The combo after it (ComboBreak: the combo that was broken), the score and the accuracy (0..1) so far. */
    combo: number;
    score: number;
    accuracy: number;
    /** Audio-clock seconds it happened at. */
    time: number;
    /** The note's id in this pass of the song, '' for an event of the whole chart. */
    note: string;
    /** HoldEnd: whether the hold was completed rather than dropped. */
    completed?: boolean;
    /** The note's tag, when it has one. */
    tag?: string;
}

/**
 * Fire an audio event at `target` (bubbling, then broadcast) on `channel`, or on the channel `name` itself says
 * (`'fx:Reveal'`). Builds nothing when no script listens: the info is made by `info(plainName)` only for a listener.
 * A name that is just `'*'` (an author's typo: it can't be sent) fires nothing.
 */
export function fireAudioEvent(name: string, channel: string, target: object | null, info: (event: string) => MusicEventInfo | DialogueEventInfo | RhythmEventInfo): void {
    if (!hasScriptListeners()) return;
    const [ch, plain] = resolveEvent(name, channel);
    if (plain === ANY_EVENT || !ch.hasListeners(plain)) return;
    ch.fire(plain, [info(plain)], target);
}
