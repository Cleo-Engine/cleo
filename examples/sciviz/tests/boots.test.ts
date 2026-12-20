// The project opens and plays (tools/exampleKit/specs/boots.ts, through cleo/testing's openProject): the start screen,
// and the heart scene, whose data is in the project. The two scenes that load theirs from an address are played offline
// in remoteScenes.test.ts.
import { bootSpecs } from '@tools/exampleKit/specs/boots'

bootSpecs({ scenes: ['Heart'] })
