const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createBrowserScriptHarness, repositoryRoot } = require("./helpers/browserScriptHarness.cjs");

test("calculation warnings render an escaped list and clear when empty", () => {
    const warningWrap = { hidden: true, innerHTML: "", classList: { toggle() {} } };
    const { sandbox } = createBrowserScriptHarness(["games/js/genshinCalcRenderer.js"], {
        genshinJsonCalcWarnings: warningWrap
    });

    sandbox.GenshinCalcRenderer.renderWarnings([{ message: "キャラクターが未選択です。<unsafe>" }]);

    assert.equal(warningWrap.hidden, false);
    assert.equal(warningWrap.innerHTML, "<ul><li>キャラクターが未選択です。&lt;unsafe&gt;</li></ul>");

    sandbox.GenshinCalcRenderer.renderWarnings([]);
    assert.equal(warningWrap.hidden, true);
    assert.equal(warningWrap.innerHTML, "");
});

test("warning list marker is padded inside the warning box", () => {
    const css = fs.readFileSync(path.join(repositoryRoot, "games/css/tetinet.css"), "utf8");

    assert.match(css, /\.genshin-json-calc-warnings ul\s*\{[\s\S]*padding-left:\s*1\.25rem[\s\S]*list-style-position:\s*outside/);
    assert.match(css, /\.genshin-json-calc-warnings li\s*\{[\s\S]*padding-left:\s*2px/);
});
