# maps

**[maps.scottmartin.net](https://maps.scottmartin.net)**

Maps, place search and spoken turn-by-turn directions for the United States, all worked out in your browser.
Once a map is installed, it works without a connection.

- **Fully offline**: once a map is installed, the map, search, routing, rerouting and spoken guidance all run on the device, with no
  connection and no server behind them. Only the aerial pictures and road alerts need a connection.
- **Storage**: eight regional map files, kept in the browser's private file system. The whole country is 19 GB, and one region is
  enough to start. Updates reuse the parts that haven't changed.
- **Rendering**: MapLibre GL with Protomaps background tiles, read from the installed files. Lanes, turn arrows, crosswalks and bike
  lanes are generated on the device as vector tiles, from OpenStreetMap tags and the road network. Gaps in the data are filled from the
  pieces of road on either side.
- **Routing**: A\* over roads with turn costs, plus a precomputed overlay of one-degree blocks for long trips. Written in TypeScript, runs
  in a web worker. Handles several stops, alternatives, avoiding tolls or highways, and turn bans and closures that depend on the time.
- **Travel times**: a model of traffic lights, stop signs, turns and real driving speeds. Unmapped stop signs are estimated from the
  classes of the roads that meet and the crosswalks there.
- **Directions**: steps with lanes, exits and road names, and follow-up phrases such as "Then turn left". Position matching, rerouting
  and announcements are separate from the screen, so recorded drives can be replayed in tests.
- **Voice**: the one the device is set to.
- **Search**: places, addresses, streets, corners and categories, from an index inside the map files that is read nearest first. Works
  in the current area, along a route, or near a place. Forgives misspellings and apartment numbers.
- **Links**: the address tells which place, search or route is open, in a form that can be read and typed (see `src/link.ts`). It comes
  after the `#`, so the server never sees it. A trip from where you are only says `here`.
- **Road alerts**: crashes, hazards, stalled vehicles and closed roads that the authorities publish, on the map and called out on the
  way. From the transportation departments of Arizona, Colorado, Delaware, Georgia, Illinois, Indiana, Iowa, Kansas, Kentucky,
  Massachusetts, Minnesota, Nebraska, North Carolina, Ohio, Oregon, Tennessee and Washington, parts of California, and the cities of
  Austin, Charlotte, Fort Worth, Las Vegas, San Francisco and Seattle. How much each of them reports differs. Each is an entry in
  `src/alert-sources.ts`. Road work is left out, and a closed road is called out only if it is known that the route follows it.
- **Aerial pictures**: over 300 government sources, described in one JSON file. The sharpest and newest are picked for each area and
  reprojected on the device.
- **Privacy**: no account. Searches and routes stay on the device, unless you turn on usage recording or report a problem.

## Install a map

The country comes in eight regions. Open **Settings → Maps** and press **Install** on the one you need. Keep the app open until it is
done. If the connection is lost or you stop it, **Continue** goes on from there.

The files come from a [dataset on Hugging Face](https://huggingface.co/datasets/scottmartinnet1/maps), which sees your IP address and
which maps you install.

## Privacy

There is no account. Searches and routes are worked out on your device, and your places stay in your browser. Clearing the
site's data deletes them and the maps, so keep a copy with **Settings → Data → Save a backup**.

The aerial view asks the servers of the USGS, the USDA, and the states, counties and cities in view for the pictures of the area on
the screen, so they can tell which area that is.

Where a state or city publishes road alerts, the app asks its server for all of them while the map or a drive is in that area. That tells it
your IP address, but not where you are. **Settings → Display → Road alerts** turns this off.

Two things send data, and only if you use them. **Record usage data** is off until you turn it on, and sends the trips you
drive, including positions. **Report a problem** sends what you write, what is on the screen and what happened in the ten
minutes before. Both are deleted after 90 days.

A plugin can add live traffic and more road alerts, and is asked about the area of the map or the trip. It can see everything in the app, so only add one you trust.

## Run it

    npm install
    npm run dev

`npm test` runs the tests. Pushing to `main` runs them and deploys to GitHub Pages. To record usage data or take reports,
a copy of this app needs [a store of its own](tools/usage-store): change or empty the address in `.env`.

`npm run pack` builds the maps of all regions from the sources below, starting from nothing. Downloads are kept in `data`,
and so are finished states, so running it again only does what is left. States are built as many at once as there are cores
and memory for: the largest takes about 8 GB. `npm run pack south-central` builds one region; they are listed in
`tools/regions.ts`. `npm run publish-maps` uploads the maps that
are built to Hugging Face, and writes the list of them that the site offers to `public/maps.json`. GitHub builds and publishes all
of them by itself every three months (`.github/workflows/maps.yml`).

`public/world.pmtiles` is the coarse map of the world that shows where no map is installed. `node tools/build-world.ts`
makes it anew.

### Android app

`android` is a small app around the site, for what a page cannot do: directions that go on with the screen off or behind other apps,
the next turn in a notification and on the lock screen, and a small map over other apps. The page is the same, and is kept on the
device after it has been opened once. Maps have to be installed in the app too, as it does not see those of the browser.

To install or update it, open [maps.apk](https://github.com/scottmartinnet/maps/releases/download/android/maps.apk) on the phone. It is
built by `.github/workflows/android.yml` whenever `android` changes on the main branch.

It needs JDK 21 and the Android SDK. To try it with the page of `npm run dev`, on a phone or an emulator:

    adb reverse tcp:5180 tcp:5180
    cd android && ./gradlew installDebug

`./gradlew assembleRelease` makes the app for the real site. It is signed with the key named in `android/signing.properties` (`file`,
`password` and `alias`), which is not in the repository. Links to the site open the app if the key's fingerprint is in
`public/.well-known/assetlinks.json`. `src/shell.ts` is the page's side of the app.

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
- Background tiles: [Protomaps](https://protomaps.com), whose style ours began as (BSD 3-Clause), drawn by [MapLibre](https://maplibre.org)
- Aerial pictures: the governments listed in [aerial-sources.json](src/aerial-sources.json), each with its license or what it says
  about use, placed with [Proj4js](https://github.com/proj4js/proj4js) (MIT)
- Opening hours: [opening_hours.js](https://github.com/opening-hours/opening_hours.js) (LGPL-3.0)
- Button icons: [Lucide](https://lucide.dev) (ISC)
- Icons of places: [Maki](https://github.com/mapbox/maki) and [Temaki](https://github.com/rapideditor/temaki) (CC0)
- Font: Figtree (SIL Open Font License)

## License

The code is under the [MIT License](LICENSE). The map files have the terms of their sources, linked above.
