(function () {
    "use strict";

    const CALC_PATHS = {
        dataManifest: "/games/genshin/data/data-v2-manifest.json",
        versionBaseline: "/games/genshin/data/v2/version-baseline.json",
        upstreamVersionHead: "/games/genshin/data/v2/upstream-version-head.json",
        canonicalRuntime: "/games/genshin/data/v2/runtime/canonical-runtime.json",
        talentScalings: "/games/genshin/data/calc/talent-scalings.json",
        talentModifiers: "/games/genshin/data/calc/talent-modifiers.json",
        talentEffectRegistry: "/games/genshin/data/calc/talent-effect-registry.json",
        weaponModifiers: "/games/genshin/data/calc/weapon-modifiers.json",
        weaponEffectRegistry: "/games/genshin/data/calc/weapon-effect-registry.json",
        artifactSetModifiers: "/games/genshin/data/calc/artifact-set-modifiers.json",
        constellationModifiers: "/games/genshin/data/calc/constellation-modifiers.json",
        constellationEffectRegistry: "/games/genshin/data/calc/constellation-effect-registry.json",
        attackModeRules: "/games/genshin/data/calc/attack-mode-rules.json",
        reactionDefinitions: "/games/genshin/data/calc/reaction-definitions.json"
    };

    const PROVISIONAL_70_PATHS = {
        provisional70TravelerCryo: "/games/genshin/data/v2/candidates/7.0-provisional-traveler-cryo.json",
        provisional70Characters: "/games/genshin/data/v2/candidates/7.0-provisional-characters.json",
        provisional70Weapons: "/games/genshin/data/v2/candidates/7.0-provisional-weapons.json",
        provisional70StellarSwirl: "/games/genshin/data/v2/candidates/7.0-provisional-stellar-swirl.json"
    };

    const PROVISIONAL_71_PATHS = {
        provisional71Vesna: "/games/genshin/data/v2/version-transitions/7.0-to-7.1/vesna-currentcalc.json",
        provisional71Vodyanitsa: "/games/genshin/data/v2/version-transitions/7.0-to-7.1/vodyanitsa-currentcalc.json",
        provisional71WeaponsBatch1: "/games/genshin/data/v2/version-transitions/7.0-to-7.1/weapons-currentcalc-batch1.json",
        provisional71Weapon14524: "/games/genshin/data/v2/version-transitions/7.0-to-7.1/weapon14524-currentcalc.json",
        provisional71WeaponsBatch2: "/games/genshin/data/v2/version-transitions/7.0-to-7.1/weapons-currentcalc-batch2.json"
    };

    const PROVISIONAL_72_PATHS = {
        provisional72Mitya: "/games/genshin/data/v2/version-transitions/7.1-to-7.2/mitya-currentcalc.json",
        provisional72Valeriy: "/games/genshin/data/v2/version-transitions/7.1-to-7.2/valeriy-currentcalc.json",
        provisional72Weapon14525: "/games/genshin/data/v2/version-transitions/7.1-to-7.2/weapon14525-currentcalc.json"
    };

    const PROVISIONAL_73_PATHS = {
        provisional73Anastasya: "/games/genshin/data/v2/version-transitions/7.2-to-7.3/anastasya-currentcalc.json",
        provisional73Danica: "/games/genshin/data/v2/version-transitions/7.2-to-7.3/danica-currentcalc.json",
        provisional73Weapons: "/games/genshin/data/v2/version-transitions/7.2-to-7.3/weapons-currentcalc.json",
        provisional73Artifacts: "/games/genshin/data/v2/version-transitions/7.2-to-7.3/artifacts-currentcalc.json"
    };

    const DISPLAY_DATA_PATHS = {
        originalEffectTexts: "/games/genshin/data/original/effect-texts-ja.json",
        characterConstellations: "/games/genshin/data/character-constellations.json",
        characters: "/games/genshin/data/characters.json",
        weapons: "/games/genshin/data/weapons.json",
        artifactSets: "/games/genshin/data/artifact-sets.json",
        enemies: "/games/genshin/data/enemies.json",
        characterTalents: "/games/genshin/data/character-talents.json",
        weaponEffects: "/games/genshin/data/weapon-effects.json",
        artifactSetEffects: "/games/genshin/data/artifact-set-effects.json"
    };

    const VALID_UID_HANDLING = new Set([
        "includedInUidStats",
        "includedInUidTalentLevels",
        "conditional",
        "manualOnly",
        "displayOnly",
        "special"
    ]);
    const VALID_BEHAVIOR_OPERATIONS = new Set([
        "add", "multiply", "replace", "reset", "extend", "consume", "setMaximum", "ignoreCooldown", "refresh"
    ]);

    const VALID_CALC_SUPPORT = new Set(["simple", "toggle", "stack", "custom", "dynamic", "special", "displayOnly", "referenceAttackType"]);

    let cache = null;
    const CANONICAL_GENERATOR = "genshinCanonicalRuntimeGenerate/2";

    function behaviorConditionMatches(condition, context = {}) {
        if (!condition || typeof condition !== "object") return false;
        if (condition.kind === "always") return true;
        const stateKey = String(condition.stateKey || "");
        const activeStateKeys = new Set(context.activeBehaviorStateKeys || []);
        if (activeStateKeys.has(stateKey)) return true;
        if (condition.kind === "constellation") {
            const match = stateKey.match(/^([^:]+):C([1-6])$/);
            return Boolean(match)
                && String(context.characterId || "") === match[1]
                && Number(context.constellation || 0) >= Number(match[2]);
        }
        return false;
    }

    function behaviorValueAtPath(spec, pointer) {
        const parts = String(pointer || "").split("/").slice(1);
        let current = spec;
        for (const part of parts) {
            if (!current || typeof current !== "object" || !Object.prototype.hasOwnProperty.call(current, part)) {
                return { found: false, value: null };
            }
            current = current[part];
        }
        if (current && typeof current === "object" && Object.prototype.hasOwnProperty.call(current, "value")) {
            return { found: true, value: current.value, measurement: current };
        }
        return { found: true, value: current };
    }

    function behaviorOperationResult(modifier, baseValue) {
        const value = modifier.value;
        if (["add", "extend"].includes(modifier.operation)) return { mode: "delta", baseValue, delta: value, resolvedValue: Number(baseValue) + Number(value) };
        if (modifier.operation === "consume") return { mode: "delta", baseValue, delta: -Number(value || 0), resolvedValue: Number(baseValue) - Number(value || 0) };
        if (modifier.operation === "multiply") return { mode: "factor", baseValue, factor: value, resolvedValue: Number(baseValue) * Number(value) };
        if (["replace", "setMaximum", "reset", "ignoreCooldown", "refresh"].includes(modifier.operation)) {
            return { mode: "absolute", baseValue, value, resolvedValue: value };
        }
        return { mode: "unknown", baseValue, value, resolvedValue: null };
    }

    function resolveBehaviorModifiers(data, context = {}) {
        const applied = [];
        Object.values(data?.behaviorModifiers || {}).forEach((entry) => {
            const modifiers = Array.isArray(entry) ? entry : entry?.modifiers;
            (Array.isArray(modifiers) ? modifiers : []).forEach((modifier) => {
                if (!behaviorConditionMatches(modifier?.condition, context)) return;
                const targetSpec = data?.behaviorSpecs?.[modifier.targetSpecId];
                const targetValue = behaviorValueAtPath(targetSpec, modifier.path);
                if (!targetValue.found || targetValue.value === null || targetValue.value === undefined) return;
                applied.push({
                    id: modifier.id,
                    targetSpecId: modifier.targetSpecId,
                    path: modifier.path,
                    operation: modifier.operation,
                    value: modifier.value,
                    condition: modifier.condition,
                    result: behaviorOperationResult(modifier, targetValue.value),
                    provenance: modifier.provenance || null
                });
            });
        });
        applied.sort((a, b) => String(a.id).localeCompare(String(b.id)));
        return {
            appliedCount: applied.length,
            applied,
            byTarget: Object.groupBy
                ? Object.groupBy(applied, (item) => item.targetSpecId)
                : applied.reduce((acc, item) => {
                    (acc[item.targetSpecId] ||= []).push(item);
                    return acc;
                }, {})
        };
    }

    async function fetchJson(key, path, warnings) {
        try {
            const response = await fetch(path, { cache: "no-cache" });
            if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
            const json = await response.json();
            console.info(`[genshin-calc-data] loaded ${key}: ${path}`);
            return json;
        } catch (error) {
            const message = `${path} の読み込みに失敗しました: ${error.message}`;
            warnings.push({ level: "error", message });
            console.warn(`[genshin-calc-data] ${message}`, error);
            return {};
        }
    }

    function hasAnyValueSource(modifier) {
        return [
            "value",
            "valueByRefinement",
            "valueByRefinementPerStack",
            "valueByRefinementByCondition",
            "valueByStack",
            "valueByLevel",
            "valuePerStack",
            "valuePerGeneratedStack",
            "valuePerConsumedStack",
            "valuePerExcessStack",
            "valuePer1000",
            "valuePerStep",
            "valueByCondition",
            "effectiveAdditionalValuePerStack",
            "critRate",
            "critDamage",
            "ratio",
            "maxValue",
            "scalings",
            "targetEffect",
            "effect",
            "resource"
        ].some((key) => Object.prototype.hasOwnProperty.call(modifier, key));
    }

    function validateTalentScalings(data, warnings) {
        Object.entries(data || {}).forEach(([characterId, talents]) => {
            Object.entries(talents || {}).forEach(([talentKey, talent]) => {
                if (!Array.isArray(talent.entries)) {
                    warnings.push({ level: "warn", message: `${characterId}.${talentKey} に entries がありません。` });
                    return;
                }
                talent.entries.forEach((entry) => {
                    ["id", "label", "attackType", "damageType", "element", "hitCount"].forEach((key) => {
                        if (entry[key] === undefined || entry[key] === "") {
                            warnings.push({ level: "warn", message: `${characterId}.${talentKey} のentryに ${key} がありません。` });
                        }
                    });
                    if (!Array.isArray(entry.scalings) || !entry.scalings.length) {
                        warnings.push({ level: "warn", message: `${characterId}.${talentKey}.${entry.id || "unknown"} に scalings がありません。` });
                        return;
                    }
                    entry.scalings.forEach((scaling) => {
                        if (!scaling.stat || !scaling.valuesByLevel) {
                            warnings.push({ level: "warn", message: `${characterId}.${talentKey}.${entry.id} の scaling に stat / valuesByLevel が不足しています。` });
                        }
                    });
                });
            });
        });
    }

    function validateModifier(modifier, source, warnings, options = {}) {
        const requiredKeys = ["category", "condition", "calculationSupport"];
        if (!["resourceEffect", "resourceGeneratedEffect", "resourceCostOverride"].includes(modifier.category)) {
            requiredKeys.push("applyTo");
        }
        if (!options.uidHandlingOptional) requiredKeys.push("uidHandling");
        requiredKeys.forEach((key) => {
            if (modifier[key] === undefined) {
                warnings.push({ level: "warn", message: `${source}.${modifier.id || "unknown"} に ${key} がありません。` });
            }
        });
        if (modifier.uidHandling && !VALID_UID_HANDLING.has(modifier.uidHandling)) {
            warnings.push({ level: "warn", message: `${source}.${modifier.id || "unknown"} の uidHandling が未対応です: ${modifier.uidHandling}` });
        }
        if (modifier.calculationSupport && !VALID_CALC_SUPPORT.has(modifier.calculationSupport)) {
            warnings.push({ level: "warn", message: `${source}.${modifier.id || "unknown"} の calculationSupport が未対応です: ${modifier.calculationSupport}` });
        }
        if ((modifier.category === "special" || (modifier.applyTo || []).includes("specialEffect"))) {
            warnings.push({ level: "warn", message: `${source}.${modifier.id || "unknown"} は special 扱いです。候補表示のみ推奨です。` });
        }
        if (!hasAnyValueSource(modifier) && !options.valueOptional) {
            warnings.push({ level: "warn", message: `${source}.${modifier.id || "unknown"} に値情報がありません。` });
        }
    }

    function talentScalingGroup(sourceId) {
        return {
            combat1: "normalAttack",
            combat2: "skill",
            combat3: "burst"
        }[sourceId] || "";
    }

    function talentModifierRepresentedByScalings(modifier, characterId, sourceId, talentScalings) {
        const group = talentScalingGroup(sourceId);
        return Boolean(
            group
            && modifier?.category === "extraDamage"
            && modifier?.calculationSupport === "special"
            && (modifier.applyTo || []).includes("triggeredDamage")
            && !hasAnyValueSource(modifier)
            && (talentScalings?.[characterId]?.[group]?.entries || []).length
        );
    }

    function walkModifiers(data, warnings, sourceName, options = {}) {
        Object.entries(data || {}).forEach(([id, entry]) => {
            if (Array.isArray(entry.modifiers)) {
                entry.modifiers.forEach((modifier) => validateModifier(modifier, `${sourceName}.${id}`, warnings));
            }
            ["twoPiece", "fourPiece", "onePiece"].forEach((key) => {
                if (Array.isArray(entry[key])) {
                    entry[key].forEach((modifier) => validateModifier(modifier, `${sourceName}.${id}.${key}`, warnings));
                }
            });
            if (Array.isArray(entry.passives)) {
                entry.passives.forEach((passive) => {
                    (passive.modifiers || []).forEach((modifier, modifierIndex) => {
                        const registryKey = `${id}.${passive.sourceId || "unknown"}.${modifierIndex}`;
                        validateModifier(modifier, `${sourceName}.${id}.passives.${passive.sourceId || "unknown"}`, warnings, {
                            uidHandlingOptional: sourceName === "talentModifiers",
                            valueOptional: sourceName === "talentModifiers" && (
                                Boolean(options.talentEffectRegistry?.records?.[registryKey])
                                || talentModifierRepresentedByScalings(modifier, id, passive.sourceId, options.talentScalings)
                            )
                        });
                    });
                });
            }
            if (entry.constellations) {
                Object.entries(entry.constellations).forEach(([level, modifiers]) => {
                    (modifiers || []).forEach((modifier) => validateModifier(modifier, `${sourceName}.${id}.C${level}`, warnings));
                });
            }
        });
    }

    function validateAttackModeRules(data, warnings) {
        const validGroups = new Set(["skill", "burst"]);
        const validAttackTypes = new Set(["normalAttack", "chargedAttack", "plungingAttack"]);
        const validDamageTypes = new Set(["normal", "charged", "plunging", "skill", "burst"]);
        Object.entries(data?.characters || {}).forEach(([characterId, groups]) => {
            Object.entries(groups || {}).forEach(([group, rule]) => {
                if (!validGroups.has(group)) {
                    warnings.push({ level: "warn", message: `attackModeRules.${characterId}.${group} has an unsupported source group.` });
                }
                Object.entries(rule?.damageTypeByAttackType || {}).forEach(([attackType, damageType]) => {
                    if (!validAttackTypes.has(attackType) || !validDamageTypes.has(damageType)) {
                        warnings.push({ level: "warn", message: `attackModeRules.${characterId}.${group}.${attackType} has an unsupported damage type: ${damageType}` });
                    }
                });
            });
        });
    }

    function validateWeaponEffectRegistry(registry, weaponModifiers, warnings) {
        const validActivationTypes = new Set(["always", "toggle", "stack", "option", "displayOnly"]);
        const validInputPolicies = new Set(["reflected", "calculate", "sourceContext", "displayOnly"]);
        const validTargetOwners = new Set(["self", "team", "activeCharacter", "otherPartyMembers", "enemy"]);
        Object.entries(registry?.weapons || {}).forEach(([weaponId, definition]) => {
            const modifierIds = new Set((weaponModifiers?.[weaponId]?.modifiers || []).map((modifier) => modifier.id));
            const seenGroups = new Set();
            (definition.groups || []).forEach((group) => {
                const path = `weaponEffectRegistry.${weaponId}.${group.id || "unknown"}`;
                if (!group.id || seenGroups.has(group.id)) warnings.push({ level: "warn", message: `${path} has a missing or duplicate group id.` });
                seenGroups.add(group.id);
                if (!group.name) warnings.push({ level: "warn", message: `${path} has no display name.` });
                if (!validActivationTypes.has(group.activation?.type)) warnings.push({ level: "warn", message: `${path} has an unsupported activation type.` });
                if (!validInputPolicies.has(group.inputPolicy)) warnings.push({ level: "warn", message: `${path} has an unsupported input policy.` });
                if (!validTargetOwners.has(group.targetOwner)) warnings.push({ level: "warn", message: `${path} has an unsupported target owner.` });
                (group.modifierIds || []).forEach((modifierId) => {
                    if (!modifierIds.has(modifierId)) warnings.push({ level: "warn", message: `${path} references unknown modifier ${modifierId}.` });
                });
            });
        });
    }

    function sameStringSet(left, right) {
        const normalize = (value) => [...new Set(Array.isArray(value) ? value : [])].sort();
        return JSON.stringify(normalize(left)) === JSON.stringify(normalize(right));
    }

    function sameDestination(left, right) {
        const keys = ["dataset", "entityId", "collection", "sourceId", "level"];
        if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
        if (Object.keys(left).some((key) => !keys.includes(key)) || Object.keys(right).some((key) => !keys.includes(key))) return false;
        return keys.every((key) => left[key] === right[key]);
    }

    function canonicalTargetArray(data, destination, create = true) {
        if (!destination || typeof destination !== "object") return null;
        const entityId = String(destination.entityId || "");
        if (!entityId) return null;
        if (destination.dataset === "weaponModifiers" && destination.collection === "modifiers"
            && destination.sourceId === undefined && destination.level === undefined) {
            data.weaponModifiers ||= {};
            if (!create && !Array.isArray(data.weaponModifiers?.[entityId]?.modifiers)) return null;
            data.weaponModifiers[entityId] ||= { modifiers: [] };
            data.weaponModifiers[entityId].modifiers ||= [];
            return Array.isArray(data.weaponModifiers[entityId].modifiers) ? data.weaponModifiers[entityId].modifiers : null;
        }
        if (destination.dataset === "artifactSetModifiers" && ["onePiece", "twoPiece", "fourPiece"].includes(destination.collection)
            && destination.sourceId === undefined && destination.level === undefined) {
            data.artifactSetModifiers ||= {};
            if (!create && !Array.isArray(data.artifactSetModifiers?.[entityId]?.[destination.collection])) return null;
            data.artifactSetModifiers[entityId] ||= {};
            data.artifactSetModifiers[entityId][destination.collection] ||= [];
            return Array.isArray(data.artifactSetModifiers[entityId][destination.collection])
                ? data.artifactSetModifiers[entityId][destination.collection]
                : null;
        }
        if (destination.dataset === "talentModifiers" && destination.collection === "passive" && destination.sourceId
            && destination.level === undefined) {
            data.talentModifiers ||= {};
            if (!create) {
                const existing = data.talentModifiers?.[entityId]?.passives?.find((item) => item?.sourceId === destination.sourceId);
                return Array.isArray(existing?.modifiers) ? existing.modifiers : null;
            }
            data.talentModifiers[entityId] ||= { passives: [] };
            data.talentModifiers[entityId].passives ||= [];
            if (!Array.isArray(data.talentModifiers[entityId].passives)) return null;
            let passive = data.talentModifiers[entityId].passives.find((item) => item?.sourceId === destination.sourceId);
            if (!passive) {
                passive = { sourceId: destination.sourceId, modifiers: [] };
                data.talentModifiers[entityId].passives.push(passive);
            }
            passive.modifiers ||= [];
            return Array.isArray(passive.modifiers) ? passive.modifiers : null;
        }
        if (destination.dataset === "constellationModifiers" && destination.collection === "constellation"
            && Number.isInteger(destination.level) && destination.sourceId === undefined) {
            data.constellationModifiers ||= {};
            if (!create && !Array.isArray(data.constellationModifiers?.[entityId]?.constellations?.[String(destination.level)])) return null;
            data.constellationModifiers[entityId] ||= { constellations: {} };
            data.constellationModifiers[entityId].constellations ||= {};
            const level = String(destination.level);
            data.constellationModifiers[entityId].constellations[level] ||= [];
            return Array.isArray(data.constellationModifiers[entityId].constellations[level])
                ? data.constellationModifiers[entityId].constellations[level]
                : null;
        }
        if (destination.dataset === "behaviorModifiers" && destination.collection === "modifiers"
            && destination.sourceId === undefined && destination.level === undefined) {
            data.behaviorModifiers ||= {};
            if (!create && !Array.isArray(data.behaviorModifiers?.[entityId]?.modifiers)) return null;
            data.behaviorModifiers[entityId] ||= { modifiers: [] };
            data.behaviorModifiers[entityId].modifiers ||= [];
            return Array.isArray(data.behaviorModifiers[entityId].modifiers)
                ? data.behaviorModifiers[entityId].modifiers
                : null;
        }
        return null;
    }

    function remapCanonicalRegistryReferences(data, destination, supersedes, canonicalId) {
        if (destination.dataset !== "weaponModifiers") return;
        const groups = data.weaponEffectRegistry?.weapons?.[destination.entityId]?.groups;
        if (!Array.isArray(groups)) return;
        groups.forEach((group) => {
            if (!Array.isArray(group.modifierIds) || !group.modifierIds.some((id) => supersedes.includes(id))) return;
            group.modifierIds = [...new Set(group.modifierIds.map((id) => supersedes.includes(id) ? canonicalId : id))];
            if (group.modifierOverrides && typeof group.modifierOverrides === "object") {
                supersedes.forEach((id) => delete group.modifierOverrides[id]);
            }
        });
    }

    function compareGameVersions(left, right) {
        const parse = (value) => /^\d+(?:\.\d+)*$/.test(String(value || ""))
            ? String(value).split(".").map((part) => Number(part))
            : null;
        const a = parse(left);
        const b = parse(right);
        if (!a || !b) return null;
        for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
            const difference = (a[index] || 0) - (b[index] || 0);
            if (difference) return Math.sign(difference);
        }
        return 0;
    }

    function assessCanonicalVersionAvailability(runtimeDocument, versionBaseline, upstreamVersionHead) {
        const acceptedVersion = versionBaseline?.targetGameVersion?.gameVersion || runtimeDocument?.versionBinding?.gameVersion || null;
        const runtimeAvailability = runtimeDocument?.versionAvailability;
        if (runtimeAvailability && runtimeAvailability.activeForProduction !== true) {
            return { active: false, reason: runtimeAvailability.reason || "canonical runtime is pending target-version revalidation", acceptedVersion, observedLiveVersion: runtimeAvailability.observedLiveVersion || null };
        }
        if (!upstreamVersionHead) {
            return versionBaseline
                ? { active: false, reason: "official live-version evidence is missing", acceptedVersion, observedLiveVersion: null }
                : { active: true, reason: null, acceptedVersion, observedLiveVersion: null };
        }
        const observedLiveVersion = upstreamVersionHead?.observedGameVersion;
        const headValid = upstreamVersionHead?.schemaVersion === 1
            && upstreamVersionHead?.kind === "genshinUpstreamVersionHead"
            && upstreamVersionHead?.evidence?.kind === "officialReleaseNotes"
            && upstreamVersionHead?.evidence?.providerFamily === "official-hoyoverse"
            && upstreamVersionHead?.evidence?.claim?.gameVersion === observedLiveVersion
            && /^[a-f0-9]{64}$/.test(upstreamVersionHead?.evidence?.rawApiResponseDigest || "")
            && /^[a-f0-9]{64}$/.test(upstreamVersionHead?.evidence?.fieldDigest || "");
        const comparison = headValid ? compareGameVersions(acceptedVersion, observedLiveVersion) : null;
        if (!headValid || comparison === null) {
            return { active: false, reason: "official live-version evidence is invalid or unbound", acceptedVersion, observedLiveVersion: observedLiveVersion || null };
        }
        if (comparison < 0) {
            return { active: false, reason: `accepted canonical version ${acceptedVersion} is behind official live version ${observedLiveVersion}`, acceptedVersion, observedLiveVersion };
        }
        return { active: true, reason: null, acceptedVersion, observedLiveVersion };
    }

    function applyCanonicalRuntime(data, runtimeDocument, warnings = [], versionBaseline = null, upstreamVersionHead = null) {
        const modifiers = runtimeDocument?.modifiers;
        const summary = { offered: 0, applied: 0, rejected: 0, superseded: 0 };
        if (!modifiers || typeof modifiers !== "object" || Array.isArray(modifiers)) return summary;
        const binding = runtimeDocument?.versionBinding;
        if (versionBaseline) {
            const expectedVersion = versionBaseline?.targetGameVersion?.gameVersion;
            const bindingReady = versionBaseline?.targetGameVersion?.status === "strictlyBound"
                && typeof versionBaseline?.snapshotId === "string" && versionBaseline.snapshotId
                && typeof versionBaseline?.sourceCatalogDigest === "string" && versionBaseline.sourceCatalogDigest
                && binding?.status === "strictlyBound"
                && binding?.gameVersion === expectedVersion
                && binding?.acceptedSnapshotId === versionBaseline.snapshotId
                && binding?.sourceCatalogDigest === versionBaseline.sourceCatalogDigest;
            if (!bindingReady) {
                summary.offered = Object.keys(modifiers).length;
                summary.rejected = summary.offered;
                warnings.push({ level: "warn", message: "canonicalRuntime rejected: version baseline binding mismatch" });
                return summary;
            }
        }
        const availability = assessCanonicalVersionAvailability(runtimeDocument, versionBaseline, upstreamVersionHead);
        if (!availability.active) {
            summary.offered = Object.keys(modifiers).length;
            summary.rejected = summary.offered;
            summary.inactivePendingRevalidation = summary.offered;
            summary.versionAvailability = availability;
            warnings.push({ level: "warn", message: `canonicalRuntime inactive pending revalidation: ${availability.reason}` });
            return summary;
        }
        Object.keys(modifiers).sort().forEach((key) => {
            summary.offered += 1;
            const modifier = modifiers[key];
            const reject = (reason) => {
                summary.rejected += 1;
                warnings.push({ level: "warn", message: `canonicalRuntime.${key} rejected: ${reason}` });
            };
            if (!modifier || modifier.id !== key) return reject("modifier id mismatch");
            if (modifier.runtime?.status !== "canonical" || modifier.runtime?.generator !== CANONICAL_GENERATOR) {
                return reject("unsupported runtime producer");
            }
            if (modifier.provenance?.status !== "canonical") return reject("canonical provenance missing");
            const assessment = window.GenshinDataContract?.assessRuntimeEligibility(modifier, {
                currentGameVersion: versionBaseline?.targetGameVersion?.gameVersion || binding?.gameVersion || null
            });
            if (!assessment?.eligible || assessment.mode !== "v2") return reject(assessment?.reason || "v2 verification failed");
            if (!Array.isArray(modifier.provenance?.providers) || new Set(modifier.provenance.providers).size < 2) {
                return reject("independent providers missing");
            }
            if (!Array.isArray(modifier.provenance?.independenceGroups) || new Set(modifier.provenance.independenceGroups).size < 2) {
                return reject("independent evidence groups missing");
            }
            if (!sameDestination(modifier.destination, modifier.runtime.destination)) {
                return reject("destination mismatch");
            }
            let canonicalBehaviorSpec = null;
            if (modifier.destination.dataset === "behaviorModifiers") {
                if (modifier.runtimeKind !== "behavior" || modifier.category !== "behavior"
                    || !Array.isArray(modifier.applyTo) || modifier.applyTo.length !== 1 || modifier.applyTo[0] !== "behavior"
                    || modifier.calculationSupport !== "special" || modifier.uidHandling !== "special"
                    || typeof modifier.targetSpecId !== "string" || !modifier.targetSpecId
                    || typeof modifier.path !== "string" || !/^\/(timing|execution|lifecycle|energy|elementApplication|triggers|stackRules|stateMachine|actor|enemyCountBehavior)\//.test(modifier.path)
                    || !VALID_BEHAVIOR_OPERATIONS.has(modifier.operation)
                    || !Object.prototype.hasOwnProperty.call(modifier, "value")
                    || !modifier.condition || typeof modifier.condition !== "object") {
                    return reject("malformed behavior runtime modifier");
                }
                canonicalBehaviorSpec = modifier.targetSpec;
                const targetMeasurement = behaviorValueAtPath(canonicalBehaviorSpec, modifier.path);
                if (!canonicalBehaviorSpec || canonicalBehaviorSpec.id !== modifier.targetSpecId
                    || canonicalBehaviorSpec.verification?.status !== "verified"
                    || canonicalBehaviorSpec.verification?.canonicalEligibility !== true
                    || canonicalBehaviorSpec.verification?.sourceAgreement !== "agreed"
                    || canonicalBehaviorSpec.verification?.reviewedBy !== modifier.provenance?.reviewedBy
                    || canonicalBehaviorSpec.verification?.reviewedAt !== modifier.provenance?.reviewedAt
                    || !targetMeasurement.found || targetMeasurement.value === null || targetMeasurement.value === undefined) {
                    return reject("verified behavior target spec missing or inconsistent");
                }
            }
            if (!sameStringSet(modifier.supersedesLegacyModifierIds, modifier.runtime.supersedesLegacyModifierIds)) {
                return reject("supersession mismatch");
            }
            if (!Array.isArray(modifier.runtime.modifierIds) || modifier.runtime.modifierIds.length !== 1 || modifier.runtime.modifierIds[0] !== key) {
                return reject("runtime modifier id mismatch");
            }
            const supersedes = [...new Set(modifier.supersedesLegacyModifierIds || [])];
            const existingTarget = canonicalTargetArray(data, modifier.destination, false);
            if (supersedes.length && !existingTarget) return reject("declared legacy supersession route is absent");
            const target = existingTarget || canonicalTargetArray(data, modifier.destination, true);
            if (!target) return reject("unsupported or malformed destination");
            if (supersedes.some((id) => !target.some((item) => item?.id === id))) {
                return reject("declared legacy supersession target is absent");
            }
            if (modifier.destination.dataset === "weaponModifiers") {
                const groups = data.weaponEffectRegistry?.weapons?.[modifier.destination.entityId]?.groups;
                const supersessionIds = new Set(supersedes);
                const structuredGroup = Array.isArray(groups) && groups.some((group) =>
                    Array.isArray(group.modifierIds)
                    && group.modifierIds.some((id) => id === key || supersessionIds.has(id))
                );
                // Without an explicit registry group the calculation engine's
                // legacy fallback derives target/condition metadata from
                // sourceText. Canonical records must never enter that path.
                if (!structuredGroup) return reject("canonical weapon registry route missing");
            }
            if (target.some((item) => item?.id === key && !supersedes.includes(key))) {
                return reject("canonical modifier id already exists");
            }
            if (canonicalBehaviorSpec) {
                data.behaviorSpecs ||= {};
                const existingSpec = data.behaviorSpecs[canonicalBehaviorSpec.id];
                if (existingSpec && JSON.stringify(existingSpec) !== JSON.stringify(canonicalBehaviorSpec)) {
                    return reject("canonical behavior target spec collision");
                }
                data.behaviorSpecs[canonicalBehaviorSpec.id] = canonicalBehaviorSpec;
            }
            const retained = target.filter((item) => !supersedes.includes(item?.id));
            summary.superseded += target.length - retained.length;
            target.splice(0, target.length, ...retained, modifier);
            remapCanonicalRegistryReferences(data, modifier.destination, supersedes, key);
            summary.applied += 1;
        });
        return summary;
    }

    function provisionalDocumentReady(document, targetVersion = "7.0") {
        const boundary = document?.statusDetails || document;
        return document?.schemaVersion === 1
            && document?.status === "candidatePrepared"
            && document?.nonCanonical === true
            && document?.targetGameVersion === targetVersion
            && boundary?.canonical === false
            && boundary?.verificationComplete === false
            && boundary?.runtimeConnected === false
            && boundary?.failClosedCanonical === true;
    }

    function levelMap(values) {
        return Object.fromEntries((values || []).map((value, index) => [String(index + 1), Number(value) || 0]));
    }

    function normalizeProvisionalCharacterDocument(document) {
        if (!Array.isArray(document?.characters)) return document;
        const characterId = (value, key = "") => String(value?.sourceCharacterId || key).replace(/^provisional70_character_/, "");
        const characters = Object.fromEntries(document.characters.map((value) => {
            const id = characterId(value);
            return [id, {
                nameJa: value.nameJa,
                element: value.elementJa || value.element,
                weaponType: value.weaponTypeJa || value.weaponType,
                rarity: value.rarity,
                imagePath: value.imagePath,
                selectionLabelJa: value.selectionLabelJa
            }];
        }));
        const keyed = (values, transform) => Object.fromEntries(Object.entries(values || {}).map(([key, value]) => [
            characterId(value, key), transform(value, characterId(value, key))
        ]));
        const characterTalents = keyed(document.characterTalents, (value) => {
            const talents = value.talents || {};
            return {
                normalAttack: talents.normalAttack ? {
                    nameJa: talents.normalAttack.nameJa,
                    normalDescriptionJa: talents.normalAttack.descriptionJa,
                    chargedDescriptionJa: talents.normalAttack.descriptionJa,
                    plungingDescriptionJa: talents.normalAttack.descriptionJa
                } : undefined,
                skill: talents.skill ? { nameJa: talents.skill.nameJa, descriptionJa: talents.skill.descriptionJa } : undefined,
                burst: talents.burst ? { nameJa: talents.burst.nameJa, descriptionJa: talents.burst.descriptionJa } : undefined,
                passives: Object.entries(talents).filter(([key]) => /^passive\d+$/.test(key)).map(([key, passive]) => ({
                    sourceId: key,
                    nameJa: passive.nameJa,
                    descriptionJa: passive.descriptionJa
                }))
            };
        });
        const talentScalings = keyed(document.talentScalings, (value) => {
            const result = { normalAttack: { entries: [] }, skill: { entries: [] }, burst: { entries: [] } };
            (value.rows || []).forEach((row) => {
                const group = row.attackType === "skill" ? "skill" : row.attackType === "burst" ? "burst" : "normalAttack";
                const rawValues = row.valuesPercent || [];
                const componentCount = Array.isArray(rawValues[0]) ? rawValues[0].length : 1;
                const scalings = Array.from({ length: componentCount }, (_, component) => ({
                    stat: String(row.referenceStat || "ATK").toLowerCase(),
                    valuesByLevel: levelMap(rawValues.map((valueAtLevel) => Array.isArray(valueAtLevel) ? valueAtLevel[component] : valueAtLevel))
                }));
                result[group].entries.push({
                    id: row.id,
                    label: row.labelJa,
                    attackType: row.attackType,
                    damageType: row.damageType === "normal" && row.attackType !== "normalAttack" ? row.attackType.replace("Attack", "") : row.damageType,
                    element: ({ Physical: "physical", Electro: "雷", Cryo: "氷", Anemo: "風" })[row.element] || row.element,
                    ...(row.reactionMode === "direct" && row.reaction ? { directReactionId: row.reaction } : {}),
                    hitCount: componentCount > 1 ? 1 : (Number(row.hitCount) || 1),
                    levelSource: group,
                    scalings
                });
            });
            return result;
        });
        const characterConstellations = keyed(document.characterConstellations, (value) => ({
            constellations: Object.fromEntries(Object.entries(value.constellations || {}).map(([key, item]) => [
                key.replace(/^c/, ""), { nameJa: item.nameJa, effectText: item.descriptionJa }
            ]))
        }));
        const talentModifiers = {};
        Object.values(document.talentModifiers || {}).forEach((modifier) => {
            const id = characterId(null, modifier.characterId);
            const conditionId = modifier.condition?.id || modifier.id;
            const stackMaximum = modifier.condition?.stackMax ?? modifier.formula?.maxStacks;
            const stackMaximumByConstellation = modifier.condition?.stackMaxByConstellation;
            const stackContract = Number.isFinite(Number(stackMaximum)) ? {
                conditionInput: {
                    type: "stack",
                    label: modifier.labelJa,
                    min: Number(modifier.condition?.stackMin) || 0,
                    max: Number(stackMaximum),
                    unit: "層"
                },
                calculationSupport: "stack",
                stack: {
                    min: Number(modifier.condition?.stackMin) || 0,
                    max: Number(stackMaximum),
                    default: Number(modifier.condition?.defaultValue) || 0,
                    ...(stackMaximumByConstellation ? { maxByConstellation: stackMaximumByConstellation } : {})
                }
            } : {};
            const converted = (() => {
                if (modifier.kind === "statBonus" && modifier.formula?.valuesBySkillTalentLevelPercent) return {
                    id: modifier.id,
                    category: "statBonus",
                    applyTo: [modifier.formula.stat === "atkPercent" ? "atkPercent" : modifier.formula.stat],
                    valueByLevel: levelMap(modifier.formula.valuesBySkillTalentLevelPercent),
                    valuePerStackByLevel: true,
                    levelSource: "skill",
                    unit: "percent",
                    condition: "active",
                    conditionLabel: modifier.labelJa,
                    conditionGroupId: conditionId,
                    shareConditionAcrossSources: true,
                    targetOwner: modifier.targetOwner,
                    ...stackContract
                };
                if (modifier.kind === "damageBonus" && modifier.formula?.sourceStat === "energyRechargePercent") return {
                    id: modifier.id,
                    category: "damageBonus",
                    applyTo: ["skillDamageBonus", "burstDamageBonus"],
                    customCalculation: "cappedStatRatio",
                    reference: { stat: "energyRecharge" },
                    ratio: modifier.formula.coefficientPercentPer1Percent,
                    maxValue: modifier.formula.capPercent,
                    condition: "active",
                    conditionLabel: modifier.labelJa,
                    calculationSupport: "toggle"
                };
                if (modifier.kind === "originalDamageIncrease") return {
                    id: modifier.id,
                    category: "effectOverride",
                    applyTo: (modifier.scope || []).map((scope) => `${scope}DamageBonus`),
                    value: 100,
                    unit: "percentOfOriginalDamage",
                    customCalculation: "thresholdStatRatioPlusBase",
                    reference: { stat: String(modifier.formula?.sourceStat || "atk").toLowerCase() },
                    threshold: Number(modifier.formula?.threshold) || 0,
                    divisor: Number(modifier.formula?.step) || 1,
                    ratio: Number(modifier.formula?.bonusPercentPerStep) || 0,
                    maxValue: Number(modifier.formula?.capPercent) || 0,
                    condition: modifier.condition?.defaultEnabled ? "always" : "active",
                    conditionLabel: modifier.labelJa,
                    calculationSupport: "formula",
                    targetOwner: modifier.targetOwner
                };
                if (modifier.kind === "reactionBaseDamageBonus") {
                    const variants = modifier.condition?.inputType === "option"
                        ? (modifier.condition.variantOptions || []).filter((value) => value !== "none")
                        : [];
                    const base = {
                        category: "reactionBaseDamageBonus",
                        reference: {
                            stat: String(modifier.formula?.sourceStat || "atk").toLowerCase(),
                            source: "selfOrProvider"
                        },
                        divisor: Number(modifier.formula?.divisor) || 1,
                        ratio: Number(modifier.formula?.bonusPercentPerStep) || 0,
                        maxValue: Number(modifier.formula?.capPercent) || 0,
                        condition: "active",
                        conditionLabel: modifier.labelJa,
                        conditionGroupId: conditionId,
                        shareConditionAcrossSources: true,
                        targetOwner: modifier.targetOwner,
                        calculationSupport: "formula"
                    };
                    if (!variants.length) return {
                        ...base,
                        id: modifier.id,
                        applyTo: (modifier.scope || []).map((scope) => `${scope}BaseDamageBonus`)
                    };
                    const options = modifier.condition.variantOptions.map((value) => ({
                        value,
                        label: ({ none: "なし", stellarConduct: "輝映・星電導", stellarSwirl: "輝映・星拡散" })[value] || value
                    }));
                    return variants.map((variant) => ({
                        ...base,
                        id: `${modifier.id}_${variant}`,
                        applyTo: [`${variant}BaseDamageBonus`],
                        conditionInput: { type: "option", label: modifier.labelJa, options, default: modifier.condition.defaultValue || "none" },
                        conditionOptionValue: variant
                    }));
                }
                if (modifier.kind === "reactionDamageBonus") {
                    const valueByLevel = modifier.formula?.valuesByBurstTalentLevelPercent
                        ? levelMap(modifier.formula.valuesByBurstTalentLevelPercent) : undefined;
                    const hunterPerStack = modifier.formula?.bonusPercentPerHunterPrecisionStack;
                    const springFlowerPerStack = modifier.formula?.bonusPercentPerSpringFlowerStack;
                    const perStack = hunterPerStack ?? springFlowerPerStack;
                    const stackMax = Number(modifier.condition?.stackMax ?? modifier.formula?.maxStacks) || 0;
                    const valueByStack = springFlowerPerStack !== undefined
                        ? Object.fromEntries(Array.from({ length: stackMax + 1 }, (_, stack) => [String(stack), stack * (Number(springFlowerPerStack) || 0)]))
                        : { "0": 0, "1": Number(hunterPerStack) || 0, "2": Number(hunterPerStack) || 0 };
                    const isToggle = modifier.condition?.inputType === "toggle";
                    return {
                        id: modifier.id,
                        category: "reactionBonus",
                        applyTo: (modifier.scope || []).map((scope) => `${scope}DamageBonus`),
                        ...(valueByLevel ? { valueByLevel, levelSource: "burst" } : {
                            valueByStack
                        }),
                        condition: "active",
                        conditionLabel: modifier.labelJa,
                        conditionGroupId: conditionId,
                        shareConditionAcrossSources: true,
                        targetOwner: modifier.targetOwner,
                        ...(isToggle ? {
                            conditionInput: {
                                type: "option",
                                label: modifier.labelJa,
                                options: [
                                    { value: "inactive", label: "OFF" },
                                    { value: "active", label: "ON" }
                                ],
                                default: modifier.condition?.defaultEnabled ? "active" : "inactive"
                            },
                            conditionOptionValue: "active"
                        } : {}),
                        ...(perStack ? stackContract : { calculationSupport: "toggle" })
                    };
                }
                return null;
            })();
            if (!converted) return;
            const convertedList = Array.isArray(converted) ? converted : [converted];
            if (modifier.sourceTalent) convertedList.forEach((item) => { item.sourceTalent = modifier.sourceTalent; });
            if (modifier.conditionInputActivates) convertedList.forEach((item) => { item.conditionInputActivates = true; });
            talentModifiers[id] ||= { passives: [] };
            talentModifiers[id].passives.push({ sourceId: modifier.id, modifiers: convertedList });
        });
        const constellationModifiers = {};
        Object.values(document.constellationModifiers || {}).forEach((modifier) => {
            const id = characterId(null, modifier.characterId);
            const level = String(modifier.constellation || "").replace(/^c/, "");
            let converted = null;
            if (modifier.kind === "talentLevelBonus") converted = {
                id: modifier.id, category: "talentLevelBonus", applyTo: [`${modifier.targetTalent}TalentLevel`],
                value: modifier.amount, unit: "level", condition: "constellationUnlocked", calculationSupport: "simple",
                uidHandling: "includedInUidTalentLevels"
            };
            if (modifier.kind === "statBonus") {
                const max = modifier.formula?.maxStacks || modifier.condition?.stackMax || 0;
                const valueByStack = modifier.formula?.flat === 100 ? { "0": 0, "1": 0, "2": 100 } : undefined;
                converted = {
                    id: modifier.id, category: "statBonus",
                    applyTo: [modifier.formula?.stat === "elementalMastery" ? "elementalMastery" : "atkPercent"],
                    ...(valueByStack ? { valueByStack } : { value: modifier.formula?.bonusPercentPerStack || 0 }),
                    unit: valueByStack ? "flat" : "percent", condition: "active", conditionLabel: modifier.labelJa,
                    conditionInput: { type: "stack", label: modifier.labelJa, min: 0, max, unit: "層" },
                    conditionGroupId: modifier.condition?.id || modifier.id,
                    shareConditionAcrossSources: true,
                    targetOwner: modifier.targetOwner,
                    calculationSupport: "stack", stack: { min: 0, max, default: 0 }
                };
            }
            if (modifier.kind === "resistanceShred") converted = {
                id: modifier.id, category: "resistanceDebuff", applyTo: ["cryoResistance", "anemoResistance"],
                value: modifier.formula?.resistanceReductionPercent || 0, unit: "percent", condition: "active",
                conditionLabel: modifier.labelJa, calculationSupport: "toggle"
            };
            if (modifier.kind === "resistanceShred" && modifier.formula?.variantElements) {
                const options = modifier.condition?.variantOptions || Object.keys(modifier.formula.variantElements);
                converted = Object.entries(modifier.formula.variantElements).map(([variant, elements]) => ({
                    id: `${modifier.id}_${variant}`,
                    category: "resistanceDebuff",
                    applyTo: (elements || []).map((element) => `${String(element).toLowerCase()}Resistance`),
                    value: modifier.formula?.resistanceReductionPercent || 0,
                    unit: "percent",
                    condition: "active",
                    conditionLabel: modifier.labelJa,
                    conditionInput: {
                        type: "option",
                        label: modifier.labelJa,
                        options: options.map((value) => ({
                            value,
                            label: ({ none: "なし", stellarConduct: "輝映・星電導", stellarSwirl: "輝映・星拡散" })[value] || value
                        })),
                        default: modifier.condition?.defaultValue || "none"
                    },
                    conditionOptionValue: variant,
                    conditionGroupId: modifier.condition?.id || modifier.id,
                    shareConditionAcrossSources: true,
                    targetOwner: modifier.targetOwner,
                    calculationSupport: "toggle"
                }));
            }
            if (modifier.kind === "directReactionDamage") {
                const variants = ["stellarConduct", "stellarSwirl"];
                const options = modifier.condition?.variantOptions || variants;
                converted = variants.map((variant) => ({
                    id: `${modifier.id}_${variant}`,
                    category: "extraDamage",
                    applyTo: ["triggeredDamage"],
                    value: Number(modifier.formula?.[`${variant}MultiplierPercent`]) || 0,
                    unit: "percent",
                    reference: { stat: String(modifier.formula?.referenceStat || "atk").toLowerCase() },
                    directReactionId: variant,
                    element: "氷",
                    damageType: "extraDamage",
                    sourceText: modifier.labelJa,
                    customCalculation: "extraDamage",
                    condition: "active",
                    conditionLabel: modifier.labelJa,
                    conditionInput: {
                        type: "option",
                        label: modifier.labelJa,
                        options: options.map((value) => ({
                            value,
                            label: ({ stellarConduct: "星電導", stellarSwirl: "星拡散" })[value] || value
                        }))
                    },
                    conditionOptionValue: variant,
                    conditionGroupId: modifier.condition?.id || modifier.id,
                    shareConditionAcrossSources: true,
                    targetOwner: modifier.targetOwner,
                    calculationSupport: "simple"
                }));
            }
            if (modifier.kind === "reactionDamageBonus") {
                const value = modifier.formula?.bonusPercent ?? modifier.formula?.bonusPercentPerStack;
                const valueByLevel = modifier.formula?.valuesByBurstTalentLevelPercent
                    ? levelMap(modifier.formula.valuesByBurstTalentLevelPercent) : undefined;
                const stackMax = Number(modifier.condition?.stackMax ?? modifier.formula?.maxStacks) || 0;
                const isStack = modifier.condition?.inputType === "stack";
                const isToggle = modifier.condition?.inputType === "toggle";
                converted = {
                    id: modifier.id, category: "reactionBonus",
                    applyTo: (modifier.scope || []).map((scope) => `${scope}DamageBonus`),
                    ...(valueByLevel ? { valueByLevel, levelSource: "burst" }
                        : isStack ? {
                            valueByStack: Object.fromEntries(Array.from({ length: stackMax + 1 }, (_, stack) => [String(stack), stack > 0 ? Number(value) || 0 : 0]))
                        } : { value: Number(value) || 0 }),
                    unit: "percent", condition: "active", conditionLabel: modifier.labelJa,
                    conditionGroupId: modifier.condition?.id || modifier.id,
                    shareConditionAcrossSources: true,
                    targetOwner: modifier.targetOwner,
                    ...(isToggle ? {
                        conditionInput: {
                            type: "option",
                            label: modifier.labelJa,
                            options: [
                                { value: "inactive", label: "OFF" },
                                { value: "active", label: "ON" }
                            ],
                            default: modifier.condition?.defaultEnabled ? "active" : "inactive"
                        },
                        conditionOptionValue: "active"
                    } : {}),
                    ...(isStack ? {
                        conditionInput: {
                            type: "stack", label: modifier.labelJa,
                            min: Number(modifier.condition?.stackMin) || 0,
                            max: stackMax,
                            unit: "層"
                        },
                        calculationSupport: "stack",
                        stack: {
                            min: Number(modifier.condition?.stackMin) || 0,
                            max: stackMax,
                            default: Number(modifier.condition?.defaultValue) || 0
                        }
                    } : { calculationSupport: valueByLevel ? "toggle" : "simple" })
                };
            }
            if (!converted || !level) return;
            if (modifier.conditionInputActivates) converted.conditionInputActivates = true;
            constellationModifiers[id] ||= { constellations: {} };
            constellationModifiers[id].constellations[level] ||= [];
            constellationModifiers[id].constellations[level].push(...(Array.isArray(converted) ? converted : [converted]));
        });
        return { ...document, characters, characterTalents, talentScalings, talentModifiers, characterConstellations, constellationModifiers };
    }

    function applyProvisional70Data(data, documents, warnings = [], targetVersion = "7.0") {
        const summary = { offered: 0, applied: 0, rejected: 0, skippedCanonical: 0, targets: {} };
        const displayDatasets = new Set([
            "characters", "weapons", "characterTalents", "characterConstellations",
            "weaponEffects", "artifactSets", "artifactSetEffects"
        ]);
        const mark = (value, document, entityId) => {
            if (!value || typeof value !== "object" || Array.isArray(value)) return value;
            return {
                ...value,
                dataStatus: "provisional",
                verificationLabel: document.labelJa || "検証中",
                provisionalSource: document.kind,
                provisionalEntityId: String(entityId)
            };
        };
        const mergeMissingMap = (dataset, values, document) => {
            if (!values || typeof values !== "object" || Array.isArray(values)) return;
            data[dataset] ||= {};
            Object.entries(values).forEach(([entityId, value]) => {
                summary.offered += 1;
                if (Object.prototype.hasOwnProperty.call(data[dataset], entityId)) {
                    summary.skippedCanonical += 1;
                    return;
                }
                data[dataset][entityId] = displayDatasets.has(dataset) ? mark(value, document, entityId) : value;
                summary.targets[`${dataset}:${entityId}`] = "provisional";
                summary.applied += 1;
            });
        };
        (documents || []).map(normalizeProvisionalCharacterDocument).forEach((document) => {
            if (!provisionalDocumentReady(document, targetVersion)) {
                summary.rejected += 1;
                warnings.push({ level: "warn", message: `${document?.kind || "7.0 provisional document"} rejected: non-canonical candidate boundary is invalid` });
                return;
            }
            [
                "characters", "weapons", "characterTalents", "characterConstellations",
                "talentScalings", "talentModifiers", "constellationModifiers",
                "weaponEffects", "weaponModifiers", "artifactSets", "artifactSetEffects", "artifactSetModifiers"
            ].forEach((dataset) => mergeMissingMap(dataset, document[dataset], document));
            Object.entries({ characters: "characters", weapons: "weapons", artifacts: "artifactSets" }).forEach(([dataset, displayDataset]) => {
                if (!document.originalEffectTexts?.[dataset]) return;
                data.originalEffectTexts ||= {};
                data.originalEffectTexts[dataset] ||= {};
                Object.entries(document.originalEffectTexts[dataset]).forEach(([id, value]) => {
                    if (summary.targets[displayDataset + ":" + id] === "provisional") {
                        data.originalEffectTexts[dataset][id] ??= value;
                    }
                });
            });
            if (targetVersion === "7.0" && Object.keys(document.provisionalCurrentCalcSpecs || {}).length) {
                Object.keys(document.characters || {}).forEach((characterId) => warnings.push({
                    level: "info", kind: "provisional", characterId,
                    message: "このキャラクターの一部効果は暫定仕様で計算しています。"
                }));
            }
            if (document.attackModeRules?.characters) {
                data.attackModeRules ||= {};
                data.attackModeRules.characters ||= {};
                Object.entries(document.attackModeRules?.characters || {}).forEach(([id, rule]) => {
                    if (!Object.hasOwn(data.attackModeRules.characters, id)) data.attackModeRules.characters[id] = rule;
                });
            }
            if (document.weaponEffectRegistry?.weapons) {
                data.weaponEffectRegistry ||= {};
                data.weaponEffectRegistry.weapons ||= {};
                Object.entries(document.weaponEffectRegistry.weapons).forEach(([weaponId, value]) => {
                    summary.offered += 1;
                    if (Object.prototype.hasOwnProperty.call(data.weaponEffectRegistry.weapons, weaponId)) {
                        summary.skippedCanonical += 1;
                        return;
                    }
                    data.weaponEffectRegistry.weapons[weaponId] = value;
                    summary.targets[`weaponEffectRegistry:${weaponId}`] = "provisional";
                    summary.applied += 1;
                });
            }
            const provisionalReactions = document.reactionDefinitions?.options || {};
            data.reactionDefinitions ||= {};
            data.reactionDefinitions.options ||= {};
            Object.entries(provisionalReactions).forEach(([reactionId, value]) => {
                summary.offered += 1;
                const existing = data.reactionDefinitions.options[reactionId];
                const replaceableFallback = existing?.calculationStatus === "dedicatedFormulaRequired"
                    && existing?.dedicatedKind === "formulaPending"
                    && existing?.standaloneDamage === false
                    && existing?.dataStatus !== "canonical"
                    && existing?.canonical !== true;
                if (existing && !replaceableFallback) {
                    summary.skippedCanonical += 1;
                    return;
                }
                data.reactionDefinitions.options[reactionId] = mark(value, document, reactionId);
                summary.targets[`reactionDefinitions:${reactionId}`] = "provisional";
                summary.applied += 1;
            });
            if (document.reactionDefinitions?.characterLevelMultipliers) {
                data.reactionDefinitions.characterLevelMultipliers ||= {};
                Object.entries(document.reactionDefinitions.characterLevelMultipliers).forEach(([level, value]) => {
                    if (!Object.prototype.hasOwnProperty.call(data.reactionDefinitions.characterLevelMultipliers, level)) {
                        data.reactionDefinitions.characterLevelMultipliers[level] = value;
                    }
                });
            }
        });
        summary.active = summary.applied > 0;
        summary.labelJa = "検証中";
        summary.canonicalEligibilityGranted = false;
        return summary;
    }

    function applyProvisional71Data(data, documents, warnings = []) {
        const summary = applyProvisional70Data(data, documents, warnings, "7.1");
        (documents || []).filter((document) => provisionalDocumentReady(document, "7.1")).forEach((document) => {
            Object.entries(document.characters || {}).forEach(([characterId, character]) => {
                if (Object.keys(document.provisionalCurrentCalcSpecs || {}).length) warnings.push({
                    level: "info", kind: "provisional", characterId,
                    message: "このキャラクターの一部効果は暫定仕様で計算しています。"
                });
                if (document.deferredUnknowns?.length) warnings.push({
                    level: "warn", characterId,
                    message: `${character.nameJa || "このキャラクター"}は一部効果の仕様確認中です。未確定効果を含む完全なダメージは未対応です。`
                });
            });
            Object.entries(document.weapons || {}).forEach(([weaponId, weapon]) => {
                if (weapon.currentCalcSpec?.status === "provisional") warnings.push({
                    level: "info", kind: "provisional", weaponId,
                    message: "この武器効果の一部は暫定仕様で計算しています。"
                });
                if (document.deferredUnknowns?.some((item) => String(item.weaponId) === weaponId)) warnings.push({
                    level: "warn", weaponId,
                    message: weapon.pendingResultMessageJa || `${weapon.nameJa || "この武器"}のHP由来ATK補正は仕様確認中です。表示ダメージには確定済み効果のみ反映し、ATK部分は適用していません。`
                });
            });
        });
        return summary;
    }

    function validateCalcData(data) {
        const warnings = [];
        (window.GenshinDataContract?.validateManifest(data.dataManifest) || []).forEach((message) => {
            warnings.push({ level: "warn", message });
        });
        validateTalentScalings(data.talentScalings, warnings);
        walkModifiers(data.talentModifiers, warnings, "talentModifiers", {
            talentScalings: data.talentScalings,
            talentEffectRegistry: data.talentEffectRegistry
        });
        walkModifiers(data.weaponModifiers, warnings, "weaponModifiers");
        validateWeaponEffectRegistry(data.weaponEffectRegistry, data.weaponModifiers, warnings);
        walkModifiers(data.artifactSetModifiers, warnings, "artifactSetModifiers");
        walkModifiers(data.constellationModifiers, warnings, "constellationModifiers");
        validateAttackModeRules(data.attackModeRules, warnings);
        if (warnings.length) {
            console.warn(`[genshin-calc-validate] ${warnings.length}件の確認事項があります。`, warnings.slice(0, 10));
        }
        return warnings;
    }

    async function loadGenshinCalcData() {
        if (cache) return cache;
        const warnings = [];
        const entries = await Promise.all(
            Object.entries({ ...CALC_PATHS, ...DISPLAY_DATA_PATHS, ...PROVISIONAL_70_PATHS, ...PROVISIONAL_71_PATHS, ...PROVISIONAL_72_PATHS, ...PROVISIONAL_73_PATHS }).map(async ([key, path]) => [key, await fetchJson(key, path, warnings)])
        );
        const data = Object.fromEntries(entries);
        data.provisionalRuntimeSummary = applyProvisional70Data(data, [
            data.provisional70TravelerCryo,
            data.provisional70Characters,
            data.provisional70Weapons,
            data.provisional70StellarSwirl
        ], warnings);
        data.provisional71RuntimeSummary = applyProvisional71Data(data, [data.provisional71Vesna, data.provisional71Vodyanitsa, data.provisional71WeaponsBatch1, data.provisional71Weapon14524, data.provisional71WeaponsBatch2], warnings);
        data.provisional72RuntimeSummary = applyProvisional70Data(data, [data.provisional72Mitya, data.provisional72Valeriy, data.provisional72Weapon14525], warnings, "7.2");
        data.provisional73RuntimeSummary = applyProvisional70Data(data, Object.keys(PROVISIONAL_73_PATHS).map((key) => data[key]), warnings, "7.3");
        data.canonicalRuntimeSummary = applyCanonicalRuntime(data, data.canonicalRuntime, warnings, data.versionBaseline, data.upstreamVersionHead);
        data.warnings = warnings.concat(validateCalcData(data));
        cache = data;
        return cache;
    }

    window.GenshinCalcData = {
        loadGenshinCalcData,
        validateCalcData,
        applyCanonicalRuntime,
        applyProvisional70Data,
        applyProvisional71Data,
        assessCanonicalVersionAvailability,
        canonicalTargetArray,
        behaviorConditionMatches,
        resolveBehaviorModifiers,
        talentModifierRepresentedByScalings
    };
})();
