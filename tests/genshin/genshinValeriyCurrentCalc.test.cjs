"use strict";
const assert=require("node:assert/strict");
const test=require("node:test");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const {createScenarioHarness,prepareScenarioInputs,setConditionElement}=require("./helpers/calcScenarioHarness.cjs");
const ID="10000137";
const root=path.resolve(__dirname,"../..");
const overlay=require("../../games/genshin/data/v2/version-transitions/7.1-to-7.2/valeriy-currentcalc.json");
function fixture(constellation=0){
    const f=createScenarioHarness();
    const box={window:{},console};
    vm.createContext(box);
    for(const file of ["genshinDataContract.js","genshinCalcData.js"]){
        vm.runInContext(fs.readFileSync(path.join(root,"games/js",file),"utf8"),box,{filename:file});
    }
    box.window.GenshinCalcData.applyProvisional70Data(f.calcData,[overlay],[],"7.2");
    prepareScenarioInputs(f.elements,{characterId:ID,constellation,stats:{atk:1800,baseAtk:900,hp:20000,baseHp:10000,def:900,elementalMastery:100,critRate:50,critDamage:100,elementDamageBonus:0}});
    f.engine=f.sandbox.GenshinCalcEngine;
    f.request=f.engine.buildCalculationRequestFromForm();
    f.calculate=()=>f.engine.calculateDamageRequest(f.request,f.calcData);
    return f;
}
function row(result,id){
    const found=result.results.find(r=>r.entry.id==="valeriy_"+id);
    assert.ok(found,id);
    return found;
}
function state(f,name,value,kind="option"){
    const key="character:"+ID+":group:"+name;
    for(const field of ["conditionByModifier","complexConditionByModifier"]){
        f.request.uiState[field] ||= {};
        f.request.uiState[field][key]={enabled:true,[kind]:value};
    }
}
function close(actual,expected){
    assert.ok(Math.abs(actual-expected)<1e-6,actual+" !== "+expected);
}
test("Valeriy ordinary and special charged attacks switch at the energy threshold",()=>{
    const f=fixture();
    const base=f.calculate();
    assert.ok(row(base,"charged"));
    assert.equal(base.results.some(r=>r.entry.id==="valeriy_cannon"),false);
    state(f,"valeriy_impact_energy","ready");
    const ready=f.calculate();
    assert.equal(ready.results.some(r=>r.entry.id==="valeriy_charged"),false);
    close(row(ready,"cannon").nonCrit,1800*4.1256*0.5*0.9);
    close(row(ready,"cannon").crit,1800*4.1256*0.5*0.9*2);
    close(row(ready,"cannon").expected,1800*4.1256*0.5*0.9*1.5);
});
test("Valeriy C6 intrinsic damage bonus applies to cannon and shells only",()=>{
    const base=fixture(),c6=fixture(6);
    for(const f of [base,c6])state(f,"valeriy_impact_energy","ready");
    const plain=base.calculate(),enhanced=c6.calculate();
    for(const name of ["normal_1","skill","burst"])close(row(enhanced,name).nonCrit,row(plain,name).nonCrit);
    for(const name of ["cannon","burst_shell"])close(row(enhanced,name).nonCrit,row(plain,name).nonCrit*2);
});
test("Valeriy Advance Order applies attack-referenced ordinary Electro flat damage",()=>{
    const f=fixture();
    const base=f.calculate();
    state(f,"valeriy_advance_order","electro");
    const order=f.calculate();
    close(row(order,"skill").nonCrit-row(base,"skill").nonCrit,1800*0.43776*0.5*0.9);
    close(row(order,"normal_1").nonCrit,row(base,"normal_1").nonCrit);
});


test("Advance Order includes the energy-derived addition once per hit",()=>{
    const f=fixture(4);
    state(f,"valeriy_advance_order","electro");
    const base=f.calculate();
    state(f,"valeriy_advance_order_consumed",130,"stack");
    const order=f.calculate();
    close(row(order,"skill").nonCrit-row(base,"skill").nonCrit,1800*0.003*130*0.5*0.9);
    close(row(order,"normal_1").nonCrit,row(base,"normal_1").nonCrit);
});
test("C6 target debuff grants Crit Rate to Electro hits and Crit DMG only to Electro Stellar Conduct",()=>{
    const f=fixture(6);
    state(f,"valeriy_c6_enemy_hit","hit");
    const payload=f.calculate();
    const active=f.engine.collectActiveModifiers(f.calcData,payload.context);
    const probe=(element,directReactionId)=>f.engine.applyModifiersToDamageEntry({id:"probe",element,directReactionId,attackType:"skill",damageType:"skill",group:"skill"},payload.context,active).totals;
    assert.equal(probe("雷","").critRateBonus,10);
    assert.equal(probe("雷","").critDamageBonus,0);
    assert.equal(probe("雷","stellarConduct").critDamageBonus,40);
    assert.equal(probe("氷","stellarConduct").critDamageBonus,0);
});


test("Valeriy support uses provider Normal Attack level and ATK on Electro Stellar Conduct only",()=>{
    const f=fixture();
    const recipientId="10000136";
    f.request.characterId=recipientId;
    f.request.party={schemaVersion:2,focusSlot:1,conditionStates:{},members:[
        {slot:1,enabled:true,role:"main",characterId:recipientId,constellation:0,level:90,stats:{atk:1800,elementalMastery:400,critRate:50,critDamage:100},buffStates:{},equipment:{weaponId:"",artifactSetIds:[]}},
        {slot:2,enabled:true,role:"support",characterId:ID,constellation:4,level:90,talentLevels:{normal:13,skill:1,burst:1},stats:{atk:1500,elementalMastery:200},buffStates:{},equipment:{weaponId:"",artifactSetIds:[]}}
    ]};
    const key="party:2:"+ID+":group:";
    f.request.party.conditionStates[key+"valeriy_advance_order"]={option:"stellar",enabled:true};
    f.request.party.conditionStates[key+"valeriy_advance_order_consumed"]={stack:130,enabled:true};
    f.request.party.conditionStates[key+"valeriy_c2_after_skill"]={option:"active",enabled:true};
    const payload=f.calculate();
    close(payload.context.effectiveStats.elementalMastery,200);
    const active=f.engine.collectActiveModifiers(f.calcData,payload.context);
    const probe=(element,directReactionId,attackType="skill")=>f.engine.applyModifiersToDamageEntry({id:"probe",element,directReactionId,attackType,damageType:attackType,group:"skill"},payload.context,active).totals;
    const source=overlay.talentModifiers[ID].passives[0].modifiers.find(m=>m.id==="valeriy_order_stellar");
    for (const attackType of ["normalAttack", "chargedAttack", "plungingAttack", "skill", "burst"]) {
        close(probe("雷", "stellarConduct", attackType).reactionAdditiveBaseDamage, 1500 * (source.valueByLevel[13] + 130 * 0.9) / 100);
    }
    close(probe("氷","stellarConduct").reactionAdditiveBaseDamage,0);
    close(probe("雷","stellarConduct","extraDamage").reactionAdditiveBaseDamage,0);
    close(probe("雷","stellarConduct","reaction").reactionAdditiveBaseDamage,0);
    close(probe("雷","").additiveBaseDamage,0);
});

test("Advance Order adds damage to Razor's skill once and excludes his overflow lightning", () => {
    const f = fixture();
    const razorId = "10000020";
    const lightningId = "t_10000020_lockedPassive_overflow_lightning";
    prepareScenarioInputs(f.elements, { characterId: razorId, stats: { atk: 2000, critRate: 0, critDamage: 0, elementDamageBonus: 0 } });
    const lightningModifier = f.calcData.talentModifiers[razorId].passives
        .find(passive => passive.sourceId === "lockedPassive").modifiers
        .find(modifier => modifier.id === lightningId);
    const lightningKey = f.sandbox.GenshinModifierAnalyzer.modifierStateKey(lightningModifier, "talent:lockedPassive");
    setConditionElement(f.elements, lightningKey, "option", "active");
    f.request = f.engine.buildCalculationRequestFromForm();
    f.request.party = {
        schemaVersion: 2, focusSlot: 1, conditionStates: {}, members: [
            { slot: 1, enabled: true, role: "main", characterId: razorId, constellation: 0, level: 90,
                equipment: { weaponId: "", artifactSetIds: [] }, buffStates: {} },
            { slot: 2, enabled: true, role: "support", characterId: ID, constellation: 4, level: 90,
                talentLevels: { normal: 13, skill: 1, burst: 1 }, stats: { atk: 1500 },
                equipment: { weaponId: "", artifactSetIds: [] }, buffStates: {} }
        ]
    };
    const stateKey = "party:2:" + ID + ":group:";
    f.request.party.conditionStates[stateKey + "valeriy_advance_order_consumed"] = { enabled: true, stack: 40 };
    const before = f.calculate();
    f.request.party.conditionStates[stateKey + "valeriy_advance_order"] = { enabled: true, option: "electro" };
    const after = f.calculate();
    const find = (payload, id) => payload.results.find(hit => hit.entry.id === id);
    const skillBefore = find(before, "skilldamage");
    const skillAfter = find(after, "skilldamage");
    const lightningBefore = find(before, lightningId);
    const lightningAfter = find(after, lightningId);

    close(lightningBefore.nonCrit, 1350);
    close(lightningAfter.nonCrit, lightningBefore.nonCrit);
    close(lightningAfter.breakdown.additiveBaseDamage, 0);
    assert.equal(lightningAfter.breakdown.appliedModifiers.some(item => item.modifier.id?.startsWith("valeriy_order_")), false);
    close(skillAfter.breakdown.additiveBaseDamage, 955.2);
    close(skillAfter.nonCrit - skillBefore.nonCrit, 955.2 * 0.5 * 0.9);
    const skillOrderIds = Array.from(skillAfter.breakdown.appliedModifiers)
        .map(item => item.modifier.id).filter(id => id?.startsWith("valeriy_order_")).sort();
    assert.deepEqual(skillOrderIds, ["valeriy_order_a4_electro", "valeriy_order_electro"]);
});
