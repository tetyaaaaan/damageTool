(function () {
    "use strict";

    const ENGINE_CATEGORIES = new Set([
        "additiveBaseDamage",
        "critBonus",
        "damageBonus",
        "defenseDebuff",
        "defenseIgnore",
        "effectOverride",
        "elementOverride",
        "extraDamage",
        "reactionBonus",
        "reactionBaseDamageBonus",
        "reactionCritBonus",
        "resistanceDebuff",
        "scalingBonus",
        "statBonus",
        "statConversion"
    ]);

    const UID_STATUS = {
        includedInUidStats: "includedInInput",
        includedInUidTalentLevels: "includedInInput",
        manualOnly: "manualOnly",
        displayOnly: "displayOnly",
        special: "unsupported"
    };

    const UID_INPUT_STAT_TARGETS = new Set([
        "atkPercent", "atkFlat", "hpPercent", "hpFlat", "defPercent", "defFlat",
        "elementalMastery", "energyRecharge"
    ]);
    const UID_INPUT_CRIT_TARGETS = new Set(["critRate", "critDamage"]);
    const UID_INPUT_DAMAGE_TARGETS = new Set([
        "pyroDamageBonus", "hydroDamageBonus", "electroDamageBonus", "cryoDamageBonus",
        "anemoDamageBonus", "geoDamageBonus", "dendroDamageBonus", "physicalDamageBonus",
        "allElementDamageBonus", "ownElementDamageBonus"
    ]);
    const UID_DYNAMIC_SOURCE_PATTERN = /(?:時|後|間|毎|状態|以下|以上|につき|1ポイント|1名いるごと|層|影響を受け|付着|命中|消費|解除|獲得|基づき|同じ場合|異なる|チームに|周囲のチーム|シールドが存在|命の契約を有|詠唱|叙唱|間奏曲|継続期間中|この効果により|「[^」]+」効果|元素爆発の会心|落下攻撃の会心|月反応ダメージの会心|さらに.*(?:会心|ダメージ))/;

    const UID_REASON = {
        includedInUidStats: "includedInUidStatsのため未適用",
        includedInUidTalentLevels: "UID天賦Lv反映済みの可能性があるため未適用",
        manualOnly: "manualOnlyのため未適用",
        displayOnly: "displayOnly",
        special: "special未対応"
    };

    function finiteNumber(value) {
        return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
    }

    function valueMapHasFiniteNumber(map) {
        return Object.values(map || {}).some(finiteNumber);
    }

    function hasResolvableValue(modifier) {
        return finiteNumber(modifier?.value)
            || valueMapHasFiniteNumber(modifier?.valueByRefinement)
            || valueMapHasFiniteNumber(modifier?.valueByRefinementPerStack)
            || valueMapHasFiniteNumber(modifier?.valueByLevel)
            || valueMapHasFiniteNumber(modifier?.valueByStack)
            || valueMapHasFiniteNumber(modifier?.valueByCondition)
            || Object.values(modifier?.valueByRefinementByCondition || {}).some(valueMapHasFiniteNumber)
            || finiteNumber(modifier?.valuePerStack)
            || finiteNumber(modifier?.valuePerGeneratedStack)
            || finiteNumber(modifier?.valuePerConsumedStack)
            || finiteNumber(modifier?.valuePerExcessStack)
            || finiteNumber(modifier?.valuePer1000)
            || finiteNumber(modifier?.critRate)
            || finiteNumber(modifier?.critDamage);
    }

    function extraDamageBaseAttackType(modifier) {
        if (["normalAttack", "chargedAttack", "plungingAttack", "skill", "burst"].includes(modifier?.referenceAttackType)) {
            return modifier.referenceAttackType;
        }
        const base = String(modifier?.base || "");
        if (/normalAttack/i.test(base)) return "normalAttack";
        if (/chargedAttack|breakthroughBarb|rebukeVaultingFist/i.test(base)) return "chargedAttack";
        if (/plungingAttack/i.test(base)) return "plungingAttack";
        if (/burst/i.test(base)) return "burst";
        if (/skill/i.test(base)) return "skill";
        const applyTo = modifier?.applyTo || [];
        return ["normalAttack", "chargedAttack", "plungingAttack", "skill", "burst"]
            .find((attackType) => applyTo.includes(attackType)) || "";
    }

    function hasStructuredScaling(modifier) {
        return Array.isArray(modifier?.scalings) && modifier.scalings.some((scaling) => {
            return finiteNumber(scaling?.value)
                || finiteNumber(scaling?.valuePerStack)
                || valueMapHasFiniteNumber(scaling?.valuesByLevel);
        });
    }

    function hasComputableExtraDamage(modifier) {
        if (modifier?.category !== "extraDamage") return false;
        if (hasStructuredScaling(modifier)) return true;
        const looksLikeDamage = /ダメージを与|追加ダメージ|範囲ダメージ|ダメージを与える/
            .test(String(modifier.sourceText || ""));
        if (!looksLikeDamage || !hasResolvableValue(modifier)) return false;
        return Boolean(modifier.reference?.stat || extraDamageBaseAttackType(modifier));
    }

    function hasComputableEffectOverride(modifier) {
        if (modifier?.category !== "effectOverride") return false;
        if (modifier.unit === "percentOfOriginalDamage") {
            return hasResolvableValue(modifier) || finiteNumber(effectOverrideValue(modifier));
        }
        if (modifier.unit === "percentOfOriginalEffect") {
            return modifier.targetEffect === "previousDamageBonusEffects"
                && finiteNumber(modifier.effectMultiplierPercent ?? modifier.value);
        }
        return false;
    }

    function effectOverrideKind(modifier) {
        if (modifier?.unit === "percentOfOriginalDamage") return "damageMultiplier";
        if (modifier?.unit === "percentOfOriginalEffect" && modifier.targetEffect === "previousDamageBonusEffects") {
            return "effectValueMultiplier";
        }
        return "unsupported";
    }

    function effectOverrideValue(modifier) {
        if (modifier?.unit === "percentOfOriginalEffect" && finiteNumber(modifier.effectMultiplierPercent)) {
            return Number(modifier.effectMultiplierPercent);
        }
        return finiteNumber(modifier?.value) ? Number(modifier.value) : modifier?.effectMultiplier;
    }

    function classifyEffectOverride(modifier) {
        if (hasComputableEffectOverride(modifier)) return "calculable";
        if (modifier?.unit === "percentOfOriginalDamage"
            && !hasResolvableValue(modifier)
            && !finiteNumber(modifier.value ?? modifier.effectMultiplier)) {
            return "damageOverrideMissingValue";
        }
        if (modifier?.unit === "percentOfOriginalEffect") return "effectMultiplier";
        const text = String(modifier?.sourceText || "");
        if (/クールタイム|継続時間|回復|シールド|元素エネルギー|攻撃速度|召喚|存在可能|ストック|夜魂|粒子|消費|耐性\+|受けるダメージ-|中断耐性/.test(text)) {
            return "displayOrState";
        }
        if (/元の.*\d+%.*ダメージ|本来の\d+%.*ダメージ|範囲ダメージを与える|ダメージを与える|追加で.*攻撃/.test(text)) {
            return "extraDamageMissingData";
        }
        if (/攻撃力[+-]|会心率|会心ダメージ|受けるダメージがアップ|防御力[-+]|耐性[-+]|ダメージアップ/.test(text)) {
            return "modifierMissingData";
        }
        return "unknown";
    }

    function effectOverrideReason(modifier) {
        const type = classifyEffectOverride(modifier);
        if (type === "damageOverrideMissingValue") return "計算値変更候補ですが、value が未登録です";
        if (type === "effectMultiplier") return "既存効果の倍率変更のため専用処理が必要です";
        if (type === "displayOrState") return "表示・状態管理系の効果のため計算には未適用です";
        if (type === "extraDamageMissingData") return "追加ダメージ候補ですが、倍率データが未登録です";
        if (type === "modifierMissingData") return "バフ/デバフ候補ですが、構造化データが未登録です";
        if (type === "unknown") return "effectOverride の分類が未確認です";
        return "";
    }

    function extraDamageReason(modifier) {
        if (!modifier) return "追加ダメージのデータが不足しています";
        if (!/ダメージを与|追加ダメージ|範囲ダメージ|ダメージを与える/.test(String(modifier.sourceText || ""))) {
            return "追加ダメージ以外の効果として登録されているため未適用です";
        }
        return "追加ダメージの倍率または参照元データが不足しています";
    }

    function referenceInputInfo(modifier, context = {}) {
        if (modifier?.reference?.type === "healingRecorded") {
            const value = context.manualInputs?.recordedHealing;
            return {
                requiredInputs: ["recordedHealing"],
                missingInputs: finiteNumber(value) ? [] : ["recordedHealing"],
                reason: finiteNumber(value) ? "" : "記録治療量の専用入力がありません"
            };
        }
        if (modifier?.reference?.source === "provider") {
            const stat = modifier.reference?.stat || "";
            const key = `providerStats.${stat || "unknown"}`;
            const value = context.manualInputs?.providerStats?.[stat];
            return {
                requiredInputs: [key],
                missingInputs: finiteNumber(value) ? [] : [key],
                reason: finiteNumber(value) ? "" : `提供キャラクターの${stat || "参照ステータス"}入力がありません`
            };
        }
        return { requiredInputs: [], missingInputs: [], reason: "" };
    }

    function dedicatedExtraDamageInfo(modifier, context = {}) {
        if (modifier?.reference?.type !== "healingRecorded") return null;
        if (!hasResolvableValue(modifier) || modifier.unit !== "percent") {
            return { calculable: false, supportStatus: "invalidData", reason: "記録治療量ダメージの倍率または単位が不正です", requiredInputs: [], missingInputs: [] };
        }
        const input = referenceInputInfo(modifier, context);
        return {
            calculable: input.missingInputs.length === 0,
            supportStatus: input.missingInputs.length ? "missingInput" : "supported",
            reason: input.reason,
            ...input
        };
    }

    function additiveBaseDamageInfo(modifier, context = {}) {
        if (modifier?.category !== "additiveBaseDamage") {
            return { calculable: false, supportStatus: "unsupported", reason: "additiveBaseDamage ではありません" };
        }
        const special = modifier.calculationSupport === "custom" || modifier.calculationSupport === "special";
        if (!special) return { calculable: true, supportStatus: "supported", reason: "" };
        const supportedStats = new Set(["atk", "hp", "def", "elementalMastery"]);
        const isRecordedHealing = modifier.reference?.type === "healingRecorded";
        const isSupportedStatReference = supportedStats.has(modifier.reference?.stat)
            && ["self", "provider"].includes(modifier.reference?.source);
        if (!isRecordedHealing && !isSupportedStatReference) {
            return { calculable: false, supportStatus: "invalidData", reason: "加算ダメージの参照ステータスが不足しています" };
        }
        if (!hasResolvableValue(modifier)) {
            return { calculable: false, supportStatus: "invalidData", reason: "加算ダメージの倍率データが不足しています" };
        }
        if (!["percent", "percentOfReference"].includes(modifier.unit)) {
            return { calculable: false, supportStatus: "unsupported", reason: "加算ダメージの単位に専用処理が必要です" };
        }
        if (!Array.isArray(modifier.applyTo) || !modifier.applyTo.length) {
            return { calculable: false, supportStatus: "invalidData", reason: "加算ダメージの適用対象が不足しています" };
        }
        const input = referenceInputInfo(modifier, context);
        return {
            calculable: input.missingInputs.length === 0,
            supportStatus: input.missingInputs.length ? "missingInput" : "supported",
            reason: input.reason,
            ...input
        };
    }

    function resourceEffectInfo(modifier) {
        const categories = new Set(["resourceEffect", "resourceGeneratedEffect", "resourceCostOverride"]);
        if (!categories.has(modifier?.category)) return null;
        const resource = modifier.resource;
        if (!resource || typeof resource !== "object") {
            return { resourceClassification: "unsupported", supportStatus: "unsupported", reason: "リソース構造が未登録です" };
        }
        if (resource.fromSourceText) {
            return { resourceClassification: "displayOnly", supportStatus: "displayOnly", reason: "原文由来のリソース情報として表示のみ行います" };
        }
        const hasIdentity = Boolean(resource.id || resource.nameJa);
        const hasStateValue = finiteNumber(resource.gain)
            || finiteNumber(resource.consume)
            || finiteNumber(resource.consumeMultiplier)
            || (resource.consume && typeof resource.consume === "object");
        if (hasIdentity && hasStateValue) {
            return { resourceClassification: "calculationInput", supportStatus: "stateInput", reason: "構造化リソース状態として計算入力に利用します" };
        }
        if (hasIdentity) {
            return { resourceClassification: "displayOnly", supportStatus: "displayOnly", reason: "リソース名のみ構造化済みのため表示専用です" };
        }
        return { resourceClassification: "unsupported", supportStatus: "unsupported", reason: "リソースIDと増減量が不足しています" };
    }

    function resourceStateKey(modifier, source = "", context = {}) {
        const resourceId = modifier?.resource?.id || modifier?.resource?.nameJa || modifier?.id || "anonymous";
        if (source.startsWith("weapon:")) return `${source}:resource:${resourceId}`;
        if (source.startsWith("artifact")) return `${source}:resource:${resourceId}`;
        if (source.startsWith("talent:") || source.startsWith("constellation:")) {
            return `character:${context.characterId || "unknown"}:resource:${resourceId}`;
        }
        return `${source || "unknown"}:resource:${resourceId}`;
    }

    const PERCENT_BASE_STATS = Object.freeze({
        atkPercent: "baseAtk",
        hpPercent: "baseHp",
        defPercent: "baseDef"
    });

    function percentBaseStat(modifier) {
        if (modifier?.category !== "statBonus" || modifier?.unit !== "percent") return "";
        const target = (modifier.applyTo || []).find((item) => Object.prototype.hasOwnProperty.call(PERCENT_BASE_STATS, item));
        return target ? PERCENT_BASE_STATS[target] : "";
    }

    function missingPercentBaseStat(modifier, context = {}) {
        const baseStat = percentBaseStat(modifier);
        if (!baseStat) return null;
        // An omitted calculation context is a capability query, not production input.
        if (!Object.prototype.hasOwnProperty.call(context || {}, "stats")
            && (!context.mode || context.mode === "audit")) return null;
        const value = Number(context.stats?.[baseStat]);
        if (Number.isFinite(value) && value > 0) return null;
        const inputPath = `stats.${baseStat}`;
        const label = { baseAtk: "基礎攻撃力", baseHp: "基礎HP", baseDef: "基礎防御力" }[baseStat];
        return {
            calculable: false,
            supportStatus: "missingInput",
            reason: `対象キャラの${label}が未入力または無効のため、現在は表示のみです。`,
            requiredInputs: [inputPath],
            missingInputs: [inputPath]
        };
    }

    function statBonusInfo(modifier, context = {}) {
        if (modifier?.category !== "statBonus") {
            return { calculable: false, supportStatus: "unsupported", reason: "statBonus ではありません" };
        }
        const missingBase = missingPercentBaseStat(modifier, context);
        const special = modifier.calculationSupport === "custom" || modifier.calculationSupport === "special";
        if (!special) return missingBase || { calculable: true, supportStatus: "supported", reason: "" };
        if (modifier.customCalculation !== "directStatBonus") {
            return { calculable: false, supportStatus: "unsupported", reason: "custom statBonus の直接補正指定がありません" };
        }
        const targets = modifier.applyTo || [];
        const percentTargets = new Set(["atkPercent", "hpPercent", "defPercent"]);
        const flatTargets = new Set(["atkFlat", "hpFlat", "defFlat", "elementalMastery", "energyRecharge"]);
        const target = targets.length === 1 ? targets[0] : "";
        if (!finiteNumber(modifier.value) && !valueMapHasFiniteNumber(modifier.valueByCondition)) {
            return { calculable: false, supportStatus: "invalidData", reason: "直接ステータス補正の値が不足しています" };
        }
        if ((modifier.unit === "percent" && percentTargets.has(target))
            || (modifier.unit === "flat" && flatTargets.has(target))) {
            return missingBase || { calculable: true, supportStatus: "supported", reason: "" };
        }
        return { calculable: false, supportStatus: "invalidData", reason: "直接ステータス補正の対象または単位が不正です" };
    }

    function scalingBonusInfo(modifier) {
        if (modifier?.category !== "scalingBonus") {
            return { calculable: false, calculation: "", supportStatus: "unsupported", reason: "scalingBonus ではありません" };
        }
        const explicitProviderReference = modifier.inputPolicy === "calculate"
            && modifier.reference?.source === "selfOrProvider"
            && ["team", "otherPartyMembers"].includes(modifier.targetOwner);
        if ((modifier.reference?.source !== "self" && !explicitProviderReference) || !modifier.reference?.stat) {
            return { calculable: false, calculation: "scalingBonus", supportStatus: "invalidData", reason: "参照ステータスが不足しています" };
        }
        const targets = modifier.applyTo || [];
        const statTargets = new Set(["atkFlat", "atkPercent", "hpPercent", "defPercent", "elementalMastery", "energyRecharge"]);
        const damageTargets = new Set([
            "allDamageBonus", "allElementDamageBonus", "normalAttackDamageBonus",
            "chargedAttackDamageBonus", "plungingAttackDamageBonus", "skillDamageBonus", "burstDamageBonus",
            "swirledElementDamageBonus", "electroDamageBonus"
        ]);
        const reactionTargets = new Set([
            "burningDamageBonus", "bloomDamageBonus", "hyperbloomDamageBonus", "burgeonDamageBonus",
            "aggravateDamageBonus", "spreadDamageBonus",
            "lunarBloomDamageBonus", "lunarChargedDamageBonus", "lunarCrystallizeDamageBonus",
            "moonReactionDamageBonus", "stellarConductDamageBonus", "stellarSwirlDamageBonus"
        ]);
        const isCustom = modifier.calculationSupport === "custom" || modifier.calculationSupport === "special";
        if (isCustom && !modifier.customCalculation) {
            return { calculable: false, calculation: "scalingBonus", supportStatus: "unsupported", reason: "custom scalingBonus の計算方式が未指定です" };
        }
        if (modifier.customCalculation === "excessThresholdStatPercent") {
            const refinementKeys = ["1", "2", "3", "4", "5"];
            const hasRefinementValues = (map) => refinementKeys.every((key) => finiteNumber(map?.[key]));
            const valid = targets.length === 1
                && targets[0] === "atkPercent"
                && modifier.unit === "percent"
                && modifier.reference?.source === "self"
                && modifier.reference?.stat === "energyRecharge"
                && Number(modifier.threshold) === 100
                && hasRefinementValues(modifier.valueByRefinement)
                && hasRefinementValues(modifier.maxValueByRefinement);
            return {
                calculable: valid,
                calculation: "scalingStatBonus",
                supportStatus: valid ? "supported" : "invalidData",
                reason: valid ? "" : "元素チャージ効率の超過分補正に必要な構造化フィールドが不足しています"
            };
        }
        if (targets.length === 1 && statTargets.has(targets[0]) && hasResolvableValue(modifier) && modifier.unit === "percent") {
            return { calculable: true, calculation: "scalingStatBonus", supportStatus: "supported", reason: "" };
        }
        const hasRefinementScaling = ["1", "2", "3", "4", "5"].every((key) =>
            finiteNumber(modifier.ratioByRefinement?.[key])
            && finiteNumber(modifier.maxValueByRefinement?.[key]));
        if (targets.length > 0 && targets.every((target) => damageTargets.has(target))
            && (finiteNumber(modifier.ratio) || hasRefinementScaling)
            && ["percent", "percentPerPoint"].includes(modifier.unit)) {
            return { calculable: true, calculation: "scalingDamageBonus", supportStatus: "supported", reason: "" };
        }
        if (targets.length > 0 && targets.every((target) => reactionTargets.has(target))
            && (finiteNumber(modifier.ratio) || hasRefinementScaling)
            && ["percent", "percentPerPoint"].includes(modifier.unit)) {
            return { calculable: true, calculation: "scalingReactionBonus", supportStatus: "supported", reason: "" };
        }
        return { calculable: false, calculation: "scalingBonus", supportStatus: "invalidData", reason: "scalingBonus の倍率・対象・単位が不足しています" };
    }

    function scalingAdditiveBaseDamageInfo(modifier, context = {}) {
        if (modifier?.customCalculation !== "scalingAdditiveBaseDamage") return null;
        if (!modifier.reference?.stat || !["self", "provider"].includes(modifier.reference?.source)) {
            return { calculable: false, calculation: "scalingAdditiveBaseDamage", supportStatus: "invalidData", reason: "加算基礎ダメージの参照元が不足しています" };
        }
        if (!finiteNumber(modifier.ratio) && !finiteNumber(modifier.value)) {
            return { calculable: false, calculation: "scalingAdditiveBaseDamage", supportStatus: "invalidData", reason: "加算基礎ダメージの倍率が不足しています" };
        }
        if (!Array.isArray(modifier.applyTo) || !modifier.applyTo.length) {
            return { calculable: false, calculation: "scalingAdditiveBaseDamage", supportStatus: "invalidData", reason: "加算基礎ダメージの対象が不足しています" };
        }
        const input = referenceInputInfo(modifier, context);
        return {
            calculable: input.missingInputs.length === 0,
            calculation: "scalingAdditiveBaseDamage",
            supportStatus: input.missingInputs.length ? "missingInput" : "supported",
            reason: input.reason,
            ...input
        };
    }

    function thresholdStatBonusInfo(modifier) {
        if (modifier?.customCalculation !== "thresholdStatBonus") return null;
        const target = (modifier.applyTo || [])[0];
        const validTarget = ["critRate", "critDamage", "elementalMastery", "atkFlat", "hpFlat", "defFlat"].includes(target);
        const validReference = ["hp", "atk", "def", "elementalMastery"].includes(modifier.reference?.stat);
        const validNumbers = finiteNumber(modifier.ratio) && finiteNumber(modifier.divisor) && Number(modifier.divisor) > 0;
        return {
            calculable: validTarget && validReference && validNumbers,
            calculation: "scalingStatBonus",
            supportStatus: validTarget && validReference && validNumbers ? "supported" : "invalidData",
            reason: validTarget && validReference && validNumbers ? "" : "段階式ステータス補正の対象・参照値・除数が不足しています"
        };
    }

    function uidStatsCoverage(modifier) {
        if (modifier?.uidHandling !== "includedInUidStats") {
            return { represented: true, reason: "" };
        }
        if (modifier.inputPolicy === "reflected") return { represented: true, reason: "structuredInputPolicy" };
        if (["calculate", "sourceContext"].includes(modifier.inputPolicy)) {
            return { represented: false, reason: "structuredInputPolicy" };
        }
        const targets = Array.isArray(modifier.applyTo) ? modifier.applyTo : [];
        if (modifier.condition !== "always") {
            return { represented: false, reason: "conditionalEffect" };
        }
        if (modifier.calculationSupport === "stack") {
            return { represented: false, reason: "stackEffect" };
        }
        if (UID_DYNAMIC_SOURCE_PATTERN.test(String(modifier.sourceText || ""))) {
            return { represented: false, reason: "dynamicSourceCondition" };
        }
        if (modifier.category === "statBonus" && targets.length && targets.every((target) => UID_INPUT_STAT_TARGETS.has(target))) {
            return { represented: true, reason: "statusInput" };
        }
        if (modifier.category === "critBonus" && targets.length && targets.every((target) => UID_INPUT_CRIT_TARGETS.has(target))) {
            return { represented: true, reason: "critInput" };
        }
        if (modifier.category === "damageBonus" && targets.length && targets.every((target) => UID_INPUT_DAMAGE_TARGETS.has(target))) {
            return { represented: true, reason: "elementDamageInput" };
        }
        if (modifier.category === "healingBonus" && targets.every((target) => target === "outgoingHealingBonus")) {
            return { represented: true, reason: "uidStatusOnly" };
        }
        return { represented: false, reason: "noDedicatedInput" };
    }

    function effectiveUidHandling(modifier) {
        if (modifier?.uidHandling !== "includedInUidStats") return modifier?.uidHandling || "conditional";
        return uidStatsCoverage(modifier).represented ? "includedInUidStats" : "conditional";
    }

    function reflectedInManualStat(modifier, context) {
        const stat = modifier.reflectedInManualStat;
        if (!stat) return false;
        if (stat === "elementalMastery" && context?.reactionRecipientHasBaseEmOverride) return false;
        const provenance = context?.inputProvenance;
        const origin = provenance?.fields?.[stat] ?? (provenance?.source === "uidProfile" ? "uid" : "manual");
        return origin !== "uid";
    }

    function effectiveCondition(modifier) {
        const coverage = uidStatsCoverage(modifier);
        if (modifier?.uidHandling === "includedInUidStats"
            && !coverage.represented
            && modifier?.condition === "always"
            && coverage.reason === "dynamicSourceCondition") {
            return "manualActivation";
        }
        return modifier?.condition || "always";
    }

    function inputStatus(modifier, context) {
        if (reflectedInManualStat(modifier, context)) return "includedInInput";
        const includesPersistentBonuses = context?.inputProvenance?.includesPersistentBonuses
            ?? context?.mode === "uidMode";
        if (!includesPersistentBonuses) return "applicable";
        return UID_STATUS[effectiveUidHandling(modifier)] || "applicable";
    }

    function inputReason(modifier, context) {
        if (reflectedInManualStat(modifier, context)) return "手入力の値に反映済みとして扱います。";
        const includesPersistentBonuses = context?.inputProvenance?.includesPersistentBonuses
            ?? context?.mode === "uidMode";
        if (!includesPersistentBonuses) return "";
        return UID_REASON[effectiveUidHandling(modifier)] || "";
    }

    function analysisReasonCode(modifier, calculation = {}) {
        if (modifier?.auditDisposition === "supersededByStructuredRecord") return "SUPERSEDED_RECORD";
        if (modifier?.auditDisposition === "displayOnlyMisclassification") return "DISPLAY_ONLY_MISCLASSIFICATION";
        if (modifier?.auditDisposition === "sourceContextRequired") return "SOURCE_CONTEXT_REQUIRED";
        if (modifier?.auditDisposition === "dedicatedFormulaDeferred") return "DEDICATED_FORMULA_DEFERRED";
        const status = calculation.supportStatus || "";
        if (["supported", "stateInput"].includes(status)) return "";
        if (status === "missingInput") {
            if (calculation.resourceStateKey || modifier?.resource) return "RESOURCE_INPUT_REQUIRED";
            if ((calculation.missingInputs || []).some((key) => ["stats.baseAtk", "stats.baseHp", "stats.baseDef"].includes(key))) {
                return "BASE_STAT_INPUT_REQUIRED";
            }
            if (modifier?.conditionInput) return "CONDITION_INPUT_REQUIRED";
            if ((calculation.missingInputs || []).includes("recordedHealing")) return "RECORDED_HEALING_INPUT_REQUIRED";
            if ((calculation.missingInputs || []).some((key) => key.startsWith("providerStats."))) return "PROVIDER_INPUT_REQUIRED";
            return "MANUAL_INPUT_REQUIRED";
        }
        if (status === "displayOnly") {
            return modifier?.calculationSupport === "displayOnly"
                ? "EXPLICIT_DISPLAY_ONLY"
                : "DISPLAY_ONLY_SOURCE_TEXT";
        }
        if (modifier?.category === "effectOverride") {
            const classification = classifyEffectOverride(modifier);
            const codes = {
                damageOverrideMissingValue: "MISSING_VALUE",
                effectMultiplier: "EFFECT_MULTIPLIER_FORMULA_REQUIRED",
                displayOrState: "DISPLAY_OR_STATE_EFFECT",
                extraDamageMissingData: "CATEGORY_MISCLASSIFIED_EXTRA_DAMAGE",
                modifierMissingData: "CATEGORY_MISCLASSIFIED_MODIFIER",
                unknown: "EFFECT_OVERRIDE_FORMULA_REQUIRED"
            };
            return codes[classification] || "EFFECT_OVERRIDE_FORMULA_REQUIRED";
        }
        if (modifier?.category === "extraDamage") {
            const text = String(modifier.sourceText || "");
            if (!/ダメージを与|追加ダメージ|範囲ダメージ|ダメージを与える/.test(text)) {
                return "CATEGORY_MISCLASSIFIED";
            }
            if (!hasResolvableValue(modifier) && !hasStructuredScaling(modifier)) return "MISSING_VALUE";
            if (!modifier.reference?.stat && !extraDamageBaseAttackType(modifier) && !hasStructuredScaling(modifier)) {
                return "MISSING_REFERENCE";
            }
            return "EXTRA_DAMAGE_FORMULA_REQUIRED";
        }
        if (modifier?.category === "additiveBaseDamage") {
            if (!modifier.reference?.stat && modifier.reference?.type !== "healingRecorded") return "MISSING_REFERENCE";
            if (!hasResolvableValue(modifier)) return "MISSING_VALUE";
            if (!Array.isArray(modifier.applyTo) || !modifier.applyTo.length) return "MISSING_TARGET";
            if (!["percent", "percentOfReference"].includes(modifier.unit)) return "CUSTOM_UNIT_REQUIRED";
            return "ADDITIVE_FORMULA_REQUIRED";
        }
        if (modifier?.category === "scalingBonus") {
            if (!modifier.reference?.stat) return "MISSING_REFERENCE";
            if (!Array.isArray(modifier.applyTo) || !modifier.applyTo.length) return "MISSING_TARGET";
            if (!modifier.customCalculation && ["custom", "special"].includes(modifier.calculationSupport)) {
                return "CUSTOM_FORMULA_REQUIRED";
            }
            return "SCALING_FORMULA_REQUIRED";
        }
        if (modifier?.category === "statBonus") {
            if (!modifier.customCalculation && ["custom", "special"].includes(modifier.calculationSupport)) {
                return "CATEGORY_MISCLASSIFIED_OR_CUSTOM_FORMULA_REQUIRED";
            }
            if (!hasResolvableValue(modifier)) return "MISSING_VALUE";
            if (!Array.isArray(modifier.applyTo) || !modifier.applyTo.length) return "MISSING_TARGET";
            return "INVALID_STAT_CONTRACT";
        }
        if (status === "invalidData") return "INVALID_DATA";
        if (["custom", "special"].includes(modifier?.calculationSupport)) return "CUSTOM_FORMULA_REQUIRED";
        return "UNSUPPORTED_CATEGORY";
    }

    function calculationInfo(modifier, context = {}, source = "") {
        if (!modifier || !modifier.category) {
            return { calculable: false, calculation: "", supportStatus: "invalidData", reason: "category が未登録です" };
        }
        if (modifier.auditDisposition === "supersededByStructuredRecord") {
            return { calculable: false, calculation: "", supportStatus: "displayOnly", reason: "同じ効果の構造化済みレコードへ統合済みです" };
        }
        if (modifier.auditDisposition === "displayOnlyMisclassification") {
            return { calculable: false, calculation: "", supportStatus: "displayOnly", reason: "旧カテゴリ誤分類を表示専用として隔離しています" };
        }
        if (modifier.auditDisposition === "sourceContextRequired") {
            return { calculable: false, calculation: "", supportStatus: "displayOnly", reason: "安全な計算に必要な原文コンテキストが不足しています" };
        }
        if (modifier.auditDisposition === "dedicatedFormulaDeferred") {
            return { calculable: false, calculation: "", supportStatus: "displayOnly", reason: modifier.deferredReason || "専用の攻撃・状態モデルが必要なため、誤適用を避けて表示のみにしています" };
        }
        if (modifier.calculationSupport === "displayOnly") {
            return { calculable: false, calculation: "", supportStatus: "displayOnly", reason: "計算結果を変更しない表示専用効果です" };
        }
        const scalingAdditive = scalingAdditiveBaseDamageInfo(modifier, context);
        if (scalingAdditive) return scalingAdditive;
        const thresholdStatBonus = thresholdStatBonusInfo(modifier);
        if (thresholdStatBonus) return thresholdStatBonus;
        if (modifier.customCalculation === "extraDamage") {
            const calculable = hasResolvableValue(modifier) && Boolean(modifier.reference?.stat || hasStructuredScaling(modifier));
            return {
                calculable,
                calculation: "extraDamage",
                supportStatus: calculable ? "supported" : "invalidData",
                reason: calculable ? "" : "明示追加ダメージの倍率または参照元が不足しています"
            };
        }
        if (modifier.category === "extraDamage") {
            const dedicated = dedicatedExtraDamageInfo(modifier, context);
            if (dedicated) return { ...dedicated, calculation: "extraDamage" };
            const calculable = hasComputableExtraDamage(modifier);
            return {
                calculable,
                calculation: "extraDamage",
                supportStatus: calculable ? "supported" : "invalidData",
                reason: calculable ? "" : extraDamageReason(modifier)
            };
        }
        if (modifier.category === "effectOverride") {
            const calculable = hasComputableEffectOverride(modifier);
            const classification = classifyEffectOverride(modifier);
            return {
                calculable,
                calculation: "effectOverride",
                supportStatus: calculable ? "supported" : classification === "damageOverrideMissingValue" ? "invalidData" : "unsupported",
                reason: calculable ? "" : effectOverrideReason(modifier)
            };
        }
        if (modifier.category === "additiveBaseDamage") {
            const info = additiveBaseDamageInfo(modifier, context);
            return {
                ...info,
                calculation: "additiveBaseDamage"
            };
        }
        if (modifier.category === "statBonus") {
            const info = statBonusInfo(modifier, context);
            return { ...info, calculation: "statBonus" };
        }
        if (modifier.category === "scalingBonus") {
            return scalingBonusInfo(modifier);
        }
        if (modifier.category === "reactionBonus") {
            const calculable = (hasResolvableValue(modifier)
                || Object.values(modifier.effectiveAdditionalValuePerStack || {}).some(finiteNumber))
                && (modifier.applyTo || []).length > 0;
            return {
                calculable,
                calculation: "reactionBonus",
                supportStatus: calculable ? "supported" : "invalidData",
                reason: calculable ? "" : "反応補正の対象または効果量が不足しています"
            };
        }
        if (modifier.category === "reactionBaseDamageBonus") {
            const validReference = ["hp", "atk", "def", "elementalMastery"].includes(modifier.reference?.stat);
            const validNumbers = finiteNumber(modifier.ratio) && finiteNumber(modifier.divisor) && Number(modifier.divisor) > 0;
            const calculable = validReference && validNumbers && (modifier.applyTo || []).length > 0;
            return {
                calculable,
                calculation: "reactionBaseDamageBonus",
                supportStatus: calculable ? "supported" : "invalidData",
                reason: calculable ? "" : "専用反応の基礎ダメージ向上に必要な参照値・比率・対象が不足しています"
            };
        }
        if (modifier.category === "reactionCritBonus") {
            const calculable = (finiteNumber(modifier.critRate) || finiteNumber(modifier.critDamage)
                || valueMapHasFiniteNumber(modifier.valueByRefinement))
                && (modifier.applyTo || []).length > 0;
            return {
                calculable,
                calculation: "reactionCritBonus",
                supportStatus: calculable ? "supported" : "invalidData",
                reason: calculable ? "" : "反応会心の対象または会心値が不足しています"
            };
        }
        const resource = resourceEffectInfo(modifier);
        if (resource) {
            const needsStackInput = resource.resourceClassification === "calculationInput";
            const resourceKey = resourceStateKey(modifier, source, context);
            const hasStackInput = finiteNumber(context.manualInputs?.resourceStates?.[resourceKey]);
            return {
                calculable: false,
                calculation: "resourceState",
                ...resource,
                supportStatus: needsStackInput && !hasStackInput ? "missingInput" : resource.supportStatus,
                reason: needsStackInput && !hasStackInput
                    ? "現在リソース層数の専用入力がありません"
                    : resource.reason,
                resourceStateKey: resourceKey,
                requiredInputs: needsStackInput ? [`resourceStates.${resourceKey}`] : [],
                missingInputs: needsStackInput && !hasStackInput ? [`resourceStates.${resourceKey}`] : []
            };
        }
        const special = modifier.calculationSupport === "custom" || modifier.calculationSupport === "special";
        const calculable = ENGINE_CATEGORIES.has(modifier.category) && !special;
        return {
            calculable,
            calculation: ENGINE_CATEGORIES.has(modifier.category) ? modifier.category : "",
            supportStatus: calculable ? "supported" : "unsupported",
            reason: calculable ? "" : special ? "専用処理が必要です" : "未対応カテゴリです"
        };
    }

    function effectGroupKey(modifier, source = "") {
        if (modifier?.effectGroupId) return `${source}:${modifier.effectGroupId}`;
        const id = String(modifier?.id || "");
        const normalizedId = id.replace(/_resolved_\d+(?=_v\d+$|$)/, "");
        return `${source}:${normalizedId || "anonymous"}`;
    }

    function modifierDedupeKey(analysis) {
        if (!analysis?.dedupeEligible || !analysis.calculation) return "";
        return `${analysis.effectGroupKey}:${analysis.calculation}`;
    }

    function conditionOptionsAtConstellation(options, constellation) {
        return (options || []).filter((option) => Number(option?.minimumConstellation || 0) <= Number(constellation || 0));
    }

    function modifierStateKey(modifier, source = "") {
        if (modifier?.conditionGroupId) return `${source}:group:${modifier.conditionGroupId}`;
        if (modifier?.id) return `${source}:${modifier.id}`;
        const anonymousSignature = [
            modifier?.category || "",
            modifier?.condition || "always",
            ...(modifier?.applyTo || []),
            ...(Array.isArray(modifier?.targetEffect)
                ? modifier.targetEffect
                : modifier?.targetEffect ? [modifier.targetEffect] : []),
            modifier?.sourceText || ""
        ].join("|");
        return `${source}:anonymous:${anonymousSignature}`;
    }

    function analyzeModifier({ modifier, source = "", context = {} }) {
        let calculation = calculationInfo(modifier, context, source);
        const dependentResourceKey = modifier?.resource && calculation.calculation !== "resourceState"
            ? resourceStateKey(modifier, source, context)
            : calculation.resourceStateKey || "";
        if (dependentResourceKey && calculation.calculable) {
            const hasResourceInput = finiteNumber(context.manualInputs?.resourceStates?.[dependentResourceKey]);
            calculation = {
                ...calculation,
                calculable: hasResourceInput,
                supportStatus: hasResourceInput ? calculation.supportStatus : "missingInput",
                reason: hasResourceInput ? calculation.reason : "対象リソースの現在層数が入力されていません",
                requiredInputs: [...(calculation.requiredInputs || []), `resourceStates.${dependentResourceKey}`],
                missingInputs: hasResourceInput ? (calculation.missingInputs || []) : [`resourceStates.${dependentResourceKey}`]
            };
        }
        const complexConditionKey = modifier?.conditionInput ? modifierStateKey(modifier, source) : "";
        if (complexConditionKey && calculation.calculable) {
            const conditionKind = modifier.conditionInput.type || "option";
            const conditionState = context.uiState?.conditionByModifier?.[complexConditionKey]
                || context.uiState?.complexConditionByModifier?.[complexConditionKey];
            const hasConditionInput = conditionKind === "option"
                ? conditionState?.option !== undefined && conditionState.option !== ""
                : finiteNumber(conditionState?.[conditionKind]);
            calculation = {
                ...calculation,
                calculable: hasConditionInput,
                supportStatus: hasConditionInput ? calculation.supportStatus : "missingInput",
                reason: hasConditionInput ? calculation.reason : `${modifier.conditionInput.label || "詳細条件"}の入力がありません`,
                requiredInputs: [...(calculation.requiredInputs || []), `conditionByModifier.${complexConditionKey}.${conditionKind}`],
                missingInputs: hasConditionInput ? (calculation.missingInputs || []) : [`conditionByModifier.${complexConditionKey}.${conditionKind}`]
            };
        }
        const input = inputStatus(modifier, context);
        const uidHandling = effectiveUidHandling(modifier);
        const condition = effectiveCondition(modifier);
        const status = input !== "applicable"
            ? input
            : calculation.calculable ? "applicable" : calculation.supportStatus;
        return {
            key: modifierStateKey(modifier, source),
            conditionStateKey: modifierStateKey(modifier, source),
            effectGroupKey: effectGroupKey(modifier, source),
            dedupeEligible: Boolean(modifier?.effectGroupId || modifier?.id),
            category: modifier?.category || "",
            status,
            calculable: calculation.calculable,
            calculation: calculation.calculation,
            supportStatus: calculation.supportStatus,
            reason: calculation.reason,
            reasonCode: analysisReasonCode(modifier, calculation),
            requiredInputs: calculation.requiredInputs || [],
            missingInputs: calculation.missingInputs || [],
            resourceClassification: calculation.resourceClassification || "",
            resourceStateKey: dependentResourceKey,
            inputStatus: input,
            inputReason: inputReason(modifier, context),
            uidHandling,
            requiresConditionEvaluation: uidHandling === "conditional",
            condition,
            targets: Array.isArray(modifier?.applyTo) ? modifier.applyTo : [],
            customHandlingRequired: Boolean(modifier?.customHandlingRequired)
        };
    }

    window.GenshinModifierAnalyzer = {
        analyzeModifier,
        analysisReasonCode,
        additiveBaseDamageInfo,
        classifyEffectOverride,
        effectGroupKey,
        effectOverrideReason,
        effectOverrideKind,
        effectOverrideValue,
        effectiveCondition,
        effectiveUidHandling,
        extraDamageBaseAttackType,
        extraDamageReason,
        finiteNumber,
        hasComputableEffectOverride,
        hasComputableExtraDamage,
        hasResolvableValue,
        modifierDedupeKey,
        modifierStateKey, conditionOptionsAtConstellation,
        referenceInputInfo,
        resourceEffectInfo,
        resourceStateKey,
        scalingBonusInfo,
        scalingAdditiveBaseDamageInfo,
        percentBaseStat,
        missingPercentBaseStat,
        statBonusInfo,
        uidStatsCoverage
    };
})();
