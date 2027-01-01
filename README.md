# Yoon-Suin Toolkit — CSV-Backed Names, Places & Generators

A zero-dependency static web app for *Yoon-Suin*, designed for GitHub Pages. Every roller pulls dynamically from easily editable CSV files under `data/`, with no hardcoded d20 limits.

## Features

- **Names & Places** — All 8 regional naming suites migrated to individual CSVs under `data/names/`, plus the Appendix H Trade Tongue Lab.
- **13 World & Item Generators** under `data/generators/`:
  - **Points of Interest** (Location, Structure, Sign, 2× Place Traits)
  - **Poisons** (Appendix A, with Esoteric/Insanity sub-tables & cumulative dose pricing)
  - **Opium** (Appendix B, with 1d3 effects, Hallucinogen sub-table, potency/addiction & dose pricing)
  - **Specialist Tea** (Appendix C, with Hallucinogen cross-roll & bag pricing)
  - **Trade / Random Cargo** (Appendix D, with Source / In-Demand / Needed totals)
  - **Fortune Telling** (Appendix F)
  - **Random Ruin / Lair / Dungeon** (Appendix I, artificial vs. natural + 1d3 twists)
  - **Deities** (Appendix L, Lowland/Highland aspects, Hybrids, 1d3 spheres, rites, colour, sex)
  - **Hirelings** (Appendix M, auto-rolling Tea or Poison possessions when triggered)
  - **Collectors of Rarities** (Appendix O, all 3 regional tables + inline NPC Party rolls)
  - **NPC Party** (Appendix P, origin + 1d4+2 members with full class packages)
  - **Random Encounters** (Appendix Q, all 11 wilderness biomes with preserved 2d6 weights & Third Party auto-rolls)
  - **Treasure — Coin Hoard Flavour** (Appendix S, with Demigod aspect cross-roll)
- **Browse Tables** — View any Name or Generator CSV with live weights and calculated probability percentages.
- **Pinned Favorites & Twilight Mode** — Copy Markdown-friendly summaries or pin results across sessions.

## Editing Tables & Using Weights

Every CSV file supports a `weight` column:

- **Equal odds:** Leave `weight` blank or set it to `1`.
- **Higher odds:** Set `weight` to any positive number (e.g., `6` is 6× as likely as `1`).
- **Disable without deleting:** Set `weight` to `0`.
- **Add or remove rows freely:** The engine always rolls across the total weight of whatever rows exist in the file.
- **Comments:** Any line starting with `#` is ignored.

For Appendix Q encounter CSVs (`data/generators/encounters_*.csv`), the 11 rows use weights `1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1` to preserve the exact 2d6 probability curve. You can add a row with only `encounter`, `location`, or `complication` populated—blank cells are skipped for that column.

## Local Development

Because browsers block `fetch()` requests over `file://`, start a quick local server from the repo root:

```bash
python -m http.server 8000
```

Then open `http://localhost:8000`. Pushing directly to GitHub Pages works out of the box with no build step.
