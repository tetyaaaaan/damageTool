"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { createScenarioHarness, prepareScenarioInputs, setConditionElement, setElement } =
    require("./helpers/calcScenarioHarness.cjs");

const root = path.resolve(__dirname, "../..");
const overlays = "../../games/genshin/data/v2/version-transitions/7.1-to-7.2/";
const mitya = require(overlays + "mitya-currentcalc.json");
const weapon = require(overlays + "weapon14525-currentcalc.json");
const weaponKey = "weapon:14525:group:provisional72_w14525_compounding";
const coreKey = "character:10000136:group:mitya_detection_core";

function scenario(rank, state, reaction = "stellarConduct") {
    const f = createScenarioHarness();
    const box = vm.createContext({ window: {}, console });
    for (const file of ["genshinDataContract.js", "genshinCalcData.js"]) {
        vm.runInContext(fs.readFileSync(path.join(root, "games/js", file), "utf8"), box);
    }
    const warnings = [];
    const status = box.window.GenshinCalcData.applyProvisional70Data(f.calcData, [mitya, weapon], warnings, "7.2");
    assert.equal(status.rejected, 0);
    assert.equal(status.targets["weapons:14525"], "provisional");
    prepareScenarioInputs(f.elements, {
        characterId: "10000136", weaponId: "14525",
        stats: { atk: 1600, baseAtk: 900, elementalMastery: 400, critRate: 50, critDamage: 100 }
    });
    setElement(f.elements, "genshinWeaponRefinement", "R" + rank);
    setElement(f.elements, "genshinJsonReactionOption", reaction);
    setConditionElement(f.elements, coreKey, "option", "overload");
    setConditionElement(f.elements, weaponKey, "option", state);
    const engine = f.sandbox.GenshinCalcEngine;
    const request = engine.buildCalculationRequestFromForm();
    return { ...f, request, engine, calculate: () => engine.calculateDamageRequest(request, f.calcData) };
}

function result(payload, id) {
    const match = payload.results.find(row => row.entry.id === id);
    assert.ok(match, id);
    return match;
}

function near(actual, expected) {
    assert.ok(Math.abs(actual - expected) < 1e-7, actual + " differs from " + expected);
}

test("Starsealed Edict grants EM after skill and shares a legal condition across both stack effects", () => {
    for (let rank = 1; rank <= 5; rank++) {
        const perStack = 18 + rank * 6;
        const before = scenario(rank, "inactive");
        const panel = before.sandbox.GenshinCalcConditions.conditionPanelState(before.request, before.calcData);
        assert.equal(panel.complexConditionInputs.filter(control => control.key === weaponKey).length, 1);
        const initial = before.calculate();
        for (const [state, mastery] of [["zero", 2 * perStack], ["stack1", 3 * perStack], ["stack2", 4 * perStack],
            ["stack3", 5 * perStack], ["radiance1", 3 * perStack], ["radiance2", 4 * perStack], ["radiance3", 5 * perStack]]) {
            const payload = scenario(rank, state).calculate();
            const normal = result(payload, "mitya_normal_1");
            const stellar = result(payload, "mitya_gradient_stellar");
            assert.equal(normal.nonCrit, result(initial, "mitya_normal_1").nonCrit);
            near(normal.crit / normal.nonCrit, 2);
            const extraCrit = state.startsWith("radiance") ? Number(state.slice(-1)) * perStack / 2 : 0;
            near(stellar.crit / stellar.nonCrit, 2 + extraCrit / 100);
            const em = 400 + mastery;
            const reactionBonus = 6 * em / (em + 2000);
            const baseMultiplier = 1 + Math.min(0.14, em * 0.00028);
            const resistance = 0.9;
            near(stellar.nonCrit, em * 4.032 * (1 + reactionBonus) * baseMultiplier * resistance);
            near(stellar.expected, (stellar.nonCrit + stellar.crit) / 2);
        }
    }
});

test("R1 Radiance weapon CRIT DMG stays scoped to the actual Stellar-Conduct hit across global reaction selections", () => {
    const results = Object.fromEntries(["none", "stellarConduct"].map(reaction => {
        const payload = scenario(1, "radiance3", reaction).calculate();
        return [reaction, Object.fromEntries(["mitya_normal_1", "mitya_burst", "mitya_gradient_stellar"].map(id => {
            const row = result(payload, id);
            return [id, row];
        }))];
    }));

    for (const reaction of ["none", "stellarConduct"]) {
        for (const id of ["mitya_normal_1", "mitya_burst"]) {
            const row = results[reaction][id];
            assert.equal(row.breakdown.critDamage, 100, `${reaction} ${id} keeps the entered 100% CRIT DMG`);
            assert.equal(row.breakdown.appliedModifiers.some(item =>
                item.modifier.id === "provisional72_w14525_stellar_crit"), false,
            `${reaction} ${id} must not include the weapon's Stellar-Conduct CRIT DMG`);
        }
        const stellar = results[reaction].mitya_gradient_stellar;
        assert.equal(stellar.breakdown.critDamage, 136);
        const weaponCritEffects = stellar.breakdown.appliedModifiers.filter(item =>
            item.modifier.id === "provisional72_w14525_stellar_crit");
        assert.equal(weaponCritEffects.length, 1, `${reaction} special hit receives the weapon effect once`);
        assert.equal(weaponCritEffects[0].value, 36);
    }

    for (const id of ["mitya_normal_1", "mitya_burst"]) {
        for (const field of ["nonCrit", "crit", "expected"]) {
            near(results.stellarConduct[id][field], results.none[id][field]);
        }
    }
});

test("Emblem buffs Mitya's burst while Starsealed Edict affects his Stellar-Conduct charged hit", () => {
    const withoutArtifact = scenario(1, "radiance3");
    const baseline = withoutArtifact.calculate();
    const withArtifact = scenario(1, "radiance3");
    setElement(withArtifact.elements, "genshinArtifactSetMode", "4pc");
    setElement(withArtifact.elements, "genshinArtifactSetOne", "15020");
    const request = withArtifact.engine.buildCalculationRequestFromForm();
    const equipped = withArtifact.engine.calculateDamageRequest(request, withArtifact.calcData);
    const burst = result(equipped, "mitya_burst");
    const emblem = burst.breakdown.appliedModifiers.find(item =>
        item.modifier.id === "4pc_burst_damage_bonus_from_er");
    assert.equal(emblem?.value, 25);
    near(burst.nonCrit / result(baseline, "mitya_burst").nonCrit, 1.75 / 1.5);
    for (const id of ["mitya_normal_1", "mitya_gradient_stellar"]) {
        near(result(equipped, id).expected, result(baseline, id).expected);
    }
});
