/**
 * Ducking: while a trigger bus has a voice louder than a rule's threshold, its target bus is turned down by the rule's
 * amount (dialogue ducks music). Driven by what the trigger bus's voices are PLAYING (each voice's gain times its
 * sample's loudness at its playhead, Sound.voiceLevel), not by measuring the bus's signal with an analyser: that is
 * deterministic, costs a few multiplications a frame, needs no per-frame reads from the audio thread, and works the
 * same while a movie records (where nothing is heard).
 *
 * Pure: the mixer feeds it levels and time, and applies the gains it returns.
 */

import type { DuckRule } from './mixerConfig';
import { dbToGain, VOLUME_MIN_DB } from './mixerConfig';

interface RuleState {
    /** dB, 0 (open) down to the rule's amount. */
    reduction: number;
    /** Audio-clock seconds the duck holds until, after its trigger last spoke. */
    holdUntil: number;
}

export class Ducker {
    private readonly _state = new Map<string, RuleState>();

    /**
     * Advance every rule by `dt` seconds to `now`, given each bus's loudest voice in dB (`levels`, a bus absent being
     * silent). Returns each target bus's duck gain (linear; the deepest of the rules on it), every target of an
     * enabled rule included, so a released duck comes back to 1.
     */
    public update(rules: readonly DuckRule[], levels: ReadonlyMap<string, number>, now: number, dt: number): Map<string, number> {
        const step = Math.max(0, dt);
        const out = new Map<string, number>();
        const seen = new Set<string>();
        for (const rule of rules) {
            if (!rule.enabled) continue;
            seen.add(rule.id);
            const state = this._state.get(rule.id) ?? { reduction: 0, holdUntil: -Infinity };
            const level = levels.get(rule.trigger) ?? VOLUME_MIN_DB;
            if (level >= rule.threshold) state.holdUntil = now + rule.hold;
            const ducking = now <= state.holdUntil;
            const target = ducking ? rule.amount : 0;
            // Linear in dB: the whole amount over `attack` going down, over `release` coming back.
            const time = ducking ? rule.attack : rule.release;
            const rate = time > 0 ? Math.abs(rule.amount) / time : Infinity;
            const delta = target - state.reduction;
            state.reduction = Math.abs(delta) <= rate * step ? target : state.reduction + Math.sign(delta) * rate * step;
            this._state.set(rule.id, state);
            const gain = dbToGain(state.reduction);
            out.set(rule.target, Math.min(out.get(rule.target) ?? 1, gain));
        }
        for (const id of [...this._state.keys()]) if (!seen.has(id)) this._state.delete(id);
        return out;
    }

    /** A rule's reduction now, dB (0 when open or unknown). */
    public reduction(ruleId: string): number { return this._state.get(ruleId)?.reduction ?? 0; }

    public reset(): void { this._state.clear(); }
}

/**
 * The envelope a rule makes for a trigger that speaks from 0 for `speak` seconds: the target's reduction in dB at `t`.
 * What Studio draws for a rule.
 */
export function duckEnvelope(rule: Pick<DuckRule, 'amount' | 'attack' | 'hold' | 'release'>, speak: number, t: number): number {
    const amount = Math.min(0, rule.amount);
    if (t <= 0) return 0;
    const down = rule.attack > 0 ? Math.max(amount, amount * (Math.min(t, speak) / rule.attack)) : amount;
    const releaseFrom = speak + rule.hold;
    if (t <= releaseFrom) return down;
    // The reduction reached when the release starts (the attack may not have finished in a short speech).
    const reached = rule.attack > 0 ? Math.max(amount, amount * (speak / rule.attack)) : amount;
    const up = rule.release > 0 ? Math.abs(amount) / rule.release : Infinity;
    return Math.min(0, reached + up * (t - releaseFrom));
}
