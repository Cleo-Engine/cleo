// The Game UI feature (catalog id `gameUi`): UI nodes (menus, HUDs and their widgets) and their layout; the player's
// UI layer that draws them is a part of its own (applications/studio/src/player/uiHost.tsx). Installed by the full engine
// (src/modules/all.ts); a published game built with it loads it as a chunk of its own (src/modules/loaders.ts).
import type { FeatureModule } from "../../core/features/registry";
import { K } from "../../core/scene/sceneKinds";
import { UIRootNode } from "../../core/scene/nodes/ui/uiRoot";
import { UIPanelNode, UIStackNode, UISpacerNode, UIGridNode, UIScrollNode, UIListNode } from "../../core/scene/nodes/ui/uiContainers";
import { UITextNode, UIImageNode } from "../../core/scene/nodes/ui/uiContent";
import { UIButtonNode, UIProgressBarNode, UISliderNode, UIToggleNode, UITextInputNode, UIKeyCaptureNode } from "../../core/scene/nodes/ui/uiWidgets";
import { UINode } from "../../core/scene/nodes/ui/uiNode";
import { stepGameUI } from "./frame";
import { hitTestUI } from "../../core/scene/nodes/ui/uiScreens";
import { setUISafeArea } from "../../core/scene/nodes/ui/uiRoot";
import { setUITheme, uiTheme, uiThemeToken, uiThemeVersion } from "../../core/scene/nodes/ui/uiTheme";
import { parseRichText } from "../../core/scene/nodes/ui/uiRichText";
import { setUIReducedMotion } from "../../core/scene/nodes/ui/uiAnimate";
import {
    inputLabel, isRTL, matchUILocale, setUIHostLocale, setUIStrings, uiStringsVersion, uiTextScale, type UIStringTables,
} from "../../core/scene/nodes/ui/uiStrings";
import { startRhythmCalibration } from "./rhythmCalibration";

/**
 * What the UI layer reads of this feature as it draws (the theme, the strings, the text size, rich text), handed over
 * as one factory: the published player's UI layer imports only the runtime engine, which leaves this feature out.
 */
const runtime = {
    theme: uiTheme, themeVersion: uiThemeVersion, themeToken: uiThemeToken,
    stringsVersion: uiStringsVersion, textScale: uiTextScale, isRTL: () => isRTL(), parseRichText, inputLabel,
};
export type UIRuntime = typeof runtime;
import * as api from "./api";

export * from "./api";

const feature: FeatureModule = {
    id: 'gameUi',
    api,
    install(reg) {
        reg.nodeType('uiRoot', (parent, json) => UIRootNode.parse(parent, json));
        reg.nodeType('uiPanel', (parent, json) => UIPanelNode.parse(parent, json));
        reg.nodeType('uiText', (parent, json) => UITextNode.parse(parent, json));
        reg.nodeType('uiImage', (parent, json) => UIImageNode.parse(parent, json));
        reg.nodeType('uiButton', (parent, json) => UIButtonNode.parse(parent, json));
        reg.nodeType('uiStack', (parent, json) => UIStackNode.parse(parent, json));
        reg.nodeType('uiSpacer', (parent, json) => UISpacerNode.parse(parent, json));
        reg.nodeType('uiGrid', (parent, json) => UIGridNode.parse(parent, json));
        reg.nodeType('uiScroll', (parent, json) => UIScrollNode.parse(parent, json));
        reg.nodeType('uiList', (parent, json) => UIListNode.parse(parent, json));
        reg.nodeType('uiProgressBar', (parent, json) => UIProgressBarNode.parse(parent, json));
        reg.nodeType('uiSlider', (parent, json) => UISliderNode.parse(parent, json));
        reg.nodeType('uiToggle', (parent, json) => UIToggleNode.parse(parent, json));
        reg.nodeType('uiTextInput', (parent, json) => UITextInputNode.parse(parent, json));
        reg.nodeType('uiKeyCapture', (parent, json) => UIKeyCaptureNode.parse(parent, json));
        reg.nodeKind(UINode, K.UI_NODE);
        reg.nodeKind(UIRootNode, K.UI_ROOT);
        // The scene's per-frame step after its layout pass: focus, navigation, Submit and Cancel.
        reg.factory('uiFrame', stepGameUI);
        // Input.mouse.overUI: whether the pointer is over UI that takes it.
        reg.factory('uiHitTest', hitTestUI);
        // The page's safe area (a notch, a home bar): the published player reports it, a Canvas may lay out inside it.
        reg.factory('uiSafeArea', setUISafeArea);
        // The project's UI theme (its styles, tokens and fonts): the published player hands it over from the game's config.
        reg.factory('uiTheme', setUITheme);
        // The device's reduced motion preference, which the published player reads.
        reg.factory('uiReducedMotion', setUIReducedMotion);
        // What the UI layer reads as it draws.
        reg.factory('uiRuntime', () => runtime);
        // How a key reads in the player's language, for Input.bindingLabel (src/input, which does not import this).
        reg.factory('inputLabel', inputLabel);
        // The game's string tables, and the player's languages to pick the locale from: the published player's config.
        reg.factory('uiStrings', (tables: UIStringTables | null, languages: readonly string[]) => {
            setUIStrings(tables);
            setUIHostLocale(matchUILocale(languages));
        });
        // Rhythm.calibrate's screen (src/audio, which does not import this): made of UI nodes, so it ships with them.
        reg.factory('rhythmCalibration', startRhythmCalibration);
    },
};

export default feature;
