# Data sources and patch review

[Roadmap](../ROADMAP.md) · [Testing](testing.md) · [Changelog](../CHANGELOG.md)

## Local inputs

| Input | Source and revision | Use |
| --- | --- | --- |
| [Map labels](../dist/map-labels.js) | OSMS Data Explorer by @ohmi, [map data](https://osmsdataexplorer.com/data/api/v1/maps.json), 2026-12-09, client build `02576acaad3c1500e01ac72bb0418b0f2f822b36` | Trim and deduplicate street/name pairs for local OCR matching. This update retained 359 pairs and added 18. |
| [Level requirements](../dist/classic-world-exp.js) | [msxp](https://msxp.pages.dev/exp-table), 2026-11-27 revision for the 2026-11-17 client | The 99 rows give EXP to advance from each level through level 100. The December 12 review found no differences. |
| [Jobs and specializations](../dist/jobs.js) | Local definitions checked against [OSMS skills](https://osmsdataexplorer.com/data/api/v1/skills.json) on 2026-12-12 | Four job branches and ten second-job specializations. |
| Local OCR | [Tesseract.js](https://github.com/naptha/tesseract.js) and [English data](https://www.npmjs.com/package/@tesseract.js-data/eng) | Versions are pinned in [package.json](../package.json). The [build](../scripts/prepare-ocr.mjs) prepares assets and preserves available license notices. |

The OSMS [compilation license](https://osmsdataexplorer.com/data/api/v1/LICENSE) is CC BY 4.0. MapleStory names belong to Nexon. Check rights to individual images separately before redistributing assets or derived data. Tesseract.js uses Apache-2.0. Review the [NiaDB reuse policy](https://meowdb.com/reuse) and obtain the required authorization before any future catalog import or automated queries.

## Minimap reference coverage

For the December 9 snapshot, 354 of 396 raw records have a nonempty `minimap_url`. Grouping by trimmed street and name yields **335 of 377 distinct labels (88.9%)** with at least one URL. All 377 pairs match the local text catalog. The figure measures URL availability only. It says nothing about image quality, reuse rights or recognition accuracy.

Forgotten Hollow, Forgotten Entrance III and Tree Dungeon, Forest Up North IV have reference URLs. The tracker currently uses labels for identification. The [hybrid reader proposal](../ROADMAP.md#hybrid-map-recognition) would evaluate eligible layout references separately.

The following 42 labels have no URL in this snapshot. Some names represent multiple IDs. Keep the IDs when auditing individual rooms in [issue #7](https://github.com/Rolorp/Msproject-tracker/issues/7).

| Street | Count | Names without a reference URL |
| --- | ---: | --- |
| Deep Passage | 1 | Bygone Days |
| Dungeon | 3 | Regular Sauna, Sleepywood Hotel, VIP Sauna |
| Hidden Street | 9 | 1st Accompaniment &lt;Exit&gt;, Cabin of the Forsaken, Free Market &lt;19&gt;, G\* Coconut Season, Rotten House, The Circulation Desk, The Hermit's Cabin, The Manager's Room, Zelya’s Home |
| Maple Road | 1 | Southperry Armor Store |
| Rainbow Street | 2 | Amherst Department Store, Amherst Weapon Store |
| Shallow Passage | 2 | Cave Fairy Sanctuary, Cave Fairy Store |
| Truth Booth | 1 | Truth Booth |
| Victoria Road | 22 | Bowman Instructional School, Ellinia Department Store, Ellinia Weapon Store, Henesys Department Store, Henesys Hair Salon, Henesys Plastic Surgery, Henesys Skin-Care, Henesys Weapon Store, Kerning City Hair Salon, Kerning City Pharmacy, Kerning City Repair Shop, Kerning City Self-Defence Item Store, Lith Harbor Armor Shop, Lith Harbor Department Store, Lith Harbor Weapon Shop, Magic Library, Niora Hospital, Perion Department Store, Perion Weapon Store, Subway Ticketing Booth, Thieves' Hideout, Warriors' Sanctuary |
| White Room | 1 | White Room |

### Reproduce the count

Use a local copy of the chosen OSMS JSON array. The public endpoint can advance with the patch. The reviewed file had SHA-256 `596e1953f1c42bd7cccf2d02f884da71c23d076de7a9a4f28e1ce2cb76e95820`. Run from the repository root with the path to your copy.

```sh
node --input-type=module - /path/to/maps.json <<'JS'
import { readFileSync } from 'node:fs'
import { MAP_LABELS } from './dist/map-labels.js'
const rows = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const keys = rows => new Set(rows.map(r => JSON.stringify([r.street_name.trim(), r.name.trim()])))
const source = keys(rows)
const local = keys(MAP_LABELS)
const withUrl = rows.filter(r => r.minimap_url?.trim())
const covered = keys(withUrl)
const missing = [...source].filter(k => !covered.has(k))
console.log({ records: rows.length, urls: withUrl.length, labels: source.size,
  covered: covered.size, missing: missing.length })
console.log('Missing image references', missing)
console.log('Source only', [...source].filter(k => !local.has(k)))
console.log('Local only', [...local].filter(k => !source.has(k)))
JS
```

## Patch review

1. Record the [OSMS metadata](https://osmsdataexplorer.com/data/api/v1/meta.json), client build, review date and licenses. Check the source revision before comparing counts.
2. Compare additions, removals and changed room suffixes. Inspect duplicate labels by ID. Compare EXP values by level and job definitions by branch.
3. Review the effects on saved profiles, existing session snapshots and ongoing sessions. Preserve historical requirements already stored with results.
4. Document changes and unresolved gaps in the PR. Run the relevant [checks](testing.md), update the changelog and follow the [release procedure](../CONTRIBUTING.md) for published data updates.
