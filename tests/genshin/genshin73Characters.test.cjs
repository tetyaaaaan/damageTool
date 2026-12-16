"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createScenarioHarness, prepareScenarioInputs, setConditionElement } = require("./helpers/calcScenarioHarness.cjs");
const base = "../../games/genshin/data/v2/version-transitions/7.2-to-7.3/";
for (const [name,id] of [["anastasya","10000149"],["danica","10000147"]]) {
    const overlay = require(base + name + "-currentcalc.json");
    const source = require(base + "sources/" + name + "-currentcalc/release-extracted.json");
    test(name + " release data is connected with unique hits and accurate level parameters", () => {
        assert.equal(source.version_tag, "7.3.0");
        assert.equal(source.dto.character_id, Number(id));
        assert.equal(overlay.characters[id].nameJa, source.dto.name.text);
        const entries = Object.values(overlay.talentScalings[id]).flatMap(g => g.entries);
        assert.equal(new Set(entries.map(e => e.id)).size, entries.length);
        assert.ok(entries.every(e => Object.keys(e.scalings[0].valuesByLevel).length === 15));
        const normal = entries[0];
        assert.ok(Math.abs(normal.scalings[0].valuesByLevel[10] - source.dto.talents[0].levels[9].parameters[0]*100) < 1e-9);
        assert.equal(overlay.baseStats.characters[id].baseProps["1"], source.dto.attributes.find(a => a.attribute_id === 1).value);
        assert.equal(Object.keys(overlay.characterConstellations[id].constellations).length, 6);
        assert.ok(overlay.talentModifiers[id].passives.length >= 3);
        assert.ok(fs.existsSync(path.resolve(__dirname,"../..",overlay.characters[id].imagePath)));
    });
}



const anastasyaId = "10000149";
const danicaId = "10000147";

function scenario(characterId, constellation = 0) {
    const { sandbox, elements, calcData } = createScenarioHarness();
    const loader = vm.createContext({ window: {}, console });
    for (const filename of ["genshinDataContract.js", "genshinCalcData.js"]) {
        vm.runInContext(fs.readFileSync(path.resolve(__dirname, "../../games/js", filename), "utf8"), loader);
    }
    const overlays = ["anastasya", "danica"].map(name => require(base + name + "-currentcalc.json"));
    const status = loader.window.GenshinCalcData.applyProvisional70Data(calcData, overlays, [], "7.3");
    assert.equal(status.rejected, 0);
    prepareScenarioInputs(elements, {
        characterId, constellation,
        stats: { atk: 2000, baseAtk: 800, elementalMastery: 0, critRate: 30, critDamage: 100, elementDamageBonus: 0 }
    });
    const engine = sandbox.GenshinCalcEngine;
    return {
        request: () => engine.buildCalculationRequestFromForm(),
        evaluate: (request = engine.buildCalculationRequestFromForm()) => engine.calculateDamageRequest(request, calcData),
        condition: (group, value) => setConditionElement(elements, "character:" + characterId + ":group:" + group, "option", value)
    };
}

function findHit(result, id) {
    const hit = result.results.find(row => row.entry.id === id);
    assert.ok(hit, id);
    return hit;
}

function expectTriple(hit, expectedNonCrit, critDamage = 100) {
    assert.ok(Math.abs(hit.nonCrit - expectedNonCrit) < 1e-6, hit.entry.id + " nonCrit");
    assert.ok(Math.abs(hit.crit - expectedNonCrit * (1 + critDamage / 100)) < 1e-6, hit.entry.id + " crit");
    assert.ok(Math.abs(hit.expected - expectedNonCrit * (1 + 0.30 * critDamage / 100)) < 1e-6, hit.entry.id + " expected");
}

function partyProvider(request, characterId, { constellation = 0, atk = 1500, baseAtk = 500, burst = 10 } = {}) {
    request.party = {
        schemaVersion: 2, focusSlot: 1, conditionStates: {},
        members: [
            { slot: 1, enabled: true, role: "main", characterId: request.characterId, stats: request.stats, equipment: {}, buffStates: {} },
            { slot: 2, enabled: true, role: "support", characterId, level: 90, constellation,
                talentLevels: { normal: 10, skill: 10, burst }, stats: { atk, baseAtk, elementalMastery: 0 },
                equipment: {}, buffStates: {} }
        ]
    };
    return (group, option) => {
        request.party.conditionStates["party:2:" + characterId + ":group:" + group] = { enabled: true, option };
    };
}

test("Anastasya's blessing and radiance select the right hits with no conversion of the cast", () => {
    const calc = scenario(anastasyaId);
    const attack = findHit(calc.evaluate(), "anastasya_normal_0");
    expectTriple(attack, 2000 * 0.783173 * 0.5 * 0.9);
    calc.condition("anastasya_blessing", "love");
    const love = calc.evaluate();
    assert.equal(findHit(love, "anastasya_crown").breakdown.hitCount, 2);
    assert.equal(love.results.some(row => row.entry.id === "anastasya_crownSC"), false);
    calc.condition("anastasya_radiance", "conduct");
    const conduct = calc.evaluate();
    expectTriple(findHit(conduct, "anastasya_crownSC"), 2000 * 0.6048 * 1.4 * 1.14 * 0.9, 112);
    expectTriple(findHit(conduct, "anastasya_tap"), 2000 * 2.1276 * 0.5 * 0.9, 112);
    assert.equal(findHit(conduct, "anastasya_crown_remaining").breakdown.hitCount, 1);
    assert.equal(conduct.results.some(row => row.entry.id === "anastasya_crown"), false);
    calc.condition("anastasya_radiance", "swirl");
    assert.equal(findHit(calc.evaluate(), "anastasya_crownSS").entry.directReactionId, "stellarSwirl");
    calc.condition("anastasya_blessing", "honorBurst");
    const honor = calc.evaluate();
    assert.equal(honor.results.some(row => /anastasya_(crown|normal_0|charged)/.test(row.entry.id)), false);
    assert.equal(findHit(honor, "anastasya_spearSS0").entry.attackType, "normalAttack");
    assert.equal(findHit(honor, "anastasya_spear2_remaining").breakdown.hitCount, 1);
    assert.equal(findHit(honor, "anastasya_annihilation").entry.attackType, "skill");
    assert.equal(findHit(honor, "anastasya_annihilation").breakdown.hitCount, 5);
});

test("Anastasya's Burst and C2 scope the two damage forms and the party recipient", () => {
    const calc = scenario(anastasyaId, 2);
    calc.condition("anastasya_blessing", "loveBurst");
    calc.condition("anastasya_radiance", "conduct");
    const love = calc.evaluate();
    const crown = findHit(love, "anastasya_crownSC");
    expectTriple(crown, 2120 * 0.6048 * 1.4 * 1.14 * 1.3 * 1.05 * 0.9, 162);
    assert.equal(crown.breakdown.reactionBonus, 30);
    assert.equal(findHit(love, "anastasya_tap").breakdown.critDamage, 112);
    calc.condition("anastasya_blessing", "honor");
    const honor = calc.evaluate();
    const spear = findHit(honor, "anastasya_spearSC0");
    assert.equal(spear.breakdown.critDamage, 112);
    assert.ok(Math.abs(spear.breakdown.finalDamageMultiplier - 1.30 * 1.05) < 1e-9);
    assert.equal(findHit(honor, "anastasya_tap").breakdown.finalDamageMultiplier, 1);

    const ally = scenario(danicaId);
    ally.condition("danica_anchor_state", "field");
    const request = ally.request();
    const set = partyProvider(request, anastasyaId, { constellation: 2 });
    set("anastasya_blessing", "loveBurst");
    const party = ally.evaluate(request);
    const star = findHit(party, "danica_burstSC1");
    assert.equal(star.breakdown.reactionBonus, 30);
    assert.equal(star.breakdown.critDamage, 162);
    assert.equal(findHit(party, "danica_skill").breakdown.critDamage, 112);
    assert.equal(party.context.effectiveStats.atk, 2000);
    assert.equal(party.context.effectiveStats.elementalMastery, 60);
    set("anastasya_blessing", "honor");
    const honorParty = ally.evaluate(request);
    assert.equal(findHit(honorParty, "danica_burstSC1").breakdown.critDamage, 112);
    assert.equal(findHit(honorParty, "danica_burstSC1").breakdown.finalDamageMultiplier, 1.05);
});

test("Danica's Anchor changes the scoped resistance while Guard uses the provider's ATK", () => {
    const calc = scenario(danicaId, 1);
    const initial = findHit(calc.evaluate(), "danica_skill");
    expectTriple(initial, 2000 * 0.769536 * 0.5 * 0.9);
    calc.condition("danica_anchor_state", "anchor");
    const standard = calc.evaluate();
    assert.equal(findHit(standard, "danica_skill").breakdown.resistance, -5);
    assert.equal(standard.results.some(row => row.entry.id === "danica_burstSC1"), false);
    calc.condition("danica_anchor_state", "stellar");
    calc.condition("danica_maid", "guardBurst");
    const radiant = calc.evaluate();
    const atk = 2000 + 800 * 0.2;
    const effectiveAtk = atk + Math.min(400, atk * 0.10) * 2;
    assert.equal(radiant.context.effectiveStats.atk, effectiveAtk);
    expectTriple(findHit(radiant, "danica_skill"), effectiveAtk * 0.769536 * 0.5 * 1.1);
    expectTriple(findHit(radiant, "danica_burstSC1"), effectiveAtk * 0.795888 * 1.4 * 1.14 * 1.1);
    assert.equal(findHit(radiant, "danica_burst234").breakdown.hitCount, 3);

    const ally = scenario(anastasyaId);
    const request = ally.request();
    const set = partyProvider(request, danicaId);
    const base = ally.evaluate(request);
    const normal = findHit(base, "anastasya_normal_0");
    const cryo = findHit(base, "anastasya_tap");
    set("danica_anchor_state", "offField");
    assert.equal(findHit(ally.evaluate(request), "anastasya_tap").nonCrit, cryo.nonCrit);
    set("danica_anchor_state", "offFieldStellar");
    const star = ally.evaluate(request);
    assert.equal(findHit(star, "anastasya_tap").breakdown.resistance, -20);
    assert.equal(findHit(star, "anastasya_normal_0").nonCrit, normal.nonCrit);
    set("danica_maid", "guardBurst");
    const team = ally.evaluate(request);
    assert.equal(team.context.effectiveStats.atk, 2160);
    expectTriple(findHit(team, "anastasya_tap"), 2160 * 2.1276 * 0.5 * 1.1);
    request.party.members[1].stats.atk = 5000;
    assert.equal(ally.evaluate(request).context.effectiveStats.atk, 2400);

    const outside = scenario("10000021");
    const outsideRequest = outside.request();
    const setOutside = partyProvider(outsideRequest, danicaId);
    const result = outside.evaluate(outsideRequest);
    setOutside("danica_anchor_state", "offFieldStellar");
    const debuffed = outside.evaluate(outsideRequest);
    for (const row of result.results) {
        if (row.entry.element !== "雷" && row.entry.element !== "氷") {
            assert.equal(findHit(debuffed, row.entry.id).nonCrit, row.nonCrit);
        }
    }
});

test("Danica damage bonuses recognize the Sweep and the selected Stellar hit", () => {
    const calc = scenario(danicaId, 6);
    calc.condition("danica_anchor_state", "stellar");
    calc.condition("danica_maid", "sweep");
    const noBurst = calc.evaluate();
    calc.condition("danica_maid", "sweepBurst");
    const burst = calc.evaluate();
    assert.ok(findHit(burst, "danica_sweep").breakdown.reactionBonus > 150);
    assert.ok(findHit(burst, "danica_sweep").crit > findHit(noBurst, "danica_sweep").crit);
    assert.equal(findHit(burst, "danica_burstSC1").nonCrit, findHit(noBurst, "danica_burstSC1").nonCrit);
    assert.equal(findHit(burst, "danica_skill").nonCrit, findHit(noBurst, "danica_skill").nonCrit);
    assert.equal(findHit(burst, "danica_burstSC1").breakdown.finalDamageMultiplier, 1.15);
    assert.equal(findHit(burst, "danica_skill").breakdown.finalDamageMultiplier, 1);
    calc.condition("danica_hymn", "one");
    assert.ok(findHit(calc.evaluate(), "danica_sweep").nonCrit > findHit(burst, "danica_sweep").nonCrit);
});
