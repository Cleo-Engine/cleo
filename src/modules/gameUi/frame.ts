// The UI feature's per-frame step, which the scene runs after its layout pass (Scene._stepUIFrame): the screen
// stack's upkeep, then the focus and navigation, read from the UI map as the input system resolved it this frame.
import type { Scene } from "../../core/scene/scene";
import type { UIActionReader } from "../../core/scene/nodes/ui/uiFocus";
import { InputSystem } from "../../input/inputSystem";
import { stepScreens } from "./screens";
import { stepUIAnimations } from "../../core/scene/nodes/ui/uiAnimate";
import type { UIListNode } from "../../core/scene/nodes/ui/uiContainers";
import { sweepComposites } from "../../core/scene/nodes/ui/uiComposite";
import type { UIRootNode } from "../../core/scene/nodes/ui/uiRoot";

/** The UI map's actions by qualified name (`UI/Submit`); a gameplay action of the same bare name cannot drive a menu. */
const readUIAction: UIActionReader = action => InputSystem.instance.states.get(action);

export function stepGameUI(scene: Scene, unscaledDelta: number): void {
    // UI animations on the real clock: a menu still eases in over a paused application.
    stepUIAnimations(scene, unscaledDelta);
    stepScreens(scene, unscaledDelta, readUIAction);
    // A List's selection follows the focus among its entries.
    for (const node of scene.uiNodes) if (node.nodeType === 'uiList') (node as UIListNode)._trackSelection();
    // A world panel drawn into the frame whose root has gone: its picture goes with it.
    sweepComposites(root => (root as UIRootNode)._endComposite());
}
