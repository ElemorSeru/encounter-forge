# Encounter Forge - Public API

Other Foundry VTT modules can call Encounter Forge to open the generation dialog or generate creatures directly, without any UI interaction required.

The API is available after the `ready` hook fires.

---

## Checking availability

Always check that the module is active and the API is loaded before calling it.

```js
const ef = game.modules.get("encounter-forge");
if (!ef?.active || !ef.api) return;
```

---

## Methods

### `openDialog()`

Opens the Encounter Forge generation dialog. The GM fills in the fields and clicks Generate. If the dialog is already open, it's brought to the front with the GM's values kept.

```js
const ef = game.modules.get("encounter-forge");
if (ef?.active && ef.api) {
  ef.api.openDialog();
}
```

---

### `openDialogFor(overrides)`

Opens the same dialog, pre-configured for "generate one named NPC for me" use cases - e.g. a "Create Token" button that should populate name/portrait/token image and only ever generate a single creature. Returns a Promise that resolves with the `generate()` result (an Actor array, same shape as below) once the GM clicks Generate, or `null` if they close the dialog without generating.

```js
const ef = game.modules.get("encounter-forge");
if (ef?.active && ef.api) {
  const actors = await ef.api.openDialogFor({
    name: "Bandit Captain Vex",
    img: "modules/lore-reference-board/art/bandit-captain-vex.webp",
    tokenImg: "modules/lore-reference-board/tokens/bandit-captain-vex.webp",
    lockEnemyCount: true,
    enemyCount: 1
  });

  if (actors) {
    // GM generated - actors[0] is the created NPC actor
  } else {
    // GM closed the dialog without generating
  }
}
```

#### Overrides

| Field | Type | Description |
|---|---|---|
| `name` | string | Pre-fills an editable **Name** field at the top of the dialog. The GM can adjust it before generating. |
| `img` | string | Actor portrait path. Applied silently when the actor is created - no field is shown for it. |
| `tokenImg` | string | Token image path. Applied silently when the actor is created - no field is shown for it. |
| `lockEnemyCount` | boolean | Disables the Number of Enemies field. |
| `enemyCount` | number | 1-10. The value Number of Enemies is locked to when `lockEnemyCount` is true. |

All fields are optional - `openDialogFor()` or `openDialogFor(null)` shows the same dialog as `openDialog()` with no extra fields, but always opens a fresh one so its promise can resolve. If `lockEnemyCount` is true and `enemyCount` is greater than 1, the Solo Boss toggle is hidden, since Solo always forces a single enemy. A locked count gets no crowd question, so every enemy is built at full strength. The GM's saved "last used values" are left untouched whenever overrides are passed.

Only one generator dialog is open at a time. If one is already open, including one another call opened, it's closed first and that call resolves with `null`, so every caller gets an answer.

---

### `generate(options, controls)`

Generates one or more creatures without opening the dialog. Generation notifications still appear. Returns a Promise that resolves to an array of the created Actor documents.

```js
const ef = game.modules.get("encounter-forge");
if (ef?.active && ef.api) {
  const actors = await ef.api.generate({
    playerCount: 4,
    playerLevel: 5,
    enemyCount: 2,
    difficulty: "hard",
    theme: "undead",
    name: "The Pale Warden",
    img: "modules/my-module/art/pale-warden.webp",
    tokenImg: "modules/my-module/tokens/pale-warden-token.webp"
  });
}
```

#### Options

| Field | Type | Default | Description |
|---|---|---|---|
| `playerCount` | number | `4` | Number of players in the party (1-10) |
| `playerLevel` | number | `1` | Average player level (1-20) |
| `enemyCount` | number | `1` | Number of creatures to generate (1-10, or 1-20 with `crowd: "minions"`) |
| `difficulty` | string | `"medium"` | Encounter difficulty: `"easy"`, `"medium"`, `"hard"`, or `"deadly"` |
| `rounds` | number | `3` | Fight length in rounds (1-10) |
| `matching` | boolean | `false` | Builds 4 or more enemies as 2 or 3 kinds that share a stat block and art |
| `crowd` | string | `"full"` | `"minions"` builds the enemies past what the fight holds as minions. `"full"` builds every enemy at full strength, up to 10. Ignored for a Solo Boss. |
| `mobs` | number | `0` | With `crowd: "minions"`, puts the minions in this many mobs, split as evenly as possible with the extra members in the first mobs. `0` gives each minion its own actor. More groups than minions makes a mob of 1 each. |
| `theme` | string | `"any"` | Creature theme hint. See valid values below. |
| `name` | string | *(procedural)* | Override the generated name. If omitted, a name is generated from the descriptor pool. When generating multiple enemies, all creatures share this name, except minions and mobs, which keep their own generated name with a number. |
| `img` | string | `"icons/svg/mystery-man.svg"` | Path to the actor portrait shown on the character sheet. Accepts any Foundry-accessible file path. |
| `tokenImg` | string | *(same as img)* | Path to the token texture used when the actor is dragged to a scene. If omitted, Foundry uses its default token image. |

All fields are optional. Omitted fields use their defaults.

The returned array also carries `budgetFeasible`, `minions`, `mobs`, `solo` (true for a Solo Boss) and, with selected characters, `tuning`. `budgetFeasible` is false when the enemies don't fit the fight length and difficulty, or the test fights ended far off. `minions` counts the minions, every member of a mob included, and `mobs` counts the mob actors. Every row in `results` has the actor's `id`, each minion's and mob's row has `minion: true`, and a mob's row has `mob` set to the members it started with. An enemy with Call of the Kin is followed by one row for its kin, with `kin: 2` and a `profile` for both kin together. The kin's actor isn't in the returned array, since they aren't on the field until they're called. A Solo Boss whose type is undead or humanoid is followed by one row for the minions its change at half HP places, with `summons` set to how many it places each time and `stages` to 2 when it happens again at a quarter HP. That actor isn't in the returned array either, and its minions aren't counted in `minions` or the group totals, since they come out of the boss's own budget. Minions always have 1 HP, and a mob has 1 HP a member. A mob's attack damage is a formula on its HP (`3 * @attributes.hp.value` for 3 a member), and its `system.details.type.swarm` is set to its size.

Every requested enemy's `cr` is a label for the fight: its share of the 2024 encounter XP for the difficulty, a minion's a quarter of that and a mob's a quarter for each member. Its AC, proficiency and saves come from the CR it was built at, its share of a Medium fight for the party's level, so they don't change with difficulty. A Solo Boss's `cr` is its label in the same way, and its defenses come from the party's level. No save DC is more than 2 over the DMG's for the build CR.

A Solo Boss's sheet carries what its changes need in `flags["encounter-forge"].boss`: `level`, `shift` (`key`, `stages` and the numbers it uses in `values`), `lastStand` from level 11 with its signature's name, and for Mind Fracture the stun's item data in `shiftItems`. Its signature item has `flags["encounter-forge"].bossRole: "signature"`, and its minion actor has `flags["encounter-forge"].summonOf` set to the boss actor's id. Treat these as read-only.

The `balancePreview` option and both playtest settings were retired. Passing `balancePreview` logs a console warning and is otherwise ignored. For integrations that still read them, the array and both hooks keep `balancePreview: false` and `estimation: null`, and the hooks also send `dprFirst: false`.

#### Generation controls

The optional second argument accepts `signal` (AbortSignal), `onProgress` (callback) and `fit` (boolean, default true). Set `fit: false` to skip the test fights with selected characters, so the enemies are sized from the balance table only.

Progress receives `{ phase: "creating", completed, total }` as each NPC is created. The count includes minions, one per mob with mobs, and leaves out the kin of an enemy with Call of the Kin.

Cancellation rejects with an `AbortError` after deleting the NPCs and companions created by that request. A deletion failure rejects with that error instead. The generator dialog keeps Cancel available while working and prevents duplicate submissions.

#### Test fight result

With `calibrate: true` and selected `partyActorIds`, generation plays test fights between those characters and the enemies before creating any NPCs, unless `fit` is false. The returned array and the `encounterForge.encounterComplete` hook then include `tuning`.

| Field | Meaning |
|---|---|
| `status` | `tuned` when the test fights ran, or `unavailable` when they couldn't. |
| `reason` | Why the test fights couldn't run, when `status` is `unavailable`. |
| `hp`, `dpr` | Multipliers applied to the balance table's HP and damage budget. |
| `measured` | What the kept batch of fights found: `length` (average rounds, counted on the fights the party won), `drops` and `wipes` (share of fights where someone dropped, or the whole party did) and `fights`. |
| `target` | The share of fights with a drop the difficulty aimed for. |
| `missed` | True when the best fit still ended far off: over 2 rounds from the length it aimed for (Fight Length, or a round more for a Solo Boss), a drop share over 25 points from its target, or the whole party down in over 10% of fights. `budgetFeasible` is false then. |
| `fitted` | Only when Combat Intensity Calibration isn't 0. The fights before the intensity shift, while `measured` is after it. |
| `unmodeled` | Names of selected characters with at least one item, feature or effect the test fights don't read. Class, subclass, species and feat items all count, so in practice every selected character is listed. It doesn't mean a character's damage was left out. |
| `steps`, `ms`, `history` | Batches run, time taken, and every batch's multipliers and results. |

The test fights use the selected characters' current HP, AC, saves, resistances, prepared attacks, spells and healing, and remaining spell slots and uses. They leave out damage a class feature adds to an attack (Sneak Attack, Divine Smite), Action Surge, weapon masteries, reactions like Shield, spells that leave an effect or need concentration, and buffs that aren't active yet. An area counts as one target on both sides, except a Solo Boss's area option at two, enemy auras don't go off, a legendary action is only played when it attacks or deals damage, and an enemy with Call of the Kin has its two kin in the fight from the first round. A Solo Boss's change at half HP and its Last Stand are played, except Wrath's flight, and the burning ground and the aura reach the characters who fight in melee. Treat `measured` as an estimate, lowest for parties that lean on those. A dnd5e version without a known damage rounding rule reports `unavailable`, and the enemies keep the table budget.

#### Valid theme values

| Value | Description |
|---|---|
| `"any"` | No theme constraint. The creature type is Monstrosity |
| `"beast"` | Natural predator or animal |
| `"undead"` | Undead creature |
| `"aberration"` | Alien or mind-bending entity |
| `"humanoid"` | Humanoid combatant |
| `"elemental"` | Elemental creature |
| `"fiend"` | Devil, demon, or fiendish creature |
| `"fey"` | Fey creature |
| `"construct"` | Constructed or mechanical creature |
| `"dragon"` | Draconic creature |
| `"monstrosity"` | Unnatural predator that doesn't fit the other types |

---

### `exportCustomContent()`

Returns the world's custom content pool (traits/actions/spells added via the Custom Content manager) as a plain, JSON-serializable object. Synchronous and read-only.

```js
const ef = game.modules.get("encounter-forge");
if (ef?.active && ef.api) {
  const pack = ef.api.exportCustomContent();
  // pack = { encounterForgeCustomContent: true, formatVersion: 1, exportedAt: "...", data: { traits: [], actions: [], spells: [] } }
}
```

---

### `importCustomContent(payload)`

Merges a content pack (an object shaped like `exportCustomContent()`'s return value, or its downloaded JSON) into this world's custom content pools. Entries are deep-cloned with fresh IDs and appended - existing entries are never overwritten. Returns a Promise resolving to the number of entries imported, and throws if `payload` isn't a valid content pack.

```js
const ef = game.modules.get("encounter-forge");
if (ef?.active && ef.api) {
  const pack = await (await fetch("modules/my-bestiary-pack/encounter-forge-pack.json")).json();
  const imported = await ef.api.importCustomContent(pack);
}
```

---

## Full example with error handling

```js
async function spawnEncounter(playerCount, playerLevel, theme, name, img, tokenImg) {
  const ef = game.modules.get("encounter-forge");

  if (!ef?.active) {
    ui.notifications.warn("Encounter Forge is not installed or enabled.");
    return;
  }

  if (!ef.api) {
    ui.notifications.warn("Encounter Forge API is not ready yet.");
    return;
  }

  const actors = await ef.api.generate({
    playerCount,
    playerLevel,
    enemyCount: 1,
    difficulty: "medium",
    theme,
    name,
    img,
    tokenImg
  });

  return actors;
}
```

---

## Conditional damage resistance

Newly generated Shock-Tolerant Frame and Reinforced Plating features carry transferable ActiveEffects. Their nonmagical attack resistance is separate from unconditional actor resistance. Disabling or deleting the feature effect removes that defense. Existing world actors aren't migrated.

Native attack chat messages provide the activity context automatically. Code applying raw damage must identify the attack when it wants this conditional resistance evaluated:

```js
await target.applyDamage(
  [{ type: "piercing", value: 9, properties: new Set() }],
  { encounterForge: { attack: true, magical: false } }
);
```

Set `magical: true` for a magical attack, or include `"mgc"` in a damage part's properties Set. When using a native damage message, preserve `originatingMessage` instead. Damage with no attack provenance doesn't receive the conditional reduction. Native resistance overrides still apply, and an existing resistance never stacks with this feature.

### Necrotic Anchor HP protection

Newly generated Necrotic Anchor features carry a transferable effect with `flags["encounter-forge"].preventZeroHP`. The protection applies to typed necrotic damage while current HP is positive. It changes the pending HP update to one when the unprotected damage types alone would not exhaust current HP and temporary HP. Damage totals, temporary-HP consumption and native resistance remain intact.

Use native `actor.applyDamage` with typed parts. No attack provenance is required for this protection. Native `ignore: true` bypasses it. To bypass just the floor, pass `{ encounterForge: { ignoreHPFloor: true } }`. Ignoring resistance alone leaves the floor active. Disabling or deleting the generated effect removes the floor, and existing actors are not migrated.

For protected damage, concentration prompts use the full positive damage after defenses, including hits that leave HP unchanged at one. Healing or maximum-HP adjustments in the same packet do not reduce that damage. The system supplies the save DC for its configured rules edition. Its disableConcentration setting is honored; pass dnd5e.concentrationCheck: false in the damage options to suppress the protected application's prompt. The owner rolls the native save and follows that system version's concentration-removal controls.

## Notes

- Only GMs can create actors. Calling `generate()` as a non-GM user will silently produce no results.
- Generated actors are saved permanently to the Actors sidebar and can be dragged to a scene, saved to a compendium, or deleted normally.
- When `generate()` makes a single creature, it opens its sheet and shows a notification with the name and CR. A group's sheets stay closed and there's no notification per actor.
- Hostile creatures' prototype tokens show their name only to owners on hover (`displayName` `OWNER_HOVER`), unless the GM set a default for token names in Foundry's settings.
- When `name` is provided and `enemyCount` is greater than 1, all generated creatures receive the same name. To give each a unique name, call `generate()` once per creature instead.
- Image paths must be accessible from the Foundry server. Paths starting with `modules/`, `worlds/`, or `systems/` are typical. External URLs are not supported.
- This is a quick-reference summary. `generate()` also accepts `solo`, `disposition`, `folder`, `calibrate`, and `partyActorIds`, and the API fires `encounterForge.generationStarted` / `creatureCreated` / `encounterComplete` hooks - see [ENCOUNTER_FORGE_REFERENCE.md](ENCOUNTER_FORGE_REFERENCE.md#public-api) or the [Wiki](WIKI.md#api--integration) for the full set of options, return values, and hook payloads.
