# Yoon-Suin Roller

CSV-backed name, place, and table generators for *Yoon-Suin*.

## Source Tables

- `data/names/` — Regional person and place tables, plus Yellow City Trade Tongue phonology.
- `data/generators/` — Poisons, Opium, Specialist Tea, Trade, Fortune Telling, Ruins/Lairs/Dungeons, Magical Tattoos, Deities, Hirelings, Collectors of Oddities, NPC Parties, Random Encounters, Points of Interest, and Treasure (Knave tables + Coin Hoard Flavour).

## Editing CSVs & Weights

- Add, edit, or remove rows freely—rollers pick across whatever rows are in the file.
- Use the `weight` column to adjust odds (blank or `1` = equal odds, higher = more likely, `0` = disabled).
- Lines starting with `#` are ignored.

## Local Testing

Browsers block `fetch()` over `file://`. Run a local server from the repo root:

```bash
python -m http.server 8000
```
