import { Data } from 'cleo'

/** A dataset read from an address while the application runs. */
export interface Dataset {
  /** Its key in the Datasets source: what a scene's Data Binding follows ('cloud', 'splats'). */
  key: string
  name: string
  /** The file's address: a raw scan or capture, built in the browser once it is down. */
  url: string
  /** Its size, for the button. */
  megabytes: number
  /** Who made it, and its licence. */
  credit: string
}

/** The data source the scenes' bindings read their addresses from (Options > Project > Data). */
export const DATASETS_SOURCE = 'Datasets'

/** The lidar scans the Point Cloud scene offers. */
export const CLOUDS: readonly Dataset[] = [
  {
    key: 'cloud', name: 'Autzen Stadium', megabytes: 81, credit: 'Autzen Stadium lidar, PDAL sample data, CC BY 4.0',
    url: 'https://s3.amazonaws.com/hobu-lidar/autzen-classified.copc.laz',
  },
  {
    key: 'cloud', name: 'Autzen, ground removed', megabytes: 31, credit: 'Autzen Stadium lidar, PDAL sample data, CC BY 4.0',
    url: 'https://s3.amazonaws.com/hobu-lidar/autzen-classified-no-ground.copc.laz',
  },
]

/** The Gaussian splat captures the Gaussian Splats scene offers. */
export const CAPTURES: readonly Dataset[] = [
  {
    key: 'splats', name: 'Raccoon family', megabytes: 24, credit: 'Niantic spz samples, MIT',
    url: 'https://raw.githubusercontent.com/nianticlabs/spz/bf305418722bb0663a3074f3828699df44b8c1d2/samples/racoonfamily.spz',
  },
  {
    key: 'splats', name: 'Horned lizard', megabytes: 18, credit: 'Niantic spz samples, MIT',
    url: 'https://raw.githubusercontent.com/nianticlabs/spz/bf305418722bb0663a3074f3828699df44b8c1d2/samples/hornedlizard.spz',
  },
]

/**
 * Show `dataset` in the scene: its record goes to the Datasets source, as a feed's message would, and the Data
 * Binding following its key has its parent load the address.
 */
export function showDataset(dataset: Dataset): void {
  Data.push(DATASETS_SOURCE, { id: dataset.key, url: dataset.url, name: dataset.name })
}
