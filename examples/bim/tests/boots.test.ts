// The project opens and plays (tools/exampleKit/specs/boots.ts, through cleo/testing's openProject): every model's
// scene, each played headless for a few seconds with no error.
import { bootSpecs } from '@tools/exampleKit/specs/boots'

bootSpecs({ scenes: ['Office', 'Institute', 'Dental Clinic', 'Digital Hub', 'Bridge'] })
