// What the UI feature adds to the engine API (scripts' `import { ... } from 'cleo'`, and the full barrel
// src/cleo.ts). The runtime barrel src/cleoCore.ts leaves these out: a published application loads the feature as a
// chunk. UI nodes. Every class must be exported individually: a script's base type is resolved by CLASS NAME,
// and Studio's script library matches the same names.
export { UINode } from "../../core/scene/nodes/ui/uiNode";
export { UIRootNode, setUISafeArea, uiSafeArea } from "../../core/scene/nodes/ui/uiRoot";
export { UIPanelNode, UIStackNode, UISpacerNode, UIGridNode, UIScrollNode, UIListNode } from "../../core/scene/nodes/ui/uiContainers";
export type { UIListBinder } from "../../core/scene/nodes/ui/uiContainers";
export { UITextNode, UIImageNode } from "../../core/scene/nodes/ui/uiContent";
export { UIButtonNode, UIProgressBarNode, UISliderNode, UIToggleNode, UITextInputNode, UIKeyCaptureNode } from "../../core/scene/nodes/ui/uiWidgets";
export type { UIKeyCaptureDevice } from "../../core/scene/nodes/ui/uiWidgets";
export type { UITextOverflow } from "../../core/scene/nodes/ui/uiContent";
export {
    setUIStrings, uiStrings, uiStringsVersion, uiLocale, setUILocale, setUIHostLocale, resetUILocale, matchUILocale,
    isRTL as uiIsRTL, pseudoLocalize, translate as uiTranslate, formatNumber as uiFormatNumber,
    formatDate as uiFormatDate, formatCurrency as uiFormatCurrency, setUITextScale, uiTextScale, PSEUDO_LOCALE,
    inputLabel as uiInputLabel, inputLabelKey as uiInputLabelKey,
} from "../../core/scene/nodes/ui/uiStrings";
export type { UIStringTables } from "../../core/scene/nodes/ui/uiStrings";
export { parseRichText, richTextPlain } from "../../core/scene/nodes/ui/uiRichText";
export type { RichRun } from "../../core/scene/nodes/ui/uiRichText";
export type { UIImageFit, UIFillDirection, UITextAlign, UITextVAlign, UISizing, UIColor, UIFocusMode, UIFocusDirection } from "../../core/scene/nodes/ui/uiNode";
export { UIEvents } from "../../core/scene/nodes/ui/uiEvents";
export { UI } from "./ui";
export type { UIScreenOptions } from "../../core/scene/nodes/ui/uiScreens";
export { setUITheme, uiTheme, uiThemeVersion, uiThemeToken, parseUITheme, resolveUIStyle, uiStyleNames, UI_STYLE_KEYS, UI_STATES } from "../../core/scene/nodes/ui/uiTheme";
export { animateUI, stopUIAnimations } from "../../core/scene/nodes/ui/uiAnimate";
export type { UIAnimateTarget, UIAnimateOptions } from "../../core/scene/nodes/ui/uiAnimate";
export type { UIEasing } from "../../core/math";
export type { UITheme, UIStyle, UIStyleValues, UIStyleKey, UIStateName, UIFontFace, UIResolvedStyle } from "../../core/scene/nodes/ui/uiTheme";
export type { UIEventName } from "../../core/scene/nodes/ui/uiEvents";
export {
    setRect as uiSetRect, solveRect as uiSolveRect, rootScale as uiRootScale,
    projectToScreen as uiProjectToScreen, worldUIScale, intersectRect as uiIntersectRect,
    rectOffscreen as uiRectOffscreen, stackLayout as uiStackLayout, flexLayout as uiFlexLayout, gridLayout as uiGridLayout,
} from "../../core/uiLayout";
export type { UIRect, UIScaleMode, UISpace, StackJustify, StackItem, ScreenProjection, UIAlign, UIAlignSelf, FlexItem, FlexSlot, FlexExtent } from "../../core/uiLayout";
