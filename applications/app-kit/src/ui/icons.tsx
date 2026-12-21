import React from 'react';

// Shared inline SVG glyphs, for both apps: a 24-unit viewBox and currentColor strokes, like Studio's
// sceneInspector/iconBase. Sized by the container (width and height are 100%), so a `w-4 h-4` box draws
// one at 16px. They stand where the UI used to show emoji, which render differently on every platform.

type IconProps = React.SVGProps<SVGSVGElement>;

/** The `<svg>` wrapper every glyph here draws into. Props are forwarded, so one can override stroke or class. */
export const Glyph = (props: IconProps) => (
  <svg viewBox='0 0 24 24' width='100%' height='100%' fill='none' stroke='currentColor'
    strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round' aria-hidden {...props} />
);

const pip = (cx: number, cy: number) => <circle cx={cx} cy={cy} r='1.3' fill='currentColor' stroke='none' />;

/** A die: roll a new random seed. */
export const DiceIcon = (props: IconProps) => (
  <Glyph {...props}><rect x='4' y='4' width='16' height='16' rx='3' />{pip(8.5, 8.5)}{pip(12, 12)}{pip(15.5, 15.5)}</Glyph>
);

/** An Erlenmeyer flask: experimental (a feature that works but may still change). */
export const FlaskIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M9 3h6M10 3v6L4.5 19a1.5 1.5 0 0 0 1.3 2h12.4a1.5 1.5 0 0 0 1.3-2L14 9V3' /><path d='M7 15h10' /></Glyph>
);

/** A lightning bolt: a trigger. */
export const BoltIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M13.5 2.5 5 13.5h6.5L10.5 21.5 19 10.5h-6.5z' /></Glyph>
);

/** A triangle: play. */
export const PlayIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M7 4.5v15l12-7.5z' fill='currentColor' /></Glyph>
);

/** Two bars: pause. */
export const PauseIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M8 5v14M16 5v14' strokeWidth='3' /></Glyph>
);

/** A square: stop. */
export const StopIcon = (props: IconProps) => (
  <Glyph {...props}><rect x='6' y='6' width='12' height='12' rx='1.5' fill='currentColor' /></Glyph>
);

/** Two arrows chasing each other round: loop. */
export const LoopIcon = (props: IconProps) => (
  <Glyph {...props}>
    <path d='M4.5 11V9.5a3 3 0 0 1 3-3H18' /><path d='M15.5 4 18 6.5 15.5 9' />
    <path d='M19.5 13v1.5a3 3 0 0 1-3 3H6' /><path d='M8.5 20 6 17.5 8.5 15' />
  </Glyph>
);

/** A bar and a triangle pointing at it: back one frame. */
export const StepBackIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M7 5v14' strokeWidth='2.4' /><path d='M18 5.5v13l-9-6.5z' fill='currentColor' /></Glyph>
);

/** A triangle and a bar: forward one frame. */
export const StepForwardIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M17 5v14' strokeWidth='2.4' /><path d='M6 5.5v13l9-6.5z' fill='currentColor' /></Glyph>
);

/** A bar and two triangles pointing at it: to the start. */
export const ToStartIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M5 5v14' strokeWidth='2.4' /><path d='M13 6v12l-6.5-6zM20 6v12l-6.5-6z' fill='currentColor' /></Glyph>
);

/** Two triangles and a bar: to the end. */
export const ToEndIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M19 5v14' strokeWidth='2.4' /><path d='M4 6v12l6.5-6zM11 6v12l6.5-6z' fill='currentColor' /></Glyph>
);

/** A movie camera: look through the shot's camera. */
export const PilotIcon = (props: IconProps) => (
  <Glyph {...props}><rect x='3' y='7' width='12' height='10' rx='2' /><path d='M15 11l6-3.5v9L15 13z' /></Glyph>
);

/** A magnet: snap. */
export const SnapIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M6 4v8a6 6 0 0 0 12 0V4' /><path d='M6 8h4M14 8h4' /><path d='M10 4v8a2 2 0 0 0 4 0V4' /></Glyph>
);

/** A circling arrow: start over. */
export const RestartIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M4.5 12a7.5 7.5 0 1 0 2.2-5.3' /><path d='M4 3.5v4.5h4.5' /></Glyph>
);

/** An arrow down into a tray: an update to download, or downloading. */
export const UpdateIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M12 3.5v11' /><path d='M7.5 10 12 14.5 16.5 10' /><path d='M4.5 15.5v3a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3' /></Glyph>
);

/** An arrow up out of a circle's gap: restart into the new version. */
export const RestartUpdateIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M19.5 12a7.5 7.5 0 1 1-2.2-5.3' /><path d='M20 3.5v4.5h-4.5' /><path d='M12 15.5v-7' /><path d='M9 11.5l3-3 3 3' /></Glyph>
);

/** A closed padlock: locked, here by a parent material its instances cannot change (Studio's material editor). */
export const LockIcon = (props: IconProps) => (
  <Glyph {...props}><rect x='5' y='11' width='14' height='9.5' rx='2' /><path d='M8.5 11V7.5a3.5 3.5 0 0 1 7 0V11' /></Glyph>
);

/** An open padlock: free to change (a material property its instances may override). */
export const UnlockIcon = (props: IconProps) => (
  <Glyph {...props}><rect x='5' y='11' width='14' height='9.5' rx='2' /><path d='M8.5 11V7.5a3.5 3.5 0 0 1 6.6-1.6' /></Glyph>
);

/** Two chain links: linked to an item of a library rather than owned. */
export const LinkIcon = (props: IconProps) => (
  <Glyph {...props}>
    <path d='M10 13.5a4.5 4.5 0 0 0 6.4.4l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.7 1.7' />
    <path d='M14 10.5a4.5 4.5 0 0 0-6.4-.4l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.7-1.7' />
  </Glyph>
);

/** A strip of film: render a movie. */
export const FilmIcon = (props: IconProps) => (
  <Glyph {...props}>
    <rect x='3.5' y='5' width='17' height='14' rx='1.5' />
    <path d='M7.5 5v14M16.5 5v14M3.5 9.5h4M3.5 14.5h4M16.5 9.5h4M16.5 14.5h4' />
  </Glyph>
);

/** An open book: the documentation. */
export const BookIcon = (props: IconProps) => (
  <Glyph {...props}>
    <path d='M12 6.5C10.3 5 7.8 4.5 4 4.5v13c3.8 0 6.3.5 8 2 1.7-1.5 4.2-2 8-2v-13c-3.8 0-6.3.5-8 2Z' />
    <path d='M12 6.5v13' />
  </Glyph>
);

/** A pointer with a question mark beside it: What's This? (click something to read about it). */
export const WhatsThisIcon = (props: IconProps) => (
  <Glyph {...props}>
    <path d='M4 3.5l5.5 15 2-6 6-2z' />
    <path d='M15.5 3.8a2.6 2.6 0 0 1 5 .9c0 1.7-2.5 2.1-2.5 3.6' />
    <path d='M18 11.2h.01' strokeWidth='2.4' />
  </Glyph>
);

/** A chevron pointing left: back. */
export const ChevronLeftIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M15 5l-7 7 7 7' /></Glyph>
);

/** A chevron pointing down: an open section (rotated a quarter turn back when closed). */
export const ChevronDownIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M5 9l7 7 7-7' /></Glyph>
);

/** A chevron pointing right: forward. */
export const ChevronRightIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M9 5l7 7-7 7' /></Glyph>
);

/** A window with a side column: show or hide a sidebar. */
export const SidebarIcon = (props: IconProps) => (
  <Glyph {...props}><rect x='3' y='4.5' width='18' height='15' rx='1.5' /><path d='M9 4.5v15' /></Glyph>
);

/** A house: the start page. */
export const HomeIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M4 11 12 4l8 7' /><path d='M6 9.5V20h4.5v-5.5h3V20H18V9.5' /></Glyph>
);

/** A cross: close. */
export const CloseIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M6 6l12 12M18 6 6 18' /></Glyph>
);

/** Two overlapping sheets: copy to the clipboard. */
export const CopyIcon = (props: IconProps) => (
  <Glyph {...props}><rect x='8.5' y='8.5' width='11' height='11' rx='1.5' /><path d='M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5' /></Glyph>
);

/** A head and shoulders: an account on an online service (signed in or not). */
export const AccountIcon = (props: IconProps) => (
  <Glyph {...props}><circle cx='12' cy='8.5' r='3.5' /><path d='M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5' /></Glyph>
);

/** An arrow leaving a door: sign out. */
export const SignOutIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M10 4.5H5.5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1H10' /><path d='M14 8l4 4-4 4M18 12H9' /></Glyph>
);

/** A triangle with an exclamation mark: a caution (a license that limits what an application may do with an asset). */
export const WarningIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M12 3.5 21 19.5H3Z' /><path d='M12 10v4' /><path d='M12 17h.01' /></Glyph>
);

/** A magnifying glass: search. */
export const SearchIcon = (props: IconProps) => (
  <Glyph {...props}><circle cx='10.5' cy='10.5' r='6' /><path d='M15 15l5 5' /></Glyph>
);

/** A clock face: recent (what was used lately). */
export const ClockIcon = (props: IconProps) => (
  <Glyph {...props}><circle cx='12' cy='12' r='8.5' /><path d='M12 7.5V12l3 2' /></Glyph>
);

/** A five-pointed star: a favourite (pass `fill='currentColor'` for a pinned one). */
export const FavouriteIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z' /></Glyph>
);

/** A framed landscape: a picture (the docs viewer shows its caption in its place). */
export const ImageIcon = (props: IconProps) => (
  <Glyph {...props}><rect x='3.5' y='4.5' width='17' height='15' rx='1.5' /><circle cx='9' cy='9.5' r='1.6' /><path d='M4 17.5l5-5 4 4 2.5-2.5 4.5 4.5' /></Glyph>
);

/** A hash sign: the link to a heading. */
export const HashIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M9.5 4 7.5 20M16.5 4l-2 16M4.5 9h16M3.5 15h16' /></Glyph>
);

/** An arrow down onto a tray: download into the project. */
export const DownloadIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M12 4v11' /><path d='M7.5 10.5 12 15l4.5-4.5' /><path d='M4.5 15.5v3a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-3' /></Glyph>
);

/** A monitor on its stand: the desktop app (something that works there only). */
export const DesktopIcon = (props: IconProps) => (
  <Glyph {...props}><rect x='3' y='4' width='18' height='12' rx='1.5' /><path d='M9 20h6' /><path d='M12 16v4' /></Glyph>
);

/** A crosshair over a point: place in the scene. */
export const PlaceIcon = (props: IconProps) => (
  <Glyph {...props}><circle cx='12' cy='12' r='6.5' /><path d='M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4' /><circle cx='12' cy='12' r='1.6' fill='currentColor' stroke='none' /></Glyph>
);

/** A box with an arrow leaving its corner: open in the browser. */
export const ExternalLinkIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M13.5 4.5h6v6' /><path d='M19.5 4.5 11 13' /><path d='M17.5 13.5v4.5a1.5 1.5 0 0 1-1.5 1.5H6a1.5 1.5 0 0 1-1.5-1.5V8A1.5 1.5 0 0 1 6 6.5h4.5' /></Glyph>
);

/** A tick in a circle: done, or already here. */
export const CheckCircleIcon = (props: IconProps) => (
  <Glyph {...props}><circle cx='12' cy='12' r='8.5' /><path d='M8 12.5l2.7 2.7L16.5 9.5' /></Glyph>
);

/** A cross in a circle: an error (the console's errors). */
export const ErrorIcon = (props: IconProps) => (
  <Glyph {...props}><circle cx='12' cy='12' r='8.5' /><path d='M9 9l6 6M15 9l-6 6' /></Glyph>
);

/** A bar along the bottom: minimize (put a card away into the bottom bar). */
export const MinimizeIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M6 17h12' /></Glyph>
);

/** An "i" in a circle: information (a notice that is neither good nor bad news). */
export const InfoIcon = (props: IconProps) => (
  <Glyph {...props}><circle cx='12' cy='12' r='8.5' /><path d='M12 11v5.5' /><path d='M12 7.8h.01' /></Glyph>
);

/** A bell: notices (the ones raised lately). */
export const BellIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 2H5z' /><path d='M10.2 20.5a2 2 0 0 0 3.6 0' /></Glyph>
);

// --- Audio --------------------------------------------------------------------------------------------

/** A speaker: a sound, or a bus's output. */
export const SpeakerIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M4 9.5h3.5L12 5.5v13l-4.5-4H4z' /><path d='M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11' /></Glyph>
);
/** A speaker struck through: mute. */
export const MuteIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M4 9.5h3.5L12 5.5v13l-4.5-4H4z' /><path d='M16 9.5l5 5M21 9.5l-5 5' /></Glyph>
);
/** An S in a ring: solo. */
export const SoloIcon = (props: IconProps) => (
  <Glyph {...props}><circle cx='12' cy='12' r='8.5' /><path d='M14.6 9.2c-.5-.9-1.5-1.4-2.6-1.4-1.5 0-2.6.8-2.6 2s1.1 1.7 2.6 2.1 2.7 1 2.7 2.2-1.2 2.1-2.7 2.1c-1.2 0-2.2-.5-2.7-1.4' /></Glyph>
);
/** Three lines merging into one: a bus. */
export const BusIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M3 6h5l4 6M3 12h9M3 18h5l4-6' /><path d='M12 12h9' /><path d='M18 9l3 3-3 3' /></Glyph>
);
/** A line branching off to the side: a send. */
export const SendIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M3 17h18' /><path d='M8 17c0-5 3-8 8-8h4' /><path d='M17 6l3 3-3 3' /></Glyph>
);
/** A level pushed down under a second signal: ducking. */
export const DuckIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M3 7h5l3 6h5l3-6h2' /><path d='M3 19h4l2-4 2 4 2-4 2 4 2-4 2 4h2' strokeOpacity='0.6' /></Glyph>
);
/** A camera aperture over faders: a snapshot of the mix. */
export const SnapshotIcon = (props: IconProps) => (
  <Glyph {...props}><rect x='3' y='6' width='18' height='14' rx='2' /><path d='M8 6l1.5-2.5h5L16 6' /><path d='M8 16v-4M12 16v-6M16 16v-3' /></Glyph>
);
/** A flag on a pole: a marker. */
export const MarkerIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M6 21V4' /><path d='M6 4h11l-2.5 3.5L17 11H6' /></Glyph>
);
/** A note with a spark: a stinger. */
export const StingerIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M9 18V6l8-2v10' /><circle cx='7' cy='18' r='2.2' /><circle cx='15' cy='14' r='2.2' /><path d='M19.5 3.5l1 2M21.5 8h-2' /></Glyph>
);
/** A waveform. */
export const WaveformIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M3 12h1.5M6 8v8M9 5v14M12 9v6M15 6v12M18 10v4M20.5 12H21' /></Glyph>
);
/** Bars of a level meter. */
export const MeterIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M6 20V10M10 20V6M14 20V12M18 20V8' /><path d='M4 20h16' strokeOpacity='0.6' /></Glyph>
);
/** A metronome: the tempo. */
export const MetronomeIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M8.5 3.5h7L19 20.5H5z' /><path d='M12 16l5-9' /><path d='M7 16.5h10' strokeOpacity='0.6' /></Glyph>
);
/** A speech bubble with lines: a caption. */
export const CaptionIcon = (props: IconProps) => (
  <Glyph {...props}><rect x='3' y='5' width='18' height='12' rx='2' /><path d='M7 9.5h10M7 13h6' /><path d='M9 17l-2 3.5L12 17' /></Glyph>
);
/** A waveform with a mark where a sound starts: an onset. */
export const OnsetIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M3 12h3M9 7v10M12 4v16M15 9v6M18 11v2M21 12h0' /><path d='M7.5 3v18' strokeDasharray='2 2' strokeOpacity='0.7' /></Glyph>
);

/** A keyboard: the keys a panel binds (its tooltip lists them). */
export const KeyboardIcon = (props: IconProps) => (
  <Glyph {...props}><rect x='2.5' y='6' width='19' height='12' rx='2' /><path d='M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M7 14h10' /></Glyph>
);

/** A playhead with an arrow running on: the view follows what is playing. */
export const FollowIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M8 3v18' /><path d='M6 3h4' /><path d='M12 12h8M17 9l3 3-3 3' /></Glyph>
);

/** Two arrows out to the edges: fit the whole of it in view. */
export const FitWidthIcon = (props: IconProps) => (
  <Glyph {...props}><path d='M3 5v14M21 5v14' /><path d='M7 12h10M10 9l-3 3 3 3M14 9l3 3-3 3' /></Glyph>
);

/** Two chain links pulled apart: undo a link. */
export const UnlinkIcon = (props: IconProps) => (
  <Glyph {...props}>
    <path d='M9.5 14.5 7.6 16.4a3.2 3.2 0 0 1-4.5-4.5L5 10' />
    <path d='M14.5 9.5l1.9-1.9a3.2 3.2 0 0 1 4.5 4.5L19 14' />
    <path d='M8 3.5 9 6M3.5 8 6 9M16 20.5 15 18M20.5 16 18 15' />
  </Glyph>
);

/** A point's path through the frames, dotted, to where it is now: follow points through a clip. */
export const TrackPointsIcon = (props: IconProps) => (
  <Glyph {...props}>
    <path d='M3.5 19c2.5-.5 4-3 5.5-5.5S12.5 9 15 8.5' strokeDasharray='2 2.6' />
    <circle cx='18' cy='7.5' r='2.6' />
  </Glyph>
);

/** A target: points offered to pick from. */
export const TargetIcon = (props: IconProps) => (
  <Glyph {...props}><circle cx='12' cy='12' r='7' /><circle cx='12' cy='12' r='2.2' /><path d='M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3' /></Glyph>
);

/** A camera: the camera a video was filmed with. */
export const CameraIcon = (props: IconProps) => (
  <Glyph {...props}>
    <path d='M4 8h3l1.5-2h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z' />
    <circle cx='12' cy='13.5' r='3.5' />
  </Glyph>
);

/** A jointed figure: pose a figure (fit it to what it is matched against). */
export const FigureIcon = (props: IconProps) => (
  <Glyph {...props}>
    <circle cx='12' cy='4.8' r='2' />
    <path d='M12 7v6.5M6.5 9.5 12 8.5l5.5 1M12 13.5l-3.5 7M12 13.5l3.5 7' />
  </Glyph>
);

/** A bone, lying across: a skeleton to make (the Motion Creator's Rig mode). */
export const BoneIcon = (props: IconProps) => (
  <Glyph {...props}>
    <path d='M8.3 15.7 15.7 8.3' />
    <circle cx='15.4' cy='5.8' r='2.1' /><circle cx='18.2' cy='8.6' r='2.1' />
    <circle cx='5.8' cy='15.4' r='2.1' /><circle cx='8.6' cy='18.2' r='2.1' />
  </Glyph>
);

/** Three keys on a line: every key of a timeline. */
export const KeysIcon = (props: IconProps) => (
  <Glyph {...props}>
    <path d='M2 12h20' strokeOpacity='0.45' />
    <path d='M5.5 8.5 9 12l-3.5 3.5L2 12ZM12 8.5l3.5 3.5-3.5 3.5L8.5 12ZM18.5 8.5 22 12l-3.5 3.5L15 12Z' />
  </Glyph>
);

/** A gear: settings (Studio's Options mode, the Creator's Settings). */
export const SettingsIcon = (props: IconProps) => (
  <Glyph {...props}>
    <circle cx='12' cy='12' r='3' />
    <path d='M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z' />
  </Glyph>
);
