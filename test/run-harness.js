// Playwright harness: loads test/harness.html, injects the extension scripts
// directly (chrome.storage is absent -> content.js falls back to auto mode),
// screenshots before/after, and asserts computed directions.
const { chromium } = require('playwright');
const path = require('path');

(async () => {
    const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
    const page = await browser.newPage({ viewport: { width: 760, height: 1150 } });
    const url = 'file://' + path.resolve(__dirname, 'harness.html');
    await page.goto(url);
    await page.screenshot({ path: path.resolve(__dirname, 'before.png'), fullPage: true });

    await page.addScriptTag({ path: path.resolve(__dirname, '../extension/chrome/rtl-core.js') });
    await page.addScriptTag({ path: path.resolve(__dirname, '../extension/chrome/content.js') });
    await page.waitForTimeout(400); // let observer/init settle

    await page.screenshot({ path: path.resolve(__dirname, 'after.png'), fullPage: true });

    const results = await page.evaluate(() => {
        const dirOf = sel => {
            const el = document.querySelector(sel);
            return el ? getComputedStyle(el).direction : 'MISSING';
        };
        return {
            arabicP: dirOf('[data-case="arabic-paragraph"] p'),
            arabicLi: dirOf('[data-case="arabic-list"] li'),
            mixedP: dirOf('[data-case="mixed-code"] p'),
            inlineCode: dirOf('[data-case="mixed-code"] code'),
            preBlock: dirOf('[data-case="mixed-code"] pre'),
            mathIsland: (() => {
                const s = document.querySelector('[data-case="arithmetic"] [data-rtl-island]');
                return s ? s.textContent + ' | ' + getComputedStyle(s).direction : 'NO ISLAND';
            })(),
            table: dirOf('[data-case="arabic-table"] table'),
            english: dirOf('[data-case="english"] p'),
            hebrew: dirOf('[data-case="hebrew"] p'),
            urdu: dirOf('[data-case="urdu"] p'),
            editorUntouched: !document.querySelector('.ProseMirror').hasAttribute('dir')
        };
    });

    const expect = {
        arabicP: 'rtl', arabicLi: 'rtl', mixedP: 'rtl',
        inlineCode: 'ltr', preBlock: 'ltr',
        table: 'rtl', english: 'ltr', hebrew: 'rtl', urdu: 'rtl',
        editorUntouched: true
    };
    let pass = 0, fail = 0;
    for (const [k, v] of Object.entries(expect)) {
        const ok = results[k] === v;
        ok ? pass++ : fail++;
        console.log(`${ok ? 'PASS' : 'FAIL'}  ${k}: got=${JSON.stringify(results[k])} want=${JSON.stringify(v)}`);
    }
    console.log(`mathIsland: ${results.mathIsland}`);
    console.log(`\n${pass} passed, ${fail} failed`);
    await browser.close();
    process.exit(fail ? 1 : 0);
})();
