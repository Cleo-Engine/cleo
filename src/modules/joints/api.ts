// What the Joints feature adds to the engine API (scripts' `import { ... } from 'cleo'`, and the full barrel
// src/cleo.ts). The runtime barrel src/cleoCore.ts leaves these out: a published application loads the feature as a
// chunk.
export { JointNode, JOINT_TYPES, JOINT_CHANNEL, JOINT_EVENTS } from "../../core/scene/nodes/jointNode";
export type { JointType, JointMotorMode, JointEventInfo } from "../../core/scene/nodes/jointNode";
