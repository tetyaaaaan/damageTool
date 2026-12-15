const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "../..");
const read = (relativePath) => fs.readFileSync(path.join(ROOT, relativePath), "utf8");
const json = (value) => JSON.parse(JSON.stringify(value));

function createResolver() {
    const sandbox = { console, Date };
    sandbox.window = sandbox;
    const fixture = JSON.parse(read("tests/genshin/fixtures/mitya-numeric-uid-avatar.json"));
    sandbox.fetch = async (url) => {
        const relativePath = String(url).replace(/^\//, "");
        const absolutePath = path.join(ROOT, relativePath);
        return {
            ok: fs.existsSync(absolutePath),
            async json() { return JSON.parse(read(relativePath)); }
        };
    };
    vm.createContext(sandbox);
    vm.runInContext(read("games/js/genshinIdResolver.js"), sandbox, { filename: "genshinIdResolver.js" });
    return { sandbox, fixture };
}

test("Mitya numeric UID skills and constellation proud levels map by verified IDs", async () => {
    const { sandbox, fixture } = createResolver();
    await sandbox.GenshinIdResolver.ready;
    vm.runInContext(read("games/js/genshinDataContract.js"), sandbox, { filename: "genshinDataContract.js" });
    vm.runInContext(read("games/js/genshinProfileMapper.js"), sandbox, { filename: "genshinProfileMapper.js" });
    const mapped = sandbox.GenshinProfileMapper.mapProfileResponse({
        playerInfo: { uid: "800000000" },
        avatarInfoList: [fixture.avatar]
    }).characters[0];

    assert.equal(mapped.id, "10000136");
    assert.equal(mapped.name, "ミティヤ");
    assert.equal(mapped.imagePath, "/games/images/genshin/characters/10000136.webp");
    assert.equal(mapped.element, "雷");
    assert.equal(mapped.weaponType, "法器");
    assert.equal(mapped.rarity, 5);
    assert.equal(mapped.constellation, 5);
    assert.deepEqual(json(mapped.talents), { normal: 12, skill: 11, burst: 7 });
    assert.equal(mapped.weapon.id, "14520");
    assert.equal(mapped.weapon.level, 90);
    assert.equal(mapped.weapon.rank, 1);
    assert.equal(mapped.weapon.name, "夜を紡ぐ天鏡");
    assert.deepEqual(json(mapped.artifacts.map(({ setId, level, slot }) => ({ setId, level, slot }))), [
        { setId: "15042", level: 20, slot: "生の花" },
        { setId: "15042", level: 20, slot: "空の杯" }
    ]);
    const calculationInput = sandbox.GenshinProfileMapper.toCalculationInput(mapped);
    assert.equal(calculationInput.source, "uidProfile");
    assert.equal(calculationInput.characterId, "10000136");
    assert.equal(calculationInput.constellation, 5);
    assert.equal(calculationInput.stats.elementalMastery, 100);
    assert.equal(calculationInput.provenance.retainedFromUid, true);
    assert.deepEqual(json(calculationInput.talents), { normal: 12, skill: 11, burst: 7 });
    assert.equal(calculationInput.weapon.id, "14520");
    assert.deepEqual(json(calculationInput.artifacts.map(item => item.setId)), ["15042", "15042"]);
    assert.equal(calculationInput.provenance.talentLevelMapping.status, "resolved");
    assert.equal(mapped.provenance.talentLevelMapping.status, "resolved");
    assert.equal(mapped.provenance.talentLevelMapping.source, "skillDepotId");
    assert.equal(mapped.provenance.talentLevelMapping.skillDepotId, "13601");
    assert.deepEqual(json(mapped.provenance.talentLevelMapping.missingIds), []);
    assert.deepEqual(json(mapped.provenance.talentLevelMapping.extraByGroup), { normal: 3, skill: 3, burst: 0 });
});

test("Mitya UID row records the pinned 7.2 source and distinct burst ID", () => {
    const map = JSON.parse(read("games/genshin/data/uid-talent-skill-map.json"));
    const byCharacter = map.byCharacterId["10000136"];
    const byDepot = map.bySkillDepotId["13601"];
    for (const entry of [byCharacter, byDepot]) {
        assert.deepEqual(json(entry.skillIds), { normal: "11361", skill: "11362", burst: "11364" });
        assert.deepEqual(json(entry.proudSkillGroupIds), { normal: "13631", skill: "13632", burst: "13639" });
        assert.equal(entry.source.provider, "MeChen618/AstaPS-Resource");
        assert.equal(entry.source.revision, "228a5c3f22bf61702f419a5665508c7d24fae92d");
        assert.equal(entry.source.gameVersion, "7.2");
    }
});
