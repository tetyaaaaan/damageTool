(function () {
    "use strict";

    const PARTY_TARGET_RULES = Object.freeze({
        self: { appliesToMain: false, label: "発動者自身" },
        team: { appliesToMain: true, label: "チーム全員" },
        activeCharacter: { appliesToMain: true, label: "フィールド上キャラ" },
        otherPartyMembers: { appliesToMain: true, label: "発動者以外のチームメンバー" },
        enemy: { appliesToMain: true, label: "敵" },
        ambiguous: { appliesToMain: false, label: "対象の確認が必要" }
    });

    const TEAM_PATTERN = /チーム(?:内|中|全員)|チームメンバー|チーム内キャラクター|周囲のキャラクター全員|付近のキャラクター全員/;
    const OTHER_PATTERN = /自身を除く|発動者以外|装備者以外|他のキャラクター|他キャラクター/;
    const ACTIVE_PATTERN = /出場キャラクター|フィールド上(?:にいる)?キャラクター|エリア内のキャラクター|領域内のキャラクター|拾うと/;
    const ENEMY_PATTERN = /敵の(?:元素|物理|全元素)?耐性|敵の防御|敵が受けるダメージ|敵に.*デバフ|受けるダメージ.*アップ/;
    const SELF_PATTERN = /自身の|自分の|発動者の|装備者の/;

    function normalizeText(value) {
        return String(value || "").replace(/\s+/g, " ").trim();
    }

    function normalizeElement(value) {
        const key = String(value || "").trim().toLowerCase();
        return ({ "炎": "pyro", pyro: "pyro", "水": "hydro", hydro: "hydro", "風": "anemo", anemo: "anemo", "雷": "electro", electro: "electro", "草": "dendro", dendro: "dendro", "氷": "cryo", cryo: "cryo", "岩": "geo", geo: "geo" })[key] || key;
    }

    function inferTargetOwner(modifier, description = "") {
        if (PARTY_TARGET_RULES[modifier?.targetOwner]) {
            return { owner: modifier.targetOwner, confidence: "explicit" };
        }
        if (PARTY_TARGET_RULES[modifier?.target]) {
            return { owner: modifier.target, confidence: "explicit" };
        }
        const text = normalizeText([modifier?.sourceText, description].filter(Boolean).join(" "));
        if (OTHER_PATTERN.test(text)) return { owner: "otherPartyMembers", confidence: "text" };
        if (ACTIVE_PATTERN.test(text)) return { owner: "activeCharacter", confidence: "text" };
        if (ENEMY_PATTERN.test(text)) return { owner: "enemy", confidence: "text" };
        if (TEAM_PATTERN.test(text)) {
            if (SELF_PATTERN.test(text) && !/チーム全員|チーム内の全て/.test(text)) {
                return { owner: "ambiguous", confidence: "mixedText" };
            }
            return { owner: "team", confidence: "text" };
        }
        return { owner: "self", confidence: "default" };
    }

    function targetAppliesToMain(owner) {
        return Boolean(PARTY_TARGET_RULES[owner]?.appliesToMain);
    }

    function talentDescription(calcData, characterId, sourceId) {
        const talents = calcData.characterTalents?.[characterId] || {};
        const normalized = String(sourceId || "").replace(/_/g, "");
        if (normalized === "combat1") return talents.normalAttack?.normalDescriptionJa || "";
        if (normalized === "combat2") return talents.skill?.descriptionJa || "";
        if (normalized === "combat3") return talents.burst?.descriptionJa || "";
        const passives = talents.passives || [];
        return passives.find((passive) => String(passive.sourceId || "").replace(/_/g, "") === normalized)?.descriptionJa || "";
    }

    function talentName(calcData, characterId, sourceId) {
        const talents = calcData.characterTalents?.[characterId] || {};
        const normalized = String(sourceId || "").replace(/_/g, "");
        if (normalized === "combat1") return talents.normalAttack?.nameJa || "通常攻撃";
        if (normalized === "combat2") return talents.skill?.nameJa || "元素スキル";
        if (normalized === "combat3") return talents.burst?.nameJa || "元素爆発";
        const passives = talents.passives || [];
        return passives.find((passive) => String(passive.sourceId || "").replace(/_/g, "") === normalized)?.nameJa || "固有天賦";
    }

    function candidateKey(member, kind, sourceId, modifier, modifierIndex) {
        const modifierId = modifier?.id || `index-${modifierIndex}`;
        return `party:${member.slot}:${member.characterId}:${kind}:${sourceId}:${modifierId}`;
    }

    function candidateToggleKey(member, sourceKind, sourceId, modifier, key) {
        const groupId = modifier?.conditionGroupId || modifier?.effectGroupId;
        return groupId
            ? `party:${member.slot}:${member.characterId}:group:${groupId}`
            : key;
    }

    function dedupeKey(candidate) {
        const modifier = candidate.modifier || {};
        const effect = modifier.effectGroupId || modifier.id || candidate.key;
        const targets = [...(modifier.applyTo || [])].sort().join(",");
        return `${candidate.member.characterId}:${candidate.sourceKind}:${candidate.sourceId}:${effect}:${modifier.category || ""}:${targets}`;
    }

    function providerStatRequirements(modifier, description) {
        const requirements = new Set();
        if (["self", "provider", "selfOrProvider"].includes(modifier?.reference?.source) && modifier?.reference?.stat) requirements.add(modifier.reference.stat);
        if (["statConversion", "scalingBonus"].includes(modifier?.category) && (modifier?.reference?.stat || modifier?.referenceStat)) {
            requirements.add(modifier.reference?.stat || modifier.referenceStat);
        }
        const text = normalizeText(description);
        if (/基礎攻撃力(?:の数値)?(?:を基に|を基準|の\d|\d+%)/.test(text)) requirements.add("baseAtk");
        if (/HP上限(?:の数値)?(?:を基に|を基準|の\d|1につき)/.test(text)) requirements.add("hp");
        if (/防御力(?:の数値)?(?:を基に|を基準|の\d|1につき)/.test(text)) requirements.add("def");
        if (/元素熟知(?:の数値)?(?:を基に|を基準|の\d|1につき)/.test(text)) requirements.add("elementalMastery");
        return [...requirements];
    }

    function descriptionNeedsDynamicInput(description, modifier) {
        if (modifier?.dynamicInputResolved) return false;
        if (/テンション|願力|層数|スタック|ポイントにつき|1ポイント|元素エネルギーを基準|キャラクター数|人数/.test(description)) return true;
        return /変換率/.test(String(modifier?.valueSource?.label || ""));
    }

    function targetBaseStatRequirement(modifier, context) {
        if (modifier?.category !== "statBonus" || modifier?.unit !== "percent") return null;
        const percentTarget = (modifier.applyTo || []).find((target) => ["atkPercent", "hpPercent", "defPercent"].includes(target));
        if (!percentTarget) return null;
        const baseStat = {
            atkPercent: "baseAtk",
            hpPercent: "baseHp",
            defPercent: "baseDef"
        }[percentTarget];
        return Number(context.stats?.[baseStat]) > 0 ? null : baseStat;
    }

    function automaticCondition(modifier) {
        return ["always", "constellationUnlocked"].includes(modifier?.condition || "always");
    }

    function constellationScaledMaximum(stack, constellation) {
        const entries = Object.entries(stack?.maxByConstellation || {})
            .map(([level, value]) => [Number(level), Number(value)])
            .filter(([level, value]) => Number.isFinite(level) && Number.isFinite(value) && level <= Number(constellation || 0))
            .sort((left, right) => right[0] - left[0]);
        return entries[0]?.[1] ?? stack?.max;
    }

    // Opt-in provider references resolve conditional stats locally, without recipient buffs or party recursion.
    function providerConditionalStats(calcData, context, member, excludedModifierId) {
        const engine = window.GenshinCalcEngine;
        if (!engine?.collectActiveModifiers || !engine?.buildEffectiveStats) return member.stats || {};
        const uiState = { conditionByModifier: {}, checkboxByModifier: {}, stackByModifier: {}, toggleByModifier: {} };
        const prefix = `party:${member.slot}:${member.characterId}:group:`;
        const groupKeys = new Set([
            ...Object.keys(context.party?.conditionStates || {}),
            ...Object.keys(member.buffStates || {})
        ]);
        groupKeys.forEach((key) => {
            if (!key.startsWith(prefix)) return;
            const ownKey = `character:${member.characterId}:group:${key.slice(prefix.length)}`;
            const state = context.party?.conditionStates?.[key];
            if (state) uiState.conditionByModifier[ownKey] = { ...state };
            if (Object.hasOwn(member.buffStates || {}, key)) uiState.checkboxByModifier[ownKey] = member.buffStates[key] === true;
        });
        const providerContext = {
            ...context, characterId: member.characterId, characterInfo: calcData.characters?.[member.characterId] || {},
            characterElement: member.element || calcData.characters?.[member.characterId]?.element || '',
            constellation: member.constellation, talentLevels: member.talentLevels,
            weaponId: member.equipment?.weaponId || '', refinement: member.equipment?.refinement || 1,
            artifactSetIds: member.equipment?.artifactSetIds || [], artifactSetMode: member.equipment?.artifactSetMode || 'none',
            stats: { ...(member.stats || {}) }, effectiveStats: undefined,
            party: { members: [] }, uiState,
            manualInputs: { ...context.manualInputs, providerStats: { ...(member.stats || {}) } }
        };
        const localModifiers = (calcData.talentModifiers?.[member.characterId]?.passives || []).flatMap((talent) =>
            (talent.modifiers || []).map((modifier) => ({ modifier, source: `talent:${talent.sourceId}` })));
        localModifiers.push(...Object.entries(calcData.constellationModifiers?.[member.characterId]?.constellations || {})
            .flatMap(([level, modifiers]) => Number(level) <= Number(member.constellation || 0)
                ? modifiers.map((modifier) => ({ modifier, source: `constellation:C${level}` })) : []));
        const weaponId = member.equipment?.weaponId || "";
        const weaponModifiers = calcData.weaponModifiers?.[weaponId]?.modifiers || [];
        weaponModifiers.forEach((modifier) => localModifiers.push({
            modifier: engine.normalizeWeaponModifier(modifier, weaponModifiers, calcData.weaponEffectRegistry?.weapons?.[weaponId] || {}),
            source: `weapon:${weaponId}`
        }));
        localModifiers.forEach(({ modifier, source }) => {
            const state = uiState.conditionByModifier[`character:${member.characterId}:group:${modifier.conditionGroupId}`];
            if (!state) return;
            const key = window.GenshinModifierAnalyzer.modifierStateKey(modifier, source);
            uiState.conditionByModifier[key] = { ...state, enabled: state.enabled ?? (Number(state.stack) > 0 || (state.option !== undefined && state.option !== 'inactive')) };
        });
        const collected = engine.collectActiveModifiers(calcData, providerContext);
        const applied = collected.applied.filter(({ modifier }) => modifier.id !== excludedModifierId);
        return engine.buildEffectiveStats(providerContext, { applied }).effectiveStats;
    }

    function buildCandidate({ calcData, context, member, sourceKind, sourceId, modifier, modifierIndex, description, sourceName }) {
        const requiredProviderStats = providerStatRequirements(modifier, description);
        const memberStats = { ...(modifier.reference?.includeProviderConditionalStats
            ? providerConditionalStats(calcData, context, member, modifier.id) : member.stats || {}) };
        const usesProviderStats = requiredProviderStats.length > 0;
        const providerContext = {
            ...context,
            activeCharacterElement: context.activeCharacterElement || context.characterElement
                || calcData.characters?.[context.characterId]?.element
                || context.party?.members?.find((item) => Number(item?.slot) === 1)?.element
                || "",
            characterId: member.characterId,
            characterElement: member.element || "",
            constellation: member.constellation,
            refinement: member.equipment?.refinement || 1,
            talentLevels: member.talentLevels || { normal: 10, skill: 10, burst: 10 },
            stats: usesProviderStats ? { ...context.stats, ...memberStats } : context.stats,
            effectiveStats: undefined,
            manualInputs: { ...(context.manualInputs || {}), providerStats: memberStats }
        };
        const normalizeSource = sourceKind === "talent"
            ? `talent:${sourceId}`
            : sourceKind === "artifact"
                ? `artifact${sourceId}`
                : `constellation:C${sourceId}`;
        const normalized = sourceKind === "talent" && window.GenshinCalcEngine?.normalizeTalentStateModifier
            ? window.GenshinCalcEngine.normalizeTalentStateModifier(modifier, normalizeSource, calcData, providerContext, modifierIndex)
            : sourceKind === "artifact" && window.GenshinCalcEngine?.normalizeArtifactModifier
                ? window.GenshinCalcEngine.normalizeArtifactModifier(modifier, normalizeSource, providerContext)
                : modifier;
        const stackMaximum = constellationScaledMaximum(normalized?.stack, member.constellation);
        const normalizedStack = normalized?.stack
            ? { ...normalized.stack, ...(Number.isFinite(Number(stackMaximum)) ? { max: Number(stackMaximum) } : {}) }
            : normalized?.stack;
        const resourceInput = normalized?.partyResourceInput ? {
            type: "stack",
            label: `${normalized.resource.nameJa || normalized.resource.id}の現在層数`,
            min: normalizedStack?.min ?? 0,
            max: normalizedStack?.max ?? normalized.resource.max,
            unit: "層"
        } : null;
        const normalizedConditionInput = resourceInput || (normalized?.conditionInput
            ? {
                ...normalized.conditionInput,
                ...(normalized.conditionInput.type === "option" ? {
                    options: window.GenshinModifierAnalyzer.conditionOptionsAtConstellation(normalized.conditionInput.options, member.constellation)
                } : {}),
                ...(normalized.conditionInput.type === "stack" && Number.isFinite(Number(stackMaximum))
                    ? { max: Number(stackMaximum) }
                    : {})
            }
            : normalized?.conditionInput);
        const ownerOverride = Object.entries(normalized?.targetOwnerByConstellation || {})
            .filter(([level]) => Number(level) <= Number(member.constellation || 0))
            .sort(([left], [right]) => Number(right) - Number(left))[0]?.[1];
        const target = inferTargetOwner(ownerOverride ? { ...normalized, targetOwner: ownerOverride } : normalized, description);
        const partyModifier = {
            ...normalized,
            ...(normalizedStack ? { stack: normalizedStack } : {}),
            ...(normalizedConditionInput ? { conditionInput: normalizedConditionInput } : {}),
            ...(resourceInput ? { conditionInputActivates: true } : {}),
            partySource: true,
            partySourceKind: sourceKind,
            partySourceName: normalized?.effectLabel || sourceName,
            partyProviderName: member.nameJa || `メンバー${member.slot}`,
            partyProviderSlot: member.slot,
            partyProviderElement: member.element || "",
            targetOwner: target.owner,
            auditDisposition: normalized?.auditDisposition === "sourceContextRequired" ? undefined : normalized?.auditDisposition,
            uidHandling: normalized?.uidHandling === "displayOnly" ? "displayOnly" : "conditional"
        };
        const key = candidateKey(member, sourceKind, sourceId, normalized, modifierIndex);
        const toggleKey = candidateToggleKey(member, sourceKind, sourceId, partyModifier, key);
        const source = `party:${member.slot}:${member.characterId}:${sourceKind}:${sourceId}`;
        const sharedInputKind = partyModifier.conditionInput?.type;
        const sharedInputValue = sharedInputKind
            ? (context.party?.conditionStates?.[toggleKey]?.[sharedInputKind]
                ?? context.uiState?.conditionByModifier?.[toggleKey]?.[sharedInputKind])
            : undefined;
        if (sharedInputValue !== "" && sharedInputValue !== null && sharedInputValue !== undefined) {
            partyModifier.dynamicInputResolved = true;
        }
        if (resourceInput && partyModifier.dynamicInputResolved && Number.isFinite(Number(sharedInputValue))) {
            const analyzer = window.GenshinModifierAnalyzer;
            const stack = Math.min(resourceInput.max, Math.max(resourceInput.min, Number(sharedInputValue)));
            const resourceKey = analyzer.resourceStateKey(partyModifier, source, providerContext);
            const conditionKey = analyzer.modifierStateKey(partyModifier, source);
            providerContext.manualInputs.resourceStates = { ...context.manualInputs?.resourceStates, [resourceKey]: stack };
            providerContext.uiState = {
                ...context.uiState,
                conditionByModifier: { ...context.uiState?.conditionByModifier, [conditionKey]: { stack } }
            };
        }
        const isAutomatic = automaticCondition(normalized);
        const conditionInputActivates = partyModifier.conditionInputActivates === true
            && (sharedInputKind === "option"
                ? !["", "none", "inactive", "off"].includes(String(sharedInputValue ?? "").toLowerCase())
                : Number(sharedInputValue) > 0);
        let enabled = isAutomatic || conditionInputActivates || member.buffStates?.[toggleKey] === true || member.buffStates?.[key] === true;
        const relevant = target.owner !== "self" || target.confidence !== "default";
        const targetElement = normalizeElement(calcData.characters?.[context.characterId]?.element || context.party?.members?.find((item) => item.slot === 1)?.element);
        const requiredTargetElement = normalizeElement(partyModifier.requiredTargetElement);
        const allowedTargetElements = partyModifier.target?.partyElements;
        const partyTargetCharacterIds = Array.isArray(partyModifier.partyTargetCharacterIds)
            ? partyModifier.partyTargetCharacterIds.map(String)
            : [];
        const missingProviderStats = requiredProviderStats.filter((stat) => {
            const raw = memberStats[stat];
            const value = Number(raw);
            const allowsZero = normalized.reference?.allowZero === true && normalized.reference.stat === stat;
            return raw === undefined || raw === null || raw === "" || !Number.isFinite(value) || (allowsZero ? value < 0 : value <= 0);
        });
        let status = "ready";
        let reason = "";
        if (target.owner === "self" || !relevant
            || (target.owner === "otherPartyMembers" && String(member.characterId) === String(context.characterId))) {
            status = "selfOnly";
            reason = "発動者自身だけが対象のため、メインキャラへは適用しません。";
        } else if (context.reactionParticipantEvaluation && target.owner === "activeCharacter" && !context.reactionRecipientOnField) {
            status = "notApplicable"; reason = "フィールド上のキャラクターだけが対象です。";
        } else if (window.GenshinCalcEngine?.modifierRecipientMatches?.(partyModifier, calcData, context, member.characterId) === false) {
            status = "notApplicable";
            reason = "現在の出場キャラクターによる適用対象外です。";
        } else if (!targetAppliesToMain(target.owner)) {
            status = "ambiguous";
            reason = "対象を安全に特定できないため、計算へは適用しません。";
        } else if (requiredTargetElement && requiredTargetElement !== targetElement) {
            status = "notApplicable";
            reason = `対象キャラの元素が${partyModifier.requiredTargetElement}元素ではないため適用しません。`;
        } else if (Array.isArray(allowedTargetElements) && !allowedTargetElements.map(normalizeElement).includes(targetElement)) {
            status = "notApplicable";
            reason = "対象キャラクターの元素が一致しません。";
        } else if (partyTargetCharacterIds.length && !partyTargetCharacterIds.includes(String(context.characterId || ""))) {
            status = "notApplicable";
            reason = "対象キャラがこの効果の対象ではないため適用しません。";
        } else if (missingProviderStats.length > 0) {
            status = "missingProviderStats";
            reason = `発動者の${missingProviderStats.map(stat => ({ hp:"HP上限", baseHp:"基礎HP", atk:"攻撃力", baseAtk:"基礎攻撃力", def:"防御力", elementalMastery:"元素熟知", energyRecharge:"元素チャージ効率" })[stat] || "参照ステータス").join("・")}が必要なため、現在は表示のみです。`;
        } else if (descriptionNeedsDynamicInput(description, partyModifier)) {
            status = "missingInput";
            reason = "効果量を決める段階・ポイント・人数の入力が必要なため、現在は表示のみです。";
        } else if (targetBaseStatRequirement(partyModifier, context)) {
            status = "missingInput";
            reason = "対象キャラの基礎ステータスが未入力のため、現在は表示のみです。";
        } else if (!enabled) {
            status = "off";
            reason = "発動条件がOFFです。";
        }
        const analysis = window.GenshinModifierAnalyzer?.analyzeModifier?.({
            modifier: partyModifier,
            source,
            context: resourceInput ? providerContext : context
        }) || null;
        if (partyModifier.reflectedInManualStat && status === "ready" && analysis?.inputStatus === "includedInInput") {
            status = "reflected";
            reason = analysis.inputReason;
        }
        const optionState = context.party?.conditionStates?.[toggleKey]
            || context.uiState?.conditionByModifier?.[analysis?.conditionStateKey];
        const optionUnavailable = (normalized.conditionInput?.options || []).some((option) =>
            option?.minimumConstellation && String(option.value) === String(optionState?.option)
            && Number(member.constellation || 0) < Number(option.minimumConstellation));
        const optionMatches = !optionUnavailable && (Array.isArray(partyModifier.conditionOptionValues)
            ? partyModifier.conditionOptionValues.map(String).includes(String(optionState?.option))
            : partyModifier.conditionOptionValue === undefined
                || String(optionState?.option) === String(partyModifier.conditionOptionValue));
        if (!optionMatches) {
            enabled = false;
            if (status === "ready") {
                status = "off";
                reason = "発動条件がOFFです。";
            }
        }
        if (Number.isFinite(Number(partyModifier.minimumConditionStack))
            && (Number(optionState?.stack) || 0) < Number(partyModifier.minimumConditionStack)) {
            enabled = false;
            if (status === "ready") { status = "off"; reason = "必要な層数に達していません。"; }
        }
        if (["ready", "off"].includes(status) && analysis && !analysis.calculable) {
            status = analysis.supportStatus === "missingInput" ? "missingInput" : "displayOnly";
            reason = analysis.reason || "この補正は現在の計算方式では未対応です。";
        }
        let resolvedValue = window.GenshinCalcEngine?.resolveModifierValue
            ? window.GenshinCalcEngine.resolveModifierValue(partyModifier, providerContext, context.uiState || {}, analysis || {})
            : null;
        if (["scalingDamageBonus", "scalingReactionBonus"].includes(analysis?.calculation) && partyModifier.reference?.stat) {
            const referenceValue = Number(providerContext.stats?.[partyModifier.reference.stat]) || 0;
            const refinement = String(providerContext.refinement || 1);
            const ratio = Number(partyModifier.ratioByRefinement?.[refinement]
                ?? partyModifier.ratioByRefinement?.["1"]
                ?? partyModifier.ratio) || 0;
            const maxValue = Number(partyModifier.maxValueByRefinement?.[refinement]
                ?? partyModifier.maxValueByRefinement?.["1"]
                ?? partyModifier.maxValue);
            const calculated = referenceValue / (Number(partyModifier.divisor) || 1) * ratio;
            resolvedValue = Number.isFinite(maxValue)
                ? Math.min(calculated, maxValue)
                : calculated;
        } else if (analysis?.calculation === "scalingAdditiveBaseDamage" && partyModifier.reference?.stat) {
            resolvedValue = window.GenshinCalcEngine.resolveScalingAdditiveBaseDamage(partyModifier, providerContext);
        }
        return {
            key,
            toggleKey,
            source,
            sourceKind,
            sourceId: String(sourceId),
            sourceName: normalized?.effectLabel || sourceName,
            description: normalizeText(description),
            member,
            modifier: partyModifier,
            targetOwner: target.owner,
            targetLabel: PARTY_TARGET_RULES[target.owner]?.label || target.owner,
            targetConfidence: target.confidence,
            automatic: isAutomatic,
            enabled,
            status,
            reason,
            analysis,
            partyConditionStateKey: (partyModifier.conditionGroupId || partyModifier.effectGroupId)
                ? toggleKey
                : analysis?.conditionStateKey,
            resolvedValue,
            providerContext
        };
    }

    function weaponDescription(calcData, weaponId) {
        return normalizeText(calcData.weaponEffects?.[weaponId]?.effectTextTemplate || "");
    }

    function weaponEffectName(calcData, weaponId) {
        return calcData.weaponEffects?.[weaponId]?.effectNameJa || calcData.weapons?.[weaponId]?.nameJa || "武器効果";
    }

    function artifactDescription(calcData, setId, pieceCount) {
        const effect = calcData.artifactSetEffects?.[setId] || {};
        return normalizeText(pieceCount === 4 ? effect.fourPieceEffect : effect.twoPieceEffect);
    }

    function artifactEffectName(calcData, setId, pieceCount) {
        const name = calcData.artifactSets?.[setId]?.nameJa || `聖遺物ID ${setId}`;
        return `${name} ${pieceCount}セット効果`;
    }

    function stackingDescriptor(candidate) {
        const modifier = candidate.modifier || {};
        if (modifier.stackingGroup) return { group: String(modifier.stackingGroup), rule: modifier.stackingRule || "max" };
        const description = candidate.description || modifier.sourceText || "";
        const targets = [...(modifier.applyTo || [])].sort().join(",");
        if (/千年の大楽章/.test(description) && /同種類の効果は重ね掛け不可/.test(description)) {
            return { group: `millennial:${modifier.category}:${targets}`, rule: "max" };
        }
        if (/同名効果.*(?:重ね掛け|重複).*(?:不可|できない)|同名の効果.*同時に.*1つ/.test(description)) {
            return { group: `same-effect:${candidate.sourceKind}:${candidate.sourceId}:${modifier.category}:${targets}`, rule: "max" };
        }
        return null;
    }

    function applyStackingRules(candidates) {
        const accepted = [];
        const indexByGroup = new Map();
        candidates.forEach((candidate) => {
            const descriptor = stackingDescriptor(candidate);
            if (!descriptor) {
                accepted.push(candidate);
                return;
            }
            const previousIndex = indexByGroup.get(descriptor.group);
            if (previousIndex === undefined) {
                indexByGroup.set(descriptor.group, accepted.length);
                accepted.push(candidate);
                return;
            }
            const previous = accepted[previousIndex];
            const replace = descriptor.rule === "refresh"
                || (descriptor.rule === "max" && Number(candidate.resolvedValue) > Number(previous.resolvedValue));
            const rejected = replace ? previous : candidate;
            rejected.status = "duplicate";
            rejected.reason = "同種類の効果は重ね掛けできないため、効果量が高い方だけを適用します。";
            if (replace) accepted[previousIndex] = candidate;
        });
        return accepted;
    }

    const VODY_ACTION_FIELDS = Object.freeze({
        skill: { label: '元素スキル', options: [['inactive','未使用'],['active','使用済み']] },
        heals: { label: '現在の経過状態', options: [['0','発動直後'],['1','回復1回後'],['2','回復2回後'],['3','回復3回以上']] },
        qualifyingHeals: { label: 'HP40%以上のキャラを回復した回数', options: [['0','0回'],['1','1回'],['2','2回'],['3','3回以上']] },
        skillHit: { label: 'スキル発動時の攻撃が敵に命中', options: [['no','いいえ'],['yes','はい']] },
        hornHit: { label: '角笛の攻撃が敵に命中', options: [['no','いいえ'],['yes','はい']] },
        freezeSwirl: { label: '凍結／星拡散を起こした後5秒以内', options: [['no','いいえ'],['yes','はい']] },
        meteor: { label: '流星の嵐と支援の状態', options: [['none','流星の嵐なし／起爆後6秒超（水・氷支援）'],['generated','存在中・生成6秒以内（星拡散支援＋風耐性低下）'],['present','存在中・生成6秒超（星拡散支援）'],['recent','起爆後5秒以内（星拡散支援＋風耐性低下）'],['late','起爆後5～6秒（水・氷支援＋風耐性低下）']] },
        recipient: { label: '計算するキャラの配置', options: [['active','フィールド上'],['offField','待機中']] }
    });
    function vodyActionKey(member, field) { return `party:${member.slot}:10000140:actions:${field}`; }
    function vodyProviderActions(context, member) {
        const states = context.party?.conditionStates || {};
        const group = name => states[`party:${member.slot}:10000140:group:${name}`] || {};
        const mead = String(group('provisional71_w14524_mead_state').option || 'inactive');
        const count = ({ one:1,two:2,three:3,boostedOne:1,boostedTwo:2,boostedThree:3 })[mead] || 0;
        const c4 = Math.min(3,Math.max(0,Number(group('vodyanitsa_c4_state').stack)||0));
        const healed = Math.max(count,c4,group('vodyanitsa_c1_heal').option === 'active' ? 1:0);
        const a4 = String(group('vodyanitsa_a4_state').option || 'inactive');
        const legacy = {
            skill: group('vodyanitsa_song_state').option === 'active' || healed || a4 !== 'inactive' || group('vodyanitsa_skill_hit').option === 'active' ? 'active':'inactive',
            heals:String(healed), qualifyingHeals:String(c4),
            skillHit: group('vodyanitsa_skill_hit').option === 'active' ? 'yes':'no',
            hornHit: ['voice','meteorstorm'].includes(group('vodyanitsa_c2_variant').option) ? 'yes':'no',
            freezeSwirl: mead.startsWith('boosted') ? 'yes':'no',
            meteor: a4.endsWith('Swirl') || group('vodyanitsa_c2_variant').option === 'meteorstorm' ? 'recent' : group('vodyanitsa_a1_meteorstorm').option === 'active' ? 'late':'none',
            recipient: a4.startsWith('chorus') ? 'offField':'active'
        };
        const result = {};
        for (const [field, spec] of Object.entries(VODY_ACTION_FIELDS)) {
            const value = String(states[vodyActionKey(member,field)]?.option ?? legacy[field]);
            result[field] = spec.options.some(([key])=>key===value) ? value : spec.options[0][0];
        }
        result.qualifyingHeals = String(Math.min(Number(result.heals),Number(result.qualifyingHeals)));
        return result;
    }
    function deriveVodyProviderConditions(context, member) {
        if (String(member.characterId) !== '10000140') return;
        const states = context.party.conditionStates || {};
        // Older saved requests retain their explicit conditions until the user edits an action.
        if (!Object.keys(VODY_ACTION_FIELDS).some(field=>Object.hasOwn(states,vodyActionKey(member,field)))) return;
        const a = vodyProviderActions(context,member), used = a.skill === 'active';
        const heals = used ? Number(a.heals) : 0;
        const storm = used && ['generated','present','recent'].includes(a.meteor);
        const set = (group,value,kind='option') => {
            const key = `party:${member.slot}:10000140:group:${group}`;
            const enabled = kind === 'stack' ? value>0 : value !== 'inactive';
            states[key] = { [kind]:value, enabled };
            member.buffStates ||= {}; member.buffStates[key] = enabled;
        };
        context.party.conditionStates = states;
        set('vodyanitsa_song_state',used?'active':'inactive');
        set('vodyanitsa_skill_hit',used && (a.skillHit==='yes'||a.hornHit==='yes')?'active':'inactive');
        set('vodyanitsa_a1_meteorstorm',used && ['generated','recent','late'].includes(a.meteor)?'active':'inactive');
        set('vodyanitsa_a4_state',used ? (a.recipient==='active'?'lead':'chorus')+(storm?'Swirl':'Talent'):'inactive');
        set('vodyanitsa_c1_heal',heals>0?'active':'inactive');
        set('vodyanitsa_c2_variant',used && a.hornHit==='yes' ? (storm?'meteorstorm':'voice'):'inactive');
        set('vodyanitsa_c4_state',Math.min(heals,Number(a.qualifyingHeals)),'stack');
        const meadOptions = a.freezeSwirl === 'yes'
            ? ['inactive','boostedOne','boostedTwo','boostedThree'] : ['inactive','one','two','three'];
        set('provisional71_w14524_mead_state',meadOptions[heals]);
    }

    // Reuse the ordinary recipient collector, with the original party/provider slots intact.
    function createReactionRecipientContext(calcData, context, member, baseOverrides = {}) {
        const recipient = JSON.parse(JSON.stringify(context));
        const originalUi = recipient.uiState || {};
        const main = recipient.party.members.find(item => Number(item.slot) === 1);
        if (main) {
            Object.assign(main, { characterId: context.characterId, level: context.characterLevel,
                constellation: context.constellation, talentLevels: context.talentLevels,
                stats: { ...context.stats }, equipment: { weaponId: context.weaponId, refinement: context.refinement,
                    artifactSetIds: context.artifactSetIds, artifactSetMode: context.artifactSetMode } });
        }
        recipient.reactionRecipientOnField = member.combatState?.onField === true;
        recipient.activeCharacterElement = context.activeCharacterElement || context.characterElement;
        recipient.reactionParticipantEvaluation = true;
        recipient.party.conditionStates ||= {};
        recipient.uiState = { conditionByModifier: {}, checkboxByModifier: {}, stackByModifier: {}, toggleByModifier: {},
            enableCharacterCondition: false, enableWeaponLowHpCondition: false, enableConstellation: Number(member.constellation) > 0 };
        const records = provider => {
            const result = [];
            (calcData.talentModifiers?.[provider.characterId]?.passives || []).forEach(passive =>
                (passive.modifiers || []).forEach((modifier, index) => result.push({ modifier, index, kind:'talent', id:passive.sourceId, source:`talent:${passive.sourceId}` })));
            Object.entries(calcData.constellationModifiers?.[provider.characterId]?.constellations || {}).forEach(([level, modifiers]) => {
                if (Number(level) <= Number(provider.constellation || 0)) modifiers.forEach((modifier,index) => result.push({ modifier,index,kind:'constellation',id:level,source:`constellation:C${level}` }));
            });
            const weaponId = provider.equipment?.weaponId || '';
            (calcData.weaponModifiers?.[weaponId]?.modifiers || []).forEach((modifier,index) => result.push({modifier,index,kind:'weapon',id:weaponId,source:`weapon:${weaponId}`}));
            (provider.equipment?.artifactSetIds || []).forEach((id,index) => {
                [2,4].forEach(pieces => {
                    if (pieces === 4 && (index !== 0 || provider.equipment?.artifactSetMode !== '4pc')) return;
                    (calcData.artifactSetModifiers?.[id]?.[pieces === 2 ? 'twoPiece':'fourPiece'] || []).forEach((modifier,index) => result.push({modifier,index,kind:'artifact',id:`${pieces}:${id}`,source:`artifact${pieces}:${id}`}));
                });
            });
            return result;
        };
        if (main) records(main).forEach(({modifier,index,kind,id,source}) => {
            const localKey = window.GenshinModifierAnalyzer.modifierStateKey(modifier, source);
            const groupKey = `character:${main.characterId}:group:${modifier.conditionGroupId}`;
            const state = originalUi.conditionByModifier?.[localKey] || originalUi.conditionByModifier?.[groupKey];
            const key = candidateToggleKey(main,kind,id,modifier,candidateKey(main,kind,id,modifier,index));
            // A main provider's original condition state remains the authority.
            const enabled = state ? state.enabled : window.GenshinCalcConditions.evaluateModifierCondition({modifier,source,context,calcData}).enabled;
            main.buffStates ||= {}; main.buffStates[key] = Boolean(enabled);
            if (state) recipient.party.conditionStates[key] = { ...state };
        });
        recipient.party.members.forEach(provider => {
            if (String(provider.characterId) === '10000140') {
                const actions = vodyProviderActions(recipient,provider);
                Object.entries(actions).forEach(([field,value]) => {
                    recipient.party.conditionStates[vodyActionKey(provider,field)] = {option: field === 'recipient' ? (recipient.reactionRecipientOnField ? 'active':'offField') : value};
                });
                deriveVodyProviderConditions(recipient,provider);
            }
        });
        const own = recipient.party.members.find(item => Number(item.slot) === Number(member.slot));
        records(own).forEach(({modifier,index,kind,id,source}) => {
            const key = candidateToggleKey(own,kind,id,modifier,candidateKey(own,kind,id,modifier,index));
            const state = recipient.party.conditionStates[key];
            if (!state && !Object.hasOwn(own.buffStates || {},key) && automaticCondition(modifier)) return;
            const enabled = state?.enabled ?? own.buffStates?.[key] ?? false;
            const resolved = { ...(state || {}), enabled: state?.enabled ?? (modifier.conditionInputActivates
                ? (state?.option !== undefined ? !['inactive','none','off',''].includes(state.option) : Number(state?.stack) > 0) : enabled) };
            recipient.uiState.conditionByModifier[window.GenshinModifierAnalyzer.modifierStateKey(modifier,source)] = resolved;
            if (modifier.conditionGroupId) recipient.uiState.conditionByModifier[`character:${own.characterId}:group:${modifier.conditionGroupId}`] = resolved;
        });
        Object.assign(recipient, { characterId: member.characterId, characterInfo: calcData.characters?.[member.characterId] || {},
            characterElement: member.element || calcData.characters?.[member.characterId]?.element || '',
            characterLevel: baseOverrides.level ?? member.level, constellation: member.constellation || 0,
            talentLevels: member.talentLevels || {}, weaponId: member.equipment?.weaponId || '',
            refinement: member.equipment?.refinement || 1, artifactSetIds: member.equipment?.artifactSetIds || [],
            artifactSetMode: member.equipment?.artifactSetMode || 'none',
            stats: { ...member.stats }, effectiveStats: undefined, baseStats: undefined, statTrace: undefined,
            inputProvenance: { ...(member.provenance || {}), includesPersistentBonuses: true } });
        ['elementalMastery','critRate','critDamage'].forEach(key => {
            if (Object.hasOwn(baseOverrides,key)) recipient.stats[key] = baseOverrides[key];
        });
        if (Object.hasOwn(baseOverrides, "elementalMastery")) recipient.reactionRecipientHasBaseEmOverride = true;
        recipient.manualInputs = { ...recipient.manualInputs, providerStats: { ...recipient.stats }, reactionContributors: [] };
        return recipient;
    }

    function collectPartyModifierCandidates(calcData, context) {
        const candidates = [];
        const isCurrentRecord = (modifier) => ![
            "supersededByStructuredRecord",
            "supersededDuplicate"
        ].includes(modifier?.auditDisposition);
        const members = (context.party?.members || []).filter((member) => (member.slot > 1 || context.reactionParticipantEvaluation) && member.enabled && member.characterId
            && (!context.reactionParticipantEvaluation || String(member.characterId) !== String(context.characterId)));
        members.forEach((member) => {
            deriveVodyProviderConditions(context, member);
            const passives = calcData.talentModifiers?.[member.characterId]?.passives || [];
            passives.forEach((passive) => {
                const sourceId = passive.sourceId || "unknown";
                const description = talentDescription(calcData, member.characterId, sourceId);
                (passive.modifiers || []).forEach((modifier, modifierIndex) => {
                    if (!isCurrentRecord(modifier)) return;
                    const displaySourceId = modifier.sourceTalent || sourceId;
                    candidates.push(buildCandidate({
                        calcData, context, member, sourceKind: "talent", sourceId, modifier, modifierIndex,
                        description: talentDescription(calcData, member.characterId, displaySourceId) || description,
                        sourceName: talentName(calcData, member.characterId, displaySourceId)
                    }));
                });
            });
            const constellations = calcData.constellationModifiers?.[member.characterId]?.constellations || {};
            for (let level = 1; level <= Number(member.constellation || 0); level += 1) {
                (constellations[String(level)] || []).forEach((modifier, modifierIndex) => {
                    if (!isCurrentRecord(modifier)) return;
                    const description = modifier.sourceText || "";
                    candidates.push(buildCandidate({
                        calcData, context, member, sourceKind: "constellation", sourceId: level,
                        modifier, modifierIndex, description, sourceName: `命ノ星座 C${level}`
                    }));
                });
            }
            const weaponId = String(member.equipment?.weaponId || "");
            const weaponModifiers = calcData.weaponModifiers?.[weaponId]?.modifiers || [];
            if (weaponId) {
                const description = weaponDescription(calcData, weaponId);
                const weaponDefinition = calcData.weaponEffectRegistry?.weapons?.[weaponId] || {};
                weaponModifiers.forEach((modifier, modifierIndex) => {
                    if (!isCurrentRecord(modifier)) return;
                    const normalizedWeapon = window.GenshinCalcEngine?.normalizeWeaponModifier?.(modifier, weaponModifiers, weaponDefinition) || modifier;
                    candidates.push(buildCandidate({
                        calcData, context, member, sourceKind: "weapon", sourceId: weaponId,
                        modifier: normalizedWeapon, modifierIndex, description: normalizedWeapon.sourceText || description,
                        sourceName: weaponEffectName(calcData, weaponId)
                    }));
                });
            }
            const artifactModeValue = String(member.equipment?.artifactSetMode || "none");
            const artifactMode = ["4pc", "2pc2pc", "2pc", "none"].includes(artifactModeValue) ? artifactModeValue : "none";
            (member.equipment?.artifactSetIds || []).forEach((setId, index) => {
                const artifact = calcData.artifactSetModifiers?.[setId];
                const addArtifactCandidates = (pieceCount, modifiers) => {
                    const description = artifactDescription(calcData, setId, pieceCount);
                    modifiers.forEach((modifier, modifierIndex) => {
                        if (!isCurrentRecord(modifier)) return;
                        candidates.push(buildCandidate({
                            calcData, context, member, sourceKind: "artifact", sourceId: `${pieceCount}:${setId}`,
                            modifier, modifierIndex, description: modifier.sourceText || description,
                            sourceName: artifactEffectName(calcData, setId, pieceCount)
                        }));
                    });
                };
                if (artifactMode !== "none") addArtifactCandidates(2, artifact?.twoPiece || []);
                if (artifactMode === "4pc" && index === 0) addArtifactCandidates(4, artifact?.fourPiece || []);
            });
        });

        if (window.GenshinElementalResonance) {
            candidates.push(...window.GenshinElementalResonance.collectResonanceCandidates(context));
        }

        const seen = new Set();
        const deduplicated = candidates.filter((candidate) => {
            if (candidate.status === "selfOnly") return false;
            const key = candidate.sourceKind === "resonance" ? candidate.key : dedupeKey(candidate);
            if (seen.has(key)) {
                candidate.status = "duplicate";
                candidate.reason = "同じ発動元の同一効果をすでに採用しているため、重複適用しません。";
                return false;
            }
            seen.add(key);
            return true;
        });
        const accepted = applyStackingRules(deduplicated);
        const renderedToggleKeys = new Set();
        accepted.forEach((candidate) => {
            if (candidate.modifier?.conditionInputActivates === true) {
                candidate.showToggle = false;
                return;
            }
            if (candidate.automatic || !candidate.toggleKey) return;
            candidate.showToggle = !renderedToggleKeys.has(candidate.toggleKey);
            renderedToggleKeys.add(candidate.toggleKey);
        });
        return accepted;
    }

    function collectApplicablePartyModifiers(calcData, context) {
        return collectPartyModifierCandidates(calcData, context)
            .filter((candidate) => candidate.status === "ready" && candidate.enabled);
    }

    window.GenshinPartyModifiers = {
        PARTY_TARGET_RULES,
        VODY_ACTION_FIELDS, vodyActionKey, vodyProviderActions, deriveVodyProviderConditions,
        inferTargetOwner,
        targetAppliesToMain,
        candidateKey,
        candidateToggleKey,
        dedupeKey,
        providerStatRequirements,
        stackingDescriptor,
        applyStackingRules,
        targetBaseStatRequirement,
        constellationScaledMaximum,
        createReactionRecipientContext,
        collectPartyModifierCandidates,
        collectApplicablePartyModifiers
    };
})();
