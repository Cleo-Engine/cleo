// Where a web build's media worker lives (features/publish/mediaWorker.ts writes it; player/videoSources.ts registers
// it), and the path its URLs for a video take: `cleo-media/<length>/<name>?parts=<url>@<offset>-<length>,…`, the
// stretches of data.bin or of its pack files the video lies in (the desktop protocol answers the same).

/** The worker's file, beside index.html. */
export const MEDIA_WORKER_FILE = 'cleo-media.js'

/** The first segment of a URL the worker answers. */
export const MEDIA_PATH = 'cleo-media'
