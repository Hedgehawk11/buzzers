import { register } from "node:module";
register("./hooks.mjs", import.meta.url);

const { installDom, mount, queryMap } = await import("./dom-stub.mjs");
installDom();
const pk = await import("./pk-stub.mjs");

let pass = 0;
let fail = 0;
const warnings = [];
const origWarn = console.warn;
console.warn = (...a) => {
  warnings.push(a.map(String).join(" "));
  origWarn(...a);
};
function check(name, cond, extra = "") {
  if (cond) {
    pass++;
    console.log(`PASS ${name}`);
  } else {
    fail++;
    console.log(`FAIL ${name} ${extra}`);
  }
}
const S = () => pk._store.state;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Dual-mode run: HARNESS_COOP=off starts with coopertition disabled so shared
// paths are exercised both ways. Coop-lock tests (roster, control, preset
// gate, bans) only run with coop on; each is guarded by `if (COOP)`.
const COOP = process.env.HARNESS_COOP !== "off";
console.log(`[harness] coop-${COOP ? "on" : "off"} run`);

// --- boot as host ---
pk._store.self = pk.makePlayer("host1", "Host");
pk._store.participants = { host1: pk._store.self };
await import("../src/main.js");

// --- submit host prejoin form (coop per run mode) ---
queryMap["#prejoin-name"] = { value: "Host" };
queryMap["#prejoin-team-mode"] = { value: "off" };
queryMap["#prejoin-coop"] = { checked: COOP };
const fakeForm = {
  dataset: { prejoinForm: "host" },
  closest: (sel) => (sel === "[data-prejoin-form]" ? fakeForm : null),
  querySelector: () => ({ disabled: false }),
};
for (const fn of mount._listeners.submit || []) {
  await fn({ preventDefault() {}, target: fakeForm });
}
await sleep(50);
check(`coop ${COOP ? "enabled" : "disabled"} from prejoin`, S().settings?.coopertitionEnabled === COOP, JSON.stringify(S().settings?.coopertitionEnabled));
check("pause-on-points defaults off", S().settings?.closeBuzzersOnPointsGiven === false, JSON.stringify(S().settings?.closeBuzzersOnPointsGiven));

// --- keyboard option maps (pure helpers, both runs) ---
{
  const K = globalThis.__BUZZER_TEST__;
  const diamond = { KeyW: 4, ArrowUp: 4, KeyA: 3, ArrowLeft: 3, KeyS: 1, ArrowDown: 1, KeyD: 2, ArrowRight: 2 };
  for (const [code, option] of Object.entries(diamond)) {
    check(`diamond key ${code} -> ${option}`, K.getDiamondOptionForCode(code) === option, String(K.getDiamondOptionForCode(code)));
  }
  const grid = { KeyQ: 1, KeyW: 2, KeyE: 3, KeyA: 4, KeyS: 5, KeyD: 6 };
  for (const [code, option] of Object.entries(grid)) {
    check(`grid key ${code} -> ${option}`, K.getGridOptionForCode(code) === option, String(K.getGridOptionForCode(code)));
  }
  for (let n = 1; n <= 8; n++) {
    check(`number key ${n}`, K.getNumberKeyOption(`Digit${n}`) === n, String(K.getNumberKeyOption(`Digit${n}`)));
  }
  check("number key 9 unmapped", K.getNumberKeyOption("Digit9") === null, String(K.getNumberKeyOption("Digit9")));
  const clusters = [
    ["KeyQ", "KeyW", "KeyE", "KeyA", "KeyS", "KeyD"],
    ["KeyG", "KeyH", "KeyJ", "KeyV", "KeyB", "KeyN"],
    ["KeyO", "KeyP", "BracketLeft", "KeyL", "Semicolon", "Quote"],
  ];
  clusters.forEach((codes, slot) => codes.forEach((code, i) => {
    check(`coop P${slot + 1} key ${code} -> ${i + 1}`, K.getCoopOptionForCode(code, slot) === i + 1, String(K.getCoopOptionForCode(code, slot)));
  }));
  check("coop clusters disjoint", new Set(clusters.flat()).size === 18, String(new Set(clusters.flat()).size));
  check("coop out-of-range slot unmapped", K.getCoopOptionForCode("KeyQ", 3) === null, String(K.getCoopOptionForCode("KeyQ", 3)));
  check("2P buzz keys Q/P", K.getCoopSlotForCode("KeyQ", 2) === 0 && K.getCoopSlotForCode("KeyP", 2) === 1 && K.getCoopSlotForCode("KeyB", 2) === null);
  check("3P buzz keys Q/B/P", K.getCoopSlotForCode("KeyQ", 3) === 0 && K.getCoopSlotForCode("KeyB", 3) === 1 && K.getCoopSlotForCode("KeyP", 3) === 2);
  check("normal layout diamond + number fallback", K.getNormalOptionForCode("KeyW", "diamond") === 4 && K.getNormalOptionForCode("Digit2", "diamond") === 2 && K.getNormalOptionForCode("KeyQ", "diamond") === null);
  check("normal layout grid + number fallback", K.getNormalOptionForCode("KeyQ", "grid") === 1 && K.getNormalOptionForCode("KeyD", "grid") === 6 && K.getNormalOptionForCode("Digit8", "grid") === 8);
  check("normal layout list", K.getNormalOptionForCode("Digit8", "list") === 8 && K.getNormalOptionForCode("KeyQ", "list") === null);
  const diamondLegend = K.renderNormalKeyLegend({ choiceLayout: "diamond" });
  check("diamond legend shows WASD/arrows", diamondLegend.includes("<kbd>W</kbd>/<kbd>↑</kbd> Y") && diamondLegend.includes("<kbd>D</kbd>/<kbd>→</kbd> B"), diamondLegend);
  const gridLegend = K.renderNormalKeyLegend({ choiceLayout: "grid" });
  check("grid legend shows QWEASD", gridLegend.includes("<kbd>Q</kbd><kbd>W</kbd><kbd>E</kbd>") && gridLegend.includes("<kbd>A</kbd><kbd>S</kbd><kbd>D</kbd>"), gridLegend);
  const listLegend = K.renderNormalKeyLegend({ choiceLayout: "list" });
  check("list legend shows number keys", listLegend.includes("<kbd>1</kbd>–<kbd>8</kbd>"), listLegend);
  const coopLegend = K.renderCoopKeyLegend("dev1", 3);
  check("coop legend shows all three clusters", ["<kbd>Q</kbd><kbd>W</kbd><kbd>E</kbd>", "<kbd>G</kbd><kbd>H</kbd><kbd>J</kbd>", "<kbd>O</kbd><kbd>P</kbd><kbd>[</kbd>"].every((s) => coopLegend.includes(s)) && coopLegend.includes("buzz in"), coopLegend);
}

// --- dedicated producer fixture: drives all producer-action calls below ---
const prod = pk.makePlayer("prod1", "Producer");
pk._store.participants.prod1 = prod;
pk._store.state.producerIds = ["prod1"];
const impostor = pk.makePlayer("impostor", "Impostor");
check(
  "non-producer producer-action rejected",
  (await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, impostor))?.ok === false,
  "impostor drove a host action",
);

// --- add device, set roster (roster RPC is coop-gated) ---
const dev1 = pk.makePlayer("dev1", "GroupA");
pk._store.participants.dev1 = dev1;
const dev2 = pk.makePlayer("dev2", "GroupB");
pk._store.participants.dev2 = dev2;
if (COOP) {
  const res = await pk._store.rpc["coop-roster"](
    { group: "GroupA", count: 2, names: ["Ann", "Bob"] },
    dev1,
  );
  check("roster ok", res?.ok === true, JSON.stringify(res));
  check(
    "roster stored",
    JSON.stringify(S().coopRosters?.dev1) === JSON.stringify({ group: "GroupA", slots: ["Ann", "Bob"] }),
    JSON.stringify(S().coopRosters?.dev1),
  );
} else {
  const res = await pk._store.rpc["coop-roster"](
    { group: "GroupA", count: 2, names: ["Ann", "Bob"] },
    dev1,
  );
  check("roster rejected off-coop", res?.ok === false, JSON.stringify(res));
}

// --- lock-after-buzz on, open ---
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["lockAfterBuzz", true] }, prod);
// Pin the pause-on-points toggle off for the reopen-behavior tests below;
// dedicated LAB-gating tests further down cover the default-on behavior.
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["closeBuzzersOnPointsGiven", false] }, prod);
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
check("round open", S().round?.status === "open", S().round?.status);

// Dedicated device for the pause-on-points gating probes below, so their
// rulings never shift dev1/dev2/dev3's exact-score expectations downstream.
const gate = pk.makePlayer("gate1", "Gate");
pk._store.participants.gate1 = gate;
if (COOP) {
  await pk._store.rpc["coop-roster"]({ group: "Gate", count: 1, names: [] }, gate);
}

if (COOP) {
  // --- buzz-in then answer ---
  const r = await pk._store.rpc.buzz({ coopSlot: 0, buzzIn: true }, dev1);
  check("buzz-in ok", r?.ok === true, JSON.stringify(r));
  check("control set", S().round?.coopControl === "coop:dev1:0", S().round?.coopControl);
  const r2 = await pk._store.rpc.buzz({ option: 3 }, dev1);
  check("option pick ok", r2?.ok === true, JSON.stringify(r2));
  const entryId = S().pendingLogId;
  check("locked with pending entry", S().round?.status === "locked" && !!entryId, `${S().round?.status} ${entryId}`);
  const entry = S().gameLog.find((e) => e.id === entryId);
  check("entry keyed to slot", entry?.scoreKey === "coop:dev1:0", JSON.stringify(entry?.scoreKey));
  // Buzz holds (frozen last frame) while the ruling pends — past the fresh
  // window, since the entry stays unresolved.
  const T0 = globalThis.__BUZZER_TEST__;
  check("buzz holds while ruling pends", T0.getCoopCharMoodForKey("coop:dev1:0", S().round) === "buzz", T0.getCoopCharMoodForKey("coop:dev1:0", S().round));
  await sleep(1600);
  check("buzz still holds while unresolved", T0.getCoopCharMoodForKey("coop:dev1:0", S().round) === "buzz", T0.getCoopCharMoodForKey("coop:dev1:0", S().round));

  // --- THE DEDUCTION TEST ---
  await pk._store.rpc["producer-action"]({ fn: "updateScoresForLogEntry", args: [entryId, -1000] }, prod);
  check("minus 1000 deducted", S().scores?.["coop:dev1:0"] === -1000, JSON.stringify(S().scores));

  // --- correct ruling on fresh round + sibling lock, other groups free ---
  await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
  await pk._store.rpc.buzz({ coopSlot: 1, buzzIn: true }, dev1);
  await pk._store.rpc.buzz({ option: 2 }, dev1);
  const entryId2 = S().pendingLogId;
  await pk._store.rpc["producer-action"]({ fn: "updateScoresForLogEntry", args: [entryId2, 1000] }, prod);
  check("plus 1000 awarded", S().scores?.["coop:dev1:1"] === 1000, JSON.stringify(S().scores));
  check(
    "sibling locked out",
    (S().round?.buzzedPlayerIds || []).includes("coop:dev1:0"),
    JSON.stringify(S().round?.buzzedPlayerIds),
  );
  await pk._store.rpc["coop-roster"]({ group: "GroupB", count: 1, names: [] }, dev2);
  pk._store.nextSender = dev2;
  const rOther = await pk._store.rpc.buzz({ option: 1 }, dev2);
  pk._store.nextSender = null;
  check("other group can still buzz", rOther?.ok === true, JSON.stringify(rOther));

  // --- pause-on-points is LAB-gated: toggle ON pauses after a positive ruling ---
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["closeBuzzersOnPointsGiven", true] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
  await pk._store.rpc.buzz({ coopSlot: 0, buzzIn: true }, gate);
  await pk._store.rpc.buzz({ option: 4 }, gate);
  const gateEntryId = S().pendingLogId;
  await pk._store.rpc["producer-action"]({ fn: "updateScoresForLogEntry", args: [gateEntryId, 1000] }, prod);
  check("positive ruling pauses with toggle on", S().round?.status === "closed", S().round?.status);
  // restore reopen behavior for downstream tests
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["closeBuzzersOnPointsGiven", false] }, prod);
} else {
  // --- plain equivalents: option buzz locks, ruling deducts/awards on pid ---
  const r = await pk._store.rpc.buzz({ option: 3 }, dev1);
  check("plain buzz ok", r?.ok === true, JSON.stringify(r));
  const entryId = S().pendingLogId;
  check("locked with pending entry", S().round?.status === "locked" && !!entryId, `${S().round?.status} ${entryId}`);
  const entry = S().gameLog.find((e) => e.id === entryId);
  check("entry keyed to pid", entry?.scoreKey === "dev1", JSON.stringify(entry?.scoreKey));

  // --- THE DEDUCTION TEST ---
  await pk._store.rpc["producer-action"]({ fn: "updateScoresForLogEntry", args: [entryId, -1000] }, prod);
  check("minus 1000 deducted", S().scores?.dev1 === -1000, JSON.stringify(S().scores));

  // --- correct ruling on fresh round ---
  await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
  await pk._store.rpc.buzz({ option: 2 }, dev1);
  const entryId2 = S().pendingLogId;
  await pk._store.rpc["producer-action"]({ fn: "updateScoresForLogEntry", args: [entryId2, 1000] }, prod);
  check("plus 1000 awarded", S().scores?.dev1 === 0, JSON.stringify(S().scores));

  // --- buzz-in flag is meaningless off-coop: plain option buzz still works ---
  await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
  const rOther = await pk._store.rpc.buzz({ option: 1 }, dev2);
  check("other player can still buzz", rOther?.ok === true, JSON.stringify(rOther));

  // --- pause-on-points is LAB-gated: toggle ON pauses after a positive ruling ---
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["closeBuzzersOnPointsGiven", true] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
  await pk._store.rpc.buzz({ option: 4 }, gate);
  const gateEntryId = S().pendingLogId;
  await pk._store.rpc["producer-action"]({ fn: "updateScoresForLogEntry", args: [gateEntryId, 1000] }, prod);
  check("positive ruling pauses with toggle on", S().round?.status === "closed", S().round?.status);
  // restore reopen behavior for downstream tests
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["closeBuzzersOnPointsGiven", false] }, prod);
}

// --- bingo quick-ruling NaN path (slot key in coop, pid off-coop) ---
queryMap["#bingo-word"] = { value: "BINGO" };
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "bingo"] }, prod);
check("bingo mode on", S().settings?.inputMode === "bingo", S().settings?.inputMode);
await pk._store.rpc["producer-action"]({ fn: "startBingo", args: [] }, prod);
check("bingo active", S().bingo?.active === true, JSON.stringify(S().bingo?.active));
await pk._store.rpc["producer-action"]({ fn: "setBingoTarget", args: [2] }, prod);
await pk._store.rpc["producer-action"]({ fn: "startBingoCycling", args: [] }, prod);
const bz = await pk._store.rpc["bingo-buzz"]({ litIndex: 2, litSlot: 0, coopSlot: 0 }, dev1);
check("bingo correct buzz", bz?.ok === true, JSON.stringify(bz));
const bingoEntry = S().gameLog.filter((e) => e.type === "bingo").pop();
const bingoKey = COOP ? "coop:dev1:0" : "dev1";
const before = S().scores?.[bingoKey];
await pk._store.rpc["producer-action"](
  { fn: "updateScoresForLogEntry", args: [bingoEntry.id, -500] },
  prod,
);
const after = S().scores?.[bingoKey];
check("bingo re-ruling finite", Number.isFinite(after), `before=${before} after=${after}`);
check("bingo minus applied", after === before - 1000, `before=${before} after=${after}`);

// --- no-lock open round: wrong answer deducts, round stays open ---
// (the open-requires-preset gate is coop-only)
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["lockAfterBuzz", false] }, prod);
await pk._store.rpc["producer-action"](
  { fn: "setHostSetting", args: ["correctOptions", undefined] },
  prod,
);
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
if (COOP) {
  check("open needs preset without lock", S().round?.status !== "open", S().round?.status);
} else {
  check("open without preset off-coop", S().round?.status === "open", S().round?.status);
}
// set preset via round state path: use correctOptions through toggleCorrectOption
await pk._store.rpc["producer-action"]({ fn: "toggleCorrectOption", args: [1] }, prod);
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
check("open with preset", S().round?.status === "open", S().round?.status);
const dev3 = pk.makePlayer("dev3", "GroupC");
pk._store.participants.dev3 = dev3;
if (COOP) {
  await pk._store.rpc["coop-roster"]({ group: "GroupC", count: 1, names: [] }, dev3);
  await pk._store.rpc.buzz({ coopSlot: 0, buzzIn: true }, dev3);
}
await pk._store.rpc.buzz({ option: 2 }, dev3); // wrong vs preset 1
const openEntry = S().gameLog.filter((e) => e.type === "buzz").pop();
if (COOP) {
  check("coop immediate wrong deducts while open", openEntry?.resolved === true && Number(openEntry?.awardedDelta || 0) < 0, JSON.stringify(openEntry?.awardedDelta));
  check("coop immediate wrong keeps round open", S().round?.status === "open", S().round?.status);
  check("coop immediate wrong sets no pending ruling", S().pendingLogId == null, JSON.stringify(S().pendingLogId));
  check("coop buzz face first (wrong held for flip)", S().coopMoods?.dev3 === undefined, JSON.stringify(S().coopMoods));
  await sleep(1100);
  check("coop wrong face flips after buzz", S().coopMoods?.dev3 === "wrong", JSON.stringify(S().coopMoods));
  // Wrong holds its last frame (no self-clear) until round reset.
  await sleep(1800);
  check("coop wrong holds last frame", S().coopMoods?.dev3 === "wrong", JSON.stringify(S().coopMoods));
  check(
    "coop wrong shown on avatar while held",
    globalThis.__BUZZER_TEST__.getCoopCharMoodForKey("dev3", S().round) === "wrong",
    globalThis.__BUZZER_TEST__.getCoopCharMoodForKey("dev3", S().round),
  );
}
await pk._store.rpc["producer-action"](
  { fn: "updateScoresForLogEntry", args: [openEntry.id, -1000] },
  prod,
);
check("open-round wrong deducts", S().scores?.dev3 === -1000, JSON.stringify(S().scores));
check("open round stays open on wrong", S().round?.status === "open", S().round?.status);
// re-edit the same ruling: flip to +1000 then back to -1000
await pk._store.rpc["producer-action"](
  { fn: "updateScoresForLogEntry", args: [openEntry.id, 1000] },
  prod,
);
check("re-edit to plus", S().scores?.dev3 === 1000, JSON.stringify(S().scores?.dev3));
await pk._store.rpc["producer-action"](
  { fn: "updateScoresForLogEntry", args: [openEntry.id, -1000] },
  prod,
);
check("re-edit back to minus", S().scores?.dev3 === -1000, JSON.stringify(S().scores?.dev3));
// --- toggle has no effect off-LAB: non-coop scoring waits for the close,
// round stays open; coop scores immediately and also stays open ---
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["closeBuzzersOnPointsGiven", true] }, prod);
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
if (COOP) {
  await pk._store.rpc.buzz({ coopSlot: 0, buzzIn: true }, gate);
}
await pk._store.rpc.buzz({ option: 1 }, gate); // correct vs preset 1
const labOffEntry = S().gameLog.filter((e) => e.type === "buzz").pop();
if (COOP) {
  check("coop immediate correct awards while open", labOffEntry?.resolved === true && Number(labOffEntry?.awardedDelta || 0) > 0, JSON.stringify(labOffEntry?.awardedDelta));
  check("coop immediate correct sets no pending ruling", S().pendingLogId == null, JSON.stringify(S().pendingLogId));
  check("coop buzz face first (correct held for flip)", S().coopMoods?.gate1 === undefined, JSON.stringify(S().coopMoods));
  await sleep(1100);
  check("coop correct face flips after buzz", S().coopMoods?.gate1 === "correct", JSON.stringify(S().coopMoods));
} else {
  check("off-LAB correct held while open", labOffEntry?.resolved !== true && Number(labOffEntry?.awardedDelta || 0) === 0, JSON.stringify(labOffEntry?.awardedDelta));
}
check("toggle has no effect off-LAB", S().round?.status === "open", S().round?.status);
await pk._store.rpc["producer-action"]({ fn: "pauseBuzzers", args: [] }, prod);
const labOffEntryClosed = S().gameLog.find((e) => e.id === labOffEntry.id);
check("off-LAB correct auto-awards on close", Number(labOffEntryClosed?.awardedDelta) > 0, JSON.stringify(labOffEntryClosed?.awardedDelta));
check("pause closes round", S().round?.status === "closed", S().round?.status);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["closeBuzzersOnPointsGiven", false] }, prod);
// Retire the gating probe: later team-mode tests (e.g. quixort shared-team
// start) require every participant to hold a team assignment.
delete pk._store.participants.gate1;
try {
  const rosters = { ...(S().coopRosters || {}) };
  delete rosters.gate1;
  pk._store.state.coopRosters = rosters;
  for (const k of Object.keys(S().scores || {})) {
    if (k === "gate1" || String(k).startsWith("coop:gate1:")) delete S().scores[k];
  }
} catch {}

// --- face scope: buzz lights only the buzzing slot, never locked siblings ---
// (sibling lockout shares buzzedPlayerIds, so the face must come from actual
// log buzzes). Uses a throwaway 2-slot device, retired exactly like gate1.
if (COOP) {
  const devX = pk.makePlayer("devX", "GroupX");
  pk._store.participants.devX = devX;
  await pk._store.rpc["coop-roster"]({ group: "GroupX", count: 2, names: ["X1", "X2"] }, devX);
  await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
  check("reopen for face-scope probe", S().round?.status === "open", S().round?.status);
  await pk._store.rpc.buzz({ coopSlot: 0, buzzIn: true }, devX);
  await pk._store.rpc.buzz({ option: 1, coopSlot: 0 }, devX); // correct → instant + sibling lockout
  const T = globalThis.__BUZZER_TEST__;
  check("buzz face only on the buzzing slot", T.getCoopCharMoodForKey("coop:devX:0", S().round) === "buzz", T.getCoopCharMoodForKey("coop:devX:0", S().round));
  check("locked sibling shows no buzz face", T.getCoopCharMoodForKey("coop:devX:1", S().round) === "idle", T.getCoopCharMoodForKey("coop:devX:1", S().round));
  delete pk._store.participants.devX;
  try {
    const rosters = { ...(S().coopRosters || {}) };
    delete rosters.devX;
    pk._store.state.coopRosters = rosters;
    for (const k of Object.keys(S().scores || {})) {
      if (k === "devX" || String(k).startsWith("coop:devX:")) delete S().scores[k];
    }
  } catch {}
}

// --- text mode deduction ---
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "text"] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["lockAfterBuzz", true] }, prod);
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
await pk._store.rpc.buzz({ answerText: "wrong answer", coopSlot: 0 }, dev3);
const textEntry = S().gameLog.filter((e) => e.type === "buzz").pop();
await pk._store.rpc["producer-action"](
  { fn: "updateScoresForLogEntry", args: [textEntry.id, -1000] },
  prod,
);
check("text wrong deducts", S().scores?.dev3 === -2000, JSON.stringify(S().scores?.dev3));

// --- rendered HTML viewpoints: host, player, audience ---
const { mount: _mount } = await import("./dom-stub.mjs");
warnings.length = 0;
// host view: trigger a render via a no-op-ish host call, assert score visible
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
check(
  "host view shows deducted score",
  _mount.innerHTML.includes("-2000"),
  `html len=${_mount.innerHTML.length}`,
);
// player view: become dev1, trigger render via a text answer on fresh round
pk._store.self = dev1;
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
await pk._store.rpc.buzz({ answerText: "player view probe", coopSlot: 0 }, dev1);
if (COOP) {
  check(
    "player view renders group panel",
    _mount.innerHTML.includes("GroupA") || _mount.innerHTML.includes("Ann"),
    `html len=${_mount.innerHTML.length}`,
  );
  check(
    "player view shows score",
    _mount.innerHTML.includes("-1500"),
    "dev1 slot0 should show -1500",
  );
} else {
  const d1 = S().scores?.dev1 ?? 0;
  check(
    "player view renders panel",
    _mount.innerHTML.includes("GroupA"),
    `html len=${_mount.innerHTML.length}`,
  );
  check(
    "player view shows pid score",
    _mount.innerHTML.includes(`>${d1}<`),
    `dev1 should show ${d1}`,
  );
}
// audience view: become a display client, open fresh round to trigger render
const disp = pk.makePlayer("disp1", "Audience Display", "display");
pk._store.participants.disp1 = disp;
pk._store.self = disp;
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
check(
  "audience view renders",
  _mount.innerHTML.includes("audience-layout"),
  `html len=${_mount.innerHTML.length}`,
);
check(
  "audience view shows score",
  _mount.innerHTML.includes("-1000") || _mount.innerHTML.includes("-2000"),
  "audience should reflect deducted scores",
);
check(
  "no render warnings",
  !warnings.some((w) => w.includes("[render]")),
  warnings.filter((w) => w.includes("[render]")).join(" | ").slice(0, 500),
);

// --- input preservation across renders ---
// Test that draft values in inputs survive re-renders (host tick, rulings, etc.)
{
  const T = globalThis.__BUZZER_TEST__;
  const { _resetPreservedElements, createMockElement, getDoc } = await import("./dom-stub.mjs");
  const doc = getDoc();
  _resetPreservedElements();

  // 1. Known ID preservation (prejoin-name) - create the element first
  const nameInput = createMockElement({ id: "prejoin-name", value: "Initial" });
  nameInput.value = "Typed Name";
  nameInput.focus();
  nameInput.setSelectionRange(5, 9);
  T.hostTick();
  const preservedName = doc.getElementById("prejoin-name");
  check("known ID value preserved", preservedName?.value === "Typed Name", `value=${preservedName?.value}`);
  check("known ID focus preserved", doc.activeElement === preservedName, "focus lost");
  check("known ID selection preserved", preservedName?.selectionStart === 5 && preservedName?.selectionEnd === 9, `sel=${preservedName?.selectionStart}-${preservedName?.selectionEnd}`);

  // 2. Checkbox preservation (prejoin-coop)
  const coopInput = createMockElement({ id: "prejoin-coop", type: "checkbox", checked: false });
  coopInput.checked = true;
  T.hostTick();
  const preservedCoop = doc.getElementById("prejoin-coop");
  check("checkbox checked preserved", preservedCoop?.checked === true, `checked=${preservedCoop?.checked}`);

  // 3. Ruling input preservation (data-log-input)
  const testEntryId = "test-entry-123";
  const rulingInput = createMockElement({
    id: "", // no id, uses data-log-input
    dataset: { logInput: testEntryId },
    value: "100",
  });
  rulingInput.focus();
  rulingInput.setSelectionRange(1, 3);
  T.hostTick();
  const preservedRuling = doc.querySelector(`[data-log-input="${testEntryId}"]`);
  check("ruling input value preserved", preservedRuling?.value === "100", `value=${preservedRuling?.value}`);
  check("ruling input focus preserved", doc.activeElement === preservedRuling, "focus lost on ruling input");
  check("ruling input selection preserved", preservedRuling?.selectionStart === 1 && preservedRuling?.selectionEnd === 3, `sel=${preservedRuling?.selectionStart}-${preservedRuling?.selectionEnd}`);

  // 4. Generic fallback: input NOT in PRESERVED_INPUT_IDS
  const customInput = createMockElement({ id: "custom-input-not-in-list", value: "custom draft" });
  customInput.focus();
  T.hostTick();
  const preservedCustom = doc.getElementById("custom-input-not-in-list");
  check("generic fallback preserves unknown input", preservedCustom?.value === "custom draft", `value=${preservedCustom?.value}`);
  check("generic fallback preserves focus", doc.activeElement === preservedCustom, "focus lost on custom input");

  // 5. Multiple inputs preserved simultaneously
  const inputA = createMockElement({ id: "multi-a", value: "A" });
  const inputB = createMockElement({ id: "multi-b", value: "B" });
  const inputC = createMockElement({ id: "multi-c", value: "C" });
  inputB.focus();
  T.hostTick();
  check("multi-input A preserved", doc.getElementById("multi-a")?.value === "A", "A lost");
  check("multi-input B preserved", doc.getElementById("multi-b")?.value === "B", "B lost");
  check("multi-input C preserved", doc.getElementById("multi-c")?.value === "C", "C lost");
  check("multi-input focus preserved", doc.activeElement === inputB, "focus lost on multi");

  // 6. Value change during edit is preserved (not overwritten by queryMap)
  // Create a fresh element to test queryMap doesn't overwrite typed value
  const nameInput2 = createMockElement({ id: "prejoin-name-2", value: "From QueryMap" });
  nameInput2.value = "User Typed This";
  nameInput2.focus();
  T.hostTick();
  const preservedName2 = doc.getElementById("prejoin-name-2");
  check("typed value wins over queryMap", preservedName2?.value === "User Typed This", `value=${preservedName2?.value}`);

  // 7. select element preservation (optionCount, etc.)
  const selectEl = createMockElement({
    id: "prejoin-team-mode",
    tagName: "SELECT",
    value: "alliance",
  });
  selectEl.focus();
  T.hostTick();
  const preservedSelect = doc.getElementById("prejoin-team-mode");
  check("select value preserved", preservedSelect?.value === "alliance", `value=${preservedSelect?.value}`);
  check("select focus preserved", doc.activeElement === preservedSelect, "focus lost on select");
}

pk._store.self = pk._store.participants.host1;

// --- exact host click paths: quick-minus, ruling card, typed apply ---
// (clear the preset left over from the no-lock test so rulings are manual)
await pk._store.rpc["producer-action"]({ fn: "toggleCorrectOption", args: [1] }, prod);
function clickBtn(dataset, selector) {
  const scoped = {
    dataset,
    closest: (s) => (s === selector ? scoped : null),
  };
  for (const fn of mount._listeners.click || []) fn({ target: scoped });
}
function clickQuick(dataset) {
  clickBtn(dataset, dataset.logQuick !== undefined ? "[data-log-quick]" : dataset.ruling !== undefined ? "[data-ruling]" : "[data-log-apply]");
}
const qm = queryMap;
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
await pk._store.rpc.buzz({ option: 2 }, dev3);
const qEntry = S().gameLog.filter((e) => e.type === "buzz").pop();
const beforeQ = S().scores?.dev3;
clickQuick({ logQuick: "minus", logId: qEntry.id });
check("quick-minus deducts", S().scores?.dev3 === beforeQ - 1000, `before=${beforeQ} after=${S().scores?.dev3}`);
// ruling card path on a fresh entry
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
await pk._store.rpc.buzz({ option: 1 }, dev3);
const rEntry = S().gameLog.filter((e) => e.type === "buzz").pop();
const beforeR = S().scores?.dev3;
clickQuick({ ruling: String(-1000), logId: rEntry.id });
check("ruling-card minus deducts", S().scores?.dev3 === beforeR - 1000, `before=${beforeR} after=${S().scores?.dev3}`);
// typed apply path
qm[`[data-log-input="${rEntry.id}"]`] = { value: "-250" };
const beforeApply = S().scores?.dev3;
clickQuick({ logApply: rEntry.id });
check("typed apply re-rules", S().scores?.dev3 === beforeApply + 750, `before=${beforeApply} after=${S().scores?.dev3}`);

// --- auto-rule: preset judges both sides ---
await pk._store.rpc["producer-action"]({ fn: "toggleCorrectOption", args: [2] }, prod);
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
await pk._store.rpc.buzz({ option: 1 }, dev2);
const autoWrong = S().gameLog.filter((e) => e.type === "buzz").pop();
check("auto-rule wrong deducts", S().scores?.dev2 === -1000, JSON.stringify(S().scores?.dev2));
check("auto-rule wrong resolved", autoWrong?.awardedDelta === -1000, JSON.stringify(autoWrong?.awardedDelta));
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
await pk._store.rpc.buzz({ option: 2 }, dev2);
const autoRight = S().gameLog.filter((e) => e.type === "buzz").pop();
check("auto-rule correct awards", S().scores?.dev2 === 0, JSON.stringify(S().scores?.dev2));
check("auto-rule correct resolved", autoRight?.awardedDelta === 1000, JSON.stringify(autoRight?.awardedDelta));
await pk._store.rpc["producer-action"]({ fn: "toggleCorrectOption", args: [2] }, prod);

// --- NON-COOP free-for-all: buzz -> minus ruling deducts ---
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["coopertitionEnabled", false] }, prod);
check("coop off", S().settings?.coopertitionEnabled === false, JSON.stringify(S().settings?.coopertitionEnabled));
const plain = pk.makePlayer("plain1", "Solo");
pk._store.participants.plain1 = plain;
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
const rb = await pk._store.rpc.buzz({ option: 2 }, plain);
check("plain buzz ok", rb?.ok === true, JSON.stringify(rb));
const pEntry = S().gameLog.filter((e) => e.type === "buzz").pop();
const pBefore = S().scores?.plain1 || 0;
clickQuick({ logQuick: "minus", logId: pEntry.id });
check("non-coop quick-minus deducts", S().scores?.plain1 === pBefore - 1000, `before=${pBefore} after=${S().scores?.plain1}`);

// --- screw fully banned in coop (player RPC rejected, host button hidden);
// --- off-coop the same screw flow must initiate normally ---
if (COOP) {
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["coopertitionEnabled", true] }, prod);
}
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
if (COOP) {
  const screwRes = await pk._store.rpc.screw({ screweeId: null }, dev1);
  check("screw RPC rejected in coop", screwRes?.ok === false, JSON.stringify(screwRes));
  check("no screw activated", S().round?.screw?.active !== true, JSON.stringify(S().round?.screw?.active));
  check("host screw button hidden in coop", !mount.innerHTML.includes("Screw a Player"), "button present");
} else {
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["allowScrewing", true] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["screwMode", "individual"] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
  check("host screw button visible off-coop", mount.innerHTML.includes("Screw a Player"), "button missing");
  const screwRes = await pk._store.rpc.screw({ screweeId: null }, dev1);
  check("screw initiates off-coop", screwRes?.ok === true, JSON.stringify(screwRes));
  await pk._store.rpc["producer-action"]({ fn: "resetScrews", args: [] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "closeScrewMode", args: [] }, prod);
}

// --- fibbage/disordat allowed in coop via quirk mode (one unit/device) ---
if (COOP) {
  check("host mode hints mention quirk", mount.innerHTML.includes("Runs in quirk mode"), "quirk copy missing");
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "fibbage"] }, prod);
  check("fibbage mode entered in coop (quirk)", S().settings?.inputMode === "fibbage", S().settings?.inputMode);
  check("host fibbage button enabled in coop", !/data-set-mode="fibbage"[^>]*disabled/.test(mount.innerHTML), "button still disabled");
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "disordat"] }, prod);
  check("disordat mode entered in coop (quirk)", S().settings?.inputMode === "disordat", S().settings?.inputMode);
  check("host disordat button enabled in coop", !/data-set-mode="disordat"[^>]*disabled/.test(mount.innerHTML), "button still disabled");
  const ddClaimCoop = await pk._store.rpc["disordat-claim"]({ q: 0 }, dev1);
  check("disordat claim is a no-op in quirk", ddClaimCoop?.ok === false && /no claim/i.test(ddClaimCoop?.reason || ""), JSON.stringify(ddClaimCoop));
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
} else {
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "disordat"] }, prod);
  check("disordat mode entered off-coop", S().settings?.inputMode === "disordat", S().settings?.inputMode);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
}

// --- roster grow/shrink accounting: no orphans, no jumps (coop-only) ---
const dev4 = pk.makePlayer("dev4", "GroupD");
pk._store.participants.dev4 = dev4;
if (COOP) {
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["coopAllowEdit", true] }, prod);
  await pk._store.rpc["coop-roster"]({ group: "GroupD", count: 1, names: [] }, dev4);
  await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
  await pk._store.rpc.buzz({ option: 1 }, dev4);
  const d4e = S().gameLog.filter((e) => e.type === "buzz").pop();
  await pk._store.rpc["producer-action"]({ fn: "updateScoresForLogEntry", args: [d4e.id, 500] }, prod);
  check("1-slot earns on pid", S().scores?.dev4 === 500, JSON.stringify(S().scores?.dev4));
  await pk._store.rpc["coop-roster"]({ group: "GroupD", count: 3, names: ["D1", "D2", "D3"] }, dev4);
  check("grow folds pid into slot0", S().scores?.["coop:dev4:0"] === 500, JSON.stringify(S().scores));
  check("grow clears pid", S().scores?.dev4 === undefined, JSON.stringify(S().scores?.dev4));
  await pk._store.rpc["coop-roster"]({ group: "GroupD", count: 1, names: [] }, dev4);
  check("shrink restores pid", S().scores?.dev4 === 500, JSON.stringify(S().scores?.dev4));
  check("shrink clears stale slot0", S().scores?.["coop:dev4:0"] === undefined, JSON.stringify(S().scores?.["coop:dev4:0"]));
}

// --- disordat one-play (non-coop): pick, answer all, auto-finalize + score ---
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["coopertitionEnabled", false] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "disordat"] }, prod);
check("disordat mode entered non-coop", S().settings?.inputMode === "disordat", S().settings?.inputMode);
for (let q = 0; q < 7; q++) {
  clickBtn({ q: String(q), answer: ["dis", "dat", "dis", "dat", "dis", "dat", "dis"][q] }, "[data-disordat-answer-chip]");
}
clickBtn({ disordatStart: "onePlayTimed" }, "[data-disordat-start]");
await sleep(20);
check("one-play pending pick", S().disordat?.pendingPick === true, JSON.stringify(S().disordat?.pendingPick));
clickBtn({ disordatPickPlayer: "dev1" }, "[data-disordat-pick-player]");
check("one-play pick honored", S().disordat?.activePlayerId === "dev1", S().disordat?.activePlayerId);
const ddOther = await pk._store.rpc["disordat-answer"]({ q: 0, answer: S().disordat.answers[0] }, dev2);
check("non-active player rejected", ddOther?.ok === false, JSON.stringify(ddOther));
const ddBefore = S().scores?.dev1 || 0;
for (let q = 0; q < 7; q++) {
  if (S().disordat?.phase !== "playing") break;
  await pk._store.rpc["disordat-answer"]({ q, answer: S().disordat.answers[q] }, dev1);
}
check("disordat auto-finalized", S().disordat?.phase === "results", S().disordat?.phase);
check(
  "disordat credited (non-coop)",
  (S().scores?.dev1 || 0) - ddBefore >= 2100,
  `before=${ddBefore} after=${S().scores?.dev1}`,
);
clickBtn({}, "[data-disordat-reset]");
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
if (COOP) {
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["coopertitionEnabled", true] }, prod);
  check("coop re-enabled after disordat", S().settings?.coopertitionEnabled === true, JSON.stringify(S().settings?.coopertitionEnabled));
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "fourway"] }, prod);
  check("fourway mode entered in coop (quirk)", S().settings?.inputMode === "fourway", S().settings?.inputMode);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
}

// --- bingo host progress per-slot in coop ---
if (COOP) {
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "bingo"] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "startBingo", args: [] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "setBingoTarget", args: [1] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "startBingoCycling", args: [] }, prod);
  await pk._store.rpc["bingo-buzz"]({ litIndex: 1, litSlot: 0, coopSlot: 0 }, dev1);
  check("host progress shows slot", mount.innerHTML.includes("Ann"), "slot name missing from host panel");
}

// --- Wen: correct scores, no collection, no winner ---
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "wendithapn"] }, prod);
await pk._store.rpc["producer-action"]({ fn: "startBingo", args: [] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setBingoTarget", args: [0] }, prod);
await pk._store.rpc["producer-action"]({ fn: "startBingoCycling", args: [] }, prod);
const d2Before = S().scores?.dev2 || 0;
const wenRes = await pk._store.rpc["bingo-buzz"]({ litIndex: 0, litSlot: 0 }, dev2);
check("wen correct buzz", wenRes?.ok === true, JSON.stringify(wenRes));
check("wen awards 500", (S().scores?.dev2 || 0) - d2Before === 500, JSON.stringify(S().scores?.dev2));
check("wen collects nothing", Object.keys(S().bingo?.playerItems || {}).length === 0, JSON.stringify(S().bingo?.playerItems));
await pk._store.rpc["producer-action"]({ fn: "endBingo", args: [] }, prod);

// --- moods: wrong holds until reset; correct self-clears (faces are coop-only) ---
if (COOP) {
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
  await pk._store.rpc.buzz({ option: 3 }, dev2);
  const moodEntry = S().gameLog.filter((e) => e.type === "buzz").pop();
  await pk._store.rpc["producer-action"]({ fn: "updateScoresForLogEntry", args: [moodEntry.id, -1000] }, prod);
  check("wrong face set", S().coopMoods?.dev2 === "wrong", JSON.stringify(S().coopMoods));
  await pk._store.rpc["producer-action"]({ fn: "resetRound", args: [] }, prod);
  const rewound = S().coopMoods || {};
  check("reset rewinds held wrong faces", rewound.dev2 === "rewind" && !Object.values(rewound).includes("wrong"), JSON.stringify(rewound));
  check(
    "rewind shows reverse wrong on avatar",
    globalThis.__BUZZER_TEST__.getCoopCharMoodForKey("dev2", S().round) === "rewind",
    globalThis.__BUZZER_TEST__.getCoopCharMoodForKey("dev2", S().round),
  );
  await sleep(1800);
  check("rewind settles to idle", Object.keys(S().coopMoods || {}).length === 0, JSON.stringify(S().coopMoods));
  check(
    "idle end-state on avatar after rewind",
    globalThis.__BUZZER_TEST__.getCoopCharMoodForKey("dev2", S().round) === "idle",
    globalThis.__BUZZER_TEST__.getCoopCharMoodForKey("dev2", S().round),
  );
  await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
  await pk._store.rpc.buzz({ option: 4 }, dev2);
  const moodEntry2 = S().gameLog.filter((e) => e.type === "buzz").pop();
  await pk._store.rpc["producer-action"]({ fn: "updateScoresForLogEntry", args: [moodEntry2.id, 1000] }, prod);
  check("correct face set", S().coopMoods?.dev2 === "correct" || S().coopMoods?.["coop:dev2:0"] === "correct", JSON.stringify(S().coopMoods));
  await sleep(1800);
  check("correct face self-clears", !S().coopMoods?.dev2 && !S().coopMoods?.["coop:dev2:0"], JSON.stringify(S().coopMoods));
  check(
    "correct idle end-state on avatar",
    globalThis.__BUZZER_TEST__.getCoopCharMoodForKey("dev2", S().round) === "idle"
      && globalThis.__BUZZER_TEST__.getCoopCharMoodForKey("coop:dev2:0", S().round) === "idle",
    "stale judged face",
  );
  // A new round (open, not just reset) rewinds held wrong faces too: reverse
  // playback, then idle.
  await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
  await pk._store.rpc.buzz({ option: 3 }, dev2);
  const moodEntry3 = S().gameLog.filter((e) => e.type === "buzz").pop();
  await pk._store.rpc["producer-action"]({ fn: "updateScoresForLogEntry", args: [moodEntry3.id, -1000] }, prod);
  check("wrong face set before new round", S().coopMoods?.dev2 === "wrong", JSON.stringify(S().coopMoods));
  await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
  check("new round rewinds held wrong", S().coopMoods?.dev2 === "rewind", JSON.stringify(S().coopMoods));
  await sleep(1500);
  check("open rewind settles to idle", Object.keys(S().coopMoods || {}).length === 0, JSON.stringify(S().coopMoods));
}

// --- coop faces play once per action: repeats render frozen, new actions replay ---
if (COOP) {
  const fT = globalThis.__BUZZER_TEST__;
  fT.setCoopCharArt(1, "base", "/1.png");
  fT.setCoopCharArt(1, "buzz", "/1-buzz.png", 4);
  fT.setCoopCharArt(1, "wrong", "/1-wrong.png", 4);
  fT.setCoopCharArt(1, "correct", "/1-correct.png", 4);
  fT.resetCoopFaceSeen();
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
  await pk._store.rpc.buzz({ option: 3 }, dev2);
  const faceEntry0 = S().gameLog.filter((e) => e.type === "buzz").pop();
  const faceKey = faceEntry0?.scoreKey || "dev2";
  check("buzz mood for face test", fT.getCoopCharMoodForKey(faceKey, S().round) === "buzz", fT.getCoopCharMoodForKey(faceKey, S().round));
  const buzzFirst = fT.getCoopCharHtml(0, "buzz", "", faceKey);
  check("buzz strip plays on first render", buzzFirst.includes("coop-avatar-strip") && !buzzFirst.includes("is-held"), buzzFirst.slice(0, 160));
  await sleep(200);
  const buzzRepeat = fT.getCoopCharHtml(0, "buzz", "", faceKey);
  check("buzz strip frozen on re-render", buzzRepeat.includes("is-held") && buzzRepeat.includes("animation:none"), buzzRepeat.slice(0, 200));
  const faceEntry = S().gameLog.filter((e) => e.type === "buzz").pop();
  await pk._store.rpc["producer-action"]({ fn: "updateScoresForLogEntry", args: [faceEntry.id, -1000] }, prod);
  const wrongFirst = fT.getCoopCharHtml(0, "wrong", "", faceKey);
  check("wrong strip plays once when judged", wrongFirst.includes("coop-avatar-strip") && !wrongFirst.includes("is-held"), wrongFirst.slice(0, 160));
  await sleep(200);
  const wrongRepeat = fT.getCoopCharHtml(0, "wrong", "", faceKey);
  check("wrong strip holds frozen frame", wrongRepeat.includes("is-held") && wrongRepeat.includes("100% 50%"), wrongRepeat.slice(0, 200));
  await pk._store.rpc["producer-action"]({ fn: "resetRound", args: [] }, prod);
  const rewindFirst = fT.getCoopCharHtml(0, "rewind", "", faceKey);
  check("rewind plays once on reset", rewindFirst.includes("coop-avatar-strip") && !rewindFirst.includes("is-held"), rewindFirst.slice(0, 160));
  await sleep(200);
  const rewindRepeat = fT.getCoopCharHtml(0, "rewind", "", faceKey);
  check("rewind frozen on re-render", rewindRepeat.includes("is-held"), rewindRepeat.slice(0, 200));
  await sleep(1200);
  fT.resetCoopFaceSeen();
}

// --- buzz handoff: keypress preview then host entry plays exactly once total ---
// Uses a fresh device so no prior-round entry for its key can shadow the
// optimistic preview path (round numbers are reused across tests).
if (COOP) {
  const hT = globalThis.__BUZZER_TEST__;
  const devH = pk.makePlayer("devH", "GroupH");
  pk._store.participants.devH = devH;
  await pk._store.rpc["coop-roster"]({ group: "GroupH", count: 1, names: [] }, devH);
  hT.resetCoopFaceSeen();
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
  hT.noteCoopLocalBuzz("devH");
  const prevHtml = hT.getCoopCharHtml(0, "buzz", "", "devH");
  check("keypress preview plays once", prevHtml.includes("coop-avatar-strip") && !prevHtml.includes("is-held"), prevHtml.slice(0, 160));
  await pk._store.rpc.buzz({ option: 3 }, devH);
  const handHtml = hT.getCoopCharHtml(0, "buzz", "", "devH");
  check("entry handoff holds final frame (no replay)", handHtml.includes("is-held"), handHtml.slice(0, 200));
  hT.noteCoopLocalBuzz(null);
  hT.resetCoopFaceSeen();
  // Fixture cleanup: later tests (e.g. quixort shared tracks) require every
  // live player assigned to a team, so the handoff device must leave.
  delete pk._store.participants.devH;
  try { delete S().coopRosters?.devH; } catch {}
  try { delete S().scores?.devH; } catch {}
  try { delete S().teamAssignments?.devH; } catch {}
}

// --- coop: lockout completing the eligible set closes the round ---
// A solved group must not dangle the round OPEN for slots that can no
// longer buzz. Narrow the field (snapshots restored after) so completion
// is reachable with dev1 (2 slots) + dev2 (1 slot).
if (COOP) {
  const snapParts = { ...pk._store.participants };
  const snapScores = JSON.parse(JSON.stringify(S().scores || {}));
  const snapMoods = JSON.parse(JSON.stringify(S().coopMoods || {}));
  const snapTeams = JSON.parse(JSON.stringify(S().teamAssignments || {}));
  const snapRosters = JSON.parse(JSON.stringify(S().coopRosters || {}));
  for (const pid of Object.keys(pk._store.participants)) {
    if (pid !== "host1" && pid !== "prod1" && pid !== "dev1" && pid !== "dev2") {
      delete pk._store.participants[pid];
    }
  }
  await pk._store.rpc["producer-action"]({ fn: "resetRound", args: [] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["lockAfterBuzz", false] }, prod);
  if (!((S().round?.correctOptions || []).map(Number).includes(1))) {
    await pk._store.rpc["producer-action"]({ fn: "toggleCorrectOption", args: [1] }, prod);
  }
  await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
  check("completion round open", S().round?.status === "open", S().round?.status);
  await pk._store.rpc.buzz({ coopSlot: 0, buzzIn: true }, dev1);
  const solveRes = await pk._store.rpc.buzz({ option: 1 }, dev1);
  check("solve accepted", solveRes?.ok === true, JSON.stringify(solveRes));
  check(
    "solver siblings locked out",
    (S().round?.buzzedPlayerIds || []).includes("coop:dev1:0") && (S().round?.buzzedPlayerIds || []).includes("coop:dev1:1"),
    JSON.stringify(S().round?.buzzedPlayerIds),
  );
  check("round stays open for other groups", S().round?.status === "open", S().round?.status);
  await pk._store.rpc.buzz({ option: 3 }, dev2);
  check("round closes when eligible set complete", S().round?.status === "closed", `${S().round?.status} ${JSON.stringify(S().round?.buzzedPlayerIds)}`);
  pk._store.participants = snapParts;
  pk._store.state.scores = snapScores;
  pk._store.state.coopMoods = snapMoods;
  pk._store.state.teamAssignments = snapTeams;
  pk._store.state.coopRosters = snapRosters;
  // Leave an openable round behind: completed rounds are terminally closed
  // (same as timeout/all-eligible closes), so reset to IDLE for the next block.
  await pk._store.rpc["producer-action"]({ fn: "resetRound", args: [] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["lockAfterBuzz", true] }, prod);
}

// --- coop analytics: hidden until the post-round; points land instantly ---
if (COOP) {
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["lockAfterBuzz", false] }, prod);
  if (!((S().round?.correctOptions || []).map(Number).includes(1))) {
    await pk._store.rpc["producer-action"]({ fn: "toggleCorrectOption", args: [1] }, prod);
  }
  await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
  pk._store.self = pk._store.participants.host1;
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
  await sleep(50);
  check("coop analytics hidden while open", !_mount.innerHTML.includes("data-analytics-card"), "card leaked mid-round");
  // Optimistic keypress preview lights the slot face before host state lands.
  const cT = globalThis.__BUZZER_TEST__;
  cT.noteCoopLocalBuzz("coop:dev1:1");
  check("keypress preview lights buzz face", cT.getCoopCharMoodForKey("coop:dev1:1", S().round) === "buzz", cT.getCoopCharMoodForKey("coop:dev1:1", S().round));
  cT.noteCoopLocalBuzz(null);
  check("preview clears to idle", cT.getCoopCharMoodForKey("coop:dev1:1", S().round) === "idle", cT.getCoopCharMoodForKey("coop:dev1:1", S().round));
  await pk._store.rpc.buzz({ option: 2 }, dev2);
  await pk._store.rpc.buzz({ option: 2 }, dev3);
  const coopAEntries = S().gameLog.filter((e) => e?.type === "buzz" && Number(e.roundId) === Number(S().round?.roundNumber));
  check("coop instant scoring while open", coopAEntries.length === 2 && coopAEntries.every((e) => e.resolved === true && Number(e.awardedDelta || 0) < 0), JSON.stringify(coopAEntries.map((e) => e.awardedDelta)));
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
  await sleep(50);
  check("coop analytics stays hidden with instant scores", !_mount.innerHTML.includes("data-analytics-card"), "card leaked after instant scoring");
  await pk._store.rpc["producer-action"]({ fn: "pauseBuzzers", args: [] }, prod);
  check("coop post-round closed", S().round?.status === "closed", S().round?.status);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
  let coopAHtml = "";
  for (let i = 0; i < 20 && !coopAHtml.includes("2 picks"); i++) {
    await sleep(50);
    coopAHtml = _mount.innerHTML;
  }
  check("coop analytics shown post-round", coopAHtml.includes("data-analytics-card") && coopAHtml.includes("2 picks"), `len=${coopAHtml.length}`);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["lockAfterBuzz", true] }, prod);
}

// --- control mismatch: other slots/devices rejected while held (coop-only) ---
if (COOP) {
  await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
  await pk._store.rpc.buzz({ coopSlot: 0, buzzIn: true }, dev1);
  const steal = await pk._store.rpc.buzz({ coopSlot: 0, buzzIn: true }, dev2);
  check("control steal rejected", steal?.ok === false, JSON.stringify(steal));
  const sibSteal = await pk._store.rpc.buzz({ coopSlot: 1, buzzIn: true }, dev1);
  check("sibling steal rejected", sibSteal?.ok === false, JSON.stringify(sibSteal));
  await pk._store.rpc.buzz({ option: 2 }, dev1);
}

// --- NaN ruling is a silent no-op, scores untouched ---
const nanEntry = S().gameLog.filter((e) => e.type === "buzz").pop();
const nanBefore = JSON.stringify(S().scores);
await pk._store.rpc["producer-action"]({ fn: "updateScoresForLogEntry", args: [nanEntry.id, NaN] }, prod);
check("NaN ruling no-op", JSON.stringify(S().scores) === nanBefore, `${nanBefore} -> ${JSON.stringify(S().scores)}`);
await pk._store.rpc["producer-action"]({ fn: "updateScoresForLogEntry", args: [nanEntry.id, -500] }, prod);

// --- disordat host-paced (non-coop): answer direct, no claim needed ---
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["coopertitionEnabled", false] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "disordat"] }, prod);
clickBtn({}, "[data-disordat-reset]");
for (let q = 0; q < 7; q++) {
  clickBtn({ q: String(q), answer: "dat" }, "[data-disordat-answer-chip]");
}
clickBtn({ disordatStart: "allPlayHostPaced" }, "[data-disordat-start]");
check("host-paced started", S().disordat?.active === true && S().disordat?.mode === "allPlayHostPaced", S().disordat?.mode);
const hpAns = await pk._store.rpc["disordat-answer"]({ q: 0, answer: "dat" }, dev1);
check("host-paced answer accepted", hpAns?.ok === true, JSON.stringify(hpAns));
const hpClaim = await pk._store.rpc["disordat-claim"]({ q: 0 }, dev1);
check("host-paced claim unneeded non-coop", hpClaim?.ok === false, JSON.stringify(hpClaim));
// First click reveals answers for current question
clickBtn({}, "[data-disordat-next]");
check("host-paced revealed q0", (S().disordat?.revealedQuestions || []).includes(0), JSON.stringify(S().disordat?.revealedQuestions));
// Second click advances to next question
clickBtn({}, "[data-disordat-next]");
check("host-paced advanced", S().disordat?.currentQuestion === 1, JSON.stringify(S().disordat?.currentQuestion));
const hpAns2 = await pk._store.rpc["disordat-answer"]({ q: 1, answer: "dat" }, dev1);
check("second question answered", hpAns2?.ok === true, JSON.stringify(hpAns2));
clickBtn({}, "[data-disordat-end]");
check("host-paced ended", S().disordat?.phase === "results", S().disordat?.phase);

// --- coop can't enable mid-disordat (block is disordat-based, runs both modes) ---
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["coopertitionEnabled", true] }, prod);
check("coop enable blocked mid-disordat", S().settings?.coopertitionEnabled !== true, JSON.stringify(S().settings?.coopertitionEnabled));
clickBtn({}, "[data-disordat-reset]");
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
if (COOP) {
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["coopertitionEnabled", true] }, prod);
  check("coop re-enabled from buttons", S().settings?.coopertitionEnabled === true, JSON.stringify(S().settings?.coopertitionEnabled));
} else {
  check("coop stays off after disordat", S().settings?.coopertitionEnabled === false, JSON.stringify(S().settings?.coopertitionEnabled));
}

// --- quixort allowed in coop via quirk mode (one unit/device) ---
if (COOP) {
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "quixort"] }, prod);
  check("quixort mode entered in coop (quirk)", S().settings?.inputMode === "quixort", S().settings?.inputMode);
  check("host quixort button enabled in coop", !/data-set-mode="quixort"[^>]*disabled/.test(mount.innerHTML), "button still disabled");
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
}

// --- quixort full flow (non-coop): setup validation, all-play sorting,
// distance scoring with multiplier, timeout void, shared-team rotation ---
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["coopertitionEnabled", false] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "quixort"] }, prod);
check("quixort mode entered non-coop", S().settings?.inputMode === "quixort", S().settings?.inputMode);
await pk._store.rpc["producer-action"]({ fn: "startQuixort", args: [] }, prod);
check("quixort start rejected with <4 items", S().quixort?.active !== true, JSON.stringify(S().quixort?.active));
for (const [i, v] of ["Alpha", "Bravo", "Charlie", "Delta"].entries()) {
  await pk._store.rpc["producer-action"]({ fn: "setQuixortItem", args: [i, v] }, prod);
}
await pk._store.rpc["producer-action"]({ fn: "setQuixortTrashItem", args: [0, "Zulu"] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setQuixortMultiplier", args: [2] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setQuixortBlockSec", args: [15] }, prod);
check("quixort setup stored", S().quixort?.items?.slice(0, 4).join("|") === "Alpha|Bravo|Charlie|Delta", JSON.stringify(S().quixort?.items));
check("quixort setup shows time estimate", mount.innerHTML.includes("Estimated time"), "no estimate");
check("quixort setup quotes concrete pair weight", mount.innerHTML.includes("each ordered pair is worth 667"), "no concrete W");
await pk._store.rpc["producer-action"]({ fn: "startQuixort", args: [] }, prod);
check("quixort started", S().quixort?.active === true && S().quixort?.phase === "playing", S().quixort?.phase);
check("quixort deck is items+trash", (S().quixort?.runs?.dev1?.deck || []).length === 5, JSON.stringify(S().quixort?.runs?.dev1?.deck?.length));
check("quixort roster frozen", (S().quixort?.expectedTracks || []).includes("dev1"), JSON.stringify(S().quixort?.expectedTracks));
check("quixort host playing shows live projection", mount.innerHTML.includes("proj."), "no live projection");
check("quixort host playing shows live rows", mount.innerHTML.includes("quixort-live-row"), "no live row on host");
// player view offers trash since host defined trash (true player branch:
// harness hardcodes isHost, so drop privileges + ungated click to re-render)
pk._store.isHost = false;
pk._store.self = dev1;
clickBtn({}, "[data-f-you-close]");
await sleep(20);
check("quixort player sees trash button", mount.innerHTML.includes("data-quixort-trash-block"), "trash button missing");
check("quixort player sees gap placement", mount.innerHTML.includes("quixort-gap") && mount.innerHTML.includes("data-quixort-place"), "gap buttons missing");
check("quixort player sees keys hint", mount.innerHTML.includes("Keys 1"), "keys hint missing");
pk._store.isHost = true;
pk._store.self = pk._store.participants.host1;
// perfect dev1 run: exact inserts + trash the trash -> clean bonus at mult 2
const qxBefore = S().scores?.dev1 || 0;
let qxGuard = 0;
while (S().quixort?.runs?.dev1 && !S().quixort.runs.dev1.finished && qxGuard++ < 12) {
  const run = S().quixort.runs.dev1;
  const entry = run.deck[run.deckPos];
  if (entry.t === "trash") {
    await pk._store.rpc["quixort-place"]({ trash: true }, dev1);
  } else {
    let pos = 0;
    for (const e of run.row) if (e.t === "item" && e.ref < entry.ref) pos++;
    const res = await pk._store.rpc["quixort-place"]({ insertIndex: pos }, dev1);
    if (!res?.ok) break;
  }
}
check("quixort dev1 run finished clean", S().quixort?.runs?.dev1?.finished === true, JSON.stringify(S().quixort?.runs?.dev1?.deckPos));
// timeout voids the block and passes (dev2 run)
S().quixort.runs.dev2.blockEndsAt = Date.now() - 1000;
const qxVoidedBefore = (S().quixort.runs.dev2.voided || []).length;
const qxLate = await pk._store.rpc["quixort-place"]({ insertIndex: 0 }, dev2);
check("quixort late place rejected", qxLate?.ok === false, JSON.stringify(qxLate));
check("quixort timeout voided block", (S().quixort.runs.dev2.voided || []).length === qxVoidedBefore + 1, JSON.stringify(S().quixort.runs.dev2.voided?.length));
await pk._store.rpc["producer-action"]({ fn: "endQuixort", args: [] }, prod);
check("quixort finalized", S().quixort?.phase === "results", S().quixort?.phase);
check(
  "quixort clean bonus scored at mult 2",
  // pairwise: N=4 -> P=6 pairs, W=round(4000/6)=667; perfect = 6*667 order
  // + 250 trash + 1500 clean bonus (1 trash block -> no all-trash bonus),
  // x2 mult = 11504
  (S().scores?.dev1 || 0) - qxBefore === (6 * 667 + 250 + 1500) * 2,
  `before=${qxBefore} after=${S().scores?.dev1}`,
);
check("quixort log entry", S().gameLog.filter((e) => e.type === "quixort").some((e) => e.awardedDelta > 0), "no quixort log");
check("quixort log uses pairs text", S().gameLog.filter((e) => e.type === "quixort").some((e) => /6\/6 pairs/.test(e.answerText || "")), JSON.stringify(S().gameLog.filter((e) => e.type === "quixort").map((e) => e.answerText)));
check("quixort log shows multiplier math", S().gameLog.filter((e) => e.type === "quixort").some((e) => /x2 =/.test(e.answerText || "")), "no multiplier math in log");
check("quixort log shows voided block", S().gameLog.filter((e) => e.type === "quixort").some((e) => /voided/.test(e.answerText || "")), "no voided in log");
check("quixort host results show breakdown", mount.innerHTML.includes("quixort-breakdown") && mount.innerHTML.includes("Clean bonus"), "no breakdown in host results");
check("quixort host results reveal correct order", mount.innerHTML.includes("Correct order vs your row") && mount.innerHTML.includes("Alpha"), "no reveal in host results");
check("quixort host results tiered disclosure", mount.innerHTML.includes("quixort-details") && mount.innerHTML.includes("How scored"), "no details disclosure");
  check("quixort host results rank badges", mount.innerHTML.includes("rank-badge") || mount.innerHTML.includes("1."), "no rank marker");
  check("quixort host results no emoji medals", !mount.innerHTML.includes("🥇") && !mount.innerHTML.includes("🥈") && !mount.innerHTML.includes("🥉"), "emoji medal still present");
check("quixort host results highlight legend", mount.innerHTML.includes("exact spot") && mount.innerHTML.includes("is-exact"), "no per-item highlight");
// player results view carries the same breakdown + reveal for the own run
pk._store.isHost = false;
pk._store.self = dev1;
clickBtn({}, "[data-f-you-close]");
await sleep(20);
check("quixort player results show breakdown", mount.innerHTML.includes("quixort-breakdown") && mount.innerHTML.includes("multiplier"), "no breakdown in player results");
check("quixort player results reveal order", mount.innerHTML.includes("Correct order vs your row"), "no reveal in player results");
pk._store.isHost = true;
pk._store.self = pk._store.participants.host1;
clickBtn({}, "[data-f-you-close]");
await sleep(20);
// misclass penalty: trash one real, sort the rest + trash the trash.
// 3 concordant pairs (3*667) + 250 trash - 500 misclass, no bonus, x2 = 3502
await pk._store.rpc["producer-action"]({ fn: "resetQuixort", args: [] }, prod);
await pk._store.rpc["producer-action"]({ fn: "startQuixort", args: [] }, prod);
const qxBeforeMis = S().scores?.dev1 || 0;
let qxMisTrashedReal = false;
let qxMisGuard = 0;
while (S().quixort?.runs?.dev1 && !S().quixort.runs.dev1.finished && qxMisGuard++ < 12) {
  const run = S().quixort.runs.dev1;
  const entry = run.deck[run.deckPos];
  if (entry.t === "trash" || !qxMisTrashedReal && entry.t === "item") {
    if (entry.t === "item") qxMisTrashedReal = true;
    await pk._store.rpc["quixort-place"]({ trash: true }, dev1);
  } else {
    let pos = 0;
    for (const e of run.row) if (e.t === "item" && e.ref < entry.ref) pos++;
    const res = await pk._store.rpc["quixort-place"]({ insertIndex: pos }, dev1);
    if (!res?.ok) break;
  }
}
check("quixort misclass run trashed a real", qxMisTrashedReal === true, JSON.stringify(qxMisTrashedReal));
await pk._store.rpc["producer-action"]({ fn: "endQuixort", args: [] }, prod);
check(
  "quixort misclass penalized at mult 2",
  (S().scores?.dev1 || 0) - qxBeforeMis === (3 * 667 + 250 - 500) * 2,
  `before=${qxBeforeMis} after=${S().scores?.dev1}`,
);
check("quixort misclass logged", S().gameLog.filter((e) => e.type === "quixort").some((e) => /1 misclass/.test(e.answerText || "")), "no misclass log");
// all-trash bonus: with 2 trash blocks, sorting all trash pays +250 bonus.
// perfect = 6*667 order + 2*250 trash + 250 all-trash + 1500 clean, x2 = 12504
await pk._store.rpc["producer-action"]({ fn: "resetQuixort", args: [] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setQuixortTrashItem", args: [1, "Yankee"] }, prod);
await pk._store.rpc["producer-action"]({ fn: "startQuixort", args: [] }, prod);
const qxBeforeAll = S().scores?.dev1 || 0;
let qxAllGuard = 0;
while (S().quixort?.runs?.dev1 && !S().quixort.runs.dev1.finished && qxAllGuard++ < 14) {
  const run = S().quixort.runs.dev1;
  const entry = run.deck[run.deckPos];
  if (entry.t === "trash") {
    await pk._store.rpc["quixort-place"]({ trash: true }, dev1);
  } else {
    let pos = 0;
    for (const e of run.row) if (e.t === "item" && e.ref < entry.ref) pos++;
    const res = await pk._store.rpc["quixort-place"]({ insertIndex: pos }, dev1);
    if (!res?.ok) break;
  }
}
await pk._store.rpc["producer-action"]({ fn: "endQuixort", args: [] }, prod);
check(
  "quixort all-trash bonus scored at mult 2",
  (S().scores?.dev1 || 0) - qxBeforeAll === (6 * 667 + 2 * 250 + 250 + 1500) * 2,
  `before=${qxBeforeAll} after=${S().scores?.dev1}`,
);
check("quixort all-trash logged", S().gameLog.filter((e) => e.type === "quixort").some((e) => /all-trash bonus/.test(e.answerText || "")), "no all-trash in log");
await pk._store.rpc["producer-action"]({ fn: "resetQuixort", args: [] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setQuixortTrashItem", args: [1, ""] }, prod);
check("quixort setup offers audience live-rows toggle", mount.innerHTML.includes("Audience sees live rows"), "no audience toggle in setup");
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["quixortAudienceLive", true] }, prod);
check("quixort audience-live setting stored", S().settings?.quixortAudienceLive === true, JSON.stringify(S().settings?.quixortAudienceLive));
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["quixortAudienceLive", false] }, prod);
check("quixort audience-live defaults off", S().settings?.quixortAudienceLive === false, JSON.stringify(S().settings?.quixortAudienceLive));
// shared-team rotation: teammates rotate per block, off-turn rejected
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["teamModeEnabled", true] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["teamScoringMode", "shared"] }, prod);
for (const [pid, color] of [["dev1", "red"], ["dev2", "red"], ["dev3", "blue"], ["dev4", "blue"], ["plain1", "green"], ["impostor", "green"]]) {
  await pk._store.rpc["producer-action"]({ fn: "setPlayerTeam", args: [pid, color] }, prod);
}
await pk._store.rpc["producer-action"]({ fn: "resetQuixort", args: [] }, prod);
await pk._store.rpc["producer-action"]({ fn: "startQuixort", args: [] }, prod);
check("quixort shared tracks are teams", (S().quixort?.expectedTracks || []).includes("red"), JSON.stringify(S().quixort?.expectedTracks));
const redTurn = (() => {
  const members = ["dev1", "dev2"].sort();
  return members[(S().quixort?.runs?.red?.turnIndex || 0) % members.length];
})();
const offTurn = redTurn === "dev1" ? dev2 : dev1;
const onTurn = redTurn === "dev1" ? dev1 : dev2;
const qxOff = await pk._store.rpc["quixort-place"]({ insertIndex: 0 }, offTurn);
check("quixort off-turn teammate rejected", qxOff?.ok === false, JSON.stringify(qxOff));
const redRun = S().quixort.runs.red;
const redEntry = redRun.deck[redRun.deckPos];
const qxOn = redEntry.t === "trash"
  ? await pk._store.rpc["quixort-place"]({ trash: true }, onTurn)
  : await pk._store.rpc["quixort-place"]({ insertIndex: 0 }, onTurn);
check("quixort on-turn teammate accepted", qxOn?.ok === true, JSON.stringify(qxOn));
await pk._store.rpc["producer-action"]({ fn: "endQuixort", args: [] }, prod);
check("quixort team scored", Number.isFinite(S().scores?.["team:red"]), JSON.stringify(S().scores?.["team:red"]));
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["teamModeEnabled", false] }, prod);
// coop can't enable mid-quixort, then clean exit restores prior mode
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["coopertitionEnabled", true] }, prod);
check("coop enable blocked mid-quixort", S().settings?.coopertitionEnabled !== true, JSON.stringify(S().settings?.coopertitionEnabled));
await pk._store.rpc["producer-action"]({ fn: "resetQuixort", args: [] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
if (COOP) {
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["coopertitionEnabled", true] }, prod);
  check("coop re-enabled after quixort", S().settings?.coopertitionEnabled === true, JSON.stringify(S().settings?.coopertitionEnabled));
}

// --- all-answered auto-close (no-lock + preset) ---
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["lockAfterBuzz", false] }, prod);
if (!(S().round?.correctOptions || []).includes(1)) {
  await pk._store.rpc["producer-action"]({ fn: "toggleCorrectOption", args: [1] }, prod);
}
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
if (COOP) {
  const allSlots = [[dev1, 0], [dev1, 1], [dev2, undefined], [dev3, undefined], [dev4, undefined], [plain, undefined]];
  for (const [p, slot] of allSlots) {
    const payload = slot === undefined ? { option: 2 } : { coopSlot: slot, buzzIn: true };
    await pk._store.rpc.buzz(payload, p);
    if (slot !== undefined) await pk._store.rpc.buzz({ option: 2 }, p);
  }
} else {
  for (const p of [dev1, dev2, dev3, dev4, plain]) {
    await pk._store.rpc.buzz({ option: 2 }, p);
  }
}
check("all answered auto-closes", S().round?.status === "closed", S().round?.status);
// terminal close (all answers in) locks open + resume + preset until reset (rebuzz off)
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
await sleep(50);
check("open disabled on terminal close", mount.innerHTML.includes('data-host-action="open" disabled'), "open enabled after all-in");
check("resume disabled on terminal close", mount.innerHTML.includes('data-host-action="resume" disabled'), "resume enabled after all-in");
{
  const preToggle = JSON.stringify(S().round?.correctOptions);
  await pk._store.rpc["producer-action"]({ fn: "toggleCorrectOption", args: [1] }, prod);
  check("preset locked on terminal close", JSON.stringify(S().round?.correctOptions) === preToggle, `was=${preToggle} now=${JSON.stringify(S().round?.correctOptions)}`);
}
await pk._store.rpc["producer-action"]({ fn: "resumeBuzzers", args: [] }, prod);
check("resume denied on terminal close", S().round?.status === "closed", S().round?.status);
// specified continuation: reset re-arms a fresh round (and clears the preset)
await pk._store.rpc["producer-action"]({ fn: "resetRound", args: [] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
await sleep(50);
if (COOP) {
  check("open disabled without preset", mount.innerHTML.includes('data-host-action="open" disabled'), "open button enabled");
} else {
  check("open allowed after reset off-coop", !mount.innerHTML.includes('data-host-action="open" disabled'), "open button disabled");
}
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["lockAfterBuzz", true] }, prod);

// --- disable migration folds back, re-enable restores (coop-only) ---
if (COOP) {
  const d1Total = (S().scores?.["coop:dev1:0"] || 0) + (S().scores?.["coop:dev1:1"] || 0);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["coopertitionEnabled", false] }, prod);
  check("disable folds to pid", S().scores?.dev1 === d1Total, `total=${d1Total} pid=${S().scores?.dev1}`);
  check("disable clears coop keys", S().scores?.["coop:dev1:0"] === undefined, JSON.stringify(S().scores?.["coop:dev1:0"]));
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["coopertitionEnabled", true] }, prod);
  check("re-enable restores slot0", S().scores?.["coop:dev1:0"] === d1Total, JSON.stringify(S().scores?.["coop:dev1:0"]));
}

// --- removed slots stay dead: forged slot rejected (count>1), and on a
// 1-slot device a forged slot attributes to slot 0 without touching frozen keys ---
// (coop-only: no slots exist off-coop)
if (COOP) {
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "bingo"] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "startBingo", args: [] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "setBingoTarget", args: [0] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "startBingoCycling", args: [] }, prod);
  const forgedRange = await pk._store.rpc["bingo-buzz"]({ litIndex: 0, litSlot: 0, coopSlot: 5 }, dev1);
  check("out-of-range slot rejected", forgedRange?.ok === false, JSON.stringify(forgedRange));
  await pk._store.rpc["coop-roster"]({ group: "GroupA", count: 1, names: [] }, dev1);
  const fBeforeFrozen = S().scores?.["coop:dev1:1"] || 0;
  const fBeforePid = S().scores?.dev1 || 0;
  const frozenBuzz = await pk._store.rpc["bingo-buzz"]({ litIndex: 0, litSlot: 0, coopSlot: 1 }, dev1);
  check("forged slot attributes to slot0", frozenBuzz?.ok === true, JSON.stringify(frozenBuzz));
  check("frozen key untouched", (S().scores?.["coop:dev1:1"] || 0) === fBeforeFrozen, `frozen=${S().scores?.["coop:dev1:1"]}`);
  check("slot0 credited", (S().scores?.dev1 || 0) === fBeforePid + 500, `pid=${S().scores?.dev1}`);
}
// --- regression: producer forced delta allowlisted, NaN rejected, jack clamped ---
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["coopertitionEnabled", false] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
await pk._store.rpc["producer-action"]({ fn: "resetRound", args: [] }, prod);
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
await pk._store.rpc.buzz({ option: 1 }, plain);
const fEntry = S().gameLog.filter((e) => e.type === "buzz").pop();
const fBefore = S().scores?.plain1 || 0;
await pk._store.rpc["producer-action"]({ fn: "resolveLogEntryWithForcedDelta", args: [fEntry.id, 250] }, prod);
check("producer forced delta applies", (S().scores?.plain1 || 0) === fBefore + 250 - (fEntry.awardedDelta || 0), `after=${S().scores?.plain1}`);
const forcedNanBefore = S().scores?.plain1;
await pk._store.rpc["producer-action"]({ fn: "resolveLogEntryWithForcedDelta", args: [fEntry.id, "abc"] }, prod);
check("NaN forced delta rejected", Number.isFinite(S().scores?.plain1) && S().scores?.plain1 === forcedNanBefore, `after=${S().scores?.plain1}`);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["jackMultiplier", "abc"] }, prod);
check("jackMultiplier clamped", S().settings?.jackMultiplier === 1, JSON.stringify(S().settings?.jackMultiplier));
// --- regression: screw victim hijack rejected, screwer picks ok ---
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["coopertitionEnabled", false] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["allowScrewing", true] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
const screwStart = await pk._store.rpc.screw({ screweeId: null }, plain);
check("screw initiates non-coop", screwStart?.ok === true, JSON.stringify(screwStart));
const hijack = await pk._store.rpc.screw({ screweeId: "dev3" }, dev2);
check("screw victim hijack rejected", hijack?.ok === false, JSON.stringify(hijack));
check("hijack left no screwee", S().round?.screw?.screweeId == null, JSON.stringify(S().round?.screw?.screweeId));
const legitPick = await pk._store.rpc.screw({ screweeId: "dev3" }, plain);
check("screwer picks victim", legitPick?.ok === true, JSON.stringify(legitPick));
check("auto-start timer on pick", typeof S().round?.screw?.screwTimerEndsAt === "number" && (S().round?.screw?.screwTimerMs || 0) > 0, JSON.stringify(S().round?.screw));
check("screweeName spelled right", S().round?.screw?.screweeName != null && S().round?.screw?.screeeName === undefined, JSON.stringify(S().round?.screw));
// --- revamp: cancel path does not consume the use ---
await pk._store.rpc["producer-action"]({ fn: "cancelScrew", args: [] }, prod);
check("cancel clears screw", S().round?.screw?.active !== true, JSON.stringify(S().round?.screw));
check("cancel spares use", !(S().round?.screwsUsedBy || []).includes(plain.id), JSON.stringify(S().round?.screwsUsedBy));
check("cancel keeps idle shape", S().round?.screw?.screwTimerEndsAt === null && S().round?.screw?.screweeName === null && S().round?.screw?.frozenCs === null, JSON.stringify(S().round?.screw));
// --- revamp: configurable timer + bonus (clamped) ---
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["screwTimerSec", 8] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["screwBonus", 500] }, prod);
check("screw timer setting stored", S().settings?.screwTimerSec === 8, JSON.stringify(S().settings?.screwTimerSec));
check("screw bonus setting stored", S().settings?.screwBonus === 500, JSON.stringify(S().settings?.screwBonus));
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["screwTimerSec", 99] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["screwBonus", -5] }, prod);
check("screw timer clamped", S().settings?.screwTimerSec === 30, JSON.stringify(S().settings?.screwTimerSec));
check("screw bonus clamped", S().settings?.screwBonus === 0, JSON.stringify(S().settings?.screwBonus));
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["screwTimerSec", 8] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["screwBonus", 500] }, prod);
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
await pk._store.rpc.screw({ screweeId: null }, plain);
await pk._store.rpc.screw({ screweeId: "dev3" }, plain);
check("custom timer length honored", (S().round?.screw?.screwTimerMs || 0) === 8000, JSON.stringify(S().round?.screw?.screwTimerMs));
await pk._store.rpc["producer-action"]({ fn: "cancelScrew", args: [] }, prod);
// --- revamp: manual timer mode (auto-start off) ---
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["screwAutoStart", false] }, prod);
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
await pk._store.rpc.screw({ screweeId: null }, plain);
await pk._store.rpc.screw({ screweeId: "dev3" }, plain);
check("manual mode waits for start", S().round?.screw?.screwTimerMs === null, JSON.stringify(S().round?.screw?.screwTimerMs));
await pk._store.rpc["producer-action"]({ fn: "startScrewTimer", args: [] }, prod);
check("manual start runs timer", (S().round?.screw?.screwTimerMs || 0) > 0, JSON.stringify(S().round?.screw?.screwTimerMs));
await pk._store.rpc["producer-action"]({ fn: "cancelScrew", args: [] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["screwAutoStart", true] }, prod);
// --- revamp: victim filter (disabled/kicked cannot be picked) ---
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
await pk._store.rpc.screw({ screweeId: null }, plain);
await pk._store.rpc["producer-action"]({ fn: "togglePlayerBuzzer", args: ["dev3"] }, prod);
const disabledPick = await pk._store.rpc.screw({ screweeId: "dev3" }, plain);
check("disabled victim rejected", disabledPick?.ok === false, JSON.stringify(disabledPick));
await pk._store.rpc["producer-action"]({ fn: "togglePlayerBuzzer", args: ["dev3"] }, prod);
await pk._store.rpc["producer-action"]({ fn: "cancelScrew", args: [] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["screwTimerSec", 5] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["screwBonus", 1000] }, prod);
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
await pk._store.rpc.screw({ screweeId: null }, plain);
check("host cancel offered pre-pick", _mount.innerHTML.includes("data-screw-cancel"), "cancel missing");
await pk._store.rpc.screw({ screweeId: "dev3" }, plain);
check("host cancel offered mid-screw", _mount.innerHTML.includes("data-screw-cancel"), "cancel missing mid-screw");
// screwee view renders + can buzz (buttons, then text) — guards screwee-panel typos
pk._store.isHost = false;
pk._store.self = pk._store.participants.dev3;
clickBtn({}, "[data-f-you-close]");
await sleep(20);
check("screwee panel renders", _mount.innerHTML.includes("Being Screwed"), "screwee panel missing");
check("screwee can buzz", _mount.innerHTML.includes('data-buzz="1"') || _mount.innerHTML.includes("data-buzz"), "screwee buzz missing");
pk._store.isHost = true;
pk._store.self = pk._store.participants.host1;
await pk._store.rpc.buzz({ option: 1 }, pk._store.participants.dev3);
pk._store.isHost = false;
pk._store.self = pk._store.participants.dev3;
clickBtn({}, "[data-f-you-close]");
await sleep(20);
check("screwee panel closes after buzz", !_mount.innerHTML.includes("Answer quickly!"), "buzz panel stuck open");
check("screwee sees ruling wait", _mount.innerHTML.includes("ruling") || _mount.innerHTML.includes("submitted"), "wait state missing");
pk._store.isHost = true;
pk._store.self = pk._store.participants.host1;
await pk._store.rpc["producer-action"]({ fn: "cancelScrew", args: [] }, prod);
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
await pk._store.rpc.screw({ screweeId: null }, plain);
const strangerCancel = await pk._store.rpc.screw({ cancel: true }, dev2);
check("stranger cancel rejected", strangerCancel?.ok === false, JSON.stringify(strangerCancel));
check("stranger cancel keeps screw", S().round?.screw?.active === true, JSON.stringify(S().round?.screw));
const selfCancel = await pk._store.rpc.screw({ cancel: true }, plain);
check("screwer self-cancel ok", selfCancel?.ok === true, JSON.stringify(selfCancel));
check("self-cancel clears screw", S().round?.screw?.active !== true, JSON.stringify(S().round?.screw));
check("self-cancel spares use", !(S().round?.screwsUsedBy || []).includes(plain.id), JSON.stringify(S().round?.screwsUsedBy));
// --- regression: resetRound null-invariant ---
await pk._store.rpc["producer-action"]({ fn: "resetRound", args: [] }, prod);
check("reset clears coopControl", S().round?.coopControl === null, JSON.stringify(S().round?.coopControl));
check("reset clears winnerCoopKey", S().round?.winnerCoopKey === null, JSON.stringify(S().round?.winnerCoopKey));
check("reset clears correctOptions", S().round?.correctOptions === null, JSON.stringify(S().round?.correctOptions));
check("reset clears correctAnswer", S().round?.correctAnswer === null, JSON.stringify(S().round?.correctAnswer));
// --- regression: multi-correct preset survives judging, mode cycles keep null-invariant ---
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["optionCount", 6] }, prod);
await pk._store.rpc["producer-action"]({ fn: "resetRound", args: [] }, prod);
await pk._store.rpc["producer-action"]({ fn: "toggleCorrectOption", args: [1] }, prod);
await pk._store.rpc["producer-action"]({ fn: "toggleCorrectOption", args: [3] }, prod);
check("multi-correct preset holds both", JSON.stringify((S().round?.correctOptions || []).map(Number).sort()) === JSON.stringify([1, 3]), JSON.stringify(S().round?.correctOptions));
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "bingo"] }, prod);
check("bingo cycle clears preset to null", S().round?.correctOptions === null && S().round?.correctAnswer === null, `opts=${JSON.stringify(S().round?.correctOptions)} ans=${JSON.stringify(S().round?.correctAnswer)}`);
check("bingo cycle keeps winnerCoopKey null", S().round?.winnerCoopKey === null, JSON.stringify(S().round?.winnerCoopKey));
check("bingo cycle keeps screwsUsedBy array", Array.isArray(S().round?.screwsUsedBy), JSON.stringify(S().round?.screwsUsedBy));
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
check("back to buttons preset stays null", S().round?.correctOptions === null && S().round?.correctAnswer === null, `opts=${JSON.stringify(S().round?.correctOptions)} ans=${JSON.stringify(S().round?.correctAnswer)}`);
await pk._store.rpc["producer-action"]({ fn: "toggleCorrectOption", args: [2] }, prod);
await pk._store.rpc["producer-action"]({ fn: "toggleCorrectOption", args: [4] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "text"] }, prod);
check("buttons->text preserves correctOptions", JSON.stringify((S().round?.correctOptions || []).map(Number).sort()) === JSON.stringify([2, 4]), JSON.stringify(S().round?.correctOptions));
await pk._store.rpc["producer-action"]({ fn: "setCorrectAnswerValue", args: ["hello"] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
check("text->buttons preserves correctAnswer", S().round?.correctAnswer === "hello", JSON.stringify(S().round?.correctAnswer));
check("setCorrectAnswerValue clears correctOptions", S().round?.correctOptions === null, JSON.stringify(S().round?.correctOptions));
await pk._store.rpc["producer-action"]({ fn: "resetRound", args: [] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["optionCount", 6] }, prod);
await pk._store.rpc["producer-action"]({ fn: "resetRound", args: [] }, prod);
await pk._store.rpc["producer-action"]({ fn: "toggleCorrectOption", args: [5] }, prod);
await pk._store.rpc["producer-action"]({ fn: "toggleCorrectOption", args: [6] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["optionCount", 4] }, prod);
check("optionCount shrink prunes preset", S().round?.correctOptions === null, JSON.stringify(S().round?.correctOptions));
if (!COOP) {
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "fibbage"] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
  check("leaving fibbage deactivates it", S().fibbage?.active !== true, JSON.stringify(S().fibbage?.active));
}
// --- regression: roulette roster frozen at phase start ---
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["valueSelectionMethod", "roulette"] }, prod);
await pk._store.rpc["producer-action"]({ fn: "startRoulettePhase", args: [] }, prod);
check("roulette starts", S().round?.status === "roulette", S().round?.status);
check("host panel shows live pick-a-value", _mount.innerHTML.includes("Pick-a-value:"), `html len=${_mount.innerHTML.length}`);
const frozenCount = (S().round?.roulette?.expectedPlayerIds || []).length;
const late = pk.makePlayer("late1", "Late");
pk._store.participants.late1 = late;
check("late joiner frozen out", !(S().round?.roulette?.expectedPlayerIds || []).includes("late1"), JSON.stringify(S().round?.roulette?.expectedPlayerIds));
check("frozen count stable", (S().round?.roulette?.expectedPlayerIds || []).length === frozenCount, `${frozenCount}`);
const lateStop = await pk._store.rpc["roulette-stop"]({}, late);
check("late joiner cannot stop", lateStop?.ok === false, JSON.stringify(lateStop));
// --- regression: choiceLayout grid/list modes (4-choice, 1234 labels) ---
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["coopertitionEnabled", false] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["optionCount", 4] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["valueSelectionMethod", "standard"] }, prod);
// optionCount 6 above forces grid; restore diamond for the default-layout check.
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["choiceLayout", "diamond"] }, prod);
pk._store.self = plain;
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
check(
  "diamond default ABXY",
  _mount.innerHTML.includes("abxy-diamond") && _mount.innerHTML.includes(">A<"),
  `html len=${_mount.innerHTML.length}`,
);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["choiceLayout", "grid"] }, prod);
check(
  "grid mode 1234",
  _mount.innerHTML.includes("choice-grid") && !_mount.innerHTML.includes("abxy-diamond") && _mount.innerHTML.includes(">1<"),
  `html len=${_mount.innerHTML.length}`,
);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["choiceLayout", "list"] }, prod);
check(
  "list mode 1234",
  _mount.innerHTML.includes("choice-list") && !_mount.innerHTML.includes("abxy-diamond") && _mount.innerHTML.includes(">4<"),
  `html len=${_mount.innerHTML.length}`,
);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["choiceLayout", "bogus"] }, prod);
check("bad layout coerced", S().settings?.choiceLayout === "diamond", JSON.stringify(S().settings?.choiceLayout));
// true player branch (harness hardcodes isHost): drop privileges, force a
// re-render via an ungated click, then restore.
pk._store.isHost = false;
pk._store.self = plain;
clickBtn({}, "[data-f-you-close]");
await sleep(20);
check("player view hides game log", !_mount.innerHTML.includes("Game Log"), "log leaked to player");
pk._store.isHost = true;
pk._store.self = pk._store.participants.host1;
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["choiceLayout", "diamond"] }, prod);
check("host scores extended", _mount.innerHTML.includes("score-card-host"), "host class missing");
// --- per-player host powers: adjust, reset, rename, kick, screws ---
const solo = pk.makePlayer("solo1", "Solo1");
pk._store.participants.solo1 = solo;
const soloBefore = S().scores?.solo1 || 0;
await pk._store.rpc["producer-action"]({ fn: "adjustPlayerScore", args: ["solo1", 500] }, prod);
check("manual adjust +500", (S().scores?.solo1 || 0) === soloBefore + 500, JSON.stringify(S().scores?.solo1));
const nanAdjBefore = JSON.stringify(S().scores);
await pk._store.rpc["producer-action"]({ fn: "adjustPlayerScore", args: ["solo1", NaN] }, prod);
check("NaN adjust no-op", JSON.stringify(S().scores) === nanAdjBefore, "scores changed on NaN");
await pk._store.rpc["producer-action"]({ fn: "adjustPlayerScore", args: ["solo1", 0] }, prod);
check("zero adjust no-op", (S().scores?.solo1 || 0) === soloBefore + 500, JSON.stringify(S().scores?.solo1));
const impAdj = await pk._store.rpc["producer-action"]({ fn: "adjustPlayerScore", args: ["solo1", 100] }, impostor);
check("impostor adjust rejected", impAdj?.ok === false, JSON.stringify(impAdj));
await pk._store.rpc["producer-action"]({ fn: "resetPlayerScore", args: ["solo1"] }, prod);
check("reset single score zeroes", (S().scores?.solo1 || 0) === 0, JSON.stringify(S().scores?.solo1));
// --- reset-all scores: players + team totals zeroed, one log entry ---
S().scores = { solo1: 500, dev1: -200, "team:red": 700 };
check("host sees reset-all button", _mount.innerHTML.includes('data-host-action="reset-all-scores"'), "reset-all button missing");
{
  const logLen = S().gameLog.length;
  await pk._store.rpc["producer-action"]({ fn: "resetAllScores", args: [] }, prod);
  check("reset-all zeroes players", (S().scores?.solo1 || 0) === 0 && (S().scores?.dev1 || 0) === 0, JSON.stringify(S().scores));
  check("reset-all zeroes team totals", (S().scores?.["team:red"] || 0) === 0, JSON.stringify(S().scores?.["team:red"]));
  check("reset-all logs one entry", S().gameLog.length === logLen + 1 && S().gameLog[S().gameLog.length - 1]?.type === "manual-reset", `len=${S().gameLog.length} last=${JSON.stringify(S().gameLog[S().gameLog.length - 1]?.type)}`);
  const impReset = await pk._store.rpc["producer-action"]({ fn: "resetAllScores", args: [] }, impostor);
  check("impostor reset-all rejected", impReset?.ok === false, JSON.stringify(impReset));
}
await pk._store.rpc["producer-action"]({ fn: "setCustomPlayerName", args: ["solo1", "Renamed"] }, prod);
check("rename stored", S().customNames?.solo1 === "Renamed", JSON.stringify(S().customNames));
check("host panel shows rename", _mount.innerHTML.includes("Renamed"), "rename missing from host panel");
await pk._store.rpc["producer-action"]({ fn: "setCustomPlayerName", args: ["solo1", ""] }, prod);
check("rename clear", S().customNames?.solo1 === undefined, JSON.stringify(S().customNames));
await pk._store.rpc["producer-action"]({ fn: "setPlayerScrewBlocked", args: ["solo1", true] }, prod);
check("screw blocked", (S().settings?.screwBlockedPlayerIds || []).includes("solo1"), JSON.stringify(S().settings?.screwBlockedPlayerIds));
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
const blockedScrew = await pk._store.rpc.screw({ screweeId: null }, solo);
check("blocked screw rejected", blockedScrew?.ok === false, JSON.stringify(blockedScrew));
await pk._store.rpc["producer-action"]({ fn: "setPlayerScrewBlocked", args: ["solo1", false] }, prod);
check("screw unblocked", !(S().settings?.screwBlockedPlayerIds || []).includes("solo1"), JSON.stringify(S().settings?.screwBlockedPlayerIds));
// refund path: use a screw then refund it
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["allowScrewing", true] }, prod);
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
const sStart = await pk._store.rpc.screw({ screweeId: null }, solo);
check("solo screw starts", sStart?.ok === true, JSON.stringify(sStart));
await pk._store.rpc["producer-action"]({ fn: "resetScrews", args: [] }, prod);
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
await pk._store.rpc.screw({ screweeId: null }, solo);
await pk._store.rpc["producer-action"]({ fn: "closeScrewMode", args: [] }, prod);
check("screw use recorded", (S().round?.screwsUsedBy || []).includes("solo1"), JSON.stringify(S().round?.screwsUsedBy));
await pk._store.rpc["producer-action"]({ fn: "refundPlayerScrew", args: ["solo1"] }, prod);
check("screw refunded", !(S().round?.screwsUsedBy || []).includes("solo1"), JSON.stringify(S().round?.screwsUsedBy));
await pk._store.rpc["producer-action"]({ fn: "kickPlayer", args: ["solo1"] }, prod);
check("kick stored", (S().settings?.kickedPlayerIds || []).includes("solo1"), JSON.stringify(S().settings?.kickedPlayerIds));
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
const kickedBuzz = await pk._store.rpc.buzz({ option: 1 }, solo);
check("kicked cannot buzz", kickedBuzz?.ok === false, JSON.stringify(kickedBuzz));
check("host panel shows removed", _mount.innerHTML.includes("removed") || _mount.innerHTML.includes("Re-admit"), "kick row missing");
await pk._store.rpc["producer-action"]({ fn: "unkickPlayer", args: ["solo1"] }, prod);
check("unkick clears", !(S().settings?.kickedPlayerIds || []).includes("solo1"), JSON.stringify(S().settings?.kickedPlayerIds));
// --- audience hero (stats card removed) ---
pk._store.self = pk._store.participants.disp1 || disp;
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
check("audience join hero", _mount.innerHTML.includes("room-code-badge") && _mount.innerHTML.includes("in the room"), "join hero missing");
check("audience stats panel removed", !_mount.innerHTML.includes("audience-stats-card"), "stats panel still present");
// room-code modal: badge click opens, close button dismisses (rAF is async in stub)
check("room code badge clickable", _mount.innerHTML.includes("data-room-code-open"), "badge click hook missing");
clickBtn({}, "[data-room-code-open]");
await sleep(50);
check("room code modal opens", _mount.innerHTML.includes("room-code-mega"), "modal missing after badge click");
clickBtn({}, "[data-room-code-close]");
await sleep(50);
check("room code modal closes", !_mount.innerHTML.includes("room-code-mega"), "modal stuck open");
// --- room-code spotlight: host forces the mega modal onto displays ---
pk._store.self = pk._store.participants.host1;
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
await sleep(50);
check("host sees spotlight button", _mount.innerHTML.includes("data-room-code-spotlight-show"), "spotlight cta missing");
// producer render: overlay CTA is host-only, drive via an ungated click
pk._store.self = pk._store.participants.prod1;
pk._store.isHost = false;
clickBtn({}, "[data-coop-cancel]");
await sleep(50);
check("producer cannot spotlight", !_mount.innerHTML.includes("data-room-code-spotlight-show") && !_mount.innerHTML.includes("data-room-code-spotlight-hide"), "spotlight cta leaked to producer");
pk._store.isHost = true;
pk._store.self = pk._store.participants.host1;
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
await sleep(50);
clickBtn({}, "[data-room-code-spotlight-show]");
await sleep(50);
check("spotlight started in shared state", S().roomCodeSpotlight?.active === true && S().roomCodeSpotlight?.startedAt > 0, JSON.stringify(S().roomCodeSpotlight));
pk._store.self = pk._store.participants.disp1;
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
await sleep(50);
check("display sees spotlight modal despite players present", _mount.innerHTML.includes("room-code-mega"), "spotlight modal missing on display");
pk._store.self = pk._store.participants.host1;
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
await sleep(50);
clickBtn({}, "[data-room-code-spotlight-hide]");
await sleep(50);
check("spotlight ended in shared state", S().roomCodeSpotlight?.active === false, JSON.stringify(S().roomCodeSpotlight));
pk._store.self = pk._store.participants.disp1;
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
await sleep(50);
check("spotlight modal gone on display", !_mount.innerHTML.includes("room-code-mega"), "spotlight modal stuck");
pk._store.self = pk._store.participants.host1;
// --- F-you easter egg: on in alliance/off, off under shared team scoring ---
pk._store.self = pk._store.participants.host1;
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "text"] }, prod);
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
const eggAlliance = await pk._store.rpc.buzz({ answerText: "fuck you" }, solo);
check("easter egg fires in alliance mode", eggAlliance?.easterEgg?.id === "f-you", JSON.stringify(eggAlliance?.easterEgg));
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["teamModeEnabled", true] }, prod);
// shared scoring is coop-locked to alliance, so drop coop first
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["coopertitionEnabled", false] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["teamScoringMode", "shared"] }, prod);
// team-mode open requires every non-controller/producer player assigned
for (const pid of Object.keys(pk._store.participants)) {
  if (pid === "host1" || pid === "prod1") continue;
  await pk._store.rpc["producer-action"]({ fn: "setPlayerTeam", args: [pid, "red"] }, prod);
}
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
const eggShared = await pk._store.rpc.buzz({ answerText: "fuck you" }, solo);
check("easter egg blocked in shared team mode", eggShared?.easterEgg?.id !== "f-you" && eggShared?.ok === true, JSON.stringify(eggShared?.easterEgg));
// alliance totals render above player scores on the scorecard
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["teamScoringMode", "alliance"] }, prod);
{
  const html = _mount.innerHTML;
  const totalsIdx = html.indexOf("Alliance totals");
  const playerIdx = html.indexOf('data-score-key="solo1"');
  check("alliance totals above player scores", totalsIdx !== -1 && playerIdx !== -1 && totalsIdx < playerIdx, `totals=${totalsIdx} player=${playerIdx}`);
}
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["teamScoringMode", "shared"] }, prod);
// --- alliance teammate strip: teammates see each other when global scores hide ---
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["coopertitionEnabled", false] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["teamModeEnabled", true] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["teamScoringMode", "alliance"] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["showScoresToPlayers", false] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["lockAfterBuzz", true] }, prod);
for (const pid of Object.keys(pk._store.participants)) {
  if (pid === "host1" || pid === "prod1") continue;
  const color = pid === "dev1" || pid === "dev2" ? "red" : "blue";
  await pk._store.rpc["producer-action"]({ fn: "setPlayerTeam", args: [pid, color] }, prod);
}
// pin join order deterministically (host assigns first-seen sequence)
globalThis.__BUZZER_TEST__.ensureHostInit();
S().scores = { dev1: 100, dev2: 200, dev3: 300 };
{
  const T = globalThis.__BUZZER_TEST__;
  T.setCoopCharArt(1, "base", "/1.png");
  T.setCoopCharArt(2, "base", "/2.png");
  T.setCoopCharArt(1, "buzz", "/1-buzz.png", 4);
  T.setCoopCharArt(2, "buzz", "/2-buzz.png", 4);
  T.setCoopCharArt(2, "correct", "/2-correct.png", 4);
  T.setCoopCharArt(1, "wrong", "/1-wrong.png", 4);
  T.setCoopCharArt(2, "wrong", "/2-wrong.png", 4);
  T.setCoopCharArt(3, "base", "/3.png");
}
const viewAs = (pid, host = false) => {
  pk._store.self = pk._store.participants[pid];
  pk._store.isHost = host;
  globalThis.__BUZZER_TEST__.renderNow();
};
const allyRow = (key) => {
  const html = _mount.innerHTML;
  const at = html.indexOf(`data-score-key="${key}"`);
  if (at < 0) return "";
  const start = html.lastIndexOf("<li", at);
  const end = html.indexOf("</li>", at);
  return start >= 0 && end > at ? html.slice(start, end) : "";
};
viewAs("dev1");
await sleep(50);
{
  const html = _mount.innerHTML;
  check("teammate strip renders for alliance member", html.includes('data-alliance-teammates="red"'), `html len=${html.length}`);
  check("teammate sees ally score", html.includes('data-score-key="dev2"') && html.includes(">200<"), "dev2 row missing");
  check("teammate hides other alliance", !html.includes('data-score-key="dev3"'), "dev3 leaked");
  check("small alliance uses faces", html.includes("coop-avatar"), "no faces on 2-member strip");
  check("small alliance lays out horizontally", html.includes("teammate-faces"), "no horizontal face list");
  check("idle alliance rows have no waiting shift", !allyRow("dev1").includes("is-waiting") && !allyRow("dev2").includes("is-waiting"), "waiting shift leaked while idle");
  const strip = html.slice(html.indexOf("data-alliance-teammates"));
  check("strip follows join order, not score", strip.indexOf('data-score-key="dev1"') < strip.indexOf('data-score-key="dev2"'), "join order wrong");
  check("strip faces run 1,2,3", strip.indexOf('"/1.png"') !== -1 && strip.indexOf('"/1.png"') < strip.indexOf('"/2.png"'), "face order wrong");
  check("strip marks own row", html.includes("(you)"), "you marker missing");
}
// third joiner skates last with face 3 (join order, not score)
pk._store.self = pk._store.participants.host1;
pk._store.isHost = true;
const newf3 = pk.makePlayer("newf1", "NewFace");
pk._store.participants.newf1 = newf3;
await pk._store.rpc["producer-action"]({ fn: "setPlayerTeam", args: ["newf1", "red"] }, prod);
globalThis.__BUZZER_TEST__.ensureHostInit();
viewAs("dev1");
await sleep(50);
{
  const html3 = _mount.innerHTML;
  const strip3 = html3.slice(html3.indexOf("data-alliance-teammates"));
  check(
    "third joiner skates last",
    strip3.indexOf('data-score-key="dev1"') < strip3.indexOf('data-score-key="dev2"') && strip3.indexOf('data-score-key="dev2"') < strip3.indexOf('data-score-key="newf1"'),
    "join order wrong",
  );
  check("third joiner gets face 3", strip3.indexOf('"/2.png"') !== -1 && strip3.indexOf('"/2.png"') < strip3.indexOf('"/3.png"'), "face 3 mis-seated");
}
pk._store.self = pk._store.participants.host1;
pk._store.isHost = true;
delete pk._store.participants.newf1;
try { delete S().teamAssignments?.newf1; } catch {}
// buzz + judged faces animate for teammates (same-alliance visibility)
pk._store.self = pk._store.participants.host1;
pk._store.isHost = true;
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
viewAs("dev1");
check("unbuzzed ally gets waiting shift", allyRow("dev1").includes("is-waiting"), "dev1 missing is-waiting");
check("other unbuzzed ally gets waiting shift", allyRow("dev2").includes("is-waiting"), "dev2 missing is-waiting");
{
  const m = allyRow("dev1").match(/--ally-shift-duration:\s*([0-9.]+)s/);
  const dur = m ? Number(m[1]) : NaN;
  check("waiting shift speed is 75-100% of background", Number.isFinite(dur) && dur >= 1.3125 && dur <= 1.75, `duration=${m ? m[1] : "missing"}`);
}
pk._store.self = pk._store.participants.host1;
pk._store.isHost = true;
await pk._store.rpc["producer-action"]({ fn: "setCorrectAnswerValue", args: [""] }, prod);
await pk._store.rpc.buzz({ option: 2 }, dev2);
viewAs("dev1");
check("ally buzz face visible to teammate", globalThis.__BUZZER_TEST__.getCoopCharMoodForKey("dev2", S().round) === "buzz", globalThis.__BUZZER_TEST__.getCoopCharMoodForKey("dev2", S().round));
check("buzzed ally stops waiting shift", !allyRow("dev2").includes("is-waiting"), "dev2 kept is-waiting");
const allyEntry = S().gameLog.filter((e) => e.type === "buzz").pop();
pk._store.self = pk._store.participants.host1;
pk._store.isHost = true;
await pk._store.rpc["producer-action"]({ fn: "updateScoresForLogEntry", args: [allyEntry.id, 1000] }, prod);
check("ally judged face written to pid mood", S().coopMoods?.dev2 === "correct", JSON.stringify(S().coopMoods?.dev2));
viewAs("dev1");
check("ally correct face visible to teammate", globalThis.__BUZZER_TEST__.getCoopCharMoodForKey("dev2", S().round) === "correct", globalThis.__BUZZER_TEST__.getCoopCharMoodForKey("dev2", S().round));
check("ally correct ruling tints row green", allyRow("dev2").includes("is-correct"), "dev2 not green");
check("ally correct tint carries resume delay", /--ally-result-delay:\s*-\d+ms/.test(allyRow("dev2")), "no fade delay");
pk._store.self = pk._store.participants.host1;
pk._store.isHost = true;
await sleep(1600);
viewAs("dev1");
check("ally correct self-clears", globalThis.__BUZZER_TEST__.getCoopCharMoodForKey("dev2", S().round) === "idle", globalThis.__BUZZER_TEST__.getCoopCharMoodForKey("dev2", S().round));
check("ally correct tint fades back", !allyRow("dev2").includes("is-correct"), "green persisted");
// wrong holds, reset rewinds
pk._store.self = pk._store.participants.host1;
pk._store.isHost = true;
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setCorrectAnswerValue", args: [""] }, prod);
await pk._store.rpc.buzz({ option: 2 }, dev1);
const allyWrong = S().gameLog.filter((e) => e.type === "buzz").pop();
await pk._store.rpc["producer-action"]({ fn: "updateScoresForLogEntry", args: [allyWrong.id, -1000] }, prod);
viewAs("dev2");
check("ally wrong face holds", globalThis.__BUZZER_TEST__.getCoopCharMoodForKey("dev1", S().round) === "wrong", globalThis.__BUZZER_TEST__.getCoopCharMoodForKey("dev1", S().round));
check("ally wrong ruling tints row red", allyRow("dev1").includes("is-wrong"), "dev1 not red");
pk._store.self = pk._store.participants.host1;
pk._store.isHost = true;
await pk._store.rpc["producer-action"]({ fn: "resetRound", args: [] }, prod);
check("reset rewinds ally wrong", S().coopMoods?.dev1 === "rewind", JSON.stringify(S().coopMoods?.dev1));
viewAs("dev2");
check("reset clears ally result tint", !allyRow("dev1").includes("is-wrong"), "red survived reset");
pk._store.self = pk._store.participants.host1;
pk._store.isHost = true;
// global-on hides the strip in favor of the full board
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["showScoresToPlayers", true] }, prod);
viewAs("dev1");
await sleep(50);
check("strip hidden when global scores on", !_mount.innerHTML.includes("data-alliance-teammates"), "strip leaked");
check("full board shows all when global on", _mount.innerHTML.includes('data-score-key="dev3"'), "full board missing");
pk._store.self = pk._store.participants.host1;
pk._store.isHost = true;
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["showScoresToPlayers", false] }, prod);
// 4+ teammates fall back to no faces
await pk._store.rpc["producer-action"]({ fn: "setPlayerTeam", args: ["solo1", "red"] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setPlayerTeam", args: ["plain1", "red"] }, prod);
viewAs("dev1");
await sleep(50);
check("large alliance drops faces", _mount.innerHTML.includes('data-alliance-teammates="red"') && !_mount.innerHTML.includes("coop-avatar") && !_mount.innerHTML.includes("teammate-faces"), "faces leaked to 4-member strip");
pk._store.self = pk._store.participants.host1;
pk._store.isHost = true;
await pk._store.rpc["producer-action"]({ fn: "setPlayerTeam", args: ["solo1", "blue"] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setPlayerTeam", args: ["plain1", "blue"] }, prod);
// unassigned players keep the hidden panel
await pk._store.rpc["producer-action"]({ fn: "setPlayerTeam", args: ["solo1", ""] }, prod);
viewAs("solo1");
await sleep(50);
check("unassigned sees no strip", !_mount.innerHTML.includes("data-alliance-teammates") && _mount.innerHTML.includes("Only the Host can view scores"), "strip leaked to unassigned");
pk._store.self = pk._store.participants.host1;
pk._store.isHost = true;
await pk._store.rpc["producer-action"]({ fn: "setPlayerTeam", args: ["solo1", "blue"] }, prod);
// host + display never see the strip
viewAs("host1", true);
await sleep(50);
check("host sees no strip", !_mount.innerHTML.includes("data-alliance-teammates"), "strip leaked to host");
viewAs("disp1");
await sleep(50);
check("display sees no strip", !_mount.innerHTML.includes("data-alliance-teammates"), "strip leaked to display");
// coop mode uses the group board, never the strip
pk._store.self = pk._store.participants.host1;
pk._store.isHost = true;
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["coopertitionEnabled", true] }, prod);
viewAs("dev1");
await sleep(50);
check("coop uses group board", !_mount.innerHTML.includes("data-alliance-teammates"), "strip leaked to coop");
pk._store.self = pk._store.participants.host1;
pk._store.isHost = true;
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["coopertitionEnabled", false] }, prod);
// team select never shows the strip (picking teams, not tracking scores)
await pk._store.rpc["producer-action"]({ fn: "openTeamSelect", args: [] }, prod);
viewAs("dev1");
await sleep(50);
check("teamselect hides teammate strip", !_mount.innerHTML.includes("data-alliance-teammates") && _mount.innerHTML.includes("Only the Host can view scores"), "strip leaked to team select");
pk._store.self = pk._store.participants.host1;
pk._store.isHost = true;
await pk._store.rpc["producer-action"]({ fn: "closeTeamSelect", args: [] }, prod);
{
  const T = globalThis.__BUZZER_TEST__;
  for (const n of [1, 2, 3]) for (const st of ["base", "buzz", "correct", "wrong"]) T.setCoopCharArt(n, st, null);
}
// roster flash: only the affected player's own screen flashes
{
  const T = globalThis.__BUZZER_TEST__;
  viewAs("dev1"); // primes dev1's key (red team)
  const flashBefore = T.getRosterFlashCount();
  // someone else's team change: silent on dev1's screen
  pk._store.self = pk._store.participants.host1;
  pk._store.isHost = true;
  await pk._store.rpc["producer-action"]({ fn: "setPlayerTeam", args: ["dev2", "green"] }, prod);
  viewAs("dev1");
  check("other team change stays silent", T.getRosterFlashCount() === flashBefore, `count=${T.getRosterFlashCount()}`);
  // own team change: flashes
  pk._store.self = pk._store.participants.host1;
  pk._store.isHost = true;
  await pk._store.rpc["producer-action"]({ fn: "setPlayerTeam", args: ["dev1", "blue"] }, prod);
  viewAs("dev1");
  check("own team change flashes background", T.getRosterFlashCount() === flashBefore + 1, `count=${T.getRosterFlashCount()}`);
  // scores/settings: silent
  pk._store.self = pk._store.participants.host1;
  pk._store.isHost = true;
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
  viewAs("dev1");
  check("scores/settings don't flash background", T.getRosterFlashCount() === flashBefore + 1, `count=${T.getRosterFlashCount()}`);
  // host screen never flashes (no team context)
  pk._store.self = pk._store.participants.host1;
  pk._store.isHost = true;
  await pk._store.rpc["producer-action"]({ fn: "setPlayerTeam", args: ["dev1", "green"] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
  check("host screen stays silent", T.getRosterFlashCount() === flashBefore + 1, `count=${T.getRosterFlashCount()}`);
  // restore red/red for the suites below
  await pk._store.rpc["producer-action"]({ fn: "setPlayerTeam", args: ["dev1", "red"] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "setPlayerTeam", args: ["dev2", "red"] }, prod);
}
pk._store.self = pk._store.participants.host1;
// --- roll credits broadcast: host starts, everyone but tablet watches ---
pk._store.self = pk._store.participants.host1;
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["coopertitionEnabled", false] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["teamModeEnabled", false] }, prod);
await sleep(50);
check("host sees roll credits button", _mount.innerHTML.includes("data-credits-start"), "cta missing for host");
S().scores = { dev1: 300, dev2: 900, plain1: 100 };
clickBtn({}, "[data-credits-start]");
await sleep(50);
check("credits started in shared state", S().credits?.active === true && S().credits?.startedAt > 0, JSON.stringify(S().credits));
{
  const html = _mount.innerHTML;
  check("credits overlay renders", html.includes("data-credits-overlay"), `html len=${html.length}`);
  const order = ["Host", "Producers", "Players", "Credits"].map((h) => html.indexOf(`<h3>${h}</h3>`));
  check("credits section order", order.every((i) => i !== -1) && order[0] < order[1] && order[1] < order[2] && order[2] < order[3], order.join(","));
  const overlay = html.slice(html.indexOf("data-credits-overlay"));
  check("credits ranks first to last", overlay.indexOf("GroupB") !== -1 && overlay.indexOf("GroupB") < overlay.indexOf("GroupA") && overlay.indexOf("GroupA") < overlay.indexOf("Solo"), "ranking wrong");
  check("credits names host", html.includes("<p><strong>Host</strong></p>"), "host name missing");
  check("credits names producer", html.includes("<p><strong>Producer</strong></p>"), "producer name missing");
}
// producer view: overlay plays, but starting is strictly a host power
pk._store.self = pk._store.participants.prod1;
pk._store.isHost = false;
// producer-action short-circuits without rendering when isHost is false,
// so drive the producer render through a no-op delegated click instead.
clickBtn({}, "[data-coop-cancel]");
await sleep(50);
check("producer sees overlay", _mount.innerHTML.includes("data-credits-overlay"), "no overlay for producer");
check("producer cannot start credits", !_mount.innerHTML.includes("data-credits-start"), "start button leaked to producer");
{
  const startedAt = S().credits?.startedAt;
  clickBtn({}, "[data-credits-start]");
  await sleep(50);
  check("non-host start is a no-op", S().credits?.startedAt === startedAt, JSON.stringify(S().credits));
}
pk._store.isHost = true;
// audience display watches too
pk._store.self = pk._store.participants.disp1;
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
await sleep(50);
check("display sees overlay", _mount.innerHTML.includes("data-credits-overlay"), "no overlay for display");
// tablet timer is excluded
const tab = pk.makePlayer("tab1", "Tab", "tablet_timer");
pk._store.participants.tab1 = tab;
pk._store.self = tab;
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
await sleep(50);
check("tablet skips overlay", !_mount.innerHTML.includes("data-credits-overlay"), "overlay leaked to tablet");
// host ends it everywhere via the real click path
pk._store.self = pk._store.participants.host1;
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
await sleep(50);
clickBtn({}, "[data-credits-end]");
await sleep(50);
check("credits ended in shared state", S().credits?.active === false, JSON.stringify(S().credits));
check("overlay gone after end", !_mount.innerHTML.includes("data-credits-overlay"), "overlay stuck");
// restart, then a local dismiss hides one screen while the broadcast lives on
clickBtn({}, "[data-credits-start]");
await sleep(50);
check("credits restarted", S().credits?.active === true, JSON.stringify(S().credits));
pk._store.self = pk._store.participants.disp1;
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
await sleep(50);
check("overlay back for display", _mount.innerHTML.includes("data-credits-overlay"), "restart did not reach display");
clickBtn({}, "[data-credits-close]");
await sleep(50);
check("local dismiss hides overlay", !_mount.innerHTML.includes("data-credits-overlay"), "dismiss failed");
check("broadcast still active after dismiss", S().credits?.active === true, JSON.stringify(S().credits));
pk._store.self = pk._store.participants.host1;
clickBtn({}, "[data-credits-end]");
await sleep(50);
check("credits ended after dismiss", S().credits?.active === false, JSON.stringify(S().credits));
// --- credits in team-individual mode still groups by team with totals ---
// Fairness adjustments are on by default and would change the summed totals
// this check is verifying, so pin them off for the check and restore after.
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["allianceScoringFairnessEnabled", false] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["teamModeEnabled", true] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["teamScoringMode", "alliance"] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setPlayerTeam", args: ["dev1", "red"] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setPlayerTeam", args: ["dev2", "red"] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setPlayerTeam", args: ["solo1", "blue"] }, prod);
S().scores = { dev1: 400, dev2: 100, solo1: 900 };
clickBtn({}, "[data-credits-start]");
await sleep(50);
{
  const html = _mount.innerHTML;
  const overlay = html.slice(html.indexOf("data-credits-overlay"));
  check("credits groups alliance teams", overlay.includes("team-red") && overlay.includes("team-blue"), "team pills missing");
  check("credits sums team totals", overlay.includes(">500<") && overlay.includes(">900<"), "team totals wrong");
}
clickBtn({}, "[data-credits-end]");
await sleep(50);
check("credits ended after team check", S().credits?.active === false, JSON.stringify(S().credits));
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["allianceScoringFairnessEnabled", true] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["teamModeEnabled", false] }, prod);
// --- analytics card: current-round percentages, log badges, audience mirror ---
pk._store.self = pk._store.participants.host1;
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["lockAfterBuzz", false] }, prod);
// Preset option 1 so the correct-answer marker has something to mark
// (also satisfies the coop no-lock preset gate).
{
  const curOpts = (S().round?.correctOptions || []).map(Number);
  if (!curOpts.includes(1)) await pk._store.rpc["producer-action"]({ fn: "toggleCorrectOption", args: [1] }, prod);
}
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
check("analytics round open", S().round?.status === "open", S().round?.status);
const aDev1 = pk._store.participants.dev1, aDev2 = pk._store.participants.dev2, aDev3 = pk._store.participants.dev3;
const scoresBeforeClose = JSON.stringify(S().scores);
const ab1 = await pk._store.rpc.buzz(COOP ? { option: 1, coopSlot: 0 } : { option: 1 }, aDev1);
const ab2 = await pk._store.rpc.buzz(COOP ? { option: 2, coopSlot: 0 } : { option: 2 }, aDev2);
const ab3 = await pk._store.rpc.buzz(COOP ? { option: 2, coopSlot: 0 } : { option: 2 }, aDev3);
check("analytics picks recorded", ab1?.ok === true && ab2?.ok === true && ab3?.ok === true, JSON.stringify([ab1?.ok, ab2?.ok, ab3?.ok]));
{
  const roundNow = S().round?.roundNumber;
  const openEntries = S().gameLog.filter((e) => e?.type === "buzz" && Number(e.roundId) === Number(roundNow));
  check("scores held while open", JSON.stringify(S().scores) === scoresBeforeClose, "auto-scoring leaked while open");
  check("entries unresolved while open", openEntries.length === 3 && openEntries.every((e) => !e.resolved && Number(e.awardedDelta || 0) === 0), `n=${openEntries.length}`);
}
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
await sleep(50);
{
  const html = _mount.innerHTML;
  check("analytics waits while open", html.includes("data-analytics-card") && html.includes("still open") && !html.includes("3 picks"), "live percentages leaked while open");
}
// Closing lands scores + percentages together.
await pk._store.rpc["producer-action"]({ fn: "pauseBuzzers", args: [] }, prod);
check("analytics round closed", S().round?.status === "closed", S().round?.status);
{
  const roundNow = S().round?.roundNumber;
  const closedEntries = S().gameLog.filter((e) => e?.type === "buzz" && Number(e.roundId) === Number(roundNow));
  check("close resolves preset entries", closedEntries.length === 3 && closedEntries.every((e) => e.resolved === true), `resolved=${closedEntries.map((e) => e.awardedDelta).join(",")}`);
  check("close moves scores", JSON.stringify(S().scores) !== scoresBeforeClose, "no score movement on close");
}
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
// Re-render after an input-mode switch animates (250ms transitionMount), so
// poll for the fresh card instead of single-shot reading a stale frame.
let aHtml = "";
for (let i = 0; i < 20 && !aHtml.includes(`Round ${S().round?.roundNumber} · 3 picks`); i++) {
  await sleep(50);
  aHtml = _mount.innerHTML;
}
{
  const html = aHtml;
  check("analytics card renders for host", html.includes("data-analytics-card"), `len=${html.length}`);
  check("analytics shows majority pct", html.includes("67%"), "2/3 share missing");
  check("analytics shows minority pct", html.includes("33%"), "1/3 share missing");
  check("analytics counts picks", html.includes("3 picks"), "pick total missing");
  check("analytics marks preset", html.includes("analytics-correct"), "correct marker missing");
  check("log badges label buttons", html.includes("log-badge-buttons"), "button badge missing");
}
// spotlight auth: impostors rejected, producers allowed (host executes)
const anaImpostor = await pk._store.rpc["producer-action"]({ fn: "startAnalyticsSpotlight", args: [] }, impostor);
check("analytics spotlight rejects non-producer", anaImpostor?.ok === false, JSON.stringify(anaImpostor));
check("analytics spotlight cta for host", _mount.innerHTML.includes("data-analytics-show"), "show toggle missing");
{
  const html = _mount.innerHTML;
  const broadcastCount = html.split("data-broadcast-card").length - 1;
  check("broadcast controls merged into one card", broadcastCount === 1, `cards=${broadcastCount}`);
  check("old cta cards gone", !html.includes("credits-cta-card") && !html.includes("room-code-spotlight-cta-card") && !html.includes("analytics-cta-card"), "legacy card class leaked");
  check("broadcast card holds all toggles", html.includes("data-credits-start") && html.includes("data-room-code-spotlight-show") && html.includes("data-analytics-show"), "toggle missing from merged card");
}
clickBtn({}, "[data-analytics-show]");
await sleep(50);
check("host starts analytics spotlight", S().analyticsSpotlight?.active === true, JSON.stringify(S().analyticsSpotlight));
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
await sleep(50);
check("analytics spotlight cta flips", _mount.innerHTML.includes("data-analytics-hide"), "hide toggle missing");
pk._store.self = pk._store.participants.disp1;
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
let dHtml = "";
for (let i = 0; i < 20 && !dHtml.includes("audience-layout"); i++) {
  await sleep(50);
  dHtml = _mount.innerHTML;
}
check("display mirrors analytics", dHtml.includes("audience-layout") && dHtml.includes("data-analytics-card"), "no analytics on display");
pk._store.self = pk._store.participants.host1;
clickBtn({}, "[data-analytics-hide]");
await sleep(50);
check("analytics spotlight ended", S().analyticsSpotlight?.active === false, JSON.stringify(S().analyticsSpotlight));
const anaProd = await pk._store.rpc["producer-action"]({ fn: "startAnalyticsSpotlight", args: [] }, prod);
check("producer starts analytics spotlight", anaProd?.ok === true && S().analyticsSpotlight?.active === true, JSON.stringify(anaProd));
await pk._store.rpc["producer-action"]({ fn: "endAnalyticsSpotlight", args: [] }, prod);
check("producer ends analytics spotlight", S().analyticsSpotlight?.active === false, JSON.stringify(S().analyticsSpotlight));
// text mode groups identical answers (case-insensitive, picks counted)
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "text"] }, prod);
if (COOP) await pk._store.rpc["producer-action"]({ fn: "setCorrectAnswerValue", args: ["zzz-no-match"] }, prod);
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
await pk._store.rpc.buzz(COOP ? { answerText: "Alpha", coopSlot: 0 } : { answerText: "Alpha" }, aDev1);
await pk._store.rpc.buzz(COOP ? { answerText: "  ALPHA ", coopSlot: 0 } : { answerText: "  ALPHA " }, aDev2);
await pk._store.rpc.buzz(COOP ? { answerText: "Beta", coopSlot: 0 } : { answerText: "Beta" }, aDev3);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
await sleep(50);
{
  const html = _mount.innerHTML;
  check("text analytics waits while open", html.includes("still open") && !html.includes("67%"), "live grouping leaked while open");
}
await pk._store.rpc["producer-action"]({ fn: "pauseBuzzers", args: [] }, prod);
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
await sleep(50);
{
  const html = _mount.innerHTML;
  check("text analytics groups answers", html.includes("67%") && html.includes("33%"), "grouped shares missing");
  check("log badges label text", html.includes("log-badge-text"), "text badge missing");
}
// next round resets analytics: an active mirror clears on open, old
// percentages don't linger into the new round
await pk._store.rpc["producer-action"]({ fn: "startAnalyticsSpotlight", args: [] }, prod);
check("spotlight on before new round", S().analyticsSpotlight?.active === true, JSON.stringify(S().analyticsSpotlight));
await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
check("new round opened", S().round?.status === "open", S().round?.status);
check("new round clears spotlight", S().analyticsSpotlight?.active !== true, JSON.stringify(S().analyticsSpotlight));
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
await sleep(50);
{
  const html = _mount.innerHTML;
  check("new round shows waiting analytics", html.includes("data-analytics-card") && html.includes("still open") && !html.includes("67%"), "stale percentages lingered");
}
// --- episode schema v1: validator (mode-independent) ---
const eps = await import("../src/episodes/schema.js");
function validEp() {
  return {
    schemaVersion: 1,
    meta: { title: "Test Ep", author: "Host", createdAt: "2026-01-01T00:00:00.000Z" },
    defaults: { scoringMode: "uniform", uniformPoints: 1000, timeOpen: 20, lockAfterBuzz: false, rebuzzAllowed: false },
    items: [
      { id: "q1", kind: "buttons", prompt: "2+2?", optionCount: 4, correctOptions: [4], options: ["two", "three", "four", "five"], overrides: { uniformPoints: 500 } },
      { id: "q2", kind: "text", prompt: "Capital of France?", correctAnswer: "Paris" },
      { id: "q3", kind: "fibbage", prompt: "The ___ is real", truth: "thing", lieTimeSec: 30, voteTimeSec: 45, multiplier: 2 },
      { id: "q4", kind: "disordat", prompt: "Sort these", disLabel: "Dis", datLabel: "Dat", answers: ["dis", "dat", "both", "dis", "dat", "both", "dis"], questions: ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf"] },
      { id: "q5", kind: "quixort", prompt: "Sort oldest first", items: ["a", "b", "c", "d"], trash: ["zzz"], multiplier: 1, blockSec: 30 },
      { id: "q6", kind: "bingo", prompt: "Letters", word: "BINGO", rounds: [{ prompt: "Pick G", answer: "G" }] },
      { id: "q7", kind: "wendithapn", prompt: "When?", rounds: [{ prompt: "W?", answer: "N" }] },
    ],
  };
}
check("episode valid passes", eps.validateEpisode(validEp()).ok === true, JSON.stringify(eps.validateEpisode(validEp()).errors));
{
  // No-timer episodes validate: timeOpen 0 in defaults/overrides, 0s
  // fibbage/quixort timers. Negative buzz time still rejected.
  const untimed = validEp();
  untimed.defaults.timeOpen = 0;
  untimed.items[0].overrides = { timeOpen: 0 };
  untimed.items[2].lieTimeSec = 0;
  untimed.items[2].voteTimeSec = 0;
  untimed.items[4].blockSec = 0;
  check("episode no-timer passes", eps.validateEpisode(untimed).ok === true, JSON.stringify(eps.validateEpisode(untimed).errors));
  const negTime = validEp();
  negTime.defaults.timeOpen = -5;
  const negRes = eps.validateEpisode(negTime);
  check("episode negative timeOpen rejected", negRes.ok === false && negRes.errors.some((x) => x.field === "defaults.timeOpen"), JSON.stringify(negRes.errors));
}
const badCases = [
  ["empty title", (e) => { e.meta.title = "  "; }, "meta.title"],
  ["bad schema", (e) => { e.schemaVersion = 2; }, "schemaVersion"],
  ["unknown top key", (e) => { e.junk = 1; }, "junk"],
  ["no items", (e) => { e.items = []; }, "items"],
  ["dup ids", (e) => { e.items[1].id = "q1"; }, "id"],
  ["bad kind", (e) => { e.items[0].kind = "bounce"; }, "kind"],
  ["empty prompt", (e) => { e.items[0].prompt = ""; }, "prompt"],
  ["bad optionCount", (e) => { e.items[0].optionCount = 3; }, "optionCount"],
  ["no correct options", (e) => { e.items[0].correctOptions = []; }, "correctOptions"],
  ["option out of range", (e) => { e.items[0].correctOptions = [5]; }, "correctOptions"],
  ["bad points", (e) => { e.items[0].overrides = { uniformPoints: -5 }; }, "items[0].overrides.uniformPoints"],
  ["bad override key", (e) => { e.items[0].overrides = { noSuchKey: 1 }; }, "items[0].overrides.noSuchKey"],
  ["bad jack", (e) => { e.items[0].overrides = { jackMultiplier: 9 }; }, "items[0].overrides.jackMultiplier"],
  ["bad layout", (e) => { e.items[0].overrides = { choiceLayout: "circle" }; }, "items[0].overrides.choiceLayout"],
  ["bad maxbuzz", (e) => { e.items[0].overrides = { maxBuzzesPerOption: 0 }; }, "items[0].overrides.maxBuzzesPerOption"],
  ["non-bool override", (e) => { e.items[0].overrides = { lockAfterBuzz: "yes" }; }, "items[0].overrides.lockAfterBuzz"],
  ["overrides non-object", (e) => { e.items[0].overrides = []; }, "overrides"],
  ["options length mismatch", (e) => { e.items[0].options = ["a", "b"]; }, "options"],
  ["options empty entry", (e) => { e.items[0].options = ["a", "b", " ", "d"]; }, "options"],
  ["options duplicate", (e) => { e.items[0].options = ["a", "b", "A ", "d"]; }, "options"],
  ["options non-array", (e) => { e.items[0].options = "abcd"; }, "options"],
  ["empty answer", (e) => { e.items[1].correctAnswer = ""; }, "correctAnswer"],
  ["empty truth", (e) => { e.items[2].truth = " "; }, "truth"],
  ["bad lie time", (e) => { e.items[2].lieTimeSec = 20; }, "lieTimeSec"],
  ["bad fibbage mult", (e) => { e.items[2].multiplier = 9; }, "multiplier"],
  ["disordat short", (e) => { e.items[3].answers = ["dis"]; }, "answers"],
  ["disordat bad value", (e) => { e.items[3].answers[0] = "maybe"; }, "answers"],
  ["disordat questions short", (e) => { e.items[3].questions = ["Alpha"]; }, "questions"],
  ["disordat questions empty entry", (e) => { e.items[3].questions[0] = "  "; }, "questions"],
  ["quixort few items", (e) => { e.items[4].items = ["a", "b"]; }, "items"],
  ["quixort dupes", (e) => { e.items[4].trash = ["A "]; }, "items"],
  ["quixort bad block", (e) => { e.items[4].blockSec = 25; }, "blockSec"],
  ["bingo short word", (e) => { e.items[5].word = "HI"; }, "word"],
  ["bingo repeated letters", (e) => { e.items[5].word = "HELLO"; }, "word"],
  ["bingo missing answer", (e) => { delete e.items[5].rounds; }, "rounds"],
  ["bingo empty rounds", (e) => { e.items[5].rounds = []; }, "rounds"],
  ["bingo too many rounds", (e) => { e.items[5].rounds = Array.from({ length: 13 }, (_, i) => ({ answer: "BINGO"[i % 5] })); }, "rounds"],
  ["bingo bad letter", (e) => { e.items[5].rounds = [{ answer: "7" }]; }, "rounds"],
  ["bingo letter not in word", (e) => { e.items[5].rounds = [{ answer: "Z" }]; }, "rounds"],
  ["bingo round unknown field", (e) => { e.items[5].rounds = [{ answer: "B", junk: 1 }]; }, "rounds"],
  ["wen missing answer", (e) => { delete e.items[6].rounds; }, "rounds"],
  ["wen bad answer", (e) => { e.items[6].rounds = [{ answer: "X" }]; }, "rounds"],
  ["wen too many rounds", (e) => { e.items[6].rounds = Array.from({ length: 13 }, (_, i) => ({ answer: ["B", "N", "A"][i % 3] })); }, "rounds"],
  ["bad default key", (e) => { e.defaults.junk = 1; }, "defaults.junk"],
  ["bad scoring mode", (e) => { e.defaults.scoringMode = "chaos"; }, "defaults.scoringMode"],
];
for (const [name, mutate, field] of badCases) {
  const e = validEp();
  mutate(e);
  const r = eps.validateEpisode(e);
  check(`episode invalid: ${name}`, r.ok === false && r.errors.some((x) => x.field === field), JSON.stringify(r.errors));
}
{
  // Legacy episodes without `questions` stay valid (host reads aloud).
  const legacy = validEp();
  delete legacy.items[3].questions;
  check("disordat legacy without questions valid", eps.validateEpisode(legacy).ok === true, JSON.stringify(eps.validateEpisode(legacy).errors));
  // Normalize trims question text.
  const messyQ = validEp();
  messyQ.items[3].questions[0] = "  Alpha ";
  check("normalize trims questions", eps.normalizeEpisode(messyQ).items[3].questions[0] === "Alpha", JSON.stringify(eps.normalizeEpisode(messyQ).items[3].questions[0]));
}
{
  // Repeat letters across rounds are allowed (fresh contest per round).
  const rep = validEp();
  rep.items[5].rounds = [{ prompt: "One?", answer: "B" }, { prompt: "Two?", answer: "b " }, { prompt: "Three?", answer: "N" }];
  rep.items[6].rounds = [{ answer: "B" }, { answer: "B" }];
  const rr = eps.validateEpisode(rep);
  check("repeat rounds allowed", rr.ok === true, JSON.stringify(rr.errors));
}
{
  // Raised caps: 12 rounds validate; 13 do not (covered in badCases).
  const cap = validEp();
  cap.items[5].rounds = Array.from({ length: 12 }, (_, i) => ({ prompt: `R${i + 1}`, answer: "BINGO"[i % 5] }));
  cap.items[6].rounds = Array.from({ length: 12 }, (_, i) => ({ answer: ["B", "N", "A"][i % 3] }));
  check("twelve rounds allowed", eps.validateEpisode(cap).ok === true, JSON.stringify(eps.validateEpisode(cap).errors));
}
{
  // Legacy `points` migrates to overrides.uniformPoints on normalize.
  const legacyPts = eps.normalizeEpisode({
    schemaVersion: 1,
    meta: { title: "Old pts" },
    defaults: {},
    items: [
      { id: "p1", kind: "buttons", prompt: "Q?", optionCount: 4, correctOptions: [1], points: 500 },
      { id: "p2", kind: "buttons", prompt: "Q?", optionCount: 4, correctOptions: [1], points: 500, overrides: { uniformPoints: 700, timeOpen: 20 } },
      { id: "p3", kind: "buttons", prompt: "Q?", optionCount: 4, correctOptions: [1], points: -5 },
      { id: "p4", kind: "buttons", prompt: "Q?", optionCount: 4, correctOptions: [1] },
    ],
  });
  check("points migrates", legacyPts.items[0].overrides?.uniformPoints === 500 && legacyPts.items[0].points === undefined, JSON.stringify(legacyPts.items[0]));
  check("explicit override wins", legacyPts.items[1].overrides?.uniformPoints === 700, JSON.stringify(legacyPts.items[1].overrides));
  check("bad points dropped", legacyPts.items[2].points === undefined && legacyPts.items[2].overrides === undefined, JSON.stringify(legacyPts.items[2]));
  check("absent stays absent", legacyPts.items[3].overrides === undefined, JSON.stringify(legacyPts.items[3]));
  check("migrated validates", eps.validateEpisode(legacyPts).ok === true, JSON.stringify(eps.validateEpisode(legacyPts).errors));
}
{
  const messy = validEp();
  messy.items[0].correctOptions = [4, 1, 1];
  messy.items[3].answers = ["DIS", "DAT", "Both", "dis", "dat", "both", "dis"];
  messy.items[5].word = "bingo";
  const n = eps.normalizeEpisode(messy);
  check("normalize sorts/dedupes options", JSON.stringify(n.items[0].correctOptions) === "[1,4]", JSON.stringify(n.items[0].correctOptions));
  check("normalize lowercases answers", n.items[3].answers[0] === "dis" && n.items[3].answers[2] === "both", JSON.stringify(n.items[3].answers));
  check("normalize uppercases bingo", n.items[5].word === "BINGO", n.items[5].word);
  check("normalized messy passes", eps.validateEpisode(n).ok === true, JSON.stringify(eps.validateEpisode(n).errors));
  {
    const base = validEp();
    const merged = eps.effectiveItemSettings(base, base.items[0]);
    check("override wins over default", merged.uniformPoints === 500, JSON.stringify(merged));
    const gap = eps.effectiveItemSettings(base, base.items[1]);
    check("gap falls back to default", gap.uniformPoints === 1000 && gap.scoringMode === "uniform", JSON.stringify(gap));
    check("absent keys omitted", !("jackMultiplier" in gap) && !("maxBuzzesPerOption" in gap) && !("choiceLayout" in gap) && !("closeBuzzersOnPointsGiven" in gap), JSON.stringify(gap));
  }
  {
    // Coop readiness: shared pure rules behind the creator marker.
    check("coop: text ready", eps.episodeItemCoopIssue({ kind: "text" }) === null, JSON.stringify(eps.episodeItemCoopIssue({ kind: "text" })));
    check("coop: bingo ready", eps.episodeItemCoopIssue({ kind: "bingo" }) === null, JSON.stringify(eps.episodeItemCoopIssue({ kind: "bingo" })));
    check("coop: wen ready", eps.episodeItemCoopIssue({ kind: "wendithapn" }) === null, JSON.stringify(eps.episodeItemCoopIssue({ kind: "wendithapn" })));
    check("coop: buttons 4 ready", eps.episodeItemCoopIssue({ kind: "buttons", optionCount: 4 }) === null, JSON.stringify(eps.episodeItemCoopIssue({ kind: "buttons", optionCount: 4 })));
    const thin = eps.episodeItemCoopIssue({ kind: "buttons", optionCount: 2 });
    check("coop: buttons under 4 flagged", thin?.code === "options" && thin.optionCount === 2, JSON.stringify(thin));
    for (const kind of ["fibbage", "disordat", "quixort", "fourway"]) {
      check(`coop: ${kind} quirk`, eps.episodeItemCoopIssue({ kind })?.code === "quirk", JSON.stringify(eps.episodeItemCoopIssue({ kind })));
    }
    const mixed = eps.episodeCoopReport(validEp());
    check("coop: mixed episode has no blockers", mixed.ok === true && mixed.problems.length === 0, JSON.stringify(mixed));
    check("coop: mixed episode reports quirks", mixed.quirks.length === 3 && mixed.quirks.map((p) => p.kind).join(",") === "fibbage,disordat,quixort", JSON.stringify(mixed.quirks));
    const ready = eps.episodeCoopReport({ ...validEp(), items: validEp().items.filter((it) => ["buttons", "text", "bingo", "wendithapn"].includes(it.kind)) });
    check("coop: ready episode passes", ready.ok === true && ready.problems.length === 0 && ready.quirks.length === 0, JSON.stringify(ready));
  }
  {
    // Lowercase letters normalize up, then validate.
    const lower = eps.normalizeEpisode(validEp());
    lower.items[5].rounds = [{ prompt: "  pick g ", answer: "g" }];
    lower.items[6].rounds = [{ answer: "n" }];
    const fixed = eps.normalizeEpisode(lower);
    check("answers uppercase", fixed.items[5].rounds[0].answer === "G" && fixed.items[6].rounds[0].answer === "N", JSON.stringify([fixed.items[5].rounds[0].answer, fixed.items[6].rounds[0].answer]));
    check("round prompts trim", fixed.items[5].rounds[0].prompt === "pick g", JSON.stringify(fixed.items[5].rounds[0].prompt));
    check("lowercase answers valid", eps.validateEpisode(fixed).ok === true, JSON.stringify(eps.validateEpisode(fixed).errors));
  }
  {
    // Legacy single-answer episodes migrate to one round on normalize.
    const legacy = eps.normalizeEpisode({
      schemaVersion: 1,
      meta: { title: "Old" },
      defaults: {},
      items: [
        { id: "o1", kind: "bingo", prompt: "Old?", word: "bingo", answer: "b" },
        { id: "o2", kind: "wendithapn", prompt: "Old wen?", answer: "a" },
      ],
    });
    check("legacy migrates to rounds", Array.isArray(legacy.items[0].rounds) && legacy.items[0].rounds[0].answer === "B" && legacy.items[0].answer === undefined, JSON.stringify(legacy.items[0]));
    check("legacy validates after migrate", eps.validateEpisode(legacy).ok === true, JSON.stringify(eps.validateEpisode(legacy).errors));
  }
}
check("blank item per kind", eps.EPISODE_KINDS.every((k) => eps.validateEpisode({ ...validEp(), items: [{ ...eps.blankItem(k), prompt: "P", ...(k === "buttons" ? { correctOptions: [1] } : {}), ...(k === "text" ? { correctAnswer: "A" } : {}), ...(k === "fibbage" ? { truth: "T" } : {}), ...(k === "disordat" ? { questions: ["t1", "t2", "t3", "t4", "t5", "t6", "t7"] } : {}), ...(k === "bingo" ? { word: "ABCDE", rounds: [{ answer: "A" }] } : {}), ...(k === "wendithapn" ? { rounds: [{ answer: "N" }] } : {}), ...(k === "quixort" ? { items: ["a", "b", "c", "d"] } : {}), ...(k === "roadkill" ? { rounds: [{ clues: ["A", "B"], answer: "C", decoys: ["D"] }], finale: null } : {}), ...(k === "fourway" ? { fixedOptions: ["A", "B", "C"], rounds: [{ category: "Cat", rotatingOption: "D", correct: [0] }] } : {}) }] }).ok), "blank failed");
// --- episode editor ops (mode-independent, DOM-free) ---
const eped = await import("../src/episodes/editor.js");
const epui = await import("../src/episodes/ui.js");
{
  let ep = eped.loadDraft();
  check("draft starts blank", Array.isArray(ep.items) && ep.items.length === 0, JSON.stringify(ep.items?.length));
  ep = eped.addItem(ep, "buttons");
  ep = eped.addItem(ep, "text");
  ep = eped.addItem(ep, "quixort");
  check("add items", ep.items.length === 3, String(ep.items.length));
  const firstId = ep.items[0].id;
  ep = eped.updateItem(ep, firstId, { prompt: "2+2?", optionCount: 4, correctOptions: [4] });
  check("update item", ep.items[0].prompt === "2+2?", ep.items[0].prompt);
  ep = eped.updateItem(ep, "missing-id", { prompt: "x" });
  check("update missing no-op", ep.items.length === 3, String(ep.items.length));
  ep = eped.moveItem(ep, firstId, 1);
  check("move item", ep.items[1].id === firstId, ep.items.map((i) => i.id).join(","));
  ep = eped.moveItem(ep, firstId, -1);
  check("move back", ep.items[0].id === firstId, ep.items.map((i) => i.id).join(","));
  ep = eped.duplicateItem(ep, firstId);
  check("duplicate item", ep.items.length === 4 && ep.items[1].prompt === "2+2?" && ep.items[1].id !== firstId, String(ep.items.length));
  const dupId = ep.items[1].id;
  ep = eped.deleteItem(ep, dupId);
  check("delete item", ep.items.length === 3 && ep.items.every((i) => i.id !== dupId), String(ep.items.length));
  ep = eped.updateMeta(ep, { title: "Night", author: "H", junk: "drop" });
  check("update meta", ep.meta.title === "Night" && ep.meta.junk === undefined, JSON.stringify(ep.meta));
  ep = eped.updateDefaults(ep, { scoringMode: "uniform", uniformPoints: 500, timeOpen: "" });
  check("update defaults", ep.defaults.scoringMode === "uniform" && ep.defaults.uniformPoints === 500 && !("timeOpen" in ep.defaults), JSON.stringify(ep.defaults));
  const textId = ep.items.find((i) => i.kind === "text").id;
  const qxId = ep.items.find((i) => i.kind === "quixort").id;
  ep = eped.updateItem(ep, textId, { prompt: "Capital?", correctAnswer: "Paris" });
  ep = eped.updateItem(ep, qxId, { prompt: "Order these", items: ["a", "b", "c", "d"], trash: [] });
  const text = eped.exportText(ep);
  const rt = eped.parseImportText(text);
  check("export/parse round-trip", rt.ok === true && rt.episode.items.length === 3, rt.errorMessage || JSON.stringify(rt.errors));
  const badJson = eped.parseImportText("{nope");
  check("import rejects non-json", badJson.ok === false, JSON.stringify(badJson));
  const badEp = eped.parseImportText(JSON.stringify({ schemaVersion: 1, meta: {}, defaults: {}, items: [] }));
  check("import rejects invalid episode", badEp.ok === false && badEp.errors.length > 0, JSON.stringify(badEp));
  check("export filename slugs title", eped.exportFileName(ep) === "night.episode.json", eped.exportFileName(ep));
  check("fresh blank", eped.isBlankEpisode({ schemaVersion: 1, meta: { title: "", author: "", createdAt: "" }, defaults: {}, items: [] }) === true, "fresh flagged dirty");
  check("blank null-safe", eped.isBlankEpisode(null) === true && eped.isBlankEpisode(undefined) === true && eped.isBlankEpisode("x") === true, "null unsafe");
  check("title dirties", eped.isBlankEpisode({ schemaVersion: 1, meta: { title: "T" }, defaults: {}, items: [] }) === false, "title missed");
  check("author dirties", eped.isBlankEpisode({ schemaVersion: 1, meta: { title: "", author: "A" }, defaults: {}, items: [] }) === false, "author missed");
  check("defaults dirty", eped.isBlankEpisode({ schemaVersion: 1, meta: {}, defaults: { timeOpen: 20 }, items: [] }) === false, "defaults missed");
  check("items dirty", eped.isBlankEpisode({ schemaVersion: 1, meta: {}, defaults: {}, items: [{ id: "1" }] }) === false, "items missed");
  const html = epui.renderCreatorScreen({ ep, selectedId: firstId, errors: [], importErrors: [], cloudEnabled: false, esc: (s) => String(s) });
  check("creator renders toolbar", html.includes("data-ep-add") && html.includes("data-ep-export") && html.includes("data-ep-import-btn"), "toolbar missing");
  check("creator offers 4-Way", html.includes('<option value="fourway">4-Way</option>'), "4-Way missing from add-kind");
  check("creator renders edit form", html.includes('id="ep-prompt"') && html.includes("data-ep-close-edit"), "edit form missing");
  {
    const fwItem = {
      ...eps.blankItem("fourway"),
      prompt: "Which fit?",
      fixedOptions: ["Is a mammal", "Lives in water", "Has feathers"],
      rounds: [{ category: "Mammals", rotatingOption: "Lays eggs", correct: [0, 3] }],
    };
    const fwHtml = epui.renderCreatorScreen({ ep: { ...ep, items: [fwItem] }, selectedId: fwItem.id, errors: [], importErrors: [], cloudEnabled: false, esc: (s) => String(s) });
    check("4-Way creator fixed grid", fwHtml.includes("ep-fw-fixed-grid") && fwHtml.includes("ep-fw-rounds"), "4-Way grids missing");
    check("4-Way creator labels options", fwHtml.includes(">Is a mammal<") && fwHtml.includes(">Lays eggs<"), "option labels missing from check chips");
    check("4-Way creator fixed label uses value", fwHtml.includes(">Is a mammal <span class=\"muted\">") && !fwHtml.includes(">Fixed 1 <span class=\"muted\">"), "fixed option label not showing real value");
    check("4-Way creator keeps checks", fwHtml.includes('id="ep-fw-correct-0-0" value="0" checked') && fwHtml.includes('id="ep-fw-correct-0-3" value="3" checked'), "correct picks not rendered");
    check("4-Way creator scoring inputs", fwHtml.includes('id="ep-fw-correct"') && fwHtml.includes('id="ep-fw-penalty"'), "scoring inputs missing");
    const fwScoredHtml = epui.renderCreatorScreen({ ep: { ...ep, items: [{ ...fwItem, correctPoints: 250, penaltyPoints: 75 }] }, selectedId: fwItem.id, errors: [], importErrors: [], cloudEnabled: false, esc: (s) => String(s) });
    check("4-Way creator shows authored scoring", fwScoredHtml.includes('id="ep-fw-correct" type="number" min="1" max="10000" step="100" value="250"') && fwScoredHtml.includes('id="ep-fw-penalty" type="number" min="0" max="10000" step="100" value="75"'), "authored scoring missing");
  }
  check("creator cloud disabled", html.includes('data-ep-cloud-save disabled'), "cloud save not disabled");
  check("creator coop marker notes quirk", html.includes("Works in coop (quirk)"), "quirk marker missing");
  check("creator coop hides blockers", !html.includes("data-ep-coop-problems"), "blocker panel present");
  check("creator coop shows quirk button", html.includes("data-ep-coop-quirks") && html.includes("Show quirk mode"), "quirk button missing");
  check("creator coop quirk text", html.includes("Quixort runs in quirk mode"), "quirk reason missing");
  check("creator coop learn panel", html.includes("data-ep-coop-learn") && html.includes('id="ep-coop-learn" hidden'), "learn panel missing");
  check("creator coop learn types quirk", html.includes("one unit per device, points split evenly"), "quirk learn copy missing");
  {
    const readyEp = { ...ep, items: ep.items.filter((it) => it.kind !== "quixort") };
    const readyHtml = epui.renderCreatorScreen({ ep: readyEp, selectedId: null, errors: [], importErrors: [], cloudEnabled: false, esc: (s) => String(s) });
    check("creator coop marker ready", readyHtml.includes("Works in coop") && !readyHtml.includes("Works in coop (quirk)") && !readyHtml.includes("data-ep-coop-problems") && !readyHtml.includes("data-ep-coop-quirks"), "ready marker wrong");
    const thinEp = { ...ep, items: [{ id: "thin", kind: "buttons", prompt: "Thin?", optionCount: 2, correctOptions: [1] }] };
    const thinHtml = epui.renderCreatorScreen({ ep: thinEp, selectedId: null, errors: [], importErrors: [], cloudEnabled: false, esc: (s) => String(s) });
    check("creator coop flags small MC", thinHtml.includes("needs at least 4 options") && thinHtml.includes("this one has 2"), "small MC reason missing");
    check("creator coop mixed marker", thinHtml.includes("Won't work in coop") && thinHtml.includes("data-ep-coop-problems"), "mixed marker wrong");
  }
  const htmlErr = epui.renderCreatorScreen({ ep, selectedId: null, errors: [], importErrors: [], cloudEnabled: false, cloudError: "Cloud unreachable at http://x", esc: (s) => String(s) });
  check("creator shows cloud reason", htmlErr.includes("Cloud unreachable") && htmlErr.includes("data-ep-cloud-retry"), "diagnosis missing");
  const htmlNoSel = epui.renderCreatorScreen({ ep, selectedId: null, errors: [], importErrors: [], cloudEnabled: false, esc: (s) => String(s) });
  check("creator no edit without selection", !htmlNoSel.includes('id="ep-prompt"'), "edit form leaked");
  {
    // Override visibility: buttons sees all, text drops layout/maxbuzz,
    // special modes hide the section (fixed scoring/timing).
    const visEp = {
      schemaVersion: 1, meta: { title: "V" }, defaults: {},
      items: [
        { id: "v1", kind: "buttons", prompt: "B?", optionCount: 4, correctOptions: [1] },
        { id: "v2", kind: "text", prompt: "T?", correctAnswer: "A" },
        { id: "v3", kind: "fibbage", prompt: "F?", truth: "T", lieTimeSec: 30, voteTimeSec: 30, multiplier: 1 },
        { id: "v4", kind: "bingo", prompt: "G?", word: "GAMES", rounds: [{ answer: "G" }] },
        { id: "v5", kind: "roadkill", prompt: "R?", rounds: [{ clues: ["A", "B"], answer: "C", decoys: ["D"] }], decoys: ["E"], correctPoints: 250, penaltyPoints: 50, finale: { answer: "F", decoys: ["G"] } },
      ],
    };
    const vis = (id) => epui.renderCreatorScreen({ ep: visEp, selectedId: id, errors: [], importErrors: [], cloudEnabled: false, esc: (s) => String(s) });
    const roadkillHtml = vis("v5");
    check("roadkill editor fields render", ["ep-rk-a-0", "ep-rk-b-0", "ep-rk-ans-0", "ep-rk-dec-0", "ep-rk-shared", "ep-rk-correct", "ep-rk-penalty", "ep-rk-finale-answer", "ep-rk-finale-decoys"].every((id) => roadkillHtml.includes(`id="${id}"`)), "roadkill fields missing");
    check("roadkill editor shows authored values", roadkillHtml.includes('value="C"') && roadkillHtml.includes('value="250"') && roadkillHtml.includes('value="F"'), "roadkill values missing");
    check("roadkill hides overrides", !roadkillHtml.includes('id="ep-ov-scoring"') && roadkillHtml.includes("fixed scoring and timing"), "roadkill overrides leaked");
    const buttonsHtml = vis("v1");
    check("buttons sees all overrides", ["ep-ov-scoring", "ep-ov-points", "ep-ov-jack", "ep-ov-time", "ep-ov-maxbuzz", "ep-ov-layout", "ep-ov-lock", "ep-ov-rebuzz", "ep-ov-close"].every((oid) => buttonsHtml.includes(`id="${oid}"`)), "buttons missing overrides");
    const textHtml = vis("v2");
    check("text hides layout/maxbuzz", !textHtml.includes('id="ep-ov-layout"') && !textHtml.includes('id="ep-ov-maxbuzz"') && textHtml.includes('id="ep-ov-scoring"'), "text filter wrong");
    const fibHtml = vis("v3");
    check("fibbage hides overrides", !fibHtml.includes('id="ep-ov-scoring"') && fibHtml.includes("fixed scoring and timing"), "fibbage leaked overrides");
    const bingoHtml = vis("v4");
    check("bingo hides overrides", !bingoHtml.includes('id="ep-ov-scoring"') && bingoHtml.includes("fixed scoring and timing"), "bingo leaked overrides");
  }
  {
    // Correct-option labels mirror the game: ABXY in diamond ≤4, else numbers.
    const mc = { id: "mc1", kind: "buttons", prompt: "P", optionCount: 4, correctOptions: [1] };
    const mcEp = { schemaVersion: 1, meta: { title: "T" }, defaults: {}, items: [mc] };
    const diamond = epui.renderCreatorScreen({ ep: mcEp, selectedId: "mc1", errors: [], importErrors: [], cloudEnabled: false, esc: (s) => String(s) });
    check("diamond labels ABXY", [">A<", ">B<", ">X<", ">Y<"].every((t) => diamond.includes(t)), "letters missing");
    const gridEp = { schemaVersion: 1, meta: { title: "T" }, defaults: { choiceLayout: "grid" }, items: [mc] };
    const grid = epui.renderCreatorScreen({ ep: gridEp, selectedId: "mc1", errors: [], importErrors: [], cloudEnabled: false, esc: (s) => String(s) });
    check("grid labels numeric", [">1<", ">2<", ">3<", ">4<"].every((t) => grid.includes(t)) && !grid.includes(">A<"), "numbers missing");
    const sixEp = { schemaVersion: 1, meta: { title: "T" }, defaults: {}, items: [{ ...mc, optionCount: 6, correctOptions: [6] }] };
    const six = epui.renderCreatorScreen({ ep: sixEp, selectedId: "mc1", errors: [], importErrors: [], cloudEnabled: false, esc: (s) => String(s) });
    check("6-option diamond numeric", six.includes(">6<") && !six.includes(">A<"), "6-option mislabeled");
    const ovEp = { schemaVersion: 1, meta: { title: "T" }, defaults: { choiceLayout: "grid" }, items: [{ ...mc, overrides: { choiceLayout: "diamond" } }] };
    const ov = epui.renderCreatorScreen({ ep: ovEp, selectedId: "mc1", errors: [], importErrors: [], cloudEnabled: false, esc: (s) => String(s) });
    check("override layout wins", ov.includes(">A<"), "override ignored");
  }
  {
    // Dis or Dat edit form: seven thing inputs, each with its answer select.
    const dod = { id: "d1", kind: "disordat", prompt: "Read these", disLabel: "Dis", datLabel: "Dat", answers: ["dis", "dat", "both", "dis", "dat", "both", "dis"], questions: ["Alpha", "", "", "", "", "", ""] };
    const dodEp = { schemaVersion: 1, meta: { title: "T" }, defaults: {}, items: [dod] };
    const dodHtml = epui.renderCreatorScreen({ ep: dodEp, selectedId: "d1", errors: [], importErrors: [], cloudEnabled: false, esc: (s) => String(s) });
    check("disordat edits seven things", [0, 1, 2, 3, 4, 5, 6].every((k) => dodHtml.includes(`id="ep-dod-q-${k}"`) && dodHtml.includes(`id="ep-dod-${k}"`)), "thing rows missing");
    check("disordat shows thing text", dodHtml.includes("Alpha"), "thing text missing");
  }
  queryMap["#ep-prompt"] = { value: "P" };
  queryMap["#ep-fw-correct"] = { value: "250" };
  queryMap["#ep-fw-penalty"] = { value: "75" };
  const fwHarvested = epui.harvestCreatorFields(null);
  check("4-Way harvests scoring", fwHarvested.item?.correctPoints === 250 && fwHarvested.item?.penaltyPoints === 75, JSON.stringify(fwHarvested.item));
  delete queryMap["#ep-prompt"];
  delete queryMap["#ep-fw-correct"];
  delete queryMap["#ep-fw-penalty"];
  const harvested = epui.harvestCreatorFields(null);
  check("harvest null-safe", harvested.item === null && harvested.meta.title === undefined, JSON.stringify(harvested));
}
// --- episode runner: attach + load + broadcast (driven via producer-action) ---
{
  const testEp = {
    schemaVersion: 1,
    meta: { title: "Harness Ep", author: "T" },
    defaults: { scoringMode: "uniform", uniformPoints: 777, timeOpen: 25 },
    items: [
      { id: "h1", kind: "buttons", prompt: "2+2?", optionCount: 4, correctOptions: [4], options: ["Two", "Three", "Four", "Five"], overrides: { uniformPoints: 500 } },
      { id: "h2", kind: "text", prompt: "Capital?", correctAnswer: "Paris", overrides: { timeOpen: 45 } },
      { id: "h3", kind: "fibbage", prompt: "The ___!", truth: "real", lieTimeSec: 30, voteTimeSec: 30, multiplier: 2 },
    ],
  };
  pk._store.self = pk._store.participants.host1;
  const upBefore = S().settings?.uniformPoints;
  check(
    "impostor cannot attach episode",
    (await pk._store.rpc["producer-action"]({ fn: "attachEpisode", args: [testEp] }, impostor))?.ok === false,
    "impostor attached an episode",
  );
  await pk._store.rpc["producer-action"]({ fn: "attachEpisode", args: [{ schemaVersion: 1, meta: {}, defaults: {}, items: [] }] }, prod);
  check("invalid attach rejected", S().episodePrompt === null && S().settings?.uniformPoints === upBefore, JSON.stringify(S().episodePrompt));
  // Ensure round is IDLE so attach applies defaults immediately (new behavior:
  // attach defers defaults while a round is live).
  await pk._store.rpc["producer-action"]({ fn: "resetRound", args: [] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "attachEpisode", args: [testEp] }, prod);
  check("attach seeds defaults", S().settings?.uniformPoints === 777 && S().settings?.timeOpen === 25, JSON.stringify({ u: S().settings?.uniformPoints, t: S().settings?.timeOpen }));
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
  check("runner card on host", _mount.innerHTML.includes("ep-runner") && _mount.innerHTML.includes("Harness Ep"), "runner card missing");
  await pk._store.rpc["producer-action"]({ fn: "episodeRunLoad", args: [0] }, prod);
  check("load seeds MC preset", JSON.stringify(S().round?.correctOptions) === "[4]", JSON.stringify(S().round?.correctOptions));
  check("load applies point override", S().settings?.uniformPoints === 500, String(S().settings?.uniformPoints));
  check("load leaves other defaults", S().settings?.timeOpen === 25, String(S().settings?.timeOpen));
  check("load broadcasts prompt", S().episodePrompt?.prompt === "2+2?" && S().episodePrompt?.index === 0 && S().episodePrompt?.total === 3, JSON.stringify(S().episodePrompt));
  check("load broadcasts option labels", JSON.stringify(S().episodePrompt?.optionLabels) === JSON.stringify(["Two", "Three", "Four", "Five"]), JSON.stringify(S().episodePrompt?.optionLabels));
  check("load broadcasts option keys", JSON.stringify(S().episodePrompt?.optionKeys) === JSON.stringify(["A", "B", "X", "Y"]), JSON.stringify(S().episodePrompt?.optionKeys));
  pk._store.self = dev3;
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
  check("player sees prompt banner", _mount.innerHTML.includes("ep-prompt-banner") && _mount.innerHTML.includes("2+2?") && _mount.innerHTML.includes("Three"), "banner missing for player");
  pk._store.self = pk._store.participants.disp1;
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
  await sleep(50);
  check("display sees prompt banner", _mount.innerHTML.includes("ep-prompt-banner") && _mount.innerHTML.includes("2+2?"), "banner missing on display");
  // --- player buzzers rewrite episode option names (no setting toggles:
  // fresh fixture, team-assigned only if team mode is live) ---
  {
    const lbl = pk.makePlayer("lbl1", "Label");
    pk._store.participants.lbl1 = lbl;
    if (COOP) await pk._store.rpc["coop-roster"]({ group: "Lbl", count: 1, names: [] }, lbl);
    if (S().settings?.teamModeEnabled) await pk._store.rpc["producer-action"]({ fn: "setPlayerTeam", args: ["lbl1", "red"] }, prod);
    pk._store.self = lbl;
    await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
    check("player buzzer rewrites option names", _mount.innerHTML.includes("buzzer-opt-label") && _mount.innerHTML.includes("Three"), "option names missing from buzzer");
    pk._store.self = pk._store.participants.host1;
  }
  pk._store.self = pk._store.participants.host1;
  await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "episodeRunLoad", args: [1] }, prod);
  check("load locked while live", S().episodePrompt?.index === 0 && S().round?.status === "open", JSON.stringify({ p: S().episodePrompt, s: S().round?.status }));
  await pk._store.rpc["producer-action"]({ fn: "pauseBuzzers", args: [] }, prod);
  check("round closed", S().round?.status === "closed", String(S().round?.status));
  await pk._store.rpc["producer-action"]({ fn: "episodeRunStep", args: [1] }, prod);
  check("closed load auto-freshes round", S().episodePrompt?.index === 1 && S().round?.status === "idle" && S().round?.correctAnswer === "Paris", JSON.stringify({ p: S().episodePrompt, s: S().round?.status, a: S().round?.correctAnswer }));
  check("auto-fresh clears buzz state", Array.isArray(S().round?.buzzedPlayerIds) && S().round.buzzedPlayerIds.length === 0 && S().round?.winnerId == null, JSON.stringify({ b: S().round?.buzzedPlayerIds, w: S().round?.winnerId }));
  check("step falls back to default points", S().settings?.uniformPoints === 777, String(S().settings?.uniformPoints));
  check("step applies time override", S().settings?.timeOpen === 45, String(S().settings?.timeOpen));
  check("unlabeled clears broadcast labels", S().episodePrompt?.optionLabels === null && S().episodePrompt?.optionKeys === null, JSON.stringify({ l: S().episodePrompt?.optionLabels, k: S().episodePrompt?.optionKeys }));
  await pk._store.rpc["producer-action"]({ fn: "episodeRunStep", args: [1] }, prod);
  check("step loads fibbage truth", S().episodePrompt?.index === 2, JSON.stringify({ p: S().episodePrompt }));
  await pk._store.rpc["producer-action"]({ fn: "episodeRunStep", args: [1] }, prod);
  check("step stops at end", S().episodePrompt?.index === 2, JSON.stringify(S().episodePrompt));
  await pk._store.rpc["producer-action"]({ fn: "episodeRunEnd", args: [] }, prod);
  check("end clears prompt", S().episodePrompt === null, JSON.stringify(S().episodePrompt));
  pk._store.self = pk._store.participants.disp1;
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
  await sleep(50);
  check("banner gone after end", !_mount.innerHTML.includes("ep-prompt-banner"), "stale banner on display");
  pk._store.self = pk._store.participants.host1;
}
// --- episode disordat: seven things load into live state + screens ---
{
  const thingsEp = {
    schemaVersion: 1,
    meta: { title: "DoD Ep" },
    defaults: {},
    items: [
      {
        id: "d1", kind: "disordat", prompt: "Read these off", disLabel: "Dis", datLabel: "Dat",
        answers: ["dis", "dat", "both", "dis", "dat", "both", "dis"],
        questions: ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf"],
      },
    ],
  };
  pk._store.self = pk._store.participants.host1;
  await pk._store.rpc["producer-action"]({ fn: "attachEpisode", args: [thingsEp] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "resetRound", args: [] }, prod);
  const coopWas = S().settings?.coopertitionEnabled;
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["coopertitionEnabled", false] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "episodeRunLoad", args: [0] }, prod);
  check("disordat load seeds questions", JSON.stringify(S().disordat?.questions) === JSON.stringify(["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf"]), JSON.stringify(S().disordat?.questions));
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
  check("host setup lists things", _mount.innerHTML.includes("Alpha") && _mount.innerHTML.includes('data-disordat-question-text="0"'), "things missing from setup");
  const dd1 = pk.makePlayer("dd1", "DoD");
  pk._store.participants.dd1 = dd1;
  if (S().settings?.teamModeEnabled) await pk._store.rpc["producer-action"]({ fn: "setPlayerTeam", args: ["dd1", "red"] }, prod);
  clickBtn({ disordatStart: "allPlayHostPaced" }, "[data-disordat-start]");
  check("disordat started host-paced", S().disordat?.active === true && S().disordat?.mode === "allPlayHostPaced", S().disordat?.mode);
  pk._store.self = dd1;
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
  check("player sees current thing", _mount.innerHTML.includes("disordat-question-text") && _mount.innerHTML.includes("Alpha"), "thing missing for player");
  pk._store.self = pk._store.participants.disp1;
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
  await sleep(50);
  check("audience sees current thing", _mount.innerHTML.includes("disordat-question-text") && _mount.innerHTML.includes("Alpha"), "thing missing on display");
  pk._store.self = pk._store.participants.host1;
  clickBtn({}, "[data-disordat-reset]");
  await pk._store.rpc["producer-action"]({ fn: "episodeRunEnd", args: [] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
  if (coopWas) await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["coopertitionEnabled", true] }, prod);
  check("disordat block restores coop", S().settings?.coopertitionEnabled === coopWas, String(S().settings?.coopertitionEnabled));
}
// --- episode cycling modes: word+target seeding, start preserves it ---
{
  const cycleEp = {
    schemaVersion: 1,
    meta: { title: "Cycle Ep" },
    defaults: {},
    items: [
      {
        id: "c1", kind: "bingo", prompt: "Collect!", word: "GAMES",
        rounds: [{ prompt: "First?", answer: "G" }, { prompt: "Second?", answer: "E" }],
      },
      { id: "c2", kind: "wendithapn", prompt: "When?", rounds: [{ prompt: "W?", answer: "N" }] },
    ],
  };
  pk._store.self = pk._store.participants.host1;
  await pk._store.rpc["producer-action"]({ fn: "attachEpisode", args: [cycleEp] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "resetRound", args: [] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "episodeRunLoad", args: [0] }, prod);
  check("bingo load seeds word", S().bingo?.word === "GAMES" && S().bingo?.items?.join("") === "GAMES", JSON.stringify(S().bingo?.word));
  check("bingo load seeds first target", S().bingo?.targetIndex === 0, String(S().bingo?.targetIndex));
  check("bingo load resets play", S().bingo?.active === false && S().bingo?.winner === null, JSON.stringify({ a: S().bingo?.active, w: S().bingo?.winner }));
  check("bingo prompt is round prompt", S().episodePrompt?.prompt === "First?" && S().episodePrompt?.roundIndex === 0 && S().episodePrompt?.roundTotal === 2, JSON.stringify(S().episodePrompt));
  // startBingo reads the setup input headlessly via queryMap.
  queryMap["#bingo-word"] = { value: "HELLO" };
  await pk._store.rpc["producer-action"]({ fn: "startBingo", args: [] }, prod);
  check("live start rejects repeats", S().bingo?.active === false && S().bingo?.targetIndex === 0, JSON.stringify({ a: S().bingo?.active, t: S().bingo?.targetIndex }));
  queryMap["#bingo-word"] = { value: "GAMES" };
  await pk._store.rpc["producer-action"]({ fn: "startBingo", args: [] }, prod);
  check("start preserves seeded target", S().bingo?.active === true && S().bingo?.targetIndex === 0, JSON.stringify({ a: S().bingo?.active, t: S().bingo?.targetIndex }));
  await pk._store.rpc["producer-action"]({ fn: "setBingoTarget", args: [4] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "startBingo", args: [] }, prod);
  check("mid-game restart resets target", S().bingo?.targetIndex === -1, String(S().bingo?.targetIndex));
  // Reload to replay the collection flow below.
  await pk._store.rpc["producer-action"]({ fn: "episodeRunLoad", args: [0] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "startBingo", args: [] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "startBingoCycling", args: [] }, prod);
  // dev1's roster was shrunk to 1 slot by an earlier test, so its track key
  // collapses to the pid (same rule as getCoopScoreKey) — derive it live.
  const dev1Slots = (S().coopRosters?.dev1?.slots || []).length;
  const trackKey = COOP && dev1Slots > 1 ? "coop:dev1:0" : "dev1";
  const bz1 = await pk._store.rpc["bingo-buzz"]({ litIndex: 0, litSlot: 0, coopSlot: 0 }, dev1);
  check("collect first letter", bz1?.ok === true && (S().bingo?.playerItems?.[trackKey] || []).includes(0), JSON.stringify(bz1));
  await pk._store.rpc["producer-action"]({ fn: "episodeRunLetter", args: [1] }, prod);
  check("letter nav moves target", S().bingo?.targetIndex === 3, String(S().bingo?.targetIndex));
  check("letter nav switches prompt", S().episodePrompt?.prompt === "Second?" && S().episodePrompt?.roundIndex === 1, JSON.stringify(S().episodePrompt));
  check("letter nav keeps collection", (S().bingo?.playerItems?.[trackKey] || []).includes(0), JSON.stringify(S().bingo?.playerItems?.[trackKey]));
  check("letter nav clears per-target scores", Object.keys(S().bingo?.scoredTracks || {}).length === 0, JSON.stringify(S().bingo?.scoredTracks));
  await pk._store.rpc["producer-action"]({ fn: "episodeRunLetter", args: [1] }, prod);
  check("letter nav stops at end", S().bingo?.targetIndex === 3 && S().episodePrompt?.roundIndex === 1, JSON.stringify({ t: S().bingo?.targetIndex }));
  await pk._store.rpc["bingo-buzz"]({ litIndex: 3, litSlot: 0, coopSlot: 0 }, dev1);
  check("collect second letter", (S().bingo?.playerItems?.[trackKey] || []).join(",") === "0,3", JSON.stringify(S().bingo?.playerItems?.[trackKey]));
  // Audience view: pk-stub hardcodes isHost=true, so bingo-mode *player*
  // screens always render the host panel headlessly — assert the banner on
  // the display client instead (same component, no isHost involvement).
  pk._store.self = pk._store.participants.disp1;
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
  await sleep(600);
  check("banner shows letter position", _mount.innerHTML.includes("Second?") && _mount.innerHTML.includes("Letter 2 of 2"), "position missing");
  pk._store.self = pk._store.participants.host1;
  await pk._store.rpc["producer-action"]({ fn: "episodeRunLetter", args: [-1] }, prod);
  check("letter nav steps back", S().bingo?.targetIndex === 0 && S().episodePrompt?.prompt === "First?", JSON.stringify({ t: S().bingo?.targetIndex, p: S().episodePrompt?.prompt }));
  await pk._store.rpc["producer-action"]({ fn: "endBingo", args: [] }, prod);
  delete queryMap["#bingo-word"];
  await pk._store.rpc["producer-action"]({ fn: "resetRound", args: [] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "episodeRunLoad", args: [1] }, prod);
  check("wen load seeds target", S().bingo?.targetIndex === 1 && S().bingo?.items?.join(",") === "Before,Never,After", JSON.stringify({ t: S().bingo?.targetIndex, i: S().bingo?.items }));
  await pk._store.rpc["producer-action"]({ fn: "startBingo", args: [] }, prod);
  check("wen start keeps target", S().bingo?.active === true && S().bingo?.targetIndex === 1, String(S().bingo?.targetIndex));
  await pk._store.rpc["producer-action"]({ fn: "endBingo", args: [] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "episodeRunEnd", args: [] }, prod);
  pk._store.self = pk._store.participants.host1;
}
// --- episode setting locks: refuse managed, allow the rest, relock, unlock ---
{
  const lockEp = {
    schemaVersion: 1,
    meta: { title: "Lock Ep" },
    defaults: { scoringMode: "uniform", uniformPoints: 600, timeOpen: 22, lockAfterBuzz: true },
    items: [
      { id: "k1", kind: "buttons", prompt: "Q1?", optionCount: 4, correctOptions: [1], overrides: { uniformPoints: 650 } },
      { id: "k2", kind: "text", prompt: "Q2?", correctAnswer: "A" },
    ],
  };
  pk._store.self = pk._store.participants.host1;
  await pk._store.rpc["producer-action"]({ fn: "attachEpisode", args: [lockEp] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "resetRound", args: [] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "episodeRunLoad", args: [0] }, prod);
  check("load applies override points", S().settings?.uniformPoints === 650, String(S().settings?.uniformPoints));
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["uniformPoints", 999] }, prod);
  check("locked points refused", S().settings?.uniformPoints === 650, String(S().settings?.uniformPoints));
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["timeOpen", 99] }, prod);
  check("locked buzz time refused", S().settings?.timeOpen === 22, String(S().settings?.timeOpen));
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["lockAfterBuzz", false] }, prod);
  check("locked toggle refused", S().settings?.lockAfterBuzz === true, String(S().settings?.lockAfterBuzz));
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["choiceLayout", "grid"] }, prod);
  check("unlocked setting allowed", S().settings?.choiceLayout === "grid", String(S().settings?.choiceLayout));
await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["choiceLayout", "diamond"] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
  // Reset episodeLockedKeys so UI tests are not affected by episode state
  try { episodeLockedKeys = []; } catch {}
  {
    const html = _mount.innerHTML;
    check("runner shows lock note", html.includes("Locked by episode") && html.includes("Points"), "lock note missing");
    check("locked select disabled", /data-setting="uniformPoints"\s+disabled/.test(html), "points select enabled");
    check("locked input disabled", /data-setting="timeOpen"\s+disabled/.test(html), "time input enabled");
    check("locked toggle disabled", /data-toggle-setting="lockAfterBuzz"[^>]*disabled/.test(html), "lock toggle enabled");
    check("unlocked select enabled", !/data-setting="choiceLayout"\s+disabled/.test(html), "choiceLayout unlocked when round idle");
  }
  await pk._store.rpc["producer-action"]({ fn: "episodeRunStep", args: [1] }, prod);
  check("step falls back to default points", S().settings?.uniformPoints === 600, String(S().settings?.uniformPoints));
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["uniformPoints", 999] }, prod);
  check("default-managed stays locked", S().settings?.uniformPoints === 600, String(S().settings?.uniformPoints));
  await pk._store.rpc["producer-action"]({ fn: "episodeRunEnd", args: [] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["uniformPoints", 999] }, prod);
  check("end unlocks settings", S().settings?.uniformPoints === 999, String(S().settings?.uniformPoints));
  pk._store.self = pk._store.participants.host1;
}
// --- episode cloud: API server + client over real HTTP (in-memory store) ---
{
  const epApi = await import("../src/episodes/api.js");
  const epServer = await import("../server/index.js");
  check("cloud disabled when unconfigured", (await epApi.isEpisodeCloudEnabled()) === false, "cloud on without server");
  check("diagnosis reports unconfigured", (() => { const d = epApi.episodeCloudDiagnosis(); return d.url === "" && d.ok === false; })(), JSON.stringify(epApi.episodeCloudDiagnosis()));
  const hash = await epServer.hashOwnerPassword("secret-1");
  check("owner hash verifies", (await epServer.verifyOwnerPassword("secret-1", hash)) === true, "verify failed");
  check("owner hash rejects wrong", (await epServer.verifyOwnerPassword("nope", hash)) === false, "verify passed wrong password");
  check("share code shape", /^[A-Z2-9]{6}$/.test(epServer.makeShareCode()), epServer.makeShareCode());
  const mem = new Map();
  const fakeStore = {
    async findOne({ code }) { return mem.get(code) || null; },
    async insertOne(doc) {
      if (mem.has(doc.code)) { const e = new Error("duplicate key"); e.code = 11000; throw e; }
      mem.set(doc.code, { ...doc });
      return { insertedId: doc.code };
    },
    async updateOne({ code }, { $set }) {
      const cur = mem.get(code);
      if (cur) mem.set(code, { ...cur, ...$set });
      return { modifiedCount: cur ? 1 : 0 };
    },
  };
  const srv = await new Promise((resolve) => {
    const s = epServer.createApp(fakeStore).listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${srv.address().port}`;
  epApi.configureEpisodeApiUrl(base);
  let rateLimitCode = null;
  let rateLimitEp = null;
  try {
    check("cloud enabled with server", (await epApi.isEpisodeCloudEnabled()) === true, "health check failed");
    check("diagnosis reports reachable", (() => { const d = epApi.episodeCloudDiagnosis(); return d.url === base && d.ok === true; })(), JSON.stringify(epApi.episodeCloudDiagnosis()));
    const cloudEp = {
      schemaVersion: 1,
      meta: { title: "Cloud Ep" },
      defaults: {},
      items: [{ id: "c1", kind: "text", prompt: "Q?", correctAnswer: "A" }],
    };
    const saved = await epApi.saveEpisode(cloudEp, "secret-1");
    rateLimitCode = saved.code;
    rateLimitEp = cloudEp;
    check("save mints code", /^[A-Z2-9]{6}$/.test(saved.code), JSON.stringify(saved));
    let threw = null;
    try { await epApi.saveEpisode({ schemaVersion: 1, meta: {}, defaults: {}, items: [] }, "secret-1"); } catch (e) { threw = e; }
    check("save rejects invalid episode", threw?.status === 400, String(threw?.status));
    threw = null;
    try { await epApi.saveEpisode(cloudEp, "x"); } catch (e) { threw = e; }
    check("save rejects short password", threw?.status === 400, String(threw?.status));
    const loaded = await epApi.loadEpisode(saved.code.toLowerCase());
    check("load returns copy", loaded.episode?.meta?.title === "Cloud Ep" && loaded.episode?.items?.length === 1, JSON.stringify(loaded.episode?.meta));
    threw = null;
    try { await epApi.loadEpisode("ZZZZZZ"); } catch (e) { threw = e; }
    check("load 404s unknown code", threw?.status === 404, String(threw?.status));
    const raw = await (await fetch(`${base}/api/episodes/${saved.code}`)).json();
    check("hash never leaks", raw && !("ownerHash" in raw), Object.keys(raw || {}).join(","));
    threw = null;
    try { await epApi.overwriteEpisode(saved.code, "wrong", { ...cloudEp, meta: { title: "Hijacked" } }); } catch (e) { threw = e; }
    check("overwrite rejects wrong password", threw?.status === 401, String(threw?.status));
    const still = await epApi.loadEpisode(saved.code);
    check("failed overwrite keeps original", still.episode?.meta?.title === "Cloud Ep", JSON.stringify(still.episode?.meta));
    const over = await epApi.overwriteEpisode(saved.code, "secret-1", { ...cloudEp, meta: { title: "Cloud Ep v2" } });
    check("overwrite keeps code", over.code === saved.code, JSON.stringify(over));
    const after = await epApi.loadEpisode(saved.code);
    check("overwrite applies", after.episode?.meta?.title === "Cloud Ep v2", JSON.stringify(after.episode?.meta));
  } finally {
    epApi.configureEpisodeApiUrl("");
    await new Promise((resolve) => srv.close(resolve));
  }
  // Rate limits: tiny buckets prove the wiring without hammering hundreds
  // of requests. Separate apps so the general bucket doesn't trip the
  // overwrite test (every /api/ request counts toward general).
  const generalSrv = await new Promise((resolve) => {
    const s = epServer
      .createApp(fakeStore, { limits: { general: { windowMs: 60000, max: 5 } } })
      .listen(0, "127.0.0.1", () => resolve(s));
  });
  const generalBase = `http://127.0.0.1:${generalSrv.address().port}`;
  try {
    // CORS must work or no browser (vite dev, PWA, static host) can use the API.
    const corsRes = await fetch(`${generalBase}/api/health`);
    check("cors header on GET", corsRes.headers.get("access-control-allow-origin") === "*", "ACAO missing");
    const preflight = await fetch(`${generalBase}/api/episodes`, { method: "OPTIONS" });
    check("preflight handled", preflight.status === 204 && preflight.headers.get("access-control-allow-methods")?.includes("PUT"), `${preflight.status}`);
    const statuses = [];
    for (let i = 0; i < 4; i++) {
      statuses.push((await fetch(`${generalBase}/api/health`)).status);
    }
    check("general limit trips", JSON.stringify(statuses) === "[200,200,200,200]", JSON.stringify(statuses));
    const limitedRes = await fetch(`${generalBase}/api/health`);
    const limitedBody = await limitedRes.json().catch(() => ({}));
    check("limited response shape", limitedRes.status === 429 && limitedBody.ok === false && typeof limitedBody.reason === "string", `${limitedRes.status} ${JSON.stringify(limitedBody)}`);
    check("retry-after header", limitedRes.headers.get("retry-after") !== null, "no Retry-After");
  } finally {
    await new Promise((resolve) => generalSrv.close(resolve));
  }
  const guessSrv = await new Promise((resolve) => {
    const s = epServer
      .createApp(fakeStore, { limits: { general: { windowMs: 60000, max: 1000 }, overwrite: { windowMs: 60000, max: 2 } } })
      .listen(0, "127.0.0.1", () => resolve(s));
  });
  const guessBase = `http://127.0.0.1:${guessSrv.address().port}`;
  try {
    // Overwrite bucket is per IP+code and runs before auth: two bad guesses
    // 401, the third 429s without ever reaching scrypt.
    const putStatuses = [];
    for (let i = 0; i < 3; i++) {
      putStatuses.push(
        (await fetch(`${guessBase}/api/episodes/${rateLimitCode}`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ episode: rateLimitEp, ownerPassword: "wrong" }),
        })).status,
      );
    }
    check("overwrite guesses limited", JSON.stringify(putStatuses) === "[401,401,429]", JSON.stringify(putStatuses));
  } finally {
    await new Promise((resolve) => guessSrv.close(resolve));
  }
  // Vercel serverless handlers (api/): same core over mock req/res, backed
  // by the same in-memory store via the __EPISODE_TEST_STORE__ seam.
  const mockRes = () => ({
    statusCode: 200, headers: {}, body: null,
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = String(v); return this; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    end() { return this; },
  });
  const mockReq = ({ method = "GET", query = {}, body = {}, headers = {} } = {}) => ({
    method, query, body, headers, socket: { remoteAddress: "127.0.0.1" },
  });
  globalThis.__EPISODE_TEST_STORE__ = fakeStore;
  try {
    const healthFn = (await import("../api/health.js")).default;
    const saveFn = (await import("../api/episodes/index.js")).default;
    const codeFn = (await import("../api/episodes/[code].js")).default;
    const vercel = await import("../server/vercel.js");
    let res = mockRes();
    await healthFn(mockReq({ method: "GET" }), res);
    check("fn health ok", res.statusCode === 200 && res.body?.ok === true, String(res.statusCode));
    res = mockRes();
    await healthFn(mockReq({ method: "POST" }), res);
    check("fn health rejects POST", res.statusCode === 405, String(res.statusCode));
    check("fn ip prefers forwarded", vercel.vercelIp(mockReq({ headers: { "x-forwarded-for": "9.9.9.9, 1.1.1.1" } })) === "9.9.9.9", "xff ignored");
    const fnEp = {
      schemaVersion: 1, meta: { title: "Fn Ep" }, defaults: {},
      items: [{ id: "f1", kind: "text", prompt: "Q?", correctAnswer: "A" }],
    };
    res = mockRes();
    await saveFn(mockReq({ method: "POST", body: { episode: fnEp, ownerPassword: "pw-for-fn" } }), res);
    check("fn save mints", res.statusCode === 201 && /^[A-Z2-9]{6}$/.test(res.body?.code), `${res.statusCode} ${JSON.stringify(res.body)}`);
    const fnCode = res.body?.code;
    res = mockRes();
    await saveFn(mockReq({ method: "POST", body: { episode: { schemaVersion: 1 }, ownerPassword: "pw-for-fn" } }), res);
    check("fn save validates", res.statusCode === 400, String(res.statusCode));
    res = mockRes();
    await codeFn(mockReq({ method: "GET", query: { code: fnCode.toLowerCase() } }), res);
    check("fn load ok", res.statusCode === 200 && res.body?.episode?.meta?.title === "Fn Ep" && !("ownerHash" in res.body), `${res.statusCode}`);
    res = mockRes();
    await codeFn(mockReq({ method: "GET", query: { code: "ZZZZZZ" } }), res);
    check("fn load 404s", res.statusCode === 404, String(res.statusCode));
    res = mockRes();
    await codeFn(mockReq({ method: "PUT", query: { code: fnCode }, body: { episode: fnEp, ownerPassword: "wrong" } }), res);
    check("fn overwrite auth", res.statusCode === 401, String(res.statusCode));
    res = mockRes();
    await codeFn(mockReq({ method: "PUT", query: { code: fnCode }, body: { episode: { ...fnEp, meta: { title: "Fn Ep v2" } }, ownerPassword: "pw-for-fn" } }), res);
    check("fn overwrite ok", res.statusCode === 200 && res.body?.code === fnCode, `${res.statusCode}`);
    res = mockRes();
    await codeFn(mockReq({ method: "GET", query: { code: fnCode } }), res);
    check("fn overwrite applied", res.body?.episode?.meta?.title === "Fn Ep v2", JSON.stringify(res.body?.episode?.meta));
    res = mockRes();
    await codeFn(mockReq({ method: "DELETE", query: { code: fnCode } }), res);
    check("fn rejects DELETE", res.statusCode === 405, String(res.statusCode));
  } finally {
    globalThis.__EPISODE_TEST_STORE__ = null;
  }
  check("cloud disabled after reset", (await epApi.isEpisodeCloudEnabled()) === false, "override stuck");
  epApi.configureEpisodeApiUrl("http://127.0.0.1:1");
  check("dead server disables", (await epApi.isEpisodeCloudEnabled(true)) === false, "dead server enabled");
  check("diagnosis reports unreachable", (() => { const d = epApi.episodeCloudDiagnosis(); return d.url === "http://127.0.0.1:1" && d.ok === false && d.error !== ""; })(), JSON.stringify(epApi.episodeCloudDiagnosis()));
  epApi.configureEpisodeApiUrl("");
}
// --- game results: schema + server core + routes + reviewer compute ---
{
  const resSchema = await import("../src/results/schema.js");
  const resCore = await import("../server/core.js");
  const resApi = await import("../src/results/api.js");
  const T = globalThis.__BUZZER_TEST__;
  const mkPayload = () => ({
    kind: "buzzers-results",
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    scores: { alice: 2000, bob: -500, "team:red": 1500, "coop:dev1:0": 1000 },
    customNames: { bob: "Bobby" },
    coopRosters: { dev1: { group: "Duo", slots: ["Ann", "Ben"] } },
    teamAssignments: {},
    gameLog: [
      { id: "e1", type: "buzz", roundId: 1, playerId: "alice", playerName: "Alice", scoreKey: "alice", option: 2, awardedDelta: 1000, resolved: true, basePoints: 1000 },
      { id: "e2", type: "buzz", roundId: 1, playerId: "bob", playerName: "Bobby", scoreKey: "bob", option: 1, awardedDelta: -1000, resolved: true, basePoints: 1000 },
      { id: "e3", type: "buzz", roundId: 2, playerId: "alice", playerName: "Alice", scoreKey: "alice", option: 3, awardedDelta: 0, resolved: false, basePoints: 1000 },
      { id: "e4", type: "bingo", roundId: 2, playerId: "dev1", playerName: "Ann", scoreKey: "coop:dev1:0", coopKey: "coop:dev1:0", item: "A", result: "correct", basePoints: 500, awardedDelta: 500, resolved: true },
      { id: "e5", type: "manual-adjust", roundId: 2, playerId: "bob", playerName: "Bobby", scoreKey: "bob", basePoints: 200, awardedDelta: 200, resolved: true },
    ],
    episode: { title: "Ep", items: [{ kind: "buttons", prompt: "2+2?", options: ["3", "4"] }, { kind: "bingo", prompt: "Letters?", word: "ABCDE" }] },
  });
  check("results schema accepts valid", resSchema.validateResultFile(resSchema.normalizeResultFile(mkPayload())).ok === true, "valid rejected");
  check("results schema rejects kind", resSchema.validateResultFile({ ...mkPayload(), kind: "episode" }).ok === false, "bad kind accepted");
  check("results schema rejects bad scores", resSchema.validateResultFile({ ...mkPayload(), scores: { a: NaN } }).ok === false, "NaN score accepted");
  check("results schema caps log", resSchema.validateResultFile({ ...mkPayload(), gameLog: Array(5001).fill({ type: "buzz" }) }).ok === false, "oversize accepted");
  check("results schema rejects bad type", resSchema.validateResultFile({ ...mkPayload(), gameLog: [{ type: "nope" }] }).ok === false, "bad type accepted");
  const rmem = new Map();
  const rstore = {
    async findOne({ code }) { return rmem.get(code) || null; },
    async insertOne(doc) {
      if (rmem.has(doc.code)) { const e = new Error("duplicate key"); e.code = 11000; throw e; }
      rmem.set(doc.code, { ...doc });
      return { insertedId: doc.code };
    },
    async updateOne({ code }, { $set }) {
      const cur = rmem.get(code);
      if (cur) rmem.set(code, { ...cur, ...$set });
      return { modifiedCount: cur ? 1 : 0 };
    },
    async deleteOne({ code }) { const had = rmem.has(code); rmem.delete(code); return { deletedCount: had ? 1 : 0 }; },
  };
  const saved = await resCore.saveResultOp(rstore, { result: mkPayload() });
  check("results save mints", saved.status === 201 && /^[A-Z2-9]{6}$/.test(saved.body?.code) && !!saved.body?.expiresAt, JSON.stringify(saved.body));
  check("results save sets 14d ttl", Math.abs(Date.parse(saved.body?.expiresAt) - Date.now() - 14 * 864e5) < 120000, saved.body?.expiresAt);
  const rcode = saved.body.code;
  const expBefore = rmem.get(rcode).expiresAt;
  await new Promise((r) => setTimeout(r, 5));
  const loaded = await resCore.loadResultOp(rstore, rcode.toLowerCase());
  check("results load ok", loaded.status === 200 && loaded.body?.result?.scores?.alice === 2000, JSON.stringify(loaded.body?.result?.scores));
  check("results load renews expiry", Date.parse(loaded.body?.expiresAt) >= Date.parse(expBefore), `${expBefore} -> ${loaded.body?.expiresAt}`);
  check("results stores BSON dates", rmem.get(rcode).expiresAt instanceof Date, String(rmem.get(rcode).expiresAt));
  rmem.get(rcode).expiresAt = new Date(Date.now() + 3600000).toISOString();
  const legacyLoad = await resCore.loadResultOp(rstore, rcode);
  check("results legacy string expiry loads", legacyLoad.status === 200, String(legacyLoad.status));
  check("results legacy string migrates to date", rmem.get(rcode).expiresAt instanceof Date, String(rmem.get(rcode).expiresAt));
  check("results load rejects bad code", (await resCore.loadResultOp(rstore, "ZZZZZZ")).status === 404, "bad code loaded");
  check("results save rejects invalid", (await resCore.saveResultOp(rstore, { result: { kind: "nope" } })).status === 400, "invalid saved");
  check("results save 413s oversize", (await resCore.saveResultOp(rstore, { result: { ...mkPayload(), gameLog: Array(5001).fill({ type: "buzz" }) } })).status === 413, "oversize saved");
  rmem.get(rcode).expiresAt = new Date(Date.now() - 1000).toISOString();
  const gone = await resCore.loadResultOp(rstore, rcode);
  check("results expired 404s", gone.status === 404 && /expired/i.test(gone.body?.reason || ""), JSON.stringify(gone.body));
  check("results expired deleted", !rmem.has(rcode), "expired doc kept");
  const saved2 = await resCore.saveResultOp(rstore, { result: mkPayload() });
  const rcode2 = saved2.body.code;
  const pastExp = new Date(Date.now() - 1000).toISOString();
  rmem.get(rcode2).persistent = true;
  rmem.get(rcode2).expiresAt = pastExp;
  const pload = await resCore.loadResultOp(rstore, rcode2);
  check("results persistent bypasses expiry", pload.status === 200 && !!pload.body?.result, JSON.stringify(pload.body?.reason));
  check("results persistent skips refresh", rmem.get(rcode2).expiresAt === pastExp, rmem.get(rcode2).expiresAt);
  // Express routes (results store isolated from episodes via options).
  const epServer = await import("../server/index.js");
  const rmem2 = new Map();
  const rstore2 = {
    async findOne({ code }) { return rmem2.get(code) || null; },
    async insertOne(doc) {
      if (rmem2.has(doc.code)) { const e = new Error("duplicate"); e.code = 11000; throw e; }
      rmem2.set(doc.code, { ...doc });
      return { insertedId: doc.code };
    },
    async updateOne({ code }, { $set }) { const cur = rmem2.get(code); if (cur) rmem2.set(code, { ...cur, ...$set }); return { modifiedCount: cur ? 1 : 0 }; },
    async deleteOne({ code }) { const had = rmem2.has(code); rmem2.delete(code); return { deletedCount: had ? 1 : 0 }; },
  };
  const epMem = new Map();
  const epFake = {
    async findOne({ code }) { return epMem.get(code) || null; },
    async insertOne(doc) { epMem.set(doc.code, { ...doc }); return { insertedId: doc.code }; },
    async updateOne({ code }, { $set }) { const cur = epMem.get(code); if (cur) epMem.set(code, { ...cur, ...$set }); return { modifiedCount: 0 }; },
    async deleteOne({ code }) { epMem.delete(code); return { deletedCount: 0 }; },
  };
  const rsrv = await new Promise((resolve) => {
    const s = epServer.createApp(epFake, { resultsStore: rstore2 }).listen(0, "127.0.0.1", () => resolve(s));
  });
  const rbase = `http://127.0.0.1:${rsrv.address().port}`;
  try {
    let r = await (await fetch(`${rbase}/api/results`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ result: mkPayload() }) })).json();
    check("results POST mints", /^[A-Z2-9]{6}$/.test(r?.code), JSON.stringify(r));
    const httpCode = r?.code;
    // Client wrapper round-trips over HTTP (shares the episode base URL).
    resApi.configureEpisodeApiUrl(rbase);
    const clientLoaded = await resApi.loadResult(httpCode);
    check("results client loads", clientLoaded.result?.scores?.alice === 2000 && !!clientLoaded.expiresAt, JSON.stringify(Object.keys(clientLoaded)));
    const clientSaved = await resApi.saveResult(mkPayload());
    check("results client saves", /^[A-Z2-9]{6}$/.test(clientSaved.code), JSON.stringify(clientSaved));
    let threw = null;
    try { await resApi.loadResult("ZZZZZZ"); } catch (e) { threw = e; }
    check("results client 404s", threw?.status === 404, String(threw?.status));
    threw = null;
    try { await resApi.saveResult({ kind: "nope" }); } catch (e) { threw = e; }
    check("results client validates", threw?.status === 400, String(threw?.status));
    const bigPayload = { ...mkPayload(), gameLog: Array(5001).fill({ type: "buzz" }) };
    r = await (await fetch(`${rbase}/api/results`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ result: bigPayload }) })).json();
    check("results POST 413s oversize", r?.reason === "Too large! download to save your game", JSON.stringify(r));
    threw = null;
    try { await resApi.saveResult(bigPayload); } catch (e) { threw = e; }
    check("results client pre-checks size", threw?.message === "Too large! download to save your game", String(threw?.message));
    const g = await (await fetch(`${rbase}/api/results/ZZZZZZ`)).json();
    check("results GET 404s", g?.ok === false, JSON.stringify(g));
  } finally {
    resApi.configureEpisodeApiUrl("");
    await new Promise((resolve) => rsrv.close(resolve));
  }
  // Vercel serverless handlers share the same core via the results seam.
  globalThis.__RESULTS_TEST_STORE__ = rstore2;
  try {
    const saveFn = (await import("../api/results/index.js")).default;
    const codeFn = (await import("../api/results/[code].js")).default;
    const mockRes = () => ({
      statusCode: 200, headers: {}, body: null,
      setHeader(k, v) { this.headers[String(k).toLowerCase()] = String(v); return this; },
      status(c) { this.statusCode = c; return this; },
      json(b) { this.body = b; return this; },
      end() { return this; },
    });
    const mockReq = ({ method = "GET", query = {}, body = {}, headers = {} } = {}) => ({
      method, query, body, headers, socket: { remoteAddress: "127.0.0.1" },
    });
    let res = mockRes();
    await saveFn(mockReq({ method: "POST", body: { result: mkPayload() } }), res);
    check("results fn save mints", res.statusCode === 201 && /^[A-Z2-9]{6}$/.test(res.body?.code), `${res.statusCode}`);
    const fnCode = res.body?.code;
    res = mockRes();
    await codeFn(mockReq({ method: "GET", query: { code: fnCode } }), res);
    check("results fn load ok", res.statusCode === 200 && res.body?.result?.scores?.alice === 2000, `${res.statusCode}`);
    res = mockRes();
    await codeFn(mockReq({ method: "POST", query: { code: fnCode } }), res);
    check("results fn rejects POST", res.statusCode === 405, String(res.statusCode));
  } finally {
    globalThis.__RESULTS_TEST_STORE__ = null;
  }
  // Reviewer compute: standings, accuracy (minigames in, unresolved/manual out).
  const review = T.computeResultsReview(mkPayload());
  check("reviewer standings sorted", review.standings[0]?.key === "alice" && review.standings[0]?.score === 2000, JSON.stringify(review.standings.map((s) => s.key)));
  const alice = review.players.find((p) => p.key === "alice");
  check("reviewer alice accuracy", alice?.attempts === 1 && alice?.correct === 1 && alice?.pct === 100, JSON.stringify(alice));
  const bob = review.players.find((p) => p.key === "bob");
  check("reviewer bob renamed + accuracy", bob?.name === "Bobby" && bob?.attempts === 1 && bob?.correct === 0 && bob?.pct === 0, JSON.stringify(bob));
  const ann = review.players.find((p) => p.key === "coop:dev1:0");
  check("reviewer coop slot named", ann?.name === "Ann" && ann?.attempts === 1 && ann?.correct === 1, JSON.stringify(ann));
  check("reviewer manual excluded from attempts", !review.players.some((p) => p.attempts > 1 && p.key === "bob"), JSON.stringify(review.players));
  const q1 = review.questions.find((q) => q.roundId === 1);
  check("reviewer q1 matched + 50%", q1?.matched === true && /2\+2/.test(q1?.prompt) && q1?.attempts === 2 && q1?.correct === 1 && q1?.pct === 50, JSON.stringify(q1));
  const q2 = review.questions.find((q) => q.roundId === 2);
  check("reviewer q2 positional match", q2?.matched === true && /Letters/.test(q2?.prompt || ""), JSON.stringify(q2));
  const noEp = T.computeResultsReview({ ...mkPayload(), episode: undefined });
  check("reviewer unmatched honest", noEp.questions.every((q) => q.matched === false && q.prompt === ""), JSON.stringify(noEp.questions));
  check("reviewer team named", T.resolveReviewerName("team:red", mkPayload()) === "Team Red", T.resolveReviewerName("team:red", mkPayload()));
  check("reviewer buzz rows complete", review.buzzRows.length === 5 && review.buzzRows.filter((r) => r.resultLabel === "pending").length === 1 && review.buzzRows.filter((r) => r.resultLabel === "manual").length === 1, JSON.stringify(review.buzzRows.map((r) => r.resultLabel)));
  // Reviewer screen renders pre-launch from landing (file path via the seam).
  // parse schedules an async game-view render, so let it flush before
  // opening the reviewer screen or it repaints over it.
  T.parseReviewerText(JSON.stringify(mkPayload()), "night.results.json");
  await sleep(600);
  const opener = { dataset: { prejoinOpen: "reviewer" }, closest: (s) => (s === "[data-prejoin-open]" ? opener : null) };
  for (const fn of _mount._listeners.click || []) await fn({ target: opener, preventDefault() {} });
  await sleep(600);
  check("reviewer screen shows standings", _mount.innerHTML.includes("Final scores") && _mount.innerHTML.includes("Alice"), "standings missing");
  check("reviewer screen shows accuracy", _mount.innerHTML.includes("Accuracy per player") && _mount.innerHTML.includes("50%"), "accuracy missing");
  check("reviewer screen shows questions", _mount.innerHTML.includes("Accuracy per question") && _mount.innerHTML.includes("Round 1"), "questions missing");
  check("reviewer screen shows buzzes", _mount.innerHTML.includes("Per-player buzzes") && _mount.innerHTML.includes("Bobby"), "buzzes missing");
  check("reviewer screen offers download", _mount.innerHTML.includes("data-reviewer-download"), "download button missing");
  check("reviewer cloud filename", T.reviewerDownloadFileName() === "night.results.json", T.reviewerDownloadFileName());
  T.parseReviewerText("{not json", "bad.json");
  await sleep(600);
  for (const fn of _mount._listeners.click || []) await fn({ target: opener, preventDefault() {} });
  await sleep(600);
  check("reviewer screen shows import error", _mount.innerHTML.includes("not valid JSON"), "error missing");
  // Reviewer cloud load end-to-end (isolated server) + cloud download name.
  {
    const resCore2 = await import("../server/core.js");
    const epServer2 = await import("../server/index.js");
    const resApi2 = await import("../src/results/api.js");
    const cmem = new Map();
    const cstore = {
      async findOne({ code }) { return cmem.get(code) || null; },
      async insertOne(doc) {
        if (cmem.has(doc.code)) { const e = new Error("duplicate"); e.code = 11000; throw e; }
        cmem.set(doc.code, { ...doc });
        return { insertedId: doc.code };
      },
      async updateOne({ code }, { $set }) { const cur = cmem.get(code); if (cur) cmem.set(code, { ...cur, ...$set }); return { modifiedCount: cur ? 1 : 0 }; },
      async deleteOne({ code }) { const had = cmem.has(code); cmem.delete(code); return { deletedCount: had ? 1 : 0 }; },
    };
    const epEmpty = {
      async findOne() { return null; },
      async insertOne(doc) { return { insertedId: doc.code }; },
      async updateOne() { return { modifiedCount: 0 }; },
      async deleteOne() { return { deletedCount: 0 }; },
    };
    const csrv = await new Promise((resolve) => {
      const s = epServer2.createApp(epEmpty, { resultsStore: cstore }).listen(0, "127.0.0.1", () => resolve(s));
    });
    try {
      const seeded = await resCore2.saveResultOp(cstore, { result: mkPayload() });
      resApi2.configureEpisodeApiUrl(`http://127.0.0.1:${csrv.address().port}`);
      queryMap["#reviewer-code"] = { value: seeded.body.code };
      const loadBtn = { dataset: {}, closest: (s) => (s === "[data-reviewer-code-load]" ? loadBtn : null) };
      for (const fn of _mount._listeners.click || []) await fn({ target: loadBtn, preventDefault() {} });
      await sleep(600);
      for (const fn of _mount._listeners.click || []) await fn({ target: opener, preventDefault() {} });
      await sleep(600);
      check("reviewer cloud load shows data", _mount.innerHTML.includes("Final scores") && _mount.innerHTML.includes("Alice"), "cloud data missing");
      check("reviewer cloud download name", T.reviewerDownloadFileName() === `results-${seeded.body.code}.results.json`, T.reviewerDownloadFileName());
      check("reviewer cloud offers download", _mount.innerHTML.includes("data-reviewer-download"), "cloud download button missing");
    } finally {
      resApi2.configureEpisodeApiUrl("");
      delete queryMap["#reviewer-code"];
      await new Promise((resolve) => csrv.close(resolve));
    }
  }
  check("no render warnings from reviewer", warnings.filter((w) => /reviewer|results/i.test(w)).length === 0, warnings.filter((w) => /reviewer|results/i.test(w)).join(" || ").slice(0, 200));
}
{
  const firePrejoin = async (selector, dataset = {}) => {
    const t = { dataset, closest: (s) => (s === selector ? t : null) };
    for (const fn of mount._listeners.click || []) await fn({ target: t, preventDefault() {} });
    await sleep(600);
  };
  const handlerErrors = [];
  const origWarn2 = console.warn;
  console.warn = (...a) => {
    const s = a.map(String).join(" ");
    if (s.includes("delegated handler failed")) handlerErrors.push(s);
    origWarn2(...a);
  };
  try {
    await firePrejoin("[data-prejoin-open]", { prejoinOpen: "creator" });
    check("creator opens from landing", _mount.innerHTML.includes("ep-panel") && _mount.innerHTML.includes("data-ep-add"), "creator panel missing");
    await firePrejoin("[data-ep-add]");
    check("creator add works headless", _mount.innerHTML.includes('id="ep-prompt"'), "edit form missing after add");
    queryMap["#ep-add-kind"] = { value: "fourway" };
    await firePrejoin("[data-ep-add]");
    check("creator adds 4-Way headless", _mount.innerHTML.includes("ep-fw-fixed-grid") && _mount.innerHTML.includes("(7/12)"), "4-Way edit form missing");
    await firePrejoin("[data-ep-round-add]");
    check("4-Way add round works", _mount.innerHTML.includes("(8/12)"), "round not added");
    await firePrejoin("[data-ep-round-del]", { epRoundDel: "7" });
    check("4-Way remove round works", _mount.innerHTML.includes("(7/12)"), "round not removed");
    // Plain text fields persist on click-out, before any structural action.
    queryMap["#ep-title"] = { value: "Blur Title" };
    const titleInput = { value: "Blur Title", tagName: "INPUT", closest: (s) => (String(s).startsWith(".ep-layout input") ? titleInput : null) };
    for (const fn of mount._listeners.focusout || []) await fn({ target: titleInput, relatedTarget: null });
    await sleep(600);
    check("creator persists text on blur", _mount.innerHTML.includes('value="Blur Title"'), "typed title not saved on click-out");
    delete queryMap["#ep-title"];
    await firePrejoin("[data-ep-close-edit]");
    check("creator close works headless", !_mount.innerHTML.includes('id="ep-prompt"'), "edit form stuck open");
    delete queryMap["#ep-add-kind"];
    check("no creator handler errors", handlerErrors.length === 0, handlerErrors.join(" || ").slice(0, 300));
  } finally {
    console.warn = origWarn2;
  }
}
// --- episode checkbox gate on the host prejoin form ---
{
  const fireClick = async (selector, dataset = {}) => {
    const t = { dataset, closest: (s) => (s === selector ? t : null) };
    for (const fn of mount._listeners.click || []) await fn({ target: t, preventDefault() {} });
    await sleep(200);
  };
  const fireSubmitHost = async () => {
    const fakeHost = {
      dataset: { prejoinForm: "host" },
      closest: (s) => (s === "[data-prejoin-form]" ? fakeHost : null),
      querySelector: () => ({ disabled: false }),
    };
    for (const fn of mount._listeners.submit || []) await fn({ preventDefault() {}, target: fakeHost });
    await sleep(700);
  };
  queryMap["#prejoin-name"] = { value: "Host" };
  queryMap["#prejoin-team-mode"] = { value: "off" };
  queryMap["#prejoin-coop"] = { checked: false };
  // Checked with nothing attached (pendingEpisode starts null) → error, no attach.
  queryMap["#prejoin-episode"] = { checked: true };
  await fireSubmitHost();
  check("episode box without attach errors", _mount.innerHTML.includes("Attach an episode"), "gate missing");
  check("failed gate attaches nothing", S().episodePrompt === null, JSON.stringify(S().episodePrompt));
  // Unchecked → success path, still nothing attached.
  queryMap["#prejoin-episode"] = { checked: false };
  await fireSubmitHost();
  check("unchecked box attaches nothing", S().episodePrompt === null, JSON.stringify(S().episodePrompt));
  // Full path: save to cloud → load by code on the host form → submit →
  // hostTick consumes the attach and seeds lobby defaults.
  const epApi2 = await import("../src/episodes/api.js");
  const epServer2 = await import("../server/index.js");
  const lobbyMem = new Map();
  const lobbyStore = {
    async findOne({ code }) { return lobbyMem.get(code) || null; },
    async insertOne(doc) {
      if (lobbyMem.has(doc.code)) { const e = new Error("duplicate key"); e.code = 11000; throw e; }
      lobbyMem.set(doc.code, { ...doc });
      return { insertedId: doc.code };
    },
    async updateOne({ code }, { $set }) {
      const cur = lobbyMem.get(code);
      if (cur) lobbyMem.set(code, { ...cur, ...$set });
      return { modifiedCount: cur ? 1 : 0 };
    },
  };
  const lobbySrv = await new Promise((resolve) => {
    const s = epServer2.createApp(lobbyStore).listen(0, "127.0.0.1", () => resolve(s));
  });
  epApi2.configureEpisodeApiUrl(`http://127.0.0.1:${lobbySrv.address().port}`);
  try {
    const lobbyEp = {
      schemaVersion: 1,
      meta: { title: "Lobby Path Ep" },
      defaults: { scoringMode: "uniform", uniformPoints: 1750 },
      items: [{ id: "l1", kind: "text", prompt: "Q?", correctAnswer: "A" }],
    };
    const savedLobby = await epApi2.saveEpisode(lobbyEp, "lobby-pw");
    // Entering creator runs the probe, which enables the cloud row.
    const opener = { dataset: { prejoinOpen: "creator" }, closest: (s) => (s === "[data-prejoin-open]" ? opener : null) };
    for (const fn of mount._listeners.click || []) await fn({ target: opener, preventDefault() {} });
    await sleep(700);
    queryMap["#ep-attach-code"] = { value: savedLobby.code };
    await fireClick("[data-ep-attach-cloud]");
    queryMap["#prejoin-episode"] = { checked: true };
    await fireSubmitHost();
    check("cloud-attached episode passes gate", !_mount.innerHTML.includes("Attach an episode"), "gate blocked a valid attach");
    await sleep(1600);
    check("lobby seeded cloud defaults", S().settings?.uniformPoints === 1750, String(S().settings?.uniformPoints));
  } finally {
    epApi2.configureEpisodeApiUrl("");
    queryMap["#prejoin-episode"] = { checked: false };
    delete queryMap["#ep-attach-code"];
    await new Promise((resolve) => lobbySrv.close(resolve));
  }
}
// --- host form renders the episode checkbox + cloud retry ---
{
  // Empty name forces the validation-error render of the host form.
  queryMap["#prejoin-name"] = { value: "" };
  const badName = {
    dataset: { prejoinForm: "host" },
    closest: (s) => (s === "[data-prejoin-form]" ? badName : null),
    querySelector: () => ({ disabled: false }),
  };
  for (const fn of mount._listeners.submit || []) await fn({ preventDefault() {}, target: badName });
  await sleep(700);
  check("host form has episode checkbox", _mount.innerHTML.includes('id="prejoin-episode"'), "checkbox missing");
  check("host form hides picker hook", _mount.innerHTML.includes("ep-attach-options"), "options block missing");
  queryMap["#prejoin-name"] = { value: "Host" };
  // Force the cloud state back to disabled (a prior test's probe enabled it),
  // then re-render the form: the retry affordance must appear.
  const retry = { dataset: {}, closest: (s) => (s === "[data-ep-attach-cloud-retry]" ? retry : null) };
  for (const fn of mount._listeners.click || []) await fn({ target: retry, preventDefault() {} });
  await sleep(300);
  queryMap["#prejoin-name"] = { value: "" };
  for (const fn of mount._listeners.submit || []) await fn({ preventDefault() {}, target: badName });
  await sleep(700);
  check("host form has cloud retry", _mount.innerHTML.includes("data-ep-attach-cloud-retry"), "retry missing");
  check("cloud retry re-renders hint", _mount.innerHTML.includes("Cloud codes need the episode server"), "hint text missing");
  queryMap["#prejoin-name"] = { value: "Host" };
}
// --- prune grace: transient flicker must not wipe scores/names, sustained
// leave still prunes, empty snapshots never wipe (regression: "scores and
// player names sometimes randomly reset") ---
{
  const T = globalThis.__BUZZER_TEST__;
  check("prune test seam exposed", typeof T?.ensureHostInit === "function", String(typeof T?.ensureHostInit));
  if (T?.ensureHostInit) {
    const grace = T.pruneGraceTicks || 5;
    const victim = pk.makePlayer("flick1", "Flick");
    pk._store.participants.flick1 = victim;
    S().scores = { ...(S().scores || {}), flick1: 1500 };
    S().customNames = { ...(S().customNames || {}), flick1: "FlickName" };
    T.resetPruneTracking();
    T.ensureHostInit(); // present tick establishes the roster baseline
    // 1-tick flicker: absent once, then back before grace elapses
    delete pk._store.participants.flick1;
    T.ensureHostInit();
    check("flicker keeps score", S().scores?.flick1 === 1500, JSON.stringify(S().scores?.flick1));
    check("flicker keeps name", S().customNames?.flick1 === "FlickName", JSON.stringify(S().customNames?.flick1));
    pk._store.participants.flick1 = victim;
    T.ensureHostInit();
    check("returnee intact", S().scores?.flick1 === 1500 && S().customNames?.flick1 === "FlickName", `${JSON.stringify(S().scores?.flick1)} ${JSON.stringify(S().customNames?.flick1)}`);
    // sustained leave past the fast grace still retains identity state
    delete pk._store.participants.flick1;
    for (let i = 0; i < grace + 3; i++) T.ensureHostInit();
    check("sustained leave retains score", S().scores?.flick1 === 1500, JSON.stringify(S().scores?.flick1));
    check("sustained leave retains name", S().customNames?.flick1 === "FlickName", JSON.stringify(S().customNames?.flick1));
    // ... past the slow-rejoin window it finally expires
    for (let i = 0; i < (T.retainTicks || 300); i++) T.ensureHostInit();
    check("expired leave prunes score", S().scores?.flick1 === undefined, JSON.stringify(S().scores?.flick1));
    check("expired leave prunes name", S().customNames?.flick1 === undefined, JSON.stringify(S().customNames?.flick1));
    // empty snapshot (total participant gap) never wipes live state
    S().scores = { ...(S().scores || {}), dev1: 777 };
    const keepScores = JSON.stringify(S().scores);
    const keepNames = JSON.stringify(S().customNames);
    const savedParts = { ...pk._store.participants };
    pk._store.participants = {};
    T.resetPruneTracking();
    T.ensureHostInit();
    check("empty snapshot keeps scores", JSON.stringify(S().scores) === keepScores, `${keepScores} -> ${JSON.stringify(S().scores)}`);
    check("empty snapshot keeps names", JSON.stringify(S().customNames) === keepNames, `${keepNames} -> ${JSON.stringify(S().customNames)}`);
    pk._store.participants = savedParts;
    // halved roster in one tick (partial list) prunes nothing
    T.resetPruneTracking();
    T.ensureHostInit();
    const ids = Object.keys(pk._store.participants);
    const dropped = {};
    ids.slice(Math.ceil(ids.length / 2)).forEach((id) => {
      dropped[id] = pk._store.participants[id];
      delete pk._store.participants[id];
    });
    const preHalfScores = JSON.stringify(S().scores);
    T.ensureHostInit();
    check("halved snapshot keeps scores", JSON.stringify(S().scores) === preHalfScores, `${preHalfScores} -> ${JSON.stringify(S().scores)}`);
    Object.assign(pk._store.participants, dropped);
    T.resetPruneTracking();
    T.ensureHostInit();
    // victim cleanup so downstream counts stay stable (identity keys are
    // long-retained now, so clear them explicitly)
    delete pk._store.participants.flick1;
    try {
      delete S().scores.flick1;
      delete S().customNames.flick1;
    } catch {}
    T.resetPruneTracking();
  }
}
// --- rejoin continuity: same device key under a rotated pid migrates home ---
{
  const T = globalThis.__BUZZER_TEST__;
  S().deviceLinks = {};
  T.resetPruneTracking();
  const oldP = pk.makePlayer("rejoin1", "Rejoiner");
  pk._store.participants.rejoin1 = oldP;
  S().scores = { ...(S().scores || {}), rejoin1: 2000, "coop:rejoin1:1": 500 };
  S().customNames = { ...(S().customNames || {}), rejoin1: "Renamed" };
  S().teamAssignments = { ...(S().teamAssignments || {}), rejoin1: "red" };
  const roundBefore = S().round || {};
  S().round = { ...roundBefore, buzzedPlayerIds: [...(roundBefore.buzzedPlayerIds || []), "rejoin1"] };
  S().gameLog = [
    ...(S().gameLog || []),
    { id: "rejoin-log", type: "buzz", playerId: "rejoin1", scoreKey: "rejoin1", awardedDelta: 2000, resolved: true },
  ];
  const linkRes = await pk._store.rpc["link-device"]({ key: "raw-key-aaa" }, oldP);
  check("link-device ok", linkRes?.ok === true, JSON.stringify(linkRes));
  check("link stores hash not raw", S().deviceLinks?.rejoin1 === T.hashDeviceKey("raw-key-aaa") && S().deviceLinks?.rejoin1 !== "raw-key-aaa", JSON.stringify(S().deviceLinks?.rejoin1));
  const badLink = await pk._store.rpc["link-device"]({ key: "" }, oldP);
  check("link rejects bad key", badLink?.ok === false, JSON.stringify(badLink));
  const spoof = await pk._store.rpc["link-device"]({ key: "raw-key-aaa" }, impostor);
  check("link binds sender not payload", spoof?.ok === true && S().deviceLinks?.rejoin1 === T.hashDeviceKey("raw-key-aaa"), JSON.stringify(S().deviceLinks));
  // rotate pid (rejoin): same device, new Playroom id, pre-existing balance
  delete pk._store.participants.rejoin1;
  const newP = pk.makePlayer("rejoin2", "Rejoiner");
  pk._store.participants.rejoin2 = newP;
  S().scores = { ...(S().scores || {}), rejoin2: 300 };
  await pk._store.rpc["link-device"]({ key: "raw-key-aaa" }, newP);
  T.ensureHostInit();
  check("rejoin migrates score (summed)", S().scores?.rejoin2 === 2300, JSON.stringify(S().scores?.rejoin2));
  check("rejoin migrates coop slot", S().scores?.["coop:rejoin2:1"] === 500, JSON.stringify(S().scores?.["coop:rejoin2:1"]));
  check("rejoin clears old keys", S().scores?.rejoin1 === undefined && S().scores?.["coop:rejoin1:1"] === undefined, JSON.stringify([S().scores?.rejoin1, S().scores?.["coop:rejoin1:1"]]));
  check("rejoin migrates name", S().customNames?.rejoin2 === "Renamed" && S().customNames?.rejoin1 === undefined, JSON.stringify(S().customNames?.rejoin2));
  check("rejoin migrates team", S().teamAssignments?.rejoin2 === "red" && S().teamAssignments?.rejoin1 === undefined, JSON.stringify(S().teamAssignments?.rejoin2));
  check("rejoin remaps buzzed ids", (S().round?.buzzedPlayerIds || []).includes("rejoin2") && !(S().round?.buzzedPlayerIds || []).includes("rejoin1"), JSON.stringify(S().round?.buzzedPlayerIds));
  const movedEntry = (S().gameLog || []).find((e) => e.id === "rejoin-log");
  check("rejoin remaps log attribution", movedEntry?.playerId === "rejoin2" && movedEntry?.scoreKey === "rejoin2", JSON.stringify(movedEntry));
  check("rejoin repoints links", S().deviceLinks?.rejoin1 === undefined, JSON.stringify(S().deviceLinks?.rejoin1));
  // different device key -> no migration
  const oldQ = pk.makePlayer("rejoinQ1", "Q");
  pk._store.participants.rejoinQ1 = oldQ;
  S().scores = { ...(S().scores || {}), rejoinQ1: 900 };
  await pk._store.rpc["link-device"]({ key: "raw-key-Q" }, oldQ);
  delete pk._store.participants.rejoinQ1;
  const newR = pk.makePlayer("rejoinR1", "R");
  pk._store.participants.rejoinR1 = newR;
  await pk._store.rpc["link-device"]({ key: "raw-key-R" }, newR);
  T.ensureHostInit();
  check("different key migrates nothing", S().scores?.rejoinR1 === undefined && S().scores?.rejoinQ1 === 900, `${JSON.stringify(S().scores?.rejoinR1)} ${JSON.stringify(S().scores?.rejoinQ1)}`);
  // two live tabs sharing a key -> freeze, no steal; loser leaves -> migrate
  const oldC = pk.makePlayer("rejoinC1", "C");
  pk._store.participants.rejoinC1 = oldC;
  S().scores = { ...(S().scores || {}), rejoinC1: 700 };
  await pk._store.rpc["link-device"]({ key: "raw-key-C" }, oldC);
  delete pk._store.participants.rejoinC1;
  const newD = pk.makePlayer("rejoinD1", "D");
  pk._store.participants.rejoinD1 = newD;
  await pk._store.rpc["link-device"]({ key: "raw-key-C" }, newD);
  pk._store.participants.rejoinC1 = oldC; // old tab wakes before the tick
  T.ensureHostInit();
  check("live conflict freezes", S().scores?.rejoinC1 === 700 && S().scores?.rejoinD1 === undefined, `${JSON.stringify(S().scores?.rejoinC1)} ${JSON.stringify(S().scores?.rejoinD1)}`);
  delete pk._store.participants.rejoinC1; // loser leaves -> survivor inherits
  T.ensureHostInit();
  check("survivor inherits", S().scores?.rejoinD1 === 700 && S().scores?.rejoinC1 === undefined, `${JSON.stringify(S().scores?.rejoinD1)} ${JSON.stringify(S().scores?.rejoinC1)}`);
  // producer id follows a rejoining producer device
  const oldProdP = pk.makePlayer("rejoinP1", "P");
  pk._store.participants.rejoinP1 = oldProdP;
  S().scores = { ...(S().scores || {}), rejoinP1: 100 };
  S().producerIds = [...(S().producerIds || []), "rejoinP1"];
  await pk._store.rpc["link-device"]({ key: "raw-key-P" }, oldProdP);
  delete pk._store.participants.rejoinP1;
  const newProdP = pk.makePlayer("rejoinP2", "P");
  pk._store.participants.rejoinP2 = newProdP;
  await pk._store.rpc["link-device"]({ key: "raw-key-P" }, newProdP);
  T.ensureHostInit();
  check("producer follows rejoin", (S().producerIds || []).includes("rejoinP2") && !(S().producerIds || []).includes("rejoinP1"), JSON.stringify(S().producerIds));
  check("producer score follows", S().scores?.rejoinP2 === 100, JSON.stringify(S().scores?.rejoinP2));
  // cleanup: drop fixtures and their identity keys
  for (const id of ["rejoin2", "rejoinQ1", "rejoinR1", "rejoinC1", "rejoinD1", "rejoinP2", "impostor"]) {
    delete pk._store.participants[id];
    try {
      for (const k of Object.keys(S().scores || {})) {
        if (k === id || String(k).startsWith(`coop:${id}:`)) delete S().scores[k];
      }
      delete S().customNames[id];
      delete S().teamAssignments[id];
      delete S().deviceLinks[id];
      S().producerIds = (S().producerIds || []).filter((x) => x !== id);
    } catch {}
  }
  try {
    S().gameLog = (S().gameLog || []).filter((e) => e.id !== "rejoin-log");
    S().round = { ...(S().round || {}), buzzedPlayerIds: (S().round?.buzzedPlayerIds || []).filter((x) => !String(x).startsWith("rejoin")) };
  } catch {}
  S().deviceLinks = {};
  T.resetPruneTracking();
  T.ensureHostInit();
}
// --- deviceLinks cap: churned departed entries stay bounded ---
{
  S().deviceLinks = {};
  for (let i = 0; i < 505; i++) {
    const ghost = pk.makePlayer(`ghost${i}`, `Ghost${i}`);
    await pk._store.rpc["link-device"]({ key: `raw-ghost-key-${i}` }, ghost);
  }
  check("deviceLinks capped", Object.keys(S().deviceLinks || {}).length <= 500, String(Object.keys(S().deviceLinks || {}).length));
  S().deviceLinks = {};
}
// --- no-timer mode: timeOpen 0 + untimed minigames (screw stays timed) ---
{
  const T = globalThis.__BUZZER_TEST__;
  const prevTimeOpen = S().settings?.timeOpen;
  const prevScoring = S().settings?.scoringMode;
  const prevLock = S().settings?.lockAfterBuzz;
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["lockAfterBuzz", false] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["scoringMode", "uniform"] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["timeOpen", 0] }, prod);
  check("no-timer timeOpen stored", S().settings?.timeOpen === 0, JSON.stringify(S().settings?.timeOpen));
  check("normalizeTimeOpen keeps 0", T.normalizeTimeOpen(0) === 0, String(T.normalizeTimeOpen(0)));
  check("normalizeTimeOpen blanks fall back", T.normalizeTimeOpen("") === 20 && T.normalizeTimeOpen(999) === 120, `${T.normalizeTimeOpen("")}/${T.normalizeTimeOpen(999)}`);
  // JACK needs a timer: refused while untimed (coop refuses it regardless).
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["scoringMode", "jack"] }, prod);
  check("JACK refused with no timer", S().settings?.scoringMode !== "jack", S().settings?.scoringMode);
  if (!COOP) {
    // Timed JACK works, then killing the timer flips back to uniform.
    await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["timeOpen", 20] }, prod);
    await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["scoringMode", "jack"] }, prod);
    check("JACK allowed when timed", S().settings?.scoringMode === "jack", S().settings?.scoringMode);
    await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["timeOpen", 0] }, prod);
    check("disabling timer flips JACK to uniform", S().settings?.scoringMode === "uniform", S().settings?.scoringMode);
  }
  // Open round carries nulls; the host tick never auto-closes it.
  await pk._store.rpc["producer-action"]({ fn: "resetRound", args: [] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
  check("untimed round open", S().round?.status === "open", S().round?.status);
  check("untimed closesAt null", S().round?.closesAt === null, JSON.stringify(S().round?.closesAt));
  check("untimed remainingCs null", S().round?.remainingCs === null, JSON.stringify(S().round?.remainingCs));
  check("untimed timeLeft null", T.getTimeLeftCs(S().round, S().settings) === null, String(T.getTimeLeftCs(S().round, S().settings)));
  T.hostTick();
  check("untimed survives hostTick", S().round?.status === "open", S().round?.status);
  // Manual pause/resume round-trips an untimed round.
  await pk._store.rpc["producer-action"]({ fn: "pauseBuzzers", args: [] }, prod);
  check("untimed pause closes", S().round?.status === "closed", S().round?.status);
  await pk._store.rpc["producer-action"]({ fn: "resumeBuzzers", args: [] }, prod);
  check("untimed resume reopens", S().round?.status === "open" && S().round?.closesAt === null, `${S().round?.status} ${S().round?.closesAt}`);
  // Host UI offers No timer and the status strip shows it.
  pk._store.self = pk._store.participants.host1;
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
  await sleep(100);
  check("time open select offers No timer", _mount.innerHTML.includes('value="0"') && _mount.innerHTML.includes("No timer"), `len=${_mount.innerHTML.length}`);
  check("host status shows No timer", _mount.innerHTML.includes(">No timer<"), "status strip still counting");
  check("JACK hidden while untimed", !_mount.innerHTML.includes("JACK (time-based)"), "JACK option leaked");
  if (!COOP) {
    // --- fibbage untimed: lying never auto-reviews ---
    T.setFibbageLieTime(0);
    T.setFibbageVoteTime(0);
    check("fibbage untimed stored", S().fibbage?.lieTimeSec === 0 && S().fibbage?.voteTimeSec === 0, JSON.stringify({ l: S().fibbage?.lieTimeSec, v: S().fibbage?.voteTimeSec }));
    check("fibbage lie timeLeft null", T.getFibbageLieTimeLeftCs(S().fibbage) === null, String(T.getFibbageLieTimeLeftCs(S().fibbage)));
    check("fibbage vote timeLeft null", T.getFibbageVoteTimeLeftCs(S().fibbage) === null, String(T.getFibbageVoteTimeLeftCs(S().fibbage)));
    await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "fibbage"] }, prod);
    S().fibbage = { ...S().fibbage, active: true, phase: "lying", truth: "T", timeEndsAt: null, voteEndsAt: null, lies: {}, blocked: {}, seed: 1 };
    T.hostTick();
    check("untimed lying never auto-reviews", S().fibbage?.phase === "lying", S().fibbage?.phase);
    await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
    // --- disordat untimed: timed mode runs with no deadline, no time bonus ---
    await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "disordat"] }, prod);
    for (let q = 0; q < 7; q++) {
      clickBtn({ q: String(q), answer: "dat" }, "[data-disordat-answer-chip]");
    }
    S().disordat = { ...S().disordat, timedSeconds: 0 };
    clickBtn({ disordatStart: "allPlayTimed" }, "[data-disordat-start]");
    check("untimed disordat starts without deadline", S().disordat?.active === true && S().disordat?.timeEndsAt === null, JSON.stringify({ a: S().disordat?.active, t: S().disordat?.timeEndsAt }));
    check("untimed disordat timeLeft null", T.getDisOrDatTimeLeftCs(S().disordat) === null, String(T.getDisOrDatTimeLeftCs(S().disordat)));
    check("untimed disordat earns no time bonus", T.isDisOrDatBonusEligible(S().disordat) === false, String(T.getDisOrDatTimedSeconds(S().disordat)));
    T.hostTick();
    check("untimed disordat never auto-finalizes", S().disordat?.phase === "playing", S().disordat?.phase);
    clickBtn({}, "[data-disordat-reset]");
    check("untimed disordat resets", S().disordat?.active !== true, JSON.stringify(S().disordat?.active));
    await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
    // --- quixort untimed: blocks never void on expiry ---
    await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "quixort"] }, prod);
    for (const [i, v] of ["Alpha", "Bravo", "Charlie", "Delta"].entries()) {
      await pk._store.rpc["producer-action"]({ fn: "setQuixortItem", args: [i, v] }, prod);
    }
    await pk._store.rpc["producer-action"]({ fn: "setQuixortBlockSec", args: [0] }, prod);
    check("quixort untimed stored", S().quixort?.blockSec === 0, JSON.stringify(S().quixort?.blockSec));
    check("quixort run timeLeft null", T.getQuixortRunTimeLeftCs({ finished: false, blockEndsAt: null, deckPos: 0 }, S().quixort) === null, "not null");
    check("quixort setup offers No timer", /id="quixort-block-sec"[\s\S]*?value="0" selected/.test(_mount.innerHTML), "no-timer option missing");
    await pk._store.rpc["producer-action"]({ fn: "startQuixort", args: [] }, prod);
    if (S().quixort?.active === true) {
      const firstTrack = (S().quixort?.expectedTracks || [])[0];
      check("untimed quixort has no deadline", S().quixort?.runs?.[firstTrack]?.blockEndsAt === null, JSON.stringify(S().quixort?.runs?.[firstTrack]?.blockEndsAt));
      T.hostTick();
      check("untimed quixort never voids", ((S().quixort?.runs?.[firstTrack]?.voided) || []).length === 0 && S().quixort?.phase === "playing", S().quixort?.phase);
      await pk._store.rpc["producer-action"]({ fn: "resetQuixort", args: [] }, prod);
    } else {
      check("untimed quixort skipped (no eligible tracks)", true, "no tracks to start");
    }
    await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
  }
  // --- restore timed defaults for the tail of the suite ---
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["timeOpen", prevTimeOpen] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["scoringMode", prevScoring] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["lockAfterBuzz", prevLock] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "resetRound", args: [] }, prod);
  check("timed defaults restored", S().settings?.timeOpen === prevTimeOpen && S().round?.status === "idle", `${S().settings?.timeOpen}/${S().round?.status}`);
  pk._store.self = pk._store.participants.host1;
}
// --- audience display rethink: pill/stage/screw-collapse/last-result/analytics/bars ---
{
  pk._store.self = pk._store.participants.host1;
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["allowScrewing", true] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["showScoresToAudience", true] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "resetRound", args: [] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "openBuzzers", args: [] }, prod);
  pk._store.self = pk._store.participants.disp1;
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
  await sleep(50);
  check("audience hero has status pill", _mount.innerHTML.includes("audience-pill"), "pill missing");
  check("audience uses stage layout", _mount.innerHTML.includes("audience-stage"), "stage missing");
  check("audience layout carries round status", _mount.innerHTML.includes('data-round-status="open"'), "status attr missing");
  check("idle screw collapses to pill", !_mount.innerHTML.includes("audience-screw-card") && _mount.innerHTML.includes("audience-pill"), "screw card should collapse when idle");
  // last-result strip appears after a resolved ruling
  pk._store.self = pk._store.participants.host1;
  const lrDev = pk._store.participants.dev1;
  await pk._store.rpc.buzz({ option: 1, coopSlot: 0 }, lrDev);
  const lrEntry = S().gameLog.filter((e) => e.type === "buzz").pop();
  await pk._store.rpc["producer-action"]({ fn: "updateScoresForLogEntry", args: [lrEntry.id, 1000] }, prod);
  pk._store.self = pk._store.participants.disp1;
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
  await sleep(50);
  check("audience shows last result", _mount.innerHTML.includes("audience-last-result"), "last-result strip missing");
  // analytics auto-shows on CLOSED without a spotlight
  pk._store.self = pk._store.participants.host1;
  await pk._store.rpc["producer-action"]({ fn: "pauseBuzzers", args: [] }, prod);
  pk._store.self = pk._store.participants.disp1;
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
  await sleep(50);
  check("audience analytics on close", _mount.innerHTML.includes("analytics-card"), "analytics missing on closed round");
  check("closed audience swaps timer for analytics", !_mount.innerHTML.includes("audience-count"), "timer card still primary on closed round");
  check("closed audience is side-by-side", _mount.innerHTML.includes('class="audience-grid"'), "scores not beside analytics on close");
  // bingo standings carry progress bars
  pk._store.self = pk._store.participants.host1;
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "bingo"] }, prod);
  queryMap["#bingo-word"] = { value: "GAMES" };
  await pk._store.rpc["producer-action"]({ fn: "startBingo", args: [] }, prod);
  pk._store.self = pk._store.participants.disp1;
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
  await sleep(600);
  check("bingo audience has progress", _mount.innerHTML.includes("audience-progress") && _mount.innerHTML.includes("audience-standings-big"), "bingo bars missing");
  // disdat timed mode shows the question on the display while playing
  pk._store.self = pk._store.participants.host1;
  await pk._store.rpc["producer-action"]({ fn: "endBingo", args: [] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "disordat"] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
  clickBtn({ disordatStart: "allPlayTimed" }, "[data-disordat-start]");
  pk._store.self = pk._store.participants.disp1;
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
  await sleep(600);
  check("disdat timed shows question", _mount.innerHTML.includes("disordat-audience-question"), "timed question missing on display");
  // restore buzzer mode for the tail of the suite
  pk._store.self = pk._store.participants.host1;
  clickBtn({}, "[data-disordat-reset]");
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
  await pk._store.rpc["producer-action"]({ fn: "resetRound", args: [] }, prod);
  // pre-game display lists players instead of a static timer card
  pk._store.self = pk._store.participants.disp1;
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
  await sleep(50);
  check("pre-game audience lists players", _mount.innerHTML.includes("audience-roster"), "roster missing on idle display");
  check("pre-game hides timer card", !_mount.innerHTML.includes("audience-count"), "timer card shown pre-game");
  pk._store.self = pk._store.participants.host1;
}
pk._store.self = pk._store.participants.host1;
pk._store.self = pk._store.participants.host1;

// --- Roadkill: schema merge + host/stream/rpc/scoring/finale (both modes) ---
{
  const T = globalThis.__BUZZER_TEST__;
  const setup = T.buildRoadkillSetup({
    rounds: [
      { clues: ["Milk", "Paint"], answer: "Chalk", decoys: ["Cheese", "Brush"] },
      { clues: ["Sky", "Ocean"], answer: "Blue", decoys: ["Green"] },
    ],
    decoys: ["Chalk", "Cheese", "Cloud"],
    finale: { answer: "White", decoys: ["Black"] },
    correctPoints: 250,
    penaltyPoints: 50,
  });
  check("roadkill setup builds pairs", setup.pairs?.length === 2 && setup.stageCount === 3, JSON.stringify(setup).slice(0, 200));
  check("roadkill merges/dedupes words", setup.pairs?.[0]?.words?.length === 4 && setup.pairs[0].words.filter((w) => w.toLowerCase() === "chalk").length === 1, JSON.stringify(setup.pairs?.[0]?.words));
  check("roadkill keeps authored points", setup.correctPoints === 250 && setup.penaltyPoints === 50, `${setup.correctPoints}/${setup.penaltyPoints}`);
  check("roadkill setup rejects empty pair", T.buildRoadkillSetup({ rounds: [{ clues: ["", "B"], answer: "C" }] }).error, "missing error");

  pk._store.self = pk._store.participants.host1;
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "roadkill"] }, prod);
  check("roadkill mode on", S().settings?.inputMode === "roadkill", S().settings?.inputMode);
  S().roadkill = {
    ...S().roadkill,
    ...setup,
    active: false,
    phase: "setup",
    pairIndex: 0,
    words: [],
    wordIndex: 0,
    wordSeq: 0,
    guessed: {},
    paused: true,
    nextWordAt: null,
    advanceAt: null,
    revealAnswer: null,
    correctKey: null,
    correctName: null,
    correctSlot: null,
    outcome: null,
    startedAt: null,
    finishedAt: null,
  };
  T.startRoadkill();
  check("roadkill starts streaming", S().roadkill?.active === true && S().roadkill?.phase === "playing" && S().roadkill?.paused === false, JSON.stringify(S().roadkill?.phase));
  check("roadkill first stage shuffled", S().roadkill?.pairIndex === 0 && S().roadkill?.words?.length === 4 && S().roadkill?.wordSeq === 1, JSON.stringify(S().roadkill?.words));
  const dev1Slots = Math.max(1, Number(S().coopRosters?.dev1?.slots?.length) || 1);
  const coopKeyFor = (slot) => (dev1Slots <= 1 ? "dev1" : `coop:dev1:${slot}`);
  const roadkillKey = COOP ? coopKeyFor(0) : "dev1";
  // Force a decoy onto the stream, then miss on purpose.
  const decoyIndex = S().roadkill.words.findIndex((w) => w.toLowerCase() !== "chalk");
  S().roadkill.wordIndex = decoyIndex;
  const scoreBefore = Number(S().scores?.[roadkillKey] || 0);
  const wrong = await pk._store.rpc["roadkill-buzz"]({ wordSeq: S().roadkill.wordSeq, ...(COOP ? { coopSlot: 0 } : {}) }, dev1);
  check("roadkill wrong accepted", wrong?.ok === true && wrong?.message, JSON.stringify(wrong));
  check("roadkill wrong penalty applied", Number(S().scores?.[roadkillKey] || 0) === scoreBefore - 50, `${scoreBefore}→${S().scores?.[roadkillKey]}`);
  check("roadkill stays playing after miss", S().roadkill?.phase === "playing", S().roadkill?.phase);
  const wrongEntry = S().gameLog.filter((e) => e.type === "roadkill").pop();
  check("roadkill wrong log resolved", wrongEntry?.result === "incorrect" && wrongEntry?.resolved === true && wrongEntry?.awardedDelta === -50, JSON.stringify(wrongEntry));
  const again = await pk._store.rpc["roadkill-buzz"]({ wordSeq: S().roadkill.wordSeq, ...(COOP ? { coopSlot: 0 } : {}) }, dev1);
  check("roadkill one guess per word", again?.ok === false, JSON.stringify(again));
  // Next word frees the guess; put the connector on-screen and hit it.
  T.advanceRoadkillWord();
  check("roadkill next word resets guesses", Number(S().roadkill?.wordSeq) === 2 && Object.keys(S().roadkill?.guessed || {}).length === 0, JSON.stringify(S().roadkill?.guessed));
  S().roadkill.wordIndex = S().roadkill.words.findIndex((w) => w.toLowerCase() === "chalk");
  const correctKey = COOP && dev1Slots > 1 ? coopKeyFor(1) : "dev2";
  const correctBefore = Number(S().scores?.[correctKey] || 0);
  const hitTarget = COOP && dev1Slots > 1 ? dev1 : dev2;
  const hit = await pk._store.rpc["roadkill-buzz"]({ wordSeq: S().roadkill.wordSeq, ...(COOP ? { coopSlot: dev1Slots > 1 ? 1 : 0 } : {}) }, hitTarget);
  check("roadkill correct accepted", hit?.ok === true && hit?.message, JSON.stringify(hit));
  check("roadkill correct points applied", Number(S().scores?.[correctKey] || 0) === correctBefore + 250, `${correctBefore}→${S().scores?.[correctKey]}`);
  check("roadkill reveal state", S().roadkill?.phase === "reveal" && S().roadkill?.revealAnswer === "Chalk" && S().roadkill?.correctName, JSON.stringify(S().roadkill?.revealAnswer));
  const correctEntry = S().gameLog.filter((e) => e.type === "roadkill").pop();
  check("roadkill correct log", correctEntry?.result === "correct" && correctEntry?.awardedDelta === 250 && correctEntry?.basePoints === 250, JSON.stringify(correctEntry));
  // Host pause cancels the auto-advance; resume re-arms it.
  T.pauseRoadkill();
  check("roadkill pause cancels advance", S().roadkill?.paused === true && S().roadkill?.advanceAt === null, JSON.stringify(S().roadkill?.advanceAt));
  T.resumeRoadkill();
  check("roadkill resume re-arms advance", S().roadkill?.paused === false && Number(S().roadkill?.advanceAt) > 0, JSON.stringify(S().roadkill?.advanceAt));
  // Jump the wall clock to advance into the finale (one pair + finale = 3 stages).
  S().roadkill.advanceAt = Date.now() - 1;
  T.roadkillHostTick();
  check("roadkill auto-advances stage", S().roadkill?.pairIndex === 1 && S().roadkill?.phase === "playing", `${S().roadkill?.pairIndex}/${S().roadkill?.phase}`);
  // Advance again to the finale via the host control.
  T.nextRoadkillStage();
  check("roadkill finale stage", S().roadkill?.pairIndex === 2 && S().roadkill?.phase === "playing", `${S().roadkill?.pairIndex}/${S().roadkill?.phase}`);
  S().roadkill.words = ["White", "Black"];
  S().roadkill.wordIndex = 0;
  const finKey = roadkillKey;
  const finBefore = Number(S().scores?.[finKey] || 0);
  const fin = await pk._store.rpc["roadkill-buzz"]({ wordSeq: S().roadkill.wordSeq, ...(COOP ? { coopSlot: 0 } : {}) }, dev1);
  check("roadkill finale correct", fin?.ok === true && Number(S().scores?.[finKey] || 0) === finBefore + 250, JSON.stringify(fin));
  check("roadkill finishes after finale", S().roadkill?.phase === "finished" && S().roadkill?.advanceAt === null, S().roadkill?.phase);
  // Rendered host panel and player panel carry the roadkill surfaces.
  pk._store.self = pk._store.participants.host1;
  S().roadkill.phase = "playing";
  S().roadkill.paused = false;
  T.renderNow();
  check("roadkill host panel renders", _mount.innerHTML.includes("roadkill-host-panel") && _mount.innerHTML.includes("data-roadkill-next-pair"), "host panel missing");
  pk._store.self = pk._store.participants.dev1;
  T.renderNow();
  const playerHtml = T.renderRoadkillPlayerPanel(S().settings, pk._store.participants.dev1);
  check("roadkill player panel renders", playerHtml.includes("roadkill-player-card") && playerHtml.includes("data-roadkill-buzz"), "player panel missing");
  pk._store.self = pk._store.participants.host1;
  T.endRoadkill(true);
  check("roadkill exits to buzzer mode", S().settings?.inputMode === "buttons" && S().roadkill?.active === false, `${S().settings?.inputMode}/${S().roadkill?.active}`);
}

// Four-Way tests
{
  const T = globalThis.__BUZZER_TEST__;
  pk._store.self = pk._store.participants.host1;
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "fourway"] }, prod);
  check("fourway mode on", S().settings?.inputMode === "fourway", S().settings?.inputMode);
  const fwSetup = {
    fixedOptions: ["Is a mammal", "Lives in water", "Has feathers"],
    rounds: [
      { category: "Things that are mammals", rotatingOption: "Lays eggs", correct: [0] },
      { category: "Things that live in water", rotatingOption: "Breathes air", correct: [1] },
      { category: "Things that have feathers", rotatingOption: "Can fly", correct: [2] },
    ],
    active: false,
    phase: "playing",
    currentRound: 0,
    responses: {},
    pointsEarned: {},
    timeEndsAt: null,
    timedSeconds: 30,
  };
  S().fourway = { ...S().fourway, ...fwSetup };
  T.startFourway("timed");
  check("fourway starts timed", S().fourway?.active === true && S().fourway?.mode === "timed" && S().fourway?.phase === "playing", JSON.stringify(S().fourway?.mode));
  check("fourway timer set", S().fourway?.timeEndsAt !== null && S().fourway?.timeEndsAt > Date.now(), S().fourway?.timeEndsAt);

  // Timed mode is self-paced: each track answers rounds in order.
  const dev1p = pk._store.participants.dev1;
  const dev1Key = dev1p.id;
  S().fourway = {
    ...S().fourway,
    responses: { ...S().fourway.responses, [dev1Key]: {} },
    pointsEarned: { ...S().fourway.pointsEarned, [dev1Key]: 0 },
  };
  const orderMiss = await pk._store.rpc["fourway-answer"]({ round: 1, selected: [1] }, dev1p);
  check("fourway timed rejects out-of-order round", orderMiss?.ok === false, JSON.stringify(orderMiss));
  const timedR0 = await pk._store.rpc["fourway-answer"]({ round: 0, selected: [0] }, dev1p);
  check("fourway timed accepts first round", timedR0?.ok === true && timedR0?.roundPoints === 2000, JSON.stringify(timedR0));
  check("fourway timed progress advances", T.getFourwayTrackRound(T.getFourway(), dev1Key) === 1, String(T.getFourwayTrackRound(T.getFourway(), dev1Key)));
  check("fourway timed score accumulates", S().fourway.pointsEarned[dev1Key] === 2000, String(S().fourway.pointsEarned[dev1Key]));
  {
    const round = { correct: [0] };
    check("fourway scores every box", T.fourwayRoundPoints(round, [0]) === 2000, String(T.fourwayRoundPoints(round, [0])));
    check("fourway scores blank wrongs", T.fourwayRoundPoints(round, [1]) === 0, String(T.fourwayRoundPoints(round, [1])));
    check("fourway uses authored points", T.fourwayRoundPoints(round, [0], 250, 50) === 1000 && T.fourwayRoundPoints(round, [1], 250, 50) === 400, `${T.fourwayRoundPoints(round, [0], 250, 50)}/${T.fourwayRoundPoints(round, [1], 250, 50)}`);
    check("fourway missed round uses penalty only", T.fourwayMissedRoundPoints({ correct: [0, 2] }, 100) === -200, String(T.fourwayMissedRoundPoints({ correct: [0, 2] }, 100)));
  }
  const timedDup = await pk._store.rpc["fourway-answer"]({ round: 0, selected: [0] }, dev1p);
  check("fourway timed rejects duplicate round", timedDup?.ok === false, JSON.stringify(timedDup));

  // Test host-paced mode
  pk._store.self = pk._store.participants.host1;
  S().fourway = { ...fwSetup };
  T.startFourway("hostPaced");
  check("fourway starts host-paced", S().fourway?.active === true && S().fourway?.mode === "hostPaced", S().fourway?.mode);

  // Host-paced reveal gate: live rounds are answerable, revealed rounds are locked,
  // and the audience only sees correct options after the reveal.
  const dev1hp = pk._store.participants.dev1;
  const dev2hp = pk._store.participants.dev2;
  const hpKey1 = dev1hp.id;
  const hpKey2 = dev2hp.id;
  S().fourway = {
    ...S().fourway,
    responses: { ...S().fourway.responses, [hpKey1]: {}, [hpKey2]: {} },
  };
  const hpAns = await pk._store.rpc["fourway-answer"]({ round: 0, selected: [0] }, dev1hp);
  check("fourway host-paced accepts live round", hpAns?.ok === true, JSON.stringify(hpAns));
  let hpAudHtml = T.renderFourwayAudienceDisplay(S().settings, Object.values(pk._store.participants));
  check("fourway audience hides answers before reveal", !hpAudHtml.includes("fourway-option-audience correct"), "revealed early");
  pk._store.self = pk._store.participants.host1;
  T.revealFourwayRound();
  check("fourway host reveal sets flag", S().fourway?.roundRevealed === true, String(S().fourway?.roundRevealed));
  hpAudHtml = T.renderFourwayAudienceDisplay(S().settings, Object.values(pk._store.participants));
  check("fourway audience reveals correct after reveal", hpAudHtml.includes("fourway-option-audience correct"), "not revealed");
  const hpLate = await pk._store.rpc["fourway-answer"]({ round: 0, selected: [1] }, dev2hp);
  check("fourway host-paced rejects answer after reveal", hpLate?.ok === false, JSON.stringify(hpLate));

  // Test host-paced next round
  pk._store.self = pk._store.participants.host1;
  S().fourway.mode = "hostPaced";
  S().fourway.currentRound = 0;
  T.nextFourwayQuestion();
  check("fourway next round advances", S().fourway?.currentRound === 1, S().fourway?.currentRound);

  // Test finalize
  pk._store.self = pk._store.participants.host1;
  S().fourway.currentRound = 2;
  S().fourway.mode = "timed";
  T.finalizeFourway();
  check("fourway finalized", S().fourway?.phase === "results", S().fourway?.phase);
  const fwEntry = S().gameLog.filter((e) => e.type === "fourway").pop();
  check("fourway log entry", fwEntry?.type === "fourway" && fwEntry?.resolved === true, JSON.stringify(fwEntry));

  // Test reset
  pk._store.self = pk._store.participants.host1;
  T.resetFourway();
  check("fourway reset", S().fourway?.active === false && S().fourway?.phase === "playing", `${S().fourway?.active}/${S().fourway?.phase}`);

  // Finalize recomputes from responses: an unanswered timed round only loses
  // the penalty for its correct options, while answered rounds earn per box.
  pk._store.self = pk._store.participants.host1;
  S().fourway = {
    ...fwSetup,
    active: true,
    phase: "playing",
    mode: "timed",
    currentRound: 0,
    trackKeys: [dev1Key],
    responses: { [dev1Key]: { 0: [0] } },
    pointsEarned: { [dev1Key]: 2000 },
    timeEndsAt: null,
  };
  T.finalizeFourway();
  check("fourway finalize recomputes unanswered rounds", S().fourway.pointsEarned[dev1Key] === 1000, JSON.stringify(S().fourway.pointsEarned[dev1Key]));

  // Test exit - exitFourway calls finalizeFourway (sets phase=results) then changes inputMode
  pk._store.self = pk._store.participants.host1;
  S().fourway = { ...fwSetup, active: true };
  T.exitFourway();
  check("fourway exits to buzzer mode", S().settings?.inputMode === "buttons" && S().fourway?.phase === "results", `${S().settings?.inputMode}/${S().fourway?.phase}`);

  // Render tests - need to be in fourway mode
  pk._store.self = pk._store.participants.host1;
  await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "fourway"] }, prod);

  // Host panel setup view (not active)
  S().fourway = { ...fwSetup, active: false };
  T.renderNow();
  check("fourway host panel renders (setup)", _mount.innerHTML.includes("fourway-host-panel"), "host panel missing");
  check("fourway host layout hides player view", !_mount.innerHTML.includes("fourway-player-card") && !_mount.innerHTML.includes("ep-prompt-banner"), "host saw player layout");
  check("fourway host setup shows timed selector", _mount.innerHTML.includes("data-fourway-timed-seconds"), "timed selector missing");
  check("fourway host setup shows real fixed options", _mount.innerHTML.includes("Is a mammal"), "fixed option text missing");

  // Player panel - needs active game state
  pk._store.self = pk._store.participants.dev1;
  S().fourway = {
    ...fwSetup,
    active: true,
    phase: "playing",
    mode: "timed",
    currentRound: 0,
    responses: {},
    pointsEarned: {},
    timeEndsAt: Date.now() + 30000,
  };
  T.setFourwayLocalSelection(dev1Key, 0, [0]);
  T.renderNow();
  const playerHtml = T.renderFourwayPlayerPanel(S().settings, pk._store.participants.dev1);
  check("fourway player panel renders", playerHtml.includes("fourway-player-card") && playerHtml.includes("data-fourway-answer"), "player panel missing");
  check("fourway player uses option buttons", playerHtml.includes("fourway-option-toggle") && !playerHtml.includes("fourway-option-checkbox"), "option markup stale");
  check("fourway player keeps local selection", playerHtml.includes("is-chosen"), "selection lost");
  check("fourway player patches shared timer", playerHtml.includes("data-fourway-time-left"), "timer marker missing");

  // Audience display - needs active game state with tracks
  pk._store.self = pk._store.participants.host1;
  S().fourway = {
    ...fwSetup,
    active: true,
    phase: "playing",
    mode: "timed",
    currentRound: 0,
    responses: { dev1: { 0: [0] } },
    pointsEarned: { dev1: 500 },
    timeEndsAt: Date.now() + 30000,
  };
  T.renderNow();
  const audHtml = T.renderFourwayAudienceDisplay(S().settings, Object.values(pk._store.participants));
  check("fourway audience display renders", audHtml.includes("fourway-active") && audHtml.includes("audience-standings"), "audience panel missing");

  // Host-paced live host panel exposes the reveal step and withholds correct answers.
  pk._store.self = pk._store.participants.host1;
  S().fourway = {
    ...fwSetup,
    active: true,
    phase: "playing",
    mode: "hostPaced",
    currentRound: 0,
    responses: { [dev1Key]: {} },
    pointsEarned: { [dev1Key]: 0 },
    timeEndsAt: null,
    roundRevealed: false,
  };
  const hostLiveHtml = T.renderFourwayHostPanel(S().settings, Object.values(pk._store.participants));
  check("fourway host live shows reveal button", hostLiveHtml.includes("data-fourway-reveal") && !hostLiveHtml.includes("fourway-option-live is-correct"), "reveal UI stale");
  T.renderNow();
  check("fourway host live layout hides player view", _mount.innerHTML.includes("fourway-host-panel") && !_mount.innerHTML.includes("fourway-player-card") && !_mount.innerHTML.includes("ep-prompt-banner"), "host saw player layout");

  // Results player view summarizes each round.
  S().fourway = { ...S().fourway, phase: "results", roundRevealed: true, pointsEarned: { [dev1Key]: -500 } };
  const playerResultsHtml = T.renderFourwayPlayerPanel(S().settings, pk._store.participants.dev1);
  check("fourway player results render", playerResultsHtml.includes("fourway-result-list") && playerResultsHtml.includes("fourway-result-round"), "results missing");
}

// --- quirk mode: blocked kinds run one-unit-per-device with split points ---
{
  const T = globalThis.__BUZZER_TEST__;
  check("quirk kinds match episode blocked kinds", T.quirkModeKinds.join(",") === "fibbage,disordat,quixort,fourway", T.quirkModeKinds.join(","));
  check("quirk requires coop", T.isQuirkMode({ coopertitionEnabled: false, inputMode: "fibbage" }) === false, "quirk on without coop");
  check("quirk scoped to blocked kinds", T.isQuirkMode({ coopertitionEnabled: true, inputMode: "roadkill" }) === false && T.isQuirkMode({ coopertitionEnabled: true, inputMode: "bingo" }) === false && T.isQuirkMode({ coopertitionEnabled: true, inputMode: "buttons" }) === false, "native mode treated as quirk");
  const plainSplit = T.splitQuirkScore("dev1", 501, { coopertitionEnabled: false, inputMode: "buttons" });
  check("non-quirk split leaves score key untouched", plainSplit.length === 1 && plainSplit[0].key === "dev1" && plainSplit[0].delta === 501, JSON.stringify(plainSplit));
  if (COOP) {
    pk._store.self = pk._store.participants.host1;
    await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "buttons"] }, prod);
    await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["coopertitionEnabled", true] }, prod);
    await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["snarkMode", "off"] }, prod);
    const devQ = pk.makePlayer("devQ", "GroupQ");
    pk._store.participants.devQ = devQ;
    const rosterQ = await pk._store.rpc["coop-roster"]({ group: "GroupQ", count: 2, names: ["Q1", "Q2"] }, devQ);
    check("quirk test device roster 2 slots", rosterQ?.ok === true && S().coopRosters?.devQ?.slots?.length === 2, JSON.stringify(rosterQ));
    const quirkSettings = { coopertitionEnabled: true, inputMode: "fibbage", teamModeEnabled: false, teamScoringMode: "alliance" };
    check("quirk on for blocked kind", T.isQuirkMode(quirkSettings) === true, "quirk off");
    const two = T.splitQuirkScore("devQ", 501, quirkSettings);
    check("split 2 slots keeps total", two.length === 2 && two[0].key === "coop:devQ:0" && two[1].key === "coop:devQ:1" && two[0].delta + two[1].delta === 501, JSON.stringify(two));
    check("split 2 slots puts remainder on lowest slot", two[0].delta === 251 && two[1].delta === 250, JSON.stringify(two));
    const neg = T.splitQuirkScore("devQ", -501, quirkSettings);
    check("split negative remainder sign-matched", neg[0].delta === -251 && neg[1].delta === -250, JSON.stringify(neg));
    const zero = T.splitQuirkScore("devQ", 0, quirkSettings);
    check("split zero creates slot shares", zero.length === 2 && zero.every((s) => s.delta === 0), JSON.stringify(zero));
    const oneSlot = T.splitQuirkScore("dev2", 500, quirkSettings);
    check("split 1 slot keeps pid", oneSlot.length === 1 && oneSlot[0].key === "dev2" && oneSlot[0].delta === 500, JSON.stringify(oneSlot));

    // Dis or Dat: one unit per device, claim disabled, awards split.
    await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "disordat"] }, prod);
    check("disordat quirk allowed", S().settings?.inputMode === "disordat", S().settings?.inputMode);
    const ddAnswers = Array(7).fill("dis");
    const ddResponses = Object.fromEntries(T.getDisOrDatTracks(S().settings).map((k) => [k, [...ddAnswers]]));
    S().disordat = { ...(S().disordat || {}), active: true, phase: "playing", mode: "allPlayTimed", answers: ddAnswers, responses: ddResponses, timedSeconds: 0, jackBonus: {} };
    const dq0 = Number(S().scores?.["coop:devQ:0"] || 0);
    const dq1 = Number(S().scores?.["coop:devQ:1"] || 0);
    T.finalizeDisOrDat();
    check("disordat quirk finalizes", S().disordat?.phase === "results", S().disordat?.phase);
    check("disordat quirk splits 2100", Number(S().scores?.["coop:devQ:0"] || 0) - dq0 === 1050 && Number(S().scores?.["coop:devQ:1"] || 0) - dq1 === 1050, JSON.stringify({ dq0, dq1, now: [S().scores?.["coop:devQ:0"], S().scores?.["coop:devQ:1"]] }));
    const ddLogs = S().gameLog.filter((e) => e.type === "disordat" && String(e.scoreKey || "").startsWith("coop:devQ:")).slice(-2);
    check("disordat quirk logs per slot", ddLogs.length === 2 && ddLogs.every((e) => e.awardedDelta === 1050 && e.coopKey === e.scoreKey), JSON.stringify(ddLogs.map((e) => ({ k: e.scoreKey, d: e.awardedDelta }))));
    const ddClaim = await pk._store.rpc["disordat-claim"]({ q: 0 }, devQ);
    check("disordat quirk claim no-op", ddClaim?.ok === false && /no claim/i.test(ddClaim?.reason || ""), JSON.stringify(ddClaim));

    // Fibbage: truth + fool points split across the device's slots.
    await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "fibbage"] }, prod);
    check("fibbage quirk allowed", S().settings?.inputMode === "fibbage", S().settings?.inputMode);
    S().fibbage = {
      ...(S().fibbage || {}),
      active: true,
      phase: "voting",
      truth: "T",
      multiplier: 1,
      choices: [
        { text: "T", isTruth: true, authorKeys: [] },
        { text: "Qlie", isTruth: false, authorKeys: ["devQ"] },
      ],
      votes: { devQ: 0, dev2: 1 },
      lies: { devQ: "Qlie" },
      blocked: {},
      pointsEarned: {},
      revealed: { all: false, singleIdx: null, revealedIdxs: [] },
    };
    const fq0 = Number(S().scores?.["coop:devQ:0"] || 0);
    const fq1 = Number(S().scores?.["coop:devQ:1"] || 0);
    T.finalizeFibbageScores();
    check("fibbage quirk finalizes", S().fibbage?.phase === "results", S().fibbage?.phase);
    check("fibbage quirk splits 1500", Number(S().scores?.["coop:devQ:0"] || 0) - fq0 === 750 && Number(S().scores?.["coop:devQ:1"] || 0) - fq1 === 750, JSON.stringify({ fq0, fq1, now: [S().scores?.["coop:devQ:0"], S().scores?.["coop:devQ:1"]] }));
    const fbLogs = S().gameLog.filter((e) => e.type === "fibbage" && String(e.scoreKey || "").startsWith("coop:devQ:")).slice(-2);
    check("fibbage quirk logs per slot", fbLogs.length === 2 && fbLogs.every((e) => e.awardedDelta === 750), JSON.stringify(fbLogs.map((e) => e.awardedDelta)));

    // Quixort: perfect run split across slots.
    await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "quixort"] }, prod);
    check("quixort quirk allowed", S().settings?.inputMode === "quixort", S().settings?.inputMode);
    S().quixort = {
      ...(S().quixort || {}),
      active: true,
      phase: "playing",
      items: ["A", "B", "C", "D"],
      trash: [],
      multiplier: 1,
      expectedTracks: ["devQ"],
      runs: { devQ: { row: [{ t: "item", ref: 0 }, { t: "item", ref: 1 }, { t: "item", ref: 2 }, { t: "item", ref: 3 }], trashed: [], voided: [], finished: true } },
    };
    const qq0 = Number(S().scores?.["coop:devQ:0"] || 0);
    const qq1 = Number(S().scores?.["coop:devQ:1"] || 0);
    T.finalizeQuixort();
    check("quixort quirk finalizes", S().quixort?.phase === "results", S().quixort?.phase);
    check("quixort quirk splits 5502", Number(S().scores?.["coop:devQ:0"] || 0) - qq0 === 2751 && Number(S().scores?.["coop:devQ:1"] || 0) - qq1 === 2751, JSON.stringify({ qq0, qq1, now: [S().scores?.["coop:devQ:0"], S().scores?.["coop:devQ:1"]] }));

    // Four-Way: 2000-point round split across slots.
    await pk._store.rpc["producer-action"]({ fn: "setHostSetting", args: ["inputMode", "fourway"] }, prod);
    check("fourway quirk allowed", S().settings?.inputMode === "fourway", S().settings?.inputMode);
    S().fourway = {
      ...(S().fourway || {}),
      active: true,
      phase: "playing",
      mode: "timed",
      rounds: [{ correct: [0] }],
      currentRound: 0,
      trackKeys: ["devQ"],
      responses: { devQ: { 0: [0] } },
      pointsEarned: {},
      correctPoints: 500,
      penaltyPoints: 0,
      timeEndsAt: null,
    };
    const wq0 = Number(S().scores?.["coop:devQ:0"] || 0);
    const wq1 = Number(S().scores?.["coop:devQ:1"] || 0);
    T.finalizeFourway();
    check("fourway quirk finalizes", S().fourway?.phase === "results", S().fourway?.phase);
    check("fourway quirk splits 2000", Number(S().scores?.["coop:devQ:0"] || 0) - wq0 === 1000 && Number(S().scores?.["coop:devQ:1"] || 0) - wq1 === 1000, JSON.stringify({ wq0, wq1, now: [S().scores?.["coop:devQ:0"], S().scores?.["coop:devQ:1"]] }));

    // Player panels surface the quirk notice for all four kinds.
    pk._store.self = devQ;
    const panelMe = pk._store.participants.devQ;
    const qpFibbage = T.renderFibbagePlayerPanel({ ...S().settings, inputMode: "fibbage" }, panelMe);
    check("fibbage player panel shows quirk notice", qpFibbage.includes("quirk mode") && qpFibbage.includes("split evenly"), "notice missing");
    const qpDisdat = T.renderDisOrDatPlayerPanel({ ...S().settings, inputMode: "disordat" }, panelMe);
    check("disordat player panel shows quirk notice", qpDisdat.includes("quirk mode"), "notice missing");
    const qpQuixort = T.renderQuixortPlayerPanel({ ...S().settings, inputMode: "quixort" }, panelMe);
    check("quixort player panel shows quirk notice", qpQuixort.includes("quirk mode"), "notice missing");
    const qpFourway = T.renderFourwayPlayerPanel({ ...S().settings, inputMode: "fourway" }, panelMe);
    check("fourway player panel shows quirk notice", qpFourway.includes("quirk mode"), "notice missing");
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
