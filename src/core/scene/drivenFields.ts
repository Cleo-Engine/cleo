// Fields of a node the engine itself rewrites every frame from something else, so the value a scene saved is not
// one anybody authored: it is wherever the driver last put the node. Comparing two saves of the same node (a placed
// template copy against its template, in Studio) must skip them, or every such node reads as changed.
//
// - A node attached to a socket follows the socket: its position, rotation and scale (socketFollow.ts).
// - A camera rig places itself and its camera every frame, even while authoring (Scene.update's rig pass).
//
// No imports: Studio's pure JSON modules and the Node tooling load this file on its own.

const TRS: readonly string[] = ['position', 'rotation', 'quaternion', 'scale'];
const POSE: readonly string[] = ['position', 'rotation', 'quaternion'];
const NONE: readonly string[] = [];

/**
 * The keys of a SERIALIZED node (`json`, under `parent`) whose saved values the engine derives every frame: a
 * socket follower's transform, a camera rig's pose and its camera's.
 */
export function drivenNodeJsonKeys(json: any, parent?: any): readonly string[] {
    if (!json || typeof json !== 'object') return NONE;
    const socket = json.socketAttachment;
    if (socket && typeof socket === 'object' && typeof socket.socket === 'string' && socket.socket) return TRS;
    if (json.type === 'cameraRig') return POSE;
    if (parent && typeof parent === 'object' && parent.type === 'cameraRig') {
        // The rig's camera: the one it names, or (named none) the camera among its children.
        const named = typeof parent.cameraNodeId === 'string' && parent.cameraNodeId;
        if (named ? parent.cameraNodeId === json.id : json.type === 'camera' || json.type === 'physicalCamera' || json.type === 'wideCamera') return POSE;
    }
    return NONE;
}
