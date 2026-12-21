// What the Live data feature adds to the engine API (scripts' `import { ... } from 'cleo'`, and the full barrel
// src/cleo.ts). The runtime barrel src/cleoCore.ts leaves these out: a published application loads the feature as a
// chunk.
import { CleoEngine } from "../../core/engine";
import { dataHub } from "../../data/hub";
import type { DataRecord } from "../../data/source";
import type { DataSourceStatus } from "../../data/transports";

export { DataBindingNode, DATA_BINDING_TARGETS, DATA_BINDING_MODES } from "../../core/scene/nodes/dataBindingNode";
export type { DataBindingTarget, DataMatchIn, DataMatchBy, DataStaleMode, DataBindingMode, DataBindingContext } from "../../core/scene/nodes/dataBindingNode";
export { DataHub, DATA_CHANNEL, dataHub } from "../../data/hub";
export type { DataSourceState, DataHubOptions } from "../../data/hub";
export {
    parseDataSourceDef, defaultDataSource, readRecords, readPath as readDataPath, parseCsv, coerceField as coerceDataField, parseColor as parseDataColor,
    DATA_TRANSPORTS, DATA_AUTH_KINDS, DATA_FIELD_TYPES,
} from "../../data/source";
export type { DataSourceDef, DataFieldDef, DataRecord, DataTransportKind, DataAuthKind, DataFieldType, MessageMeta } from "../../data/source";
export { applyMapping, parseMapping, formatText as formatDataText, defaultDataGradient, DATA_MAPPING_KINDS } from "../../data/mapping";
export type { DataMapping, DataMappingKind, MappingStep } from "../../data/mapping";
export { openTransport, RECONNECT_BACKOFF } from "../../data/transports";
export type { DataSourceStatus, DataTransport, TransportEnv, TransportSink } from "../../data/transports";
export { MqttReader, encodeConnect, encodeSubscribe, topicMatches } from "../../data/mqtt";

/**
 * Live data from scripts: the application's data sources (Studio's Data Source assets), their latest readings, and each
 * new one as it arrives. A source is named as in Studio.
 *
 *   const temp = Data.get('Plant sensors', 'pump-3', 'temp')
 *   this.listen('data:Plant sensors', (record: DataRecord) => { ... })
 */
export const Data = {
    /** The latest reading of thing `key` (of any thing, without one), or null. */
    latest(source: string, key?: string): DataRecord | null {
        return dataHub().latest(source, key);
    },
    /** One value of thing `key`'s latest reading, or undefined. */
    get(source: string, key: string, field: string): unknown {
        return dataHub().latest(source, key)?.values[field];
    },
    /** The things source `source` has reported, by key. */
    keys(source: string): string[] {
        return [...(dataHub().state(source)?.latest.keys() ?? [])];
    },
    /** The last readings of thing `key`, oldest first. */
    history(source: string, key: string): readonly DataRecord[] {
        return dataHub().state(source)?.history.get(key) ?? [];
    },
    /** What the source is doing: connecting, open, waiting for the page, ... */
    status(source: string): DataSourceStatus | 'unknown' {
        return dataHub().state(source)?.status ?? 'unknown';
    },
    /**
     * Called with each new reading of the source, at the frame's event flush; keeps it open meanwhile. Returns the
     * function that stops it early. Switching or releasing the scene stops it automatically (a node's `this.listen('data:<source>', …)` stops by itself when the node goes).
     */
    on(source: string, fn: (record: DataRecord) => void): () => void {
        const stop = dataHub().listen(source, fn);
        return CleoEngine.instance?.context?.attachment.own(stop) ?? stop;
    },
    /** Keep the source open until manual release or the end of this scene attachment. */
    hold(source: string): () => void {
        const release = dataHub().hold(source);
        return CleoEngine.instance?.context?.attachment.own(release) ?? release;
    },
    /** Hand the source readings, as one of its messages would carry them: a simulated feed, a test. */
    push(source: string, records: unknown): void {
        dataHub().push(source, records);
    },
    /** The token the source signs in with (its Auth is Token). Never written into the application: hand it over at run time. */
    auth(source: string, token: string): void {
        dataHub().auth(source, token);
    },
};
