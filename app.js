(function () {
  "use strict";

  // =========================================================================
  // 1. CSV PARSER & WEIGHTED RANDOM ENGINE
  // =========================================================================
  const csvCache = new Map();

  function parseCSV(text) {
    const rows = [];
    let row = [];
    let field = "";
    let inQuotes = false;
    const clean = text.replace(/^\uFEFF/, "");

    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      if (inQuotes) {
        if (ch === '"') {
          if (clean[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ",") {
          row.push(field.trim());
          field = "";
        } else if (ch === "\r" || ch === "\n") {
          if (ch === "\r" && clean[i + 1] === "\n") i++;
          row.push(field.trim());
          if (row.some(cell => cell !== "") && !row[0].startsWith("#")) {
            rows.push(row);
          }
          row = [];
          field = "";
        } else {
          field += ch;
        }
      }
    }
    if (field !== "" || row.length > 0) {
      row.push(field.trim());
      if (row.some(cell => cell !== "") && !row[0].startsWith("#")) {
        rows.push(row);
      }
    }

    if (!rows.length) return [];
    const headers = rows[0].map(h => h.trim());
    return rows.slice(1).map(r => {
      const obj = {};
      headers.forEach((h, idx) => {
        obj[h] = r[idx] !== undefined ? r[idx] : "";
      });
      return obj;
    });
  }

  async function loadCSV(path) {
    if (csvCache.has(path)) return csvCache.get(path);
    const res = await fetch(path);
    if (!res.ok) throw new Error(`Failed to load ${path} (HTTP ${res.status})`);
    const text = await res.text();
    const parsed = parseCSV(text);
    csvCache.set(path, parsed);
    return parsed;
  }

  async function loadJSON(path) {
    const res = await fetch(path);
    if (!res.ok) throw new Error(`Failed to load ${path} (HTTP ${res.status})`);
    return res.json();
  }

  function parseWeight(val) {
    if (val === undefined || val === null || val === "") return 1;
    const n = parseFloat(val);
    return Number.isFinite(n) ? Math.max(0, n) : 1;
  }

  function pickWeighted(rows, filterCol = null) {
    const eligible = rows
      .map((row, idx) => ({ row, idx, w: parseWeight(row.weight) }))
      .filter(item => item.w > 0 && (!filterCol || (item.row[filterCol] && item.row[filterCol].trim() !== "")));

    if (!eligible.length) return null;
    const total = eligible.reduce((s, item) => s + item.w, 0);
    let r = Math.random() * total;
    for (const item of eligible) {
      r -= item.w;
      if (r <= 0) return item;
    }
    return eligible[eligible.length - 1];
  }

  function randInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }

  function rollDice(count, sides, mod = 0) {
    let total = mod;
    for (let i = 0; i < count; i++) total += randInt(1, sides);
    return total;
  }

  function resolveInlineDice(str) {
    if (!str) return "";
    return String(str).replace(/\b(\d*)d(\d+)([+-]\d+)?\b/gi, (match, c, s, m) => {
      const count = c ? parseInt(c, 10) : 1;
      const sides = parseInt(s, 10);
      const mod = m ? parseInt(m, 10) : 0;
      if (sides < 2 || count < 1 || count > 20) return match;
      const rolled = rollDice(count, sides, mod);
      return `${match} [→ ${rolled}]`;
    });
  }

  function formatGp(val) {
    if (val < 1) {
      const sp = Math.round(val * 10);
      return `${sp}sp`;
    }
    const rounded = Math.round(val * 10) / 10;
    if (Number.isInteger(rounded)) return `${rounded}gp`;
    const gp = Math.floor(rounded);
    const sp = Math.round((rounded - gp) * 10);
    return sp > 0 ? `${gp}gp ${sp}sp` : `${gp}gp`;
  }

  function formatSpAsGpSp(spTotal) {
    const gp = Math.floor(spTotal / 10);
    const sp = spTotal % 10;
    if (gp === 0) return `${sp}sp`;
    if (sp === 0) return `${gp}gp (${spTotal}sp)`;
    return `${gp}gp ${sp}sp (${spTotal}sp)`;
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // =========================================================================
  // 2. APPLICATION STATE & METADATA
  // =========================================================================
  const state = {
    regions: [],
    tradeTongue: { consonants: [], vowels: [] },
    regionId: "",
    mode: "person",
    variant: "any",
    batchCount: 3,
    showGlosses: true,
    nameResults: [],

    genId: "poi",
    genBatchCount: 1,
    genOptions: {},
    genResults: [],

    saved: loadSaved()
  };

  const ENCOUNTER_BIOMES = [
    { id: "coast", label: "Coast", file: "data/generators/encounters_coast.csv", hasLoc: true },
    { id: "dense_warm_forest", label: "Dense Warm Forest (Làhàg, Lamarakh, HK)", file: "data/generators/encounters_dense_warm_forest.csv", hasLoc: true },
    { id: "light_warm_forest", label: "Light Warm Forest (Lamarakh, HK)", file: "data/generators/encounters_light_warm_forest.csv", hasLoc: true },
    { id: "dense_upland_forest", label: "Dense Upland Forest (MoM, Sughd, Upper DY)", file: "data/generators/encounters_dense_upland_forest.csv", hasLoc: true },
    { id: "light_upland_forest", label: "Light Upland Forest (MoM, Lower DY)", file: "data/generators/encounters_light_upland_forest.csv", hasLoc: true },
    { id: "settled_lowland", label: "Settled Lowland (Hundred Kingdoms)", file: "data/generators/encounters_settled_lowland.csv", hasLoc: true },
    { id: "settled_upland", label: "Settled Upland (Mountains of the Moon, Sughd)", file: "data/generators/encounters_settled_upland.csv", hasLoc: true },
    { id: "arid_hills", label: "Arid Hills (Lower Druk Yul)", file: "data/generators/encounters_arid_hills.csv", hasLoc: true },
    { id: "alpine", label: "Alpine (MoM, Sughd, Upper Druk Yul)", file: "data/generators/encounters_alpine.csv", hasLoc: true },
    { id: "plains", label: "Plains (Hundred Kingdoms, Lower Druk Yul)", file: "data/generators/encounters_plains.csv", hasLoc: true },
    { id: "swamp_river_lake", label: "Swamp, River, or Lake (Anywhere)", file: "data/generators/encounters_swamp_river_lake.csv", hasLoc: false }
  ];

  const GENERATOR_META = {
    poi: {
      title: "Points of Interest",
      desc: "Generates Location, Structure, Sign, and two Place Traits from 100-entry editable CSV tables.",
      files: ["poi_locations.csv", "poi_structures.csv", "poi_signs.csv", "poi_traits.csv"]
    },
    poison: {
      title: "Appendix A — Poisons",
      desc: "Generates Method, Onset, Effect (with Esoteric/Insanity sub-tables), Origin, Rarity, and cumulative dose price (base 10gp).",
      files: ["poison_method.csv", "poison_onset.csv", "poison_effect.csv", "poison_origin.csv", "poison_rarity.csv", "poison_esoteric.csv", "poison_insanity.csv"]
    },
    opium: {
      title: "Appendix B — Opium",
      desc: "Generates poppy Colour, Ingestion method, 1d3 Effects (with Hallucinogen & 1d12 sub-table), Potency (1d20), Addiction chance, and dose cost.",
      files: ["opium_colour.csv", "opium_ingestion.csv", "opium_category.csv", "opium_depressant.csv", "opium_stimulant.csv", "opium_hallucinogen.csv", "opium_hallucination_sub.csv", "opium_nootropic.csv"]
    },
    tea: {
      title: "Appendix C — Specialist Tea",
      desc: "Generates Tea Name, Colour, Preparation Method, Side-Effect (cross-rolling Hallucinogen when triggered), Rarity, and price per 10-cup bag (base 1gp).",
      files: ["tea_name_description.csv", "tea_name_type.csv", "tea_colour.csv", "tea_preparation.csv", "tea_effect.csv", "tea_rarity.csv"]
    },
    trade: {
      title: "Appendix D — Trade & Random Cargo",
      desc: "Generates a regional cargo manifest, destination where it is needed, and Source (×1), In-Demand (×2), and Needed (×3) valuations.",
      files: ["trade_departure.csv", "trade_needed.csv", "trade_agricultural.csv", "trade_mineral.csv", "trade_no_origin.csv"]
    },
    fortune: {
      title: "Appendix F — Fortune Telling",
      desc: "Generates a prophecy or dream vision combining Base, Modifier, and Feeling.",
      files: ["fortune_base.csv", "fortune_modifier.csv", "fortune_feeling.csv"]
    },
    ruin: {
      title: "Appendix I — Random Ruin, Lair & Dungeon",
      desc: "Generates Artificial (ruin vs. active) or Natural adventure locales plus 1d3 weighted Twists.",
      files: ["ruin_artificial.csv", "ruin_natural.csv", "ruin_twist.csv"]
    },
    deity: {
      title: "Appendix L — Deities",
      desc: "Generates Lowland or Highland Aspect (resolving Hybrids), Alignment, 1d3 Spheres of Influence, Sacrificial Rites, Holy Colour, and Sex.",
      files: ["deity_aspect.csv", "deity_alignment.csv", "deity_sphere.csv", "deity_sacrifice.csv", "deity_colour.csv", "deity_sex.csv"]
    },
    hireling: {
      title: "Appendix M — Hirelings",
      desc: "Generates Name, Weapon & Armour, Quirk, and Possession (auto-rolling Tea or Poison when triggered). Torch-bearers: 5sp/day; Warriors: 1gp/day.",
      files: ["hireling_name.csv", "hireling_weapon.csv", "hireling_quirk.csv", "hireling_possession.csv"]
    },
    collector: {
      title: "Appendix O — Collectors of Rarities",
      desc: "Generates antiquarians, patrons, and wilderness agents by region. Automatically rolls an inline NPC Party when triggered.",
      files: ["collector_yc_collector.csv", "collector_hk_collector.csv", "collector_type.csv", "collector_looks_for.csv", "collector_city_special.csv", "collector_wild_agents.csv", "collector_wild_patron.csv", "collector_wild_special.csv"]
    },
    npc_party: {
      title: "Appendix P — NPC Party Generator",
      desc: "Generates Party Origin, 1d4+2 Members, and each member's Class Package (equipment, magic item chance, and spells).",
      files: ["npc_origin.csv", "npc_member.csv", "npc_pkg_fighter.csv", "npc_pkg_adventurer.csv", "npc_pkg_holyman.csv", "npc_pkg_magician.csv"]
    },
    encounters: {
      title: "Appendix Q — Random Encounters",
      desc: "11 wilderness biome tables preserving exact 2d6 weights (1-2-3-4-5-6-5-4-3-2-1). Auto-rolls a second Encounter on Third Party Involvement.",
      files: ENCOUNTER_BIOMES.map(b => b.file.replace("data/generators/", ""))
    },
    tattoos: {
      title: "Appendix K — Magical Tattoos",
      desc: "Generates Lamarakhi magical tattoos. 1-in-6 chance to activate when invoked; CON check during tattooing or debilitated; max 1 per limb, chest, and back.",
      files: ["magical_tattoos.csv"]
    },
    treasure: {
      title: "Treasure",
      desc: "Generates treasures, weapons, garments, oddities, or tools from Knave tables (auto-resolving cross-references), plus Appendix S coin hoard flavour.",
      files: [
        "treasure_items.csv", "treasure_materials.csv", "treasure_traits.csv",
        "treasure_decorations.csv", "treasure_fabrics.csv", "treasure_weapons.csv",
        "treasure_misc.csv", "treasure_tools.csv",
        "treasure_shape.csv", "treasure_thickness.csv", "treasure_motif.csv", "treasure_condition.csv"
      ]
    }
  };

  // =========================================================================
  // 3. NAME & PLACE ENGINE (CSV-BACKED, DYNAMIC WEIGHTS)
  // =========================================================================
  async function pickNameTable(region, tableKey) {
    const tMeta = region.tables[tableKey];
    const rows = await loadCSV(tMeta.file);
    const pick = pickWeighted(rows, "text");
    if (!pick) return { text: "(empty)", gloss: "", label: tMeta.label, weight: 0 };
    return {
      text: pick.row.text,
      gloss: pick.row.gloss || "",
      label: tMeta.label,
      weight: pick.w
    };
  }

  function generateTradeTongueWord(syllableCount = 3, harmony = "auto", spelling = "accent") {
    const { consonants, vowels } = state.tradeTongue;
    const isLong = harmony === "long" ? true : harmony === "short" ? false : Math.random() < 1 / 3;
    const parts = [];
    for (let i = 0; i < syllableCount; i++) {
      const cPick = pickWeighted(consonants, "sym");
      const vPick = pickWeighted(vowels, "short");
      const c = cPick.row.sym;
      const vObj = vPick.row;
      const v = isLong ? (spelling === "double" ? vObj.alt : vObj.long) : vObj.short;
      parts.push({ syl: c + v, c, v });
    }
    const raw = parts.map(p => p.syl).join("");
    const word = raw.charAt(0).toUpperCase() + raw.slice(1);
    return {
      word,
      isLong,
      parts,
      harmonyLabel: isLong ? "Elongated Vowel Harmony (Formal / Slug-Man)" : "Short Vowel Harmony (Common / Human)"
    };
  }

  function getVariantOptions(regionId) {
    switch (regionId) {
      case "haludi":
      case "hayai":
      case "hundred":
      case "sughd":
        return [
          { value: "any", label: "Random (M/F)" },
          { value: "male", label: "Male" },
          { value: "female", label: "Female" }
        ];
      case "parbati":
        return [
          { value: "any", label: "Random (Himalayan / Highland)" },
          { value: "himalayan", label: "Himalayan (Nepali/Newar)" },
          { value: "highland", label: "Highland (Vietnamese/Yunnan)" }
        ];
      case "lahag":
        return [
          { value: "any", label: "Random (Guide / Spirit)" },
          { value: "guide", label: "Jungle Guide / Explorer" },
          { value: "spirit", label: "Haunted Jungle Spirit" }
        ];
      case "lamarakh":
        return [
          { value: "any", label: "Standard (Honorific + 2–3 elem.)" },
          { value: "two", label: "2 Elements + Honorific" },
          { value: "three", label: "3 Elements + Honorific" }
        ];
      case "drukyul":
        return [
          { value: "any", label: "Standard (2 elements + title)" },
          { value: "plain", label: "2 Elements only" },
          { value: "titled", label: "With Honorific / Nickname + -la" }
        ];
      case "nonhuman":
        return [
          { value: "any", label: "Random Non-Human" },
          { value: "crabMen", label: "Crab-Men (Marks / Free Clans)" },
          { value: "grasshopperMen", label: "Grasshopper-Men (Lower Druk Yul)" },
          { value: "yakMen", label: "Yak-Men (High Peaks)" },
          { value: "nasnas", label: "Nasnas (Syr Darya Half-Titles)" }
        ];
      default:
        return [{ value: "any", label: "Standard" }];
    }
  }

  async function rollPerson(region, variant) {
    const parts = [];
    let name = "";
    let kind = `${region.shortName} • Person`;

    switch (region.id) {
      case "slugmen": {
        const syl = Math.random() < 0.5 ? 3 : 4;
        const tt = generateTradeTongueWord(syl, "long", "accent");
        const ep = await pickNameTable(region, "epithets");
        const mn = await pickNameTable(region, "manners");
        name = `${tt.word} ${ep.text}`;
        parts.push({ label: `${syl}-syl TT`, text: tt.word, gloss: "elongated Trade Tongue" }, ep, mn);
        kind = "Slug-Man Aristocrat";
        break;
      }
      case "haludi":
      case "hayai":
      case "hundred":
      case "sughd": {
        const useFemale = variant === "female" ? true : variant === "male" ? false : Math.random() < 0.5;
        const g = await pickNameTable(region, useFemale ? "femaleGiven" : "maleGiven");
        const f = await pickNameTable(region, "family");
        name = region.id === "hayai" ? `${g.text} of ${f.text}` : `${g.text} ${f.text}`;
        parts.push(g, f);
        kind = `${region.shortName} • ${useFemale ? "Female" : "Male"}`;
        break;
      }
      case "lahag": {
        const isSpirit = variant === "spirit" ? true : variant === "guide" ? false : Math.random() < 0.5;
        if (isSpirit) {
          const tt = generateTradeTongueWord(Math.random() < 0.5 ? 3 : 4, "short", "accent");
          const sp = await pickNameTable(region, "spiritEpithet");
          name = `${tt.word} ${sp.text}`;
          parts.push({ label: "Trade Tongue", text: tt.word, gloss: "spirit-name" }, sp);
          kind = "Làhàg • Jungle Spirit";
        } else {
          const g = await pickNameTable(region, "guideGiven");
          name = g.text;
          parts.push(g);
          kind = "Làhàg • Guide / Explorer";
        }
        break;
      }
      case "lamarakh": {
        const hon = await pickNameTable(region, "honorifics");
        const e1 = await pickNameTable(region, "elem1");
        const e2 = await pickNameTable(region, "elem2");
        const useThree = variant === "three" ? true : variant === "two" ? false : Math.random() < 0.45;
        if (useThree) {
          const e3 = await pickNameTable(region, "elem3");
          name = `${hon.text} ${e1.text} ${e2.text} ${e3.text}`;
          parts.push(hon, e1, e2, e3);
        } else {
          name = `${hon.text} ${e1.text} ${e2.text}`;
          parts.push(hon, e1, e2);
        }
        kind = `Lamarakhi (called "${e1.text}" by outsiders)`;
        break;
      }
      case "drukyul": {
        const e1 = await pickNameTable(region, "elem1");
        const e2 = await pickNameTable(region, "elem2");
        const useTitle = variant === "titled" ? true : variant === "plain" ? false : Math.random() < 0.65;
        if (useTitle) {
          const ti = await pickNameTable(region, "titles");
          name = `${ti.text} ${e1.text} ${e2.text}-la`;
          parts.push(ti, e1, e2);
        } else {
          name = `${e1.text} ${e2.text}`;
          parts.push(e1, e2);
        }
        kind = "Druk Yul • Person";
        break;
      }
      case "parbati": {
        const useHighland = variant === "highland" ? true : variant === "himalayan" ? false : Math.random() < 0.5;
        const g = await pickNameTable(region, useHighland ? "highlandGiven" : "himalayanGiven");
        const f = await pickNameTable(region, "family");
        name = `${g.text} ${f.text}`;
        parts.push(g, f);
        kind = `Parbati • ${useHighland ? "Highland" : "Himalayan"}`;
        break;
      }
      case "dwarves": {
        const c = await pickNameTable(region, "clanPrefix");
        const s = await pickNameTable(region, "secondName");
        const p1 = await pickNameTable(region, "placePrefixes");
        const p2 = await pickNameTable(region, "placeCores");
        const p3 = await pickNameTable(region, "placeSuffixes");
        const citadel = `${p1.text}${p2.text}${p3.text}`;
        name = `${c.text} ${s.text} of ${citadel}`;
        parts.push(c, s, { label: "Citadel", text: citadel, gloss: `${p1.gloss} + ${p2.gloss} + ${p3.gloss}` });
        kind = "Dwarf • Citadel Lineage";
        break;
      }
      case "nonhuman": {
        const keys = ["crabMen", "grasshopperMen", "yakMen", "nasnas"];
        const chosen = variant === "any" ? keys[randInt(0, keys.length - 1)] : variant;
        const item = await pickNameTable(region, chosen);
        const labels = {
          crabMen: "Crab-Man",
          grasshopperMen: "Grasshopper-Man",
          yakMen: "Yak-Man",
          nasnas: "Nasnas (Syr Darya)"
        };
        name = item.text;
        parts.push(item);
        kind = `Non-Human • ${labels[chosen]}`;
        break;
      }
    }

    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      kind,
      name,
      parts
    };
  }

  async function rollPlace(region) {
    if (region.id === "nonhuman") {
      const r = await rollPerson(region, "any");
      return { ...r, kind: `${r.kind} • Territory / Camp`, name: `Camp of ${r.name}` };
    }
    let name = "";
    const parts = [];
    if (region.id === "dwarves") {
      const p1 = await pickNameTable(region, "placePrefixes");
      const p2 = await pickNameTable(region, "placeCores");
      const p3 = await pickNameTable(region, "placeSuffixes");
      name = `${p1.text}${p2.text}${p3.text}`;
      parts.push(p1, p2, p3);
    } else if (region.id === "hayai" || region.id === "lahag") {
      const p1 = await pickNameTable(region, "placePrefixes");
      const p2 = await pickNameTable(region, "placeSuffixes");
      name = `${p1.text} ${p2.text}`;
      parts.push(p1, p2);
    } else {
      const p1 = await pickNameTable(region, "placePrefixes");
      const p2 = await pickNameTable(region, "placeSuffixes");
      name = `${p1.text}${p2.text}`;
      parts.push(p1, p2);
    }
    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      kind: `${region.shortName} • Place`,
      name,
      parts
    };
  }

  // =========================================================================
  // 4. ALL 13 WORLD & ITEM GENERATORS
  // =========================================================================
  async function genPick(file, filterCol = "text") {
    const rows = await loadCSV(`data/generators/${file}`);
    const p = pickWeighted(rows, filterCol);
    return p ? p.row : null;
  }

  // 4.1 POINTS OF INTEREST (Location, Structure, Sign, Place Trait, Place Trait)
  async function rollPOI() {
    const loc = await genPick("poi_locations.csv");
    const str = await genPick("poi_structures.csv");
    const sign = await genPick("poi_signs.csv");
    const t1 = await genPick("poi_traits.csv");
    const t2 = await genPick("poi_traits.csv");

    const title = `${t1.text}, ${t2.text} ${str.text} (${loc.text})`;
    const copyText = `POI: ${title}\n- Location: ${loc.text}\n- Structure: ${str.text}\n- Sign: ${sign.text}\n- Place Traits: ${t1.text}, ${t2.text}`;
    const bodyHtml = `
      <div class="kv-grid">
        <div class="kv-item"><div class="kv-label">Location</div><div class="kv-val"><strong>${escapeHtml(loc.text)}</strong></div></div>
        <div class="kv-item"><div class="kv-label">Structure</div><div class="kv-val"><strong>${escapeHtml(str.text)}</strong></div></div>
        <div class="kv-item"><div class="kv-label">Sign</div><div class="kv-val">${escapeHtml(sign.text)}</div></div>
        <div class="kv-item">
          <div class="kv-label">Place Traits (×2)</div>
          <div class="poi-traits">
            <span class="poi-badge">${escapeHtml(t1.text)}</span>
            <span class="poi-badge">${escapeHtml(t2.text)}</span>
          </div>
        </div>
      </div>
    `;
    return { kind: "Point of Interest", title, bodyHtml, copyText };
  }

  // 4.2 POISONS (Appendix A)
  async function rollPoison() {
    const method = await genPick("poison_method.csv");
    const onset = await genPick("poison_onset.csv");
    const effect = await genPick("poison_effect.csv");
    const origin = await genPick("poison_origin.csv");
    const rarity = await genPick("poison_rarity.csv");

    let subEffect = null;
    if (effect.subtable) {
      subEffect = await genPick(`${effect.subtable}.csv`);
    }

    const mult =
      (parseFloat(method.price_mult) || 1) *
      (parseFloat(onset.price_mult) || 1) *
      (parseFloat(effect.price_mult) || 1) *
      (parseFloat(rarity.price_mult) || 1);
    const priceGp = Math.max(1, Math.round(10 * mult));

    const onsetResolved = resolveInlineDice(onset.text);
    const effectResolved = resolveInlineDice(effect.text);
    const subResolved = subEffect ? resolveInlineDice(subEffect.text) : "";

    const title = `${rarity.text} ${effect.category} Poison — ${priceGp}gp / dose`;
    const copyLines = [
      `Poison: ${title}`,
      `- Origin: ${origin.text}`,
      `- Method: ${method.text}`,
      `- Onset: ${onsetResolved}`,
      `- Effect: ${effectResolved}`,
      subResolved ? `- Sub-Effect: ${subResolved}` : null,
      `- Rarity: ${rarity.text} | Price: ${priceGp}gp per dose`
    ].filter(Boolean);

    const bodyHtml = `
      <span class="price-pill">Dose Cost: ${priceGp}gp (10gp × ${method.price_mult} × ${onset.price_mult} × ${effect.price_mult} × ${rarity.price_mult})</span>
      <div class="kv-grid">
        <div class="kv-item"><div class="kv-label">Origin</div><div class="kv-val">${escapeHtml(origin.text)}</div></div>
        <div class="kv-item"><div class="kv-label">Method</div><div class="kv-val">${escapeHtml(method.text)}</div></div>
        <div class="kv-item"><div class="kv-label">Onset</div><div class="kv-val">${escapeHtml(onsetResolved)}</div></div>
        <div class="kv-item"><div class="kv-label">Rarity</div><div class="kv-val">${escapeHtml(rarity.text)}</div></div>
        <div class="kv-item" style="grid-column: 1 / -1;">
          <div class="kv-label">Effect (Fail Save / Pass Save)</div>
          <div class="kv-val"><strong>${escapeHtml(effectResolved)}</strong></div>
          ${subResolved ? `<div class="nested-box"><strong>Rolled ${escapeHtml(effect.category)} Sub-Effect:</strong> ${escapeHtml(subResolved)}</div>` : ""}
        </div>
      </div>
      ${effect.notes ? `<div class="gen-note"><strong>Rules:</strong> ${escapeHtml(effect.notes)}</div>` : ""}
    `;
    return { kind: "Appendix A • Poison", title, bodyHtml, copyText: copyLines.join("\n") };
  }

  // 4.3 OPIUM (Appendix B)
  async function rollHallucinogenDetail() {
    const h = await genPick("opium_hallucinogen.csv");
    let sub = null;
    if (h.subtable) {
      sub = await genPick(`${h.subtable}.csv`);
    }
    return {
      text: resolveInlineDice(h.text),
      subText: sub ? sub.text : "",
      costSp: parseFloat(h.cost_sp) || 8
    };
  }

  async function rollOpium() {
    const colour = await genPick("opium_colour.csv");
    const ingestion = await genPick("opium_ingestion.csv");
    const numEffects = state.genOptions.opiumEffects && state.genOptions.opiumEffects !== "auto"
      ? parseInt(state.genOptions.opiumEffects, 10)
      : rollDice(1, 3);

    const effects = [];
    let totalSp = 0;
    for (let i = 0; i < numEffects; i++) {
      const cat = await genPick("opium_category.csv");
      if (cat.subtable === "opium_hallucinogen") {
        const hd = await rollHallucinogenDetail();
        totalSp += hd.costSp;
        effects.push({ category: cat.text, text: hd.text, subText: hd.subText, costSp: hd.costSp });
      } else {
        const eff = await genPick(`${cat.subtable}.csv`);
        const costSp = parseFloat(eff.cost_sp) || 5;
        totalSp += costSp;
        effects.push({ category: cat.text, text: resolveInlineDice(eff.text), subText: "", costSp });
      }
    }

    const potency = rollDice(1, 20);
    const addictionPct = 10 + potency;
    const potencySurcharge = Math.max(0, potency - 10);
    totalSp += potencySurcharge;

    const priceStr = formatSpAsGpSp(totalSp);
    const title = `${colour.text} Poppy — Potency ${potency} (${priceStr} / dose)`;
    const copyLines = [
      `Opium: ${title}`,
      `- Means of Ingestion: ${ingestion.text}`,
      `- Addiction Chance: ${addictionPct}% per dose (halved on save vs. poison)`,
      `- Effects (${effects.length}):`,
      ...effects.map((e, i) => `  ${i + 1}. [${e.category}] ${e.text}${e.subText ? ` → Hallucination: ${e.subText}` : ""} (${e.costSp}sp)`),
      `- Dose Cost: ${priceStr}`
    ];

    const effectsHtml = effects.map(e => `
      <li>
        <strong>${escapeHtml(e.category)}</strong> (${e.costSp}sp): ${escapeHtml(e.text)}
        ${e.subText ? `<div class="nested-box"><strong>Hallucination:</strong> ${escapeHtml(e.subText)}</div>` : ""}
      </li>
    `).join("");

    const bodyHtml = `
      <span class="price-pill">Dose Cost: ${escapeHtml(priceStr)}${potencySurcharge > 0 ? ` (includes +${potencySurcharge}sp potency)` : ""}</span>
      <div class="kv-grid">
        <div class="kv-item"><div class="kv-label">Poppy Colour</div><div class="kv-val"><strong>${escapeHtml(colour.text)}</strong></div></div>
        <div class="kv-item"><div class="kv-label">Potency &amp; Addiction</div><div class="kv-val">Potency <strong>${potency}</strong> &bull; <strong>${addictionPct}%</strong> addiction chance (${(addictionPct / 2).toFixed(1)}% on save)</div></div>
        <div class="kv-item" style="grid-column: 1 / -1;"><div class="kv-label">Means of Ingestion</div><div class="kv-val">${escapeHtml(ingestion.text)}</div></div>
      </div>
      <div class="gen-section">
        <div class="gen-section-title">Effects Rolled (${effects.length})</div>
        <ul class="gen-list">${effectsHtml}</ul>
      </div>
      <div class="gen-note"><strong>Withdrawal:</strong> Addicted characters need a daily dose or suffer -2 to all stats per day cumulatively (death at 0); survives 2d4 days to break addiction.</div>
    `;
    return { kind: "Appendix B • Opium", title, bodyHtml, copyText: copyLines.join("\n") };
  }

  // 4.4 SPECIALIST TEA (Appendix C)
  async function rollTea() {
    const nameDesc = await genPick("tea_name_description.csv");
    const nameType = await genPick("tea_name_type.csv");
    const teaName = `${nameDesc.text} ${nameType.text}`;
    const colour = await genPick("tea_colour.csv");
    const prep = await genPick("tea_preparation.csv");
    const eff = await genPick("tea_effect.csv");
    const rarity = await genPick("tea_rarity.csv");

    let hallDetail = null;
    if (eff.subtable === "opium_hallucinogen") {
      hallDetail = await rollHallucinogenDetail();
    }

    const priceGp = 1 * (parseFloat(eff.price_mult) || 1) * (parseFloat(rarity.price_mult) || 1);
    const priceStr = formatGp(priceGp);
    const title = `"${teaName}" — ${colour.text} ${eff.text} Tea (${rarity.text})`;

    const copyLines = [
      `Specialist Tea: ${title} — ${priceStr} / bag`,
      `- Name: ${teaName}`,
      `- Colour: ${colour.text}`,
      `- Preparation: ${prep.text}`,
      `- Side-Effect: ${eff.text} — ${eff.notes}`,
      hallDetail ? `- Hallucinogen Roll: ${hallDetail.text}${hallDetail.subText ? ` → ${hallDetail.subText}` : ""}` : null,
      `- Rarity: ${rarity.text} | Price: ${priceStr} per bag (10 cups)`
    ].filter(Boolean);

    const bodyHtml = `
      <span class="price-pill">Bag of 10 Cups: ${escapeHtml(priceStr)} (1gp × ${eff.price_mult} × ${rarity.price_mult})</span>
      <div class="kv-grid">
        <div class="kv-item"><div class="kv-label">Tea Name</div><div class="kv-val"><strong>${escapeHtml(teaName)}</strong></div></div>
        <div class="kv-item"><div class="kv-label">Colour</div><div class="kv-val"><strong>${escapeHtml(colour.text)}</strong></div></div>
        <div class="kv-item"><div class="kv-label">Rarity</div><div class="kv-val">${escapeHtml(rarity.text)}</div></div>
        <div class="kv-item"><div class="kv-label">Side-Effect</div><div class="kv-val"><strong>${escapeHtml(eff.text)}</strong></div></div>
        <div class="kv-item" style="grid-column: 1 / -1;"><div class="kv-label">Traditional Preparation</div><div class="kv-val">${escapeHtml(prep.text)}</div></div>
      </div>
      ${hallDetail ? `<div class="nested-box"><strong>Rolled Hallucinogen Effect (App. B):</strong> ${escapeHtml(hallDetail.text)}${hallDetail.subText ? `<br/><strong>Hallucination:</strong> ${escapeHtml(hallDetail.subText)}` : ""}</div>` : ""}
      <div class="gen-note"><strong>Effect Rules:</strong> ${escapeHtml(resolveInlineDice(eff.notes))}</div>
    `;
    return { kind: "Appendix C • Specialist Tea", title, bodyHtml, copyText: copyLines.join("\n") };
  }

  // 4.5 TRADE / RANDOM CARGO (Appendix D)
  async function rollTrade() {
    const depOpt = state.genOptions.tradeDeparture || "random";
    const totalUnits = Math.max(1, Math.min(100, parseInt(state.genOptions.tradeUnits, 10) || 10));

    let depName = "";
    let cargoSpec = "";

    if (depOpt === "none") {
      depName = "No Origin / Bandit Hoard";
      cargoSpec = "no_origin";
    } else if (depOpt === "random") {
      const d = await genPick("trade_departure.csv");
      depName = d.text;
      cargoSpec = d.cargo_types;
    } else {
      const allDeps = await loadCSV("data/generators/trade_departure.csv");
      const found = allDeps.find(r => r.text === depOpt) || allDeps[0];
      depName = found.text;
      cargoSpec = found.cargo_types;
    }

    const lots = [];
    let remaining = totalUnits;
    const types = cargoSpec.split("|");
    let stepIdx = 0;

    async function resolveCargoType(ctype) {
      if (ctype === "slaves") return { name: "Slaves (individual)", unitPrice: 60, display: "60gp each" };
      if (ctype === "tea") return { name: "Tea (ordinary)", unitPrice: 5, display: "5gp" };
      if (ctype === "opium") return { name: "Opium (ordinary)", unitPrice: 25, display: "25gp" };
      if (ctype === "topaz") return { name: "Topaz", unitPrice: 250, display: "250gp" };
      if (ctype === "agricultural") {
        const g = await genPick("trade_agricultural.csv");
        return { name: g.text, unitPrice: parseFloat(g.price_gp) || 0, display: g.price_display };
      }
      if (ctype === "mineral") {
        const g = await genPick("trade_mineral.csv");
        return { name: g.text, unitPrice: parseFloat(g.price_gp) || 0, display: g.price_display };
      }
      return { name: ctype, unitPrice: 10, display: "10gp" };
    }

    while (remaining > 0) {
      const chunk = Math.min(remaining, rollDice(1, 10));
      let ctype = "";
      if (cargoSpec === "no_origin") {
        const pick = await genPick("trade_no_origin.csv");
        ctype = pick.cargo_type;
      } else if (cargoSpec === "either_ag_min") {
        ctype = randInt(1, 6) <= 3 ? "agricultural" : "mineral";
      } else {
        ctype = types[stepIdx % types.length];
        stepIdx++;
      }
      const good = await resolveCargoType(ctype);
      lots.push({
        units: chunk,
        name: good.name,
        unitDisplay: good.display,
        sourceTotal: chunk * good.unitPrice
      });
      remaining -= chunk;
    }

    const neededRows = await loadCSV("data/generators/trade_needed.csv");
    const eligibleNeeded = neededRows.filter(r => r.text !== depName);
    const neededPick = pickWeighted(eligibleNeeded.length ? eligibleNeeded : neededRows, "text");
    const neededIn = neededPick ? neededPick.row.text : "Yellow City";

    const grandSource = lots.reduce((s, l) => s + l.sourceTotal, 0);
    const title = `${depName} Cargo (${totalUnits} units)`;

    const rowsHtml = lots.map(l => `
      <tr>
        <td><strong>${escapeHtml(l.name)}</strong> <span class="file-tag">(${escapeHtml(l.unitDisplay)}/u)</span></td>
        <td class="num">${l.units}</td>
        <td class="num">${formatGp(l.sourceTotal)}</td>
        <td class="num">${formatGp(l.sourceTotal * 2)}</td>
        <td class="num">${formatGp(l.sourceTotal * 3)}</td>
      </tr>
    `).join("");

    const copyLines = [
      `Trade Cargo: ${title}`,
      `- Needed In (×3 value): ${neededIn}`,
      ...lots.map(l => `- ${l.units}× ${l.name} (${l.unitDisplay}/unit) — Source: ${formatGp(l.sourceTotal)} | Demand: ${formatGp(l.sourceTotal * 2)} | Needed: ${formatGp(l.sourceTotal * 3)}`),
      `Total Value — Source: ${formatGp(grandSource)} | In Demand (×2): ${formatGp(grandSource * 2)} | Needed (×3): ${formatGp(grandSource * 3)}`
    ];

    const bodyHtml = `
      <div class="kv-grid" style="margin-bottom: 0.65rem;">
        <div class="kv-item"><div class="kv-label">Point of Departure</div><div class="kv-val"><strong>${escapeHtml(depName)}</strong></div></div>
        <div class="kv-item"><div class="kv-label">Needed In (×3 Value)</div><div class="kv-val"><strong>${escapeHtml(neededIn)}</strong></div></div>
      </div>
      <div class="cargo-table-wrap">
        <table class="cargo-table">
          <thead>
            <tr>
              <th>Cargo Lot</th>
              <th class="num">Units</th>
              <th class="num">Source (×1)</th>
              <th class="num">Demand (×2)</th>
              <th class="num">Needed (×3)</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
          <tfoot>
            <tr>
              <td>Total</td>
              <td class="num">${totalUnits}</td>
              <td class="num">${formatGp(grandSource)}</td>
              <td class="num">${formatGp(grandSource * 2)}</td>
              <td class="num">${formatGp(grandSource * 3)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div class="gen-note">1 unit = 1,000cn (100 lbs); slaves are counted individually. Ore/refined metals use ore base price in totals.</div>
    `;
    return { kind: "Appendix D • Trade Cargo", title, bodyHtml, copyText: copyLines.join("\n") };
  }

  // 4.6 FORTUNE TELLING (Appendix F)
  async function rollFortune() {
    const base = await genPick("fortune_base.csv");
    const modRows = await loadCSV("data/generators/fortune_modifier.csv");
    const filteredMods = base.living === "yes" ? modRows : modRows.filter(m => m.living_only !== "yes");
    const modPick = pickWeighted(filteredMods, "text");
    const mod = modPick.row;
    const feeling = await genPick("fortune_feeling.csv");

    const title = `${base.text}, ${mod.text.toLowerCase()} — ${feeling.text}`;
    const copyText = `Fortune / Prophecy: ${base.text} | Modifier: ${mod.text} | Feeling: ${feeling.text}`;
    const bodyHtml = `
      <div class="kv-grid">
        <div class="kv-item"><div class="kv-label">Base Image</div><div class="kv-val"><strong>${escapeHtml(base.text)}</strong></div></div>
        <div class="kv-item"><div class="kv-label">Modifier</div><div class="kv-val">${escapeHtml(mod.text)}</div></div>
        <div class="kv-item"><div class="kv-label">Overwhelming Feeling</div><div class="kv-val"><strong>${escapeHtml(feeling.text)}</strong></div></div>
      </div>
    `;
    return { kind: "Appendix F • Fortune Telling", title, bodyHtml, copyText };
  }

  // 4.7 RANDOM RUIN / LAIR / DUNGEON (Appendix I)
  async function rollRuin() {
    const typeOpt = state.genOptions.ruinType || "random";
    const isArtificial = typeOpt === "artificial" ? true : typeOpt === "natural" ? false : Math.random() < 0.5;
    const locale = await genPick(isArtificial ? "ruin_artificial.csv" : "ruin_natural.csv");

    let status = "Natural Feature";
    if (isArtificial) {
      status = randInt(1, 6) <= 3 ? "Ruin (abandoned / decayed)" : "Still in use or recently vacated";
    }

    const twistCountOpt = state.genOptions.ruinTwists || "1d3";
    const numTwists = twistCountOpt === "1d3" ? rollDice(1, 3) : parseInt(twistCountOpt, 10);

    const twists = [];
    const twistRows = await loadCSV("data/generators/ruin_twist.csv");
    let toRoll = numTwists;
    let safety = 0;
    while (toRoll > 0 && safety < 10) {
      safety++;
      const t = pickWeighted(twistRows, "text").row;
      if (t.special === "roll_twice") {
        toRoll += 1; // replace this slot with 2 rolls
        continue;
      }
      twists.push(t.text);
      toRoll--;
    }

    const title = `${locale.text} (${isArtificial ? "Artificial" : "Natural"})`;
    const copyLines = [
      `Adventure Locale: ${title}`,
      `- Status: ${status}`,
      locale.notes ? `- Note: ${locale.notes}` : null,
      twists.length ? `- Twists (${twists.length}):\n` + twists.map((t, i) => `  ${i + 1}. ${t}`).join("\n") : "- Twists: None"
    ].filter(Boolean);

    const bodyHtml = `
      <div class="kv-grid">
        <div class="kv-item"><div class="kv-label">Category</div><div class="kv-val">${isArtificial ? "Artificial Locale" : "Natural Locale"}</div></div>
        <div class="kv-item"><div class="kv-label">Condition / State</div><div class="kv-val"><strong>${escapeHtml(status)}</strong></div></div>
      </div>
      ${locale.notes ? `<div class="gen-note"><strong>Glossary:</strong> ${escapeHtml(locale.notes)}</div>` : ""}
      ${twists.length ? `
        <div class="gen-section">
          <div class="gen-section-title">Twists (${twists.length})</div>
          <ul class="gen-list">${twists.map(t => `<li>${escapeHtml(t)}</li>`).join("")}</ul>
        </div>` : ""}
    `;
    return { kind: "Appendix I • Adventure Locale", title, bodyHtml, copyText: copyLines.join("\n") };
  }

  // 4.8 DEITIES (Appendix L)
  async function rollDeityAspect(regionMode) {
    const col = regionMode === "highland" ? "highland" : "lowland";
    const rows = await loadCSV("data/generators/deity_aspect.csv");
    const pick = pickWeighted(rows, col).row;
    if (pick.special === "hybrid") {
      const nonHybrid = rows.filter(r => r.special !== "hybrid");
      const a1 = pickWeighted(nonHybrid, col).row[col];
      const a2 = pickWeighted(nonHybrid, col).row[col];
      return `Hybrid: ${a1} / ${a2}`;
    }
    return pick[col];
  }

  async function rollDeity() {
    const regOpt = state.genOptions.deityRegion || "random";
    const useHighland = regOpt === "highland" ? true : regOpt === "lowland" ? false : Math.random() < 0.5;
    const regionLabel = useHighland ? "Mountains of the Moon / Sughd" : "Yellow City / Hundred Kingdoms / Lamarakh";

    const aspect = await rollDeityAspect(useHighland ? "highland" : "lowland");
    const alignment = await genPick("deity_alignment.csv");
    const numSpheres = rollDice(1, 3);
    const spheres = [];
    for (let i = 0; i < numSpheres; i++) {
      spheres.push((await genPick("deity_sphere.csv")).text);
    }
    const sacrifice = await genPick("deity_sacrifice.csv");
    const colour = await genPick("deity_colour.csv");
    const sex = await genPick("deity_sex.csv");

    const title = `${sex.text} ${aspect} Deity of ${spheres.join(", ")}`;
    const copyText = [
      `Deity: ${title}`,
      `- Region Aspect: ${regionLabel}`,
      `- Alignment: ${alignment.text}`,
      `- Spheres of Influence: ${spheres.join(", ")}`,
      `- Preferred Sacrifices: ${sacrifice.text}`,
      `- Acolyte Holy Colour: ${colour.text}`
    ].join("\n");

    const bodyHtml = `
      <div class="kv-grid">
        <div class="kv-item"><div class="kv-label">Aspect (${escapeHtml(regionLabel)})</div><div class="kv-val"><strong>${escapeHtml(aspect)}</strong></div></div>
        <div class="kv-item"><div class="kv-label">Alignment</div><div class="kv-val">${escapeHtml(alignment.text)}</div></div>
        <div class="kv-item"><div class="kv-label">Spheres of Influence (${spheres.length})</div><div class="kv-val"><strong>${escapeHtml(spheres.join(", "))}</strong></div></div>
        <div class="kv-item"><div class="kv-label">Preferred Sacrifices</div><div class="kv-val">${escapeHtml(sacrifice.text)}</div></div>
        <div class="kv-item"><div class="kv-label">Holy Colour (Acolytes)</div><div class="kv-val">${escapeHtml(colour.text)}</div></div>
        <div class="kv-item"><div class="kv-label">Sex</div><div class="kv-val">${escapeHtml(sex.text)}</div></div>
      </div>
    `;
    return { kind: "Appendix L • Deity / Demigod", title, bodyHtml, copyText };
  }

  // 4.9 HIRELINGS (Appendix M)
  async function rollHireling() {
    const name = await genPick("hireling_name.csv");
    const gear = await genPick("hireling_weapon.csv");
    const quirk = await genPick("hireling_quirk.csv");
    const poss = await genPick("hireling_possession.csv");
    const possResolved = resolveInlineDice(poss.text);

    let extraHtml = "";
    let extraCopy = "";
    if (poss.special === "roll_tea") {
      const tea = await rollTea();
      extraHtml = `<div class="nested-box"><strong>Rolled Tea:</strong> ${escapeHtml(tea.title)}</div>`;
      extraCopy = `\n  → Rolled Tea: ${tea.title}`;
    } else if (poss.special === "roll_poison") {
      const poi = await rollPoison();
      extraHtml = `<div class="nested-box"><strong>Rolled Poison:</strong> ${escapeHtml(poi.title)}</div>`;
      extraCopy = `\n  → Rolled Poison: ${poi.title}`;
    }

    const title = `${name.text} — ${gear.text}`;
    const copyText = `Hireling: ${name.text}\n- Equipment: ${gear.text}\n- Quirk: ${quirk.text}\n- Possession: ${possResolved}${extraCopy}`;
    const bodyHtml = `
      <div class="kv-grid">
        <div class="kv-item"><div class="kv-label">Name</div><div class="kv-val"><strong>${escapeHtml(name.text)}</strong></div></div>
        <div class="kv-item"><div class="kv-label">Weapon &amp; Armour</div><div class="kv-val">${escapeHtml(gear.text)}</div></div>
        <div class="kv-item"><div class="kv-label">Quirk</div><div class="kv-val">${escapeHtml(quirk.text)}</div></div>
        <div class="kv-item"><div class="kv-label">Other Possession</div><div class="kv-val">${escapeHtml(possResolved)}${extraHtml}</div></div>
      </div>
      <div class="gen-note"><strong>Wages:</strong> 5sp/day torch-bearer (0-lvl, ½ HD, unarmed) &bull; 1gp/day warrior (0-lvl, 1 HD). Spending 5gp on criers attracts 5 applicants (+1 per extra gp).</div>
    `;
    return { kind: "Appendix M • Hireling", title, bodyHtml, copyText };
  }

  // 4.10 NPC PARTY (Appendix P)
  async function rollNpcPartyData() {
    const origin = await genPick("npc_origin.csv");
    const size = rollDice(1, 4, 2);
    const members = [];
    for (let i = 0; i < size; i++) {
      const m = await genPick("npc_member.csv");
      let pkg = "Standard racial stats / equipment";
      if (m.pkg_type && m.pkg_type !== "none") {
        const p = await genPick(`npc_pkg_${m.pkg_type}.csv`);
        pkg = p ? p.text : pkg;
      }
      members.push({ role: m.text, pkg });
    }
    return { origin: origin.text, members };
  }

  async function rollNpcParty() {
    const party = await rollNpcPartyData();
    const title = `NPC Party from ${party.origin} (${party.members.length} members)`;
    const copyLines = [
      title,
      ...party.members.map((m, i) => `${i + 1}. ${m.role} — ${m.pkg}`)
    ];
    const bodyHtml = `
      <div class="gen-section" style="margin-top:0.5rem;border-top:none;padding-top:0;">
        <div class="gen-section-title">Members (1d4+2 → ${party.members.length})</div>
        <ul class="gen-list">
          ${party.members.map(m => `<li><strong>${escapeHtml(m.role)}:</strong> ${escapeHtml(m.pkg)}</li>`).join("")}
        </ul>
      </div>
      <div class="gen-note">Default package is Level 1–4; treat each member as carrying TT S×2, U×2, and V×2 in addition to their package.</div>
    `;
    return { kind: "Appendix P • NPC Party", title, bodyHtml, copyText: copyLines.join("\n") };
  }

  // 4.11 COLLECTORS OF RARITIES (Appendix O)
  async function rollCollector() {
    const regOpt = state.genOptions.collectorRegion || "yellow_city";
    const chosen = regOpt === "random"
      ? ["yellow_city", "hundred_kingdoms", "wilderness"][randInt(0, 2)]
      : regOpt;

    const looksFor = await genPick("collector_looks_for.csv");

    if (chosen === "wilderness") {
      const agent = await genPick("collector_wild_agents.csv");
      const patron = await genPick("collector_wild_patron.csv");
      const special = await genPick("collector_wild_special.csv");

      let partyBox = "";
      let partyCopy = "";
      if (agent.special === "roll_npc_party") {
        const p = await rollNpcPartyData();
        partyBox = `
          <div class="nested-box">
            <strong>Rolled Agent NPC Party (${escapeHtml(p.origin)}, ${p.members.length} members):</strong>
            <ul class="gen-list">${p.members.map(m => `<li><strong>${escapeHtml(m.role)}:</strong> ${escapeHtml(m.pkg)}</li>`).join("")}</ul>
          </div>`;
        partyCopy = `\n- Rolled Agent Party (${p.origin}): ` + p.members.map(m => m.role).join(", ");
      }

      const title = `${agent.text} (Agent for ${patron.text})`;
      const copyText = `Wilderness Collector Agent: ${title}\n- Looks for: ${looksFor.text}\n- Special: ${special.text}${partyCopy}`;
      const bodyHtml = `
        <div class="kv-grid">
          <div class="kv-item"><div class="kv-label">Agent(s)</div><div class="kv-val"><strong>${escapeHtml(agent.text)}</strong></div></div>
          <div class="kv-item"><div class="kv-label">Agent For</div><div class="kv-val">${escapeHtml(patron.text)}</div></div>
          <div class="kv-item"><div class="kv-label">Looks For</div><div class="kv-val"><strong>${escapeHtml(looksFor.text)}</strong></div></div>
          <div class="kv-item"><div class="kv-label">Special</div><div class="kv-val">${escapeHtml(special.text)}</div></div>
        </div>
        ${partyBox}
      `;
      return { kind: "Appendix O • Lamarakh / Druk Yul / Làhàg", title, bodyHtml, copyText };
    } else {
      const isYC = chosen === "yellow_city";
      const col = await genPick(isYC ? "collector_yc_collector.csv" : "collector_hk_collector.csv");
      const type = await genPick("collector_type.csv");
      const special = await genPick("collector_city_special.csv");

      let partyBox = "";
      let partyCopy = "";
      if (special.special === "roll_npc_party") {
        const p = await rollNpcPartyData();
        partyBox = `
          <div class="nested-box">
            <strong>Greedy Rival NPC Party (${escapeHtml(p.origin)}, ${p.members.length} members):</strong>
            <ul class="gen-list">${p.members.map(m => `<li><strong>${escapeHtml(m.role)}:</strong> ${escapeHtml(m.pkg)}</li>`).join("")}</ul>
          </div>`;
        partyCopy = `\n- Rival Party (${p.origin}): ` + p.members.map(m => m.role).join(", ");
      }

      const locLabel = isYC ? "Yellow City" : "Hundred Kingdoms / Oligarchies";
      const title = `${col.text} — ${type.text}`;
      const copyText = `Collector (${locLabel}): ${title}\n- Looks for: ${looksFor.text}\n- Special: ${special.text}${partyCopy}`;
      const bodyHtml = `
        <div class="kv-grid">
          <div class="kv-item"><div class="kv-label">Collector</div><div class="kv-val"><strong>${escapeHtml(col.text)}</strong></div></div>
          <div class="kv-item"><div class="kv-label">Type</div><div class="kv-val">${escapeHtml(type.text)}</div></div>
          <div class="kv-item"><div class="kv-label">Looks For</div><div class="kv-val"><strong>${escapeHtml(looksFor.text)}</strong></div></div>
          <div class="kv-item"><div class="kv-label">Special</div><div class="kv-val">${escapeHtml(special.text)}</div></div>
        </div>
        ${partyBox}
      `;
      return { kind: `Appendix O • ${locLabel}`, title, bodyHtml, copyText };
    }
  }

  // 4.12 RANDOM ENCOUNTERS (Appendix Q)
  async function rollEncounter() {
    const biomeOpt = state.genOptions.encounterBiome || "coast";
    const biome = biomeOpt === "random"
      ? ENCOUNTER_BIOMES[randInt(0, ENCOUNTER_BIOMES.length - 1)]
      : ENCOUNTER_BIOMES.find(b => b.id === biomeOpt) || ENCOUNTER_BIOMES[0];

    const compCount = state.genOptions.encounterComplications !== undefined
      ? parseInt(state.genOptions.encounterComplications, 10)
      : 1;

    const rows = await loadCSV(biome.file);
    const enc = pickWeighted(rows, "encounter").row.encounter;
    const loc = biome.hasLoc ? (pickWeighted(rows, "location")?.row.location || "") : "";

    const comps = [];
    let thirdParty = null;
    for (let i = 0; i < compCount; i++) {
      const c = pickWeighted(rows, "complication").row.complication;
      comps.push(c);
      if (c.toLowerCase().includes("third party involvement")) {
        thirdParty = pickWeighted(rows, "encounter").row.encounter;
      }
    }

    const title = enc;
    const copyLines = [
      `Encounter (${biome.label}): ${enc}`,
      loc ? `- Location: ${loc}` : null,
      comps.length ? `- Complication(s): ${comps.join("; ")}` : null,
      thirdParty ? `- Third Party Rolled: ${thirdParty}` : null
    ].filter(Boolean);

    const bodyHtml = `
      <div class="kv-grid">
        <div class="kv-item"><div class="kv-label">Encounter</div><div class="kv-val"><strong>${escapeHtml(enc)}</strong></div></div>
        ${loc ? `<div class="kv-item"><div class="kv-label">Location</div><div class="kv-val">${escapeHtml(loc)}</div></div>` : ""}
        ${comps.length ? `
          <div class="kv-item" style="grid-column: 1 / -1;">
            <div class="kv-label">Complication${comps.length > 1 ? "s" : ""}</div>
            <div class="kv-val">${comps.map(c => escapeHtml(c)).join("<br/>")}</div>
          </div>` : ""}
      </div>
      ${thirdParty ? `<div class="nested-box"><strong>Third Party Involvement (Extra Encounter Roll):</strong> ${escapeHtml(thirdParty)}</div>` : ""}
    `;
    return { kind: `Appendix Q • ${biome.label}`, title, bodyHtml, copyText: copyLines.join("\n") };
  }

  // 4.13 MAGICAL TATTOOS (Appendix K)
  async function rollTattoo() {
    const tat = await genPick("magical_tattoos.csv");
    const effResolved = resolveInlineDice(tat.effect);
    const title = `${tat.text} Tattoo`;
    const copyText = `Magical Tattoo: ${tat.text}\n- Effect: ${effResolved}\n- Rules: 1-in-6 chance to trigger when invoked (lasts until task completes; if it fails on first attempt, it won't trigger for that task). CON check during tattooing or debilitated (App. A). Max 1 per limb, chest, and back.`;
    const bodyHtml = `
      <div class="kv-grid">
        <div class="kv-item"><div class="kv-label">Design</div><div class="kv-val"><strong>${escapeHtml(tat.text)}</strong></div></div>
        <div class="kv-item" style="grid-column: 1 / -1;"><div class="kv-label">Effect (1-in-6 on invocation)</div><div class="kv-val">${escapeHtml(effResolved)}</div></div>
      </div>
      <div class="gen-note"><strong>Rules:</strong> 1-in-6 chance to trigger at the start of an action (if it fails on the first attempt, it will not trigger for that task). Tattooing requires a CON check or the recipient is debilitated (App. A). Only 1 magical tattoo functions per limb, plus 1 on chest and 1 on back.</div>
    `;
    return { kind: "Appendix K • Magical Tattoo", title, bodyHtml, copyText };
  }

  // 4.14 TREASURE (Knave 2E Tables + Appendix S Coin Hoard Flavour)
  async function resolveDecoration() {
    const dec = await genPick("treasure_decorations.csv");
    if (dec.text === "Item trait (p. 43)") {
      const extra = await genPick("treasure_traits.csv");
      return `${extra.text} (rolled from Item Traits)`;
    }
    return dec.text;
  }

  async function rollCoinHoard() {
    const shape = await genPick("treasure_shape.csv");
    const thick = await genPick("treasure_thickness.csv");
    const motif = await genPick("treasure_motif.csv");
    const cond = await genPick("treasure_condition.csv");

    let deityNote = "";
    if (motif.special === "roll_deity") {
      const aspect = await rollDeityAspect(Math.random() < 0.5 ? "lowland" : "highland");
      deityNote = ` (Aspect: ${aspect})`;
    }

    const condResolved = resolveInlineDice(cond.text);
    const title = `${shape.text} Coins — ${motif.text}${deityNote}`;
    const copyText = `Coin Hoard Flavour:\n- Shape: ${shape.text}\n- Thickness: ${thick.text}\n- Motif: ${motif.text}${deityNote}\n- Condition: ${condResolved}`;
    const bodyHtml = `
      <div class="kv-grid">
        <div class="kv-item"><div class="kv-label">Shape</div><div class="kv-val"><strong>${escapeHtml(shape.text)}</strong></div></div>
        <div class="kv-item"><div class="kv-label">Thickness</div><div class="kv-val">${escapeHtml(thick.text)}</div></div>
        <div class="kv-item"><div class="kv-label">Motif</div><div class="kv-val"><strong>${escapeHtml(motif.text)}</strong>${escapeHtml(deityNote)}</div></div>
        <div class="kv-item"><div class="kv-label">Condition</div><div class="kv-val">${escapeHtml(condResolved)}</div></div>
      </div>
    `;
    return { kind: "Appendix S • Coin Hoard", title, bodyHtml, copyText };
  }

  async function rollTreasure() {
    const mode = state.genOptions.treasureMode || "treasure";

    if (mode === "coins") {
      return rollCoinHoard();
    }

    if (mode === "weapon") {
      const wpn = await genPick("treasure_weapons.csv");
      const mat = await genPick("treasure_materials.csv");
      const trait = await genPick("treasure_traits.csv");
      const dec = await resolveDecoration();
      const title = `${trait.text} ${mat.text} ${wpn.text}`;
      const copyText = `Treasure (Weapon): ${title}\n- Weapon: ${wpn.text}\n- Material: ${mat.text}\n- Item Trait: ${trait.text}\n- Decoration: ${dec}`;
      const bodyHtml = `
        <div class="kv-grid">
          <div class="kv-item"><div class="kv-label">Weapon</div><div class="kv-val"><strong>${escapeHtml(wpn.text)}</strong></div></div>
          <div class="kv-item"><div class="kv-label">Material</div><div class="kv-val">${escapeHtml(mat.text)}</div></div>
          <div class="kv-item"><div class="kv-label">Item Trait</div><div class="kv-val"><strong>${escapeHtml(trait.text)}</strong></div></div>
          <div class="kv-item"><div class="kv-label">Decoration</div><div class="kv-val">${escapeHtml(dec)}</div></div>
        </div>
      `;
      return { kind: "Treasure • Weapon", title, bodyHtml, copyText };
    }

    if (mode === "garment") {
      const fab = await genPick("treasure_fabrics.csv");
      const dec = await resolveDecoration();
      const trait = await genPick("treasure_traits.csv");
      const title = `${trait.text} ${fab.text} (${dec})`;
      const copyText = `Treasure (Garment / Textile): ${title}\n- Fabric: ${fab.text}\n- Decoration: ${dec}\n- Item Trait: ${trait.text}`;
      const bodyHtml = `
        <div class="kv-grid">
          <div class="kv-item"><div class="kv-label">Fabric</div><div class="kv-val"><strong>${escapeHtml(fab.text)}</strong></div></div>
          <div class="kv-item"><div class="kv-label">Decoration</div><div class="kv-val">${escapeHtml(dec)}</div></div>
          <div class="kv-item"><div class="kv-label">Item Trait</div><div class="kv-val"><strong>${escapeHtml(trait.text)}</strong></div></div>
        </div>
      `;
      return { kind: "Treasure • Garment / Textile", title, bodyHtml, copyText };
    }

    if (mode === "misc") {
      const m = await genPick("treasure_misc.csv");
      let itemText = m.text;
      let matLabel = "Material";
      let matVal = (await genPick("treasure_materials.csv")).text;

      if (m.text === "Tool (p. 39)") {
        itemText = `${(await genPick("treasure_tools.csv")).text} (Tool)`;
      } else if (m.text === "Weapon (p. 43)") {
        itemText = `${(await genPick("treasure_weapons.csv")).text} (Weapon)`;
      } else if (m.text === "Fabric (p. 41)") {
        matLabel = "Fabric";
        matVal = (await genPick("treasure_fabrics.csv")).text;
        itemText = `${matVal} Bolt / Cloth`;
      } else if (m.text === "Material (p. 42)") {
        itemText = `Raw ${matVal}`;
      } else if (m.text === "Treasure (p. 42)") {
        itemText = `${(await genPick("treasure_items.csv")).text} (Treasure)`;
      }

      const trait = await genPick("treasure_traits.csv");
      const title = `${trait.text} ${itemText}`;
      const copyText = `Oddity / Misc. Item: ${title}\n- Item: ${itemText}\n- ${matLabel}: ${matVal}\n- Item Trait: ${trait.text}`;
      const bodyHtml = `
        <div class="kv-grid">
          <div class="kv-item"><div class="kv-label">Item</div><div class="kv-val"><strong>${escapeHtml(itemText)}</strong></div></div>
          <div class="kv-item"><div class="kv-label">${escapeHtml(matLabel)}</div><div class="kv-val">${escapeHtml(matVal)}</div></div>
          <div class="kv-item"><div class="kv-label">Item Trait</div><div class="kv-val"><strong>${escapeHtml(trait.text)}</strong></div></div>
        </div>
      `;
      return { kind: "Treasure • Oddity / Misc.", title, bodyHtml, copyText };
    }

    if (mode === "tool") {
      const tool = await genPick("treasure_tools.csv");
      const trait = await genPick("treasure_traits.csv");
      const title = `${trait.text} ${tool.text}`;
      const copyText = `Tool / Gear: ${title}\n- Tool: ${tool.text}\n- Item Trait: ${trait.text}`;
      const bodyHtml = `
        <div class="kv-grid">
          <div class="kv-item"><div class="kv-label">Tool</div><div class="kv-val"><strong>${escapeHtml(tool.text)}</strong></div></div>
          <div class="kv-item"><div class="kv-label">Item Trait</div><div class="kv-val"><strong>${escapeHtml(trait.text)}</strong></div></div>
        </div>
      `;
      return { kind: "Treasure • Tool / Gear", title, bodyHtml, copyText };
    }

    // Default: "treasure" — Item + Material (or Fabric for textiles) + Item Trait + Decoration
    const item = await genPick("treasure_items.csv");
    const trait = await genPick("treasure_traits.csv");
    const dec = await resolveDecoration();

    let itemName = item.text;
    let matLabel = "Material";
    let matVal = "";

    if (item.kind === "textile") {
      matLabel = "Fabric";
      matVal = (await genPick("treasure_fabrics.csv")).text;
    } else if (item.kind === "weapon_ref") {
      const wpn = await genPick("treasure_weapons.csv");
      itemName = wpn.text;
      matVal = (await genPick("treasure_materials.csv")).text;
    } else if (item.kind === "material_ref") {
      matVal = (await genPick("treasure_materials.csv")).text;
      itemName = `Raw / Worked ${matVal}`;
    } else {
      matVal = (await genPick("treasure_materials.csv")).text;
    }

    const title = item.kind === "material_ref"
      ? `${trait.text} ${itemName}`
      : `${trait.text} ${matVal} ${itemName}`;
    const copyText = `Treasure: ${title}\n- Item: ${itemName}\n- ${matLabel}: ${matVal}\n- Item Trait: ${trait.text}\n- Decoration: ${dec}`;
    const bodyHtml = `
      <div class="kv-grid">
        <div class="kv-item"><div class="kv-label">Treasure</div><div class="kv-val"><strong>${escapeHtml(itemName)}</strong></div></div>
        <div class="kv-item"><div class="kv-label">${escapeHtml(matLabel)}</div><div class="kv-val">${escapeHtml(matVal)}</div></div>
        <div class="kv-item"><div class="kv-label">Item Trait</div><div class="kv-val"><strong>${escapeHtml(trait.text)}</strong></div></div>
        <div class="kv-item"><div class="kv-label">Decoration</div><div class="kv-val">${escapeHtml(dec)}</div></div>
      </div>
    `;
    return { kind: "Treasure", title, bodyHtml, copyText };
  }

  const GENERATOR_RUNNERS = {
    poi: rollPOI,
    poison: rollPoison,
    opium: rollOpium,
    tea: rollTea,
    tattoos: rollTattoo,
    trade: rollTrade,
    fortune: rollFortune,
    ruin: rollRuin,
    deity: rollDeity,
    hireling: rollHireling,
    collector: rollCollector,
    npc_party: rollNpcParty,
    encounters: rollEncounter,
    treasure: rollTreasure
  };

  // =========================================================================
  // 5. CONTEXTUAL GENERATOR OPTIONS UI
  // =========================================================================
  async function renderGeneratorOptions() {
    const wrap = document.getElementById("genOptionsContainer");
    const gid = state.genId;
    let html = "";

    if (gid === "encounters") {
      html = `
        <div class="field">
          <label for="optEncBiome">Biome / Region</label>
          <select id="optEncBiome">
            <option value="random">Random Biome</option>
            ${ENCOUNTER_BIOMES.map(b => `<option value="${b.id}" ${state.genOptions.encounterBiome === b.id ? "selected" : ""}>${escapeHtml(b.label)}</option>`).join("")}
          </select>
        </div>
        <div class="field">
          <label for="optEncComp">Complications</label>
          <select id="optEncComp">
            <option value="0">None (0)</option>
            <option value="1" selected>Standard (1)</option>
            <option value="2">Chaotic (2)</option>
          </select>
        </div>
      `;
    } else if (gid === "collector") {
      html = `
        <div class="field">
          <label for="optColRegion">Region</label>
          <select id="optColRegion">
            <option value="yellow_city">Yellow City</option>
            <option value="hundred_kingdoms">Hundred Kingdoms / Oligarchies</option>
            <option value="wilderness">Lamarakh, Druk Yul, or Làhàg (Agents)</option>
            <option value="random">Random Region</option>
          </select>
        </div>
      `;
    } else if (gid === "ruin") {
      html = `
        <div class="field">
          <label for="optRuinType">Locale Type</label>
          <select id="optRuinType">
            <option value="random">Random (Artificial or Natural)</option>
            <option value="artificial">Artificial only</option>
            <option value="natural">Natural only</option>
          </select>
        </div>
        <div class="field">
          <label for="optRuinTwists">Twists</label>
          <select id="optRuinTwists">
            <option value="1d3" selected>Random (1d3)</option>
            <option value="0">None (0)</option>
            <option value="1">1 Twist</option>
            <option value="2">2 Twists</option>
            <option value="3">3 Twists</option>
          </select>
        </div>
      `;
    } else if (gid === "deity") {
      html = `
        <div class="field">
          <label for="optDeityRegion">Regional Aspect</label>
          <select id="optDeityRegion">
            <option value="random">Random Region</option>
            <option value="lowland">Lowland (Yellow City / HK / Lamarakh)</option>
            <option value="highland">Highland (Mountains of the Moon / Sughd)</option>
          </select>
        </div>
      `;
    } else if (gid === "trade") {
      const deps = await loadCSV("data/generators/trade_departure.csv");
      html = `
        <div class="field">
          <label for="optTradeDep">Point of Departure</label>
          <select id="optTradeDep">
            <option value="random">Random Departure</option>
            ${deps.map(d => `<option value="${escapeHtml(d.text)}">${escapeHtml(d.text)}</option>`).join("")}
            <option value="none">No Origin / Bandit Hoard</option>
          </select>
        </div>
        <div class="field">
          <label for="optTradeUnits">Total Cargo Units (1–100)</label>
          <input id="optTradeUnits" type="number" min="1" max="100" value="${state.genOptions.tradeUnits || 10}" />
        </div>
      `;
    } else if (gid === "opium") {
      html = `
        <div class="field">
          <label for="optOpiumEff">Number of Effects</label>
          <select id="optOpiumEff">
            <option value="auto" selected>Random (1d3)</option>
            <option value="1">1 Effect</option>
            <option value="2">2 Effects</option>
            <option value="3">3 Effects</option>
          </select>
        </div>
      `;
    } else if (gid === "treasure") {
      html = `
        <div class="field">
          <label for="optTreasureMode">Treasure Type</label>
          <select id="optTreasureMode">
            <option value="treasure" selected>Valuable Treasure (Item + Material/Fabric + Trait + Decoration)</option>
            <option value="weapon">Weapon (Weapon + Material + Trait + Decoration)</option>
            <option value="garment">Garment / Textile (Fabric + Decoration + Trait)</option>
            <option value="misc">Oddity / Misc. Item (Misc. + Material + Trait)</option>
            <option value="tool">Tool / Gear (Tool + Trait)</option>
            <option value="coins">Coin Hoard Flavour (App. S)</option>
          </select>
        </div>
      `;
    }

    wrap.innerHTML = html;

    // Bind listeners
    const bind = (id, key) => {
      const el = document.getElementById(id);
      if (!el) return;
      state.genOptions[key] = el.value;
      el.addEventListener("change", () => {
        state.genOptions[key] = el.value;
      });
    };
    bind("optEncBiome", "encounterBiome");
    bind("optEncComp", "encounterComplications");
    bind("optColRegion", "collectorRegion");
    bind("optRuinType", "ruinType");
    bind("optRuinTwists", "ruinTwists");
    bind("optDeityRegion", "deityRegion");
    bind("optTradeDep", "tradeDeparture");
    bind("optTradeUnits", "tradeUnits");
    bind("optOpiumEff", "opiumEffects");
    bind("optTreasureMode", "treasureMode");

    // Meta box
    const meta = GENERATOR_META[gid];
    document.getElementById("genMeta").innerHTML = `
      <p><strong>${escapeHtml(meta.title)}</strong></p>
      <p>${escapeHtml(meta.desc)}</p>
      <p><strong>CSV Source(s):</strong> <span class="file-tag">${meta.files.map(f => `data/generators/${escapeHtml(f)}`).join(", ")}</span></p>
    `;
  }

  async function runGeneratorRoll() {
    const runner = GENERATOR_RUNNERS[state.genId];
    const count = Math.max(1, Math.min(10, parseInt(state.genBatchCount, 10) || 1));
    const list = [];
    for (let i = 0; i < count; i++) {
      const res = await runner();
      list.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        ...res
      });
    }
    state.genResults = list;
    renderGeneratorResults(true);
  }

  function renderGeneratorResults(animate = false) {
    const container = document.getElementById("genResultList");
    const meta = GENERATOR_META[state.genId];
    document.getElementById("genResultsTitle").textContent = meta.title;

    if (!state.genResults.length) {
      container.innerHTML = `<p style="color:var(--ink-muted);margin:0;">Press <strong>Roll</strong> to generate.</p>`;
      return;
    }

    container.innerHTML = state.genResults.map(item => {
      const isSaved = state.saved.some(s => s.name === item.title && s.kind === item.kind);
      return `
        <article class="result-card ${animate ? "just-rolled" : ""}">
          <div class="result-top">
            <div>
              <div class="result-kind">${escapeHtml(item.kind)}</div>
              <div class="result-name">${escapeHtml(item.title)}</div>
            </div>
            <div class="result-tools">
              <button class="btn btn-sm" type="button" data-gen-action="copy" data-id="${escapeHtml(item.id)}" title="Copy result">Copy</button>
              <button class="btn btn-sm" type="button" data-gen-action="save" data-id="${escapeHtml(item.id)}" title="${isSaved ? "Pinned" : "Pin favorite"}">${isSaved ? "★" : "☆"}</button>
            </div>
          </div>
          ${item.bodyHtml}
        </article>
      `;
    }).join("");
  }

  // =========================================================================
  // 6. NAME ROLLER RENDERING
  // =========================================================================
  async function runNameRoll() {
    const region = state.regions.find(r => r.id === state.regionId) || state.regions[0];
    const count = Math.max(1, Math.min(10, parseInt(state.batchCount, 10) || 1));
    const list = [];
    for (let i = 0; i < count; i++) {
      if (state.mode === "person") {
        list.push(await rollPerson(region, state.variant));
      } else if (state.mode === "place") {
        list.push(await rollPlace(region));
      } else {
        list.push(await rollPerson(region, state.variant));
        list.push(await rollPlace(region));
      }
    }
    state.nameResults = list;
    renderNameResults(true);
  }

  function renderNameResults(animate = false) {
    const container = document.getElementById("resultList");
    const region = state.regions.find(r => r.id === state.regionId);
    if (!region) return;
    document.getElementById("resultsTitle").textContent = `${region.shortName} Results`;

    if (!state.nameResults.length) {
      container.innerHTML = `<p style="color:var(--ink-muted);margin:0;">Press <strong>Roll</strong> to generate names.</p>`;
      return;
    }

    container.innerHTML = state.nameResults.map(item => {
      const isSaved = state.saved.some(s => s.name === item.name && s.kind === item.kind);
      const breakdown = state.showGlosses
        ? `<div class="breakdown">${item.parts
            .map(p => `<span class="chip"><strong>${escapeHtml(p.text)}</strong>${p.gloss ? ` <span class="gloss">— ${escapeHtml(p.gloss)}</span>` : ""}</span>`)
            .join("")}</div>`
        : "";

      return `
        <article class="result-card ${animate ? "just-rolled" : ""}">
          <div class="result-top">
            <div>
              <div class="result-kind">${escapeHtml(item.kind)}</div>
              <div class="result-name">${escapeHtml(item.name)}</div>
            </div>
            <div class="result-tools">
              <button class="btn btn-sm" type="button" data-action="copy" data-name="${escapeHtml(item.name)}" title="Copy name">Copy</button>
              <button class="btn btn-sm" type="button" data-action="save" data-id="${escapeHtml(item.id)}" title="${isSaved ? "Pinned" : "Pin favorite"}">${isSaved ? "★" : "☆"}</button>
            </div>
          </div>
          ${breakdown}
        </article>
      `;
    }).join("");
  }

  function renderRegionMeta() {
    const region = state.regions.find(r => r.id === state.regionId);
    if (!region) return;
    const files = Object.values(region.tables).map(t => t.file).join(", ");
    document.getElementById("regionMeta").innerHTML = `
      <p><strong>Inspiration:</strong> ${escapeHtml(region.inspiration)}</p>
      <p><strong>Rule:</strong> ${escapeHtml(region.structure)}</p>
      <p><strong>Source Clues:</strong> ${escapeHtml(region.evidence)}</p>
      <p><strong>CSV Files:</strong> <span class="file-tag">${escapeHtml(files)}</span></p>
    `;
  }

  function populateVariantSelect() {
    const sel = document.getElementById("subOptionSelect");
    const opts = getVariantOptions(state.regionId);
    sel.innerHTML = opts.map(o => `<option value="${o.value}">${escapeHtml(o.label)}</option>`).join("");
    state.variant = opts[0].value;
  }

  // =========================================================================
  // 7. BROWSE TABLES TAB (ALL NAME & GENERATOR CSVs WITH LIVE WEIGHTS)
  // =========================================================================
  function getTableGroups() {
    const groups = [];
    for (const r of state.regions) {
      groups.push({
        id: `name:${r.id}`,
        group: "Names & Places",
        label: r.name,
        tables: Object.entries(r.tables).map(([k, t]) => ({
          key: k,
          label: t.label,
          file: t.file,
          primaryCol: "text",
          secondaryCol: "gloss"
        }))
      });
    }

    const genGroups = [
      { id: "gen:poi", label: "Points of Interest", files: [
        { label: "Locations", file: "data/generators/poi_locations.csv" },
        { label: "Structures", file: "data/generators/poi_structures.csv" },
        { label: "Signs", file: "data/generators/poi_signs.csv" },
        { label: "Place Traits", file: "data/generators/poi_traits.csv" }
      ]},
      { id: "gen:poison", label: "Appendix A — Poisons", files: [
        { label: "Method", file: "data/generators/poison_method.csv", sec: "price_mult" },
        { label: "Onset", file: "data/generators/poison_onset.csv", sec: "price_mult" },
        { label: "Effect", file: "data/generators/poison_effect.csv", sec: "price_mult" },
        { label: "Origin", file: "data/generators/poison_origin.csv" },
        { label: "Rarity", file: "data/generators/poison_rarity.csv", sec: "price_mult" },
        { label: "Esoteric Sub-Table", file: "data/generators/poison_esoteric.csv" },
        { label: "Insanity Sub-Table", file: "data/generators/poison_insanity.csv" }
      ]},
      { id: "gen:opium", label: "Appendix B — Opium", files: [
        { label: "Colour", file: "data/generators/opium_colour.csv" },
        { label: "Means of Ingestion", file: "data/generators/opium_ingestion.csv" },
        { label: "Effect Category", file: "data/generators/opium_category.csv" },
        { label: "Depressant", file: "data/generators/opium_depressant.csv", sec: "cost_sp" },
        { label: "Stimulant", file: "data/generators/opium_stimulant.csv", sec: "cost_sp" },
        { label: "Hallucinogen", file: "data/generators/opium_hallucinogen.csv", sec: "cost_sp" },
        { label: "Hallucination Sub-Table", file: "data/generators/opium_hallucination_sub.csv" },
        { label: "Nootropic", file: "data/generators/opium_nootropic.csv", sec: "cost_sp" }
      ]},
      { id: "gen:tea", label: "Appendix C — Specialist Tea", files: [
        { label: "Tea Name — Description", file: "data/generators/tea_name_description.csv" },
        { label: "Tea Name — Type", file: "data/generators/tea_name_type.csv" },
        { label: "Colour", file: "data/generators/tea_colour.csv" },
        { label: "Preparation Method", file: "data/generators/tea_preparation.csv" },
        { label: "Side-Effect", file: "data/generators/tea_effect.csv", sec: "price_mult" },
        { label: "Rarity", file: "data/generators/tea_rarity.csv", sec: "price_mult" }
      ]},
      { id: "gen:trade", label: "Appendix D — Trade", files: [
        { label: "Departure Points", file: "data/generators/trade_departure.csv", sec: "cargo_types" },
        { label: "Needed In (Destination)", file: "data/generators/trade_needed.csv" },
        { label: "Agricultural Products", file: "data/generators/trade_agricultural.csv", sec: "price_display" },
        { label: "Mineral Products", file: "data/generators/trade_mineral.csv", sec: "price_display" },
        { label: "No-Origin Cargo", file: "data/generators/trade_no_origin.csv" }
      ]},
      { id: "gen:fortune", label: "Appendix F — Fortune Telling", files: [
        { label: "Base", file: "data/generators/fortune_base.csv" },
        { label: "Modifier", file: "data/generators/fortune_modifier.csv" },
        { label: "Feeling", file: "data/generators/fortune_feeling.csv" }
      ]},
      { id: "gen:ruin", label: "Appendix I — Ruins & Locales", files: [
        { label: "Artificial Locales", file: "data/generators/ruin_artificial.csv", sec: "notes" },
        { label: "Natural Locales", file: "data/generators/ruin_natural.csv", sec: "notes" },
        { label: "Twists", file: "data/generators/ruin_twist.csv" }
      ]},
      { id: "gen:deity", label: "Appendix L — Deities", files: [
        { label: "Aspect (Lowland / Highland)", file: "data/generators/deity_aspect.csv", pri: "lowland", sec: "highland" },
        { label: "Alignment", file: "data/generators/deity_alignment.csv" },
        { label: "Spheres of Influence", file: "data/generators/deity_sphere.csv" },
        { label: "Sacrificial Rites", file: "data/generators/deity_sacrifice.csv" },
        { label: "Holy Colour", file: "data/generators/deity_colour.csv" },
        { label: "Sex", file: "data/generators/deity_sex.csv" }
      ]},
      { id: "gen:hireling", label: "Appendix M — Hirelings", files: [
        { label: "Names", file: "data/generators/hireling_name.csv" },
        { label: "Weapons & Armour", file: "data/generators/hireling_weapon.csv" },
        { label: "Quirks", file: "data/generators/hireling_quirk.csv" },
        { label: "Possessions", file: "data/generators/hireling_possession.csv" }
      ]},
      { id: "gen:collector", label: "Appendix O — Collectors of Rarities", files: [
        { label: "Yellow City Collectors", file: "data/generators/collector_yc_collector.csv" },
        { label: "Hundred Kingdoms / Oligarchies", file: "data/generators/collector_hk_collector.csv" },
        { label: "Collector Types", file: "data/generators/collector_type.csv" },
        { label: "Looks For", file: "data/generators/collector_looks_for.csv" },
        { label: "City Special", file: "data/generators/collector_city_special.csv" },
        { label: "Wilderness Agents", file: "data/generators/collector_wild_agents.csv" },
        { label: "Wilderness Patrons", file: "data/generators/collector_wild_patron.csv" },
        { label: "Wilderness Special", file: "data/generators/collector_wild_special.csv" }
      ]},
      { id: "gen:npc", label: "Appendix P — NPC Party", files: [
        { label: "Party Origin", file: "data/generators/npc_origin.csv" },
        { label: "Party Members", file: "data/generators/npc_member.csv", sec: "pkg_type" },
        { label: "Fighter Packages", file: "data/generators/npc_pkg_fighter.csv" },
        { label: "Adventurer Packages", file: "data/generators/npc_pkg_adventurer.csv" },
        { label: "Holy Man Packages", file: "data/generators/npc_pkg_holyman.csv" },
        { label: "Magician Packages", file: "data/generators/npc_pkg_magician.csv" }
      ]},
      { id: "gen:encounters", label: "Appendix Q — Random Encounters", files: ENCOUNTER_BIOMES.map(b => ({
        label: b.label,
        file: b.file,
        pri: "encounter",
        sec: b.hasLoc ? "location" : "complication"
      }))},
      { id: "gen:tattoos", label: "Appendix K — Magical Tattoos", files: [
        { label: "Magical Tattoos", file: "data/generators/magical_tattoos.csv", sec: "effect" }
      ]},
      { id: "gen:treasure", label: "Treasure (Knave + App. S Coins)", files: [
        { label: "Treasures", file: "data/generators/treasure_items.csv" },
        { label: "Materials", file: "data/generators/treasure_materials.csv" },
        { label: "Item Traits", file: "data/generators/treasure_traits.csv" },
        { label: "Decorations", file: "data/generators/treasure_decorations.csv" },
        { label: "Fabrics", file: "data/generators/treasure_fabrics.csv" },
        { label: "Weapons", file: "data/generators/treasure_weapons.csv" },
        { label: "Miscellaneous Items", file: "data/generators/treasure_misc.csv" },
        { label: "Tools", file: "data/generators/treasure_tools.csv" },
        { label: "Coin Shape (App. S)", file: "data/generators/treasure_shape.csv" },
        { label: "Coin Thickness (App. S)", file: "data/generators/treasure_thickness.csv" },
        { label: "Coin Motif (App. S)", file: "data/generators/treasure_motif.csv" },
        { label: "Coin Condition (App. S)", file: "data/generators/treasure_condition.csv" }
      ]}
    ];

    for (const g of genGroups) {
      groups.push({
        id: g.id,
        group: "Generators",
        label: g.label,
        tables: g.files.map((f, idx) => ({
          key: `t${idx}`,
          label: f.label,
          file: f.file,
          primaryCol: f.pri || "text",
          secondaryCol: f.sec || ""
        }))
      });
    }
    return groups;
  }

  async function renderTableGroup(groupId, highlightRandom = false) {
    const groups = getTableGroups();
    const grp = groups.find(g => g.id === groupId) || groups[0];
    const grid = document.getElementById("tableGrid");
    grid.innerHTML = `<p style="color:var(--ink-muted);">Loading CSV tables…</p>`;

    const cards = [];
    for (const t of grp.tables) {
      const rows = await loadCSV(t.file);
      const totalWeight = rows.reduce((s, r) => s + parseWeight(r.weight), 0);
      const hiIdx = highlightRandom ? pickWeighted(rows, t.primaryCol)?.idx : -1;

      const rowsHtml = rows.map((r, i) => {
        const w = parseWeight(r.weight);
        const pct = totalWeight > 0 ? ((w / totalWeight) * 100).toFixed(1) : "0.0";
        const sec = t.secondaryCol && r[t.secondaryCol] ? r[t.secondaryCol] : "";
        return `
          <tr class="${hiIdx === i ? "highlight" : ""}">
            <td class="weight-col" title="Weight: ${w} (${pct}%)">w:${w} (${pct}%)</td>
            <td><strong>${escapeHtml(r[t.primaryCol] || "")}</strong></td>
            ${sec ? `<td class="gloss-col">${escapeHtml(sec)}</td>` : ""}
          </tr>
        `;
      }).join("");

      cards.push(`
        <article class="d20-table-card">
          <header>
            <div>
              <h3>${escapeHtml(t.label)}</h3>
              <div class="file-tag">${escapeHtml(t.file)}</div>
            </div>
            <span class="chip" style="font-size:0.72rem;"><span class="die">${rows.length} rows</span></span>
          </header>
          <table class="d20"><tbody>${rowsHtml}</tbody></table>
        </article>
      `);
    }
    grid.innerHTML = cards.join("");
  }

  // =========================================================================
  // 8. SHARED FAVORITES, TRADE TONGUE LAB, DOCS, THEME & TOAST
  // =========================================================================
  function loadSaved() {
    try { return JSON.parse(localStorage.getItem("ys-saved-items") || "[]"); }
    catch { return []; }
  }

  function persistSaved() {
    try { localStorage.setItem("ys-saved-items", JSON.stringify(state.saved)); }
    catch {}
  }

  function renderSaved() {
    const html = !state.saved.length
      ? `<p style="font-size:0.84rem;color:var(--ink-muted);margin:0;">No pinned favorites yet.</p>`
      : state.saved.map((item, idx) => `
          <div class="mini-item">
            <div>
              <strong>${escapeHtml(item.name)}</strong>
              <div class="mini-meta">${escapeHtml(item.kind)}</div>
            </div>
            <div style="display:flex;gap:0.25rem;">
              <button class="btn btn-sm btn-ghost" type="button" data-copy-saved="${idx}">Copy</button>
              <button class="btn btn-sm btn-ghost" type="button" data-remove-saved="${idx}">✕</button>
            </div>
          </div>
        `).join("");

    document.getElementById("savedList").innerHTML = html;
    document.getElementById("savedList2").innerHTML = html;
  }

  function togglePin(name, kind, copyText) {
    const exists = state.saved.findIndex(s => s.name === name && s.kind === kind);
    if (exists >= 0) {
      state.saved.splice(exists, 1);
      showToast("Removed from favorites");
    } else {
      state.saved.unshift({ name, kind, copyText: copyText || name });
      showToast("Pinned to favorites");
    }
    persistSaved();
    renderSaved();
    renderNameResults(false);
    renderGeneratorResults(false);
  }

  function renderTradeTongueReference() {
    document.getElementById("ttConsonantTable").innerHTML =
      `<tbody>${state.tradeTongue.consonants.map((c, i) => `
        <tr><td class="roll-col">${i + 1}</td><td><strong><code>${escapeHtml(c.sym)}</code></strong></td><td class="gloss-col">${escapeHtml(c.pron)}</td></tr>
      `).join("")}</tbody>`;

    document.getElementById("ttVowelTable").innerHTML =
      `<tbody>${state.tradeTongue.vowels.map((v, i) => `
        <tr><td class="roll-col">${i + 1}</td><td><strong><code>${escapeHtml(v.short)}</code> / <code>${escapeHtml(v.long)}</code> (${escapeHtml(v.alt)})</strong></td><td class="gloss-col">Spanish-like purity</td></tr>
      `).join("")}</tbody>`;
  }

  function runTradeTongueLab() {
    const syl = parseInt(document.getElementById("ttSyllables").value, 10) || 3;
    const harm = document.getElementById("ttHarmony").value;
    const spell = document.getElementById("ttSpelling").value;
    const res = generateTradeTongueWord(syl, harm, spell);
    document.getElementById("ttWord").textContent = res.word;
    document.getElementById("ttHarmonyBadge").textContent = res.harmonyLabel;
    document.getElementById("ttSyllableBreakdown").innerHTML = res.parts
      .map((p, idx) => `<span class="chip"><span class="die">S${idx + 1}</span> <strong>${escapeHtml(p.syl)}</strong></span>`)
      .join("");
  }

  function renderDocs() {
    document.getElementById("docsGrid").innerHTML = state.regions.map(r => `
      <article class="doc-card">
        <h3>${escapeHtml(r.name)}</h3>
        <p><strong>Real-World Inspiration:</strong> ${escapeHtml(r.inspiration)}</p>
        <p><strong>Naming Structure:</strong> ${escapeHtml(r.structure)}</p>
        <p><strong>Canonical Evidence:</strong> ${escapeHtml(r.evidence)}</p>
      </article>
    `).join("");
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 1800);
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => showToast("Copied to clipboard"));
    } else {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      showToast("Copied to clipboard");
    }
  }

  function initTheme() {
    const saved = localStorage.getItem("ys-theme");
    const btn = document.getElementById("themeToggle");
    if (saved === "twilight") {
      document.documentElement.setAttribute("data-theme", "twilight");
      btn.textContent = "Parchment Mode";
    }
    btn.addEventListener("click", () => {
      const isDark = document.documentElement.getAttribute("data-theme") === "twilight";
      if (isDark) {
        document.documentElement.removeAttribute("data-theme");
        localStorage.setItem("ys-theme", "parchment");
        btn.textContent = "Twilight Mode";
      } else {
        document.documentElement.setAttribute("data-theme", "twilight");
        localStorage.setItem("ys-theme", "twilight");
        btn.textContent = "Parchment Mode";
      }
    });
  }

  // =========================================================================
  // 9. BOOTSTRAP
  // =========================================================================
  async function init() {
    initTheme();

    try {
      const [regData, ttC, ttV] = await Promise.all([
        loadJSON("data/names/regions.json"),
        loadCSV("data/names/trade_tongue_consonants.csv"),
        loadCSV("data/names/trade_tongue_vowels.csv")
      ]);
      state.regions = regData.regions;
      state.tradeTongue = { consonants: ttC, vowels: ttV };
      state.regionId = state.regions[0].id;
    } catch (err) {
      const banner = document.getElementById("loadErrorBanner");
      banner.hidden = false;
      banner.innerHTML = `<strong>Could not load CSV/JSON data files:</strong> ${escapeHtml(err.message)}. If opening locally, run <code>python -m http.server</code> in this folder (browsers block <code>fetch()</code> over <code>file://</code>).`;
      return;
    }

    // Region dropdown
    const rSel = document.getElementById("regionSelect");
    rSel.innerHTML = state.regions.map(r => `<option value="${r.id}">${escapeHtml(r.name)}</option>`).join("");
    rSel.addEventListener("change", () => {
      state.regionId = rSel.value;
      populateVariantSelect();
      renderRegionMeta();
      runNameRoll();
    });

    document.getElementById("subOptionSelect").addEventListener("change", e => {
      state.variant = e.target.value;
    });

    document.getElementById("batchCount").addEventListener("change", e => {
      state.batchCount = Math.max(1, Math.min(10, parseInt(e.target.value, 10) || 1));
      e.target.value = state.batchCount;
    });

    document.getElementById("showGlosses").addEventListener("change", e => {
      state.showGlosses = e.target.checked;
      renderNameResults(false);
    });

    document.querySelectorAll("#modeSelect button").forEach(btn => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#modeSelect button").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        state.mode = btn.dataset.mode;
        runNameRoll();
      });
    });

    document.getElementById("rollBtn").addEventListener("click", runNameRoll);
    document.getElementById("copyAllBtn").addEventListener("click", () => {
      const txt = state.nameResults.map(r => `${r.name} (${r.kind})`).join("\n");
      if (txt) copyText(txt);
    });

    document.getElementById("resultList").addEventListener("click", e => {
      const btn = e.target.closest("button");
      if (!btn) return;
      if (btn.dataset.action === "copy") {
        copyText(btn.dataset.name);
      } else if (btn.dataset.action === "save") {
        const item = state.nameResults.find(r => r.id === btn.dataset.id);
        if (item) togglePin(item.name, item.kind, `${item.name} (${item.kind})`);
      }
    });

    // Generators tab
    const gSel = document.getElementById("genSelect");
    gSel.addEventListener("change", async () => {
      state.genId = gSel.value;
      await renderGeneratorOptions();
      await runGeneratorRoll();
    });

    document.getElementById("genBatchCount").addEventListener("change", e => {
      state.genBatchCount = Math.max(1, Math.min(10, parseInt(e.target.value, 10) || 1));
      e.target.value = state.genBatchCount;
    });

    document.getElementById("genRollBtn").addEventListener("click", runGeneratorRoll);
    document.getElementById("genCopyAllBtn").addEventListener("click", () => {
      const txt = state.genResults.map(r => r.copyText).join("\n\n---\n\n");
      if (txt) copyText(txt);
    });

    document.getElementById("genResultList").addEventListener("click", e => {
      const btn = e.target.closest("button");
      if (!btn) return;
      const item = state.genResults.find(r => r.id === btn.dataset.id);
      if (!item) return;
      if (btn.dataset.genAction === "copy") {
        copyText(item.copyText);
      } else if (btn.dataset.genAction === "save") {
        togglePin(item.title, item.kind, item.copyText);
      }
    });

    // Saved lists (both tabs)
    const bindSavedList = (listId, clearId) => {
      document.getElementById(listId).addEventListener("click", e => {
        const btn = e.target.closest("button");
        if (!btn) return;
        if (btn.dataset.copySaved !== undefined) {
          const item = state.saved[parseInt(btn.dataset.copySaved, 10)];
          if (item) copyText(item.copyText || item.name);
        } else if (btn.dataset.removeSaved !== undefined) {
          state.saved.splice(parseInt(btn.dataset.removeSaved, 10), 1);
          persistSaved();
          renderSaved();
          renderNameResults(false);
          renderGeneratorResults(false);
        }
      });
      document.getElementById(clearId).addEventListener("click", () => {
        state.saved = [];
        persistSaved();
        renderSaved();
        renderNameResults(false);
        renderGeneratorResults(false);
      });
    };
    bindSavedList("savedList", "clearSavedBtn");
    bindSavedList("savedList2", "clearSavedBtn2");

    // Browse Tables tab
    const tgSel = document.getElementById("tableGroupSelect");
    const groups = getTableGroups();
    const byCat = { "Names & Places": [], "Generators": [] };
    groups.forEach(g => byCat[g.group].push(g));
    tgSel.innerHTML = Object.entries(byCat).map(([cat, list]) =>
      `<optgroup label="${escapeHtml(cat)}">${list.map(g => `<option value="${escapeHtml(g.id)}">${escapeHtml(g.label)}</option>`).join("")}</optgroup>`
    ).join("");
    tgSel.addEventListener("change", () => renderTableGroup(tgSel.value, false));
    document.getElementById("rollGroupTablesBtn").addEventListener("click", () => {
      renderTableGroup(tgSel.value, true);
      showToast("Highlighted random weighted rolls");
    });

    // Tabs
    document.querySelectorAll(".tab-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".tab-btn").forEach(b => {
          b.classList.remove("active");
          b.setAttribute("aria-selected", "false");
        });
        document.querySelectorAll(".tab-panel").forEach(p => p.classList.remove("active"));
        btn.classList.add("active");
        btn.setAttribute("aria-selected", "true");
        document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");
      });
    });

    // Trade Tongue Lab
    document.getElementById("ttRollBtn").addEventListener("click", runTradeTongueLab);
    document.getElementById("ttCopyBtn").addEventListener("click", () => {
      copyText(document.getElementById("ttWord").textContent);
    });
    renderTradeTongueReference();
    runTradeTongueLab();

    // Initial render
    populateVariantSelect();
    renderRegionMeta();
    renderSaved();
    renderDocs();
    await runNameRoll();
    await renderGeneratorOptions();
    await runGeneratorRoll();
    await renderTableGroup(groups[0].id, false);
  }

  document.addEventListener("DOMContentLoaded", init);
})();
