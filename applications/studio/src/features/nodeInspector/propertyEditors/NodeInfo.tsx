import { Logger, Node, isEditorOwnedName } from 'cleo'
import type { MotionBlurMode, ProcessMode } from 'cleo'
import { useState, useEffect } from 'react';
import { useCleoEngine } from '../../EngineContext';
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { PropertyTable, PropertyRow, TextInput, ButtonWithConfirm, Toggle, Hint, SegmentedControl, Select, NumberInput } from '@cleo/app-kit/ui'
import { InfoIcon } from '../sectionIcons'
import { validateNodeName } from '../../../utils/nodeNames'
import { modelNodeOf } from '../../../utils/models'
import { useHistory } from '../../HistoryContext'
import { CONVERTIBLE_NODE_TYPES, findNodeTypeOption, nodeTypeLabel } from '../../sceneInspector/nodeTypeCatalog'
import { findAddItem } from '../../sceneInspector/addCatalog'
import { prepareNodeTypeChange, rebuildNodeInPlace } from '../../../utils/nodeTypeConversion'
import { isAttachable } from '../../../utils/scripts'
import { TEMPLATE_ID_VAR } from '../../../utils/templates'
import { isNameChanged } from '../../../utils/copyReference'
import OverrideMark from '../OverrideMark'
import { useInspectorLock } from '../inspectorLock';
import { copyLockApplies, restructureRefusal } from '../../../utils/copyEditing'
import { RenderLayerMaskDropdown } from '../renderLayerPickers'

// Node.processMode, as the select names them.
export const PROCESS_MODE_OPTIONS: { value: ProcessMode; label: string }[] = [
  { value: 'inherit', label: 'As its parent' },
  { value: 'pausable', label: 'Stops' },
  { value: 'whenPaused', label: 'Only runs while paused' },
  { value: 'always', label: 'Keeps running' },
  { value: 'disabled', label: 'Never runs' },
];

/** A node's groups as the Groups row shows them: comma separated. */
const groupsText = (node: Node) => node.groups.join(', ');

const MOTION_BLUR_OPTIONS: { value: MotionBlurMode; label: string; title: string }[] = [
  { value: 'full', label: 'Full', title: 'The true screen-space motion. A node travelling with the camera does not move on screen, so it already stays sharp.' },
  { value: 'objectOnly', label: 'Object', title: 'The camera’s contribution removed — stays sharp however hard the camera pans, but still blurs when the node crosses the world.' },
  { value: 'none', label: 'None', title: 'Never blurred, and never smeared over by neighbouring streaks either.' },
]

export default function NodeInfo(props: {node: Node, readOnly?: boolean, allowTypeChange?: boolean}) {
  const { eventEmitter: eventEmitter, editorScene, scriptAssetOf, attachScriptToNode, detachScriptFromNode, editorMode, editingTemplate, revertTemplateOverride, assetLibs } = useCleoEngine();
  // A placed template instance's ROOT keeps its own name (a per-instance override); everything inside it
  // keeps the template's names, which is what its children are found by.
  const instanceRoot = copyLockApplies(editorMode, editingTemplate) && !!props.node.getVariable(TEMPLATE_ID_VAR);
  // Sequencer mode keys nodes and never restructures them: no rename, type change or delete there.
  const lock = useInspectorLock();
  // A node the template made, inside a copy whose children are editable, keeps its name too: it is how the copy
  // finds it in its template (copyEditing.ts).
  const nameLocked = (!!props.readOnly && !instanceRoot) || lock.locked || (copyLockApplies(editorMode, editingTemplate) && !!restructureRefusal(props.node));
  const { push, silently } = useHistory();
  const [nodeName, setNodeName] = useState(props.node.name);
  const [spawnOnStart, setSpawnOnStart] = useState(props.node.spawnOnStart);
  const [motionBlur, setMotionBlur] = useState<MotionBlurMode>(props.node.motionBlur);
  const [viewmodel, setViewmodel] = useState(props.node.viewmodel);
  const [shadowOnly, setShadowOnly] = useState(props.node.shadowOnly);
  const [drawDistance, setDrawDistance] = useState(props.node.drawDistance);
  const [renderLayers, setRenderLayers] = useState({ mask: props.node.renderLayers, inherited: props.node.renderLayersInherited });
  const [groups, setGroupsText] = useState(groupsText(props.node));
  const [processMode, setProcessMode] = useState<ProcessMode>(props.node.processMode);
  const [converting, setConverting] = useState(false);

  useEffect(() => {
    setNodeName(props.node.name);
    setSpawnOnStart(props.node.spawnOnStart);
    setMotionBlur(props.node.motionBlur);
    setViewmodel(props.node.viewmodel);
    setShadowOnly(props.node.shadowOnly);
    setDrawDistance(props.node.drawDistance);
    setRenderLayers({ mask: props.node.renderLayers, inherited: props.node.renderLayersInherited });
    setGroupsText(groupsText(props.node));
    setProcessMode(props.node.processMode);
  }, [props.node]);

  // The scene tree's inline rename mutates the same node object, so the effect above never re-runs for it.
  useEffect(() => {
    const onSceneChanged = (e?: { kind?: string; node?: Node }) => {
      if (e?.kind === 'name' && e.node === props.node) setNodeName(props.node.name);
    };
    eventEmitter.on('SCENE_CHANGED', onSceneChanged);
    return () => { eventEmitter.off('SCENE_CHANGED', onSceneChanged) };
  }, [eventEmitter, props.node]);

  // spawnOnStart is a RUNTIME rule: editing scenes set scene.spawnRulesEnabled = false, so the node stays
  // visible here whatever this says.
  const handleSpawnOnStartChange = (value: boolean) => {
    setSpawnOnStart(value);
    props.node.spawnOnStart = value;
    eventEmitter.emit('SCENE_CHANGED');
  }

  // The setter fans out to descendants, so setting it on an imported model's holder node reaches the
  // ModelNodes underneath — which are the ones the renderer actually draws.
  const handleMotionBlurChange = (value: MotionBlurMode) => {
    setMotionBlur(value);
    props.node.motionBlur = value;
    eventEmitter.emit('SCENE_CHANGED');
  }

  // Fans out to descendants, like motion blur.
  const handleViewmodelChange = (value: boolean) => {
    setViewmodel(value);
    props.node.viewmodel = value;
    eventEmitter.emit('SCENE_CHANGED');
  }

  // Fans out to descendants, like the viewmodel flag.
  const handleShadowOnlyChange = (value: boolean) => {
    setShadowOnly(value);
    props.node.shadowOnly = value;
    eventEmitter.emit('SCENE_CHANGED');
  }

  const handleGroupsChange = () => {
    props.node.setGroups(groups.split(','));
    setGroupsText(groupsText(props.node));
    eventEmitter.emit('SCENE_CHANGED');
  }

  const handleProcessModeChange = (value: ProcessMode) => {
    setProcessMode(value);
    props.node.processMode = value;
    eventEmitter.emit('SCENE_CHANGED');
  }

  // Not a fan-out either: the children that set none of their own follow it (Node.renderLayers).
  const handleRenderLayersChange = (mask: number) => {
    props.node.renderLayers = mask;
    setRenderLayers({ mask: props.node.renderLayers, inherited: false });
    eventEmitter.emit('SCENE_CHANGED');
  }
  const handleRenderLayersInherit = () => {
    props.node.inheritRenderLayers();
    setRenderLayers({ mask: props.node.renderLayers, inherited: true });
    eventEmitter.emit('SCENE_CHANGED');
  }

  // Not a fan-out: the renderer culls the whole subtree from this one node's distance.
  const handleDrawDistanceChange = (value: number) => {
    const next = Math.max(0, value);
    setDrawDistance(next);
    props.node.drawDistance = next;
    eventEmitter.emit('SCENE_CHANGED');
  }

  // The node OBJECT is replaced by a conversion while its id is not, so nothing keyed on the id re-resolves
  // on its own: useSelectedNode's effect deps are [editorScene, selectedNode] and neither changed, so this
  // panel would keep rendering the destroyed node; and HistoryContext's snapshot baseline for the id still
  // holds the OLD type's subtree, so the next unrelated edit would record an undo that also reverts the
  // conversion. Clearing the selection and re-setting it in a LATER task re-runs both effects — same-tick
  // React would batch the pair into a no-op state write.
  const reselectAfterConvert = (id: string) => {
    eventEmitter.emit('SCENE_CHANGED', { kind: 'structure' });
    eventEmitter.emit('SELECT_NODE', null);
    setTimeout(() => eventEmitter.emit('SELECT_NODE', id), 0);
  }

  const handleTypeChange = async (target: string) => {
    const option = findNodeTypeOption(target);
    if (!option || option.nodeType === props.node.nodeType || converting) return;
    // A <select> can fire again while a heavy root is still serializing, and the second call would
    // serialize a node the first is about to destroy.
    setConverting(true);
    const scene = editorScene;
    const nodeId = props.node.id;
    try {
      const item = option.defaultFrom ? findAddItem(option.defaultFrom) : undefined;
      // The Character item makes a Collider holding the Character: the payload is the Character's.
      const prepared = await prepareNodeTypeChange(props.node, option.nodeType,
        item ? async () => { const made = await item.create({ editorScene: scene, eventEmitter }); return made.character ?? made; } : null);
      if (!prepared) return;
      const { before, after } = prepared;

      // A script asset declares the node class it extends, and the link is keyed by node id — so it would
      // survive the rebuild and leave a Character script attached to a node that is no longer a Character,
      // to be re-applied on the next save. Decided BEFORE the rebuild so the undo can put it back; scripts
      // based on plain `node` attach to anything and are never touched.
      const script = scriptAssetOf(props.node);
      const strandedScript = script && !isAttachable(script, option.nodeType) ? script : null;

      // The rebuild fires a `remove` and an `add` structural event, which the recorder would file as two
      // unrelated undo steps, neither of which reverses the conversion. One hand-built entry replaces both.
      // `silently` only suspends for the duration of a SYNCHRONOUS call, which is why the async prep above
      // is already done by this point.
      const applyAfter = () => {
        silently(() => {
          const node = rebuildNodeInPlace(scene, after);
          // unlinkScript clears both the __scriptId variable and the id-keyed source, so the redo has to
          // repeat it: the `after` blob still carries the variable it was serialized with.
          if (node && strandedScript) detachScriptFromNode(node);
        });
        reselectAfterConvert(nodeId);
      }
      const applyBefore = () => {
        silently(() => {
          const node = rebuildNodeInPlace(scene, before);
          // `before` restores the __scriptId variable, but not the source in the scripts map — only
          // attachScriptToNode writes that.
          if (node && strandedScript) attachScriptToNode(node, strandedScript.id);
        });
        reselectAfterConvert(nodeId);
      }

      applyAfter();
      if (strandedScript)
        Logger.warn(`Detached script "${strandedScript.name}": it extends ${strandedScript.baseType} and cannot attach to a ${option.nodeType} node.`, 'Studio');
      push({ label: `Change type to ${option.label}`, undo: applyBefore, redo: applyAfter });
    } catch (e) {
      Logger.error(`Could not change node type to ${option.label}: ${e}`, 'Studio');
    } finally {
      setConverting(false);
    }
  }

  const handleNodeNameChange = () => {
    if (nodeName === props.node.name) return;
    // Same rules as the scene tree's inline rename, kept in one place so the two cannot drift.
    const problem = validateNodeName(nodeName);
    if (problem) {
      Logger.warn(problem, 'Studio');
      setNodeName(props.node.name);
      return;
    }
    props.node.name = nodeName
    eventEmitter.emit('SCENE_CHANGED');
    eventEmitter.emit('SELECT_NODE', props.node.id);
  }

  const childCount = props.node.children.filter((child) => !isEditorOwnedName(child.name)).length;

  // Only nodes that put geometry on screen. The flag lives on Node so a holder can set it for its whole
  // subtree, but offering it on a light or an audio node would be noise.
  const hasGeometry = !!modelNodeOf(props.node);

  // Any descendant that carries its own spawnOnStart=false — it will NOT wake when this node spawns.
  const hasDormantDescendant = (function anyDormant(node: Node): boolean {
    return node.children.some((child) => !child.spawnOnStart || anyDormant(child));
  })(props.node);

  return (
    <Collapsable title='Node Information' icon={<InfoIcon />} persistKey='nodeInfo'>
      <div className='w-full p-2'>
        <PropertyTable columns={['28%', '72%']}>
          <PropertyRow label='Name'>
            {props.node.name !== 'root'
              ? <div className='flex items-center gap-1'>
                  <TextInput disabled={nameLocked} className={nameLocked ? 'opacity-60 flex-1' : 'flex-1'} value={nodeName} onChange={setNodeName} onBlur={handleNodeNameChange} />
                  {instanceRoot && isNameChanged(props.node, assetLibs()) &&
                    <OverrideMark onRevert={() => revertTemplateOverride(props.node, 'name')} />}
                </div>
              : <span className='text-muted'>{props.node.name}</span>}
          </PropertyRow>
          <PropertyRow label='ID'><span className='text-muted'>{props.node.id}</span></PropertyRow>
          <PropertyRow label='Type'
            hint={props.allowTypeChange
              ? 'What this template becomes when it is placed. Changing it rebuilds the root in place: its name, transform, children, variables, script and physics are kept, and everything specific to the old type — the mesh, the light, the camera — is replaced with a default for the new one. A Camera Rig arrives without its camera, since the children you already have are kept instead. Undoable.'
              : undefined}>
            {props.allowTypeChange && !props.readOnly && !lock.locked
              ? <Select className='w-full' value={props.node.nodeType} disabled={converting}
                  onChange={(e) => void handleTypeChange(e.target.value)}>
                  {/* A root that is already something not on the list — an old template rooted at a skybox —
                      still needs its own value present, or the select silently displays the first option. */}
                  {!findNodeTypeOption(props.node.nodeType) &&
                    <option value={props.node.nodeType}>{nodeTypeLabel(props.node.nodeType)}</option>}
                  {CONVERTIBLE_NODE_TYPES.map(o => <option key={o.nodeType} value={o.nodeType}>{o.label}</option>)}
                </Select>
              : <span className='text-muted'>{nodeTypeLabel(props.node.nodeType)}</span>}
          </PropertyRow>
          <PropertyRow label='Children' divider={props.node.name !== 'root'}><span className='text-muted'>{childCount}</span></PropertyRow>
          {props.node.name !== 'root' &&
            <PropertyRow label='Spawn on start' divider={false}
              hint={`Off, the node stays dormant when the application starts — no rendering, updates, animation or physics — until a script calls spawn() on it. It is still findable: this.findNode('${props.node.name}').spawn(). Only onConstruct runs while dormant, so a node can spawn itself from there.`}>
              <Toggle checked={spawnOnStart} disabled={props.readOnly} onChange={handleSpawnOnStartChange} />
            </PropertyRow>
          }
          {props.node.name !== 'root' &&
            <PropertyRow label='Groups' divider={false}
              hint={`Names this node shares with others, separated by commas: a script finds every node in a group, or calls a method on all of them at once (this.scene.nodesInGroup('enemies'), this.scene.callGroup('enemies', 'alert')).`}>
              <TextInput className='w-full' value={groups} disabled={props.readOnly} placeholder='None'
                onChange={setGroupsText} onBlur={handleGroupsChange} />
            </PropertyRow>
          }
          {props.node.name !== 'root' &&
            <PropertyRow label='While paused' divider={hasGeometry}
              hint='Whether this node runs (its script, actions, timers and AI) while the application is paused. Stops: the default for the application. Only runs while paused: a pause menu. Keeps running: a menu that also opens it, a clock, music. Never runs: switched off. As its parent: whatever the node above it does. Physics and despawn fades always stop while paused.'>
              <Select className='w-full' value={processMode} disabled={props.readOnly}
                onChange={(e) => handleProcessModeChange(e.target.value as ProcessMode)}>
                {PROCESS_MODE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
            </PropertyRow>
          }
          {props.node.name !== 'root' &&
            <PropertyRow label='Render layers' divider={false}
              hint='The render layers this node and everything under it is on (Options ▸ Project ▸ Layers ▸ Render layers): a camera draws it when its Renders holds one of them, and a light lights a camera when its Lit by holds one of the light’s. As its parent unless set here; a child that sets its own keeps it. A light only one camera is lit by (an IR flood for night vision) goes on a layer of its own, and only lights on Default bake into probes and GI Volumes.'>
              <RenderLayerMaskDropdown value={renderLayers.mask} inherited={renderLayers.inherited} disabled={props.readOnly}
                onChange={handleRenderLayersChange} onInherit={handleRenderLayersInherit} />
            </PropertyRow>
          }
          {props.node.name !== 'root' && hasGeometry &&
            <PropertyRow label='Motion blur' divider={false}
              hint='How much of the frame’s motion may blur this node. Full is the true screen motion — a character travelling with the camera does not move on screen and so is already sharp. Object removes the camera’s contribution, keeping the node crisp under any camera move while its own motion still streaks. None is never blurred at all, and is protected from neighbouring streaks too. Applies to the whole subtree.'>
              <SegmentedControl<MotionBlurMode> size='sm' grow className='flex w-full'
                options={props.readOnly ? MOTION_BLUR_OPTIONS.map(o => ({ ...o, disabled: true })) : MOTION_BLUR_OPTIONS}
                value={motionBlur} onChange={handleMotionBlurChange} />
            </PropertyRow>
          }
          {props.node.name !== 'root' && hasGeometry &&
            <PropertyRow label='Viewmodel' divider={false}
              hint='Draw this node as a first-person viewmodel (the arms and weapon under the player’s camera): with the camera’s Viewmodel Field of View instead of the world’s, and pulled toward the camera when a script lowers the camera’s viewmodelDepth so it stays clear of walls at the same size on the screen. It is never culled. Applies to the whole subtree.'>
              <Toggle checked={viewmodel} disabled={props.readOnly} onChange={handleViewmodelChange} />
            </PropertyRow>
          }
          {props.node.name !== 'root' && hasGeometry &&
            <PropertyRow label='Shadow only' divider={false}
              hint='Draw this node into shadow maps alone: no camera sees it (nor a reflection probe or a capture), but it still casts its shadow. A first-person player’s own body, hidden from the eye it would fill while its shadow stays on the ground. It keeps animating. Applies to the whole subtree.'>
              <Toggle checked={shadowOnly} disabled={props.readOnly} onChange={handleShadowOnlyChange} />
            </PropertyRow>
          }
          {props.node.name !== 'root' && hasGeometry &&
            <PropertyRow label='Draw distance' divider={false}
              hint='Metres from the camera to this node past which it and everything under it stop drawing and casting shadows; animated models in it also stop posing. It comes back once the camera is within 90% of the distance. Scripts, AI and physics keep running. 0 draws at any distance.'>
              <NumberInput value={drawDistance} min={0} step={5} disabled={props.readOnly} onChange={handleDrawDistanceChange} />
            </PropertyRow>
          }
        </PropertyTable>
        {props.node.name !== 'root' && !spawnOnStart && <>
          {/* The trap that costs an hour: flagging a group AND its contents, then spawning the group and
              seeing nothing. Descendants keep their own flag by design (a spawner must not fire everything
              parked under it), so say so exactly where it is set. */}
          {hasDormantDescendant &&
            <Hint className='mt-1 text-warning'>A node below this one is also set to not spawn on start, and will stay dormant when this one spawns. Use <code>spawn(&#123; subtree: true &#125;)</code> to wake the whole group.</Hint>
          }
        </>}
        {/* Not for an editor-owned node (a LOD preview, a preview tab's holder): Studio built it and
            tracks it, deleting it records nothing and marks nothing, and the tab would stop working. */}
        {props.node.name !== 'root' && !props.node.isEditorOwned && !lock.locked &&
          <div className='mt-2'>
            {/* Synchronous removal, not Node.remove(): that only sets markForRemoval and leaves the node
                in the tree until a later Scene.update sweep. Anything reading the tree in between — the
                mesh/template save paths do exactly this — sees a node the user has already deleted, and
                serialized it. Every other removal site in Studio uses removeNode for this reason
                (see sceneResync.ts, addCatalog.ts, PositionGizmo.tsx). */}
            <ButtonWithConfirm onClick={() => editorScene.removeNode(props.node)}>Delete</ButtonWithConfirm>
          </div>
        }
      </div>
    </Collapsable>
  )
}
