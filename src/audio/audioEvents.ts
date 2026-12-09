/**
 * The `audio` event channel: what the sound does that game logic follows. Music fires its sections, bars, beats,
 * markers and stingers here; dialogue its lines. Each is fired AT the node that plays it (so `@eventListener` on it or
 * an ancestor hears it), then broadcast to the channel's own listeners (`@onEvent('audio:Bar')`, `@onMusicEvent`).
 *
 * A leaf: it imports only the event hub, so the music player and the nodes can both use it.
 */

import { getChannel, hasScriptListeners } from '../core/events/hub';

export const AUDIO_CHANNEL = 'audio';

/** The music events: also each marker's own name, fired as itself. */
export type MusicEventName = 'MusicStart' | 'MusicEnd' | 'Section' | 'Transition' | 'Bar' | 'Beat' | 'Marker' | 'Stinger' | 'Loop';

/** What a music event carries. */
export interface MusicEventInfo {
    source: 'music';
    /** The event's name ('Bar', 'Section', a marker's name…). */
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
    /** A transition's sections, a stinger's or marker's name. */
    from?: string;
    to?: string;
    name?: string;
}

/** The dialogue events: also each line's own event name. */
export type DialogueEventName = 'DialogueStart' | 'DialogueEnd' | 'Line' | 'LineEnd';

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
 * Fire an audio event at `target` (bubbling, then broadcast). Builds nothing when no script listens: the info is
 * made by `info()` only for a listener.
 */
export function fireAudioEvent(name: string, target: object | null, info: () => MusicEventInfo | DialogueEventInfo | RhythmEventInfo): void {
    if (!hasScriptListeners()) return;
    const channel = getChannel(AUDIO_CHANNEL);
    if (!channel.hasListeners(name)) return;
    channel.fire(name, [info()], target);
}
