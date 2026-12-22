import { Node, type DrawnShape2DNode, type LineNode, type TrailNode, SkyboxNode, LightNode, LightProbeNode, DecalNode, CameraNode, PhysicalCameraNode, WideCameraNode, CameraRigNode, SpriteNode, TilemapNode, LandscapeNode, VolumetricCloudsNode, SkyAtmosphereNode, UINode, UIRootNode, isUINodeType, SkyLightNode, WindNode, WeatherNode, SoundNode, CharacterNode, ControllerNode, NavMeshNode, ParticleSystemNode, SpriteEffectNode, ForceFieldNode, WaterVolumeNode, OcclusionVolumeNode, ExposureVolumeNode, ReverbZoneNode, FootstepsNode, FaceNode, MusicNode, DialogueNode, GIVolumeNode, VolumetricFogNode, ClothNode, SequenceNode, Camera2DNode, Room2DNode, ParallaxLayerNode, CharacterBody2DNode, Body2DNode, LightOccluder2DNode, ColliderNode, TriggerNode, VehicleNode, WheelNode, StartPointNode, InstancedModelNode, JointNode, DataBindingNode, ElementModelNode, PointCloudNode, SplatNode, ModelNode } from 'cleo'
import type { VolumeScanNode, MapTilesNode, VideoNode } from 'cleo'
import MaterialSlot from './MaterialSlot'
import RigSlot from './RigSlot';
import MorphsSlot from '../../morphs/MorphsSlot'
import FaceNodeEditor from '../../face/FaceNodeEditor'
import ModelSlot from './ModelSlot'
import ShapeSection from './ShapeSection'
import SocketAttachSlot from './SocketAttachSlot'
import SkyboxEditor from './SkyboxEditor'
import TransformEditor from './TransformEditor'
import LightEditor from './LightEditor'
import LightProbeEditor from './LightProbeEditor'
import DecalEditor from './DecalEditor'
import { nodeSupportsMaterial } from '../../../utils/materials'
import NodeInfo from './NodeInfo'
import CameraEditor from './CameraEditor'
import PhysicalCameraEditor from './PhysicalCameraEditor'
import WideCameraEditor from './WideCameraEditor'
import SpriteEditor from './SpriteEditor'
import AnimatedSpriteEditor from './SpriteSheetEditor'
import VolumetricCloudsEditor from './VolumetricCloudsEditor'
import SkyAtmosphereEditor from './SkyAtmosphereEditor'
import SkyLightEditor from './SkyLightEditor'
import WindEditor from './WindEditor'
import WeatherEditor from './WeatherEditor'
import CameraRigEditor from './CameraRigEditor'
import CharacterEditor from './CharacterEditor'
import ControllerEditor from './ControllerEditor'
import NavMeshEditor from './NavMeshEditor'
import SoundEditor from './SoundEditor'
import ParticleSystemEditor from './ParticleSystemEditor'
import SpriteEffectNodeEditor from './SpriteEffectNodeEditor'
import ForceFieldEditor from './ForceFieldEditor'
import ClothEditor from './ClothEditor'
import { VehicleEditor, WheelEditor } from './VehicleEditor'
import { JointEditor } from '../physicsEditors/JointEditor'
import { DataBindingEditor } from '../../data/DataBindingEditor'
import { MapTilesEditor } from '../../mapTiles/MapTilesEditor'
import { ElementModelEditor } from '../../elements/ElementModelEditor'
import { PointCloudEditor } from '../../scans/PointCloudEditor'
import { SplatEditor } from '../../scans/SplatEditor'
import { VolumeScanEditor } from '../../volumeScans/VolumeScanEditor'
import { VideoEditor } from '../../video/VideoEditor'
import WaterVolumeEditor from './WaterVolumeEditor'
import OcclusionVolumeEditor from './OcclusionVolumeEditor'
import StartPointEditor from './StartPointEditor'
import InstancedModelEditor from '../../instancedModels/InstancedModelEditor'
import ExposureVolumeEditor from './ExposureVolumeEditor'
import ReverbZoneEditor from './ReverbZoneEditor'
import FootstepsEditor from './FootstepsEditor'
import { ListenerEditor } from './DeclaredNodeCard'
import { LineEditor, Shape2DEditor, TrailEditor } from '../../ribbons/RibbonEditors'
import MusicNodeEditor from './MusicNodeEditor'
import DialogueNodeEditor from './DialogueNodeEditor'
import GIVolumeEditor from './GIVolumeEditor'
import SequenceEditor from './SequenceEditor'
import VolumetricFogEditor from './VolumetricFogEditor'
import TilemapEditor from './TilemapEditor'
import { Camera2DEditor, Room2DEditor, ParallaxLayerEditor } from './Camera2DEditors'
import { CharacterBody2DEditor, Body2DEditor } from './Physics2DEditors'
import LightOccluder2DEditor from './LightOccluder2DEditor'
import { ColliderEditor, TriggerEditor } from '../physicsEditors/ColliderEditor'
import LandscapeEditor from './LandscapeEditor'
import SceneSettings from './SceneSettings'
import UIEditor from './UIEditor'
import { isRootNode } from '../useSelectedNode'
import SaveEditor from './SaveEditor'
import NetSyncEditor from './NetSyncEditor'
import { TEMPLATE_ID_VAR, isWithinTemplateInstance } from '../../../utils/templates'
import ExposedProperties from '../ExposedProperties'
import { useCleoEngine } from '../../EngineContext'
import { DocScope } from '@cleo/app-kit/ui'
import { useInspectorLock } from '../inspectorLock'
import { copyAround, copyLockApplies, isLockedInCopy } from '../../../utils/copyEditing'
import { usesNodeTransform } from '../../../utils/usesNodeTransform'

export default function PropertyEditor(props: {node: Node, readOnly?: boolean}) {
  const { activeTab, editorMode, editingTemplate, templateRootId, projectSettings, isSimulating } = useCleoEngine();
  const lock = useInspectorLock();
  const root = isRootNode(props.node);
  const ro = !!props.readOnly;
  // The template root, and only it. A template's whole point is that its root is the thing you place, and
  // enterTemplateEditor has to pick a type before you know what you are building — so the choice belongs
  // here, after the fact. Every other node keeps the plain read-only Type row.
  const allowTypeChange = editingTemplate && props.node.id === templateRootId;
  // A screen-space UI element has no meaningful world transform: the anchor solve owns its position. A
  // WORLD-space canvas is the exception — its `position` is the point it projects from.
  const isUI = isUINodeType(props.node.nodeType);
  const showTransform = !root && usesNodeTransform(props.node);

  // Gated on the tab kind: a template/model tab's throwaway scene also has a root named 'root', and that
  // one is not a scene asset.
  if (root && activeTab.kind === 'scene') return <SceneSettings />;

  // The inspector is documented on its own page whatever panel page hosts it (scene, template, model);
  // editors described elsewhere (materials, UI, audio, terrain, 2D, particles) open their own scope.
  return (
    <DocScope page='studio/node-inspector'>
        {/* NodeInfo (name locked, Delete kept) and Transform stay editable for instances. */}
        <NodeInfo node={props.node} readOnly={ro} allowTypeChange={allowTypeChange} />
        {/* Inside a copy whose children are locked, a node stands where its template puts it; the copy's root and
            what Editable Children opens move freely. */}
        {showTransform && (copyLockApplies(editorMode, editingTemplate) && !isSimulating && copyAround(props.node) && isLockedInCopy(props.node)
          ? <fieldset disabled className='opacity-60 border-0 m-0 p-0 min-w-0'><TransformEditor node={props.node} /></fieldset>
          : <TransformEditor node={props.node} />)}
        {/* What a save keeps of this node. Editable on a template instance's root, like its name: whether a
            placement is Saved is the placement's choice (sceneResync carries it across a rebuild). On a
            template's own root it makes every copy a script instantiates a Saved one. */}
        {!root && !isUI &&
          <SaveEditor node={props.node} readOnly={ro && !props.node.getVariable(TEMPLATE_ID_VAR)} />}
        {/* Online play: whether the host sends this node to its players. Only while the project plays online. */}
        {!root && !isUI && projectSettings.netsync.enabled &&
          <NetSyncEditor node={props.node} readOnly={ro && !props.node.getVariable(TEMPLATE_ID_VAR)} />}

        {/* Which model asset this subtree came from. Outside the fieldset below on purpose: it is a label
            and a navigation button, not an edit, and jumping to the asset is exactly what you want from a
            read-only template instance. Renders itself away for anything not placed from a model. */}
        {!root && <ModelSlot node={props.node} />}
        {/* In its place on a built-in shape: the parameters its mesh is made from. */}
        {!root && <fieldset disabled={ro} className={`${ro ? 'opacity-60' : ''} border-0 m-0 p-0 min-w-0`}><ShapeSection node={props.node} /></fieldset>}

        {/* A placed template copy's root: what its template exposes, set on this copy (outside the fieldset below,
            which locks the rest of the copy). */}
        {copyLockApplies(editorMode, editingTemplate) && !isSimulating && !!props.node.getVariable(TEMPLATE_ID_VAR) && !isWithinTemplateInstance(props.node.parent) &&
          <ExposedProperties root={props.node} />}

        {/* Everything else is disabled in one shot for a template instance. */}
        <fieldset disabled={ro} className={`${ro ? 'opacity-60' : ''} border-0 m-0 p-0 min-w-0`}>
          {/* Models and decals: the one predicate every material helper uses, so the slot shows exactly
              where linking, save propagation and deletion work. */}
          { nodeSupportsMaterial(props.node) && <fieldset disabled={lock.locked} title={lock.locked ? lock.reason : undefined} className='border-0 m-0 p-0 min-w-0'><MaterialSlot node={props.node} /></fieldset> }
          {/* A node that IS a skinned model, or is the ROOT of an instance holding one — `ownSkinnedModelNodeOf`,
              never a subtree search, so the section is about the selected node rather than anything below it.
              It renders away otherwise. The only animation and ragdoll section on a model node: the skeleton
              owns the clips, animators and ragdoll profile, and its "This character" rows hold what the node
              decides for itself (which animator, clip overrides, ragdoll mass and push). */}
          { !root && <fieldset disabled={lock.locked} title={lock.locked ? lock.reason : undefined} className='border-0 m-0 p-0 min-w-0'><RigSlot node={props.node} /></fieldset> }
          {/* This placement's own morph values, on every model of it that has the morph. Renders away without morphs. */}
          { !root && <MorphsSlot node={props.node} /> }
          { props.node.nodeType === 'sprite' && <SpriteEditor node={props.node as SpriteNode} /> }
          { props.node.nodeType === 'animatedSprite' && <AnimatedSpriteEditor /> }
          { props.node.nodeType === 'light' && <LightEditor node={props.node as LightNode} /> }
          { props.node.nodeType === 'lightProbe' && <LightProbeEditor node={props.node as LightProbeNode} /> }
          { props.node.nodeType === 'exposureVolume' && <ExposureVolumeEditor key={props.node.id} node={props.node as ExposureVolumeNode} /> }
          { props.node.nodeType === 'reverbZone' && <ReverbZoneEditor key={props.node.id} node={props.node as ReverbZoneNode} /> }
          { props.node.nodeType === 'listener' && <ListenerEditor key={props.node.id} node={props.node} /> }
          { props.node.nodeType === 'line' && <LineEditor key={props.node.id} node={props.node as LineNode} /> }
          { props.node.nodeType === 'trail' && <TrailEditor key={props.node.id} node={props.node as TrailNode} /> }
          { props.node.nodeType === 'shape2D' && <Shape2DEditor key={props.node.id} node={props.node as DrawnShape2DNode} /> }
          { props.node.nodeType === 'footsteps' && <FootstepsEditor key={props.node.id} node={props.node as FootstepsNode} /> }
          { props.node.nodeType === 'face' && <FaceNodeEditor key={props.node.id} node={props.node as FaceNode} /> }
          { props.node.nodeType === 'music' && <MusicNodeEditor key={props.node.id} node={props.node as MusicNode} /> }
          { props.node.nodeType === 'dialogue' && <DialogueNodeEditor key={props.node.id} node={props.node as DialogueNode} /> }
          { props.node.nodeType === 'giVolume' && <GIVolumeEditor key={props.node.id} node={props.node as GIVolumeNode} /> }
          { props.node.nodeType === 'volumetricFog' && <VolumetricFogEditor key={props.node.id} node={props.node as VolumetricFogNode} /> }
          { props.node.nodeType === 'sequence' && <SequenceEditor key={props.node.id} node={props.node as SequenceNode} /> }
          {/* Keyed by id so selecting another decal starts from ITS values rather than writing this one's
              state into it for a frame. */}
          { props.node.nodeType === 'decal' && <DecalEditor key={props.node.id} node={props.node as DecalNode} /> }
          { props.node.nodeType === 'skybox' && <SkyboxEditor node={props.node as SkyboxNode} /> }
          { props.node.nodeType === 'camera' && <CameraEditor node={props.node as CameraNode} /> }
          { props.node.nodeType === 'physicalCamera' && <PhysicalCameraEditor key={props.node.id} node={props.node as PhysicalCameraNode} /> }
          { props.node.nodeType === 'wideCamera' && <WideCameraEditor key={props.node.id} node={props.node as WideCameraNode} /> }
          { props.node.nodeType === 'cameraRig' && <CameraRigEditor node={props.node as CameraRigNode} /> }
          { props.node.nodeType === 'character' && <CharacterEditor node={props.node as CharacterNode} /> }
          { props.node.nodeType === 'controller' && <ControllerEditor node={props.node as ControllerNode} /> }
          { props.node.nodeType === 'startPoint' && <StartPointEditor key={props.node.id} node={props.node as StartPointNode} /> }
          { props.node.nodeType === 'instancedModel' && <InstancedModelEditor key={props.node.id} node={props.node as InstancedModelNode} /> }
          { props.node.nodeType === 'navMesh' && <NavMeshEditor node={props.node as NavMeshNode} /> }
          { props.node.nodeType === 'sound' && <SoundEditor node={props.node as SoundNode} /> }
          { props.node.nodeType === 'particleSystem' && <ParticleSystemEditor key={props.node.id} node={props.node as ParticleSystemNode} /> }
          { props.node.nodeType === 'spriteEffect' && <SpriteEffectNodeEditor key={props.node.id} node={props.node as SpriteEffectNode} /> }
          { props.node.nodeType === 'forceField' && <ForceFieldEditor key={props.node.id} node={props.node as ForceFieldNode} /> }
          { props.node.nodeType === 'cloth' && <ClothEditor key={props.node.id} node={props.node as ClothNode} /> }
          { props.node.nodeType === 'vehicle' && <VehicleEditor key={props.node.id} node={props.node as VehicleNode} /> }
          { props.node.nodeType === 'wheel' && <WheelEditor key={props.node.id} node={props.node as WheelNode} /> }
          { props.node.nodeType === 'joint' && <JointEditor key={props.node.id} node={props.node as JointNode} /> }
          { props.node.nodeType === 'dataBinding' && <DataBindingEditor key={props.node.id} node={props.node as DataBindingNode} /> }
          { props.node.nodeType === 'elementModel' && <ElementModelEditor key={props.node.id} node={props.node as ElementModelNode} /> }
          { props.node.nodeType === 'pointCloud' && <PointCloudEditor key={props.node.id} node={props.node as PointCloudNode} /> }
          { props.node.nodeType === 'splats' && <SplatEditor key={props.node.id} node={props.node as SplatNode} /> }
          { props.node.nodeType === 'volumeScan' && <VolumeScanEditor key={props.node.id} node={props.node as VolumeScanNode} /> }
          { props.node.nodeType === 'mapTiles' && <MapTilesEditor key={props.node.id} node={props.node as MapTilesNode} /> }
          { props.node.nodeType === 'video' && <VideoEditor key={props.node.id} node={props.node as VideoNode} /> }
          { props.node.nodeType === 'waterVolume' && <WaterVolumeEditor key={props.node.id} node={props.node as WaterVolumeNode} /> }
          { props.node.nodeType === 'occlusionVolume' && <OcclusionVolumeEditor key={props.node.id} node={props.node as OcclusionVolumeNode} /> }
          { props.node.nodeType === 'tilemap' && <TilemapEditor node={props.node as TilemapNode} /> }
          { props.node.nodeType === 'camera2D' && <Camera2DEditor key={props.node.id} node={props.node as Camera2DNode} /> }
          { props.node.nodeType === 'room2D' && <Room2DEditor key={props.node.id} node={props.node as Room2DNode} /> }
          { props.node.nodeType === 'parallaxLayer' && <ParallaxLayerEditor key={props.node.id} node={props.node as ParallaxLayerNode} /> }
          { props.node.nodeType === 'characterBody2D' && <CharacterBody2DEditor key={props.node.id} node={props.node as CharacterBody2DNode} /> }
          { props.node.nodeType === 'body2D' && <Body2DEditor key={props.node.id} node={props.node as Body2DNode} /> }
          { props.node.nodeType === 'lightOccluder2D' && <LightOccluder2DEditor key={props.node.id} node={props.node as LightOccluder2DNode} /> }
          { props.node.nodeType === 'collider' && <ColliderEditor key={props.node.id} node={props.node as ColliderNode} /> }
          { props.node.nodeType === 'trigger' && <TriggerEditor key={props.node.id} node={props.node as TriggerNode} /> }
          { props.node.nodeType === 'landscape' && <LandscapeEditor key={props.node.id} node={props.node as LandscapeNode} /> }
          { props.node.nodeType === 'volumetricClouds' && <VolumetricCloudsEditor node={props.node as VolumetricCloudsNode} /> }
          { props.node.nodeType === 'skyAtmosphere' && <SkyAtmosphereEditor node={props.node as SkyAtmosphereNode} /> }
          { props.node.nodeType === 'skyLight' && <SkyLightEditor node={props.node as SkyLightNode} /> }
          { props.node.nodeType === 'wind' && <WindEditor node={props.node as WindNode} /> }
          { props.node.nodeType === 'weather' && <WeatherEditor key={props.node.id} node={props.node as WeatherNode} /> }
          { isUI && <UIEditor node={props.node as UINode} /> }
          {/* Last: a secondary option. Renders itself away unless the node is attached already or sits
              inside a character with sockets — see SocketAttachSlot. */}
          { !root && !isUI && <SocketAttachSlot node={props.node} /> }
        </fieldset>
    </DocScope>
  )
}
