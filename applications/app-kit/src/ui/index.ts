// Internal editor UI library — token-based, reusable primitives.
// Import from here, e.g. `import { Button, NumberInput, PropertyTable } from './'`.

export { cn } from './cn';

export { labelClass, valueClass, hintClass, sectionTitleClass, hintAffordance } from './typography';

export { ACTIVE_TINT, ACTIVE_TINT_HOVER, TAB_INDICATOR, TAB_BASE, TAB_ACTIVE } from './activeStyles';

export { ICON_CATEGORY_HEX, ICON_FOLDER_HEX, ICON_CATEGORY_TEXT, ICON_CATEGORY_LABEL, hexToRgb01, rgb01ToHex, readableLightColor } from './iconCategories';
export type { IconCategory } from './iconCategories';

export { Button, buttonVariants, ButtonWithConfirm } from './Button';
export type { ButtonProps, ButtonWithConfirmProps } from './Button';

export { SegmentedControl, JOINED_GROUP_CLASS, JOINED_DIVIDER_CLASS } from './SegmentedControl';
export type { SegmentedControlProps, SegmentedOption } from './SegmentedControl';
export { WindowControls, BareTitleBar, useTitleBarDrag, TITLEBAR_CONTROL } from './WindowControls';

export { NumberInput, OptionalNumberInput, TextInput, NameInput, nameCommit, Select, controlClass } from './inputs';
export type { NumberInputProps, OptionalNumberInputProps, TextInputProps, NameInputProps, SelectProps } from './inputs';

export { FileButton } from './FileButton';
export type { FileButtonProps } from './FileButton';

export { MenuItem } from './MenuItem';
export { AppMenuBar } from './AppMenuBar';
export type { AppMenuBarProps, MenuSpec } from './AppMenuBar';
export { MenuPanel, expandMore, isSelectable, moreRowCount, nextSelectable, rowsAtLevel, tidyMenu, useMenuState } from './MenuList';
export type { MenuEntry, MenuLevelProps, MenuPanelProps, MenuStateOptions } from './MenuList';
export { LogoButton } from './LogoButton';
export { AboutDialog, ShortcutsDialog } from './HelpDialogs';
export type { ShortcutSection } from './HelpDialogs';
export { UpdateButton, UpdateStatusLine } from './UpdateButton';
export { StatusBar, StatusItem, StatusSpinner, STATUS_BAR_HEIGHT, STATUS_ITEM_CLASS, STATUS_BUTTON_CLASS } from './StatusBar';
export type { StatusBarProps, StatusItemProps } from './StatusBar';
export type { MenuItemProps } from './MenuItem';
export { ContextMenu, useContextMenu } from './ContextMenu';
export type { ContextMenuProps } from './ContextMenu';


export { TexturePicker } from './TexturePicker';
export type { TexturePickerProps } from './TexturePicker';

export { Toggle } from './Toggle';
export type { ToggleProps } from './Toggle';

export { Slider, sliderFill } from './Slider';

export {
  Glyph, DiceIcon, BoltIcon, LinkIcon, PlayIcon, PauseIcon, RestartIcon, StopIcon, LoopIcon, StepBackIcon,
  StepForwardIcon, ToStartIcon, ToEndIcon, PilotIcon, SnapIcon, FilmIcon, BookIcon, WhatsThisIcon,
  ChevronLeftIcon, ChevronRightIcon, ChevronDownIcon, SidebarIcon, HomeIcon, CloseIcon, CopyIcon, SearchIcon, ImageIcon, HashIcon,
  UpdateIcon, RestartUpdateIcon, FlaskIcon, DesktopIcon, DownloadIcon, PlaceIcon, ExternalLinkIcon, CheckCircleIcon, LockIcon, UnlockIcon,
  SpeakerIcon, MuteIcon, SoloIcon, BusIcon, SendIcon, DuckIcon, SnapshotIcon, MarkerIcon, StingerIcon, WaveformIcon,
  MeterIcon, MetronomeIcon, CaptionIcon, OnsetIcon, AccountIcon, SignOutIcon, WarningIcon, KeyboardIcon, FollowIcon, FitWidthIcon,
  UnlinkIcon, TrackPointsIcon, TargetIcon, CameraIcon, FigureIcon, KeysIcon, ClockIcon, FavouriteIcon, BoneIcon, SettingsIcon,
  ErrorIcon, MinimizeIcon, BellIcon, InfoIcon,
} from './icons';
export type { SliderProps } from './Slider';
export { sliderScale, quantize } from './sliderScale';
export type { SliderScale, SliderScaleKind } from './sliderScale';

export { StackList, StackCard, StackAddMenu, moveItem, dropIndex } from './StackList';
export type { StackListProps, StackCardProps, StackAddMenuProps } from './StackList';

export { FunctionPlot, axisPosition, axisValue } from './FunctionPlot';
export type { FunctionPlotProps, PlotAxis, PlotSeries, PlotHandle } from './FunctionPlot';

export { StringListInput } from './StringListInput';
export type { StringListInputProps } from './StringListInput';

export { VectorInput } from './VectorInput';
export type { VectorInputProps } from './VectorInput';

export { Popover } from './Popover';
export type { PopoverProps } from './Popover';

export { PresetMenu } from './PresetMenu';
export { VisibilityMenu, EyeIcon, EYE_TRIGGER_CLASS } from './VisibilityMenu';
export type { VisibilityMenuProps, VisibilityItem } from './VisibilityMenu';
export type { PresetMenuProps, PresetMenuEntry } from './PresetMenu';

export { ComboSelect, ComboPanel } from './ComboSelect';
export type { ComboSelectProps, ComboChoice, ComboPanelProps } from './ComboSelect';

export { TypeSelect } from './TypeSelect';
export type { TypeSelectProps } from './TypeSelect';

export { AccessSelect, ACCESS_META } from './AccessSelect';
export type { AccessSelectProps } from './AccessSelect';



export { Field, Hint } from './Field';
export type { FieldProps } from './Field';

export { ColorInput, colorToHex, hexToColor } from './ColorInput';
export type { ColorInputProps } from './ColorInput';

export { CurveInput, CurveGraph, graphRange, snapGraphValue } from './CurveInput';
export type { CurveInputProps, CurveGraphProps } from './CurveInput';

export { GradientInput } from './GradientInput';
export type { GradientInputProps, GradientPreset } from './GradientInput';

export { RangeInput } from './RangeInput';
export type { RangeInputProps } from './RangeInput';

export { PropertyTable, PropertyRow } from './PropertyTable';
export { RowMarksContext, MarkedValue, useRowMarks, type RowMarks } from './rowMarks';
export type { PropertyTableProps, PropertyRowProps } from './PropertyTable';

export { Panel, Section, SectionTitle } from './Panel';
export type { SectionProps, SectionTitleProps } from './Panel';

export { Modal, ModalHeader, ModalFooter } from './Modal';
export type { ModalProps, ModalHeaderProps } from './Modal';

// Docs-driven hover cards (the text comes from docs/**/*.md via features/docs).
export { DocHover, useDocTooltip, docTitleAffordance } from './DocTooltip';
export type { DocHoverProps, DocTooltipHandle } from './DocTooltip';
export { DocScope, useDocEntry } from '../docs/DocScope';



// Primitives that live outside ui/, re-exported for a single import surface.
export { default as Collapsable } from './Collapsable';
export { default as AxisInput } from './AxisInput';
