// Summary points that only say "this isn't about you" are dropped; real points stay.
const ai = require("../app/core/ai.js");
const cases = [
  ["لینک جلسه گوگل میت برای @bymoras فرستاده شده که به جهان مربوط نیست.", true],
  ["The Meet link for @bymoras is not related to you.", true],
  ["Amir sent a link that has nothing to do with Jahan", true],
  ["این موضوع ربطی به جهان ندارد", true],
  ["Meeting link was for Siavash, not for you", true],
  ["This doesn't concern Jahan", true],
  ["Not related to Jahan: Gerry shared prices", true],
  ["به شما ربطی ندارد", true],
  ["امیر تسک DSG-78 را به مهسا داده است.", false],
  ["از جهان خواسته شده با مهسا صحبت کند و کمکش کند.", false],
  ["Related files are in the Figma page", false],
  ["Mahsa says the banner is not relevant anymore", false],
  ["The old spec is not relevant to the design now", false],
  ["لینک گوگل میت مربوط به جلسه‌ی فردا است", false],
  ["قیمت‌ها مربوط به صفحه‌ی Midnight نیست", false],
];
let pass = 0, fail = 0;
for (const [t, want] of cases) { const ok = ai.unrelated(t) === want; ok ? pass++ : fail++; console.log(`  ${ok ? "✓" : "✗"} ${want ? "drop" : "keep"}: ${t}`); }
const p = ai.parse(JSON.stringify({ summary: "x", points: [cases[8][0], cases[0][0]] }));
const ok = p.points.length === 1 && p.points[0] === cases[8][0]; ok ? pass++ : fail++;
console.log(`  ${ok ? "✓" : "✗"} parse() keeps the real point and drops the unrelated one`);
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
