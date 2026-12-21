// The folder each kind of file dialog was last answered with, remembered across sessions (userData/dialog-folders.json)
// and handed back as the next dialog's `defaultPath`.
//
// Why: since Electron 43 a dialog given no `defaultPath` opens in Downloads every time, and Windows no longer starts
// it where the last one ended. Publishing an application twice, or rendering a second movie, then meant walking back to
// the same folder by hand. Kept per purpose (`publish`, `movie-file`, `movie-frames`, `screenshot-file`) so each opens
// where it last went. A folder that no longer exists is not offered.

const fs = require('fs');
const path = require('path');

/** The remembered folders, read once from `file` and written back on each change. Never throws. */
function createDialogFolders(file) {
  let all = null;
  const read = () => {
    if (all) return all;
    try {
      const v = JSON.parse(fs.readFileSync(file, 'utf8'));
      all = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch {
      all = {};
    }
    return all;
  };
  return {
    /** The folder `purpose`'s dialog last ended in, while it still exists. */
    get(purpose) {
      const dir = read()[purpose];
      try { return typeof dir === 'string' && dir && fs.statSync(dir).isDirectory() ? dir : undefined; } catch { return undefined; }
    },
    /** Remember `dir` for `purpose`'s next dialog. */
    set(purpose, dir) {
      if (typeof dir !== 'string' || !dir) return;
      const next = read();
      next[purpose] = dir;
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(next));
      } catch { /* a folder that cannot be remembered is only a dialog that starts elsewhere */ }
    },
  };
}

module.exports = { createDialogFolders };
