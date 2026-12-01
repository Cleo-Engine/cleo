// Studio's loading screen: app-kit's, branded 'Studio' with the build version and the blue glass logo.
import SharedLoadingScreen from '@cleo/app-kit/feedback/LoadingScreen'
import type { LoadState } from '@cleo/app-kit/feedback/loadingStore'
// A value import is safe here: version.ts compiles to two string constants and pulls in nothing.
import { VERSION_LABEL } from '../version'

// public/brand/logo.png and its pixelated copy (tools/brandIcons.mjs), the same files the pre-bundle
// splash in index.html shows.
const LOGO = `${import.meta.env.BASE_URL}brand/logo.png`
const LOGO_PIXELS = `${import.meta.env.BASE_URL}brand/logo-pixel.png`

export default function LoadingScreen({ variant = 'fullscreen' }: { variant?: LoadState['variant'] }) {
  return <SharedLoadingScreen variant={variant} subtitle='Studio' versionLabel={VERSION_LABEL} logo={LOGO} logoPixels={LOGO_PIXELS} />
}
