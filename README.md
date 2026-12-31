# maps

**[maps.scottmartin.net](https://maps.scottmartin.net)**

Maps, place search and spoken turn-by-turn directions for the United States, all worked out in your browser.
Once a map is installed, it works without a connection.

- **Directions**: several stops, other routes to choose from, avoiding tolls or highways, and an easy-driving option with few hard turns.
- **Guidance**: spoken directions, lanes, speed limits, and a new route when you leave the old one.
- **Voices**: that of your device, or one of 28 natural ones that your device makes itself, also offline.
- **Search**: places, addresses, street corners and kinds of places, in this area or along your route.
- **Close up**: roads as wide as they are, with their lanes, turn arrows, crosswalks, bike lanes and traffic lights, as far as OpenStreetMap has them. Further out, only what matters there stands out.
- **Aerial view**: pictures from the air under the names, routes and traffic, straight from the servers of the governments that
  have them. The sharpest and newest ones for the area are shown, and you can leave some out. Needs a connection.
- **Your places**: saved places with notes and lists, and backups.

## Install a map

The country comes in eight regions, from about 1 to 3.7 GB each. Everything together is 19 GB.

1. Open **Settings → Maps** and download a region. On a computer, **Everything** downloads them all; allow the browser to
   download multiple files if it asks.
2. When the downloads are finished, choose **Add from files** and select them all.
3. The maps are now copied into the browser, so the downloaded files can be deleted.

The files are also on the [releases page](https://github.com/scottmartinnet/maps/releases/tag/maps). To get them all with
[GitHub's command line tool](https://cli.github.com):

    gh release download maps --repo scottmartinnet/maps

## Privacy

There is no account. Searches and routes are worked out on your device, and your places stay in your browser. Clearing the
site's data deletes them and the maps, so keep a copy with **Settings → Data → Save a backup**.

The natural voices are downloaded once from [Hugging Face](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX), when you
choose one. What they say is made on your device.

The aerial view asks the servers of the USGS, the USDA, and the states, counties and cities in view for the pictures of the area on
the screen, so they can tell which area that is.

Two things send data, and only if you use them. **Record usage data** is off until you turn it on, and sends the trips you
drive, including positions. **Report a problem** sends what you write, what is on the screen and what happened in the ten
minutes before. Both are deleted after 90 days.

A plugin that you add can see everything in the app, so only add one you trust.

## Run it

    npm install
    npm run dev

`npm test` runs the tests. Pushing to `main` runs them and deploys to GitHub Pages. To record usage data or take reports,
a copy of this app needs [a store of its own](tools/usage-store): change or empty the address in `.env`.

`npm run pack` builds the maps of all regions from the sources below, starting from nothing. Downloads are kept in `data`,
and so are finished states, so running it again only does what is left. States are built as many at once as there are cores
and memory for: the largest takes about 8 GB. `npm run pack south-central` builds one region; they are listed in
`tools/regions.ts`. `npm run publish-maps` uploads the maps that
are built to a GitHub release, and writes the list of them that the site offers to `public/maps.json`. GitHub builds and publishes all
of them by itself every three months (`.github/workflows/maps.yml`).

`public/world.pmtiles` is the coarse map of the world that shows where no map is installed. `node tools/build-world.ts`
makes it anew.

### Aerial pictures

Sources are entries in `src/aerial-sources.json`: whose pictures they are, where, when they were taken, how sharp they are, the
address, and the license. The app needs no other change for a new one. For an ArcGIS service, this finds out most of it:

    node tools/aerial.ts add <address of the service> <census codes of its counties or states> [name]

Look over what it adds, above all the date, the size of a pixel and the license. If the pictures end before the counties do,
`node tools/aerial.ts trace <id>` finds out where. `node tools/aerial.ts check` asks every source for pictures, and names those that
are missing, slow or closed to other sites. `node tools/aerial.ts score` tells how many people live where it is how sharp.

## Credits

- Roads, places and background map: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, under the
  [Open Database License](https://opendatacommons.org/licenses/odbl/)
- More places: [Overture Maps Foundation](https://overturemaps.org), see its [sources and licences](https://docs.overturemaps.org/attribution/)
- Background tiles and style: [Protomaps](https://protomaps.com), drawn by [MapLibre](https://maplibre.org)
- Aerial pictures: the governments listed in [aerial-sources.json](src/aerial-sources.json), each with its license or what it says
  about use, placed with [Proj4js](https://github.com/proj4js/proj4js) (MIT)
- Opening hours: [opening_hours.js](https://github.com/opening-hours/opening_hours.js) (LGPL-3.0)
- Voices: [Kokoro](https://github.com/hexgrad/kokoro), run by [Transformers.js](https://github.com/huggingface/transformers.js), with
  pronunciation by [misaki-js](https://github.com/CrealikaCom/misaki-js) (all Apache-2.0). Their [notices](public/voice-notices.txt)
- Fonts: Noto Sans and Figtree (SIL Open Font License)

## License

The code is under the [MIT License](LICENSE). The map files have the terms of their sources, linked above.
