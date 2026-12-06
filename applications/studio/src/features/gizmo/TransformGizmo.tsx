import { useEffect, useState } from 'react';
import TransformGizmoView from '@cleo/app-kit/gizmo/TransformGizmo';
import type { TransformPatch } from '@cleo/app-kit/gizmo/gizmoDrag';
import type { GizmoMode } from '@cleo/app-kit/gizmo/types';
import { useCleoEngine } from '../EngineContext';
import { useSelection } from '../SelectionContext';

/**
 * Studio's transform gizmo: app-kit's context-free one (see its header for how the handles and the
 * drag work), fed Studio's engine, open scene, event bus, gizmo mode and space, and hidden in Play. In the 2D view
 * it is planar: it moves, turns and scales in the XY plane only, and its drags keep to the 2D snap (viewport/snap2D.ts).
 */

interface TransformGizmoProps {
    selectedNodeId: string | null;
    onTransformChange: (nodeId: string, patch: TransformPatch) => void;
    viewportRef: React.RefObject<HTMLDivElement>;
    /** A fixed handle set instead of the toolbar's: the pose gizmo only turns bones. */
    mode?: GizmoMode;
    /** Ctrl as a Move drag begins duplicates the selection (useGroupTransform): the scene gizmo, not a proxy's. */
    duplicates?: boolean;
}

export default function TransformGizmo({ selectedNodeId, onTransformChange, viewportRef, mode, duplicates }: TransformGizmoProps) {
    const { instance, editorScene, eventEmitter, withoutDirty, viewDimension } = useCleoEngine();
    const { gizmoMode, gizmoSpace } = useSelection();
    const [isPlayMode, setIsPlayMode] = useState(false);

    useEffect(() => {
        const onPlayState = (state: 'play' | 'simulate' | 'pause' | 'stop') => setIsPlayMode(state === 'play' || state === 'simulate');
        eventEmitter.on('SET_PLAY_STATE', onPlayState);
        return () => { eventEmitter.off('SET_PLAY_STATE', onPlayState); };
    }, [eventEmitter]);

    return <TransformGizmoView instance={instance} scene={editorScene} bus={eventEmitter}
                               selectedNodeId={selectedNodeId} mode={mode ?? gizmoMode} space={gizmoSpace}
                               disabled={isPlayMode} wrap={withoutDirty}
                               onTransformChange={onTransformChange} viewportRef={viewportRef} duplicates={duplicates}
                               planar={viewDimension === '2D'} />;
}
