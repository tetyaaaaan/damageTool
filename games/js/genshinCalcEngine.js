(function () {
    "use strict";

    const REACTION_OPTIONS = {
        none: { reactionId: "none", family: "none", label: "反応なし", enabled: false },
        melt15: { reactionId: "melt", family: "amplifying", label: "溶解 1.5倍", coefficient: 1.5, enabled: true },
        melt20: { reactionId: "melt", family: "amplifying", label: "溶解 2.0倍", coefficient: 2, enabled: true },
        vaporize15: { reactionId: "vaporize", family: "amplifying", label: "蒸発 1.5倍", coefficient: 1.5, enabled: true },
        vaporize20: { reactionId: "vaporize", family: "amplifying", label: "蒸発 2.0倍", coefficient: 2, enabled: true }
    };

    function hydrateReactionContext(context, calcData) {
        const fieldProviders = (context.party?.members || []).filter((member) => member.enabled !== false)
            .map((member) => member.characterId);
        const field = [context.characterId, ...fieldProviders]
            .map((id) => calcData?.characters?.[id]?.stellarConductField).find(Boolean);
        const selectedKey = context.reactionOptionKey || "none";
        const key = selectedKey === "superconduct" && field?.convertsSuperconduct ? "stellarConduct" : selectedKey;
        const definition = calcData?.reactionDefinitions?.options?.[key] || REACTION_OPTIONS[key] || REACTION_OPTIONS.none;
        const family = definition.family || definition.reactionType || "none";
        const damageElement = definition.damageElement === "select"
            ? context.reactionElement || "炎"
            : definition.damageElement || "";
        context.reactionDefinitions = calcData?.reactionDefinitions || {};
        context.stellarConductZeroStackCoefficient = field?.zeroStackCoefficient ?? null;
        context.reactionOption = {
            ...definition,
            key,
            family,
            reactionType: family,
            label: definition.labelJa || definition.label || key,
            coefficient: Number(definition.coefficient ?? definition.baseMultiplier ?? 1),
            baseMultiplier: Number(definition.coefficient ?? definition.baseMultiplier ?? 1),
            damageElement,
            enabled: definition.calculationStatus === "supported" && !["none", "statusOnly"].includes(family)
        };
        return context.reactionOption;
    }

    function getElement(id) {
        return document.getElementById(id);
    }

    function readNumber(id, fallback = 0) {
        const element = getElement(id);
        const preciseValue = Number(element?.dataset?.preciseValue);
        if (Number.isFinite(preciseValue)) return preciseValue;
        const value = Number(element?.value);
        return Number.isFinite(value) ? value : fallback;
    }

    function readOptionalNumber(id) {
        const raw = getElement(id)?.value;
        if (raw === undefined || raw === null || raw === "") return null;
        const value = Number(raw);
        return Number.isFinite(value) ? value : null;
    }

    function readText(id, fallback = "") {
        return getElement(id)?.value || fallback;
    }

    const RESISTANCE_ELEMENT_ALIASES = {
        "\u708e": "pyro",
        fire: "pyro",
        pyro: "pyro",
        "\u6c34": "hydro",
        water: "hydro",
        hydro: "hydro",
        "\u96f7": "electro",
        lightning: "electro",
        electro: "electro",
        "\u6c37": "cryo",
        ice: "cryo",
        cryo: "cryo",
        "\u98a8": "anemo",
        wind: "anemo",
        anemo: "anemo",
        "\u5ca9": "geo",
        rock: "geo",
        geo: "geo",
        "\u8349": "dendro",
        grass: "dendro",
        dendro: "dendro",
        "\u7269\u7406": "physical",
        phys: "physical",
        physical: "physical"
    };

    function finiteNumber(value, fallback) {
        const number = Number(value);
        return Number.isFinite(number) ? number : fallback;
    }

    function normalizeResistanceElement(element) {
        const normalized = String(element || "").trim().toLocaleLowerCase("en");
        return RESISTANCE_ELEMENT_ALIASES[normalized] || normalized;
    }

    function normalizeResistanceValues(values) {
        if (!values || typeof values !== "object" || Array.isArray(values)) return {};
        return Object.fromEntries(Object.entries(values).flatMap(([element, value]) => {
            const normalizedElement = normalizeResistanceElement(element);
            const normalizedValue = Number(value);
            return normalizedElement && normalizedElement !== "physical" && Number.isFinite(normalizedValue)
                ? [[normalizedElement, normalizedValue]]
                : [];
        }));
    }

    function normalizeEnemyResistance(enemy = {}) {
        const resistance = enemy.resistance || {};
        const base = resistance.base || {};
        const manualDebuff = resistance.manualDebuff || {};
        const legacyBaseResistance = finiteNumber(enemy.enemyResistance, 10);
        const legacyResistanceDebuff = finiteNumber(enemy.resistanceDebuff, 0);
        return {
            base: {
                defaultElemental: finiteNumber(base.defaultElemental, legacyBaseResistance),
                physical: finiteNumber(base.physical, legacyBaseResistance),
                byElement: normalizeResistanceValues(base.byElement)
            },
            manualDebuff: {
                allElemental: finiteNumber(manualDebuff.allElemental, legacyResistanceDebuff),
                physical: finiteNumber(manualDebuff.physical, legacyResistanceDebuff),
                byElement: normalizeResistanceValues(manualDebuff.byElement)
            }
        };
    }

    function resolveBaseResistance(enemy, damageElement) {
        const resistance = normalizeEnemyResistance(enemy);
        const element = normalizeResistanceElement(damageElement);
        if (element === "physical") return resistance.base.physical;
        return resistance.base.byElement[element] ?? resistance.base.defaultElemental;
    }

    function resolveManualResistanceDebuff(enemy, damageElement) {
        const resistance = normalizeEnemyResistance(enemy);
        const element = normalizeResistanceElement(damageElement);
        if (element === "physical") return resistance.manualDebuff.physical;
        return resistance.manualDebuff.allElemental + (resistance.manualDebuff.byElement[element] ?? 0);
    }

    function resolveEffectiveResistance(enemy, damageElement, structuredResistanceDebuff = 0) {
        return resolveBaseResistance(enemy, damageElement)
            - resolveManualResistanceDebuff(enemy, damageElement)
            - finiteNumber(structuredResistanceDebuff, 0);
    }

    function enemyIsImmune(enemy, damageElement) {
        const element = normalizeResistanceElement(damageElement);
        return (enemy?.immunities || []).some((candidate) => normalizeResistanceElement(candidate) === element);
    }

    function resolveDamageResistanceElement(entry = {}, reaction = {}) {
        const isReactionDamage = Boolean(entry.directReactionId)
            || entry.attackType === "reaction"
            || entry.damageType === "reaction";
        const element = isReactionDamage
            ? reaction.damageElement || entry.element || "physical"
            : entry.element || reaction.damageElement || "physical";
        return normalizeResistanceElement(element);
    }

    function readResourceStates() {
        const states = {};
        const inputs = document.querySelectorAll?.("[data-genshin-resource-key]") || [];
        Array.from(inputs).forEach((input) => {
            const key = input.dataset?.genshinResourceKey || "";
            const value = input.value === "" ? null : Number(input.value);
            if (key && Number.isFinite(value)) states[key] = value;
        });
        return states;
    }

    function readComplexConditionStates() {
        const states = {};
        const inputs = document.querySelectorAll?.("[data-genshin-condition-key]") || [];
        Array.from(inputs).forEach((input) => {
            const key = input.dataset?.genshinConditionKey || "";
            const kind = input.dataset?.genshinConditionKind || "option";
            if (!key) return;
            states[key] ||= {};
            if (kind === "option") states[key].option = input.value;
            else {
                const value = input.value === "" ? null : Number(input.value);
                if (Number.isFinite(value)) states[key][kind] = value;
            }
        });
        return states;
    }

    function readModifierToggleStates() {
        const states = {};
        const inputs = document.querySelectorAll?.("[data-genshin-toggle-key]") || [];
        Array.from(inputs).forEach((input) => {
            const key = input.dataset?.genshinToggleKey || "";
            if (key) states[key] = Boolean(input.checked);
        });
        return states;
    }

    let reactionContributorDraft = [];
    function setReactionContributorDraft(records) { reactionContributorDraft = cloneCalculationValue(records || []); }
    function readReactionContributors() {
        if (!document.getElementById("genshinReactionContributor2Mode") && !document.getElementById("genshinReactionContributor2Level")) return cloneCalculationValue(reactionContributorDraft);
        const fields = {Level:"level",Em:"elementalMastery",CritRate:"critRate",CritDamage:"critDamage",ReactionBonus:"reactionBonus",BaseBonus:"baseDamageBonus",AdditiveBaseDamage:"additiveBaseDamage"};
        const records = [2,3,4].map(slot => {
            const selected = document.getElementById(`genshinReactionContributor${slot}Mode`)?.value;
            const values = Object.fromEntries(Object.entries(fields).map(([suffix,key])=>[key,readOptionalNumber(`genshinReactionContributor${slot}${suffix}`)]));
            if (selected?.startsWith("party:")) {
                const [,partySlot,characterId] = selected.split(":");
                return {slot,mode:"party",partySlot:Number(partySlot),characterId,overrides:Object.fromEntries(Object.entries(values).filter(([,v])=>v!==null))};
            }
            if (selected === "none") return {slot,mode:"none",...values};
            if (selected === "manual") return {slot,mode:"manual",...values,reactionBonus:values.reactionBonus ?? 0,baseDamageBonus:values.baseDamageBonus ?? 0,additiveBaseDamage:values.additiveBaseDamage ?? 0};
            if (values.level === null && values.elementalMastery === null && !selected) return null;
            return {slot,...(selected ? {mode:"manual"}:{}),level:Math.min(Math.max(Math.round(values.level ?? 90),1),100),elementalMastery:Math.max(values.elementalMastery ?? 0,0),critRate:Math.min(Math.max(values.critRate ?? 0,0),100),critDamage:Math.max(values.critDamage ?? 50,0),reactionBonus:values.reactionBonus ?? 0,baseDamageBonus:values.baseDamageBonus ?? 0,additiveBaseDamage:values.additiveBaseDamage ?? 0};
        }).filter(Boolean);
        setReactionContributorDraft(records);
        return records;
    }

    function resolveReactionContributors(context, calcData) {
        const contributors = [], problems = [], seen = new Set([String(context.characterId)]);
        for (const record of (context.manualInputs?.reactionContributors || []).slice(0,3)) {
            if (record.mode === "none") continue;
            if (record.mode !== "party") {
                if (record.mode === "manual" && ["level","elementalMastery","critRate","critDamage"].some(key=>record[key]===null || record[key]===undefined)) problems.push(`参加者${record.slot}のLv・元素熟知・会心値を入力してください。`);
                else contributors.push({...record});
                continue;
            }
            const member = context.party?.members?.find(m=>m.enabled !== false && Number(m.slot)===Number(record.partySlot) && String(m.characterId)===String(record.characterId) && Number(m.slot)!==1);
            if (!member) { problems.push(`参加者${record.slot}の参照先が編成から外れています。選び直してください。`); continue; }
            if (seen.has(String(member.characterId))) { problems.push(`参加者${record.slot}は他の参加者と同じキャラクターです。`); continue; }
            seen.add(String(member.characterId));
            const values = {level:member.level,elementalMastery:member.stats?.elementalMastery,critRate:member.stats?.critRate,critDamage:member.stats?.critDamage,reactionBonus:0,baseDamageBonus:0,additiveBaseDamage:0};
            Object.keys(values).forEach(key => { if (Object.hasOwn(record.overrides || {},key)) values[key]=record.overrides[key]; });
            const missing = ["level","elementalMastery","critRate","critDamage"].filter(key=>values[key]===null || values[key]===undefined || !Number.isFinite(Number(values[key])));
            if (missing.length) { problems.push(`参加者${record.slot}の${missing.map(k=>({level:"Lv",elementalMastery:"元素熟知",critRate:"会心率",critDamage:"会心ダメージ"})[k]).join("・")}が未取得です。入力してください。`); continue; }
            const contributor = {slot:record.slot,characterId:member.characterId,partySlot:member.slot,source:"partyCurrent",statSource:member.provenance?.source || "manual",combatStatsEvaluated:false,...values};
            if (calcData && window.GenshinPartyModifiers?.createReactionRecipientContext) {
                const evaluation = evaluateReactionParticipant(calcData, context, member, record.overrides || {});
                problems.push(...evaluation.problems.map(reason => `参加者${record.slot}：${reason}`));
                Object.assign(contributor, evaluation.values, { combatStatsEvaluated: true, modifierScopes: evaluation.scopes,
                    appliedSources: evaluation.sources, statTrace: evaluation.statTrace });
            }
            contributors.push(contributor);
        }
        return {contributors,problems};
    }

    function parseConstellation(value) {
        const match = String(value || "").match(/\d+/);
        return match ? Number(match[0]) : 0;
    }

    function normalizeRefinement(value) {
        const match = String(value || "").match(/\d+/);
        const rank = match ? Number(match[0]) : 1;
        return Math.min(Math.max(rank, 1), 5);
    }

    function buildCalculationRequestFromForm() {
        const artifactSetMode = readText("genshinArtifactSetMode", "") || "none";
        const artifactSetOne = readText("genshinArtifactSetOne", "");
        const artifactSetTwo = readText("genshinArtifactSetTwo", "");
        const artifactSetIds = [];
        if (artifactSetOne) artifactSetIds.push(artifactSetOne);
        if (artifactSetMode === "2pc2pc" && artifactSetTwo && artifactSetTwo !== artifactSetOne) {
            artifactSetIds.push(artifactSetTwo);
        }
        const hasReflectedCharacter = Boolean(readText("genshinReflectCharacter", ""));
        const constellationValue = hasReflectedCharacter ? readText("genshinReflectConstellation", "C0") : "C0";
        const selectedConstellation = constellationValue;
        const elementalResistance = readNumber("genshinEnemyElementalResistanceInput", 10);
        const physicalResistance = readNumber("genshinEnemyPhysicalResistanceInput", 10);
        const elementalResistanceDebuff = readNumber("genshinElementalResistanceDebuffInput", 0);
        const physicalResistanceDebuff = readNumber("genshinPhysicalResistanceDebuffInput", 0);
        const selectedEnemy = window.GenshinEnemySelector?.getSelectedEnemy?.() || null;
        const characterId = readText("genshinCalcCharacterId", "");
        const weaponId = readText("genshinCalcWeaponId", "");
        const refinement = normalizeRefinement(readText("genshinWeaponRefinement", "R1"));
        const character = window.GenshinIdResolver?.resolveCharacter?.(characterId) || null;
        const talentLevels = {
            normal: readNumber("genshinNormalTalentLevel", 10),
            skill: readNumber("genshinSkillTalentLevel", 10),
            burst: readNumber("genshinBurstTalentLevel", 10)
        };
        const stats = {
            hp: readNumber("genshinHpInput", 0),
            baseHp: readNumber("genshinBaseHpInput", 0),
            baseAtk: readNumber("genshinBaseAtkInput", 0),
            atk: readNumber("genshinAtkInput", readNumber("atk", 1000)),
            baseDef: readNumber("genshinBaseDefInput", 0),
            def: readNumber("genshinDefInput", 0),
            elementalMastery: readNumber("genshinElementalMasteryInput", readNumber("ele_m", 0)),
            critRate: readNumber("genshinCritRateInput", 5),
            critDamage: readNumber("genshinCritDamageInput", readNumber("cri_dmg", 50)),
            energyRecharge: readNumber("genshinEnergyRechargeInput", 100),
            elementDamageBonus: readNumber("genshinElementalDamageInput", readNumber("dmg_b", 0))
        };
        const inputProvenance = window.GenshinInputProvenance?.getStatsProvenance?.() || {
            schemaVersion: 1,
            source: "manual",
            includesPersistentBonuses: true,
            additivePolicy: "externalModifiersOnly"
        };
        const inputOrigin = inputProvenance.source === "uidProfile" ? "uidProfile" : "manual";
        const calculationInput = window.GenshinDataContract?.createCalculationInput?.({
            id: characterId,
            level: readNumber("genshinReflectLevel", readNumber("lv", 90)),
            constellation: parseConstellation(selectedConstellation),
            talents: talentLevels,
            weapon: weaponId ? {
                id: weaponId,
                level: readNumber("genshinWeaponLevel", 90),
                rank: refinement
            } : null,
            artifacts: artifactSetIds.map((setId) => ({ setId })),
            stats,
            provenance: {
                source: inputProvenance.source || inputOrigin,
                includesPersistentBonuses: inputProvenance.includesPersistentBonuses,
                additivePolicy: inputProvenance.additivePolicy
            }
        }, inputOrigin) || null;
        if (calculationInput && inputProvenance.source === "mixed") {
            calculationInput.source = "mixed";
            calculationInput.provenance.source = "mixed";
        }
        const party = window.GenshinPartyState?.normalizePartyState?.(
            window.GenshinPartyState.getSupportState(),
            {
                characterId,
                nameJa: character?.nameJa || readText("genshinReflectCharacter", ""),
                element: character?.element || "",
                weaponType: character?.weaponType || "",
                level: readNumber("genshinReflectLevel", readNumber("lv", 90)),
                constellation: parseConstellation(selectedConstellation),
                talentLevels,
                weaponId,
                refinement,
                artifactSetIds,
                stats
            }
        ) || null;
        return {
            schemaVersion: 1,
            calculationInput,
            characterId: calculationInput?.characterId || characterId,
            characterElement: character?.element || "",
            weaponId: calculationInput?.weapon?.id || weaponId,
            refinement: calculationInput?.weapon?.rank || refinement,
            artifactSetMode,
            artifactSetIds,
            constellation: calculationInput?.constellation ?? parseConstellation(selectedConstellation),
            party,
            talentLevels: calculationInput?.talents || talentLevels,
            stats: calculationInput?.stats || stats,
            inputProvenance,
            enemy: {
                presetId: selectedEnemy?.id || "custom",
                nameJa: selectedEnemy?.nameJa || "カスタム",
                characterLevel: readNumber("genshinReflectLevel", readNumber("lv", 90)),
                enemyLevel: readNumber("genshinEnemyLevelInput", 90),
                resistance: {
                    base: {
                        defaultElemental: elementalResistance,
                        physical: physicalResistance,
                        byElement: { ...(selectedEnemy?.resistance?.byElement || {}) }
                    },
                    manualDebuff: {
                        allElemental: elementalResistanceDebuff,
                        physical: physicalResistanceDebuff,
                        byElement: {}
                    }
                },
                immunities: [...(selectedEnemy?.immunities || [])],
                defenseReduction: readNumber("genshinDefenseReductionInput", 0),
                defenseIgnore: readNumber("genshinDefenseIgnoreInput", 0)
            },
            mode: "uidMode",
            reactionOptionKey: readText("genshinJsonReactionOption", "none"),
            reactionOption: REACTION_OPTIONS[readText("genshinJsonReactionOption", "none")] || REACTION_OPTIONS.none,
            reactionElement: readText("genshinJsonReactionElement", "炎"),
            manualInputs: {
                recordedHealing: readOptionalNumber("genshinJsonRecordedHealing"),
                providerStats: {
                    hp: readOptionalNumber("genshinJsonProviderHp"),
                    atk: readOptionalNumber("genshinJsonProviderAtk"),
                    def: readOptionalNumber("genshinJsonProviderDef"),
                    elementalMastery: readOptionalNumber("genshinJsonProviderElementalMastery")
                },
                resourceStates: readResourceStates(),
                reactionContributors: readReactionContributors(),
                stellarConductStacks: Math.min(Math.max(readNumber("genshinStellarConductStacks", 0), 0), 12),
                stellarSwirlVariant: readText("genshinStellarSwirlVariant", "initialAnemo")
            },
            uiState: {
                amosStack: readNumber("genshinJsonAmosStack", 0),
                crimsonWitchStack: readNumber("genshinJsonCrimsonWitchStack", 0),
                enableCharacterCondition: Boolean(getElement("genshinJsonEnableCharacterCondition")?.checked),
                enableLowHpCondition: Boolean(getElement("genshinJsonEnableLowHpCondition")?.checked),
                enableWeaponLowHpCondition: Boolean(getElement("genshinJsonEnableWeaponLowHpCondition")?.checked),
                constellationConditions: {
                    C1: Boolean(getElement("genshinJsonEnableConstellationC1")?.checked),
                    C2: Boolean(getElement("genshinJsonEnableConstellationC2")?.checked),
                    C4: Boolean(getElement("genshinJsonEnableConstellationC4")?.checked),
                    C6: Boolean(getElement("genshinJsonEnableConstellationC6")?.checked)
                },
                enableConstellation: parseConstellation(selectedConstellation) > 0,
                stackByModifier: {},
                resolvedConditionByModifier: {},
                conditionByModifier: {},
                toggleByModifier: readModifierToggleStates(),
                complexConditionByModifier: readComplexConditionStates()
            }
        };
    }

    function buildCharacterCalcContext() {
        return buildCalculationRequestFromForm();
    }

    function getTalentLevel(context, entry) {
        const source = entry.levelSource || entry.attackType;
        if (source === "skill") return context.talentLevels.skill;
        if (source === "burst") return context.talentLevels.burst;
        return context.talentLevels.normal;
    }

    function normalizeDamageElement(entry, characterInfo = {}) {
        const weaponType = characterInfo.weaponType || "";
        const ownElement = characterInfo.element || entry.element;
        const isNormalTalentAttack = ["normalAttack", "chargedAttack", "plungingAttack"].includes(entry.attackType);

        if (entry.element === "ownElement") return ownElement;
        if (weaponType === "弓" && entry.attackType === "chargedAttack") {
            return entry.chargedAttackStage === "aimed" ? "physical" : ownElement;
        }
        if (weaponType === "法器" && isNormalTalentAttack) return ownElement;
        return entry.element;
    }

    const ATTACK_MODE_ACTION_TYPES = new Set(["normalAttack", "chargedAttack", "plungingAttack"]);

    function talentSourceIdForGroup(group) {
        return group === "skill" ? "combat2" : group === "burst" ? "combat3" : "combat1";
    }

    function talentConditionGroupId(characterId, sourceId) {
        return `talent-state:${characterId}:${sourceId}`;
    }

    function talentStateConditionKey(characterId, group) {
        const sourceId = talentSourceIdForGroup(group);
        return `talent:${sourceId}:group:${talentConditionGroupId(characterId, sourceId)}`;
    }

    function buildAttackModeDefinitions(calcData, context) {
        const characterId = context.characterId;
        if (!characterId) return [];
        return ["skill"].flatMap((group) => {
            const entries = calcData.talentScalings?.[characterId]?.[group]?.entries || [];
            const modeEntries = entries.filter((entry) => ATTACK_MODE_ACTION_TYPES.has(entry.attackType));
            if (!modeEntries.length) return [];
            const talent = calcData.characterTalents?.[characterId]?.[group] || {};
            const rule = calcData.attackModeRules?.characters?.[characterId]?.[group] || {};
            const sourceId = talentSourceIdForGroup(group);
            const sourceModifiers = (calcData.talentModifiers?.[characterId]?.passives || [])
                .find((passive) => String(passive.sourceId || "").replace(/_/g, "") === sourceId)?.modifiers || [];
            const hasMatchingElementOverride = sourceModifiers.some((modifier) => {
                return modifier.category === "elementOverride"
                    && modeEntries.some((entry) => entry.element === modifier.value);
            });
            if (!hasMatchingElementOverride && !rule.nameJa) return [];
            const attackTypes = [...new Set(modeEntries.map((entry) => entry.attackType))];
            return [{
                characterId,
                group,
                sourceId,
                sourceName: talent.nameJa || "元素スキル",
                sourceDescription: talent.descriptionJa || "",
                stateName: rule.nameJa || `${talent.nameJa || "元素スキル"}発動中`,
                element: modeEntries[0]?.element || "",
                attackTypes,
                conditionGroupId: talentConditionGroupId(characterId, sourceId),
                conditionStateKey: talentStateConditionKey(characterId, group)
            }];
        });
    }

    function attackModeIsEnabled(calcData, context, group) {
        const definition = buildAttackModeDefinitions(calcData, context).find((item) => item.group === group);
        if (!definition) return false;
        return Boolean(context.uiState?.conditionByModifier?.[definition.conditionStateKey]?.enabled);
    }

    function normalizeAttackModeEntry(entry, group, calcData, context) {
        if (group === "normalAttack" || !ATTACK_MODE_ACTION_TYPES.has(entry.attackType)) return entry;
        const rule = calcData.attackModeRules?.characters?.[context.characterId]?.[group] || {};
        const damageType = rule.damageTypeByAttackType?.[entry.attackType] || entry.damageType;
        return {
            ...entry,
            damageType,
            attackMode: {
                id: `${context.characterId}:${group}`,
                nameJa: rule.nameJa || (group === "skill" ? "元素スキル攻撃モード" : "元素爆発攻撃モード"),
                sourceGroup: group,
                operationType: entry.attackType,
                damageType,
                element: entry.element
            }
        };
    }

    function normalizeElementOverrideModifier(modifier, source, calcData, context) {
        if (modifier.category !== "elementOverride") return modifier;
        if (!String(source).startsWith("talent:")) {
            return { ...modifier, targetGroups: modifier.targetGroups || ["normalAttack"] };
        }
        const sourceId = String(source).slice("talent:".length);
        const expectedGroup = sourceId === "combat2" ? "skill" : sourceId === "combat3" ? "burst" : "";
        if (!expectedGroup) return { ...modifier, targetGroups: modifier.targetGroups || ["normalAttack"] };

        const entries = calcData.talentScalings?.[context.characterId]?.[expectedGroup]?.entries || [];
        const applyTo = new Set(modifier.applyTo || []);
        const modeEntries = entries.filter((entry) => ATTACK_MODE_ACTION_TYPES.has(entry.attackType) && applyTo.has(entry.attackType));
        if (!modeEntries.length) return { ...modifier, targetGroups: ["normalAttack"] };

        const matchingEntries = modeEntries.filter((entry) => normalizeDamageElement(entry, calcData.characters?.[context.characterId] || {}) === modifier.value);
        if (!matchingEntries.length) {
            return {
                ...modifier,
                targetGroups: [],
                attackModeConflict: true,
                attackModeConflictReason: `攻撃モードの元素が専用倍率と不一致: ${modifier.value}`
            };
        }
        return {
            ...modifier,
            targetGroups: [expectedGroup],
            attackModeSourceGroup: expectedGroup,
            attackModeEncodedInScaling: true
        };
    }

    function talentLevelForSource(sourceId, context) {
        if (sourceId === "combat1") return context.talentLevels?.normal || 1;
        if (sourceId === "combat3") return context.talentLevels?.burst || 1;
        return context.talentLevels?.skill || 1;
    }

    function normalizeExclusiveTalentOptions(modifier, sourceId, calcData, context) {
        const config = modifier.exclusiveTalentOptions;
        if (!config?.options?.length) return modifier;
        const siblings = (calcData.talentModifiers?.[context.characterId]?.passives || [])
            .find((passive) => String(passive.sourceId || "").replace(/_/g, "") === String(sourceId).replace(/_/g, ""))
            ?.modifiers || [];
        const talentLevel = Math.min(Math.max(Math.round(talentLevelForSource(sourceId, context)), 1), 15);
        const valueByCondition = {};
        config.options.forEach((option) => {
            const sourceModifier = Number.isInteger(option.modifierIndex) ? siblings[option.modifierIndex] : null;
            const rawValue = option.value !== undefined
                ? option.value
                : sourceModifier?.valueByLevel?.[String(talentLevel)] ?? sourceModifier?.valueByLevel?.["1"] ?? 0;
            valueByCondition[String(option.valueKey)] = numericModifierValue(rawValue);
        });
        return {
            ...modifier,
            id: config.id || modifier.id,
            effectLabel: config.effectLabel || modifier.effectLabel,
            valueByCondition,
            conditionInput: {
                type: "option",
                label: config.label || "効果段階",
                help: config.help || "現在の段階を選択します。各段階は同時には適用されません。",
                options: config.options.map((option) => ({ value: String(option.valueKey), label: option.label }))
            },
            conditionGroupId: config.id || modifier.conditionGroupId,
            calculationSupport: "simple",
            uidHandling: "conditional"
        };
    }

    function normalizeTalentStateModifier(modifier, source, calcData, context, modifierIndex = 0) {
        const sourceId = String(source).startsWith("talent:") ? String(source).slice("talent:".length) : "";
        const registryKey = `${context.characterId}.${sourceId}.${modifierIndex}`;
        const registryRecord = calcData?.talentEffectRegistry?.records?.[registryKey];
        const registered = registryRecord ? {
            ...modifier,
            ...(registryRecord.modifierOverride || {}),
            talentResolution: registryRecord.resolution,
            talentResolutionReason: registryRecord.reasonJa
        } : modifier;
        const constellationNormalized = { ...registered };
        for (const field of ["value", "maxValue"]) {
            const selected = Object.entries(registered[`${field}ByConstellation`] || {})
                .map(([level, value]) => [Number(level), value])
                .filter(([level]) => level <= Number(context.constellation || 0))
                .sort((left, right) => right[0] - left[0])[0];
            if (selected) constellationNormalized[field] = selected[1];
        }
        const levelOffsets = registered.valueByLevelOffsetByConstellation;
        if (levelOffsets && registered.valueByLevel) {
            const selectedOffset = Object.entries(levelOffsets)
                .map(([level, value]) => [Number(level), Number(value)])
                .filter(([level, value]) => level <= Number(context.constellation || 0) && Number.isFinite(value))
                .sort((left, right) => right[0] - left[0])[0]?.[1] || 0;
            if (selectedOffset) {
                constellationNormalized.valueByLevel = Object.fromEntries(
                    Object.entries(registered.valueByLevel).map(([level, value]) => [level, Number(value) + selectedOffset])
                );
            }
        }
        const optionNormalized = normalizeExclusiveTalentOptions(constellationNormalized, sourceId, calcData, context);
        const normalized = normalizeElementOverrideModifier(optionNormalized, source, calcData, context);
        if (!String(source).startsWith("talent:")) return normalized;
        if (!["combat2", "combat3"].includes(sourceId) || normalized.preserveConditionGroupId) return normalized;
        if (!["active", "stateActive", "duringBurst"].includes(normalized.condition)) return normalized;
        return {
            ...normalized,
            conditionGroupId: talentConditionGroupId(context.characterId, sourceId)
        };
    }

    const ARTIFACT_REACTION_TARGET_RULES = Object.freeze({
        vaporize: { label: "蒸発", holders: ["pyro", "hydro"], targets: ["pyro", "hydro"] },
        melt: { label: "溶解", holders: ["pyro", "cryo"], targets: ["pyro", "cryo"] },
        overload: { label: "過負荷", holders: ["pyro", "electro"], targets: ["pyro", "electro"] },
        burning: { label: "燃焼", holders: ["pyro", "dendro"], targets: ["pyro", "dendro"] },
        electroCharged: { label: "感電", holders: ["hydro", "electro"], targets: ["hydro", "electro"] },
        superconduct: { label: "超電導", holders: ["cryo", "electro"], targets: ["cryo", "electro"] },
        frozen: { label: "凍結", holders: ["hydro", "cryo"], targets: ["hydro", "cryo"] },
        bloom: { label: "開花", holders: ["hydro", "dendro"], targets: ["hydro", "dendro"] },
        hyperbloom: { label: "超開花", holders: ["electro"], targets: ["electro", "dendro"] },
        burgeon: { label: "烈開花", holders: ["pyro"], targets: ["pyro", "dendro"] },
        quicken: { label: "原激化", holders: ["electro", "dendro"], targets: ["electro", "dendro"] },
        aggravate: { label: "超激化", holders: ["electro"], targets: ["electro", "dendro"] },
        spread: { label: "草激化", holders: ["dendro"], targets: ["dendro"] },
        swirl: { label: "拡散", holders: ["anemo"], counterpart: true },
        crystallize: { label: "結晶", holders: ["geo"], counterpart: true },
        lunarCharged: { label: "月感電", holders: ["hydro", "electro"], targets: ["hydro", "electro"] },
        lunarBloom: { label: "月開花", holders: ["hydro", "dendro"], targets: ["hydro", "dendro"] },
        lunarCrystallize: { label: "月結晶", holders: ["geo"], targets: ["geo", "hydro"] }
    });
    const ARTIFACT_COUNTERPART_ELEMENTS = Object.freeze(["pyro", "hydro", "electro", "cryo"]);
    const ELEMENT_LABELS = Object.freeze({
        pyro: "炎", hydro: "水", electro: "雷", cryo: "氷", anemo: "風", geo: "岩", dendro: "草"
    });

    function artifactHolderElement(context = {}) {
        return normalizeResistanceElement(context.characterElement
            || context.party?.members?.find((member) => Number(member?.slot) === 1)?.element
            || "");
    }

    function artifactReactionOptions(holderElement, { nightsoul = true } = {}) {
        const options = [{ value: "inactive", label: "未発動" }];
        Object.entries(ARTIFACT_REACTION_TARGET_RULES).forEach(([reactionId, rule]) => {
            if (!rule.holders.includes(holderElement)) return;
            const counterparts = rule.counterpart ? ARTIFACT_COUNTERPART_ELEMENTS : [""];
            counterparts.forEach((counterpart) => {
                const reactionLabel = counterpart
                    ? `${ELEMENT_LABELS[counterpart]}元素との${rule.label}`
                    : rule.label;
                options.push({ value: `normal|${reactionId}|${counterpart}`, label: reactionLabel });
                if (nightsoul) {
                    options.push({ value: `nightsoul|${reactionId}|${counterpart}`, label: `夜魂中：${reactionLabel}` });
                }
            });
        });
        return options;
    }

    function artifactReactionSelection(modifier, context, analysis) {
        const state = context?.uiState?.conditionByModifier?.[analysis?.conditionStateKey]
            || context?.uiState?.complexConditionByModifier?.[analysis?.conditionStateKey]
            || {};
        const option = String(state.option || "inactive");
        if (option === "inactive") return { active: false, targets: [] };
        if (modifier.artifactSetId === "15014") {
            const [kind, element] = option.split("|");
            if (kind === "shard" && ARTIFACT_COUNTERPART_ELEMENTS.includes(element)) {
                return { active: true, targets: [element] };
            }
            if (kind === "lunarCrystallize" && element === "hydro") {
                return { active: true, targets: ["hydro"] };
            }
            return { active: false, targets: [] };
        }
        if (modifier.artifactSetId !== "15037") return { active: false, targets: [] };
        const [phase, reactionId, counterpart = ""] = option.split("|");
        const rule = ARTIFACT_REACTION_TARGET_RULES[reactionId];
        const holderElement = normalizeResistanceElement(modifier.partyProviderElement || artifactHolderElement(context));
        if (!["normal", "nightsoul"].includes(phase) || !rule?.holders.includes(holderElement)) {
            return { active: false, targets: [] };
        }
        if (rule.counterpart) {
            if (!ARTIFACT_COUNTERPART_ELEMENTS.includes(counterpart)) return { active: false, targets: [] };
            return { active: true, phase, reactionId, targets: [holderElement, counterpart] };
        }
        return { active: true, phase, reactionId, targets: [...rule.targets] };
    }

    function artifactConditionValues(options, modifier) {
        return Object.fromEntries(options.map((option) => {
            if (option.value === "inactive") return [option.value, 0];
            if (modifier.artifactSetId === "15014") return [option.value, Number(modifier.value) || 0];
            const phase = String(option.value).split("|")[0];
            const nightsoulBonus = modifier.id === "4pc_reaction_related_element_damage_bonus_nightsoul";
            return [option.value, nightsoulBonus ? (phase === "nightsoul" ? Number(modifier.value) || 0 : 0) : Number(modifier.value) || 0];
        }));
    }

    function artifact15045Selection(modifier, context, analysis) {
        if (modifier.artifactSetId !== "15045") return { active: false, targets: [] };
        const state = context?.uiState?.conditionByModifier?.[analysis?.conditionStateKey]
            || context?.uiState?.complexConditionByModifier?.[analysis?.conditionStateKey]
            || {};
        const option = String(state.option || "inactive");
        const holderElement = normalizeResistanceElement(modifier.artifactHolderElement || modifier.partyProviderElement || "");
        const activeElement = normalizeResistanceElement(modifier.artifactActiveCharacterElement || context?.characterElement || "");
        if (!holderElement) return { active: false, targets: [] };
        if (modifier.id === "4pc_team_own_element_damage_bonus_after_skill" && option === "guidance") {
            return { active: true, targets: [holderElement] };
        }
        if (modifier.id === "4pc_team_own_and_active_element_damage_bonus_magical_secret_rite"
            && option === "ode" && activeElement) {
            return { active: true, targets: [...new Set([holderElement, activeElement])] };
        }
        return { active: false, targets: [] };
    }

    function normalizeArtifactModifier(modifier, source, context = {}) {
        const match = String(source || "").match(/^artifact(2|4):(.+)$/);
        if (!match) return modifier;
        const normalized = {
            ...modifier,
            artifactSetId: match[2],
            artifactPieceCount: Number(match[1])
        };
        if (modifier.condition === "chargedAttack" && normalized.category === "critBonus") {
            normalized.applyTo = [...new Set([...(normalized.applyTo || []), "chargedAttack"] )];
        }
        if (normalized.artifactSetId === "15014" && normalized.id === "4pc_crystallize_element_damage_bonus") {
            const options = [
                { value: "inactive", label: "未発動" },
                ...ARTIFACT_COUNTERPART_ELEMENTS.map((element) => ({
                    value: `shard|${element}`,
                    label: `${ELEMENT_LABELS[element]}元素の結晶片を装備者が取得`
                })),
                { value: "lunarCrystallize|hydro", label: "装備者が月結晶を発動（水元素）" }
            ];
            normalized.targetOwner = "team";
            normalized.conditionGroupId = "artifact15014Trigger";
            normalized.conditionInput = {
                type: "option",
                label: "磐岩4セットの発動状況",
                help: "装備者が実際に取得した結晶片、または装備者が起こした月結晶を選びます。",
                options
            };
            normalized.valueByCondition = artifactConditionValues(options, normalized);
        }
        if (normalized.artifactSetId === "15037" && [
            "4pc_reaction_related_element_damage_bonus",
            "4pc_reaction_related_element_damage_bonus_nightsoul"
        ].includes(normalized.id)) {
            const holderElement = normalizeResistanceElement(context.characterElement || artifactHolderElement(context));
            const options = artifactReactionOptions(holderElement);
            normalized.targetOwner = "team";
            normalized.conditionGroupId = "artifact15037Trigger";
            normalized.conditionInput = {
                type: "option",
                label: `絵巻4セット：装備者が起こした反応${holderElement ? `（装備者：${ELEMENT_LABELS[holderElement]}元素）` : ""}`,
                help: "対象元素は装備者の元素と選択した反応から自動決定します。未登録の反応は適用しません。",
                options
            };
            normalized.valueByCondition = artifactConditionValues(options, normalized);
        }
        if (normalized.artifactSetId === "15045" && [
            "4pc_team_own_element_damage_bonus_after_skill",
            "4pc_team_own_and_active_element_damage_bonus_magical_secret_rite"
        ].includes(normalized.id)) {
            const holderElement = normalizeResistanceElement(context.characterElement || artifactHolderElement(context));
            const activeElement = normalizeResistanceElement(context.activeCharacterElement || context.characterElement || "");
            const hasRequiredElements = Boolean(holderElement && activeElement);
            const options = hasRequiredElements ? [
                { value: "inactive", label: "未発動" },
                { value: "guidance", label: "天光の導き（装備者の元素 +20%）" },
                { value: "ode", label: "浮世の頌歌（装備者＋フィールド上キャラの元素 +40%）" }
            ] : [{ value: "inactive", label: "未発動" }];
            normalized.targetOwner = "team";
            normalized.conditionGroupId = "artifact15045State";
            normalized.conditionInput = {
                type: "option",
                label: "天からの贈り物4セットの状態",
                help: "対象元素は装備者とフィールド上キャラの元素から自動決定します。元素を特定できない場合は適用しません。",
                options
            };
            normalized.valueByCondition = Object.fromEntries(options.map((option) => [
                option.value,
                normalized.id === "4pc_team_own_element_damage_bonus_after_skill"
                    ? (option.value === "guidance" ? Number(normalized.value) || 0 : 0)
                    : (option.value === "ode" ? Number(normalized.value) || 0 : 0)
            ]));
            normalized.artifactHolderElement = holderElement;
            normalized.artifactActiveCharacterElement = activeElement;
            if (hasRequiredElements) delete normalized.auditDisposition;
            else normalized.auditDisposition = "sourceContextRequired";
        }
        return normalized;
    }

    function weaponEffectGroup(modifier, weaponDefinition = {}) {
        return (weaponDefinition.groups || []).find((group) => (group.modifierIds || []).includes(modifier?.id)) || null;
    }

    function stableTextHash(value) {
        let hash = 2166136261;
        for (const character of String(value || "")) {
            hash ^= character.charCodeAt(0);
            hash = Math.imul(hash, 16777619);
        }
        return (hash >>> 0).toString(16).padStart(8, "0");
    }

    function fallbackWeaponMetadata(modifier) {
        const sourceText = String(modifier?.sourceText || "");
        const descriptionKey = sourceText || modifier?.id || "unknown";
        const firstClause = sourceText.split(/[、。]/)[0] || "武器効果";
        const targetOwner = modifier.targetOwner || (/装備者(?:自身)?を除|他のキャラクター|他キャラクター/.test(sourceText)
            ? "activeCharacter"
            : /チーム全員|チーム内(?:の)?(?:全ての)?キャラクター|チームメンバー|周囲のキャラクター全員/.test(sourceText)
                ? "team"
                : /敵の(?:元素|物理|全元素)?耐性|敵の防御|敵が受けるダメージ/.test(sourceText)
                    ? "enemy"
                    : "self");
        const dynamicCondition = /(?:時|後|間|毎|状態|以下|以上|につき|層|影響を受け|付着|命中|消費|解除|獲得|存在する場合)/.test(sourceText);
        const normalized = {
            ...modifier,
            effectGroupId: modifier.effectGroupId || `fallback_${stableTextHash(descriptionKey)}`,
            effectLabel: modifier.effectLabel || "武器効果",
            effectDescription: modifier.effectDescription || sourceText,
            targetOwner,
            conditionLabel: modifier.conditionLabel || (dynamicCondition ? firstClause.slice(0, 48) : ""),
            conditionLabelKind: modifier.conditionLabel ? "explicit" : "generated"
        };
        if (targetOwner !== "self" && modifier.inputPolicy !== "calculate" && !normalized.auditDisposition) normalized.auditDisposition = "sourceContextRequired";
        return normalized;
    }

    function duplicateWeaponRecord(modifier, siblings) {
        const signature = (candidate) => JSON.stringify({
            category: candidate.category,
            targetOwner: candidate.targetOwner,
            reference: candidate.reference,
            transferRatio: candidate.transferRatio,
            applyTo: [...(candidate.applyTo || [])].sort(),
            unit: candidate.unit,
            condition: candidate.condition,
            calculationSupport: candidate.calculationSupport,
            sourceText: candidate.sourceText || "",
            value: candidate.value,
            valueByRefinement: candidate.valueByRefinement,
            valueByStack: candidate.valueByStack
        });
        const ownIndex = siblings.indexOf(modifier);
        if (ownIndex < 0) return false;
        const ownSignature = signature(modifier);
        return siblings.slice(0, ownIndex).some((candidate) => signature(candidate) === ownSignature);
    }

    function weaponValueContract(modifier) {
        return JSON.stringify({
            value: modifier?.value,
            valueByRefinement: modifier?.valueByRefinement,
            valueByStack: modifier?.valueByStack,
            valueByRefinementPerStack: modifier?.valueByRefinementPerStack
        });
    }

    function weaponTargetsOverlap(left, right, category) {
        const leftTargets = left?.applyTo || [];
        const rightTargets = right?.applyTo || [];
        if (leftTargets.some((target) => rightTargets.includes(target))) return true;
        const broadTarget = (target, candidates) => {
            if (category === "reactionBonus" && target === "reactionDamageBonus") {
                return candidates.some((candidate) => /(?:Reaction|Bloom|Burgeon|Hyperbloom|Crystallize|Charged|Conduct)DamageBonus$/i.test(candidate));
            }
            if (category === "damageBonus" && target === "allDamageBonus") {
                return candidates.some((candidate) => /DamageBonus$/.test(candidate));
            }
            if (category === "damageBonus" && ["allElementDamageBonus", "ownElementDamageBonus"].includes(target)) {
                return candidates.some((candidate) => /^(?:allElement|ownElement|pyro|hydro|electro|cryo|anemo|geo|dendro)DamageBonus$/.test(candidate));
            }
            if (category === "critBonus" && ["critRate", "critDamage"].includes(target)) {
                const suffix = target === "critRate" ? "CritRate" : "CritDamage";
                return candidates.some((candidate) => candidate.endsWith(suffix));
            }
            return false;
        };
        return leftTargets.some((target) => broadTarget(target, rightTargets))
            || rightTargets.some((target) => broadTarget(target, leftTargets));
    }

    function generatedWeaponRecordSuperseded(modifier, siblings) {
        if (!/_[0-9a-f]{8}$/i.test(String(modifier?.id || ""))) return false;
        const sourceText = String(modifier?.sourceText || "");
        if (!sourceText) return false;
        return siblings.some((candidate) => candidate !== modifier
            && !/_[0-9a-f]{8}$/i.test(String(candidate?.id || ""))
            && candidate?.auditDisposition !== "supersededByStructuredRecord"
            && candidate?.category === modifier.category
            && String(candidate?.sourceText || "") === sourceText
            && weaponValueContract(candidate) === weaponValueContract(modifier)
            && weaponTargetsOverlap(modifier, candidate, modifier.category));
    }

    function normalizeWeaponModifier(modifier, siblings = [], weaponDefinition = {}) {
        const group = weaponEffectGroup(modifier, weaponDefinition);
        if (group) {
            const activation = group.activation || { type: "always" };
            const override = group.modifierOverrides?.[modifier.id] || {};
            const normalized = {
                ...modifier,
                ...override,
                effectGroupId: group.id,
                effectGroupOrder: (weaponDefinition.groups || []).indexOf(group),
                effectLabel: group.name,
                effectDescription: group.description || "",
                targetOwner: override.targetOwner || group.targetOwner || "self",
                inputPolicy: group.inputPolicy || "calculate",
                activation
            };
            if (group.inputPolicy === "reflected") normalized.uidHandling = "includedInUidStats";
            if (["calculate", "sourceContext"].includes(group.inputPolicy)) normalized.uidHandling = "conditional";
            if (group.inputPolicy === "displayOnly") {
                normalized.uidHandling = "displayOnly";
                normalized.auditDisposition = normalized.auditDisposition || "displayOnlyMisclassification";
            }
            const resolvedPartyTarget = group.inputPolicy === "calculate" && group.partyTargetingResolved === true
                && ["team", "otherPartyMembers"].includes(group.targetOwner);
            if (group.inputPolicy === "sourceContext"
                || (!resolvedPartyTarget && !["self", "enemy", "activeCharacter"].includes(group.targetOwner || "self"))) {
                normalized.auditDisposition = normalized.auditDisposition || "sourceContextRequired";
            }
            if (activation.type === "always") normalized.condition = "always";
            if (activation.type === "toggle") {
                normalized.condition = activation.stateKey || "conditional";
                normalized.conditionLabel = activation.label || group.name;
                normalized.calculationSupport = "toggle";
                normalized.conditionGroupId = activation.stateKey || group.id;
            }
            if (activation.type === "stack") {
                normalized.condition = activation.stateKey || "stack";
                normalized.conditionLabel = activation.label || group.name;
                normalized.calculationSupport = "stack";
                normalized.conditionGroupId = activation.stateKey || group.id;
                normalized.stack = {
                    ...normalized.stack,
                    min: Number(activation.min) || 0,
                    max: Number(activation.max) || 0,
                    default: Number(activation.default) || 0
                };
                normalized.conditionInput = {
                    type: "stack",
                    label: activation.label || group.name,
                    min: normalized.stack.min,
                    max: normalized.stack.max,
                    unit: activation.unit || "層"
                };
            }
            if (activation.type === "option") {
                normalized.condition = activation.stateKey || "option";
                normalized.conditionLabel = activation.label || group.name;
                normalized.calculationSupport = "simple";
                normalized.conditionGroupId = activation.stateKey || group.id;
                normalized.conditionInput = {
                    type: "option",
                    label: activation.label || group.name,
                    options: activation.options || []
                };
            }
            return normalized;
        }
        const sourceText = String(modifier?.sourceText || "");
        if (!sourceText) return modifier;
        const targets = modifier.applyTo || [];
        const genericCrit = modifier.category === "critBonus"
            && targets.some((target) => ["critRate", "critDamage"].includes(target));
        const specificCritSibling = siblings.some((candidate) => {
            if (candidate === modifier || candidate.category !== "critBonus" || candidate.sourceText !== sourceText) return false;
            return (candidate.applyTo || []).some((target) => /Crit(?:Rate|Damage)$/.test(target));
        });
        const textWithoutCritDamage = sourceText.replace(/会心ダメージ/g, "会心補正");
        const critOnlyDamageRecord = modifier.category === "damageBonus"
            && /会心(?:率|ダメージ)/.test(sourceText)
            && !/ダメージ\s*[+＋-]/.test(textWithoutCritDamage)
            && siblings.some((candidate) => candidate.category === "critBonus" && candidate.sourceText === sourceText);
        if ((genericCrit && specificCritSibling)
            || critOnlyDamageRecord
            || duplicateWeaponRecord(modifier, siblings)
            || generatedWeaponRecordSuperseded(modifier, siblings)) {
            return fallbackWeaponMetadata({ ...modifier, auditDisposition: "supersededByStructuredRecord" });
        }
        return fallbackWeaponMetadata(modifier);
    }

    function collectTalentDamageEntries(calcData, context) {
        const characterTalents = calcData.talentScalings?.[context.characterId];
        const characterInfo = calcData.characters?.[context.characterId] || {};
        const warnings = [];
        if (!context.characterId) {
            warnings.push("キャラクターが未選択です。計算入力欄でキャラクターを選択してください。");
            return { entries: [], warnings };
        }
        if (!characterTalents) {
            warnings.push(`天賦倍率が未登録です: ${context.characterId}`);
            return { entries: [], warnings };
        }
        const groups = [
            ["normalAttack", characterTalents.normalAttack],
            ["skill", characterTalents.skill],
            ["burst", characterTalents.burst]
        ];
        const entries = [];
        const skillMode = buildAttackModeDefinitions(calcData, context).find((item) => item.group === "skill");
        const skillModeEnabled = Boolean(skillMode && attackModeIsEnabled(calcData, context, "skill"));
        groups.forEach(([group, talent]) => {
            (talent?.entries || []).forEach((entry) => {
                if (entry.source?.format === "I" || entry.replacedByModifierId) return;
                if (Number(entry.minimumConstellation || 0) > Number(context.constellation || 0)) return;
                if (entry.requiredAttackMode && !attackModeIsEnabled(calcData, context, entry.requiredAttackMode)) return;
                if (Array.isArray(entry.conditionSelectors) && entry.conditionSelectors.some((selector) => {
                    const key = `character:${context.characterId}:group:${selector.groupId}`;
                    const selected = context.uiState?.conditionByModifier?.[key]?.[selector.type === "stack" ? "stack" : "option"] ?? selector.defaultValue;
                    const unlocked = Object.entries(selector.valuesByConstellation || {})
                        .filter(([minimum]) => Number(minimum) <= Number(context.constellation || 0))
                        .sort(([left], [right]) => Number(right) - Number(left))[0];
                    const values = (unlocked?.[1] || selector.values).map(String);
                    if (selector.defaultValue !== undefined) return !values.includes(String(selected));
                    return selected && selected !== "inactive" && !values.includes(String(selected));
                })) return;
                if (group === "skill" && skillMode?.attackTypes.includes(entry.attackType) && !skillModeEnabled) return;
                if (group === "normalAttack" && skillModeEnabled
                    && (skillMode?.attackTypes.includes(entry.attackType)
                        || calcData.attackModeRules?.characters?.[context.characterId]?.skill?.disabledAttackTypes?.includes(entry.attackType))) return;
                const variants = Array.isArray(entry.elementVariants) && entry.elementVariants.length
                    ? entry.elementVariants
                    : [null];
                variants.forEach((variant) => {
                    const variantEntry = variant ? {
                        ...entry,
                        id: `${entry.id}_${variant.id}`,
                        label: `${variant.label || variant.element}・${entry.label}`,
                        element: variant.element,
                        variant: variant.id
                    } : entry;
                    const directReactionId = variantEntry.directReactionId
                        || calcData.reactionDefinitions?.directReactionEntryRules?.[context.characterId]?.[group]?.[variantEntry.id]
                        || (/月感電/.test(variantEntry.label || "") ? "lunarCharged"
                            : /月開花/.test(variantEntry.label || "") ? "lunarBloom"
                                : /月結晶/.test(variantEntry.label || "") ? "lunarCrystallize"
                                    : /星電導/.test(variantEntry.label || "") ? "stellarConduct" : "");
                    const normalizedEntry = {
                        ...variantEntry,
                        element: directReactionId
                            ? variantEntry.directReactionId && (variantEntry.damageElement || variantEntry.element)
                                || calcData.reactionDefinitions?.options?.[directReactionId]?.damageElement
                                || normalizeDamageElement(variantEntry, characterInfo)
                            : normalizeDamageElement(variantEntry, characterInfo),
                        group,
                        directReactionId
                    };
                    delete normalizedEntry.elementVariants;
                    const hitCount = normalizedEntry.independentHits ? Number(normalizedEntry.hitCount) || 1 : 1;
                    for (let hit = 0; hit < hitCount; hit += 1) {
                        entries.push(normalizeAttackModeEntry(hitCount > 1 ? {
                            ...normalizedEntry,
                            id: `${normalizedEntry.id}_hit${hit + 1}`,
                            effectId: normalizedEntry.effectId || normalizedEntry.id,
                            label: `${normalizedEntry.label}（${hit + 1}ヒット目）`,
                            hitCount: 1
                        } : normalizedEntry, group, calcData, context));
                    }
                });
            });
        });
        return { entries, warnings };
    }

    function numericModifierValue(value) {
        if (typeof value === "string") {
            const parsed = Number(value.replace(/[%％,]/g, "").trim());
            return Number.isFinite(parsed) ? parsed : 0;
        }
        return Number(value) || 0;
    }

    function applySharedWeaponStackLimits(calcData, context) {
        context.uiState ||= {};
        context.uiState.conditionByModifier ||= {};
        context.uiState.complexConditionByModifier ||= {};
        const modifiers = calcData.weaponModifiers?.[context.weaponId]?.modifiers || [];
        const weaponDefinition = calcData.weaponEffectRegistry?.weapons?.[context.weaponId] || {};
        const normalized = modifiers.map((modifier) => normalizeWeaponModifier(modifier, modifiers, weaponDefinition));
        const limits = new Map();
        normalized.forEach((modifier) => {
            const limit = modifier.activation?.sharedStackLimit || modifier.sharedStackLimit;
            if (!limit || !Array.isArray(limit.groupIds) || !Number.isFinite(Number(limit.max))) return;
            limits.set(`${limit.groupIds.join("|")}:${Number(limit.max)}`, limit);
        });
        limits.forEach((limit) => {
            let remaining = Math.max(0, Number(limit.max));
            limit.groupIds.forEach((groupId) => {
                const modifier = normalized.find((candidate) => candidate.conditionGroupId === groupId);
                if (!modifier) return;
                const source = `weapon:${context.weaponId}`;
                const key = analyzeModifier(modifier, source, context).conditionStateKey;
                const state = context.uiState.conditionByModifier[key]
                    || context.uiState.complexConditionByModifier[key]
                    || {};
                const groupValue = context.uiState.resolvedConditionByGroup?.[groupId];
                const compositionType = modifier.stack?.type;
                const ownerElement = context.element || calcData.characters?.[context.characterId]?.element;
                const compositionCount = ["sameElementTeammates", "differentElementTeammates"].includes(compositionType)
                    ? (context.party?.members || []).filter((member) => {
                        if (member.enabled === false || !member.characterId || String(member.characterId) === String(context.characterId)) return false;
                        const element = member.element || calcData.characters?.[member.characterId]?.element;
                        if (!element || !ownerElement) return false;
                        return compositionType === "sameElementTeammates" ? element === ownerElement : element !== ownerElement;
                    }).length
                    : null;
                const requested = Number(compositionCount ?? state.stack ?? groupValue ?? context.uiState.stackByModifier?.[modifier.id] ?? 0);
                const stack = Math.floor(Math.min(Math.max(Number.isFinite(requested) ? requested : 0, Number(modifier.stack?.min) || 0), Number(modifier.stack?.max) || Number(limit.max), remaining));
                remaining = Math.max(0, remaining - stack);
                const resolved = { ...state, stack, enabled: stack > 0 };
                context.uiState.conditionByModifier[key] = resolved;
                context.uiState.complexConditionByModifier[key] = { ...context.uiState.complexConditionByModifier[key], stack };
                context.uiState.resolvedConditionByGroup ||= {};
                context.uiState.resolvedConditionByGroup[groupId] = stack;
                context.uiState.resolvedConditionByModifier ||= {};
                context.uiState.resolvedConditionByModifier[modifier.id] = stack;
                context.uiState.stackByModifier ||= {};
                context.uiState.stackByModifier[modifier.id] = stack;
            });
        });
    }

    function consumedResourceStack(modifier, context, analysis = {}) {
        const current = Number(context.manualInputs?.resourceStates?.[analysis.resourceStateKey]);
        if (!Number.isFinite(current)) return null;
        const maxConsumed = Number(modifier.resource?.maxConsumed);
        const consume = modifier.resource?.consume;
        if (consume === "all") return Number.isFinite(maxConsumed) ? Math.min(current, maxConsumed) : current;
        if (Number.isFinite(Number(consume))) return Math.min(current, Number(consume));
        if (consume?.type === "upTo") return Math.min(current, Number(consume.max) || current);
        return current;
    }

    function requiredModifierConditionMatches(modifier, context, uiState) {
        const required = modifier.requiredCondition;
        // Descriptive constellation/state metadata is not a linked condition input.
        // Only an explicit group can be looked up in the provider's saved state.
        if (required?.conditionGroupId) {
            const key = modifier.partySource
                ? `party:${modifier.partyProviderSlot}:${context.characterId}:group:${required.conditionGroupId}`
                : `${required.source}:group:${required.conditionGroupId}`;
            const requiredState = context.party?.conditionStates?.[key] || uiState.conditionByModifier?.[key];
            const allowedOptions = Array.isArray(required.options) ? required.options.map(String) : [String(required.option)];
            if (!allowedOptions.includes(String(requiredState?.option))) return false;
            if (modifier.partySource) {
                const member = context.party?.members?.find((item) => Number(item.slot) === Number(modifier.partyProviderSlot));
                const candidateKey = `party:${modifier.partyProviderSlot}:${context.characterId}:${required.source}:${required.modifierId}`;
                const inputActivated = required.allowConditionInputActivation === true
                    && requiredState?.enabled !== false
                    && !["", "none", "inactive", "off"].includes(String(requiredState?.option || ""));
                if (!inputActivated && member?.buffStates?.[key] !== true && member?.buffStates?.[candidateKey] !== true) return false;
            }
        }
        return true;
    }

    function constellationValue(values, constellation) {
        return Object.entries(values || {})
            .filter(([minimum]) => Number(minimum) <= Number(constellation || 0))
            .sort(([left], [right]) => Number(right) - Number(left))[0]?.[1];
    }

    function resolveModifierValue(modifier, context, uiState = context.uiState || {}, analysis = {}) {
        if (!requiredModifierConditionMatches(modifier, context, uiState)) return 0;
        if (Number.isFinite(Number(modifier.minimumConditionStack))) {
            const state = context.party?.conditionStates?.[analysis.conditionStateKey]
                || uiState.conditionByModifier?.[analysis.conditionStateKey];
            if ((Number(state?.stack) || 0) < Number(modifier.minimumConditionStack)) return 0;
        }
        if (modifier.partyElementCount) {
            const rule = modifier.partyElementCount;
            const members = (context.party?.members || []).filter((member) => member.enabled !== false && member.characterId);
            const roster = members.length ? members : [{ characterId: context.characterId, element: context.characterElement || context.characterInfo?.element }];
            const count = roster.filter((member) => {
                const element = member.element || "";
                const matching = (rule.elements || []).includes(element);
                return rule.matching === false ? !matching : matching;
            }).length;
            const upgraded = Object.entries(modifier.valueByConstellation || {}).filter(([level]) => Number(context.constellation) >= Number(level)).sort((a, b) => Number(b[0]) - Number(a[0]))[0];
            const perMember = upgraded ? upgraded[1]
                : modifier.valueByRefinement?.[String(context.refinement)] ?? modifier.valueByRefinement?.["1"] ?? modifier.value ?? 0;
            return Math.min(count, 4) * Number(perMember);
        }
        if (modifier.customCalculation === "thresholdStatRatioPlusBase") {
            const referenceValue = Number(context.stats?.[modifier.reference?.stat]) || 0;
            const excess = Math.max(0, referenceValue - (Number(modifier.threshold) || 0));
            const increase = Math.floor(excess / (Number(modifier.divisor) || 1)) * (Number(modifier.ratio) || 0);
            const cappedIncrease = Number.isFinite(Number(modifier.maxValue))
                ? Math.min(increase, Number(modifier.maxValue))
                : increase;
            return (Number(modifier.value) || 100) + cappedIncrease;
        }
        if (modifier.customCalculation === "cappedStatRatio") {
            const referenceStats = modifier.reference?.includeAppliedStatBonuses ? effectiveStats(context) : context.stats;
            const referenceValue = Number(referenceStats?.[modifier.reference?.stat]) || 0;
            const calculated = (Number(modifier.baseValue) || 0) + referenceValue * (Number(modifier.ratio) || 0);
            return Number.isFinite(Number(modifier.maxValue)) ? Math.min(calculated, Number(modifier.maxValue)) : calculated;
        }
        if (modifier.category === "reactionBaseDamageBonus") {
            const referenceValue = Number(context.stats?.[modifier.reference?.stat]) || 0;
            const units = referenceValue / (Number(modifier.divisor) || 1);
            const value = (modifier.rounding === "continuous" ? units : Math.floor(units)) * (Number(modifier.ratio) || 0);
            return Number.isFinite(Number(modifier.maxValue)) ? Math.min(value, Number(modifier.maxValue)) : value;
        }
        const resourceStack = consumedResourceStack(modifier, context, analysis);
        const conditionState = uiState.conditionByModifier?.[analysis.conditionStateKey] || {};
        if (modifier.customCalculation === "thresholdReferencePercent") {
            const refinement = String(context.refinement || 1);
            const option = String(conditionState.option || "inactive");
            const rate = Number(modifier.valueByRefinementByCondition?.[refinement]?.[option]) || 0;
            const cap = Number(modifier.maxValueByRefinementByCondition?.[refinement]?.[option]) || 0;
            const reference = Number(context.stats?.[modifier.reference?.stat]) || 0;
            return Math.min(Math.max(0, reference - Number(modifier.threshold || 0)) / Number(modifier.divisor || 1) * rate, cap);
        }
        const conditionStack = modifier.conditionInput?.type === "stack" && Number.isFinite(Number(conditionState.stack))
            ? Number(conditionState.stack)
            : null;
        if (modifier.category === "reactionBonus" && modifier.effectiveAdditionalValuePerStack) {
            const reactionId = context.reactionOption?.reactionId || "none";
            const targetAliases = {
                overload: "overloadedDamageBonus",
                stellarConduct: "astralConductionDamageBonus",
                stellarSwirl: "stellarSwirlDamageBonus"
            };
            const target = targetAliases[reactionId] || `${reactionId}DamageBonus`;
            const perStack = Number(modifier.effectiveAdditionalValuePerStack[target]) || 0;
            const stack = resourceStack ?? conditionStack ?? uiState.stackByModifier?.[modifier.id]
                ?? uiState.stack ?? modifier.stack?.default ?? 0;
            const maxStack = modifier.stack?.max ?? (Number(stack) || 0);
            return perStack * Math.min(Math.max(Number(stack) || 0, modifier.stack?.min ?? 0), maxStack);
        }
        if (modifier.valueByRefinementByCondition) {
            const values = modifier.valueByRefinementByCondition[String(context.refinement)] || modifier.valueByRefinementByCondition["1"];
            const kind = modifier.conditionInput?.type || "option";
            return numericModifierValue(values?.[String(conditionState[kind])] ?? 0);
        }
        if (modifier.valueByCondition) {
            const conditionKind = modifier.conditionInput?.type || "option";
            const conditionValue = conditionState[conditionKind];
            return numericModifierValue(modifier.valueByCondition[String(conditionValue)] ?? 0);
        }
        if (modifier.value !== undefined && modifier.calculationSupport === "stack" && (modifier.stack || resourceStack !== null)) {
            if (modifier.category === "extraDamage") return modifier.value;
            const min = modifier.stack?.min ?? 0;
            const max = modifier.stack?.max ?? modifier.resource?.maxConsumed ?? resourceStack ?? 0;
            const stack = Math.min(Math.max(resourceStack ?? conditionStack ?? uiState.stackByModifier?.[modifier.id] ?? uiState.stack ?? modifier.stack?.default ?? 0, min), max);
            const calculated = numericModifierValue(modifier.value) * stack;
            return modifier.category === "damageBonus" && Number.isFinite(Number(modifier.maxValue))
                ? Math.min(calculated, Number(modifier.maxValue)) : calculated;
        }
        if (modifier.value !== undefined) return numericModifierValue(modifier.value);
        if (modifier.valueByRefinementPerStack) {
            const perStack = modifier.valueByRefinementPerStack[String(context.refinement)]
                ?? modifier.valueByRefinementPerStack["1"];
            const sharedStackId = modifier.stackReferenceId || modifier.stack?.id || modifier.id;
            const stack = resourceStack ?? conditionStack ?? uiState.stackByModifier?.[sharedStackId]
                ?? uiState.stackByModifier?.[modifier.id] ?? uiState.stack ?? modifier.stack?.default ?? 0;
            const min = modifier.stack?.min ?? 0;
            const max = modifier.stack?.max ?? (Number(stack) || 0);
            return numericModifierValue(perStack) * Math.min(Math.max(Number(stack) || 0, min), max);
        }
        if (modifier.valueByRefinementPerConsumedStack) {
            const perStack = modifier.valueByRefinementPerConsumedStack[String(context.refinement)]
                ?? modifier.valueByRefinementPerConsumedStack["1"];
            const stack = resourceStack ?? conditionStack ?? uiState.stackByModifier?.[modifier.id]
                ?? uiState.stack ?? modifier.stack?.default ?? 0;
            const min = modifier.stack?.min ?? 0;
            const max = modifier.stack?.max ?? modifier.resource?.maxConsumed ?? (Number(stack) || 0);
            return numericModifierValue(perStack) * Math.min(Math.max(Number(stack) || 0, min), max);
        }
        if (modifier.valueByRefinement) {
            const raw = modifier.valueByRefinement[String(context.refinement)] ?? modifier.valueByRefinement["1"];
            if (Array.isArray(raw)) {
                const stack = Math.min(Math.max(resourceStack ?? uiState.stackByModifier?.[modifier.id] ?? uiState.stack ?? modifier.stack?.default ?? 0, modifier.stack?.min ?? 0), modifier.stack?.max ?? raw.length);
                if (stack <= 0) return 0;
                return numericModifierValue(raw[stack - 1] ?? 0);
            }
            if (modifier.calculationSupport === "stack" && (modifier.stack || resourceStack !== null)
                && !Number.isFinite(Number(modifier.minimumConditionStack))) {
                if (modifier.category === "extraDamage") return Number(raw) || 0;
                const min = modifier.stack?.min ?? 0;
                const max = modifier.stack?.max ?? modifier.resource?.maxConsumed ?? resourceStack ?? 0;
                const stack = Math.min(Math.max(resourceStack ?? uiState.stackByModifier?.[modifier.id] ?? uiState.amosStack ?? modifier.stack?.default ?? 0, min), max);
                return numericModifierValue(raw) * stack;
            }
            return numericModifierValue(raw);
        }
        if (modifier.valueByLevel && modifier.valueByLevelPerStack) {
            const levelSource = modifier.levelSource || modifier.valueSource?.section || "skill";
            const talentLevel = levelSource === "combat1" || levelSource === "normalAttack"
                ? context.talentLevels.normal
                : levelSource === "combat3" || levelSource === "burst"
                    ? context.talentLevels.burst
                    : context.talentLevels.skill;
            const level = Math.min(Math.max(Math.round(talentLevel || 1), 1), 15);
            const perStack = numericModifierValue(modifier.valueByLevel[String(level)] ?? modifier.valueByLevel["1"] ?? 0);
            const min = Number(modifier.stack?.min) || 0;
            const max = Number.isFinite(Number(modifier.stack?.max)) ? Number(modifier.stack.max) : (conditionStack ?? 0);
            const stack = Math.min(Math.max(conditionStack ?? uiState.stackByModifier?.[modifier.id] ?? 0, min), max);
            const stackDivisor = Number(modifier.valuePerStackDivisor) || 1;
            return perStack * stack / stackDivisor;
        }
        if (modifier.valueByLevel) {
            const levelSource = modifier.levelSource || modifier.valueSource?.section || "skill";
            const talentLevel = levelSource === "combat1" || levelSource === "normalAttack"
                ? context.talentLevels.normal
                : levelSource === "combat3" || levelSource === "burst"
                    ? context.talentLevels.burst
                    : context.talentLevels.skill;
            const level = Math.min(Math.max(Math.round(talentLevel || 1), 1), 15);
            const levelValue = numericModifierValue(modifier.valueByLevel[String(level)] ?? modifier.valueByLevel["1"] ?? 0);
            if (!modifier.valuePerStackByLevel) {
                const multiplier = Number(constellationValue(modifier.valueMultiplierByConstellation, context.constellation) ?? 1);
                return levelValue * multiplier;
            }
            const stack = resourceStack ?? conditionStack
                ?? uiState.resolvedConditionByGroup?.[modifier.conditionGroupId]
                ?? uiState.stackByModifier?.[modifier.id] ?? uiState.stack ?? modifier.stack?.default ?? 0;
            const min = modifier.stack?.min ?? 0;
            const max = modifier.stack?.max ?? (Number(stack) || 0);
            return levelValue * Math.min(Math.max(Number(stack) || 0, min), max);
        }
        if (modifier.valueByStack) {
            if (modifier.stack?.type === "stellarConductField") {
                const stack = Math.min(12, Math.max(0, Math.trunc(Number(context.manualInputs?.stellarConductStacks) || 0)));
                return numericModifierValue(modifier.valueByStack[String(stack)]);
            }
            const stack = resourceStack ?? conditionStack
                ?? uiState.resolvedConditionByGroup?.[modifier.conditionGroupId]
                ?? uiState.stackByModifier?.[modifier.id] ?? uiState.stack ?? modifier.stack?.default ?? 0;
            return numericModifierValue(modifier.valueByStack[String(stack)] ?? 0);
        }
        if (modifier.valuePerStack) {
            const stack = resourceStack ?? conditionStack ?? uiState.stackByModifier?.[modifier.id] ?? uiState.stack ?? modifier.stack?.default ?? 0;
            return numericModifierValue(modifier.valuePerStack) * stack;
        }
        const structuredPerStackValue = [
            modifier.valuePerGeneratedStack,
            modifier.valuePerConsumedStack,
            modifier.valuePerExcessStack
        ].find((value) => value !== undefined && value !== null && value !== "");
        if (structuredPerStackValue !== undefined) {
            const stack = resourceStack ?? conditionStack ?? uiState.stackByModifier?.[modifier.id] ?? uiState.stack ?? modifier.stack?.default ?? 0;
            return numericModifierValue(structuredPerStackValue) * stack;
        }
        return 0;
    }

    function analyzeModifier(modifier, source = "", context = {}) {
        if (!window.GenshinModifierAnalyzer) {
            throw new Error("GenshinModifierAnalyzer が読み込まれていません");
        }
        return window.GenshinModifierAnalyzer.analyzeModifier({ modifier, source, context });
    }

    function modifierConditionEnabled(modifier, source, context, calcData) {
        if (!window.GenshinCalcConditions?.evaluateModifierCondition) {
            return false;
        }
        return Boolean(window.GenshinCalcConditions.evaluateModifierCondition({
            modifier,
            source,
            context,
            calcData
        }).enabled);
    }

    function talentModifierRepresentedByScalings(modifier, characterId, sourceId, talentScalings) {
        const group = {
            combat1: "normalAttack",
            combat2: "skill",
            combat3: "burst"
        }[sourceId] || "";
        const valueKeys = [
            "value", "valueByRefinement", "valueByStack", "valueByLevel", "valuePerStack",
            "valuePerGeneratedStack", "valuePerConsumedStack", "valuePerExcessStack", "valuePer1000",
            "valuePerStep", "valueByCondition", "critRate", "critDamage", "ratio", "maxValue",
            "scalings", "targetEffect", "effect", "resource"
        ];
        return Boolean(
            group
            && modifier?.category === "extraDamage"
            && modifier?.calculationSupport === "special"
            && (modifier.applyTo || []).includes("triggeredDamage")
            && !valueKeys.some((key) => Object.prototype.hasOwnProperty.call(modifier, key))
            && (talentScalings?.[characterId]?.[group]?.entries || []).length
        );
    }

    function modifierRecipientMatches(modifier, calcData, context, providerId) {
        if (modifier.recipientRule !== "activeMoonsignOrProvider") return true;
        // Reaction participants keep the original on-field character in slot 1.
        const activeId = context.party?.members?.find((member) => Number(member.slot) === 1)?.characterId || context.characterId;
        const activeTalents = calcData.characterTalents?.[activeId]?.passives || [];
        const activeIsMoonsign = activeTalents.some((talent) => talent.nameJa?.startsWith("月兆の祝福・"));
        return String(context.characterId) === String(activeIsMoonsign ? activeId : providerId);
    }

    function collectActiveModifiers(calcData, context) {
        applySharedWeaponStackLimits(calcData, context);
        const applied = [];
        const candidates = [];
        const activeEffectGroups = new Set();
        let partyCandidates = [];

        function addCandidate(modifier, source, reason, analysis) {
            candidates.push({ modifier, source, reason, analysis });
        }

        function consider(rawModifier, source, options = {}) {
            const talentSourceId = source.startsWith("talent:") ? source.slice("talent:".length) : "";
            const sourceModifier = rawModifier.modifier || rawModifier;
            const modifierIndex = rawModifier.modifierIndex || 0;
            if (talentSourceId && talentModifierRepresentedByScalings(
                sourceModifier,
                context.characterId,
                talentSourceId,
                calcData.talentScalings
            )) return;
            const modifier = normalizeArtifactModifier(
                normalizeTalentStateModifier(sourceModifier, source, calcData, context, modifierIndex),
                source,
                context
            );
            if (!modifier) return;
            const valueContext = options.valueContext || context;
            const analysis = analyzeModifier(modifier, source, modifier.partySource && modifier.partyResourceInput ? valueContext : context);
            if (!options.preconditioned && !modifierRecipientMatches(modifier, calcData, context, context.characterId)) {
                addCandidate(modifier, source, "現在の出場キャラクターによる適用対象外", analysis);
                return;
            }
            if (context.reactionParticipantEvaluation && modifier.targetOwner === 'activeCharacter' && !context.reactionRecipientOnField) return;
            if (modifier.requiredAttackMode && !attackModeIsEnabled(calcData, context, modifier.requiredAttackMode)) {
                addCandidate(modifier, source, "必要な攻撃状態がOFF", analysis);
                return;
            }
            if (!options.preconditioned && modifier.targetOwner === "otherPartyMembers") {
                addCandidate(modifier, source, "発動者自身は対象外", analysis);
                return;
            }
            if (modifier.attackModeConflict) {
                addCandidate(modifier, source, modifier.attackModeConflictReason, {
                    ...analysis,
                    calculable: false,
                    reasonCode: "ATTACK_MODE_ELEMENT_CONFLICT"
                });
                return;
            }
            if (modifier.attackModeEncodedInScaling) return;
            if (analysis.inputStatus !== "applicable") {
                addCandidate(modifier, source, analysis.inputReason || analysis.status, analysis);
                return;
            }
            if (!analysis.calculable) {
                addCandidate(modifier, source, analysis.reason || "special未対応", analysis);
                return;
            }
            const uiEnabled = options.preconditioned
                ? options.enabled !== false
                : modifierConditionEnabled(modifier, source, context, calcData);
            if ((analysis.requiresConditionEvaluation && !uiEnabled)
                || !requiredModifierConditionMatches(modifier, valueContext, context.uiState)) {
                addCandidate(modifier, source, "条件OFF", analysis);
                return;
            }
            const dedupeKey = ["effectOverride", "extraDamage"].includes(analysis.calculation)
                ? window.GenshinModifierAnalyzer.modifierDedupeKey(analysis)
                : "";
            if (dedupeKey && activeEffectGroups.has(dedupeKey)) {
                addCandidate(modifier, source, "同一効果の計算済みレコードがあるため未適用", analysis);
                return;
            }
            if (dedupeKey) activeEffectGroups.add(dedupeKey);
            applied.push({
                modifier,
                source,
                value: resolveModifierValue(modifier, valueContext, context.uiState, analysis),
                valueContext,
                analysis,
                partyMember: options.partyMember || null,
                partyCandidateKey: options.partyCandidateKey || ""
            });
        }

        const talentPassives = calcData.talentModifiers?.[context.characterId]?.passives || [];
        talentPassives.forEach((passive) => {
            (passive.modifiers || []).forEach((modifier, modifierIndex) => {
                consider({ modifier, modifierIndex }, `talent:${passive.sourceId || context.characterId}`);
            });
        });

        const weaponModifiers = calcData.weaponModifiers?.[context.weaponId]?.modifiers || [];
        const weaponDefinition = calcData.weaponEffectRegistry?.weapons?.[context.weaponId] || {};
        const confirmedRefinements = calcData.weapons?.[context.weaponId]?.confirmedRefinements;
        const refinementSupported = !Array.isArray(confirmedRefinements)
            || confirmedRefinements.map(Number).includes(Number(context.refinement));
        if (refinementSupported) {
            weaponModifiers.forEach((modifier) => {
                consider(normalizeWeaponModifier(modifier, weaponModifiers, weaponDefinition), `weapon:${context.weaponId}`);
            });
        } else {
            weaponModifiers.forEach((modifier) => {
                const normalized = normalizeWeaponModifier(modifier, weaponModifiers, weaponDefinition);
                const analysis = analyzeModifier(normalized, `weapon:${context.weaponId}`, context);
                addCandidate(normalized, `weapon:${context.weaponId}`, `R${context.refinement}は未確認のため武器効果を計算しません。`, {
                    ...analysis,
                    calculable: false,
                    supportStatus: "unsupported",
                    reasonCode: "UNVERIFIED_REFINEMENT"
                });
            });
        }

        context.artifactSetIds.forEach((setId, index) => {
            const artifact = calcData.artifactSetModifiers?.[setId];
            (artifact?.twoPiece || []).forEach((modifier) => consider(modifier, `artifact2:${setId}`));
            if (context.artifactSetMode === "4pc" && index === 0) {
                (artifact?.fourPiece || []).forEach((modifier) => consider(modifier, `artifact4:${setId}`));
            }
        });

        const constellations = calcData.constellationModifiers?.[context.characterId]?.constellations || {};
        for (let level = 1; level <= context.constellation; level += 1) {
            (constellations[String(level)] || []).forEach((modifier) => consider(modifier, `constellation:C${level}`));
        }

        if (window.GenshinPartyModifiers && context.party) {
            partyCandidates = window.GenshinPartyModifiers.collectPartyModifierCandidates(calcData, context);
            partyCandidates
                .filter((candidate) => candidate.status === "ready" && candidate.enabled)
                .forEach((candidate) => consider(candidate.modifier, candidate.source, {
                    preconditioned: true,
                    enabled: true,
                    valueContext: candidate.providerContext,
                    partyMember: candidate.member,
                    partyCandidateKey: candidate.key
                }));
        }

        return { applied, candidates, partyCandidates };
    }

    function buildEffectiveStats(context, collected) {
        const baseStats = { ...(context.stats || {}) };
        const effectiveStats = { ...baseStats };
        const trace = [];
        const appliedStatModifiers = new Set();
        const applyStatModifier = (item, valueContext = item.valueContext || context) => {
            const calculation = item.analysis?.calculation;
            if (!["statBonus", "scalingStatBonus"].includes(calculation)) return;
            const bonus = calculation === "statBonus"
                ? resolveStatBonusValue(item.modifier, item.value, item.modifier.percentBaseOwner === "recipient" && item.modifier.partySource
                    ? { ...valueContext, stats: context.stats } : valueContext)
                : resolveConversionBonusValue(item.modifier, item.value, valueContext);
            if (!bonus || !bonus.stat || !Number.isFinite(Number(bonus.value))) return;
            if (["critRate", "critDamage"].includes(bonus.stat)) return;
            effectiveStats[bonus.stat] = (Number(effectiveStats[bonus.stat]) || 0) + Number(bonus.value);
            appliedStatModifiers.add(item.modifier.id || `${item.source}:${bonus.stat}`);
            const referencePercent = item.modifier.unit === "percentOfReference" && item.modifier.customCalculation === "postStatReference";
            trace.push({
                modifierId: item.modifier.id || "",
                source: item.source,
                stat: bonus.stat,
                value: Number(bonus.value),
                baseValue: Number(baseStats[bonus.stat]) || 0,
                effectiveValue: Number(effectiveStats[bonus.stat]) || 0,
                ...(item.modifier.effectLabel ? { effectLabel: item.modifier.effectLabel } : {}),
                ...(referencePercent || item.modifier.rounding === "continuous" ? {
                    referenceStat: item.modifier.reference?.stat,
                    referenceValue: Number(valueContext.stats?.[item.modifier.reference?.stat]) || 0,
                    coefficient: referencePercent ? Number(item.value) / 100 : Number(item.modifier.ratio) / Number(item.modifier.divisor),
                    maxValue: item.modifier.maxValue
                } : {}),
                uidHandling: item.analysis?.uidHandling || "conditional",
                provenance: item.modifier?.provenance || (item.modifier?.partySource ? "externalModifier" : "persistentModifier")
            });
        };
        const applied = collected?.applied || [];
        const needsAppliedReference = (item) => item.modifier.customCalculation === "thresholdReferencePercent"
            && item.modifier.reference?.includeAppliedStatBonuses === true;
        applied
            .filter((item) => !["excessThresholdStatPercent", "postStatReference"].includes(item.modifier?.customCalculation)
                && !needsAppliedReference(item))
            .forEach((item) => applyStatModifier(item));
        applied.filter(needsAppliedReference).forEach((item) => {
            const valueContext = item.modifier.partySource ? item.valueContext || context
                : { ...context, stats: effectiveStats, effectiveStats };
            item.value = resolveModifierValue(item.modifier, valueContext, context.uiState, item.analysis);
            applyStatModifier(item, valueContext);
        });
        applied
            .filter((item) => item.modifier?.customCalculation === "excessThresholdStatPercent")
            .forEach((item) => {
                const valueContext = item.valueContext || context;
                applyStatModifier(item, { ...valueContext, stats: effectiveStats, effectiveStats });
            });
        applied.filter((item) => item.modifier?.customCalculation === "postStatReference").forEach((item) => {
            const valueContext = item.valueContext || context;
            // Party references already contain provider-local conditional stats.
            applyStatModifier(item, item.modifier.partySource ? valueContext : { ...valueContext, stats: effectiveStats, effectiveStats });
        });
        return { baseStats, effectiveStats, trace, appliedStatModifiers };
    }

    function effectiveStats(context) {
        return context?.effectiveStats || context?.stats || {};
    }

    function elementBonusKey(element) {
        const elementMap = {
            "炎": "pyroDamageBonus",
            "水": "hydroDamageBonus",
            "雷": "electroDamageBonus",
            "氷": "cryoDamageBonus",
            "風": "anemoDamageBonus",
            "岩": "geoDamageBonus",
            "草": "dendroDamageBonus",
            physical: "physicalDamageBonus"
        };
        return elementMap[element] || "";
    }

    function modifierAppliesToEntry(modifier, entry, context = {}, analysis = {}) {
        if (Array.isArray(modifier.targetGroups) && !modifier.targetGroups.includes(entry.group)) return false;
        const effectId = entry.effectId || entry.id || "";
        if (modifier.excludeTargetEffectsByCharacter?.[context.characterId]?.includes(effectId)) return false;
        const targetEffects = Array.isArray(modifier.targetEffect)
            ? modifier.targetEffect
            : modifier.targetEffect ? [modifier.targetEffect] : [];
        if (targetEffects.length && !targetEffects.includes(effectId)) return false;
        const applyTo = modifier.applyTo || [];
        const map = {
            normalAttack: "normalAttackDamageBonus",
            chargedAttack: "chargedAttackDamageBonus",
            plungingAttack: "plungingAttackDamageBonus",
            skill: "skillDamageBonus",
            burst: "burstDamageBonus"
        };
        const target = map[entry.damageType] || map[entry.attackType];
        const elementTarget = elementBonusKey(entry.element);
        const swirlableElementTarget = applyTo.includes("swirledElementDamageBonus")
            && ["炎", "水", "雷", "氷"].includes(entry.element);
        const artifactReactionTarget = applyTo.some((targetKey) => [
            "correspondingElementDamageBonus",
            "reactionRelatedElementDamageBonus"
        ].includes(targetKey))
            && artifactReactionSelection(modifier, context, analysis).targets
                .includes(normalizeResistanceElement(entry.element));
        const artifact15045Target = applyTo.some((targetKey) => [
            "ownElementDamageBonus",
            "ownAndActiveCharacterElementDamageBonus"
        ].includes(targetKey))
            && artifact15045Selection(modifier, context, analysis).targets
                .includes(normalizeResistanceElement(entry.element));
        return applyTo.includes(target)
            || applyTo.includes(elementTarget)
            || swirlableElementTarget
            || artifactReactionTarget
            || artifact15045Target
            || applyTo.includes("allDamageBonus")
            || applyTo.includes("allElementDamageBonus")
            || (applyTo.includes("ownElementDamageBonus") && modifier.artifactSetId !== "15045");
    }

    function modifierTargetsEntry(modifier, entry) {
        if (modifier.excludeDirectReactions && entry.directReactionId) return false;
        if (modifier.reactionTargetsOnly && !entry.directReactionId) return false;
        if (Array.isArray(modifier.targetElements) && !modifier.targetElements.includes(entry.element)) return false;
        if (Array.isArray(modifier.targetGroups) && !modifier.targetGroups.includes(entry.group)) return false;
        const targetEffects = Array.isArray(modifier.targetEffect)
            ? modifier.targetEffect
            : modifier.targetEffect ? [modifier.targetEffect] : [];
        if (targetEffects.length) {
            const effectId = entry.effectId || entry.id || "";
            return Boolean(effectId && targetEffects.includes(effectId));
        }
        const applyTo = modifier.applyTo || [];
        if (entry.directReactionId && applyTo.includes(`${entry.directReactionId}DamageBonus`)) return true;
        if (entry.effectId && applyTo.includes(entry.effectId)) return true;
        if (entry.id && applyTo.includes(entry.id)) return true;
        if (applyTo.includes(`${entry.attackType}Damage`) || applyTo.includes(`${entry.damageType}Damage`)) return true;
        return applyTo.includes(entry.attackType)
            || applyTo.includes(entry.damageType)
            || modifierAppliesToEntry(modifier, entry);
    }

    function resolveReferenceBase(modifier, context) {
        if (modifier.reference?.type === "healingRecorded") {
            const recorded = Number(context.manualInputs?.recordedHealing) || 0;
            const maxValue = Number(modifier.reference.maxValue);
            return Number.isFinite(maxValue) ? Math.min(recorded, maxValue) : recorded;
        }
        const referenceStat = modifier.reference?.stat || "hp";
        if (modifier.reference?.source === "provider") {
            return Number(context.manualInputs?.providerStats?.[referenceStat]) || 0;
        }
        const referenceStats = modifier.reference?.includeAppliedStatBonuses
            ? effectiveStats(context) : context.stats;
        return Number(referenceStats[referenceStat]) || 0;
    }

    function resolveReferencedValue(modifier, value, context) {
        const referenceValue = resolveReferenceBase(modifier, context);
        const calculated = referenceValue * (Number(value) || 0) / 100;
        return Number.isFinite(Number(modifier.maxValue)) ? Math.min(calculated, Number(modifier.maxValue)) : calculated;
    }

    function normalizeStatTarget(target) {
        const map = {
            atkFlat: "atk",
            atkPercent: "atk",
            hpFlat: "hp",
            hpPercent: "hp",
            defFlat: "def",
            defPercent: "def",
            elementalMastery: "elementalMastery",
            energyRecharge: "energyRecharge",
            critRate: "critRate",
            critDamage: "critDamage"
        };
        return map[target] || target;
    }

    function resolveStatBonusValue(modifier, value, context) {
        const applyTo = modifier.applyTo || [];
        const targetStat = normalizeStatTarget(applyTo.includes("atk") || applyTo.includes("atkPercent") ? "atk" : applyTo[0]);
        if (!targetStat) return null;
        if (modifier.unit === "percentOfReference" || modifier.valueSource?.label === "攻撃力アップ") {
            const referenceStat = modifier.reference?.stat || "hp";
            const referenceValue = Number(context.stats[referenceStat]) || 0;
            const calculated = referenceValue * (Number(value) || 0) / 100;
            const capStat = modifier.maxReference?.stat;
            const capBase = capStat ? Number(context.stats[capStat]) : 0;
            const capRatio = Number(modifier.maxReference?.ratio);
            const cap = capBase > 0 && Number.isFinite(capRatio) ? capBase * capRatio / 100 : null;
            return { stat: targetStat, value: cap === null ? calculated : Math.min(calculated, cap) };
        }
        if (modifier.unit === "percent") {
            const partyPercentBase = modifier.partySource ? {
                atk: "baseAtk",
                hp: "baseHp",
                def: "baseDef"
            }[targetStat] : "";
            const explicitPercentTarget = applyTo.find((target) => ["atkPercent", "hpPercent", "defPercent"].includes(target));
            const explicitPercentBase = window.GenshinModifierAnalyzer?.percentBaseStat?.(modifier)
                || ({ atkPercent: "baseAtk", hpPercent: "baseHp", defPercent: "baseDef" }[explicitPercentTarget] || "");
            const sourceStat = partyPercentBase || explicitPercentBase || targetStat;
            return { stat: targetStat, value: (Number(context.stats[sourceStat]) || 0) * (Number(value) || 0) / 100 };
        }
        return { stat: targetStat, value: Number(value) || 0 };
    }

    function resolveConversionBonusValue(modifier, value, context) {
        const targetStat = normalizeStatTarget((modifier.applyTo || [])[0]);
        const referenceStat = modifier.reference?.stat;
        if (!targetStat || !referenceStat) return null;
        const referenceStats = modifier.customCalculation === "excessThresholdStatPercent"
            ? (context.effectiveStats || context.stats || {})
            : (context.stats || {});
        const referenceValue = Number(referenceStats[referenceStat]) || 0;
        if (modifier.customCalculation === "excessThresholdStatPercent") {
            const baseAtk = Number(referenceStats.baseAtk);
            const threshold = Number(modifier.threshold);
            const rate = Number(value);
            const cap = Number(modifier.maxValueByRefinement?.[String(context.refinement)]
                ?? modifier.maxValueByRefinement?.["1"]);
            if (!Number.isFinite(baseAtk) || baseAtk <= 0
                || !Number.isFinite(threshold) || !Number.isFinite(rate) || !Number.isFinite(cap)) {
                return null;
            }
            const excess = Math.max(0, referenceValue - threshold);
            const percent = Math.min(excess * rate / 100, cap);
            return { stat: targetStat, value: baseAtk * percent / 100 };
        }
        if (modifier.customCalculation === "thresholdStatBonus") {
            const units = referenceValue / Number(modifier.divisor);
            const calculated = (modifier.rounding === "continuous" ? units : Math.floor(units)) * Number(modifier.ratio);
            return {
                stat: targetStat,
                value: Number.isFinite(Number(modifier.maxValue)) ? Math.min(calculated, Number(modifier.maxValue)) : calculated
            };
        }
        const providerBonus = referenceValue * (Number(value) || 0) / 100;
        const calculated = providerBonus * (Number(modifier.transferRatio ?? 1));
        const level = String(getTalentLevel(context, { levelSource: modifier.levelSource || "skill" }));
        const cap = modifier.maxValueByLevel?.[level] ?? modifier.maxValue;
        return {
            stat: targetStat,
            value: (Number.isFinite(Number(cap)) ? Math.min(calculated, Number(cap)) : calculated)
                * Number(constellationValue(modifier.transferRatioByConstellation, context.constellation) ?? 1)
        };
    }

    function resolveScalingDamageBonus(modifier, context) {
        const referenceStat = modifier.reference?.stat;
        if (!referenceStat) return 0;
        const referenceValue = modifier.threshold === undefined
            ? Number(context.stats[referenceStat]) || 0
            : Math.max(0, (Number(context.stats[referenceStat]) || 0) - (Number(modifier.threshold) || 0));
        const divisor = Number(modifier.divisor) || 1;
        const refinement = String(context.refinement || 1);
        const ratio = Number(modifier.ratioByRefinement?.[refinement]
            ?? modifier.ratioByRefinement?.["1"]
            ?? modifier.ratio) || 0;
        const maxValue = Number(modifier.maxValueByRefinement?.[refinement]
            ?? modifier.maxValueByRefinement?.["1"]
            ?? modifier.maxValue);
        const steps = modifier.rounding === "floorSteps"
            ? Math.floor(referenceValue / divisor)
            : referenceValue / divisor;
        const calculated = steps * ratio;
        return Number.isFinite(maxValue)
            ? Math.min(calculated, maxValue)
            : calculated;
    }

    function resolveScalingAdditiveBaseDamage(modifier, context) {
        const referenceValue = resolveReferenceBase(modifier, context);
        const ratio = Number(modifier.ratio ?? modifier.value) || 0;
        if (modifier.rounding === "continuous" && Number(modifier.divisor) > 0) {
            const units = Math.max(0, referenceValue - Number(modifier.threshold || 0)) / Number(modifier.divisor);
            const calculated = units * ratio;
            return Number.isFinite(Number(modifier.maxValue)) ? Math.min(calculated, Number(modifier.maxValue)) : calculated;
        }
        if (modifier.rounding === "externalSpecPending") {
            const units = Math.max(0, referenceValue - Number(modifier.threshold || 0)) / Number(modifier.divisor);
            const cap = Number(modifier.maxValue);
            const stepwise = Math.min(Math.floor(units) * ratio, cap);
            const continuous = Math.min(units * ratio, cap);
            // Only a value shared by both candidates is safe to display.
            return Math.abs(stepwise - continuous) < 1e-9 ? continuous : null;
        }
        const calculated = referenceValue * ratio / 100;
        return Number.isFinite(Number(modifier.maxValue))
            ? Math.min(calculated, Number(modifier.maxValue))
            : calculated;
    }

    function resistanceDebuffAppliesToEntry(modifier, entry) {
        const applyTo = modifier.applyTo || [];
        const element = normalizeResistanceElement(entry.element);
        const target = element === "physical" ? "physicalResistance" : `${element}Resistance`;
        const correspondingElement = applyTo.includes("correspondingElementResistance")
            && (modifier.relatedElements || []).some((candidate) => normalizeResistanceElement(candidate) === element);
        return !applyTo.length || applyTo.includes(target) || applyTo.includes("allResistance") || correspondingElement;
    }

    function defenseModifierAppliesToEntry(modifier, entry) {
        if (entry.directReactionId || entry.attackType === "reaction" || entry.damageType === "reaction") return false;
        if (modifier.targetEffect) return modifierTargetsEntry(modifier, entry);
        if (Array.isArray(modifier.targetGroups) && !modifier.targetGroups.includes(entry.group)) return false;
        const scopedTargets = (modifier.applyTo || []).filter((target) => target !== "enemyDefense");
        if (!scopedTargets.length) return true;
        return modifierTargetsEntry({ ...modifier, applyTo: scopedTargets }, entry);
    }

    function reactionBonusApplies(modifier, reaction) {
        if (!reaction || reaction.reactionId === "none") return false;
        const applyTo = modifier.applyTo || [];
        if (!applyTo.length) return true;
        const reactionId = reaction.reactionId;
        const reactionType = reaction.family || reaction.reactionType;
        const aliases = {
            overload: ["overloaded"],
            stellarConduct: ["astralConduction", "lunarSuperconduct"],
            stellarSwirl: ["stellarSwirl"]
        }[reactionId] || [];
        const reactionTargets = [
            "reactionDamageBonus",
            `${reactionId}DamageBonus`,
            `${reactionId}ReactionBonus`,
            `${reactionType}ReactionBonus`,
            `${reactionType}DamageBonus`,
            ...aliases.flatMap((alias) => [`${alias}DamageBonus`, `${alias}ReactionBonus`])
        ];
        if (["lunarBloom", "lunarCharged", "lunarCrystallize"].includes(reactionId)) {
            reactionTargets.push("moonReactionDamageBonus");
        }
        if (String(reactionId).startsWith("stellar")) reactionTargets.push("stellarReactions");
        return reactionTargets.some((target) => applyTo.includes(target));
    }

    function reactionBonusTargetsEntry(modifier, entry, reaction) {
        return reactionBonusApplies(modifier, reaction)
            && (!modifier.applyTo?.includes("stellarReactions") || entry.group === "reaction"
                || String(entry.directReactionId || "").startsWith("stellar"))
            && (!modifier.reactionTargetsOnly || Boolean(entry.directReactionId))
            && (!modifier.targetEffect || modifierTargetsEntry(modifier, entry))
            && (!Array.isArray(modifier.targetElements) || modifier.targetElements.includes(entry.element));
    }

    function additiveBaseDamageApplies(modifier, entry, reaction) {
        if (Array.isArray(modifier.targetAttackTypes) && !modifier.targetAttackTypes.includes(entry.attackType)) return false;
        if (!modifier.reactionTargetsOnly) return modifierTargetsEntry(modifier, entry);
        return Boolean(entry.directReactionId
            && modifier.applyTo?.includes(`${reaction?.reactionId}Damage`)
            && (!Array.isArray(modifier.targetElements) || modifier.targetElements.includes(entry.element))
            && !modifier.excludeTargetEffects?.includes(entry.effectId || entry.id));
    }

    function reactionForDamageEntry(entry, context) {
        if (entry.canReact === false) return REACTION_OPTIONS.none;
        if (!entry?.directReactionId) return context.reactionOption || REACTION_OPTIONS.none;
        const definition = context.reactionDefinitions?.options?.[entry.directReactionId] || {};
        const enabled = definition.calculationStatus === "supported";
        return {
            ...definition,
            reactionId: entry.directReactionId,
            // Reaction classification does not override an attack's source-defined damage element.
            damageElement: entry.damageElement || entry.element || definition.damageElement,
            family: "dedicated",
            reactionType: "dedicated",
            label: definition.labelJa || entry.directReactionId,
            enabled
        };
    }

    function reactionBaseDamageBonusApplies(modifier, reaction) {
        if (!reaction || reaction.family !== "dedicated") return false;
        const applyTo = modifier.applyTo || [];
        return applyTo.includes("moonReactionBaseDamageBonus")
            || applyTo.includes("stellarReactionBaseDamageBonus")
            || applyTo.includes(`${reaction.reactionId}BaseDamageBonus`);
    }

    function reactionCritApplies(modifier, reaction) {
        if (!reaction || reaction.reactionId === "none") return false;
        const applyTo = modifier.applyTo || [];
        if (!applyTo.length) return false;
        return applyTo.includes("reactionCrit")
            || (applyTo.includes("stellarReactions") && String(reaction.reactionId || "").startsWith("stellar"))
            || applyTo.includes(`${reaction.reactionId}Crit`)
            || applyTo.includes(`${reaction.family || reaction.reactionType}ReactionCrit`);
    }

    function critBonusKind(modifier) {
        const targets = modifier.applyTo || [];
        if (targets.some((target) => target === "critRate" || /CritRate$/.test(target))) return "critRate";
        if (targets.some((target) => target === "critDamage" || /CritDamage$/.test(target))) return "critDamage";
        return "";
    }

    function critBonusApplies(modifier, entry) {
        if (modifier.reactionTargetsOnly && !entry.directReactionId) return false;
        if (modifier.targetDirectReactionId && modifier.targetDirectReactionId !== entry.directReactionId) return false;
        if (modifier.excludeDirectReactions === true && entry.directReactionId) return false;
        if (Array.isArray(modifier.targetGroups) && !modifier.targetGroups.includes(entry.group)) return false;
        if (Array.isArray(modifier.targetElements)
            && !modifier.targetElements.some((element) => normalizeResistanceElement(element) === normalizeResistanceElement(entry.element))) return false;
        if (modifier.targetEffect && !modifierTargetsEntry(modifier, entry)) return false;
        if (modifier.artifactSetId === "15047" && modifier.id === "4pc_crit_rate_after_stellar_swirl"
            && (entry.directReactionId || entry.attackType === "reaction")) {
            return entry.directReactionId === "stellarSwirl";
        }
        const attackTargets = {
            normalAttackCritRate: "normalAttackDamageBonus",
            normalAttackCritDamage: "normalAttackDamageBonus",
            chargedAttackCritRate: "chargedAttackDamageBonus",
            chargedAttackCritDamage: "chargedAttackDamageBonus",
            plungingAttackCritRate: "plungingAttackDamageBonus",
            plungingAttackCritDamage: "plungingAttackDamageBonus",
            skillCritRate: "skillDamageBonus",
            skillCritDamage: "skillDamageBonus",
            burstCritRate: "burstDamageBonus",
            burstCritDamage: "burstDamageBonus"
        };
        const scopeTargets = (modifier.applyTo || [])
            .filter((target) => !["critRate", "critDamage"].includes(target))
            .map((target) => attackTargets[target] || target);
        if (!scopeTargets.length) return true;
        return modifierTargetsEntry({ ...modifier, applyTo: scopeTargets }, entry);
    }

    function applyModifiersToDamageEntry(entry, context, collected) {
        const applied = [];
        const candidates = [...collected.candidates];
        const totals = {
            damageBonus: 0,
            resistanceDebuff: 0,
            defenseDebuff: finiteNumber(context.enemy.defenseReduction ?? context.enemy.defenseDebuff, 0),
            defenseIgnore: finiteNumber(context.enemy.defenseIgnore, 0),
            statBonus: {},
            critRateBonus: 0,
            critDamageBonus: 0,
            reactionBonus: 0,
            reactionCritRate: 0,
            reactionCritDamage: 0,
            reactionBaseDamageBonus: 0,
            reactionAdditiveBaseDamage: 0,
            additiveBaseDamage: 0,
            finalDamageMultiplier: 1,
            baseTalentDamageMultiplier: 1,
            pendingReasons: [],
            effectOverrides: [],
            elementOverride: ""
        };
        const entryReaction = reactionForDamageEntry(entry, context);
        collected.applied.forEach((item) => {
            const { modifier, value, analysis } = item;
            if (modifier.category === "elementOverride" && modifierTargetsEntry(modifier, entry)) {
                totals.elementOverride = value || modifier.value || "";
                applied.push(item);
            } else if (["statBonus", "statConversion", "scalingStatBonus"].includes(analysis?.calculation)) {
                const statBonus = analysis.calculation === "statBonus"
                    ? resolveStatBonusValue(modifier, value, modifier.customCalculation === "postStatReference"
                        ? (modifier.partySource ? item.valueContext || context : { ...context, stats: effectiveStats(context) }) : context)
                    : resolveConversionBonusValue(modifier, value, context);
                if (statBonus) {
                    if (["critRate", "critDamage"].includes(statBonus.stat) && !critBonusApplies(modifier, entry)) {
                        return;
                    }
                    if (statBonus.stat === "critRate") {
                        totals.critRateBonus += statBonus.value;
                    } else if (statBonus.stat === "critDamage") {
                        totals.critDamageBonus += statBonus.value;
                    } else {
                        totals.statBonus[statBonus.stat] = (totals.statBonus[statBonus.stat] || 0) + statBonus.value;
                    }
                    applied.push(["critRate", "critDamage"].includes(statBonus.stat)
                        ? { ...item, value: statBonus.value }
                        : item);
                } else {
                    candidates.push({ modifier, source: item.source, reason: "対象entry外" });
                }
            }
        });
        const effectiveEntry = totals.elementOverride ? { ...entry, element: totals.elementOverride } : entry;
        if (effectiveEntry.element !== "physical" && !entry.directReactionId) {
            totals.damageBonus += context.stats.elementDamageBonus;
        }
        collected.applied.forEach((item) => {
            const { modifier, value, analysis } = item;
            if (modifier.category === "elementOverride" || ["statBonus", "statConversion", "scalingStatBonus"].includes(analysis?.calculation)) {
                return;
            }
            if (modifier.category === "damageBonus" && modifierAppliesToEntry(modifier, effectiveEntry, context, analysis)) {
                if (entry.directReactionId) {
                    candidates.push({ modifier, source: item.source, reason: "専用反応式では通常ダメージバフ対象外", analysis });
                    return;
                }
                const effectOverrides = collected.applied.filter((overrideItem) => {
                    return overrideItem.source === item.source
                        && overrideItem.analysis?.calculation === "effectOverride"
                        && window.GenshinModifierAnalyzer.effectOverrideKind(overrideItem.modifier) === "effectValueMultiplier";
                });
                const effectValueMultiplier = effectOverrides.reduce((multiplier, overrideItem) => {
                    const increase = Number(window.GenshinModifierAnalyzer.effectOverrideValue(overrideItem.modifier)) || 0;
                    return multiplier * (1 + increase / 100);
                }, 1);
                totals.damageBonus += (Number(value) || 0) * effectValueMultiplier;
                applied.push(item);
                effectOverrides.forEach((overrideItem) => {
                    if (!applied.some((appliedItem) => appliedItem.analysis?.key === overrideItem.analysis?.key)) {
                        applied.push({ ...overrideItem, value: window.GenshinModifierAnalyzer.effectOverrideValue(overrideItem.modifier) });
                        totals.effectOverrides.push({
                            id: overrideItem.modifier.id || "",
                            kind: "effectValueMultiplier",
                            multiplier: 1 + Number(window.GenshinModifierAnalyzer.effectOverrideValue(overrideItem.modifier)) / 100,
                            source: overrideItem.source
                        });
                    }
                });
            } else if (modifier.category === "critBonus" && critBonusApplies(modifier, effectiveEntry)) {
                const kind = critBonusKind(modifier);
                if (kind === "critRate") {
                    totals.critRateBonus += Number(value) || 0;
                    applied.push(item);
                } else if (kind === "critDamage") {
                    totals.critDamageBonus += Number(value) || 0;
                    applied.push(item);
                } else {
                    candidates.push({ modifier, source: item.source, reason: "対象entry外" });
                }
            } else if (analysis?.calculation === "additiveBaseDamage" && additiveBaseDamageApplies(modifier, effectiveEntry, entryReaction)) {
                const additiveValue = modifier.reference
                    ? resolveReferencedValue(modifier, value, item.valueContext || context)
                    : Number(value) || 0;
                if (modifier.reactionTargetsOnly) totals.reactionAdditiveBaseDamage += additiveValue;
                else totals.additiveBaseDamage += additiveValue;
                applied.push({ ...item, value: additiveValue });
            } else if (analysis?.calculation === "scalingAdditiveBaseDamage" && modifierTargetsEntry(modifier, effectiveEntry)) {
                const additiveValue = resolveScalingAdditiveBaseDamage(modifier, item.valueContext || context);
                if (additiveValue === null) {
                    totals.pendingReasons.push(modifier.pendingReasonJa || "基礎ダメージ加算の端数処理は外部確認待ちです。");
                    return;
                }
                totals.additiveBaseDamage += additiveValue;
                applied.push({ ...item, value: additiveValue });
            } else if (analysis?.calculation === "scalingDamageBonus" && modifierTargetsEntry(modifier, effectiveEntry)) {
                const scalingDamageBonus = resolveScalingDamageBonus(modifier, item.valueContext || context);
                totals.damageBonus += scalingDamageBonus;
                applied.push({ ...item, value: scalingDamageBonus });
            } else if (analysis?.calculation === "scalingReactionBonus" && reactionBonusTargetsEntry(modifier, effectiveEntry, entryReaction)) {
                const scalingReactionBonus = resolveScalingDamageBonus(modifier, item.valueContext || context);
                totals.reactionBonus += scalingReactionBonus;
                applied.push({ ...item, value: scalingReactionBonus });
            } else if (analysis?.calculation === "scalingAdditiveBaseDamage" && reactionBonusApplies(modifier, entryReaction)) {
                const reactionAdditive = resolveScalingAdditiveBaseDamage(modifier, item.valueContext || context);
                if (reactionAdditive === null) {
                    totals.pendingReasons.push(modifier.pendingReasonJa || "反応基礎ダメージ加算の端数処理は外部確認待ちです。");
                    return;
                }
                totals.reactionAdditiveBaseDamage += reactionAdditive;
                applied.push({ ...item, value: reactionAdditive });
            } else if (modifier.category === "resistanceDebuff" && resistanceDebuffAppliesToEntry(modifier, effectiveEntry)) {
                totals.resistanceDebuff += Math.abs(Number(value) || 0);
                applied.push(item);
            } else if (modifier.category === "defenseDebuff" && defenseModifierAppliesToEntry(modifier, effectiveEntry)) {
                totals.defenseDebuff += Math.abs(Number(value) || 0);
                applied.push(item);
            } else if (modifier.category === "defenseIgnore" && defenseModifierAppliesToEntry(modifier, effectiveEntry)) {
                totals.defenseIgnore += Math.abs(Number(value) || 0);
                applied.push(item);
            } else if (modifier.category === "reactionBonus" && reactionBonusTargetsEntry(modifier, effectiveEntry, entryReaction)) {
                totals.reactionBonus += Number(value) || 0;
                applied.push(item);
            } else if (modifier.category === "reactionCritBonus" && effectiveEntry.directReactionId
                && reactionCritApplies(modifier, entryReaction)) {
                totals.reactionCritRate += Number(modifier.critRate) || 0;
                totals.reactionCritDamage += Number(modifier.critDamage) || Number(value) || 0;
                applied.push(item);
            } else if (modifier.category === "reactionBaseDamageBonus" && reactionBaseDamageBonusApplies(modifier, entryReaction)) {
                totals.reactionBaseDamageBonus += Number(value) || 0;
                applied.push(item);
            } else if (analysis?.calculation === "effectOverride") {
                const overrideKind = window.GenshinModifierAnalyzer.effectOverrideKind(modifier);
                if (overrideKind === "effectValueMultiplier") {
                    return;
                }
                if (modifierTargetsEntry(modifier, effectiveEntry)) {
                    const resolvedValue = modifier.reference?.includeAppliedStatBonuses
                        ? resolveModifierValue(modifier, item.valueContext || context, context.uiState, analysis) : value;
                    const overrideValue = Number(resolvedValue ?? window.GenshinModifierAnalyzer.effectOverrideValue(modifier));
                    if (modifier.multiplierTarget === "talentBaseDamage") {
                        totals.baseTalentDamageMultiplier *= overrideValue / 100;
                    } else {
                        totals.finalDamageMultiplier *= overrideValue / 100;
                    }
                    applied.push({ ...item, value: overrideValue });
                    totals.effectOverrides.push({
                        id: modifier.id || "",
                        kind: modifier.multiplierTarget === "talentBaseDamage" ? "talentBaseDamageMultiplier" : "damageMultiplier",
                        multiplier: overrideValue / 100,
                        source: item.source
                    });
                } else {
                    candidates.push({ modifier, source: item.source, reason: "対象entry外", analysis });
                }
            } else if (analysis?.calculation === "extraDamage") {
                return;
            } else {
                candidates.push({ modifier, source: item.source, reason: "対象entry外" });
            }
        });
        return { entry: effectiveEntry, totals, applied, candidates };
    }

    function clampPercent(value, maximum = 100) {
        return Math.min(Math.max(finiteNumber(value, 0), 0), maximum);
    }

    function resolveDefenseReduction(enemy = {}) {
        return clampPercent(enemy.defenseReduction ?? enemy.defenseDebuff, 90);
    }

    function resolveDefenseIgnore(enemy = {}) {
        return clampPercent(enemy.defenseIgnore, 100);
    }

    function defenseMultiplier(context) {
        const lv = finiteNumber(context.enemy.characterLevel, 90);
        const eLv = finiteNumber(context.enemy.enemyLevel, 90);
        const defenseReduction = resolveDefenseReduction(context.enemy);
        const defenseIgnore = resolveDefenseIgnore(context.enemy);
        return (lv + 100) / ((1 - defenseIgnore / 100) * (1 - defenseReduction / 100) * (eLv + 100) + lv + 100);
    }

    function resistanceMultiplier(resistance) {
        if (resistance < 0) return 1 - resistance / 200;
        if (resistance < 75) return 1 - resistance / 100;
        return 1 / (resistance / 25 + 1);
    }

    function preferredCharacterLevel(context, explicitLevel = null) {
        const requested = Number(explicitLevel);
        if (Number.isFinite(requested) && requested > 0) return requested;
        const canonical = Number(context.calculationInput?.level);
        if (Number.isFinite(canonical) && canonical > 0) return canonical;
        return Number(context.enemy?.characterLevel) || 90;
    }

    function reactionLevelValue(context, tableName, explicitLevel = null) {
        const table = context.reactionDefinitions?.[tableName] || {};
        const level = Math.min(Math.max(Math.round(preferredCharacterLevel(context, explicitLevel)), 1), 100);
        if (Number.isFinite(Number(table[String(level)]))) return Number(table[String(level)]);
        const knownLevels = Object.keys(table).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
        const lower = [...knownLevels].reverse().find((value) => value <= level);
        const upper = knownLevels.find((value) => value >= level);
        if (lower === undefined || upper === undefined) return 0;
        if (lower === upper) return Number(table[String(lower)]) || 0;
        const ratio = (level - lower) / (upper - lower);
        return Number(table[String(lower)]) + (Number(table[String(upper)]) - Number(table[String(lower)])) * ratio;
    }

    function reactionEmBonusPercent(family, elementalMastery) {
        const em = Math.max(Number(elementalMastery) || 0, 0);
        if (family === "amplifying") return 278 * em / (em + 1400);
        if (family === "additive") return 500 * em / (em + 1200);
        if (family === "transformative") return 1600 * em / (em + 2000);
        if (family === "shield") return 444 * em / (em + 1400);
        if (family === "dedicated") return 600 * em / (em + 2000);
        return 0;
    }

    function dedicatedDirectCoefficient(reaction, context) {
        if (reaction?.enabled !== true || reaction?.calculationStatus !== "supported") return 0;
        if (reaction.reactionId !== "stellarConduct") return Number(reaction.directCoefficient) || 1;
        const stacks = Math.min(Math.max(Number(context.manualInputs?.stellarConductStacks) || 0, 0), Number(reaction.maxFieldStacks) || 12);
        if (stacks === 0 && Number.isFinite(context.stellarConductZeroStackCoefficient)) return context.stellarConductZeroStackCoefficient;
        return (Number(reaction.directCoefficientBase) || 1.4) + stacks * (Number(reaction.directCoefficientPerStack) || 0.05);
    }

    function reactionAttackAdjustment(context, reactionBonus = 0) {
        const reaction = context.reactionOption || REACTION_OPTIONS.none;
        const family = reaction.family || reaction.reactionType || "none";
        const emBonus = reactionEmBonusPercent(family, effectiveStats(context).elementalMastery);
        const detail = { ...reaction, elementalMasteryBonus: emBonus, reactionBonus };
        if (family === "amplifying" && reaction.enabled) {
            return {
                multiplier: reaction.coefficient * (1 + (emBonus + reactionBonus) / 100),
                additiveBaseDamage: 0,
                detail
            };
        }
        if (family === "additive" && reaction.enabled) {
            const levelMultiplier = reactionLevelValue(context, "characterLevelMultipliers");
            return {
                multiplier: 1,
                additiveBaseDamage: levelMultiplier * reaction.coefficient * (1 + (emBonus + reactionBonus) / 100),
                detail: { ...detail, levelMultiplier }
            };
        }
        return { multiplier: 1, additiveBaseDamage: 0, detail };
    }

    function calculateScalingParts(entry, context, appliedModifiers, talentLevel, problems) {
        const scalings = Array.isArray(entry.scalings) ? entry.scalings : [];
        if (!scalings.length) {
            problems.push("天賦倍率データが不足しています。");
            return [];
        }
        return scalings.map((scaling) => {
            const stateMultiplier = scaling.talentDamageMultiplier;
            const stateLevel = stateMultiplier ? getTalentLevel(context, { levelSource: stateMultiplier.levelSource }) : 0;
            const stateRate = stateMultiplier ? Number(stateMultiplier.valuesByLevel?.[String(stateLevel)]) / 100 : 1;
            const talentMultiplier = Number(scaling?.valuesByLevel?.[String(talentLevel)]) * stateRate;
            const effective = effectiveStats(context);
            const rawStatValue = scaling?.stat === "fixedDamage" ? 1 : Number(effective[scaling?.stat]);
            const statValue = rawStatValue;
            const valid = Number.isFinite(talentMultiplier) && Number.isFinite(statValue);
            if (!valid) {
                problems.push("天賦倍率または参照ステータスが不足しています。");
            }
            return {
                stat: scaling?.stat || "-",
                statValue: Number.isFinite(statValue) ? statValue : 0,
                talentMultiplier: Number.isFinite(talentMultiplier) ? talentMultiplier : 0,
                baseDamage: valid
                    ? scaling?.stat === "fixedDamage" ? talentMultiplier : statValue * talentMultiplier / 100
                    : 0
            };
        });
    }

    function buildDamageInfluence(stages) {
        let previous = 0;
        return stages.map((stage) => {
            const current = Number(stage.current) || 0;
            const value = current - previous;
            previous = current;
            return { key: stage.key, label: stage.label, value };
        }).filter((stage, index) => index === 0 || Math.abs(stage.value) > 1e-9);
    }

    function calculateDamage(entry, context, appliedModifiers) {
        const effectiveEntry = appliedModifiers.entry || entry;
        const talentLevel = Math.min(Math.max(Math.round(getTalentLevel(context, entry)), 1), 15);
        const problems = [...(appliedModifiers.totals.pendingReasons || [])];
        if (entry.calculationStatus === "externalConfirmationRequired" || entry.damageType === "unknown") {
            problems.push(entry.pendingReasonJa || "ダメージ分類は外部確認待ちのため、計算値を表示できません。");
        }
        const scalingParts = calculateScalingParts(entry, context, appliedModifiers, talentLevel, problems);
        const scalingBaseDamage = scalingParts.reduce((sum, part) => sum + part.baseDamage, 0);
        const directReaction = reactionForDamageEntry(entry, context);
        if (entry.directReactionId) {
            if (directReaction.enabled !== true) {
                problems.push(directReaction.unsupportedReasonJa || `${directReaction.label || entry.directReactionId}の専用計算式が未登録です。`);
            }
            const baseTalentDamageMultiplier = appliedModifiers.totals.baseTalentDamageMultiplier || 1;
            const scaledTalentBaseDamage = scalingBaseDamage * baseTalentDamageMultiplier;
            const coefficient = dedicatedDirectCoefficient(directReaction, context);
            const emBonus = reactionEmBonusPercent("dedicated", effectiveStats(context).elementalMastery);
            const baseDamageBonus = appliedModifiers.totals.reactionBaseDamageBonus || 0;
            const reactionBonus = appliedModifiers.totals.reactionBonus || 0;
            const baseDamage = problems.length ? 0
                : scaledTalentBaseDamage * coefficient
                    * (1 + baseDamageBonus / 100)
                    * (1 + (emBonus + reactionBonus) / 100)
                    + (appliedModifiers.totals.additiveBaseDamage || 0)
                    + (appliedModifiers.totals.reactionAdditiveBaseDamage || 0);
            const resistanceElement = resolveDamageResistanceElement(effectiveEntry, directReaction);
            const effectiveResistance = resolveEffectiveResistance(context.enemy, resistanceElement, appliedModifiers.totals.resistanceDebuff);
            const immune = enemyIsImmune(context.enemy, resistanceElement);
            const resMultiplier = immune ? 0 : resistanceMultiplier(effectiveResistance);
            const damageAfterResistance = baseDamage * resMultiplier;
            const nonCrit = damageAfterResistance * appliedModifiers.totals.finalDamageMultiplier;
            const critRate = context.stats.critRate + (appliedModifiers.totals.critRateBonus || 0) + (appliedModifiers.totals.reactionCritRate || 0);
            const critDamage = context.stats.critDamage + (appliedModifiers.totals.critDamageBonus || 0) + (appliedModifiers.totals.reactionCritDamage || 0);
            const crit = nonCrit * (1 + critDamage / 100);
            const expected = nonCrit * (1 + Math.min(Math.max(critRate, 0), 100) / 100 * critDamage / 100);
            const directCoefficientDamage = scaledTalentBaseDamage * coefficient;
            const directBaseBonusDamage = directCoefficientDamage * (1 + baseDamageBonus / 100);
            const directReactionDamage = directBaseBonusDamage * (1 + (emBonus + reactionBonus) / 100)
                + (appliedModifiers.totals.additiveBaseDamage || 0);
            const resolvedDirectReactionDamage = directReactionDamage + (appliedModifiers.totals.reactionAdditiveBaseDamage || 0);
            const directSpecialDamage = resolvedDirectReactionDamage * appliedModifiers.totals.finalDamageMultiplier;
            const damageInfluence = buildDamageInfluence([
                { key: "base", label: "基礎ダメージ", current: scalingBaseDamage },
                { key: "reaction", label: "反応補正", current: resolvedDirectReactionDamage },
                { key: "special", label: "特殊補正", current: directSpecialDamage },
                { key: "enemy", label: immune ? "敵の無効判定" : "敵への補正", current: nonCrit },
                { key: "critical", label: "会心期待値", current: expected }
            ]);
            const hitCount = Number(entry.hitCount) || 1;
            return {
                entry: { ...appliedModifiers.entry, dedicatedReactionId: entry.directReactionId },
                problems,
                nonCrit,
                crit,
                expected,
                total: { nonCrit: nonCrit * hitCount, crit: crit * hitCount, expected: expected * hitCount },
                breakdown: {
                    talentLevel,
                    hitCount,
                    scalingParts,
                    damageBonus: 0,
                    statBonus: appliedModifiers.totals.statBonus,
                    additiveBaseDamage: appliedModifiers.totals.additiveBaseDamage,
                    reactionBaseDamageBonus: baseDamageBonus,
                    baseTalentDamageMultiplier,
                    calculationSteps: problems.length ? [] : [
                        ...(baseTalentDamageMultiplier !== 1 ? [{ stage: "base", label: "天賦基礎ダメージ倍率", multiplier: baseTalentDamageMultiplier, value: scaledTalentBaseDamage }] : []),
                        { stage: "reaction", label: "専用反応の基礎係数", multiplier: coefficient, value: directCoefficientDamage },
                        ...(baseDamageBonus ? [{ stage: "reaction", label: "反応基礎ダメージ補正", multiplier: 1 + baseDamageBonus / 100, value: directBaseBonusDamage }] : []),
                        ...(appliedModifiers.totals.additiveBaseDamage ? [{ stage: "reaction", label: "基礎ダメージ加算", addition: appliedModifiers.totals.additiveBaseDamage }] : []),
                        ...(appliedModifiers.totals.reactionAdditiveBaseDamage ? [{ stage: "reaction", label: "反応基礎ダメージ加算", addition: appliedModifiers.totals.reactionAdditiveBaseDamage }] : []),
                        ...((emBonus || reactionBonus || appliedModifiers.totals.additiveBaseDamage || appliedModifiers.totals.reactionAdditiveBaseDamage) ? [{ stage: "reaction", label: "反応補正・基礎加算後", value: baseDamage }] : []),
                        { stage: "enemy", label: "敵の耐性", multiplier: resMultiplier, value: damageAfterResistance },
                        ...(appliedModifiers.totals.finalDamageMultiplier !== 1 ? [{ stage: "special", label: "独立倍率", multiplier: appliedModifiers.totals.finalDamageMultiplier, value: nonCrit }] : [])
                    ],
                    reactionBonus,
                    reactionAdditiveBaseDamage: appliedModifiers.totals.reactionAdditiveBaseDamage,
                    finalDamageMultiplier: appliedModifiers.totals.finalDamageMultiplier,
                    baseTalentDamageMultiplier,
                    effectOverrides: appliedModifiers.totals.effectOverrides,
                    damageInfluence,
                    critRate,
                    critDamage,
                    defenseMultiplier: 1,
                    defenseDebuff: 0,
                    defenseIgnore: 0,
                    resistance: effectiveResistance,
                    resistanceMultiplier: resMultiplier,
                    immunity: immune,
                    reaction: {
                        ...directReaction,
                        label: `${directReaction.label}（天賦直撃）`,
                        baseMultiplier: coefficient,
                        elementalMasteryBonus: emBonus,
                        reactionBonus,
                        baseDamageBonus,
                        stellarConductStacks: directReaction.reactionId === "stellarConduct" ? context.manualInputs?.stellarConductStacks || 0 : null
                    },
                    appliedModifiers: appliedModifiers.applied,
                    skippedModifiers: appliedModifiers.candidates,
                    inputStats: {
                        hp: effectiveStats(context).hp,
                        atk: effectiveStats(context).atk,
                        def: effectiveStats(context).def,
                        elementalMastery: effectiveStats(context).elementalMastery,
                        critRate: effectiveStats(context).critRate,
                        critDamage: effectiveStats(context).critDamage,
                        elementDamageBonus: context.stats.elementDamageBonus
                    }
                }
            };
        }
        const reaction = reactionAttackAdjustment(entry.canReact === false ? { ...context, reactionOption: REACTION_OPTIONS.none } : context, appliedModifiers.totals.reactionBonus);
        const baseTalentDamageMultiplier = appliedModifiers.totals.baseTalentDamageMultiplier || 1;
        const scaledTalentBaseDamage = scalingBaseDamage * baseTalentDamageMultiplier;
        const baseDamage = problems.length ? 0 : scaledTalentBaseDamage
            + (appliedModifiers.totals.additiveBaseDamage || 0)
            + reaction.additiveBaseDamage;
        const damageBonusMultiplier = 1 + appliedModifiers.totals.damageBonus / 100;
        const defenseReduction = resolveDefenseReduction({ defenseReduction: appliedModifiers.totals.defenseDebuff });
        const defenseIgnore = resolveDefenseIgnore({ defenseIgnore: appliedModifiers.totals.defenseIgnore });
        const defMultiplier = defenseMultiplier({
            ...context,
            enemy: {
                ...context.enemy,
                defenseReduction,
                defenseIgnore
            }
        });
        const resistanceElement = resolveDamageResistanceElement(effectiveEntry, reaction.detail);
        const effectiveResistance = resolveEffectiveResistance(context.enemy, resistanceElement, appliedModifiers.totals.resistanceDebuff);
        const immune = enemyIsImmune(context.enemy, resistanceElement);
        const resMultiplier = immune ? 0 : resistanceMultiplier(effectiveResistance);
        const damageAfterBuff = baseDamage * damageBonusMultiplier;
        const damageAfterDefense = damageAfterBuff * defMultiplier;
        const damageAfterResistance = damageAfterDefense * resMultiplier;
        const damageAfterReaction = damageAfterResistance * reaction.multiplier;
        const nonCrit = damageAfterReaction * appliedModifiers.totals.finalDamageMultiplier;
        const critRate = context.stats.critRate + (appliedModifiers.totals.critRateBonus || 0);
        const critDamage = context.stats.critDamage + (appliedModifiers.totals.critDamageBonus || 0);
        const crit = nonCrit * (1 + critDamage / 100);
        const expected = nonCrit * (1 + (critRate / 100) * (critDamage / 100));
        const buffedDamage = baseDamage * damageBonusMultiplier;
        const reactedDamage = buffedDamage * reaction.multiplier;
        const specialDamage = reactedDamage * appliedModifiers.totals.finalDamageMultiplier;
        const damageInfluence = buildDamageInfluence([
            { key: "base", label: "基礎ダメージ", current: scalingBaseDamage },
            ...(baseTalentDamageMultiplier !== 1
                ? [{ key: "talentMultiplier", label: "天賦基礎ダメージ倍率", current: scaledTalentBaseDamage }] : []),
            { key: "additive", label: "加算ダメージ", current: baseDamage },
            { key: "buff", label: "ダメージバフ", current: buffedDamage },
            { key: "reaction", label: "元素反応", current: reactedDamage },
            { key: "special", label: "特殊補正", current: specialDamage },
            { key: "enemy", label: immune ? "敵の無効判定" : "敵への補正", current: nonCrit },
            { key: "critical", label: "会心期待値", current: expected }
        ]);
        const hitCount = Number(entry.hitCount) || 1;
        return {
            entry: effectiveEntry,
            problems,
            nonCrit,
            crit,
            expected,
            total: {
                nonCrit: nonCrit * hitCount,
                crit: crit * hitCount,
                expected: expected * hitCount
            },
            breakdown: {
                talentLevel,
                hitCount,
                scalingParts,
                damageBonus: appliedModifiers.totals.damageBonus,
                statBonus: appliedModifiers.totals.statBonus,
                additiveBaseDamage: appliedModifiers.totals.additiveBaseDamage,
                reactionAdditiveBaseDamage: reaction.additiveBaseDamage,
                calculationSteps: problems.length ? [] : [
                    ...(baseTalentDamageMultiplier !== 1 ? [{ stage: "base", label: "天賦基礎ダメージ倍率", multiplier: baseTalentDamageMultiplier, value: scaledTalentBaseDamage }] : []),
                    ...(appliedModifiers.totals.additiveBaseDamage ? [{ stage: "base", label: "基礎ダメージ加算", addition: appliedModifiers.totals.additiveBaseDamage }] : []),
                    ...(reaction.additiveBaseDamage ? [{ stage: "base", label: "加算反応の基礎ダメージ", addition: reaction.additiveBaseDamage }] : []),
                    ...((appliedModifiers.totals.additiveBaseDamage || reaction.additiveBaseDamage) ? [{ stage: "base", label: "加算後の基礎ダメージ", value: baseDamage }] : []),
                    ...(damageBonusMultiplier !== 1 ? [{ stage: "buff", label: "ダメージバフ", multiplier: damageBonusMultiplier, value: damageAfterBuff }] : []),
                    { stage: "enemy", label: "敵の防御", multiplier: defMultiplier, value: damageAfterDefense },
                    { stage: "enemy", label: "敵の耐性", multiplier: resMultiplier, value: damageAfterResistance },
                    ...(reaction.multiplier !== 1 ? [{ stage: "reaction", label: "反応補正", multiplier: reaction.multiplier, value: damageAfterReaction }] : []),
                    ...(appliedModifiers.totals.finalDamageMultiplier !== 1 ? [{ stage: "special", label: "独立倍率", multiplier: appliedModifiers.totals.finalDamageMultiplier, value: nonCrit }] : [])
                ],
                reactionBonus: appliedModifiers.totals.reactionBonus,
                finalDamageMultiplier: appliedModifiers.totals.finalDamageMultiplier,
                baseTalentDamageMultiplier,
                effectOverrides: appliedModifiers.totals.effectOverrides,
                damageInfluence,
                critRate,
                critDamage,
                defenseMultiplier: defMultiplier,
                defenseDebuff: defenseReduction,
                defenseReduction,
                defenseIgnore,
                resistance: effectiveResistance,
                resistanceMultiplier: resMultiplier,
                immunity: immune,
                reaction: reaction.detail,
                appliedModifiers: appliedModifiers.applied,
                skippedModifiers: appliedModifiers.candidates,
                inputStats: {
                    hp: effectiveStats(context).hp,
                    atk: effectiveStats(context).atk,
                    def: effectiveStats(context).def,
                    elementalMastery: effectiveStats(context).elementalMastery,
                    critRate: effectiveStats(context).critRate,
                    critDamage: effectiveStats(context).critDamage,
                    elementDamageBonus: context.stats.elementDamageBonus
                }
            }
        };
    }

    function collectReactionTotals(context, collected) {
        const reaction = context.reactionOption || REACTION_OPTIONS.none;
        const reactionEntry = {
            directReactionId: reaction.reactionId,
            attackType: "reaction",
            damageType: "reaction",
            element: reaction.damageElement || "physical"
        };
        const totals = {
            reactionBonus: 0,
            baseDamageBonus: 0,
            additiveBaseDamage: 0,
            critRate: 0,
            pendingReasons: [],
            critDamage: 0,
            resistanceDebuff: 0,
            sharedParty: { reactionBonus: 0, baseDamageBonus: 0, additiveBaseDamage: 0, critRate: 0, critDamage: 0 },
            participantLocal: { reactionBonus: 0, baseDamageBonus: 0, additiveBaseDamage: 0, critRate: 0, critDamage: 0 },
            applied: []
        };
        const addScoped = (item, key, value, recordApplied = true) => {
            const modifier = item.modifier || {};
            const scope = modifier.targetOwner === "team" && modifier.participantScope !== "recipientLocal"
                ? "sharedParty"
                : "participantLocal";
            totals[scope][key] += Number(value) || 0;
            totals[key] += Number(value) || 0;
            if (recordApplied) totals.applied.push(item);
        };
        (collected.applied || []).forEach((item) => {
            const { modifier, value } = item;
            if (modifier.category === "reactionBonus" && reactionBonusTargetsEntry(modifier, reactionEntry, reaction)) {
                addScoped(item, "reactionBonus", value);
            } else if (item.analysis?.calculation === "scalingReactionBonus" && reactionBonusTargetsEntry(modifier, reactionEntry, reaction)) {
                addScoped(item, "reactionBonus", resolveScalingDamageBonus(modifier, item.valueContext || context));
            } else if (item.analysis?.calculation === "additiveBaseDamage" && modifier.reactionTargetsOnly
                && additiveBaseDamageApplies(modifier, reactionEntry, reaction)) {
                const additive = modifier.reference ? resolveReferencedValue(modifier, value, item.valueContext || context) : value;
                if (additive) addScoped({ ...item, value: additive }, "additiveBaseDamage", additive);
            } else if (item.analysis?.calculation === "scalingAdditiveBaseDamage" && reactionBonusApplies(modifier, reaction)) {
                const additive = resolveScalingAdditiveBaseDamage(modifier, item.valueContext || context);
                if (additive === null) totals.pendingReasons.push(modifier.pendingReasonJa || "反応基礎ダメージ加算の端数処理は外部確認待ちです。");
                else addScoped(item, "additiveBaseDamage", additive);
            } else if (modifier.category === "reactionBaseDamageBonus" && reactionBaseDamageBonusApplies(modifier, reaction)) {
                addScoped(item, "baseDamageBonus", value);
            } else if (modifier.reactionTargetsOnly && item.analysis?.calculation === "effectOverride"
                && window.GenshinModifierAnalyzer.effectOverrideKind(modifier) === "damageMultiplier"
                && modifierTargetsEntry(modifier, reactionEntry)) {
                const scope = modifier.targetOwner === "team" ? "sharedParty" : "participantLocal";
                totals[scope].finalDamageMultiplier = (totals[scope].finalDamageMultiplier || 1) * Number(value) / 100;
                totals.applied.push(item);
            } else if (reaction.reactionId === "stellarSwirl" && reaction.canCrit === true
                && modifier.artifactSetId === "15047"
                && modifier.id === "4pc_crit_rate_after_stellar_swirl"
                && modifier.category === "critBonus" && critBonusKind(modifier) === "critRate"
                && critBonusApplies(modifier, reactionEntry)) {
                // Scarlet Proof's wearer CRIT Rate also applies to its critical Stellar Swirl route.
                addScoped(item, "critRate", value);
            } else if (modifier.category === "critBonus" && modifier.includeStandaloneReactionCrit === true
                && (reaction.canCrit === true || (reaction.canCrit !== false && reaction.dedicatedKind === "indirectLunar"))
                && critBonusApplies(modifier, reactionEntry)) {
                addScoped(item, critBonusKind(modifier) === "critRate" ? "critRate" : "critDamage", value);
            } else if (modifier.category === "reactionCritBonus" && reactionCritApplies(modifier, reaction)) {
                addScoped(item, "critRate", Number(modifier.critRate) || 0, false);
                addScoped(item, "critDamage", Number(modifier.critDamage) || Number(value) || 0);
            } else if (modifier.category === "resistanceDebuff" && resistanceDebuffAppliesToEntry(modifier, reactionEntry)) {
                totals.resistanceDebuff += Math.abs(Number(value) || 0);
                totals.applied.push(item);
            }
        });
        return totals;
    }

    function evaluateReactionParticipant(calcData, context, member, overrides) {
        const recipient = window.GenshinPartyModifiers.createReactionRecipientContext(calcData, context, member, overrides);
        hydrateReactionContext(recipient, calcData);
        recipient.reactionOption = resolveIndirectReactionVariant(recipient.reactionOption, recipient);
        window.GenshinCalcConditions.reconcilePartyConditionState(recipient, calcData);
        const collected = collectActiveModifiers(calcData, recipient);
        // Include wearer-local effects in the same existing non-stackable/max rules.
        const stackingCandidates = collected.applied.map(item => {
            const partyCandidate = collected.partyCandidates.find(candidate => candidate.key === item.partyCandidateKey);
            if (partyCandidate) return { ...partyCandidate, appliedItem: item };
            const [kind,id] = item.source.split(':');
            return { modifier:item.modifier, description:item.modifier.sourceText || '', resolvedValue:item.value,
                sourceKind:kind.startsWith('artifact') ? 'artifact' : kind,
                sourceId:kind.startsWith('artifact') ? `${kind.slice(8)}:${id}` : id, appliedItem:item };
        });
        collected.applied = window.GenshinPartyModifiers.applyStackingRules(stackingCandidates).map(candidate => candidate.appliedItem);
        const statResolution = buildEffectiveStats(recipient, collected);
        recipient.effectiveStats = statResolution.effectiveStats;
        resolveCurrentStatReactionReferences(recipient, collected);
        // Ordinary CR/CD (including general stat conversions) use the existing attack
        // target resolver with a reaction entry. Reaction-only CR/CD remains in its own bucket.
        const reactionEntry = { attackType: 'reaction', damageType: 'reaction', group:'reaction',
            directReactionId: recipient.reactionOption.reactionId, element: recipient.reactionOption.damageElement };
        const ordinaryCrit = applyModifiersToDamageEntry(reactionEntry,recipient,{ ...collected,
            applied: collected.applied.filter(item => item.modifier.category === 'critBonus'
                || ['statBonus','scalingStatBonus'].includes(item.analysis?.calculation)) });
        const totals = collectReactionTotals(recipient,{ ...collected,
            applied: collected.applied.filter(item => item.modifier.category !== 'critBonus') });
        // Overrides retain Stage 1 semantics: status inputs precede combat buffs;
        // reaction inputs replace only the participant-local bucket, never the shared bucket.
        const local = { ...totals.participantLocal };
        ['reactionBonus','baseDamageBonus','additiveBaseDamage'].forEach(key => {
            if (Object.hasOwn(overrides,key)) local[key] = overrides[key];
        });
        const shared = totals.sharedParty;
        const values = {
            elementalMastery: recipient.effectiveStats.elementalMastery,
            critRate: Math.min(100,Math.max(0,Number(recipient.stats.critRate) + ordinaryCrit.totals.critRateBonus + totals.critRate)),
            critDamage: Math.max(0,Number(recipient.stats.critDamage) + ordinaryCrit.totals.critDamageBonus + totals.critDamage),
            reactionBonus: shared.reactionBonus + local.reactionBonus,
            baseDamageBonus: shared.baseDamageBonus + local.baseDamageBonus,
            additiveBaseDamage: shared.additiveBaseDamage + local.additiveBaseDamage,
            finalDamageMultiplier: (shared.finalDamageMultiplier || 1) * (local.finalDamageMultiplier || 1)
        };
        const sources = [...new Set([...statResolution.trace.map(item => item.modifierId), ...totals.applied.map(item => item.modifier.id), ...ordinaryCrit.applied.map(item => item.modifier.id)])];
        return { values, scopes: {sharedParty:shared, participantLocal:local, manualOverrides:{...overrides}},
            sources, statTrace:statResolution.trace, problems:totals.pendingReasons };
    }

    function resolveCurrentStatReactionReferences(context, collected) {
        collected.applied.forEach(item => {
            if (item.modifier.category !== 'reactionBaseDamageBonus'
                || !item.modifier.reference?.includeProviderConditionalStats || item.modifier.partySource) return;
            item.valueContext = { ...context, stats: context.effectiveStats };
            item.value = resolveModifierValue(item.modifier,item.valueContext,context.uiState,item.analysis);
        });
    }

    function combineRankedContributions(values, weights) {
        return [...values].sort((a, b) => b - a).reduce((sum, value, index) => sum + value * (weights[index] ?? 0), 0);
    }

    function resolveIndirectReactionVariant(reaction, context) {
        if (reaction?.reactionId !== "stellarSwirl") return reaction;
        const key = context.manualInputs?.stellarSwirlVariant || reaction.variantControl?.default || "initialAnemo";
        const option = reaction.variantControl?.options?.find((item) => item.value === key);
        const coefficient = Number(reaction.variantCoefficients?.[key]);
        const damageElement = reaction.variantElements?.[key];
        if (!Number.isFinite(coefficient) || !damageElement) {
            return { ...reaction, enabled: false, unsupportedReasonJa: "星拡散の計算対象が未選択です。" };
        }
        return {
            ...reaction,
            coefficient,
            damageElement,
            variantKey: key,
            variantLabelJa: option?.label || key
        };
    }

    function buildIndirectLunarResult(context, collected, reaction, calcData) {
        reaction = resolveIndirectReactionVariant(reaction, context);
        if (!reaction.enabled || !Number.isFinite(Number(reaction.coefficient))) return null;
        const totals = collectReactionTotals({ ...context, reactionOption: reaction }, collected);
        const participants = resolveReactionContributors(context, calcData);
        totals.pendingReasons.push(...participants.problems);
        const weights = reaction.contributionWeights || [1, 0.5, 1 / 12, 1 / 12];
        if (totals.pendingReasons.length) return {
            entry: { id: `reaction_${reaction.reactionId}`, label: reaction.label || "星反応", attackType: "reaction", damageType: "reaction", directReactionId: reaction.reactionId, calculationStatus: "externalConfirmationRequired" },
            problems: totals.pendingReasons, nonCrit: 0, crit: 0, expected: 0,
            total: { nonCrit: 0, crit: 0, expected: 0 },
            breakdown: { scalingParts: [], damageInfluence: [], statBonus: {}, appliedModifiers: totals.applied, skippedModifiers: [] }
        };
        const resistanceElement = resolveDamageResistanceElement({
            attackType: "reaction",
            damageType: "reaction",
            element: reaction.damageElement
        }, reaction);
        const effectiveResistance = resolveEffectiveResistance(context.enemy, resistanceElement, totals.resistanceDebuff);
        const immune = enemyIsImmune(context.enemy, resistanceElement);
        const resMultiplier = immune ? 0 : resistanceMultiplier(effectiveResistance);
        const current = {
            slot: 1,
            source: "currentCharacter",
            level: preferredCharacterLevel(context),
            elementalMastery: effectiveStats(context).elementalMastery,
            critRate: Math.min(Math.max(effectiveStats(context).critRate + totals.critRate, 0), 100),
            critDamage: Math.max(effectiveStats(context).critDamage + totals.critDamage, 0),
            reactionBonus: totals.reactionBonus,
            baseDamageBonus: totals.baseDamageBonus,
            additiveBaseDamage: totals.additiveBaseDamage
        };
        const contributors = [current, ...participants.contributors].map((contributor) => {
            const levelMultiplier = reactionLevelValue(context, "characterLevelMultipliers", contributor.level);
            const emBonus = reactionEmBonusPercent("dedicated", contributor.elementalMastery);
            const isCurrent = contributor.slot === 1;
            const evaluated = contributor.combatStatsEvaluated === true;
            const baseDamageBonus = evaluated ? contributor.baseDamageBonus : isCurrent
                ? totals.sharedParty.baseDamageBonus + totals.participantLocal.baseDamageBonus
                : totals.sharedParty.baseDamageBonus + (Number(contributor.baseDamageBonus) || 0);
            const reactionBonus = evaluated ? contributor.reactionBonus : isCurrent
                ? totals.sharedParty.reactionBonus + totals.participantLocal.reactionBonus
                : totals.sharedParty.reactionBonus + (Number(contributor.reactionBonus) || 0);
            const additiveBaseDamage = evaluated ? contributor.additiveBaseDamage : isCurrent
                ? totals.sharedParty.additiveBaseDamage + totals.participantLocal.additiveBaseDamage
                : totals.sharedParty.additiveBaseDamage + (Number(contributor.additiveBaseDamage) || 0);
            const critRate = Math.min(Math.max((Number(contributor.critRate) || 0)
                + (isCurrent || evaluated ? 0 : totals.sharedParty.critRate), 0), 100);
            const critDamage = Math.max((Number(contributor.critDamage) || 0)
                + (isCurrent || evaluated ? 0 : totals.sharedParty.critDamage), 0);
            const finalDamageMultiplier = evaluated ? contributor.finalDamageMultiplier : (totals.sharedParty.finalDamageMultiplier || 1)
                * (isCurrent ? totals.participantLocal.finalDamageMultiplier || 1 : 1);
            const preResistance = (reaction.coefficient * levelMultiplier
                * (1 + baseDamageBonus / 100)
                * (1 + (emBonus + reactionBonus) / 100)
                + additiveBaseDamage) * finalDamageMultiplier;
            const nonCrit = preResistance * resMultiplier;
            return {
                ...contributor,
                critRate,
                critDamage,
                levelMultiplier,
                elementalMasteryBonus: emBonus,
                baseDamageBonus,
                reactionBonus,
                additiveBaseDamage,
                ...(finalDamageMultiplier !== 1 ? { finalDamageMultiplier } : {}),
                preResistance,
                nonCrit,
                crit: nonCrit * (1 + critDamage / 100)
            };
        });
        const nonCrit = combineRankedContributions(contributors.map((item) => item.nonCrit), weights);
        const crit = combineRankedContributions(contributors.map((item) => item.crit), weights);
        let expected = 0;
        const stateCount = 2 ** contributors.length;
        for (let mask = 0; mask < stateCount; mask += 1) {
            let probability = 1;
            const values = contributors.map((item, index) => {
                const didCrit = Boolean(mask & (1 << index));
                const critChance = Math.min(Math.max(item.critRate, 0), 100) / 100;
                probability *= didCrit ? critChance : 1 - critChance;
                return didCrit ? item.crit : item.nonCrit;
            });
            expected += probability * combineRankedContributions(values, weights);
        }
        const preResistance = combineRankedContributions(contributors.map((item) => item.preResistance), weights);
        const damageInfluence = buildDamageInfluence([
            { key: "reaction", label: "反応基礎値・補正", current: preResistance },
            { key: "enemy", label: immune ? "敵の無効判定" : "敵への補正", current: nonCrit },
            { key: "critical", label: "会心期待値", current: expected }
        ]);
        const isLunarCrystallize = reaction.reactionId === "lunarCrystallize";
        const sameTargetHitCount = isLunarCrystallize ? Number(reaction.sameTargetAggregateHitCount) || 3 : 1;
        const supplementalTotal = isLunarCrystallize ? {
            kind: "sameTargetAggregate",
            label: reaction.sameTargetAggregateLabelJa || `同一対象への月籠諧奏${sameTargetHitCount}ヒット合計`,
            hitCount: sameTargetHitCount,
            nonCrit: nonCrit * sameTargetHitCount,
            crit: crit * sameTargetHitCount,
            expected: expected * sameTargetHitCount,
            note: reaction.sameTargetAggregateNoteJa || "3個の月籠が同じ対象へ各1回命中した場合だけの参考合計です。ターゲット分散時は対象ごとに扱います。"
        } : null;
        return {
            entry: {
                id: `reaction_${reaction.reactionId}`,
                label: isLunarCrystallize
                    ? `月籠諧奏ダメージ（月籠1個・1ヒット／参加者${contributors.length}人）`
                    : `${reaction.label}${reaction.variantLabelJa ? `・${reaction.variantLabelJa}` : ""}ダメージ（参加者${contributors.length}人）`,
                attackType: "reaction",
                damageType: "reaction",
                element: reaction.damageElement,
                hitCount: 1,
                group: "reaction",
                resultKind: "damage"
            },
            problems: [],
            nonCrit,
            crit,
            expected,
            total: { nonCrit, crit, expected },
            supplementalTotal,
            breakdown: {
                talentLevel: null,
                hitCount: 1,
                scalingParts: [],
                damageBonus: 0,
                statBonus: {},
                additiveBaseDamage: 0,
                reactionAdditiveBaseDamage: 0,
                reactionBaseDamageBonus: totals.baseDamageBonus,
                reactionBonus: totals.reactionBonus,
                reactionAdditiveBaseDamage: totals.additiveBaseDamage,
                finalDamageMultiplier: 1,
                effectOverrides: [],
                damageInfluence,
                critRate: current.critRate,
                critDamage: current.critDamage,
                defenseMultiplier: 1,
                defenseDebuff: 0,
                defenseIgnore: 0,
                resistance: effectiveResistance,
                resistanceMultiplier: resMultiplier,
                immunity: immune,
                reaction: {
                    ...reaction,
                    baseMultiplier: reaction.coefficient,
                    label: `${reaction.label}（元素付着）`,
                    contributors,
                    contributionWeights: weights,
                    modifierScopes: {
                        sharedParty: { ...totals.sharedParty },
                        participantLocal: { ...totals.participantLocal }
                    },
                    harmony: supplementalTotal
                },
                appliedModifiers: totals.applied,
                skippedModifiers: [],
                inputStats: {
                    hp: effectiveStats(context).hp,
                    atk: effectiveStats(context).atk,
                    def: effectiveStats(context).def,
                    elementalMastery: effectiveStats(context).elementalMastery,
                    critRate: effectiveStats(context).critRate,
                    critDamage: effectiveStats(context).critDamage,
                    elementDamageBonus: context.stats.elementDamageBonus
                }
            }
        };
    }

    function buildStandaloneReactionResult(context, collected, calcData) {
        const reaction = context.reactionOption || REACTION_OPTIONS.none;
        const family = reaction.family || reaction.reactionType || "none";
        if (!reaction.enabled) return null;
        if (family === "dedicated") {
            return reaction.dedicatedKind === "indirectLunar" && reaction.standaloneDamage
                ? buildIndirectLunarResult(context, collected, reaction, calcData)
                : null;
        }
        if (!["transformative", "shield"].includes(family)) return null;
        const totals = collectReactionTotals(context, collected);
        const emBonus = reactionEmBonusPercent(family, effectiveStats(context).elementalMastery);
        const isShield = family === "shield";
        const levelMultiplier = reactionLevelValue(
            context,
            isShield ? "crystallizeShieldBase" : "characterLevelMultipliers"
        );
        const baseValue = isShield ? levelMultiplier : levelMultiplier * reaction.coefficient;
        const resistanceElement = resolveDamageResistanceElement({
            attackType: "reaction",
            damageType: "reaction",
            element: reaction.damageElement
        }, reaction);
        const effectiveResistance = resolveEffectiveResistance(context.enemy, resistanceElement, totals.resistanceDebuff);
        const immune = !isShield && enemyIsImmune(context.enemy, resistanceElement);
        const resMultiplier = isShield ? 1 : immune ? 0 : resistanceMultiplier(effectiveResistance);
        const adjustedBaseValue = baseValue + (isShield ? 0 : totals.additiveBaseDamage);
        const nonCrit = adjustedBaseValue * (1 + (emBonus + (isShield ? 0 : totals.reactionBonus)) / 100) * resMultiplier;
        const canCrit = !isShield && totals.critRate > 0 && totals.critDamage > 0;
        const crit = canCrit ? nonCrit * (1 + totals.critDamage / 100) : nonCrit;
        const expected = canCrit
            ? nonCrit * (1 + totals.critRate / 100 * totals.critDamage / 100)
            : nonCrit;
        const reactionAdjusted = adjustedBaseValue * (1 + (emBonus + (isShield ? 0 : totals.reactionBonus)) / 100);
        const damageInfluence = buildDamageInfluence([
            { key: "base", label: isShield ? "シールド基礎値" : "反応基礎値", current: baseValue },
            { key: "reaction", label: isShield ? "元素熟知補正" : "反応補正", current: reactionAdjusted },
            { key: "enemy", label: immune ? "敵の無効判定" : "敵への補正", current: nonCrit },
            { key: "critical", label: "会心期待値", current: expected }
        ]);
        return {
            entry: {
                id: `reaction_${reaction.reactionId}`,
                label: isShield ? `${reaction.label}シールド` : `${reaction.label}ダメージ`,
                attackType: "reaction",
                damageType: "reaction",
                element: reaction.damageElement || "-",
                hitCount: 1,
                group: "reaction",
                resultKind: isShield ? "shield" : "damage"
            },
            problems: [],
            nonCrit,
            crit,
            expected,
            total: { nonCrit, crit, expected },
            breakdown: {
                talentLevel: null,
                hitCount: 1,
                scalingParts: [{
                    stat: isShield ? "crystallizeShieldBase" : "reactionLevelMultiplier",
                    statValue: levelMultiplier,
                    talentMultiplier: isShield ? 100 : reaction.coefficient * 100,
                    baseDamage: baseValue
                }],
                damageBonus: 0,
                statBonus: {},
                additiveBaseDamage: 0,
                reactionAdditiveBaseDamage: 0,
                reactionBonus: totals.reactionBonus,
                reactionAdditiveBaseDamage: totals.additiveBaseDamage,
                finalDamageMultiplier: 1,
                effectOverrides: [],
                damageInfluence,
                critRate: totals.critRate,
                critDamage: totals.critDamage,
                defenseMultiplier: 1,
                defenseDebuff: 0,
                defenseIgnore: 0,
                resistance: isShield ? null : effectiveResistance,
                resistanceMultiplier: resMultiplier,
                immunity: immune,
                reaction: {
                    ...reaction,
                    levelMultiplier,
                    elementalMasteryBonus: emBonus,
                    reactionBonus: totals.reactionBonus,
                    critRate: totals.critRate,
                    critDamage: totals.critDamage
                },
                appliedModifiers: totals.applied,
                skippedModifiers: [],
                inputStats: {
                    hp: effectiveStats(context).hp,
                    atk: effectiveStats(context).atk,
                    def: effectiveStats(context).def,
                    elementalMastery: effectiveStats(context).elementalMastery,
                    critRate: effectiveStats(context).critRate,
                    critDamage: effectiveStats(context).critDamage,
                    elementDamageBonus: context.stats.elementDamageBonus
                }
            }
        };
    }

    function valueAsLevelMap(value) {
        const map = {};
        for (let level = 1; level <= 15; level += 1) {
            map[String(level)] = Number(value) || 0;
        }
        return map;
    }

    function extraDamageLabel(modifier, source) {
        if (modifier.label) return modifier.label;
        if (modifier.sourceText) {
            return String(modifier.sourceText).replace(/\s+/g, " ").slice(0, 36);
        }
        if (source?.startsWith("weapon:")) return "武器追加ダメージ";
        if (source?.startsWith("constellation:")) return "命ノ星座追加ダメージ";
        if (source?.startsWith("talent:")) return "天賦追加ダメージ";
        return "追加ダメージ";
    }

    function normalizeExtraDamageScalings(scalings, modifier, context, analysis) {
        const resourceStack = consumedResourceStack(modifier, context, analysis) ?? 0;
        return (scalings || []).map((scaling) => ({
            ...scaling,
            valuesByLevel: scaling.valuesByLevel || valueAsLevelMap(
                scaling.valuePerStack !== undefined
                    ? numericModifierValue(scaling.valuePerStack) * resourceStack
                    : scaling.value
            )
        }));
    }

    function scaleEntryScalings(entry, rate) {
        return (entry.scalings || []).map((scaling) => ({
            ...scaling,
            valuesByLevel: Object.fromEntries(Object.entries(scaling.valuesByLevel || {}).map(([level, value]) => {
                return [level, (Number(value) || 0) * rate];
            }))
        }));
    }

    function buildExtraDamageEntries(collected, talentEntries, context) {
        return collected.applied
            .filter((item) => item.analysis?.calculable && item.analysis.calculation === "extraDamage")
            .flatMap((item) => {
                const { modifier, source, value } = item;
                const label = extraDamageLabel(modifier, source);
                const baseAttackType = window.GenshinModifierAnalyzer.extraDamageBaseAttackType(modifier);
                if (modifier.reference?.type === "healingRecorded") {
                    const fixedDamage = resolveReferencedValue(modifier, value, context);
                    return [{
                        id: modifier.id || `extra_${source}`,
                        effectId: modifier.id || "",
                        label,
                        attackType: "extraDamage",
                        damageType: "extraDamage",
                        element: modifier.element || "physical",
                        hitCount: Number(modifier.hitCount) || 1,
                        scalings: [{ stat: "fixedDamage", valuesByLevel: valueAsLevelMap(fixedDamage) }],
                        group: "extraDamage",
                        sourceModifier: item
                    }];
                }
                if (!modifier.reference?.stat && !(modifier.scalings || []).length && baseAttackType) {
                    const rate = (Number(value) || 0) / 100;
                    return talentEntries
                        .filter((entry) => entry.attackType === baseAttackType
                            && (!Array.isArray(modifier.referenceEntryIds)
                                || modifier.referenceEntryIds.includes(entry.id)))
                        .map((entry, index) => ({
                            ...entry,
                            id: `${modifier.id || `extra_${source}`}_${entry.id || index}`,
                            effectId: modifier.id || "",
                            label: `${label}: ${entry.label}`,
                            element: modifier.element || entry.element,
                            hitCount: (Number(entry.hitCount) || 1) * (Number(modifier.extraCount) || 1),
                            scalings: scaleEntryScalings(entry, rate),
                            group: "extraDamage",
                            sourceModifier: item
                        }));
                }
                const scalings = Array.isArray(modifier.scalings) && modifier.scalings.length
                    ? normalizeExtraDamageScalings(modifier.scalings, modifier, context, item.analysis)
                    : [{
                        stat: modifier.reference?.stat || "atk",
                        valuesByLevel: valueAsLevelMap(value)
                    }];
                const extraEntry = {
                    id: modifier.id || `extra_${source}`,
                    effectId: modifier.id || "",
                    label,
                    attackType: modifier.attackType || modifier.damageType || "extraDamage",
                    damageType: modifier.damageType || "extraDamage",
                    element: modifier.element || "physical",
                    directReactionId: modifier.directReactionId || "",
                    canReact: modifier.canReact,
                    ...(modifier.calculationStatus ? { calculationStatus: modifier.calculationStatus } : {}),
                    ...(modifier.pendingReasonJa ? { pendingReasonJa: modifier.pendingReasonJa } : {}),
                    hitCount: Number(modifier.extraCount) || Number(modifier.hitCount) || 1,
                    scalings,
                    group: "extraDamage",
                    sourceModifier: item
                };
                return modifier.independentHits
                    ? Array.from({ length: extraEntry.hitCount }, (_, hit) => ({
                        ...extraEntry,
                        id: `${extraEntry.id}_hit${hit + 1}`,
                        label: `${extraEntry.label}（${hit + 1}ヒット目）`,
                        hitCount: 1
                    }))
                    : [extraEntry];
            });
    }

    function filterRelevantWarnings(warnings, context) {
        const setIds = new Set(context.artifactSetIds || []);
        if (!context.characterId) {
            return (warnings || []).filter((warning) => {
                const message = warning.message || "";
                return warning.level === "error" || message.includes("読み込みに失敗");
            });
        }
        return (warnings || []).filter((warning) => {
            const message = warning.message || "";
            if (warning.characterId) return String(warning.characterId) === String(context.characterId);
            if (warning.weaponId) return String(warning.weaponId) === String(context.weaponId)
                || (context.party?.members || []).some((member) => member.enabled !== false && String(member.equipment?.weaponId) === String(warning.weaponId));
            if (warning.level === "error" || message.includes("読み込みに失敗")) return true;
            if (message.includes(`talentModifiers.${context.characterId}`)) return true;
            if (message.includes(`constellationModifiers.${context.characterId}`)) return true;
            if (context.weaponId && message.includes(`weaponModifiers.${context.weaponId}`)) return true;
            if ([...setIds].some((setId) => message.includes(`artifactSetModifiers.${setId}`))) return true;
            if (message.startsWith(`${context.characterId}.`)) return true;
            return false;
        });
    }

    function cloneCalculationValue(value) {
        return JSON.parse(JSON.stringify(value));
    }

    function attackKeyPart(value, fallback = "none") {
        const text = String(value ?? "").trim();
        return encodeURIComponent(text || fallback);
    }

    function buildStableAttackKey(result, calculationRequest) {
        const entry = result?.entry || {};
        const sourceModifier = entry.sourceModifier || {};
        const sourceId = sourceModifier.modifier?.id
            || sourceModifier.source
            || entry.sourceId
            || entry.levelSource
            || entry.group
            || entry.attackType
            || "entry";
        const isStandaloneReaction = entry.group === "reaction" || entry.attackType === "reaction";
        const reactionId = isStandaloneReaction
            ? entry.reactionId || entry.directReactionId || calculationRequest.reactionOptionKey || "none"
            : "direct";
        return [
            "attack-v1",
            attackKeyPart(calculationRequest.characterId, "no-character"),
            attackKeyPart(sourceId),
            attackKeyPart(entry.id, "no-entry"),
            attackKeyPart(entry.attackModeId || entry.variantId || entry.chargedAttackStage || "base"),
            attackKeyPart(reactionId)
        ].join(":");
    }

    function assignStableAttackKeys(results, calculationRequest) {
        const seen = new Map();
        (results || []).forEach((result) => {
            const baseKey = buildStableAttackKey(result, calculationRequest);
            const duplicateIndex = (seen.get(baseKey) || 0) + 1;
            seen.set(baseKey, duplicateIndex);
            result.attackKey = duplicateIndex === 1 ? baseKey : `${baseKey}:duplicate-${duplicateIndex}`;
        });
        return results;
    }

    function createCalculationSnapshot(calculationRequest, payload, options = {}) {
        const createdAt = options.createdAt || new Date().toISOString();
        return {
            schemaVersion: 1,
            createdAt,
            dataVersion: options.dataVersion || "local-json",
            request: cloneCalculationValue(calculationRequest),
            results: (payload.results || []).map((result) => ({
                attackKey: result.attackKey,
                entry: {
                    id: result.entry?.id || "",
                    label: result.entry?.label || "",
                    group: result.entry?.group || "",
                    attackType: result.entry?.attackType || "",
                    damageType: result.entry?.damageType || "",
                    hitCount: Number(result.entry?.hitCount) || 1
                },
                nonCrit: Number(result.nonCrit) || 0,
                crit: Number(result.crit) || 0,
                expected: Number(result.expected) || 0,
                total: {
                    nonCrit: Number(result.total?.nonCrit) || 0,
                    crit: Number(result.total?.crit) || 0,
                    expected: Number(result.total?.expected) || 0
                }
            }))
        };
    }

    function calculateDamageRequest(calculationRequest, calcData) {
        const context = cloneCalculationValue(calculationRequest);
        hydrateReactionContext(context, calcData);
        context.characterElement ||= calcData.characters?.[context.characterId]?.element || "";
        if (context.party?.members) {
            context.party.members = context.party.members.map((member) => ({
                ...member, element: calcData.characters?.[member.characterId]?.element || member.element
            }));
        }
        window.GenshinCalcConditions.reconcileConditionState(context, calcData);
        window.GenshinCalcConditions.reconcileResourceState(context, calcData);
        window.GenshinCalcConditions.reconcileComplexConditionState(context, calcData);
        const resolvedRequest = cloneCalculationValue(context);
        const talentResult = collectTalentDamageEntries(calcData, context);
        const collected = collectActiveModifiers(calcData, context);
        const statResolution = buildEffectiveStats(context, collected);
        context.baseStats = statResolution.baseStats;
        context.effectiveStats = statResolution.effectiveStats;
        context.statTrace = statResolution.trace;
        // Explicit current-stat reaction references are resolved after stat buffs, once.
        // Party providers have already supplied their own stat context; never replace it
        // with the recipient's effective stats.
        resolveCurrentStatReactionReferences(context, collected);
        const extraEntries = buildExtraDamageEntries(collected, talentResult.entries, context)
            .map((entry) => entry.element === "ownElement"
                ? { ...entry, element: normalizeDamageElement(entry, calcData.characters?.[context.characterId] || {}) }
                : entry);
        const results = [...talentResult.entries, ...extraEntries].map((entry) => {
            const entryModifiers = applyModifiersToDamageEntry(entry, context, collected);
            return calculateDamage(entry, context, entryModifiers);
        });
        const reactionResult = buildStandaloneReactionResult(context, collected, calcData);
        if (reactionResult) results.push(reactionResult);
        assignStableAttackKeys(results, resolvedRequest);
        const behaviorResolution = window.GenshinCalcData?.resolveBehaviorModifiers
            ? window.GenshinCalcData.resolveBehaviorModifiers(calcData, context)
            : { appliedCount: 0, applied: [], byTarget: {} };
        const inputNotices = [...new Map(collected.candidates
            .filter((item) => item.analysis?.supportStatus === "missingInput")
            .filter((item) => item.analysis?.resourceClassification !== "calculationInput")
            .map((item) => [
                `${item.analysis?.reasonCode || "INPUT_REQUIRED"}:${item.modifier?.id || item.source}`,
                {
                    id: item.modifier?.id || "",
                    source: item.source,
                    message: item.reason,
                    reasonCode: item.analysis?.reasonCode || "INPUT_REQUIRED"
                }
            ])).values()];
        const isDiagnosticOnlyCandidate = (item) => {
            return item.analysis?.inputStatus === "includedInInput"
                || item.analysis?.resourceClassification === "calculationInput"
                || item.analysis?.reasonCode === "ATTACK_MODE_ELEMENT_CONFLICT"
                || item.analysis?.supportStatus === "missingInput"
                || item.reason === "条件OFF";
        };
        results.forEach((result) => {
            result.breakdown.skippedModifiers = result.breakdown.skippedModifiers.filter((item) => !isDiagnosticOnlyCandidate(item));
        });
        const confirmedRefinements = calcData.weapons?.[context.weaponId]?.confirmedRefinements;
        const unverifiedRefinement = Array.isArray(confirmedRefinements)
            && !confirmedRefinements.map(Number).includes(Number(context.refinement));
        return {
            calculationRequest: resolvedRequest,
            context,
            reactionState: {
                ...context.reactionOption,
                calculated: Boolean(reactionResult) || ["amplifying", "additive"].includes(context.reactionOption.family),
                unsupportedReason: context.reactionOption.unsupportedReasonJa || ""
            },
            warnings: [
                ...filterRelevantWarnings(calcData.warnings, context),
                ...talentResult.warnings.map((message) => ({ level: "warn", message })),
                ...(unverifiedRefinement ? [{ level: "warn", message: `${calcData.weapons?.[context.weaponId]?.nameJa || context.weaponId}のR${context.refinement}は未確認のため、武器効果を計算していません。` }] : [])
            ],
            results,
            candidateModifiers: collected.candidates,
            partyModifiers: collected.partyCandidates || [],
            statTrace: context.statTrace,
            behaviorResolution,
            inputNotices,
            resourceStateInputs: collected.candidates
                .filter((item) => item.analysis?.resourceClassification === "calculationInput")
                .map((item) => ({
                    key: item.analysis.conditionStateKey,
                    id: item.modifier.resource?.id || item.modifier.id || "",
                    name: item.modifier.resource?.nameJa || item.modifier.resource?.id || "リソース",
                    min: item.modifier.stack?.min ?? 0,
                    max: item.modifier.stack?.max ?? item.modifier.resource?.max ?? null,
                    current: context.manualInputs.resourceStates?.[item.analysis.resourceStateKey] ?? null,
                    source: item.source
                })),
            displayData: {
                characters: calcData.characters || {},
                weapons: calcData.weapons || {},
                artifactSets: calcData.artifactSets || {},
                enemies: calcData.enemies || {}
            }
        };
    }

    async function runGenshinJsonCalc() {
        const calcData = await window.GenshinCalcData.loadGenshinCalcData();
        const calculationRequest = buildCalculationRequestFromForm();
        const payload = calculateDamageRequest(calculationRequest, calcData);
        payload.snapshot = createCalculationSnapshot(payload.calculationRequest, payload);
        return payload;
    }

    window.GenshinCalcEngine = {
        REACTION_OPTIONS,
        resolveReactionContributors, setReactionContributorDraft,
        buildCalculationRequestFromForm,
        buildCharacterCalcContext,
        calculateDamageRequest,
        buildStableAttackKey,
        createCalculationSnapshot,
        buildEffectiveStats,
        modifierRecipientMatches,
        collectTalentDamageEntries,
        collectActiveModifiers,
        applyModifiersToDamageEntry,
        calculateDamage,
        hydrateReactionContext,
        buildStandaloneReactionResult,
        reactionBonusApplies,
        reactionCritApplies,
        reactionEmBonusPercent,
        normalizeResistanceElement,
        normalizeEnemyResistance,
        resolveBaseResistance,
        resolveManualResistanceDebuff,
        resolveEffectiveResistance,
        enemyIsImmune,
        resolveDamageResistanceElement,
        defenseModifierAppliesToEntry,
        resolveDefenseReduction,
        resolveDefenseIgnore,
        defenseMultiplier,
        resistanceMultiplier,
        runGenshinJsonCalc,
        resolveModifierValue,
        resolveScalingAdditiveBaseDamage,
        // Display adapters reuse the same value resolvers without attack applicability.
        resolveReferencedValue,
        resolveScalingDamageBonus,
        resolveStatBonusValue,
        resolveConversionBonusValue,
        normalizeElementOverrideModifier,
        normalizeTalentStateModifier,
        normalizeArtifactModifier,
        artifactReactionOptions,
        artifactReactionSelection,
        normalizeWeaponModifier,
        weaponEffectGroup,
        buildAttackModeDefinitions,
        talentStateConditionKey,
        talentModifierRepresentedByScalings
    };
})();
