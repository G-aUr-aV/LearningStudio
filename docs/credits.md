# Assets, sources and third-party notices

Application code is independently written and MIT licensed. The Visual Learning skill was read as product reference only; none of its templates or implementation is bundled.

## Visual assets

- `public/media/moon.jpg`: NASA Scientific Visualization Studio [CGI Moon Kit](https://svs.gsfc.nasa.gov/4720/), LRO/LROC lunar color map. Credit: NASA's Scientific Visualization Studio, Ernie Wright, Lunar Reconnaissance Orbiter / Lunar Reconnaissance Orbiter Camera. [Original texture](https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720/lroc_color_2k.jpg).
- `public/media/earth.jpg`: NASA Blue Marble land/ocean/ice map. [Original texture](https://eoimages.gsfc.nasa.gov/images/imagerecords/57000/57730/land_ocean_ice_2048.jpg). Credit: NASA Earth Observatory. NASA's [media usage guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) apply; no NASA endorsement is implied.
- `public/media/space.webp`: AI-created decorative starfield and cropped Sun artwork, generated for this project and compressed with Sharp. It is not observational data or part of the illumination calculation. Runtime copies are included in lunar guide exports.
- `public/media/sun-cutout.webp`: transparent Sun-only edit of the original decorative scene, generated with Image Gen for Daylight/Parchment. It is a bundled application appearance asset; the guide's three content assets still travel with guide exports. 
- `public/icon.png`: rasterized from the licensed Phosphor BookOpen icon; no custom logo drawing.

The astronomy guide cites [NASA Moon phases](https://science.nasa.gov/moon/moon-phases/) and [NASA eclipses](https://science.nasa.gov/eclipses/). The systems guide cites AWS's published reliability guidance and Builders' Library. These are manually authored, labelled sample guides; citations are visible in the app.

## Fonts and icons

Inter is bundled locally through `@fontsource/inter`, under the SIL Open Font License. Phosphor icons are supplied by `@phosphor-icons/react`, under the MIT License. Their original license texts are distributed in `public/notices/` alongside other runtime dependency notices. No external font server is contacted.

## Packages

Pinned versions and package integrity are in `package-lock.json`. Third-party packages retain their own copyright and licenses. `public/notices/THIRD_PARTY_NOTICES.txt` contains the bundled runtime dependency license texts; `npm run build:helper` creates a separate `dist/THIRD_PARTY_NOTICES.txt` for the standalone connection helper. Preserve those notices when redistributing.

Poppler, Tesseract and Python are installed as operating-system tools and are not vendored into this repository. Their distribution packages retain their own notices.
