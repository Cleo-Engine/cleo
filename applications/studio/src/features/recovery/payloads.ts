import type { Template } from '../../utils/templates';
import type { MaterialAsset } from '../../utils/materials';
import type { ModelAsset } from '../../utils/models';
import type { TerrainMaterialAsset } from '../../utils/terrainMaterials';

// What a recovery copy holds for the tab kinds whose working copy is a live scene of their own (EngineContext
// captureForRecovery builds them; hydrateTab builds the tab from them). The rest hold their provider's draft
// (sessionDrafts.ts) as it is, a script its source, a scene its stored blob.

/** A template tab: its tree as Save would read it, and (a variant) its base as it was when the tab opened. */
export interface RecoveredTemplate {
  template: Template;
  baseAtOpen?: Template;
}

/** A material tab: the asset as Save would write it, and (an instance) its parent as it was when the tab opened. */
export interface RecoveredMaterial {
  asset: MaterialAsset;
  parentMaterialAtOpen?: unknown;
}

export interface RecoveredModel {
  asset: ModelAsset;
}

export interface RecoveredTerrainMaterial {
  asset: TerrainMaterialAsset;
}
