import { toast } from '@cleo/app-kit/feedback/toastStore'
import { getScan } from '../../utils/scanStore'
import { formatBytes } from '../../utils/scanAssets'

// Assets ▸ a scan ▸ Export scan file (docs/studio/splats.md › Splats from a URL): the scan's stored file, as it is
// (it is already the Cleo container a URL node streams), saved for upload to a server.

/** The file name a scan exports as: its name, with the extension of its kind. */
export function scanFileName(name: string, kind: 'pointCloud' | 'splats'): string {
  const base = name.replace(/\.(splats|pointcloud)$/i, '').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'scan'
  return `${base}.${kind === 'splats' ? 'cgspl' : 'cgpts'}`
}

export async function exportScanFile(id: string, kind: 'pointCloud' | 'splats', name: string): Promise<void> {
  const row = await getScan(id)
  if (!row) { toast.error(`Could not export ${name}: its file is not in this project's storage.`); return }
  const url = URL.createObjectURL(row.blob)
  const a = document.createElement('a')
  a.href = url
  a.download = scanFileName(name, kind)
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
  toast.success(`Exported ${name} (${formatBytes(row.blob.size)}). Upload it to a server and set a node's Source to its URL.`)
}
