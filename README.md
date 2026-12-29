# GM Tools: Encounter Forge
[![Patreon](https://img.shields.io/badge/Patreon-F96854?style=for-the-badge&logo=patreon&logoColor=white)](https://patreon.com/Elemor)
[![Foundry Version](https://img.shields.io/badge/Foundry-v12--v14-informational?style=for-the-badge)](https://foundryvtt.com)
[![dnd5e Version](https://img.shields.io/badge/dnd5e-4.0%2B-informational?style=for-the-badge)](https://github.com/foundryvtt/dnd5e)
[![Module Version](https://img.shields.io/badge/Version-2.3.0-success?style=for-the-badge)](https://github.com/ElemorSeru/encounter-forge/releases/latest)
<img alt="GitHub Downloads (latest release)" src="https://img.shields.io/github/downloads/ElemorSeru/encounter-forge/latest/module.zip">

**Encounter Forge** is a Foundry VTT (v12-v14) module for D&D 5e that builds brand-new, balanced NPCs on demand, sized to *your* party, not a generic XP table or basic CR.

Instead of pulling a stat block from a compendium and hoping the CR math works out, Encounter Forge assembles a creature from a chassis, traits, actions, and (optionally) spells, then tunes its HP and damage toward the fight length and difficulty you asked for. With Calibrate to Party and selected characters, it also runs quick test fights against those characters' sheets and adjusts the enemies to fit. Tactics, terrain and abilities the test fights don't use can still change the outcome. Read the creature before you run it.

> **Status:** Actively developed. Foundry v12-v14, dnd5e system 4.0+ (verified on 5.3.3 and 6.0.5).

---

## Why Encounter Forge is different
<img width="720" alt="image" src="https://github.com/ElemorSeru/encounter-forge/blob/master/assets/screenshots/EF_MainScreen_Generic.png" />

Most CR generators (and most homebrew stat blocks) work backwards from the Dungeon Master's Guide CR/XP tables: pick a CR, look up its "expected" HP and damage, and build (or pull) a creature around those numbers. The problem is that those tables assume a "standard" party, and most parties aren't standard. A CR 5 monster can be a joke or a TPK depending on who's sitting at the table.

Encounter Forge flips that process around:

1. It estimates **your party's** actual damage output and durability, either generically from player count/level, or (with **Calibrate to Party**) from the real PCs' max HP, levels and classes.
2. It uses your chosen **fight length** in rounds and **difficulty** (Easy/Medium/Hard/Deadly) to compute an **encounter envelope**, the total HP and DPR (Damage Per Round) the enemy side needs, as a whole, so the fight lasts about that long and costs the party what that difficulty implies.
3. It splits that envelope across however many enemies you asked for, or puts it all into one Solo Boss. Each combat role keeps its own share, so a brute gets more HP than an artillery caster.
4. *Then* it picks a CR from the 2024 encounter XP, each enemy's share of a Medium fight for your party's level, to decide what kind of creature this is (its chassis, traits, actions, spell tier, AC and save DCs). The CR on its sheet is its share of the XP for the difficulty you picked. The CR does **not** set the creature's final HP or damage.
5. Finally, it tunes the assembled creature's HP and damage output to hit its slice of the envelope. With selected characters it then plays quick test fights against their sheets and adjusts the group until the fights land on the length and difficulty you set (give or take).

In short: a "Hard" fight with two generated enemies and a "Hard" fight with four generated enemies should both *feel* like a Hard fight for your specific table, just split up differently. That's not something CR-table-driven generators do well enough, because they're matching a number on a chart, not your party, and not by output.

---

## Not an AI generator - and works fully offline

Encounter Forge contains/requires **no AI and no language model.** Every creature is assembled procedurally from local JSON content pools (chassis archetypes, traits, actions, spells, names) using deterministic math you can read in plain JavaScript. There's nothing to configure, no API key, no tokens, and nothing about your world or your party is ever sent anywhere. Generating a creature needs no internet connection at all (other than being online to play obviously). The only network request is the update check, which asks GitHub if there's a newer release. It sends nothing else, and there's no setting to turn it off yet. The difficulty targets are deterministic from the same inputs, and the creature built to hit them varies (actions, traits, etc are randomizes via the pool of said items, so that differs or fights would be boring).

---

## Features
<img width="720" alt="image" src="https://github.com/ElemorSeru/encounter-forge/blob/master/assets/screenshots/EF_MainScreenWParty.png" />

- **Procedural creature assembly** - chassis (combat role), traits (defensive/offensive/passive/movement/senses/reactions/legendary), actions (melee/ranged/special), and spells are drawn from filterable (through code) content pools based on theme, CR tier, and chassis.
- **Encounter envelope balancing** - the whole encounter is sized to the party, fight length and difficulty first, then split across enemies. See [The Math](#the-math) below.
- **Fight Length** - pick how many rounds the fight should last (1-10, 3 by default) and enemy HP and damage are sized around it.
- **Calibrate to Party** - pull real max HP, level and class from your players' actors instead of using generic class-average estimates, then fit the enemies to those characters' sheets with quick test fights.
- **Solo Boss mode** - one creature built to take on the whole party. Its turn, bonus action, reaction and legendary actions grow with the party's level, and the first time it drops to half its HP it changes depending on its type: the dead rise, the ground burns, it splits into doubles. From level 11 it also gets a Last Stand. Encounter Forge can make those changes for you, or post a card for you to apply.
- **Matching Enemies** - build 4 or more enemies as 2 or 3 kinds that share a stat block and art, like 4 soldiers, 3 archers and a captain. Off by default, so each enemy is rolled on its own.
- **Crowds and minions** - ask for more enemies than the fight can hold (up to 20) and the window asks what the rest should be: minions, every enemy at full strength, or leave them out. Like 4e minions they have 1 HP, so any hit drops them, and a weapon hit's leftover damage drops more of them. They're copies of one brute from your theme, numbered 1 to however many you asked for. Or put them in a few mobs instead: each mob is one token with a hit point per member, and makes one attack roll that hits harder the more members are left, so you can have 20 on the map without running 20 turns.
- **Live pre-generation readout** - as you adjust player count, level, enemy count, fight length and difficulty, the dialog shows the projected enemy/party DPR and HP, rounds-to-defeat/threaten, a color-coded outlook (Easy/Manageable/Risky/Dangerous) and the XP budget CR - *before* you generate anything.
- **Combat Intensity Calibration** - a GM-only setting (Module Settings -> Combat Intensity Calibration) that changes how hard enemies hit at every difficulty, on a -3 to +3 scale. Its window charts how much of the party's HP each difficulty's enemies deal over a fight at that step. Leave it at 0 for the standard balance.
- **Post-generation results summary** - after generation, see each creature's actual rolled HP/AC/DPR and CR, plus the group's combined stats versus the party and the same outlook label, now based on real numbers. With selected characters it also says how long the test fights lasted and how often someone dropped. Click a creature to open its sheet.
- **11 themes / creature types** - beast, undead, aberration, humanoid, elemental, fey, fiend, dragon, construct, monstrosity, or "any".
- **6 chassis archetypes** - brute, lurker, skirmisher, controller, artillery, leader; each with its own stat spread, size progression, guaranteed skills, and action/spell affinities.
- **Full Foundry actor integration** - generated NPCs are written as dnd5e actors with stats, skills, senses, resistances/immunities, items (traits, actions, multiattack, spells), and legendary resources fully configured and ready to drop on a scene. Actions that apply conditions (grapple, prone, poisoned, frightened, etc.) include wired Foundry ActiveEffects so you can apply them after rolling.
- **Disposition, folder, and naming controls** - set token disposition, target an actor folder, and override the generated name/portrait/token image. Hostile tokens hide their name from players, unless you've set your own default for token names.
- **Public API + Hooks** - generate creatures from macros or other modules, open a pre-configured dialog for "generate me an NPC for this" workflows, and listen for generation lifecycle hooks. See the [Wiki](docs/WIKI.md) for full API docs and code samples.
- **Remember last used** - the dialog remembers your last settings (per-client), with a one-click reset from module settings.
- **Custom content** - export any feat, weapon, or spell from its item sheet into the trait/action/spell randomization pools, with a 2-column dialog covering CR range, theme tags, chassis affinity, damage, and (for spells) school and tier. **ReSync** re-pulls the latest stats and description from the original item with one click. A **Custom Content** manager (Actors sidebar or module settings) lets you enable/disable, ReSync, or delete entries, and **export/import** your whole custom content pool as a JSON file to share homebrew between worlds. See the [Wiki](docs/WIKI.md) for the full walkthrough.

---

## The Math

This section is a summary, see the [Wiki](docs/WIKI.md) for the full breakdown with worked examples.

### 1. Party estimate

A party estimate is `{ dpr, hp }`:

- **Generic:** derived from player count and average level using per-class DPR curves and a flat HP-per-level model.
- **Calibrated:** derived from the selected player actors' max HP, plus the DPR curve for each one's main class at its level.

### 2. The encounter envelope

The fight length sets how much HP the enemies need, and the difficulty sets how much of the party's HP they should take over the fight:

| Difficulty | Share of party HP | Someone drops in | Outlook    |
|------------|-------------------|------------------|------------|
| Easy       | 15%               | about 3% of fights  | Easy       |
| Medium     | 40%               | about 10% of fights | Manageable |
| Hard       | 65%               | about 40% of fights | Risky      |
| Deadly     | 100%              | about 75% of fights | Dangerous  |

```
groupHP  = party.dpr * rounds * tableHP
groupDPR = party.hp * share / rounds * tableDPR
```

`rounds` is the Fight Length you set. `tableHP` and `tableDPR` come from a balance table built from simulated fights against class-average parties, at levels 1, 5, 11 and 17, 1 to 10 players, 1 to 8 enemies and 2 to 8 rounds, read in between for everything else. They cover what the simple formula misses, like missed attacks and enemies dropping partway through, so the fights land on the length you set and the drop rates above. In those fights the enemies mostly spread their attacks and sometimes all go for the weakest character.

The drop rates are for four or more characters, and smaller parties aim lower. Deadly can land below its rate, since a fit won't let the whole party go down in more than 3% of fights. Both totals are then divided across the enemies to get each creature's HP/DPR target. A **Solo Boss** has its own rows in the table, built for a fight one round longer and a bit harder than a group at the same difficulty.

### 3. Picking a CR

Each enemy is built at its share of a Medium fight's 2024 XP for your party's level, so fewer enemies are each stronger, and the same enemies have the same AC at every difficulty. A Solo Boss is built as a Medium boss for four characters of that level. That CR drives the chassis stat tier, trait/action/spell availability, AC and save DCs, not the creature's final HP or DPR. A save DC is never more than 2 over the DMG's for that CR.

The CR on the sheet is a label for the fight: the enemy's share of the XP for the difficulty you picked, so it can be higher than the CR it was built at.

### 4. Calibration pass

Every generated creature is then tuned to hit its envelope target exactly:

- **HP** is set directly to the target.
- **AC** stays the chassis's for its CR, plus 2 for a Solo Boss.
- **Damage** is tuned in two passes: first an action may be swapped for a same-tier alternative closer to the target DPR, then any remaining gap is closed with a flat damage bonus/penalty spread across the creature's actions. A creature's legendary actions count for what they deal in a round, so its actions and its legendary actions land on the target together.

The result: the pre-generation readout and the post-generation results should track closely, regardless of party size, level, enemy count, or Solo Boss status.

### 5. Test fights (selected characters)

With **Calibrate to Party** and selected characters, Encounter Forge plays quick test fights between those characters and the enemies before creating them. It adjusts the group's HP until the fights last as long as you set, and its damage until someone drops about as often as the difficulty says. The results window tells you what the test fights found.

The test fights use each character's current HP, AC, saves, prepared attacks, spells and healing, and the spell slots and uses they have left. They don't play everything a player would. Damage a class feature adds to an attack (Sneak Attack, Divine Smite), Action Surge, weapon masteries, reactions like Shield, spells that leave an effect or need concentration, and buff spells that aren't already active are left out, and an area spell counts as hitting one enemy. A party that leans on those, like one with a rogue or a paladin, does a lot less damage in the test fights than at a real table, so its fight comes out easier than you asked for. The WIKI lists everything that's left out. If the test fights can't run, the enemies are sized from the table and the results window says so.

### 6. Combat Intensity Calibration (optional)
<img width="340" alt="image" src="https://github.com/ElemorSeru/encounter-forge/blob/master/assets/screenshots/EF_GeneratedResults.png" />
<img width="520" alt="image" src="https://github.com/ElemorSeru/encounter-forge/blob/master/assets/screenshots/EF_ConfigurationSettings.png" />

A world setting (`combatIntensity`, integer -3 to +3, default 0) scales the difficulty's share of party HP before the envelope is computed:

```
adjustedShare = share * (1 + offset * 0.12)
```

Positive offset = enemies built to hit harder. Negative = softer enemies. Enemy HP and the fight length don't change. With selected characters the shift goes on after the test fights, so they don't undo it. Set from **Module Settings -> Combat Intensity Calibration**. Changes take effect immediately for the next generation.

---

## Installation

1. In Foundry's **Add-on Modules** tab, click **Install Module**.
2. Paste the manifest URL:

   ```
   https://github.com/ElemorSeru/encounter-forge/releases/latest/download/module.json
   ```

3. Enable **GM Tools: Encounter Forge** in your world's module list.

Or find it on the Foundry package list: `GM Tools: Encounter Forge`

---

## Quick Start
<img width="300" alt="image" src="https://github.com/ElemorSeru/encounter-forge/blob/master/assets/screenshots/EF_AccessButtons.png" />

1. Open your **Actors** sidebar tab, you'll see a new **Generate** button (wizard hat icon) in the header.
2. Set your party size/level (or enable **Calibrate to Party** and pick actors), pick a difficulty, fight length, theme, and number of enemies.
3. Watch the live readout to see the projected outlook before you commit.
4. Click **Generate**. New NPC actor(s) appear in your Actors directory, ready to drag onto a scene. Dumped into the root, or into a specific folder if you set one in the module settings. When you make a single creature its sheet opens too.
5. Review the results summary to see how the actual creature(s) compare to the initial projection.

---

## Custom Content
<img width="400" alt="image" src="https://github.com/ElemorSeru/encounter-forge/blob/master/assets/screenshots/EF_ItemExport.png" /><img width="400" alt="image" src="https://github.com/ElemorSeru/encounter-forge/blob/master/assets/screenshots/EF_ExportEditScreen.png" />

Add your own homebrew feats, weapons, and spells to the randomization pools without editing JSON:

1. Open a feat, weapon, or spell item's sheet and click the export icon (file with an arrow icon) in the window header (nex to the uuid, close, etc buttons).
2. Fill in the export dialog information: category/type, CR range or spell tier, theme tags, chassis affinity, damage, etc. Hover the info icons next to each field for an explanation of what it affects.
3. Click **Export**. The item is now part of your randomization pools.
4. Edit the original item any time from the **Custom Content** manager, then use **ReSync** (from the same export dialog, or the Custom Content manager) to pull its latest description and stats into the entry.
5. Open the **Custom Content** manager from the Actors sidebar (list icon) or **Module Settings -> Custom Content** to enable/disable, ReSync, or delete entries (and to **Export**/**Import** your whole custom content pool as a JSON file for sharing homebrew between worlds).

See the [Wiki](docs/WIKI.md) for the full field-by-field reference.

---

## For Developers / Module Integrations

Encounter Forge exposes `game.modules.get("encounter-forge").api` with `generate()`, `openDialog()`, and `openDialogFor(overrides)` for generating creatures from your own module, plus `encounterForge.generationStarted`, `encounterForge.creatureCreated`, and `encounterForge.encounterComplete` hooks for reacting to generation.

The API also exposes `exportCustomContent()` and `importCustomContent(payload)`, the same machinery behind the [Custom Content](#custom-content) manager's Export/Import buttons. If your module ships its own bestiary, item pack, or homebrew content, you can bundle an Encounter Forge content pack (JSON) alongside it and call `importCustomContent()` to drop those traits, actions, and spells straight into the randomization pools, no manual setup for the GM. This works well both ways: a lore/compendium module can feed Encounter Forge new content, and Encounter Forge's `openDialogFor()` can hand a freshly generated NPC straight back to that module's UI.

If you're building a module that could pair well with Encounter Forge, feel free to reach out, I'd be happy to help with integration or cross-promote.

Full API reference, options tables, hook payloads, and code samples live in the [Wiki](docs/WIKI.md).

---
## Screenshots
<img width="520" alt="image" src="https://github.com/ElemorSeru/encounter-forge/blob/master/assets/screenshots/EF_Settings.png" />
<img width="400" alt="image" src="https://github.com/ElemorSeru/encounter-forge/blob/master/assets/screenshots/EF_CustomContent.png" />

---

## Translations

Encounter Forge is available in:

- **English**
- **Português (Brasil)**, translated by [Andersants](https://github.com/Andersants)

Each player and GM sees it in whatever language they've picked under **Language Preference** in Foundry's settings.

The `lang` folder also has **Español**, **Français**, **Русский**, **日本語**, **简体中文** and **Հայերեն** files. They're machine translated, so they stay switched off until a native speaker has checked them.

Want it in your language, or spotted a wrong word in one of the machine translations? Copy `lang/en.json` (or the file for your language), fix or translate the text and send it my way through an issue or pull request. Everyone who translates gets credited here. The [Wiki](docs/WIKI.md#adding-a-translation) has a few tips.

---

## Roadmap

- Additional themes, chassis, and content pool expansions.
- Additional system support beyond dnd5e, contingent on interest and feasibility.

Have a feature request or found a balance edge case? Open an issue on GitHub or drop a note on Patreon. See links below.

---

## About

Built and maintained by [Elemor](https://patreon.com/Elemor).

If you find this useful and want to support continued development, the Patreon link above is the best way to do that.

Bug reports and feature requests are welcome via the Issues tab.
