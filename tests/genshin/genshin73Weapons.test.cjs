"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const { createScenarioHarness, prepareScenarioInputs, setConditionElement, setElement } = require("./helpers/calcScenarioHarness.cjs");
const root = path.resolve(__dirname, "../..");
const dataDirectory = "games/genshin/data/v2/version-transitions/7.2-to-7.3/";
const read = (file) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
const doc = read(dataDirectory + "weapons-currentcalc.json");

function fixture(id, rank = 1) {
    const harness = createScenarioHarness();
    const box = vm.createContext({ window: {}, console });
    for (const file of ["genshinDataContract.js", "genshinCalcData.js"]) {
        vm.runInContext(fs.readFileSync(path.join(root, "games/js", file), "utf8"), box);
    }
    const status = box.window.GenshinCalcData.applyProvisional70Data(harness.calcData, [doc], [], "7.3");
    assert.equal(status.rejected, 0);
    prepareScenarioInputs(harness.elements, {
        characterId: "10000025", weaponId: id,
        stats: { atk: 1800, baseAtk: 900, elementalMastery: 0, critRate: 50, critDamage: 100, energyRecharge: 100 }
    });
    setElement(harness.elements, "genshinWeaponRefinement", "R" + rank);
    return { ...harness, engine: harness.sandbox.GenshinCalcEngine };
}

function state(fixture, id, group, value) {
    setConditionElement(fixture.elements, "weapon:" + id + ":group:" + group, "option", value);
}

function calculate(fixture) {
    return fixture.engine.calculateDamageRequest(fixture.engine.buildCalculationRequestFromForm(), fixture.calcData);
}

function near(actual, expected) {
    assert.ok(Math.abs(actual - expected) < 1e-6, actual + " != " + expected);
}

function findHit(payload, id) {
    const row = payload.results.find(entry => entry.entry.id === id);
    assert.ok(row, id);
    return row;
}

function probe(fixture, reaction = "stellarConduct") {
    const { engine, calcData } = fixture;
    const payload = calculate(fixture);
    const entry = {
        id: "probe", element: "雷", attackType: "skill", damageType: "skill", group: "skill",
        directReactionId: reaction, levelSource: "skill", scalings: [{ stat: "atk", valuesByLevel: { 10: 100 } }], hitCount: 1
    };
    const active = engine.collectActiveModifiers(calcData, payload.context);
    const modifiers = engine.applyModifiersToDamageEntry(entry, payload.context, active);
    return engine.calculateDamage(entry, payload.context, modifiers);
}

test("7.3 weapons have distinct IDs and refinement effects", () => {
    for (const id of ["15517", "12517", "12438"]) {
        assert.ok(doc.weapons[id]);
        assert.ok(doc.baseStats.weapons[id]);
        assert.ok(doc.weaponEffectRegistry.weapons[id]);
    }
});

test("Silverdawn applies ATK and only Stellar CRIT DMG at each refinement", () => {
    for (const rank of [1, 2, 3, 4, 5]) {
        const f = fixture("15517", rank);
        const starBefore = probe(f);
        const normalBefore = probe(f, "");
        const before = calculate(f);
        state(f, "15517", "w15517_state", "active");
        const starAfter = probe(f);
        const normalAfter = probe(f, "");
        const after = calculate(f);
        const percent = 28 + 12 * rank;
        near(after.context.effectiveStats.atk - before.context.effectiveStats.atk, 900 * percent / 100);
        near(starAfter.crit / starAfter.nonCrit - starBefore.crit / starBefore.nonCrit, percent / 100);
        near(normalAfter.crit / normalAfter.nonCrit, normalBefore.crit / normalBefore.nonCrit);
    }
});

test("Spring Water separates Electro hit and enhanced Stellar bonus", () => {
    for (const rank of [1, 2, 3, 4, 5]) {
        const f = fixture("12517", rank);
        const off = probe(f);
        const offNormal = probe(f, "");
        state(f, "12517", "w12517_state", "electro");
        const first = probe(f);
        state(f, "12517", "w12517_state", "enhanced");
        const enhanced = probe(f);
        const enhancedNormal = probe(f, "");
        const stellarPercent = 15 + 5 * rank;
        const atkPercent = 12 + 4 * rank;
        near(first.nonCrit / off.nonCrit, 1 + stellarPercent / 100);
        near(enhanced.nonCrit / off.nonCrit, (1 + 900 * atkPercent / 180000) * (1 + 2 * stellarPercent / 100));
        near(enhancedNormal.nonCrit / offNormal.nonCrit, 1 + 900 * atkPercent / 180000);
        near(first.crit / first.nonCrit, off.crit / off.nonCrit);
    }
});

test("Blazing Lionfang entry is a separate hit with refinement scaling and independent spark", () => {
    for (const rank of [1, 2, 3, 4, 5]) {
        const f = fixture("12438", rank);
        state(f, "12438", "w12438_entry_state", "active");
        const entryOnly = calculate(f);
        const hit = findHit(entryOnly, "w12438_entry");
        near(hit.breakdown.scalingParts[0].talentMultiplier, 210 + 70 * rank);
        state(f, "12438", "w12438_spark", "active");
        const both = calculate(f);
        near(both.context.effectiveStats.atk - entryOnly.context.effectiveStats.atk, 900 * (15 + 5 * rank) / 100);
        near(findHit(both, "w12438_entry").nonCrit / hit.nonCrit, both.context.effectiveStats.atk / entryOnly.context.effectiveStats.atk);
        state(f, "12438", "w12438_entry_state", "inactive");
        const sparkOnly = calculate(f);
        assert.equal(sparkOnly.results.some(row => row.entry.id === "w12438_entry"), false);
        near(sparkOnly.context.effectiveStats.atk, both.context.effectiveStats.atk);
    }
});

test("Spring Water provider grants only on-field Stellar Conduct, without transferring ATK", () => {
    const f = fixture("10000025");
    const request = f.engine.buildCalculationRequestFromForm();
    request.party = { schemaVersion: 2, focusSlot: 1, conditionStates: {}, members: [
        { slot: 1, enabled: true, role: "main", characterId: request.characterId, stats: { ...request.stats }, equipment: {}, buffStates: {} },
        { slot: 2, enabled: true, role: "support", characterId: "10000021", level: 90, constellation: 0,
          talentLevels: { normal: 10, skill: 10, burst: 10 },
          stats: { atk: 1000, baseAtk: 500, hp: 10000, baseHp: 10000, elementalMastery: 0 },
          equipment: { weaponId: "12517", refinement: 1, artifactSetMode: "none", artifactSetIds: [] }, buffStates: {} }
    ] };
    const evaluate = () => {
        const p = f.engine.calculateDamageRequest(request, f.calcData);
        const entry = { id: "party-probe", element: "雷", attackType: "skill", damageType: "skill", group: "skill",
            directReactionId: "stellarConduct", levelSource: "skill", scalings: [{ stat: "atk", valuesByLevel: {10: 100} }], hitCount: 1 };
        const mods = f.engine.applyModifiersToDamageEntry(entry, p.context, f.engine.collectActiveModifiers(f.calcData, p.context));
        const normal = f.engine.applyModifiersToDamageEntry({ ...entry, directReactionId: "" }, p.context, f.engine.collectActiveModifiers(f.calcData, p.context));
        const offFieldContext = { ...p.context, reactionParticipantEvaluation: true, reactionRecipientOnField: false };
        const offFieldModifiers = f.engine.collectActiveModifiers(f.calcData, offFieldContext);
        const offField = f.engine.applyModifiersToDamageEntry(entry, offFieldContext, offFieldModifiers);
        return { mods: mods.totals, normal: normal.totals, offField: offField.totals, atk: p.context.effectiveStats.atk };
    };
    const before = evaluate();
    const key = "party:2:10000021:group:w12517_state";
    request.party.conditionStates[key] = { enabled: true, option: "electro" };
    request.party.members[1].buffStates[key] = true;
    const first = evaluate();
    request.party.conditionStates[key].option = "enhanced";
    const enhanced = evaluate();
    near(first.mods.reactionBonus - before.mods.reactionBonus, 20);
    near(enhanced.mods.reactionBonus - before.mods.reactionBonus, 40);
    near(enhanced.normal.damageBonus, before.normal.damageBonus);
    near(enhanced.offField.reactionBonus, before.offField.reactionBonus);
    near(enhanced.atk, before.atk);
});



test("7.3 weapon growth matches released levels before and after ascension", async () => {
    const dataPath = "games/genshin/data/base-stats.json";
    const releasePath = "games/genshin/data/v2/version-transitions/7.2-to-7.3/sources/weapons/";
    const sandbox = {
        console,
        document: { readyState: "loading", addEventListener() {} },
        fetch: async (url) => ({
            ok: url === "/" + dataPath || url.endsWith("/7.2-to-7.3/weapons-currentcalc.json"),
            json: async () => url === "/" + dataPath ? read(dataPath) : doc
        })
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(root, "games/js/genshinBaseStats.js"), "utf8"), sandbox);
    await sandbox.GenshinBaseStats.ready;
    for (const id of ["12438", "12517", "15517"]) {
        const released = read(releasePath + id + "-release-stats.json");
        const [attack, secondary] = released.attributes;
        for (const [level, ascension] of [[1, 0], [20, 0], [20, 1], [50, 2], [50, 3], [90, 6]]) {
            const weapon = sandbox.GenshinBaseStats.resolveWeapon(id, level, ascension);
            near(weapon.weaponBaseAtk, attack.value * released.growth[attack.curveId][level] + released.promote[ascension]);
            near(weapon.weaponSecondaryValue, secondary.value * released.growth[secondary.curveId][level] * 100);
        }
        const effect = doc.originalEffectTexts.weapons[id];
        assert.equal(Object.keys(effect.originalTextByRefinement).length, 5);
    }
    assert.match(doc.originalEffectTexts.weapons["15517"].originalTextByRefinement["2"], /攻撃力\+52%/);
    assert.match(doc.originalEffectTexts.weapons["12438"].originalTextByRefinement["5"], /560%/);
});

test("Spring Water excludes the permanent ATK increase from UID-imported ATK", () => {
    const f = fixture("12517");
    const request = f.engine.buildCalculationRequestFromForm();
    request.inputProvenance = f.sandbox.GenshinInputProvenance.resolveStatsProvenance({ atk: "uid" });
    const off = f.engine.calculateDamageRequest(request, f.calcData);
    near(off.context.effectiveStats.atk, 1800);
    state(f, "12517", "w12517_state", "enhanced");
    const enhanced = f.engine.buildCalculationRequestFromForm();
    enhanced.inputProvenance = request.inputProvenance;
    near(f.engine.calculateDamageRequest(enhanced, f.calcData).context.effectiveStats.atk, 1800 + 900 * 0.16);
});
