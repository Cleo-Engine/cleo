// A data.bin built straight from a project on disk (an example folder in examples/, or a bundle in Studio's
// format): for running an application on the host during development, and for tests, without opening Studio to
// publish it. The application data is what Play in window packs
// (applications/studio/src/features/publish/projectAppData.ts).

import path from 'node:path';
import { readExample } from '../../../tools/exampleKit/readExample.mjs';
import { packDataBin } from '../../studio/src/features/publish/pack';
import { projectAppData, type ProjectAppOptions } from '../../studio/src/features/publish/projectAppData';

export type ExampleAppOptions = ProjectAppOptions;

/** Pack the project at `dir` into data.bin bytes. */
export async function packExampleApp(dir: string, options: ExampleAppOptions = {}): Promise<Uint8Array> {
    return new Uint8Array(packDataBin(await exampleAppData(dir, options)).buffer);
}

/** The application data of the project at `dir`, as Studio's Play in window builds it, before packing. */
export async function exampleAppData(dir: string, options: ExampleAppOptions = {}): Promise<Record<string, any>> {
    const { bundle } = await readExample(path.resolve(dir));
    return projectAppData(bundle, options);
}
