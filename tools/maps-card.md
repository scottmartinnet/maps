---
license: odbl
tags:
- geospatial
- openstreetmap
- routing
---
# Offline maps of the United States

Map files for [Maps](https://maps.scottmartin.net), a free, open source navigation app that works offline in the browser
([source code](https://github.com/scottmartinnet/maps)). The app installs them from its settings.

There are two files for each region: one with the roads and places of its states, for directions and search, and one with the
background map. They are built by a [public workflow](https://github.com/scottmartinnet/maps/blob/main/.github/workflows/maps.yml)
and replaced with each new build. `public/maps.json` in the source code lists the current ones, and `src/pack.ts` describes the format.

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, under the Open Database License. More places from the
[Overture Maps Foundation](https://docs.overturemaps.org/attribution/). Background tiles by [Protomaps](https://protomaps.com).
