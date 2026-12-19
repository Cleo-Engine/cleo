// Where a web build's media worker lives (features/publish/mediaWorker.ts writes it; player/videoSources.ts registers
// it), and the path its URLs for a part of game.bin take: `cleo-media/<offset>-<length>/<name>`.

/** The worker's file, beside index.html. */
export const MEDIA_WORKER_FILE = 'cleo-media.js'

/** The first segment of a URL the worker answers. */
export const MEDIA_PATH = 'cleo-media'
