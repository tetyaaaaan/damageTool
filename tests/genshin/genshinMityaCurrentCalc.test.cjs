"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { createScenarioHarness, prepareScenarioInputs } = require("./helpers/calcScenarioHarness.cjs");

const root = path.resolve(__dirname, "../..");
const ID = "10000136";
const OVERLAY = "games/genshin/data/v2/version-transitions/7.1-to-7.2/mitya-currentcalc.json";
const EL = { cryo: String.fromCharCode(0x6c37), electro: String.fromCharCode(0x96f7), pyro: String.fromCharCode(0x708e), physical: "physical" };
const read = (file) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));

function fixture(constellation = 0, elementalMastery = 100, critRate = 50) {
    const f = createScenarioHarness();
    const box = { window: {}, console };
    vm.createContext(box);
    for (const file of ["genshinDataContract.js", "genshinCalcData.js"]) {
        vm.runInContext(fs.readFileSync(path.join(root, "games/js", file), "utf8"), box, { filename: file });
    }
    // Mirror loadGenshinCalcData's provisional 7.2 overlay application path.
    box.window.GenshinCalcData.applyProvisional70Data(f.calcData, [read(OVERLAY)], [], "7.2");
    prepareScenarioInputs(f.elements, {
        characterId: ID,
        constellation,
        stats: { atk: 1800, baseAtk: 900, hp: 20000, baseHp: 10000, def: 900,
            elementalMastery, critRate, critDamage: 100, elementDamageBonus: 0 }
    });
    f.engine = f.sandbox.GenshinCalcEngine;
    f.request = f.engine.buildCalculationRequestFromForm();
    f.request.manualInputs.stellarConductStacks = 0;
    f.calculate = (request = f.request) => f.engine.calculateDamageRequest(request, f.calcData);
    return f;
}
function row(payload, id) {
    const found = payload.results.find((item) => item.entry.id === id);
    assert.ok(found, `missing result ${id}`);
    return found;
}
function near(actual, expected, label = "value") {
    assert.ok(Math.abs(actual - expected) < 1e-7, `${label}: ${actual} !== ${expected}`);
}
function group(f, name, value, kind = "option") {
    const panel = f.sandbox.GenshinCalcConditions.conditionPanelState(f.request, f.calcData);
    const input = panel.complexConditionInputs.find((item) => item.modifier?.conditionGroupId === name);
    const key = input?.key || `character:${ID}:group:${name}`;
    f.request.uiState.conditionByModifier ||= {};
    f.request.uiState.complexConditionByModifier ||= {};
    const state = { enabled: true, [kind]: value };
    f.request.uiState.conditionByModifier[key] = { ...state };
    f.request.uiState.complexConditionByModifier[key] = { ...state };
}
function probe(f, { element = EL.electro, reaction = "", id = "mitya-test-probe" } = {}) {
    const payload = f.calculate();
    const entry = { id, label: "probe", element, attackType: "skill", damageType: "skill", group: "skill",
        directReactionId: reaction, levelSource: "skill", hitCount: 1,
        scalings: [{ stat: "atk", valuesByLevel: { 10: 100 } }] };
    const modifiers = f.engine.applyModifiersToDamageEntry(entry, payload.context,
        f.engine.collectActiveModifiers(f.calcData, payload.context));
    return { payload, entry, modifiers, result: f.engine.calculateDamage(entry, payload.context, modifiers) };
}
function setStacks(f, stacks) { f.request.manualInputs.stellarConductStacks = stacks; }
function replay(f, payload = f.calculate()) {
    const restored = f.calculate(JSON.parse(JSON.stringify(payload.calculationRequest)));
    assert.deepEqual(JSON.parse(JSON.stringify(restored.results)), JSON.parse(JSON.stringify(payload.results)));
}

test("Mitya overlay labels actual ordinary Electro and direct Stellar-Conduct damage entries separately", () => {
    const overlay = read(OVERLAY);
    const entries = Object.values(overlay.talentScalings[ID]).flatMap((group) => group.entries);
    for (const id of ["mitya_normal_1", "mitya_gradient_initial", "mitya_gradient_stellar", "mitya_core_pulse", "mitya_core_overflow", "mitya_core_detonation", "mitya_c4_stellar"]) {
        assert.ok(entries.some((entry) => entry.id === id), `overlay entry ${id}`);
    }
    for (const id of ["mitya_gradient_stellar", "mitya_core_overflow", "mitya_core_detonation", "mitya_c4_stellar"]) {
        assert.equal(entries.find((entry) => entry.id === id).directReactionId, "stellarConduct");
    }
    assert.equal(entries.find((entry) => entry.id === "mitya_gradient_initial").directReactionId || "", "");
    assert.equal(entries.find((entry) => entry.id === "mitya_core_pulse").directReactionId || "", "");
    const f = fixture(0);
    group(f, "mitya_detection_core", "overload");
    const p = f.calculate();
    assert.equal(row(p, "mitya_normal_1").entry.directReactionId || "", "");
    assert.equal(row(p, "mitya_gradient_initial").entry.directReactionId || "", "");
    assert.equal(row(p, "mitya_gradient_stellar").entry.directReactionId, "stellarConduct");
    replay(f, p);
});

test("Mitya's actual Steady Core overflow uses Stellar-Conduct coefficient 1, 1.45, and 2 at 0/1/12 stacks", () => {
    const f = fixture(0, 100, 50);
    group(f, "mitya_detection_core", "steady4");
    const damageAt = (stacks) => { setStacks(f, stacks); return row(f.calculate(), "mitya_core_overflow"); };
    const zero = damageAt(0), one = damageAt(1), twelve = damageAt(12);
    near(one.nonCrit / zero.nonCrit, 1.45);
    near(twelve.nonCrit / zero.nonCrit, 2);
    const ordinary = row(f.calculate(), "mitya_normal_1");
    for (const stacks of [0, 1, 12]) {
        setStacks(f, stacks);
        const p = f.calculate();
        const current = row(p, "mitya_normal_1");
        near(current.nonCrit, ordinary.nonCrit, `ordinary noncrit @ ${stacks}`);
        near(current.expected, ordinary.expected, `ordinary expected @ ${stacks}`);
        assert.equal(row(p, "mitya_core_overflow").entry.directReactionId, "stellarConduct");
    }
    replay(f);
});

test("Mitya A4 CRIT Rate stack adds 5 points per Beacon, capped at four", () => {
    const f = fixture(0, 100, 10);
    const base = row(f.calculate(), "mitya_normal_1");
    group(f, "mitya_beacon_crit", 4, "stack");
    const four = row(f.calculate(), "mitya_normal_1");
    near(four.breakdown.critRate - base.breakdown.critRate, 20);
    assert.ok(four.expected > base.expected);
    group(f, "mitya_beacon_crit", 0, "stack");
    near(row(f.calculate(), "mitya_normal_1").expected, base.expected);
});

test("Mitya field applies its Cryo/Electro DMG bonus by recorded stacks and only to matching damage", () => {
    const f = fixture(2);
    const actualElectroOff = row(f.calculate(), "mitya_normal_1");
    const offCryo = probe(f, { element: EL.cryo }).result;
    const offPyro = probe(f, { element: EL.pyro }).result;
    group(f, "mitya_polestar_field", "character");
    for (const [stacks, expectedBonus] of [[0, 20], [1, 29], [12, 40]]) {
        setStacks(f, stacks);
        const actualElectro = row(f.calculate(), "mitya_normal_1");
        const cryo = probe(f, { element: EL.cryo, id: `cryo-${stacks}` }).result;
        const pyro = probe(f, { element: EL.pyro, id: `pyro-${stacks}` }).result;
        near(actualElectro.breakdown.damageBonus - actualElectroOff.breakdown.damageBonus, expectedBonus);
        near(cryo.breakdown.damageBonus - offCryo.breakdown.damageBonus, expectedBonus);
        near(pyro.breakdown.damageBonus, offPyro.breakdown.damageBonus);
    }
    const physicalCharacterOnly = probe(f, { element: EL.physical, id: "physical-character-only" }).result;
    group(f, "mitya_polestar_field", "both");
    const physicalBoth = probe(f, { element: EL.physical, id: "physical-both" }).result;
    assert.ok(physicalBoth.nonCrit > physicalCharacterOnly.nonCrit, "enemy physical RES reduction applies only when both are in field");
});

test("Mitya C6 applies team Elevation and 115% only to Steady Core hits", () => {
    const c5 = fixture(5, 100, 50);
    const c6 = fixture(6, 100, 50);
    group(c5, "mitya_detection_core", "steady5");
    group(c6, "mitya_detection_core", "steady5");
    const base = c5.calculate(), enhanced = c6.calculate();
    near(row(enhanced, "mitya_core_pulse").nonCrit, row(base, "mitya_core_pulse").nonCrit * 1.15);
    near(row(enhanced, "mitya_core_overflow").nonCrit, row(base, "mitya_core_overflow").nonCrit * 1.15 * 1.2);
    near(row(enhanced, "mitya_normal_1").nonCrit, row(base, "mitya_normal_1").nonCrit);
    const directC5 = probe(c5, { reaction: "stellarConduct", id: "c5-direct" }).result;
    const directC6 = probe(c6, { reaction: "stellarConduct", id: "c6-direct" }).result;
    near(directC6.nonCrit, directC5.nonCrit * 1.2);
    replay(c6, enhanced);
});

test("Mitya Beacon cap selector keeps C0 at four and unlocks five only at C1+", () => {
    const c0 = fixture(0);
    group(c0, "mitya_detection_core", "steady4");
    assert.ok(c0.calculate().results.some((item) => item.entry.id === "mitya_core_overflow"));
    group(c0, "mitya_detection_core", "steady5");
    assert.equal(c0.calculate().results.some((item) => item.entry.id === "mitya_core_overflow"), false);
    const c1 = fixture(1);
    group(c1, "mitya_detection_core", "steady5");
    assert.ok(c1.calculate().results.some((item) => item.entry.id === "mitya_core_overflow"));
});

test("Mitya provides core and field buffs once to a different active character", () => {
    const f = fixture(0);
    const recipientId = "10000037";
    f.request.characterId = recipientId;
    f.request.party = { schemaVersion: 2, focusSlot: 1, conditionStates: {}, members: [
        { slot: 1, enabled: true, role: "main", characterId: recipientId, constellation: 0,
            level: 90, stats: { atk: 1800, baseAtk: 900, elementalMastery: 100, critRate: 50, critDamage: 100 },
            buffStates: {}, equipment: { weaponId: "", artifactSetIds: [] } },
        { slot: 2, enabled: true, role: "support", characterId: ID, constellation: 2,
            level: 90, stats: { atk: 1500, baseAtk: 800, elementalMastery: 200, critRate: 20, critDamage: 50 },
            buffStates: {}, equipment: { weaponId: "", artifactSetIds: [] } }
    ] };
    const field = "party:2:" + ID + ":group:mitya_polestar_field";
    const core = "party:2:" + ID + ":group:mitya_detection_core";
    f.request.party.conditionStates[core] = { option: "steady2" };
    f.request.party.conditionStates[field] = { option: "inactive" };
    const offCryo = probe(f, { element: EL.cryo });
    const offPyro = probe(f, { element: EL.pyro });
    f.request.party.conditionStates[field] = { option: "character" };
    const outside = probe(f, { element: EL.cryo });
    assert.equal(outside.payload.context.characterId, recipientId);
    near(outside.modifiers.totals.damageBonus - offCryo.modifiers.totals.damageBonus, 20);
    near(outside.modifiers.totals.resistanceDebuff, 0);
    near(outside.payload.context.effectiveStats.elementalMastery, 283);
    near(outside.result.breakdown.critDamage, 140);

    f.request.party.conditionStates[field] = { option: "both" };
    const inside = probe(f, { element: EL.cryo });
    near(inside.modifiers.totals.damageBonus - offCryo.modifiers.totals.damageBonus, 20);
    near(inside.modifiers.totals.resistanceDebuff, 20);
    assert.equal(inside.result.breakdown.appliedModifiers.filter((entry) => entry.modifier.id === "mitya_c2_field_res").length, 1);
    const pyro = probe(f, { element: EL.pyro });
    near(pyro.modifiers.totals.damageBonus, offPyro.modifiers.totals.damageBonus);
    near(pyro.modifiers.totals.resistanceDebuff, 0);

    f.request.reactionOptionKey = "superconduct";
    const stellar = probe(f, { reaction: "stellarConduct", element: EL.cryo });
    assert.equal(stellar.payload.context.reactionOption.reactionId, "stellarConduct");
    assert.ok(stellar.payload.results.every((damage) => damage.entry.group !== "reaction"));
    near(stellar.result.breakdown.reactionBaseDamageBonus, (200 + 60 + 123) * 0.028);
    assert.equal(stellar.result.breakdown.appliedModifiers.filter((entry) => entry.modifier.id === "mitya_stellar_base").length, 1);
});

test("Steady Core detonation scales one hit by the number of beacons consumed", () => {
    const f = fixture(0);
    for (const beacons of [1, 2, 4]) {
        group(f, "mitya_detection_core", "steady" + beacons);
        const damage = row(f.calculate(), "mitya_core_detonation");
        near(damage.breakdown.scalingParts[0].statValue, 100 + 30 * beacons);
        near(damage.breakdown.baseTalentDamageMultiplier, beacons);
        assert.equal(damage.breakdown.hitCount, 1);
    }
});
