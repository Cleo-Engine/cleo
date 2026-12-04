// The Game UI feature's per-frame step, which the scene runs after its layout pass (Scene._stepUIFrame): the focus
// and navigation, read from the UI map as the input system resolved it this frame.
import type { Scene } from "../../core/scene/scene";
import { stepUIFocus, type UIActionReader } from "../../core/scene/nodes/ui/uiFocus";
import { InputSystem } from "../../input/inputSystem";

/** The UI map's actions by qualified name (`UI/Submit`); a gameplay action of the same bare name cannot drive a menu. */
const readUIAction: UIActionReader = action => InputSystem.instance.states.get(action);

export function stepGameUI(scene: Scene, unscaledDelta: number): void {
    stepUIFocus(scene, unscaledDelta, readUIAction);
}
