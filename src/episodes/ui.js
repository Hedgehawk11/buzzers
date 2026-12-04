// =============================================================================
// episodes/ui.js — Episode creator HTML builders (pure, DOM-free)
// Rendered inside the prejoin flow by main.js, which passes its escapeHtml as
// `esc`. All reads of live field values happen in harvestCreatorFields() so
// typing never triggers a re-render; only discrete actions (click/change) do.
// =============================================================================

import {
  EPISODE_BINGO_MAX_ROUNDS,
  EPISODE_COOP_MIN_OPTIONS,
  EPISODE_DISORDAT_ANSWER_VALUES,
  EPISODE_DISORDAT_COUNT,
  EPISODE_FIBBAGE_LIE_TIMES,
  EPISODE_FIBBAGE_VOTE_TIMES,
  EPISODE_KINDS,
  EPISODE_OPTION_COUNTS,
  EPISODE_QUIXORT_BLOCK_SECS,
  EPISODE_ROADKILL_DEFAULT_CORRECT,
  EPISODE_ROADKILL_DEFAULT_PENALTY,
  EPISODE_ROADKILL_DEFAULT_ROUNDS,
  EPISODE_ROADKILL_MAX_DECOYS,
  EPISODE_ROADKILL_MAX_POINTS,
  EPISODE_ROADKILL_MAX_ROUNDS,
  EPISODE_ROADKILL_MAX_SHARED_DECOYS,
  EPISODE_ROADKILL_WORD_MAX,
  EPISODE_WEN_ANSWERS,
  EPISODE_WEN_LABELS,
  EPISODE_WEN_MAX_ROUNDS,
  EPISODE_FOURWAY_MAX_ROUNDS,
  EPISODE_FOURWAY_DEFAULT_ROUNDS,
  EPISODE_FOURWAY_DEFAULT_CORRECT,
  EPISODE_FOURWAY_DEFAULT_PENALTY,
  EPISODE_FOURWAY_FIXED_OPTIONS,
  EPISODE_FOURWAY_MAX_POINTS,
  EPISODE_FOURWAY_TOTAL_OPTIONS,
  EPISODE_FOURWAY_OPTION_MAX,
  episodeCoopReport,
  isBetaKind,
} from "./schema.js";

export const EPISODE_KIND_LABELS = {
  buttons: "Multiple choice",
  text: "Text answer",
  bingo: "Bingo",
  wendithapn: "Wen Dit Happn",
  disordat: "Dis or Dat",
  fibbage: "Fibbage",
  quixort: "Quixort",
  roadkill: "Roadkill",
  fourway: "4-Way",
};

export function kindLabel(kind) {
  return EPISODE_KIND_LABELS[kind] || kind;
}

function opts(list, current) {
  return list.map((v) => `<option value="${v}" ${String(v) === String(current) ? "selected" : ""}>${v}</option>`).join("");
}

// Duration selects where 0 means "No timer" (main game convention).
function timerOpts(list, current) {
  return list.map((v) => `<option value="${v}" ${String(v) === String(current) ? "selected" : ""}>${Number(v) === 0 ? "No timer" : v}</option>`).join("");
}

function itemSummary(item) {
  switch (item.kind) {
    case "buttons": {
      const correct = Array.isArray(item.correctOptions) ? item.correctOptions.join(", ") : "—";
      const labeled = Array.isArray(item.options) && item.options.some((s) => String(s || "").trim());
      return `${item.optionCount || "?"} options • correct: ${correct || "none"}${labeled ? " • named" : ""}`;
    }
    case "text":
      return item.correctAnswer ? `answer: ${item.correctAnswer}` : "no answer set";
    case "fibbage":
      return item.truth ? "truth set" : "no truth set";
    case "disordat":
      return `${(item.disLabel || "Dis")} / ${(item.datLabel || "Dat")} • ${Array.isArray(item.questions) ? item.questions.filter((s) => String(s || "").trim()).length : 0}/7 things`;
    case "quixort": {
      const n = Array.isArray(item.items) ? item.items.filter((s) => String(s || "").trim()).length : 0;
      return `${n} items`;
    }
    case "bingo": {
      const rounds = Array.isArray(item.rounds) ? item.rounds : [];
      const letters = rounds.map((r) => r?.answer).filter(Boolean).join(", ");
      return `${item.word ? `word: ${item.word} • ` : ""}${rounds.length} round${rounds.length === 1 ? "" : "s"}${letters ? ` (${letters})` : ""}`;
    }
    case "wendithapn": {
      const rounds = Array.isArray(item.rounds) ? item.rounds : [];
      const letters = rounds.map((r) => r?.answer).filter(Boolean).join(", ");
      return `${rounds.length} round${rounds.length === 1 ? "" : "s"}${letters ? ` (${letters})` : ""}`;
    }
    case "roadkill": {
      const rounds = Array.isArray(item.rounds) ? item.rounds : [];
      const correct = Number(item.correctPoints ?? EPISODE_ROADKILL_DEFAULT_CORRECT);
      const penalty = Number(item.penaltyPoints ?? EPISODE_ROADKILL_DEFAULT_PENALTY);
      return `${rounds.length} pair${rounds.length === 1 ? "" : "s"} • +${correct} / −${penalty}${item.finale?.answer ? " • finale" : ""}`;
    }
    case "fourway": {
      const fixed = Array.isArray(item.fixedOptions) ? item.fixedOptions.filter(Boolean).length : 0;
      const rounds = Array.isArray(item.rounds) ? item.rounds.filter(r => r?.category?.trim()).length : 0;
      const correct = Number(item.correctPoints ?? EPISODE_FOURWAY_DEFAULT_CORRECT);
      const penalty = Number(item.penaltyPoints ?? EPISODE_FOURWAY_DEFAULT_PENALTY);
      return `${fixed}/3 fixed options • ${rounds} round${rounds === 1 ? "" : "s"} • +${correct} / −${penalty}`;
    }
    default:
      return "";
  }
}

function errorCountByIndex(errors) {
  const map = new Map();
  for (const e of errors || []) {
    if (e.index >= 0) map.set(e.index, (map.get(e.index) || 0) + 1);
  }
  return map;
}

function renderItemRows(ep, errors, esc) {
  const counts = errorCountByIndex(errors);
  if (!ep.items.length) {
    return `<p class="muted">No questions yet — add one below.</p>`;
  }
  return `<ol class="ep-list">` + ep.items.map((item, i) => {
    const n = counts.get(i) || 0;
    return `<li class="ep-row" data-kind="${esc(item.kind)}">
      <span class="ep-row-index">Q${i + 1}</span>
      <span class="ep-badge">${esc(kindLabel(item.kind))}</span>${isBetaKind(item.kind) ? `<span class="ep-badge ep-beta">BETA</span>` : ""}
      <span class="ep-row-prompt">${esc(item.prompt || "(no prompt)")}</span>
      <span class="muted ep-row-sub">${esc(itemSummary(item))}</span>
      ${n ? `<span class="ep-row-errors">${n} problem${n === 1 ? "" : "s"}</span>` : ""}
      <span class="ep-row-actions">
        <button type="button" data-ep-edit="${esc(item.id)}">Edit</button>
        <button type="button" data-ep-move="${esc(item.id)}" data-dir="-1" ${i === 0 ? "disabled" : ""} aria-label="Move up">↑</button>
        <button type="button" data-ep-move="${esc(item.id)}" data-dir="1" ${i === ep.items.length - 1 ? "disabled" : ""} aria-label="Move down">↓</button>
        <button type="button" data-ep-dup="${esc(item.id)}">Duplicate</button>
        <button type="button" data-ep-del="${esc(item.id)}">Delete</button>
      </span>
    </li>`;
  }).join("") + `</ol>`;
}

// Mirrors optionButtonLabel() in main.js: diamond layout with ≤4 options
// shows A/B/X/Y, everything else shows numbers. Values stay numeric —
// only the display label changes. Exported: the runner reuses it for the
// broadcast option keys.
export function episodeOptionLabel(option, layout) {
  if (layout !== "diamond") return String(option);
  return { 1: "A", 2: "B", 3: "X", 4: "Y" }[option] || String(option);
}

function renderButtonsFields(item, esc, layout = "diamond") {
  const count = Number(item.optionCount) || 4;
  const correct = new Set((item.correctOptions || []).map(Number));
  const useLetters = count <= 4;
  const boxes = Array.from({ length: count }, (_, k) => `
    <label class="ep-check" title="Option ${k + 1}">
      <input type="checkbox" data-ep-harvest id="ep-correct-${k + 1}" value="${k + 1}" ${correct.has(k + 1) ? "checked" : ""} />
      <span>${esc(useLetters ? episodeOptionLabel(k + 1, layout) : String(k + 1))}</span>
    </label>`).join("");
  const labels = Array.isArray(item.options) ? item.options : [];
  const labelInputs = Array.from({ length: count }, (_, k) => `
    <label>${useLetters ? episodeOptionLabel(k + 1, layout) : `Option ${k + 1}`}
      <input id="ep-optlabel-${k + 1}" type="text" maxlength="120" value="${esc(labels[k] || "")}" placeholder="Optional — shown on all screens" />
    </label>`).join("");
  return `
    <label>Options
      <select data-ep-harvest id="ep-optcount">${opts(EPISODE_OPTION_COUNTS, count)}</select>
    </label>
    <fieldset class="ep-fieldset"><legend>Correct option${correct.size === 1 ? "" : "s"}</legend>
      <div class="ep-checks">${boxes}</div>
    </fieldset>
    <fieldset class="ep-fieldset"><legend>Option names <span class="muted">(optional — shown on the buzzers and beside the question; blank = letters/numbers)</span></legend>
      <div class="ep-grid2">${labelInputs}</div>
    </fieldset>`;
}

function renderTextFields(item, esc) {
  return `
    <label>Correct answer
      <input id="ep-answer" type="text" maxlength="120" value="${esc(item.correctAnswer || "")}" placeholder="Correct Answer" />
    </label>`;
}

function renderFibbageFields(item, esc) {
  return `
    <label>Truth <span class="muted">(keep the blank part in the prompt)</span>
      <input id="ep-truth" type="text" maxlength="120" value="${esc(item.truth || "")}" placeholder="The actual truth" />
    </label>
    <div class="ep-grid2">
      <label>Lie time (s)
        <select data-ep-harvest id="ep-lietime">${timerOpts(EPISODE_FIBBAGE_LIE_TIMES, item.lieTimeSec ?? 30)}</select>
      </label>
      <label>Vote time (s)
        <select data-ep-harvest id="ep-votetime">${timerOpts(EPISODE_FIBBAGE_VOTE_TIMES, item.voteTimeSec ?? 30)}</select>
      </label>
    </div>
    <label>Points multiplier
      <select data-ep-harvest id="ep-mult">${opts([1, 2, 3, 4, 5], item.multiplier ?? 1)}</select>
    </label>`;
}

function renderDisordatFields(item, esc) {
  const answers = Array.isArray(item.answers) ? item.answers : [];
  const questions = Array.isArray(item.questions) ? item.questions : [];
  const rows = Array.from({ length: EPISODE_DISORDAT_COUNT }, (_, k) => {
    const cur = String(answers[k] || "dis").toLowerCase();
    return `<div class="ep-round-row">
      <input id="ep-dod-q-${k}" type="text" maxlength="300" value="${esc(questions[k] || "")}" placeholder="Thing ${k + 1} to read off" aria-label="Thing ${k + 1} to read off" />
      <select data-ep-harvest id="ep-dod-${k}" aria-label="Thing ${k + 1} answer">${opts(EPISODE_DISORDAT_ANSWER_VALUES, cur)}</select>
    </div>`;
  }).join("");
  return `
    <p class="muted">“I'm going to read off seven things…” — write each thing below and whether it's Dis, Dat, or Both.</p>
    <div class="ep-grid2">
      <label>Dis label
        <input id="ep-dislabel" type="text" maxlength="40" value="${esc(item.disLabel || "")}" />
      </label>
      <label>Dat label
        <input id="ep-datlabel" type="text" maxlength="40" value="${esc(item.datLabel || "")}" />
      </label>
    </div>
    <fieldset class="ep-fieldset"><legend>Seven things (${questions.filter((s) => String(s || "").trim()).length}/${EPISODE_DISORDAT_COUNT})</legend>
      <div class="ep-rounds">${rows}</div>
    </fieldset>`;
}

function renderRoadkillFields(item, esc) {
  const rounds = Array.isArray(item.rounds) && item.rounds.length
    ? item.rounds
    : Array.from({ length: EPISODE_ROADKILL_DEFAULT_ROUNDS }, () => ({ clues: ["", ""], answer: "", decoys: [] }));
  const rows = rounds.map((round, i) => {
    const r = round && typeof round === "object" ? round : {};
    const clues = Array.isArray(r.clues) ? r.clues : [];
    const decoys = Array.isArray(r.decoys) ? r.decoys.join(", ") : "";
    return `<div class="ep-round-row ep-rk-row">
      <span class="ep-rk-num">${i + 1}</span>
      <input id="ep-rk-a-${i}" type="text" maxlength="120" value="${esc(clues[0] || "")}" placeholder="Clue A" aria-label="Pair ${i + 1} clue A" />
      <input id="ep-rk-b-${i}" type="text" maxlength="120" value="${esc(clues[1] || "")}" placeholder="Clue B" aria-label="Pair ${i + 1} clue B" />
      <input id="ep-rk-ans-${i}" type="text" maxlength="${EPISODE_ROADKILL_WORD_MAX}" value="${esc(r.answer || "")}" placeholder="Connecting word" aria-label="Pair ${i + 1} connecting word" />
      <input id="ep-rk-dec-${i}" type="text" value="${esc(decoys)}" placeholder="Wrong words, comma-separated" aria-label="Pair ${i + 1} wrong words" />
      <button type="button" data-ep-round-del="${i}" ${rounds.length <= 1 ? "disabled" : ""} aria-label="Remove pair ${i + 1}">×</button>
    </div>`;
  }).join("");
  const shared = Array.isArray(item.decoys) ? item.decoys.join(", ") : "";
  const finale = item.finale && typeof item.finale === "object" ? item.finale : {};
  const finaleDecoys = Array.isArray(finale.decoys) ? finale.decoys.join(", ") : "";
  const correct = Number(item.correctPoints ?? EPISODE_ROADKILL_DEFAULT_CORRECT);
  const penalty = Number(item.penaltyPoints ?? EPISODE_ROADKILL_DEFAULT_PENALTY);
  return `
    <p class="muted">Two clues on top, one connecting word flying through the middle. Players buzz when the middle word links both clues. Wrong words can be set per pair and/or in one shared pool — they merge when the round runs.</p>
    <fieldset class="ep-fieldset"><legend>Clue pairs (${rounds.length}/${EPISODE_ROADKILL_MAX_ROUNDS})</legend>
      <div class="ep-rounds">${rows}</div>
      <div class="ep-toolbar">
        <button type="button" data-ep-round-add ${rounds.length >= EPISODE_ROADKILL_MAX_ROUNDS ? "disabled" : ""}>Add pair</button>
      </div>
    </fieldset>
    <label>Shared wrong words <span class="muted">(optional, comma-separated, max ${EPISODE_ROADKILL_MAX_SHARED_DECOYS} — mixed into every pair and the finale)</span>
      <input id="ep-rk-shared" type="text" value="${esc(shared)}" placeholder="Cream, Oat, Silk" />
    </label>
    <div class="ep-grid2">
      <label>Correct points
        <input id="ep-rk-correct" type="number" min="1" max="${EPISODE_ROADKILL_MAX_POINTS}" step="100" value="${correct}" />
      </label>
      <label>Wrong-buzz penalty <span class="muted">(0 = free guesses)</span>
        <input id="ep-rk-penalty" type="number" min="0" max="${EPISODE_ROADKILL_MAX_POINTS}" step="100" value="${penalty}" />
      </label>
    </div>
    <fieldset class="ep-fieldset"><legend>Finale (optional)</legend>
      <p class="muted">After every pair, ask what all the answers had in common. Leave the answer blank for no finale.</p>
      <div class="ep-grid2">
        <label>Finale answer
          <input id="ep-rk-finale-answer" type="text" maxlength="${EPISODE_ROADKILL_WORD_MAX}" value="${esc(finale.answer || "")}" placeholder="What they all have in common" />
        </label>
        <label>Finale wrong words <span class="muted">(comma-separated, max ${EPISODE_ROADKILL_MAX_DECOYS})</span>
          <input id="ep-rk-finale-decoys" type="text" value="${esc(finaleDecoys)}" placeholder="Wrong, Unrelated" />
        </label>
      </div>
    </fieldset>`;
}

function renderFourwayFields(item, esc) {
  const fixedOptions = Array.isArray(item.fixedOptions) ? item.fixedOptions : ["", "", ""];
  const rounds = Array.isArray(item.rounds) && item.rounds.length
    ? item.rounds
    : Array.from({ length: EPISODE_FOURWAY_DEFAULT_ROUNDS }, () => ({ category: "", rotatingOption: "", correct: [] }));
  const correct = Number(item.correctPoints ?? EPISODE_FOURWAY_DEFAULT_CORRECT);
  const penalty = Number(item.penaltyPoints ?? EPISODE_FOURWAY_DEFAULT_PENALTY);
  const fixedLabel = (k) => String(fixedOptions[k] ?? "").trim() || `Fixed ${k + 1}`;
  const fixedInputs = Array.from({ length: EPISODE_FOURWAY_FIXED_OPTIONS }, (_, k) => `
    <label>${esc(fixedLabel(k))} <span class="muted">shown every round</span>
      <input id="ep-fw-fixed-${k}" type="text" maxlength="${EPISODE_FOURWAY_OPTION_MAX}" value="${esc(fixedOptions[k] || "")}" placeholder="e.g. Is a mammal" />
    </label>`).join("");
  const roundRows = rounds.map((round, i) => {
    const r = round && typeof round === "object" ? round : {};
    const correct = Array.isArray(r.correct) ? r.correct : [];
    const rotating = String(r.rotatingOption ?? "").trim();
    const correctChecks = Array.from({ length: EPISODE_FOURWAY_TOTAL_OPTIONS }, (_, k) => {
      const isFixed = k < EPISODE_FOURWAY_FIXED_OPTIONS;
      const name = isFixed ? String(fixedOptions[k] ?? "").trim() || `Fixed ${k + 1}` : rotating || "Rotating option";
      return `<label class="ep-fw-check" title="${esc(`Option ${k + 1}: ${name}`)}">
        <input type="checkbox" data-ep-harvest id="ep-fw-correct-${i}-${k}" value="${k}" ${correct.includes(k) ? "checked" : ""} />
        <span class="ep-fw-key">${k + 1}</span><span class="ep-fw-opt">${esc(name)}</span>
      </label>`;
    }).join("");
    return `<div class="ep-round-row ep-fw-row">
      <span class="ep-rk-num">${i + 1}</span>
      <input id="ep-fw-cat-${i}" type="text" maxlength="300" value="${esc(r.category || "")}" placeholder="Category, e.g. Things that are mammals" aria-label="Round ${i + 1} category" />
      <input id="ep-fw-rot-${i}" type="text" maxlength="${EPISODE_FOURWAY_OPTION_MAX}" value="${esc(r.rotatingOption || "")}" placeholder="Rotating option" aria-label="Round ${i + 1} rotating option" />
      <div class="ep-fw-corrects" role="group" aria-label="Correct options for round ${i + 1}">${correctChecks}</div>
      <button type="button" data-ep-round-del="${i}" ${rounds.length <= 1 ? "disabled" : ""} aria-label="Remove round ${i + 1}">×</button>
    </div>`;
  }).join("");
  return `
    <p class="muted">Each round asks which of four options fit a category: the ${EPISODE_FOURWAY_FIXED_OPTIONS} fixed below plus one rotating option. Every option scores +${correct} when it's on the right side (correct picks selected, wrong picks left blank) and −${penalty} when it isn't.</p>
    <fieldset class="ep-fieldset"><legend>Fixed options <span class="muted">(${EPISODE_FOURWAY_FIXED_OPTIONS}, shown every round)</span></legend>
      <div class="ep-fw-fixed-grid">${fixedInputs}</div>
    </fieldset>
    <fieldset class="ep-fieldset"><legend>Rounds <span class="muted">(${rounds.length}/${EPISODE_FOURWAY_MAX_ROUNDS})</span></legend>
      <div class="ep-rounds ep-fw-rounds">${roundRows}</div>
      <div class="ep-toolbar">
        <button type="button" data-ep-round-add ${rounds.length >= EPISODE_FOURWAY_MAX_ROUNDS ? "disabled" : ""}>Add round</button>
      </div>
    </fieldset>
    <div class="ep-grid2">
      <label>Correct pick points
        <input id="ep-fw-correct" type="number" min="1" max="${EPISODE_FOURWAY_MAX_POINTS}" step="100" value="${correct}" />
      </label>
      <label>Wrong pick penalty <span class="muted">(0 = no penalty)</span>
        <input id="ep-fw-penalty" type="number" min="0" max="${EPISODE_FOURWAY_MAX_POINTS}" step="100" value="${penalty}" />
      </label>
    </div>`;
}

function renderQuixortFields(item, esc) {
  const items = Array.isArray(item.items) ? item.items : [];
  const trash = Array.isArray(item.trash) ? item.trash : [];
  const itemInputs = Array.from({ length: 9 }, (_, k) => `
    <label>Item ${k + 1}${k < 4 ? " *" : ""}
      <input id="ep-qx-item-${k}" type="text" maxlength="120" value="${esc(items[k] || "")}" placeholder="${k < 4 ? "Required" : "Optional"}" />
    </label>`).join("");
  const trashInputs = Array.from({ length: 3 }, (_, k) => `
    <label>Trash ${k + 1}
      <input id="ep-qx-trash-${k}" type="text" maxlength="120" value="${esc(trash[k] || "")}" placeholder="Optional" />
    </label>`).join("");
  return `
    <fieldset class="ep-fieldset"><legend>Ordered items (oldest → newest, first 4 required)</legend>
      <div class="ep-grid2">${itemInputs}</div>
    </fieldset>
    <fieldset class="ep-fieldset"><legend>Trash answers (optional, up to 3)</legend>
      <div class="ep-grid2">${trashInputs}</div>
    </fieldset>
    <div class="ep-grid2">
      <label>Points multiplier
        <select data-ep-harvest id="ep-qx-mult">${opts([1, 2, 3, 4, 5], item.multiplier ?? 1)}</select>
      </label>
      <label>Block time (s)
        <select data-ep-harvest id="ep-qx-block">${timerOpts(EPISODE_QUIXORT_BLOCK_SECS, item.blockSec ?? 30)}</select>
      </label>
    </div>`;
}

function renderBingoFields(item, esc) {
  return `
    <label>Word <span class="muted">(5 letters, A–Z, no repeats)</span>
      <input id="ep-word" type="text" maxlength="5" value="${esc(item.word || "")}" placeholder="BINGO" />
    </label>
    ${renderRoundsList(item, esc)}`;
}

function renderWenFields(item, esc) {
  return `
    <p class="muted">Wen Dit Happn always uses Before / Never / After — each round below scores one of them. Nothing is collected; every round is a fresh contest.</p>
    ${renderRoundsList(item, esc)}`;
}

// Answer-round list shared by cycling modes. Each round is one target; only
// bingo collects (progress persists across rounds within the question), Wen
// Dit Happn just scores each round fresh.
function renderRoundsList(item, esc) {
  const max = item.kind === "bingo" ? EPISODE_BINGO_MAX_ROUNDS : EPISODE_WEN_MAX_ROUNDS;
  const rounds = Array.isArray(item.rounds) && item.rounds.length ? item.rounds : [{ prompt: "", answer: "" }];
  const rows = rounds.map((round, i) => {
    const r = round && typeof round === "object" ? round : {};
    const answerInput = item.kind === "bingo"
      ? `<input id="ep-rd-answer-${i}" type="text" maxlength="1" value="${esc(r.answer || "")}" placeholder="B" aria-label="Round ${i + 1} letter" />`
      : `<select data-ep-harvest id="ep-rd-answer-${i}" aria-label="Round ${i + 1} answer">
          <option value="" ${!r.answer ? "selected" : ""}>Pick</option>
          ${EPISODE_WEN_ANSWERS.map((a) => `<option value="${a}" ${r.answer === a ? "selected" : ""}>${a} — ${esc(EPISODE_WEN_LABELS[a])}</option>`).join("")}
        </select>`;
    return `<div class="ep-round-row">
      <input id="ep-rd-prompt-${i}" type="text" maxlength="300" value="${esc(r.prompt || "")}" placeholder="Round ${i + 1} prompt (optional)" aria-label="Round ${i + 1} prompt" />
      ${answerInput}
      <button type="button" data-ep-round-del="${i}" ${rounds.length <= 1 ? "disabled" : ""} aria-label="Remove round ${i + 1}">×</button>
    </div>`;
  }).join("");
  return `
    <fieldset class="ep-fieldset"><legend>Answer rounds (${rounds.length}/${max})${item.kind === "bingo" ? " — letters stay collected across rounds" : " — each round scores fresh, nothing collected"}</legend>
      <div class="ep-rounds">${rows}</div>
      <div class="ep-toolbar">
        <button type="button" data-ep-round-add ${rounds.length >= max ? "disabled" : ""}>Add round</button>
      </div>
    </fieldset>`;
}

function triState(current) {
  const cur = current === true ? "true" : current === false ? "false" : "";
  return `<option value="" ${cur === "" ? "selected" : ""}>Episode default</option><option value="true" ${cur === "true" ? "selected" : ""}>On</option><option value="false" ${cur === "false" ? "selected" : ""}>Off</option>`;
}

function scoringOpts(current, blankLabel) {
  return `<option value="" ${!current ? "selected" : ""}>${blankLabel}</option>${opts(["uniform", "jack", "roulette"], current ?? "")}`;
}

// Per-question overrides, shared by every kind. Blank = fall back to the
// episode default (which itself falls back to the live game setting).
// Which setting overrides actually do anything per question kind. Buttons
// use the full buzz/scoring flow; text has no option buttons (no layout or
// per-option cap). Special modes score and time themselves with fixed rules,
// so no game setting applies — the section hides entirely for them.
const OVERRIDE_KEYS_BY_KIND = {
  buttons: ["scoringMode", "uniformPoints", "jackMultiplier", "timeOpen", "lockAfterBuzz", "rebuzzAllowed", "maxBuzzesPerOption", "closeBuzzersOnPointsGiven", "choiceLayout"],
  text: ["scoringMode", "uniformPoints", "jackMultiplier", "timeOpen", "lockAfterBuzz", "rebuzzAllowed", "closeBuzzersOnPointsGiven"],
};

function renderOverridesFields(item, esc) {
  const o = (item && item.overrides) || {};
  const keys = OVERRIDE_KEYS_BY_KIND[item?.kind] || [];
  if (!keys.length) {
    return `<p class="muted">This mode has fixed scoring and timing — no setting overrides apply (its own options above still work).</p>`;
  }
  const has = (k) => keys.includes(k);
  return `
    <fieldset class="ep-fieldset"><legend>Setting overrides <span class="muted">(blank = episode default)</span></legend>
      <div class="ep-grid2">
        ${has("scoringMode") ? `<label>Scoring
          <select data-ep-harvest id="ep-ov-scoring">${scoringOpts(o.scoringMode, "Episode default")}</select>
        </label>` : ""}
        ${has("uniformPoints") ? `<label>Uniform points
          <input data-ep-harvest id="ep-ov-points" type="number" min="1" step="1" value="${o.uniformPoints ?? ""}" placeholder="Episode default" />
        </label>` : ""}
        ${has("jackMultiplier") ? `<label>JACK multiplier
          <select data-ep-harvest id="ep-ov-jack"><option value="" ${o.jackMultiplier === undefined ? "selected" : ""}>Episode default</option>${opts([1, 1.5, 2, 2.5, 3], o.jackMultiplier ?? "")}</select>
        </label>` : ""}
        ${has("timeOpen") ? `<label>Buzzers open (s, 0 = no timer)
          <input data-ep-harvest id="ep-ov-time" type="number" min="0" max="600" step="1" value="${o.timeOpen ?? ""}" placeholder="Episode default" />
        </label>` : ""}
        ${has("maxBuzzesPerOption") ? `<label>Max buzzes per option
          <input data-ep-harvest id="ep-ov-maxbuzz" type="number" min="1" max="50" step="1" value="${o.maxBuzzesPerOption ?? ""}" placeholder="Episode default" />
        </label>` : ""}
        ${has("choiceLayout") ? `<label>Choice layout
          <select data-ep-harvest id="ep-ov-layout"><option value="" ${!o.choiceLayout ? "selected" : ""}>Episode default</option>${opts(["diamond", "grid", "list"], o.choiceLayout ?? "")}</select>
        </label>` : ""}
        ${has("lockAfterBuzz") ? `<label>Lock after buzz
          <select data-ep-harvest id="ep-ov-lock">${triState(o.lockAfterBuzz)}</select>
        </label>` : ""}
        ${has("rebuzzAllowed") ? `<label>Allow re-buzz
          <select data-ep-harvest id="ep-ov-rebuzz">${triState(o.rebuzzAllowed)}</select>
        </label>` : ""}
        ${has("closeBuzzersOnPointsGiven") ? `<label>Close on points given
          <select data-ep-harvest id="ep-ov-close">${triState(o.closeBuzzersOnPointsGiven)}</select>
        </label>` : ""}
      </div>
    </fieldset>`;
}

function renderEditForm(item, esc, layout = "diamond") {
  if (!item) return "";
  let kindFields = "";
  switch (item.kind) {
    case "buttons": kindFields = renderButtonsFields(item, esc, layout); break;
    case "text": kindFields = renderTextFields(item, esc); break;
    case "fibbage": kindFields = renderFibbageFields(item, esc); break;
    case "disordat": kindFields = renderDisordatFields(item, esc); break;
    case "quixort": kindFields = renderQuixortFields(item, esc); break;
    case "bingo": kindFields = renderBingoFields(item, esc); break;
    case "wendithapn": kindFields = renderWenFields(item, esc); break;
    case "roadkill": kindFields = renderRoadkillFields(item, esc); break;
    case "fourway": kindFields = renderFourwayFields(item, esc); break;
    default: kindFields = "";
  }
  return `
    <section class="card ep-edit">
      <div class="ep-edit-head">
        <h2>Edit Q — ${esc(kindLabel(item.kind))}</h2>
        <button type="button" data-ep-close-edit>Done</button>
      </div>
      <label>Prompt
        <textarea id="ep-prompt" rows="2" maxlength="300" placeholder="Question text shown on all screens">${esc(item.prompt || "")}</textarea>
      </label>
      ${kindFields}
      ${renderOverridesFields(item, esc)}
    </section>`;
}

function renderErrorPanel(errors, importErrors, esc) {
  const all = [...(importErrors || []), ...(errors || []).filter((e) => e.index === -1)];
  const itemErrors = (errors || []).filter((e) => e.index >= 0);
  if (!all.length && !itemErrors.length) return "";
  return `
    <section class="card ep-errors">
      <h2>Fix before running (${all.length + itemErrors.length})</h2>
      <ul>
        ${all.map((e) => `<li>${esc(e.field ? `${e.field}: ` : "")}${esc(e.message)}</li>`).join("")}
        ${itemErrors.map((e) => `<li>Q${e.index + 1}${e.field ? ` (${e.field})` : ""}: ${esc(e.message)}</li>`).join("")}
      </ul>
    </section>`;
}

function renderCloudPanel(cloud, esc) {
  if (!cloud) return "";
  if (cloud.mode === "saved") {
    return `
    <section class="card ep-sub ep-cloud">
      <h2>Saved to cloud</h2>
      <p class="muted">Share this code — anyone with it can load a copy. Keep the owner password to overwrite it later.</p>
      <div class="room-code-badge">${esc(cloud.code || "")}</div>
      <div class="ep-toolbar">
        <button type="button" data-ep-cloud-copy="${esc(cloud.code || "")}">Copy code</button>
        <button type="button" data-ep-cloud-cancel>Done</button>
      </div>
    </section>`;
  }
  if (cloud.mode === "load") {
    return `
    <section class="card ep-sub ep-cloud">
      <h2>Load by code</h2>
      <p class="muted">Loads a copy into this creator — your current draft is replaced.</p>
      <label>Share code
        <input id="ep-cloud-load-code" type="text" maxlength="12" placeholder="ABC123" value="${esc(cloud.code || "")}" />
      </label>
      ${cloud.error ? `<p class="error-text">${esc(cloud.error)}</p>` : ""}
      <div class="ep-toolbar">
        <button type="button" data-ep-cloud-load-confirm>Load</button>
        <button type="button" data-ep-cloud-cancel>Cancel</button>
      </div>
    </section>`;
  }
  return `
    <section class="card ep-sub ep-cloud">
      <h2>Save to cloud</h2>
      <p class="muted">Anyone with the code can load a copy. Overwriting the same code later needs the owner password.</p>
      <label>Owner password <span class="muted">(4–64 characters)</span>
        <input id="ep-cloud-password" type="password" maxlength="64" autocomplete="new-password" placeholder="Required" />
      </label>
      <label>Existing code <span class="muted">(blank = mint a new code)</span>
        <input id="ep-cloud-code" type="text" maxlength="12" placeholder="ABC123" />
      </label>
      ${cloud.error ? `<p class="error-text">${esc(cloud.error)}</p>` : ""}
      <div class="ep-toolbar">
        <button type="button" data-ep-cloud-save-confirm>Save</button>
        <button type="button" data-ep-cloud-cancel>Cancel</button>
      </div>
    </section>`;
}

function coopProblemText(problem) {
  switch (problem.code) {
    case "quirk":
      return `${kindLabel(problem.kind)} runs in quirk mode (one unit per device, points split evenly across the group).`;
    case "options":
      return `${kindLabel(problem.kind)} needs at least ${EPISODE_COOP_MIN_OPTIONS} options in coopertition mode (this one has ${problem.optionCount}).`;
    default:
      return "This question can't run in coopertition mode.";
  }
}

// Single episode-level coop marker. Details stay collapsed so the creator
// layout is unchanged for hosts who don't care about coop; main.js toggles
// the panels in place (no re-render, so typed fields survive).
function renderCoopPanel(ep, esc) {
  const report = episodeCoopReport(ep);
  const total = Array.isArray(ep.items) ? ep.items.length : 0;
  const problems = report.problems;
  const quirks = report.quirks || [];
  const count = problems.length;
  const quirkCount = quirks.length;
  const state = !total ? "empty" : count ? "warn" : "ok";
  const status = state === "ok"
    ? (quirkCount ? "Works in coop (quirk)" : "Works in coop")
    : state === "warn" ? "Won't work in coop" : "Coop check";
  const summary = state === "ok"
    ? (quirkCount
      ? `Every question can run in coop. ${quirkCount} use quirk mode (one unit per device, points split evenly).`
      : "Every question in this episode can run natively in coopertition mode.")
    : state === "warn"
      ? `${count} of ${total} question${total === 1 ? "" : "s"} won't work as written in coopertition mode.${quirkCount ? ` ${quirkCount} more run in quirk mode.` : ""}`
      : "Add questions to check whether the episode works in coopertition mode.";
  const problemsHtml = problems.map((p) => `<li><strong>Q${p.index + 1}</strong> — ${esc(coopProblemText(p))}</li>`).join("");
  const quirksHtml = quirks.map((p) => `<li><strong>Q${p.index + 1}</strong> — ${esc(coopProblemText(p))}</li>`).join("");
  return `
    <section class="card ep-sub ep-coop" data-ep-coop>
      <div class="ep-coop-head">
        <div>
          <span class="ep-coop-status ep-coop-${state}">${esc(status)}</span>
          <p class="muted ep-coop-summary">${esc(summary)}</p>
        </div>
        <div class="ep-toolbar ep-coop-actions">
          ${count ? `<button type="button" data-ep-coop-problems aria-expanded="false" aria-controls="ep-coop-problems">Show problems</button>` : ""}
          ${quirkCount ? `<button type="button" data-ep-coop-quirks aria-expanded="false" aria-controls="ep-coop-quirks">Show quirk mode</button>` : ""}
          <button type="button" data-ep-coop-learn aria-expanded="false" aria-controls="ep-coop-learn">Learn more</button>
        </div>
      </div>
      ${count ? `<div class="ep-coop-panel" id="ep-coop-problems" hidden>
        <h3>Coop problems</h3>
        <ul>${problemsHtml}</ul>
      </div>` : ""}
      ${quirkCount ? `<div class="ep-coop-panel" id="ep-coop-quirks" hidden>
        <h3>Quirk mode questions</h3>
        <p class="muted">These run with one unit per device. Earned points are split evenly across the device's sub-players.</p>
        <ul>${quirksHtml}</ul>
      </div>` : ""}
      <div class="ep-coop-panel" id="ep-coop-learn" hidden>
        <h3>How coopertition mode works</h3>
        <p>Up to 3 players share one device using the Q/B/P keys. Each player keeps their own score, and the host can show combined group totals.</p>
        <ul>
          <li>Multiple choice questions need at least ${EPISODE_COOP_MIN_OPTIONS} options; coop widens smaller ones automatically.</li>
          <li>Buttons, Text answer, Bingo, Wen Dit Happn, and Roadkill keep their native per-slot coop play.</li>
          <li>Fibbage, Dis or Dat, Quixort, and 4-Way run in quirk mode: one unit per device, points split evenly across the group.</li>
          <li>JACK scoring, screws, re-buzz, and shared-team scoring are disabled.</li>
        </ul>
      </div>
    </section>`;
}

export function renderCreatorScreen({ ep, selectedId, errors, importErrors, cloudEnabled, cloud = null, cloudError = null, esc }) {
  const d = ep.defaults || {};
  const selected = (ep.items || []).find((it) => it && it.id === selectedId) || null;
  // Effective choice layout for the edited question (override → default →
  // game default): drives ABXY vs numeric correct-option labels.
  const editLayout = selected?.overrides?.choiceLayout || d.choiceLayout || "diamond";
  const valid = (errors || []).length === 0 && (importErrors || []).length === 0;
  return `
  <main class="prejoin-layout ep-layout">
    <section class="card prejoin-panel ep-panel">
      <div class="prejoin-header">
        <button class="prejoin-back" data-prejoin-back type="button">Back</button>
        <div>
          <p class="prejoin-kicker">Episode creator</p>
          <h1>Build an episode</h1>
          <p class="muted">A playlist of questions you can load when hosting. Saved on this device until you export or share it.</p>
        </div>
      </div>

      <div class="ep-toolbar">
        <button type="button" data-ep-new>New</button>
        <button type="button" data-ep-import-btn>Import JSON</button>
        <input type="file" id="ep-import-file" accept="application/json,.json" hidden />
        <button type="button" data-ep-export>Export JSON</button>
        <button type="button" data-ep-cloud-save ${cloudEnabled ? "" : "disabled"}>Save to cloud</button>
        <button type="button" data-ep-cloud-load ${cloudEnabled ? "" : "disabled"}>Load by code</button>
        <span class="ep-status ${valid ? "is-valid" : "is-invalid"}">${valid ? `Valid — ${ep.items.length} question${ep.items.length === 1 ? "" : "s"}` : "Needs fixes"}</span>
      </div>
      ${!cloudEnabled && cloudError ? `<p class="muted ep-cloud-error">${esc(cloudError)} <button type="button" data-ep-cloud-retry>Retry</button></p>` : ""}

      ${renderErrorPanel(errors, importErrors, esc)}
      ${renderCloudPanel(cloud, esc)}
      ${renderCoopPanel(ep, esc)}

      <section class="card ep-sub">
        <h2>Episode details</h2>
        <div class="ep-grid2">
          <label>Title
            <input id="ep-title" type="text" maxlength="120" value="${esc(ep.meta?.title || "")}" placeholder="Friday night episode" />
          </label>
          <label>Author <span class="muted">(optional)</span>
            <input id="ep-author" type="text" maxlength="120" value="${esc(ep.meta?.author || "")}" placeholder="Host name" />
          </label>
        </div>
      </section>

      <section class="card ep-sub">
        <h2>Defaults for every question</h2>
        <p class="muted">Applied when the episode is attached; each question can override them (blank = game setting).</p>
        <div class="ep-grid2">
          <label>Scoring
            <select data-ep-harvest id="ep-default-scoring">${scoringOpts(d.scoringMode, "Game setting")}</select>
          </label>
          <label>Uniform points
            <input data-ep-harvest id="ep-default-points" type="number" min="1" step="1" value="${d.uniformPoints ?? ""}" placeholder="1000" />
          </label>
          <label>JACK multiplier
            <select data-ep-harvest id="ep-default-jack"><option value="" ${d.jackMultiplier === undefined ? "selected" : ""}>Game setting</option>${opts([1, 1.5, 2, 2.5, 3], d.jackMultiplier ?? "")}</select>
          </label>
          <label>Buzzers open (s, 0 = no timer)
            <input data-ep-harvest id="ep-default-time" type="number" min="0" max="600" step="1" value="${d.timeOpen ?? ""}" placeholder="20" />
          </label>
          <label>Max buzzes per option
            <input data-ep-harvest id="ep-default-maxbuzz" type="number" min="1" max="50" step="1" value="${d.maxBuzzesPerOption ?? ""}" placeholder="1" />
          </label>
          <label>Choice layout
            <select data-ep-harvest id="ep-default-layout"><option value="" ${!d.choiceLayout ? "selected" : ""}>Game setting</option>${opts(["diamond", "grid", "list"], d.choiceLayout ?? "")}</select>
          </label>
        </div>
        <div class="ep-checks">
          <label class="ep-check">
            <input data-ep-harvest id="ep-default-lock" type="checkbox" ${d.lockAfterBuzz ? "checked" : ""} />
            <span>Lock after buzz</span>
          </label>
          <label class="ep-check">
            <input data-ep-harvest id="ep-default-rebuzz" type="checkbox" ${d.rebuzzAllowed ? "checked" : ""} />
            <span>Allow re-buzz</span>
          </label>
          <label class="ep-check">
            <input data-ep-harvest id="ep-default-close" type="checkbox" ${d.closeBuzzersOnPointsGiven ? "checked" : ""} />
            <span>Close on points given</span>
          </label>
        </div>
      </section>

      <section class="card ep-sub">
        <h2>Questions (${ep.items.length})</h2>
        ${renderItemRows(ep, errors, esc)}
        <div class="ep-add">
          <select id="ep-add-kind" aria-label="Question type">
            ${EPISODE_KINDS.map((k) => `<option value="${k}">${esc(kindLabel(k))}</option>`).join("")}
          </select>
          <button type="button" data-ep-add>Add question</button>
        </div>
      </section>

      ${renderEditForm(selected, esc, editLayout)}
    </section>
  </main>`;
}

// Read every creator field currently in the DOM into a patch triple.
// Defensive: missing elements (hidden edit form, jsdom/harness) yield {}.
// Callers apply the patches via editor.js ops, then persist + re-render.
export function harvestCreatorFields(root) {
  const out = { meta: {}, defaults: {}, item: null, itemId: null };
  try {
    const q = (sel) => root?.querySelector?.(sel) || document.querySelector(sel);
    const val = (sel) => {
      const el = typeof sel === "string" ? q(sel) : sel;
      return el ? String(el.value ?? "") : null;
    };
    const checked = (sel) => Boolean(q(sel)?.checked);
    const numOrRaw = (sel) => {
      const v = val(sel);
      if (v === null || v === "") return null;
      const n = Number(v);
      return Number.isFinite(n) ? n : v;
    };
    const title = val("#ep-title");
    if (title !== null) out.meta.title = title;
    const author = val("#ep-author");
    if (author !== null) out.meta.author = author;
    const scoring = val("#ep-default-scoring");
    if (scoring !== null) out.defaults.scoringMode = scoring || null;
    if (q("#ep-default-points")) out.defaults.uniformPoints = numOrRaw("#ep-default-points");
    if (q("#ep-default-jack")) out.defaults.jackMultiplier = numOrRaw("#ep-default-jack");
    if (q("#ep-default-time")) out.defaults.timeOpen = numOrRaw("#ep-default-time");
    if (q("#ep-default-maxbuzz")) out.defaults.maxBuzzesPerOption = numOrRaw("#ep-default-maxbuzz");
    if (q("#ep-default-layout")) out.defaults.choiceLayout = val("#ep-default-layout") || null;
    if (q("#ep-default-lock")) out.defaults.lockAfterBuzz = checked("#ep-default-lock");
    if (q("#ep-default-rebuzz")) out.defaults.rebuzzAllowed = checked("#ep-default-rebuzz");
    if (q("#ep-default-close")) out.defaults.closeBuzzersOnPointsGiven = checked("#ep-default-close");

    // The open edit form is the only item with live fields; find which kind.
    const prompt = val("#ep-prompt");
    if (prompt === null) return out; // no edit form open
    const patch = { prompt };
    const answer = val("#ep-answer");
    if (answer !== null) patch.correctAnswer = answer;
    const truth = val("#ep-truth");
    if (truth !== null) patch.truth = truth;
    const word = val("#ep-word");
    if (word !== null) patch.word = word;
    // Answer rounds: read every rendered row (validator flags blanks).
    if (q("#ep-rd-answer-0") || q("#ep-rd-prompt-0")) {
      const rounds = [];
      for (let k = 0; ; k++) {
        if (!q(`#ep-rd-answer-${k}`) && !q(`#ep-rd-prompt-${k}`)) break;
        rounds.push({
          prompt: val(`#ep-rd-prompt-${k}`) || "",
          answer: val(`#ep-rd-answer-${k}`) || "",
        });
        if (k > 20) break;
      }
      patch.rounds = rounds;
    }
    const dis = val("#ep-dislabel");
    if (dis !== null) patch.disLabel = dis;
    const dat = val("#ep-datlabel");
    if (dat !== null) patch.datLabel = dat;
    if (q("#ep-optcount")) {
      patch.optionCount = numOrRaw("#ep-optcount");
      const picked = [];
      try {
        root?.querySelectorAll?.('input[id^="ep-correct-"]:checked')?.forEach?.((el) => picked.push(Number(el.value)));
      } catch {}
      if (!picked.length) {
        try {
          document.querySelectorAll('input[id^="ep-correct-"]:checked').forEach((el) => picked.push(Number(el.value)));
        } catch {}
      }
      patch.correctOptions = picked;
      // Option labels normalized to the selected count (trim on shrink, pad
      // on grow); all-blank collapses to [] which validates as absent.
      const labelCount = Number(patch.optionCount) || 0;
      if (labelCount > 0) {
        const names = [];
        for (let k = 1; k <= labelCount; k++) {
          if (!q(`#ep-optlabel-${k}`)) break;
          names.push(String(val(`#ep-optlabel-${k}`) || "").trim());
        }
        if (names.length) patch.options = names.every((s) => !s) ? [] : names;
      }
    }
    if (q("#ep-lietime")) patch.lieTimeSec = numOrRaw("#ep-lietime");
    if (q("#ep-votetime")) patch.voteTimeSec = numOrRaw("#ep-votetime");
    if (q("#ep-mult")) patch.multiplier = numOrRaw("#ep-mult");
    const dod = [];
    let hasDod = false;
    for (let k = 0; k < EPISODE_DISORDAT_COUNT; k++) {
      if (!q(`#ep-dod-${k}`)) continue;
      hasDod = true;
      dod.push(String(val(`#ep-dod-${k}`) || "dis").toLowerCase());
    }
    if (hasDod) patch.answers = dod;
    const dodQ = [];
    let hasDodQ = false;
    for (let k = 0; k < EPISODE_DISORDAT_COUNT; k++) {
      if (!q(`#ep-dod-q-${k}`)) continue;
      hasDodQ = true;
      dodQ.push(val(`#ep-dod-q-${k}`) || "");
    }
    if (hasDodQ) patch.questions = dodQ;
    const splitList = (raw) => String(raw || "").split(",").map((s) => s.trim()).filter(Boolean);
    const rkRounds = [];
    let hasRk = false;
    for (let k = 0; q(`#ep-rk-a-${k}`); k++) {
      hasRk = true;
      rkRounds.push({
        clues: [val(`#ep-rk-a-${k}`) || "", val(`#ep-rk-b-${k}`) || ""],
        answer: val(`#ep-rk-ans-${k}`) || "",
        decoys: splitList(val(`#ep-rk-dec-${k}`)),
      });
    }
    if (hasRk) {
      patch.rounds = rkRounds;
      if (q("#ep-rk-shared")) patch.decoys = splitList(val("#ep-rk-shared"));
      if (q("#ep-rk-correct")) {
        const v = numOrRaw("#ep-rk-correct");
        if (v !== null) patch.correctPoints = v;
      }
      if (q("#ep-rk-penalty")) {
        const v = numOrRaw("#ep-rk-penalty");
        if (v !== null) patch.penaltyPoints = v;
      }
      if (q("#ep-rk-finale-answer")) {
        const answer = String(val("#ep-rk-finale-answer") || "").trim();
        patch.finale = answer
          ? { answer, decoys: splitList(val("#ep-rk-finale-decoys")) }
          : null;
      }
    }
    // Four-way: fixed options + rounds with category, rotating option, correct picks
    const fwFixed = [];
    let hasFw = false;
    for (let k = 0; k < EPISODE_FOURWAY_FIXED_OPTIONS; k++) {
      if (!q(`#ep-fw-fixed-${k}`)) continue;
      hasFw = true;
      fwFixed.push(val(`#ep-fw-fixed-${k}`) || "");
    }
    if (hasFw) patch.fixedOptions = fwFixed;
    const fwRounds = [];
    for (let k = 0; q(`#ep-fw-cat-${k}`); k++) {
      const correct = [];
      for (let c = 0; c < EPISODE_FOURWAY_TOTAL_OPTIONS; c++) {
        if (q(`#ep-fw-correct-${k}-${c}`)?.checked) correct.push(c);
      }
      fwRounds.push({
        category: val(`#ep-fw-cat-${k}`) || "",
        rotatingOption: val(`#ep-fw-rot-${k}`) || "",
        correct,
      });
    }
    if (fwRounds.length) patch.rounds = fwRounds;
    if (q("#ep-fw-correct")) {
      const v = numOrRaw("#ep-fw-correct");
      if (v !== null) patch.correctPoints = v;
    }
    if (q("#ep-fw-penalty")) {
      const v = numOrRaw("#ep-fw-penalty");
      if (v !== null) patch.penaltyPoints = v;
    }
    const qxItems = [];
    let hasQx = false;
    for (let k = 0; k < 9; k++) {
      if (!q(`#ep-qx-item-${k}`)) continue;
      hasQx = true;
      qxItems.push(val(`#ep-qx-item-${k}`) || "");
    }
    if (hasQx) patch.items = qxItems;
    const qxTrash = [];
    let hasTrash = false;
    for (let k = 0; k < 3; k++) {
      if (!q(`#ep-qx-trash-${k}`)) continue;
      hasTrash = true;
      qxTrash.push(val(`#ep-qx-trash-${k}`) || "");
    }
    if (hasTrash) patch.trash = qxTrash;
    if (q("#ep-qx-mult")) patch.multiplier = numOrRaw("#ep-qx-mult");
    if (q("#ep-qx-block")) patch.blockSec = numOrRaw("#ep-qx-block");
    if (q("#ep-ov-scoring")) {
      // Overrides are sparse: only set keys carry values, blank falls back
      // to the episode default (stripped to absent by the normalizer).
      const o = {};
      const tri = (sel) => {
        const v = val(sel);
        if (v === "true") return true;
        if (v === "false") return false;
        return undefined;
      };
      const num = (sel) => {
        const v = val(sel);
        if (v === null || v === "") return undefined;
        const n = Number(v);
        return Number.isFinite(n) ? n : v;
      };
      const str = (sel) => {
        const v = val(sel);
        return v ? v : undefined;
      };
      const put = (k, v) => { if (v !== undefined) o[k] = v; };
      put("scoringMode", str("#ep-ov-scoring"));
      put("uniformPoints", num("#ep-ov-points"));
      put("jackMultiplier", num("#ep-ov-jack"));
      put("timeOpen", num("#ep-ov-time"));
      put("maxBuzzesPerOption", num("#ep-ov-maxbuzz"));
      put("choiceLayout", str("#ep-ov-layout"));
      put("lockAfterBuzz", tri("#ep-ov-lock"));
      put("rebuzzAllowed", tri("#ep-ov-rebuzz"));
      put("closeBuzzersOnPointsGiven", tri("#ep-ov-close"));
      patch.overrides = o;
    }
    out.item = patch;
  } catch {}
  return out;
}
