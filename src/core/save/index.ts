// Saving and loading application state. Scripts use `Saves`; hosts (the player, Studio's play mode) build
// runtime scenes through `parseRuntimeScene` and install a store with `setSaveStore`.

export { Saves, setSaveStore, getSaveStore } from './saves';
export type { SaveOptions, LoadOptions, SaveStoreOptions } from './saves';
export { parseRuntimeScene, parseRuntimeSceneSliced, resetSaveSession, beginSaveSessionFrom, captureOutgoing, sessionPlayTime } from './session';
export { captureScene } from './capture';
export {
    createMemorySaveStore, createIndexedDbSaveStore, createBridgeSaveStore, createTextSaveStore, SAVES_CHANNEL,
} from './stores';
export type { SaveStore, SaveTextBackend, SaveFilesBridge, IndexedDbSaveStoreOptions, SavesChangedMessage } from './stores';
export {
    SAVE_FORMAT, SAVE_FORMAT_VERSION, isValidSlot, validateSaveDocument, migrateSaveDocument, slotInfoOf, emptySceneMemory,
} from './doc';
export type { SaveDocument, SaveSlotInfo, SceneMemory, SavedNodeState, SavedSpawn, SavedRef, SaveMigrator } from './doc';
