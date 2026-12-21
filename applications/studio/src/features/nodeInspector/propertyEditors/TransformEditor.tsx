import { CameraNode, Node } from 'cleo';
import Collapsable from '@cleo/app-kit/ui/Collapsable';
import { Button } from '@cleo/app-kit/ui';
import { toast } from '@cleo/app-kit/feedback/toastStore';
import { TransformIcon } from '../sectionIcons';
import { useLiveTick } from '../useSelectedNode';
import { useEventBus } from '../../EventBusContext';
import { DeclaredSection } from '../../properties/DeclaredSections';
import { useCleoEngine } from '../../EngineContext';
import { editorCameraOf, placeAtView } from '../../viewport/cameraBookmarks';

// The Transform card: every node's declared Transform (src/properties/transform.ts). The node is written from a
// row's edit only, never from an effect: selecting a node used to mark its tab unsaved that way.

export default function TransformEditor(props: { node: Node }) {
  const eventEmitter = useEventBus();
  // Ticks only while Simulating: the running application moves the node every frame without emitting anything.
  useLiveTick();

  const reset = () => {
    props.node.setPosition([0, 0, 0]);
    props.node.setRotation([0, 0, 0]);
    props.node.setScale([1, 1, 1]);
    eventEmitter.emit('SCENE_CHANGED', { kind: 'transform', node: props.node });
  };

  return (
    <Collapsable title='Transform' icon={<TransformIcon />} persistKey='transform'>
      <div className='w-full text-fg p-2'>
        <DeclaredSection node={props.node} of={Node} title='' columns={['28%', '72%']} />
        <div className='mt-2 flex gap-2'>
          <Button size='sm' onClick={reset}>Reset</Button>
          {props.node instanceof CameraNode && <MoveToViewButton camera={props.node} />}
        </div>
      </div>
    </Collapsable>
  );
}

// A camera's "Move to View": the camera takes the pose of the view you are looking at, so you frame a shot by flying
// the viewport there instead of typing numbers. The view is the focused pane's Studio camera (editorCameraOf).
// Only the pose is copied: the camera keeps its own field of view, as Blender's and Unity's do. A separate component
// so that only the button, not the whole card, renders again when Play starts or stops.
function MoveToViewButton(props: { camera: CameraNode }) {
  const { instance, isPlayMode, isSimulating } = useCleoEngine();
  const eventEmitter = useEventBus();
  // In Play the viewport looks through the application's camera, and there is no Studio view to copy. Simulate
  // keeps Studio's camera, and the move lasts until Stop like any other edit made then.
  const playing = isPlayMode && !isSimulating;

  const moveToView = () => {
    const view = editorCameraOf(instance);
    // Null when the focused pane looks through a scene camera (a preview pane) rather than Studio's own.
    if (!view || view === props.camera) {
      toast.info('The viewport is looking through a scene camera: focus a pane that shows Studio\'s own view');
      return;
    }
    placeAtView(props.camera, view);
    eventEmitter.emit('SCENE_CHANGED', { kind: 'transform', node: props.camera });
  };

  return (
    <Button size='sm' onClick={moveToView} disabled={playing}
      title={playing ? 'Stop Play first: the viewport shows the application\'s camera' : 'Put this camera where the viewport is, looking the same way'}>
      Move to View
    </Button>
  );
}
