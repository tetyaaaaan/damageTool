"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { repositoryRoot } = require("./helpers/browserScriptHarness.cjs");
const { createScenarioHarness, prepareScenarioInputs, setElement } = require("./helpers/calcScenarioHarness.cjs");

const WEAPON = "15304";
const GANYU = "10000037";
const FLIGHT_KEY = `weapon:${WEAPON}:group:slingshotFlightTime`;
const ARROW_IDS = ["normal_1damage", "aimed_shot", "fully_charged_aimed_shot", "damage"];
const OTHER_IDS = [["normalAttack", "damage_2"], ["skill", "skilldamage"], ["burst", "damage_3"]];

function request(harness, { characterId = GANYU, refinement = 1, option } = {}) {
    prepareScenarioInputs(harness.elements, { characterId, weaponId: WEAPON, stats: { atk: 2000 } });
    setElement(harness.elements, "genshinWeaponRefinement", `R${refinement}`);
    const result = harness.sandbox.GenshinCalcEngine.buildCalculationRequestFromForm();
    if (option !== undefined) result.uiState.complexConditionByModifier[FLIGHT_KEY] = { option };
    return result;
}

function appliedValues(row) {
    return Array.from(row.breakdown.appliedModifiers.filter((item) => item.source === `weapon:${WEAPON}`), (item) => item.value);
}

function attack(payload, group, id) {
    const row = payload.results.find((item) => item.entry.group === group && item.entry.id === id);
    assert.ok(row, `${group}:${id}`);
    return row;
}

test("Slingshot uses one flight value per arrow at R1–R5 and leaves Bloom, Skill and Burst unchanged", () => {
    const harness = createScenarioHarness();
    const { sandbox, calcData } = harness;
    const calculate = (options) => sandbox.GenshinCalcEngine.calculateDamageRequest(request(harness, options), calcData);
    const base = calculate({});
    for (const [refinement, short] of [[1, 36], [2, 42], [3, 48], [4, 54], [5, 60]]) {
        for (const [option, bonus] of [["inactive", 0], ["short", short], ["boundary", 0], ["long", -10]]) {
            const result = calculate({ refinement, option });
            for (const id of ARROW_IDS) {
                const row = attack(result, "normalAttack", id);
                const neutral = attack(base, "normalAttack", id);
                assert.deepEqual(appliedValues(row), bonus ? [bonus] : [], `R${refinement} ${option} ${id}`);
                assert.equal(row.breakdown.damageBonus - neutral.breakdown.damageBonus, bonus);
                assert.equal(Math.sign(row.nonCrit - neutral.nonCrit), Math.sign(bonus));
            }
            for (const [group, id] of OTHER_IDS) {
                const row = attack(result, group, id);
                const neutral = attack(base, group, id);
                assert.deepEqual(appliedValues(row), []);
                for (const key of ["nonCrit", "crit", "expected"]) assert.equal(row[key], neutral[key]);
            }
        }
    }
});

test("Slingshot separates other bow characters' generated arrows from non-arrow follow-ups", () => {
    const harness = createScenarioHarness();
    const { sandbox, calcData } = harness;
    for (const [characterId, id, expected] of [["10000069", "damage_2", [36]], ["10000033", "damage_2", []], ["10000084", "damage_2", []], ["10000095", "damage", []]]) {
        const payload = sandbox.GenshinCalcEngine.calculateDamageRequest(request(harness, { characterId, option: "short" }), calcData);
        assert.deepEqual(appliedValues(attack(payload, "normalAttack", id)), expected, characterId);
    }
});

test("Slingshot renders one flight selector, ignores saved legacy stacks, and shows the long-flight reduction", () => {
    const harness = createScenarioHarness();
    const { sandbox, calcData, elements } = harness;
    vm.runInContext(fs.readFileSync(path.join(repositoryRoot, "games/js/genshinCalcRenderer.js"), "utf8"), sandbox);
    const input = request(harness);
    elements.genshinJsonConditionCards = { innerHTML: "" };
    input.uiState.conditionByModifier[`weapon:${WEAPON}:w_15304_damage_1`] = { enabled: true };
    input.uiState.complexConditionByModifier[`weapon:${WEAPON}:group:fallback_9df85acb`] = { stack: 3 };
    const panel = sandbox.GenshinCalcConditions.conditionPanelState(input, calcData);
    const controls = panel.cards.find((card) => card.id === "weapon").sections.flatMap((section) => section.controls);
    assert.equal(controls.length, 1);
    assert.equal(controls[0].type, "option");
    assert.equal(controls[0].key, FLIGHT_KEY);
    assert.equal(controls[0].value, "inactive");
    const engine = sandbox.GenshinCalcEngine;
    assert.deepEqual(appliedValues(attack(engine.calculateDamageRequest(input, calcData), "normalAttack", ARROW_IDS[0])), []);

    input.uiState.complexConditionByModifier[FLIGHT_KEY] = { option: "long" };
    const longPanel = sandbox.GenshinCalcConditions.conditionPanelState(input, calcData);
    sandbox.GenshinCalcRenderer.renderConditionCards(longPanel, input, calcData);
    assert.match(elements.genshinJsonConditionCards.innerHTML, /data-genshin-condition-key="weapon:15304:group:slingshotFlightTime"/);
    assert.match(elements.genshinJsonConditionCards.innerHTML, /<strong>-10%<\/strong>/);
    assert.doesNotMatch(elements.genshinJsonConditionCards.innerHTML, /\+-10%/);
});
