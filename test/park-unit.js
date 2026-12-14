// Sign-out keeps the person's data for one day: the same account signing back in gets it all back,
// anyone else (or anyone after a day) never sees it, and while signed out nothing of it is live.
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const { Store } = require("../app/core/store");
let pass = 0, fail = 0;
const ok = (c, name) => { c ? pass++ : fail++; console.log(`  ${c ? "✓" : "✗"} ${name}`); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jdot-park-"));
const file = path.join(dir, "store.json");
const DAY = 24 * 3600, t0 = 1797250000;
let wiped = 0;
const fill = (st, who) => {
  st.onWipe = () => wiped++;
  st.set("account", who);
  st.addItem({ tempo_id: "e1", source: "telegram", sender: "Ale", body: "send the loops", created: t0 });
  st.addItem({ tempo_id: "e2", source: "telegram", sender: "Amir", body: "meeting at 5", created: t0 });
  st.addReminder({ item_id: 1, title: "Ale will call you", kind: "call", due: t0 + 3600 });
  st.flush();
};

// 1. sign out, back in within a day as the same person
let st = new Store(file); fill(st, "jahan@blazingboost.com");
st.park(t0);
ok(st.d.items.length === 0 && st.d.reminders.length === 0 && !st.get("account"), "signed out: nothing is live (no messages, no reminders that could ring)");
ok(JSON.parse(fs.readFileSync(file, "utf8")).items.length === 0, "the live file on disk is empty too");
ok(fs.existsSync(st.parkFile), "the data is set aside in its own file");
st = new Store(file); st.onWipe = () => wiped++;
ok(st.parkedAt === t0, "an app restart still knows when you signed out");
ok(!st.expireParked(t0 + DAY - 60), "23h59m later it's still there");
ok(st.unpark("jahan@blazingboost.com", t0 + 5 * 3600) === true, "same account back after 5 hours → restored");
ok(st.d.items.length === 2 && st.d.reminders.length === 1 && st.hasTempo("e1") && st.get("account") === "jahan@blazingboost.com", "messages, reminders and settings are all back");
ok(!fs.existsSync(st.parkFile) && wiped === 0, "the side file is gone and the Figma crops were kept");
ok(st.addItem({ tempo_id: "e3", source: "telegram", sender: "Mahsa", body: "hi", created: t0 }).id === 3, "new messages carry on with fresh ids");

// 2. a different account signs in → the parked data is deleted, never shown
st.park(t0 + 6 * 3600);
ok(st.unpark("someone@else.com", t0 + 7 * 3600) === false && st.d.items.length === 0, "another account signing in gets nothing");
ok(!fs.existsSync(st.parkFile) && wiped === 1, "…and the parked data and crops are deleted");

// 3. a day passes → deleted
st = new Store(file); fill(st, "jahan@blazingboost.com"); st.park(t0);
ok(st.expireParked(t0 + DAY) === true && !fs.existsSync(st.parkFile), "after a day it's deleted for good");
ok(st.unpark("jahan@blazingboost.com", t0 + DAY + 60) === false && st.d.items.length === 0, "signing back in after that starts empty");

// 4. same account, but too late (app was closed when the day ran out)
st = new Store(file); fill(st, "jahan@blazingboost.com"); st.park(t0);
ok(st.unpark("jahan@blazingboost.com", t0 + DAY + 5) === false && !fs.existsSync(st.parkFile), "same account after more than a day: not restored, deleted");

// 5. signing out with nothing to keep doesn't leave a file
st = new Store(path.join(dir, "empty.json")); st.park(t0);
ok(!fs.existsSync(st.parkFile) && st.parkedAt === null, "nothing to keep, no side file");

fs.rmSync(dir, { recursive: true, force: true });
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
