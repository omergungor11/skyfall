# Where the ground comes from

These files are processed copies of open data. They keep the terms of their sources; the MIT license of this repository covers the code only.

| Files | Source | Terms |
|---|---|---|
| `base.bin`, `strip.bin` | swissALTI3D elevation model, ©swisstopo | [free geodata](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices), source must be named |
| `src/world/river.ts` (stream courses) | derived from `base.bin` and `base.jpg`, ©swisstopo | same |
| `base.jpg`, `strip.jpg`, `far.jpg` | SWISSIMAGE aerial photographs, ©swisstopo | same |
| `far.bin` | produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved | [licence](https://dataspace.copernicus.eu/sites/default/files/media/files/2025-06/copernicus_contributing_mission_data_access_v2_cop_dem_licenses.pdf) |
| `scan0.jpg` to `scan4.jpg` | `marble_cliff_03`, `rock_face_03`, `gray_rocks`, `aerial_grass_rock`, `snow_02` from [Poly Haven](https://polyhaven.com) | CC0 |

What was changed: heights resampled and packed, sunlight and shadow divided out of the photographs, scans reduced to surface slope and brightness. `scripts/world` holds the code that did it.
