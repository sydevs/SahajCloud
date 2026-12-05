import { ID } from './ids'
import { MANAGER_IDS } from './managers'
import { fixture } from './types'

export const REGION_IDS = {
  region: 1_002_004,
  citySecond: 1_002_005,
  venueSecond: 1_002_006,
  cityEmpty: 1_002_007,
  unmanagedCountry: 1_002_010,
  unmanagedRegion: 1_002_011,
  unmanagedCity: 1_002_012,
  unmanagedVenue: 1_002_013,
  venueDiacritic: 1_002_014,
} as const

const manual = (seed: string) => `manual-fixture-${seed}`

export default fixture('regions', [
  {
    id: ID.regions.country,
    data: {
      level: 'country',
      mapboxId: manual('vasanta'),
      name: 'Fixture Vasanta',
      slug: 'fixture-vasanta',
      generateSlug: false,
      latitude: 51.5,
      longitude: -0.12,
      radius: 400000,
      // An invented outline: a mainland and one island, for the atlas to outline and frame.
      systemMeta: {
        shape: {
          type: 'MultiPolygon',
          coordinates: [
            [
              [
                [-1.5, 50.8],
                [1.2, 50.8],
                [1.2, 52.5],
                [-1.5, 52.5],
                [-1.5, 50.8],
              ],
            ],
            [
              [
                [1.34, 51.17],
                [1.69, 51.17],
                [1.69, 51.42],
                [1.34, 51.42],
                [1.34, 51.17],
              ],
            ],
          ],
        },
      },
    },
  },
  {
    id: REGION_IDS.region,
    data: {
      level: 'region',
      parent: ID.regions.country,
      managers: [MANAGER_IDS.regionManagerNorth],
      mapboxId: manual('northmarch'),
      name: 'Fixture Northmarch',
      slug: 'fixture-northmarch',
      // ISO 3166-1 leaves the X* codes to its users, so no real state holds one.
      isoCode: 'XV-NM',
      generateSlug: false,
      latitude: 51.8,
      longitude: -0.2,
      radius: 120000,
      systemMeta: {
        shape: {
          type: 'Polygon',
          coordinates: [
            [
              [-0.72, 51.36],
              [0.38, 51.36],
              [0.38, 52.28],
              [-0.72, 52.28],
              [-0.72, 51.36],
            ],
          ],
        },
      },
    },
  },
  {
    id: ID.regions.city,
    data: {
      level: 'city',
      parent: REGION_IDS.region,
      managers: [ID.managers.regionManager],
      mapboxId: manual('harbourton'),
      name: 'Fixture Harbourton',
      slug: 'fixture-harbourton',
      generateSlug: false,
      subtitle: 'Fixture Vasanta',
      latitude: 51.507,
      longitude: -0.128,
      radius: 20000,
    },
  },
  {
    id: ID.regions.venue,
    data: {
      level: 'venue',
      parent: ID.regions.city,
      mapboxId: manual('lantern-hall'),
      name: 'Fixture Lantern Hall',
      slug: 'fixture-lantern-hall',
      generateSlug: false,
      subtitle: '14 Blossom Lane',
      latitude: 51.5105,
      longitude: -0.1301,
      radius: 200,
    },
  },
  {
    id: REGION_IDS.citySecond,
    data: {
      level: 'city',
      parent: ID.regions.country,
      mapboxId: manual('saltmere'),
      name: 'Fixture Saltmere',
      slug: 'fixture-saltmere',
      generateSlug: false,
      latitude: 51.2,
      longitude: 0.3,
      radius: 15000,
    },
  },
  {
    id: REGION_IDS.venueSecond,
    data: {
      level: 'venue',
      parent: REGION_IDS.citySecond,
      mapboxId: manual('tidewater-library'),
      name: 'Fixture Tidewater Library',
      slug: 'fixture-tidewater-library',
      generateSlug: false,
      subtitle: '3 Quay Street',
      latitude: 51.201,
      longitude: 0.301,
      radius: 150,
    },
  },
  // The one fixture slug carrying a native letter, so the atlas route checks can
  // be run against a preview. `ä` has a decomposed spelling as well, and both
  // have to resolve to this row (#1274).
  {
    id: REGION_IDS.venueDiacritic,
    data: {
      level: 'venue',
      parent: REGION_IDS.citySecond,
      mapboxId: manual('universitat-hall'),
      name: 'Fixture Universit\u00e4t Hall',
      slug: 'fixture-universit\u00e4t-hall',
      generateSlug: false,
      subtitle: '7 Lindenweg',
      latitude: 51.205,
      longitude: 0.305,
      radius: 150,
    },
  },
  // Nothing is published anywhere beneath it: what the Atlas tab's empty-region
  // notice is shown for.
  {
    id: REGION_IDS.cityEmpty,
    data: {
      level: 'city',
      parent: ID.regions.country,
      mapboxId: manual('wellspring'),
      name: 'Fixture Wellspring',
      slug: 'fixture-wellspring',
      generateSlug: false,
      latitude: 51.9,
      longitude: -0.45,
      radius: 14000,
    },
  },
  // A whole tree with no manager anywhere up its chain.
  {
    id: REGION_IDS.unmanagedCountry,
    data: {
      level: 'country',
      mapboxId: manual('tamarind'),
      name: 'Fixture Tamarind',
      slug: 'fixture-tamarind',
      generateSlug: false,
      latitude: 48.5,
      longitude: 2.3,
      radius: 350000,
      systemMeta: {
        shape: {
          type: 'Polygon',
          coordinates: [
            [
              [0.42, 47.36],
              [4.27, 47.36],
              [4.27, 49.96],
              [0.42, 49.96],
              [0.42, 47.36],
            ],
          ],
        },
      },
    },
  },
  {
    id: REGION_IDS.unmanagedRegion,
    data: {
      level: 'region',
      parent: REGION_IDS.unmanagedCountry,
      mapboxId: manual('tamarind-coast'),
      name: 'Fixture Tamarind Coast',
      slug: 'fixture-tamarind-coast',
      isoCode: 'XT-TC',
      generateSlug: false,
      latitude: 48.7,
      longitude: 2.1,
      radius: 90000,
      systemMeta: {
        shape: {
          type: 'Polygon',
          coordinates: [
            [
              [1.56, 48.2],
              [2.76, 48.2],
              [2.76, 49.13],
              [1.56, 49.13],
              [1.56, 48.2],
            ],
          ],
        },
      },
    },
  },
  {
    id: REGION_IDS.unmanagedCity,
    data: {
      level: 'city',
      parent: REGION_IDS.unmanagedRegion,
      mapboxId: manual('orchard-bay'),
      name: 'Fixture Orchard Bay',
      slug: 'fixture-orchard-bay',
      generateSlug: false,
      latitude: 48.75,
      longitude: 2.15,
      radius: 12000,
    },
  },
  {
    id: REGION_IDS.unmanagedVenue,
    data: {
      level: 'venue',
      parent: REGION_IDS.unmanagedCity,
      mapboxId: manual('copper-kettle-hall'),
      name: 'Fixture Copper Kettle Hall',
      slug: 'fixture-copper-kettle-hall',
      generateSlug: false,
      subtitle: '9 Orchard Row',
      latitude: 48.751,
      longitude: 2.151,
      radius: 120,
    },
  },
])
