# Video playback in game engines and web 3D frameworks: prior art for Cleo

Scope: how engines design video playback for UI images, world-space panels, scene surfaces (TVs and screens), fullscreen cutscenes, 360° video, and its sound. Browser codec and API details (WebCodecs, importExternalTexture, HLS, autoplay) are out of scope; another researcher covers them.

Versions seen while fetching (2026-12-18):
- Epic's pages carry an "Unreal Engine 5.9 Documentation" header. Some internal links still point to `application_version=5.5`.
- Unity's docs site (docs.unity.com) lists 6000.0 through 6000.7, plus 7000.0 as "latest". The Video Player component reference page is marked `last_updated: 2026-10-30`.
- Godot's "stable" docs are labelled 4.8.
- three.js source was read from the `dev` branch on GitHub. No release number is pinned.
- Babylon.js type declarations exist up to @babylonjs/core 9.18.0.

Treat any version number below as "the docs at fetch time".

---

## 1. Unreal Engine 5 Media Framework: asset model, players, outputs and Sequencer integration

### Takeaway
Unreal splits video into four separate objects:
- a **Media Source**: what to play, with one asset class per kind of source;
- a **Media Player**: playback state and the clock;
- **output sinks**: a Media Texture for images and a Media Sound Component for audio;
- a convenience **Media Plate** actor that bundles all of these for in-world screens.

Each player backend (WMF, Electra, ImgMedia, Bink, and others) declares its own abilities: rates, frame-accurate sync, audio routing. Only some backends can lock frames to Sequencer.

### Cited Findings
**Framework scope**
- The framework is described as "Both Engine & Slate Agnostic". It supports localized audio and video tracks, streaming media, pluggable players, and fast forward, reverse, play, pause and scrub. It can be used from the Content Browser, the Material Editor, the Sound System, Blueprint and the UMG UI Designer. Typical uses are in-game textures and UI, in-editor video tutorials and Marketplace videos. — [UE Media Framework](https://dev.epicgames.com/documentation/en-us/unreal-engine/media-framework-in-unreal-engine)
- The Media Framework is "scheduled to replace the deprecated Startup Movie Player framework in a future engine release". The Startup Movie Player can only play startup movies while the engine loads. — [UE Media Framework](https://dev.epicgames.com/documentation/en-us/unreal-engine/media-framework-in-unreal-engine)

**Media Source types**
- **File Media Source**: a file on disk or on a network share. Files are recommended under `Content/Movies`. An optional **Precache File** setting loads the whole file into memory ("Precaching may not be supported by all players").
- **Img Media Source**: an image sequence. Files must be named sequentially. It has a FPS override and Proxy and Player Overrides.
- **Stream Media Source**: a URL. "linking to a YouTube or Dailymotion style URL is not supported".
- **Platform Media Source**: a different source per platform. "you must select a Media Source for every platform".
- **Capture card sources** (AJA, Blackmagic, Rivermax), each through its own plugin.
- **Media Playlist**: an ordered list of sources, which can mix source types.
- Source for all of the above: [UE Media Framework Overview](https://dev.epicgames.com/documentation/unreal-engine/media-framework-overview-for-unreal-engine)

**Player and outputs**
- A Media Player needs a Media Texture for video and a Media Sound Component for audio. **Play on Open** is on by default. Calling Play right after Open "will just return false", so wait for **On Media Opened**. — [UE Media Framework Overview](https://dev.epicgames.com/documentation/unreal-engine/media-framework-overview-for-unreal-engine)
- UMediaPlayer API:
  - Playback: `Seek`, `Scrub` ("Seeks to the specified playback time as soon as possible"), `SetRate`, `GetRate`, `SupportsRate`, `GetSupportedRates`, `SetLooping`, `GetTime`, `GetDuration`, `IsReady`, `IsBuffering`.
  - Blocking: `SetBlockOnTime` ("Set the time on which to block") and `SetBlockOnTimeRange`.
  - Other control: `SetTimeDelay`, `SetDesiredPlayerName` (chooses the native backend), `Next` and `Previous` for playlists, `SelectTrack`, `SetTrackFormat`.
  - Properties: `CacheAhead`, `CacheBehind`, `CacheBehindGame`, `NativeAudioOut` ("Output any audio via the operating system's sound mixer instead of a Sound Wave asset"), `Shuffle`, `AffectedByPIEHandling`.
  - Events: `OnMediaOpened`, `OnEndReached`, `OnPlaybackSuspended`, `OnSeekCompleted`.
  - 360° view controls: `SetViewField` and `SetViewRotation` ("only for 360 videos").
  - Source: [UMediaPlayer API](https://dev.epicgames.com/documentation/en-us/unreal-engine/API/Runtime/MediaAssets/UMediaPlayer)
- UMediaTexture:
  - `AutoClear`: "clear the texture when no media is being played (default = enabled)", with `ClearColor` defaulting to black.
  - `EnableGenMips`: "Basic enablement for mip generation (default = false)". The older `NumMips` is deprecated: "When true, the full mip chain will be generated".
  - `NewStyleOutput` lets the texture be used as a regular 2D texture (Color sampler) instead of the External sampler.
  - `SetMediaPlayer` has an overload that takes a sample queue.
  - `CacheNextAvailableSampleTime`.
  - Source: [UMediaTexture API](https://dev.epicgames.com/documentation/en-us/unreal-engine/API/Runtime/MediaAssets/UMediaTexture)
- In materials, a Texture Sample node reads the Media Texture with Sampler Type **External**. The Electra player requires **Color** instead. Media Texture addressing can be Clamped, Mirror or World. — [UE Media Framework Overview](https://dev.epicgames.com/documentation/unreal-engine/media-framework-overview-for-unreal-engine)
- UMG is described only as a way to build playback controls. The overview documents no specific "video widget". — [UE Media Framework Overview](https://dev.epicgames.com/documentation/unreal-engine/media-framework-overview-for-unreal-engine)

**Media Plate (the "in-world screen" actor)**
- "The Media Plate actor is the easiest way to play a Media Source in your scene." Uses: virtual production backgrounds, in-game TVs, screens, billboards.
- Features: simplified import, tiled EXR streaming (DX12+), playlists, drag and drop, Sequencer integration, view frustum culling and seamless looping.
- Controls: Play on Open, Auto Play, Enable Audio, **Start time** ("so instances of the same clip can appear at different points"), **Play Only when Visible** ("the whole video decode and streaming stops when the Actor is outside of the frustum"), and Loop.
- Geometry: Plane, Sphere or Custom. "Custom meshes stream all tiles, regardless of their visibility to the camera".
- Media Texture setting: **Enable RealTime Mips** generates the mip chain every frame to reduce aliasing.
- Materials:
  - A custom material must have a texture parameter named `MediaTexture`.
  - Defaults are M_MediaPlate (translucent), M_MediaPlateCC (color correction), and M_Sky and M_SkyCC for sky spheres.
  - A **Holdout Composite** checkbox bypasses TSR and tonemapping.
  - An "Overlay Composite" path renders the video in a separate pass after TSR, only for videos without translucency.
- Mip and cache controls: Mip Map Bias, Mip upscaling, Adaptive Pole Mip Upscale (sphere only), and cache Look Ahead ("default value of this setting is 0.2s").
- The Advanced Settings list Audio Component, Static Mesh Component and **Letterboxes**.
- Source: [UE Media Plate](https://dev.epicgames.com/documentation/unreal-engine/the-media-plate-actor-in-unreal-engine)
- On the Media Plate, the **File / Asset / Playlist** choice lets a plate play an external file without importing it into the project. A project setting ("Electra Protron Factory") chooses the preferred player for external files, preferring "Protron" over Electra or WMF. — [UE Media Plate](https://dev.epicgames.com/documentation/unreal-engine/the-media-plate-actor-in-unreal-engine)

**Sequencer and Media Track**
- "Sequencer can control the playback of any Media Source by using a Media Track". "each Media Track will automatically create an internal Media Player to handle playback on-demand". Scrubbing Sequencer scrubs the video.
- Several sections can reuse one Media Texture, but "no two sections should write to it at the same time".
- "The Media Track currently works best with Img Media Source objects for images sequences, particularly EXR sequences." "MP4 movies and other movie formats are supported but are experimental, as is rendering out Media Tracks."
- Pre-roll: "each Media Track Section needs to have its Pre-roll time configured for the frames to be preloaded in time".
- IMG Media **Cache Size GB** is "the number of gigabytes that each active Media Player will cache". For real-time playback, set Cache Behind Percentage to 0.
- Source for this block: [UE Media Track](https://dev.epicgames.com/documentation/unreal-engine/cinematic-movie-media-track-in-unreal-engine)
- Media Plate in Sequencer: Sequencer controls clip start, end and loop, and keeps clips "frame-locked" to Sequencer time. Two Media Plate tracks can overlap to crossfade, using the M_MediaPlateCrossFade material. — [UE Media Plate](https://dev.epicgames.com/documentation/unreal-engine/the-media-plate-actor-in-unreal-engine)

**Which backends support Sequencer sync (conflicting statements)**
- The Overview says "Currently, only ImageMediaPlayer supports this new synchronization". Other players "start and stop near the timeline position, but frame alignment may vary". — [UE Media Framework Overview](https://dev.epicgames.com/documentation/unreal-engine/media-framework-overview-for-unreal-engine)
- The Media Plate page says "Only Electra and IMGMedia players support synchronization". It also says to disable audio when using Electra under Sequencer sync. — [UE Media Plate](https://dev.epicgames.com/documentation/unreal-engine/the-media-plate-actor-in-unreal-engine)
- The two pages disagree, which probably reflects different documentation ages.

**Electra, Bink, HAP**
- Electra:
  - It is "designed primarily for streamed media hosted on the Internet". It plays MPEG-DASH and HLS (live and VOD), mp4, mkv and mp3, on Windows, macOS, iOS, Android, PS4/PS5, Xbox and Switch.
  - H.264 and HEVC decode "Only using platform OS". VP8 and VP9 use the OS or a plugin. Opus, FLAC and MP3 need plugins.
  - Subtitles (tx3g, TTML/IMSC1, wvtt) need a subtitle plugin. HLS subtitles are unsupported ("planned").
  - "Media files are not progressively downloaded or stored. Data is consumed as it arrives."
  - Source: [UE Electra](https://dev.epicgames.com/documentation/unreal-engine/electra-media-player-in-unreal-engine)
- Bink Media (built into UE5): files go in Content/Movies and are encoded with the Bink 2 encoder shipped under ThirdParty/Bink. The docs separate fullscreen startup movies (other Movie Player plugins must be disabled) from in-game movies, which use a Bink Media Player asset. Decoding uses up to 4 threads. SRT subtitles are supported. — [UE Bink Video](https://dev.epicgames.com/documentation/unreal-engine/bink-video-for-unreal-engine) (seen through a search summary; the page itself was not fetched)
- Technical reference:
  - H.264 MP4 is recommended. Capture hardware works on Windows (WmfMedia) and Android (AndroidCamera); consoles are not supported.
  - HAP, HAP Alpha, HAP Q and HAP Q Alpha are supported up to 4K. HAP playback has no embedded audio or timecode, and "no guarantee on synchronous playback in between files or machines".
  - Android audio "currently plays via the OS and cannot be piped through UE5's Sound System".
  - "Media Playback will not render out properly when recording cinematics from Sequencer" (a known issue, apparently aimed at non-ImgMedia players).
  - WebM is the only player on Linux.
  - Source: [UE Media Framework Technical Reference](https://dev.epicgames.com/documentation/en-us/unreal-engine/media-framework-technical-reference-for-unreal-engine)

### Inferences
- (inference) The split into Source asset, Player, and outputs (texture and sound) is the most reusable design to copy:
  - Sources are plain data and safe to serialize.
  - The player is runtime state with a clock.
  - Outputs are resources that materials, UI and audio graphs reference.
  - One player can feed several surfaces through one texture.
- (inference) Media Plate shows that a convenience "screen" node pays off. It bundles a mesh, a material slot, audio, playlist, start offset, play-only-when-visible, letterbox and mip toggles. Most game uses (TVs, billboards) need exactly that bundle.
- (inference) Unreal answers "frame-accurate" with a separate backend (ImgMedia image sequences), not by making movie decoders seekable. Cleo could likewise treat image sequences, or WebCodecs-decoded frames, as the deterministic path, and treat `<video>`-element playback as "real-time, best effort".
- (inference) Backend capability flags (`SupportsRate`, `GetSupportedRates`, which backends can sync) are a sensible pattern, because browser backends will differ: an HTMLVideoElement path and a WebCodecs path have different abilities.

### Gaps
- The UE5.9 pages fetched do not document the internal media clock or sample-queue timing model, or exactly how Movie Render Queue waits for a decoded frame. `SetBlockOnTime` and `SetBlockOnTimeRange` exist in the API, but I found no official page that says Sequencer or MRQ calls them. That link is inference.
- The startup movie and MoviePlayer settings page was not found. The URL "full-screen-movies-in-unreal-engine" now serves the Image Plate page. See section 5 for the UMoviePlayerSettings API.
- "Protron" is mentioned only in passing. I found no dedicated doc page for it.

---

## 2. Unity VideoPlayer: one component with render-mode and audio-mode enums

### Takeaway
Unity merges player, clock and output routing into one `VideoPlayer` component:
- a `renderMode` enum: camera far plane, camera near plane, RenderTexture, material override, API only;
- an `audioOutputMode` enum: none, direct, AudioSource, API only;
- an explicit clock model: `timeUpdateMode` plus `timeReference` and `externalReferenceTime`, with drift correction.

On the Web build it degrades sharply: URL sources only, no frame accuracy, and no 3D spatialization of video audio.

### Cited Findings
**Component and API**
- The class summary is "Plays video content onto a target". Content is a VideoClip asset or a URL (`file://`, `http://`). "If the video content includes transparency, this transparency will be present in the target". — [Unity VideoPlayer API 6000.3](https://docs.unity.com/en-us/engine/6000.3/script-reference/unityengine/video/videoplayer)
- Key members (quoted from the API page):
  - `frame`: "The frame index of the currently available frame in VideoPlayer.texture".
  - `time`: "presentation time of the currently available frame".
  - `StepForward`: "Immediately advance the current time by one frame".
  - `canStep`, `canSetTime`, `canSetPlaybackSpeed`, `canSetSkipOnDrop`, `canSetTimeUpdateMode`.
  - `skipOnDrop`: "allowed to skip frames to catch up with current time".
  - `waitForFirstFrame`.
  - `sendFrameReadyEvents`: "Enables the frameReady events".
  - `clockTime`: "The clock time that the VideoPlayer follows to schedule its samples".
  - `externalReferenceTime`: "Reference time of the external clock the VideoPlayer uses to correct its drift".
  - `timeReference`: "The clock that the VideoPlayer observes to detect and correct drift".
  - `timeUpdateMode`: "The clock source used by the VideoPlayer to derive its current time".
  - `playbackSpeed`, `isLooping`.
  - `controlledAudioTrackCount`, `EnableAudioTrack` ("Only effective when the VideoPlayer is not currently playing"), `GetAudioLanguageCode`, `GetAudioChannelCount`, `SetTargetAudioSource`.
  - `targetCamera3DLayout`, `targetCameraAlpha`, `aspectRatio`, `pixelAspectRatioNumerator` and `pixelAspectRatioDenominator`.
  - Events: `prepareCompleted`, `started`, `frameReady`, `frameDropped` ("decoder does not produce a frame as per the time source"), `loopPointReached`, `seekCompleted`, `clockResyncOccurred` ("clock is synced back to its VideoTimeReference"), `errorReceived`.
  - The page's example recommends `playOnAwake = false` plus `Prepare()`, then `Play()` in `prepareCompleted`.
  - Source: [Unity VideoPlayer API 6000.3](https://docs.unity.com/en-us/engine/6000.3/script-reference/unityengine/video/videoplayer)

**Render modes**
- `VideoRenderMode` values:
  - CameraFarPlane: "Draw video content behind a camera's scene".
  - CameraNearPlane: "in front of a camera's scene".
  - RenderTexture.
  - MaterialOverride: "into a user-specified property of the current GameObject's material".
  - APIOnly: "Don't draw the video content anywhere, but still make it available via the VideoPlayer's texture property".
  - Source: [VideoRenderMode](https://docs.unity.com/en-us/engine/6000.3/script-reference/unityengine/video/videorendermode)
- Manual guidance:
  - Near plane is "useful for video cutscenes or UI elements that need to overlay the scene". Far plane is "ideal for animated backgrounds".
  - RenderTexture is "useful if you want to project your video onto multiple GameObjects or to apply post-processing effects".
  - With API Only, "you can use video content anywhere the Unity API allows you to assign a texture, such as on Raw Image UI elements, or GameObject materials".
  - Default targeting: dropping a clip onto a GameObject targets its Renderer's texture. Dragging it into the scene targets the main camera's far plane.
  - Source: [Unity Video Player targets (6000.7)](https://docs.unity.com/en-us/engine/current/manual/video/player/intro)

**Component settings (6000.6 reference)**
- **Wait For First Frame**: "Clear it to keep the video time in sync with the rest of the game, which might cause the first few frames to be discarded".
- **Skip On Drop**: "When you enable this option, and the Video Player component detects drift between the playback position and the game clock, the Video Player skips ahead. When you disable this option, the Video Player doesn't correct for drift and systematically plays all frames".
- **Playback Speed** ranges from 0 to 10.
- **Alpha** (camera plane modes only) is a global transparency.
- **3D Layout**: None, Side by Side, Over Under.
- **Aspect Ratio**: No Scaling, Fit Vertically, Fit Horizontally, Fit Inside, Fit Outside, Stretch.
- **Audio Output Mode**: None; Audio Source ("enabling Unity's audio processing to be applied"); Direct ("bypassing Unity's audio processing"); **API Only (Experimental)**, which sends samples to an AudioSampleProvider.
- In Audio Source mode, the AudioSource's own Play On Awake and `Play()` "don't apply to the video source's audio track".
- Controlled Tracks must be declared for URL sources. Track info "is only available during playback".
- Source for this block: [Unity Video Player component reference 6000.6](https://docs.unity.com/en-us/engine/6000.6/manual/video/player/class)

**Transparency**
- Only Apple ProRes 4444 (macOS only) and WebM VP8 carry per-pixel alpha. When Unity transcodes, it "inserts the alpha into the color stream" so alpha works with H.264 or VP8. On Android, transcoding plus **Keep Alpha** is required, because the built-in VP8 decoder lacks transparency. — [Unity video transparency codecs (6000.7)](https://docs.unity.com/en-us/engine/6000.7/manual/video/sources/transparency/codecs) (seen through a search summary)

**Import and transcoding**
- H.264 is "the optimal supported video codec for most platforms". VP8/WebM is optimal on Linux. Transcoding on import is presented as the simplest route to compatibility, at the cost of build time and some quality. — [Unity encoding compatibility 6000.3](https://docs.unity.com/en-us/engine/6000.3/manual/video/sources/encoding-compatibility) (seen through a search summary)

**Web build**
- "`VideoClips` aren't supported on Web". There is a build warning "Use the Video Player component's URL option instead".
- "Web doesn't support frame accuracy."
- No synchronous playback with `captureFramerate`.
- Drift correction works "by temporarily speeding the playback controls to up or down", but it is disabled in Safari.
- In AudioSource mode "Unity ignores all AudioSource fields except mute. This is because 3D spatialization of video playback isn't available on the web".
- Source: [Unity Video playback in Web 6000.3](https://docs.unity.com/en-us/engine/6000.3/manual/platform-specific/webgl/develop/video)

### Inferences
- (inference) Unity's `renderMode` enum mixes two concerns: where the frame goes (texture, material, camera plane) and how it is composited. For Cleo, a cleaner split is:
  - the player always produces a texture resource;
  - "camera near or far plane" becomes a fullscreen compositing pass, or a screen-UI element, that samples that texture.
- (inference) Unity's event set is a good checklist for a player API: `prepareCompleted`, `frameReady` as opt-in for cost, `frameDropped`, `seekCompleted`, `loopPointReached`, `clockResyncOccurred`.
- (inference) Unity's Web build shows the cost of routing video audio through an engine AudioSource without real sample access: it lost spatialization. Cleo's Web Audio mixer can likely avoid that by feeding the media stream into a graph node (the platform researcher should confirm). Matching Unity's Web limits would be falling behind the native engines, not just matching Unity.

### Gaps
- The VideoPlayer pages fetched did not spell out how `externalReferenceTime` is used in practice. For example: does setting it every frame with `timeReference = ExternalTime` make the player chase it with rate nudges or with seeks?
- No source said whether UI Toolkit has a first-class video element. The manual mentions only RawImage through API Only or a RenderTexture.

---

## 3. Godot 4: VideoStreamPlayer, Theora only, extensions for everything else

### Takeaway
Godot's core video support is minimal:
- one UI `Control` node, VideoStreamPlayer;
- one codec, Ogg Theora, decoded on the CPU;
- no URL streaming;
- 3D surfaces only through a SubViewport and ViewportTexture, or `get_video_texture()`.

Other formats come from GDExtension plugins, usually FFmpeg-based. The design lesson is to keep a pluggable decoder interface (`VideoStream`) behind a stable player node.

### Cited Findings
**Formats and encoding advice**
- "The only supported format in core is Ogg Theora". H.264 and H.265 cannot ship in core because of software patents. AV1 is royalty-free but slow on the CPU. WebM was supported in 3.x and removed in 4.0. — [Godot playing videos (4.8)](https://docs.godotengine.org/en/stable/tutorials/animation/playing_videos.html)
- Recommended encodes: at most 1080p (preferably 30 fps) on desktop, and at most 720p at 30 fps or lower on mobile and web. Avoid built-in Theora exporters and re-encode with FFmpeg instead (`-q:v 6 -q:a 6 -g:v 64`). — [Godot playing videos](https://docs.godotengine.org/en/stable/tutorials/animation/playing_videos.html)

**Limitations**
- No streaming from a URL.
- Only mono and stereo output; 4, 5.1 and 7.1 audio are downmixed to stereo.
- Decoding runs on the CPU ("GPUs lack hardware acceleration for Theora").
- A non-zero **Video Delay Compensation** "may make loops non-seamless".
- The Loop property restarts the video seamlessly.
- Source: [Godot playing videos](https://docs.godotengine.org/en/stable/tutorials/animation/playing_videos.html)
- Showing video in 3D: put the VideoStreamPlayer inside a SubViewport sized to the video. Then use a StandardMaterial3D with Local To Scene, an Albedo ViewportTexture, Force sRGB, and Unshaded for "self-lit billboards". The page also shows chroma keying with a custom canvas_item shader. — [Godot playing videos](https://docs.godotengine.org/en/stable/tutorials/animation/playing_videos.html)

**VideoStreamPlayer node**
- Properties: `audio_track`, `autoplay`, `buffering_msec` (default 500), `bus` (default "Master"), `expand`, `loop`, `paused`, `speed_scale` (0.0 pauses), `stream`, `stream_position` (readable and settable), `volume`, `volume_db`.
- Methods: `get_video_texture()` ("Returns the playback texture"), `get_stream_length()`, `is_playing()` (a paused video still counts as playing), `play()` (does not unpause), `stop()`.
- Signal: `finished`.
- The page warns that playback "will perform poorly on Web due to missing architecture-specific assembly optimizations".
- Source: [Godot VideoStreamPlayer (4.8)](https://docs.godotengine.org/en/stable/classes/class_videostreamplayer.html)

**Extensions [community]**
- **EIRTeam.FFmpeg** is a GDExtension decoder for Godot 4.1 and later, released as part of Project Heartbeat. Its bundled FFmpeg can decode H.264, with a patent caveat. — [EIRTeam docs](https://eirteam-docs.readthedocs.io/en/latest/documentation/ffmpeg/ffmpeg_getting_started.html) [community]
- **GDE GoZen** is FFmpeg-based. — [gde_gozen](https://github.com/VoylinsGamedevJourney/gde_gozen) [community]
- elly_videoplayer: "HLS will stuck at buffering sometimes, and hardware acceleration is not included". — [elly_videoplayer](https://github.com/Elly2018/elly_videoplayer) [community]
- A GodotFest 2025 talk titled "From Theora to AV1: Transforming Video Workflows in Godot 4" exists. — [media.ccc.de](https://app.media.ccc.de/v/godotfest2025-from-theora-to-av1-transforming-video-workflows-in-godot-4) [community; content not reviewed]

### Inferences
- (inference) Godot makes the player a UI node and treats 3D as a side effect of rendering UI to a texture. That is close to Cleo's "panel drawn into a texture" mode. It is a warning, though: for an in-world TV, going through a viewport or panel adds a render pass and loses mips and filtering control. A direct texture output is better.
- (inference) Godot's `bus` property (send video audio to a named mixer bus) is a simple, direct design that Cleo could mirror with its Web Audio buses.

### Gaps
- The Godot docs fetched say nothing about Theora seeking precision, A/V sync clock ownership, or behavior when the game is paused or time-scaled.
- I did not verify the current maintenance status of the FFmpeg GDExtensions in December 2026.

---

## 4. Web 3D frameworks and Bevy: three.js, Babylon.js, PlayCanvas, Bevy crates

### Takeaway
Web frameworks expose video as a texture subclass that wraps an `HTMLVideoElement` and re-uploads it when a new frame is present. three.js schedules this with `requestVideoFrameCallback`. Playback control, the clock and audio are left to the DOM element. three.js also has `VideoFrameTexture`, where the app pushes WebCodecs `VideoFrame`s itself. Babylon adds a 360° `VideoDome`. None of these frameworks has a player abstraction with a clock, Sequencer sync or audio routing. Bevy has only community crates of mixed maturity.

### Cited Findings
**three.js**
- `VideoTexture`:
  - When `requestVideoFrameCallback` exists, the constructor schedules a callback that sets `needsUpdate` and re-schedules itself for each new frame.
  - Otherwise `update()`, which the renderer calls automatically, sets `needsUpdate` when `readyState >= HAVE_CURRENT_DATA`.
  - `generateMipmaps` is set to `false`, and min and mag filters default to `LinearFilter`.
  - `dispose()` cancels the pending frame callback.
  - Source: [three.js VideoTexture.js (dev)](https://github.com/mrdoob/three.js/blob/dev/src/textures/VideoTexture.js)
- `VideoFrameTexture extends VideoTexture`: "Instead of using an instance of HTMLVideoElement ... VideoFrameTexture expects each frame is defined manually via setFrame ... A typical use case for this module is when video frames are decoded with the WebCodecs API". `update()` is empty, and `setFrame(frame)` sets `image` and `needsUpdate`. — [three.js VideoFrameTexture.js (dev)](https://github.com/mrdoob/three.js/blob/dev/src/textures/VideoFrameTexture.js)

**Babylon.js**
- `VideoTexture(name, urls[], size/options, scene, generateMipMaps?)`: "The first video in the array that can be loaded is the one used as the content source".
  - `autoPlay` defaults to true, and audio is muted if the autoplay attempt fails.
  - `onUserActionRequestedObservable` fires when autoplay is blocked. A `poster` setting exists.
  - `VideoTexture.CreateFromWebCam(scene, cb, {minWidth, maxWidth, ...})`.
  - On dispose "the underlying video element is not removed", so it must be cleaned up manually.
  - Source: [Babylon VideoTexture docs](https://doc.babylonjs.com/features/featuresDeepDive/materials/using/videoTexture)
- `HtmlElementTexture` wraps an existing `<video>` or `<canvas>`. Nothing after the first upload is managed automatically, so the app calls `update(invertY?)`. — [Babylon htmlElementTexture.d.ts 8.12.1](https://app.unpkg.com/@babylonjs/core@8.12.1/files/Materials/Textures/htmlElementTexture.d.ts) (type declarations, via search)
- Babylon 9.18 type declarations also include an `HtmlTexture` built on the WICG HTML-in-Canvas proposal, with optional `autoUpdate`. — [Babylon htmlTexture.d.ts 9.18.0](https://app.unpkg.com/@babylonjs/core@9.18.0/files/Materials/Textures/HTML/htmlTexture.d.ts) (via search; not read directly)
- A community report says that on Safari, a video element that is also in the DOM stops drawing correctly in the DOM once it is used as a texture. — [Babylon forum](https://forum.babylonjs.com/t/html-video-element-safari-used-in-videotexture-does-not-render-in-dom/28871) [community]

**PlayCanvas**
- The official tutorial creates a texture and an HTML video element, then calls `upload()` on the texture every frame. — [PlayCanvas Video Textures tutorial](https://developer.playcanvas.com/tutorials/video-textures)
- Forum threads report autoplay and iOS problems over the years. — [PlayCanvas forum](https://forum.playcanvas.com/t/help-playing-video-inside-playcanvas/6885) [community]

**Bevy (no built-in video) [community; versions as listed on crates sites]**
- bevy_cutscene 0.1 uses FFmpeg through ffmpeg-next and plays video with audio. It needs a system FFmpeg, has no WASM support, and audio and video "are not continuously re-synced". — [bevy_cutscene](https://codeberg.org/izarma/bevy_cutscene)
- bevy_movie_player 0.7.1 has an optional ffmpeg feature or a pure-Rust "gv" path. — [docs.rs bevy_movie_player](https://docs.rs/crate/bevy_movie_player/latest/features)
- nannou_video uses video-rs, which is FFmpeg-based. — [docs.rs nannou_video](https://docs.rs/crate/nannou_video/latest)
- bevy_av1 handles AV1 in IVF only, through dav1d. — [docs.rs bevy_av1](https://docs.rs/bevy_av1)
- bevy_video (H.264, 2023) and bevy_h264 (no audio) are older. — [docs.rs bevy_video](https://docs.rs/crate/bevy_video/latest), [lib.rs bevy_h264](https://lib.rs/crates/bevy_h264)

### Inferences
- (inference) three.js's two classes match the two backends Cleo will likely need:
  - "element-driven" (`VideoTexture`): the browser owns the clock and decode. Cheap, real-time only.
  - "frame-pushed" (`VideoFrameTexture`): the engine owns the clock. This enables deterministic offline render and exact seeking.
  - Cleo's player abstraction should hide which backend is in use, while exposing capability flags.
- (inference) Web frameworks default to no mipmaps on video textures (three.js `generateMipmaps = false`). That fits fullscreen and UI use, but causes shimmering on distant or oblique in-world screens. Unreal makes mips opt-in per plate ("Enable RealTime Mips"). Cleo should offer per-texture opt-in mips, or a cheaper single-level downsample for distant screens.
- (inference) None of the web frameworks offers spatial audio for video or Sequencer sync. These are gaps where Cleo can stand out.

### Gaps
- I did not find an official PlayCanvas Engine 2 `VideoTexture`-style class; the docs show a tutorial pattern only. I did not verify the current PlayCanvas examples source.
- I did not check the date or three.js release in which `VideoFrameTexture` landed.

---

## 5. Fullscreen cutscenes, UI video, skipping, letterboxing and subtitles

### Takeaway
Engines handle cutscenes in three ways:
- Unity draws on the camera near plane, with Aspect Ratio fit modes for letterboxing.
- Unreal shows a Media Texture in a UMG widget or an Image Plate, plus a legacy MoviePlayer for startup and loading movies, with "skippable" and "wait for completion" flags.
- Bink and Electra carry subtitles (SRT, TTML, WebVTT) as part of the media pipeline.

Skipping and letterboxing are simple flags. Subtitles are the piece most often missing from first-party players.

### Cited Findings
**Unity**
- Camera Near Plane is "useful for video cutscenes or UI elements that need to overlay the scene". — [Unity Video Player targets](https://docs.unity.com/en-us/engine/current/manual/video/player/intro)
- Aspect Ratio offers No Scaling, Fit Vertically, Fit Horizontally, Fit Inside ("Leaves black areas ... as needed"), Fit Outside (crops) and Stretch. The camera-plane **Alpha** is a global fade. — [Unity Video Player component reference](https://docs.unity.com/en-us/engine/6000.6/manual/video/player/class)

**Unreal MoviePlayer (startup and loading movies)**
- `UMoviePlayerSettings` holds the startup movie list:
  - bWaitForMoviesToComplete: the game waits for startup movies even after loading is done.
  - bMoviesAreSkippable: a mouse click skips the movie.
  - Source: [UMoviePlayerSettings API](https://dev.epicgames.com/documentation/unreal-engine/API/Runtime/MoviePlayer/UMoviePlayerSettings) (via search summary)
- Community reports describe these flags misbehaving. In UE 5.5.4, movies are not skippable even with the flag set. — [UE forum](https://forums.unrealengine.com/t/startup-movies-are-not-skippable/2603900) [community]
- Epic says the Media Framework will replace the Startup Movie Player. — [UE Media Framework](https://dev.epicgames.com/documentation/en-us/unreal-engine/media-framework-in-unreal-engine)

**Unreal Image Plate and Media Plate**
- Image Plate actor: "Play full screen videos and image sequences on your cameras using Image Plates". It is driven by Sequencer's Media Track, with a Media Texture feeding an Unlit material's Emissive. — [UE Image Plate](https://dev.epicgames.com/documentation/unreal-engine/full-screen-movies-in-unreal-engine)
- Media Plate has a Letterboxes advanced setting. — [UE Media Plate](https://dev.epicgames.com/documentation/unreal-engine/the-media-plate-actor-in-unreal-engine)

**Subtitles**
- Electra handles subtitles through plugins: tx3g, TTML/IMSC1 and wvtt. HLS subtitles are unsupported. — [UE Electra](https://dev.epicgames.com/documentation/unreal-engine/electra-media-player-in-unreal-engine)
- Bink supports SRT subtitles. — [UE Bink Video](https://dev.epicgames.com/documentation/unreal-engine/bink-video-for-unreal-engine)
- Unity's VideoPlayer exposes `GetAudioLanguageCode` for multi-language audio tracks. I saw no subtitle API. — [Unity VideoPlayer API](https://docs.unity.com/en-us/engine/6000.3/script-reference/unityengine/video/videoplayer)

### Inferences
- (inference) In Cleo, a fullscreen cutscene could be:
  - a screen-UI element (DOM `<video>` or a canvas) for real-time playback;
  - or a fullscreen composite pass sampling the player texture, which keeps the cutscene in the 3D frame and the offline movie render.
  - The second option is needed if cutscenes must appear in deterministic renders or be post-processed.
- (inference) Expose skip policy (disabled, any input, hold-to-skip, after first view) and "block game until done" as cutscene-node properties. Unreal's two booleans are the minimum, and its bug history suggests input and skip handling should live in the engine's input system, not the decoder.
- (inference) Subtitles belong on the player timeline: cues keyed to media time and rendered by the DOM UI. That way they follow seeks, pauses and rate changes. Cleo's Sequencer could also author cues.

### Gaps
- I found no current official Epic page on startup and loading movies. The UMoviePlayerSettings description came through search snippets.
- I found no GDC talk or postmortem specifically on cutscene or TV-screen video systems in this pass.

---

## 6. 360° and stereo video

### Takeaway
Every engine handles 360° video as an equirectangular (or cubemap) texture on an inward-facing sphere or skybox:
- Unity uses the Skybox/Panoramic shader, with 3D Layout side-by-side or over-under.
- Babylon has a dedicated `VideoDome` with 180 and 360 modes and mono, side-by-side and top-bottom stereo.
- Unreal uses a Media Plate with Sphere geometry and sky materials, plus 360-only view controls on the Media Player.

### Cited Findings
**Unity**
- Equirectangular needs a 2:1 ratio for 360° and 1:1 for 180°. Cubemap videos use 1:6, 3:4, 4:3 or 6:1.
- Setup: a material with Skybox/Panoramic (180 or 360 option), with the Video Player rendering into a RenderTexture.
- With VR enabled, a **3D Layout** option (Side by Side, Over Under) appears on the material. Stereo frames need double the width or height.
- Panoramic playback is described as resource-intensive, with decoder resolution limits.
- Source: [Unity panoramic video 6000.3](https://docs.unity.com/en-us/engine/6000.3/manual/video/player/panoramic/introduction) (via search summary)
- `VideoPlayer.targetCamera3DLayout` is "Type of 3D content contained in the source video media". — [Unity VideoPlayer API](https://docs.unity.com/en-us/engine/6000.3/script-reference/unityengine/video/videoplayer)

**Babylon.js**
- `new VideoDome(name, url, {resolution: 32, clickToPlay, autoPlay: true, loop: true, size: 1000, poster, useDirectMapping: true, halfDomeMode}, scene)`.
- `videoMode` is `MODE_MONOSCOPIC`, `MODE_SIDEBYSIDE` or `MODE_TOPBOTTOM`. For 180°, "the back is black".
- The source "should be Equirectangular". `fovMultiplier` (0 to 2) works only with `useDirectMapping = false`. The texture is reachable as `videoDome.videoTexture`. Dispose with `dispose(false, true)` to free the texture.
- Source: [Babylon VideoDome](https://doc.babylonjs.com/features/featuresDeepDive/environment/360VideoDome)

**Unreal**
- Media Plate geometry can be Plane or Sphere, with M_Sky and M_SkyCC materials (opaque, IsSky). **Adaptive Pole Mip Upscale** lowers quality near the poles on spheres. For tiled EXR, only visible tiles are streamed. — [UE Media Plate](https://dev.epicgames.com/documentation/unreal-engine/the-media-plate-actor-in-unreal-engine)
- UMediaPlayer `SetViewField`, `SetViewRotation` and `GetHorizontalFieldOfView` apply "only for 360 videos". — [UMediaPlayer API](https://dev.epicgames.com/documentation/en-us/unreal-engine/API/Runtime/MediaAssets/UMediaPlayer)

### Inferences
- (inference) For Cleo, 360° video does not need its own player. It needs:
  - a "video sky" or dome node (sphere or skybox material) that takes any player texture;
  - a layout enum (mono, side-by-side, over-under) and a projection enum (equirect 360, equirect 180, cubemap), used to pick per-eye UVs;
  - a stereo path that ties into the XR or multi-view camera.
- (inference) Unreal's per-tile and pole-mip work shows that very high-resolution 360° plates mostly hit decode and bandwidth limits. On the web, the usable resolution is capped by the browser decoder. Plan around one 360° video at a time.

### Gaps
- I did not find Unreal's current guidance on stereo (side-by-side or over-under) 360° video playback, or whether `SetViewField` applies to Electra or WMF.

---

## 7. A/V sync and clocks: master clock, pause, time scale, drops, seeking, looping, rate

### Takeaway
Unity is the clearest model:
- the clock source can be chosen: audio DSP, game time (scaled) or unscaled game time;
- separately, a drift-correction reference (free-run, internal or external) with an `externalReferenceTime` input;
- a policy for drops: skip frames to stay in sync, or play every frame.

Unreal ties players to the engine and Sequencer clock, but only some backends frame-lock. Looping gaps are a known problem with HTML video, so engines provide seamless loop paths and Unreal tells users to disable AutoClear.

### Cited Findings
**Unity clock model**
- `VideoTimeUpdateMode` values:
  - DSPTime: "Update time based on the DSP (Digital Signal Processing) clock. Use this value to synchronize playback with Audio".
  - GameTime: `Time.time`.
  - UnscaledGameTime: `Time.unscaledTime`.
  - Source: [VideoTimeUpdateMode](https://docs.unity.com/en-us/engine/6000.3/script-reference/unityengine/video/videotimeupdatemode)
- Game Time "follows the Time Scale value". Unscaled ignores it. — [Unity Video Player clock 6000.3](https://docs.unity.com/en-us/engine/6000.3/manual/video/player/clock)
- `VideoTimeReference` values: Freerun ("plays without influence from external time sources"), InternalTime, and ExternalTime ("The external reference clock the VideoPlayer observes to detect and correct drift"). — [VideoTimeReference](https://docs.unity.com/en-us/engine/6000.3/script-reference/unityengine/video/videotimereference)
- Drift correction works by "temporarily speeding the playback controls to up or down". It is disabled on Safari because browser video limits prevent precise correction. — [Unity Video playback in Web](https://docs.unity.com/en-us/engine/6000.3/manual/platform-specific/webgl/develop/video)
- Skip On Drop: on means skip ahead when drift is detected; off means "systematically plays all frames". Wait For First Frame: when cleared, video time stays in sync with the game and the first frames may be discarded. — [Unity Video Player component reference](https://docs.unity.com/en-us/engine/6000.6/manual/video/player/class)
- With an update mode other than Game Time, "The Video Player might skip or repeat frames to stay in sync, and it performs preparation and seek operations asynchronously so playback isn't blocked". — [Unity Video Player clock](https://docs.unity.com/en-us/engine/6000.3/manual/video/player/clock)

**Godot**
- `speed_scale` sets rate, and 0 pauses. `paused` is separate. `stream_position` is settable. Non-zero Video Delay Compensation can break seamless loops. — [Godot VideoStreamPlayer](https://docs.godotengine.org/en/stable/classes/class_videostreamplayer.html); [Godot playing videos](https://docs.godotengine.org/en/stable/tutorials/animation/playing_videos.html)

**Unreal**
- Rate is queried through `SupportsRate` and `GetSupportedRates`. `Scrub` means "seek ASAP" and `Seek` is exact. `SetTimeDelay` exists. — [UMediaPlayer API](https://dev.epicgames.com/documentation/en-us/unreal-engine/API/Runtime/MediaAssets/UMediaPlayer)
- Media Plate lists "seamless looping" as a feature. For nDisplay clusters, there is a "Genlocked Fixed Rate" custom time step. — [UE Media Plate](https://dev.epicgames.com/documentation/unreal-engine/the-media-plate-actor-in-unreal-engine)
- `AffectedByPIEHandling` ("stop when entering or exiting PIE") shows that engine-state transitions are tied to player state. — [UMediaPlayer API](https://dev.epicgames.com/documentation/en-us/unreal-engine/API/Runtime/MediaAssets/UMediaPlayer)

**Looping gaps [community and bug trackers]**
- A Mozilla bug titled "Seamless video looping" reports a skip at the loop point with WebM and Ogg/Theora, but not MP4. — [Mozilla bug 1262276](https://bugzil.la/1262276)
- A WebKit report: a looping video feeding `texImage2D` intermittently freezes at its end under load. — [WebKit bug 227687](https://bugs.webkit.org/show_bug.cgi?id=227687)
- A Cloudinary community thread describes a brief pause on the first frame at each loop. — [Cloudinary community](https://support.cloudinary.com/hc/en-us/community/posts/360048210971-Video-Loop-Error-Not-Seamless)
- A three.js forum thread reports a non-seamless loop. — [three.js forum](https://discourse.threejs.org/t/threejs-for-seamless-video-player-not-seamless/56447)
- An Unreal forum thread reports black frames at loop points, fixed by unchecking Media Texture "Auto Clear". — [UE forum](https://forums.unrealengine.com/t/seamless-video-looping/416649)

### Inferences
- (inference) Cleo should copy Unity's two-axis clock design:
  - (a) **which clock drives media time**: audio context time, scaled game time, unscaled game time, or Sequencer time;
  - (b) **how drift is corrected**: free-run, rate nudge, or hard seek over a threshold;
  - plus a drop policy: skip to stay in sync, or show every frame.
  - Game pause: under scaled game time, pausing the game pauses video; under unscaled time it does not. UI and menu videos would use unscaled time.
- (inference) For HTMLVideoElement backends, rate-nudge drift correction is fragile (Unity turned it off on Safari). A hard seek above a threshold, for example more than about 100 ms, is a safer default. WebCodecs-based backends can follow the engine clock exactly.
- (inference) For gapless loops, avoid clearing the output texture on end. Keep the last frame until the first frame of the next loop is ready, which is Unreal's AutoClear lesson. For short ambient loops, prefer a frame-pushed backend or an image or sprite sequence where gaps are unacceptable.

### Gaps
- No source here states which clock Unreal's Media Framework uses as master for audio versus video by default, or how it handles global time dilation.
- No engine documentation addresses reverse playback limits, beyond Unreal's framework blurb listing "reverse".

---

## 8. Deterministic offline render: matching video frames to render frames

### Takeaway
- Unity documents a real deterministic mode. When `Time.captureFramerate > 0` and the update mode is Game Time, the VideoPlayer becomes synchronous: "displays all frames at the expected time stamp even if it needs to delay the entire game's execution". Prepare and seek also block. This is what Unity Recorder relies on, and it is not available on the Web build.
- Unreal's answer is image sequences through ImgMedia with pre-roll and caching. Movie files in rendered Media Tracks are "experimental", and users report sync and stutter problems in Movie Render Queue.

### Cited Findings
**Unity**
- "If you set capture frame rate to a value above 0, the Video Player's playback becomes synchronous. The Video Player displays all frames at the expected time stamp even if it needs to delay the entire game's execution."
- "With a non-zero capture frame rate, Video Player operations - including preparation and seek - run synchronously ... For example, the Unity Recorder uses this special behavior of time to produce smooth recordings."
- It "only affects the Video Player when you set Video Player's Time Update Mode to Game Time".
- Source for these three: [Unity Video Player clock 6000.3](https://docs.unity.com/en-us/engine/6000.3/manual/video/player/clock)
- On the Web, "The VideoPlayer component doesn't support synchronous playback with captureFramerate". — [Unity Video playback in Web](https://docs.unity.com/en-us/engine/6000.3/manual/platform-specific/webgl/develop/video)
- Recorder Clips on a Timeline force a constant frame rate. — [Unity Recorder Timeline track 5.1](https://docs.unity3d.com/Packages/com.unity.recorder@5.1/manual/RecordingTimelineTrack.html) (via search summary)
- Earlier staff comments, in a 2020 forum thread: video players "follow their own internal clock and don't give the option to sync to an external source". Staff suggested HAP (KlakHap) or the Streaming Image Sequence package for frame-accurate work. — [Unity Discussions, March 2020](https://discussions.unity.com/t/frame-accurate-video-or-image-sequence-playback/782449) [community thread, Unity staff replies; this predates or conflicts with the current captureFramerate documentation]
- A third-party AVPro Timeline fork adds a "Frame Accurate Seek" option for recording below real-time. Accurate seeking "is very dependent on the codec". — [avpro2playables](https://github.com/ScatterCo/avpro2playables) [community]

**Unreal**
- Media Track: "works best with Img Media Source objects for images sequences, particularly EXR". Movie formats and "rendering out Media Tracks" are experimental. Sections need pre-roll. — [UE Media Track](https://dev.epicgames.com/documentation/unreal-engine/cinematic-movie-media-track-in-unreal-engine)
- Known issue: "Media Playback will not render out properly when recording cinematics from Sequencer". — [UE Media Framework Technical Reference](https://dev.epicgames.com/documentation/en-us/unreal-engine/media-framework-technical-reference-for-unreal-engine)
- The UMediaPlayer API exposes `SetBlockOnTime` and `SetBlockOnTimeRange`. — [UMediaPlayer API](https://dev.epicgames.com/documentation/en-us/unreal-engine/API/Runtime/MediaAssets/UMediaPlayer)
- Community forum explanation: most video decoders cannot seek to exact frames, so offline renders that step through time can get the wrong frame. Users recommend converting to image sequences and matching the ImgMedia frame rate to the sequence. — [UE forum: Media Players Out of Sync with Image Sequence Renders](https://forums.unrealengine.com/t/media-players-out-of-sync-with-image-sequence-renders/121445) [community]; similar reports in [MRQ / Media track not consistent](https://forums.unrealengine.com/t/movie-render-queue-sequencer-media-track-not-consistent/490714) [community]

### Inferences
- (inference) For Cleo's offline deterministic movie render:
  1. In movie-render mode, each video player must switch to a **blocking, engine-clocked** mode. Before rendering frame N, the frame for media time t(N) must be decoded and uploaded; the render waits for it. This is Unity's captureFramerate contract, and Unreal's block-on-time.
  2. HTMLVideoElement seeking is not frame-exact (Unity's Web docs say frame accuracy is unsupported). So the deterministic path needs a frame-pushed decoder (WebCodecs into a VideoFrameTexture-style texture) or image sequences.
  3. Pre-roll and look-ahead caches (Unreal's 0.2 s default Look Ahead and per-section pre-roll) matter for real-time Sequencer playback. They are not needed for offline correctness if decode blocks.
  4. Temporal sub-samples (motion blur or accumulation) must sample video at sub-frame times, or hold the frame constant across sub-samples. The forum reports of MRQ temporal-sample problems suggest choosing explicitly.
- (inference) Audio for offline renders should be mixed from the decoded audio track at media time, not captured live. The Sequencer would place video audio on the timeline. Unreal's advice to disable audio under Electra and Sequencer sync suggests audio is the weak spot of frame-locked playback.

### Gaps
- No official Epic doc found that states how MRQ waits for decoded media frames, or whether Electra is frame-exact under MRQ in 5.7–5.9.
- The Unity Recorder docs fetched do not mention video specifically. The "Recorder uses captureFramerate" link comes from the VideoPlayer clock page.

---

## 9. Audio routing: spatial audio from in-world screens, tracks, buses, ducking

### Takeaway
Native engines route video audio into the normal sound graph, so it gets spatialization, attenuation, mixer buses and submix sends:
- Unity: AudioSource mode;
- Unreal: Media Sound Component with attenuation, concurrency and submix;
- Godot: a `bus` property.

Each also offers a bypass: Unity Direct, Unreal NativeAudioOut. On the web or on some platforms the routing is lost: Unity Web ignores AudioSource settings except mute; Unreal on Android plays through the OS. Multichannel support varies.

### Cited Findings
**Unity**
- AudioSource output means "Audio samples are sent to selected audio sources, enabling Unity's audio processing to be applied". Direct means "bypassing Unity's audio processing". API Only (Experimental) sends samples to an AudioSampleProvider. — [Unity Video Player component reference](https://docs.unity.com/en-us/engine/6000.6/manual/video/player/class)
- Tracks are wired per track: `SetTargetAudioSource(trackIndex, source)`, `EnableAudioTrack`, `controlledAudioTrackCount`, `GetAudioChannelCount`, `GetAudioLanguageCode`. — [Unity VideoPlayer API](https://docs.unity.com/en-us/engine/6000.3/script-reference/unityengine/video/videoplayer)
- On the Web, "Unity ignores all AudioSource fields except mute ... 3D spatialization of video playback isn't available on the web". — [Unity Video playback in Web](https://docs.unity.com/en-us/engine/6000.3/manual/platform-specific/webgl/develop/video)

**Unreal**
- The Media Sound Component exposes Channels, Attenuation and Concurrency. — [UE Media Framework Overview](https://dev.epicgames.com/documentation/unreal-engine/media-framework-overview-for-unreal-engine)
- Python API: `channels` (MediaSoundChannels), `sound_submix`, `enable_submix_sends`. With `enable_base_submix` disabled, sound routes "ONLY to the Submix Sends and/or Bus Sends". — [MediaSoundComponent Python API](https://dev.epicgames.com/documentation/en-us/unreal-engine/python-api/class/MediaSoundComponent) (via search summary)
- A forum report says attenuation settings are cached when the sound source starts, so they must be set before the component is activated. — [UE forum](https://forums.unrealengine.com/t/sound-attenuation-not-working-with-media-player/141017) [community]
- `NativeAudioOut` sends audio through the OS mixer instead of a Sound Wave. — [UMediaPlayer API](https://dev.epicgames.com/documentation/en-us/unreal-engine/API/Runtime/MediaAssets/UMediaPlayer)
- Android audio "cannot be piped through UE5's Sound System". — [UE Media Framework Technical Reference](https://dev.epicgames.com/documentation/en-us/unreal-engine/media-framework-technical-reference-for-unreal-engine)

**Godot**
- `bus` (default "Master") and `audio_track`. Multichannel audio is downmixed to stereo. — [Godot VideoStreamPlayer](https://docs.godotengine.org/en/stable/classes/class_videostreamplayer.html); [Godot playing videos](https://docs.godotengine.org/en/stable/tutorials/animation/playing_videos.html)

**VRChat (a Unity-based platform)**
- The AVPro speaker component "implies support for 8 channel audio", but only 6-channel (5.1) plays. EAC3 7.1 works on PCVR only. — [VRChat video players](https://creators.vrchat.com/worlds/udon/video-players/)

### Inferences
- (inference) Cleo design: a video player node exposes one audio output per enabled track. Each output can connect to:
  - (a) a spatial sound node, attached to the screen entity for in-world TVs;
  - (b) a 2D bus, for UI and cutscenes;
  - (c) nothing (muted).
- (inference) Ducking (lowering music or SFX during a cutscene) should use the existing mixer: a sidechain or bus volume driven by cutscene state. No engine doc found presents video-specific ducking.
- (inference) Multichannel (5.1) video audio would need either a downmix or a multichannel bus. Godot's "downmix to stereo" is the simple default.

### Gaps
- No official docs found on ducking specifically tied to video playback in any engine.
- The `MediaSoundChannels` enum values (mono, stereo, surround) were not confirmed.

---

## 10. Performance and budgets

### Takeaway
No engine publishes a hard "max simultaneous videos" number. The documented levers are:
- stop decoding when off-screen (Unreal "Play Only when Visible");
- conservative resolutions (Godot: 1080p30 desktop, 720p30 mobile and web);
- hardware-friendly codecs (H.264);
- opt-in mip generation (off by default in Unreal and three.js);
- per-player caches;
- on 360° and tiled plates, streaming only the visible tiles and lowering pole mips.

### Cited Findings
**Visibility and mips**
- Media Plate **Play Only when Visible**: "the whole video decode and streaming stops when the Actor is outside of the frustum". **Enable RealTime Mips** generates the mip chain every frame. Mip Map Bias "reduce[s] IO bandwidth". Custom meshes stream all tiles. — [UE Media Plate](https://dev.epicgames.com/documentation/unreal-engine/the-media-plate-actor-in-unreal-engine)
- Unreal `EnableGenMips` defaults to false. — [UMediaTexture API](https://dev.epicgames.com/documentation/en-us/unreal-engine/API/Runtime/MediaAssets/UMediaTexture)
- three.js `VideoTexture` sets `generateMipmaps = false`. — [three.js VideoTexture.js](https://github.com/mrdoob/three.js/blob/dev/src/textures/VideoTexture.js)

**Resolution, codecs and decode cost**
- Godot recommends at most 1080p (30 fps) on desktop and at most 720p (at most 30 fps) on mobile and web. Decoding is on the CPU, and low-end mobile CPUs "may struggle". VideoStreamPlayer "will perform poorly on Web". — [Godot playing videos](https://docs.godotengine.org/en/stable/tutorials/animation/playing_videos.html); [Godot VideoStreamPlayer](https://docs.godotengine.org/en/stable/classes/class_videostreamplayer.html)
- Unity calls H.264 the optimal codec for most platforms; one 6.x page notes "H.264 is the best natively supported codec for hardware acceleration". — [Unity encoding compatibility](https://docs.unity.com/en-us/engine/6000.3/manual/video/sources/encoding-compatibility) (via search summary)
- Older Unity manuals give per-platform caps:
  - "not all [Android] devices support resolutions greater than 640 x 360" — [Unity 2020.2 file compatibility](https://docs.unity3d.com/ru/2020.2/Manual/VideoSources-FileCompatibility.html);
  - Windows 7 H.264 is limited to 1920x1088 (written "1980x1088" on the page) — [Unity 2021.1 file compatibility](https://docs.unity3d.com/ru/2021.1/Manual/VideoSources-FileCompatibility.html);
  - the same 2021.1 page says Android 5.0 and later accept any resolution the device supports. Treat all of these as historical.
- Unreal HAP is benchmarked at 4K60. "WMF issues cause anything above 4K 60 FPS to fail". WMF hardware decoding is "experimental", Windows/DX11 only. — [UE Media Framework Technical Reference](https://dev.epicgames.com/documentation/en-us/unreal-engine/media-framework-technical-reference-for-unreal-engine)
- Bink decodes on up to 4 threads. — [UE Bink Video](https://dev.epicgames.com/documentation/unreal-engine/bink-video-for-unreal-engine)

**Caching and lifecycle**
- IMG Media Cache Size GB is "the number of gigabytes that each active Media Player will cache" (0.5–1.0 is a usual start). — [UE Media Track](https://dev.epicgames.com/documentation/unreal-engine/cinematic-movie-media-track-in-unreal-engine)
- Unreal File Media Source Precache File loads the whole file into memory. — [UE Media Framework Overview](https://dev.epicgames.com/documentation/unreal-engine/media-framework-overview-for-unreal-engine)
- Babylon: disposing a VideoTexture leaves the `<video>` element alive, which matters "when you create and dispose many video textures". — [Babylon VideoTexture](https://doc.babylonjs.com/features/featuresDeepDive/materials/using/videoTexture)
- VRChat rate-limits new video URLs to "once every five seconds" per user, across all players. Late joiners with many players can hit it. — [VRChat video players](https://creators.vrchat.com/worlds/udon/video-players/)

### Inferences
- (inference) A Cleo performance policy could combine:
  - (1) a per-player `playWhenOffscreen` flag, false by default for in-world screens: pause decode, or keep only the audio clock running so playback resumes at the right time;
  - (2) a global cap on active decoders, with priority by screen-space size and distance;
  - (3) per-texture opt-in mips;
  - (4) a "distant screen" option: skip uploads (update at a lower rate), or swap to a poster or low-resolution rendition;
  - (5) explicit disposal that releases the decoder and media element.
- (inference) For web targets, treat 720p30 as the default ceiling for in-world screens and one 1080p stream for fullscreen. These are design defaults, not measured numbers.

### Gaps
- No engine documentation found that gives a recommended or maximum count of simultaneous video players. This is a real gap. Measurements would have to come from Cleo's own benchmarks or the platform researcher.

---

## 11. Multiplayer: keeping video in sync across clients

### Takeaway
Engines provide no built-in networked video sync. The documented pattern comes from VRChat, a Unity-based platform:
- the owner (authority) replicates **(url, mediaTime, serverTime at that mediaTime)**;
- late joiners compute `mediaTime + (serverNow − serverTimeThen)` and seek;
- the owner rebroadcasts periodically to correct drift after pause, seek or rate changes;
- control actions are owner-only.

Unreal's Multi-User and nDisplay tooling handles cluster sync (genlock, synced looping), not internet clients.

### Cited Findings
**VRChat**
- The synced variables are `url` and `timeAndOffset`, where "'x' is the current time of the video and 'y' is the Server Time observed by the owner when they were at that video time". A `syncFrequency` controls rebroadcasts. Worked example: owner at video time 0 at server time 1000; a joiner at server time 1045 "jump[s] to 00:45 in the video". `syncFrequency` can be 0 "if the owner never pauses, rewinds or fast-forwards". Suggested improvement: "Have non-owners wait to play the video until they receive info from the Owner". — [VRChat Udon Video Sync Player](https://creators.vrchat.com/worlds/examples/udon-example-scene/udon-video-sync-player)
- Legacy SyncVideoPlayer: play, pause, stop, playlist and speed RPCs are owner-only. SyncVideoStream has a "SyncMinutes" resync interval. — [VRC_SyncVideoStream](https://docs.vrchat.com/docs/vrc_syncvideostream) (via search summary)
- Community reports describe audio drift growing over time, so worlds add manual "Resync" buttons. There is a feature request to expose local audio output latency for per-client A/V offset. — [VRChat feedback: audio delay](https://feedback.vrchat.com/bug-reports/p/audio-delay-on-video-players) [community]; [feature request](https://vrchat.canny.io/feature-requests/p/expose-local-audio-output-latency-to-udon-to-enable-client-side-a-v-sync) [community]

**Unreal**
- `Concert.EnableLoopingOnPlayer` (default 1) "keeps Multi-User looping in sync with the nDisplay player". "Genlocked Fixed Rate" custom time step for nDisplay nodes. — [UE Media Plate](https://dev.epicgames.com/documentation/unreal-engine/the-media-plate-actor-in-unreal-engine)
- HAP: "no guarantee on synchronous playback in between files or machines". — [UE Media Framework Technical Reference](https://dev.epicgames.com/documentation/en-us/unreal-engine/media-framework-technical-reference-for-unreal-engine)

**Unity third-party**
- A forum post points to "Demolition Media Hap Pro Sync" for network-synced, manually driven playback. — [Unity Discussions](https://discussions.unity.com/t/frame-accurate-video-or-image-sequence-playback/782449) [community]

### Inferences
- (inference) For Cleo NetSync, the video player's network state can be a small authoritative record: `{source, playing, rate, anchorMediaTime, anchorNetTime}`. Each client derives its target media time from the shared network clock and corrects with Section 7's drift policy (seek over a threshold, otherwise nudge or ignore). This is the "external reference time" input in Unity's terms.
- (inference) Do not send per-frame time. Send events (play, pause, seek, rate) plus occasional anchors. Clients joining mid-stream should hold a poster frame until the anchor arrives (VRChat's suggested improvement).
- (inference) Per-client audio output latency is a known residual error. The Web Audio context exposes latency information that the platform researcher can confirm.

### Gaps
- No first-party engine (Unity, Unreal, Godot) documentation found on networked video sync for internet multiplayer.

---

## 12. Live sources (webcam, capture) and render-target-to-video output

### Takeaway
Live input appears as just another Media Source in Unreal (capture devices and cards) and as a webcam texture in Babylon. Output goes the other way: Unreal's Media Capture and Media Output send a render target or viewport to an external device. For Cleo, the same player abstraction should accept a live stream source. Render-target-to-video encoding is a separate output feature.

### Cited Findings
**Live input**
- Unreal capture hardware: "Media Framework supports audio/video capture hardware on Windows (WmfMedia) and Android (AndroidCamera)". Consoles are not supported. — [UE Media Framework Technical Reference](https://dev.epicgames.com/documentation/en-us/unreal-engine/media-framework-technical-reference-for-unreal-engine)
- Capture cards (AJA, Blackmagic, Rivermax) are Media Sources and can drive a Media Plate. — [UE Media Framework Overview](https://dev.epicgames.com/documentation/unreal-engine/media-framework-overview-for-unreal-engine); [UE Media Plate](https://dev.epicgames.com/documentation/unreal-engine/the-media-plate-actor-in-unreal-engine)
- Babylon `VideoTexture.CreateFromWebCam(scene, callback, {minWidth, maxWidth, minHeight, maxHeight})`. — [Babylon VideoTexture](https://doc.babylonjs.com/features/featuresDeepDive/materials/using/videoTexture)

**Output**
- Unreal `UMediaCapture` "capture the texture of the Render target or the SceneViewport and sends it to an external media device", and "should be created by a MediaOutput". — [UMediaCapture API](https://dev.epicgames.com/documentation/unreal-engine/API/Plugins/MediaIOCore/UMediaCapture)
- `RenderTargetMediaOutput` has a `render_target` and `invert_alpha`. The render target must match the requested size and pixel format. — [RenderTargetMediaOutput Python API](https://dev.epicgames.com/documentation/en-us/unreal-engine/python-api/class/RenderTargetMediaOutput) (via search summary)

### Inferences
- (inference) Cleo can model webcam and screen capture as a `live` source kind on the same player. A live source has no duration and no seeking (`canSeek = false`, `canSetRate = false`), and its frames are pushed in by the platform. The render targets and RTT pipeline (the other half of this research) gives "render target → texture" for free. "Render target → encoded video" is a separate encoder sink, closer to Unreal's Media Output than to the player.

### Gaps
- Unity `WebCamTexture` was not checked in this pass.

---

## 13. Synthesis: asset model, node model, outputs and capability flags across engines

### Takeaway
There are three architectures:
- **Unreal**: source asset, player, sinks, with convenience actors (Media Plate, Image Plate, Media Track) on top.
- **Unity**: one component with routing enums, plus a strong clock and drift model.
- **Web frameworks and Godot**: a texture or UI node wrapping a platform decoder; the clock belongs to the element.

The Unreal split, combined with the Unity clock model, best covers Cleo's needs: UI, world panels, in-scene screens, cutscenes, 360°, Sequencer and deterministic render, and NetSync.

### Cited Findings
- Unreal object graph:
  - Media Source variants: file, stream, platform, image sequence, capture, playlist.
  - The player needs a Media Texture and a Media Sound Component.
  - Sequencer auto-creates internal players per Media Track.
  - Sources: [UE Media Framework Overview](https://dev.epicgames.com/documentation/unreal-engine/media-framework-overview-for-unreal-engine); [UE Media Track](https://dev.epicgames.com/documentation/unreal-engine/cinematic-movie-media-track-in-unreal-engine)
- Unity: a single `VideoPlayer : Behaviour` with `source` (VideoClip or URL), `renderMode`, `audioOutputMode`, `timeUpdateMode` and `timeReference`. — [Unity VideoPlayer API](https://docs.unity.com/en-us/engine/6000.3/script-reference/unityengine/video/videoplayer)
- Godot: VideoStreamPlayer is a Control. Its `VideoStream` resource is the plug-in point for GDExtension decoders. — [Godot VideoStreamPlayer](https://docs.godotengine.org/en/stable/classes/class_videostreamplayer.html)
- three.js: two texture classes, element-driven and frame-pushed. — [three.js VideoTexture.js](https://github.com/mrdoob/three.js/blob/dev/src/textures/VideoTexture.js); [VideoFrameTexture.js](https://github.com/mrdoob/three.js/blob/dev/src/textures/VideoFrameTexture.js)
- Capability queries appear in both native engines: Unity `canStep`, `canSetTime`, `canSetPlaybackSpeed`, `canSetSkipOnDrop`, `canSetTimeUpdateMode`; Unreal `SupportsRate`, `GetSupportedRates`. — [Unity VideoPlayer API](https://docs.unity.com/en-us/engine/6000.3/script-reference/unityengine/video/videoplayer); [UMediaPlayer API](https://dev.epicgames.com/documentation/en-us/unreal-engine/API/Runtime/MediaAssets/UMediaPlayer)

### Inferences
- (inference) A candidate Cleo model, for the report writer to weigh. These are design proposals, not findings.
  - **Asset**: `VideoSource` (data). Kinds:
    - `file`: a project asset, possibly transcoded at publish time, as with Cleo's KTX2 texture publishing;
    - `url` and `stream` (HLS/DASH through the platform);
    - `imageSequence`: frame-exact, for Sequencer and offline;
    - `live`: camera or screen;
    - `playlist`.
    - Optional per-platform overrides (Unreal Platform Media Source) and alpha metadata (alpha video needs codec-specific handling, as in Unity).
  - **Runtime**: a `VideoPlayer` component or node holding playback state:
    - playing, rate, loop, start offset;
    - clock mode: game, unscaled, audio, Sequencer, or network anchor;
    - drift and drop policy;
    - capability flags;
    - events: prepared, started, frameReady (opt-in), frameDropped, seekCompleted, loopPointReached, ended, error.
  - **Outputs**:
    - (a) a `VideoTexture` resource that materials, world-UI panels and screen UI can reference;
    - (b) one audio output per track, connected to a spatial sound node or a bus.
  - **Convenience nodes**:
    - `VideoScreen` (Media Plate analog): mesh, material slot, letterbox or fit mode, play-only-when-visible, mips toggle, emissive or unlit default;
    - `VideoSky` or dome (360° and 180°, stereo layout);
    - `Cutscene` (fullscreen composite or screen-UI, with skip and block policies and subtitle cues);
    - a Sequencer `Video` track that drives a player's time and offers pre-roll.
  - **Backends**: element-driven for cheap real-time playback, and frame-pushed (WebCodecs) for deterministic and frame-exact playback. Each declares its capabilities, and movie render requires a backend with `canBlockOnTime`.
- (inference) On Cleo's DOM UI: a screen-UI video can be a native `<video>` element in the DOM, which is cheapest. That bypasses the 3D frame and the offline movie render, though. A "render through the engine" option (a texture-backed UI image) is needed wherever determinism or post-processing matters.

### Gaps
- No single engine combines all of these. The combined model above is untested inference.
