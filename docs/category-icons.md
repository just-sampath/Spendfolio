# Category icons

Spendfolio ships 157 curated category icons from the [official Lucide Static 0.468.0 release](https://www.npmjs.com/package/lucide-static/v/0.468.0). The picker groups them by purpose, searches everyday terms (including UPI, chai, EMI and auto rickshaw), and mounts the gallery only while a category's picker is open.

The app bundles the selected vector geometry directly; it does not request icon URLs, connect to an icon provider or send searches anywhere. Existing category icon IDs retain their meaning. An older or unknown ID is left intact in the book and drawn with the General glyph until the user explicitly picks a replacement.

## Source and notices

Artwork uses Lucide's ISC license and the Feather-derived icons use MIT. Both original notices are distributed at [public/licenses/lucide-category-icons.txt](../public/licenses/lucide-category-icons.txt). See the [official Lucide license](https://lucide.dev/license) and the [pinned Feather license](https://github.com/feathericons/feather/blob/v4.29.2/LICENSE).

To regenerate the curated geometry, download the pinned [Lucide archive](https://registry.npmjs.org/lucide-static/-/lucide-static-0.468.0.tgz) and [Feather notice](https://raw.githubusercontent.com/feathericons/feather/v4.29.2/LICENSE), then run:

    python3 scripts/vendor-category-icons.py lucide-static-0.468.0.tgz feather-4.29.2-LICENSE

The importer checks the exact source hashes and only accepts primitive SVG geometry. The app's production build and tests use checked-in data and do not download icons.
