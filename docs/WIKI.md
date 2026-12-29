# Encounter Forge Wiki

This wiki covers how to use the Encounter Forge dialog, how the balancing math works under the hood, what content goes into a generated creature, and how to integrate Encounter Forge with macros or other modules.

## Contents

- [Getting Started](#getting-started)
- [The Generator Dialog Window](#the-generator-dialog-window)
- [Calibrate to Party](#calibrate-to-party)
- [Solo Boss Mode](#solo-boss-mode)
- [Matching Enemies](#matching-enemies)
- [Crowds and Minions](#crowds-and-minions)
  - [Mobs](#mobs)
- [The Results Dialog](#the-results-dialog)
- [How the Math Works](#how-the-math-works)
- [What's in a Generated Creature](#whats-in-a-generated-creature)
- [Custom Content](#custom-content)
- [Settings](#settings)
- [Languages](#languages)
- [Combat Intensity Calibration](#combat-intensity-calibration)
- [API & Integration](#api--integration)
- [Hooks](#hooks)
- [Macro Examples](#macro-examples)

---

## Getting Started

Open the **Actors** sidebar tab as a GM. A **Generate** button (wizard hat icon) appears in the directory header. Click it to open the Encounter Forge dialog. Generated NPCs are written as full Foundry actors directly into your Actors root directory (or a folder you specify), ready to drag onto a scene.

---

## The Generator Dialog Window

The dialog window has every setting for the encounter, in three columns.

**First column:**

| Field | Description |
|---|---|
| **Number of Players** | Number of player characters, 1-10. Used for the generic party estimate. Disabled and filled in from the selection when Calibrate to Party is on with actors selected. |
| **Player Level** | Average player level (1-20). Filled in the same way as Number of Players. |
| **Number of Enemies** | How many creatures to generate, 1-20. Past what the fight can hold, you're asked what to do with the extra enemies, see [Crowds and Minions](#crowds-and-minions). Set to 1 and disabled when Solo Boss is checked. |
| **Solo Boss** | Generates a single boosted creature instead of a group, see [Solo Boss Mode](#solo-boss-mode). |
| **Matching Enemies** | Builds the group from 2 or 3 kinds of enemy that share a stat block, see [Matching Enemies](#matching-enemies). Needs 4 or more enemies. |
| **Creature Theme** | Creature type/flavor filter, see [Themes](#themes). |
| **Token Disposition** | Token disposition for the generated actor(s): Hostile, Neutral, Friendly, or Secret. Players don't see a hostile token's name unless you've changed Foundry's own default for token names. |

**Second column:**

| Field | Description |
|---|---|
| **Name** | Only there when another module opens the window for a named NPC. |
| **Difficulty** | Easy, Medium, Hard, or Deadly. Sets how much the fight costs the party, see [How the Math Works](#how-the-math-works). |
| **Fight Length (Rounds)** | Rounds you want the fight to last, from 1 to 10. Starts at 3. |
| **Calibrate to Party** | Toggles the actor picker below it, see [Calibrate to Party](#calibrate-to-party). |
| **Actor picker** | List of player-owned actors to use as the real party. Only visible (and only affects results) when Calibrate to Party is checked. |

**Third column:**

| Field | Description |
|---|---|
| **Warning** | Says when the enemies don't fit the fight length and difficulty you set, or asks what to do with the enemies past what the fight can hold. |
| **Readout panel** | Live preview of Party DPR / HP, Enemy DPR / HP, Estimated rounds, Outlook and XP budget CR. Updates as you change any field. XP budget CR is the CR the enemies' sheets will show, see [Defenses and the CR on the sheet](#3-defenses-and-the-cr-on-the-sheet). |
| **Cancel / Generate** | Cancel closes the dialog and stops generation. Generate creates the NPCs and opens the [Results Dialog](#the-results-dialog). |

While the NPCs are being made, a turning die over the readout shows the progress. With Foundry's Photosensitivity Mode or your computer's reduce motion setting on, it pulses gently instead of turning.

The dialog remembers your last-used values per client (toggle this off in **Settings**), and a **Reset to Defaults** option is available in the module settings menu if you want to clear that memory.

### Themes

| Theme | Flavor |
|---|---|
| `beast` | Predatory animals, natural hunters |
| `undead` | Reanimated dead, wraiths, vampires |
| `aberration` | Alien intelligences, eldritch entities |
| `humanoid` | Bandits, soldiers, cultists, named NPCs |
| `elemental` | Fire, earth, water, air manifestations |
| `fey` | Fey creatures, tricksters, nature spirits |
| `fiend` | Demons, devils, infernal servants |
| `dragon` | True dragons and draconic creatures |
| `construct` | Golems, automatons, animated objects |
| `monstrosity` | Unnatural predators that don't fit other types |
| `any` | Wildcard, draws from untagged/`any` tagged content across all themes |

---

## Calibrate to Party

Every generation sizes the **whole encounter** to your party using an "encounter envelope" (see [How the Math Works](#how-the-math-works)). By default that envelope is built from a generic estimate based on **Number of Players** and **Player Level**. **Calibrate to Party** builds it from your actual characters instead, and then checks the enemies against them with test fights.

When you check **Calibrate to Party**, an actor picker appears showing every player owned actor (portrait, name, owning player). Check the actors who are actually in the fight:

- The party's `hp` is the sum of those actors' max HP, and its `dpr` comes from each actor's main class (the one with the most levels) on the per-class DPR curves at that actor's level. An actor with no class uses the average of all the class curves.
- **Number of Players** and **Player Level** are filled in from the selection and disabled in the form (with a tooltip explaining why).
- If you uncheck Calibrate, or leave the actor list empty, the envelope falls back to the generic estimate.

### Test fights

With characters selected, Encounter Forge pits them against the enemies it built in a series of quick simulated fights, before creating anything. HP is raised or lowered to hit the fight length, and damage to hit the difficulty's drop rate. It works in batches of fights and stops after a couple of seconds at most. The results window then reports the average length of the test fights and the share of them where a character dropped.

Each character goes in with their current HP and temporary HP, AC, saving throws and resistances, plus whatever prepared attacks, spells and healing they have, limited by the slots and uses left on the sheet. Extra Attack counts on both rules editions, including a 2014 fighter's third and fourth attacks at levels 11 and 20. A party that's already hurt or low on spell slots gets an easier fight. Some things a player would do are left out:

- What a class feature puts on top of a hit isn't counted: Sneak Attack, Divine Smite and the like. For a rogue that's about half its damage.
- Spells that leave an effect on someone or need concentration aren't cast: Ray of Frost, Hex, Hunter's Mark, Spirit Guardians. Plain damage spells and healing are.
- An area spell counts as hitting one enemy, so a Fireball into six enemies is worth one target's damage.
- Action Surge, weapon masteries and reactions like Shield aren't used.
- Buff spells only count once they're active on the sheet, so a Mage Armor cast before the fight counts and one still to be cast doesn't.
- On the enemies' side, an area attack hits one character, auras don't go off, and an effect like a stun always goes on the same character. A legendary action is played when it attacks or deals damage, so Wail of the Forsaken and Vanishing Step aren't. An enemy with Call of the Kin never calls, and its two kin are in the fight from the first round instead. A Solo Boss's area option hits two characters, and its change at half HP and its Last Stand are played, except Wrath's flight. The burning ground and the aura reach the characters who fight in melee.
- Terrain, cover and movement don't come into it.

Because of that, characters who rely on those deal less in the test fights than they would at your table, and their fights can turn out easier than you asked for. It shows most with rogues, paladins and casters who lean on area or concentration spells. Enemies with area attacks or auras can also hit harder at the table than they did in the test fights.

If the test fights can't run, for example on a dnd5e version they don't support, the enemies are sized from the balance table like a generic party and the results window says so.

---

## Solo Boss Mode

Checking **Solo Boss** forces **Number of Enemies** to 1 and builds one creature to take on the whole party. It's planned for a fight one round longer than Fight Length, and a third of the way to the next difficulty, so a Medium boss is a little harder than a Medium group.

### What it gets by level

Every Solo Boss has a bonus action, a reaction and a change at half HP.

| Party level | Its turn | Legendary actions | Also |
|---|---|---|---|
| 1-4 | Two attacks | None at these levels | No Legendary Resistance |
| 5-7 | Two attacks, and it can swap one for its control | 3 uses: Lunge, its control and Advance | Legendary Resistance, one for every two rounds of Fight Length, rounded up |
| 8-10 | Three attacks | The same | The same |
| 11-16 | The same | The area option joins them | Last Stand |
| 17-20 | It can swap two attacks for its control | The same | One more Legendary Resistance, and its change happens again at a quarter HP |

Its signature is an area attack that recharges on a 5 or 6 and starts charged. On a turn it uses its signature, that's in place of its attacks. Lunge, its control and the area option can each be used once a round.

### Defenses and CR

A Solo Boss's AC, proficiency and saves come from the party's level, so they're the same at every difficulty. It's built at the CR of a Medium boss for four characters of that level, with 2 more AC. The CR on its sheet is a label for the fight, from the 2024 encounter XP for that many characters at that difficulty, so it grows with the party. Its save DCs follow the same rule as every enemy's, see [Defenses and the CR on the sheet](#3-defenses-and-the-cr-on-the-sheet).

### Bloodied: its change at half HP

The first time a Solo Boss drops to half its hit points or lower in a fight, it changes. What it does depends on its creature type, and Any counts as a monstrosity. From party level 17 it happens again the first time it drops to a quarter.

| Type | Change | What happens |
|---|---|---|
| Beast | Frenzy | Its speed goes up by 10 feet and it makes one more attack with Multiattack. |
| Undead | The Dead Rise | Risen Dead climb out of the ground beside it, from two at level 1 up to ten, more with a bigger party. They're minions, act right after it, and any hit drops one. |
| Humanoid | Rally | Reinforcements rush in beside it, as many as The Dead Rise. |
| Monstrosity | Molt | It gains temporary hit points equal to a fifth of its hit points, and its signature recharges. |
| Dragon | Wrath | Its signature recharges and it flies at twice its walking speed, when that's faster than its own flying speed. |
| Fiend | Hellfire | The ground within 10 feet of where it stands bursts into flame for the rest of the fight. The fire stays put when it moves. A creature that ends its turn there, other than the boss, takes fire damage. |
| Aberration | Mind Fracture | It gains a stun that deals no damage: a legendary option once a round, or in place of one attack for a leader. From 17 it reaches two creatures after the quarter. |
| Construct | Overdrive | Its AC drops by 2 and it gains one more legendary action use, or one more attack for a leader. |
| Elemental | Surge | For the rest of the fight, a creature that ends its turn within 5 feet of it takes damage of its signature's type. |
| Fey | Mirror Split | Two doubles appear beside it, looking just like it. A double has 1 hit point and vanishes when it takes damage. |

Its sheet has a feature named for its change, like **Bloodied: Molt**, that says what happens. Each change is paid for out of the boss's own HP and damage, so a boss that molts has fewer hit points on its sheet and the fight still runs about as long as Fight Length plus one round.

### Last Stand

From party level 11, the first time a Solo Boss would drop to 0 hit points in a fight it drops to 1 instead, its signature recharges and it regains all its legendary action uses.

### Running it at the table

Changes only happen in a fight: the boss has to be in the combat tracker and the combat has to be started. Setting its HP by hand outside a fight does nothing, and the next fight can set them off again.

The **Solo Boss Automation** setting decides who makes the change:

| Option | What happens |
|---|---|
| **Automatic** | Encounter Forge makes the change as it happens and posts a chat card with **Undo**. |
| **Chat cards** | The chat card waits, and nothing changes until you press **Apply**. A boss with Last Stand drops to 0 and Apply brings it back to 1. |

Only GMs see the cards. Undo takes back what the change added, and Apply on an undone card puts it back. Damage from the burning ground and the aura gets its own card, and its Undo gives back the hit points it took.

When the fight ends, what a change added for the fight goes: the burning ground, the doubles, the stun and the effects on the boss. Minions it called stay on the scene.

A GM has to be connected for any of this to happen. Players never see the cards, only what changes on the scene.

---

## Matching Enemies

With **Matching Enemies** checked, a group of 4 or more is built from 2 or 3 kinds of enemy. Every enemy of a kind shares a stat block, portrait and token, for example four soldiers, three archers and a captain. Each enemy is still its own actor, so the Actors directory and the results window show how many to place.

| Number of Enemies | Kinds |
|---|---|
| 4 | 3 and 1 |
| 5 | 3 and 2 |
| 6-9 | 3 kinds, the biggest first, then a smaller one and a single leader |
| 10 or more | 3 kinds, with 2 leaders |

Unchecked (the default), every enemy gets its own stat block. Either way the group gets the same HP and damage budget. Only one kind can have abilities that take turns away from the party, like a stun, and that's always one of the smaller kinds. That covers area abilities, traits and legendary actions. Spells and what a weapon hit delivers aren't counted.

---

## Crowds and Minions

A fight can only hold so many full enemies: about as many as the party can drop in the rounds you set, and no more than the HP and damage budget leaves room for. When **Number of Enemies** goes past that, you choose what happens to the extra ones:

- **Minions** - the enemies that fit are built as normal and the rest are minions.
- **Full strength** - every enemy at full strength. The fight runs longer and hits harder than you set. Up to 10 enemies can be at full strength.
- **Leave out** - sets Number of Enemies to the number that fits.

With Minions you can ask for up to 20 enemies. The question doesn't come up for a Solo Boss, or when another module has locked the enemy count.

Every minion is a copy of one brute picked from your theme. They share its portrait and token, and are named with a number, like "Shadow Imp 1" to "Shadow Imp 7". The names don't say minion, since players can see token names. A minion has 1 HP at every level, as in 4e, one plain attack with fixed damage, no traits and no spells. Its sheet has a **Minion** feature with the rules:

- **Minion.** It has 1 hit point, so any damage drops it. Misses and successful saves never hurt it, even when they'd normally deal half damage.
- **Overkill.** When a weapon attack drops it, each point of damage left over drops another minion with the same name within the attack's reach or range.

Foundry's normal damage buttons drop the minion that was hit. Overkill is yours to apply: a weapon hit for 6 on a minion drops it and up to 5 more of the same name in reach, so apply 1 damage to each of those. Spells don't carry over. The other thing to watch is a successful save against an effect that deals half damage: apply nothing to a minion. Minions are meant to be weak. Four of them share about the damage budget of one full enemy, so at low levels a minion may hit for 1 damage with a lowered bonus to hit. The results window lists them as Minion where the others show their CR.

The full enemies and the minions are sized together, with test fights when you've selected characters, or from a separate minion table fitted on class-average parties.

**Call of the Kin.** Some enemies built at CR 5 and up can call their kin once per fight, in place of their attacks. Two lesser creatures of its kind, never bigger than it, arrive within 30 feet and act right after the caller. They share one sheet, created next to the caller's and named after it, so place two of its tokens when the ability is used. The caller gives them a third of its HP and damage, half to each, which keeps the fight at the length and difficulty you set.

### Mobs

With **Minions** picked, a **Minions as** choice appears under it:

- **Separate tokens** - every minion gets its own token, as above.
- **Mobs** - the minions go into groups, each one actor with one token. Set **Groups** to how many. The minions are split as evenly as possible and the extra ones go to the first mobs, so 12 minions in 5 groups makes mobs of 3, 3, 2, 2 and 2. One group puts them all in a single mob. The line next to Groups shows the split before you generate.

Mobs are for a big crowd where you don't want to give every creature its own turn. A mob is named after its minions with a number, like "Shadow Imp Mob 1". Its HP is its members, 1 each, and its sheet shows it as a swarm of that creature. In place of the Minion feature it has a **Mob** feature:

- **Mob.** It started with its members at 1 hit point each, so each point of damage drops one. Misses and successful saves never hurt it, even when they'd normally deal half damage.
- **Mob Attack.** It makes one attack roll for the whole mob, and the damage counts every member still standing, so it deals less as members drop.
- **Overkill.** When a weapon attack empties it, each point of damage left over drops a member of another mob with the same name within the attack's reach or range.

Foundry's normal damage buttons handle the mob that was hit. A hit for 3 takes 3 HP, so three members drop, and spell damage takes members the same way. The attack's damage is worked out from the mob's HP when it's rolled: a mob of 5 that deals 2 a member hits for 10, and for 6 once it's down to 3. Overkill is yours to apply, as with separate minions: a weapon hit for 8 on a mob of 3 empties it, so apply the other 5 to the next mob in reach. A successful save against an effect that deals half damage is also yours to catch, so apply nothing to the mob.

One roll for the whole mob deals the same damage on average as a roll for each member, but a hit or a miss swings the whole lot. Mobs get their own test fights when you've selected characters, or their own table fitted on class-average parties, so the fight still aims at the length and difficulty you set. For now a mob's token is the creature's normal size.

---

## The Results Dialog

After generation, a results window lists each created creature (portrait, name, CR, rolled HP, AC, DPR), plus:

- **Party DPR / HP** and **Group DPR / HP** - the party estimate against the generated creatures' combined stats.
- **Estimated rounds** and **Outlook** - the same metrics as the pre-generation readout, now computed from the creatures' actual rolled stats. A crowd with minions shows the length and difficulty it was built for instead, since 1 HP minions take far more hits to clear than their HP suggests.
- With selected characters, the average length of the test fights and the share where a character dropped, or a note that they couldn't run.
- A line saying how many simulated runs the numbers come from, or that they're estimates when there were no test fights. Either way they're a guide, not a promise.
- A warning when the enemies don't fit the fight length and difficulty you set.
- For a Solo Boss, a note that it's built to last a round past Fight Length. The estimated rounds count that round too, here and in the generator window.

Minions show **Minion** in place of their CR, and mobs show how many members they started with, like **Mob of 3**. The kin of an enemy with Call of the Kin are listed under it as **2 called kin**, with the HP and DPR of both together. Click any creature in the list to open its sheet, or press Enter on it. If its sheet is already open it comes to the front. When you generate a single creature its sheet opens as well, while a group's sheets stay closed. **Close** closes the dialog. The NPCs are already in the actor list.

---

## How the Math Works

Encounter Forge separates **what a creature is** from **how much HP and damage it has**. The CR it's built at sets what it is, its AC and its save DCs. Its HP and damage come from the encounter envelope, the calibration pass and, with selected characters, the test fights.

### 1. Party estimate

A party estimate is `{ dpr, hp }`:

- **Generic** (`estimatePartyGeneric`): derived from `playerCount` and `playerLevel` using per-class DPR curves and a flat HP-per-level model, averaged across the party.
- **Calibrated** (`estimatePartyFromActors`): each selected actor's max HP, plus the DPR curve of its main class at its level, or the class average when it has no class item. `derivePartyFromActors` only fills in Players and Level from the selection.

### 2. The encounter envelope

`computeEncounterEnvelope(partyEstimate, difficulty, enemyCount, isSolo, intensityOffset, context, { rounds, level, players })` sizes the **whole** encounter first, then splits it.

The fight length decides the enemies' total HP, and the difficulty decides what share of the party's HP they deal across the whole fight:

| Difficulty | Share of party HP | Target: someone drops | Outlook |
|---|---|---|---|
| Easy | 15% | 3% of fights | Easy |
| Medium | 40% | 10% of fights | Manageable |
| Hard | 65% | 40% of fights | Risky |
| Deadly | 100% | 75% of fights | Dangerous |

```
groupHP  = party.dpr * rounds * fit.hp
groupDPR = party.hp * share / rounds * fit.dpr
```

- `rounds` is **Fight Length (Rounds)**, 1-10.
- `share` is the difficulty's share above, scaled by [Combat Intensity Calibration](#combat-intensity-calibration) when that isn't 0.
- `fit` comes from the balance table (`encounterCalibration` in `encounter-calibration.js`). Each cell was fitted offline with Encounter Forge's combat simulator against class-average parties, so the fights hit the requested length and drop target. The grid covers party levels 1, 5, 11 and 17, 1, 2, 4, 6 and 10 players, 1, 2, 4 and 8 enemies, and 2, 3, 5 and 8 rounds, with separate Solo Boss rows. Anything in between is interpolated.

The drop targets are for four or more characters. A single character aims for 2 / 6 / 25 / 50%, and 2 or 3 characters fall in between. With more than one character a fit won't accept a party wipe in more than 3 fights out of 100 (5 for a Deadly Solo Boss), so Deadly usually lands a bit under its target. In the simulated fights enemies pick their targets at random, and in one fight out of four they all go for the weakest character.

Both totals are divided across the enemies to get **per-creature** `perEnemyHP` / `perEnemyDPR` targets. Each chassis keeps its own proportions inside the group (`allocateHitPoints`, `allocateDamage`), so a brute has more HP than an artillery creature while the group total doesn't change.

Every enemy gets at least 5 HP and 1 DPR. When those minimums would add more than a round, or over a third more damage than asked for, the readout warns that the enemies don't fit. That mostly happens with many enemies against a small, low-level party, which is what [crowds](#crowds-and-minions) are for.

### 3. Defenses and the CR on the sheet

Each enemy is built at a CR worked out from the 2024 encounter XP. Its HP and damage don't change it. That build CR sets:

- its AC, proficiency bonus and saves, from the chassis,
- how many traits and actions it draws and how strong they are,
- which spells it can cast.

A group enemy is built at its share of a Medium fight: the Moderate XP for that many characters of the party's level, split across the enemies, with each minion counting as a quarter of an enemy. Fewer enemies are each stronger, and the same enemies have the same AC at every difficulty. A Solo Boss is built as a Medium boss for four characters of the party's level, so its defenses only change with level.

The CR on the sheet is a label for the fight you asked for: the enemy's share of the XP for the difficulty (Low for Easy, Moderate for Medium, High for Hard and a step past High for Deadly), so the labels in a fight add up to its XP. A minion's label is a quarter of an enemy's and a mob's a quarter for each member. A Solo Boss's label is a third of the way to the next difficulty. The generator shows the label as **XP budget CR**. An enemy's HP and damage are sized to your party and the fight length you set, so they often won't match a book monster of that CR. dnd5e takes a creature's proficiency bonus from the CR on its sheet, so when the label and the build differ, attacks, the spell save DC and skills get a bonus that keeps them at the build's proficiency.

A save DC is 8 + proficiency bonus + an ability modifier (see [Traits](#traits)), and never more than 2 over the DMG's DC for the build CR. High tiers have big ability scores, and without that cap a CR 15 brute's Strength would put its DC 4 over.

### 4. CR Tiers

The build CR is bucketed into 6 tiers, which gate content availability and scaling:

| Tier | CR Range | Prof Bonus |
|---|---|---|
| 1 | 0 - 1 | +2 |
| 2 | 2 - 4 | +2 |
| 3 | 5 - 7 | +3 |
| 4 | 8 - 10 | +3 / +4 |
| 5 | 11 - 13 | +4 / +5 |
| 6 | 14 - 30 | +5 to +9 |

Tier affects: action damage scaling (`damage_tiers.tier1`-`tier6`), number of traits drawn, action count, skill expertise eligibility, size growth, and sense range scaling. The trait-draw CR-adjustment budget is 1 at tier 1-2, 2 at tier 3-4, 3 at tier 5-6.

### 5. Calibration pass

Once the creature's chassis/traits/actions/spells are assembled at its build CR, every creature is tuned to hit its **per-creature envelope target** (`perEnemyHP` / `perEnemyDPR`) before the actor is written:

- **HP** is set directly to the target (rounded, minimum 1), via direct assignment, no formula-based estimate.
- **AC** isn't changed here. It's the chassis's AC for the build CR, plus 2 for a Solo Boss.
- **Damage** is tuned in two passes:
  1. **Action swap** - if the DPR target deviates from the chassis baseline by more than 15%, one action may be swapped for a same-tier, theme/chassis-compatible alternative from the action pool whose DPR is closest to the target (`targetActionTotal`).
  2. **Flat damage bonus** - whatever DPR gap remains is closed by spreading a flat bonus or penalty across the creature's actions (`applyFlatDamageBonus` / `addFlatModifier`), since the action pool's dice tiers alone usually can't hit arbitrary envelope targets.

For a creature with legendary actions, step 2 solves for the action-DPR target so that its actions **and** what its legendary actions deal in a round land on the target *together*. A legendary option counts for its own damage, or for one of the creature's attacks where it allows one.

The result: the pre-generation readout (computed from the envelope) and the post-generation results (computed from the actual creature) should track closely across any combination of party size, level, enemy count, and Solo/non-Solo.

With selected characters, the group's totals are adjusted once more by the [test fights](#test-fights) before this pass runs.

---

## What's in a Generated Creature

### Chassis archetypes

The chassis is the creature's combat role. It determines the base stat spread, size progression, action/spell affinities, and guaranteed skills.

| Chassis | Role | Guaranteed Skills |
|---|---|---|
| `brute` | High HP, high damage melee. Grows large quickly. | Athletics |
| `lurker` | Stealthy striker, high Dex. Stays medium-sized. | Stealth, Perception |
| `skirmisher` | Mobile melee, balanced offense. Medium to large. | Acrobatics, Athletics |
| `controller` | Debuffs and area denial. Always a spellcaster. | Arcana, Insight |
| `artillery` | Ranged damage dealer. 50% chance to cast spells. | Arcana, Investigation |
| `leader` | Buffs allies, social skills. Always a spellcaster. | Persuasion, Insight, Intimidation |

### Traits

Each creature draws 1-4 general traits (more at higher tiers, subject to the CR-adjustment budget described above), filtered by CR and theme, from six categories: **Defensive**, **Offensive**, **Passive**, **Movement**, **Senses**, and **Reactions**. The full trait pool spans dozens of named effects, resistances and immunities, on-hit conditions, auras, regeneration, teleportation, special senses, and combat reactions like Parry, Riposte, and Uncanny Dodge. See `ENCOUNTER_FORGE_REFERENCE.md` for the complete tables.

Trait descriptions support two placeholders:
- `{dc}` -> 8 + proficiency bonus + the creature's Wisdom or Charisma modifier, or the modifier of the ability the feature uses when that's higher. That's Constitution for what a creature breathes or sheds, Strength for brute force and Dexterity for what it throws or aims. A low score never takes a DC under 8 + proficiency bonus, and a DC is never more than 2 over the DMG's for the CR the creature is built at
- `{prof}` -> the creature's proficiency bonus

### Actions

Each creature gets 1-3 actions based on tier (a Solo Boss has its own kit, see [Solo Boss Mode](#solo-boss-mode)), drawn from **Melee**, **Ranged**, and **Special** pools, filtered by CR, chassis affinity, and theme. When a creature has more than one action, a **Multiattack** item is generated describing how they're used together. Damage scales with tier via each action's `damage_tiers.tier1`-`tier6`, then is further adjusted by the calibration pass above.

From party level 5 most enemies get at least two actions, and some get a bonus action. Reactions come in from level 8. Who gets what depends on how many enemies there are and each one's place in the group. In a group of 6 or more, the largest share are rank and file: they only get attacks until party level 11, and never a bonus action or reaction, so they stay simpler than their leaders. Artillery with no melee attack also gets a close-range attack, half the time one that pushes the target away. Its Multiattack says it can use that in place of its ranged attack, and it doesn't count toward the damage budget.

Actions that apply conditions (grappled, prone, poisoned, frightened, restrained, etc.) generate a Foundry **ActiveEffect** on the item and wire it to the action's activity. After rolling and hitting (or the target failing a save), a GM can apply the condition to the target with one click from the chat card rather than doing it manually.

### Legendary traits

Drawn for group enemies built at tier 5 or higher (one trait), filtered by CR (`cr_min: 5`+) and theme. A Solo Boss's legendary actions come from its kit instead, see [Solo Boss Mode](#solo-boss-mode), plus any you've added yourself. Categories: `action` (legendary actions, 1-2 charges each), `lair` (initiative-20 lair actions), `resistance` (Legendary Resistance, sets the `legres` counter), and `passive` (e.g. regeneration, breath-weapon recharge).

### Spells

Spellcasting is available to `controller` and `leader` chassis (always) and `artillery` (50% chance). Spell counts scale with tier:

| Tier | Cantrips (at-will) | Leveled Spells (1/day each) |
|---|---|---|
| 1-2 | 2 | 1 |
| 3-4 | 2 | 2 |
| 5-6 | 2 | 3 |

The casting stat is the creature's highest mental ability score (INT/WIS/CHA); spell DC and attack bonus derive from that plus proficiency bonus. The pool covers 159 spells across 8 schools (18 cantrips, 141 leveled). Built in spells are made from their definitions in Encounter Forge's spell list. Of the 159, 143 are SRD spells with the 2024 rules text, marked 2024 on the sheet whatever rules the world is set to. Feeblemind is the 2014 spell. The other fifteen are the module's own, like Hasten the End, and their text on the sheet says what they do. A spell you add through Custom Content is copied from your export and keeps its own description, damage and effects, but it casts the same way: leveled spells once a day, cantrips at will, with no spell slots. Leveled spells regain their use after a long rest. A short rest doesn't restore that use, even with New Day checked.

### Adding your own content

The easiest way to add your own traits, actions, and spells is the **Custom Content** export workflow described in the next section and entries can be enabled/disabled, ReSynced, or removed from the **Custom Content** manager at any time.

For bulk content, or content that doesn't map cleanly to a single Foundry item (e.g. a trait with no source item), you can still edit the JSON files under `data/en/` directly:

- IDs must be unique within their file.
- `tags` use the theme values above; `"any"` or an empty array means broadly applicable.
- `cr_adjustment` spends from the trait-draw budget (1 at tier 1-2, 2 at tier 3-4, 3 at tier 5-6), higher-power traits should cost more.
- Descriptions must be self-contained, using `{dc}`/`{prof}` placeholders for save DCs and proficiency bonus.
- Actions additionally require `action_type`, `damage_tiers` (tier1-tier6), `chassis_affinity`, and `cr_min`.
- Legendary traits additionally require `legendary_type` (and `legendary_cost` for `action` type).
- Spells require `name` (must match the compendium entry exactly), `cantrip`, `school`, `tier_min`, `tags`, and `fallback`.

---

## Custom Content

Custom Content lets you pull your own homebrew feats, weapons, and spells into Encounter Forge's randomization pools directly from their item sheets, no JSON editing required. Exported entries are stored per-world and are drawn from alongside the built-in content pools, subject to the same CR/theme/chassis filtering as everything else.

### Exporting an item

Open the sheet for a **Feat**, **Weapon**, or **Spell** item as a GM. A small export icon (a file with an outward arrow) appears in the sheet's window header next to the uuid, close, etc buttons. Clicking it opens the **Export Custom Content** dialog, pre-filled from the item's current data.

The dialog is split into two columns: general/flavor fields on the left, and CR/mechanical fields on the right. Every field that affects the generator's filtering or balancing math has a small (i) icon next to its label. Hover it for an explanation of what that field controls.

**General fields (left column):**

| Field | Description |
|---|---|
| **Source Item** | Read-only. The item this entry was exported from (shown if it can still be found). |
| **Name** | Display name for this entry. Defaults to the item's name. |
| **Type** | `Trait` or `Action`. Determines which pool this entry is drawn from. Not shown for spells, spells always go to the spell pool. |
| **Category** | For traits: Defensive, Offensive, Movement, Senses, Passive, Reactions, or Legendary. For actions: Melee, Ranged, or Special. Groups the entry so it's matched to creatures that need that kind of trait/action. Switching **Type** swaps which category list is shown. |
| **Description** | The text that appears on the generated item. Supports the same `{dc}`/`{prof}` placeholders as built-in content. Defaults to the source item's description. ReSync will not overwrite a description you've customized. |
| **Theme Tags** | Restricts this entry to creatures matching one of these themes. Leave everything unchecked, or only check **Any/Unknown**, to allow it for any creature. |

**CR/mechanical fields (right column), shown for traits and actions:**

| Field | Description |
|---|---|
| **Min CR / Max CR** | Limits which creature challenge ratings can roll this entry. Leave blank for no limit. |

**Trait-only fields** (shown when Type is Trait):

| Field | Description |
|---|---|
| **CR Adjustment** | Added to a creature's effective CR when this trait is chosen, spends from the trait-draw budget (see [CR Tiers](#how-the-math-works)). Higher-power traits should cost more. |
| **Legendary Type** *(Legendary category only)* | None, Legendary Action, Lair Action, or Legendary Resistance. From party level 5 a Solo Boss gets one of your legendary actions and one of your other legendary traits on top of its own kit. It has its own Legendary Resistance, so yours only goes to group enemies. |
| **Legendary Action Cost** *(Legendary Action only)* | How many legendary action points this trait costs to use. |
| **Uses Per Day** *(Legendary Resistance only)* | How many times per day this resistance can be used. |

**Action-only fields** (shown when Type is Action):

| Field | Description |
|---|---|
| **Action Type** | How this action resolves: Melee/Ranged Weapon Attack, Melee/Ranged Spell Attack, Saving Throw, or Utility (No Damage). Used to estimate DPR. |
| **Range (ft.)** | Maximum range, used to decide whether ranged creatures can be given this action. |
| **Damage Formula / Damage Type** | The dice formula (e.g. `2d6`) and damage type used for DPR estimation. Leave the formula blank and the type as **None (no damage)** for utility actions that don't deal damage. Enemies don't have class levels, so class dice like a monk's `@scale.monk.die` become d6s. |
| **Chassis Affinity** | Limits this action to creatures built on the checked chassis types (Brute, Lurker, Skirmisher, Controller, Artillery, Leader). Leave **Any** checked to allow all chassis. |

**Spell-only fields** (shown when the item is a spell):

| Field | Description |
|---|---|
| **School** | The spell's school of magic (from dnd5e's own list), shown for reference and used when filtering spells. |
| **Cantrip** | Marks this as a cantrip, usable at will without a spell slot. Pre-filled from the item's level. |
| **Min Spell Tier / Max Spell Tier** | Limits which spell slot tiers can roll this spell. |
| **Damage Formula / Damage Type** | Same as for actions, leave blank/None for spells that don't deal damage (buffs, utility, control). |

Click **Export** to add the entry to your pools. A success notification confirms the export, and the entry immediately becomes available to the generator (subject to its **CR/theme/chassis** filters).

Blank CR limits leave custom content eligible across the CR range. An explicit zero remains a real limit. Leaving every theme or role checkbox unchecked keeps that filter unrestricted. Entries from version 2.3 and earlier follow the same rule, even though those versions saved a blank limit as 0.

A minion or a mob uses a custom attack's name, picture and damage type with its own flat damage, and leaves out anything else the original item does.

### ReSync

If you edit the original item later, tweak its description, damage, range, school, and so on, reopen the export dialog (from the item sheet's export button, or via **ReSync** in the Custom Content manager) and click **ReSync**.

ReSync refreshes the underlying copy of the item that gets placed on generated creatures, so the generated version picks up your latest description and mechanical changes to the source item. It does **not** discard the pool configuration choices you already made in this dialog, CR range, theme tags, category, chassis affinity, legendary settings, and your custom description (if you wrote one) are kept as-is unless you edit them again before clicking ReSync. If you want a field to pick up the source item's current value, clear it (or for Description, replace it) before ReSyncing.

If the source item can no longer be found (deleted, or imported from another world, see [Sharing custom content](#sharing-custom-content-importexport) below), a warning banner appears at the top of the dialog. You can still edit and save the entry, but ReSync won't have a live item to pull mechanical updates from.

ReSync links an entry to one specific item document by its Foundry UUID, captured at the moment you export it, not by name or the item content. If you export "the same" item from multiple places (copies embedded on different actors or duplicated items), each export creates its own independent entry tied to its own copy; ReSyncing one never affects the others, and there's no deduplication.
If that specific document is later deleted or moved, the entry's Source Item shows as missing even if an identical looking item still exists elsewhere under a different UUID. There's no name-based fallback to relink it. In that case, re-export from a current item to get a fresh entry with live ReSync.

### The Custom Content manager

Open it from the **list icon** button in the Actors sidebar header (next to **Generate**), or via **Configure Settings -> Module Settings -> GM Tools: Encounter Forge -> Custom Content**.

The manager lists every exported entry, grouped into **Traits**, **Actions**, and **Spells**, each showing its name, category (or Spell/Cantrip), and source item name. Per entry:

- **Checkbox** - enable/disable the entry without deleting it. Disabled entries are skipped by the generator but keep their settings.
- **ReSync** - opens the export dialog for that entry, pre-filled with its saved settings (see [ReSync](#resync) above).
- **Trash icon** - permanently deletes the entry, after a confirmation prompt.

### Sharing custom content (import/export)

At the bottom of the Custom Content manager, two buttons let you move your whole custom content pool between worlds:

- **Export** - downloads a JSON file containing every custom trait, action, and spell entry in this world (including the full item data needed to place them on generated creatures).
- **Import** - pick a previously exported JSON file. Its entries are **added** to this world's pool alongside whatever's already there. Nothing existing is overwritten or removed, and imported entries get fresh IDs so they can't collide with your existing entries.

Imported entries work immediately for generation, since they carry their own copy of the source item's data. Their **Source Item** will show as missing (the original item lives in the other world), so **ReSync** won't have anything to pull from until you re-export from an item in *this* world, but enabling/disabling, editing, and deleting all work normally.

This is the easiest way to share homebrew trait/action/spell packs with other GMs, or to carry your customizations from a test world into your live campaign world.

---

## Settings

Found under **Configure Settings -> Module Settings -> GM Tools: Encounter Forge**:

| Setting | Scope | Description |
|---|---|---|
| **Default Actor Folder** | World | Actor folder generated NPCs are placed in by default (created if it doesn't exist). Can be overridden per-call via the `folder` API option. |
| **Remember Last-Used Values** | Client | When enabled, the dialog pre-fills with your last-used values (Number of Players, Player Level, Number of Enemies, Difficulty, Fight Length, Creature Theme, Solo Boss, Matching Enemies, your crowd answer, Token Disposition, Calibrate to Party, selected actors). |
| **Reset Saved Values** | Client (menu) | Clears your saved "last used values" after a confirmation prompt. |
| **Custom Content** | World (menu) | Opens the [Custom Content manager](#the-custom-content-manager), enable/disable, ReSync, delete, export, or import custom traits, actions, and spells. |
| **Solo Boss Automation** | World | **Automatic** makes a Solo Boss's changes as they happen, with **Undo** on the GM's card. **Chat cards** waits for you to press **Apply**. See [Running it at the table](#running-it-at-the-table). |
| **Combat Intensity Calibration** | World (menu) | Opens the [Combat Intensity Calibration](#combat-intensity-calibration) dialog, which sets how hard enemies hit at all four difficulties. Restricted to GMs. |

Older versions had two more settings, **Encounter Balance (Playtest)** and **Precision Damage Scaling (Playtest)**. Both are gone. Every generation now does what Encounter Balance was for, test fights included, and Precision Damage Scaling made no difference worth keeping. You don't need to do anything: the first time a GM loads the world after updating, their saved values are cleared.

---

## Conditional resistance

Newly generated Shock-Tolerant Frame and Reinforced Plating features resist their listed damage type only when it comes from a nonmagical attack. Apply damage through the system's attack chat card so the feature can identify the source. If you use MidiQOL, the damage it applies for a weapon attack counts as well. Magical attacks and damage from saving throws don't receive that reduction. Other resistances keep their normal behavior.

Each feature has a transferable effect. Disable that effect to turn its resistance off, or delete the feature to remove it. Existing NPCs aren't updated automatically. When applying a raw damage number or using another automation that doesn't supply the attack source, resolve this conditional resistance manually. Macro authors can supply the context described in the [API reference](ENCOUNTER_FORGE_API.md#conditional-damage-resistance).

Newly generated Necrotic Anchor features also carry an effect that keeps the creature at one HP when necrotic damage would knock it out. Temporary HP is spent normally. Other damage can still kill it, and the feature never revives a creature already at zero HP. For one mixed damage application, protection applies only if the other damage types would leave HP remaining. Disabling this effect removes the HP protection. The actor keeps its existing necrotic resistance. This holds when MidiQOL applies the damage too, though its damage card still shows 0 as the new HP. The one exception is Foundry 12, where the Apply button on MidiQOL's damage card sets HP straight from the card, so set the creature back to 1 HP yourself there.

Apply typed damage through the system. A raw number has no damage type, and Ignore All bypasses the protection. Concentration prompts use the full damage after defenses, even when the creature stays at one HP. Roll the save through the system's normal controls. Older system versions leave ending concentration after a failed save to the owner.

## Languages

| Language | Translated by |
|---|---|
| English | Elemor |
| Português (Brasil) | [Andersants](https://github.com/Andersants) |

The `lang` folder also has machine translations into Español, Français, Русский, 日本語, 简体中文 and Հայերեն. They aren't switched on, so someone with one of those languages picked sees the module in English. Each one gets switched on once a native speaker has checked it.

The module follows each user's own **Language Preference** in Foundry's settings, so a GM and their players can each use a different one. Any text a translation hasn't covered yet shows in English.

Translations cover the module's windows, settings, notifications and the lines it writes onto a creature's sheet, like Multiattack and Spellcasting. Names and descriptions of creatures, traits, actions and spells come from the module's English content pools, so those stay in English for now.

### Adding a translation

Copy `lang/en.json` and translate the text on the right of each line. Leave the keys on the left alone.

Anything in curly brackets, like `{name}` or `{bonus}`, is filled in by the module, so keep it as it is. You can move it anywhere in the sentence to suit your language. `{bonus}` already comes with its plus or minus sign.

The `Generated.DamageType` entries are dropped into the middle of a damage sentence ("{formula} {damageType} damage"), so translate them the way they read there, which can differ from the Damage Type labels in the export window.

When it's ready, open an issue or pull request on GitHub with the file. You'll be credited here and in the README. Fixes to the machine translations are just as welcome, sent the same way.

---

## Combat Intensity Calibration

Found under **Configure Settings -> Module Settings -> GM Tools: Encounter Forge -> Combat Intensity Calibration** (GMs only).

This setting makes enemies hit harder or softer at all four difficulties, without changing fight length or enemy HP. Leave it at 0 unless your table's fights consistently feel off in one direction.

### What it changes

The calibration offset is an integer from -3 to +3. It multiplies each difficulty's share of party HP (see [How the Math Works](#2-the-encounter-envelope)) by `1 + offset * 0.12`:

- **Positive offset (harder):** enemies are built to deal more of the party's HP over the fight. Fights are more attritional.
- **Negative offset (easier):** enemies hit softer, fights resolve with fewer casualties.
- **Zero (default):** each difficulty's normal share is used.

Enemy HP isn't touched, so the fight length (the green bars in the preview) doesn't change and only how hard the enemy hits back changes. When characters are selected, the [test fights](#test-fights) run first and the shift is applied to their result, so they don't cancel it out.

The step labels in the dialog describe each level:

| Step | Label |
|---|---|
| -3 | Forgiving - enemies hit much softer, low casualty risk |
| -2 | Easier - enemies hit softer and are less threatening |
| -1 | Slightly easier than default |
| 0 | Standard (default) |
| +1 | Slightly harder than default |
| +2 | Harder - enemies hit noticeably harder |
| +3 | Brutal - enemies hit much harder and death is a real possibility |

### The live preview

Under the step label, the dialog says how much of their normal damage enemies deal at that step, from 64% at -3 to 136% at +3. The chart below it has one bar per difficulty, showing the share of the party's HP that difficulty's enemies are built to deal over a whole fight:

- **At this setting** (red bar) - the share at the current step, with the percentage and the Outlook beside it.
- **At Standard** (gold line) - where the bar would be at 0. It only shows when the setting isn't 0.
- **All of the party's HP** (dashed line) - Deadly reaches it at Standard.

The shares don't depend on your party, the number of enemies or the fight length, so the chart is the same for every table. What actually happens in a fight still depends on the dice and on how the enemies are played.

### Save behavior

Changes are live/saved the moment you click a pip or the +/- stepper. No Save button is needed. The setting takes effect immediately for any encounter generated after that point, and an open generator window updates its readout straight away, on every GM's screen. Closing the dialog does not discard changes.

The **Reset to Default** button (bottom-left, visible only when the current value is not 0) immediately sets the offset back to 0.

If a save takes more than 30 seconds, a **Still saving. Check your connection.** notice shows. Your clicks since then are kept in order and saved as soon as they can be, here and in the Custom Content manager.

---

## API & Integration

Everything below is available after Foundry's `ready` hook fires:

```js
const forge = game.modules.get("encounter-forge").api;
```

### `api.generate(options, controls)` -> `Promise<Actor[]>`

Generates one or more NPC actors and returns them. All options are optional.

The optional second argument supports cancellation and progress, and can skip the test fights. Selected-party results include a `tuning` report. See [Generation controls](ENCOUNTER_FORGE_API.md#generation-controls) and [Test fight result](ENCOUNTER_FORGE_API.md#test-fight-result) for the fields.

```js
const actors = await forge.generate({
  playerCount: 4,
  playerLevel: 5,
  enemyCount: 3,
  difficulty: "hard",
  rounds: 3, // fight length
  theme: "undead",
  solo: false,
  matching: false, // true for 2 or 3 kinds sharing a stat block (4+ enemies)
  crowd: "full", // "minions" to make the enemies past what the fight holds minions
  mobs: 0, // with crowd "minions", how many mobs to put the minions in, 0 for a token each
  name: "", // leave blank to use a generated name
  img: "", // leave blank to use a theme-matched portrait
  tokenImg: "", // leave blank to use a theme-matched token
  disposition: -1, // -1 Hostile (default), 0 Neutral, 1 Friendly, -2 Secret
  folder: "", // actor folder name; overrides Default Folder setting
  calibrate: false, // tune toward partyActorIds (or generic party if none given)
  partyActorIds: [] // actor IDs of the real party, used when calibrate is true
});
```

**Options reference:**

| Option | Type | Default | Description |
|---|---|---|---|
| `playerCount` | number | `4` | Number of players. Clamped 1-10. |
| `playerLevel` | number | `1` | Average player level. Clamped 1-20. |
| `enemyCount` | number | `1` | Number of creatures to generate. Clamped 1-10, or 1-20 with `crowd: "minions"`. Ignored (forced to 1) if `solo` is true. |
| `difficulty` | string | `"medium"` | `"easy"`, `"medium"`, `"hard"`, or `"deadly"`. |
| `rounds` | number | `3` | Fight length in rounds. Clamped 1-10. |
| `theme` | string | `"any"` | Creature type filter - see [Themes](#themes). |
| `solo` | boolean | `false` | Generates exactly one creature with the [Solo Boss](#solo-boss-mode) boosts. |
| `matching` | boolean | `false` | Groups of 4 or more are built from 2 or 3 kinds of enemy sharing stat blocks and art, see [Matching Enemies](#matching-enemies). |
| `crowd` | string | `"full"` | `"minions"` builds the enemies past what the fight holds as [minions](#crowds-and-minions). `"full"` builds every enemy at full strength, up to 10. Ignored for a Solo Boss. |
| `mobs` | number | `0` | With `crowd: "minions"`, puts the minions in this many [mobs](#mobs). `0` gives each minion its own token. More groups than minions makes a mob of 1 each. |
| `name` | string | `""` | Override the generated name. Empty = auto-generated. Minions keep their own generated name. |
| `img` | string | `""` | Override the portrait image path. Empty = theme-matched portrait. |
| `tokenImg` | string | `""` | Override the token image path. Empty = matches portrait. |
| `disposition` | number | `-1` | Token disposition: `-1` Hostile, `0` Neutral, `1` Friendly, `-2` Secret. |
| `folder` | string | `""` | Actor folder name. Overrides the Default Folder setting; created if missing. |
| `calibrate` | boolean | `false` | Derives party DPR/HP from `partyActorIds` instead of `playerCount`/`playerLevel` estimates, and runs the [test fights](#test-fights) against those characters. The envelope and calibration pass always run regardless. |
| `partyActorIds` | string[] | `[]` | Actor IDs of the real party, used when `calibrate` is true. |

**Return value:** an `Actor[]` with extra properties attached:

| Property | Type | Description |
|---|---|---|
| `results` | Array | Per-creature `{ id, name, img, cr, profile: { hp, ac, dpr } }`, where `id` is the actor's id, with `minion: true` on minions and mobs, and `mob` set to its starting members on a mob. The kin of an enemy with Call of the Kin get one row with `kin: 2`, and their actor isn't in the returned array. A Solo Boss whose change calls minions is followed by one row for them, with `summons` set to how many it places each time and `stages` to 2 when it happens again at a quarter HP. That actor isn't in the returned array either, and those minions aren't in `minions` or the group totals. |
| `partyEstimate` | object | `{ dpr, hp }` for the party (real actors if calibrated, else generic). |
| `groupActual` | object | `{ hp, ac, dpr }` summed/averaged across the generated creatures. |
| `groupExpected` | object | `{ hp, ac, dpr }` - the envelope's group-wide totals (`ac` is reused from `groupActual`). |
| `rounds` | object | `{ roundsToDefeat, roundsToThreaten }`. A Solo Boss's count its extra round. |
| `outcome` | string | `"easy"` \| `"manageable"` \| `"risky"` \| `"dangerous"`. |
| `targetCR` | number/string | The CR on each requested enemy's sheet, its share of the fight's 2024 XP. For a Solo Boss, its label. |
| `minions` | number | How many minions there are, counting every member of a mob. |
| `mobs` | number | How many mob actors there are, 0 with separate tokens. |
| `solo` | boolean | `true` for a Solo Boss. |
| `budgetFeasible` | boolean | `false` when the enemies don't fit the fight length and difficulty, or the test fights ended far off. |
| `tuning` | object | Only with selected characters. The test fight report, see [Test fight result](ENCOUNTER_FORGE_API.md#test-fight-result). |

`balancePreview` (always `false`) and `estimation` (always `null`) are still on the array for integrations that read them. They belonged to the retired playtest settings.

The array is empty if generation failed for every creature.

```js
// Quick, one medium-difficulty creature, any theme
const [actor] = await forge.generate();

// A solo undead boss for a level-8 party of 5
await forge.generate({ playerCount: 5, playerLevel: 8, theme: "undead", solo: true });

// Three fiends for a deadly encounter, with a fixed name
await forge.generate({
  playerCount: 4,
  playerLevel: 10,
  enemyCount: 3,
  difficulty: "deadly",
  theme: "fiend",
  name: "Infernal Warden"
});
```

### `api.openDialog()`

Opens the Encounter Forge dialog - the same one the Actors-directory button triggers. If it's already open, it comes to the front with its values kept.

```js
forge.openDialog();
```

### `api.openDialogFor(overrides)` -> `Promise<Actor[] | null>`

Opens the same dialog, pre-configured for a single-NPC use case (e.g. "generate a stat block for this lore entry"), and resolves with the `generate()` result once the GM clicks **Generate** or `null` if they close the dialog without generating. Pass `null`/omit for the same dialog as `openDialog()`, opened fresh so the promise can resolve. Only one generator dialog is open at a time: if one is already open, it's closed first and whoever opened it gets `null`.

```js
const actors = await forge.openDialogFor({
  name: "Bandit Captain Vex",
  img: "modules/lore-reference-board/art/bandit-captain-vex.webp",
  tokenImg: "modules/lore-reference-board/tokens/bandit-captain-vex.webp",
  lockEnemyCount: true,
  enemyCount: 1
});
```

**Override fields** (all optional):

| Field | Type | Description |
|---|---|---|
| `name` | string | Pre-fills an editable **Name** field at the top of the dialog. |
| `img` | string | Actor portrait path, applied silently at generate-time (no field shown). |
| `tokenImg` | string | Token image path, applied silently at generate-time (no field shown). |
| `lockEnemyCount` | boolean | Disables the **Enemies** field. |
| `enemyCount` | number | 1-10. Value the **Enemies** field is locked to when `lockEnemyCount` is true. |

If `lockEnemyCount` is true and `enemyCount > 1`, the **Solo Boss** toggle is hidden (Solo always forces a single enemy, conflicting with a >1 lock). With `enemyCount === 1`, Solo remains available. A locked count gets no crowd question, so every enemy is built at full strength. When any overrides are passed, the dialog does **not** read or write the GM's saved "last used values." It's a one-off for the calling module.

### `api.exportCustomContent()` -> `object`

Returns this world's entire custom content pool as a plain object, the same payload the [Custom Content manager's Export button](#sharing-custom-content-importexport) downloads as JSON:

```js
{
  encounterForgeCustomContent: true,
  formatVersion: 1,
  exportedAt: "2026-06-14T00:00:00.000Z",
  data: {
    traits: [ /* ... */ ],
    actions: [ /* ... */ ],
    spells: [ /* ... */ ]
  }
}
```

This is synchronous and read-only, useful if another module wants to inspect, back up, or re-export the current world's custom content pool programmatically.

### `api.importCustomContent(payload)` -> `Promise<number>`

Merges a content pack into this world's custom content pools, exactly like using the **Import** button in the Custom Content manager. `payload` is an object in the same shape as `exportCustomContent()` returns (or the JSON file it downloads). Entries are deep-cloned and given fresh IDs before being appended, so importing never overwrites or removes existing entries.

```js
const ef = game.modules.get("encounter-forge");
if (ef?.active && ef.api) {
  const pack = await (await fetch("modules/my-bestiary-pack/encounter-forge-pack.json")).json();
  const imported = await ef.api.importCustomContent(pack);
  console.log(`Encounter Forge: imported ${imported} entries from My Bestiary Pack`);
}
```

Resolves to the number of entries imported (`0` if `payload` had none, or if it isn't a valid Encounter Forge content pack; in which case it also throws if the top-level shape is wrong, so wrap calls in `try`/`catch`). This is the hook a companion module would use to ship a ready-made set of traits, actions, and spells that drop straight into the randomization pools on first load, see [Custom Content](#custom-content) for what an entry looks like and how it's used.

---

## Hooks

### `encounterForge.generationStarted`

Fires once before any creatures are created.

```js
Hooks.on("encounterForge.generationStarted", (data) => {
  // data.playerCount  {number}
  // data.playerLevel  {number}
  // data.enemyCount   {number}
  // data.difficulty   {string}
  // data.requestedRounds {number}  fight length
  // data.theme        {string}
  // data.targetCR     {number|string}
  // data.solo         {boolean}
  // data.matching     {boolean}
  // data.minions      {number}  how many will be minions
  // data.mobs         {number}  how many mobs they'll share, 0 for a token each
  // data.calibrate    {boolean}
  // always the same since the playtest settings were retired:
  // data.dprFirst false, data.balancePreview false, data.estimation null
});
```

### `encounterForge.creatureCreated`

Fires once per creature, immediately after its actor and items are written.

```js
Hooks.on("encounterForge.creatureCreated", ({ actor, creatureData }) => {
  // actor: the created Foundry NPC Actor
  // creatureData:
  //   name, cr, theme, chassisType, profBonus, solo
  //   builtCR   the CR its stats come from, on full enemies (cr is the label on the sheet)
  //   stats   { str, dex, con, int, wis, cha, hp, ac, size, speeds, maxDC }   maxDC: the highest save DC it can have
  //   skills  { prc: 1, ste: 2, ... }   // 1 = proficient, 2 = expertise
  //   senses  { darkvision, blindsight, tremorsense, truesight }
  //   traits, actions   (Array of pool objects)
  //   resistances, immunities, conditionImmunities  (string[])
  //   creatureType, spellInfo
  //   closeAction   artillery's close-range attack, or null
  //   minion, minionName   on minions and mobs only
  //   mob                  a mob's starting members, on mobs only
  //   kin                  the sheet of its kin, on an enemy with Call of the Kin only
});
```

### `encounterForge.encounterComplete`

Fires once after the whole batch is created.

```js
Hooks.on("encounterForge.encounterComplete", (data) => {
  // data.actors, data.theme, data.targetCR, data.count, data.minions, data.mobs, data.solo, data.calibrate
  // data.results, data.partyEstimate, data.groupActual, data.groupExpected
  // data.rounds, data.outcome, data.requestedRounds, data.budgetFeasible
  // data.tuning   with selected characters only
  // always the same since the playtest settings were retired:
  // data.dprFirst false, data.balancePreview false, data.estimation null
});
```

---

## Macro Examples

### Solo Boss button

```js
const theme = await new Promise(resolve => {
  new Dialog({
    title: "Boss Theme",
    content: `<select id="t"><option value="any">Any</option>
      <option value="undead">Undead</option><option value="fiend">Fiend</option>
      <option value="dragon">Dragon</option><option value="aberration">Aberration</option></select>`,
    buttons: {
      go: { label: "Generate", callback: html => resolve(html.find("#t").val()) }
    }
  }).render(true);
});

await game.modules.get("encounter-forge").api.generate({
  playerCount: game.users.filter(u => u.active && !u.isGM).length || 4,
  playerLevel: 10,
  theme,
  solo: true,
  difficulty: "deadly"
});
```

### Generate-and-react with hooks

```js
Hooks.once("encounterForge.encounterComplete", (data) => {
  ui.notifications.info(
    `Generated ${data.count} ${data.theme} creature(s) - outlook: ${data.outcome}`
  );
});

await game.modules.get("encounter-forge").api.generate({
  playerCount: 4, playerLevel: 6, enemyCount: 4, difficulty: "medium", theme: "beast"
});
```
