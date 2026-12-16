"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const data = require("../../games/genshin/data/v2/version-transitions/7.2-to-7.3/artifacts-currentcalc.json");

test("7.3 artifact candidates retain the announced set bonuses", () => {
    assert.equal(data.artifactSets["15049"].nameJa, "創始の遺物");
    assert.equal(data.artifactSets["15050"].nameJa, "遥天奉翠華引");
    const epochal = data.artifactSetModifiers["15049"];
    const empyrean = data.artifactSetModifiers["15050"];
    assert.equal(epochal.twoPiece[0].value, 18);
    assert.deepEqual(epochal.twoPiece[0].applyTo, ["atkPercent"]);
    assert.equal(empyrean.twoPiece[0].value, 20);
    assert.deepEqual(empyrean.twoPiece[0].applyTo, ["energyRecharge"]);
    assert.ok(epochal.fourPiece.every((modifier) => modifier.valueByStack["1"] === 20 && modifier.valueByStack["2"] === 20));
    assert.ok(epochal.fourPiece.every((modifier) => modifier.targetElements.includes("氷")));
    assert.deepEqual(epochal.fourPiece.slice(1).map((modifier) => modifier.targetDirectReactionId), ["stellarSwirl", "stellarConduct"]);
    assert.deepEqual(empyrean.fourPiece[0].applyTo, ["skillDamageBonus", "burstDamageBonus"]);
    assert.equal(empyrean.fourPiece[0].value, 25);
});
const { createScenarioHarness, prepareScenarioInputs } = require("./helpers/calcScenarioHarness.cjs");

test("7.3 artifact bonuses reach the calculation with scoped conditions", () => {
    const { sandbox, elements, calcData } = createScenarioHarness();
    Object.assign(calcData.artifactSetModifiers, data.artifactSetModifiers);
    prepareScenarioInputs(elements, { characterId: "10000133", stats: { critRate: 50, critDamage: 100 } });
    elements.genshinArtifactSetMode = { value: "4pc" };
    elements.genshinArtifactSetOne = { value: "15049" };
    const engine = sandbox.GenshinCalcEngine;
    const request = engine.buildCalculationRequestFromForm();
    const source = "artifact4:15049";
    const modifier = engine.normalizeArtifactModifier(calcData.artifactSetModifiers["15049"].fourPiece[0], source, request);
    const key = sandbox.GenshinModifierAnalyzer.modifierStateKey(modifier, source);
    request.uiState.conditionByModifier ||= {};
    request.uiState.complexConditionByModifier ||= {};
    for (const stacks of [0, 1, 2]) {
        const state = { enabled: stacks > 0, stack: stacks, option: "" };
        request.uiState.conditionByModifier[key] = { ...state };
        request.uiState.complexConditionByModifier[key] = { ...state };
        const payload = engine.calculateDamageRequest(request, calcData);
        const collected = engine.collectActiveModifiers(calcData, payload.context);
        for (const [element, reaction, expected] of [["氷", "", stacks ? 20 : 0], ["炎", "", 0], ["氷", "stellarSwirl", stacks ? 40 : 0], ["氷", "stellarConduct", stacks ? 40 : 0], ["氷", "vaporize", stacks ? 20 : 0]]) {
            const entry = { id: "fixture", group: reaction ? "reaction" : "normalAttack", attackType: reaction ? "reaction" : "normalAttack", element, directReactionId: reaction || undefined };
            const result = engine.applyModifiersToDamageEntry(entry, payload.context, collected);
            assert.equal(result.totals.critRateBonus, expected, `${stacks} ${element} ${reaction}`);
        }
    }
});

test("15050 skill and burst bonuses and persistent two-piece stats are isolated", () => {
    for (const setId of ["15049", "15050"]) {
        const { sandbox, elements, calcData } = createScenarioHarness();
        Object.assign(calcData.artifactSetModifiers, data.artifactSetModifiers);
        prepareScenarioInputs(elements, { characterId: "10000037", stats: { atk: 2000, baseAtk: 1000, critRate: 50, critDamage: 100, energyRecharge: 120 } });
        elements.genshinArtifactSetMode = { value: "4pc" };
        elements.genshinArtifactSetOne = { value: setId };
        const engine = sandbox.GenshinCalcEngine;
        const request = engine.buildCalculationRequestFromForm();
        request.inputProvenance = sandbox.GenshinInputProvenance.resolveStatsProvenance({ atk: "uid", energyRecharge: "uid" });
        const withSet = engine.calculateDamageRequest(request, calcData);
        const collected = engine.collectActiveModifiers(calcData, withSet.context);
        assert.equal(withSet.context.effectiveStats.atk, 2000);
        assert.equal(withSet.context.effectiveStats.energyRecharge, 120);
        elements.genshinArtifactSetMode.value = "2pc2pc";
        const twoPieceRequest = engine.buildCalculationRequestFromForm();
        twoPieceRequest.inputProvenance = request.inputProvenance;
        const twoPiece = engine.calculateDamageRequest(twoPieceRequest, calcData);
        assert.equal(twoPiece.context.artifactSetMode, "2pc2pc");
        assert.equal(twoPiece.context.effectiveStats.atk, 2000);
        assert.equal(twoPiece.context.effectiveStats.energyRecharge, 120);
        assert.equal(engine.collectActiveModifiers(calcData, twoPiece.context).applied.some(
            (item) => item.source === "artifact4:" + setId), false);
        for (const [attackType, damageType, expected] of [["normalAttack", "normal", 0], ["chargedAttack", "charged", 0], ["skill", "skill", 25], ["burst", "burst", 25]]) {
            const entry = { id: "fixture", group: "talent", attackType, damageType, element: "氷" };
            const result = engine.applyModifiersToDamageEntry(entry, withSet.context, collected);
            const bonuses = result.applied.filter((item) => item.modifier?.artifactSetId === setId && item.modifier?.id === "4pc_skill_burst_damage");
            assert.equal(bonuses.reduce((total, item) => total + item.value, 0), setId === "15050" ? expected : 0, `${setId} ${attackType}`);
        }
    }
});


test("15049 uses the element of the selected standalone Stellar Swirl hit", () => {
    const fixture = createScenarioHarness();
    const loader = vm.createContext({ window: {}, console });
    for (const script of ["genshinDataContract.js", "genshinCalcData.js"]) {
        vm.runInContext(fs.readFileSync(path.resolve(__dirname, "../../games/js", script), "utf8"), loader);
    }
    const calcLoader = loader.window.GenshinCalcData;
    const swirl = require("../../games/genshin/data/v2/candidates/7.0-provisional-stellar-swirl.json");
    assert.equal(calcLoader.applyProvisional70Data(fixture.calcData, [swirl], []).rejected, 0);
    assert.equal(calcLoader.applyProvisional70Data(fixture.calcData, [data], [], "7.3").rejected, 0);
    prepareScenarioInputs(fixture.elements, {
        characterId: "10000037", stats: { critRate: 30, critDamage: 100, elementalMastery: 0 }
    });
    fixture.elements.genshinArtifactSetMode = { value: "4pc" };
    fixture.elements.genshinArtifactSetOne = { value: "15049" };
    const engine = fixture.sandbox.GenshinCalcEngine;
    const request = engine.buildCalculationRequestFromForm();
    request.reactionOptionKey = "stellarSwirl";
    const source = "artifact4:15049";
    const modifier = engine.normalizeArtifactModifier(data.artifactSetModifiers["15049"].fourPiece[0], source, request);
    const key = fixture.sandbox.GenshinModifierAnalyzer.modifierStateKey(modifier, source);
    for (const stack of [0, 1, 2]) {
        const state = { enabled: stack > 0, stack };
        request.uiState.conditionByModifier[key] = state;
        request.uiState.complexConditionByModifier[key] = state;
        for (const variant of ["initialAnemo", "vortex1", "vortex2"]) {
            request.manualInputs.stellarSwirlVariant = variant;
            const result = engine.calculateDamageRequest(request, fixture.calcData);
            const row = result.results.find(item => item.entry.id === "reaction_stellarSwirl");
            const cryo = variant !== "initialAnemo";
            assert.equal(row.breakdown.reaction.damageElement, cryo ? "Cryo" : "Anemo");
            assert.equal(row.breakdown.critRate, cryo && stack > 0 ? 70 : 30);
        }
    }
});
