import { UITextNode } from 'cleo'
import { onEvent } from 'cleo/decorators'
import type { LightSetup } from '@/Level/Scripts/SandboxGameManager'

/**
 * The HUD line that says which light setup is on ("Light: Sunset"). Attach to the **Light Setup** text of the scene's
 * HUD. It hears the Game Manager's `sandbox:LightSetup` (SandboxGameManager) and shows the project's string for it
 * (`hud.light.day`, `hud.light.sunset`, `hud.light.night`), so it follows the player's language; nothing else writes it.
 */
export default class SandboxLightLabelNode extends UITextNode {
    @onEvent('sandbox:LightSetup')
    private _shown(setup: LightSetup) {
        this.textKey = `hud.light.${setup.name.toLowerCase()}`
    }
}
