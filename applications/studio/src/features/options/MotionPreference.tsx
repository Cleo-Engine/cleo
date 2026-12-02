import { useEffect } from 'react'
import { setMotionEnabled } from '@cleo/app-kit/ui/motion'
import { useEditorPrefs } from './editorPrefs'

/**
 * Applies Options ▸ Studio ▸ Interface ▸ Animations to the shared chrome motion (app-kit ui/motion.ts): the dock's
 * glides, the tab strips and the graph lines' fades. Renders nothing; mounted once at the editor's root.
 */
export default function MotionPreference() {
  const { animateInterface } = useEditorPrefs()
  useEffect(() => { setMotionEnabled(animateInterface) }, [animateInterface])
  return null
}
