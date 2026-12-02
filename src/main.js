// =============================================================================
// Instant Buzzers — a multiplayer buzzer system built on PlayroomKit
// =============================================================================

import "./style.css";
import { RPC, getParticipants, getRoomCode, getState, insertCoin, isHost, me, setState } from "playroomkit";
import SNARK from "./snark.json";
import { scheduleRender, renderImmediate, initRenderer, delegate, getApp, computeAudienceTimerFrozenCs, showToast, trackScoreSnapshot, applyScoreDeltas, startSmoothTimer, transitionMount } from "./render.js";
import {
  addItem as epAddItem,
  deleteItem as epDeleteItem,
  duplicateItem as epDuplicateItem,
  exportFileName as epExportFileName,
  exportText as epExportText,
  isBlankEpisode as epIsBlankEpisode,
  loadDraft as epLoadDraft,
  moveItem as epMoveItem,
  newDraft as epNewDraft,
  parseImportText as epParseImportText,
  persistDraft as epPersistDraft,
  updateDefaults as epUpdateDefaults,
  updateItem as epUpdateItem,
  updateMeta as epUpdateMeta,
} from "./episodes/editor.js";
import { harvestCreatorFields, kindLabel as epKindLabel, episodeOptionLabel as epOptionLabel, renderCreatorScreen } from "./episodes/ui.js";
import { EPISODE_BINGO_MAX_ROUNDS as EP_MAX_BINGO_ROUNDS, EPISODE_WEN_MAX_ROUNDS as EP_MAX_WEN_ROUNDS, EPISODE_ROADKILL_MAX_ROUNDS as EP_MAX_ROADKILL_ROUNDS, EPISODE_FOURWAY_MAX_ROUNDS as EP_MAX_FOURWAY_ROUNDS, EPISODE_ROADKILL_DEFAULT_CORRECT, EPISODE_ROADKILL_DEFAULT_PENALTY, EPISODE_ROADKILL_WORD_MAX, EPISODE_KINDS as EP_CREATOR_KINDS, effectiveItemSettings as epEffectiveSettings, validateEpisode as epValidateEpisode, isBetaKind as epIsBetaKind } from "./episodes/schema.js";
import { episodeCloudDiagnosis as epCloudDiagnosis, isEpisodeCloudEnabled, loadEpisode as epCloudLoad, overwriteEpisode as epCloudOverwrite, saveEpisode as epCloudSave } from "./episodes/api.js";
import {
  RESULTS_KIND as RESULTS_KIND_CONST,
  RESULTS_SCHEMA_VERSION as RESULTS_SCHEMA_VERSION_CONST,
  RESULTS_MAX_BODY_BYTES as RESULTS_MAX_BODY_BYTES_CONST,
  RESULTS_TOO_LARGE_REASON as RESULTS_TOO_LARGE_REASON_CONST,
  normalizeResultFile as normalizeResultFileFn,
  validateResultFile as validateResultFileFn,
} from "./results/schema.js";
import { loadResult as cloudLoadResult, saveResult as cloudSaveResult } from "./results/api.js";

// =============================================================================
// Default game configuration — merged with live PlayroomKit state
// =============================================================================
const DEFAULT_SETTINGS = {
  timeOpen: 20,
  lockAfterBuzz: false,
  rebuzzAllowed: false,
  maxBuzzesPerOption: 1,
  closeBuzzersOnPointsGiven: false,
  showScoresToPlayers: false,
  showScoresToAudience: true,
  uiAnimationsEnabled: true,
  inputMode: "buttons",
  optionCount: 4,
  choiceLayout: "diamond",
  disabledOptions: [],
  disabledPlayerIds: [],
  kickedPlayerIds: [],
  screwBlockedPlayerIds: [],
  scoringMode: "uniform",
  uniformPoints: 1000,
  jackMultiplier: 1,
  allowScrewing: false,
  screwMode: "all",
  reopenBuzzersAfterScrew: false,
  screwTimerSec: 5,
  screwBonus: 1000,
  screwAutoStart: true,
  valueSelectionMethod: "standard",
  rouletteMode: "additive",
  rouletteTopAmount: 1000,
  rouletteSinglePlayerTarget: "random",
  teamModeEnabled: false,
  teamScoringMode: "alliance",
  coopertitionEnabled: false,
  coopAllowEdit: false,
  allianceScoringFairnessEnabled: true,
  disabledCoopSlots: [],
  bingoAlternateViewers: false,
  bingoLessRandom: true,
  bingoAllowMultipleCorrect: true,
  snarkMode: "off",
  disOrDatTimedSeconds: 30,
  quixortAudienceLive: false,
  fYouEasterEggEnabled: true,
  // Per-mode avatar image namespace. When set, avatar paths are prefixed
  // with "/${namespace}" so each minigame mode can have its own image set.
  // E.g. set to "avatars" to use /public/avatars/1.png, /public/avatars/1-buzz.*, etc.
  // Default "" keeps the existing flat /public layout.
  coopImageNamespace: "avatars",
  // Image namespace for when a text question has "gibberish question" in the name.
  // When set, avatar paths are prefixed with "/${namespace}" enabling a separate
  // image set for this specific scenario. Default "" keeps the existing layout.
  gibberishQuestionNamespace: "",
};

const TEAM_COLORS = ["red", "blue", "green", "purple", "gray", "orange", "pink", "brown", "cyan", "lime"];

// =============================================================================
// Round state machine: IDLE -> OPEN -> LOCKED/ROULETTE -> CLOSED -> IDLE
// =============================================================================
const ROUND_STATUSES = {
  IDLE: "idle",
  OPEN: "open",
  ROULETTE: "roulette",
  LOCKED: "locked",
  CLOSED: "closed",
};

const BINGO_ITEM_CHANGE_INTERVAL_MS = 750;
const BINGO_RENDER_INTERVAL_MS = 50;
const BINGO_CORRECT_POINTS = 500;
const BINGO_INCORRECT_POINTS = -500;
const WEN_DIT_HAPN_ITEMS = ["Before", "Never", "After"];

// Roadkill (The Ride): two top clues, a connector word streaming through the
// middle. Episode-creator exclusive; host drives the stream from its own panel.
const ROADKILL_WORD_INTERVAL_MS = 800;
const ROADKILL_REVEAL_MS = 2000;
const ROADKILL_RENDER_INTERVAL_MS = 50;
const ROADKILL_STALE_SEQ_GRACE_MS = 600;

const DIS_OR_DAT_QUESTION_COUNT = 7;
const DIS_OR_DAT_CORRECT_POINTS = 300;
const DIS_OR_DAT_TIMED_SECONDS = 30;
const DIS_OR_DAT_REVEAL_MS = 150;
const DIS_OR_DAT_BONUS_MIN_CORRECT = 5;
const DIS_OR_DAT_BONUS_MAX_TIMED_SECONDS = 30;
const DIS_OR_DAT_TIMED_OPTIONS = [0, 30, 40, 60, 90];

const FIBBAGE_TIMES = [0, 30, 45, 60];
const FIBBAGE_LIE_TIMES = [0, 30, 45, 60, 90];
const FIBBAGE_FOOL_POINTS = 500;
const FIBBAGE_TRUTH_POINTS = 1000;
const FIBBAGE_MAX_MULT = 5;

const QUIXORT_MIN_ITEMS = 4;
const QUIXORT_MAX_ITEMS = 9;
const QUIXORT_MAX_TRASH = 3;
const QUIXORT_MAX_TEXT = 120;
const QUIXORT_POINTS_EXACT = 1000;
const QUIXORT_POINTS_TRASH = 250;
const QUIXORT_BONUS_TRASH_ALL = 250;
const QUIXORT_PENALTY_MISCLASS = 500;
const QUIXORT_BONUS_CLEAN = 1500;
const QUIXORT_MAX_MULT = 5;
const QUIXORT_BLOCK_SECONDS_OPTIONS = [0, 15, 20, 30, 45, 60];

const TIME_OPEN_OPTIONS = [0, 10, 15, 20, 30, 45, 60, 90, 120];

const VALUE_OPTIONS = Array.from({ length: 20 }, (_, index) => (index + 1) * 500);

const app = document.querySelector("#app") || document.getElementById("app");
const NAME_KEY = "buzzer_player_name";
const DEVICE_ID_KEY = "buzzer_device_id";
let gameLaunched = false;
let clientMode = "player";
let buzzNotice = "";
let buzzNoticeTs = 0;
// Spam-click guard for buzzer sends (client-side only, never shared state).
// The buzzer buttons stay enabled until the host's round update round-trips
// back, so rapid taps used to fire one RPC per tap — the 2nd+ would bounce
// off the host (or worse, double-toast). While a buzz RPC is in flight, and
// briefly after an accepted buzz, extra taps are swallowed locally.
// Only applies when re-buzz is off: with re-buzz on every tap is a legit
// response and everything is sent untouched.
let buzzSendInFlight = false;
let buzzLastSuccessAt = 0;
let buzzLastSuccessKey = "";
let buzzLastSuccessRound = null;
// Cross-button spam window after an accepted buzz (ms). Same-payload repeats
// are locked for the whole round; a *different* payload within this window is
// near-certainly spam (the host would reject it — already buzzed). Coop
// devices are exempt from the cross-payload window so a fast buzz-in →
// option-pick sequence (different payloads by design) is never swallowed.
const BUZZ_SPAM_WINDOW_MS = 800;
let lastUiSignature = "";
let prejoinMode = "landing";
let rouletteAnimationInterval = null;
let rouletteKeydownBound = false;
let fYouEasterEggUnlocked = false;
let hostPrejoinTeamSetting = "off";
let hostPrejoinCoopSetting = false;
let hostPrejoinEpisodeEnabled = false;
// Episode creator is pre-launch and local-only: the draft never enters
// PlayroomKit state, so one screen's editing never mirrors to another.
let episodeDraft = null;
let creatorSelectedId = null;
let creatorImportErrors = [];
let episodeCloudEnabled = false;
let episodeCloudError = "";
let cloudView = null;
// Result reviewer + results cloud (all local-only, never shared state):
// reviewerData holds the parsed payload, reviewerError the last import/load
// problem. resultsCloudCode/ExpiresAt track the last successful cloud save.
let reviewerData = null;
let reviewerError = "";
let reviewerFileName = "";
let reviewerCodeInput = "";
let reviewerExpiresAt = null;
let resultsCloudCode = "";
let resultsCloudExpiresAt = null;
let resultsCloudBusy = false;
// Episode runtime (host-local only, never mirrored): pendingEpisode is picked
// on the host prejoin form, attachedEpisode is consumed once by
// ensureHostInit, activeEpisode/episodeIndex drive the host runner card. The
// loaded prompt is the only part that goes shared (episodePrompt broadcast).
let pendingEpisode = null;
let attachedEpisode = null;
let activeEpisode = null;
let episodeIndex = 0;
// Sub-position inside a cycling question's answer rounds (bingo letter
// collection; Wen collects nothing). Reset on every load/step/attach/end;
// the letter nav below moves it without wiping bingo collected progress.
let episodeLetterIndex = 0;
// Episode setting locks (host-local, never mirrored): keys currently managed
// by the loaded question (episode defaults + its overrides). Set on load,
// cleared on end/attach. setHostSetting refuses locked keys unless the
// runner itself is applying (episodeSettingsBypass).
let episodeLockedKeys = [];
let episodeSettingsBypass = false;
let bingoCycleInterval = null;
let bingoCycleQueue = [];
let lastBingoRenderKey = "";
let lastRoadkillRenderKey = "";
let audienceTimerFrozenCs = null;
let disOrDatRevealUntil = 0;
let lastAudienceParticipantCount = 0;
let audienceJoinRefreshTimeout = null;
let coopKeydownBound = false;
let normalBuzzerKeydownBound = false;
let bingoSpaceKeydownBound = false;
let quixortKeydownBound = false;
let roadkillKeydownBound = false;
// 4-Way multi-select is client-local until Submit (shared responses only hold
// committed answers). Keyed by track+round so advancing rounds starts clean.
let fourwayLocalSelection = { trackKey: "", round: -1, selected: [] };
// Quixort trash two-tap confirm is client-local UI state (never shared —
// one screen arming trash must not arm every screen). Keyed by
// `${trackKey}:${deckPos}` so a new block auto-disarms a stale arm.
let quixortTrashArmedKey = null;
let coopTextSlot = 0;
let coopEditing = false;
// Room-code modal is module-local UI state (never shared PlayroomKit state —
// every screen decides for itself whether the popup is open).
let roomCodeModalOpen = false;
let roomCodeModalAutoDismissed = false;
// Roll-credits broadcast: shared `credits` state (host-written) drives the
// overlay on every screen; everything below is module-local UI state only.
// creditsText holds the fetched credits.txt body for the current startedAt.
let creditsText = null;
let creditsTextFor = 0;
let creditsFetchFailed = false;
let creditsFetchInFlight = false;
let creditsDismissedAt = null;
const COOP_COUNT_KEY = "buzzer_coop_count";
const COOP_NAMES_KEY = "buzzer_coop_names";
const PRODUCER_PASSWORD_KEY = "buzzer_producer_password";
// Producer password is host-local only (never shared PlayroomKit state —
// room state is synced to every client, so broadcasting it leaks the code).
// Persisted in localStorage so a same-device host reload keeps the code;
// a new host device generates a fresh one.
let hostProducerPassword = "";
// Host prune grace (module-local, never shared): ensureHostInit runs every
// second off a single getParticipants() snapshot, and a transient gap (WiFi
// blip, Playroom eventual-consistency, backgrounded host tab) used to
// permanently delete that player's scores + custom name on the very next
// tick. departedPresenceCounts tracks consecutive ticks each known device id
// has been absent; only ids absent for HOST_PRUNE_GRACE_TICKS straight are
// eligible for pruning. lastPruneRosterSize detects partial-list snapshots
// (roster halving in one tick) so a bad snapshot prunes nothing at all.
const HOST_PRUNE_GRACE_TICKS = 5;
// Slow-rejoin retention for identity state: a device that reboots or drops
// for minutes (past the 5-tick flow prune) must still find its scores, name
// and roster waiting when it links back with the same device key. Only a
// rejoin-migration or an explicit host reset clears these sooner.
const HOST_RETAIN_TICKS = 300;
// Cap for the deviceLinks map (pid -> key hash). Link entries are never
// absence-pruned (a late rejoin still needs its hash group); the cap bounds
// pathological churn instead.
const DEVICE_LINKS_CAP = 500;
const departedPresenceCounts = new Map();
let lastPruneRosterSize = null;

const F_YOU_EASTER_EGG_H2 = "Congratulations! You typed F*** You!";

// =============================================================================
// Utility helpers
// =============================================================================
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const now = () => Date.now();
const escapeHtml = (value) =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");

// =============================================================================
// Safe state accessors — return a fallback when PlayroomKit state is null
// =============================================================================
function getSafeState(key, fallback) {
  const value = getState(key);
  return value === undefined || value === null ? fallback : value;
}

// =============================================================================
// Answer normalization for case-insensitive comparison
// =============================================================================
function normalizeAnswerForCompare(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function isFYouEasterEggAnswer(answerText) {
  return normalizeAnswerForCompare(answerText) === "fuck you";
}

function isFYouCorrectAnswer(round) {
  return normalizeAnswerForCompare(round?.correctAnswer) === "fuck you";
}

function setBuzzNotice(message) {
  buzzNotice = String(message || "");
  buzzNoticeTs = now();
  // Feature 1: also surface as toast (limit 3 handled in render.js)
  try { if (message) showToast(message, { ttlMs: 3500, variant: "info" }); } catch {}
}

function getRecentBuzzNotice(maxAgeMs = 4000) {
  if (!buzzNotice) {
    return "";
  }
  if (now() - buzzNoticeTs > maxAgeMs) {
    return "";
  }
  return buzzNotice;
}

// =============================================================================
// Returns all non-display participants, sorted by ID
// =============================================================================
function currentParticipants() {
  const participants = Object.values(getParticipants() || {}).filter((player) => {
    const mode = player?.getState?.("clientMode");
    return mode !== "display" && mode !== "tablet_timer" && player?.getState?.("isAudienceDisplay") !== true;
  });
  return participants.sort((a, b) => a.id.localeCompare(b.id));
}

// =============================================================================
// True when the local client is an audience/projection display
// =============================================================================
function isAudienceDisplayClient() {
  return clientMode === "display" || clientMode === "tablet_timer" || me()?.getState?.("clientMode") === "display" || me()?.getState?.("clientMode") === "tablet_timer";
}

// =============================================================================
// Read a player's display name (host rename override, custom override or profile name)
// =============================================================================
function getCustomNames() {
  const names = getSafeState("customNames", {});
  return names && typeof names === "object" ? names : {};
}

function getPlayerName(player) {
  const pid = player?.id;
  if (typeof pid === "string" && pid) {
    try {
      const override = getCustomNames()?.[pid];
      if (typeof override === "string" && override.trim()) {
        return override.trim().slice(0, 32);
      }
    } catch {}
  }
  const custom = player?.getState?.("displayName");
  if (typeof custom === "string" && custom.trim()) {
    return custom.trim();
  }
  return player?.getProfile?.()?.name || "Player";
}

// =============================================================================
// Game state accessors — merge defaults with live PlayroomKit state
// =============================================================================
function getSettings() {
  return { ...DEFAULT_SETTINGS, ...getSafeState("settings", {}) };
}

// =============================================================================
// Snark mode — swaps player-facing strings for snarky variants from snark.json.
// Section keys are dot-paths like "player.buzzer.buzzSent" (screen.group.section).
// Strings rendered on a single screen live under that screen; strings reused
// across screens live once under the "shared" screen and are found by fallback.
// When snark is off, returns the fallback immediately (with token replacement).
// Otherwise, falls back through snark2 → snark1 → en → fallback.
// {token} placeholders are always replaced with the vars object.
// =============================================================================
function getSnark(section, fallbackEn = "", vars = {}) {
  const mode = getSettings().snarkMode;
  if (mode === "off") {
    return fallbackEn.replace(/\{(\w+)\}/g, (match, key) => (key in vars ? escapeHtml(String(vars[key])) : match));
  }
  const [screen, group, ...rest] = section.split(".");
  const key = rest.join(".");
  let entry = SNARK[screen]?.[group]?.[key];
  if (!entry && screen !== "shared") {
    entry = SNARK.shared?.[group]?.[key];
  }
  const candidates = [entry?.snark2, entry?.snark1, entry?.en];
  const startIndex = mode === "2" ? 0 : 1;
  let out = "";
  for (let i = startIndex; i < candidates.length; i++) {
    if (typeof candidates[i] === "string" && candidates[i].trim()) {
      out = candidates[i];
      break;
    }
  }
  if (!out) {
    out = fallbackEn;
  }
  return out.replace(/\{(\w+)\}/g, (match, key) => (key in vars ? escapeHtml(String(vars[key])) : match));
}

function getTeamAssignments() {
  return getSafeState("teamAssignments", {});
}

function freshTeamSelect() {
  return {
    active: false,
    enabledTeams: [...TEAM_COLORS],
    locked: false,
    maxPerTeam: 0,
  };
}

function getTeamSelect() {
  return getSafeState("teamSelect", freshTeamSelect());
}

function isTeamSelectActive() {
  return getTeamSelect()?.active;
}

// Prune stale/deleted players from team assignment map
function normalizeTeamAssignments(assignments, players, controllerId) {
  const producerIds = getSafeState("producerIds", []);
  const validIds = new Set(players.map((player) => player.id).filter((id) => id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(id))));
  const normalized = {};
  Object.entries(assignments || {}).forEach(([playerId, teamColor]) => {
    if (validIds.has(playerId) && TEAM_COLORS.includes(String(teamColor))) {
      normalized[playerId] = String(teamColor);
    }
  });
  return normalized;
}

function getPlayerTeamColor(playerId, assignments = getTeamAssignments()) {
  const teamColor = assignments?.[playerId];
  return TEAM_COLORS.includes(teamColor) ? teamColor : null;
}

function getTeamScoreKey(teamColor) {
  return `team:${teamColor}`;
}

function getScoreKeyForPlayer(playerId, settings = getSettings(), assignments = getTeamAssignments()) {
  if (!settings.teamModeEnabled || settings.teamScoringMode !== "shared") {
    return playerId;
  }
  const teamColor = getPlayerTeamColor(playerId, assignments);
  return teamColor ? getTeamScoreKey(teamColor) : playerId;
}

// Shared key for special-question state (bingo tiles, disordat responses).
// In shared team mode every team member shares one track; otherwise per-player.
function getTeamTrackKey(playerId, settings = getSettings(), assignments = getTeamAssignments()) {
  if (!settings.teamModeEnabled || settings.teamScoringMode !== "shared") {
    return playerId;
  }
  return getPlayerTeamColor(playerId, assignments) || playerId;
}

// When bingoAlternateViewers is on in shared team mode, the lit letter is only
// visible to one teammate per cycle. Which teammate is determined deterministically
// from the shared state (same result on every client) via the cycling slot counter.
function isBingoActiveViewer(bingo, litSlot, playerId, settings, assignments) {
  if (!settings.bingoAlternateViewers) return true;
  if (!settings.teamModeEnabled || settings.teamScoringMode !== "shared") return true;
  const teamColor = getPlayerTeamColor(playerId, assignments);
  if (!teamColor) return true;
  const memberIds = getTeamMembers(teamColor, currentParticipants(), assignments).map((m) => m.id).sort();
  const myIndex = memberIds.indexOf(playerId);
  const teamSize = memberIds.length;
  if (myIndex < 0 || teamSize <= 1) return true;
  return (Math.floor(litSlot || 0) % teamSize) === myIndex;
}

function getTeamMembers(teamColor, players = currentParticipants(), assignments = getTeamAssignments()) {
  if (!teamColor) {
    return [];
  }
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const kicked = new Set(getSettings().kickedPlayerIds || []);
  return players.filter((player) => player.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(player.id)) && !kicked.has(player.id) && assignments[player.id] === teamColor);
}

// Alliance teammate strip: team mode on with per-player scoring (not shared,
// not coop). Members see each other's scores on their own player screens when
// the global player scoreboard is hidden.
function isAllianceTeammatesMode(settings = getSettings()) {
  if (isCoopMode(settings)) return false;
  if (!settings.teamModeEnabled) return false;
  return settings.teamScoringMode !== "shared";
}

// First-seen sequence per pid (host-assigned in ensureHostInit) for
// join-ordered strips: earliest-joined teammate skates as 1, then 2, 3.
function getJoinOrder() {
  const j = getSafeState("joinOrder", {});
  return j && typeof j === "object" ? j : {};
}
function compareJoinOrder(aId, bId) {
  const order = getJoinOrder();
  const sa = Number(order[aId]);
  const sb = Number(order[bId]);
  const va = Number.isFinite(sa) ? sa : Infinity;
  const vb = Number.isFinite(sb) ? sb : Infinity;
  if (va !== vb) return va - vb;
  return String(aId).localeCompare(String(bId));
}

function hasUnassignedTeamPlayers(settings = getSettings(), players = currentParticipants(), assignments = getTeamAssignments()) {
  if (!settings.teamModeEnabled) {
    return false;
  }
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const activePlayers = players.filter((player) => player.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(player.id)));
  return activePlayers.some((player) => !getPlayerTeamColor(player.id, assignments));
}

function getAllBuzzedTeamMemberIds(playerId, players, assignments) {
  const teamColor = getPlayerTeamColor(playerId, assignments);
  if (!teamColor) {
    return [playerId];
  }
  return getTeamMembers(teamColor, players, assignments).map((player) => player.id);
}

// =============================================================================
// Coopertition mode — up to 3 sub-players per device, each with their own
// score key (coop:{deviceId}:{slot}). 1-slot devices keep the legacy pid key.
// =============================================================================
function isCoopMode(settings = getSettings()) {
  return Boolean(settings.coopertitionEnabled);
}

function getCoopRosters() {
  return getSafeState("coopRosters", {});
}

function getCoopRoster(deviceId) {
  const rosters = getCoopRosters();
  const roster = rosters?.[deviceId];
  if (!roster || !Array.isArray(roster.slots)) return null;
  return roster;
}

function getMyCoopRoster() {
  const self = me();
  if (!self?.id) return null;
  return getCoopRoster(self.id);
}

function getCoopSlotCount(deviceId) {
  const roster = getCoopRoster(deviceId);
  if (!roster) return 1;
  return clamp(roster.slots.length, 1, 3);
}

function getCoopGroupName(deviceId, fallback = "") {
  const roster = getCoopRoster(deviceId);
  const group = roster?.group;
  if (typeof group === "string" && group.trim()) return group.trim();
  return fallback;
}

// Individual sub-player name. Single-slot devices just use the group name.
function getCoopSlotName(deviceId, slot, fallbackGroup = "") {
  const count = getCoopSlotCount(deviceId);
  const group = getCoopGroupName(deviceId, fallbackGroup);
  if (count <= 1) return group || fallbackGroup || "Player 1";
  const roster = getCoopRoster(deviceId);
  const name = roster?.slots?.[slot];
  if (typeof name === "string" && name.trim()) return name.trim();
  return `Player ${slot + 1}`;
}

function getCoopScoreKey(deviceId, slot) {
  if (getCoopSlotCount(deviceId) <= 1 && slot === 0) return deviceId;
  return `coop:${deviceId}:${slot}`;
}

function isCoopScoreKey(key) {
  return typeof key === "string" && key.startsWith("coop:");
}

function parseCoopScoreKey(key) {
  if (!isCoopScoreKey(key)) return null;
  const rest = key.slice("coop:".length);
  const sep = rest.lastIndexOf(":");
  if (sep < 0) return null;
  const deviceId = rest.slice(0, sep);
  const slot = Number(rest.slice(sep + 1));
  if (!deviceId || !Number.isInteger(slot) || slot < 0 || slot > 2) return null;
  return { deviceId, slot };
}

// A score key whose slot no longer exists on the device (device shrank).
// Its points stay on the board (frozen) but it can never buzz again.
function isCoopSlotFrozen(deviceId, slot) {
  if (!isCoopMode()) return false;
  const count = getCoopSlotCount(deviceId);
  return slot >= count;
}

function getCoopGroupTotal(deviceId, scores = getScores()) {
  const count = getCoopSlotCount(deviceId);
  let total = 0;
  for (let slot = 0; slot < 3; slot++) {
    const key = slot < count ? getCoopScoreKey(deviceId, slot) : `coop:${deviceId}:${slot}`;
    total += Number(scores[key] || 0);
  }
  return total;
}

function getCoopMoods() {
  return getSafeState("coopMoods", {});
}

function normalizeDisabledCoopSlots(disabledSlots, players) {
  const validDevices = new Set(players.map((p) => p.id));
  return [...new Set((disabledSlots || []).filter((key) => {
    const parsed = parseCoopScoreKey(key);
    return parsed && validDevices.has(parsed.deviceId);
  }))];
}

function isCoopSlotMuted(settings, deviceId, slot) {
  const key = `coop:${deviceId}:${slot}`;
  const list = normalizeDisabledCoopSlots(settings.disabledCoopSlots, currentParticipants());
  return list.includes(key);
}

// Score key for a device slot in any mode: coop key when coop is on,
// otherwise the legacy team/player mapping.
function getScoreKeyForSlot(deviceId, slot, settings = getSettings(), assignments = getTeamAssignments()) {
  if (isCoopMode(settings)) return getCoopScoreKey(deviceId, slot);
  return getScoreKeyForPlayer(deviceId, settings, assignments);
}

// Track key for bingo/disordat responses. Shared-team mode is blocked in
// coop, so coop tracks are always per-slot.
function getCoopTrackKey(deviceId, slot, settings = getSettings(), assignments = getTeamAssignments()) {
  if (isCoopMode(settings)) return getCoopScoreKey(deviceId, slot);
  return getTeamTrackKey(deviceId, settings, assignments);
}

// Score keys that carry a coop face: slot keys, plus pid keys of rostered
// 1-slot devices (they use the slot-1 avatar).
function isCoopMoodKey(entryScoreKey, playerId) {
  if (isCoopScoreKey(entryScoreKey)) return true;
  return Boolean(playerId && getCoopRoster(playerId));
}

// Display name of the slot currently holding Jeopardy control ("").
function getCoopControlName(round) {
  const parsed = parseCoopScoreKey(round?.coopControl);
  if (!parsed) return "";
  return getCoopSlotName(parsed.deviceId, parsed.slot);
}

// Q/B/P keyboard mapping (buzz-in only): 2 players -> Q,P. 3 players -> Q,B,P.
// Options are picked from each slot's own cluster after control is claimed.
function getCoopSlotForCode(code, slotCount) {
  if (slotCount <= 1) return 0;
  if (slotCount === 2) {
    if (code === "KeyQ") return 0;
    if (code === "KeyP") return 1;
    return null;
  }
  if (code === "KeyQ") return 0;
  if (code === "KeyB") return 1;
  if (code === "KeyP") return 2;
  return null;
}

// Keyboard option maps. Keyed by `event.code` (physical position) so the
// mapping survives shift state and non-US layouts. Dots below are option
// numbers, matching the number printed on each buzzer button.
const DIAMOND_KEY_OPTIONS = {
  KeyW: 4, ArrowUp: 4,   // Y (top)
  KeyA: 3, ArrowLeft: 3, // X (left)
  KeyS: 1, ArrowDown: 1, // A (bottom)
  KeyD: 2, ArrowRight: 2,// B (right)
};
const GRID_KEY_OPTIONS = {
  KeyQ: 1, KeyW: 2, KeyE: 3,
  KeyA: 4, KeyS: 5, KeyD: 6,
};
// One 6-key cluster per coop slot; index + 1 is the option number.
const COOP_CLUSTER_CODES = [
  ["KeyQ", "KeyW", "KeyE", "KeyA", "KeyS", "KeyD"],         // P1
  ["KeyG", "KeyH", "KeyJ", "KeyV", "KeyB", "KeyN"],         // P2
  ["KeyO", "KeyP", "BracketLeft", "KeyL", "Semicolon", "Quote"], // P3
];
const KEY_CODE_LABELS = {
  KeyQ: "Q", KeyW: "W", KeyE: "E", KeyA: "A", KeyS: "S", KeyD: "D",
  KeyG: "G", KeyH: "H", KeyJ: "J", KeyV: "V", KeyB: "B", KeyN: "N",
  KeyO: "O", KeyP: "P", BracketLeft: "[", KeyL: "L", Semicolon: ";", Quote: "'",
};

function getDiamondOptionForCode(code) {
  return DIAMOND_KEY_OPTIONS[code] || null;
}

function getGridOptionForCode(code, optionCount) {
  if (optionCount === 4) {
    const grid4 = {
      KeyQ: 1, KeyW: 2, KeyA: 3, KeyS: 4,
    };
    return grid4[code] || null;
  }
  return GRID_KEY_OPTIONS[code] || null;
}

// Top-row number keys are a universal fallback (list mode's primary map,
// options 7-8 everywhere, and 1-option BUZZ rounds).
function getNumberKeyOption(code) {
  const match = /^Digit([1-8])$/.exec(code || "");
  if (!match) return null;
  const n = Number(match[1]);
  return n >= 1 && n <= 8 ? n : null;
}

function getCoopOptionForCode(code, slot, optionCount) {
  if (!Number.isInteger(slot) || slot < 0 || slot >= COOP_CLUSTER_CODES.length) return null;
  if (optionCount === 4) {
    const cluster = COOP_CLUSTER_CODES[slot];
    for (let i = 0; i < 4; i++) {
      if (cluster[i] === code) return i + 1;
    }
    return null;
  }
  const index = COOP_CLUSTER_CODES[slot].indexOf(code);
  return index < 0 ? null : index + 1;
}

function getNormalOptionForCode(code, layout, optionCount) {
  const layoutOption = layout === "grid" ? getGridOptionForCode(code, optionCount)
    : layout === "list" ? null
      : getDiamondOptionForCode(code);
  return layoutOption ?? getNumberKeyOption(code);
}

function getCoopKeyHint(slot, slotCount, optionCount) {
  if (slotCount <= 1) return "";
  if (optionCount === 4) {
    return String(slot + 1);
  }
  if (slotCount === 2) return slot === 0 ? "Q" : "P";
  return ["Q", "B", "P"][slot] || "";
}

function isMobileDevice() {
  try {
    if (window.matchMedia && window.matchMedia("(pointer: coarse)").matches && window.matchMedia("(max-width: 820px)").matches) return true;
    if (typeof window.ontouchstart !== "undefined" && window.innerWidth <= 820 && !window.matchMedia("(pointer: fine)").matches) return true;
  } catch {}
  return false;
}

function getSavedCoopCount() {
  try {
    const n = Number(localStorage.getItem(COOP_COUNT_KEY));
    return n >= 1 && n <= 3 ? n : 1;
  } catch {
    return 1;
  }
}

function getSavedCoopNames() {
  try {
    const parsed = JSON.parse(localStorage.getItem(COOP_NAMES_KEY) || "[]");
    if (Array.isArray(parsed)) return parsed.map((n) => String(n || "").slice(0, 32));
  } catch {}
  return [];
}

function normalizeDisabledOptions(options, optionCount) {
  const max = Number(optionCount) || 0;
  return [...new Set((options || []).map(Number).filter((opt) => Number.isInteger(opt) && opt >= 1 && opt <= max))];
}

function isOptionEnabled(settings, option) {
  const disabledOptions = normalizeDisabledOptions(settings.disabledOptions, settings.optionCount);
  return !disabledOptions.includes(Number(option));
}

function normalizeDisabledPlayerIds(disabledIds, players, controllerId) {
  const producerIds = getSafeState("producerIds", []);
  const validIds = new Set(players.map((player) => player.id).filter((id) => id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(id))));
  return [...new Set((disabledIds || []).filter((id) => typeof id === "string" && validIds.has(id)))];
}

function isPlayerBuzzerEnabled(settings, playerId) {
  const controllerId = getControllerId();
  if (playerId === controllerId) {
    return false;
  }
  if (isPlayerKicked(playerId, settings)) {
    return false;
  }
  const disabledPlayerIds = normalizeDisabledPlayerIds(settings.disabledPlayerIds, currentParticipants(), controllerId);
  return !disabledPlayerIds.includes(playerId);
}

// =============================================================================
// Per-player host powers — kicked players, screw blocks, score keys
// =============================================================================
function normalizeKickedPlayerIds(kickedIds, players, controllerId) {
  const producerIds = getSafeState("producerIds", []);
  const validIds = new Set(players.map((player) => player.id).filter((id) => id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(id))));
  return [...new Set((kickedIds || []).filter((id) => typeof id === "string" && validIds.has(id)))];
}

function isPlayerKicked(playerId, settings = getSettings()) {
  if (!playerId || playerId === getControllerId()) return false;
  const kicked = Array.isArray(settings.kickedPlayerIds) ? settings.kickedPlayerIds : [];
  return kicked.includes(playerId);
}

function normalizeScrewBlockedIds(blockedIds, players, controllerId) {
  const producerIds = getSafeState("producerIds", []);
  const validIds = new Set(players.map((player) => player.id).filter((id) => id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(id))));
  return [...new Set((blockedIds || []).filter((id) => typeof id === "string" && validIds.has(id)))];
}

function isScrewBlocked(playerId, settings = getSettings()) {
  if (!playerId) return false;
  const blocked = Array.isArray(settings.screwBlockedPlayerIds) ? settings.screwBlockedPlayerIds : [];
  return blocked.includes(playerId);
}

// =============================================================================
// Screw helpers — single source of truth for state shape, timing, bonus and
// victim eligibility. The idle shape is the null-invariant: every reset path
// must write all keys (never drop to undefined).
// =============================================================================
const ALL_SCREW_WRONG_BONUS = 300;

function makeIdleScrew() {
  return {
    active: false,
    kind: null,
    screwerId: null,
    screwerName: null,
    screweeId: null,
    screweeName: null,
    screwTimerMs: null,
    screwTimerEndsAt: null,
    frozenCs: null,
    frozenPoints: null,
    activatedAt: null,
    grantedPlayerIds: [],
  };
}

// Screw mode helpers
function isVictimScrewActive(round) {
  return round?.screw?.active && round.screw.kind !== "all";
}

function isAllScrewActive(round) {
  return round?.screw?.active && round.screw.kind === "all";
}

function isAllScrewAvailable(settings = getSettings()) {
  return settings.allowScrewing
    && settings.screwMode === "all"
    && !isCoopMode(settings)
    && settings.inputMode === "buttons";
}

// All-screw: returns the option order for a given player.
// In all-screw mode, non-screwers (and non-screwer's teammates in shared team mode)
// get a deterministic shuffled order. Screwer and their teammates (in shared mode)
// see the canonical order.
function getAllScrewOptionOrder(round, playerId, settings) {
  const optionCount = settings.optionCount || 4;
  const canonical = Array.from({ length: optionCount }, (_, i) => i + 1);
  
  if (!isAllScrewActive(round)) return canonical;
  
  const screwerId = round.screw?.screwerId;
  if (!screwerId) return canonical;
  
  // Check if player is the screwer
  if (playerId === screwerId) return canonical;
  
  // Check team exemption for shared team mode
  if (settings.teamModeEnabled && settings.teamScoringMode === "shared") {
    const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
    const playerTeam = getPlayerTeamColor(playerId, assignments);
    const screwerTeam = getPlayerTeamColor(screwerId, assignments);
    if (playerTeam && playerTeam === screwerTeam) return canonical;
  }
  
  // Deterministic shuffle based on round number + screw activation time + player identifier
  // For shared team mode, use team color as identifier so teammates see same order
  let seedId = playerId;
  if (settings.teamModeEnabled && settings.teamScoringMode === "shared") {
    const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
    const teamColor = getPlayerTeamColor(playerId, assignments);
    seedId = teamColor || playerId;
  }
  
  const seed = `${round.roundNumber || 0}-${round.screw?.activatedAt || 0}-${seedId}`;
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = ((hash << 5) - hash) + seed.charCodeAt(i);
    hash |= 0;
  }
  
  // Fisher-Yates shuffle with deterministic RNG
  const shuffled = [...canonical];
  const rand = (max) => {
    hash = (hash * 1664525 + 1013904223) >>> 0;
    return hash % max;
  };
  
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  
  return shuffled;
}

function normalizeScrewTimerSec(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 5;
  return Math.max(3, Math.min(30, Math.trunc(n)));
}

function normalizeScrewBonus(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1000;
  return Math.max(0, Math.min(5000, Math.trunc(n)));
}

function getScrewTimerSec(settings = getSettings()) {
  return normalizeScrewTimerSec(settings?.screwTimerSec ?? 5);
}

function getScrewBonus(settings = getSettings()) {
  return normalizeScrewBonus(settings?.screwBonus ?? 1000);
}

function getScrewAutoStart(settings = getSettings()) {
  return settings?.screwAutoStart !== false;
}

// Back-compat read: rooms created before the screweeName→screweeName rename
// still carry the misspelled key.
function getScrewScreweeName(screw) {
  if (!screw || typeof screw !== "object") return null;
  return screw.screweeName ?? screw.screeeName ?? null;
}

// One shared victim filter for UI lists + selectScrewee validation, so the UI
// never offers a pick the RPC then rejects.
function getScrewEligibleVictims(screwerId, { settings = getSettings(), assignments = null } = {}) {
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const list = assignments || normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), controllerId);
  const screwerTeam = screwerId ? getPlayerTeamColor(screwerId, list) : null;
  return currentParticipants().filter((p) => {
    if (p.id === controllerId) return false;
    if (Array.isArray(producerIds) && producerIds.includes(p.id)) return false;
    if (screwerId && p.id === screwerId) return false;
    if (Array.isArray(settings.disabledPlayerIds) && settings.disabledPlayerIds.includes(p.id)) return false;
    if (isPlayerKicked(p.id, settings)) return false;
    if (settings.teamModeEnabled && settings.teamScoringMode === "shared" && screwerTeam) {
      if (getPlayerTeamColor(p.id, list) === screwerTeam) return false;
    }
    return true;
  });
}

function renderScrewButton({ disabled = false } = {}) {
  return `<button type="button" class="screw-btn" data-screw ${disabled ? "disabled" : ""}>SCREW EM'</button>`;
}

function renderScrewAction({ settings, screwBlockedMe, screwUsedByMe, screwInProgress, screwAvailable, disabled, playerDisabled, isAllScrew, allScrewGranted, allScrewUsed }) {
  if (!settings.allowScrewing) return "";
  
  if (isAllScrew) {
    if (allScrewUsed) {
      return `<p class="muted" style="margin-top:0.5rem">${getSnark("player.screw.usedByMe", "Your screw has been used.")}</p>`;
    }
    if (allScrewGranted && !disabled && !playerDisabled) {
      return `<button type="button" class="screw-btn" data-screw-all>${getSnark("player.screw.allScrewButton", "SCREW EVERYONE")}</button>`;
    }
    if (screwBlockedMe) {
      return `<p class="muted" style="margin-top:0.5rem">${getSnark("player.screw.blockedByHost", "Your screw is blocked by the host.")}</p>`;
    }
    return `<p class="muted" style="margin-top:0.5rem">${getSnark("player.screw.allScrewNotGranted", "Host hasn't handed you an All Screw.")}</p>`;
  }
  
  if (screwBlockedMe) {
    return `<p class="muted" style="margin-top:0.5rem">${getSnark("player.screw.blockedByHost", "Your screw is blocked by the host.")}</p>`;
  }
  if (screwUsedByMe) {
    return `<p class="muted" style="margin-top:0.5rem">${getSnark("player.screw.usedByMe", "Your screw has been used.")}</p>`;
  }
  if (screwInProgress) return "";
  if (screwAvailable && !disabled && !playerDisabled) return renderScrewButton({});
  return `<p class="muted" style="margin-top:0.5rem">${getSnark("player.screw.available", "Screw available.")}</p>`;
}

// Get the option display order for the current player (scrambled in all-screw mode)
function getPlayerOptionOrder(settings, round, playerId) {
  if (isAllScrewActive(round)) {
    return getAllScrewOptionOrder(round, playerId, settings);
  }
  // Canonical order
  return Array.from({ length: settings.optionCount || 4 }, (_, i) => i + 1);
}

// All score keys owned by one device (pid + coop:pid:*). In shared-team
// mode the device shares its team key instead.
function getScoreKeysForDevice(playerId, settings = getSettings(), assignments = getTeamAssignments()) {
  if (!playerId) return [];
  if (settings.teamModeEnabled && settings.teamScoringMode === "shared") {
    return [getScoreKeyForPlayer(playerId, settings, assignments)];
  }
  if (isCoopMode(settings)) {
    const count = getCoopSlotCount(playerId);
    if (count <= 1) return [playerId];
    const keys = [];
    for (let slot = 0; slot < count; slot++) keys.push(getCoopScoreKey(playerId, slot));
    return keys;
  }
  return [getScoreKeyForPlayer(playerId, settings, assignments)];
}

// Primary key for a manual adjust (slot 0 for multi-slot coop groups).
function getPrimaryScoreKeyForDevice(playerId, settings = getSettings(), assignments = getTeamAssignments()) {
  const keys = getScoreKeysForDevice(playerId, settings, assignments);
  return keys[0] || playerId;
}

function getEligibleBuzzerPlayerIds(settings) {
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const devices = currentParticipants().filter(
    (p) =>
      p.id !== controllerId &&
      !(Array.isArray(producerIds) && producerIds.includes(p.id)) &&
      isPlayerBuzzerEnabled(settings, p.id)
  );
  if (!isCoopMode(settings)) return devices.map((p) => p.id);
  // Coop: one entry per live slot (frozen removals and muted slots excluded).
  const ids = [];
  devices.forEach((p) => {
    const count = getCoopSlotCount(p.id);
    for (let slot = 0; slot < count; slot++) {
      if (!isCoopSlotMuted(settings, p.id, slot)) ids.push(getCoopScoreKey(p.id, slot));
    }
  });
  return ids;
}

function isAllEligibleBuzzed(buzzedPlayerIds, settings) {
  const eligible = getEligibleBuzzerPlayerIds(settings);
  return eligible.length > 0 && eligible.every((id) => (buzzedPlayerIds || []).includes(id));
}

// Coop: close a completed round. Sibling lockout appends the solver's slots
// to buzzedPlayerIds, which can complete the eligible set — but the no-lock
// auto-close in the buzz path runs BEFORE lockout is applied, and the ruling
// path never re-checks. Without this the round dangles OPEN demanding buzzes
// from slots that can no longer buzz (a solved group with nowhere to go).
// Only fires when nobody able to buzz remains: rebuzz off, no live screw,
// no pending ruling, every eligible slot buzzed or locked out.
function maybeCloseCompletedRound() {
  try {
    const settings = getSettings();
    if (!isCoopMode(settings)) return false;
    if (settings.rebuzzAllowed) return false;
    const round = getRound();
    if (round.status !== ROUND_STATUSES.OPEN) return false;
    if (round.screw?.active) return false;
    if (getSafeState("pendingLogId", null)) return false;
    if (!isAllEligibleBuzzed(round.buzzedPlayerIds, settings)) return false;
    setState(
      "round",
      { ...round, status: ROUND_STATUSES.CLOSED, closesAt: null, coopControl: null },
      true,
    );
    try {
      finalizeRoundScoring(currentRoundId());
    } catch {}
    render();
    return true;
  } catch { return false; }
}

function getPlayerOptionBuzzCount(round, playerId, option) {
  return Number((round.buzzCounts || {})?.[playerId]?.[option] || 0);
}

function isPlayerAtOptionLimit(round, settings, playerId, option) {
  const limit = Number(settings.maxBuzzesPerOption);
  if (!settings.rebuzzAllowed || !Number.isInteger(limit) || limit < 1 || option === null || option === undefined) {
    return false;
  }
  return getPlayerOptionBuzzCount(round, playerId, option) >= limit;
}

// =============================================================================
// Returns the full round state with defaults for every sub-field
// =============================================================================
function getRound() {
  return getSafeState("round", {
    status: ROUND_STATUSES.IDLE,
    opensAt: null,
    closesAt: null,
    remainingCs: null,
    // Monotonic round counter: incremented every time buzzers open. Game-log
    // entries stamp this value (`roundId`) so renderLog can group by round.
    // Preserved (never reset) by resetRound / mode-switch idle rounds.
    roundNumber: 0,
    // Tracks what a CLOSED round was paused from ("open"/"locked"/null) so
    // resume can restore OPEN vs LOCKED. Null when not paused.
    pausedFrom: null,
    winnerId: null,
    winnerTeam: null,
    winnerOption: null,
    winnerAnswer: null,
    winnerName: null,
    winnerCoopKey: null,
    // Host pre-set correct answer: buttons modes use correctOptions (multi),
    // text mode uses correctAnswer. Null when absent — never drop these keys
    // (undefined breaks signature + strict checks after mode cycles).
    correctOptions: null,
    correctAnswer: null,
    // Coopertition Jeopardy control: score key of the slot that buzzed in
    // first this round (null until someone buzzes). Only that slot's options
    // unlock; cleared whenever buzzers open/close/reset.
    coopControl: null,
    buzzedPlayerIds: [],
    buzzCounts: {},
    roulette: {
      active: false,
      startedAt: null,
      mode: "additive",
      topAmount: 1000,
      ceiling: 0,
      seed: null,
      targetPlayerId: null,
      targetPlayerName: null,
      selections: {},
      completedPlayerIds: [],
      finalValue: null,
      finishedAt: null,
    },
    screw: makeIdleScrew(),
    screwsUsedBy: [],
  });
}

 // =============================================================================
// Score / Bingo / Log / Controller accessors
// =============================================================================
function getScores() {
  return getSafeState("scores", {});
}

// =============================================================================
// Alliance scoring fairness: when enabled, adds average score * (maxAllianceSize - currentAllianceSize)
// to each alliance total to balance scoring between alliances of different sizes.
//============================================================================
function getAllianceFairnessData(players, scores, settings, controllerId) {
  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, controllerId);
  const teamColors = TEAM_COLORS;

  // Compute per-team size and total score
  const teamData = teamColors.reduce((acc, color) => {
    const members = getTeamMembers(color, players, assignments);
    const memberCount = members.length;
    const totalScore = members.reduce((sum, m) => sum + Number(scores[m.id] || 0), 0);
    acc[color] = { memberCount, totalScore };
    return acc;
  }, {});

  // Find max alliance size
  const maxAllianceSize = Math.max(...Object.values(teamData).map((d) => d.memberCount), 0);

  // Compute average score per alliance and fairness adjustment
  const adjustments = {};
  for (const color of teamColors) {
    const { memberCount, totalScore } = teamData[color];
    const avgScore = memberCount > 0 ? totalScore / memberCount : 0;
    const adjustment = avgScore * (maxAllianceSize - memberCount);
    adjustments[color] = { avgScore, memberCount, adjustment };
  }

  return { maxAllianceSize, adjustments };
}

// =============================================================================
// Rank badge images — if /public holds 1.png, 2.png, 3.png (or jpg/jpeg/webp/
// gif/svg/avif), show them next to the top 3 entries on the scoreboard.
// =============================================================================
const RANK_BADGE_EXTENSIONS = ["png", "jpg", "jpeg", "webp", "gif", "svg", "avif"];
const rankBadgeUrls = { 1: null, 2: null, 3: null };
let rankBadgesProbed = false;

function probeRankBadges() {
  if (rankBadgesProbed) {
    return;
  }
  rankBadgesProbed = true;
  [1, 2, 3].forEach((rank) => probeRankBadgeCandidates(rank, 0));
}

function probeRankBadgeCandidates(rank, index) {
  if (index >= RANK_BADGE_EXTENSIONS.length) {
    return;
  }
  const url = `/${rank}.${RANK_BADGE_EXTENSIONS[index]}`;
  const img = new Image();
  img.onload = () => {
    rankBadgeUrls[rank] = url;
    if (gameLaunched) {
      render();
    }
  };
  img.onerror = () => probeRankBadgeCandidates(rank, index + 1);
  img.src = url;
}

function getRankBadgeHtml(rank) {
  const url = rankBadgeUrls[rank];
  return url ? `<img class="rank-badge" src="${url}" alt="${rank}" loading="lazy" />` : "";
}

// =============================================================================
// Coopertition character art — /public holds per-slot images using the same
// extensions as rank badges. Naming: 1.png (base/idle), 1-buzz.*, 1-dance.*,
// 1-correct.*, 1-wrong.* (slots 1..3). Buzz/correct/wrong can be horizontal
// filmstrip spritesheets with square frames (frame count auto-detected);
// plain GIFs are accepted as fallback but loop instead of freezing.
// See public/avatars.md.
// =============================================================================
const COOP_CHAR_STATES = ["base", "buzz", "dance", "correct", "wrong", "in"];
const coopCharUrls = { 1: { base: null, buzz: null, dance: null, correct: null, wrong: null }, 2: { base: null, buzz: null, dance: null, correct: null, wrong: null }, 3: { base: null, buzz: null, dance: null, correct: null, wrong: null } };
const coopCharFrames = { 1: { buzz: 0, correct: 0, wrong: 0 }, 2: { buzz: 0, correct: 0, wrong: 0 }, 3: { buzz: 0, correct: 0, wrong: 0 } };
let coopCharsProbed = false;

function coopCharFileBase(slot, state) {
  // Check gibberish question namespace first (more specific), then coop namespace
  const gibberishNs = getSettings().gibberishQuestionNamespace;
  const coopNs = getSettings().coopImageNamespace;
  const prefix = gibberishNs ? `/${gibberishNs}` : (coopNs ? `/${coopNs}` : "");
  return state === "base" ? `${prefix}/${slot}` : `${prefix}/${slot}-${state}`;
}

function probeCoopChars() {
  if (coopCharsProbed) return;
  coopCharsProbed = true;
  [1, 2, 3].forEach((slot) => {
    COOP_CHAR_STATES.forEach((state) => probeCoopCharCandidates(slot, state, 0));
  });
}

function probeCoopCharCandidates(slot, state, index) {
  if (index >= RANK_BADGE_EXTENSIONS.length) return;
  const url = `${coopCharFileBase(slot, state)}.${RANK_BADGE_EXTENSIONS[index]}`;
  const img = new Image();
  img.onload = () => {
    coopCharUrls[slot][state] = url;
    if ((state === "buzz" || state === "correct" || state === "wrong") && img.naturalHeight > 0 && img.naturalWidth > img.naturalHeight) {
      coopCharFrames[slot][state] = Math.max(1, Math.round(img.naturalWidth / img.naturalHeight));
    }
    if (gameLaunched) render();
  };
  img.onerror = () => probeCoopCharCandidates(slot, state, index + 1);
  img.src = url;
}

// Host-local epoch: bumped on round reset so pending face flips scheduled
// before the reset never fire on the cleared board (reset preserves the
// round number, so the round-id guard alone can't catch them).
let coopFaceEpoch = 0;
// Optimistic local buzz face: the pressing device lights its slot's buzz
// animation the moment the key/button fires, without waiting for the host
// round-trip to come back through shared state. Local-only (module var,
// never shared) so only the pressing device shows it early — the host and
// other screens pick the face up from the log entry as before.
let coopLocalBuzz = null; // { key, roundId, ts } | null
function noteCoopLocalBuzz(scoreKey) {
  try {
    if (scoreKey === null || scoreKey === undefined) { coopLocalBuzz = null; return; }
    if (typeof scoreKey !== "string" || !scoreKey) return;
    coopLocalBuzz = { key: scoreKey, roundId: currentRoundId(), ts: now() };
    scheduleRender(render);
  } catch {}
}
// Latest buzz entry per score key in the current round. Memoized on the log
// array identity — setState replaces the array on every write (appends AND
// edits), so ruling flips invalidate the cache while repeated slot lookups
// within one render reuse it.
let faceBuzzCache = { log: null, rid: -1, map: new Map() };
function getCurrentRoundBuzzMap() {
  let log = [];
  try { log = getLog() || []; } catch {}
  let rid = 0;
  try { rid = currentRoundId(); } catch {}
  if (faceBuzzCache.log !== log || faceBuzzCache.rid !== rid) {
    const map = new Map();
    for (let i = log.length - 1; i >= 0; i--) {
      const e = log[i];
      if (!e || e.type !== "buzz") continue;
      const erd = Number(e.roundId);
      if (erd !== rid) {
        if (Number.isFinite(erd) && erd < rid) break; // chronological: older rounds below
        continue;
      }
      if (e.scoreKey && !map.has(e.scoreKey)) map.set(e.scoreKey, e);
      if (e.coopKey && e.coopKey !== e.scoreKey && !map.has(e.coopKey)) map.set(e.coopKey, e);
    }
    faceBuzzCache = { log, rid, map };
  }
  return faceBuzzCache.map;
}

// Play-once tracker for coop face strips: full innerHTML re-renders recreate
// <span class="coop-avatar-strip"> nodes, restarting the CSS steps() strip
// from frame 0. Track the first render of each face action; repeats render
// frozen on the final frame so each buzz/correct/wrong/rewind plays once.
// Local-only (module vars, never shared) like coopLocalBuzz. Dance loops by
// design while the rep telegraphs (see public/avatars.md) so it is untracked.
let coopFaceSeen = new Map(); // faceKey -> firstSeenMs
let coopFaceHeld = new Set(); // faceKeys held frozen (preview→entry handoff continuity)
function getCoopFaceSourceId(scoreKey, mood, round) {
  try {
    if (mood !== "buzz" && mood !== "correct" && mood !== "wrong" && mood !== "rewind") return null;
    if (mood === "rewind") return `epoch:${coopFaceEpoch}`;
    if (mood === "buzz") {
      const entry = getCurrentRoundBuzzMap().get(scoreKey);
      if (entry?.id) return `${getSafeState("coopInAnimationSuffix") || ""}buzz:${entry.id}`;
      if (coopLocalBuzz?.key === scoreKey) return `${getSafeState("coopInAnimationSuffix") || ""}local:${coopLocalBuzz.ts}`;
      return null;
    }
    // Judged faces: latest resolved buzz entry for this key in this round
    // with a matching sign. Including updatedAt/awardedDelta means a re-ruling
    // (a new action) replays once instead of staying frozen.
    const rid = currentRoundId();
    const log = getLog() || [];
    for (let i = log.length - 1; i >= 0; i--) {
      const e = log[i];
      if (!e || e.type !== "buzz" || Number(e.roundId) !== Number(rid)) continue;
      if (e.scoreKey !== scoreKey && e.coopKey !== scoreKey) continue;
      if (e.resolved !== true) continue;
      const d = Number(e.awardedDelta || 0);
      if (mood === "correct" && !(d > 0)) continue;
      if (mood === "wrong" && !(d < 0)) continue;
      return `${getSafeState("coopInAnimationSuffix") || ""}log:${e.id}:${e.updatedAt || d}`;
    }
    return null;
  } catch { return null; }
}
function getCoopFaceKey(scoreKey, mood, round) {
  if (!scoreKey || typeof scoreKey !== "string") return null;
  const source = getCoopFaceSourceId(scoreKey, mood, round);
  if (!source) return null;
  let rid = 0;
  try { rid = currentRoundId(); } catch {}
  const key = `${rid}|${scoreKey}|${mood}|${source}`;
  // Single play across the optimistic handoff: the pressing device already
  // animated the keypress preview (local:ts); when the host entry lands a
  // beat later it must hold the final frame, not replay the strip. Other
  // screens never saw the preview, so the entry is their one play. Held
  // (not seen-inherited): the same-pass grace in isFreshCoopFace must not
  // treat a milliseconds-old handoff as a fresh play.
  if (mood === "buzz" && source.startsWith("buzz:")) {
    try {
      let t = 0;
      try { t = now(); } catch { t = Date.now(); }
      const prefix = `${rid}|${scoreKey}|buzz|local:`;
      for (const [k, seen] of coopFaceSeen) {
        if (k.startsWith(prefix) && t - seen < 2500 && !coopFaceHeld.has(key)) {
          coopFaceHeld.add(key);
          if (coopFaceHeld.size > 500) {
            const oldest = coopFaceHeld.values().next().value;
            if (oldest) coopFaceHeld.delete(oldest);
          }
          break;
        }
      }
    } catch {}
  }
  return key;
}
// First render of a faceKey animates; repeats within the same render pass
// (microseconds apart) also animate, but later re-renders stay frozen.
// The "-in" prefix on a faceKey causes it to always animate on first show;
  // e.g. a new key with “-in” suffix will never freeze on re-render.
function isFreshCoopFace(faceKey) {
  if (!faceKey) return false;
  // "-in" prefix: always fresh, never freeze on re-render
  const keyParts = faceKey.split("|"); for (let i = 1; i < keyParts.length; i++) { if (keyParts[i].includes("-in")) return true; }
  let t = 0;
  try { t = now(); } catch { t = Date.now(); }
  const seen = coopFaceSeen.get(faceKey);
  if (seen === undefined) {
    coopFaceSeen.set(faceKey, t);
    if (coopFaceSeen.size > 500) {
      const oldest = [...coopFaceSeen.entries()].sort((a, b) => a[1] - b[1])[0]?.[0];
      if (oldest) coopFaceSeen.delete(oldest);
    }
    return true;
  }
  // Alliance faces: always animate on first render when a player joins an alliance
  try {
    const settings = getSettings();
    if (!isCoopMode(settings) && settings.teamModeEnabled && settings.teamScoringMode !== "shared") {
      const round = getRound();
      if (round && round.status === "open") {
        const keyParts = faceKey.split("|");
        if (keyParts.length >= 3 && (keyParts[2] === "correct" || keyParts[2] === "wrong")) {
          return true;
        }
      }
    }
  } catch {}
  return (t - seen) < 150;
}

function getCoopCharMoodForKey(scoreKey, round) {
  // Audience/tablet displays stay idle 24/7 — faces are player/host only.
  try { if (isAudienceDisplayClient()) return "idle"; } catch {}
  // Roulette dance is a coop rep telegraph: non-coop keys have no rep model
  // (every plain pid would read as its device's rep), so alliance teammates
  // never dance — only buzz/correct/wrong play there.
  let allowDance = false;
  try { allowDance = isCoopMode(); } catch { allowDance = false; }
  const moods = getCoopMoods();
  const mood = moods?.[scoreKey];
  let face = null;
  if (mood === "correct" || mood === "wrong" || mood === "rewind") {
    // The active pick-a-value dancer wins over a stored face during roulette.
    if (allowDance && round?.status === ROUND_STATUSES.ROULETTE && round?.roulette?.active) {
      const rep = getRouletteRepForDevice(round.roulette, scoreKey);
      if (rep) return "dance";
    }
    face = mood;
  } else {
    if (allowDance && round?.status === ROUND_STATUSES.ROULETTE && round?.roulette?.active) {
      const rep = getRouletteRepForDevice(round.roulette, scoreKey);
      if (rep) return "dance";
    }
    // Buzzed slots only — never the whole group. buzzedPlayerIds doubles as
    // the sibling-lockout list (a correct ruling locks the solver's remaining
    // slots), so the face must come from actual buzz entries in this round's
    // log or every slot on the solving device lights up. Lifecycle: plays
    // once on buzz (optimistically from the local keypress, then from the
    // host log entry), holds (frozen last frame) while the ruling is pending
    // or the judged face is still on its way, then releases to idle.
    const buzzEntry = getCurrentRoundBuzzMap().get(scoreKey);
    let localBuzzFresh = false;
    try {
      localBuzzFresh = Boolean(coopLocalBuzz)
        && coopLocalBuzz.key === scoreKey
        && Number(coopLocalBuzz.roundId) === Number(currentRoundId())
        && now() - Number(coopLocalBuzz.ts || 0) < 2500;
    } catch {}
    if ((buzzEntry && (buzzEntry.resolved !== true || now() - Number(buzzEntry.ts || 0) < 1500)) || localBuzzFresh) face = "buzz";
  }
  if (!face) return "idle";
  // One-shot faces (buzz/correct/wrong) play only on the owning device and
  // on host/producer screens — other players just see the idle avatar.
  // (Dance is a turn telegraph and stays visible to everyone.) Exception:
  // alliance teammates see each other's faces on the teammate strip (coop
  // keeps the strict owner-only rule).
  if (face !== "dance") {
    try {
      if (!hasHostPrivileges()) {
        const myId = me()?.id;
        const owner = parseCoopScoreKey(scoreKey)?.deviceId || scoreKey;
        if (myId && owner && myId !== owner) {
          let teammate = false;
          try {
            if (!isCoopMode()) {
              const asg = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
              const mine = getPlayerTeamColor(myId, asg);
              teammate = Boolean(mine) && mine === getPlayerTeamColor(owner, asg);
            }
          } catch { teammate = false; }
          if (!teammate) return "idle";
        }
      }
    } catch { /* fail-open: show the face */ }
  }
  return face;
}

// Returns avatar HTML for a coop slot (1-based character number = slot+1).
// Spritesheet moods (buzz/correct/wrong) render as stepped background divs
// that freeze on the final frame; plain images render as <img>.
// Pass scoreKey so strip faces play once per action: repeats of the same
// faceKey render frozen (animation:none, final frame) instead of restarting.
function getCoopCharHtml(slot, mood = "idle", extraClass = "", scoreKey = null) {
  const charNum = clamp(slot + 1, 1, 3);
  const entry = coopCharUrls[charNum] || {};
  // "rewind" plays the wrong strip backwards (reset theater) using the wrong art.
  const rewinding = mood === "rewind";
  const want = mood === "correct" || mood === "wrong" ? mood : rewinding ? "wrong" : mood === "buzz" || mood === "dance" ? mood : "base";
  const url = entry[want] || entry.base;
  if (!url) return "";
  const cls = `coop-avatar coop-avatar-${rewinding ? "rewind" : want} ${extraClass}`.trim();
  if ((want === "buzz" || want === "correct" || want === "wrong") && coopCharFrames[charNum][want] > 1) {
    const frames = coopCharFrames[charNum][want];
    // 0%→100% spans (frames - 1) gaps; the step count is inlined because
    // steps(var()) is dropped as invalid by some browsers.
    const steps = Math.max(1, frames - 1);
    const direction = rewinding ? ";animation-direction:reverse" : "";
    let round = null;
    try { round = getRound(); } catch {}
    const faceKey = scoreKey ? getCoopFaceKey(scoreKey, mood, round) : null;
    const fresh = faceKey ? (isFreshCoopFace(faceKey) && !coopFaceHeld.has(faceKey)) : true;
    if (!fresh) {
      // Repeat render of an already-playing face: hold the final frame.
      // Reverse (rewind) ends on the original first frame.
      const heldPos = rewinding ? "0 50%" : "100% 50%";
      return `<span class="${cls} coop-avatar-strip is-held" style="background-image:url('${url}');--coop-frames:${frames};animation:none;background-position:${heldPos}" role="img" aria-label="player ${charNum} ${want}${rewinding ? " rewind" : ""}"></span>`;
    }
    return `<span class="${cls} coop-avatar-strip" style="background-image:url('${url}');--coop-frames:${frames};animation-timing-function:steps(${steps})${direction}" role="img" aria-label="player ${charNum} ${want}${rewinding ? " rewind" : ""}"></span>`;
  }
  return `<img class="${cls}" src="${url}" alt="player ${charNum}" loading="lazy" />`;
}

function isBingoMode() {
  const mode = getSettings().inputMode;
  return mode === "bingo" || mode === "wendithapn";
}

function isWenDitHapnMode() {
  return getSettings().inputMode === "wendithapn";
}

function isDisOrDatMode() {
  return getSettings().inputMode === "disordat";
}

function isFibbageMode() {
  return getSettings().inputMode === "fibbage";
}

function isQuixortMode() {
  return getSettings().inputMode === "quixort";
}

function isRoadkillMode() {
  return getSettings().inputMode === "roadkill";
}

function isFourwayMode() {
  return getSettings().inputMode === "fourway";
}

function hasAudienceDisplay() {
  try {
    const parts = Object.values(getParticipants() || {});
    return parts.some((p) => p?.getState?.("isAudienceDisplay") === true || p?.getState?.("clientMode") === "display" || p?.getState?.("clientMode") === "tablet_timer");
  } catch { return false; }
}

function shouldHideFibbageScores() {
  if (!isFibbageMode()) return false;
  const fb = getFibbage();
  return fb.active && ["lying","review","voting_ready","voting","results"].includes(fb.phase);
}

function freshFibbageState() {
  return {
    active: false,
    phase: "setup",
    truth: "",
    lieTimeSec: 30,
    voteTimeSec: 30,
    multiplier: 1,
    timeEndsAt: null,
    voteEndsAt: null,
    seed: null,
    lies: {},
    blocked: {},
    lieErrors: {},
    choices: [],
    votes: {},
    revealed: { all: false, singleIdx: null, revealedIdxs: [] },
    pointsEarned: {},
  };
}

function getFibbage() {
  return getSafeState("fibbage", freshFibbageState());
}

function getFibbageLieTimeLeftCs(fb) {
  if (!fb?.timeEndsAt) {
    const sec = Number(fb?.lieTimeSec);
    if (sec === 0) return null;
    return (Number.isFinite(sec) && sec > 0 ? sec : 30) * 100;
  }
  return Math.max(0, Math.ceil((fb.timeEndsAt - now()) / 10));
}

function getFibbageVoteTimeLeftCs(fb) {
  if (!fb?.voteEndsAt) {
    const sec = Number(fb?.voteTimeSec);
    if (sec === 0) return null;
    return (Number.isFinite(sec) && sec > 0 ? sec : 30) * 100;
  }
  return Math.max(0, Math.ceil((fb.voteEndsAt - now()) / 10));
}

function isBuzzersOpenFlash(settings, round) {
  return round?.status === ROUND_STATUSES.OPEN
    && settings.inputMode === "buttons"
    && !round.screw?.active;
}

function freshDisOrDatState() {
  return {
    active: false,
    phase: "playing",
    disLabel: "",
    datLabel: "",
    answers: Array(DIS_OR_DAT_QUESTION_COUNT).fill(null),
    // The seven things being read off (episode-loaded or host-typed).
    // Empty entries = host reads aloud with nothing on screens.
    questions: Array(DIS_OR_DAT_QUESTION_COUNT).fill(""),
    mode: null,
    activePlayerId: null,
    pendingPick: false,
    timeEndsAt: null,
    currentQuestion: 0,
    responses: {},
    pointsEarned: {},
    jackBonus: {},
    finishedPlayerIds: [],
    timedSeconds: 30,
    // Track which questions have been revealed (for host-paced mode)
    revealedQuestions: [],
  };
}

function getDisOrDat() {
  return getSafeState("disordat", freshDisOrDatState());
}

// Text of one of the seven read-off things, or "" when the host is reading
// aloud with nothing stored (legacy episodes / manual games).
function getDisOrDatQuestionText(dd, i) {
  const list = Array.isArray(dd?.questions) ? dd.questions : [];
  return String(list[i] ?? "").trim();
}

// Quoted display line for one read-off thing, or "" when there is no text.
function renderDisOrDatQuestionText(dd, i) {
  const text = getDisOrDatQuestionText(dd, i);
  return text ? `<p class="disordat-question-text">&ldquo;${escapeHtml(text)}&rdquo;</p>` : "";
}

function getDisOrDatTimeLeftCs(dd) {
  if (!dd?.timeEndsAt) {
    const raw = dd?.timedSeconds ?? getSettings().disOrDatTimedSeconds ?? DIS_OR_DAT_TIMED_SECONDS;
    const timedSeconds = Number(raw);
    if (timedSeconds === 0) return null;
    return (Number.isFinite(timedSeconds) && timedSeconds > 0 ? timedSeconds : DIS_OR_DAT_TIMED_SECONDS) * 100;
  }
  return Math.max(0, Math.ceil((dd.timeEndsAt - now()) / 10));
}

// Time bonus is only awarded in short (<=30s) timed games. Longer timed
// durations are bonus-free by decision.
function formatDisOrDatCs(dd) {
  const cs = getDisOrDatTimeLeftCs(dd);
  if (cs === null || cs === undefined) return getSnark("player.disdat.noTimerLabel", "No timer");
  return `${formatSeconds(cs)}s`;
}
function getDisOrDatTimedSeconds(dd) {
  const d = dd || getDisOrDat();
  const raw = d?.timedSeconds ?? getSettings().disOrDatTimedSeconds ?? DIS_OR_DAT_TIMED_SECONDS;
  return Number(raw);
}

function isDisOrDatBonusEligible(dd) {
  const sec = getDisOrDatTimedSeconds(dd);
  return sec > 0 && sec <= DIS_OR_DAT_BONUS_MAX_TIMED_SECONDS;
}

function freshQuixortState() {
  return {
    active: false,
    phase: "setup",
    items: [],
    trash: [],
    multiplier: 1,
    blockSec: 30,
    expectedTracks: [],
    runs: {},
  };
}

function getQuixort() {
  return getSafeState("quixort", freshQuixortState());
}

function getBingo() {
  return getSafeState("bingo", {
    active: false,
    word: "",
    items: [],
    itemStates: [],
    targetIndex: -1,
    cycling: false,
    currentLitIndex: -1,
    currentLitSlot: 0,
    currentLitTs: 0,
    collectedCounts: {},
    winner: null,
    playerItems: {},
    scoredTracks: {},
  });
}

// =============================================================================
// Roadkill shared state
// - pairs: authored clue pairs, each with a pre-merged word template
// - finale: optional closing round ("what do all the answers have in common?")
// - words/wordSeq: the live stream; guessed is keyed by score key and stores
//   the wordSeq that player/team has already spent (one guess per appearance)
// - paused: host freeze; nextWordAt/advanceAt are wall-clock deadlines
// =============================================================================
function freshRoadkillState() {
  return {
    active: false,
    phase: "setup", // setup | playing | reveal | finished
    pairs: [],
    finale: null,
    sharedDecoys: [],
    correctPoints: 1000,
    penaltyPoints: 1000,
    pairIndex: 0,
    stageCount: 0,
    words: [],
    wordIndex: 0,
    wordSeq: 0,
    prevWord: null,
    prevSeq: 0,
    lastWordAt: null,
    paused: false,
    nextWordAt: null,
    advanceAt: null,
    guessed: {},
    outcome: null,
    revealAnswer: null,
    correctKey: null,
    correctName: null,
    correctSlot: null,
    startedAt: null,
    finishedAt: null,
  };
}

function getRoadkill() {
  return getSafeState("roadkill", freshRoadkillState());
}

// =============================================================================
// Four-Way shared state
// - fixedOptions: 3 options shown every round
// - rounds: variable rounds with category, rotatingOption, correct indices
// - currentRound: which round is active
// - responses: trackKey -> { roundIndex: [selectedOptionIndices] }
// - pointsEarned: trackKey -> total points
// =============================================================================
const FOURWAY_CORRECT_POINTS = 500;
const FOURWAY_INCORRECT_PENALTY = 500;
const FOURWAY_MAX_POINTS = 10000;
// One shared countdown for the whole timed game (0 = no timer).
const FOURWAY_TIMED_OPTIONS = [30, 60, 90, 120, 180, 240, 0];

function freshFourwayState() {
  return {
    active: false,
    phase: "playing", // playing | results
    mode: null, // timed | hostPaced
    fixedOptions: [],
    rounds: [],
    currentRound: 0,
    roundRevealed: false,
    trackKeys: [],
    responses: {},
    pointsEarned: {},
    correctPoints: FOURWAY_CORRECT_POINTS,
    penaltyPoints: FOURWAY_INCORRECT_PENALTY,
    timeEndsAt: null,
    timedSeconds: 30,
  };
}

function getFourway() {
  return getSafeState("fourway", freshFourwayState());
}

function normalizeFourwayTimedSeconds(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 30;
  return Math.min(Math.trunc(n), 600);
}

function normalizeFourwayPoints(value, fallback, min) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(FOURWAY_MAX_POINTS, Math.max(min, Math.trunc(n)));
}

// Per-box scoring for one round: every one of the four options is judged as
// keep/drop against the correct set. Correct picks selected and wrong picks
// left unselected both score +correctPoints; the opposite scores −penalty.
function fourwayRoundPoints(roundData, selected, correctPoints, penaltyPoints) {
  const plus = normalizeFourwayPoints(correctPoints, FOURWAY_CORRECT_POINTS, 1);
  const minus = normalizeFourwayPoints(penaltyPoints, FOURWAY_INCORRECT_PENALTY, 0);
  const correctSet = new Set(Array.isArray(roundData?.correct) ? roundData.correct : []);
  const selectedSet = new Set(Array.isArray(selected) ? selected : []);
  let pts = 0;
  for (let i = 0; i < 4; i++) {
    const isCorrect = correctSet.has(i);
    const isSelected = selectedSet.has(i);
    if (isCorrect === isSelected) pts += plus;
    else pts -= minus;
  }
  return pts;
}

// A round with no submission makes no calls, so it only loses the penalty for
// each correct option that went unpicked (never a reward for blank wrongs).
function fourwayMissedRoundPoints(roundData, penaltyPoints) {
  const minus = normalizeFourwayPoints(penaltyPoints, FOURWAY_INCORRECT_PENALTY, 0);
  const correctCount = new Set(Array.isArray(roundData?.correct) ? roundData.correct : []).size;
  return -minus * correctCount;
}

// Timed mode is self-paced: each track plays rounds in order. Returns the
// first round the track has not answered yet, or rounds.length when done.
function getFourwayTrackRound(fw, trackKey) {
  const resps = fw.responses?.[trackKey] || {};
  for (let i = 0; i < (fw.rounds?.length || 0); i++) {
    if (resps[i] === undefined) return i;
  }
  return fw.rounds?.length || 0;
}

function getFourwayTimeLeftCs(fw) {
  if (!fw?.timeEndsAt) return null;
  return Math.max(0, Math.ceil((fw.timeEndsAt - now()) / 10));
}

function getFourwayLocalSelection(trackKey, round) {
  if (fourwayLocalSelection.trackKey === trackKey && fourwayLocalSelection.round === round) {
    return fourwayLocalSelection.selected;
  }
  return [];
}

function setFourwayLocalSelection(trackKey, round, selected) {
  fourwayLocalSelection = {
    trackKey,
    round,
    selected: [...new Set(selected)].sort((a, b) => a - b),
  };
}

function clearFourwayLocalSelection() {
  fourwayLocalSelection = { trackKey: "", round: -1, selected: [] };
}

function fourwayTrackLabel(track, participants, settings, assignments) {
  const parsed = parseCoopScoreKey(track);
  if (parsed) return escapeHtml(getCoopKeyDisplayName(track, participants));
  if (TEAM_COLORS.includes(track)) {
    const rep = participants.find((p) => getTeamTrackKey(p.id, settings, assignments) === track) || null;
    return `Team ${track}` + (rep ? ` <small>(${escapeHtml(getPlayerName(rep))})</small>` : "");
  }
  const p = participants.find((pp) => pp.id === track) || null;
  return escapeHtml(p ? getPlayerName(p) : track);
}

function normalizeRoadkillPoints(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  const v = Math.trunc(n);
  if (v < 0) return 0;
  return Math.min(v, 10000);
}

// Merge + dedupe word lists (case-insensitive), guaranteeing the answer is
// present exactly once. Shared decoys are appended after per-pair ones.
function mergeRoadkillWords(answer, ...lists) {
  const ans = String(answer || "").trim();
  const seen = new Set();
  const out = [];
  if (ans) {
    seen.add(normalizeAnswerForCompare(ans));
    out.push(ans);
  }
  for (const list of lists) {
    for (const raw of Array.isArray(list) ? list : []) {
      const word = String(raw || "").trim();
      if (!word) continue;
      const key = normalizeAnswerForCompare(word);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(word);
    }
  }
  return out;
}

function shuffleRoadkillWords(words) {
  const arr = Array.isArray(words) ? [...words] : [];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function getRoadkillStage(rk, index = rk?.pairIndex) {
  if (!rk) return null;
  const pairs = Array.isArray(rk.pairs) ? rk.pairs : [];
  const stageIndex = Number(index);
  if (!Number.isInteger(stageIndex) || stageIndex < 0) return null;
  if (stageIndex < pairs.length) {
    const pair = pairs[stageIndex];
    return {
      kind: "pair",
      index: stageIndex,
      number: stageIndex + 1,
      clues: Array.isArray(pair?.clues) ? pair.clues : ["", ""],
      answer: String(pair?.answer || ""),
      words: Array.isArray(pair?.words) ? pair.words : [],
    };
  }
  if (rk.finale && stageIndex === pairs.length) {
    return {
      kind: "finale",
      index: stageIndex,
      number: stageIndex + 1,
      clues: pairs.map((pair) => String(pair?.answer || "")),
      answer: String(rk.finale.answer || ""),
      words: Array.isArray(rk.finale.words) ? rk.finale.words : [],
    };
  }
  return null;
}


function getLog() {
  return getSafeState("gameLog", []);
}

// Current round id for stamping new game-log entries. Falls back to 0 for
// rooms whose round state predates the counter.
function currentRoundId() {
  try {
    const n = Number(getRound()?.roundNumber);
    return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : 0;
  } catch {
    return 0;
  }
}

function getControllerId() {
  return getSafeState("controllerId", null);
}

function getController() {
  const id = getControllerId();
  return currentParticipants().find((p) => p.id === id) || null;
}

function isControllerPlayer() {
  return me()?.id === getControllerId();
}

function isPlayerExcluded(playerId) {
  if (playerId === getControllerId()) return true;
  const producerIds = getSafeState("producerIds", []);
  return Array.isArray(producerIds) && producerIds.includes(playerId);
}

function isProducer() {
  const producerIds = getSafeState("producerIds", []);
  return Array.isArray(producerIds) && producerIds.includes(me()?.id);
}

function hasHostPrivileges() {
  return isHost() || isProducer();
}

// Host-local producer password. Returns "" on non-host clients so the code
// can never be read from a broadcast or rendered off-host.
function getHostProducerPassword() {
  if (!isHost()) return "";
  return typeof hostProducerPassword === "string" ? hostProducerPassword : "";
}

function bytesToBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function getProducerPasswordCryptoKey() {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(`producer-password:${getRoomCode() || "no-room"}:${location.origin}`),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: enc.encode("instant-buzzers-producer-password-v1"),
      iterations: 100000,
      hash: "SHA-256",
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

async function encryptProducerPassword(plain) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await getProducerPasswordCryptoKey();
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plain)
  );
  return `enc:v1:${bytesToBase64(iv)}:${bytesToBase64(new Uint8Array(cipher))}`;
}

async function decryptProducerPassword(stored) {
  if (typeof stored !== "string" || !stored.startsWith("enc:v1:")) return "";
  const parts = stored.split(":");
  if (parts.length !== 4) return "";
  const iv = base64ToBytes(parts[2]);
  const data = base64ToBytes(parts[3]);
  const key = await getProducerPasswordCryptoKey();
  const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data);
  return new TextDecoder().decode(plainBuf);
}

// Unbiased 5-digit PIN in [10000, 100000) via rejection sampling.
// Uses browser WebCrypto (crypto.getRandomValues) — NOT node:crypto's
// randomInt, which doesn't exist in browsers. Falls back to Math.random
// only when WebCrypto is unavailable (non-secure contexts / stubs).
function randomProducerPin() {
  const min = 10000;
  const range = 90000;
  try {
    if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
      const maxU32 = 0xffffffff;
      const limit = maxU32 - (maxU32 % range);
      const buf = new Uint32Array(1);
      let x;
      do {
        crypto.getRandomValues(buf);
        x = buf[0];
      } while (x >= limit);
      return min + (x % range);
    }
  } catch {}
  return Math.floor(min + Math.random() * range);
}

async function ensureHostProducerPassword() {
  if (!isHost()) return "";
  if (/^\d{5}$/.test(hostProducerPassword || "")) return hostProducerPassword;
  try {
    const stored = localStorage.getItem(PRODUCER_PASSWORD_KEY);
    if (/^\d{5}$/.test(stored || "")) {
      hostProducerPassword = stored;
      return hostProducerPassword;
    }
    const decrypted = await decryptProducerPassword(stored || "");
    if (/^\d{5}$/.test(decrypted || "")) {
      hostProducerPassword = decrypted;
      return hostProducerPassword;
    }
  } catch {}
  hostProducerPassword = String(randomProducerPin());
  try {
    const encrypted = await encryptProducerPassword(hostProducerPassword);
    localStorage.setItem(PRODUCER_PASSWORD_KEY, encrypted);
  } catch {}
  return hostProducerPassword;
}

async function producerDispatch(fnName, ...args) {
  if (isHost()) {
    const     dispatch = {
      openBuzzers, closeBuzzers, pauseBuzzers, resumeBuzzers, resetRound, resetScrews,
      startRoulettePhase, startScrewTimer, closeScrewMode,
      initiateScrew, selectScrewee, grantPlayerScrew, revokePlayerScrew, initiateAllScrew,
      startBingo, endBingo, setBingoTarget, startBingoCycling, stopBingoCycling,
      setHostSetting, toggleBuzzerOption, togglePlayerBuzzer,
      setPlayerTeam, randomizeTeams,
      openTeamSelect, closeTeamSelect, setTeamSelectLocked, setTeamSelectTeams, setTeamSelectLimit,
      updateScoresForLogEntry, resolveLogEntryWithForcedDelta,
      adjustPlayerScore, resetPlayerScore, resetAllScores, setCustomPlayerName,
      kickPlayer, unkickPlayer, setPlayerScrewBlocked, refundPlayerScrew,
      startAnalyticsSpotlight, endAnalyticsSpotlight,
    };
    dispatch[fnName]?.(...args);
    return;
  }
  if (isProducer()) {
    try {
      await RPC.call("producer-action", { fn: fnName, args }, RPC.Mode.HOST);
    } catch {
      // ignore RPC errors — the host tick will re-render if needed
    }
  }
}

// Authorization — check if a given player can buzz for a given option.
// playerId may be a legacy participant id or a coop composite key
// (coop:{deviceId}:{slot}); all downstream bookkeeping uses the key as-is.
// =============================================================================
function canBuzz(playerId, option) {
  const round = getRound();
  const controllerId = getControllerId();
  const settings = getSettings();
  const participants = currentParticipants();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), participants, controllerId);
  // Resolve coop composite keys to their owning device.
  let deviceId = playerId;
  let slot = 0;
  let isCoopKey = false;
  const parsed = parseCoopScoreKey(playerId);
  if (parsed) {
    deviceId = parsed.deviceId;
    slot = parsed.slot;
    isCoopKey = true;
  }
  if (deviceId === controllerId) {
    return false;
  }
  const producerIds = getSafeState("producerIds", []);
  if (Array.isArray(producerIds) && producerIds.includes(deviceId)) {
    return false;
  }
  if (isPlayerKicked(deviceId, settings)) {
    return false;
  }
  if (settings.teamModeEnabled && !getPlayerTeamColor(deviceId, assignments)) {
    return false;
  }
  if (round.status !== ROUND_STATUSES.OPEN) {
    return false;
  }
  
  // If VICTIM screw is active with a timer running, only screwee can buzz
  if (isVictimScrewActive(round) && getScrewTimerMs(round) !== null && getScrewTimerMs(round) > 0) {
    return playerId === round.screw?.screweeId;
  }
  
  // If VICTIM screw is active but timer not started, no one can buzz
  if (isVictimScrewActive(round)) {
    return false;
  }
  
  // All-screw: everyone can buzz (round doesn't freeze)
  if (isAllScrewActive(round)) {
    // fall through to normal buzz checks
  }
  
  if (!settings.rebuzzAllowed && round.buzzedPlayerIds.includes(playerId)) {
    return false;
  }
  if (!settings.rebuzzAllowed && !isCoopMode(settings) && settings.teamModeEnabled && settings.teamScoringMode === "shared") {
    const teamMemberIds = getAllBuzzedTeamMemberIds(playerId, participants, assignments);
    if (teamMemberIds.some((memberId) => round.buzzedPlayerIds.includes(memberId))) {
      return false;
    }
  }
  // Coopertition: validate the slot (range, frozen removals, per-slot mutes).
  if (isCoopMode(settings)) {
    const count = getCoopSlotCount(deviceId);
    if (isCoopKey) {
      if (slot < 0 || slot >= count) return false;
      if (isCoopSlotFrozen(deviceId, slot)) return false;
      if (isCoopSlotMuted(settings, deviceId, slot)) return false;
    } else if (count > 1) {
      // Multi-slot devices must buzz with an explicit coop key.
      return false;
    }
  }
  if (!isPlayerBuzzerEnabled(settings, deviceId)) {
    return false;
  }
  if (option !== undefined) {
    if (!isOptionEnabled(settings, option)) {
      return false;
    }
    if (isPlayerAtOptionLimit(round, settings, playerId, option)) {
      return false;
    }
  }
  return true;
}

function getTimeLeftCs(round, settings) {
  if (isVictimScrewActive(round) && round.screw?.frozenCs != null) {
    return round.screw.frozenCs;
  }
  const timerEnabled = Number(settings?.timeOpen) > 0;
  if (!timerEnabled) {
    if (!round || round.status === ROUND_STATUSES.IDLE) return null;
    if ((round.status === ROUND_STATUSES.LOCKED || round.status === ROUND_STATUSES.CLOSED) && typeof round.remainingCs === "number") {
      return round.remainingCs;
    }
    return null;
  }
  if (!round || round.status === ROUND_STATUSES.IDLE) {
    return normalizeTimeOpen(settings?.timeOpen) * 100;
  }
  if (round.status === ROUND_STATUSES.LOCKED && typeof round.remainingCs === "number") {
    return round.remainingCs;
  }
  if (round.status === ROUND_STATUSES.CLOSED && typeof round.remainingCs === "number") {
    return round.remainingCs;
  }
  if (round.status === ROUND_STATUSES.OPEN && round.closesAt) {
    const msLeft = Math.max(0, round.closesAt - now());
    return Math.ceil(msLeft / 10);
  }
  const fallbackOpen = normalizeTimeOpen(settings?.timeOpen);
  return fallbackOpen > 0 ? fallbackOpen * 100 : null;
}

// Screw timer remaining in ms. When the timer has a wall-clock end timestamp
// (set at start), compute locally so smooth 25ms audience/tablet renders tick
// it down instead of waiting for the host's once-per-second broadcast.
function getScrewTimerMs(round) {
  const screw = round?.screw || {};
  if (screw.screwTimerMs === null) return null;
  if (screw.active && typeof screw.screwTimerEndsAt === "number") {
    return Math.max(0, screw.screwTimerEndsAt - now());
  }
  return screw.screwTimerMs;
}

function formatSeconds(cs) {
  return (cs / 100).toFixed(2);
}

function updateTimerDisplays() {
  const round = getRound();
  const settings = getSettings();
  const liveCs = getTimeLeftCs(round, settings);
  const noMainTimer = liveCs === null || liveCs === undefined;
  const timeLeftText = noMainTimer ? getSnark("player.buzzer.noTimerLabel", "No timer") : `${formatSeconds(liveCs)}s`;
  const liveUrgent = !noMainTimer && Number.isFinite(liveCs) && liveCs <= 500 && liveCs > 0 && round?.status === ROUND_STATUSES.OPEN;

  patchTimer("[data-live-time-left]", timeLeftText, liveUrgent);

  // audience mirrors live timer
  patchTimer("[data-audience-time-left]", () => {
    const ms = getScrewTimerMs(round);
    if (ms != null) {
      const shownCs = Math.ceil(ms / 10);
      return `${formatSeconds(shownCs)}s`;
    }
    if (round.screw?.active) return "SCREW";
    return timeLeftText;
  }, (cs) => cs !== null && Number.isFinite(cs) && cs <= 500 && cs > 0 && (round?.status === ROUND_STATUSES.OPEN || isVictimScrewActive(round)));

  // tablet mirrors live/screw
  patchTimer("[data-tablet-time-left]", () => {
    const ms = getScrewTimerMs(round);
    if (ms != null) {
      const shownCs = Math.ceil(ms / 10);
      return `${formatSeconds(shownCs)}s`;
    }
    if (isVictimScrewActive(round)) return "SCREW";
    return timeLeftText;
  }, (cs) => cs !== null && Number.isFinite(cs) && cs <= 500 && cs > 0 && (round?.status === ROUND_STATUSES.OPEN || isVictimScrewActive(round)));

  if (isDisOrDatMode()) {
    const ddCs = getDisOrDatTimeLeftCs(getDisOrDat());
    const ddText = ddCs === null || ddCs === undefined ? getSnark("player.disdat.noTimerLabel", "No timer") : `${formatSeconds(ddCs)}s`;
    const ddUrgent = ddCs !== null && ddCs !== undefined && Number.isFinite(ddCs) && ddCs <= 500 && ddCs > 0;
    patchTimer("[data-disordat-time-left]", ddText, ddUrgent);
  }
  if (isFourwayMode()) {
    const fw = getFourway();
    if (fw.active && fw.phase === "playing" && fw.mode === "timed") {
      const fwCs = getFourwayTimeLeftCs(fw);
      const fwText = fwCs === null ? getSnark("player.fourway.noTimerLabel", "No timer") : `${formatSeconds(fwCs)}s`;
      const fwUrgent = fwCs !== null && Number.isFinite(fwCs) && fwCs <= 500 && fwCs > 0;
      patchTimer("[data-fourway-time-left]", fwText, fwUrgent);
    }
  }
  if (isFibbageMode()) {
    const fb = getFibbage();
    if (fb.phase === "lying") {
      const cs = getFibbageLieTimeLeftCs(fb);
      const t = cs === null || cs === undefined ? getSnark("player.fibbage.noTimerLabel", "No timer") : `${formatSeconds(cs)}s`;
      const urgent = cs !== null && cs !== undefined && Number.isFinite(cs) && cs <= 500 && cs > 0;
      patchTimer("[data-fibbage-time-left]", t, urgent);
    } else if (fb.phase === "voting") {
      const cs = getFibbageVoteTimeLeftCs(fb);
      const t = cs === null || cs === undefined ? getSnark("player.fibbage.noTimerLabel", "No timer") : `${formatSeconds(cs)}s`;
      const urgent = cs !== null && cs !== undefined && Number.isFinite(cs) && cs <= 500 && cs > 0;
      patchTimer("[data-fibbage-time-left]", t, urgent);
    }
  }
  if (isQuixortMode()) {
    const qx = getQuixort();
    document.querySelectorAll("[data-quixort-time-left]").forEach((el) => {
      try {
        const run = qx.runs?.[el.dataset?.quixortTrack];
        if (!run || run.finished) return;
        if (typeof run.blockEndsAt !== "number") return;
        const cs = Math.max(0, Math.ceil((run.blockEndsAt - now()) / 10));
        el.textContent = `${formatSeconds(cs)}s`;
        if (Number.isFinite(cs) && cs <= 500 && cs > 0) el.setAttribute("data-timer-urgent", "true");
        else el.removeAttribute("data-timer-urgent");
      } catch {}
    });
  }
  // Screw countdown is itself a short timer — always urgent while it runs.
  {
    const ms = getScrewTimerMs(round);
    const screwUrgent = round?.screw?.active && ms !== null && Number.isFinite(ms) && ms > 0;
    document.querySelectorAll("[data-screw-timer]").forEach((el) => { try { if (screwUrgent) el.setAttribute("data-timer-urgent", "true"); else el.removeAttribute("data-timer-urgent"); } catch {} });
  }
}

function patchTimer(selector, getText, getUrgent) {
  const elements = document.querySelectorAll(selector);
  elements.forEach((element) => {
    try {
      const text = typeof getText === "function" ? getText() : getText;
      element.textContent = text;
      const urgent = typeof getUrgent === "function" ? getUrgent() : getUrgent;
      if (urgent) element.setAttribute("data-timer-urgent", "true");
      else element.removeAttribute("data-timer-urgent");
    } catch {}
  });
}

function getUiSignature() {
  const round = getRound();
  const settings = getSettings();
  const pendingLogId = getSafeState("pendingLogId", null);
  return JSON.stringify({
    round: {
      status: round.status,
      opensAt: round.opensAt,
      closesAt: round.closesAt,
      remainingCs: round.remainingCs,
      roundNumber: round.roundNumber,
      pausedFrom: round.pausedFrom,
      winnerId: round.winnerId,
      winnerCoopKey: round.winnerCoopKey,
      winnerTeam: round.winnerTeam,
      winnerOption: round.winnerOption,
      winnerAnswer: round.winnerAnswer,
      winnerName: round.winnerName,
      coopControl: round.coopControl,
      buzzedPlayerIds: round.buzzedPlayerIds,
      buzzCounts: round.buzzCounts,
      correctOptions: round.correctOptions,
      correctAnswer: round.correctAnswer,
      roulette: round.roulette,
      screw: round.screw,
      screwsUsedBy: round.screwsUsedBy,
    },
    settings: {
      inputMode: settings.inputMode,
      optionCount: settings.optionCount,
      choiceLayout: settings.choiceLayout,
      rebuzzAllowed: settings.rebuzzAllowed,
      lockAfterBuzz: settings.lockAfterBuzz,
      maxBuzzesPerOption: settings.maxBuzzesPerOption,
      timeOpen: settings.timeOpen,
      closeBuzzersOnPointsGiven: settings.closeBuzzersOnPointsGiven,
showScoresToPlayers: settings.showScoresToPlayers,
      showScoresToAudience: settings.showScoresToAudience,
      disabledOptions: settings.disabledOptions,
      disabledPlayerIds: settings.disabledPlayerIds,
      kickedPlayerIds: settings.kickedPlayerIds,
      screwBlockedPlayerIds: settings.screwBlockedPlayerIds,
      scoringMode: settings.scoringMode,
      uniformPoints: settings.uniformPoints,
      jackMultiplier: settings.jackMultiplier,
      allowScrewing: settings.allowScrewing,
      screwMode: settings.screwMode,
      reopenBuzzersAfterScrew: settings.reopenBuzzersAfterScrew,
      screwTimerSec: normalizeScrewTimerSec(settings.screwTimerSec ?? 5),
      screwBonus: normalizeScrewBonus(settings.screwBonus ?? 1000),
      screwAutoStart: settings.screwAutoStart !== false,
      valueSelectionMethod: settings.valueSelectionMethod,
      rouletteMode: settings.rouletteMode,
      rouletteTopAmount: settings.rouletteTopAmount,
      rouletteSinglePlayerTarget: settings.rouletteSinglePlayerTarget,
      teamModeEnabled: settings.teamModeEnabled,
      teamScoringMode: settings.teamScoringMode,
      coopertitionEnabled: settings.coopertitionEnabled,
      coopAllowEdit: settings.coopAllowEdit,
      allianceScoringFairnessEnabled: settings.allianceScoringFairnessEnabled,
      disabledCoopSlots: settings.disabledCoopSlots,
      bingoAlternateViewers: settings.bingoAlternateViewers,
      bingoLessRandom: settings.bingoLessRandom,
      bingoAllowMultipleCorrect: settings.bingoAllowMultipleCorrect,
      disOrDatTimedSeconds: settings.disOrDatTimedSeconds,
      quixortAudienceLive: settings.quixortAudienceLive === true,
      snarkMode: settings.snarkMode,
    },
    coopRosters: getCoopRosters(),
    coopMoods: getCoopMoods(),
    coopLastCorrect: getCoopLastCorrect(),
    joinOrder: getJoinOrder(),
    customNames: getCustomNames(),
    // Scores + rulings must invalidate the signature or other clients never
    // re-render after a host ruling (their tick only patches timers). The log
    // is append-only, so a compact per-entry digest stands in for the full
    // array (covers edits to older entries too).
    scores: getScores(),
    gameLogDigest: (() => {
      const log = getLog();
      return `${log.length}|${log.map((e) => `${e.id}:${Number(e.awardedDelta || 0)}:${e.resolved ? 1 : 0}:${Number(e.basePoints || 0)}:${e.result || ""}:${e.scoreKey || ""}:${e.roundId ?? ""}:${e.type || ""}:${e.option ?? ""}:${e.answerText ?? ""}:${e.playerId || ""}:${e.coopKey || ""}`).join(",")}`;
    })(),
    teamAssignments: normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId()),
    teamSelect: getTeamSelect(),
    pendingLogId,
    controllerId: getControllerId(),
    producerIds: getSafeState("producerIds", []),
    // Credits broadcast state (two scalars) — remote screens only re-render
    // the overlay when this flips, so it must be part of the signature.
    credits: getSafeState("credits", null),
    // Room-code spotlight broadcast — display screens only re-render the
    // modal when this flips (their tick otherwise only patches timers).
    roomCodeSpotlight: getSafeState("roomCodeSpotlight", null),
    // Analytics mirror broadcast — audience screens only re-render the card
    // when this flips (their tick otherwise only patches timers).
    analyticsSpotlight: getSafeState("analyticsSpotlight", null),
    // Episode prompt broadcast — player/audience screens only re-render the
    // question banner when this flips (their tick otherwise only patches
    // timers). Small bounded object (one prompt), never a list.
    episodePrompt: getSafeState("episodePrompt", null),
    disordat: getDisOrDat(),
    fibbage: getFibbage(),
    quixort: (() => {
      const q = getQuixort();
      const runs = {};
      for (const [track, run] of Object.entries(q.runs || {})) {
        runs[track] = {
          deck: run.deck,
          row: run.row,
          trashed: run.trashed,
          voidedLen: Array.isArray(run.voided) ? run.voided.length : 0,
          deckPos: run.deckPos,
          turnIndex: run.turnIndex,
          finished: run.finished,
        };
      }
      return {
        active: q.active,
        phase: q.phase,
        items: q.items,
        trash: q.trash,
        multiplier: q.multiplier,
        blockSec: q.blockSec,
        expectedTracks: q.expectedTracks,
        runs,
      };
    })(),
    bingo: (() => {
      const b = getBingo();
      return {
        active: b.active,
        cycling: b.cycling,
        currentLitIndex: b.currentLitIndex,
        currentLitSlot: b.currentLitSlot,
        targetIndex: b.targetIndex,
        word: b.word,
        items: b.items,
        itemStates: b.itemStates,
        playerItems: b.playerItems,
        collectedCounts: b.collectedCounts,
        coopLockout: b.coopLockout,
        scoredTracks: b.scoredTracks,
        winner: b.winner,
      };
    })(),
    // Roadkill: the live stream/pair must invalidate every 250ms display poll.
    // Pair contents only change on load, so a compact digest stands in for the
    // full authored list (the words array is the live stream, always included).
    roadkill: (() => {
      const rk = getRoadkill();
      const pairs = Array.isArray(rk.pairs) ? rk.pairs : [];
      return {
        active: rk.active,
        phase: rk.phase,
        pairIndex: rk.pairIndex,
        stageCount: rk.stageCount,
        words: rk.words,
        wordIndex: rk.wordIndex,
        wordSeq: rk.wordSeq,
        paused: rk.paused,
        guessed: rk.guessed,
        outcome: rk.outcome,
        revealAnswer: rk.revealAnswer,
        correctKey: rk.correctKey,
        correctName: rk.correctName,
        correctPoints: rk.correctPoints,
        penaltyPoints: rk.penaltyPoints,
        setupDigest: `${pairs.map((p) => `${(p.clues || []).join("|")}=${p.answer}`).join("~")}#${rk.finale?.answer || ""}`,
      };
    })(),
    fourway: (() => {
      const fw = getFourway();
      return {
        active: fw.active,
        phase: fw.phase,
        mode: fw.mode,
        currentRound: fw.currentRound,
        roundRevealed: fw.roundRevealed,
        trackKeys: fw.trackKeys,
        fixedOptions: fw.fixedOptions,
        rounds: fw.rounds,
        responses: fw.responses,
        pointsEarned: fw.pointsEarned,
        correctPoints: fw.correctPoints,
        penaltyPoints: fw.penaltyPoints,
        timeEndsAt: fw.timeEndsAt,
      };
    })(),
    participantCount: currentParticipants().length,
  });
}

// =============================================================================
// Scoring: roulette final value, uniform points, or JACK multiplier
// =============================================================================
function computeBasePoints(settings, timeLeftCs, round = getRound()) {
  if (round?.roulette?.finalValue !== null && round?.roulette?.finalValue !== undefined) {
    return Math.max(0, Number(round.roulette.finalValue) || 0);
  }
  if (settings.scoringMode === "uniform") {
    return settings.uniformPoints;
  }
  const mult = Number(settings.jackMultiplier);
  if (!Number.isFinite(mult)) return 0;
  const cs = Number(timeLeftCs);
  if (!Number.isFinite(cs)) return 0;
  return Math.max(0, Math.round(cs * mult));
}

const JACK_MULTIPLIER_OPTIONS = [1, 1.5, 2, 2.5, 3];

// Timer sentinel: 0 = no timer (round stays open until closed manually).
// All four timed surfaces (main buzzer, fibbage lie/vote, disordat timed,
// quixort block) share the convention.
function normalizeTimeOpen(value) {
  if (value === "" || value === null || value === undefined) return 20;
  const n = Number(value);
  if (n === 0) return 0;
  if (!Number.isFinite(n) || n <= 0) return 20;
  return Math.min(Math.trunc(n), 120);
}

function isMainTimerEnabled(settings = getSettings()) {
  return Number(settings?.timeOpen) > 0;
}

function normalizeJackMultiplier(value) {
  const numeric = Number(value);
  return JACK_MULTIPLIER_OPTIONS.includes(numeric) ? numeric : 1;
}

function normalizeRouletteTopAmount(value) {
  const numeric = Number(value);
  return VALUE_OPTIONS.includes(numeric) ? numeric : 1000;
}

function normalizeUniformPoints(value) {
  const numeric = Number(value);
  return VALUE_OPTIONS.includes(numeric) ? numeric : 1000;
}

const CHOICE_LAYOUT_OPTIONS = ["diamond", "grid", "list"];

function normalizeChoiceLayout(value) {
  return CHOICE_LAYOUT_OPTIONS.includes(value) ? value : "diamond";
}

// =============================================================================
// Roulette helpers — deterministic pseudo-random fraction, frame calculation
// =============================================================================
function seededFraction(seed) {
  const raw = Math.sin(seed * 12.9898) * 43758.5453;
  return raw - Math.floor(raw);
}

function getRouletteFrame(roulette, tick = null) {
  const ceiling = Math.max(1, Number(roulette?.ceiling || 0) || 1);
  const seed = Number(roulette?.seed) || 0;
  const currentTick = tick === null ? Math.floor(Math.max(0, now() - Number(roulette?.startedAt || now())) / 500) : Number(tick);
  const r1 = seededFraction(seed + currentTick * 2);
  const r2 = seededFraction(seed + 1 + currentTick * 2);
  const fraction = 0.75 + ((r1 + r2) / 2 - 0.5) * 0.5;
  const value = clamp(Math.round(1 + fraction * (ceiling - 1)), 1, ceiling);
  return { tick: currentTick, label: "", value, ceiling };
}

function getRoulettePlayers() {
  const producerIds = getSafeState("producerIds", []);
  return currentParticipants().filter((player) => player.id !== getControllerId() && !(Array.isArray(producerIds) && producerIds.includes(player.id)));
}

function isRoulettePlayerAllowed(roulette, playerId) {
  if (!roulette?.active) {
    return false;
  }
  const settings = getSettings();
  const producerIds = getSafeState("producerIds", []);
  if (Array.isArray(producerIds) && producerIds.includes(playerId)) {
    return false;
  }
  if (settings.teamModeEnabled) {
    const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
    if (!getPlayerTeamColor(playerId, assignments)) {
      return false;
    }
  }
  if (roulette.mode === "single-player") {
    return playerId === roulette.targetPlayerId;
  }
  // Frozen roster: players who join mid-phase sit out this round.
  if (Array.isArray(roulette.expectedPlayerIds)) {
    return roulette.expectedPlayerIds.includes(playerId);
  }
  return playerId !== getControllerId();
}

function getRouletteExpectedCount(roulette) {
  if (!roulette?.active) {
    return 0;
  }
  if (roulette.mode === "single-player") {
    return 1;
  }
  // Frozen at phase start: joins don't deadlock, departs don't early-finalize.
  if (Array.isArray(roulette.expectedPlayerIds)) {
    return roulette.expectedPlayerIds.length;
  }
  return getRoulettePlayers().length;
}

function getRouletteFinalValue(roulette) {
  const values = Object.values(roulette?.selections || {}).map((selection) => Number(selection.value) || 0);
  if (values.length === 0) {
    return 0;
  }
  if (roulette.mode === "highest") {
    return Math.max(...values);
  }
  if (roulette.mode === "single-player") {
    const targetSelection = roulette.selections?.[roulette.targetPlayerId] || null;
    return Number(targetSelection?.value || 0);
  }
  return values.reduce((total, value) => total + value, 0);
}

// =============================================================================
// Roulette animation — re-renders every 500 ms while roulette is active.
// The interval persists for the whole session (a cheap status check when
// idle) so EVERY screen animates every phase. It used to self-clear the
// first time it saw a non-roulette status — i.e. 500ms after login — so only
// the host (restarted via startRoulettePhase) ever animated and all other
// screens froze on the first frame. Start stays idempotent.
// =============================================================================
function startRouletteAnimationLoop() {
  if (rouletteAnimationInterval) {
    return;
  }
  rouletteAnimationInterval = setInterval(() => {
    if (getRound().status === ROUND_STATUSES.ROULETTE) {
      scheduleRender(render);
    }
  }, 500);
}
function stopRouletteAnimationLoop() {
  if (rouletteAnimationInterval) {
    clearInterval(rouletteAnimationInterval);
    rouletteAnimationInterval = null;
  }
}

function getSelectedRouletteTarget(settings, players) {
  if (settings.rouletteMode !== "single-player" || players.length === 0) {
    return null;
  }

  const preferredId = settings.rouletteSinglePlayerTarget;
  if (typeof preferredId === "string" && preferredId !== "random") {
    const preferredPlayer = players.find((player) => player.id === preferredId);
    if (preferredPlayer) {
      return preferredPlayer;
    }
  }

  const randomIndex = Math.floor(Math.random() * players.length);
  return players[randomIndex] || null;
}

// Coopertition pick-a-value: each group fields one rep — the slot that most
// recently earned a correct buzz ruling (fallback slot 0). Stored per device.
function getCoopLastCorrect() {
  return getSafeState("coopLastCorrect", {});
}

function getCoopRepSlot(deviceId) {
  const stored = Number((getCoopLastCorrect() || {})[deviceId]);
  const count = getCoopSlotCount(deviceId);
  if (Number.isInteger(stored) && stored >= 0 && stored < count && !isCoopSlotFrozen(deviceId, stored)) return stored;
  return 0;
}

function getRouletteRepKeyForDevice(roulette, deviceId) {
  const map = roulette?.repCoopKeys || {};
  if (typeof map[deviceId] === "string" && map[deviceId]) return map[deviceId];
  return getCoopScoreKey(deviceId, getCoopRepSlot(deviceId));
}

// Truthy when the given score key (or device id) is its device's rep for
// this roulette phase. Used for dance faces + picker highlight.
function getRouletteRepForDevice(roulette, scoreKeyOrDeviceId) {
  if (!roulette) return null;
  if (isCoopScoreKey(scoreKeyOrDeviceId)) {
    const parsed = parseCoopScoreKey(scoreKeyOrDeviceId);
    if (!parsed) return null;
    const rep = getRouletteRepKeyForDevice(roulette, parsed.deviceId);
    return rep === scoreKeyOrDeviceId ? rep : null;
  }
  if (typeof scoreKeyOrDeviceId === "string" && scoreKeyOrDeviceId) {
    return getRouletteRepKeyForDevice(roulette, scoreKeyOrDeviceId);
  }
  return null;
}

// When all expected players have locked in, compute final value and close
function maybeFinalizeRoulettePhase() {
  if (!isHost()) {
    return false;
  }

  const round = getRound();
  const roulette = round.roulette;
  if (round.status !== ROUND_STATUSES.ROULETTE || !roulette?.active) {
    return false;
  }

  const expectedCount = getRouletteExpectedCount(roulette);
  const completedCount = Array.isArray(roulette.completedPlayerIds) ? roulette.completedPlayerIds.length : 0;
  if (completedCount < expectedCount) {
    return false;
  }

  const settings = getSettings();
  const finalValue = clamp(getRouletteFinalValue(roulette), 1, roulette.ceiling || normalizeRouletteTopAmount(settings.rouletteTopAmount));
  const finishedAt = now();

  // Leaving pick-a-value drops coop faces back to idle.
  setState("coopMoods", {}, true);

  setState(
    "round",
    {
      ...round,
      status: ROUND_STATUSES.CLOSED,
      opensAt: null,
      closesAt: null,
      remainingCs: normalizeTimeOpen(settings.timeOpen) > 0 ? normalizeTimeOpen(settings.timeOpen) * 100 : null,
      winnerId: null,
      winnerTeam: null,
      winnerOption: null,
      winnerAnswer: null,
      winnerName: null,
      winnerCoopKey: null,
      coopControl: null,
      roulette: {
        ...roulette,
        active: false,
        finalValue,
        finishedAt,
      },
    },
    true,
  );
  render();
  return true;
}

// Host-only: transition from IDLE to ROULETTE (or directly to OPEN if no players)
function startRoulettePhase() {
  if (!isHost()) {
    if (isProducer()) { RPC.call("producer-action", { fn: "startRoulettePhase", args: [] }, RPC.Mode.HOST); return { ok: true }; }
    return { ok: false, reason: "Only host can start pick-a-value." };
  }

  const settings = getSettings();
  const round = getRound();
  const participants = currentParticipants();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), participants, getControllerId());
  if (hasUnassignedTeamPlayers(settings, participants, assignments)) {
    return { ok: false, reason: "Assign every player to a team before starting pick-a-value." };
  }
  const players = getRoulettePlayers();
  const topAmount = normalizeRouletteTopAmount(settings.rouletteTopAmount);
  const seed = Math.floor(Math.random() * 2147483647) + 1;
  const ceiling = settings.rouletteMode === "additive"
    ? Math.max(1, Math.floor(topAmount / Math.max(1, players.length || 1)))
    : topAmount;
  const targetPlayer = getSelectedRouletteTarget(settings, players);
  const repCoopKeys = {};
  if (isCoopMode(settings)) {
    players.forEach((player) => {
      repCoopKeys[player.id] = getCoopScoreKey(player.id, getCoopRepSlot(player.id));
    });
  }

  if (players.length === 0) {
    const fallbackOpen = normalizeTimeOpen(settings.timeOpen);
    setState(
      "round",
      {
        ...round,
        status: ROUND_STATUSES.OPEN,
        opensAt: now(),
        closesAt: fallbackOpen > 0 ? now() + fallbackOpen * 1000 : null,
        remainingCs: fallbackOpen > 0 ? fallbackOpen * 100 : null,
        winnerId: null,
        winnerTeam: null,
        winnerOption: null,
        winnerAnswer: null,
        winnerName: null,
        coopControl: null,
        roulette: {
          ...round.roulette,
          active: false,
          startedAt: null,
          mode: settings.rouletteMode,
          topAmount,
          ceiling,
          seed,
          targetPlayerId: null,
          targetPlayerName: null,
          selections: {},
          completedPlayerIds: [],
          expectedPlayerIds: [],
          finalValue: null,
          finishedAt: now(),
        },
      },
      true,
    );
    setState("pendingLogId", null, true);
    render();
    return { ok: true, message: "No players available for pick-a-value, opening buzzers." };
  }

  setState(
    "round",
    {
      ...round,
      status: ROUND_STATUSES.ROULETTE,
      opensAt: null,
      closesAt: null,
      remainingCs: normalizeTimeOpen(settings.timeOpen) > 0 ? normalizeTimeOpen(settings.timeOpen) * 100 : null,
        winnerId: null,
        winnerTeam: null,
        winnerOption: null,
        winnerAnswer: null,
        winnerName: null,
        winnerCoopKey: null,
        coopControl: null,
      buzzedPlayerIds: [],
      buzzCounts: {},
      roulette: {
        active: true,
        startedAt: now(),
        mode: settings.rouletteMode,
        topAmount,
        ceiling,
        seed,
        targetPlayerId: targetPlayer ? targetPlayer.id : null,
        targetPlayerName: targetPlayer ? getPlayerName(targetPlayer) : null,
        repCoopKeys,
        expectedPlayerIds: players.map((p) => p.id),
        selections: {},
        completedPlayerIds: [],
        finalValue: null,
        finishedAt: null,
      },
      screw: makeIdleScrew(),
    },
    true,
  );
  setState("pendingLogId", null, true);
  startRouletteAnimationLoop();
  render();
  return {
    ok: true,
    message: settings.rouletteMode === "single-player" && targetPlayer
      ? `${getPlayerName(targetPlayer)} will stop the pick-a-value.`
      : "Pick-a-value started.",
  };
}

// =============================================================================
// Render functions — each returns an HTML string for a UI region
// =============================================================================
function renderRoulettePanel(settings, round, mePlayer) {
  const roulette = round.roulette || {};
  const currentFrame = getRouletteFrame(roulette);
  const playerSelection = roulette.selections?.[mePlayer.id] || null;
  const completedCount = Array.isArray(roulette.completedPlayerIds) ? roulette.completedPlayerIds.length : 0;
  const expectedCount = getRouletteExpectedCount(roulette);
  const canStop = isRoulettePlayerAllowed(roulette, mePlayer.id) && !playerSelection;
  const modeLabel = {
    additive: getSnark("player.roulette.modeAdditive", "Additive"),
    highest: getSnark("player.roulette.modeHighest", "Highest value"),
    "single-player": getSnark("player.roulette.modeSingle", "Single-player"),
  }[roulette.mode || settings.rouletteMode] || getSnark("player.roulette.modeAdditive", "Additive");
  const targetText = roulette.mode === "single-player"
    ? roulette.targetPlayerName
      ? getSnark("player.roulette.onlyTarget", `Only ${roulette.targetPlayerName} can stop this round.`, { player: roulette.targetPlayerName })
      : getSnark("player.roulette.waitingTarget", "Waiting to choose a player.")
    : getSnark("player.roulette.everyoneStops", "Everyone can stop when they want to lock in their number.");
  const displayedValue = playerSelection ? Number(playerSelection.value || 0) : currentFrame.value;
  const displayedLabel = playerSelection ? getSnark("player.roulette.lockedLabel", "Locked") : currentFrame.label;
  const completedLabel = expectedCount > 0
    ? getSnark("player.roulette.playersLocked", `${completedCount}/${expectedCount} players locked in.`, { completed: completedCount, expected: expectedCount })
    : getSnark("player.roulette.waitingPlayers", "Waiting for players.");
  // Coopertition: telegraph this device's rep (last-correct slot) with dance/highlight.
  let coopRepLine = "";
  if (isCoopMode(settings) && !isControllerPlayer() && !isProducer()) {
    const repKey = getRouletteRepKeyForDevice(roulette, mePlayer.id);
    const repSlot = parseCoopScoreKey(repKey)?.slot ?? 0;
    const repName = getCoopSlotName(mePlayer.id, repSlot, getPlayerName(mePlayer));
    coopRepLine = `
      <div class="coop-slot is-picker">
        <div class="coop-slot-head">${getCoopCharHtml(repSlot, getCoopCharMoodForKey(repKey, round), "", repKey)}<strong>${escapeHtml(repName)}</strong><span class="muted">${getSnark("player.coop.repStopsShort", "stops for your group")}</span></div>
      </div>`;
  }

  return `
    <section class="card player-card roulette-card">
      <h2>${getSnark("player.roulette.title", "Pick a Value")}</h2>
      <p class="muted">${modeLabel} mode · Top amount ${roulette.topAmount || normalizeRouletteTopAmount(settings.rouletteTopAmount)} · Ceiling ${roulette.ceiling || 0}</p>
      ${coopRepLine}
      <div class="roulette-display" aria-live="polite">
        <span class="roulette-value">${displayedValue}</span>
        <span class="roulette-label">${displayedLabel}</span>
      </div>
      <p class="muted">${targetText}</p>
      <p class="muted">${completedLabel}</p>
      ${playerSelection
        ? `<p class="roulette-locked-note">${getSnark("player.roulette.youLocked", `You locked in ${Number(playerSelection.value || 0)}.`, { value: Number(playerSelection.value || 0) })}</p>`
        : `<button type="button" class="roulette-stop" data-roulette-stop ${canStop ? "" : "disabled"}>${getSnark("player.roulette.stopButton", "STOP")}</button>`}
    </section>
  `;
}

// One-shot coop face: plays once (~0.9s strip), then back to idle.
function scheduleCoopFaceClear(entryScoreKey, face) {
  setTimeout(() => {
    try {
      if (!isHost()) return;
      const cur = getCoopMoods();
      if (cur?.[entryScoreKey] === face) {
        const nextMoods = { ...cur };
        delete nextMoods[entryScoreKey];
        setState("coopMoods", nextMoods, true);
        render();
      }
    } catch {}
  }, 1500);
}

// =============================================================================
// Host applies/edits a scoring ruling for a log entry, handles screw reversal
// =============================================================================
function updateScoresForLogEntry(logId, newAwardedDelta, opts) {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "updateScoresForLogEntry", args: [logId, newAwardedDelta] }, RPC.Mode.HOST);
    return;
  }
  const log = getLog();
  const entryIndex = log.findIndex((entry) => entry.id === logId);
  if (entryIndex < 0) {
    return;
  }

  const entry = log[entryIndex];
  const round = getRound();
  const settings = getSettings();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
  const entryScoreKey = entry.scoreKey || getScoreKeyForPlayer(entry.playerId, settings, assignments);
  const oldAwarded = Number(entry.awardedDelta || 0);
  // Never let a non-finite ruling corrupt scores. Note: `NaN || 0` is 0, so
  // blank/nullish must be normalized first and NaN rejected after — otherwise
  // re-ruling a resolved entry with NaN silently resets it to 0.
  let nextAwarded = (newAwardedDelta === undefined || newAwardedDelta === null || newAwardedDelta === "")
    ? 0
    : Number(newAwardedDelta);
  // Never let a non-finite ruling corrupt scores (e.g. quick-ruling a log
  // entry with no base value would otherwise write NaN).
  if (!Number.isFinite(nextAwarded)) {
    return;
  }
  
  if (isVictimScrewActive(round) && round.screw?.screweeId === entry.playerId) {
    const bonus = getScrewBonus(settings);
    const screwBonus = nextAwarded >= 0 ? bonus : -bonus;
    nextAwarded = nextAwarded + screwBonus;
  }
  
  // All-screw: screwer gains +300 for each non-screwer wrong answer
  let allScrewBonus = 0;
  if (isAllScrewActive(round) && round.screw?.screwerId) {
    const screwerId = round.screw.screwerId;
    // Check if this entry is from a non-screwer (and not screwer's team in shared mode)
    const isScrewerEntry = entry.playerId === screwerId;
    let isScrewerTeam = false;
    if (!isScrewerEntry && settings.teamModeEnabled && settings.teamScoringMode === "shared") {
      const screwerTeam = getPlayerTeamColor(screwerId, assignments);
      const entryTeam = getPlayerTeamColor(entry.playerId, assignments);
      isScrewerTeam = screwerTeam && entryTeam === screwerTeam;
    }
    if (!isScrewerEntry && !isScrewerTeam && nextAwarded < 0) {
      allScrewBonus = ALL_SCREW_WRONG_BONUS;
    }
  }
  
  const diff = nextAwarded - oldAwarded;

  const scores = { ...getScores() };
  scores[entryScoreKey] = Number(scores[entryScoreKey] || 0) + diff;
  // Reverse any prior screw-mirror move so re-ruling the same entry while a
  // screw is active doesn't compound the screwer's bonus on every edit.
  if (entry.screwerScoreKey && Number.isFinite(Number(entry.screwerDelta))) {
    const priorKey = entry.screwerScoreKey;
    scores[priorKey] = Number(scores[priorKey] || 0) - Number(entry.screwerDelta);
  }
  let screwerScoreKey = null;
  let screwerDelta = 0;
  if (isVictimScrewActive(round) && round.screw?.screwerId) {
    screwerScoreKey = getScoreKeyForPlayer(round.screw?.screwerId, settings, assignments);
    const bonus = getScrewBonus(settings);
    const screwSign = nextAwarded >= 0 ? -bonus : bonus;
    scores[screwerScoreKey] = Number(scores[screwerScoreKey] || 0) + screwSign;
    screwerDelta = screwSign;
  }
  // All-screw bonus for screwer
  if (allScrewBonus > 0 && round.screw?.screwerId) {
    const screwerKey = getScoreKeyForPlayer(round.screw.screwerId, settings, assignments);
    // Avoid self-award if entry is from screwer (shouldn't happen due to check above, but safety)
    if (screwerKey !== entryScoreKey) {
      scores[screwerKey] = Number(scores[screwerKey] || 0) + allScrewBonus;
      screwerScoreKey = screwerKey;
      screwerDelta = allScrewBonus;
    }
  }

  const updatedLog = [...log];
  updatedLog[entryIndex] = {
    ...entry,
    awardedDelta: nextAwarded,
    screwerScoreKey,
    screwerDelta,
    resolved: true,
    updatedAt: now(),
  };

  setState("scores", scores, true);
  setState("gameLog", updatedLog, true);

  // Coopertition faces + last-correct rep tracking. Faces are multiple-choice
  // only (option set); text corrects still advance the last-correct rep.
  try {
    if (isCoopMode(settings) && entry.type === "buzz" && nextAwarded > 0 && isCoopScoreKey(entryScoreKey)) {
      const parsedKey = parseCoopScoreKey(entryScoreKey);
      if (parsedKey) setState("coopLastCorrect", { ...getCoopLastCorrect(), [parsedKey.deviceId]: parsedKey.slot }, true);
    }
    // Alliance faces: a small alliance (3 or fewer teammates) earns judged
    // faces on the buzzing player's pid key through the same coopMoods
    // pipeline (buzz faces already resolve from the round log, no write
    // needed). Larger alliances show no faces, so nothing is written.
    let allianceFaceEligible = false;
    if (!isCoopMode(settings) && settings.teamModeEnabled && settings.teamScoringMode !== "shared" && !isCoopScoreKey(entryScoreKey)) {
      try {
        const ownerTeam = getPlayerTeamColor(entry.playerId, assignments);
        allianceFaceEligible = Boolean(ownerTeam) && getTeamMembers(ownerTeam, currentParticipants(), assignments).length <= 3;
      } catch { allianceFaceEligible = false; }
    }
    if ((isCoopMode(settings) || allianceFaceEligible) && entry.type === "buzz" && entry.option !== null && entry.option !== undefined && (isCoopMoodKey(entryScoreKey, entry.playerId) || allianceFaceEligible)) {
      if (opts?.buzzFirst && nextAwarded !== 0) {
        // Instant-scoring path: points are already final, but the buzz face
        // (derived from buzzedPlayerIds) gets to play first — flip to the
        // judged face once the 0.9s buzz strip has finished. Single write,
        // so the judged face plays exactly once.
        const face = nextAwarded > 0 ? "correct" : "wrong";
        const roundId = currentRoundId();
        const epoch = coopFaceEpoch;
        setTimeout(() => {
          try {
            if (!isHost() || epoch !== coopFaceEpoch) return;
            if (currentRoundId() !== roundId) return;
            const fresh = (getLog() || []).find((e) => e && e.id === logId);
            if (!fresh || fresh.resolved !== true || Number(fresh.awardedDelta) !== nextAwarded) return;
            // A newer buzz for the same key supersedes this flip (re-buzz).
            const roundBuzzes = (getLog() || []).filter((e) => e && e.type === "buzz" && Number(e.roundId) === roundId
              && (e.scoreKey === entryScoreKey || e.coopKey === entryScoreKey));
            const latest = roundBuzzes[roundBuzzes.length - 1];
            if (!latest || latest.id !== logId) return;
            const cur = getCoopMoods();
            // A reset rewind ("rewind") never blocks a fresh face; anything
            // else already showing wins.
            if (!cur || (cur[entryScoreKey] !== undefined && cur[entryScoreKey] !== "rewind")) return;
            if (face === "correct") {
              setState("coopMoods", { ...cur, [entryScoreKey]: "correct" }, true);
              scheduleCoopFaceClear(entryScoreKey, face);
            } else {
              // Wrong holds its last frame until round reset (which rewinds it).
              setState("coopMoods", { ...cur, [entryScoreKey]: "wrong" }, true);
            }
            render();
          } catch {}
        }, 1000);
      } else if (nextAwarded > 0) {
        setState("coopMoods", { ...getCoopMoods(), [entryScoreKey]: "correct" }, true);
        // Correct plays once, then back to idle.
        scheduleCoopFaceClear(entryScoreKey, "correct");
      } else if (nextAwarded < 0) {
        // Wrong plays once, then holds its last frame until round reset.
        setState("coopMoods", { ...getCoopMoods(), [entryScoreKey]: "wrong" }, true);
      }
    }
  } catch {}
  // NOTE: coop sibling lockout is applied at the end of this function, after
  // all round writes (they use a stale round snapshot that would wipe it).

  const pendingId = getSafeState("pendingLogId", null);
  if (pendingId === logId) {
    setState("pendingLogId", null, true);
    if (round.status === ROUND_STATUSES.LOCKED) {
      // LAB-only: pausing on a positive ruling requires lockAfterBuzz — the
      // toggle alone never pauses (it is only rendered in LAB mode).
      const shouldCloseOnPointsGiven =
        Boolean(settings.lockAfterBuzz) && Boolean(settings.closeBuzzersOnPointsGiven) && nextAwarded > 0;
      // Coop: a correct solution locks the solving device's siblings out of
      // the round — other groups keep playing (no global close).
      const remainingCs = Number.isFinite(round.remainingCs) ? Math.max(0, Number(round.remainingCs)) : 0;
      const reopenAfterScrew = isVictimScrewActive(round) && Boolean(settings.reopenBuzzersAfterScrew);

      if (((isVictimScrewActive(round) || shouldCloseOnPointsGiven) && !reopenAfterScrew) || remainingCs <= 0) {
        setState(
          "round",
          {
            ...round,
            status: ROUND_STATUSES.CLOSED,
            winnerId: null,
            winnerTeam: null,
            winnerOption: null,
            winnerName: null,
            coopControl: null,
          },
          true,
        );
        // This ruling closed the round: batch-judge any other unresolved
        // preset entries of the round (the ruled entry is already resolved).
        try {
          finalizeRoundScoring(currentRoundId());
        } catch {}
        // Close screw mode after ruling
        closeScrewMode();
        render();
        return;
      }

      const reopenedAt = now();
      setState(
        "round",
        {
          ...round,
          status: ROUND_STATUSES.OPEN,
          opensAt: reopenedAt,
          closesAt: reopenedAt + remainingCs * 10,
          remainingCs,
          winnerId: null,
          winnerTeam: null,
          winnerOption: null,
          winnerAnswer: null,
          winnerName: null,
          // Reopening starts a fresh Jeopardy race.
          coopControl: null,
        },
        true,
      );
      // Close screw mode (resumes the main timer from the frozen value)
      closeScrewMode();
    }
  }

  // Coop: a correct solution locks the solving device's remaining slots out
  // of this round (one-response already blocks the scorer). Other groups
  // are unaffected and keep playing. Runs last so no stale round write can
  // wipe it.
  try {
    if (isCoopMode(settings) && entry.type === "buzz" && nextAwarded > 0) {
      const parsedLock = parseCoopScoreKey(entryScoreKey);
      const lockDeviceId = parsedLock ? parsedLock.deviceId : entry.playerId;
      if (lockDeviceId && getCoopSlotCount(lockDeviceId) > 1) {
        const curRound = getRound();
        const locked = new Set(curRound.buzzedPlayerIds || []);
        let touched = false;
        for (let slot = 0, n = getCoopSlotCount(lockDeviceId); slot < n; slot++) {
          const key = getCoopScoreKey(lockDeviceId, slot);
          if (!locked.has(key)) {
            locked.add(key);
            touched = true;
          }
        }
        if (touched) setState("round", { ...curRound, buzzedPlayerIds: [...locked] }, true);
      }
    }
  } catch {}

  // A correct ruling (via lockout above) may have completed the eligible
  // set — the no-lock auto-close runs before lockout is applied, so close a
  // completed round here instead of dangling OPEN for un-buzzable slots.
  try { maybeCloseCompletedRound(); } catch {}

  render();
}

// Force-set a delta (used by the F-You easter egg penalty)
function resolveLogEntryWithForcedDelta(logId, forcedDelta) {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "resolveLogEntryWithForcedDelta", args: [logId, forcedDelta] }, RPC.Mode.HOST);
    return;
  }

  const log = getLog();
  const entryIndex = log.findIndex((entry) => entry.id === logId);
  if (entryIndex < 0) {
    return;
  }

  const entry = log[entryIndex];
  const round = getRound();
  const settings = getSettings();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
  const entryScoreKey = entry.scoreKey || getScoreKeyForPlayer(entry.playerId, settings, assignments);
  const oldAwarded = Number(entry.awardedDelta || 0);
  const nextAwarded = Number(forcedDelta || 0);
  // Never let a non-finite forced delta corrupt scores (mirrors updateScoresForLogEntry).
  if (!Number.isFinite(nextAwarded)) {
    return;
  }
  const diff = nextAwarded - oldAwarded;

  const scores = { ...getScores() };
  scores[entryScoreKey] = Number(scores[entryScoreKey] || 0) + diff;

  const updatedLog = [...log];
  updatedLog[entryIndex] = {
    ...entry,
    awardedDelta: nextAwarded,
    resolved: true,
    updatedAt: now(),
  };

  setState("scores", scores, true);
  setState("gameLog", updatedLog, true);

  const pendingId = getSafeState("pendingLogId", null);
  if (pendingId === logId) {
    setState("pendingLogId", null, true);
    if (round.status === ROUND_STATUSES.LOCKED) {
      // LAB-only: pausing on a positive ruling requires lockAfterBuzz — the
      // toggle alone never pauses (it is only rendered in LAB mode).
      const shouldCloseOnPointsGiven =
        Boolean(settings.lockAfterBuzz) && Boolean(settings.closeBuzzersOnPointsGiven) && nextAwarded > 0;
      const remainingCs = Number.isFinite(round.remainingCs) ? Math.max(0, Number(round.remainingCs)) : 0;
      const reopenAfterScrew = isVictimScrewActive(round) && Boolean(settings.reopenBuzzersAfterScrew);

      if (((isVictimScrewActive(round) || shouldCloseOnPointsGiven) && !reopenAfterScrew) || remainingCs <= 0) {
        setState(
          "round",
          {
            ...round,
            status: ROUND_STATUSES.CLOSED,
            winnerId: null,
            winnerTeam: null,
            winnerOption: null,
            winnerName: null,
            coopControl: null,
          },
          true,
        );
        // This ruling closed the round: batch-judge any other unresolved
        // preset entries of the round (the ruled entry is already resolved).
        try {
          finalizeRoundScoring(currentRoundId());
        } catch {}
        closeScrewMode();
        render();
        return;
      }

      const reopenedAt = now();
      setState(
        "round",
        {
          ...round,
          status: ROUND_STATUSES.OPEN,
          opensAt: reopenedAt,
          closesAt: reopenedAt + remainingCs * 10,
          remainingCs,
          winnerId: null,
          winnerTeam: null,
          winnerOption: null,
          winnerAnswer: null,
          winnerName: null,
          coopControl: null,
        },
        true,
      );
      // Close screw mode (resumes the main timer from the frozen value)
      closeScrewMode();
    }
  }

  render();
}

// =============================================================================
// Record a buzz event into the game log
// =============================================================================
function pushBuzzLogEntry(player, { option = null, answerText = null, coopSlot = null, coopKey = null } = {}, timeLeftCs) {
  const settings = getSettings();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
  const teamColor = getPlayerTeamColor(player.id, assignments);
  let scoreKey = getScoreKeyForPlayer(player.id, settings, assignments);
  let displayName = getPlayerName(player);
  if (isCoopMode(settings) && coopKey) {
    scoreKey = coopKey;
    displayName = coopSlot !== null && coopSlot !== undefined
      ? getCoopSlotName(player.id, coopSlot, getPlayerName(player))
      : getCoopGroupName(player.id, getPlayerName(player));
  }
  const points = computeBasePoints(settings, timeLeftCs);
  // Forward-compat stamp for the Result Reviewer: when an episode is loaded,
  // record which playlist position this buzz belongs to. Reviewer v1 matches
  // per-question rows positionally and never depends on this field.
  let qIndex = null;
  try {
    if (activeEpisode && Array.isArray(activeEpisode.items) && activeEpisode.items.length) {
      const qi = Number(episodeIndex);
      if (Number.isInteger(qi) && qi >= 0 && qi < activeEpisode.items.length) qIndex = qi;
    }
  } catch {}
  const entry = {
    id: `${now()}-${Math.random().toString(36).slice(2, 8)}`,
    type: "buzz",
    ts: now(),
    roundId: currentRoundId(),
    qIndex,
    playerId: player.id,
    playerName: displayName,
    teamColor,
    scoreKey,
    coopSlot,
    coopKey,
    scoreTarget: scoreKey.startsWith("team:") ? `Team ${teamColor}` : displayName,
    option,
    answerText,
    timeLeftCs,
    scoringMode: settings.scoringMode,
    jackMultiplier: settings.jackMultiplier,
    uniformPoints: settings.uniformPoints,
    basePoints: points,
    awardedDelta: 0,
    resolved: false,
  };

  const log = getLog();
  setState("gameLog", [...log, entry], true);
  return entry;
}

// Auto-rule points when the host pre-set a correct answer for this round.
// Both sides are judged: correct answers award, wrong answers deduct.
// Without a preset there is nothing to judge against, so entries stay
// unresolved for manual host ruling.
function autoEvaluatePresetAnswer(logEntry, answerText, validOption, opts) {
  const currentRound = getRound();
  const settings = getSettings();
  if (settings.inputMode !== "text" && Array.isArray(currentRound.correctOptions) && currentRound.correctOptions.length > 0) {
    if (validOption !== null && validOption !== undefined) {
      const isCorrect = currentRound.correctOptions.map(Number).includes(Number(validOption));
      updateScoresForLogEntry(logEntry.id, isCorrect ? logEntry.basePoints : -logEntry.basePoints, opts);
    }
    return;
  }
  if (settings.inputMode === "text" && currentRound.correctAnswer) {
    if (answerText) {
      const isCorrect = normalizeAnswerForCompare(answerText) === normalizeAnswerForCompare(currentRound.correctAnswer);
      updateScoresForLogEntry(logEntry.id, isCorrect ? logEntry.basePoints : -logEntry.basePoints, opts);
    }
  }
}

// Batch-judge a closed round: auto-evaluate every still-unresolved buzz entry
// of roundId against the host preset (correct → +base, wrong → −base).
// Runs on OPEN → CLOSED transitions so neither scores nor analytics move while
// buzzers are open. Entries already resolved (manual rulings, F-You penalties)
// are skipped; rounds without a preset are left for manual ruling.
// Manual rulings still apply immediately, and LOCKED auto-eval is unchanged.
function finalizeRoundScoring(roundId) {
  if (!isHost()) return;
  const round = getRound();
  if (round.status !== ROUND_STATUSES.CLOSED) return;
  const rid = Number(roundId);
  if (!Number.isFinite(rid)) return;
  const settings = getSettings();
  const hasPreset = settings.inputMode === "text"
    ? Boolean(String(round.correctAnswer || "").trim())
    : Array.isArray(round.correctOptions) && round.correctOptions.length > 0;
  if (!hasPreset) return;
  const pending = (getLog() || []).filter(
    (e) => e && e.type === "buzz" && Number(e.roundId) === rid && !e.resolved,
  );
  for (const entry of pending) {
    try {
      if (settings.inputMode === "text") {
        if (!entry.answerText) continue;
        const isCorrect = normalizeAnswerForCompare(entry.answerText) === normalizeAnswerForCompare(round.correctAnswer);
        updateScoresForLogEntry(entry.id, isCorrect ? entry.basePoints : -entry.basePoints);
      } else if (entry.option !== null && entry.option !== undefined) {
        const isCorrect = (round.correctOptions || []).map(Number).includes(Number(entry.option));
        updateScoresForLogEntry(entry.id, isCorrect ? entry.basePoints : -entry.basePoints);
      }
    } catch {}
  }
}

// =============================================================================
// Host RPC handler — validate and record a player's buzz, auto-evaluate if
// the host pre-set a correct answer
// =============================================================================
function hostHandleBuzz(player, payload) {
  const settings = getSettings();
  const round = getRound();
  const players = currentParticipants();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, getControllerId());
  const playerTeamColor = getPlayerTeamColor(player.id, assignments);
  const shouldLockAfterBuzz = isVictimScrewActive(round) || (settings.lockAfterBuzz && !settings.rebuzzAllowed);
  const usingTextEntry = settings.inputMode === "text";
  let validOption = null;
  let answerText = null;

  // Coopertition: resolve the buzzing slot → composite score key.
  let buzzKey = player.id;
  let coopSlot = null;
  const coopActive = isCoopMode(settings);
  if (coopActive) {
    const count = getCoopSlotCount(player.id);
    if (count > 1) {
      coopSlot = Number(payload?.coopSlot);
      if (!Number.isInteger(coopSlot) || coopSlot < 0 || coopSlot >= count) {
        // Shared-grid tap carries no slot: attribute to this device's
        // controlling slot (first player in takes the points).
        const ctrl = parseCoopScoreKey(round.coopControl);
        if (ctrl && ctrl.deviceId === player.id) {
          coopSlot = ctrl.slot;
        } else {
          return { ok: false, reason: getSnark("player.coop.unknownSlot", "Unknown player slot for this device.") };
        }
      }
      if (isCoopSlotFrozen(player.id, coopSlot) || isCoopSlotMuted(settings, player.id, coopSlot)) {
        return { ok: false, reason: getSnark("player.coop.slotCannotBuzz", "That player cannot buzz right now.") };
      }
    } else {
      coopSlot = 0;
    }
    buzzKey = getCoopScoreKey(player.id, coopSlot);
  }

  if (settings.teamModeEnabled && !playerTeamColor) {
    return { ok: false, reason: getSnark("player.buzzer.notAssignedToTeam", "Host has not assigned you to a team yet.") };
  }

  if (usingTextEntry) {
    answerText = String(payload?.answerText || "").trim();
    if (!answerText) {
      return { ok: false, reason: getSnark("player.buzzer.answerEmpty", "Answer cannot be empty.") };
    }
    if (answerText.length > 120) {
      return { ok: false, reason: getSnark("player.buzzer.answerTooLong", "Answer is too long.") };
    }
  } else if (coopActive && (payload?.buzzIn === true || payload?.option === undefined || payload?.option === null)) {
    // Jeopardy buzz-in (Q/B/P key or slot BUZZ button): claims control of the
    // round for this slot without answering. No log entry — the later option
    // pick is the scored buzz.
    if (!canBuzz(buzzKey)) {
      return { ok: false, reason: getSnark("player.buzzer.buzzNotAllowed", "Buzzers are not open, disabled, or you already buzzed.") };
    }
    if (round.coopControl) {
      if (round.coopControl === buzzKey) {
        const holderName = getCoopSlotName(player.id, coopSlot, getPlayerName(player));
        return { ok: true, message: getSnark("player.coop.haveControl", `${holderName} has control — pick an answer.`, { player: holderName }) };
      }
      const holder = getCoopControlName(round);
      return { ok: false, reason: getSnark("player.coop.hasControl", `${holder} has control.`, { player: holder }) };
    }
    const holderName = getCoopSlotName(player.id, coopSlot, getPlayerName(player));
    setState("round", { ...round, coopControl: buzzKey }, true);
    render();
    return { ok: true, message: getSnark("player.coop.buzzedIn", `${holderName} buzzed in!`, { player: holderName }) };
  } else {
    validOption = Number(payload?.option);
    if (!Number.isInteger(validOption) || validOption < 1 || validOption > settings.optionCount) {
      return { ok: false, reason: getSnark("player.buzzer.invalidOption", "Invalid option.") };
    }
  }

  // Jeopardy control: only the controlling slot may answer.
  if (coopActive && round.coopControl && round.coopControl !== buzzKey) {
    const holder = getCoopControlName(round);
    return { ok: false, reason: getSnark("player.coop.hasControl", `${holder} has control.`, { player: holder }) };
  }

  if (!canBuzz(buzzKey, validOption === null ? undefined : validOption)) {
    return { ok: false, reason: getSnark("player.buzzer.buzzNotAllowed", "Buzzers are not open, disabled, or you already buzzed.") };
  }

  const timeLeftCs = isVictimScrewActive(round) && round.screw.frozenCs != null ? round.screw.frozenCs : getTimeLeftCs(round, settings);
  const buzzDisplayName = coopActive ? getCoopSlotName(player.id, coopSlot, getPlayerName(player)) : getPlayerName(player);
  const logEntry = pushBuzzLogEntry(
    player,
    {
      option: validOption,
      answerText,
      coopSlot,
      coopKey: coopActive ? buzzKey : null,
    },
    timeLeftCs,
  );
  const newlyBuzzedIds = coopActive
    ? [buzzKey]
    : settings.teamModeEnabled && settings.teamScoringMode === "shared"
      ? getAllBuzzedTeamMemberIds(player.id, players, assignments)
      : [player.id];
  const buzzedPlayerIds = [...new Set([...(round.buzzedPlayerIds || []), ...newlyBuzzedIds])];

  // A fresh buzz clears any stored correct/wrong face for that slot.
  if (coopActive) {
    const moods = { ...getCoopMoods() };
    if (moods[buzzKey] !== undefined) {
      delete moods[buzzKey];
      setState("coopMoods", moods, true);
    }
  }

  const nextRound = {
    ...round,
    buzzedPlayerIds,
    // Answering releases Jeopardy control so the next slot can buzz in.
    coopControl: coopActive ? null : round.coopControl,
    ...(validOption !== null && settings.rebuzzAllowed
      ? {
          buzzCounts: {
            ...(round.buzzCounts || {}),
            [buzzKey]: {
              ...((round.buzzCounts || {})[buzzKey] || {}),
              [validOption]: getPlayerOptionBuzzCount(round, buzzKey, validOption) + 1,
            },
          },
        }
      : {}),
  };

  const allEligibleBuzzed = !settings.rebuzzAllowed && isAllEligibleBuzzed(buzzedPlayerIds, settings);

  // F-You easter egg stays enabled in alliance/individual scoring but is
  // disabled under shared team scoring (penalty + scolding card don't fit teams).
  const fYouAllowed = !(settings.teamModeEnabled && settings.teamScoringMode === "shared") && settings.fYouEasterEggEnabled;
  if (usingTextEntry && fYouAllowed && isFYouEasterEggAnswer(answerText) && !isFYouCorrectAnswer(round)) {
    if (shouldLockAfterBuzz) {
      setState(
        "round",
        {
          ...nextRound,
          status: ROUND_STATUSES.LOCKED,
          winnerId: player.id,
          winnerCoopKey: coopActive ? buzzKey : null,
          winnerTeam: playerTeamColor,
          winnerOption: validOption,
          winnerAnswer: answerText,
          winnerName: buzzDisplayName,
          remainingCs: timeLeftCs,
          screw: { ...round.screw, screwTimerMs: 0 },
        },
        true,
      );
      setState("pendingLogId", logEntry.id, true);
    } else {
      setState(
        "round",
        {
          ...nextRound,
          status: allEligibleBuzzed ? ROUND_STATUSES.CLOSED : round.status,
          remainingCs: allEligibleBuzzed ? timeLeftCs : round.remainingCs,
          closesAt: allEligibleBuzzed ? null : round.closesAt,
          winnerTeam: null,
        },
        true,
      );
    }

    resolveLogEntryWithForcedDelta(logEntry.id, -(logEntry.basePoints * 2));
    return {
      ok: true,
      message: getSnark("player.easteregg.heading", F_YOU_EASTER_EGG_H2),
      easterEgg: {
        id: "f-you",
      },
    };
  }

  if (shouldLockAfterBuzz) {
    setState(
      "round",
      {
        ...nextRound,
        status: ROUND_STATUSES.LOCKED,
        winnerId: player.id,
        winnerCoopKey: coopActive ? buzzKey : null,
        winnerTeam: playerTeamColor,
        winnerOption: validOption,
        winnerAnswer: answerText,
        winnerName: buzzDisplayName,
        remainingCs: timeLeftCs,
        screw: { ...round.screw, screwTimerMs: 0 },
      },
      true,
    );
    setState("pendingLogId", logEntry.id, true);
    // If the Host pre-set a correct answer for this round, auto-evaluate immediately.
    // buzzFirst keeps the full lifecycle in coop: buzz holds while locked, then
    // the single judged-face flip plays once it resolves.
    try {
      autoEvaluatePresetAnswer(logEntry, answerText, validOption, coopActive ? { buzzFirst: true } : undefined);
    } catch (e) {
      // ignore auto-eval errors
    }
  } else {
    setState(
      "round",
      {
        ...nextRound,
        status: allEligibleBuzzed ? ROUND_STATUSES.CLOSED : round.status,
        remainingCs: allEligibleBuzzed ? timeLeftCs : round.remainingCs,
        closesAt: allEligibleBuzzed ? null : round.closesAt,
        winnerTeam: null,
      },
      true,
    );
    // Coopertition: judge each buzz immediately against the preset (both
    // sides — correct awards, wrong deducts) while the round stays open, so
    // points land instantly and other groups keep playing. buzzFirst lets the
    // buzz face play before the single judged-face flip. No pendingLogId is
    // set; host re-ruling from the log still works via the diff logic.
    // finalizeRoundScoring below then only covers the all-eligible CLOSED
    // edge (already-resolved entries are skipped). Without a preset there is
    // nothing to judge, so the entry stays unresolved for manual ruling.
    try {
      if (coopActive) autoEvaluatePresetAnswer(logEntry, answerText, validOption, { buzzFirst: true });
    } catch (e) {
      // ignore auto-eval errors
    }
    try {
      finalizeRoundScoring(currentRoundId());
    } catch (e) {
      // ignore finalize errors
    }
  }

  render();

  return {
    ok: true,
    message: shouldLockAfterBuzz
      ? usingTextEntry
        ? getSnark("player.buzzer.lockedInAnswer", `${buzzDisplayName} locked in an answer.`, { player: buzzDisplayName })
        : getSnark("player.buzzer.lockedInOption", `${buzzDisplayName} locked in option ${validOption}.`, { player: buzzDisplayName, option: validOption })
      : usingTextEntry
        ? getSnark("player.buzzer.submittedAnswer", `${buzzDisplayName} submitted an answer.`, { player: buzzDisplayName })
        : getSnark("player.buzzer.buzzedOption", `${buzzDisplayName} buzzed option ${validOption}.`, { player: buzzDisplayName, option: validOption }),
  };
}

// Stable key for a buzz payload so repeats of the same tap can be spotted.
function buzzPayloadKey(payload) {
  const p = payload || {};
  return [p.option ?? "", p.coopSlot ?? "", p.buzzIn ? "in" : "", p.answerText ?? ""].join("|");
}

// =============================================================================
// Player calls this to send their buzz to the host via RPC
// =============================================================================
async function submitResponse(payload) {
  if (isControllerPlayer() || isProducer()) {
    return;
  }
  // Spam-click guard (re-buzz off only — with re-buzz on every tap counts).
  let spamGuarded = false;
  try {
    const settings = getSettings();
    if (!settings.rebuzzAllowed) {
      const roundId = currentRoundId();
      // A new round clears the lock from the previous one.
      if (buzzLastSuccessRound !== null && buzzLastSuccessRound !== roundId) {
        buzzLastSuccessRound = null;
        buzzLastSuccessKey = "";
        buzzLastSuccessAt = 0;
      }
      if (buzzSendInFlight) {
        return;
      }
      const key = buzzPayloadKey(payload);
      if (buzzLastSuccessRound === roundId && buzzLastSuccessKey) {
        if (key === buzzLastSuccessKey) {
          // Same tap sent twice (double pointerdown / key repeat / retry
          // before the host state came back): already accepted, swallow.
          return;
        }
        if (!isCoopMode(settings) && now() - buzzLastSuccessAt < BUZZ_SPAM_WINDOW_MS) {
          // Different button within the spam window — the host would reject
          // this as already-buzzed, so don't send (or toast) a 2nd response.
          return;
        }
      }
      spamGuarded = true;
      buzzSendInFlight = true;
    }
  } catch {}
  // Optimistic buzz face: light this slot's buzz animation the moment the
  // key/button fires — host state lands a beat later through the log entry.
  // Shared-grid taps carry no slot; attribute to our control holder then.
  try {
    if (isCoopMode(getSettings())) {
      const myId = me()?.id;
      if (myId) {
        let previewSlot = Number(payload?.coopSlot);
        if (!Number.isInteger(previewSlot) || previewSlot < 0) {
          const count = getCoopSlotCount(myId);
          if (count <= 1) {
            previewSlot = 0;
          } else {
            const ctrl = parseCoopScoreKey(getRound()?.coopControl);
            previewSlot = (ctrl && ctrl.deviceId === myId) ? ctrl.slot : null;
          }
        }
        if (Number.isInteger(previewSlot) && previewSlot >= 0 && previewSlot < 3) {
          noteCoopLocalBuzz(getCoopScoreKey(myId, previewSlot));
        }
      }
    }
  } catch {}
  try {
    const result = await RPC.call("buzz", payload, RPC.Mode.HOST);
    if (spamGuarded) {
      buzzSendInFlight = false;
      if (result?.ok === true) {
        buzzLastSuccessAt = now();
        buzzLastSuccessKey = buzzPayloadKey(payload);
        try { buzzLastSuccessRound = currentRoundId(); } catch { buzzLastSuccessRound = null; }
      }
    }
    if (result?.ok === false) {
      setBuzzNotice(result.reason || getSnark("player.buzzer.buzzBlocked", "Buzz blocked."));
      render();
      return;
    }
    if (result?.easterEgg?.id === "f-you") {
      fYouEasterEggUnlocked = true;
    }
    if (result?.message) {
      setBuzzNotice(result.message);
    } else {
      setBuzzNotice(getSnark("player.buzzer.buzzSent", "Buzz sent."));
    }
    render();
  } catch {
    if (spamGuarded) buzzSendInFlight = false;
    setBuzzNotice(getSnark("player.buzzer.buzzSendFailed", "Could not send buzz. Check connection/room."));
    render();
  }
}

// =============================================================================
// Host actions — open, close, reset round, start bingo, etc.
// =============================================================================
// A CLOSED round is terminal — all answers in, timer elapsed, or ruled shut —
// unless it was only paused mid-round (pausedFrom ROUND_STATUSES.OPEN). Terminal rounds
// can't be paused, resumed, reopened, or re-preset: reset the round or enable
// re-buzz to continue. pausedFrom is only ever null/ROUND_STATUSES.OPEN (see pauseBuzzers,
// resumeBuzzers, openBuzzers), so anything else-but-ROUND_STATUSES.OPEN is terminal.
function isTerminallyClosedRound(round) {
  return round?.status === ROUND_STATUSES.CLOSED && round?.pausedFrom !== ROUND_STATUSES.OPEN;
}

// New-round face sweep: held "wrong" faces flip to reverse playback
// ("rewind") for ~1s, then drop to idle; every other stored face clears
// instantly. Runs on both openBuzzers (new round) and resetRound (idle),
// so a wrong always holds its last frame until the next round starts.
function rewindCoopWrongFaces() {
  try {
    coopFaceEpoch++;
    const moods = getCoopMoods();
    const keys = Object.keys(moods || {});
    if (keys.length === 0) return;
    const wrongKeys = keys.filter((k) => moods[k] === "wrong");
    if (wrongKeys.length === 0) {
      setState("coopMoods", {}, true);
      return;
    }
    const next = {};
    for (const k of wrongKeys) next[k] = "rewind";
    setState("coopMoods", next, true);
    const epoch = coopFaceEpoch;
    setTimeout(() => {
      try {
        if (!isHost() || epoch !== coopFaceEpoch) return;
        const cur = getCoopMoods();
        const stale = Object.keys(cur || {}).filter((k) => cur[k] === "rewind");
        if (stale.length === 0) return;
        const cleared = { ...cur };
        for (const k of stale) delete cleared[k];
        setState("coopMoods", cleared, true);
        render();
      } catch {}
    }, 1000);
  } catch {
    try { setState("coopMoods", {}, true); } catch {}
  }
}

function openBuzzers() {
  if (isTerminallyClosedRound(getRound()) && !getSettings().rebuzzAllowed) {
    setBuzzNotice(getSnark("shared.round.terminalClosed", "Round is closed — reset the round or enable re-buzz to play again."));
    render();
    return;
  }
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "openBuzzers", args: [] }, RPC.Mode.HOST);
    return;
  }
  if (isRoadkillMode()) {
    setBuzzNotice("Roadkill runs from its own host panel.");
    render();
    return;
  }
  console.log("openBuzzers: host triggered");
  const settings = getSettings();
  const round = getRound();
  const players = currentParticipants();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, getControllerId());
  if (isTeamSelectActive()) {
    setBuzzNotice("Close team selection before opening buzzers.");
    render();
    return;
  }
  if (hasUnassignedTeamPlayers(settings, players, assignments)) {
    setBuzzNotice("Assign every player to a team before opening buzzers.");
    render();
    return;
  }
  if (settings.valueSelectionMethod === "roulette" && (round.roulette?.finalValue === null || round.roulette?.finalValue === undefined)) {
    setBuzzNotice("Start pick-a-value first to set the round value.");
    render();
    return;
  }
  // Coopertition without lock-after-buzz needs a pre-set answer so correct
  // picks auto-award while the round stays open.
  if (isCoopMode(settings) && !settings.lockAfterBuzz) {
    const hasPreset = settings.inputMode === "text"
      ? Boolean(String(round.correctAnswer || "").trim())
      : Array.isArray(round.correctOptions) && round.correctOptions.length > 0;
    if (!hasPreset) {
      setBuzzNotice("Set a pre-set correct answer first — or enable lock-after-buzz — before opening buzzers.");
      render();
      return;
    }
  }
  const openedAt = now();
  const safeTimeOpen = normalizeTimeOpen(settings.timeOpen);
  const closesAt = safeTimeOpen > 0 ? openedAt + safeTimeOpen * 1000 : null;
  const nextRoundNumber = (() => {
    const n = Number(round.roundNumber);
    return Number.isFinite(n) && n >= 0 ? Math.trunc(n) + 1 : 1;
  })();
  setState(
    "round",
    {
      ...round,
      status: ROUND_STATUSES.OPEN,
      opensAt: openedAt,
      closesAt,
      remainingCs: safeTimeOpen > 0 ? safeTimeOpen * 100 : null,
      roundNumber: nextRoundNumber,
      pausedFrom: null,
      winnerId: null,
      winnerTeam: null,
      winnerOption: null,
      winnerAnswer: null,
      winnerName: null,
      winnerCoopKey: null,
      coopControl: null,
      buzzedPlayerIds: [],
      buzzCounts: {},
      roulette: {
        ...round.roulette,
        active: false,
        startedAt: null,
        mode: settings.rouletteMode,
        topAmount: normalizeRouletteTopAmount(settings.rouletteTopAmount),
        ceiling: 0,
        targetPlayerId: null,
        targetPlayerName: null,
        selections: {},
        completedPlayerIds: [],
        finalValue: round.roulette?.finalValue ?? null,
        finishedAt: null,
      },
      screw: makeIdleScrew(),
      screwsUsedBy: [],
    },
    true,
  );
  setState("pendingLogId", null, true);
  // A new round resets analytics: drop the audience mirror so the previous
  // round's results don't linger into the new round. Host card already follows
  // the current round (post-round only in coop). Only writes when active.
  try {
    if (getAnalyticsSpotlight()) setState("analyticsSpotlight", { active: false, startedAt: 0 }, true);
  } catch {}
  // A new round rewinds held wrong faces: reverse playback, then idle.
  // Correct faces already self-cleared; anything left drops instantly.
  try { rewindCoopWrongFaces(); } catch {}
  render();
}
// remainingCs). Only valid from OPEN — LOCKED already freezes the clock for
// the pending ruling, so pausing there is a no-op with a notice.
function pauseBuzzers() {
  if (!isHost()) { if (isProducer()) RPC.call("producer-action", { fn: "pauseBuzzers", args: [] }, RPC.Mode.HOST); return; }
  console.log("pauseBuzzers: host triggered");
  const settings = getSettings();
  const round = getRound();
  if (round.status === ROUND_STATUSES.LOCKED) {
    setBuzzNotice("Timer is already paused for the ruling.");
    render();
    return;
  }
  if (round.status === ROUND_STATUSES.CLOSED) {
    setBuzzNotice(getSnark("shared.round.alreadyClosed", "Round is already closed."));
    render();
    return;
  }
  if (round.status !== ROUND_STATUSES.OPEN) {
    render();
    return;
  }
  const timeLeftCs = getTimeLeftCs(round, settings);
  const safeRemaining = timeLeftCs === null || timeLeftCs === undefined
    ? null
    : (Number.isFinite(Number(timeLeftCs)) ? Math.max(0, Number(timeLeftCs)) : 0);
  setState(
    "round",
    {
      ...round,
      status: ROUND_STATUSES.CLOSED,
      remainingCs: safeRemaining,
      pausedFrom: ROUND_STATUSES.OPEN,
      winnerId: null,
      winnerTeam: null,
      winnerOption: null,
      winnerAnswer: null,
      winnerName: null,
      winnerCoopKey: null,
      coopControl: null,
      roulette: {
        ...round.roulette,
        active: false,
      },
      screw: makeIdleScrew(),
    },
    true,
  );
  setState("pendingLogId", null, true);
  // Pausing closes the round: batch-judge any still-unresolved preset
  // entries so scores/analytics land now that buzzers are closed.
  try {
    finalizeRoundScoring(currentRoundId());
  } catch {}
  render();
}

// Resume a paused timer: CLOSED with remaining time left goes back to OPEN
// (or LOCKED if it was paused mid-ruling via the RPC race path), preserving
// buzzed players — unlike openBuzzers which starts a fresh round.
function resumeBuzzers() {
  if (!isHost()) { if (isProducer()) RPC.call("producer-action", { fn: "resumeBuzzers", args: [] }, RPC.Mode.HOST); return; }
  console.log("resumeBuzzers: host triggered");
  const round = getRound();
  if (round.status !== ROUND_STATUSES.CLOSED) {
    render();
    return;
  }
  const rawRemaining = round.remainingCs;
  const untimedResume = rawRemaining === null || rawRemaining === undefined;
  const safeRemaining = untimedResume
    ? null
    : (Number.isFinite(Number(rawRemaining)) ? Math.max(0, Number(rawRemaining)) : 0);
  if (!untimedResume && safeRemaining <= 0) {
    setBuzzNotice("No time left — open a new round.");
    render();
    return;
  }
  // Terminal closes (all answers in, timer elapsed, ruled shut) are final:
  // only a mid-round pause may resume — unless re-buzz is on, in which case
  // players can answer the reopened round again.
  if (round.pausedFrom !== ROUND_STATUSES.OPEN && !getSettings().rebuzzAllowed) {
    setBuzzNotice(getSnark("shared.round.terminalClosed", "Round is closed — reset the round or enable re-buzz to play again."));
    render();
    return;
  }
  const resumeToLocked = round.pausedFrom === ROUND_STATUSES.LOCKED && getSafeState("pendingLogId", null);
  const resumedAt = now();
  setState(
    "round",
    {
      ...round,
      status: resumeToLocked ? ROUND_STATUSES.LOCKED : ROUND_STATUSES.OPEN,
      opensAt: round.opensAt,
      closesAt: untimedResume ? null : resumedAt + safeRemaining * 10,
      remainingCs: safeRemaining,
      pausedFrom: null,
    },
    true,
  );
  render();
}

// Back-compat alias: old producer clients / tests calling "closeBuzzers".
function closeBuzzers() {
  return pauseBuzzers();
}

// =============================================================================
// Bingo / "Wen Dit Happn" mode — host starts, sets target, cycles items
// =============================================================================
function startBingo() {
  if (!isHost()) return;
  const isWen = isWenDitHapnMode();
  let items, word;
  if (isWen) {
    items = [...WEN_DIT_HAPN_ITEMS];
    word = "";
  } else {
    const draftWord = String(document.querySelector("#bingo-word")?.value || "").trim().toUpperCase();
    if (draftWord.length !== 5 || !/^[A-Z]{5}$/.test(draftWord)) {
      setBuzzNotice("Enter a 5-letter word.");
      render();
      return;
    }
    if (new Set(draftWord).size !== draftWord.length) {
      setBuzzNotice("Bingo words cannot repeat letters.");
      render();
      return;
    }
    word = draftWord;
    items = word.split("");
  }
  const itemStates = items.map(() => ({ collectedBy: null }));
  // Preserve a pre-seeded target (episode runner) when starting fresh on the
  // same word — otherwise loading a question would lose its answer the
  // moment the host presses Start. Mid-game re-starts (active) still reset
  // the target, exactly as before.
  let targetIndex = -1;
  try {
    const prev = getBingo();
    if (!prev.active && prev.word === word && Number.isInteger(prev.targetIndex) && prev.targetIndex >= 0 && prev.targetIndex < items.length) {
      targetIndex = prev.targetIndex;
    }
  } catch {}
  setState("bingo", {
    active: true,
    word,
    items,
    itemStates,
    targetIndex,
    cycling: false,
    currentLitIndex: -1,
    currentLitSlot: 0,
    currentLitTs: 0,
    collectedCounts: {},
    winner: null,
    playerItems: {},
    scoredTracks: {},
  }, true);
  setBuzzNotice(`${isWen ? "Wen Dit Happn" : "Bingo"} started!`);
  render();
}

// Stop bingo mode and clear cycling interval
function endBingo() {
  if (!isHost()) return;
  if (bingoCycleInterval) {
    clearInterval(bingoCycleInterval);
    bingoCycleInterval = null;
  }
  bingoCycleQueue = [];
  setState("bingo", { ...getBingo(), active: false, cycling: false, currentLitIndex: -1, currentLitSlot: 0 }, true);
  setBuzzNotice(`${isWenDitHapnMode() ? "Wen Dit Happn" : "Bingo"} stopped.`);
  render();
}

// Host picks which item is the correct target (locked while cycling)
function setBingoTarget(index) {
  if (!isHost()) return;
  const bingo = getBingo();
  if (bingo.cycling) return;
  if (!Array.isArray(bingo.items) || index < 0 || index >= bingo.items.length) return;
  // A new target re-arms locked-out coop siblings and per-track scoring.
  setState("bingo", { ...bingo, targetIndex: index, currentLitIndex: -1, currentLitSlot: 0, coopLockout: {}, scoredTracks: {} }, true);
  render();
}

// Fisher-Yates shuffle of indices 0..n-1, used by "Less random bingo" cycling
function shuffledIndices(n) {
  const arr = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// Draw the next lit index, preserving the less-random queue invariant (every
// option appears once per full cycle). Mutates bingoCycleQueue.
function drawNextBingoLitIndex(itemCount, currentLitIndex) {
  if (getSettings().bingoLessRandom) {
    if (bingoCycleQueue.length === 0) {
      bingoCycleQueue = shuffledIndices(itemCount);
      if (bingoCycleQueue.length > 1 && bingoCycleQueue[0] === currentLitIndex) {
        [bingoCycleQueue[0], bingoCycleQueue[1]] = [bingoCycleQueue[1], bingoCycleQueue[0]];
      }
    }
    return bingoCycleQueue.shift();
  }
  let nextIdx;
  do {
    nextIdx = Math.floor(Math.random() * itemCount);
  } while (nextIdx === currentLitIndex && itemCount > 1);
  return nextIdx;
}

// Single cycling tick shared by the interval loop. Exported as a named
// function (not an inline closure) so the correct-buzz continue path can
// restart the same behavior instead of diverging.
function advanceBingoCycleTick() {
  if (!isHost()) return;
  const cur = getBingo();
  if (!cur.active || !cur.cycling) return;
  const nextIdx = drawNextBingoLitIndex(cur.items.length, cur.currentLitIndex);
  setState("bingo", { ...cur, currentLitIndex: nextIdx, currentLitSlot: (cur.currentLitSlot || 0) + 1, currentLitTs: now() }, true);
}

function ensureBingoCycleLoop() {
  if (bingoCycleInterval) return;
  bingoCycleInterval = setInterval(advanceBingoCycleTick, BINGO_ITEM_CHANGE_INTERVAL_MS);
}

// Begin rapidly cycling through items so players must buzz at the right moment
function startBingoCycling() {
  if (!isHost()) return;
  const bingo = getBingo();
  if (bingo.targetIndex < 0) {
    setBuzzNotice("Select a target first.");
    render();
    return;
  }
  let firstIndex;
  if (getSettings().bingoLessRandom) {
    bingoCycleQueue = shuffledIndices(bingo.items.length);
    firstIndex = bingoCycleQueue.shift();
  } else {
    firstIndex = Math.floor(Math.random() * bingo.items.length);
  }
  setState("bingo", {
    ...bingo,
    cycling: true,
    currentLitIndex: firstIndex,
    currentLitSlot: 0,
    currentLitTs: now(),
  }, true);
  if (bingoCycleInterval) clearInterval(bingoCycleInterval);
  bingoCycleInterval = setInterval(advanceBingoCycleTick, BINGO_ITEM_CHANGE_INTERVAL_MS);
  render();
}

// Stop cycling animation without resolving the target
function stopBingoCycling() {
  if (!isHost()) return;
  if (bingoCycleInterval) {
    clearInterval(bingoCycleInterval);
    bingoCycleInterval = null;
  }
  bingoCycleQueue = [];
  const bingo = getBingo();
  setState("bingo", { ...bingo, cycling: false, currentLitIndex: -1, currentLitSlot: 0, currentLitTs: 0 }, true);
  render();
}

// Host RPC handler for bingo buzzes — compares observed litIndex to target
function handleBingoBuzz(player, payload) {
  const bingo = getBingo();
  if (!bingo.active || !bingo.cycling) {
    return { ok: false, reason: getSnark("player.bingo.notActive", "Not active.") };
  }
  const settings = getSettings();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
  const teamColor = getPlayerTeamColor(player.id, assignments);
  if (settings.teamModeEnabled && !teamColor) {
    return { ok: false, reason: getSnark("player.buzzer.notAssignedToTeam", "Host has not assigned you to a team yet.") };
  }
  // Coopertition: resolve the buzzing slot; siblings of a correct scorer wait
  // for the next target.
  let coopSlot = 0;
  let trackKey = getTeamTrackKey(player.id, settings, assignments);
  let scoreKey = getScoreKeyForPlayer(player.id, settings, assignments);
  let buzzName = getPlayerName(player);
  const coopActive = isCoopMode(settings);
  if (coopActive) {
    const count = getCoopSlotCount(player.id);
    if (count > 1) {
      coopSlot = Number(payload?.coopSlot);
      if (!Number.isInteger(coopSlot) || coopSlot < 0 || coopSlot >= count) {
        return { ok: false, reason: getSnark("player.coop.unknownSlot", "Unknown player slot for this device.") };
      }
      if (isCoopSlotFrozen(player.id, coopSlot) || isCoopSlotMuted(settings, player.id, coopSlot)) {
        return { ok: false, reason: getSnark("player.coop.slotCannotBuzz", "That player cannot buzz right now.") };
      }
    }
    const myKey = getCoopScoreKey(player.id, coopSlot);
    const lockout = bingo.coopLockout || {};
    if (lockout[player.id] && lockout[player.id] !== myKey) {
      return { ok: false, reason: getSnark("player.coop.bingoSiblingLocked", "Your teammate collected that one — wait for the next round.") };
    }
    trackKey = myKey;
    scoreKey = myKey;
    buzzName = getCoopSlotName(player.id, coopSlot, getPlayerName(player));
  }
  if (!isBingoActiveViewer(bingo, payload?.litSlot, player.id, settings, assignments)) {
    return { ok: false, reason: getSnark("player.bingo.notYourTurn", "Not your turn — wait for your teammate to call the letter!") };
  }
  const observedIndex = payload?.litIndex;
  if (observedIndex === undefined || observedIndex < 0) {
    return { ok: false, reason: getSnark("player.bingo.invalid", "Invalid.") };
  }
  const targetIndex = bingo.targetIndex;
  const playerItems = bingo.playerItems || {};
  const collected = playerItems[trackKey] || [];
  const scoredTracks = bingo.scoredTracks || {};
  const scoredForTarget = Array.isArray(scoredTracks[targetIndex]) ? scoredTracks[targetIndex] : [];
  if (observedIndex === targetIndex) {
    const isWen = isWenDitHapnMode();
    // Each track scores once per target so "multiple correct" lets other
    // players score too instead of letting one player farm the same target.
    if (isWen ? scoredForTarget.includes(trackKey) : collected.includes(targetIndex)) {
      return { ok: false, reason: getSnark("player.bingo.alreadyCollected", "You already got that one — let someone else buzz!") };
    }
    let newPlayerItems = playerItems;
    let collectedCounts = bingo.collectedCounts || {};
    let winner = null;
    if (isWenDitHapnMode()) {
      // Wen Dit Happn has no collection — just score, no tile ownership
      newPlayerItems = playerItems;
      collectedCounts = bingo.collectedCounts || {};
      winner = null;
    } else {
      newPlayerItems = { ...playerItems, [trackKey]: [...collected, targetIndex] };
      collectedCounts = { ...bingo.collectedCounts };
      collectedCounts[trackKey] = (collectedCounts[trackKey] || 0) + 1;
      if ((collectedCounts[trackKey] || 0) >= (Array.isArray(bingo.items) ? bingo.items.length : 0)) {
        winner = trackKey;
      }
    }
    const nextScoredTracks = { ...scoredTracks, [targetIndex]: [...scoredForTarget, trackKey] };
    const scores = { ...getScores() };
    scores[scoreKey] = Number(scores[scoreKey] || 0) + BINGO_CORRECT_POINTS;
    setState("scores", scores, true);
    const log = getLog();
    setState("gameLog", [...log, {
      id: `${now()}-${Math.random().toString(36).slice(2, 8)}`,
      type: "bingo", ts: now(), roundId: currentRoundId(), playerId: player.id,
      playerName: coopActive ? buzzName : getPlayerName(player), teamColor,
      scoreKey,
      coopSlot: coopActive ? coopSlot : null,
      coopKey: coopActive ? scoreKey : null,
      scoreTarget: scoreKey.startsWith("team:") ? `Team ${teamColor}` : (coopActive ? buzzName : getPlayerName(player)),
      item: bingo.items[targetIndex],
      result: "correct", points: BINGO_CORRECT_POINTS,
      basePoints: BINGO_CORRECT_POINTS,
      awardedDelta: BINGO_CORRECT_POINTS,
      resolved: true,
    }], true);
    const allowMultiple = getSettings().bingoAllowMultipleCorrect === true;
    // Coop sibling lockout: teammates of the scorer wait for the next target.
    const nextLockout = coopActive ? { ...(bingo.coopLockout || {}), [player.id]: scoreKey } : bingo.coopLockout;
    // A full-board winner ends cycling even when multiple-correct is on.
    const keepCycling = allowMultiple && !winner;
    if (!keepCycling) {
      if (bingoCycleInterval) { clearInterval(bingoCycleInterval); bingoCycleInterval = null; }
      bingoCycleQueue = [];
      setState("bingo", {
        ...bingo, playerItems: newPlayerItems,
        collectedCounts, winner, cycling: false, currentLitIndex: -1, currentLitSlot: 0, currentLitTs: 0,
        coopLockout: nextLockout, scoredTracks: nextScoredTracks,
      }, true);
    } else {
      const nextIdx = drawNextBingoLitIndex(bingo.items.length, targetIndex);
      ensureBingoCycleLoop();
      setState("bingo", {
        ...bingo, playerItems: newPlayerItems,
        collectedCounts, winner, cycling: true, currentLitIndex: nextIdx, currentLitSlot: (bingo.currentLitSlot || 0) + 1, currentLitTs: now(),
        coopLockout: nextLockout, scoredTracks: nextScoredTracks,
      }, true);
    }
    render();
    return { ok: true, message: getSnark("player.outcome.bingoCorrect", "Correct! +500") };
  } else {
    const scores = { ...getScores() };
    scores[scoreKey] = Number(scores[scoreKey] || 0) + BINGO_INCORRECT_POINTS;
    setState("scores", scores, true);
    const log = getLog();
    setState("gameLog", [...log, {
      id: `${now()}-${Math.random().toString(36).slice(2, 8)}`,
      type: "bingo", ts: now(), roundId: currentRoundId(), playerId: player.id,
      playerName: coopActive ? buzzName : getPlayerName(player), teamColor,
      scoreKey,
      coopSlot: coopActive ? coopSlot : null,
      coopKey: coopActive ? scoreKey : null,
      scoreTarget: scoreKey.startsWith("team:") ? `Team ${teamColor}` : (coopActive ? buzzName : getPlayerName(player)),
      item: bingo.items[observedIndex],
      result: "incorrect", points: BINGO_INCORRECT_POINTS,
      basePoints: BINGO_INCORRECT_POINTS,
      awardedDelta: BINGO_INCORRECT_POINTS,
      resolved: true,
    }], true);
    render();
    return { ok: true, message: getSnark("player.outcome.bingoIncorrect", "Incorrect! -500") };
  }
}

// =============================================================================
// Roadkill — host-only game logic
// The stream is driven by a host interval (roadkillHostTick, booted once). The
// rules are fixed: +correctPoints for the connector, −penaltyPoints for a miss,
// one guess per player/team/slot per word appearance. First correct ends the
// pair and auto-advances after a short reveal; the host can pause/step/reveal.
// =============================================================================

// Build the live setup from a validated episode item. Merges per-pair decoys
// with the shared pool, guarantees the answer appears exactly once, and keeps
// the authored points. Returns { error } when a pair is unusable (legacy or
// hand-edited cloud files) so the runner can refuse the load.
function buildRoadkillSetup(item) {
  const sharedDecoys = Array.isArray(item?.decoys) ? item.decoys : [];
  const rounds = Array.isArray(item?.rounds) ? item.rounds : [];
  const pairs = [];
  for (let i = 0; i < rounds.length; i++) {
    const round = rounds[i] || {};
    const clueList = Array.isArray(round.clues) ? round.clues : [];
    const clues = [0, 1].map((c) => String(clueList[c] ?? "").trim());
    const answer = String(round.answer ?? "").trim();
    if (!answer || clues.some((clue) => !clue)) {
      return { error: `Pair ${i + 1} is incomplete.` };
    }
    const words = mergeRoadkillWords(answer, round.decoys, sharedDecoys);
    if (words.length < 2) {
      return { error: `Pair ${i + 1} needs at least one wrong word.` };
    }
    pairs.push({ clues, answer, words });
  }
  if (!pairs.length) return { error: "That Roadkill question has no clue pairs." };
  let finale = null;
  const finaleAnswer = String(item?.finale?.answer ?? "").trim();
  if (finaleAnswer) {
    const words = mergeRoadkillWords(finaleAnswer, item.finale?.decoys, sharedDecoys);
    if (words.length < 2) return { error: "The finale needs at least one wrong word." };
    finale = { answer: finaleAnswer, words };
  }
  const correctPoints = normalizeRoadkillPoints(item?.correctPoints, EPISODE_ROADKILL_DEFAULT_CORRECT) || EPISODE_ROADKILL_DEFAULT_CORRECT;
  const penaltyPoints = normalizeRoadkillPoints(item?.penaltyPoints, EPISODE_ROADKILL_DEFAULT_PENALTY);
  return {
    pairs,
    finale,
    sharedDecoys: sharedDecoys.map((s) => String(s ?? "").trim()).filter(Boolean),
    correctPoints: Math.max(1, correctPoints),
    penaltyPoints,
    stageCount: pairs.length + (finale ? 1 : 0),
  };
}

// Begin a stage: shuffle its word template so the answer lands somewhere new
// each run, reset per-word guesses and arm the 800 ms stream deadline.
function roadkillStageState(rk, index) {
  const stage = getRoadkillStage(rk, index);
  if (!stage) return null;
  const words = shuffleRoadkillWords(stage.words);
  const t = now();
  return {
    ...rk,
    active: true,
    phase: "playing",
    pairIndex: index,
    words,
    wordIndex: 0,
    wordSeq: (Number(rk.wordSeq) || 0) + 1,
    prevWord: null,
    prevSeq: 0,
    lastWordAt: t,
    paused: false,
    nextWordAt: t + ROADKILL_WORD_INTERVAL_MS,
    advanceAt: null,
    guessed: {},
    outcome: null,
    revealAnswer: null,
    correctKey: null,
    correctName: null,
    correctSlot: null,
    startedAt: Number(rk.startedAt) || t,
    finishedAt: null,
  };
}

function startRoadkill() {
  if (!isHost()) return;
  if (!isRoadkillMode()) return;
  const rk = getRoadkill();
  if (!Array.isArray(rk.pairs) || !rk.pairs.length) {
    setBuzzNotice("Load a Roadkill question from an episode first.");
    render();
    return;
  }
  const next = roadkillStageState(rk, 0);
  if (!next) return;
  setState("roadkill", next, true);
  setBuzzNotice("Roadkill started!");
  render();
}

function endRoadkill(toButtons = false) {
  if (!isHost()) return;
  const rk = getRoadkill();
  if (!rk.active && rk.phase === "setup") {
    if (toButtons) setHostSetting("inputMode", "buttons");
    return;
  }
  setState("roadkill", {
    ...rk,
    active: false,
    phase: "setup",
    pairIndex: 0,
    words: [],
    wordIndex: 0,
    wordSeq: 0,
    prevWord: null,
    prevSeq: 0,
    lastWordAt: null,
    paused: true,
    nextWordAt: null,
    advanceAt: null,
    guessed: {},
    outcome: null,
    revealAnswer: null,
    correctKey: null,
    correctName: null,
    correctSlot: null,
    finishedAt: null,
  }, true);
  setBuzzNotice("Roadkill stopped.");
  if (toButtons) {
    setHostSetting("inputMode", "buttons");
  } else {
    render();
  }
}

function finishRoadkill(rk = getRoadkill()) {
  setState("roadkill", {
    ...rk,
    active: true,
    phase: "finished",
    paused: true,
    nextWordAt: null,
    advanceAt: null,
    finishedAt: now(),
  }, true);
  render();
}

function advanceRoadkillWord() {
  if (!isHost()) return;
  const rk = getRoadkill();
  if (!rk.active || rk.phase !== "playing") return;
  const words = Array.isArray(rk.words) ? rk.words : [];
  if (!words.length) return;
  const t = now();
  const current = words[(Number(rk.wordIndex) || 0) % words.length] ?? null;
  setState("roadkill", {
    ...rk,
    prevWord: current,
    prevSeq: Number(rk.wordSeq) || 0,
    wordIndex: ((Number(rk.wordIndex) || 0) + 1) % words.length,
    wordSeq: (Number(rk.wordSeq) || 0) + 1,
    lastWordAt: t,
    nextWordAt: rk.paused ? null : t + ROADKILL_WORD_INTERVAL_MS,
    guessed: {},
    outcome: null,
  }, true);
  render();
}

function pauseRoadkill() {
  if (!isHost()) return;
  const rk = getRoadkill();
  if (!rk.active || (rk.phase !== "playing" && rk.phase !== "reveal")) return;
  setState("roadkill", {
    ...rk,
    paused: true,
    nextWordAt: null,
    // Host pause cancels a pending auto-advance; Resume re-arms it.
    advanceAt: null,
  }, true);
  render();
}

function resumeRoadkill() {
  if (!isHost()) return;
  const rk = getRoadkill();
  if (!rk.active || !rk.paused) return;
  const t = now();
  const next = { ...rk, paused: false };
  if (rk.phase === "playing") {
    next.nextWordAt = t + ROADKILL_WORD_INTERVAL_MS;
  } else if (rk.phase === "reveal") {
    const hasNext = Number(rk.pairIndex) + 1 < Number(rk.stageCount);
    next.advanceAt = hasNext ? t + 1000 : null;
  }
  setState("roadkill", next, true);
  render();
}

function revealRoadkillAnswer() {
  if (!isHost()) return;
  const rk = getRoadkill();
  if (!rk.active || rk.phase !== "playing") return;
  const stage = getRoadkillStage(rk);
  if (!stage) return;
  const hasNext = Number(rk.pairIndex) + 1 < Number(rk.stageCount);
  setState("roadkill", {
    ...rk,
    phase: hasNext ? "reveal" : "finished",
    paused: false,
    nextWordAt: null,
    advanceAt: hasNext ? now() + ROADKILL_REVEAL_MS : null,
    revealAnswer: stage.answer,
    correctKey: null,
    correctName: null,
    correctSlot: null,
    outcome: { key: null, name: "", result: "revealed", word: null, answer: stage.answer, delta: 0, ts: now() },
    finishedAt: hasNext ? null : now(),
  }, true);
  render();
}

function nextRoadkillStage() {
  if (!isHost()) return;
  const rk = getRoadkill();
  if (!rk.active) {
    startRoadkill();
    return;
  }
  const next = Number(rk.pairIndex) + 1;
  if (!Number.isInteger(next) || next >= Number(rk.stageCount)) {
    finishRoadkill(rk);
    return;
  }
  const state = roadkillStageState(rk, next);
  if (!state) return;
  setState("roadkill", state, true);
  render();
}

// Host interval: walk the stream and auto-advance after a reveal. Booted once
// (see boot); cheap no-op unless this host is in Roadkill.
function roadkillHostTick() {
  if (!isHost()) return;
  if (!isRoadkillMode()) return;
  const rk = getRoadkill();
  if (!rk.active || rk.paused) return;
  const t = now();
  if (rk.advanceAt && t >= Number(rk.advanceAt)) {
    const next = Number(rk.pairIndex) + 1;
    if (next < Number(rk.stageCount)) {
      const state = roadkillStageState(rk, next);
      if (state) setState("roadkill", state, true);
    } else {
      finishRoadkill(rk);
    }
    return;
  }
  if (rk.phase === "playing" && rk.nextWordAt && t >= Number(rk.nextWordAt)) {
    advanceRoadkillWord();
  }
}

function setRoadkillCoopMood(scoreKey, mood) {
  if (!isCoopMode()) return;
  try { setState("coopMoods", { ...getCoopMoods(), [scoreKey]: mood }, true); } catch {}
}

function addRoadkillScore(scoreKey, delta) {
  const scores = { ...getScores() };
  const prev = Number(scores[scoreKey] || 0);
  const base = Number.isFinite(prev) ? prev : 0;
  const d = Number(delta);
  const safe = Number.isFinite(d) ? Math.trunc(d) : 0;
  scores[scoreKey] = base + safe;
  setState("scores", scores, true);
}

// Host RPC handler: compare the word the player saw to the connector. The
// answer is shared by the whole stage; only the guess timing differs.
function handleRoadkillBuzz(player, payload) {
  const rk = getRoadkill();
  if (!rk.active || rk.phase !== "playing") {
    return { ok: false, reason: getSnark("player.roadkill.notActive", "Roadkill isn't playing right now.") };
  }
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  if (player.id === controllerId || (Array.isArray(producerIds) && producerIds.includes(player.id))) {
    return { ok: false, reason: getSnark("player.roadkill.spectator", "Hosts and producers watch this one.") };
  }
  const settings = getSettings();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
  const teamColor = getPlayerTeamColor(player.id, assignments);
  if (settings.teamModeEnabled && !teamColor) {
    return { ok: false, reason: getSnark("player.buzzer.notAssignedToTeam", "Host has not assigned you to a team yet.") };
  }
  if (!isPlayerBuzzerEnabled(settings, player.id)) {
    return { ok: false, reason: getSnark("player.buzzer.buzzerDisabledByHost", "Your buzzer is disabled by the Host.") };
  }
  if (isPlayerKicked(player.id, settings)) {
    return { ok: false, reason: getSnark("player.buzzer.buzzerDisabledByHost", "Your buzzer is disabled by the Host.") };
  }

  let coopSlot = 0;
  let scoreKey = getScoreKeyForPlayer(player.id, settings, assignments);
  let buzzName = getPlayerName(player);
  const coopActive = isCoopMode(settings);
  if (coopActive) {
    const count = getCoopSlotCount(player.id);
    if (count > 1) {
      coopSlot = Number(payload?.coopSlot);
      if (!Number.isInteger(coopSlot) || coopSlot < 0 || coopSlot >= count) {
        return { ok: false, reason: getSnark("player.coop.unknownSlot", "Unknown player slot for this device.") };
      }
    }
    if (isCoopSlotFrozen(player.id, coopSlot) || isCoopSlotMuted(settings, player.id, coopSlot)) {
      return { ok: false, reason: getSnark("player.coop.slotCannotBuzz", "That player cannot buzz right now.") };
    }
    scoreKey = getCoopScoreKey(player.id, coopSlot);
    buzzName = getCoopSlotName(player.id, coopSlot, getPlayerName(player));
  }

  // Latency grace: accept the word the client saw plus the immediately previous
  // one for a short window (the host may have stepped while the RPC was in
  // flight). Never score a word the client could not have seen.
  const currentSeq = Number(rk.wordSeq) || 0;
  const sentSeq = Number(payload?.wordSeq);
  if (!Number.isInteger(sentSeq) || sentSeq <= 0) {
    return { ok: false, reason: getSnark("player.roadkill.wordMoved", "The word moved — buzz again.") };
  }
  let guessedWord = null;
  if (sentSeq === currentSeq) {
    guessedWord = rk.words[(Number(rk.wordIndex) || 0) % Math.max(1, (rk.words || []).length)] ?? null;
  } else if (
    sentSeq === currentSeq - 1
    && Number(rk.prevSeq) === sentSeq
    && rk.prevWord
    && Number(rk.lastWordAt)
    && now() - Number(rk.lastWordAt) <= ROADKILL_STALE_SEQ_GRACE_MS
  ) {
    guessedWord = rk.prevWord;
  }
  if (!guessedWord) {
    return { ok: false, reason: getSnark("player.roadkill.wordMoved", "The word moved — buzz again.") };
  }

  const guessedMap = rk.guessed && typeof rk.guessed === "object" ? rk.guessed : {};
  if (guessedMap[scoreKey] !== undefined) {
    return { ok: false, reason: getSnark("player.roadkill.oneGuess", "One guess per word — wait for the next one.") };
  }

  const stage = getRoadkillStage(rk);
  if (!stage) return { ok: false, reason: getSnark("player.roadkill.notActive", "Roadkill isn't playing right now.") };
  const isCorrect = normalizeAnswerForCompare(guessedWord) === normalizeAnswerForCompare(stage.answer);
  const scoreTarget = scoreKey.startsWith("team:") ? `Team ${teamColor}` : buzzName;
  const logBase = {
    id: `${now()}-${Math.random().toString(36).slice(2, 8)}`,
    type: "roadkill",
    ts: now(),
    roundId: currentRoundId(),
    playerId: player.id,
    playerName: coopActive ? buzzName : getPlayerName(player),
    teamColor,
    scoreKey,
    coopSlot: coopActive ? coopSlot : null,
    coopKey: coopActive ? scoreKey : null,
    scoreTarget,
    item: stage.answer,
    answerText: guessedWord,
    wordSeq: sentSeq,
    pairIndex: Number(rk.pairIndex),
    stageKind: stage.kind,
  };

  if (isCorrect) {
    const points = Math.max(1, normalizeRoadkillPoints(rk.correctPoints, EPISODE_ROADKILL_DEFAULT_CORRECT));
    addRoadkillScore(scoreKey, points);
    setRoadkillCoopMood(scoreKey, "correct");
    const hasNext = Number(rk.pairIndex) + 1 < Number(rk.stageCount);
    const guessed = { ...guessedMap, [scoreKey]: sentSeq };
    setState("gameLog", [...getLog(), {
      ...logBase,
      result: "correct",
      points,
      basePoints: points,
      awardedDelta: points,
      resolved: true,
    }], true);
    setState("roadkill", {
      ...rk,
      phase: hasNext ? "reveal" : "finished",
      paused: false,
      guessed,
      nextWordAt: null,
      advanceAt: hasNext ? now() + ROADKILL_REVEAL_MS : null,
      revealAnswer: stage.answer,
      correctKey: scoreKey,
      correctName: buzzName,
      correctSlot: coopActive ? { deviceId: player.id, slot: coopSlot } : null,
      outcome: { key: scoreKey, name: buzzName, result: "correct", word: guessedWord, answer: stage.answer, delta: points, ts: now() },
      finishedAt: hasNext ? null : now(),
    }, true);
    render();
    return {
      ok: true,
      message: getSnark("player.roadkill.correctBuzz", `Correct! +${points}`, { points }),
    };
  }

  const penalty = Math.max(0, normalizeRoadkillPoints(rk.penaltyPoints, EPISODE_ROADKILL_DEFAULT_PENALTY));
  const delta = -penalty;
  if (penalty > 0) addRoadkillScore(scoreKey, delta);
  setRoadkillCoopMood(scoreKey, "wrong");
  setState("gameLog", [...getLog(), {
    ...logBase,
    result: "incorrect",
    points: delta,
    basePoints: -penalty,
    awardedDelta: delta,
    resolved: true,
  }], true);
  setState("roadkill", {
    ...rk,
    guessed: { ...guessedMap, [scoreKey]: sentSeq },
    outcome: { key: scoreKey, name: buzzName, result: "incorrect", word: guessedWord, answer: null, delta, ts: now() },
  }, true);
  render();
  return {
    ok: true,
    message: penalty > 0
      ? getSnark("player.roadkill.wrongBuzz", `Wrong! −${penalty}`, { points: penalty })
      : getSnark("player.roadkill.wrongBuzzFree", "Wrong — no penalty."),
  };
}

// =============================================================================
// Dis or Dat — host-only game logic (no cycling, static questions)
// =============================================================================
// All live response tracks (coop-aware: one per slot; shared-team blocked in
// coop so tracks are always per-slot there).
function getDisOrDatTracks(settings = getSettings(), assignments = getTeamAssignments(), participants = null) {
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const list = (participants || currentParticipants()).filter((p) => p.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(p.id)));
  if (!isCoopMode(settings)) {
    return [...new Set(list.map((p) => getTeamTrackKey(p.id, settings, assignments)).filter(Boolean))];
  }
  const tracks = [];
  list.forEach((p) => {
    const count = getCoopSlotCount(p.id);
    for (let slot = 0; slot < count; slot++) {
      if (!isCoopSlotMuted(settings, p.id, slot)) tracks.push(getCoopScoreKey(p.id, slot));
    }
  });
  return tracks;
}

// Four-Way tracks (same logic as DisOrDat — per-slot in coop, per-team/player otherwise)
function getFourwayTracks(settings = getSettings(), assignments = getTeamAssignments(), participants = null) {
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const list = (participants || currentParticipants()).filter((p) => p.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(p.id)));
  if (!isCoopMode(settings)) {
    return [...new Set(list.map((p) => getTeamTrackKey(p.id, settings, assignments)).filter(Boolean))];
  }
  const tracks = [];
  list.forEach((p) => {
    const count = getCoopSlotCount(p.id);
    for (let slot = 0; slot < count; slot++) {
      if (!isCoopSlotMuted(settings, p.id, slot)) tracks.push(getCoopScoreKey(p.id, slot));
    }
  });
  return tracks;
}

// Lowest-scoring live individual (coop key) for timed one-play auto-pick.
// Ties break by earliest-joined device, lowest slot.
function getDisOrDatLowestCoopKey(settings = getSettings()) {
  const scores = getScores();
  const tracks = getDisOrDatTracks(settings);
  let best = null;
  let bestScore = Infinity;
  tracks.forEach((key) => {
    const s = Number(scores[key] || 0);
    if (s < bestScore) {
      bestScore = s;
      best = key;
    }
  });
  return best;
}

function getCoopKeyDisplayName(key, participants = currentParticipants()) {
  const parsed = parseCoopScoreKey(key);
  if (!parsed) {
    const p = participants.find((pp) => pp.id === key);
    return p ? getPlayerName(p) : key;
  }
  const group = getCoopGroupName(parsed.deviceId);
  const sub = getCoopSlotName(parsed.deviceId, parsed.slot);
  return group && sub !== group ? `${group} — ${sub}` : sub;
}

function startDisOrDat(mode, playerId) {
  if (!isHost()) return;
  if (isCoopMode()) {
    setBuzzNotice("Dis or Dat is off limits in coopertition mode. Switch modes from buzzer mode with coop off.");
    render();
    return;
  }
  const dd = getDisOrDat();
  if (dd.answers.some(a => a !== "dis" && a !== "dat" && a !== "both")) return;
  const coopActive = isCoopMode();
  const isTimed = mode === "onePlayTimed" || mode === "allPlayTimed";
  const rawTimed = dd.timedSeconds ?? getSettings().disOrDatTimedSeconds ?? DIS_OR_DAT_TIMED_SECONDS;
  const timedSeconds = Number(rawTimed);
  const timedMs = isTimed && timedSeconds > 0 ? now() + timedSeconds * 1000 : null;
  setState("disordat", {
    ...dd,
    active: true,
    phase: "playing",
    mode,
    activePlayerId: mode === "onePlayTimed" ? (coopActive ? (parseCoopScoreKey(playerId)?.deviceId || playerId) : playerId) : null,
    activeCoopKey: mode === "onePlayTimed" && coopActive ? playerId : null,
    pendingPick: false,
    timeEndsAt: timedMs,
    currentQuestion: 0,
    responses: {},
    pointsEarned: {},
    jackBonus: {},
    finishedPlayerIds: [],
    claims: {},
  }, true);
  render();
}

function handleDisOrDatAnswer(player, payload) {
  const dd = getDisOrDat();
  if (!dd.active || dd.phase !== "playing") {
    return { ok: false, reason: getSnark("player.disdat.notActive", "Dis or Dat isn't active.") };
  }
  if (isCoopMode()) return { ok: false, reason: getSnark("player.disdat.coopBlocked", "Dis or Dat is off limits in coopertition mode.") };
  const q = Number(payload?.q);
  const answer = payload?.answer;
  if (!Number.isInteger(q) || q < 0 || q >= DIS_OR_DAT_QUESTION_COUNT) {
    return { ok: false, reason: getSnark("player.disdat.badQuestion", "Bad question.") };
  }
  if (answer !== "dis" && answer !== "dat" && answer !== "both") {
    return { ok: false, reason: getSnark("player.disdat.badAnswer", "Bad answer.") };
  }
  const settings = getSettings();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
  const coopActive = isCoopMode(settings);
  let trackKey = getTeamTrackKey(player.id, settings, assignments);
  if (coopActive) {
    const count = getCoopSlotCount(player.id);
    let slot = 0;
    if (count > 1) {
      slot = Number(payload?.coopSlot);
      if (!Number.isInteger(slot) || slot < 0 || slot >= count) {
        return { ok: false, reason: getSnark("player.coop.unknownSlot", "Unknown player slot for this device.") };
      }
      if (isCoopSlotFrozen(player.id, slot) || isCoopSlotMuted(settings, player.id, slot)) {
        return { ok: false, reason: getSnark("player.coop.slotCannotBuzz", "That player cannot buzz right now.") };
      }
    }
    trackKey = getCoopScoreKey(player.id, slot);
  }
  const isSharedTeam = !coopActive && trackKey !== player.id;
  if (settings.teamModeEnabled && !getPlayerTeamColor(player.id, assignments)) {
    return { ok: false, reason: getSnark("player.buzzer.notAssignedToTeam", "Host has not assigned you to a team yet.") };
  }
  if (dd.mode === "onePlayTimed") {
    if (coopActive) {
      if (trackKey !== dd.activeCoopKey) {
        return { ok: false, reason: getSnark("player.disdat.notActivePlayer", "You're not the active player.") };
      }
    } else {
      const activeTrackKey = isSharedTeam ? getTeamTrackKey(dd.activePlayerId, settings, assignments) : dd.activePlayerId;
      if (player.id !== dd.activePlayerId && trackKey !== activeTrackKey) {
        return { ok: false, reason: getSnark("player.disdat.notActivePlayer", "You're not the active player.") };
      }
    }
  }
  if (dd.mode === "allPlayHostPaced" && q !== dd.currentQuestion) {
    return { ok: false, reason: getSnark("player.disdat.notLiveYet", "That question isn't live yet.") };
  }
  // Coop host-paced is buzz-and-select: a slot must claim the question first.
  if (coopActive && dd.mode === "allPlayHostPaced") {
    const claims = dd.claims || {};
    if (claims[q] !== trackKey) {
      return { ok: false, reason: getSnark("player.disdat.claimFirst", "Buzz in to claim this question first.") };
    }
  }
  if (dd.timeEndsAt && now() >= dd.timeEndsAt) {
    return { ok: false, reason: getSnark("player.outcome.timeUp", "Time's up.") };
  }
  const resps = dd.responses[trackKey] || [];
  if (resps[q] === "dis" || resps[q] === "dat" || resps[q] === "both" || resps[q] === "none") {
    return { ok: false, reason: getSnark("player.disdat.alreadyAnswered", "Already answered.") };
  }
  if ((dd.mode === "onePlayTimed" || dd.mode === "allPlayTimed") &&
    q !== resps.filter(a => a === "dis" || a === "dat" || a === "both").length) {
    return { ok: false, reason: getSnark("player.disdat.answerCurrentFirst", "Answer the current question first.") };
  }

  const isTimed = dd.mode === "onePlayTimed" || dd.mode === "allPlayTimed";
  const isCorrect = answer === dd.answers[q];

  const nextResponses = { ...(dd.responses || {}) };
  const nextResps = [...resps];
  nextResps[q] = answer;
  nextResponses[trackKey] = nextResps;

  const nextPoints = { ...(dd.pointsEarned || {}) };
  if (isCorrect) nextPoints[trackKey] = (nextPoints[trackKey] || 0) + DIS_OR_DAT_CORRECT_POINTS;

  const nextBonus = { ...(dd.jackBonus || {}) };
  let nextFinished = dd.finishedPlayerIds || [];
  const answeredAll = nextResps.filter(a => a === "dis" || a === "dat" || a === "both").length >= DIS_OR_DAT_QUESTION_COUNT;
  if (answeredAll && isTimed && !nextFinished.includes(trackKey)) {
    const correctCount = nextResps.filter((a, i) => a === dd.answers[i]).length;
    if (correctCount >= DIS_OR_DAT_BONUS_MIN_CORRECT && isDisOrDatBonusEligible(dd)) {
      const leftCs = getDisOrDatTimeLeftCs(dd);
      nextBonus[trackKey] = leftCs === null || leftCs === undefined ? 0 : leftCs;
    }
    nextFinished = [...nextFinished, trackKey];
  }

  setState("disordat", {
    ...dd,
    responses: nextResponses,
    pointsEarned: nextPoints,
    jackBonus: nextBonus,
    finishedPlayerIds: nextFinished,
  }, true);

  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const participants = currentParticipants().filter(p => p.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(p.id)));
  let activeTracks;
  if (dd.mode === "onePlayTimed") {
    activeTracks = coopActive
      ? [dd.activeCoopKey].filter(Boolean)
      : [getTeamTrackKey(dd.activePlayerId, settings, assignments)].filter(Boolean);
  } else if (coopActive) {
    activeTracks = getDisOrDatTracks(settings, assignments, participants);
  } else if (isSharedTeam) {
    activeTracks = [...new Set(participants.map(p => getTeamTrackKey(p.id, settings, assignments)).filter(Boolean))];
  } else {
    activeTracks = participants.map(p => p.id);
  }
  if (isTimed && activeTracks.length > 0 && activeTracks.every(track =>
    (nextResponses[track] || []).filter(a => a === "dis" || a === "dat" || a === "both").length >= DIS_OR_DAT_QUESTION_COUNT)) {
    finalizeDisOrDat();
    return { ok: true, message: isCorrect ? getSnark("player.outcome.disdatCorrect", "Correct! +300") : getSnark("player.outcome.disdatIncorrect", "Incorrect.") };
  }

  render();
  return { ok: true, message: isCorrect ? getSnark("player.outcome.disdatCorrect", "Correct! +300") : getSnark("player.outcome.disdatIncorrect", "Incorrect.") };
}

// Coop host-paced buzz-and-select: a slot buzzes in to claim the live
// question, then only that slot's answers are accepted for it.
function handleDisOrDatClaim(player, payload) {
  const dd = getDisOrDat();
  if (!dd.active || dd.phase !== "playing" || dd.mode !== "allPlayHostPaced") {
    return { ok: false, reason: getSnark("player.disdat.notActive", "Dis or Dat isn't active.") };
  }
  if (isCoopMode()) return { ok: false, reason: getSnark("player.disdat.coopBlocked", "Dis or Dat is off limits in coopertition mode.") };
  const settings = getSettings();
  if (!isCoopMode(settings)) {
    return { ok: false, reason: getSnark("player.disdat.noClaimNeeded", "Just answer — no claim needed.") };
  }
  const q = Number(payload?.q);
  if (!Number.isInteger(q) || q !== dd.currentQuestion) {
    return { ok: false, reason: getSnark("player.disdat.notLiveYet", "That question isn't live yet.") };
  }
  if (dd.timeEndsAt && now() >= dd.timeEndsAt) {
    return { ok: false, reason: getSnark("player.outcome.timeUp", "Time's up.") };
  }
  const count = getCoopSlotCount(player.id);
  let slot = 0;
  if (count > 1) {
    slot = Number(payload?.coopSlot);
    if (!Number.isInteger(slot) || slot < 0 || slot >= count) {
      return { ok: false, reason: getSnark("player.coop.unknownSlot", "Unknown player slot for this device.") };
    }
    if (isCoopSlotFrozen(player.id, slot) || isCoopSlotMuted(settings, player.id, slot)) {
      return { ok: false, reason: getSnark("player.coop.slotCannotBuzz", "That player cannot buzz right now.") };
    }
  }
  const key = getCoopScoreKey(player.id, slot);
  const claims = { ...(dd.claims || {}) };
  if (claims[q] && claims[q] !== key) {
    return { ok: false, reason: getSnark("player.disdat.alreadyClaimed", "That question is already claimed.") };
  }
  claims[q] = key;
  setState("disordat", { ...dd, claims }, true);
  render();
  const name = getCoopSlotName(player.id, slot, getPlayerName(player));
  return { ok: true, message: getSnark("player.disdat.claimed", `${name} claimed question ${q + 1}.`, { player: name, q: q + 1 }) };
}

function nextDisOrDatQuestion() {
  if (!isHost()) return;
  const dd = getDisOrDat();
  if (!dd.active || dd.phase !== "playing" || dd.mode !== "allPlayHostPaced") return;
  const q = dd.currentQuestion;
  const revealed = dd.revealedQuestions || [];

  // If current question not yet revealed, reveal it first
  if (!revealed.includes(q)) {
    const nextResponses = { ...(dd.responses || {}) };
    const controllerId = getControllerId();
    const producerIds = getSafeState("producerIds", []);
    const participants = currentParticipants().filter(p => p.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(p.id)));
    const settings = getSettings();
    const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), controllerId);
    const tracks = getDisOrDatTracks(settings, assignments, participants);
    for (const track of tracks) {
      const resps = nextResponses[track] || [];
      if (resps[q] !== "dis" && resps[q] !== "dat" && resps[q] !== "both") {
        const next = [...resps];
        next[q] = "none";
        nextResponses[track] = next;
      }
    }
    setState("disordat", { ...dd, responses: nextResponses, revealedQuestions: [...revealed, q] }, true);
    render();
    return;
  }

  // Current question already revealed, advance to next question
  const nextQ = q + 1;
  if (nextQ >= DIS_OR_DAT_QUESTION_COUNT) {
    const nextResponses = { ...(dd.responses || {}) };
    const controllerId = getControllerId();
    const producerIds = getSafeState("producerIds", []);
    const participants = currentParticipants().filter(p => p.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(p.id)));
    const settings = getSettings();
    const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), controllerId);
    const tracks = getDisOrDatTracks(settings, assignments, participants);
    for (const track of tracks) {
      const resps = nextResponses[track] || [];
      if (resps[q] !== "dis" && resps[q] !== "dat" && resps[q] !== "both") {
        const next = [...resps];
        next[q] = "none";
        nextResponses[track] = next;
      }
    }
    setState("disordat", { ...dd, responses: nextResponses, currentQuestion: nextQ }, true);
    finalizeDisOrDat();
    return;
  }
  setState("disordat", { ...dd, currentQuestion: nextQ }, true);
  render();
}

function finalizeDisOrDat() {
  if (!isHost()) return;
  const dd = getDisOrDat();
  if (!dd.active || dd.phase === "results") return;

  const isTimed = dd.mode === "onePlayTimed" || dd.mode === "allPlayTimed";
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const participants = currentParticipants().filter(p => p.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(p.id)));

  const settings = getSettings();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), controllerId);
  const tracks = getDisOrDatTracks(settings, assignments, participants);

  let responses = dd.responses || {};
  if (isTimed) {
    const next = {};
    for (const track of tracks) {
      const resps = responses[track] || [];
      const filled = resps.map(a => (a === "dis" || a === "dat" || a === "both") ? a : "none");
      while (filled.length < DIS_OR_DAT_QUESTION_COUNT) filled.push("none");
      next[track] = filled;
    }
    responses = next;
  } else {
    // Host-paced: pad any missing trailing questions as "none" for penalty calc
    for (const track of tracks) {
      const resps = responses[track] || [];
      if (resps.length < DIS_OR_DAT_QUESTION_COUNT) {
        const padded = [...resps];
        while (padded.length < DIS_OR_DAT_QUESTION_COUNT) padded.push("none");
        responses[track] = padded;
      }
    }
  }

  const scores = { ...getScores() };
  const log = getLog();
  const bonusEligible = isTimed && isDisOrDatBonusEligible(dd);

  for (const track of tracks) {
    const resps = responses[track] || [];
    // Pad to full length if needed
    const padded = [...resps];
    while (padded.length < DIS_OR_DAT_QUESTION_COUNT) padded.push("none");
    if (padded.length === 0) continue;
    const correctCount = padded.filter((a, i) => a === dd.answers[i]).length;
    const missingCount = padded.filter(a => a === "none").length;
    const penalty = missingCount * DIS_OR_DAT_CORRECT_POINTS;
    const base = correctCount * DIS_OR_DAT_CORRECT_POINTS;
    const bonus = bonusEligible ? Number(dd.jackBonus?.[track] || 0) : 0;
    const total = base - penalty + (Number.isFinite(bonus) ? bonus : 0);
    if (!Number.isFinite(total)) continue;
    const isTeamTrack = TEAM_COLORS.includes(track);
    const parsedTrack = parseCoopScoreKey(track);
    const rep = parsedTrack
      ? participants.find((p) => p.id === parsedTrack.deviceId) || null
      : participants.find((p) => getTeamTrackKey(p.id, settings, assignments) === track) || null;
    const teamColor = isTeamTrack ? track : (rep ? getPlayerTeamColor(rep.id, assignments) : null);
    const scoreKey = parsedTrack ? track : (rep ? getScoreKeyForPlayer(rep.id, settings, assignments) : track);
    scores[scoreKey] = Number(scores[scoreKey] || 0) + total;
    const missedText = missingCount > 0 ? `, ${missingCount} missed (-${penalty})` : "";
    const trackDisplayName = parsedTrack ? getCoopKeyDisplayName(track, participants) : (rep ? getPlayerName(rep) : track);
    log.push({
      id: `${now()}-${Math.random().toString(36).slice(2, 8)}`,
      type: "disordat",
      ts: now(),
      roundId: currentRoundId(),
      playerId: rep?.id || track,
      playerName: trackDisplayName,
      teamColor,
      scoreKey,
      coopKey: parsedTrack ? track : null,
      scoreTarget: scoreKey.startsWith("team:") ? `Team ${teamColor}` : trackDisplayName,
      option: null,
      answerText: `Dis or Dat: ${correctCount}/${DIS_OR_DAT_QUESTION_COUNT} correct${missedText}${bonusEligible && bonus ? ` + ${bonus} bonus` : ""} = ${total}`,
      timeLeftCs: 0,
      scoringMode: "uniform",
      jackMultiplier: settings.jackMultiplier,
      uniformPoints: DIS_OR_DAT_CORRECT_POINTS,
      basePoints: 0,
      awardedDelta: total,
      resolved: true,
    });
  }

  setState("scores", scores, true);
  setState("gameLog", log, true);
  setState("disordat", { ...dd, responses, phase: "results" }, true);
  render();
}

function endDisOrDat() {
  if (!isHost()) return;
  finalizeDisOrDat();
}

function resetDisOrDat() {
  if (!isHost()) return;
  const dd = getDisOrDat();
  setState("disordat", {
    ...dd,
    active: false,
    phase: "playing",
    mode: null,
    activePlayerId: null,
    activeCoopKey: null,
    pendingPick: false,
    timeEndsAt: null,
    currentQuestion: 0,
    responses: {},
    pointsEarned: {},
    jackBonus: {},
    finishedPlayerIds: [],
    claims: {},
  }, true);
  render();
}

function exitDisOrDat() {
  if (!isHost()) return;
  const dd = getDisOrDat();
  if (dd.active && dd.phase === "playing") finalizeDisOrDat();
  setHostSetting("inputMode", "buttons");
}

function handleDisOrDatTick() {
  if (!isHost()) return;
  const dd = getDisOrDat();
  if (!dd.active || dd.phase !== "playing") return;
  if (dd.mode === "onePlayTimed" || dd.mode === "allPlayTimed") {
    if (dd.timeEndsAt && now() >= dd.timeEndsAt) {
      finalizeDisOrDat();
      return;
    }
    render();
  }
}

// =============================================================================
// Four-Way — category + 4 options (3 fixed, 1 rotating per round)
// Players multi-select which options apply. Scored per option: +500 correct, -500 incorrect.
// Modes: "timed" (all play with timer) | "hostPaced" (host advances rounds)
// =============================================================================
function startFourway(mode, playerId) {
  if (!isHost()) return;
  if (isCoopMode()) {
    setBuzzNotice("4-Way is off limits in coopertition mode. Switch modes from buzzer mode with coop off.");
    render();
    return;
  }
  const fw = getFourway();
  if (!fw.fixedOptions.length || !fw.rounds.length) return;
  const isTimed = mode === "timed";
  const timedSeconds = normalizeFourwayTimedSeconds(fw.timedSeconds);
  const timedMs = isTimed && timedSeconds > 0 ? now() + timedSeconds * 1000 : null;
  const tracks = getFourwayTracks();
  const initialResponses = {};
  const initialPoints = {};
  tracks.forEach(t => {
    initialResponses[t] = {};
    initialPoints[t] = 0;
  });
  clearFourwayLocalSelection();
  setState("fourway", {
    ...fw,
    active: true,
    phase: "playing",
    mode,
    currentRound: 0,
    roundRevealed: false,
    trackKeys: tracks,
    responses: initialResponses,
    pointsEarned: initialPoints,
    timeEndsAt: timedMs,
    timedSeconds,
  }, true);
  render();
}

function setFourwayTimedSeconds(value) {
  if (!isHost()) return;
  const fw = getFourway();
  if (fw.active) return;
  const timedSeconds = normalizeFourwayTimedSeconds(value);
  setState("fourway", { ...fw, timedSeconds }, true);
  render();
}

function handleFourwayAnswer(player, payload) {
  const fw = getFourway();
  if (!fw.active || fw.phase !== "playing") {
    return { ok: false, reason: getSnark("player.fourway.notActive", "4-Way isn't active.") };
  }
  if (isCoopMode()) return { ok: false, reason: getSnark("player.fourway.coopBlocked", "4-Way is off limits in coopertition mode.") };
  const round = Number(payload?.round);
  const selected = Array.isArray(payload?.selected)
    ? [...new Set(payload.selected.map(Number))].sort((a, b) => a - b)
    : [];
  if (!Number.isInteger(round) || round < 0 || round >= fw.rounds.length) {
    return { ok: false, reason: getSnark("player.fourway.badRound", "Bad round.") };
  }
  if (selected.some(s => !Number.isInteger(s) || s < 0 || s >= 4)) {
    return { ok: false, reason: getSnark("player.fourway.badSelection", "Bad selection.") };
  }
  if (!selected.length) {
    return { ok: false, reason: getSnark("player.fourway.pickAtLeastOne", "Pick at least one option.") };
  }
  const settings = getSettings();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
  let trackKey = getTeamTrackKey(player.id, settings, assignments);
  if (isCoopMode(settings)) {
    const count = getCoopSlotCount(player.id);
    let slot = 0;
    if (count > 1) {
      slot = Number(payload?.coopSlot);
      if (!Number.isInteger(slot) || slot < 0 || slot >= count) {
        return { ok: false, reason: getSnark("player.coop.unknownSlot", "Unknown player slot for this device.") };
      }
      if (isCoopSlotFrozen(player.id, slot) || isCoopSlotMuted(settings, player.id, slot)) {
        return { ok: false, reason: getSnark("player.coop.slotCannotBuzz", "That player cannot buzz right now.") };
      }
    }
    trackKey = getCoopScoreKey(player.id, slot);
  }
  if (settings.teamModeEnabled && !getPlayerTeamColor(player.id, assignments)) {
    return { ok: false, reason: getSnark("player.buzzer.notAssignedToTeam", "Host has not assigned you to a team yet.") };
  }
  if (fw.mode === "hostPaced") {
    if (fw.roundRevealed) {
      return { ok: false, reason: getSnark("player.fourway.roundRevealed", "This round is already revealed.") };
    }
    if (round !== fw.currentRound) {
      return { ok: false, reason: getSnark("player.fourway.notLiveYet", "That round isn't live yet.") };
    }
  } else {
    // Timed mode is self-paced: each track answers its own rounds in order.
    const currentTrackRound = getFourwayTrackRound(fw, trackKey);
    if (round !== currentTrackRound) {
      return { ok: false, reason: getSnark("player.fourway.answerCurrentFirst", "Answer the current round first.") };
    }
  }
  if (fw.timeEndsAt && now() >= fw.timeEndsAt) {
    return { ok: false, reason: getSnark("player.outcome.timeUp", "Time's up.") };
  }
  const trackResponses = fw.responses[trackKey] || {};
  if (trackResponses[round] !== undefined) {
    return { ok: false, reason: getSnark("player.fourway.alreadyAnswered", "Already answered this round.") };
  }
  const roundPoints = fourwayRoundPoints(fw.rounds[round], selected, fw.correctPoints, fw.penaltyPoints);
  const nextResponses = { ...fw.responses };
  nextResponses[trackKey] = { ...trackResponses, [round]: selected };
  const nextPoints = { ...fw.pointsEarned };
  nextPoints[trackKey] = (Number(nextPoints[trackKey]) || 0) + roundPoints;
  setState("fourway", {
    ...fw,
    responses: nextResponses,
    pointsEarned: nextPoints,
  }, true);
  clearFourwayLocalSelection();
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const participants = currentParticipants().filter(p => p.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(p.id)));
  const activeTracks = getFourwayTracks(settings, assignments, participants);
  const isTimed = fw.mode === "timed";
  if (isTimed && activeTracks.length > 0 && activeTracks.every(track =>
    Object.keys(nextResponses[track] || {}).length >= fw.rounds.length)) {
    finalizeFourway();
    return { ok: true, message: getSnark("player.fourway.submitted", "Submitted!"), roundPoints };
  }
  const ptsLabel = `${roundPoints >= 0 ? "+" : ""}${roundPoints}`;
  const message = isTimed
    ? getSnark("player.fourway.roundScored", `Round submitted: ${ptsLabel} pts`, { points: ptsLabel })
    : getSnark("player.fourway.submitted", "Submitted!");
  render();
  return { ok: true, message, roundPoints };
}

function revealFourwayRound() {
  if (!isHost()) return;
  const fw = getFourway();
  if (!fw.active || fw.phase !== "playing" || fw.mode !== "hostPaced" || fw.roundRevealed) return;
  setState("fourway", { ...fw, roundRevealed: true }, true);
  render();
}

function nextFourwayQuestion() {
  if (!isHost()) return;
  const fw = getFourway();
  if (!fw.active || fw.phase !== "playing" || fw.mode !== "hostPaced") return;
  const nextRound = fw.currentRound + 1;
  if (nextRound >= fw.rounds.length) {
    finalizeFourway();
    return;
  }
  setState("fourway", { ...fw, currentRound: nextRound, roundRevealed: false }, true);
  render();
}

function finalizeFourway() {
  if (!isHost()) return;
  const fw = getFourway();
  if (!fw.active || fw.phase === "results") return;
  const settings = getSettings();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const participants = currentParticipants().filter(p => p.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(p.id)));
  const liveTracks = getFourwayTracks(settings, assignments, participants);
  const startTracks = Array.isArray(fw.trackKeys) && fw.trackKeys.length ? fw.trackKeys : [];
  const startSet = new Set(startTracks);
  // Score every track that played: frozen-at-start tracks must answer every
  // round (missing = penalties); late joiners only count the rounds they sent.
  const tracks = [...new Set([...startTracks, ...liveTracks])];
  const isTimed = fw.mode === "timed";
  const lastRound = isTimed ? fw.rounds.length - 1 : Math.min(fw.currentRound, fw.rounds.length - 1);
  const scores = { ...getScores() };
  const log = getLog();
  const finalPoints = {};
  for (const track of tracks) {
    const trackResponses = fw.responses[track] || {};
    const wasPresent = startSet.size === 0 || startSet.has(track);
    if (!wasPresent && Object.keys(trackResponses).length === 0) continue;
    let points = 0;
    for (let r = 0; r <= lastRound; r++) {
      const sel = trackResponses[r];
      if (sel === undefined) {
        if (wasPresent) points += fourwayMissedRoundPoints(fw.rounds[r], fw.penaltyPoints);
      } else {
        points += fourwayRoundPoints(fw.rounds[r], sel, fw.correctPoints, fw.penaltyPoints);
      }
    }
    if (!Number.isFinite(points)) continue;
    finalPoints[track] = points;
    const isTeamTrack = TEAM_COLORS.includes(track);
    const parsedTrack = parseCoopScoreKey(track);
    const rep = parsedTrack
      ? participants.find((p) => p.id === parsedTrack.deviceId) || null
      : participants.find((p) => getTeamTrackKey(p.id, settings, assignments) === track) || null;
    const teamColor = isTeamTrack ? track : (rep ? getPlayerTeamColor(rep.id, assignments) : null);
    const scoreKey = parsedTrack ? track : (rep ? getScoreKeyForPlayer(rep.id, settings, assignments) : track);
    scores[scoreKey] = Number(scores[scoreKey] || 0) + points;
    const trackDisplayName = parsedTrack ? getCoopKeyDisplayName(track, participants) : (rep ? getPlayerName(rep) : track);
    log.push({
      id: `${now()}-${Math.random().toString(36).slice(2, 8)}`,
      type: "fourway",
      ts: now(),
      roundId: currentRoundId(),
      playerId: rep?.id || track,
      playerName: trackDisplayName,
      teamColor,
      scoreKey,
      coopKey: parsedTrack ? track : null,
      scoreTarget: scoreKey.startsWith("team:") ? `Team ${teamColor}` : trackDisplayName,
      option: null,
      answerText: `4-Way: ${points >= 0 ? "+" : ""}${points} pts`,
      timeLeftCs: 0,
      scoringMode: "uniform",
      jackMultiplier: settings.jackMultiplier,
      uniformPoints: normalizeFourwayPoints(fw.correctPoints, FOURWAY_CORRECT_POINTS, 1),
      basePoints: 0,
      awardedDelta: points,
      resolved: true,
    });
  }
  clearFourwayLocalSelection();
  setState("scores", scores, true);
  setState("gameLog", log, true);
  setState("fourway", {
    ...fw,
    pointsEarned: finalPoints,
    phase: "results",
    roundRevealed: true,
    timeEndsAt: null,
  }, true);
  render();
}

function resetFourway() {
  if (!isHost()) return;
  const fw = getFourway();
  clearFourwayLocalSelection();
  setState("fourway", {
    ...fw,
    active: false,
    phase: "playing",
    mode: null,
    currentRound: 0,
    roundRevealed: false,
    trackKeys: [],
    responses: {},
    pointsEarned: {},
    timeEndsAt: null,
  }, true);
  render();
}

function exitFourway() {
  if (!isHost()) return;
  const fw = getFourway();
  if (fw.active && fw.phase === "playing") finalizeFourway();
  setHostSetting("inputMode", "buttons");
}

function handleFourwayTick() {
  if (!isHost()) return;
  const fw = getFourway();
  if (!fw.active || fw.phase !== "playing" || fw.mode !== "timed") return;
  if (fw.timeEndsAt && now() >= fw.timeEndsAt) {
    finalizeFourway();
  }
}

// =============================================================================
// Quixort — host enters an ordered list (4-9) + optional trash (0-3). Every
// track plays simultaneously from its own shuffled deck, one block at a time,
// inserting each block into a growing row (or trashing it). Shared-team tracks
// rotate members per block. Scored once at the end, pairwise: each
// correctly-ordered pair +W, each inverted pair -W (W scales so perfect order
// is ~N*1000), trash +250 each (+250 all-trash bonus with 2+ trash blocks),
// misclass -500, 1500 x mult clean bonus for a perfect run. Per-block timer voids+passes on expiry.
// Banned in coopertition mode (no coop model, like fibbage/disordat).
// =============================================================================
function normalizeQuixortMultiplier(v) {
  const n = parseInt(v, 10);
  if (!Number.isInteger(n) || n < 1) return 1;
  if (n > QUIXORT_MAX_MULT) return QUIXORT_MAX_MULT;
  return n;
}
function normalizeQuixortBlockSec(v) {
  if (v === "" || v === null || v === undefined) return 30;
  const n = Number(v);
  if (n === 0) return 0;
  return QUIXORT_BLOCK_SECONDS_OPTIONS.includes(n) ? n : 30;
}
// Non-empty trimmed setup lists.
function getQuixortItems(qx = getQuixort()) {
  return (Array.isArray(qx.items) ? qx.items : []).map((s) => String(s || "").trim()).filter(Boolean);
}
function getQuixortTrash(qx = getQuixort()) {
  return (Array.isArray(qx.trash) ? qx.trash : []).map((s) => String(s || "").trim()).filter(Boolean);
}
// Setup validation — returns an error string or null when startable.
function validateQuixortSetup(qx = getQuixort()) {
  const items = getQuixortItems(qx);
  const trash = getQuixortTrash(qx);
  if (items.length < QUIXORT_MIN_ITEMS) return `Enter at least ${QUIXORT_MIN_ITEMS} ordered items.`;
  if (items.length > QUIXORT_MAX_ITEMS) return `At most ${QUIXORT_MAX_ITEMS} ordered items.`;
  if (trash.length > QUIXORT_MAX_TRASH) return `At most ${QUIXORT_MAX_TRASH} trash answers.`;
  const tooLong = [...items, ...trash].some((s) => s.length > QUIXORT_MAX_TEXT);
  if (tooLong) return "Keep each entry under 120 characters.";
  const seen = new Set();
  for (const s of [...items, ...trash]) {
    const k = normalizeAnswerForCompare(s);
    if (seen.has(k)) return "Entries must all be different.";
    seen.add(k);
  }
  return null;
}
function getEligibleQuixortTracks(settings = getSettings(), assignments = getTeamAssignments(), participants = null) {
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const list = (participants || currentParticipants()).filter((p) => p.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(p.id)));
  if (list.length === 0) return [];
  return [...new Set(list.filter((p) => !settings.teamModeEnabled || getPlayerTeamColor(p.id, assignments)).map((p) => getTeamTrackKey(p.id, settings, assignments)).filter(Boolean))];
}
function shuffledQuixortDeck(itemCount, trashCount) {
  const deck = [];
  for (let i = 0; i < itemCount; i++) deck.push({ t: "item", ref: i });
  for (let i = 0; i < trashCount; i++) deck.push({ t: "trash", ref: i });
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}
// Whose turn is it on a track? Shared-team tracks rotate members (sorted by id
// for determinism); solo tracks are always the track owner's move.
function getQuixortTurnPlayerId(track, run, participants = currentParticipants(), assignments = getTeamAssignments()) {
  if (TEAM_COLORS.includes(track)) {
    const memberIds = getTeamMembers(track, participants, assignments).map((m) => m.id).sort();
    if (memberIds.length === 0) return null;
    return memberIds[(Number(run?.turnIndex) || 0) % memberIds.length];
  }
  return track;
}
function getQuixortBlockText(qx, entry) {
  if (!entry) return "";
  if (entry.t === "trash") return (qx.trash || [])[entry.ref] || "";
  return (qx.items || [])[entry.ref] || "";
}
function getQuixortRunTimeLeftCs(run, qx) {
  if (!run || run.finished) return 0;
  if (typeof run.blockEndsAt !== "number") {
    const sec = normalizeQuixortBlockSec(qx?.blockSec);
    return sec > 0 ? sec * 100 : null;
  }
  return Math.max(0, Math.ceil((run.blockEndsAt - now()) / 10));
}
// End scoring for one run (pairwise / Kendall style). Every correctly-ordered
// pair of real items earns +W, every inverted pair costs -W, where
// W = round(N*1000 / P) scales with list length so a perfect order is always
// worth ~N*1000 (same economy as the old exact-based scoring). Pairs with a
// missing member (voided on timeout, or a real wrongly trashed) score 0 — the
// lost opportunity is the penalty. Trash correctly trashed is +250 each,
// plus a +250 all-trash bonus when the game has 2+ trash blocks and every
// one was correctly trashed (0-1 trash games pay no all-trash bonus).
// Each misclass (real trashed, trash placed in the row) is -500. Placed trash
// is excluded from pair order. Run total is floored at 0, then x multiplier;
// a perfect run (all pairs concordant, all trash right, nothing voided or
// misclassed) adds the clean bonus on top of any all-trash bonus.
function scoreQuixortRun(qx, run) {
  const mult = normalizeQuixortMultiplier(qx.multiplier);
  const items = getQuixortItems(qx);
  const trash = getQuixortTrash(qx);
  const row = Array.isArray(run?.row) ? run.row : [];
  const trashed = Array.isArray(run?.trashed) ? run.trashed : [];
  const voided = Array.isArray(run?.voided) ? run.voided.length : 0;
  const placedReals = row.filter((e) => e && e.t === "item");
  const n = items.length;
  const totalPairs = (n * (n - 1)) / 2;
  const pairWeight = totalPairs > 0 ? Math.max(1, Math.round((n * QUIXORT_POINTS_EXACT) / totalPairs)) : 0;
  // Position of each placed real ref in the filtered row (trash excluded).
  const posByRef = new Map();
  placedReals.forEach((entry, pos) => {
    const ref = Number(entry.ref);
    if (Number.isInteger(ref) && !posByRef.has(ref)) posByRef.set(ref, pos);
  });
  let concordant = 0;
  let discordant = 0;
  for (let a = 0; a < n; a++) {
    if (!posByRef.has(a)) continue;
    for (let b = a + 1; b < n; b++) {
      if (!posByRef.has(b)) continue;
      if (posByRef.get(a) < posByRef.get(b)) concordant++;
      else discordant++;
    }
  }
  let exactCount = 0;
  placedReals.forEach((entry, pos) => {
    if (pos === Number(entry.ref)) exactCount++;
  });
  const trashCorrect = trashed.filter((e) => e && e.t === "trash").length;
  const trashedReals = trashed.filter((e) => e && e.t === "item").length;
  const placedTrash = row.filter((e) => e && e.t === "trash").length;
  const misclass = trashedReals + placedTrash;
  const orderPoints = (concordant - discordant) * pairWeight;
  const base = Math.max(
    0,
    orderPoints + trashCorrect * QUIXORT_POINTS_TRASH - misclass * QUIXORT_PENALTY_MISCLASS,
  );
  const clean = voided === 0 && misclass === 0
    && placedReals.length === n && concordant === totalPairs && totalPairs > 0
    && trashCorrect === trash.length;
  const trashAll = trash.length >= 2 && trashCorrect === trash.length;
  const total = (base + (clean ? QUIXORT_BONUS_CLEAN : 0) + (trashAll ? QUIXORT_BONUS_TRASH_ALL : 0)) * mult;
  return { total, base: base * mult, bonus: clean ? QUIXORT_BONUS_CLEAN * mult : 0, trashBonus: trashAll ? QUIXORT_BONUS_TRASH_ALL * mult : 0, exactCount, placedCount: placedReals.length, trashCorrect, misclass, concordant, discordant, totalPairs, pairWeight, clean, trashAll };
}
// Pair weight for a list length (same formula as scoreQuixortRun) so the
// setup screen can quote the concrete per-pair value before play starts.
function quixortPairWeightForCount(n) {
  const totalPairs = (n * (n - 1)) / 2;
  return totalPairs > 0 ? Math.max(1, Math.round((n * QUIXORT_POINTS_EXACT) / totalPairs)) : 0;
}
// Why a run missed the clean bonus (empty when clean). Numbers-free labels;
// callers join them into the bonusMissed snark string.
function quixortCleanMissReasons(qx, run, scored) {
  const reasons = [];
  const voided = Array.isArray(run?.voided) ? run.voided.length : 0;
  const items = getQuixortItems(qx);
  const trash = getQuixortTrash(qx);
  if (voided > 0) reasons.push("timed-out block");
  if (scored.misclass > 0) reasons.push("misclassified block");
  if (scored.placedCount !== items.length) reasons.push("unplaced item");
  if (scored.concordant !== scored.totalPairs) reasons.push("order");
  if (scored.trashCorrect !== trash.length) reasons.push("trash");
  return reasons;
}
// Plain-text one-run audit for the game log (keeps the legacy "6/6 pairs"
// and "1 misclass" substrings so history stays greppable).
function formatQuixortLogText(scored, voided, mult) {
  const orderPoints = (scored.concordant - scored.discordant) * scored.pairWeight;
  const bits = [
    `${scored.concordant}/${scored.totalPairs} pairs (+${scored.concordant * scored.pairWeight} −${scored.discordant * scored.pairWeight})`,
    `${scored.trashCorrect} trash`,
  ];
  if (scored.misclass) bits.push(`${scored.misclass} misclass`);
  if (voided) bits.push(`${voided} voided`);
  bits.push(`base ${scored.base}`);
  if (scored.trashBonus) bits.push(`+${scored.trashBonus} all-trash bonus`);
  bits.push(scored.bonus ? `+${scored.bonus} clean bonus` : "no clean bonus");
  bits.push(`x${mult} = ${scored.total}`);
  return `Quixort: ${bits.join(", ")} (order ${orderPoints >= 0 ? "+" : ""}${orderPoints})`;
}
// Itemized HTML breakdown shared by host / player / audience results panels.
// All numbers flow through getSnark (which escapeHtml's vars); no user text
// is interpolated here.
function renderQuixortBreakdownHtml(qx, run, scored) {
  const mult = normalizeQuixortMultiplier(qx.multiplier);
  const voided = Array.isArray(run?.voided) ? run.voided.length : 0;
  const orderPoints = (scored.concordant - scored.discordant) * scored.pairWeight;
  const lines = [
    getSnark("player.quixort.orderLine", `Pairs in order: ${scored.concordant} right − ${scored.discordant} flipped (each ±${scored.pairWeight}) = ${orderPoints}`, { good: scored.concordant, w: scored.pairWeight, bad: scored.discordant, points: orderPoints }),
    getSnark("player.quixort.pairWeightLine", `Each ordered pair is worth ${scored.pairWeight} pts (${scored.totalPairs} pairs total)`, { w: scored.pairWeight, pairs: scored.totalPairs }),
    getSnark("player.quixort.trashLine", `Trash kept: ${scored.trashCorrect} × 250 = ${scored.trashCorrect * QUIXORT_POINTS_TRASH}`, { count: scored.trashCorrect, points: scored.trashCorrect * QUIXORT_POINTS_TRASH }),
  ];
  if (scored.trashBonus) lines.push(getSnark("player.quixort.trashAllLine", `All trash sorted: +${scored.trashBonus}`, { bonus: scored.trashBonus }));
  if (scored.misclass) lines.push(getSnark("player.quixort.misclassLine", `Misclassified: ${scored.misclass} × 500 = −${scored.misclass * QUIXORT_PENALTY_MISCLASS}`, { count: scored.misclass, points: scored.misclass * QUIXORT_PENALTY_MISCLASS }));
  if (voided) lines.push(getSnark("player.quixort.voidedLine", `Timed out (voided): ${voided} — scores 0, the lost order is the penalty`, { count: voided }));
  lines.push(getSnark("player.quixort.baseLine", `Base (floored at 0): ${scored.base}`, { base: scored.base }));
  if (scored.bonus) {
    lines.push(getSnark("player.quixort.bonusLine", `Clean bonus: +${scored.bonus} (perfect run)`, { bonus: scored.bonus }));
  } else {
    const reasons = quixortCleanMissReasons(qx, run, scored);
    if (reasons.length) lines.push(getSnark("player.quixort.bonusMissed", `Clean bonus: — (${reasons.join(", ")})`, { reason: reasons.join(", ") }));
  }
  lines.push(getSnark("player.quixort.totalLine", `× ${mult} multiplier = ${scored.total} pts`, { mult, total: scored.total }));
  return `<ul class="quixort-breakdown">${lines.map((l) => `<li>${l}</li>`).join("")}</ul>`;
}
// Correct-order vs placed-row reveal shared by results panels. Item text is
// host-entered, so every block goes through escapeHtml.
function renderQuixortRevealHtml(qx, run) {
  const items = getQuixortItems(qx);
  const row = Array.isArray(run?.row) ? run.row : [];
  const trashed = Array.isArray(run?.trashed) ? run.trashed : [];
  const voided = Array.isArray(run?.voided) ? run.voided : [];
  const correctHtml = items.map((t, i) => `<li><span class="muted">${i + 1}.</span> ${escapeHtml(t)}</li>`).join("");
  // Per-item signal: exact-position hits (green) vs moved reals (amber).
  // Pairwise scoring is global, so the legend says "exact spot" — not "pair".
  let realPos = -1;
  const rowHtml = row.map((e) => {
    const txt = escapeHtml(getQuixortBlockText(qx, e));
    if (e && e.t === "trash") return `<span class="quixort-row-block is-trash is-misplaced">${txt} <small>(${getSnark("player.quixort.placedTrashNote", "trash in row −500")})</small></span>`;
    realPos += 1;
    const exact = Number(e?.ref) === realPos;
    return `<span class="quixort-row-block ${exact ? "is-exact" : "is-moved"}">${txt}</span>`;
  }).join(`<span class="quixort-row-sep">→</span>`);
  const trashedHtml = trashed.map((e) => {
    const txt = escapeHtml(getQuixortBlockText(qx, e));
    if (e && e.t === "item") return `<span class="quixort-row-block is-misplaced">${txt} <small>(${getSnark("player.quixort.trashedRealNote", "real item −500")})</small></span>`;
    return `<span class="quixort-row-block is-trashed-good">${txt}</span>`;
  }).join(" ");
  const voidedHtml = voided.map((e) => `<span class="quixort-row-block is-voided">${escapeHtml(getQuixortBlockText(qx, e))}</span>`).join(" ");
  return `<div class="quixort-reveal">
    <div class="quixort-legend muted">${getSnark("player.quixort.revealLegend", "Green = exact spot · amber = moved · dashed red = misclassified · struck = timed out")}</div>
    <div class="quixort-reveal-lists">
      <div><span class="muted">${getSnark("player.quixort.correctOrderLabel", "Correct order")}</span><ol class="quixort-correct-list">${correctHtml}</ol></div>
      <div><span class="muted">${getSnark("player.quixort.yourRowLabel", "Your row")}</span><div class="quixort-row-wrap">${rowHtml || `<span class="muted">—</span>`}</div>
      ${trashedHtml ? `<div><span class="muted">${getSnark("player.quixort.trashedLabel", "Trashed")}: </span>${trashedHtml}</div>` : ""}
      ${voidedHtml ? `<div><span class="muted">${getSnark("player.quixort.voidedLabel", "Timed out")}: </span>${voidedHtml}</div>` : ""}</div>
    </div>
  </div>`;
}
function formatQuixortEstimate(totalSeconds) {
  const s = Math.max(0, Math.round(Number(totalSeconds) || 0));
  if (s < 60) return `about ${s} second${s === 1 ? "" : "s"}`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `about ${m}m ${r}s` : `about ${m} minute${m === 1 ? "" : "s"}`;
}
function setQuixortItem(index, value) {
  if (!isHost()) return;
  const qx = getQuixort();
  if (qx.active) return;
  const i = Number(index);
  if (!Number.isInteger(i) || i < 0 || i >= QUIXORT_MAX_ITEMS) return;
  const items = Array.from({ length: QUIXORT_MAX_ITEMS }, (_, k) => String(qx.items?.[k] ?? ""));
  items[i] = String(value ?? "").slice(0, QUIXORT_MAX_TEXT);
  setState("quixort", { ...qx, items }, true);
  scheduleRender(render);
}
function setQuixortTrashItem(index, value) {
  if (!isHost()) return;
  const qx = getQuixort();
  if (qx.active) return;
  const i = Number(index);
  if (!Number.isInteger(i) || i < 0 || i >= QUIXORT_MAX_TRASH) return;
  const trash = Array.from({ length: QUIXORT_MAX_TRASH }, (_, k) => String(qx.trash?.[k] ?? ""));
  trash[i] = String(value ?? "").slice(0, QUIXORT_MAX_TEXT);
  setState("quixort", { ...qx, trash }, true);
  scheduleRender(render);
}
function setQuixortMultiplier(mult) {
  if (!isHost()) return;
  const qx = getQuixort();
  if (qx.active) return;
  setState("quixort", { ...qx, multiplier: normalizeQuixortMultiplier(mult) }, true);
  scheduleRender(render);
}
function setQuixortBlockSec(sec) {
  if (!isHost()) return;
  const qx = getQuixort();
  if (qx.active) return;
  setState("quixort", { ...qx, blockSec: normalizeQuixortBlockSec(sec) }, true);
  scheduleRender(render);
}
function startQuixort() {
  if (!isHost()) return;
  if (!isQuixortMode()) return;
  if (isCoopMode()) {
    setBuzzNotice("Quixort is off limits in coopertition mode. Switch modes from buzzer mode with coop off.");
    render();
    return;
  }
  const qx = getQuixort();
  const setupError = validateQuixortSetup(qx);
  if (setupError) {
    setBuzzNotice(setupError);
    render();
    return;
  }
  const settings = getSettings();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
  if (isTeamSelectActive() || hasUnassignedTeamPlayers(settings, currentParticipants(), assignments)) {
    setBuzzNotice("Assign all players to teams before starting Quixort.");
    render();
    return;
  }
  const tracks = getEligibleQuixortTracks(settings, assignments);
  if (tracks.length === 0) {
    setBuzzNotice("Need at least 1 player for Quixort.");
    render();
    return;
  }
  const items = getQuixortItems(qx);
  const trash = getQuixortTrash(qx);
  const blockSec = normalizeQuixortBlockSec(qx.blockSec);
  const deadline = blockSec > 0 ? now() + blockSec * 1000 : null;
  const runs = {};
  for (const track of tracks) {
    runs[track] = {
      deck: shuffledQuixortDeck(items.length, trash.length),
      row: [], trashed: [], voided: [],
      deckPos: 0, turnIndex: 0, blockEndsAt: deadline, finished: false,
    };
  }
  setState("quixort", {
    ...qx, items, trash,
    multiplier: normalizeQuixortMultiplier(qx.multiplier),
    blockSec,
    active: true, phase: "playing",
    expectedTracks: tracks, runs,
  }, true);
  render();
}
// Void the current block of one run (timeout): the block scores 0 and leaves
// play, the turn passes. Voided entries are excluded from distance math.
function voidQuixortBlock(qx, track) {
  const run = qx.runs?.[track];
  if (!run || run.finished) return qx;
  const deck = Array.isArray(run.deck) ? run.deck : [];
  const entry = deck[run.deckPos];
  const voided = [...(Array.isArray(run.voided) ? run.voided : []), ...(entry ? [entry] : [])];
  const deckPos = (Number(run.deckPos) || 0) + 1;
  const blockSec = normalizeQuixortBlockSec(qx.blockSec);
  const finished = deckPos >= deck.length;
  return {
    ...qx,
    runs: {
      ...qx.runs,
      [track]: {
        ...run, voided, deckPos,
        turnIndex: (Number(run.turnIndex) || 0) + 1,
        blockEndsAt: finished || blockSec <= 0 ? null : now() + blockSec * 1000,
        finished,
      },
    },
  };
}
function handleQuixortPlace(player, payload) {
  const qx = getQuixort();
  if (!isQuixortMode() || !qx.active || qx.phase !== "playing") {
    return { ok: false, reason: getSnark("player.quixort.notActive", "Quixort isn't active.") };
  }
  if (isCoopMode()) return { ok: false, reason: getSnark("player.quixort.coopBlocked", "Quixort is off limits in coopertition mode.") };
  const settings = getSettings();
  const participants = currentParticipants();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), participants, getControllerId());
  if (player.id === getControllerId()) return { ok: false, reason: getSnark("player.quixort.notPlayer", "Host cannot sort.") };
  const producerIds = getSafeState("producerIds", []);
  if (Array.isArray(producerIds) && producerIds.includes(player.id)) return { ok: false, reason: getSnark("player.quixort.notPlayer", "Host cannot sort.") };
  const trackKey = getTeamTrackKey(player.id, settings, assignments);
  if (settings.teamModeEnabled && !getPlayerTeamColor(player.id, assignments)) {
    return { ok: false, reason: getSnark("player.buzzer.notAssignedToTeam", "Host has not assigned you to a team yet.") };
  }
  if (!Array.isArray(qx.expectedTracks) || !qx.expectedTracks.includes(trackKey)) {
    return { ok: false, reason: getSnark("player.quixort.sittingOut", "You joined after this round started — sit back and watch!") };
  }
  let run = qx.runs?.[trackKey];
  if (!run || run.finished) {
    return { ok: false, reason: getSnark("player.quixort.runFinished", "This run is finished.") };
  }
  // Expired block voids first; the sender must retry on the next block.
  let working = qx;
  if (typeof run.blockEndsAt === "number" && now() >= run.blockEndsAt) {
    working = voidQuixortBlock(qx, trackKey);
    setState("quixort", working, true);
    if (quixortAllFinished(working)) finalizeQuixort();
    else render();
    return { ok: false, reason: getSnark("player.outcome.timeUp", "Time's up.") };
  }
  run = working.runs[trackKey];
  const turnId = getQuixortTurnPlayerId(trackKey, run, participants, assignments);
  if (turnId && player.id !== turnId) {
    const turnPlayer = participants.find((p) => p.id === turnId);
    return { ok: false, reason: getSnark("player.quixort.notYourTurn", `It's ${turnPlayer ? getPlayerName(turnPlayer) : "a teammate"}'s turn to place.`, { player: turnPlayer ? getPlayerName(turnPlayer) : "a teammate" }) };
  }
  const deck = Array.isArray(run.deck) ? run.deck : [];
  const entry = deck[run.deckPos];
  if (!entry) return { ok: false, reason: getSnark("player.quixort.badBlock", "Bad block.") };
  const wantTrash = payload?.trash === true;
  const row = [...(Array.isArray(run.row) ? run.row : [])];
  const trashed = [...(Array.isArray(run.trashed) ? run.trashed : [])];
  if (wantTrash) {
    trashed.push(entry);
  } else {
    const insertIndex = Number(payload?.insertIndex);
    if (!Number.isInteger(insertIndex) || insertIndex < 0 || insertIndex > row.length) {
      return { ok: false, reason: getSnark("player.quixort.badPosition", "Bad position.") };
    }
    row.splice(insertIndex, 0, entry);
  }
  const deckPos = (Number(run.deckPos) || 0) + 1;
  const finished = deckPos >= deck.length;
  const next = {
    ...working,
    runs: {
      ...working.runs,
      [trackKey]: {
        ...run, row, trashed, deckPos,
        turnIndex: (Number(run.turnIndex) || 0) + 1,
        blockEndsAt: finished || normalizeQuixortBlockSec(working.blockSec) <= 0 ? null : now() + normalizeQuixortBlockSec(working.blockSec) * 1000,
        finished,
      },
    },
  };
  setState("quixort", next, true);
  if (quixortAllFinished(next)) {
    finalizeQuixort();
    return { ok: true, message: getSnark("player.quixort.placed", "Placed.") };
  }
  render();
  return { ok: true, message: getSnark("player.quixort.placed", "Placed.") };
}
function quixortAllFinished(qx) {
  const expected = Array.isArray(qx.expectedTracks) ? qx.expectedTracks : [];
  if (expected.length === 0) return false;
  return expected.every((track) => qx.runs?.[track]?.finished === true);
}
function quixortLiveMemberCount(track, participants = currentParticipants(), assignments = getTeamAssignments()) {
  if (!TEAM_COLORS.includes(track)) return participants.some((p) => p.id === track) ? 1 : 0;
  return getTeamMembers(track, participants, assignments).length;
}
function handleQuixortTick() {
  if (!isHost()) return;
  const qx = getQuixort();
  if (!qx.active || qx.phase !== "playing") return;
  const participants = currentParticipants();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), participants, getControllerId());
  let working = qx;
  let changed = false;
  for (const track of (Array.isArray(qx.expectedTracks) ? qx.expectedTracks : [])) {
    const run = working.runs?.[track];
    if (!run || run.finished) continue;
    // A track with no live members can never advance — void the remainder.
    if (quixortLiveMemberCount(track, participants, assignments) === 0) {
      const deck = Array.isArray(run.deck) ? run.deck : [];
      working = {
        ...working,
        runs: { ...working.runs, [track]: { ...run, voided: [...(run.voided || []), ...deck.slice(run.deckPos || 0)], deckPos: deck.length, blockEndsAt: null, finished: true } },
      };
      changed = true;
      continue;
    }
    if (typeof run.blockEndsAt === "number" && now() >= run.blockEndsAt) {
      working = voidQuixortBlock(working, track);
      changed = true;
    }
  }
  if (changed) setState("quixort", working, true);
  if (quixortAllFinished(working)) {
    finalizeQuixort();
    return;
  }
  render();
}
function finalizeQuixort() {
  if (!isHost()) return;
  const qx = getQuixort();
  if (!qx.active || qx.phase === "results") return;
  const participants = currentParticipants();
  const settings = getSettings();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), participants, getControllerId());
  const expected = Array.isArray(qx.expectedTracks) ? qx.expectedTracks : [];
  const scores = { ...getScores() };
  const log = getLog();
  for (const track of expected) {
    const run = qx.runs?.[track] || { row: [], trashed: [], voided: [] };
    const scored = scoreQuixortRun(qx, run);
    if (!Number.isFinite(scored.total)) continue;
    const isTeamTrack = TEAM_COLORS.includes(track);
    const rep = isTeamTrack
      ? participants.find((p) => getTeamTrackKey(p.id, settings, assignments) === track) || null
      : participants.find((p) => p.id === track) || null;
    const scoreKey = rep ? getScoreKeyForPlayer(rep.id, settings, assignments) : (isTeamTrack ? getTeamScoreKey(track) : track);
    scores[scoreKey] = Number(scores[scoreKey] || 0) + scored.total;
    const trackDisplayName = isTeamTrack ? `Team ${track}` : (rep ? getPlayerName(rep) : track);
    const voidedCount = Array.isArray(run.voided) ? run.voided.length : 0;
    log.push({
      id: `${now()}-${Math.random().toString(36).slice(2, 8)}`,
      type: "quixort",
      ts: now(),
      roundId: currentRoundId(),
      playerId: rep?.id || track,
      playerName: trackDisplayName,
      teamColor: isTeamTrack ? track : (rep ? getPlayerTeamColor(rep.id, assignments) : null),
      scoreKey,
      scoreTarget: scoreKey.startsWith("team:") ? `Team ${isTeamTrack ? track : getPlayerTeamColor(rep?.id, assignments)}` : trackDisplayName,
      option: null,
      answerText: formatQuixortLogText(scored, voidedCount, normalizeQuixortMultiplier(qx.multiplier)),
      timeLeftCs: 0,
      scoringMode: "uniform",
      jackMultiplier: settings.jackMultiplier,
      uniformPoints: QUIXORT_POINTS_EXACT,
      basePoints: scored.base,
      awardedDelta: scored.total,
      resolved: true,
    });
  }
  setState("scores", scores, true);
  setState("gameLog", log, true);
  setState("quixort", { ...qx, phase: "results" }, true);
  render();
}
function endQuixort() {
  if (!isHost()) return;
  finalizeQuixort();
}
function resetQuixort() {
  if (!isHost()) return;
  const qx = getQuixort();
  setState("quixort", {
    ...qx,
    active: false,
    phase: "setup",
    expectedTracks: [],
    runs: {},
  }, true);
  render();
}
function exitQuixort() {
  if (!isHost()) return;
  const qx = getQuixort();
  if (qx.active && qx.phase === "playing") finalizeQuixort();
  setHostSetting("inputMode", "buttons");
}

// =============================================================================
// Fibbage — host enters truth, players submit lies, vote on shuffled pool
// 500 per fool, 1000 for truth, multiplier 1..5, duplicates merged
// =============================================================================
function normalizeFibbageMultiplier(v) {
  const n = parseInt(v, 10);
  if (!Number.isInteger(n) || n < 1) return 1;
  if (n > FIBBAGE_MAX_MULT) return FIBBAGE_MAX_MULT;
  return n;
}
function normalizeFibbageTime(v) {
  if (v === "" || v === null || v === undefined) return 30;
  const n = Number(v);
  if (n === 0) return 0;
  return FIBBAGE_TIMES.includes(n) ? n : 30;
}
function normalizeFibbageLieTime(v) {
  if (v === "" || v === null || v === undefined) return 30;
  const n = Number(v);
  if (n === 0) return 0;
  return FIBBAGE_LIE_TIMES.includes(n) ? n : 30;
}
function getEligibleFibbageTrackKeys() {
  const settings = getSettings();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const players = currentParticipants().filter((p) => p.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(p.id)));
  if (players.length === 0) return [];
  const tracks = [...new Set(players.filter((p) => !settings.teamModeEnabled || getPlayerTeamColor(p.id, assignments)).map((p) => getTeamTrackKey(p.id, settings, assignments)))];
  return tracks;
}
function startFibbageLying() {
  if (!isHost()) return;
  if (!isFibbageMode()) return;
  let fb = getFibbage();
  // Auto-apply draft truth if host typed but didn't press Set Truth (pre-lying only)
  const draftInput = document.querySelector("#fibbage-truth");
  const draftVal = draftInput ? String(draftInput.value || "").trim() : "";
  if (draftVal && draftVal !== fb.truth) {
    fb = { ...fb, truth: draftVal };
    setState("fibbage", fb, true);
  }
  fb = getFibbage();
  if (!String(fb.truth || "").trim()) {
    setBuzzNotice("Set the truth before entering lies.");
    render();
    return;
  }
  const eligible = getEligibleFibbageTrackKeys();
  if (eligible.length < 2) {
    setBuzzNotice("Need at least 2 players for Fibbage.");
    render();
    return;
  }
  const lieTime = normalizeFibbageLieTime(fb.lieTimeSec);
  setState("fibbage", {
    ...fb,
    active: true,
    phase: "lying",
    timeEndsAt: lieTime > 0 ? now() + lieTime * 1000 : null,
    voteEndsAt: null,
    seed: Math.floor(Math.random() * 2147483647) + 1,
    lies: {},
    blocked: {},
    lieErrors: {},
    choices: [],
    votes: {},
    revealed: { all: false, singleIdx: null, revealedIdxs: [] },
    pointsEarned: {},
  }, true);
  render();
}
function setFibbageTruth(val) {
  if (!isHost()) return;
  const fb = getFibbage();
  if (fb.active) {
    setBuzzNotice("Truth can only be set before lying starts.");
    render();
    return;
  }
  const raw = String(val || "").trim();
  if (!raw) {
    setBuzzNotice("Truth cannot be empty.");
    render();
    return;
  }
  if (raw.length > 120) {
    setBuzzNotice("Truth is too long.");
    render();
    return;
  }
  setState("fibbage", { ...fb, truth: raw }, true);
  render();
}
function setFibbageLieTime(sec) {
  if (!isHost()) return;
  const fb = getFibbage();
  if (fb.active && fb.phase !== "setup") return;
  setState("fibbage", { ...fb, lieTimeSec: normalizeFibbageLieTime(sec) }, true);
  render();
}
function setFibbageVoteTime(sec) {
  if (!isHost()) return;
  const fb = getFibbage();
  if (fb.active && fb.phase !== "setup") return;
  setState("fibbage", { ...fb, voteTimeSec: normalizeFibbageTime(sec) }, true);
  render();
}
function setFibbageMultiplier(mult) {
  if (!isHost()) return;
  const fb = getFibbage();
  if (fb.active && fb.phase !== "setup") return;
  setState("fibbage", { ...fb, multiplier: normalizeFibbageMultiplier(mult) }, true);
  render();
}
function toggleFibbageBlock(trackKey) {
  if (!isHost()) return;
  const fb = getFibbage();
  if (fb.phase !== "lying" && fb.phase !== "review") return;
  const blocked = { ...fb.blocked };
  if (blocked[trackKey]) delete blocked[trackKey];
  else blocked[trackKey] = true;
  setState("fibbage", { ...fb, blocked }, true);
  render();
}
function endFibbageLyingEarly() {
  if (!isHost()) return;
  const fb = getFibbage();
  if (fb.phase !== "lying") return;
  setState("fibbage", { ...fb, phase: "review", timeEndsAt: now() }, true);
  render();
}
function showFibbageResponses() {
  if (!isHost()) return;
  let fb = getFibbage();
  if (fb.phase !== "review") return;
  if (!String(fb.truth || "").trim()) {
    setBuzzNotice("Truth not set — it must be set before lying started.");
    render();
    return;
  }
  const settings = getSettings();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
  const blocked = fb.blocked || {};
  const normMap = new Map();
  Object.entries(fb.lies || {}).forEach(([trackKey, rawText]) => {
    if (blocked[trackKey]) return;
    const text = String(rawText || "").trim();
    if (!text) return;
    const norm = normalizeAnswerForCompare(text);
    if (!norm) return;
    if (norm === normalizeAnswerForCompare(fb.truth)) return;
    if (!normMap.has(norm)) normMap.set(norm, { text, authorKeys: [] });
    normMap.get(norm).authorKeys.push(trackKey);
  });
  const choices = [];
  normMap.forEach((entry) => {
    choices.push({ text: entry.text, norm: normalizeAnswerForCompare(entry.text), authorKeys: entry.authorKeys.sort(), isTruth: false });
  });
  const truthNorm = normalizeAnswerForCompare(fb.truth);
  choices.push({ text: String(fb.truth).trim(), norm: truthNorm, authorKeys: [], isTruth: true });
  const seed = Number(fb.seed) || 1;
  for (let i = choices.length - 1; i > 0; i--) {
    const j = Math.floor(seededFraction(seed + i * 997) * (i + 1));
    [choices[i], choices[j]] = [choices[j], choices[i]];
  }
  setState("fibbage", { ...fb, choices, votes: {}, phase: "voting_ready", revealed: { all: false, singleIdx: null, revealedIdxs: [] }, pointsEarned: {} }, true);
  render();
}
function startFibbageVoteTimer() {
  if (!isHost()) return;
  const fb = getFibbage();
  if (fb.phase !== "voting_ready") return;
  const voteSec = normalizeFibbageTime(fb.voteTimeSec);
  setState("fibbage", { ...fb, phase: "voting", voteEndsAt: voteSec > 0 ? now() + voteSec * 1000 : null }, true);
  render();
}
function finalizeFibbageScores() {
  if (!isHost()) return;
  const fb = getFibbage();
  if (fb.phase !== "voting") return;
  const settings = getSettings();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
  const participants = currentParticipants();
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const eligibleTracks = getEligibleFibbageTrackKeys();
  const choices = fb.choices || [];
  const votes = fb.votes || {};
  const multiplier = normalizeFibbageMultiplier(fb.multiplier);
  const voteCountsByChoice = {};
  Object.entries(votes).forEach(([trackKey, idx]) => {
    const n = Number(idx);
    if (!Number.isInteger(n) || n < 0 || n >= choices.length) return;
    voteCountsByChoice[n] = (voteCountsByChoice[n] || 0) + 1;
  });
  const pointsEarned = {};
  eligibleTracks.forEach((trackKey) => { pointsEarned[trackKey] = 0; });
  choices.forEach((choice, idx) => {
    if (choice.isTruth) return;
    const count = voteCountsByChoice[idx] || 0;
    if (count <= 0) return;
    choice.authorKeys.forEach((authorKey) => {
      pointsEarned[authorKey] = (pointsEarned[authorKey] || 0) + count * FIBBAGE_FOOL_POINTS * multiplier;
    });
  });
  const truthIdx = choices.findIndex((c) => c.isTruth);
  if (truthIdx >= 0) {
    Object.entries(votes).forEach(([trackKey, idx]) => {
      if (Number(idx) === truthIdx) {
        pointsEarned[trackKey] = (pointsEarned[trackKey] || 0) + FIBBAGE_TRUTH_POINTS * multiplier;
      }
    });
  }
  const scores = { ...getScores() };
  const log = [...getLog()];
  eligibleTracks.forEach((trackKey) => {
    const pts = pointsEarned[trackKey] || 0;
    if (pts === 0 && !votes[trackKey] && !choices.some((c) => c.authorKeys.includes(trackKey))) return;
    const isTeamTrack = TEAM_COLORS.includes(trackKey);
    let rep = null;
    if (isTeamTrack) rep = participants.find((p) => getTeamTrackKey(p.id, settings, assignments) === trackKey) || null;
    else rep = participants.find((p) => p.id === trackKey) || null;
    const teamColor = isTeamTrack ? trackKey : (rep ? getPlayerTeamColor(rep.id, assignments) : null);
    const scoreKey = rep ? getScoreKeyForPlayer(rep.id, settings, assignments) : trackKey;
    if (pts !== 0) scores[scoreKey] = Number(scores[scoreKey] || 0) + pts;
    const votedIdx = votes[trackKey];
    const votedChoice = Number.isInteger(Number(votedIdx)) && choices[Number(votedIdx)] ? choices[Number(votedIdx)].text : "—";
    const myLieEntry = choices.find((c) => c.authorKeys.includes(trackKey));
    const myLieText = myLieEntry ? myLieEntry.text : (fb.lies[trackKey] || ((fb.blocked||{})[trackKey] ? "[blocked]" : "—"));
    log.push({
      id: `${now()}-${Math.random().toString(36).slice(2, 8)}`,
      type: "fibbage",
      ts: now(),
      roundId: currentRoundId(),
      playerId: rep?.id || trackKey,
      playerName: rep ? getPlayerName(rep) : trackKey,
      teamColor,
      scoreKey,
      scoreTarget: scoreKey.startsWith("team:") ? `Team ${teamColor}` : (rep ? getPlayerName(rep) : trackKey),
      option: null,
      answerText: `Fibbage: lie "${myLieText}" voted "${votedChoice}"`,
      timeLeftCs: 0,
      scoringMode: "fibbage",
      jackMultiplier: multiplier,
      uniformPoints: FIBBAGE_FOOL_POINTS,
      basePoints: pts,
      awardedDelta: pts,
      resolved: true,
    });
  });
  setState("scores", scores, true);
  setState("gameLog", log, true);
  setState("fibbage", { ...fb, phase: "results", voteEndsAt: null, pointsEarned, revealed: { all: false, singleIdx: null, revealedIdxs: [] } }, true);
  render();
}
function resetFibbage() {
  if (!isHost()) return;
  setState("fibbage", freshFibbageState(), true);
  render();
}
function exitFibbage() {
  if (!isHost()) return;
  const fb = getFibbage();
  // Finalize while still in voting — finalizeFibbageScores requires that phase.
  if (fb.active && fb.phase === "voting") {
    finalizeFibbageScores();
  } else if (fb.active && fb.phase === "lying") {
    setState("fibbage", { ...fb, phase: "results", revealed: { all: true, singleIdx: null, revealedIdxs: (fb.choices || []).map((_, i) => i) } }, true);
  }
  setHostSetting("inputMode", "buttons");
}
function handleFibbageLie(senderPlayer, payload) {
  const fb = getFibbage();
  if (!isFibbageMode() || !fb.active || fb.phase !== "lying") return { ok: false, reason: getSnark("player.fibbage.notLying", "Not accepting lies right now.") };
  if (fb.timeEndsAt && now() >= fb.timeEndsAt) return { ok: false, reason: getSnark("player.fibbage.notLying", "Not accepting lies right now.") };
  if (isCoopMode()) return { ok: false, reason: getSnark("player.fibbage.coopBlocked", "Fibbage is off limits in coopertition mode.") };
  const settings = getSettings();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
  const trackKey = getTeamTrackKey(senderPlayer.id, settings, assignments);
  if (senderPlayer.id === getControllerId()) return { ok: false, reason: getSnark("player.fibbage.notPlayer", "Host cannot lie.") };
  const producerIds = getSafeState("producerIds", []);
  if (Array.isArray(producerIds) && producerIds.includes(senderPlayer.id)) return { ok: false, reason: getSnark("player.fibbage.notPlayer", "Host cannot lie.") };
  if (settings.teamModeEnabled && !getPlayerTeamColor(senderPlayer.id, assignments)) return { ok: false, reason: getSnark("player.buzzer.notAssignedToTeam", "Host has not assigned you to a team yet.") };
  if (fb.lies[trackKey] !== undefined) return { ok: false, reason: getSnark("player.fibbage.alreadyLied", "You already submitted a lie.") };
  if (fb.blocked[trackKey]) return { ok: false, reason: getSnark("player.fibbage.blocked", "Your lie was blocked.") };
  const raw = String(payload?.lieText || "").trim();
  if (!raw) return { ok: false, reason: getSnark("player.fibbage.emptyLie", "Lie cannot be empty.") };
  if (raw.length > 120) return { ok: false, reason: getSnark("player.fibbage.tooLong", "Lie is too long.") };
  if (String(fb.truth || "").trim() && normalizeAnswerForCompare(raw) === normalizeAnswerForCompare(fb.truth)) {
    const newErrors = { ...(fb.lieErrors || {}), [trackKey]: "The truth is not a lie — try again" };
    setState("fibbage", { ...fb, lieErrors: newErrors }, true);
    render();
    return { ok: false, reason: getSnark("player.fibbage.truthNotLie", "The truth is not a lie — try again") };
  }
  const lies = { ...fb.lies, [trackKey]: raw };
  const lieErrors = { ...fb.lieErrors };
  delete lieErrors[trackKey];
  setState("fibbage", { ...fb, lies, lieErrors }, true);
  render();
  return { ok: true, message: getSnark("player.fibbage.lieSubmitted", "Lie submitted.") };
}
function handleFibbageVote(senderPlayer, payload) {
  const fb = getFibbage();
  if (!isFibbageMode() || !fb.active || (fb.phase !== "voting" && fb.phase !== "voting_ready")) return { ok: false, reason: getSnark("player.fibbage.notVoting", "Not voting right now.") };
  if (fb.phase === "voting" && fb.voteEndsAt && now() >= fb.voteEndsAt) return { ok: false, reason: getSnark("player.fibbage.notVoting", "Not voting right now.") };
  if (isCoopMode()) return { ok: false, reason: getSnark("player.fibbage.coopBlocked", "Fibbage is off limits in coopertition mode.") };
  const settings = getSettings();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
  const trackKey = getTeamTrackKey(senderPlayer.id, settings, assignments);
  if (senderPlayer.id === getControllerId()) return { ok: false, reason: getSnark("player.fibbage.notPlayer", "Host cannot vote.") };
  const producerIds = getSafeState("producerIds", []);
  if (Array.isArray(producerIds) && producerIds.includes(senderPlayer.id)) return { ok: false, reason: getSnark("player.fibbage.notPlayer", "Host cannot vote.") };
  if (settings.teamModeEnabled && !getPlayerTeamColor(senderPlayer.id, assignments)) return { ok: false, reason: getSnark("player.buzzer.notAssignedToTeam", "Host has not assigned you to a team yet.") };
  if (fb.votes[trackKey] !== undefined) return { ok: false, reason: getSnark("player.fibbage.alreadyVoted", "You already voted.") };
  const idx = Number(payload?.choiceIdx);
  if (!Number.isInteger(idx) || idx < 0 || idx >= (fb.choices || []).length) return { ok: false, reason: getSnark("player.fibbage.badChoice", "Bad choice.") };
  const choice = fb.choices[idx];
  if (choice.authorKeys.includes(trackKey)) return { ok: false, reason: getSnark("player.fibbage.ownLie", "You cannot vote for your own lie.") };
  const votes = { ...fb.votes, [trackKey]: idx };
  setState("fibbage", { ...fb, votes }, true);
  const eligible = getEligibleFibbageTrackKeys();
  if (eligible.length > 0 && eligible.every((tk) => votes[tk] !== undefined)) {
    finalizeFibbageScores();
    return { ok: true, message: getSnark("player.fibbage.voteSubmitted", "Vote submitted.") };
  }
  render();
  return { ok: true, message: getSnark("player.fibbage.voteSubmitted", "Vote submitted.") };
}
function handleFibbageTick() {
  if (!isHost()) return;
  const fb = getFibbage();
  if (!fb.active) return;
  const editingTruth = document.activeElement?.id === "fibbage-truth";
  if (fb.phase === "lying" && fb.timeEndsAt && now() >= fb.timeEndsAt) {
    setState("fibbage", { ...fb, phase: "review" }, true);
    render();
    return;
  }
  if (fb.phase === "voting" && fb.voteEndsAt && now() >= fb.voteEndsAt) {
    finalizeFibbageScores();
    return;
  }
  // Only tick timers for lying/voting; results/review/setup don't need per-second renders
  if (fb.phase === "lying" || fb.phase === "voting") {
    if (editingTruth) {
      updateTimerDisplays();
      return;
    }
    render();
  }
}

// =============================================================================
// Return round to IDLE, preserving roulette final value and settings
// =============================================================================
function resetRound() {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "resetRound", args: [] }, RPC.Mode.HOST);
    return;
  }
  const settings = getSettings();
  const currentRound = getRound();
  const safeTimeOpen = normalizeTimeOpen(settings.timeOpen);
  setState(
    "round",
    {
      status: ROUND_STATUSES.IDLE,
      opensAt: null,
      closesAt: null,
      remainingCs: safeTimeOpen > 0 ? safeTimeOpen * 100 : null,
      roundNumber: Number.isFinite(Number(currentRound.roundNumber)) ? Math.trunc(Number(currentRound.roundNumber)) : 0,
      pausedFrom: null,
      winnerId: null,
      winnerTeam: null,
      winnerOption: null,
      winnerAnswer: null,
      winnerName: null,
      winnerCoopKey: null,
      coopControl: null,
      correctOptions: null,
      correctAnswer: null,
      buzzedPlayerIds: [],
      buzzCounts: {},
      roulette: {
        active: false,
        startedAt: null,
        mode: settings.rouletteMode,
        topAmount: normalizeRouletteTopAmount(settings.rouletteTopAmount),
        ceiling: 0,
        seed: null,
        targetPlayerId: null,
        targetPlayerName: null,
        selections: {},
        completedPlayerIds: [],
        finalValue: currentRound.roulette?.finalValue ?? null,
        finishedAt: null,
      },
      screw: makeIdleScrew(),
      screwsUsedBy: [],
    },
    true,
  );
  setState("pendingLogId", null, true);
  // Reset rewinds held wrong faces: reverse playback for ~1s, then idle.
  // Everything else clears instantly.
  try { rewindCoopWrongFaces(); } catch {}
  render();
}

// =============================================================================
// Screw mechanic — a player can force another to answer under time pressure
// Points are reversed (screwer gains what screwee loses)
// =============================================================================
function initiateScrew(screwerId) {
  if (!isHost()) {
    if (isProducer()) { RPC.call("producer-action", { fn: "initiateScrew", args: [screwerId] }, RPC.Mode.HOST); return { ok: true }; }
    return { ok: false, reason: "Only host can initiate screw." };
  }
  const round = getRound();
  const settings = getSettings();
  if (isCoopMode(settings)) {
    return { ok: false, reason: "Screws are disabled in coopertition mode." };
  }
  if (isBingoMode()) {
    return { ok: false, reason: getSnark("player.screw.noSpecial", "Cannot screw during special questions.") };
  }
  if (!settings.allowScrewing) {
    return { ok: false, reason: getSnark("player.screw.notEnabled", "Screwing is not enabled.") };
  }
  if (round.status !== ROUND_STATUSES.OPEN) {
    return { ok: false, reason: getSnark("player.buzzer.buzzersNotOpen", "Buzzers are not open.") };
  }
  if (round.screw?.active) {
    return { ok: false, reason: getSnark("player.screw.alreadyActive", "A screw is already in progress.") };
  }
  if (round.screwsUsedBy?.includes(screwerId)) {
    return { ok: false, reason: getSnark("player.screw.alreadyUsed", "You have already used your screw.") };
  }
  if (isScrewBlocked(screwerId, settings)) {
    return { ok: false, reason: getSnark("player.screw.blocked", "Your screw is blocked by the host.") };
  }
  if (isPlayerKicked(screwerId, settings)) {
    return { ok: false, reason: getSnark("player.screw.kicked", "You were removed by the host.") };
  }
  
  const screwer = currentParticipants().find((p) => p.id === screwerId);
  if (!screwer) {
    return { ok: false, reason: getSnark("player.screw.invalidScrewer", "Invalid screwer.") };
  }
  const frozenCs = getTimeLeftCs(round, settings);
  const frozenPoints = computeBasePoints(settings, frozenCs, round);
  
  setState(
    "round",
    {
      ...round,
      screw: {
        ...makeIdleScrew(),
        active: true,
        screwerId,
        screwerName: getPlayerName(screwer),
        activatedAt: now(),
        frozenCs,
        frozenPoints,
      },
    },
    true,
  );
  
  setBuzzNotice("A screw is being used...");
  render();
  return { ok: true, message: getSnark("player.screw.initiated", `${getPlayerName(screwer)} initiated a screw.`, { player: getPlayerName(screwer) }) };
}

// Host/producer initiates a screw without needing allowScrewing or screw cap
function hostInitiateScrew() {
  if (!hasHostPrivileges()) return;
  if (isCoopMode()) {
    setBuzzNotice("Screws are disabled in coopertition mode.");
    render();
    return;
  }
  const round = getRound();
  if (isBingoMode()) {
    setBuzzNotice("Cannot screw during special questions.");
    render();
    return;
  }
  if (round.status !== ROUND_STATUSES.OPEN) {
    setBuzzNotice("Buzzers are not open.");
    render();
    return;
  }
  if (round.screw?.active) {
    setBuzzNotice("A screw is already in progress.");
    render();
    return;
  }
  const mePlayer = me();
  const frozenCs = getTimeLeftCs(round, getSettings());
  const frozenPoints = computeBasePoints(getSettings(), frozenCs, round);
  setState("round", {
    ...round,
    screw: {
      ...makeIdleScrew(),
      active: true,
      screwerId: mePlayer.id,
      screwerName: getPlayerName(mePlayer),
      activatedAt: now(),
      frozenCs,
      frozenPoints,
    },
  }, true);
  setBuzzNotice("Select a player to screw.");
  render();
}

// Host selects the target player being screwed
function selectScrewee(screweeId) {
  if (!isHost()) {
    if (isProducer()) { RPC.call("producer-action", { fn: "selectScrewee", args: [screweeId] }, RPC.Mode.HOST); return { ok: true }; }
    return { ok: false, reason: "Only host can select screwee." };
  }
  const round = getRound();
  if (isCoopMode()) {
    return { ok: false, reason: "Screws are disabled in coopertition mode." };
  }
  if (!round.screw?.active) {
    return { ok: false, reason: getSnark("player.screw.noScrewInProgress", "No screw in progress.") };
  }
  if (round.screw?.screweeId !== null && round.screw?.screweeId !== undefined) {
    return { ok: false, reason: getSnark("player.screw.screweeAlreadySelected", "Screwee already selected.") };
  }

  const settings = getSettings();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
  const eligible = new Set(getScrewEligibleVictims(round.screw?.screwerId, { settings, assignments }).map((p) => p.id));
  if (!eligible.has(screweeId)) {
    const screwee = currentParticipants().find((p) => p.id === screweeId);
    if (!screwee) {
      return { ok: false, reason: getSnark("player.screw.invalidScrewee", "Invalid screwee.") };
    }
    if (screwee.id === getControllerId()) {
      return { ok: false, reason: getSnark("player.screw.cannotHost", "Cannot screw the host.") };
    }
    if (screwee.id === round.screw?.screwerId) {
      return { ok: false, reason: getSnark("player.screw.cannotSelf", "Cannot screw yourself.") };
    }
    const producerIds = getSafeState("producerIds", []);
    if (Array.isArray(producerIds) && producerIds.includes(screwee.id)) {
      return { ok: false, reason: "Cannot screw a producer." };
    }
    if (Array.isArray(settings.disabledPlayerIds) && settings.disabledPlayerIds.includes(screwee.id)) {
      return { ok: false, reason: "That player's buzzer is disabled." };
    }
    if (isPlayerKicked(screwee.id, settings)) {
      return { ok: false, reason: "That player was removed by the host." };
    }
    if (settings.teamModeEnabled && settings.teamScoringMode === "shared") {
      return { ok: false, reason: getSnark("player.screw.cannotOwnTeam", "Cannot screw your own team in shared team mode.") };
    }
    return { ok: false, reason: getSnark("player.screw.invalidScrewee", "Invalid screwee.") };
  }
  const screwee = currentParticipants().find((p) => p.id === screweeId);
  
  setState(
    "round",
    {
      ...round,
      screw: {
        ...round.screw,
        screweeId,
        screweeName: getPlayerName(screwee),
        screwTimerMs: null,
        screwTimerEndsAt: null,
      },
    },
    true,
  );

  // Streamlined flow: auto-start the countdown once a victim is picked, so a
  // screw can't stall waiting for a second host click. Hosts that want manual
  // control turn screwAutoStart off and press Start Timer.
  if (getScrewAutoStart(settings)) {
    const started = startScrewTimer();
    if (started?.ok === false && started?.reason !== "Screw timer already running.") {
      render();
    } else {
      render();
    }
    return { ok: true, message: getSnark("player.screw.over", `${round.screw.screwerName} is screwing over ${getPlayerName(screwee)}.`, { screwer: round.screw.screwerName, screwee: getPlayerName(screwee) }) };
  }
  
  render();
  return { ok: true, message: getSnark("player.screw.over", `${round.screw.screwerName} is screwing over ${getPlayerName(screwee)}.`, { screwer: round.screw.screwerName, screwee: getPlayerName(screwee) }) };
}

// Start the screw countdown — only screwee can buzz during this window
function startScrewTimer() {
  if (!isHost()) {
    if (isProducer()) { RPC.call("producer-action", { fn: "startScrewTimer", args: [] }, RPC.Mode.HOST); return { ok: true }; }
    return { ok: false, reason: "Only host can start screw timer." };
  }
  const round = getRound();
  if (isCoopMode()) {
    return { ok: false, reason: "Screws are disabled in coopertition mode." };
  }
  if (!round.screw?.active || !round.screw?.screweeId) {
    return { ok: false, reason: getSnark("player.screw.noScrewee", "No screw in progress or screwee not selected.") };
  }
  if (typeof round.screw?.screwTimerEndsAt === "number" && round.screw.screwTimerEndsAt > now()) {
    return { ok: false, reason: "Screw timer already running." };
  }
  
  const settings = getSettings();
  const timerSec = getScrewTimerSec(settings);
  const timerMs = timerSec * 1000;
  const timeLeftCs = getTimeLeftCs(round, settings);
  const frozenPoints = computeBasePoints(settings, timeLeftCs, round);
  
  setState(
    "round",
    {
      ...round,
      screw: {
        ...round.screw,
        screwTimerMs: timerMs,
        screwTimerEndsAt: now() + timerMs,
        frozenCs: timeLeftCs,
        frozenPoints: frozenPoints,
      },
    },
    true,
  );
  
  render();
  return { ok: true, message: "Screw timer started." };
}

// Cancel a live screw without consuming the screwer's one use (e.g. wrong
// victim, accidental tap). Judged/timeout closes still go through
// closeScrewMode, which records the use.
function cancelScrew() {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "cancelScrew", args: [] }, RPC.Mode.HOST);
    return { ok: false, reason: "Only host can cancel a screw." };
  }
  const round = getRound();
  if (!round.screw?.active) return { ok: false, reason: "No screw in progress." };
  
  // All-screw: re-grant the token to the screwer
  if (round.screw.kind === "all") {
    const screwerId = round.screw.screwerId;
    const used = Array.isArray(round.screwsUsedBy) ? round.screwsUsedBy : [];
    const nextUsed = used.filter((id) => id !== screwerId);
    const granted = round.screw?.grantedPlayerIds || [];
    const nextGranted = [...new Set([...granted, screwerId])];
    
    const frozenCs = round.screw?.frozenCs;
    const resumeOpen = round.status === ROUND_STATUSES.OPEN && Number.isFinite(frozenCs);
    const nextRound = { ...round, screw: makeIdleScrew(), screwsUsedBy: nextUsed };
    if (resumeOpen) {
      nextRound.closesAt = now() + frozenCs * 10;
      nextRound.remainingCs = frozenCs;
    }
    nextRound.screw.grantedPlayerIds = nextGranted;
    setState("round", nextRound, true);
    setBuzzNotice("All Screw cancelled, token returned.");
    render();
    return { ok: true };
  }
  
  const frozenCs = round.screw?.frozenCs;
  const resumeOpen = round.status === ROUND_STATUSES.OPEN && Number.isFinite(frozenCs);
  const nextRound = { ...round, screw: makeIdleScrew() };
  if (resumeOpen) {
    nextRound.closesAt = now() + frozenCs * 10;
    nextRound.remainingCs = frozenCs;
  }
  setState("round", nextRound, true);
  setBuzzNotice("Screw cancelled.");
  render();
  return { ok: true };
}

// End the screw and increment the screw-use counter
function closeScrewMode() {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "closeScrewMode", args: [] }, RPC.Mode.HOST);
    return;
  }
  const round = getRound();
  if (!round.screw?.active) return;
  
  // All-screw: do not close via closeScrewMode — it lasts until round end/reset
  if (round.screw.kind === "all") {
    return;
  }
  
  const frozenCs = round.screw?.frozenCs;
  const resumeOpen = round.status === ROUND_STATUSES.OPEN && Number.isFinite(frozenCs);
  const screwerId = round.screw?.screwerId;
  const screwsUsedBy = Array.isArray(round.screwsUsedBy) ? [...round.screwsUsedBy] : [];
  if (typeof screwerId === "string" && screwerId && !screwsUsedBy.includes(screwerId)) {
    screwsUsedBy.push(screwerId);
  }
  const nextRound = {
    ...round,
    screw: makeIdleScrew(),
    screwsUsedBy,
  };
  if (resumeOpen) {
    // Main timer was paused during the screw; resume it from the frozen value.
    nextRound.closesAt = now() + frozenCs * 10;
    nextRound.remainingCs = frozenCs;
  }
  setState("round", nextRound, true);
  render();
}

// Reset the screw counter (e.g. between games)
function resetScrews() {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "resetScrews", args: [] }, RPC.Mode.HOST);
    return;
  }
  const round = getRound();
  setState(
    "round",
    {
      ...round,
      screw: makeIdleScrew(),
      screwsUsedBy: [],
    },
    true,
  );
  render();
}

// =============================================================================
// Called every ~1 s by the host — manages timers, screw countdowns, roulette
// =============================================================================
function hostTick() {
  if (!isHost()) {
    return;
  }
  if (isFibbageMode()) {
    handleFibbageTick();
    return;
  }
  if (isBingoMode()) return;
  if (isDisOrDatMode()) {
    handleDisOrDatTick();
    return;
  }
  if (isFourwayMode()) {
    handleFourwayTick();
    return;
  }
  if (isQuixortMode()) {
    handleQuixortTick();
    return;
  }
  if (isRoadkillMode()) return;
  const round = getRound();
  if (round.status === ROUND_STATUSES.ROULETTE) {
    // Single-player target left mid-phase: finalize with current selections
    // (or 0) instead of deadlocking with nobody allowed to stop.
    const roulette = round.roulette;
    if (roulette?.active && roulette.mode === "single-player" && roulette.targetPlayerId) {
      const liveIds = new Set(currentParticipants().map((p) => p.id));
      if (!liveIds.has(roulette.targetPlayerId)) {
        setState(
          "round",
          { ...round, roulette: { ...roulette, completedPlayerIds: [roulette.targetPlayerId] } },
          true,
        );
      }
    }
    if (maybeFinalizeRoulettePhase()) {
      return;
    }
    render();
    return;
  }
  if (round.status !== ROUND_STATUSES.OPEN) {
    return;
  }
  
  // Handle screw timer (victim screw only)
  if (isVictimScrewActive(round) && round.screw.screwTimerMs !== null && round.screw.screwTimerMs > 0) {
    const remainingMs = typeof round.screw.screwTimerEndsAt === "number"
      ? Math.max(0, round.screw.screwTimerEndsAt - now())
      : Math.max(0, round.screw.screwTimerMs - 1000);
    const nextMs = Math.max(0, remainingMs);
    setState(
      "round",
      {
        ...round,
        screw: {
          ...round.screw,
          screwTimerMs: nextMs,
        },
      },
      true,
    );
    
    if (nextMs <= 0) {
      // Screw timer expired - check if screwee buzzed
      const pendingId = getSafeState("pendingLogId", null);
      if (!pendingId) {
        // Screwee didn't buzz - auto-fail them
        const screweePlayer = currentParticipants().find((p) => p.id === round.screw?.screweeId);
        if (screweePlayer) {
          const settings = getSettings();
          const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
          const screweeTeamColor = getPlayerTeamColor(round.screw?.screweeId, assignments);
          const screweeScoreKey = getScoreKeyForPlayer(round.screw?.screweeId, settings, assignments);
          const screwerScoreKey = getScoreKeyForPlayer(round.screw?.screwerId, settings, assignments);
          const fallbackCs = round.remainingCs ?? (normalizeTimeOpen(settings.timeOpen) > 0 ? normalizeTimeOpen(settings.timeOpen) * 100 : null);
          const frozenCs = round.screw.frozenCs ?? fallbackCs;
          const basePoints = round.screw.frozenPoints ?? computeBasePoints(settings, fallbackCs, round);
          const screwBonus = getScrewBonus(settings);
          const entry = {
            id: `${now()}-${Math.random().toString(36).slice(2, 8)}`,
            type: "buzz",
            ts: now(),
            roundId: currentRoundId(),
            playerId: round.screw?.screweeId,
            playerName: getScrewScreweeName(round.screw),
            teamColor: screweeTeamColor,
            scoreKey: screweeScoreKey,
            scoreTarget: screweeScoreKey.startsWith("team:") ? `Team ${screweeTeamColor}` : getScrewScreweeName(round.screw),
            option: null,
            answerText: "[No answer - Screw timeout]",
            timeLeftCs: frozenCs,
            scoringMode: settings.scoringMode,
            jackMultiplier: settings.jackMultiplier,
            uniformPoints: settings.uniformPoints,
            valueSelectionMethod: settings.valueSelectionMethod,
            rouletteMode: settings.rouletteMode,
            rouletteTopAmount: settings.rouletteTopAmount,
            rouletteFinalValue: round.roulette?.finalValue ?? null,
            basePoints: basePoints,
            awardedDelta: -(basePoints + screwBonus),
            resolved: true,
          };
          const log = getLog();
          setState("gameLog", [...log, entry], true);
          
          const scores = { ...getScores() };
          scores[screweeScoreKey] = Number(scores[screweeScoreKey] || 0) - basePoints - screwBonus;
          scores[screwerScoreKey] = Number(scores[screwerScoreKey] || 0) + screwBonus;
          setState("scores", scores, true);
        }
      }
      closeScrewMode();
    }
    render();
    return;
  }
  
  // When victim screw is active but timer not started, don't tick main timer.
  // Grace period: if the host never starts the timer, release the screw
  // after 60s so the round can't sit OPEN forever.
  if (isVictimScrewActive(round)) {
    const activatedAt = Number(round.screw?.activatedAt);
    if (Number.isFinite(activatedAt) && activatedAt > 0 && now() - activatedAt > 60000) {
      closeScrewMode();
    }
    render();
    return;
  }
  
  // All-screw: don't block main timer, but check 60s grace for cleanup
  if (isAllScrewActive(round)) {
    const activatedAt = Number(round.screw?.activatedAt);
    if (Number.isFinite(activatedAt) && activatedAt > 0 && now() - activatedAt > 60000) {
      closeScrewMode();
    }
    render();
    return;
  }
  
  // Normal timer tick (skipped entirely when no timer is set — the round
  // stays open until the host pauses/closes it).
  const settings = getSettings();
  const timeLeftCs = getTimeLeftCs(round, settings);
  if (timeLeftCs === null || timeLeftCs === undefined) {
    return;
  }
  if (timeLeftCs <= 0) {
    setState(
      "round",
      {
        ...round,
        status: ROUND_STATUSES.CLOSED,
        remainingCs: 0,
        winnerId: null,
        winnerTeam: null,
        winnerOption: null,
        winnerAnswer: null,
        winnerName: null,
        coopControl: null,
      },
      true,
    );
    setState("pendingLogId", null, true);
    // Timeout closes the round: batch-judge unresolved preset entries.
    try {
      finalizeRoundScoring(currentRoundId());
    } catch {}
    render();
  }
}

// =============================================================================
// Coopertition roster + score migration (host only)
// =============================================================================
// Enabling coop carries each device's legacy pid score into its slot 0 so no
// points are lost. Disabling folds every coop slot back into the pid score.
function migrateScoresForCoopToggle(enable) {
  const players = currentParticipants();
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const scores = { ...getScores() };
  const rosters = { ...getCoopRosters() };
  players.forEach((player) => {
    if (player.id === controllerId || (Array.isArray(producerIds) && producerIds.includes(player.id))) return;
    if (enable) {
      if (!rosters[player.id] || !Array.isArray(rosters[player.id].slots)) {
        const name = getPlayerName(player);
        rosters[player.id] = { group: name, slots: [name] };
      }
      const count = clamp(rosters[player.id].slots.length, 1, 3);
      const slot0Key = count <= 1 ? player.id : `coop:${player.id}:0`;
      if (slot0Key !== player.id) {
        scores[slot0Key] = Number(scores[slot0Key] || 0) + Number(scores[player.id] || 0);
        delete scores[player.id];
      }
    } else {
      let total = Number(scores[player.id] || 0);
      for (let slot = 0; slot < 3; slot++) {
        const key = `coop:${player.id}:${slot}`;
        total += Number(scores[key] || 0);
        delete scores[key];
      }
      scores[player.id] = total;
    }
  });
  setState("scores", scores, true);
  setState("coopRosters", rosters, true);
}

// Player-facing: set/confirm this device's group roster while coop is on.
function handleCoopRoster(senderPlayer, payload) {
  if (!isCoopMode()) {
    return { ok: false, reason: "Coopertition mode is not enabled." };
  }
  if (senderPlayer.id === getControllerId()) {
    return { ok: false, reason: "The host does not need a group." };
  }
  const producerIds = getSafeState("producerIds", []);
  if (Array.isArray(producerIds) && producerIds.includes(senderPlayer.id)) {
    return { ok: false, reason: "Producers do not need a group." };
  }
  const existing = getCoopRoster(senderPlayer.id);
  const settings = getSettings();
  if (existing && !settings.coopAllowEdit) {
    return { ok: false, reason: "Group editing is locked. Ask the host to allow edits." };
  }
  const count = clamp(Number(payload?.count) || 1, 1, 3);
  const group = String(payload?.group || "").trim().slice(0, 32) || getPlayerName(senderPlayer);
  const rawNames = Array.isArray(payload?.names) ? payload.names : [];
  const slots = [];
  for (let i = 0; i < count; i++) {
    if (count === 1) {
      slots.push(group);
    } else {
      slots.push(String(rawNames[i] || "").trim().slice(0, 32) || `Player ${i + 1}`);
    }
  }
  const rosters = { ...getCoopRosters(), [senderPlayer.id]: { group, slots } };
  setState("coopRosters", rosters, true);
  // Seed zero scores so new slots appear on the board immediately.
  const scores = { ...getScores() };
  let touched = false;
  slots.forEach((_, slot) => {
    const key = count <= 1 ? senderPlayer.id : `coop:${senderPlayer.id}:${slot}`;
    if (scores[key] === undefined) {
      scores[key] = 0;
      touched = true;
    }
  });
  // Reconcile the slot-0 identity across resizes so points never orphan or
  // double-count: growing folds the legacy pid balance into slot 0,
  // shrinking folds a stale slot-0 key back into pid (slots 1+ stay frozen).
  if (count > 1) {
    const slot0Key = `coop:${senderPlayer.id}:0`;
    if (senderPlayer.id in scores) {
      scores[slot0Key] = Number(scores[slot0Key] || 0) + Number(scores[senderPlayer.id] || 0);
      delete scores[senderPlayer.id];
      touched = true;
    }
  } else {
    const staleSlot0 = `coop:${senderPlayer.id}:0`;
    if (staleSlot0 in scores) {
      scores[senderPlayer.id] = Number(scores[senderPlayer.id] || 0) + Number(scores[staleSlot0] || 0);
      delete scores[staleSlot0];
      touched = true;
    }
  }
  if (touched) setState("scores", scores, true);
  render();
  return { ok: true, message: count <= 1 ? `Group "${group}" confirmed.` : `Group "${group}" set with ${count} players.` };
}

// =============================================================================
// Fresh IDLE buzzer round for mode switches — full null-invariant shape so
// cycling gamemodes never leaves correctOptions/correctAnswer/winnerCoopKey
// as undefined (which breaks preset judging + signature checks).
// Preset is intentionally cleared (new mode = new question context).
// =============================================================================
function freshIdleBuzzerRound(settings) {
  const safeTimeOpen = normalizeTimeOpen(settings?.timeOpen);
  return {
    status: ROUND_STATUSES.IDLE, opensAt: null, closesAt: null,
    remainingCs: safeTimeOpen > 0 ? safeTimeOpen * 100 : null, roundNumber: currentRoundId(), pausedFrom: null,
    winnerId: null, winnerTeam: null,
    winnerOption: null, winnerAnswer: null, winnerName: null, winnerCoopKey: null,
    coopControl: null,
    correctOptions: null,
    correctAnswer: null,
    buzzedPlayerIds: [],
    buzzCounts: {},
    roulette: { active: false, startedAt: null, mode: settings.rouletteMode, topAmount: normalizeRouletteTopAmount(settings.rouletteTopAmount), ceiling: 0, seed: null, targetPlayerId: null, targetPlayerName: null, selections: {}, completedPlayerIds: [], finalValue: null, finishedAt: null },
    screw: makeIdleScrew(),
    screwsUsedBy: [],
  };
}

// Deactivate any live special-mode sub-state when switching inputMode, so
// orphaned timers (fibbage/disordat voteEndsAt, bingo cycling) can't resurrect
// when switching back. The mode being entered re-initializes itself after.
function deactivateSpecialStates(except) {
  try {
    if (bingoCycleInterval) { clearInterval(bingoCycleInterval); bingoCycleInterval = null; }
  } catch {}
  try {
    if (except !== "bingo" && except !== "wendithapn") {
      const b = getBingo();
      if (b.active || b.cycling) setState("bingo", { ...b, active: false, cycling: false, currentLitIndex: -1, currentLitSlot: 0 }, true);
    }
  } catch {}
  try {
    if (except !== "fibbage") {
      const fb = getFibbage();
      if (fb.active) setState("fibbage", { ...fb, active: false, timeEndsAt: null, voteEndsAt: null }, true);
    }
  } catch {}
  try {
    if (except !== "disordat") {
      const dd = getDisOrDat();
      if (dd.active) setState("disordat", { ...dd, active: false, timeEndsAt: null, pendingPick: false }, true);
    }
  } catch {}
  try {
    if (except !== "quixort") {
      const qx = getQuixort();
      if (qx.active) setState("quixort", { ...qx, active: false, phase: "setup", expectedTracks: [], runs: {} }, true);
    }
  } catch {}
  try {
    if (except !== "roadkill") {
      const rk = getRoadkill();
      if (rk.active || rk.phase !== "setup") {
        setState("roadkill", {
          ...rk,
          active: false,
          phase: "setup",
          paused: true,
          nextWordAt: null,
          advanceAt: null,
          words: [],
          wordIndex: 0,
          guessed: {},
          outcome: null,
          revealAnswer: null,
          correctKey: null,
          correctName: null,
          correctSlot: null,
        }, true);
      }
    }
  } catch {}
}

// =============================================================================
// Host applies a settings change — validates and syncs dependent fields
// =============================================================================
function setHostSetting(key, value) {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "setHostSetting", args: [key, value] }, RPC.Mode.HOST);
    return;
  }
  // Episode locks: settings currently managed by a loaded question refuse
  // manual changes (host UI and producer relay alike — both funnel through
  // here). The runner itself applies under episodeSettingsBypass.
  if (!episodeSettingsBypass && activeEpisode && Array.isArray(episodeLockedKeys) && episodeLockedKeys.includes(key)) {
    setBuzzNotice("That setting is locked by the episode — end the episode to change it.");
    render();
    return;
  }
  const settings = getSettings();
  const next = { ...settings, [key]: value };
  if (key === "timeOpen") {
    next.timeOpen = normalizeTimeOpen(value);
    if (next.timeOpen === 0 && next.scoringMode === "jack") {
      next.scoringMode = "uniform";
      next.valueSelectionMethod = "standard";
      next.uniformPoints = settings.uniformPoints || 1000;
      setBuzzNotice("JACK scoring needs a timer — switched to Uniform (fixed points).");
    }
  }
  if (key === "jackMultiplier") {
    next.jackMultiplier = normalizeJackMultiplier(value);
  }
  if (key === "choiceLayout") {
    next.choiceLayout = normalizeChoiceLayout(value);
  }
  if (key === "scoringMode" && value === "uniform") {
    next.uniformPoints = settings.uniformPoints || 1000;
    next.valueSelectionMethod = "standard";
  }
  if (key === "scoringMode" && value === "jack") {
    if (Number(next.timeOpen) <= 0) {
      setBuzzNotice("JACK scoring needs a timer — pick a buzz time first.");
      render();
      return;
    }
    next.jackMultiplier = settings.jackMultiplier || 1;
    next.valueSelectionMethod = "standard";
  }
  if (key === "scoringMode" && value === "roulette") {
    next.valueSelectionMethod = "roulette";
  }
  // --- Coopertition gates: JACK, screws, rebuzz, small option counts and
  // shared-team scoring are all off limits while coop is on. ---
  if (isCoopMode(next)) {
    if (key === "scoringMode" && value === "jack") {
      setBuzzNotice("JACK scoring is disabled in coopertition mode.");
      render();
      return;
    }
    if (key === "allowScrewing" && value === true) {
      setBuzzNotice("Screws are disabled in coopertition mode.");
      render();
      return;
    }
    if (key === "rebuzzAllowed" && value === true) {
      setBuzzNotice("Re-buzz is disabled in coopertition mode (one response per player).");
      render();
      return;
    }
    if (key === "teamScoringMode" && value === "shared") {
      setBuzzNotice("Shared team scoring is disabled in coopertition mode (alliances only).");
      render();
      return;
    }
    if (key === "inputMode" && value === "fibbage") {
      setBuzzNotice("Fibbage is off limits in coopertition mode. Switch modes from buzzer mode with coop off.");
      render();
      return;
    }
    if (key === "inputMode" && value === "disordat") {
      setBuzzNotice("Dis or Dat is off limits in coopertition mode. Switch modes from buzzer mode with coop off.");
      render();
      return;
    }
    if (key === "inputMode" && value === "quixort") {
      setBuzzNotice("Quixort is off limits in coopertition mode. Switch modes from buzzer mode with coop off.");
      render();
      return;
    }
    if (key === "inputMode" && value === "fourway") {
      setBuzzNotice("4-Way is off limits in coopertition mode. Switch modes from buzzer mode with coop off.");
      render();
      return;
    }
  }
  if (key === "optionCount") {
    let effectiveCount;
    if (isCoopMode(next) && Number(value) < 4) {
      next.optionCount = 4;
      next.disabledOptions = normalizeDisabledOptions(settings.disabledOptions, 4);
      effectiveCount = 4;
    } else {
      next.optionCount = Number(value) || settings.optionCount || 4;
      next.disabledOptions = normalizeDisabledOptions(settings.disabledOptions, next.optionCount);
      effectiveCount = next.optionCount;
    }
    if (next.optionCount !== 4) {
      next.choiceLayout = "grid";
    }
    // Prune a multi-correct preset down to the new option range so hidden
    // options (e.g. 5/6 after a 6->4 shrink) can't linger as an unhittable preset.
    try {
      const curRound = getRound();
      if (Array.isArray(curRound.correctOptions) && curRound.correctOptions.length) {
        const pruned = curRound.correctOptions.map(Number).filter((v) => Number.isInteger(v) && v >= 1 && v <= effectiveCount);
        const curSig = JSON.stringify([...curRound.correctOptions].map(Number).sort((a, b) => a - b));
        const nextSig = JSON.stringify([...pruned].sort((a, b) => a - b));
        if (curSig !== nextSig) {
          setState("round", { ...curRound, correctOptions: pruned.length ? pruned : null }, true);
        }
      }
    } catch {}
  }
  if (key === "coopertitionEnabled") {
    // Roadkill setup can wait with coop on; a live Roadkill cannot be flipped
    // (score keys/roster are already in flight).
    const roadkillSetupOnly = settings.inputMode === "roadkill" && !getRoadkill()?.active;
    if (value === true && settings.inputMode !== "buttons" && settings.inputMode !== "text" && !roadkillSetupOnly) {
      setBuzzNotice("Switch modes from buzzer mode: return to buttons/text before enabling coopertition.");
      render();
      return;
    }
    if (value === true && getFibbage()?.active) {
      setBuzzNotice("Finish or exit the Fibbage round before enabling coopertition.");
      render();
      return;
    }
    if (value === true && getDisOrDat()?.active) {
      setBuzzNotice("Finish or exit the Dis or Dat round before enabling coopertition.");
      render();
      return;
    }
    if (value === true && getQuixort()?.active) {
      setBuzzNotice("Finish or exit the Quixort round before enabling coopertition.");
      render();
      return;
    }
    next.coopertitionEnabled = Boolean(value);
    if (next.coopertitionEnabled) {
      // Coop locks: screws off, one response per player, uniform-style scoring, alliances only.
      next.allowScrewing = false;
      next.screwMode = "individual";
      next.rebuzzAllowed = false;
      next.maxBuzzesPerOption = 1;
      if (next.scoringMode === "jack") {
        next.scoringMode = "uniform";
        next.valueSelectionMethod = "standard";
      }
      if (next.teamScoringMode === "shared") next.teamScoringMode = "alliance";
      if (Number(next.optionCount) < 4) {
        next.optionCount = 4;
        next.disabledOptions = normalizeDisabledOptions(next.disabledOptions, 4);
      }
      // Forcing 4+ options can orphan a preset (e.g. option 1-2 only game):
      // prune it to the enforced range like the optionCount path does.
      try {
        const curRound = getRound();
        if (Array.isArray(curRound.correctOptions) && curRound.correctOptions.length) {
          const pruned = curRound.correctOptions.map(Number).filter((v) => Number.isInteger(v) && v >= 1 && v <= 4);
          const curSig = JSON.stringify([...curRound.correctOptions].map(Number).sort((a, b) => a - b));
          const nextSig = JSON.stringify([...pruned].sort((a, b) => a - b));
          if (curSig !== nextSig) setState("round", { ...curRound, correctOptions: pruned.length ? pruned : null }, true);
        }
      } catch {}
      // A screw active at toggle time would freeze slot-identity buzzing —
      // clear it outright.
      try {
        const curRound = getRound();
        if (curRound.screw?.active) {
          setState("round", {
            ...curRound,
            screw: makeIdleScrew(),
            screwsUsedBy: [],
          }, true);
        }
      } catch {}
      migrateScoresForCoopToggle(true);
    } else {
      migrateScoresForCoopToggle(false);
    }
  }
  if (key === "inputMode") {
    deactivateSpecialStates(value);
    if (value === "text") {
      next.optionCount = settings.optionCount || 4;
      next.disabledOptions = normalizeDisabledOptions([], settings.optionCount || 4);
    }
    if (value === "buttons" || value === "text") {
      // Stay on the current buzzer round: preserve both presets (the harness
      // and existing UX rely on correctOptions surviving a text detour and
      // vice versa — judging only reads the preset matching inputMode).
      // Just repair the null-invariant so undefined keys become null.
      try {
        const cur = getRound();
        const patch = { ...cur };
        if (patch.winnerCoopKey === undefined) patch.winnerCoopKey = null;
        if (patch.correctOptions === undefined) patch.correctOptions = null;
        if (patch.correctAnswer === undefined) patch.correctAnswer = null;
        if (patch.screwsUsedBy === undefined) patch.screwsUsedBy = [];
        if (!patch.screw || typeof patch.screw !== "object") {
          patch.screw = makeIdleScrew();
        } else {
          if (patch.screw.frozenCs === undefined) patch.screw.frozenCs = null;
          if (patch.screw.frozenPoints === undefined) patch.screw.frozenPoints = null;
          if (patch.screw.activatedAt === undefined) patch.screw.activatedAt = null;
          if (patch.screw.screwTimerMs === undefined) patch.screw.screwTimerMs = null;
          if (patch.screw.screwTimerEndsAt === undefined) patch.screw.screwTimerEndsAt = null;
          if (patch.screw.kind === undefined) patch.screw.kind = null;
          if (patch.screw.grantedPlayerIds === undefined) patch.screw.grantedPlayerIds = [];
          if (patch.screw.screweeName === undefined) patch.screw.screweeName = patch.screw.screeeName ?? null;
          if ("screeeName" in patch.screw) delete patch.screw.screeeName;
        }
        const changed = patch.winnerCoopKey !== cur.winnerCoopKey || patch.correctAnswer !== cur.correctAnswer || patch.correctOptions !== cur.correctOptions || patch.screwsUsedBy !== cur.screwsUsedBy || patch.screw !== cur.screw;
        if (changed) setState("round", patch, true);
      } catch {}
    }
    if (value === "bingo" || value === "wendithapn") {
      setState("round", freshIdleBuzzerRound(settings), true);
      setState("pendingLogId", null, true);
    }
    if (value === "disordat") {
      setState("round", freshIdleBuzzerRound(settings), true);
      setState("pendingLogId", null, true);
      setState("disordat", {
        ...getDisOrDat(),
        active: false,
        phase: "playing",
        mode: null,
        activePlayerId: null,
        activeCoopKey: null,
        pendingPick: false,
        timeEndsAt: null,
        currentQuestion: 0,
        responses: {},
        pointsEarned: {},
        jackBonus: {},
        finishedPlayerIds: [],
        claims: {},
      }, true);
    }
    if (value === "fibbage") {
      setState("round", freshIdleBuzzerRound(settings), true);
      setState("pendingLogId", null, true);
      const fb = getFibbage();
      setState("fibbage", { ...freshFibbageState(), lieTimeSec: normalizeFibbageLieTime(fb.lieTimeSec ?? 30), voteTimeSec: normalizeFibbageTime(fb.voteTimeSec ?? 30), multiplier: fb.multiplier || 1 }, true);
    }
    if (value === "quixort") {
      setState("round", freshIdleBuzzerRound(settings), true);
      setState("pendingLogId", null, true);
      const qx = getQuixort();
      setState("quixort", { ...freshQuixortState(), items: qx.items || [], trash: qx.trash || [], multiplier: qx.multiplier || 1, blockSec: normalizeQuixortBlockSec(qx.blockSec ?? 30) }, true);
    }
    if (value === "roadkill") {
      setState("round", freshIdleBuzzerRound(settings), true);
      setState("pendingLogId", null, true);
      // Preserve the seeded pairs (the episode runner writes them right after
      // this call) but drop any live stream from the previous question.
      const rk = getRoadkill();
      setState("roadkill", {
        ...rk,
        active: false,
        phase: "setup",
        pairIndex: 0,
        words: [],
        wordIndex: 0,
        wordSeq: 0,
        prevWord: null,
        prevSeq: 0,
        lastWordAt: null,
        paused: true,
        nextWordAt: null,
        advanceAt: null,
        guessed: {},
        outcome: null,
        revealAnswer: null,
        correctKey: null,
        correctName: null,
        correctSlot: null,
        finishedAt: null,
      }, true);
    }
  }
  if (key === "rouletteTopAmount") {
    next.rouletteTopAmount = normalizeRouletteTopAmount(value);
  }
  if (key === "screwTimerSec") {
    next.screwTimerSec = normalizeScrewTimerSec(value);
  }
  if (key === "screwBonus") {
    next.screwBonus = normalizeScrewBonus(value);
  }
  if (key === "screwAutoStart") {
    next.screwAutoStart = value !== false && value !== "false" && value !== 0 && value !== "0";
  }
  if (key === "screwMode") {
    next.screwMode = value === "all" ? "all" : "individual";
  }
  if (key === "teamModeEnabled" && !value) {
    next.teamScoringMode = "alliance";
    if (getTeamSelect()?.active) {
      setState("teamSelect", { ...getTeamSelect(), active: false, locked: false }, true);
    }
  }
  if (key === "teamScoringMode") {
    next.teamScoringMode = value === "shared" ? "shared" : "alliance";
  }
  setState("settings", next, true);
  render();
}

// =============================================================================
// Host toggles individual answer options on/off, ensures at least one stays on
// =============================================================================
function toggleBuzzerOption(option) {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "toggleBuzzerOption", args: [option] }, RPC.Mode.HOST);
    return;
  }
  const settings = getSettings();
  const opt = Number(option);
  if (!Number.isInteger(opt) || opt < 1 || opt > settings.optionCount) {
    return;
  }

  const disabledOptions = normalizeDisabledOptions(settings.disabledOptions, settings.optionCount);
  const currentlyDisabled = disabledOptions.includes(opt);
  const enabledCount = settings.optionCount - disabledOptions.length;

  if (!currentlyDisabled && enabledCount <= 1) {
    return;
  }

  const nextDisabled = currentlyDisabled
    ? disabledOptions.filter((value) => value !== opt)
    : [...disabledOptions, opt].sort((a, b) => a - b);

  setState(
    "settings",
    {
      ...settings,
      disabledOptions: nextDisabled,
    },
    true,
  );
  render();
}

// Host sets the correct text answer
function setCorrectAnswerValue(val) {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "setCorrectAnswerValue", args: [val] }, RPC.Mode.HOST);
    return;
  }
  const round = getRound();
  if (isTerminallyClosedRound(round) && !getSettings().rebuzzAllowed) {
    setBuzzNotice(getSnark("shared.round.terminalClosed", "Round is closed — reset the round or enable re-buzz to play again."));
    render();
    return;
  }
  const clean = typeof val === "string" ? val.trim().slice(0, 120) : "";
  setState("round", { ...round, correctAnswer: clean || null, correctOptions: null }, true);
  render();
}

function clearCorrectAnswerValue() {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "clearCorrectAnswerValue", args: [] }, RPC.Mode.HOST);
    return;
  }
  const round = getRound();
  if (isTerminallyClosedRound(round) && !getSettings().rebuzzAllowed) {
    setBuzzNotice(getSnark("shared.round.terminalClosed", "Round is closed — reset the round or enable re-buzz to play again."));
    render();
    return;
  }
  setState("round", { ...round, correctAnswer: null, correctOptions: null }, true);
  render();
}

function toggleCorrectOption(opt) {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "toggleCorrectOption", args: [opt] }, RPC.Mode.HOST);
    return;
  }
  const round = getRound();
  const settings = getSettings();
  if (isTerminallyClosedRound(round) && !settings.rebuzzAllowed) {
    setBuzzNotice(getSnark("shared.round.terminalClosed", "Round is closed — reset the round or enable re-buzz to play again."));
    render();
    return;
  }
  const maxOption = Number(settings.optionCount) || 6;
  const num = Number(opt);
  if (!Number.isInteger(num) || num < 1 || num > maxOption) return;
  const current = Array.isArray(round.correctOptions) ? round.correctOptions.map(Number).filter((v) => Number.isInteger(v) && v >= 1 && v <= maxOption) : [];
  const included = current.includes(num);
  const next = included ? current.filter((v) => v !== num) : [...current, num].sort((a,b)=>a-b);
  setState("round", { ...round, correctOptions: next.length ? next : null, correctAnswer: null }, true);
  render();
}

// Host enables/disables a specific player's ability to buzz
function togglePlayerBuzzer(playerId) {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "togglePlayerBuzzer", args: [playerId] }, RPC.Mode.HOST);
    return;
  }

  const settings = getSettings();
  const players = currentParticipants();
  const controllerId = getControllerId();
  if (!players.some((player) => player.id === playerId) || playerId === controllerId) {
    return;
  }

  const disabledPlayerIds = normalizeDisabledPlayerIds(settings.disabledPlayerIds, players, controllerId);
  const currentlyDisabled = disabledPlayerIds.includes(playerId);
  const nextDisabled = currentlyDisabled
    ? disabledPlayerIds.filter((id) => id !== playerId)
    : [...disabledPlayerIds, playerId];

  setState(
    "settings",
    {
      ...settings,
      disabledPlayerIds: nextDisabled,
    },
    true,
  );
  render();
}

// Host mutes/unmutes a single coop slot (whole devices mute via togglePlayerBuzzer).
function toggleCoopSlot(coopKey) {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "toggleCoopSlot", args: [coopKey] }, RPC.Mode.HOST);
    return;
  }
  const parsed = parseCoopScoreKey(coopKey);
  if (!parsed) return;
  // Ignore mutes for devices that already left the room.
  if (!currentParticipants().some((p) => p.id === parsed.deviceId)) return;
  const settings = getSettings();
  const current = normalizeDisabledCoopSlots(settings.disabledCoopSlots, currentParticipants());
  const next = current.includes(coopKey) ? current.filter((k) => k !== coopKey) : [...current, coopKey];
  setState(
    "settings",
    {
      ...settings,
      disabledCoopSlots: next,
    },
    true,
  );
  render();
}

// =============================================================================
// Per-player host powers — manual score adjust, reset, rename, kick, screws.
// All writes go through a gameLog entry (manual-*) so the signature digest
// flips and re-ruling stays consistent. Never write non-finite deltas.
// =============================================================================
function pushManualLogEntry(playerId, scoreKey, delta, kind) {
  const player = currentParticipants().find((p) => p.id === playerId);
  const displayName = player ? getPlayerName(player) : playerId;
  const settings = getSettings();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
  const entry = {
    id: `${now()}-${Math.random().toString(36).slice(2, 8)}`,
    type: kind === "reset" ? "manual-reset" : "manual-adjust",
    ts: now(),
    roundId: currentRoundId(),
    playerId,
    playerName: displayName,
    teamColor: getPlayerTeamColor(playerId, assignments),
    scoreKey,
    coopSlot: null,
    coopKey: null,
    scoreTarget: String(scoreKey || "").startsWith("team:") ? scoreKey : displayName,
    option: null,
    answerText: null,
    timeLeftCs: 0,
    scoringMode: settings.scoringMode,
    jackMultiplier: settings.jackMultiplier,
    uniformPoints: settings.uniformPoints,
    basePoints: Math.abs(delta),
    awardedDelta: delta,
    resolved: true,
  };
  const log = getLog();
  setState("gameLog", [...log, entry], true);
  return entry;
}

function adjustPlayerScore(playerId, delta) {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "adjustPlayerScore", args: [playerId, delta] }, RPC.Mode.HOST);
    return;
  }
  const players = currentParticipants();
  const controllerId = getControllerId();
  if (!players.some((p) => p.id === playerId) || playerId === controllerId) return;
  const amount = Number(delta);
  if (!Number.isFinite(amount) || amount === 0) return;
  const clamped = clamp(Math.trunc(amount), -9999, 9999);
  if (!clamped) return;
  const settings = getSettings();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, controllerId);
  const scoreKey = getPrimaryScoreKeyForDevice(playerId, settings, assignments);
  const scores = { ...getScores() };
  scores[scoreKey] = Number(scores[scoreKey] || 0) + clamped;
  if (!Number.isFinite(Number(scores[scoreKey]))) return;
  setState("scores", scores, true);
  pushManualLogEntry(playerId, scoreKey, clamped, "adjust");
  setBuzzNotice(`${getPlayerName(players.find((p) => p.id === playerId))} ${clamped > 0 ? "+" : ""}${clamped} points.`);
  render();
}

function resetPlayerScore(playerId) {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "resetPlayerScore", args: [playerId] }, RPC.Mode.HOST);
    return;
  }
  const players = currentParticipants();
  const controllerId = getControllerId();
  if (!players.some((p) => p.id === playerId) || playerId === controllerId) return;
  const settings = getSettings();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, controllerId);
  const keys = getScoreKeysForDevice(playerId, settings, assignments);
  if (!keys.length) return;
  const scores = { ...getScores() };
  let totalRemoved = 0;
  keys.forEach((key) => {
    totalRemoved += Number(scores[key] || 0);
    scores[key] = 0;
  });
  setState("scores", scores, true);
  pushManualLogEntry(playerId, keys[0], -totalRemoved, "reset");
  setBuzzNotice(`Score reset for ${getPlayerName(players.find((p) => p.id === playerId))}.`);
  render();
}

// Reset every score to 0 — all player/coop keys plus every team total.
// Writes zeros (never deletes keys) so the shape stays stable, logs one
// manual-reset entry so the audience display updates via the signature.
function resetAllScores() {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "resetAllScores", args: [] }, RPC.Mode.HOST);
    return;
  }
  const players = currentParticipants();
  const controllerId = getControllerId();
  const settings = getSettings();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, controllerId);
  const keys = new Set(Object.keys(getScores()));
  TEAM_COLORS.forEach((teamColor) => keys.add(getTeamScoreKey(teamColor)));
  players.forEach((player) => {
    if (player.id === controllerId) return;
    getScoreKeysForDevice(player.id, settings, assignments).forEach((key) => keys.add(key));
  });
  if (keys.size === 0) return;
  const scores = { ...getScores() };
  let totalRemoved = 0;
  keys.forEach((key) => {
    const value = Number(scores[key] || 0);
    if (Number.isFinite(value)) totalRemoved += value;
    scores[key] = 0;
  });
  setState("scores", scores, true);
  pushManualLogEntry(controllerId, "all", -totalRemoved, "reset");
  setBuzzNotice("All scores reset to 0.");
  render();
}

function setCustomPlayerName(playerId, name) {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "setCustomPlayerName", args: [playerId, name] }, RPC.Mode.HOST);
    return;
  }
  const players = currentParticipants();
  const controllerId = getControllerId();
  if (!players.some((p) => p.id === playerId) || playerId === controllerId) return;
  const trimmed = String(name || "").trim().slice(0, 32);
  const next = { ...getCustomNames() };
  if (!trimmed) delete next[playerId];
  else next[playerId] = trimmed;
  setState("customNames", next, true);
  render();
}

function kickPlayer(playerId) {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "kickPlayer", args: [playerId] }, RPC.Mode.HOST);
    return;
  }
  const players = currentParticipants();
  const controllerId = getControllerId();
  if (!players.some((p) => p.id === playerId) || playerId === controllerId) return;
  const producerIds = getSafeState("producerIds", []);
  if (Array.isArray(producerIds) && producerIds.includes(playerId)) return;
  const settings = getSettings();
  const next = [...new Set([...(settings.kickedPlayerIds || []), playerId])];
  setState("settings", { ...settings, kickedPlayerIds: normalizeKickedPlayerIds(next, players, controllerId) }, true);
  // Release Jeopardy control / roulette holds owned by the kicked device.
  try {
    const round = getRound();
    let nextRound = null;
    if (round.coopControl) {
      const parsed = parseCoopScoreKey(round.coopControl);
      const holder = parsed ? parsed.deviceId : round.coopControl;
      if (holder === playerId) nextRound = { ...(nextRound || round), coopControl: null };
    }
    if (Array.isArray(round.buzzedPlayerIds) && round.buzzedPlayerIds.some((id) => {
      const parsed = parseCoopScoreKey(id);
      return (parsed ? parsed.deviceId : id) === playerId;
    })) {
      nextRound = { ...(nextRound || round) };
      nextRound.buzzedPlayerIds = (nextRound.buzzedPlayerIds || []).filter((id) => {
        const parsed = parseCoopScoreKey(id);
        return (parsed ? parsed.deviceId : id) !== playerId;
      });
    }
    if (nextRound) setState("round", nextRound, true);
  } catch {}
  render();
}

function unkickPlayer(playerId) {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "unkickPlayer", args: [playerId] }, RPC.Mode.HOST);
    return;
  }
  const settings = getSettings();
  const next = (settings.kickedPlayerIds || []).filter((id) => id !== playerId);
  setState("settings", { ...settings, kickedPlayerIds: next }, true);
  render();
}

function setPlayerScrewBlocked(playerId, blocked) {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "setPlayerScrewBlocked", args: [playerId, blocked] }, RPC.Mode.HOST);
    return;
  }
  const players = currentParticipants();
  const controllerId = getControllerId();
  if (!players.some((p) => p.id === playerId) || playerId === controllerId) return;
  const settings = getSettings();
  const current = Array.isArray(settings.screwBlockedPlayerIds) ? settings.screwBlockedPlayerIds : [];
  const next = blocked ? [...new Set([...current, playerId])] : current.filter((id) => id !== playerId);
  setState("settings", { ...settings, screwBlockedPlayerIds: normalizeScrewBlockedIds(next, players, controllerId) }, true);
  render();
}

function refundPlayerScrew(playerId) {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "refundPlayerScrew", args: [playerId] }, RPC.Mode.HOST);
    return;
  }
  const round = getRound();
  const used = Array.isArray(round.screwsUsedBy) ? round.screwsUsedBy : [];
  if (!used.includes(playerId)) return;
  
  // In all-screw mode, refund also re-grants the screw token
  if (round.screw?.kind === "all" && round.screw?.screwerId === playerId) {
    // Cancel active all-screw and return token to granted
    const granted = round.screw?.grantedPlayerIds || [];
    setState("round", {
      ...round,
      screw: makeIdleScrew(),
      screwsUsedBy: used.filter((id) => id !== playerId),
    }, true);
  } else {
    setState("round", { ...round, screwsUsedBy: used.filter((id) => id !== playerId) }, true);
  }
  render();
}

// All-screw: host grants a screw token to a player
function grantPlayerScrew(playerId) {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "grantPlayerScrew", args: [playerId] }, RPC.Mode.HOST);
    return;
  }
  const settings = getSettings();
  const round = getRound();
  const players = currentParticipants();
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  
  if (!players.some((p) => p.id === playerId) || playerId === controllerId) return;
  if (Array.isArray(producerIds) && producerIds.includes(playerId)) return;
  if (isPlayerKicked(playerId, settings)) return;
  if (isScrewBlocked(playerId, settings)) return;
  if (settings.screwMode !== "all" || isCoopMode(settings) || settings.inputMode !== "buttons") return;
  if (round.status !== ROUND_STATUSES.OPEN) return;
  
  const granted = round.screw?.grantedPlayerIds || [];
  const used = round.screwsUsedBy || [];
  if (granted.includes(playerId) || used.includes(playerId)) return;
  
  setState("round", {
    ...round,
    screw: { ...round.screw, grantedPlayerIds: [...granted, playerId] },
  }, true);
  render();
}

// All-screw: host revokes a granted screw token
function revokePlayerScrew(playerId) {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "revokePlayerScrew", args: [playerId] }, RPC.Mode.HOST);
    return;
  }
  const round = getRound();
  const granted = round.screw?.grantedPlayerIds || [];
  if (!granted.includes(playerId)) return;
  
  setState("round", {
    ...round,
    screw: { ...round.screw, grantedPlayerIds: granted.filter((id) => id !== playerId) },
  }, true);
  render();
}

// All-screw: player uses their granted screw
function initiateAllScrew(screwerId) {
  if (!isHost()) {
    if (isProducer()) { RPC.call("producer-action", { fn: "initiateAllScrew", args: [screwerId] }, RPC.Mode.HOST); return { ok: true }; }
    return { ok: false, reason: "Only host can initiate all-screw." };
  }
  const settings = getSettings();
  const round = getRound();
  const players = currentParticipants();
  const producerIds = getSafeState("producerIds", []);
  
  if (isCoopMode(settings)) {
    return { ok: false, reason: "Screws are disabled in coopertition mode." };
  }
  if (!settings.allowScrewing || settings.screwMode !== "all") {
    return { ok: false, reason: "All screw mode is not enabled." };
  }
  if (settings.inputMode !== "buttons") {
    return { ok: false, reason: "All screw is only available in button mode." };
  }
  if (round.status !== ROUND_STATUSES.OPEN) {
    return { ok: false, reason: "Buzzers are not open." };
  }
  if (round.screw?.active) {
    return { ok: false, reason: "A screw is already in progress." };
  }
  
  const screwer = players.find((p) => p.id === screwerId);
  if (!screwer) {
    return { ok: false, reason: "Invalid screwer." };
  }
  if (isScrewBlocked(screwerId, settings)) {
    return { ok: false, reason: "Your screw is blocked by the host." };
  }
  if (isPlayerKicked(screwerId, settings)) {
    return { ok: false, reason: "You were removed by the host." };
  }
  
  const granted = round.screw?.grantedPlayerIds || [];
  const used = round.screwsUsedBy || [];
  if (!granted.includes(screwerId) || used.includes(screwerId)) {
    return { ok: false, reason: "You don't have an all-screw to use." };
  }
  
  // Consume the grant, mark as used, activate all-screw
  const nextGranted = granted.filter((id) => id !== screwerId);
  const nextUsed = [...used, screwerId];
  
  const frozenCs = getTimeLeftCs(round, settings);
  const frozenPoints = computeBasePoints(settings, frozenCs, round);
  
  setState("round", {
    ...round,
    screw: {
      ...makeIdleScrew(),
      active: true,
      kind: "all",
      screwerId,
      screwerName: getPlayerName(screwer),
      activatedAt: now(),
      frozenCs,
      frozenPoints,
      grantedPlayerIds: nextGranted,
    },
    screwsUsedBy: nextUsed,
  }, true);
  
  setBuzzNotice(`${getPlayerName(screwer)} used an All Screw!`);
  render();
  return { ok: true, message: `${getPlayerName(screwer)} used an All Screw!` };
}

// =============================================================================
// Team management — assign a player to a color team
// =============================================================================
// Host-side write: validates the player, prunes stale assignments, applies the change.
function applyTeamAssignment(playerId, teamColor) {
  const players = currentParticipants();
  const controllerId = getControllerId();
  if (!players.some((player) => player.id === playerId) || playerId === controllerId) {
    return;
  }

  const nextAssignments = {
    ...normalizeTeamAssignments(getTeamAssignments(), players, controllerId),
  };

  if (!teamColor || !TEAM_COLORS.includes(teamColor)) {
    delete nextAssignments[playerId];
  } else {
    nextAssignments[playerId] = teamColor;
  }

  setState("teamAssignments", nextAssignments, true);
}

function setPlayerTeam(playerId, teamColor) {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "setPlayerTeam", args: [playerId, teamColor] }, RPC.Mode.HOST);
    return;
  }

  applyTeamAssignment(playerId, teamColor);
  if (teamColor) {
    setState("coopInAnimationSuffix", "-in", true);
    // Set mood to buzz so animation plays fresh on join
    // Use scoreKey format coop:playerId:slot (slot defaults to 0 for single player)
    const scoreKey = `coop:${playerId}:0`;
    const curMoods = getCoopMoods();
    if (!curMoods[scoreKey]) {
      setState("coopMoods", { ...curMoods, [scoreKey]: "buzz" }, true);
    }
  } else {
    setState("coopInAnimationSuffix", "", true);
    // Reset mood to idle when player leaves
    const scoreKey = `coop:${playerId}:0`;
    setState("coopMoods", { [scoreKey]: "idle" }, true);
  }
  render();
}

function randomizeTeams() {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "randomizeTeams", args: [] }, RPC.Mode.HOST);
    return;
  }

  const players = currentParticipants();
  const controllerId = getControllerId();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, controllerId);
  const producerIds = getSafeState("producerIds", []);
  const nonControllerPlayers = players.filter((player) => player.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(player.id)));

  if (nonControllerPlayers.length === 0) {
    return;
  }

  const usedColors = [...new Set(Object.values(assignments))].filter((c) => TEAM_COLORS.includes(c));
  const teamColors = usedColors.length >= 2 ? usedColors : TEAM_COLORS.slice(0, Math.min(2, TEAM_COLORS.length));

  const shuffled = [...nonControllerPlayers];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  const nextAssignments = {};
  shuffled.forEach((player, index) => {
    nextAssignments[player.id] = teamColors[index % teamColors.length];
  });

  setState("teamAssignments", nextAssignments, true);
  render();
}

// =============================================================================
// Player-led team selection — host controls the phase; players pick via RPC.
// =============================================================================
function openTeamSelect() {
  if (!hasHostPrivileges()) {
    return;
  }
  if (!isHost()) {
    producerDispatch("openTeamSelect");
    return;
  }
  if (getRound().status !== ROUND_STATUSES.IDLE) {
    setBuzzNotice("Reset the round before opening team selection.");
    render();
    return;
  }
  const current = getTeamSelect();
  setState("teamSelect", { active: true, enabledTeams: [...TEAM_COLORS], locked: true, maxPerTeam: current.maxPerTeam || 0 }, true);
  render();
}

function closeTeamSelect() {
  if (!hasHostPrivileges()) {
    return;
  }
  if (!isHost()) {
    producerDispatch("closeTeamSelect");
    return;
  }
  setState("teamSelect", { ...getTeamSelect(), active: false, locked: false }, true);
  render();
}

function setTeamSelectLocked(locked) {
  if (!hasHostPrivileges()) {
    return;
  }
  if (!isHost()) {
    producerDispatch("setTeamSelectLocked", locked);
    return;
  }
  setState("teamSelect", { ...getTeamSelect(), locked: Boolean(locked) }, true);
  render();
}

function setTeamSelectTeams(teamColors) {
  if (!hasHostPrivileges()) {
    return;
  }
  if (!isHost()) {
    producerDispatch("setTeamSelectTeams", teamColors);
    return;
  }
  const enabledTeams = (Array.isArray(teamColors) ? teamColors : []).filter((c) => TEAM_COLORS.includes(String(c)));
  const disabledTeams = TEAM_COLORS.filter((c) => !enabledTeams.includes(c));
  setState("teamSelect", { ...getTeamSelect(), enabledTeams }, true);
  if (disabledTeams.length > 0) {
    const players = currentParticipants();
    const controllerId = getControllerId();
    const nextAssignments = normalizeTeamAssignments(getTeamAssignments(), players, controllerId);
    players
      .filter((player) => player.id !== controllerId && disabledTeams.includes(nextAssignments[player.id]))
      .forEach((player) => delete nextAssignments[player.id]);
    setState("teamAssignments", nextAssignments, true);
  }
  render();
}

function setTeamSelectLimit(value) {
  if (!hasHostPrivileges()) {
    return;
  }
  if (!isHost()) {
    producerDispatch("setTeamSelectLimit", value);
    return;
  }
  const maxPerTeam = Math.max(0, Math.min(42, parseInt(value, 10) || 0));
  setState("teamSelect", { ...getTeamSelect(), maxPerTeam }, true);
  render();
}

// Player-facing: select/change/leave a team while selection is open.
function handleSelectTeam(senderPlayer, teamColor) {
  const settings = getSettings();
  const teamSelect = getTeamSelect();
  const producerIds = getSafeState("producerIds", []);
  if (senderPlayer.id === getControllerId() || (Array.isArray(producerIds) && producerIds.includes(senderPlayer.id))) {
    return { ok: false, reason: getSnark("player.teamSelect.notOpen", "Team selection is not open.") };
  }
  if (!settings.teamModeEnabled || !teamSelect.active) {
    return { ok: false, reason: getSnark("player.teamSelect.notOpen", "Team selection is not open.") };
  }
  if (teamSelect.locked) {
    return { ok: false, reason: getSnark("player.teamSelect.locked", "Teams are locked. Ask the Host to unlock them.") };
  }
  if (teamColor && !TEAM_COLORS.includes(teamColor)) {
    return { ok: false, reason: getSnark("player.teamSelect.invalidTeam", "That team does not exist.") };
  }
  if (teamColor && !teamSelect.enabledTeams.includes(teamColor)) {
    return { ok: false, reason: getSnark("player.teamSelect.teamDisabled", "That team is not available to join.") };
  }
  if (teamColor && teamSelect.maxPerTeam > 0) {
    const alreadyOnTarget = getPlayerTeamColor(senderPlayer.id) === teamColor;
    if (!alreadyOnTarget && getTeamMembers(teamColor).length >= teamSelect.maxPerTeam) {
      return { ok: false, reason: getSnark("player.teamSelect.teamFull", "That team is full.") };
    }
  }
  applyTeamAssignment(senderPlayer.id, teamColor || null);
  if (teamColor) {
    setState("coopInAnimationSuffix", "-in", true);
    // Set mood to buzz so animation plays fresh on join
    // Use scoreKey format coop:playerId:slot (slot defaults to 0 for single player)
    const scoreKey = `coop:${senderPlayer.id}:0`;
    const curMoods = getCoopMoods();
    if (!curMoods[scoreKey]) {
      setState("coopMoods", { ...curMoods, [scoreKey]: "buzz" }, true);
    }
  } else {
    setState("coopInAnimationSuffix", "", true);
    // Reset mood to idle when player leaves
    const scoreKey = `coop:${senderPlayer.id}:0`;
    setState("coopMoods", { [scoreKey]: "idle" }, true);
  }
  render();
  if (teamColor) {
    return { ok: true, message: getSnark("player.teamSelect.joined", `Joined Team ${teamColor}.`, { team: teamColor }) };
  }
  return { ok: true, message: getSnark("player.teamSelect.left", "Left your team.") };
}

// =============================================================================
// Initialisation helpers — run on host only to set up initial state
// =============================================================================
function assignControllerIfNeeded() {
  if (!isHost()) {
    return;
  }
  const current = getControllerId();
  if (current) {
    return;
  }
  const self = me();
  if (!self?.id) return;
  setState("controllerId", self.id, true);
}

// Every per-device id currently referenced by shared state (score owners,
// rosters, names, producer/power lists, team + round bookkeeping). team:*
// keys are balances, not devices, and are never candidates.
function collectPruneCandidateIds() {
  const ids = new Set();
  try {
    for (const id of Object.keys(getCoopRosters() || {})) ids.add(id);
    for (const key of Object.keys(getScores() || {})) {
      if (String(key).startsWith("team:")) continue;
      const parsed = parseCoopScoreKey(key);
      ids.add(parsed ? parsed.deviceId : key);
    }
    for (const id of Object.keys(getCustomNames() || {})) ids.add(id);
    for (const id of getSafeState("producerIds", []) || []) {
      if (typeof id === "string") ids.add(id);
    }
    const s = getSettings();
    for (const id of [...(s.kickedPlayerIds || []), ...(s.screwBlockedPlayerIds || [])]) {
      if (typeof id === "string") ids.add(id);
    }
    for (const id of Object.keys(getTeamAssignments() || {})) ids.add(id);
    const round = getRound();
    for (const id of round.buzzedPlayerIds || []) {
      const parsed = parseCoopScoreKey(id);
      ids.add(parsed ? parsed.deviceId : id);
    }
    if (round.coopControl) {
      const parsed = parseCoopScoreKey(round.coopControl);
      ids.add(parsed ? parsed.deviceId : round.coopControl);
    }
    for (const key of Object.keys(getCoopMoods() || {})) {
      const parsed = parseCoopScoreKey(key);
      if (parsed) ids.add(parsed.deviceId);
    }
    for (const id of Object.keys(getCoopLastCorrect() || {})) ids.add(id);
  } catch {}
  return ids;
}

// Advance the absence counters for one stable tick and return the ids that
// have now been absent long enough to prune. Present ids reset to zero.
function advancePresenceAndGetPrunable(activeIds, candidateIds) {
  const prunable = new Set();
  for (const id of activeIds) departedPresenceCounts.delete(id);
  for (const id of candidateIds) {
    if (activeIds.has(id)) {
      departedPresenceCounts.delete(id);
      continue;
    }
    const n = (departedPresenceCounts.get(id) || 0) + 1;
    departedPresenceCounts.set(id, n);
    if (n >= HOST_PRUNE_GRACE_TICKS) prunable.add(id);
  }
  // Bound the map: drop entries for ids nobody references anymore.
  for (const id of [...departedPresenceCounts.keys()]) {
    if (activeIds.has(id) || !candidateIds.has(id)) departedPresenceCounts.delete(id);
  }
  return prunable;
}

// True when the snapshot can't be trusted for destructive writes: empty, or
// the roster halved in a single tick (partial getParticipants() list).
function isRosterSnapshotUnstable(activeIds) {
  if (activeIds.size === 0) return true;
  if (lastPruneRosterSize != null && lastPruneRosterSize >= 2 && activeIds.size * 2 <= lastPruneRosterSize) return true;
  return false;
}

// Ids absent past the slow-rejoin retention window. Scores, names, rosters
// and link entries survive the fast flow prune this long so a rebooting
// device still migrates home; only then are they treated as truly gone.
function getExpiredIds() {
  const expired = new Set();
  for (const [id, n] of departedPresenceCounts) {
    if (n >= HOST_RETAIN_TICKS) expired.add(id);
  }
  return expired;
}

// =============================================================================
// Stable device identity — survives PlayroomKit pid rotation on rejoin.
// A device keeps a random key in localStorage and sends the RAW key only to
// the host (link-device RPC, sender-authenticated). Shared state holds just
// a hash (cyrb53 of 128-bit entropy: unclonable from the broadcast), plus a
// broadcast hash per player so an old tab that wakes without re-linking is
// still attributable (two live tabs sharing a hash = conflict, freeze).
// =============================================================================
function getOrCreateDeviceKey() {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (typeof existing === "string" && /^[0-9a-f]{32}$/.test(existing)) return existing;
  } catch {}
  let hex = "";
  try {
    if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
      const buf = new Uint8Array(16);
      crypto.getRandomValues(buf);
      hex = [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
    }
  } catch {}
  if (!/^[0-9a-f]{32}$/.test(hex)) {
    hex = "";
    for (let i = 0; i < 32; i++) hex += Math.floor(Math.random() * 16).toString(16);
  }
  try { localStorage.setItem(DEVICE_ID_KEY, hex); } catch {}
  return hex;
}

// Non-secret device fingerprint safe to broadcast (preimage needs the raw
// 128-bit key, which never enters readable state).
function hashDeviceKey(key) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  const s = String(key || "");
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}

function getDeviceLinks() {
  const links = getSafeState("deviceLinks", {});
  return links && typeof links === "object" ? links : {};
}

// Remap one pid-keyed track/score key to a new owner. team:* balances are
// not device keys and pass through untouched.
function remapTrackKey(key, fromPid, toPid) {
  if (key === fromPid) return toPid;
  if (typeof key === "string" && key.startsWith("coop:")) {
    const parsed = parseCoopScoreKey(key);
    if (parsed && parsed.deviceId === fromPid) return `coop:${toPid}:${parsed.slot}`;
  }
  return key;
}

function swapIdInList(list, fromPid, toPid) {
  if (!Array.isArray(list)) return list;
  const next = list.map((id) => (id === fromPid ? toPid : id));
  return [...new Set(next)];
}

// Move every scrap of per-device state from a departed pid to its live
// successor. Scores SUM on collision (never overwrite earned points); names,
// rosters and assignments keep the live pid's own values when present.
function migrateDeviceState(fromPid, toPid) {
  if (!fromPid || !toPid || fromPid === toPid) return false;
  let changed = false;
  try {
    const scores = getScores();
    const nextScores = {};
    Object.entries(scores || {}).forEach(([key, value]) => {
      const nextKey = remapTrackKey(key, fromPid, toPid);
      if (nextKey !== key) {
        nextScores[nextKey] = (Number(nextScores[nextKey]) || 0) + (Number(value) || 0);
        changed = true;
      } else {
        nextScores[key] = (Number(nextScores[key]) || 0) + (Number(value) || 0);
      }
    });
    if (changed && JSON.stringify(nextScores) !== JSON.stringify(scores)) {
      setState("scores", nextScores, true);
    }
  } catch {}
  try {
    const names = getCustomNames();
    if (names[fromPid] !== undefined && names[toPid] === undefined) {
      const next = { ...(names || {}) };
      next[toPid] = next[fromPid];
      delete next[fromPid];
      setState("customNames", next, true);
      changed = true;
    } else if (names[fromPid] !== undefined) {
      const next = { ...(names || {}) };
      delete next[fromPid];
      setState("customNames", next, true);
      changed = true;
    }
  } catch {}
  try {
    const rosters = getCoopRosters();
    if (rosters[fromPid] !== undefined && rosters[toPid] === undefined) {
      const next = { ...(rosters || {}) };
      next[toPid] = next[fromPid];
      delete next[fromPid];
      setState("coopRosters", next, true);
      changed = true;
    } else if (rosters[fromPid] !== undefined) {
      const next = { ...(rosters || {}) };
      delete next[fromPid];
      setState("coopRosters", next, true);
      changed = true;
    }
  } catch {}
  try {
    const assignments = getTeamAssignments();
    if (assignments[fromPid] !== undefined && assignments[toPid] === undefined) {
      const next = { ...(assignments || {}) };
      next[toPid] = next[fromPid];
      delete next[fromPid];
      setState("teamAssignments", next, true);
      changed = true;
    } else if (assignments[fromPid] !== undefined) {
      const next = { ...(assignments || {}) };
      delete next[fromPid];
      setState("teamAssignments", next, true);
      changed = true;
    }
  } catch {}
  try {
    const s = getSettings();
    const next = { ...s };
    let touched = false;
    for (const field of ["kickedPlayerIds", "screwBlockedPlayerIds", "disabledPlayerIds"]) {
      if (Array.isArray(next[field]) && next[field].includes(fromPid)) {
        next[field] = swapIdInList(next[field], fromPid, toPid);
        touched = true;
      }
    }
    if (touched) {
      setState("settings", next, true);
      changed = true;
    }
  } catch {}
  // producerIds lives top-level (not inside settings).
  try {
    const pids = getSafeState("producerIds", []);
    if (Array.isArray(pids) && pids.includes(fromPid)) {
      setState("producerIds", swapIdInList(pids, fromPid, toPid), true);
      changed = true;
    }
  } catch {}
  try {
    if (getControllerId() === fromPid) {
      setState("controllerId", toPid, true);
      changed = true;
    }
  } catch {}
  try {
    const round = getRound();
    let next = null;
    if (Array.isArray(round.buzzedPlayerIds) && round.buzzedPlayerIds.some((id) => remapTrackKey(id, fromPid, toPid) !== id)) {
      next = { ...(next || round) };
      next.buzzedPlayerIds = round.buzzedPlayerIds.map((id) => remapTrackKey(id, fromPid, toPid));
    }
    if (round.coopControl && remapTrackKey(round.coopControl, fromPid, toPid) !== round.coopControl) {
      next = { ...(next || round) };
      next.coopControl = remapTrackKey(round.coopControl, fromPid, toPid);
    }
    if (round.winnerCoopKey && remapTrackKey(round.winnerCoopKey, fromPid, toPid) !== round.winnerCoopKey) {
      next = { ...(next || round) };
      next.winnerCoopKey = remapTrackKey(round.winnerCoopKey, fromPid, toPid);
    }
    if (round.screw && (round.screw.screwerId === fromPid || round.screw.screweeId === fromPid)) {
      next = { ...(next || round) };
      next.screw = { ...round.screw };
      if (next.screw.screwerId === fromPid) next.screw.screwerId = toPid;
      if (next.screw.screweeId === fromPid) next.screw.screweeId = toPid;
    }
    if (Array.isArray(round.screwsUsedBy) && round.screwsUsedBy.includes(fromPid)) {
      next = { ...(next || round) };
      next.screwsUsedBy = swapIdInList(round.screwsUsedBy, fromPid, toPid);
    }
    if (next) {
      setState("round", next, true);
      changed = true;
    }
  } catch {}
  try {
    const log = getSafeState("gameLog", []);
    if (Array.isArray(log)) {
      let touched = false;
      const next = log.map((e) => {
        if (!e || typeof e !== "object") return e;
        let out = e;
        if (e.playerId === fromPid) { out = { ...out, playerId: toPid }; touched = true; }
        for (const f of ["scoreKey", "coopKey", "screwerScoreKey"]) {
          if (typeof out[f] === "string" && remapTrackKey(out[f], fromPid, toPid) !== out[f]) {
            out = { ...out, [f]: remapTrackKey(out[f], fromPid, toPid) };
            touched = true;
          }
        }
        return out;
      });
      if (touched) {
        setState("gameLog", next, true);
        changed = true;
      }
    }
  } catch {}
  try {
    const moods = getCoopMoods();
    const next = {};
    let touched = false;
    Object.entries(moods || {}).forEach(([key, value]) => {
      const nk = remapTrackKey(key, fromPid, toPid);
      if (nk !== key) touched = true;
      next[nk] = value;
    });
    if (touched) {
      setState("coopMoods", next, true);
      changed = true;
    }
  } catch {}
  try {
    const lastCorrect = getCoopLastCorrect();
    if (lastCorrect[fromPid] !== undefined) {
      const next = { ...(lastCorrect || {}) };
      if (next[toPid] === undefined) next[toPid] = next[fromPid];
      delete next[fromPid];
      setState("coopLastCorrect", next, true);
      changed = true;
    }
  } catch {}
  // Minigame tracks (bingo / disordat / fibbage / quixort) are keyed by the
  // same track rule: coop slot-key, shared-team color, else pid.
  try {
    const bingo = getBingo();
    let next = null;
    const remapMap = (obj) => {
      const out = {};
      let t = false;
      Object.entries(obj || {}).forEach(([k, v]) => {
        const nk = remapTrackKey(k, fromPid, toPid);
        if (nk !== k) t = true;
        out[nk] = v;
      });
      return { out, t };
    };
    for (const f of ["playerItems", "collectedCounts"]) {
      const { out, t } = remapMap(bingo[f]);
      if (t) { next = { ...(next || bingo) }; next[f] = out; }
    }
    if (bingo.scoredTracks && typeof bingo.scoredTracks === "object") {
      const out = {};
      let t = false;
      Object.entries(bingo.scoredTracks).forEach(([k, v]) => {
        const nv = Array.isArray(v) ? v.map((id) => remapTrackKey(id, fromPid, toPid)) : v;
        if (JSON.stringify(nv) !== JSON.stringify(v)) t = true;
        out[k] = nv;
      });
      if (t) { next = { ...(next || bingo) }; next.scoredTracks = out; }
    }
    if (bingo.coopLockout && typeof bingo.coopLockout === "object") {
      const out = {};
      let t = false;
      Object.entries(bingo.coopLockout).forEach(([k, v]) => {
        const nk = remapTrackKey(k, fromPid, toPid);
        const nv = typeof v === "string" ? remapTrackKey(v, fromPid, toPid) : v;
        if (nk !== k || nv !== v) t = true;
        out[nk] = nv;
      });
      if (t) { next = { ...(next || bingo) }; next.coopLockout = out; }
    }
    if (typeof bingo.winner === "string" && remapTrackKey(bingo.winner, fromPid, toPid) !== bingo.winner) {
      next = { ...(next || bingo) };
      next.winner = remapTrackKey(bingo.winner, fromPid, toPid);
    }
    if (next) {
      setState("bingo", next, true);
      changed = true;
    }
  } catch {}
  try {
    const dd = getDisOrDat();
    let next = null;
    for (const f of ["responses", "pointsEarned", "jackBonus"]) {
      const out = {};
      let t = false;
      Object.entries(dd[f] || {}).forEach(([k, v]) => {
        const nk = remapTrackKey(k, fromPid, toPid);
        if (nk !== k) t = true;
        out[nk] = v;
      });
      if (t) { next = { ...(next || dd) }; next[f] = out; }
    }
    if (Array.isArray(dd.finishedPlayerIds) && dd.finishedPlayerIds.some((id) => remapTrackKey(id, fromPid, toPid) !== id)) {
      next = { ...(next || dd) };
      next.finishedPlayerIds = dd.finishedPlayerIds.map((id) => remapTrackKey(id, fromPid, toPid));
    }
    if (dd.claims && typeof dd.claims === "object") {
      const out = {};
      let t = false;
      Object.entries(dd.claims).forEach(([k, v]) => {
        const nv = typeof v === "string" ? remapTrackKey(v, fromPid, toPid) : v;
        if (nv !== v) t = true;
        out[k] = nv;
      });
      if (t) { next = { ...(next || dd) }; next.claims = out; }
    }
    if (dd.activePlayerId === fromPid) { next = { ...(next || dd) }; next.activePlayerId = toPid; }
    if (typeof dd.activeCoopKey === "string" && remapTrackKey(dd.activeCoopKey, fromPid, toPid) !== dd.activeCoopKey) {
      next = { ...(next || dd) };
      next.activeCoopKey = remapTrackKey(dd.activeCoopKey, fromPid, toPid);
    }
    if (next) {
      setState("disordat", next, true);
      changed = true;
    }
  } catch {}
  try {
    const fb = getFibbage();
    let next = null;
    for (const f of ["lies", "blocked", "lieErrors", "votes", "pointsEarned"]) {
      const out = {};
      let t = false;
      Object.entries(fb[f] || {}).forEach(([k, v]) => {
        const nk = remapTrackKey(k, fromPid, toPid);
        if (nk !== k) t = true;
        out[nk] = v;
      });
      if (t) { next = { ...(next || fb) }; next[f] = out; }
    }
    if (Array.isArray(fb.choices) && fb.choices.some((c) => c && c.authorKey === fromPid)) {
      next = { ...(next || fb) };
      next.choices = fb.choices.map((c) => (c && c.authorKey === fromPid ? { ...c, authorKey: toPid } : c));
    }
    if (next) {
      setState("fibbage", next, true);
      changed = true;
    }
  } catch {}
  try {
    const qx = getQuixort();
    let next = null;
    if (Array.isArray(qx.expectedTracks) && qx.expectedTracks.some((t) => remapTrackKey(t, fromPid, toPid) !== t)) {
      next = { ...(next || qx) };
      next.expectedTracks = qx.expectedTracks.map((t) => remapTrackKey(t, fromPid, toPid));
    }
    if (qx.runs && typeof qx.runs === "object") {
      const out = {};
      let t = false;
      Object.entries(qx.runs).forEach(([k, v]) => {
        const nk = remapTrackKey(k, fromPid, toPid);
        if (nk !== k) t = true;
        out[nk] = v;
      });
      if (t) { next = { ...(next || qx) }; next.runs = out; }
    }
    if (next) {
      setState("quixort", next, true);
      changed = true;
    }
  } catch {}
  if (changed) {
    try { console.warn(`[hostInit] rejoin migrated ${fromPid} -> ${toPid}`); } catch {}
  }
  return changed;
}

// Match departed pids back to their live successor by device hash. Exactly
// one live owner per hash migrates; zero (all gone) or 2+ (two live tabs)
// migrates nothing. Stateless and idempotent: repeated ticks no-op once the
// departed pid's keys have moved.
function reconcileDeviceLinks(activeIds) {
  try {
    const links = getDeviceLinks();
    const linkPids = Object.keys(links || {});
    if (linkPids.length === 0) return;
    const hashOf = {};
    linkPids.forEach((pid) => { hashOf[pid] = links[pid]; });
    // A live tab that woke without re-linking still broadcasts its hash.
    for (const p of currentParticipants()) {
      try {
        const h = p?.getState?.("deviceHash");
        if (typeof h === "string" && h && hashOf[p.id] === undefined) hashOf[p.id] = h;
      } catch {}
    }
    const byHash = new Map();
    for (const [pid, h] of Object.entries(hashOf)) {
      if (typeof h !== "string" || !h) continue;
      if (!byHash.has(h)) byHash.set(h, []);
      byHash.get(h).push(pid);
    }
    for (const [, pids] of byHash) {
      if (pids.length < 2) continue;
      const live = pids.filter((id) => activeIds.has(id));
      if (live.length !== 1) continue;
      const toPid = live[0];
      const nextLinks = { ...getDeviceLinks() };
      let linksTouched = false;
      for (const fromPid of pids) {
        if (fromPid === toPid) continue;
        if (activeIds.has(fromPid)) continue;
        migrateDeviceState(fromPid, toPid);
        // Re-point the map so the next tick is a no-op (the departed pid's
        // keys now live under toPid).
        if (nextLinks[fromPid] !== undefined) {
          delete nextLinks[fromPid];
          linksTouched = true;
        }
        departedPresenceCounts.delete(fromPid);
      }
      if (linksTouched) setState("deviceLinks", nextLinks, true);
    }
  } catch {}
}

// Ensure all shared state keys exist and are consistent
function ensureHostInit() {
  if (!isHost()) {
    return;
  }
  if (getState("settings") === undefined || getState("settings") === null) {

  // Initialize coopInAnimationSuffix shared state
  if (getState("coopInAnimationSuffix") === undefined || getState("coopInAnimationSuffix") === null) {
    setState("coopInAnimationSuffix", "", true);
  }

    const teamModeEnabled = hostPrejoinTeamSetting !== "off";
    const teamScoringMode = hostPrejoinTeamSetting === "shared" ? "shared" : "alliance";
    setState(
      "settings",
      {
        ...DEFAULT_SETTINGS,
        teamModeEnabled,
        teamScoringMode,
        coopertitionEnabled: Boolean(hostPrejoinCoopSetting),
      },
      true,
    );
  const s = getSettings();
  if (s.optionCount !== 4) {
    setState("settings", { ...s, choiceLayout: "grid" }, true);
  }
  }
  // Episode attach (host prejoin): seed episode defaults once, then stash the
  // playlist host-local for the runner card. Consumed once — the 1s hostTick
  // re-entry must neither re-apply defaults nor wipe runner progress.
  if (attachedEpisode) {
    applyEpisodeSettings(attachedEpisode.defaults);
    activeEpisode = attachedEpisode;
    episodeIndex = 0;
    episodeLetterIndex = 0;
    episodeLockedKeys = [];
    attachedEpisode = null;
  }
  // Prompt broadcast backfill for rooms created before episodes existed.
  if (getState("episodePrompt") === undefined) {
    try { setState("episodePrompt", null, true); } catch {}
  }
  // Coop + shared-team scoring can never coexist (alliances only).
  try {
    const s = getSettings();
    const patch = {};
    if (s.coopertitionEnabled && s.teamScoringMode === "shared") patch.teamScoringMode = "alliance";
    if (s.screwTimerSec === undefined) patch.screwTimerSec = 5;
    if (s.screwBonus === undefined) patch.screwBonus = 1000;
    if (s.screwAutoStart === undefined) patch.screwAutoStart = true;
    if (s.screwMode === undefined) patch.screwMode = "all";
    if (Object.keys(patch).length) setState("settings", { ...s, ...patch }, true);
  } catch {}
  if (getState("round") === undefined || getState("round") === null) {
    resetRound();
  } else {
    // Backfill the round counter / pause marker for rooms created before them.
    try {
      const r = getState("round") || {};
      const needsCounter = r.roundNumber === undefined || r.pausedFrom === undefined;
      const needsScrew = !r.screw || typeof r.screw !== "object"
        || r.screw.screwTimerEndsAt === undefined || r.screw.screweeName === undefined
        || r.screw.frozenCs === undefined || r.screw.frozenPoints === undefined
        || r.screw.activatedAt === undefined || r.screw.screwTimerMs === undefined;
      if (needsCounter || needsScrew) {
        const next = {
          ...r,
          roundNumber: Number.isFinite(Number(r.roundNumber)) ? Math.trunc(Number(r.roundNumber)) : 0,
          pausedFrom: r.pausedFrom ?? null,
        };
        if (needsScrew) {
          const prev = (r.screw && typeof r.screw === "object") ? r.screw : {};
          next.screw = {
            ...makeIdleScrew(),
            ...prev,
            screweeName: prev.screweeName ?? prev.screeeName ?? null,
          };
          if ("screeeName" in next.screw) delete next.screw.screeeName;
        }
        setState("round", next, true);
      }
    } catch {}
  }
  if (getState("scores") === undefined || getState("scores") === null) {
    setState("scores", {}, true);
  }
  if (getState("gameLog") === undefined || getState("gameLog") === null) {
    setState("gameLog", [], true);
  }
  if (getState("pendingLogId") === undefined) {
    setState("pendingLogId", null, true);
  }
  if (getState("bingo") === undefined || getState("bingo") === null) {
    setState("bingo", getBingo(), true);
  }
  if (getState("roadkill") === undefined || getState("roadkill") === null) {
    setState("roadkill", freshRoadkillState(), true);
  }
  if (getState("teamSelect") === undefined || getState("teamSelect") === null) {
    setState("teamSelect", freshTeamSelect(), true);
  }
  // Presence tracking for the prune grace below: computed once per tick from
  // a single participant snapshot. An unstable snapshot (empty / halved
  // roster) freezes the absence counters AND yields an empty prunable set,
  // so no prune branch on this tick can delete anything.
  const pruneActiveIds = new Set(currentParticipants().map((p) => p.id));
  const pruneRosterUnstable = isRosterSnapshotUnstable(pruneActiveIds);
  if (pruneRosterUnstable) {
    try { console.warn(`[hostInit] skipping prune: unstable roster snapshot (seen=${pruneActiveIds.size}, baseline=${lastPruneRosterSize})`); } catch {}
  } else {
    lastPruneRosterSize = pruneActiveIds.size;
  }
  const prunableIds = pruneRosterUnstable
    ? new Set()
    : advancePresenceAndGetPrunable(pruneActiveIds, collectPruneCandidateIds());
  // Slow-rejoin retention: scores, names and rosters outlive the fast flow
  // prune by HOST_RETAIN_TICKS so a rebooting device still migrates home.
  const expiredIds = pruneRosterUnstable ? new Set() : getExpiredIds();
  // Rejoin reconciliation runs BEFORE any prune write on this tick so a
  // device that just linked back under a new pid inherits its old keys
  // while they are still (retained) live.
  try { reconcileDeviceLinks(pruneActiveIds); } catch {}
  // Recently-absent ids count as present for power-list normalization so a
  // flicker doesn't silently unkick/unblock/unteach. When the snapshot is
  // unstable prunableIds is empty, so every referenced id counts as present
  // and normalization is a strict no-op.
  const pruneEffectivePlayers = [
    ...currentParticipants(),
    ...[...collectPruneCandidateIds()].filter((id) => !pruneActiveIds.has(id) && !prunableIds.has(id)).map((id) => ({ id })),
  ];
  if (getState("coopRosters") === undefined || getState("coopRosters") === null) {
    setState("coopRosters", {}, true);
  } else {
    // Rosters are identity state: retained for the slow-rejoin window so a
    // returning device migrates home with its slots intact.
    const rosters = getCoopRosters();
    const pruned = {};
    Object.entries(rosters || {}).forEach(([id, roster]) => {
      if (!expiredIds.has(id)) pruned[id] = roster;
    });
    if (Object.keys(pruned).length !== Object.keys(rosters || {}).length) {
      try { console.warn(`[hostInit] pruned coopRosters for ${[...expiredIds].filter((id) => !(id in pruned) && (id in (rosters || {}))).join(",")}`); } catch {}
      setState("coopRosters", pruned, true);
    }
    // Prune score keys of departed devices (pid + coop:pid:*). Live keys for
    // the controller/producers are kept; team:* legacy balances are untouched.
    // Identity keys are retained for the slow-rejoin window; only expired
    // ids are finally dropped.
    try {
      const keepIds = new Set([getControllerId(), ...(getSafeState("producerIds", []) || [])]);
      const scores = getScores();
      const prunedScores = {};
      Object.entries(scores || {}).forEach(([key, value]) => {
        if (String(key).startsWith("team:")) {
          prunedScores[key] = value;
          return;
        }
        const parsed = parseCoopScoreKey(key);
        const deviceId = parsed ? parsed.deviceId : key;
        if (keepIds.has(deviceId) || !expiredIds.has(deviceId)) prunedScores[key] = value;
      });
      if (Object.keys(prunedScores).length !== Object.keys(scores || {}).length) {
        try { console.warn(`[hostInit] pruned scores for ${Object.keys(scores || {}).filter((k) => !(k in prunedScores)).join(",")}`); } catch {}
        setState("scores", prunedScores, true);
      }
    } catch {}
    // Join order (pid -> first-seen sequence) for join-ordered strips.
    // Assigned only on stable snapshots so a halved roster can't misorder
    // latecomers; expired ids drop with the other identity state.
    try {
      const order = getJoinOrder();
      const next = { ...order };
      let max = 0;
      for (const v of Object.values(next)) {
        const n = Number(v);
        if (Number.isFinite(n) && n > max) max = n;
      }
      for (const p of currentParticipants()) {
        if (next[p.id] === undefined) next[p.id] = ++max;
      }
      let touched = Object.keys(next).length !== Object.keys(order).length;
      for (const id of Object.keys(next)) {
        if (expiredIds.has(id)) {
          delete next[id];
          touched = true;
        }
      }
      if (touched) setState("joinOrder", next, true);
    } catch {}
  }
  if (getState("coopMoods") === undefined || getState("coopMoods") === null) {
    setState("coopMoods", {}, true);
  }
  if (getState("coopLastCorrect") === undefined || getState("coopLastCorrect") === null) {
    setState("coopLastCorrect", {}, true);
  }
  if (getState("customNames") === undefined) {
    setState("customNames", {}, true);
  } else {
    try {
      const names = getCustomNames();
      const keepNameIds = new Set([getControllerId(), ...(getSafeState("producerIds", []) || [])]);
      const pruned = {};
      Object.entries(names || {}).forEach(([id, name]) => {
        if (typeof name === "string" && name.trim() && (keepNameIds.has(id) || !expiredIds.has(id))) pruned[id] = String(name).trim().slice(0, 32);
      });
      if (JSON.stringify(pruned) !== JSON.stringify(names)) {
        try { console.warn(`[hostInit] pruned customNames for ${Object.keys(names || {}).filter((k) => !(k in pruned)).join(",")}`); } catch {}
        setState("customNames", pruned, true);
      }
    } catch {}
  }
  // Device-link map (pid -> device-hash) for rejoin reconciliation. Seeded
  // once; entries are never absence-pruned (a late rejoin still needs its
  // hash group) — the link handler caps the map instead.
  if (getState("deviceLinks") === undefined || getState("deviceLinks") === null) {
    setState("deviceLinks", {}, true);
  }
  // Normalize per-player host-power lists (kicked / screw-blocked) against
  // live participants so departed devices don't linger. Recently-absent ids
  // count as present until the grace window elapses.
  try {
    const liveController = getControllerId();
    const s = getSettings();
    const nextKicked = normalizeKickedPlayerIds(s.kickedPlayerIds, pruneEffectivePlayers, liveController);
    const nextBlocked = normalizeScrewBlockedIds(s.screwBlockedPlayerIds, pruneEffectivePlayers, liveController);
    if (JSON.stringify(nextKicked) !== JSON.stringify(s.kickedPlayerIds || []) || JSON.stringify(nextBlocked) !== JSON.stringify(s.screwBlockedPlayerIds || [])) {
      setState("settings", { ...s, kickedPlayerIds: nextKicked, screwBlockedPlayerIds: nextBlocked }, true);
    }
  } catch {}
  if (getState("fibbage") === undefined || getState("fibbage") === null) {
    setState("fibbage", freshFibbageState(), true);
  }
  // Producer password is host-local only (shared room state is readable by
  // every client). Wipe any legacy broadcast value, then ensure the local
  // code exists. Never setState() the real password.
  ensureHostProducerPassword();
  try {
    if (getState("producerPassword") !== null && getState("producerPassword") !== undefined) {
      setState("producerPassword", null, true);
    }
  } catch {}
  if (getState("producerIds") === undefined || getState("producerIds") === null) {
    setState("producerIds", [], true);
  } else {
    const currentIds = getSafeState("producerIds", []);
    const cleaned = Array.isArray(currentIds) ? currentIds.filter((id) => pruneActiveIds.has(id) || !prunableIds.has(id)) : [];
    if (cleaned.length !== (Array.isArray(currentIds) ? currentIds.length : 0)) {
      try { console.warn(`[hostInit] pruned producerIds for ${currentIds.filter((id) => !cleaned.includes(id)).join(",")}`); } catch {}
      setState("producerIds", cleaned, true);
    }
  }
  if (getState("credits") === undefined) {
    setState("credits", { active: false, startedAt: 0 }, true);
  }
  if (getState("roomCodeSpotlight") === undefined) {
    setState("roomCodeSpotlight", { active: false, startedAt: 0 }, true);
  }
  assignControllerIfNeeded();
  // Prune departed devices from live round + coop bookkeeping so a holder
  // leaving can't orphan Jeopardy control or freeze buzz lists. Only ids
  // absent past the grace window are pruned; a flicker keeps its control
  // and buzz slots until it either returns or the window elapses.
  try {
    const round = getRound();
    let nextRound = null;
    if (Array.isArray(round.buzzedPlayerIds) && round.buzzedPlayerIds.some((id) => {
      const parsed = parseCoopScoreKey(id);
      return prunableIds.has(parsed ? parsed.deviceId : id);
    })) {
      nextRound = { ...(nextRound || round) };
      nextRound.buzzedPlayerIds = round.buzzedPlayerIds.filter((id) => {
        const parsed = parseCoopScoreKey(id);
        return !prunableIds.has(parsed ? parsed.deviceId : id);
      });
    }
    if (round.coopControl) {
      const parsed = parseCoopScoreKey(round.coopControl);
      const holder = parsed ? parsed.deviceId : round.coopControl;
      if (prunableIds.has(holder)) {
        nextRound = { ...(nextRound || round), coopControl: null };
      }
    }
    if (nextRound) setState("round", nextRound, true);
    const moods = getCoopMoods();
    const prunedMoods = {};
    Object.entries(moods || {}).forEach(([key, value]) => {
      const parsed = parseCoopScoreKey(key);
      if (!parsed || !prunableIds.has(parsed.deviceId)) prunedMoods[key] = value;
    });
    if (Object.keys(prunedMoods).length !== Object.keys(moods || {}).length) {
      setState("coopMoods", prunedMoods, true);
    }
    const lastCorrect = getCoopLastCorrect();
    const prunedLast = {};
    Object.entries(lastCorrect || {}).forEach(([id, slot]) => {
      if (!prunableIds.has(id)) prunedLast[id] = slot;
    });
    if (Object.keys(prunedLast).length !== Object.keys(lastCorrect || {}).length) {
      setState("coopLastCorrect", prunedLast, true);
    }
  } catch {}
  const controllerId = getControllerId();
  const normalizedAssignments = normalizeTeamAssignments(getTeamAssignments(), pruneEffectivePlayers, controllerId);
  const currentAssignments = getTeamAssignments();
  if (JSON.stringify(normalizedAssignments) !== JSON.stringify(currentAssignments)) {
    setState("teamAssignments", normalizedAssignments, true);
  }
}

// =============================================================================
// Maps numeric option to controller-style label (A/B/X/Y in diamond layout,
// 1-4 in grid/list layouts)
// =============================================================================
function optionButtonLabel(option) {
  let layout = "diamond";
  try {
    layout = getSettings().choiceLayout || "diamond";
  } catch {}
  if (layout !== "diamond") return String(option);
  // When optionCount > 4, always show numeric labels (ABXY only makes sense for 4 options)
  try { const oc = getSettings().optionCount; if (Number(oc) > 4) return String(option); } catch {}
  const labels = {
    1: "A",
    2: "B",
    3: "X",
    4: "Y",
  };
  return labels[option] || String(option);
}

// Episode custom option name for a buzzer option ("" when the loaded episode
// question doesn't name its options). Names ride episodePrompt.optionLabels.
function getEpisodeOptionLabel(option) {
  try {
    const ep = getEpisodePrompt();
    const labels = Array.isArray(ep?.optionLabels) ? ep.optionLabels : null;
    const n = Number(option);
    if (!labels || !Number.isInteger(n) || n < 1 || n > labels.length) return "";
    return String(labels[n - 1] ?? "").trim();
  } catch { return ""; }
}

// Buzzer button content: plain key ("A"/"1") normally, key + custom name
// when the loaded episode question names its options.
function buzzerButtonContent(option) {
  const key = optionButtonLabel(option);
  const label = getEpisodeOptionLabel(option);
  if (!label) return escapeHtml(key);
  return `${escapeHtml(key)}<small class="buzzer-opt-label">${escapeHtml(label)}</small>`;
}

// Single-option ("BUZZ") buttons: show the custom name when the episode
// question names its lone option, otherwise the plain BUZZ text.
function singleBuzzerContent() {
  const label = getEpisodeOptionLabel(1);
  return label ? escapeHtml(label) : "BUZZ";
}

// Renders the 4-option button set for the room's choice layout. `button` is
// the site's own factory (data attrs, disabled logic, color classes);
// `placements` preserves that site's existing diamond order; `centerHtml` is
// the diamond-center badge content (shown inline above grid/list instead).
function renderChoiceLayout4(layout, placements, button, centerHtml) {
  if (layout === "list") {
    return `${centerHtml ? `<p class="muted choice-value">${centerHtml}</p>` : ""}
      <div class="choice-list">${[1, 2, 3, 4].map((opt) => button(opt, "")).join("")}</div>`;
  }
  if (layout === "grid") {
    return `${centerHtml ? `<p class="muted choice-value">${centerHtml}</p>` : ""}
      <div class="choice-grid">${[1, 2, 3, 4].map((opt) => button(opt, "")).join("")}</div>`;
  }
  return `<div class="abxy-diamond">
    ${placements.map(([opt, cls]) => button(opt, cls)).join("")}
    ${centerHtml ? `<div class="diamond-center">${centerHtml}</div>` : ""}
  </div>`;
}

// =============================================================================
// Bingo host panel — word entry, target selection, cycling controls
// =============================================================================
function renderBingoAlternateViewersToggle(settings) {
  if (!settings.teamModeEnabled || settings.teamScoringMode !== "shared") {
    return "";
  }
  const isOn = settings.bingoAlternateViewers === true;
  const onCls = isOn ? "is-active" : "";
  const offCls = !isOn ? "is-active is-off-val" : "";
  return `
    <div class="toggle-group">
      <span class="muted">Alternate who sees the lit option</span>
      <div class="toggle-switch">
        <button type="button" class="toggle-switch-btn ${onCls}" data-toggle-setting="bingoAlternateViewers" data-value="true">On</button>
        <button type="button" class="toggle-switch-btn ${offCls}" data-toggle-setting="bingoAlternateViewers" data-value="false">Off</button>
      </div>
      <p class="muted">When on, each lit option is shown to only one teammate at a time, rotating each cycle. Only that teammate can buzz.</p>
    </div>`;
}

function renderBingoLessRandomToggle(settings) {
  const isOn = settings.bingoLessRandom === true;
  const onCls = isOn ? "is-active" : "";
  const offCls = !isOn ? "is-active is-off-val" : "";
  return `
    <div class="toggle-group">
      <span class="muted">Less random cycles</span>
      <div class="toggle-switch">
        <button type="button" class="toggle-switch-btn ${onCls}" data-toggle-setting="bingoLessRandom" data-value="true">On</button>
        <button type="button" class="toggle-switch-btn ${offCls}" data-toggle-setting="bingoLessRandom" data-value="false">Off</button>
      </div>
      <p class="muted">When on, every option appears once per full cycle instead of being picked randomly, so no option waits long gaps. HIGHLY RECCOMENDED</p>
    </div>`;
}

function renderBingoAllowMultipleCorrectToggle(settings) {
  const isOn = settings.bingoAllowMultipleCorrect === true;
  const onCls = isOn ? "is-active" : "";
  const offCls = !isOn ? "is-active is-off-val" : "";
  return `
    <div class="toggle-group">
      <span class="muted">Allow multiple correct answers</span>
      <div class="toggle-switch">
        <button type="button" class="toggle-switch-btn ${onCls}" data-toggle-setting="bingoAllowMultipleCorrect" data-value="true">On</button>
        <button type="button" class="toggle-switch-btn ${offCls}" data-toggle-setting="bingoAllowMultipleCorrect" data-value="false">Off</button>
      </div>
      <p class="muted">When on, cycling continues after a correct answer so other players can also buzz.</p>
    </div>`;
}

function renderBingoHostPanel(settings, players) {
  if (!hasHostPrivileges()) return "";
  const bingo = getBingo();
  const isWen = isWenDitHapnMode();
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const nonController = players.filter(p => p.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(p.id)));
  if (!bingo.active) {
    const wordInput = isWen ? "" : `
      <label>
        5-letter word
        <input type="text" id="bingo-word" maxlength="5" value="${bingo.word || "BINGO"}" style="text-transform:uppercase;font-weight:800;letter-spacing:0.3em;font-size:1.2rem" />
      </label>`;
    return `
      <section class="card host-panel bingo-host-panel">
        <h2>${isWen ? "Wen Dit Happn" : "Bingo Mode"}</h2>
        <p class="muted">${isWen ? "Players see Before, Never, After. Select the correct answer and cycle." : "Enter a 5-letter word. Select a target letter and cycle through letters."}</p>
        ${wordInput}
        ${renderBingoAlternateViewersToggle(settings)}
        ${renderBingoLessRandomToggle(settings)}
        ${renderBingoAllowMultipleCorrectToggle(settings)}
        <div class="host-actions"><button type="button" class="primary-action" data-bingo-init>Start ${isWen ? "Wen Dit Happn" : "Bingo"}</button><button type="button" data-bingo-exit>Return to buzzer mode</button></div>
      </section>`;
  }
  const items = bingo.items;
  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, controllerId);
  const isSharedTeam = settings.teamModeEnabled && settings.teamScoringMode === "shared";
  const coopActive = isCoopMode(settings);
  const progressHtml = coopActive
    ? nonController.map(p => {
        const count = getCoopSlotCount(p.id);
        const rows = [];
        for (let slot = 0; slot < count; slot++) {
          const key = getCoopScoreKey(p.id, slot);
          const collected = ((bingo.playerItems || {})[key] || []).map(i => items[i]).join(", ");
          const n = (bingo.collectedCounts?.[key] || 0);
          rows.push(`<div><strong>${escapeHtml(getCoopSlotName(p.id, slot))}</strong> <small>(${escapeHtml(getCoopGroupName(p.id, getPlayerName(p)))})</small>: ${collected || "none"} (${n}/${items.length})</div>`);
        }
        return rows.join("");
      }).join("")
    : isSharedTeam
    ? TEAM_COLORS.map(teamColor => {
        const members = getTeamMembers(teamColor, players, assignments);
        if (members.length === 0) return "";
        const collected = (bingo.playerItems?.[teamColor] || []).map(i => items[i]).join(", ");
        const count = (bingo.collectedCounts?.[teamColor] || 0);
        const names = members.map(m => escapeHtml(getPlayerName(m))).join(", ");
        return `<div><strong>Team ${teamColor}</strong> <small>(${names})</small>: ${collected || "none"} (${count}/${items.length})</div>`;
      }).filter(Boolean).join("")
    : nonController.map(p => {
        const collected = (bingo.playerItems?.[p.id] || []).map(i => items[i]).join(", ");
        const count = (bingo.collectedCounts?.[p.id] || 0);
        return `<div><strong>${escapeHtml(getPlayerName(p))}</strong>: ${collected || "none"} (${count}/${items.length})</div>`;
      }).join("");
  const winnerLabel = (() => {
    const raw = getCoopBingoWinnerLabel(bingo.winner, players);
    return raw ? escapeHtml(raw) : null;
  })();
  return `
    <section class="card host-panel bingo-host-panel">
      <h2>${isWen ? "Wen Dit Happn" : "Bingo"} — Active</h2>
      <div class="${isWen ? "bingo-tile-grid bingo-three" : "bingo-word-display"}">${items.map((item, i) => {
        const taken = bingo.itemStates[i]?.collectedBy;
        const isTarget = i === bingo.targetIndex;
        return `<button type="button" class="bingo-tile ${isTarget ? "is-target" : ""} ${taken ? "is-collected" : ""}" data-bingo-target-pick="${i}" aria-pressed="${isTarget ? "true" : "false"}" title="Set target: ${escapeHtml(item)}" ${bingo.cycling ? "disabled" : ""}>${escapeHtml(item)}</button>`;
      }).join("")}</div>
      <p class="muted">${bingo.cycling ? "Target is locked while cycling — stop cycling to change it." : isWen ? "Tap an option to set it as the correct answer." : "Tap a letter to set it as the target."}</p>
      <div class="host-actions">
        <button type="button" data-bingo-cycle ${bingo.cycling ? "disabled" : ""}>${bingo.cycling ? "Cycling..." : "Start Cycling"}</button>
        <button type="button" data-bingo-stop-cycle ${bingo.cycling ? "" : "disabled"}>Stop Cycling</button>
      </div>
      ${renderBingoAlternateViewersToggle(settings)}
      ${renderBingoLessRandomToggle(settings)}
      ${renderBingoAllowMultipleCorrectToggle(settings)}
      ${winnerLabel ? `<div class="bingo-winner"><h3>Winner: ${winnerLabel}!</h3></div>` : ""}
      ${isWen ? "" : `<div class="bingo-progress"><h3>Progress</h3>${progressHtml || '<p class="muted">No players yet.</p>'}</div>`}
      <button type="button" data-bingo-end>Stop ${isWen ? "Wen Dit Happn" : "Bingo"}</button>
      <button type="button" data-bingo-exit>Return to buzzer mode</button>
    </section>`;
}

function renderBingoPlayerPanel(settings, mePlayer) {
  const bingo = getBingo();
  const isWen = isWenDitHapnMode();
  if (!bingo.active) {
    return `<section class="card player-card"><h2>${isWen ? "Wen Dit Happn" : "Bingo"}</h2><p class="muted">${getSnark("player.bingo.waitingHost", "Waiting for the host to start...")}</p></section>`;
  }
  const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
  const isSharedTeam = settings.teamModeEnabled && settings.teamScoringMode === "shared";
  const trackKey = getTeamTrackKey(mePlayer.id, settings, assignments);
  const myTeamColor = getPlayerTeamColor(mePlayer.id, assignments);
  const teamPill = isSharedTeam && myTeamColor ? `<span class="team-pill team-${myTeamColor}">${myTeamColor}</span>` : "";
  const items = bingo.items;
  const collected = (bingo.playerItems?.[trackKey] || []);
  const activeViewer = isBingoActiveViewer(bingo, bingo.currentLitSlot, mePlayer.id, settings, assignments);
  // The scorer's own screen freezes on a correct buzz while cycling continues
  // for everyone else (multiple-correct mode). scoredTracks carries every
  // track that already scored the live target, so this client can tell it is
  // done without any local-only UI state (which would never sync).
  const scoredList = Array.isArray((bingo.scoredTracks || {})[bingo.targetIndex])
    ? bingo.scoredTracks[bingo.targetIndex]
    : [];
  const coopActive = isCoopMode(settings);
  let myScoredTarget = false;
  if (coopActive) {
    const cnt = getCoopSlotCount(mePlayer.id);
    for (let slot = 0; slot < cnt; slot++) {
      if (scoredList.includes(getCoopScoreKey(mePlayer.id, slot))) { myScoredTarget = true; break; }
    }
    if (!myScoredTarget && Boolean((bingo.coopLockout || {})[mePlayer.id])) myScoredTarget = true;
  } else {
    myScoredTarget = scoredList.includes(trackKey);
  }
  const cyclingForMe = bingo.cycling && !myScoredTarget;
  const tilesHtml = items.map((item, i) => {
    const isLit = cyclingForMe && i === bingo.currentLitIndex && activeViewer;
    const isMine = isWen ? false : collected.includes(i);
    let cls = "bingo-tile";
    if (isLit) cls += " is-lit";
    if (isMine) cls += " is-mine";
    return `<span class="${cls}">${item}</span>`;
  }).join("");
  const canBuzz = bingo.active && cyclingForMe && !isControllerPlayer() && !isProducer() && activeViewer;
  const waitHint = bingo.active && bingo.cycling && settings.bingoAlternateViewers && isSharedTeam && !activeViewer
    ? `<p class="muted bingo-wait-hint">${getSnark("player.bingo.waitForTeammate", "Wait for your teammate to call the letter!")}</p>`
    : "";
  const scoredHint = bingo.active && bingo.cycling && myScoredTarget
    ? `<p class="muted bingo-scored-hint">${getSnark("player.bingo.alreadyScored", "You got it! Cycling continues for everyone else.")}</p>`
    : "";
  const notice = getRecentBuzzNotice();
  const scores = getScores();
  const myScore = coopActive
    ? getCoopGroupTotal(mePlayer.id, scores)
    : scores[getScoreKeyForPlayer(mePlayer.id, settings, assignments)] || 0;
  const winnerLabel = (() => {
    const raw = getCoopBingoWinnerLabel(bingo.winner, currentParticipants());
    return raw ? escapeHtml(raw) : null;
  })();
  return `
    <section class="card player-card bingo-player-card">
      <h2>${isWen ? "Wen Dit Happn" : "Bingo"} ${teamPill}</h2>
      ${isWen ? "" : `<p class="muted">${getSnark("player.bingo.collectedLabel", "Collected")}: ${collected.length}/${items.length}</p>`}
      <div class="bingo-tile-grid ${isWen ? "bingo-three" : "bingo-five"}">${tilesHtml}</div>
      ${coopActive && !isControllerPlayer() && !isProducer() ? renderCoopBingoBuzzRow(settings, mePlayer, bingo, activeViewer, canBuzz) : `
      <div class="bingo-buzz-area">
        <button type="button" class="bingo-buzz-btn" data-bingo-buzz ${canBuzz ? "" : "disabled"}>BUZZ${canBuzz ? "!" : ""}</button>
        ${waitHint}
        ${scoredHint}
        ${notice ? `<p class="muted bingo-notice">${notice}</p>` : ""}
      </div>`}
      ${coopActive ? scoredHint : ""}
      ${canBuzz ? `<p class="muted bingo-space-hint">${getSnark("player.bingo.spaceHint", "Tip: <kbd>Space</kbd> buzzes too.")}</p>` : ""}
      <p class="muted">${getSnark("player.bingo.score", `Score: <strong>${myScore}</strong>`, { points: myScore })}</p>
      ${winnerLabel ? `<p class="bingo-winner-msg">${getSnark("player.bingo.winnerMsg", `${winnerLabel} wins!`, { winner: winnerLabel })}</p>` : ""}
    </section>`;
}

// Coop bingo buzz row — one BUZZ button per live slot with its own name, key
// hint and collected count. Siblings of a correct scorer stay locked until
// the host sets the next target.
function renderCoopBingoBuzzRow(settings, mePlayer, bingo, activeViewer, canBuzz) {
  const deviceId = mePlayer.id;
  const count = getCoopSlotCount(deviceId);
  const lockout = bingo.coopLockout || {};
  const scoredList = Array.isArray((bingo.scoredTracks || {})[bingo.targetIndex])
    ? bingo.scoredTracks[bingo.targetIndex]
    : [];
  const cols = [];
  for (let slot = 0; slot < count; slot++) {
    const key = getCoopScoreKey(deviceId, slot);
    const name = getCoopSlotName(deviceId, slot);
    const hint = getCoopKeyHint(slot, count, settings.optionCount);
    const collected = ((bingo.playerItems || {})[key] || []).length;
    const locked = lockout[deviceId] && lockout[deviceId] !== key;
    const scored = scoredList.includes(key);
    const muted = isCoopSlotMuted(settings, deviceId, slot) || isCoopSlotFrozen(deviceId, slot);
    const off = !canBuzz || !activeViewer || locked || muted || scored;
    const statusMsg = scored
      ? getSnark("player.bingo.alreadyScored", "You got it! Cycling continues for everyone else.")
      : (locked ? getSnark("player.coop.bingoSiblingLocked", "Teammate collected — wait for the next round.") : "");
    cols.push(`
      <div class="coop-slot${locked || scored ? " is-locked" : ""}">
        <div class="coop-slot-head">${getCoopCharHtml(slot, getCoopCharMoodForKey(key, getRound()), "", key)}<strong>${escapeHtml(name)}</strong><kbd>${hint}</kbd></div>
        <p class="muted">${isWenDitHapnMode() ? "" : `${collected}/${bingo.items.length} · `}${statusMsg}</p>
        <button type="button" class="bingo-buzz-btn" data-bingo-buzz data-coop-slot="${slot}" ${off ? "disabled" : ""}>BUZZ${off ? "" : "!"}</button>
      </div>`);
  }
  return `<div class="bingo-buzz-area"><div class="coop-buzz-row coop-buzz-${count}">${cols.join("")}</div></div>`;
}

function getCoopBingoWinnerLabel(winner, players) {
  if (!winner) return null;
  if (TEAM_COLORS.includes(winner)) return `Team ${winner}`;
  const parsed = parseCoopScoreKey(winner);
  if (parsed) return getCoopSlotName(parsed.deviceId, parsed.slot);
  const found = players.find((p) => p.id === winner);
  return found ? getPlayerName(found) : null;
}

function renderBingoAudienceDisplay(settings, players) {
  const bingo = getBingo();
  const isWen = isWenDitHapnMode();
  const scores = getScores();
  if (!bingo.active) {
    return `
    <main class="layout audience-layout"${round.screw?.active ? ' data-screw-active="true"' : ""} data-bingo-active="true" data-round-status="idle">
      <header class="hero audience-hero">
          <div class="audience-hero-main"><p class="prejoin-kicker">Audience display · <span class="audience-pill audience-pill-minigame">${isWen ? "Wen Dit Happn" : "Bingo"}</span></p><h1 class="audience-title">${isWen ? "Wen Dit Happn" : "Bingo"}</h1><p class="muted">${getSnark("audience.bingo.waitingGame", "Waiting for the game to start...")}</p></div>
        </header>
      </main>`;
  }
  const items = bingo.items;
  const tilesHtml = items.map((item, i) => {
    const isLit = bingo.cycling && i === bingo.currentLitIndex;
    let cls = "bingo-tile bingo-tile-lg";
    if (isLit) cls += " is-lit";
    return `<span class="${cls}">${item}</span>`;
  }).join("");
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, controllerId);
  const isSharedTeam = settings.teamModeEnabled && settings.teamScoringMode === "shared";
  // Note: currentParticipants() already excludes display/tablet clients, so no
  // local-client predicate here — the old !isAudienceDisplayClient() clause
  // wiped standings on every real display (where this view actually renders).
  const visible = players.filter(p => p.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(p.id)));
  const totalItems = items.length || 1;
  const barFor = (done) => {
    const pct = Math.min(100, Math.round((Number(done) || 0) / totalItems * 100));
    return `<div class="audience-progress" aria-hidden="true"><span style="width:${pct}%"></span></div>`;
  };
  let standings = "";
  if (isSharedTeam) {
    standings = TEAM_COLORS
      .map(teamColor => {
        const members = getTeamMembers(teamColor, players, assignments);
        if (members.length === 0) return "";
        const c = (bingo.collectedCounts?.[teamColor] || 0);
        const s = scores[getTeamScoreKey(teamColor)] || 0;
        const names = members.map(m => escapeHtml(getPlayerName(m))).join(", ");
        return `<li><span class="team-pill team-${teamColor}">${teamColor}</span> <small>(${names})</small> ${isWen ? getSnark("audience.bingo.score", `Score: ${s}`, { points: s }) : getSnark("audience.bingo.lettersScore", `${c}/${items.length} letters — ${s}pts`, { collected: c, items: items.length, points: s })}${isWen ? "" : barFor(c)}</li>`;
      }).filter(Boolean).join("");
  } else if (isCoopMode(settings)) {
    const entries = [];
    visible.forEach((p) => {
      const count = getCoopSlotCount(p.id);
      for (let slot = 0; slot < count; slot++) {
        const key = getCoopScoreKey(p.id, slot);
        entries.push({
          label: `${escapeHtml(getCoopGroupName(p.id, getPlayerName(p)))} — ${escapeHtml(getCoopSlotName(p.id, slot))}`,
          c: (bingo.collectedCounts?.[key] || 0),
          s: scores[key] || 0,
        });
      }
    });
    entries.sort((a, b) => isWen ? b.s - a.s : b.c - a.c);
    standings = entries.map(({ label, c, s }) => {
      return `<li><strong>${label}</strong> ${isWen ? getSnark("audience.bingo.score", `Score: ${s}`, { points: s }) : getSnark("audience.bingo.lettersScore", `${c}/${items.length} letters — ${s}pts`, { collected: c, items: items.length, points: s })}${isWen ? "" : barFor(c)}</li>`;
    }).join("");
  } else {
    const sorted = visible
      .sort((a, b) => {
        if (isWen) return (scores[b.id] || 0) - (scores[a.id] || 0);
        return (bingo.collectedCounts?.[b.id] || 0) - (bingo.collectedCounts?.[a.id] || 0);
      });
    standings = sorted.map(p => {
      const c = (bingo.collectedCounts?.[p.id] || 0);
      const s = scores[p.id] || 0;
      return `<li><strong>${escapeHtml(getPlayerName(p))}</strong> ${isWen ? getSnark("audience.bingo.score", `Score: ${s}`, { points: s }) : getSnark("audience.bingo.lettersScore", `${c}/${items.length} letters — ${s}pts`, { collected: c, items: items.length, points: s })}${isWen ? "" : barFor(c)}</li>`;
    }).join("");
  }
  const winnerLabel = (() => {
    const raw = getCoopBingoWinnerLabel(bingo.winner, players);
    return raw ? escapeHtml(raw) : null;
  })();
  return `
    <main class="layout audience-layout" data-bingo-active="true" data-round-status="open">
      <header class="hero audience-hero">
        <div class="audience-hero-main"><p class="prejoin-kicker">Audience display · <span class="audience-pill audience-pill-minigame">${isWen ? "Wen Dit Happn" : "Bingo"}</span></p><h1 class="audience-title">${isWen ? "Wen Dit Happn" : "Bingo"}</h1><p class="muted">${getSnark("audience.misc.roomPrefix", `Room ${getRoomCode() || "..."}`, { code: getRoomCode() || "..." })}</p></div>
      </header>
      <div class="bingo-tile-grid ${isWen ? "bingo-three" : "bingo-five"}">${tilesHtml}</div>
      ${winnerLabel ? `<div class="bingo-winner-banner">${getSnark("audience.bingo.winnerBanner", `${winnerLabel} WINS!`, { winner: winnerLabel })}</div>` : ""}
      <section class="card audience-card audience-primary"><div class="audience-standings-head"><h2>${getSnark("audience.bingo.standings", "Standings")}</h2></div><ul class="bingo-standings audience-standings-big">${standings || `<li class='muted'>${getSnark("shared.bingo.noPlayersYet", "No players yet.")}</li>`}</ul></section>
    </main>`;
}

// =============================================================================
// Roadkill renderers — shared stage card + host/player/audience views
// =============================================================================
function getRoadkillCurrentWord(rk) {
  const words = Array.isArray(rk?.words) ? rk.words : [];
  if (!words.length) return "";
  const index = ((Number(rk.wordIndex) || 0) % words.length + words.length) % words.length;
  return String(words[index] ?? "");
}

function renderRoadkillStageCard(rk, { audience = false } = {}) {
  const stage = getRoadkillStage(rk);
  if (!stage) {
    return `<section class="card roadkill-stage"><p class="muted">No Roadkill question loaded.</p></section>`;
  }
  const isFinale = stage.kind === "finale";
  const total = Number(rk.stageCount) || 0;
  const pairNo = Number(stage.number) || 1;
  const revealed = (rk.phase === "reveal" || rk.phase === "finished") && Boolean(rk.revealAnswer);
  const word = revealed ? rk.revealAnswer : getRoadkillCurrentWord(rk);
  const cluesHtml = isFinale
    ? `<p class="roadkill-finale-prompt">${getSnark("player.roadkill.finalePrompt", `What do all ${stage.clues.length} answers have in common?`, { count: stage.clues.length })}</p>
       <div class="roadkill-answer-chips">${stage.clues.map((clue) => `<span class="roadkill-answer-chip">${escapeHtml(clue)}</span>`).join("")}</div>`
    : `<div class="roadkill-clues">
        <div class="roadkill-clue"><span class="roadkill-clue-label">Clue 1</span><strong>${escapeHtml(stage.clues[0] || "")}</strong></div>
        <div class="roadkill-clue"><span class="roadkill-clue-label">Clue 2</span><strong>${escapeHtml(stage.clues[1] || "")}</strong></div>
      </div>`;
  const statePill = rk.phase === "finished"
    ? `<span class="roadkill-pill is-done">Complete</span>`
    : revealed
      ? `<span class="roadkill-pill is-reveal">Answer</span>`
      : rk.paused
        ? `<span class="roadkill-pill is-paused">Paused</span>`
        : `<span class="roadkill-pill is-live">Streaming</span>`;
  const correct = Math.max(0, normalizeRoadkillPoints(rk.correctPoints, EPISODE_ROADKILL_DEFAULT_CORRECT));
  const penalty = Math.max(0, normalizeRoadkillPoints(rk.penaltyPoints, EPISODE_ROADKILL_DEFAULT_PENALTY));
  const outlook = rk.outcome && typeof rk.outcome === "object" ? rk.outcome : null;
  let outcomeHtml = "";
  if (outlook?.result === "correct") {
    outcomeHtml = `<p class="roadkill-outcome is-correct"><strong>${escapeHtml(outlook.name || "Someone")}</strong> got it! <span>+${Math.abs(Number(outlook.delta) || correct)}</span></p>`;
  } else if (outlook?.result === "incorrect") {
    const d = Number(outlook.delta) || 0;
    outcomeHtml = `<p class="roadkill-outcome is-wrong"><strong>${escapeHtml(outlook.name || "Someone")}</strong> guessed <em>${escapeHtml(outlook.word || "")}</em> <span>${d > 0 ? "+" : ""}${d}</span></p>`;
  } else if (outlook?.result === "revealed") {
    outcomeHtml = `<p class="roadkill-outcome is-reveal">The answer was <strong>${escapeHtml(outlook.answer || "")}</strong>.</p>`;
  }
  return `<section class="card roadkill-stage${audience ? " roadkill-stage-audience" : ""}" data-roadkill-stage="${escapeHtml(String(pairNo))}">
    <div class="roadkill-stage-head">
      <p class="prejoin-kicker">Roadkill${isFinale ? " · Finale" : ` · Pair ${pairNo} of ${total}`}</p>
      ${statePill}
    </div>
    ${cluesHtml}
    <div class="roadkill-stream${revealed ? " is-revealed" : ""}${rk.paused && !revealed ? " is-paused" : ""}" data-rk-word-seq="${Number(rk.wordSeq) || 0}">
      <span class="roadkill-word">${escapeHtml(word || "...")}</span>
    </div>
    <p class="roadkill-hint">${revealed
      ? (isFinale ? "That is what they all had in common." : "The middle word linked both clues.")
      : "Buzz when the middle word connects both clues."}</p>
    ${outcomeHtml}
    <p class="muted roadkill-points">${isFinale ? "Finale" : "Pair"} points: +${escapeHtml(String(correct))} / −${escapeHtml(String(penalty))}</p>
  </section>`;
}

function renderRoadkillHostPanel(settings, players) {
  if (!hasHostPrivileges()) return "";
  const rk = getRoadkill();
  if (!rk.active || rk.phase === "setup") {
    const pairs = Array.isArray(rk.pairs) ? rk.pairs : [];
    return `
      <section class="card host-panel roadkill-host-panel">
        <h2>Roadkill</h2>
        <p class="muted">Episode-only special question. Load a Roadkill item from the episode runner, then start it here. Two clues on top, one connector word streaming through the middle — players buzz while it connects both.</p>
        ${pairs.length
          ? `<ol class="roadkill-pair-list">${pairs.map((pair) => `<li><strong>${escapeHtml((pair.clues || []).join(" + "))}</strong> → <em>${escapeHtml(pair.answer || "")}</em></li>`).join("")}</ol>`
          : `<p class="muted">No clue pairs seeded yet.</p>`}
        ${rk.finale ? `<p class="muted">Finale: the answer is <strong>${escapeHtml(rk.finale.answer || "")}</strong>.</p>` : ""}
        <p class="muted">Points: +${escapeHtml(String(Math.max(0, normalizeRoadkillPoints(rk.correctPoints, EPISODE_ROADKILL_DEFAULT_CORRECT))))} / −${escapeHtml(String(Math.max(0, normalizeRoadkillPoints(rk.penaltyPoints, EPISODE_ROADKILL_DEFAULT_PENALTY))))}</p>
        <div class="host-actions">
          <button type="button" class="primary-action" data-roadkill-start ${pairs.length ? "" : "disabled"}>Start Roadkill</button>
          <button type="button" data-roadkill-exit>Return to buzzer mode</button>
        </div>
      </section>`;
  }
  const stage = getRoadkillStage(rk);
  const playing = rk.phase === "playing";
  const finished = rk.phase === "finished";
  const canNext = Number(rk.pairIndex) + 1 < Number(rk.stageCount);
  const lockCount = Object.keys(rk.guessed || {}).length;
  return `
    <section class="card host-panel roadkill-host-panel">
      <h2>Roadkill — ${stage?.kind === "finale" ? "Finale" : `Pair ${Number(rk.pairIndex) + 1} of ${rk.stageCount}`}</h2>
      ${renderRoadkillStageCard(rk)}
      <p class="muted">${rk.paused ? "Stream paused." : playing ? "Streaming — Next word steps immediately." : finished ? "Roadkill complete." : "Answer revealed — advancing shortly."} Guess locks this word: ${lockCount}.</p>
      <div class="host-actions roadkill-host-actions">
        ${playing ? `<button type="button" data-roadkill-pause>Pause</button>` : ""}
        ${rk.paused && !finished ? `<button type="button" data-roadkill-resume>Resume</button>` : ""}
        ${playing ? `<button type="button" data-roadkill-next-word>Next word</button>` : ""}
        ${playing ? `<button type="button" data-roadkill-reveal>Reveal answer</button>` : ""}
        ${!finished ? `<button type="button" class="primary-action" data-roadkill-next-pair>${canNext ? "Next pair" : "Finish"}</button>` : ""}
        <button type="button" data-roadkill-restart>Restart</button>
        <button type="button" data-roadkill-end>Stop Roadkill</button>
        <button type="button" data-roadkill-exit>Return to buzzer mode</button>
      </div>
    </section>`;
}

function renderRoadkillCoopBuzzRow(settings, mePlayer, rk) {
  const deviceId = mePlayer.id;
  const count = getCoopSlotCount(deviceId);
  const playing = rk.active && rk.phase === "playing";
  const allowed = !isControllerPlayer() && !isProducer() && !isAudienceDisplayClient() && isPlayerBuzzerEnabled(settings, deviceId);
  const cols = [];
  for (let slot = 0; slot < count; slot++) {
    const key = getCoopScoreKey(deviceId, slot);
    const name = getCoopSlotName(deviceId, slot);
    const hint = getCoopKeyHint(slot, count, settings.optionCount);
    const muted = isCoopSlotMuted(settings, deviceId, slot) || isCoopSlotFrozen(deviceId, slot);
    const spent = Number(rk.guessed?.[key]) === Number(rk.wordSeq);
    const outcome = rk.outcome?.key === key ? rk.outcome : null;
    const resultMsg = outcome?.result === "correct"
      ? `<span class="roadkill-slot-result is-correct">+${Math.abs(Number(outcome.delta) || 0)}</span>`
      : outcome?.result === "incorrect"
        ? `<span class="roadkill-slot-result is-wrong">${Number(outcome.delta) || 0}</span>`
        : "";
    const off = !playing || !allowed || muted || spent;
    cols.push(`
      <div class="coop-slot${spent ? " is-locked" : ""}">
        <div class="coop-slot-head">${getCoopCharHtml(slot, getCoopCharMoodForKey(key, getRound()), "", key)}<strong>${escapeHtml(name)}</strong><kbd>${hint}</kbd></div>
        <p class="muted">${resultMsg || (spent ? "Guessed this word." : "Ready.")}</p>
        <button type="button" class="roadkill-buzz-btn" data-roadkill-buzz data-coop-slot="${slot}" ${off ? "disabled" : ""}>BUZZ${off ? "" : "!"}</button>
      </div>`);
  }
  return `<div class="roadkill-buzz-area"><div class="coop-buzz-row coop-buzz-${count}">${cols.join("")}</div></div>`;
}

function renderRoadkillPlayerPanel(settings, mePlayer) {
  const rk = getRoadkill();
  if (!rk.active || rk.phase === "setup") {
    return `<section class="card player-card roadkill-player-card"><h2>Roadkill</h2><p class="muted">${getSnark("player.roadkill.waitingHost", "Waiting for the host to start...")}</p></section>`;
  }
  const coopActive = isCoopMode(settings);
  const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
  const myTeamColor = getPlayerTeamColor(mePlayer.id, assignments);
  const teamPill = settings.teamModeEnabled && settings.teamScoringMode === "shared" && myTeamColor
    ? `<span class="team-pill team-${myTeamColor}">${myTeamColor}</span>`
    : "";
  const scoreKey = coopActive ? getCoopScoreKey(mePlayer.id, 0) : getScoreKeyForPlayer(mePlayer.id, settings, assignments);
  const myScore = coopActive
    ? getCoopGroupTotal(mePlayer.id, getScores())
    : (getScores()[scoreKey] || 0);
  const playing = rk.phase === "playing";
  const spent = Number(rk.guessed?.[scoreKey]) === Number(rk.wordSeq);
  const outcome = rk.outcome?.key === scoreKey ? rk.outcome : null;
  const canBuzz = playing
    && !isControllerPlayer()
    && !isProducer()
    && !isAudienceDisplayClient()
    && isPlayerBuzzerEnabled(settings, mePlayer.id)
    && !(coopActive && isCoopSlotMuted(settings, mePlayer.id, 0));
  const isMultiSlot = coopActive && getCoopSlotCount(mePlayer.id) > 1;
  let resultHtml = "";
  if (outcome?.result === "correct") {
    resultHtml = `<p class="roadkill-player-result is-correct">${getSnark("player.roadkill.correctBuzz", `Correct! +${Math.abs(Number(outcome.delta) || 0)}`, { points: Math.abs(Number(outcome.delta) || 0) })}</p>`;
  } else if (outcome?.result === "incorrect") {
    resultHtml = `<p class="roadkill-player-result is-wrong">${getSnark("player.roadkill.wrongBuzz", `Wrong! −${Math.abs(Number(outcome.delta) || 0)}`, { points: Math.abs(Number(outcome.delta) || 0) })}</p>`;
  } else if (spent) {
    resultHtml = `<p class="muted">${getSnark("player.roadkill.oneGuess", "One guess per word — wait for the next one.")}</p>`;
  }
  const buzzHtml = isMultiSlot
    ? renderRoadkillCoopBuzzRow(settings, mePlayer, rk)
    : `<div class="roadkill-buzz-area">
        <button type="button" class="roadkill-buzz-btn" data-roadkill-buzz ${canBuzz && !spent ? "" : "disabled"}>BUZZ${canBuzz && !spent ? "!" : ""}</button>
        ${playing && !spent ? `<p class="muted roadkill-key-hint">Tip: <kbd>Space</kbd> buzzes too.</p>` : ""}
      </div>`;
  return `
    <section class="card player-card roadkill-player-card">
      <h2>Roadkill ${teamPill}</h2>
      ${renderRoadkillStageCard(rk)}
      ${buzzHtml}
      ${resultHtml}
      <p class="muted">${getSnark("player.bingo.score", `Score: <strong>${myScore}</strong>`, { points: myScore })}</p>
    </section>`;
}

function renderRoadkillAudienceDisplay(settings, players) {
  const rk = getRoadkill();
  if (!rk.active || rk.phase === "setup") {
    return `
      <main class="layout audience-layout" data-roadkill-active="true" data-round-status="idle">
        <header class="hero audience-hero">
          <div class="audience-hero-main"><p class="prejoin-kicker">Audience display · <span class="audience-pill audience-pill-minigame">Roadkill</span></p><h1 class="audience-title">Roadkill</h1><p class="muted">${getSnark("audience.roadkill.waitingGame", "Waiting for the game to start...")}</p></div>
        </header>
      </main>`;
  }
  const scores = getScores();
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, controllerId);
  const visible = players.filter((p) => p.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(p.id)));
  const isSharedTeam = settings.teamModeEnabled && settings.teamScoringMode === "shared";
  let standings = "";
  if (isSharedTeam) {
    standings = TEAM_COLORS.map((teamColor) => {
      const members = getTeamMembers(teamColor, players, assignments);
      if (!members.length) return "";
      const s = Number(scores[getTeamScoreKey(teamColor)] || 0);
      const names = members.map((m) => escapeHtml(getPlayerName(m))).join(", ");
      return `<li><span class="team-pill team-${teamColor}">${teamColor}</span> <small>(${names})</small> ${getSnark("shared.bingo.score", `Score: ${s}`, { points: s })}</li>`;
    }).filter(Boolean).join("");
  } else if (isCoopMode(settings)) {
    const rows = [];
    visible.forEach((p) => {
      const count = getCoopSlotCount(p.id);
      for (let slot = 0; slot < count; slot++) {
        const key = getCoopScoreKey(p.id, slot);
        rows.push({
          label: `${escapeHtml(getCoopGroupName(p.id, getPlayerName(p)))} — ${escapeHtml(getCoopSlotName(p.id, slot))}`,
          score: Number(scores[key] || 0),
        });
      }
    });
    rows.sort((a, b) => b.score - a.score);
    standings = rows.map((row) => `<li><strong>${row.label}</strong> ${getSnark("shared.bingo.score", `Score: ${row.score}`, { points: row.score })}</li>`).join("");
  } else {
    standings = [...visible]
      .sort((a, b) => (Number(scores[b.id] || 0)) - (Number(scores[a.id] || 0)))
      .map((p) => `<li><strong>${escapeHtml(getPlayerName(p))}</strong> ${getSnark("shared.bingo.score", `Score: ${Number(scores[p.id] || 0)}`, { points: Number(scores[p.id] || 0) })}</li>`)
      .join("");
  }
  return `
    <main class="layout audience-layout" data-roadkill-active="true" data-round-status="${rk.phase === "finished" ? "closed" : "open"}">
      <header class="hero audience-hero">
        <div class="audience-hero-main"><p class="prejoin-kicker">Audience display · <span class="audience-pill audience-pill-minigame">Roadkill</span></p><h1 class="audience-title">Roadkill</h1><p class="muted">${getSnark("audience.misc.roomPrefix", `Room ${getRoomCode() || "..."}`, { code: getRoomCode() || "..." })}</p></div>
      </header>
      ${renderRoadkillStageCard(rk, { audience: true })}
      <section class="card audience-card audience-primary"><div class="audience-standings-head"><h2>${getSnark("audience.bingo.standings", "Standings")}</h2></div><ul class="bingo-standings audience-standings-big">${standings || `<li class='muted'>${getSnark("shared.bingo.noPlayersYet", "No players yet.")}</li>`}</ul></section>
    </main>`;
}

function renderDisOrDatHostPanel(settings, players) {
  if (!hasHostPrivileges()) return "";
  const dd = getDisOrDat();
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const nonController = players.filter(p => p.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(p.id)));
  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, controllerId);
  const isSharedTeam = settings.teamModeEnabled && settings.teamScoringMode === "shared";
  const isTimed = dd.mode === "onePlayTimed" || dd.mode === "allPlayTimed";

  const modeLabel = {
    onePlayTimed: "One Play — Timed",
    allPlayTimed: "All Play — Timed",
    allPlayHostPaced: "All Play — Host Paced",
  }[dd.mode] || "Dis or Dat";

  if (!dd.active) {
    const allAnswered = dd.answers.every(a => a !== null);
    const answerRows = dd.answers.map((answer, i) => {
      const chip = (value, label) => {
        const on = answer === value ? "is-on" : "";
        return `<button type="button" class="toggle-chip ${on}" data-disordat-answer-chip data-q="${i}" data-answer="${value}">${label}</button>`;
      };
      return `
        <div class="disordat-setup-row">
          <span class="disordat-q-num">${i + 1}</span>
          <input type="text" class="disordat-q-text" id="disordat-q-text-${i}" data-disordat-question-text="${i}" maxlength="300" value="${escapeHtml(getDisOrDatQuestionText(dd, i))}" placeholder="Thing ${i + 1} (or read aloud)" aria-label="Thing ${i + 1} text" />
          ${chip("dis", dd.disLabel || "Dis")}
          ${chip("dat", dd.datLabel || "Dat")}
          ${chip("both", "Both")}
        </div>
      `;
    }).join("");
    // Coopertition timed one-play: the lowest-scoring individual is auto-picked
    // (host may override by picking any sub-player below).
    const coopActive = isCoopMode(settings);
    const autoPickKey = coopActive ? getDisOrDatLowestCoopKey(settings) : null;
    const pickButtons = coopActive
      ? getDisOrDatTracks(settings, assignments, nonController).map((key) => {
          const auto = key === autoPickKey ? " is-auto" : "";
          return `<button type="button" class="primary-action${auto}" data-disordat-pick-player="${escapeHtml(key)}">${escapeHtml(getCoopKeyDisplayName(key, nonController))}${auto ? " (last place)" : ""}</button>`;
        }).join("") || '<p class="muted">No players in the room yet.</p>'
      : isSharedTeam
      ? TEAM_COLORS.map(teamColor => {
          const members = getTeamMembers(teamColor, players, assignments);
          if (members.length === 0) return "";
          const names = members.map(m => escapeHtml(getPlayerName(m))).join(", ");
          return `<button type="button" class="primary-action team-${teamColor}" data-disordat-pick-player="${teamColor}">Team ${teamColor} <small>(${names})</small></button>`;
        }).join("") || '<p class="muted">No teams assigned yet.</p>'
      : nonController.map(p => `<button type="button" class="primary-action" data-disordat-pick-player="${p.id}">${escapeHtml(getPlayerName(p))}</button>`).join("") || '<p class="muted">No players in the room yet.</p>';
    const pickMenu = dd.pendingPick ? `
      <div class="disordat-pick">
        <h3>${isSharedTeam ? "Which team plays this Dis or Dat?" : "Who plays this Dis or Dat?"}</h3>
        <div class="host-actions">
          ${pickButtons}
        </div>
      </div>
    ` : "";
    const timedOptionsHtml = DIS_OR_DAT_TIMED_OPTIONS.map(opt => `<option value="${opt}" ${Number(dd.timedSeconds) === opt ? "selected" : ""}>${opt === 0 ? "No timer" : `${opt} seconds`}</option>`).join("");
    return `
      <section class="card host-panel bingo-host-panel">
        <h2>Dis or Dat Setup</h2>
        <p class="muted">Type each of the seven things (or leave blank and read them aloud). Tap the correct answer for each.</p>
        <div class="control-grid">
          <label>Dis label
            <input type="text" id="disordat-dis-label" maxlength="40" value="${escapeHtml(dd.disLabel)}" placeholder="Dis" />
          </label>
          <label>Dat label
            <input type="text" id="disordat-dat-label" maxlength="40" value="${escapeHtml(dd.datLabel)}" placeholder="Dat" />
          </label>
          <label>Timed mode duration
            <select id="disordat-timed-seconds">
              ${timedOptionsHtml}
            </select>
            <small class="setting-helper">Time bonus only at ${DIS_OR_DAT_BONUS_MAX_TIMED_SECONDS}s.</small>
          </label>
        </div>
        <h3 style="font-size:0.9rem;margin:0.8rem 0 0.4rem;color:var(--muted)">Correct answers (${DIS_OR_DAT_QUESTION_COUNT})</h3>
        <div class="disordat-setup-list">${answerRows}</div>
        ${pickMenu}
        <div class="host-actions" style="margin-top:0.9rem">
          <button type="button" class="primary-action" data-disordat-start="onePlayTimed" ${allAnswered ? "" : "disabled"}>One Play Timed</button>
          <button type="button" class="primary-action" data-disordat-start="allPlayTimed" ${allAnswered ? "" : "disabled"}>All Play Timed</button>
          <button type="button" class="primary-action" data-disordat-start="allPlayHostPaced" ${allAnswered ? "" : "disabled"}>All Play, Host Paced</button>
        </div>
        ${allAnswered ? "" : '<p class="setting-helper" style="margin-top:0.4rem">Pick the correct answer for all ' + DIS_OR_DAT_QUESTION_COUNT + ' questions to start.</p>'}
        <div class="host-actions" style="margin-top:0.6rem">
          <button type="button" data-disordat-exit>Return to buzzer mode</button>
        </div>
      </section>
    `;
  }

  const coopActivePanel = isCoopMode(settings);
  const activeTrack = dd.mode === "onePlayTimed"
    ? (coopActivePanel ? dd.activeCoopKey : getTeamTrackKey(dd.activePlayerId, settings, assignments))
    : null;
  const bonusEligiblePanel = isTimed && isDisOrDatBonusEligible(dd);
  const trackRows = (activeTrack ? [activeTrack] : getDisOrDatTracks(settings, assignments, nonController))
    .map(track => {
      const resps = dd.responses[track] || [];
      const correctCount = resps.filter((a, i) => a === dd.answers[i]).length;
      const base = dd.pointsEarned[track] || 0;
      const bonus = bonusEligiblePanel ? (dd.jackBonus[track] || 0) : 0;
      const answered = resps.filter(a => a === "dis" || a === "dat" || a === "both").length;
      const missing = dd.phase === "results" ? (DIS_OR_DAT_QUESTION_COUNT - answered) : 0;
      const penalty = missing * DIS_OR_DAT_CORRECT_POINTS;
      const total = base - penalty + bonus;
      const rep = nonController.find(p => getTeamTrackKey(p.id, settings, assignments) === track) || null;
      const label = coopActivePanel
        ? escapeHtml(getCoopKeyDisplayName(track, nonController))
        : TEAM_COLORS.includes(track)
          ? `Team ${track}` + (rep ? ` <small>(${escapeHtml(getPlayerName(rep))})</small>` : "")
          : escapeHtml(getPlayerName(rep) || track);
      return { track, correctCount, base, bonus, total, label };
    })
    .sort((a, b) => b.total - a.total);

  if (dd.phase === "results") {
    const rows = trackRows.map(({ track, correctCount, base, bonus, label }) => {
      const resps = (getDisOrDat().responses[track] || []);
      const answered = resps.filter(a => a === "dis" || a === "dat" || a === "both").length;
      const missing = DIS_OR_DAT_QUESTION_COUNT - answered;
      const penalty = missing * DIS_OR_DAT_CORRECT_POINTS;
      const total = base - penalty + bonus;
      const missedTxt = missing > 0 ? `, ${missing} missed (-${penalty})` : "";
      return `<li><strong>${label}</strong> — ${correctCount}/${DIS_OR_DAT_QUESTION_COUNT} correct${missedTxt}, ${base} pts${bonusEligiblePanel ? ` + ${bonus} bonus` : ""} = <strong>${total} pts</strong></li>`;
    }).join("");
    return `
      <section class="card host-panel bingo-host-panel">
        <h2>Dis or Dat — Results</h2>
        <ul class="disordat-standings">${rows || '<li class="muted">No players.</li>'}</ul>
        <div class="host-actions">
          <button type="button" class="primary-action" data-disordat-reset>Play Again</button>
          <button type="button" data-disordat-exit>Return to buzzer mode</button>
        </div>
      </section>
    `;
  }

  const progressRows = trackRows.map(({ track, label, correctCount, bonus, total }) => {
    const resps = dd.responses[track] || [];
    const answeredCount = resps.filter(a => a === "dis" || a === "dat" || a === "both").length;
    return `<div><strong>${label}</strong>: ${answeredCount}/${DIS_OR_DAT_QUESTION_COUNT} answered, ${correctCount} correct${bonusEligiblePanel ? `, ${bonus} bonus` : ""} — ${total} pts</div>`;
  }).join("");
  const activePlayer = trackRows.length > 0 && dd.mode === "onePlayTimed" && !coopActivePanel
    ? nonController.find(p => getTeamTrackKey(p.id, settings, assignments) === trackRows[0].track)
    : null;
  const activeLabel = dd.mode === "onePlayTimed" && trackRows.length > 0
    ? (coopActivePanel
        ? `Player: <strong>${escapeHtml(getCoopKeyDisplayName(trackRows[0].track, nonController))}</strong>`
        : TEAM_COLORS.includes(trackRows[0].track)
          ? `Team <strong>${escapeHtml(trackRows[0].track)}</strong>`
          : activePlayer ? `Player: <strong>${escapeHtml(getPlayerName(activePlayer))}</strong>` : "")
    : "";

  const thingsList = dd.questions?.some((s) => String(s || "").trim())
    ? `<ol class="disordat-things">${dd.answers.map((a, i) => {
        const text = getDisOrDatQuestionText(dd, i);
        return `<li>${text ? escapeHtml(text) : `<span class="muted">Thing ${i + 1} (read aloud)</span>`} — <strong>${escapeHtml(a || "?")}</strong></li>`;
      }).join("")}</ol>`
    : "";
  return `
    <section class="card host-panel bingo-host-panel">
      <h2>Dis or Dat — Active</h2>
      <p class="muted">Mode: <strong>${modeLabel}</strong>${activeLabel ? ` — ${activeLabel}` : ""}</p>
      ${isTimed ? `<p style="font-size:1.05rem">Time left: <strong data-disordat-time-left>${formatDisOrDatCs(dd)}</strong></p>` : ""}
      ${!isTimed ? `<p>Question: <strong>${dd.currentQuestion + 1} / ${DIS_OR_DAT_QUESTION_COUNT}</strong></p>${renderDisOrDatQuestionText(dd, dd.currentQuestion)}` : ""}
      ${isTimed ? thingsList : ""}
      <div class="disordat-progress"><h3>Progress</h3>${progressRows || '<p class="muted">No players yet.</p>'}</div>
      ${!isTimed ? (() => {
        const revealed = dd.revealedQuestions || [];
        const currentQ = dd.currentQuestion;
        const isRevealed = revealed.includes(currentQ);
        const btnLabel = isRevealed
          ? getSnark("host.disdat.nextQuestion", "Next Question")
          : getSnark("host.disdat.revealAnswers", "Reveal Answers");
        return `<div class="host-actions" style="margin-top:0.6rem"><button type="button" class="primary-action" data-disordat-next>${btnLabel}</button></div>`;
      })() : ""}
      <div class="host-actions" style="margin-top:0.6rem">
        <button type="button" data-disordat-end>End & Award Points</button>
        <button type="button" data-disordat-exit>Return to buzzer mode</button>
      </div>
    </section>
  `;
}

function renderDisOrDatPlayerPanel(settings, mePlayer) {
  const dd = getDisOrDat();
  if (isCoopMode(settings)) {
    return `<section class="card player-card"><h2>Dis or Dat</h2><p class="muted">${getSnark("player.disdat.coopBlocked", "Dis or Dat is off limits in coopertition mode.")}</p></section>`;
  }
  const isTimed = dd.mode === "onePlayTimed" || dd.mode === "allPlayTimed";
  const isOnePlay = dd.mode === "onePlayTimed";

  if (!dd.active) {
    return `<section class="card player-card"><h2>Dis or Dat</h2><p class="muted">${getSnark("player.disdat.waitingHost", "Waiting for the host to start...")}</p></section>`;
  }

  if (isCoopMode(settings) && !isControllerPlayer() && !isProducer()) {
    return renderCoopDisOrDatPlayerPanel(settings, mePlayer, dd, isTimed, isOnePlay);
  }

  const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
  const isSharedTeam = settings.teamModeEnabled && settings.teamScoringMode === "shared";
  const trackKey = getTeamTrackKey(mePlayer.id, settings, assignments);
  const myTeamColor = getPlayerTeamColor(mePlayer.id, assignments);
  const teamPill = isSharedTeam && myTeamColor ? `<span class="team-pill team-${myTeamColor}">${myTeamColor}</span>` : "";

  if (isOnePlay) {
    const activeTrackKey = getTeamTrackKey(dd.activePlayerId, settings, assignments);
    if (trackKey !== activeTrackKey) {
      if (isSharedTeam && TEAM_COLORS.includes(activeTrackKey)) {
        return `<section class="card player-card"><h2>Dis or Dat</h2><p class="muted">${getSnark("player.disdat.watchTeam", `Team ${activeTrackKey} is playing this round. Sit back and watch!`, { team: activeTrackKey })}</p></section>`;
      }
      const activePlayer = currentParticipants().find(p => p.id === dd.activePlayerId);
      return `<section class="card player-card"><h2>Dis or Dat</h2><p class="muted">${getSnark("player.disdat.watchPlayer", `${activePlayer ? escapeHtml(getPlayerName(activePlayer)) : "A player"} is playing this round. Sit back and watch!`, { player: activePlayer ? escapeHtml(getPlayerName(activePlayer)) : "A player" })}</p></section>`;
    }
  }

  const myResponses = dd.responses[trackKey] || [];
  const bothShown = dd.answers.some(a => a === "both");
  const revealedQuestions = dd.revealedQuestions || [];
  const isHostPaced = dd.mode === "allPlayHostPaced";

  const renderQuestionDiamond = (i) => {
    const q = dd.answers[i];
    const myAnswer = myResponses[i];
    const answered = myAnswer === "dis" || myAnswer === "dat" || myAnswer === "both";
    const isCorrect = answered && myAnswer === q;
    // In host-paced mode, only show correct/incorrect if question has been revealed
    const showResult = !isHostPaced || revealedQuestions.includes(i);
    const btn = (value, pos, label) => {
      const chosen = myAnswer === value;
      const resultCls = answered && showResult ? (isCorrect ? " is-correct" : " is-wrong") : "";
      const chosenCls = chosen ? " is-chosen" : "";
      return `<button type="button" class="disordat-answer-btn ${pos}${resultCls}${chosenCls}" data-disordat-answer data-q="${i}" data-answer="${value}" ${answered ? "disabled" : ""}>${escapeHtml(label)}</button>`;
    };
    return `
      <div class="abxy-diamond disordat-diamond">
        ${btn("dis", "pos-x", dd.disLabel || "Dis")}
        ${btn("dat", "pos-b", dd.datLabel || "Dat")}
        ${bothShown ? btn("both", "pos-a", "Both") : ""}
        <div class="diamond-center disordat-diamond-center">${answered && showResult ? (isCorrect ? "✓" : "✗") : `Q${i + 1}`}</div>
      </div>
    `;
  };

  const answeredCount = myResponses.filter(a => a === "dis" || a === "dat" || a === "both").length;
  const answeredAll = answeredCount >= DIS_OR_DAT_QUESTION_COUNT;
  const revealShowing = isTimed && answeredCount > 0 && now() < disOrDatRevealUntil;
  const currentQ = revealShowing ? answeredCount - 1 : Math.min(answeredCount, DIS_OR_DAT_QUESTION_COUNT - 1);

  const diamond = isTimed
    ? (revealShowing || !answeredAll ? renderQuestionDiamond(currentQ) : "")
    : dd.currentQuestion < DIS_OR_DAT_QUESTION_COUNT ? renderQuestionDiamond(dd.currentQuestion) : "";

  const points = dd.pointsEarned[trackKey] || 0;
  const bonusEligiblePlayer = isTimed && isDisOrDatBonusEligible(dd);
  const bonus = bonusEligiblePlayer ? (dd.jackBonus[trackKey] || 0) : 0;

  let body;
  if (dd.phase === "results") {
    const correctCount = myResponses.filter((a, i) => a === dd.answers[i]).length;
    const answered = myResponses.filter(a => a === "dis" || a === "dat" || a === "both").length;
    const missing = DIS_OR_DAT_QUESTION_COUNT - answered;
    const penalty = missing * DIS_OR_DAT_CORRECT_POINTS;
    const total = points - penalty + bonus;
    const missedTxt = missing > 0 ? `, ${missing} missed (-${penalty})` : "";
    body = `
      <div class="disordat-results">
        <h3>${getSnark("player.disdat.resultsTitle", "Results")}</h3>
        <p class="muted">${getSnark("player.disdat.correctCount", `${correctCount}/${DIS_OR_DAT_QUESTION_COUNT} correct`, { correct: correctCount, total: DIS_OR_DAT_QUESTION_COUNT })}${missedTxt}</p>
        <p>Base: <strong>${points}</strong>${missedTxt ? ` - <strong>${penalty}</strong> missed` : ""}${bonusEligiblePlayer ? ` + Bonus: <strong>${bonus}</strong>` : ""} = <strong>${total}</strong> pts</p>
        ${bonusEligiblePlayer && answeredAll && bonus === 0 ? `<p class="muted">${getSnark("player.disdat.bonusHint", `Finish with ${DIS_OR_DAT_BONUS_MIN_CORRECT}+ correct to claim the time bonus.`, { min: DIS_OR_DAT_BONUS_MIN_CORRECT })}</p>` : ""}
        <p class="muted">${getSnark("player.disdat.waitingHostContinue", "Waiting for the host to continue...")}</p>
      </div>
    `;
  } else {
    body = `
      ${isTimed
        ? `<div class="disordat-timer">${getSnark("player.disdat.timeLeftLabel", "Time left")}: <strong data-disordat-time-left>${formatDisOrDatCs(dd)}</strong></div>
           ${answeredAll && !revealShowing ? "" : `<p class="muted">${getSnark("player.disdat.questionTimed", `Question ${currentQ + 1} of ${DIS_OR_DAT_QUESTION_COUNT}. Answer before the timer ends.`, { current: currentQ + 1, total: DIS_OR_DAT_QUESTION_COUNT })}</p>${renderDisOrDatQuestionText(dd, currentQ)}`}`
        : `<p class="muted">${getSnark("player.disdat.questionHostPaced", `Question ${dd.currentQuestion + 1} of ${DIS_OR_DAT_QUESTION_COUNT}. The host advances when ready.`, { current: dd.currentQuestion + 1, total: DIS_OR_DAT_QUESTION_COUNT })}</p>${renderDisOrDatQuestionText(dd, dd.currentQuestion)}`}
      <div class="disordat-diamond-wrap">${diamond}</div>
      ${answeredAll && isTimed && !revealShowing ? `<p class="disordat-done">${getSnark("player.disdat.allAnswered", "All answered! Wait for results.")}</p>` : ""}
    `;
  }

  return `
    <section class="card player-card disordat-player-card">
      <h2>Dis or Dat ${teamPill}</h2>
      <div class="disordat-labels"><span class="dis">${escapeHtml(dd.disLabel || "Dis")}</span> or <span class="dat">${escapeHtml(dd.datLabel || "Dat")}</span></div>
      ${body}
    </section>
  `;
}

// Coop Dis or Dat player panel. Timed one-play is answered by the picked slot
// only; host-paced is buzz-and-select per slot; timed all-play gives every
// slot its own diamond.
function renderCoopDisOrDatPlayerPanel(settings, mePlayer, dd, isTimed, isOnePlay) {
  const deviceId = mePlayer.id;
  const count = getCoopSlotCount(deviceId);
  const group = getCoopGroupName(deviceId, getPlayerName(mePlayer));
  const head = `<h2>Dis or Dat — ${escapeHtml(group)}</h2>
    <div class="disordat-labels"><span class="dis">${escapeHtml(dd.disLabel || "Dis")}</span> or <span class="dat">${escapeHtml(dd.datLabel || "Dat")}</span></div>`;

  const diamondFor = (slot, q) => {
    const key = getCoopScoreKey(deviceId, slot);
    const myResponses = dd.responses[key] || [];
    const bothShown = dd.answers.some((a) => a === "both");
    const myAnswer = myResponses[q];
    const answered = myAnswer === "dis" || myAnswer === "dat" || myAnswer === "both";
    const isCorrect = answered && myAnswer === dd.answers[q];
    // In host-paced mode, only show correct/incorrect if question has been revealed
    const revealedQuestions = dd.revealedQuestions || [];
    const isHostPaced = dd.mode === "allPlayHostPaced";
    const showResult = !isHostPaced || revealedQuestions.includes(q);
    const btn = (value, pos, label) => {
      const chosen = myAnswer === value;
      const resultCls = answered && showResult ? (isCorrect ? " is-correct" : " is-wrong") : "";
      const chosenCls = chosen ? " is-chosen" : "";
      return `<button type="button" class="disordat-answer-btn ${pos}${resultCls}${chosenCls}" data-disordat-answer data-q="${q}" data-answer="${value}" data-coop-slot="${slot}" ${answered ? "disabled" : ""}>${escapeHtml(label)}</button>`;
    };
    return `
      <div class="abxy-diamond disordat-diamond">
        ${btn("dis", "pos-x", dd.disLabel || "Dis")}
        ${btn("dat", "pos-b", dd.datLabel || "Dat")}
        ${bothShown ? btn("both", "pos-a", "Both") : ""}
        <div class="diamond-center disordat-diamond-center">${answered && showResult ? (isCorrect ? "✓" : "✗") : `Q${q + 1}`}</div>
      </div>`;
  };

  const resultsFor = (slot) => {
    const key = getCoopScoreKey(deviceId, slot);
    const myResponses = dd.responses[key] || [];
    const correctCount = myResponses.filter((a, i) => a === dd.answers[i]).length;
    const answered = myResponses.filter((a) => a === "dis" || a === "dat" || a === "both").length;
    const missing = DIS_OR_DAT_QUESTION_COUNT - answered;
    const points = dd.pointsEarned[key] || 0;
    const bonus = dd.jackBonus[key] || 0;
    const total = points - missing * DIS_OR_DAT_CORRECT_POINTS + bonus;
    return `<div class="coop-slot"><div class="coop-slot-head"><strong>${escapeHtml(getCoopSlotName(deviceId, slot))}</strong></div>
      <p class="muted">${correctCount}/${DIS_OR_DAT_QUESTION_COUNT} correct = <strong>${total}</strong> pts</p></div>`;
  };

  if (dd.phase === "results") {
    const cols = [];
    for (let slot = 0; slot < count; slot++) cols.push(resultsFor(slot));
    return `<section class="card player-card disordat-player-card">${head}
      <h3>${getSnark("player.disdat.resultsTitle", "Results")}</h3>
      <div class="coop-buzz-row coop-buzz-${count}">${cols.join("")}</div>
      <p class="muted">${getSnark("player.disdat.waitingHostContinue", "Waiting for the host to continue...")}</p></section>`;
  }

  if (isOnePlay) {
    const myKeys = [];
    for (let slot = 0; slot < count; slot++) myKeys.push(getCoopScoreKey(deviceId, slot));
    if (!myKeys.includes(dd.activeCoopKey)) {
      const activeLabel = dd.activeCoopKey ? escapeHtml(getCoopKeyDisplayName(dd.activeCoopKey)) : "A player";
      return `<section class="card player-card">${head}<p class="muted">${getSnark("player.disdat.watchPlayer", `${activeLabel} is playing this round. Sit back and watch!`, { player: activeLabel })}</p></section>`;
    }
    const slot = parseCoopScoreKey(dd.activeCoopKey)?.slot ?? 0;
    const key = getCoopScoreKey(deviceId, slot);
    const myResponses = dd.responses[key] || [];
    const answeredCount = myResponses.filter((a) => a === "dis" || a === "dat" || a === "both").length;
    const answeredAll = answeredCount >= DIS_OR_DAT_QUESTION_COUNT;
    const revealShowing = answeredCount > 0 && now() < disOrDatRevealUntil;
    const currentQ = revealShowing ? answeredCount - 1 : Math.min(answeredCount, DIS_OR_DAT_QUESTION_COUNT - 1);
    return `<section class="card player-card disordat-player-card">${head}
      <p class="muted">${escapeHtml(getCoopSlotName(deviceId, slot))} is playing — <span data-disordat-time-left>${formatDisOrDatCs(dd)}</span> left</p>
      <div class="disordat-diamond-wrap">${!answeredAll || revealShowing ? diamondFor(slot, currentQ) : ""}</div>
      ${answeredAll && !revealShowing ? `<p class="disordat-done">${getSnark("player.disdat.allAnswered", "All answered! Wait for results.")}</p>` : ""}</section>`;
  }

  if (!isTimed) {
    // Host-paced buzz-and-select.
    const q = dd.currentQuestion;
    const claims = dd.claims || {};
    const myClaimSlot = (() => {
      for (let slot = 0; slot < count; slot++) {
        if (claims[q] === getCoopScoreKey(deviceId, slot)) return slot;
      }
      return null;
    })();
    if (myClaimSlot !== null) {
      return `<section class="card player-card disordat-player-card">${head}
        <p class="muted">${getSnark("player.disdat.questionHostPaced", `Question ${q + 1} of ${DIS_OR_DAT_QUESTION_COUNT}. The host advances when ready.`, { current: q + 1, total: DIS_OR_DAT_QUESTION_COUNT })}</p>
        <p class="muted">${escapeHtml(getCoopSlotName(deviceId, myClaimSlot))} claimed Q${q + 1} — answer now.</p>
        <div class="disordat-diamond-wrap">${diamondFor(myClaimSlot, q)}</div></section>`;
    }
    if (claims[q]) {
      const claimLabel = escapeHtml(getCoopKeyDisplayName(claims[q]));
      return `<section class="card player-card">${head}<p class="muted">${getSnark("player.disdat.claimedWait", `${claimLabel} claimed this question.`, { player: claimLabel })}</p></section>`;
    }
    const claimBtns = [];
    for (let slot = 0; slot < count; slot++) {
      if (isCoopSlotMuted(settings, deviceId, slot)) continue;
      claimBtns.push(`<button type="button" class="bingo-buzz-btn" data-disordat-claim data-q="${q}" data-coop-slot="${slot}">${escapeHtml(getCoopSlotName(deviceId, slot))} <kbd>${getCoopKeyHint(slot, count, settings.optionCount)}</kbd></button>`);
    }
    return `<section class="card player-card disordat-player-card">${head}
      <p class="muted">${getSnark("player.disdat.claimPrompt", "Question {current}: buzz in to claim it!", { current: q + 1 })}</p>
      <div class="coop-buzz-row coop-buzz-${count}">${claimBtns.map((b) => `<div class="coop-slot">${b}</div>`).join("")}</div></section>`;
  }

  // Timed all-play: every slot answers its own track.
  const cols = [];
  for (let slot = 0; slot < count; slot++) {
    const key = getCoopScoreKey(deviceId, slot);
    const myResponses = dd.responses[key] || [];
    const answeredCount = myResponses.filter((a) => a === "dis" || a === "dat" || a === "both").length;
    const answeredAll = answeredCount >= DIS_OR_DAT_QUESTION_COUNT;
    const revealShowing = answeredCount > 0 && now() < disOrDatRevealUntil;
    const currentQ = revealShowing ? answeredCount - 1 : Math.min(answeredCount, DIS_OR_DAT_QUESTION_COUNT - 1);
    cols.push(`<div class="coop-slot"><div class="coop-slot-head"><strong>${escapeHtml(getCoopSlotName(deviceId, slot))}</strong><kbd>${getCoopKeyHint(slot, count, settings.optionCount)}</kbd></div>
      <div class="disordat-diamond-wrap">${!answeredAll || revealShowing ? diamondFor(slot, currentQ) : `<p class="disordat-done">${getSnark("player.disdat.allAnswered", "All answered! Wait for results.")}</p>`}</div></div>`);
  }
  return `<section class="card player-card disordat-player-card">${head}
    <div class="disordat-timer">${getSnark("player.disdat.timeLeftLabel", "Time left")}: <strong data-disordat-time-left>${formatDisOrDatCs(dd)}</strong></div>
    <div class="coop-buzz-row coop-buzz-${count}">${cols.join("")}</div></section>`;
}

function renderDisOrDatAudienceDisplay(settings, players) {
  const dd = getDisOrDat();
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const participants = players.filter(p => p.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(p.id)));
  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, controllerId);
  const isSharedTeam = settings.teamModeEnabled && settings.teamScoringMode === "shared";
  const isTimed = dd.mode === "onePlayTimed" || dd.mode === "allPlayTimed";
  const modeLabel = {
    onePlayTimed: getSnark("audience.disdat.modeOnePlay", "One Play — Timed"),
    allPlayTimed: getSnark("audience.disdat.modeAllPlay", "All Play — Timed"),
    allPlayHostPaced: getSnark("audience.disdat.modeHostPaced", "All Play — Host Paced"),
  }[dd.mode] || "Dis or Dat";

  if (!dd.active) {
    return `
      <main class="layout audience-layout" data-disordat-active="true" data-round-status="idle">
        <header class="hero audience-hero">
          <div class="audience-hero-main"><p class="prejoin-kicker">Audience display · <span class="audience-pill audience-pill-minigame">Dis or Dat</span></p><h1 class="audience-title">Dis or Dat</h1><p class="muted">${getSnark("audience.disdat.waitingGame", "Waiting for the game to start...")}</p></div>
        </header>
      </main>`;
  }

  const coopActiveAud = isCoopMode(settings);
  const activeTrack = dd.mode === "onePlayTimed"
    ? (coopActiveAud ? dd.activeCoopKey : getTeamTrackKey(dd.activePlayerId, settings, assignments))
    : null;
  const bonusEligibleAud = isTimed && isDisOrDatBonusEligible(dd);
  const tracks = (activeTrack ? [activeTrack] : coopActiveAud ? getDisOrDatTracks(settings, assignments, participants) : [...new Set(participants.map(p => getTeamTrackKey(p.id, settings, assignments)).filter(Boolean))])
    .map(track => {
      const resps = dd.responses[track] || [];
      const correctCount = resps.filter((a, i) => a === dd.answers[i]).length;
      const answered = resps.filter(a => a === "dis" || a === "dat" || a === "both").length;
      const missing = dd.phase === "results" ? (DIS_OR_DAT_QUESTION_COUNT - answered) : 0;
      const penalty = missing * DIS_OR_DAT_CORRECT_POINTS;
      const base = dd.pointsEarned[track] || 0;
      const bonus = bonusEligibleAud ? (dd.jackBonus[track] || 0) : 0;
      const total = base - penalty + bonus;
      const rep = participants.find(p => getTeamTrackKey(p.id, settings, assignments) === track) || null;
      const label = coopActiveAud
        ? escapeHtml(getCoopKeyDisplayName(track, participants))
        : TEAM_COLORS.includes(track)
          ? `Team ${track}` + (rep ? ` <small>(${escapeHtml(getPlayerName(rep))})</small>` : "")
          : escapeHtml(getPlayerName(rep) || track);
      return { track, correctCount, total, label, missing, penalty };
    })
    .sort((a, b) => b.total - a.total);
  const standings = tracks.map(({ correctCount, total, label, missing }, idx) => {
    const missTxt = missing > 0 ? `, ${missing} missed` : "";
    const pct = Math.min(100, Math.round((correctCount / DIS_OR_DAT_QUESTION_COUNT) * 100));
    const medal = idx < 3 ? getRankBadgeHtml(idx + 1) : "";
    const rank = medal ? `<span class="standings-rank">${medal}</span>` : `<span class="standings-rank">${idx + 1}.</span>`;
    return `<li>${rank}<strong>${label}</strong> — ${correctCount}/${DIS_OR_DAT_QUESTION_COUNT}${missTxt} — <span class="standings-score">${total} pts</span><div class="audience-progress" aria-hidden="true"><span style="width:${pct}%"></span></div></li>`;
  }).join("");

  const timerHtml = isTimed && dd.phase === "playing"
    ? `<div class="audience-timer-row"><span class="audience-timer-label">${getSnark("audience.disdat.timeLeftLabel", "Time left")}</span><span class="audience-timer"><strong data-disordat-time-left>${formatDisOrDatCs(dd)}</strong></span></div>`
    : "";
  // Timed modes previously hid the question — projection needs it visible.
  const questionHtml = dd.phase === "playing"
    ? `<div class="disordat-audience-question"><h2>${getSnark("audience.disdat.audienceQuestionTitle", `Question ${dd.currentQuestion + 1}`, { number: dd.currentQuestion + 1 })}</h2>${renderDisOrDatQuestionText(dd, dd.currentQuestion)}<p>${escapeHtml(dd.disLabel || "Dis")} or ${escapeHtml(dd.datLabel || "Dat")}?</p></div>`
    : "";

  return `
    <main class="layout audience-layout" data-disordat-active="true" data-round-status="open">
      <header class="hero audience-hero">
        <div class="audience-hero-main"><p class="prejoin-kicker">Audience display · <span class="audience-pill audience-pill-minigame">Dis or Dat</span></p><h1 class="audience-title">Dis or Dat</h1><p class="muted">${getSnark("audience.misc.roomPrefix", `Room ${getRoomCode() || "..."}`, { code: getRoomCode() || "..." })}</p></div>
      </header>
      ${timerHtml}
      ${questionHtml}
      <section class="card audience-card audience-primary"><div class="audience-standings-head"><h2>${getSnark("audience.disdat.finalStandings", dd.phase === "results" ? "Final Standings" : "Standings")}</h2><span class="audience-standings-mode">${modeLabel}</span></div><ul class="bingo-standings audience-standings-big">${standings || `<li class='muted'>${getSnark("shared.bingo.noPlayersYet", "No players yet.")}</li>`}</ul></section>
    </main>`;
}

// =============================================================================
// Four-Way — host / player / audience panels
// =============================================================================
function renderFourwayPlayerPanel(settings, mePlayer) {
  const fw = getFourway();
  if (isCoopMode(settings)) {
    return `<section class="card player-card"><h2>4-Way</h2><p class="muted">${getSnark("player.fourway.coopBlocked", "4-Way is off limits in coopertition mode.")}</p></section>`;
  }
  if (!fw.active) {
    return `<section class="card player-card"><h2>4-Way</h2><p class="muted">${getSnark("player.fourway.waitingHost", "Waiting for the host to start...")}</p></section>`;
  }

  const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
  const isSharedTeam = settings.teamModeEnabled && settings.teamScoringMode === "shared";
  const trackKey = getTeamTrackKey(mePlayer.id, settings, assignments);
  const myTeamColor = getPlayerTeamColor(mePlayer.id, assignments);
  const teamPill = isSharedTeam && myTeamColor ? `<span class="team-pill team-${myTeamColor}">${myTeamColor}</span>` : "";
  const isTimed = fw.mode === "timed";
  const myResponses = fw.responses[trackKey] || {};
  const optionsFor = (roundData) => [...fw.fixedOptions, roundData?.rotatingOption || ""];
  const timerHtml = isTimed && fw.phase === "playing"
    ? `<div class="fourway-timer">${getSnark("player.fourway.timeLeftLabel", "Time left")}: <strong data-fourway-time-left>${(() => {
      const cs = getFourwayTimeLeftCs(fw);
      return cs === null ? getSnark("player.fourway.noTimerLabel", "No timer") : `${formatSeconds(cs)}s`;
    })()}</strong></div>`
    : "";

  const renderOptions = (roundIndex, roundData, selected, { reveal = false, disabled = false } = {}) => {
    const opts = optionsFor(roundData);
    const correct = new Set(roundData?.correct || []);
    return opts.map((label, i) => {
      const chosen = selected.includes(i);
      const isCorrect = correct.has(i);
      let cls = "fourway-option-toggle";
      if (chosen) cls += " is-chosen";
      if (reveal) {
        if (isCorrect && chosen) cls += " is-correct";
        else if (isCorrect) cls += " is-missed";
        else if (chosen) cls += " is-wrong";
      }
      const dis = disabled ? " disabled" : "";
      return `<button type="button" class="${cls}" data-fourway-answer data-option="${i}" data-round="${roundIndex}"${dis}>${escapeHtml(label)}</button>`;
    }).join("");
  };

  if (fw.phase === "results") {
    const lastRound = isTimed ? fw.rounds.length - 1 : Math.min(fw.currentRound, fw.rounds.length - 1);
    const total = Number(fw.pointsEarned[trackKey] || 0);
    const rows = [];
    for (let r = 0; r <= lastRound; r++) {
      const roundData = fw.rounds[r] || {};
      const sel = myResponses[r];
      const rp = sel === undefined ? (isTimed ? fourwayMissedRoundPoints(roundData, fw.penaltyPoints) : 0) : fourwayRoundPoints(roundData, sel, fw.correctPoints, fw.penaltyPoints);
      const opts = optionsFor(roundData);
      const correct = new Set(roundData?.correct || []);
      const chips = opts.map((label, i) => {
        const chosen = (sel || []).includes(i);
        const isCorrect = correct.has(i);
        let cls = "fourway-result-chip";
        if (isCorrect && chosen) cls += " correct-chosen";
        else if (isCorrect) cls += " correct-missed";
        else if (chosen) cls += " wrong-chosen";
        const mark = isCorrect ? "✓" : chosen ? "✗" : "";
        return `<span class="${cls}">${escapeHtml(label)}${mark ? ` <span class="fourway-result-mark">${mark}</span>` : ""}</span>`;
      }).join("");
      rows.push(`
        <li class="fourway-result-round">
          <div class="fourway-result-head"><strong>Round ${r + 1}</strong><span class="muted">${escapeHtml(roundData?.category || "")}</span><span class="fourway-result-delta ${rp >= 0 ? "is-pos" : "is-neg"}">${rp >= 0 ? "+" : ""}${rp}</span></div>
          <div class="fourway-result-chips">${chips}</div>
        </li>`);
    }
    return `
      <section class="card player-card fourway-player-card">
        <h2>4-Way ${teamPill}</h2>
        <div class="fourway-results">
          <h3>${getSnark("player.fourway.resultsTitle", "Results")}</h3>
          <p class="fourway-total">${getSnark("player.fourway.totalLabel", "Total")}: <strong>${total}</strong> pts</p>
          <ul class="fourway-result-list">${rows.join("") || `<li class='muted'>No rounds played.</li>`}</ul>
          <p class="muted">${getSnark("player.fourway.waitingHostContinue", "Waiting for the host to continue...")}</p>
        </div>
      </section>`;
  }

  const head = `<h2>4-Way ${teamPill}</h2>${timerHtml}`;

  if (isTimed) {
    const playerRound = getFourwayTrackRound(fw, trackKey);
    const scoredSoFar = Number(fw.pointsEarned[trackKey] || 0);
    if (playerRound >= fw.rounds.length) {
      return `
        <section class="card player-card fourway-player-card">
          ${head}
          <div class="fourway-done-block">
            <p class="fourway-done">${getSnark("player.fourway.allRoundsDone", "All rounds submitted!")}</p>
            <p class="muted">${getSnark("player.fourway.waitingResults", "Waiting for the timer or the other players to finish...")}</p>
            <p>${getSnark("player.fourway.scoreSoFar", "Score so far")}: <strong>${scoredSoFar}</strong> pts</p>
          </div>
        </section>`;
    }
    const roundData = fw.rounds[playerRound] || {};
    const localSel = getFourwayLocalSelection(trackKey, playerRound);
    let lastResult = "";
    if (playerRound > 0 && myResponses[playerRound - 1] !== undefined) {
      const prev = fw.rounds[playerRound - 1];
      const prevPts = fourwayRoundPoints(prev, myResponses[playerRound - 1], fw.correctPoints, fw.penaltyPoints);
      lastResult = `<p class="fourway-last-result">${getSnark("player.fourway.lastRound", "Last round")}: <strong>${prevPts >= 0 ? "+" : ""}${prevPts}</strong> pts</p>`;
    }
    return `
      <section class="card player-card fourway-player-card">
        ${head}
        <p class="fourway-progress">${getSnark("player.fourway.roundPrompt", "Round {current} of {total}: {category}", { current: playerRound + 1, total: fw.rounds.length, category: roundData?.category || "" })}</p>
        <div class="fourway-options">
          ${renderOptions(playerRound, roundData, localSel)}
        </div>
        ${lastResult}
        <button type="button" class="primary-action fourway-submit" data-fourway-submit data-round="${playerRound}" ${localSel.length ? "" : "disabled"}>${getSnark("player.fourway.submitButton", "Submit")}</button>
        ${localSel.length ? "" : `<p class="setting-helper">${getSnark("player.fourway.pickAtLeastOne", "Pick at least one option.")}</p>`}
      </section>`;
  }

  // Host-paced: one shared round at a time.
  const roundData = fw.rounds[fw.currentRound] || {};
  const sel = myResponses[fw.currentRound];
  const answered = sel !== undefined;
  const revealed = Boolean(fw.roundRevealed);
  const progress = getSnark("player.fourway.roundPrompt", "Round {current} of {total}: {category}", { current: fw.currentRound + 1, total: fw.rounds.length, category: roundData?.category || "" });

  if (answered || revealed) {
    const roundPts = answered ? fourwayRoundPoints(roundData, sel, fw.correctPoints, fw.penaltyPoints) : fourwayMissedRoundPoints(roundData, fw.penaltyPoints);
    const status = answered
      ? `<p class="fourway-done">${revealed
        ? `${getSnark("player.fourway.roundScore", "Round score")}: <strong>${roundPts >= 0 ? "+" : ""}${roundPts}</strong> pts`
        : getSnark("player.fourway.submittedWaitingReveal", "Submitted! Waiting for the host to reveal the round...")}</p>`
      : `<p class="fourway-done is-missed">${getSnark("player.fourway.didNotAnswer", "You didn't answer this round.")}</p>`;
    return `
      <section class="card player-card fourway-player-card">
        ${head}
        <p class="fourway-progress">${progress}</p>
        <div class="fourway-options">
          ${renderOptions(fw.currentRound, roundData, sel || [], { reveal: revealed, disabled: true })}
        </div>
        ${status}
        ${revealed ? `<p class="muted">${getSnark("player.fourway.waitingHostContinue", "Waiting for the host to continue...")}</p>` : ""}
      </section>`;
  }

  const localSel = getFourwayLocalSelection(trackKey, fw.currentRound);
  return `
    <section class="card player-card fourway-player-card">
      ${head}
      <p class="fourway-progress">${progress}</p>
      <div class="fourway-options">
        ${renderOptions(fw.currentRound, roundData, localSel)}
      </div>
      <button type="button" class="primary-action fourway-submit" data-fourway-submit data-round="${fw.currentRound}" ${localSel.length ? "" : "disabled"}>${getSnark("player.fourway.submitButton", "Submit")}</button>
      ${localSel.length ? "" : `<p class="setting-helper">${getSnark("player.fourway.pickAtLeastOne", "Pick at least one option.")}</p>`}
    </section>`;
}

function renderFourwayAudienceDisplay(settings, players) {
  const fw = getFourway();
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const participants = players.filter(p => p.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(p.id)));
  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, controllerId);

  if (!fw.active) {
    return `
      <main class="layout audience-layout" data-fourway-active="true" data-round-status="idle">
        <header class="hero audience-hero">
          <div class="audience-hero-main"><p class="prejoin-kicker">Audience display · <span class="audience-pill audience-pill-minigame">4-Way</span></p><h1 class="audience-title">4-Way</h1><p class="muted">${getSnark("audience.fourway.waitingGame", "Waiting for the game to start...")}</p></div>
        </header>
      </main>`;
  }

  const isTimed = fw.mode === "timed";
  const revealed = Boolean(fw.roundRevealed);
  const totalRounds = fw.rounds.length;
  const tracks = getFourwayTracks(settings, assignments, participants);

  const standings = tracks.map(track => {
    const trackResponses = fw.responses[track] || {};
    const trackPoints = Number(fw.pointsEarned[track] || 0);
    const answeredCount = Math.min(getFourwayTrackRound(fw, track), totalRounds);
    const currentAnswered = trackResponses[fw.currentRound] !== undefined;
    return {
      track,
      points: trackPoints,
      label: fourwayTrackLabel(track, participants, settings, assignments),
      answeredCount,
      currentAnswered,
    };
  }).sort((a, b) => b.points - a.points);

  const standingsHtml = standings.map(({ points, label, answeredCount, currentAnswered }, idx) => {
    const medal = idx < 3 ? getRankBadgeHtml(idx + 1) : "";
    const rank = medal ? `<span class="standings-rank">${medal}</span>` : `<span class="standings-rank">${idx + 1}.</span>`;
    const progress = isTimed
      ? `<span class="fourway-standings-progress">${answeredCount}/${totalRounds}</span>`
      : (currentAnswered ? `<span class="fourway-standings-check" title="answered">✓</span>` : `<span class="fourway-standings-check is-waiting">…</span>`);
    return `<li>${rank}<strong>${label}</strong> ${progress} <span class="standings-score">${points} pts</span></li>`;
  }).join("");

  const timerHtml = isTimed && fw.phase === "playing"
    ? `<div class="audience-timer-row"><span class="audience-timer-label">${getSnark("audience.fourway.timeLeftLabel", "Time left")}</span><span class="audience-timer"><strong data-fourway-time-left>${(() => {
      const cs = getFourwayTimeLeftCs(fw);
      return cs === null ? getSnark("audience.fourway.noTimerLabel", "No timer") : `${formatSeconds(cs)}s`;
    })()}</strong></span></div>`
    : "";

  let roundHtml = "";
  if (fw.phase === "playing") {
    if (isTimed) {
      roundHtml = `<div class="fourway-audience-question fourway-audience-race">
        <p class="audience-pill audience-pill-minigame">${getSnark("audience.fourway.racePill", "Race")}</p>
        <h2>${getSnark("audience.fourway.raceTitle", "All players answering at their own pace")}</h2>
        <p class="muted">${getSnark("audience.fourway.raceHint", "Each player advances to the next round when they submit. The shared timer ends the game.")}</p>
      </div>`;
    } else {
      const roundData = fw.rounds[fw.currentRound] || {};
      const options = [...fw.fixedOptions, roundData?.rotatingOption || ""];
      roundHtml = `<div class="fourway-audience-question">
        <h2>${getSnark("audience.fourway.questionTitle", "Round {current} of {total}", { current: fw.currentRound + 1, total: totalRounds })}</h2>
        <p class="fourway-category">${escapeHtml(roundData?.category || "")}</p>
        <div class="fourway-options-audience">${options.map((opt, i) => {
          const isCorrect = revealed && roundData?.correct?.includes(i);
          return `<span class="fourway-option-audience ${isCorrect ? "correct" : ""}">${escapeHtml(opt)}</span>`;
        }).join("")}</div>
        ${revealed ? `<p class="fourway-audience-reveal">${getSnark("audience.fourway.revealed", "Answers revealed")}</p>` : ""}
      </div>`;
    }
  }

  const resultsHtml = fw.phase === "results"
    ? `<section class="card audience-card audience-primary"><div class="audience-standings-head"><h2>${getSnark("audience.fourway.finalStandings", "Final Standings")}</h2></div><ul class="bingo-standings audience-standings-big">${standingsHtml || `<li class='muted'>${getSnark("shared.bingo.noPlayersYet", "No players yet.")}</li>`}</ul></section>`
    : `<section class="card audience-card audience-primary"><div class="audience-standings-head"><h2>${getSnark("audience.fourway.standings", "Standings")}</h2></div><ul class="bingo-standings audience-standings-big">${standingsHtml || `<li class='muted'>${getSnark("shared.bingo.noPlayersYet", "No players yet.")}</li>`}</ul></section>`;

  return `
    <main class="layout audience-layout" data-fourway-active="true" data-round-status="${fw.phase === "results" ? "closed" : "open"}">
      <header class="hero audience-hero">
        <div class="audience-hero-main"><p class="prejoin-kicker">Audience display · <span class="audience-pill audience-pill-minigame">4-Way</span></p><h1 class="audience-title">4-Way</h1><p class="muted">${getSnark("audience.misc.roomPrefix", `Room ${getRoomCode() || "..."}`, { code: getRoomCode() || "..." })}</p></div>
      </header>
      ${timerHtml}
      ${roundHtml}
      ${resultsHtml}
    </main>
  `;
}

function renderFourwayHostPanel(settings, players) {
  if (!isHost()) return `<section class="card host-panel"><p>Producers cannot control 4-Way. The host must manage it.</p></section>`;
  const fw = getFourway();
  const controllerId = getControllerId();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, controllerId);
  const liveTracks = getFourwayTracks(settings, assignments, players);
  const totalRounds = fw.rounds.length;
  const isTimed = fw.mode === "timed";

  if (!fw.active) {
    const fixedOpts = fw.fixedOptions.map((o, i) => `<li><span class="fourway-setup-num">${i + 1}</span>${escapeHtml(o || "—")}</li>`).join("");
    const roundsHtml = fw.rounds.map((r, i) => {
      const opts = [...fw.fixedOptions, r.rotatingOption || ""];
      const correct = (r.correct || []).map(c => opts[c]).filter(Boolean);
      return `
        <li class="fourway-setup-round">
          <div class="fourway-setup-round-head"><strong>Round ${i + 1}</strong><span class="muted">${escapeHtml(r.category || "—")}</span></div>
          <div class="fourway-setup-round-opts">${opts.map((opt, oi) => `<span class="fourway-setup-opt${(r.correct || []).includes(oi) ? " is-correct" : ""}">${escapeHtml(opt || "—")}</span>`).join("")}</div>
          <div class="muted fourway-setup-answer">${getSnark("host.fourway.correctLabel", "Correct")}: ${escapeHtml(correct.join(", ") || "—")}</div>
        </li>`;
    }).join("");
    const secondsOptions = FOURWAY_TIMED_OPTIONS.map(sec =>
      `<option value="${sec}" ${Number(fw.timedSeconds) === sec ? "selected" : ""}>${sec === 0 ? getSnark("host.fourway.noTimerOption", "No timer") : `${sec}s`}</option>`
    ).join("");
    const noRounds = !fw.fixedOptions.length || !fw.rounds.length;
    return `
      <section class="card host-panel fourway-host-panel">
        <h2>4-Way Setup</h2>
        <p class="muted">3 fixed options + 1 rotating per round. Players pick which apply. +${normalizeFourwayPoints(fw.correctPoints, FOURWAY_CORRECT_POINTS, 1)} per correct box, −${normalizeFourwayPoints(fw.penaltyPoints, FOURWAY_INCORRECT_PENALTY, 0)} per wrong box.</p>
        <div class="fourway-setup-fixed-options">
          <h3>${getSnark("host.fourway.fixedOptionsTitle", "Fixed options")}</h3>
          <ol class="fourway-setup-fixed-list">${fixedOpts || "<li class='muted'>None configured.</li>"}</ol>
        </div>
        <div class="fourway-setup-rounds">
          <h3>${getSnark("host.fourway.roundsTitle", "Rounds")}</h3>
          <ul class="fourway-setup-round-list">${roundsHtml || "<li class='muted'>No rounds configured.</li>"}</ul>
        </div>
        <label class="fourway-timed-label">${getSnark("host.fourway.timedSecondsLabel", "Timed mode length")}
          <select data-fourway-timed-seconds>${secondsOptions}</select>
        </label>
        <div class="host-actions fourway-start-actions">
          <button type="button" class="primary-action" data-fourway-start="timed" ${noRounds ? "disabled" : ""}>${getSnark("host.fourway.startTimed", "Start Timed")}</button>
          <button type="button" class="primary-action" data-fourway-start="hostPaced" ${noRounds ? "disabled" : ""}>${getSnark("host.fourway.startHostPaced", "Start Host-Paced")}</button>
        </div>
        <div class="host-actions">
          <button type="button" data-fourway-exit>Return to buzzer mode</button>
        </div>
      </section>
    `;
  }

  const startTracks = Array.isArray(fw.trackKeys) && fw.trackKeys.length ? fw.trackKeys : liveTracks;
  const trackKeys = [...new Set([...startTracks, ...liveTracks])];
  const currentRoundData = fw.rounds[fw.currentRound] || {};
  const revealed = Boolean(fw.roundRevealed) || fw.phase === "results";

  const trackRows = trackKeys.map(track => {
    const trackResponses = fw.responses[track] || {};
    const answeredCount = Math.min(getFourwayTrackRound(fw, track), totalRounds);
    const currentAnswered = trackResponses[fw.currentRound] !== undefined;
    const points = Number(fw.pointsEarned[track] || 0);
    return {
      track,
      points,
      label: fourwayTrackLabel(track, players, settings, assignments),
      answeredCount,
      currentAnswered,
      currentSel: Array.isArray(trackResponses[fw.currentRound]) ? trackResponses[fw.currentRound] : [],
    };
  }).sort((a, b) => b.points - a.points);

  const trackRowsHtml = trackRows.map(({ points, label, answeredCount, currentAnswered, currentSel }) => {
    let status;
    if (fw.phase === "results" || revealed) {
      const roundPts = currentAnswered ? fourwayRoundPoints(currentRoundData, currentSel, fw.correctPoints, fw.penaltyPoints) : fourwayMissedRoundPoints(currentRoundData, fw.penaltyPoints);
      status = `<span class="fourway-host-status ${roundPts >= 0 ? "is-pos" : "is-neg"}">${roundPts >= 0 ? "+" : ""}${roundPts}</span>`;
    } else if (isTimed) {
      status = `<span class="fourway-host-progress">${answeredCount}/${totalRounds}</span>`;
    } else {
      status = currentAnswered
        ? `<span class="fourway-host-progress is-done">${getSnark("host.fourway.answered", "Answered")}</span>`
        : `<span class="fourway-host-progress is-waiting">${getSnark("host.fourway.waiting", "Waiting")}</span>`;
    }
    return `<li>${status}<strong>${label}</strong> <span class="standings-score">${points} pts</span></li>`;
  }).join("");

  if (fw.phase === "results") {
    return `
      <section class="card host-panel fourway-host-panel">
        <h2>4-Way — ${getSnark("host.fourway.resultsTitle", "Results")}</h2>
        <p class="muted">${getSnark("host.fourway.resultsSummary", "Rounds complete: {total}", { total: totalRounds })}</p>
        <ul class="fourway-standings">${trackRowsHtml || `<li class='muted'>${getSnark("shared.bingo.noPlayersYet", "No players yet.")}</li>`}</ul>
        <div class="host-actions">
          <button type="button" data-fourway-reset>${getSnark("host.fourway.resetButton", "Reset 4-Way")}</button>
          <button type="button" data-fourway-exit>Return to buzzer mode</button>
        </div>
      </section>
    `;
  }

  const timerHtml = isTimed
    ? `<div class="fourway-timer">${getSnark("host.fourway.timeLeftLabel", "Time left")}: <strong data-fourway-time-left>${(() => {
        const cs = getFourwayTimeLeftCs(fw);
        return cs === null ? getSnark("host.fourway.noTimerLabel", "No timer") : `${formatSeconds(cs)}s`;
      })()}</strong></div>`
    : "";

  if (isTimed) {
    const finishedCount = trackRows.filter(t => t.answeredCount >= totalRounds).length;
    return `
      <section class="card host-panel fourway-host-panel">
        <h2>4-Way — ${getSnark("host.fourway.timedTitle", "Timed")}</h2>
        <p class="muted">${getSnark("host.fourway.timedHint", "Players answer all rounds at their own pace. The shared timer ends the game.")}</p>
        ${timerHtml}
        <p class="fourway-progress">${getSnark("host.fourway.finishedCount", "{done} of {total} finished all rounds", { done: finishedCount, total: trackRows.length })}</p>
        <ul class="fourway-standings">${trackRowsHtml || `<li class='muted'>${getSnark("shared.bingo.noPlayersYet", "No players yet.")}</li>`}</ul>
        <div class="host-actions">
          <button type="button" class="primary-action" data-fourway-end>${getSnark("host.fourway.endNow", "End 4-Way now")}</button>
          <button type="button" data-fourway-exit>Return to buzzer mode</button>
        </div>
      </section>
    `;
  }

  const options = [...fw.fixedOptions, currentRoundData.rotatingOption || ""];
  const optionsHtml = options.map((opt, i) => {
    const isCorrect = revealed && (currentRoundData.correct || []).includes(i);
    return `<span class="fourway-option-live${isCorrect ? " is-correct" : ""}">${escapeHtml(opt || "—")}</span>`;
  }).join("");
  const canNext = fw.currentRound + 1 < totalRounds;
  return `
    <section class="card host-panel fourway-host-panel">
      <h2>4-Way — ${getSnark("host.fourway.hostPacedTitle", "Host-Paced")}</h2>
      <p class="fourway-progress">${getSnark("host.fourway.roundProgress", "Round {current} of {total}: {category}", { current: fw.currentRound + 1, total: totalRounds, category: currentRoundData.category || "" })}</p>
      <div class="fourway-options-live">${optionsHtml}</div>
      ${revealed
        ? `<p class="fourway-audience-reveal">${getSnark("host.fourway.revealed", "Answers revealed")}</p>`
        : `<p class="muted">${getSnark("host.fourway.waitingSubmit", "Waiting for players to submit, then reveal.")}</p>`}
      <ul class="fourway-standings">${trackRowsHtml || `<li class='muted'>${getSnark("shared.bingo.noPlayersYet", "No players yet.")}</li>`}</ul>
      <div class="host-actions">
        ${revealed
          ? (canNext
            ? `<button type="button" class="primary-action" data-fourway-next>${getSnark("host.fourway.nextRound", "Next Round")}</button>`
            : `<button type="button" class="primary-action" data-fourway-end>${getSnark("host.fourway.showResults", "Show Results")}</button>`)
          : `<button type="button" class="primary-action" data-fourway-reveal>${getSnark("host.fourway.revealButton", "Reveal Answers")}</button>`}
        <button type="button" data-fourway-end>${getSnark("host.fourway.endNow", "End 4-Way now")}</button>
        <button type="button" data-fourway-exit>Return to buzzer mode</button>
      </div>
    </section>
  `;
}

// =============================================================================
// Quixort — host / player / audience panels
// =============================================================================
function quixortTrackLabel(track, participants, assignments) {
  if (TEAM_COLORS.includes(track)) {
    const rep = participants.find((p) => getTeamTrackKey(p.id, getSettings(), assignments) === track) || null;
    return `Team ${track}` + (rep ? ` <small>(${escapeHtml(getPlayerName(rep))})</small>` : "");
  }
  const p = participants.find((pp) => pp.id === track);
  return escapeHtml(p ? getPlayerName(p) : track);
}
function renderQuixortHostPanel(settings, players) {
  if (!hasHostPrivileges()) return `<section class="card host-panel"><p>Producers cannot control Quixort. The host must manage it.</p></section>`;
  const qx = getQuixort();
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const participants = players.filter((p) => p.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(p.id)));
  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, controllerId);
  const multOpts = Array.from({ length: QUIXORT_MAX_MULT }, (_, i) => i + 1).map((m) => `<option value="${m}" ${normalizeQuixortMultiplier(qx.multiplier) === m ? "selected" : ""}>${m}x</option>`).join("");
  const blockOpts = QUIXORT_BLOCK_SECONDS_OPTIONS.map((s) => `<option value="${s}" ${normalizeQuixortBlockSec(qx.blockSec) === s ? "selected" : ""}>${s === 0 ? "No timer" : `${s}s`}</option>`).join("");
  if (!qx.active) {
    const items = Array.from({ length: QUIXORT_MAX_ITEMS }, (_, i) => String(qx.items?.[i] ?? ""));
    const trash = Array.from({ length: QUIXORT_MAX_TRASH }, (_, i) => String(qx.trash?.[i] ?? ""));
    const filledItems = items.map((s) => String(s || "").trim()).filter(Boolean);
    const filledTrash = trash.map((s) => String(s || "").trim()).filter(Boolean);
    const setupError = validateQuixortSetup({ ...qx, items, trash });
    const deckLen = filledItems.length + filledTrash.length;
    const setupBlockSec = normalizeQuixortBlockSec(qx.blockSec);
    const estimate = setupBlockSec > 0 ? formatQuixortEstimate(deckLen * setupBlockSec) : getSnark("player.quixort.noTimerEstimate", "untimed");
    const itemInputs = items.map((val, i) => `
      <label class="quixort-entry-label">${i + 1} (correct order)
        <input type="text" id="quixort-item-${i}" data-quixort-item="${i}" maxlength="${QUIXORT_MAX_TEXT}" value="${escapeHtml(val)}" placeholder="Item ${i + 1}" />
      </label>`).join("");
    const trashInputs = trash.map((val, i) => `
      <label class="quixort-entry-label">Trash ${i + 1} (optional)
        <input type="text" id="quixort-trash-${i}" data-quixort-trash="${i}" maxlength="${QUIXORT_MAX_TEXT}" value="${escapeHtml(val)}" placeholder="Trash ${i + 1}" />
      </label>`).join("");
    const eligible = getEligibleQuixortTracks(settings, assignments, participants);
    const setupPairN = filledItems.length;
    const setupPairs = (setupPairN * (setupPairN - 1)) / 2;
    const setupW = quixortPairWeightForCount(setupPairN);
    const setupMult = normalizeQuixortMultiplier(qx.multiplier);
    const setupConcrete = setupPairN >= 2
      ? getSnark("player.quixort.setupConcrete", `This list: each ordered pair is worth ${setupW} pts (${setupPairs} pairs — a perfect order scores ${setupPairN * QUIXORT_POINTS_EXACT}), each trash kept +250, each misclass −500, all-trash bonus +${QUIXORT_BONUS_TRASH_ALL} (needs 2+ trash blocks), clean-run bonus +${QUIXORT_BONUS_CLEAN}, all × ${setupMult} multiplier.`, { w: setupW, pairs: setupPairs, perfect: setupPairN * QUIXORT_POINTS_EXACT, bonus: QUIXORT_BONUS_CLEAN, mult: setupMult })
      : "";
    return `
      <section class="card host-panel bingo-host-panel">
        <h2>Quixort Setup</h2>
        <p class="muted">Enter the items in correct order (${QUIXORT_MIN_ITEMS}-${QUIXORT_MAX_ITEMS} required) plus up to ${QUIXORT_MAX_TRASH} trash answers. Every player or team sorts their own shuffled deck, one block at a time. Scoring is pairwise: every correctly-ordered pair earns points, every flipped pair loses the same.</p>
        ${setupConcrete ? `<p class="muted">${setupConcrete}</p><p class="muted">${getSnark("player.quixort.setupClean", "Clean bonus needs: no timeouts, no misclasses, every item placed in perfect order, every trash correctly trashed.")}</p>` : ""}
        <div class="control-grid">
          <label>Multiplier
            <select id="quixort-mult">${multOpts}</select>
            <p class="setting-helper">Applies to every placement and the bonus.</p>
          </label>
          <label>Seconds per block
            <select id="quixort-block-sec">${blockOpts}</select>
            <p class="setting-helper">Each team gets this long per block; expiry voids the block and passes the turn. No timer never expires.</p>
          </label>
          <label>Audience sees live rows
            <div class="toggle-switch">
              <button type="button" class="toggle-switch-btn ${settings.quixortAudienceLive === true ? "is-active" : ""}" data-toggle-setting="quixortAudienceLive" data-value="true">On</button>
              <button type="button" class="toggle-switch-btn ${settings.quixortAudienceLive === true ? "" : "is-active is-off-val"}" data-toggle-setting="quixortAudienceLive" data-value="false">Off</button>
            </div>
            <p class="setting-helper">Off shows counts only (no spoilers). On mirrors each track's row to the display.</p>
          </label>
        </div>
        <h3 style="font-size:0.9rem;margin:0.8rem 0 0.4rem;color:var(--muted)">Ordered items (${filledItems.length}/${QUIXORT_MAX_ITEMS})</h3>
        <div class="quixort-setup-list">${itemInputs}</div>
        <h3 style="font-size:0.9rem;margin:0.8rem 0 0.4rem;color:var(--muted)">Trash answers (${filledTrash.length}/${QUIXORT_MAX_TRASH}, optional)</h3>
        <div class="quixort-setup-list">${trashInputs}</div>
        <p class="muted">Estimated time to complete: <strong>${estimate}</strong> per team (all play at once${setupBlockSec > 0 ? `, ${setupBlockSec}s x ${deckLen} blocks` : ", no timer"}).</p>
        <div class="host-actions" style="margin-top:0.9rem">
          <button type="button" class="primary-action" data-quixort-start ${setupError || eligible.length === 0 ? "disabled" : ""}>Start Quixort (${eligible.length} playing)</button>
        </div>
        ${setupError ? `<p class="setting-helper" style="margin-top:0.4rem">${escapeHtml(setupError)}</p>` : ""}
        ${eligible.length === 0 ? `<p class="setting-helper">Need at least 1 eligible player.</p>` : ""}
        <div class="host-actions" style="margin-top:0.6rem">
          <button type="button" data-quixort-exit>Return to buzzer mode</button>
        </div>
      </section>
    `;
  }
  const expected = Array.isArray(qx.expectedTracks) ? qx.expectedTracks : [];
  const trackRows = expected.map((track) => {
    const run = qx.runs?.[track] || { deck: [], row: [], trashed: [], voided: [], deckPos: 0, turnIndex: 0, finished: false };
    const deckLen = (run.deck || []).length;
    const remaining = Math.max(0, deckLen - (Number(run.deckPos) || 0));
    const turnId = getQuixortTurnPlayerId(track, run, participants, assignments);
    const turnPlayer = participants.find((p) => p.id === turnId);
    const turnName = run.finished ? "finished" : (turnPlayer ? escapeHtml(getPlayerName(turnPlayer)) : "waiting");
    const scored = qx.phase === "results" ? scoreQuixortRun(qx, run) : null;
    return { track, run, deckLen, remaining, turnName, scored };
  }).sort((a, b) => ((b.scored?.total || 0) - (a.scored?.total || 0)) || ((b.run.deckPos || 0) - (a.run.deckPos || 0)));
  const remainingMax = trackRows.reduce((m, r) => Math.max(m, r.run.finished ? 0 : r.remaining), 0);
  const rankMedal = (i) => {
    if (i >= 3) return `${i + 1}. `;
    const badge = getRankBadgeHtml(i + 1);
    return badge ? `${badge} ` : `${i + 1}. `;
  };
  const renderQuixortLiveRow = (run) => {
    const row = Array.isArray(run.row) ? run.row : [];
    if (!row.length) return `<span class="muted">${getSnark("player.quixort.emptyRow", "Your row is empty — place the first block.")}</span>`;
    return row.map((e) => `<span class="quixort-row-block quixort-live-block">${escapeHtml(getQuixortBlockText(qx, e))}</span>`).join(`<span class="quixort-row-sep">→</span>`);
  };
  const rowsHtml = trackRows.map(({ track, run, deckLen, turnName, scored }, idx) => {
    const blockCs = run.finished ? null : getQuixortRunTimeLeftCs(run, qx);
    const timeLeft = run.finished ? "done" : (blockCs === null || blockCs === undefined ? getSnark("player.quixort.noTimerLabel", "No timer") : `${formatSeconds(blockCs)}s`);
    if (scored) {
      const perfectPill = scored.clean ? ` <span class="quixort-pill quixort-pill-perfect">${getSnark("player.quixort.perfectPill", "Perfect run")}</span>` : "";
      const bonusPill = !scored.clean && scored.bonus ? ` <span class="quixort-pill">+${scored.bonus}</span>` : "";
      return `<li>${rankMedal(idx)}<strong>${quixortTrackLabel(track, participants, assignments)}</strong> — <strong>${scored.total}</strong> pts (${scored.concordant}/${scored.totalPairs} pairs, ${scored.trashCorrect} trash${scored.misclass ? `, ${scored.misclass} misclass` : ""}${scored.bonus ? ` + ${scored.bonus} bonus` : ""})${perfectPill}${bonusPill}<details class="quixort-details"><summary>${getSnark("player.quixort.howScored", "How scored")}</summary>${renderQuixortBreakdownHtml(qx, run, scored)}</details><details class="quixort-details"><summary>${getSnark("player.quixort.revealTitle", "Correct order vs your row")}</summary>${renderQuixortRevealHtml(qx, run)}</details></li>`;
    }
    const live = scoreQuixortRun(qx, run);
    const liveTxt = getSnark("player.quixort.liveProj", `proj. ${live.total} pts (base ${live.base} + bonus ${live.bonus}, ×${normalizeQuixortMultiplier(qx.multiplier)})`, { total: live.total, base: live.base, bonus: live.bonus, mult: normalizeQuixortMultiplier(qx.multiplier) });
    const trashedCount = Array.isArray(run.trashed) ? run.trashed.length : 0;
    const voidedCount = Array.isArray(run.voided) ? run.voided.length : 0;
    return `<li><strong>${quixortTrackLabel(track, participants, assignments)}</strong> — ${Number(run.deckPos) || 0}/${deckLen} blocks, turn: ${turnName}, <span data-quixort-time-left data-quixort-track="${escapeHtml(track)}">${timeLeft}</span> <span class="muted quixort-proj">${liveTxt}</span><div class="quixort-row-wrap quixort-live-row">${renderQuixortLiveRow(run)}</div><div class="muted quixort-live-meta">${getSnark("player.quixort.liveMeta", `Trashed ${trashedCount} · timed out ${voidedCount}`, { trashed: trashedCount, voided: voidedCount })}</div></li>`;
  }).join("");
  if (qx.phase === "results") {
    return `
      <section class="card host-panel bingo-host-panel">
        <h2>Quixort — Results</h2>
        <ul class="bingo-standings">${rowsHtml || `<li class='muted'>${getSnark("shared.bingo.noPlayersYet", "No players yet.")}</li>`}</ul>
        <div class="host-actions">
          <button type="button" data-quixort-reset>Play Again</button>
          <button type="button" data-quixort-exit>Return to buzzer mode</button>
        </div>
      </section>`;
  }
  return `
    <section class="card host-panel bingo-host-panel">
      <h2>Quixort — Playing</h2>
      <p class="muted">All tracks sort at once. Estimated remaining: <strong>${normalizeQuixortBlockSec(qx.blockSec) > 0 ? formatQuixortEstimate(remainingMax * normalizeQuixortBlockSec(qx.blockSec)) : getSnark("player.quixort.noTimerEstimate", "untimed")}</strong> (slowest track). Multiplier ${normalizeQuixortMultiplier(qx.multiplier)}x${normalizeQuixortBlockSec(qx.blockSec) > 0 ? `, ${normalizeQuixortBlockSec(qx.blockSec)}s per block` : ", no timer"}.</p>
      <ul class="bingo-standings">${rowsHtml || `<li class='muted'>${getSnark("shared.bingo.noPlayersYet", "No players yet.")}</li>`}</ul>
      <div class="host-actions">
        <button type="button" class="primary-action" data-quixort-end>End &amp; Award</button>
        <button type="button" data-quixort-exit>Return to buzzer mode</button>
      </div>
    </section>`;
}
function renderQuixortPlayerPanel(settings, mePlayer) {
  const qx = getQuixort();
  if (isCoopMode(settings)) {
    return `<section class="card player-card"><h2>Quixort</h2><p class="muted">${getSnark("player.quixort.coopBlocked", "Quixort is off limits in coopertition mode.")}</p></section>`;
  }
  if (!qx.active) {
    return `<section class="card player-card"><h2>Quixort</h2><p class="muted">${getSnark("player.quixort.waitingHost", "Waiting for the host to start...")}</p></section>`;
  }
  const participants = currentParticipants();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), participants, getControllerId());
  const isSharedTeam = settings.teamModeEnabled && settings.teamScoringMode === "shared";
  const trackKey = getTeamTrackKey(mePlayer.id, settings, assignments);
  const myTeamColor = getPlayerTeamColor(mePlayer.id, assignments);
  const teamPill = isSharedTeam && myTeamColor ? `<span class="team-pill team-${myTeamColor}">${myTeamColor}</span>` : "";
  const run = qx.runs?.[trackKey];
  if (!run || !Array.isArray(qx.expectedTracks) || !qx.expectedTracks.includes(trackKey)) {
    return `<section class="card player-card"><h2>Quixort ${teamPill}</h2><p class="muted">${getSnark("player.quixort.sittingOut", "You joined after this round started — sit back and watch!")}</p></section>`;
  }
  const deck = Array.isArray(run.deck) ? run.deck : [];
  const row = Array.isArray(run.row) ? run.row : [];
  const hasTrash = getQuixortTrash(qx).length > 0;
  if (qx.phase === "results") {
    const scored = scoreQuixortRun(qx, run);
    const perfectPill = scored.clean ? ` <span class="quixort-pill quixort-pill-perfect">${getSnark("player.quixort.perfectPill", "Perfect run")}</span>` : "";
    return `
      <section class="card player-card">
        <h2>Quixort ${teamPill}</h2>
        <h3>${getSnark("player.quixort.resultsTitle", "Results")} — <strong>${scored.total}</strong> pts${perfectPill}</h3>
        <p class="muted">${getSnark("player.quixort.pairsCount", `${scored.concordant}/${scored.totalPairs} pairs in order`, { good: scored.concordant, pairs: scored.totalPairs })}, ${scored.trashCorrect} trash sorted${scored.misclass ? `, ${scored.misclass} misclass` : ""}${scored.bonus ? ` + ${scored.bonus} bonus` : ""} = <strong>${scored.total}</strong> pts</p>
        <details class="quixort-details" open><summary>${getSnark("player.quixort.howScored", "How scored")}</summary>${renderQuixortBreakdownHtml(qx, run, scored)}</details>
        <details class="quixort-details"><summary>${getSnark("player.quixort.revealTitle", "Correct order vs your row")}</summary>${renderQuixortRevealHtml(qx, run)}</details>
        <p class="muted">${getSnark("player.quixort.waitingHostContinue", "Waiting for the host to continue...")}</p>
      </section>`;
  }
  if (run.finished) {
    return `<section class="card player-card"><h2>Quixort ${teamPill}</h2><p class="muted">${getSnark("player.quixort.runDone", "All sorted! Wait for results.")}</p></section>`;
  }
  const entry = deck[Number(run.deckPos) || 0];
  const blockText = escapeHtml(getQuixortBlockText(qx, entry));
  const blockPlain = getQuixortBlockText(qx, entry);
  const turnId = getQuixortTurnPlayerId(trackKey, run, participants, assignments);
  const myTurn = !turnId || turnId === mePlayer.id;
  const turnPlayer = participants.find((p) => p.id === turnId);
  const turnBanner = isSharedTeam
    ? (myTurn
      ? `<p class="muted">${getSnark("player.quixort.yourTurn", "Your turn to place.")}</p>`
      : `<p class="muted">${getSnark("player.quixort.teammateTurn", `It's ${turnPlayer ? escapeHtml(getPlayerName(turnPlayer)) : "a teammate"}'s turn to place.`, { player: turnPlayer ? escapeHtml(getPlayerName(turnPlayer)) : "a teammate" })}</p>`)
    : `<p class="muted">${getSnark("player.quixort.soloProgress", `Your sort — block ${Number(run.deckPos) + 1} of ${deck.length}, row has ${row.length}.`, { current: Number(run.deckPos) + 1, total: deck.length, placed: row.length })}</p>`;
  const truncQx = (s, n = 16) => {
    const t = String(s || "");
    return t.length > n ? `${t.slice(0, n - 1)}…` : t;
  };
  const gapLabel = (i) => {
    if (row.length === 0) return getSnark("player.quixort.gapFirst", "Place first block here");
    const prevRaw = truncQx(getQuixortBlockText(qx, row[i - 1]));
    const nextRaw = truncQx(getQuixortBlockText(qx, row[i]));
    const prev = escapeHtml(prevRaw);
    const next = escapeHtml(nextRaw);
    if (i === 0) return getSnark("player.quixort.gapStart", `First — before “${next}”`, { next });
    if (i === row.length) return getSnark("player.quixort.gapEnd", `Last — after “${prev}”`, { prev });
    return getSnark("player.quixort.gapBetween", `Slot ${i + 1} — between “${prev}” → “${next}”`, { slot: i + 1, prev, next });
  };
  // Gap-target placement: compact "+" buttons sit inline between blocks in a
  // horizontal row, so neighbors are visible on either side. Full neighbor
  // description stays in title/aria-label. Same `data-quixort-place` RPC
  // contract — placement stays one-shot.
  const rowSegs = [];
  for (let i = 0; i <= row.length; i++) {
    const label = gapLabel(i);
    const isEmptyRow = row.length === 0;
    const visible = isEmptyRow ? `<span aria-hidden="true">⌄</span> ${label}` : `<span aria-hidden="true">+</span>`;
    rowSegs.push(`<button type="button" class="quixort-gap${isEmptyRow ? " is-empty" : ""}" data-quixort-place data-insert="${i}" ${myTurn ? "" : "disabled"} aria-label="${escapeHtml(`Place ${blockPlain} at position ${i + 1} of ${row.length + 1}`)}" title="${label}">${visible}</button>`);
    if (i < row.length) rowSegs.push(`<span class="quixort-row-block">${escapeHtml(getQuixortBlockText(qx, row[i]))}</span>`);
  }
  const deckPosNum = Number(run.deckPos) || 0;
  const progressPct = deck.length ? Math.round((deckPosNum / deck.length) * 100) : 0;
  const armKey = `${trackKey}:${deckPosNum}`;
  const trashArmed = quixortTrashArmedKey === armKey;
  const trashPlain = escapeHtml(blockPlain);
  const trashLabel = trashArmed
    ? getSnark("player.quixort.trashConfirm", `Tap again to trash “${trashPlain}”`, { block: trashPlain })
    : getSnark("player.quixort.trashButton", "Trash it");
  return `
    <section class="card player-card">
      <h2>Quixort ${teamPill}</h2>
      ${turnBanner}
      <div class="quixort-timer">${getSnark("player.quixort.timeLeftLabel", "Time left")}: <strong data-quixort-time-left data-quixort-track="${escapeHtml(trackKey)}">${(() => { const cs = getQuixortRunTimeLeftCs(run, qx); return cs === null || cs === undefined ? getSnark("player.quixort.noTimerLabel", "No timer") : `${formatSeconds(cs)}s`; })()}</strong></div>
      <div class="quixort-progress" aria-hidden="true"><div class="quixort-progress-fill" style="width:${progressPct}%"></div></div>
      <div class="quixort-block-card"><span class="muted">Sort this:</span><strong>${blockText}</strong></div>
      <div class="quixort-row-wrap quixort-row-gaps">${rowSegs.join("") || `<span class="muted">${getSnark("player.quixort.emptyRow", "Your row is empty — place the first block.")}</span>`}</div>
      <p class="muted">${getSnark("player.quixort.placePrompt", `Block ${Number(run.deckPos) + 1} of ${deck.length} — tap where it goes.`, { current: Number(run.deckPos) + 1, total: deck.length })}</p>
      <p class="muted quixort-keys">${getSnark("player.quixort.keysHint", "Keys 1–9 place · T trash. Placement is final — trash needs two taps.")}</p>
      ${hasTrash ? `<div class="host-actions"><button type="button" class="${trashArmed ? "quixort-trash-armed" : ""}" data-quixort-trash-block ${myTurn ? "" : "disabled"}>${trashLabel}</button></div>` : ""}
    </section>`;
}
function renderQuixortAudienceDisplay(settings, players) {
  const qx = getQuixort();
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const participants = players.filter((p) => p.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(p.id)));
  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, controllerId);
  if (!qx.active) {
    return `
      <main class="layout audience-layout" data-quixort-active="true" data-round-status="idle">
        <header class="hero audience-hero">
          <div class="audience-hero-main"><p class="prejoin-kicker">Audience display · <span class="audience-pill audience-pill-minigame">Quixort</span></p><h1 class="audience-title">Quixort</h1><p class="muted">${getSnark("audience.quixort.waitingGame", "Waiting for the game to start...")}</p></div>
        </header>
      </main>`;
  }
  const expected = Array.isArray(qx.expectedTracks) ? qx.expectedTracks : [];
  const tracks = expected.map((track) => {
    const run = qx.runs?.[track] || { deck: [], deckPos: 0, finished: false };
    const scored = qx.phase === "results" ? scoreQuixortRun(qx, run) : null;
    return { track, run, scored, total: scored ? scored.total : 0 };
  }).sort((a, b) => b.total - a.total || (b.run.deckPos || 0) - (a.run.deckPos || 0));
  const standings = tracks.map(({ track, run, scored }, idx) => {
    const deckLen = (run.deck || []).length || 1;
    const done = Number(run.deckPos) || 0;
    const pct = Math.min(100, Math.round((done / deckLen) * 100));
    const bar = `<div class="audience-progress" aria-hidden="true"><span style="width:${pct}%"></span></div>`;
    const badge = idx < 3 ? getRankBadgeHtml(idx + 1) : "";
    const medal = badge ? `${badge} ` : `${idx + 1}. `;
    if (qx.phase === "results" && scored) {
      const summary = `${scored.concordant}/${scored.totalPairs} pairs, ${scored.trashCorrect} trash = ${scored.total} pts`;
      const perfectPill = scored.clean ? ` <span class="quixort-pill quixort-pill-perfect">${getSnark("player.quixort.perfectPill", "Perfect run")}</span>` : "";
      return `<li>${medal}<strong>${quixortTrackLabel(track, participants, assignments)}</strong> — ${summary}${perfectPill}<details class="quixort-details"><summary>${getSnark("player.quixort.howScored", "How scored")}</summary>${renderQuixortBreakdownHtml(qx, run, scored)}</details><details class="quixort-details"><summary>${getSnark("player.quixort.revealTitle", "Correct order vs your row")}</summary>${renderQuixortRevealHtml(qx, run)}</details></li>`;
    }
    if (settings.quixortAudienceLive === true) {
      const row = Array.isArray(run.row) ? run.row : [];
      const liveRow = row.length
        ? row.map((e) => `<span class="quixort-row-block quixort-live-block">${escapeHtml(getQuixortBlockText(qx, e))}</span>`).join(`<span class="quixort-row-sep">→</span>`)
        : `<span class="muted">—</span>`;
      return `<li><strong>${quixortTrackLabel(track, participants, assignments)}</strong> — ${Number(run.deckPos) || 0}/${deckLen} blocks${bar}<div class="quixort-row-wrap quixort-live-row">${liveRow}</div></li>`;
    }
    return `<li><strong>${quixortTrackLabel(track, participants, assignments)}</strong> — ${Number(run.deckPos) || 0}/${deckLen} blocks${bar}</li>`;
  }).join("");
  return `
    <main class="layout audience-layout" data-quixort-active="true" data-round-status="open">
      <header class="hero audience-hero">
        <div class="audience-hero-main"><p class="prejoin-kicker">Audience display · <span class="audience-pill audience-pill-minigame">Quixort</span></p><h1 class="audience-title">Quixort</h1><p class="muted">${getSnark("audience.misc.roomPrefix", `Room ${getRoomCode() || "..."}`, { code: getRoomCode() || "..." })}</p></div>
      </header>
      <section class="card audience-card audience-primary"><div class="audience-standings-head"><h2>${getSnark("audience.quixort.finalStandings", qx.phase === "results" ? "Final Standings" : "Standings")}</h2></div><ul class="bingo-standings audience-standings-big">${standings || `<li class='muted'>${getSnark("shared.bingo.noPlayersYet", "No players yet.")}</li>`}</ul></section>
    </main>`;
}

// =============================================================================
// Fibbage — host / player / audience panels
// =============================================================================
function renderFibbageHostPanel(settings, players) {
  if (!hasHostPrivileges()) return `<section class="card host-panel"><p>Producers cannot control Fibbage. The host must manage it.</p></section>`;
  const fb = getFibbage();
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, controllerId);
  const isSharedTeam = settings.teamModeEnabled && settings.teamScoringMode === "shared";
  const eligibleTracks = getEligibleFibbageTrackKeys();
  const liesCount = Object.keys(fb.lies || {}).length;
  const timeOpts = FIBBAGE_LIE_TIMES.map((t) => `<option value="${t}" ${Number(fb.lieTimeSec)===t?"selected":""}>${t === 0 ? "No timer" : `${t}s`}</option>`).join("");
  const voteTimeOpts = FIBBAGE_TIMES.map((t) => `<option value="${t}" ${Number(fb.voteTimeSec)===t?"selected":""}>${t === 0 ? "No timer" : `${t}s`}</option>`).join("");
  const multOpts = Array.from({length:FIBBAGE_MAX_MULT},(_,i)=>i+1).map((m)=>`<option value="${m}" ${Number(fb.multiplier)===m?"selected":""}>${m}x</option>`).join("");
  if (!fb.active) {
    return `
      <section class="card host-panel bingo-host-panel" data-fibbage-active="true">
        <h2>Fibbage Setup</h2>
        <p class="muted">Set the truth (required), pick timers and multiplier, then press Enter Lies. Players submit fakes, you block bad ones, then Show Responses.</p>
        <div class="control-grid">
          <label>Lie timer
            <select id="fibbage-lie-time">${timeOpts}</select>
          </label>
          <label>Vote timer
            <select id="fibbage-vote-time">${voteTimeOpts}</select>
          </label>
          <label>Multiplier
            <select id="fibbage-mult">${multOpts}</select>
            <p class="setting-helper">500 per fool, 1000 for truth, multiplied.</p>
          </label>
        </div>
        <label>Truth (required before lying)
          <input type="text" id="fibbage-truth" maxlength="120" value="${escapeHtml(fb.truth||"")}" placeholder="The true answer" />
        </label>
        <div class="host-actions" style="margin-top:0.6rem">
          <button type="button" class="primary-action" data-fibbage-enter-lies ${eligibleTracks.length<2?"disabled":""}>Enter Lies (${eligibleTracks.length} eligible)</button>
          <button type="button" data-fibbage-set-truth>Set Truth</button>
        </div>
        ${eligibleTracks.length<2?'<p class="setting-helper">Need at least 2 eligible players.</p>':""}
        <div class="host-actions" style="margin-top:0.6rem"><button type="button" data-fibbage-exit>Return to buzzer mode</button></div>
      </section>`;
  }
  if (fb.phase === "lying") {
    const lieCs = getFibbageLieTimeLeftCs(fb);
    const timeLeft = lieCs === null || lieCs === undefined ? getSnark("player.fibbage.noTimerLabel", "No timer") : `${formatSeconds(lieCs)}s`;
    const lieRows = eligibleTracks.map((trackKey)=>{
      const raw = fb.lies[trackKey] || "";
      const isBlocked = !!fb.blocked[trackKey];
      const err = fb.lieErrors[trackKey] || "";
      const label = TEAM_COLORS.includes(trackKey) ? `Team ${trackKey}` : escapeHtml(players.find((p)=>p.id===trackKey)? getPlayerName(players.find((p)=>p.id===trackKey)) : trackKey);
      const status = raw ? (isBlocked? "blocked" : "submitted") : "waiting";
      return `<div class="fibbage-lie-row ${isBlocked?"is-blocked":""}">
        <strong>${escapeHtml(label)}</strong>
        <span class="muted">${status}</span>
        <span>${raw ? `"${escapeHtml(raw)}"` : "<em>—</em>"}</span>
        ${err?`<span class="error-text">${escapeHtml(err)}</span>`:""}
        <button type="button" class="toggle-chip ${isBlocked?"is-off":"is-on"}" data-fibbage-block="${trackKey}">${isBlocked?"Unblock":"Block"}</button>
      </div>`;
    }).join("") || '<p class="muted">No eligible tracks.</p>';
    return `
      <section class="card host-panel bingo-host-panel" data-fibbage-active="true">
        <h2>Fibbage — Lying (${timeLeft}${lieCs === null || lieCs === undefined ? "" : " left"})</h2>
        <p class="muted">Players are submitting lies. Block bad ones — truth is locked from before lying started.</p>
        <p>Time left: <strong data-fibbage-time-left>${timeLeft}</strong> — ${liesCount}/${eligibleTracks.length} lies</p>
        <p>Truth: <strong>"${escapeHtml(fb.truth)}"</strong></p>
        <div class="fibbage-lie-list">${lieRows}</div>
        <div class="host-actions">
          <button type="button" data-fibbage-end-lying>End Lying Early</button>
          <button type="button" data-fibbage-exit>Return to buzzer mode</button>
        </div>
      </section>`;
  }
  if (fb.phase === "review") {
    const lieRows = eligibleTracks.map((trackKey)=>{
      const raw = fb.lies[trackKey] || "";
      const isBlocked = !!fb.blocked[trackKey];
      const label = TEAM_COLORS.includes(trackKey) ? `Team ${trackKey}` : escapeHtml(players.find((p)=>p.id===trackKey)? getPlayerName(players.find((p)=>p.id===trackKey)) : trackKey);
      return `<div class="fibbage-lie-row ${isBlocked?"is-blocked":""}">
        <strong>${escapeHtml(label)}</strong>
        <span>${raw ? `"${escapeHtml(raw)}"` : "<em>—</em>"}</span>
        <button type="button" class="toggle-chip ${isBlocked?"is-off":"is-on"}" data-fibbage-block="${trackKey}">${isBlocked?"Unblock":"Block"}</button>
      </div>`;
    }).join("");
    return `
      <section class="card host-panel bingo-host-panel" data-fibbage-active="true">
        <h2>Fibbage — Review</h2>
        <p class="muted">Lying ended. Truth is locked: <strong>"${escapeHtml(fb.truth)}"</strong> — block rejects (final), then Show Responses.</p>
        <div class="fibbage-lie-list">${lieRows || '<p class="muted">No lies.</p>'}</div>
        <div class="host-actions">
          <button type="button" class="primary-action" data-fibbage-show-responses>Show Responses</button>
          <button type="button" data-fibbage-reset>Reset Fibbage</button>
          <button type="button" data-fibbage-exit>Return to buzzer mode</button>
        </div>
      </section>`;
  }
  if (fb.phase === "voting_ready") {
    const choicesHtml = (fb.choices||[]).map((c,i)=>`<li>"${escapeHtml(c.text)}" ${c.isTruth?'<span class="muted">(truth)</span>':`<span class="muted">by ${c.authorKeys.map((k)=> TEAM_COLORS.includes(k)?`Team ${k}`: escapeHtml(players.find((p)=>p.id===k)?getPlayerName(players.find((p)=>p.id===k)):k)).join(" + ")}</span>`}</li>`).join("");
    return `
      <section class="card host-panel bingo-host-panel" data-fibbage-active="true">
        <h2>Fibbage — Responses Ready</h2>
        <p class="muted">Choices shuffled. Press Start Timer to let players vote (${Number(fb.voteTimeSec) === 0 ? "no timer" : `${fb.voteTimeSec}s`}, ends early if all vote).</p>
        <ul class="fibbage-choices-list">${choicesHtml}</ul>
        <div class="host-actions">
          <button type="button" class="primary-action" data-fibbage-start-vote>Start Timer</button>
          <button type="button" data-fibbage-reset>Reset</button>
        </div>
      </section>`;
  }
  if (fb.phase === "voting") {
    const voteCs = getFibbageVoteTimeLeftCs(fb);
    const timeLeft = voteCs === null || voteCs === undefined ? getSnark("player.fibbage.noTimerLabel", "No timer") : `${formatSeconds(voteCs)}s`;
    const votedCount = Object.keys(fb.votes||{}).length;
    const choices = fb.choices||[];
    const voteMap = {};
    Object.entries(fb.votes||{}).forEach(([tk,idx])=>{ const n=Number(idx); voteMap[n]=voteMap[n]||[]; voteMap[n].push(tk); });
    const rows = choices.map((c,i)=>{
      const voters = voteMap[i]||[];
      return `<li>"${escapeHtml(c.text)}" — <span class="muted">${voters.length} vote${voters.length===1?"":"s"}</span></li>`;
    }).join("");
    return `
      <section class="card host-panel bingo-host-panel" data-fibbage-active="true">
        <h2>Fibbage — Voting (${timeLeft})</h2>
        <p>Time left: <strong data-fibbage-time-left>${timeLeft}</strong> — ${votedCount}/${eligibleTracks.length} voted</p>
        <ul class="fibbage-choices-list">${rows}</ul>
        <p class="muted">Votes hidden until reveal. After voting ends, use Show All or Spotlight to reveal.</p>
        <div class="host-actions"><button type="button" data-fibbage-exit>Return to buzzer mode</button></div>
      </section>`;
  }
  if (fb.phase === "results") {
    const choices = fb.choices||[];
    const voteMap = {};
    Object.entries(fb.votes||{}).forEach(([tk,idx])=>{ const n=Number(idx); voteMap[n]=voteMap[n]||[]; voteMap[n].push(tk); });
    const revealed = fb.revealed||{all:false,singleIdx:null,revealedIdxs:[]};
    const points = fb.pointsEarned||{};
    const pointsRows = eligibleTracks.map((tk)=>{
      const label = TEAM_COLORS.includes(tk)?`Team ${tk}`: escapeHtml(players.find((p)=>p.id===tk)?getPlayerName(players.find((p)=>p.id===tk)):tk);
      const pts = points[tk]||0;
      const lieChoice = choices.find((c)=>c.authorKeys.includes(tk));
      const lieText = lieChoice? lieChoice.text : (fb.lies[tk]|| (fb.blocked[tk]?"[blocked]":"—"));
      const votedIdx = fb.votes[tk];
      const votedText = Number.isInteger(Number(votedIdx)) && choices[Number(votedIdx)] ? choices[Number(votedIdx)].text : "—";
      return `<li><strong>${escapeHtml(label)}</strong>: lie "${escapeHtml(lieText)}", voted "${escapeHtml(votedText)}" — <strong>${pts} pts</strong></li>`;
    }).join("");
    const hasAudience = hasAudienceDisplay();
    const choicesWithMeta = choices.map((c,i)=>{
      const voters = voteMap[i]||[];
      const voterLabels = voters.map((tk)=> TEAM_COLORS.includes(tk)?`Team ${tk}`: escapeHtml(players.find((p)=>p.id===tk)?getPlayerName(players.find((p)=>p.id===tk)):tk)).join(", ") || "none";
      const authorLabels = c.isTruth? "TRUTH" : c.authorKeys.map((k)=> TEAM_COLORS.includes(k)?`Team ${k}`: escapeHtml(players.find((p)=>p.id===k)?getPlayerName(players.find((p)=>p.id===k)):k)).join(" + ");
      const isRevealed = revealed.all || revealed.singleIdx===i || (revealed.revealedIdxs||[]).includes(i);
      let colorCls="";
      if (isRevealed) {
        if (c.isTruth) colorCls="is-truth";
        else if (voters.length>0) colorCls="is-lie-picked";
        else colorCls="is-lie-unpicked";
      }
      const spotlightBtn = (!revealed.all) ? `<button type="button" data-fibbage-spotlight="${i}">Spotlight</button>` : "";
      const authorPart = isRevealed ? `<span class="muted">— ${escapeHtml(authorLabels)}</span>` : "";
      const voterPart = isRevealed ? `<span class="muted">picked by: ${escapeHtml(voterLabels)} (${voters.length})</span>` : `<span class="muted">${voters.length} vote${voters.length===1?"":"s"} — hidden</span>`;
      return `<li class="fibbage-choice ${colorCls}" data-fibbage-choice="${i}">
        "${escapeHtml(c.text)}"
        ${authorPart}
        ${voterPart}
        ${spotlightBtn}
      </li>`;
    }).join("");
    const pointsSection = revealed.all ? `<ul class="fibbage-points">${pointsRows || '<li class="muted">No points.</li>'}</ul>` : `<p class="muted">Points hidden until Show All.</p>`;
    const spotlightNote = hasAudience ? " Spotlight one for big screen (audience display must be connected to see big card)." : " Spotlight will appear on audience display when connected.";
    return `
      <section class="card host-panel bingo-host-panel" data-fibbage-active="true">
        <h2>Fibbage — Results</h2>
        <p class="muted">Picks hidden until revealed. Show All colors: <span style="color:var(--green)">green</span> truth, <span style="color:var(--red)">red</span> lie with picks, <span style="color:#eab308">yellow</span> unpicked.${spotlightNote}</p>
        <ul class="fibbage-choices-list" style="margin:0.6rem 0">${choicesWithMeta}</ul>
        <div class="host-actions">
          <button type="button" class="primary-action" data-fibbage-show-all>Show All</button>
          <button type="button" data-fibbage-spotlight-clear>Clear Spotlight</button>
          <button type="button" data-fibbage-reset>Play Again</button>
          <button type="button" data-fibbage-exit>Return to buzzer mode</button>
        </div>
        ${pointsSection}
      </section>`;
  }
  return `<section class="card host-panel"><p>Fibbage phase: ${escapeHtml(fb.phase)}</p></section>`;
}
function renderFibbagePlayerPanel(settings, mePlayer) {
  const fb = getFibbage();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
  const isSharedTeam = settings.teamModeEnabled && settings.teamScoringMode === "shared";
  const trackKey = getTeamTrackKey(mePlayer.id, settings, assignments);
  const myTeamColor = getPlayerTeamColor(mePlayer.id, assignments);
  const teamPill = isSharedTeam && myTeamColor ? `<span class="team-pill team-${myTeamColor}">${myTeamColor}</span>` : "";
  if (isControllerPlayer() || isProducer()) {
    return `<section class="card player-card"><h2>Fibbage ${teamPill}</h2><p class="muted">Host/Producer has no lie input.</p></section>`;
  }
  if (settings.teamModeEnabled && !myTeamColor) {
    return `<section class="card player-card"><h2>Fibbage</h2><p class="muted">${getSnark("player.buzzer.waitingTeamAssignment","Waiting For Team Assignment")}</p></section>`;
  }
  if (!fb.active) {
    return `<section class="card player-card"><h2>Fibbage ${teamPill}</h2><p class="muted">${getSnark("player.fibbage.waitingHost","Waiting for the host to start...")}</p></section>`;
  }
  const notice = getRecentBuzzNotice();
  if (fb.phase === "lying") {
    const already = fb.lies[trackKey] !== undefined;
    const blocked = !!fb.blocked[trackKey];
    const err = fb.lieErrors[trackKey] || "";
    const timeLeft = (() => { const cs = getFibbageLieTimeLeftCs(fb); return cs === null || cs === undefined ? getSnark("player.fibbage.noTimerLabel", "No timer") : `${formatSeconds(cs)}s`; })();
    if (blocked) return `<section class="card player-card"><h2>Fibbage ${teamPill}</h2><p class="muted">Your lie was blocked by the host.</p></section>`;
    if (already) return `<section class="card player-card"><h2>Fibbage ${teamPill}</h2><p class="muted">Lie submitted: "${escapeHtml(fb.lies[trackKey])}"</p><p class="muted">Time left: <strong data-fibbage-time-left>${timeLeft}</strong></p>${notice?`<p class="muted">${notice}</p>`:""}</section>`;
    return `
      <section class="card player-card">
        <h2>Fibbage ${teamPill}</h2>
        <p class="muted">Write a lie to fool other players. Time left: <strong data-fibbage-time-left>${timeLeft}</strong></p>
        ${err?`<p class="error-text">${escapeHtml(err)}</p>`:""}
        ${notice?`<p class="muted">${notice}</p>`:""}
        <div class="text-entry">
          <input id="fibbage-lie-entry" type="text" maxlength="120" placeholder="Type your lie" />
          <button type="button" data-fibbage-submit-lie>Submit Lie</button>
        </div>
      </section>`;
  }
  if (fb.phase === "review" || fb.phase === "voting_ready") {
    return `<section class="card player-card"><h2>Fibbage ${teamPill}</h2><p class="muted">Waiting for host to show responses...</p></section>`;
  }
  if (fb.phase === "voting") {
    const alreadyVoted = fb.votes[trackKey] !== undefined;
    const timeLeft = (() => { const cs = getFibbageVoteTimeLeftCs(fb); return cs === null || cs === undefined ? getSnark("player.fibbage.noTimerLabel", "No timer") : `${formatSeconds(cs)}s`; })();
    if (alreadyVoted) {
      const idx = fb.votes[trackKey];
      const choice = (fb.choices||[])[Number(idx)];
      return `<section class="card player-card"><h2>Fibbage ${teamPill}</h2><p class="muted">You voted for "${escapeHtml(choice?choice.text:"")}"</p><p class="muted">Time left: <strong data-fibbage-time-left>${timeLeft}</strong></p></section>`;
    }
    const choices = fb.choices||[];
    const buttons = choices.map((c,i)=>{
      const isOwn = c.authorKeys.includes(trackKey);
      return `<button type="button" class="fibbage-vote-btn" data-fibbage-vote="${i}" ${isOwn?"disabled":""}>${escapeHtml(c.text)}${isOwn?' (your lie)':''}</button>`;
    }).join("");
    return `
      <section class="card player-card">
        <h2>Fibbage — Vote ${teamPill}</h2>
        <p class="muted">Pick the truth. You cannot pick your own lie. Time left: <strong data-fibbage-time-left>${timeLeft}</strong></p>
        ${notice?`<p class="muted">${notice}</p>`:""}
        <div class="fibbage-vote-list">${buttons}</div>
      </section>`;
  }
  if (fb.phase === "results") {
    const choices = fb.choices||[];
    const voteMap = {};
    Object.entries(fb.votes||{}).forEach(([tk,idx])=>{ const n=Number(idx); voteMap[n]=voteMap[n]||[]; voteMap[n].push(tk); });
    const revealed = fb.revealed||{all:false,singleIdx:null,revealedIdxs:[]};
    const pts = (fb.pointsEarned||{})[trackKey]||0;
    const players = currentParticipants();
    const list = choices.map((c,i)=>{
      const voters = voteMap[i]||[];
      const authorLabels = c.isTruth? "TRUTH" : c.authorKeys.map((k)=> TEAM_COLORS.includes(k)?`Team ${k}`: escapeHtml(players.find((p)=>p.id===k)?getPlayerName(players.find((p)=>p.id===k)):k)).join(" + ");
      const isRevealed = revealed.all || revealed.singleIdx===i || (revealed.revealedIdxs||[]).includes(i);
      let cls="";
      if (isRevealed) {
        if (c.isTruth) cls="is-truth";
        else if (voters.length>0) cls="is-lie-picked";
        else cls="is-lie-unpicked";
      } else {
        cls="is-hidden";
      }
      const myVote = fb.votes[trackKey]===i ? " ← your pick" : "";
      return `<li class="fibbage-choice ${cls}">"${escapeHtml(c.text)}" <span class="muted">${isRevealed?`— ${escapeHtml(authorLabels)}`:""} ${myVote}</span></li>`;
    }).join("");
    return `
      <section class="card player-card">
        <h2>Fibbage — Results ${teamPill}</h2>
        <p class="muted">You earned <strong>${pts} pts</strong> (500 per fool, 1000 for truth, ×${fb.multiplier})</p>
        <ul class="fibbage-choices-list">${list}</ul>
        ${!revealed.all && revealed.singleIdx===null?'<p class="muted">Waiting for host to reveal...</p>':''}
      </section>`;
  }
  return `<section class="card player-card"><h2>Fibbage</h2><p>Phase ${escapeHtml(fb.phase)}</p></section>`;
}
function renderFibbageAudienceDisplay(settings, players) {
  const fb = getFibbage();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, getControllerId());
  const isSharedTeam = settings.teamModeEnabled && settings.teamScoringMode === "shared";
  if (!fb.active) {
    return `<main class="layout audience-layout" data-fibbage-active="true" data-round-status="idle"><header class="hero audience-hero"><div class="audience-hero-main"><p class="prejoin-kicker">Audience display · <span class="audience-pill audience-pill-minigame">Fibbage</span></p><h1 class="audience-title">Fibbage</h1><p class="muted">Waiting for the game to start...</p></div></header></main>`;
  }
  if (fb.phase === "lying") {
    const timeLeft = (() => { const cs = getFibbageLieTimeLeftCs(fb); return cs === null || cs === undefined ? getSnark("player.fibbage.noTimerLabel", "No timer") : `${formatSeconds(cs)}s`; })();
    const eligible = getEligibleFibbageTrackKeys();
    const submitted = Object.keys(fb.lies||{}).length;
    const pct = eligible.length ? Math.min(100, Math.round((submitted / eligible.length) * 100)) : 0;
    return `<main class="layout audience-layout" data-fibbage-active="true" data-round-status="open">
      <header class="hero audience-hero"><div class="audience-hero-main"><p class="prejoin-kicker">Audience display · <span class="audience-pill audience-pill-minigame">Fibbage — Lying</span></p><h1 class="audience-title">Fibbage</h1><p class="muted">Players are writing lies</p></div><div class="hero-meta"><span class="audience-timer" data-fibbage-time-left>${timeLeft}</span><span>${submitted}/${eligible.length} lies</span></div></header>
      <section class="card audience-card audience-primary"><div class="audience-standings-head"><h2>Lies submitted</h2><span class="audience-standings-mode">${submitted}/${eligible.length}</span></div><p class="muted">Waiting for host to block/review.</p><div class="audience-progress" aria-hidden="true"><span style="width:${pct}%"></span></div></section>
    </main>`;
  }
  if (fb.phase === "review") {
    return `<main class="layout audience-layout" data-fibbage-active="true" data-round-status="locked"><header class="hero audience-hero"><div class="audience-hero-main"><p class="prejoin-kicker">Audience display · <span class="audience-pill audience-pill-locked">Fibbage — Review</span></p><h1 class="audience-title">Fibbage</h1><p class="muted">Host is reviewing lies and truth</p></div><div class="hero-meta"><span class="audience-pill audience-pill-quiet">Review</span></div></header></main>`;
  }
  if (fb.phase === "voting_ready") {
    const choices = fb.choices||[];
    const list = choices.map((c,i)=>`<li>"${escapeHtml(c.text)}"</li>`).join("");
    return `<main class="layout audience-layout" data-fibbage-active="true" data-round-status="open">
      <header class="hero audience-hero"><div class="audience-hero-main"><p class="prejoin-kicker">Audience display · <span class="audience-pill audience-pill-minigame">Fibbage — Vote</span></p><h1 class="audience-title">Fibbage</h1><p class="muted">Waiting for vote timer</p></div></header>
      <section class="card audience-card audience-primary"><div class="audience-standings-head"><h2>Choices</h2></div><ul class="fibbage-choices-list audience-standings-big">${list}</ul></section>
    </main>`;
  }
  if (fb.phase === "voting") {
    const timeLeft = (() => { const cs = getFibbageVoteTimeLeftCs(fb); return cs === null || cs === undefined ? getSnark("player.fibbage.noTimerLabel", "No timer") : `${formatSeconds(cs)}s`; })();
    const choices = fb.choices||[];
    const votes = fb.votes || {};
    const totalVotes = Object.keys(votes).length;
    const eligibleN = getEligibleFibbageTrackKeys().length || 1;
    const pct = Math.min(100, Math.round((totalVotes / eligibleN) * 100));
    const voteCounts = {};
    Object.values(votes).forEach((idx) => { const n = Number(idx); voteCounts[n] = (voteCounts[n] || 0) + 1; });
    const list = choices.map((c,i)=>`<li>"${escapeHtml(c.text)}" <span class="muted">· ${voteCounts[i] || 0} ${getSnark("audience.fibbage.votesLabel", "votes", {})}</span></li>`).join("");
    return `<main class="layout audience-layout" data-fibbage-active="true" data-round-status="open">
      <header class="hero audience-hero"><div class="audience-hero-main"><p class="prejoin-kicker">Audience display · <span class="audience-pill audience-pill-minigame">Fibbage — Voting</span></p><h1 class="audience-title">Fibbage</h1></div><div class="hero-meta"><span class="audience-timer" data-fibbage-time-left>${timeLeft}</span><span>${totalVotes}/${eligibleN} voted</span></div></header>
      <section class="card audience-card audience-primary"><div class="audience-standings-head"><h2>Choices</h2><span class="audience-standings-mode">${totalVotes}/${eligibleN} voted</span></div><ul class="fibbage-choices-list audience-standings-big">${list}</ul><div class="audience-progress" aria-hidden="true"><span style="width:${pct}%"></span></div></section>
    </main>`;
  }
  if (fb.phase === "results") {
    const choices = fb.choices||[];
    const voteMap = {};
    Object.entries(fb.votes||{}).forEach(([tk,idx])=>{ const n=Number(idx); voteMap[n]=voteMap[n]||[]; voteMap[n].push(tk); });
    const revealed = fb.revealed||{all:false,singleIdx:null};
    let focusIdx = revealed.singleIdx;
    if (focusIdx!==null && focusIdx!==undefined && choices[focusIdx]) {
      const c = choices[focusIdx];
      const voters = voteMap[focusIdx]||[];
      const voterLabels = voters.map((tk)=> TEAM_COLORS.includes(tk)?`Team ${tk}`: escapeHtml(players.find((p)=>p.id===tk)?getPlayerName(players.find((p)=>p.id===tk)):tk)).join(", ") || "none";
      const authorLabels = c.isTruth? "TRUTH" : c.authorKeys.map((k)=> TEAM_COLORS.includes(k)?`Team ${k}`: escapeHtml(players.find((p)=>p.id===k)?getPlayerName(players.find((p)=>p.id===k)):k)).join(" + ");
      let colorCls="";
      let badge="";
      if (c.isTruth) { colorCls="is-truth"; badge="TRUTH"; }
      else if (voters.length>0) { colorCls="is-lie-picked"; badge=`FOOLED ${voters.length}`; }
      else { colorCls="is-lie-unpicked"; badge="UNPICKED"; }
      return `<main class="layout audience-layout" data-fibbage-active="true" data-round-status="locked">
        <header class="hero audience-hero audience-hero-spotlight"><div class="audience-hero-main"><p class="prejoin-kicker">Spotlight · <span class="audience-pill audience-pill-live">${badge}</span></p><h1 class="audience-title">Fibbage</h1></div></header>
        <section class="card fibbage-spotlight ${colorCls}">
          <div>
            <div class="spotlight-kicker">${badge}</div>
            <h2>"${escapeHtml(c.text)}"</h2>
            <div class="spotlight-meta">Picked by <strong>${escapeHtml(voterLabels)}</strong> — ${voters.length} vote${voters.length===1?"":"s"}</div>
            <div class="spotlight-author">— ${escapeHtml(authorLabels)}</div>
          </div>
        </section>
      </main>`;
    }
    const list = choices.map((c,i)=>{
      const voters = voteMap[i]||[];
      const voterLabels = voters.map((tk)=> TEAM_COLORS.includes(tk)?`Team ${tk}`: escapeHtml(players.find((p)=>p.id===tk)?getPlayerName(players.find((p)=>p.id===tk)):tk)).join(", ") || "none";
      const authorLabels = c.isTruth? "TRUTH" : c.authorKeys.map((k)=> TEAM_COLORS.includes(k)?`Team ${k}`: escapeHtml(players.find((p)=>p.id===k)?getPlayerName(players.find((p)=>p.id===k)):k)).join(" + ");
      let cls="";
      if (revealed.all) {
        if (c.isTruth) cls="is-truth";
        else if (voters.length>0) cls="is-lie-picked";
        else cls="is-lie-unpicked";
      }
      const showAuthor = revealed.all ? ` — ${escapeHtml(authorLabels)}` : "";
      const voterPart = revealed.all ? `<span class="muted">picked by ${escapeHtml(voterLabels)}</span>` : `<span class="muted">${voters.length} vote${voters.length===1?"":"s"} — hidden</span>`;
      return `<li class="fibbage-choice ${cls}">"${escapeHtml(c.text)}"${showAuthor} ${voterPart}</li>`;
    }).join("");
    const hideScores = shouldHideFibbageScores();
    const scoresHtml = hideScores ? "" : renderScores(players, getScores());
    return `<main class="layout audience-layout" data-fibbage-active="true" data-round-status="locked">
      <header class="hero audience-hero"><div class="audience-hero-main"><p class="prejoin-kicker">Audience display · <span class="audience-pill audience-pill-results">Fibbage — Results</span></p><h1 class="audience-title">Fibbage — Results</h1><p class="muted">${revealed.all ? "Revealed" : "Waiting for reveal"}</p></div></header>
      <section class="card audience-card audience-primary"><div class="audience-standings-head"><h2>All Choices ${revealed.all?"(revealed)":""}</h2></div><ul class="fibbage-choices-list audience-standings-big">${list}</ul></section>
      ${scoresHtml}
    </main>`;
  }
  return `<main class="layout audience-layout" data-fibbage-active="true" data-round-status="idle"><header class="hero audience-hero"><div class="audience-hero-main"><p class="prejoin-kicker">Audience display · <span class="audience-pill audience-pill-idle">Fibbage</span></p><h1 class="audience-title">Fibbage</h1><p class="muted">${escapeHtml(fb.phase)}</p></div></header></main>`;
}

// =============================================================================
// Player-led team selection — dedicated screens for host, players, audience
// =============================================================================
function renderTeamSelectPlayerPanel(settings, players, mePlayer) {
  const teamSelect = getTeamSelect();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, getControllerId());
  const producerIds = getSafeState("producerIds", []);
  const controllerId = getControllerId();
  const myTeam = getPlayerTeamColor(mePlayer.id, assignments);
  const maxPerTeam = Number(teamSelect.maxPerTeam) || 0;
  const teamCards = teamSelect.enabledTeams
    .map((teamColor) => {
      const members = players.filter((player) => player.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(player.id)) && assignments[player.id] === teamColor);
      const memberNames = members.length > 0
        ? members.map((p) => `<li>${escapeHtml(getPlayerName(p))}</li>`).join("")
        : `<li class="muted">${getSnark("player.teamSelect.emptyTeam", "No one here yet.")}</li>`;
      const isMine = myTeam === teamColor;
      const isFull = maxPerTeam > 0 && !isMine && members.length >= maxPerTeam;
      const countLabel = maxPerTeam > 0 ? `${members.length}/${maxPerTeam}` : `${members.length}`;
      const pickDisabled = teamSelect.locked || isFull;
      const pickLabel = isFull
        ? getSnark("player.teamSelect.fullBtn", "Full")
        : isMine ? getSnark("player.teamSelect.leaveBtn", "Leave") : getSnark("player.teamSelect.joinBtn", "Join");
      return `
        <div class="teamselect-card team-${teamColor} ${isMine ? "is-mine" : ""}">
          <div class="teamselect-card-head">
            <span class="team-pill team-${teamColor}">${teamColor}</span>
            <span class="teamselect-count">${countLabel}</span>
          </div>
          <ul class="teamselect-members">${memberNames}</ul>
          <button type="button" class="teamselect-pick" data-pick-team="${isMine ? "" : teamColor}" ${pickDisabled ? "disabled" : ""}>
            ${pickLabel}
          </button>
        </div>`;
    })
    .join("");

  return `
    <section class="card player-card">
      <h2>${getSnark("player.teamSelect.title", "Choose Your Team")}</h2>
      ${teamSelect.locked
        ? `<p class="teamselect-status is-locked">${getSnark("player.teamSelect.locked", "Teams are locked. Ask the Host to unlock them.")}</p>`
        : `<p class="muted">${getSnark("player.teamSelect.instruction", "Pick a team, see who's on it, and change whenever you like. Selections lock when the Host locks teams.")}</p>`}
      <div class="teamselect-grid">${teamCards}</div>
      <p class="muted" style="margin-top:0.7rem">${getSnark("player.teamSelect.youLabel", `You: <strong>${myTeam || getSnark("player.misc.unassigned", "Unassigned")}</strong>`, { team: myTeam || getSnark("player.misc.unassigned", "Unassigned") })}</p>
    </section>`;
}

function renderTeamSelectHostPanel(settings, round, players, controllerId) {
  const teamSelect = getTeamSelect();
  const maxPerTeam = Number(teamSelect.maxPerTeam) || 0;
  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, controllerId);
  const producerIds = getSafeState("producerIds", []);
  const nonControllerPlayers = players.filter((player) => player.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(player.id)));
  const unassigned = nonControllerPlayers.filter((player) => !getPlayerTeamColor(player.id, assignments));
  const teamToggles = TEAM_COLORS
    .map((teamColor) => {
      const enabled = teamSelect.enabledTeams.includes(teamColor);
      const count = nonControllerPlayers.filter((player) => assignments[player.id] === teamColor).length;
      const countLabel = maxPerTeam > 0 ? `${count}/${maxPerTeam}` : `${count}`;
      return `
        <label class="teamselect-enable ${enabled ? "is-enabled" : "is-disabled"} team-${teamColor}">
          <input type="checkbox" data-teamselect-enable="${teamColor}" ${enabled ? "checked" : ""} />
          <span class="team-pill team-${teamColor}">${teamColor}</span>
          <span class="teamselect-count">${countLabel}</span>
        </label>`;
    })
    .join("");

  const rosterRows = nonControllerPlayers
    .map((player) => {
      const selected = assignments[player.id] || "";
      return `
        <div class="team-assignment-row">
          <strong>${escapeHtml(getPlayerName(player))}</strong>
          <span class="team-pill ${selected ? `team-${selected}` : "team-none"}">${selected || "unassigned"}</span>
          <select data-team-player="${player.id}">
            <option value="">Unassigned</option>
            ${TEAM_COLORS.map((color) => `<option value="${color}" ${selected === color ? "selected" : ""}>${color}</option>`).join("")}
          </select>
        </div>`;
    })
    .join("");

  return `
    <section class="card host-panel">
      <h2>Team Selection</h2>
      <p class="muted" style="font-size:0.85rem">Players are choosing their own teams. Lock to stop changes, then close this screen.</p>

      <div class="settings-section">
        <details open>
          <summary>Enabled teams</summary>
          <div class="section-body">
            <div class="teamselect-enables">${teamToggles}</div>
            <p class="setting-helper">Unchecked teams are not joinable; players already on them are moved back to unassigned.</p>
          </div>
        </details>
      </div>

      <div class="settings-section">
        <details open>
          <summary>Team size limit</summary>
          <div class="section-body">
            <label>
              Max players per team
              <input type="number" id="teamselect-limit" min="0" max="42" step="1" value="${teamSelect.maxPerTeam || 0}" data-teamselect-limit />
            </label>
            <p class="setting-helper">0 = no limit. When set, players can't join a full team (switching between teams is still allowed while there's room). Host overrides below still work.</p>
          </div>
        </details>
      </div>

      <div class="settings-section">
        <details open>
          <summary>Move players (host override)</summary>
          <div class="section-body">
            ${nonControllerPlayers.length === 0
              ? `<p class="muted">No non-Host participants connected yet.</p>`
              : `<div class="team-assignment-list">${rosterRows}</div>`}
            ${unassigned.length > 0
              ? `<p class="setting-helper" style="margin-top:0.4rem">${unassigned.length} player(s) unassigned — assign them before opening buzzers.</p>`
              : ""}
          </div>
        </details>
      </div>

      <div class="host-actions">
        ${teamSelect.locked
          ? `<button type="button" data-teamselect-lock="false">Unlock Teams</button>`
          : `<button type="button" data-teamselect-lock="true">Lock Teams</button>`}
        <button type="button" data-teamselect-close>Close Team Selection</button>
      </div>

      <div class="status-strip">
        <span>Status: <strong>${teamSelect.locked ? "Locked" : "Open"}</strong></span>
        <span>Teams enabled: <strong>${teamSelect.enabledTeams.length}</strong></span>
        <span>Unassigned: <strong>${unassigned.length}</strong></span>
      </div>
    </section>`;
}

function renderTeamSelectAudienceDisplay(settings, players) {
  const teamSelect = getTeamSelect();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, getControllerId());
  const producerIds = getSafeState("producerIds", []);
  const controllerId = getControllerId();
  const maxPerTeam = Number(teamSelect.maxPerTeam) || 0;
  const teamColumns = teamSelect.enabledTeams
    .map((teamColor) => {
      const members = players.filter((player) => player.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(player.id)) && assignments[player.id] === teamColor);
      const memberNames = members.length > 0
        ? members.map((p) => `<li>${escapeHtml(getPlayerName(p))}</li>`).join("")
        : `<li class="muted">${getSnark("audience.teamSelect.empty", "No one here yet.")}</li>`;
      const countLabel = maxPerTeam > 0 ? `${members.length}/${maxPerTeam}` : `${members.length}`;
      const fillPct = maxPerTeam > 0 ? Math.min(100, Math.round((members.length / maxPerTeam) * 100)) : 0;
      const fillBar = maxPerTeam > 0 ? `<div class="audience-progress" aria-hidden="true"><span style="width:${fillPct}%"></span></div>` : "";
      return `
        <section class="card audience-card audience-team-card team-${teamColor}">
          <div class="audience-standings-head"><h2><span class="team-pill team-${teamColor}">${teamColor}</span></h2><span class="audience-standings-mode teamselect-count">${countLabel}</span></div>
          <ul class="bingo-standings audience-standings-big">${memberNames}</ul>
          ${fillBar}
        </section>`;
    })
    .join("");

  return `
    <main class="layout audience-layout" data-teamselect-active="true" data-round-status="idle">
      <header class="hero audience-hero">
        <div class="audience-hero-main">
          <p class="prejoin-kicker">Audience display · <span class="audience-pill ${teamSelect.locked ? "audience-pill-locked" : "audience-pill-open"}">${teamSelect.locked ? "Locked" : "Open"}</span></p>
          <h1 class="audience-title">${getSnark("audience.teamSelect.title", "Team Selection")}</h1>
          <p class="muted">${getSnark("audience.teamSelect.subtitle", "Players are picking their teams.")}</p>
        </div>
      </header>
      <section class="audience-grid audience-teams-grid">${teamColumns}</section>
    </main>`;
}

// =============================================================================
// Coopertition player area — group setup gate, per-slot buzzers, shared text
// box, horizontal personal score strip. Slot order left-to-right: Q | B | P.
// =============================================================================
// Returns a blocking card (setup / mobile) when the device cannot play yet,
// otherwise null so the caller falls through to the mode-specific panel.
function renderCoopGate(settings, mePlayer) {
  if (!isCoopMode(settings)) return null;
  const roster = getMyCoopRoster();
  if (!roster || coopEditing) return renderCoopSetupCard(settings, mePlayer, roster);
  const count = getCoopSlotCount(mePlayer.id);
  if (count > 1 && isMobileDevice()) {
    return `
      <section class="card player-card coop-blocked-card">
        <h2>${getSnark("player.coop.mobileBlockedTitle", "Desktop play required")}</h2>
        <p class="muted">${getSnark("player.coop.mobileBlockedBody", "Groups of 2–3 need a keyboard (Q/B/P). Switch this device to 1 player or join from a computer.")}</p>
        <div class="host-actions"><button type="button" data-coop-edit>${getSnark("player.coop.editGroupButton", "Edit group")}</button></div>
      </section>
    `;
  }
  return null;
}

function renderCoopSetupCard(settings, mePlayer, roster) {
  const mount = getApp() || app;
  let count = getSavedCoopCount();
  try {
    const domCount = parseInt(mount?.querySelector("#coop-count")?.value, 10);
    if (domCount >= 1 && domCount <= 3) count = domCount;
  } catch {}
  if (roster && coopEditing && !mount?.querySelector("#coop-count")) {
    count = clamp(roster.slots.length, 1, 3);
  }
  const savedNames = getSavedCoopNames();
  const groupDefault = roster?.group || getPlayerName(mePlayer) || "";
  const nameFields = count > 1
    ? [0, 1, 2].slice(0, count).map((i) => {
        const hint = getCoopKeyHint(i, count, settings.optionCount);
        const prefill = roster?.slots?.[i] || savedNames[i] || "";
        return `
          <label>Player ${i + 1} name (key ${hint})
            <input data-coop-input id="coop-name-${i}" type="text" maxlength="32" value="${escapeHtml(prefill)}" placeholder="Player ${i + 1}" />
          </label>`;
      }).join("")
    : `<p class="muted">${getSnark("player.coop.singlePlayerHint", "With 1 player the group name is used as-is.")}</p>`;
  return `
    <section class="card player-card coop-setup-card">
      <h2>${roster ? getSnark("player.coop.editTitle", "Edit group") : getSnark("player.coop.setupTitle", "Set up your group")}</h2>
      <p class="muted">${getSnark("player.coop.setupBody", "The group name shows on the scoreboard. Each player gets their own buzzer and score.")}</p>
      <label>Group name
        <input data-coop-input id="coop-group" type="text" maxlength="32" value="${escapeHtml(mount?.querySelector("#coop-group")?.value ?? groupDefault)}" placeholder="Group name" />
      </label>
      <label>Players on this device
        <select data-coop-input id="coop-count">
          <option value="1" ${count === 1 ? "selected" : ""}>1</option>
          <option value="2" ${count === 2 ? "selected" : ""}>2</option>
          <option value="3" ${count === 3 ? "selected" : ""}>3</option>
        </select>
      </label>
      ${nameFields}
      <div class="host-actions" style="margin-top:0.6rem">
        <button type="button" class="primary-action" data-coop-submit>${getSnark("player.coop.saveButton", "Save group")}</button>
        ${roster ? `<button type="button" data-coop-cancel>${getSnark("player.coop.cancelButton", "Cancel")}</button>` : ""}
      </div>
    </section>
  `;
}

// Horizontal personal score strip — one cell per live slot, same left-to-right
// order as the buzzers above it.
function renderCoopStrip(settings, round, deviceId, count) {
  const scores = getScores();
  const isRepPhase = round.status === ROUND_STATUSES.ROULETTE && round.roulette?.active;
  const repKey = isRepPhase ? getRouletteRepKeyForDevice(round.roulette, deviceId) : null;
  const cells = [];
  for (let slot = 0; slot < count; slot++) {
    const key = getCoopScoreKey(deviceId, slot);
    const name = getCoopSlotName(deviceId, slot);
    const hint = getCoopKeyHint(slot, count, settings.optionCount);
    const score = Number(scores[key] || 0);
    const mood = getCoopCharMoodForKey(key, round);
    const muted = isCoopSlotMuted(settings, deviceId, slot);
    const picker = repKey === key ? " is-picker" : "";
    cells.push(`
      <div class="coop-strip-cell${picker}${muted ? " is-muted" : ""}" data-score-key="${escapeHtml(key)}">
        ${getCoopCharHtml(slot, mood, "", key)}
        <span class="coop-strip-name">${escapeHtml(name)}${hint ? ` <kbd>${hint}</kbd>` : ""}</span>
        <strong data-score-value>${score}</strong>
      </div>`);
  }
  return `<div class="coop-strip coop-strip-${count}">${cells.join("")}</div>`;
}

// One shared buzzer per group (Jeopardy rules): the normal option layout,
// rendered once and locked until a slot buzzes in via Q/B/P. The first slot
// in unlocks the grid and takes the points. Single-player devices answer
// on the grid directly.
function renderCoopGroupBuzzer(settings, round, deviceId, count) {
  const control = round.coopControl || null;
  const controlParsed = parseCoopScoreKey(control);
  const mine = Boolean(controlParsed) && controlParsed.deviceId === deviceId;
  const taken = Boolean(control) && !mine;
  const controlName = control ? getCoopControlName(round) : "";
  const closed = round.status !== ROUND_STATUSES.OPEN;
  const deviceDisabled = !isPlayerBuzzerEnabled(settings, deviceId);
  const rebuzzAllowed = Boolean(settings.rebuzzAllowed);
  const timeLeftCs = getTimeLeftCs(round, settings);

  const controlKey = mine ? control : null;
  const controlBuzzed = controlKey ? (round.buzzedPlayerIds || []).includes(controlKey) : false;
  const gridOff = closed || deviceDisabled || round.screw?.active
    || (count > 1 && !mine)
    || (controlKey && !rebuzzAllowed && controlBuzzed);
  const optOff = (opt) => gridOff || !isOptionEnabled(settings, opt)
    || (controlKey && isPlayerAtOptionLimit(round, settings, controlKey, opt));
  const dis = (opt) => (optOff(opt) ? "disabled" : "");
  const showValue = round.status === ROUND_STATUSES.OPEN || round.status === ROUND_STATUSES.LOCKED;
  const roundLabel = showValue
    ? `<span class="diamond-value">${computeBasePoints(settings, timeLeftCs, round)}</span>`
    : "";

  let grid = "";
  if (settings.optionCount === 1) {
    grid = `<button type="button" class="big-red" data-coop-buzz="1" ${dis(1)}>${singleBuzzerContent()}</button>`;
  } else if (settings.optionCount === 4) {
    const coopAssignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
    const coopTeamColor = getPlayerTeamColor(deviceId, coopAssignments);
    const coopTeamButtonClass = coopTeamColor ? `team-buzzer team-${coopTeamColor}` : "";
    const coopDefaultBuzzerClass = coopTeamButtonClass ? "" : ["", "buzzer-a", "buzzer-b", "buzzer-x", "buzzer-y"];
    const button = (opt, cls) => {
      const extraClass = coopDefaultBuzzerClass ? coopDefaultBuzzerClass[opt] : "";
      const baseClass = coopTeamButtonClass ? `${cls} ${coopTeamButtonClass}` : cls;
      const fullClass = [baseClass, extraClass].filter(Boolean).join(" ");
      return `<button type="button" class="${fullClass}" data-coop-buzz="${opt}" ${dis(opt)}>${buzzerButtonContent(opt)}</button>`;
    };
    grid = renderChoiceLayout4(
      normalizeChoiceLayout(settings.choiceLayout),
      [[1, "pos-a"], [2, "pos-x"], [3, "pos-b"], [4, "pos-y"]],
      button,
      roundLabel,
    );
  } else if (settings.optionCount === 6) {
    grid = `<div class="six-grid">${[1, 2, 3, 4, 5, 6]
      .map((opt) => `<button type="button" data-coop-buzz="${opt}" ${dis(opt)}>${buzzerButtonContent(opt)}</button>`).join("")}</div>`;
  } else if (settings.optionCount === 8) {
    grid = `<div class="eight-grid">${[1, 2, 3, 4, 5, 6, 7, 8]
      .map((opt) => `<button type="button" data-coop-buzz="${opt}" ${dis(opt)}>${buzzerButtonContent(opt)}</button>`).join("")}</div>`;
  } else {
    grid = `<div class="abxy">${[1, 2, 3, 4].filter((opt) => opt <= settings.optionCount)
      .map((opt) => `<button type="button" data-coop-buzz="${opt}" ${dis(opt)}>${buzzerButtonContent(opt)}</button>`).join("")}</div>`;
  }

  const stateLine = deviceDisabled
    ? getSnark("player.coop.slotDisabled", "Disabled by the host.")
    : closed
      ? getSnark("player.buzzer.buzzersClosed", "Buzzers are currently closed.")
      : taken
        ? getSnark("player.coop.hasControl", `${controlName} has control.`, { player: controlName })
        : mine
          ? getSnark("player.coop.haveControl", `${controlName} has control — pick an answer.`, { player: controlName })
          : count > 1
            ? getSnark("player.coop.firstBuzzHint", "First to buzz gets control — Q/B/P!", { })
            : getSnark("player.buzzer.buzzNow", "Buzz now.");
  const isRepPhase = round.status === ROUND_STATUSES.ROULETTE && round.roulette?.active;
  const picker = isRepPhase && mine ? " is-picker" : "";
  return `
    <div class="coop-slot coop-shared-grid${picker}">
      ${grid}
      <p class="muted coop-slot-state">${stateLine}</p>
    </div>`;
}

function renderCoopPlayerArea(settings, round, mePlayer, timeLeftCs) {
  const deviceId = mePlayer.id;
  const count = getCoopSlotCount(deviceId);
  const coopKeyLegend = renderCoopKeyLegend(deviceId, count);
  const group = getCoopGroupName(deviceId, getPlayerName(mePlayer));
  const timeText = timeLeftCs === null || timeLeftCs === undefined ? getSnark("player.buzzer.noTimerLabel", "No timer") : `${formatSeconds(timeLeftCs)}s`;
  const editBtn = settings.coopAllowEdit
    ? `<div class="host-actions"><button type="button" data-coop-edit>${getSnark("player.coop.editGroupButton", "Edit group")}</button></div>`
    : "";

  if (round.status === ROUND_STATUSES.ROULETTE) {
    return renderCoopRoulettePanel(settings, round, mePlayer, count, group, editBtn);
  }

  if (settings.inputMode === "text") {
    const activeSlot = clamp(coopTextSlot, 0, count - 1);
    const alreadyBuzzed = (round.buzzedPlayerIds || []).includes(getCoopScoreKey(deviceId, activeSlot));
    const rebuzzAllowed = Boolean(settings.rebuzzAllowed);
    const playerDisabled = !isPlayerBuzzerEnabled(settings, deviceId);
    const closed = round.status !== ROUND_STATUSES.OPEN;
    const controlTakenByOther = count > 1 && round.coopControl && round.coopControl !== getCoopScoreKey(deviceId, activeSlot);
    const controlName = controlTakenByOther ? getCoopControlName(round) : "";
    const disabledAttr = closed || (!rebuzzAllowed && alreadyBuzzed) || playerDisabled || controlTakenByOther ? "disabled" : "";
    const tabs = count > 1
      ? `<div class="coop-text-tabs">${[0, 1, 2].slice(0, count).map((slot) => {
          const on = slot === activeSlot ? "is-on" : "";
          return `<button type="button" class="toggle-chip ${on}" data-coop-text-tab="${slot}">${escapeHtml(getCoopSlotName(deviceId, slot))} <kbd>${getCoopKeyHint(slot, count, settings.optionCount)}</kbd></button>`;
        }).join("")}</div>`
      : "";
    const helper = playerDisabled
      ? getSnark("player.buzzer.answerDisabledByHost", "Your answer input is disabled by the Host.")
      : closed
        ? getSnark("player.buzzer.answersClosed", "Answers are currently closed.")
        : !rebuzzAllowed && alreadyBuzzed
          ? getSnark("player.buzzer.alreadyAnswered", "You already submitted an answer this round.")
          : controlTakenByOther
            ? getSnark("player.coop.hasControl", `${controlName} has control.`, { player: controlName })
            : getSnark("player.buzzer.typeAnswerSubmit", "Type your answer and submit.");
    return `
      <section class="card player-card coop-player-card">
        <h2>${escapeHtml(group)}</h2>
        <p class="muted">${helper}</p>
        <p class="muted">${getSnark("player.buzzer.timeLeftLabel", "Time left")}: <strong data-live-time-left>${timeText}</strong></p>
        ${coopKeyLegend}
        ${tabs}
        <div class="text-entry">
          <input id="answer-entry" type="text" maxlength="120" placeholder="${getSnark("player.buzzer.answerPlaceholder", "Type your answer")}" ${disabledAttr} />
          <button data-answer-submit ${disabledAttr}>${getSnark("player.buzzer.submitAnswerButton", "Submit Answer")}</button>
        </div>
        ${renderCoopStrip(settings, round, deviceId, count)}
        ${editBtn}
      </section>
    `;
  }

  return `
    <section class="card player-card coop-player-card">
      <h2>${escapeHtml(group)}</h2>
      <p class="muted">${getSnark("player.buzzer.timeLeftLabel", "Time left")}: <strong data-live-time-left>${timeText}</strong></p>
      ${coopKeyLegend}
      ${renderCoopGroupBuzzer(settings, round, deviceId, count)}
      ${renderCoopStrip(settings, round, deviceId, count)}
      ${editBtn}
    </section>
  `;
}

// Coop pick-a-value panel — the device's rep (last correct slot) stops for
// the whole group. Dance face + highlight telegraph the picker.
function renderCoopRoulettePanel(settings, round, mePlayer, count, group, editBtn) {
  const roulette = round.roulette || {};
  const deviceId = mePlayer.id;
  const repKey = getRouletteRepKeyForDevice(roulette, deviceId);
  const repSlot = parseCoopScoreKey(repKey)?.slot ?? 0;
  const repName = getCoopSlotName(deviceId, repSlot, getPlayerName(mePlayer));
  const currentFrame = getRouletteFrame(roulette);
  const playerSelection = roulette.selections?.[deviceId] || null;
  const completedCount = Array.isArray(roulette.completedPlayerIds) ? roulette.completedPlayerIds.length : 0;
  const expectedCount = getRouletteExpectedCount(roulette);
  const canStop = isRoulettePlayerAllowed(roulette, deviceId) && !playerSelection;
  const displayedValue = playerSelection ? Number(playerSelection.value || 0) : currentFrame.value;
  const displayedLabel = playerSelection ? getSnark("player.roulette.lockedLabel", "Locked") : currentFrame.label;
  return `
    <section class="card player-card roulette-card coop-player-card">
      <h2>${getSnark("player.roulette.title", "Pick a Value")}</h2>
      <p class="muted">${getSnark("player.coop.repStops", `${repName} stops for ${group}.`, { rep: repName, group })}</p>
      <div class="coop-slot is-picker">
        <div class="coop-slot-head">${getCoopCharHtml(repSlot, getCoopCharMoodForKey(repKey, round), "", repKey)}<strong>${escapeHtml(repName)}</strong></div>
      </div>
      <div class="roulette-display" aria-live="polite">
        <span class="roulette-value">${displayedValue}</span>
        <span class="roulette-label">${displayedLabel}</span>
      </div>
      <p class="muted">${getSnark("player.roulette.playersLocked", `${completedCount}/${expectedCount} players locked in.`, { completed: completedCount, expected: expectedCount })}</p>
      ${playerSelection
        ? `<p class="roulette-locked-note">${getSnark("player.roulette.youLocked", `You locked in ${Number(playerSelection.value || 0)}.`, { value: Number(playerSelection.value || 0) })}</p>`
        : `<button type="button" class="roulette-stop" data-roulette-stop ${canStop ? "" : "disabled"}>${getSnark("player.roulette.stopButton", "STOP")}</button>`}
      ${renderCoopStrip(settings, round, deviceId, count)}
      ${editBtn}
    </section>
  `;
}

// Keyboard legend shown on the player buzzer card only. Other Q/B/P hints
// (setup labels, score strip, snark, host helper) deliberately stay unchanged.
function renderNormalKeyLegend(settings) {
  const layout = normalizeChoiceLayout(settings.choiceLayout);
  const rows = layout === "diamond"
    ? [`<kbd>W</kbd>/<kbd>↑</kbd> Y`, `<kbd>A</kbd>/<kbd>←</kbd> X`, `<kbd>S</kbd>/<kbd>↓</kbd> A`, `<kbd>D</kbd>/<kbd>→</kbd> B`]
    : layout === "grid"
      ? [`<kbd>Q</kbd><kbd>W</kbd><kbd>E</kbd> = 1–3`, `<kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> = 4–6`]
      : [`<kbd>1</kbd>–<kbd>8</kbd> pick an option`];
  return `<div class="key-legend"><span class="key-legend-title">Keyboard</span>${rows.map((row) => `<span class="key-legend-row">${row}</span>`).join("")}</div>`;
}

function renderCoopKeyLegend(deviceId, count) {
  if (count <= 1) return "";
  const rows = [];
  for (let slot = 0; slot < count; slot++) {
    const keys = COOP_CLUSTER_CODES[slot]
      .map((code) => `<kbd>${escapeHtml(KEY_CODE_LABELS[code] || code)}</kbd>`)
      .join("");
    rows.push(`<span class="key-legend-row"><span class="key-legend-name">${escapeHtml(getCoopSlotName(deviceId, slot))}</span>${keys}</span>`);
  }
  const buzzKeys = count === 2
    ? `<kbd>Q</kbd>/<kbd>P</kbd>`
    : `<kbd>Q</kbd>/<kbd>B</kbd>/<kbd>P</kbd>`;
  rows.push(`<span class="key-legend-row">${buzzKeys} buzz in</span>`);
  return `<div class="key-legend"><span class="key-legend-title">Option keys</span>${rows.join("")}</div>`;
}

// =============================================================================
// Player buzzer panel — shows appropriate UI depending on game state
// (roulette, screw, buttons, text entry, etc.)
// =============================================================================
function renderBuzzerPanel(settings, round, mePlayer, timeLeftCs) {
  const keyLegend = renderNormalKeyLegend(settings);
  if (isCoopMode(settings) && !isControllerPlayer() && !isProducer()) {
    const gate = renderCoopGate(settings, mePlayer);
    if (gate) return gate;
  }
  if (isBingoMode()) return renderBingoPlayerPanel(settings, mePlayer);
  if (isDisOrDatMode()) return renderDisOrDatPlayerPanel(settings, mePlayer);
  if (isFibbageMode()) return renderFibbagePlayerPanel(settings, mePlayer);
  if (isQuixortMode()) return renderQuixortPlayerPanel(settings, mePlayer);
  if (isRoadkillMode()) return renderRoadkillPlayerPanel(settings, mePlayer);
  if (isFourwayMode()) {
    if (isControllerPlayer() || isProducer()) return "";
    return renderFourwayPlayerPanel(settings, mePlayer);
  }
  console.log("renderBuzzerPanel: status=", round?.status, "timeLeftCs=", timeLeftCs, "me=", mePlayer?.id);
  // Host/producer have the full host panel already — no buzzer card needed.
  if (isControllerPlayer() || isProducer()) {
    return "";
  }
  if (isPlayerKicked(mePlayer.id, settings)) {
    return `
      <section class="card player-card">
        <h2>${getSnark("player.kicked.title", "Removed by host")}</h2>
        <p class="muted">${getSnark("player.kicked.body", "The host removed you from this game. You can watch the audience display — ask the host to re-admit you to buzz again.")}</p>
      </section>
    `;
  }
  if (isCoopMode(settings)) {
    return renderCoopPlayerArea(settings, round, mePlayer, timeLeftCs);
  }

  const teamAssignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
  const myTeamColor = getPlayerTeamColor(mePlayer.id, teamAssignments);
  const teamButtonClass = myTeamColor ? `team-buzzer team-${myTeamColor}` : "";
  const appendTeamButtonClass = (baseClass = "") => {
    if (!teamButtonClass) {
      return baseClass;
    }
    return baseClass ? `${baseClass} ${teamButtonClass}` : teamButtonClass;
  };
  const myScore = Number(getScores()[getScoreKeyForPlayer(mePlayer.id, settings, teamAssignments)] || 0);
  const myScoreLine = `<p class="muted">${getSnark("player.buzzer.scoreLabel", "Score")}: <strong>${myScore}</strong></p>`;
  if (settings.teamModeEnabled && !myTeamColor) {
    return `
      <section class="card player-card">
        <h2>${getSnark("player.buzzer.waitingTeamAssignment", "Waiting For Team Assignment")}</h2>
        <p class="muted">${getSnark("player.buzzer.waitingTeamAssignmentBody", "The Host must assign you to an alliance before your buzzer appears.")}</p>
      </section>
    `;
  }

  if (round.status === ROUND_STATUSES.ROULETTE) {
    return renderRoulettePanel(settings, round, mePlayer);
  }

  // Show screw player selection UI if INDIVIDUAL screw is active but screwee not yet selected
  if (isVictimScrewActive(round) && !round.screw?.screweeId && mePlayer.id === round.screw?.screwerId) {
    const targets = getScrewEligibleVictims(mePlayer.id, { settings, assignments: teamAssignments });
    const playerButtons = targets
      .map((p) => `<button type="button" data-screw-player="${p.id}">${escapeHtml(getPlayerName(p))}</button>`)
      .join("") || `<p class="muted">No eligible targets.</p>`;
    
    return `
      <section class="card player-card">
        <h2>${getSnark("player.screw.selectTitle", "Select Who to Screw")}</h2>
        <p class="muted">${getSnark("player.screw.selectPrompt", "Choose another player to screw over:")}</p>
        <div class="screw-player-list">${playerButtons}</div>
        <div style="margin-top:0.5rem"><button type="button" data-screw-cancel>Cancel screw</button></div>
      </section>
    `;
  }

  // Show "hold up, a screw is getting used" message for other players during INDIVIDUAL screw
  if (isVictimScrewActive(round) && mePlayer.id !== round.screw?.screwerId && mePlayer.id !== round.screw?.screweeId) {
    const timeText = getScrewTimerMs(round) !== null
      ? formatSeconds(Math.ceil(getScrewTimerMs(round) / 10))
      : getSnark("player.screw.pending", "pending");
    const screweeName = getScrewScreweeName(round.screw);
    
    return `
      <section class="card player-card">
        <h2>${getSnark("player.screw.holdUp", "Hold Up!")}</h2>
        <p class="muted">${screweeName
          ? getSnark("player.screw.inUseOn", `A screw is being used by ${round.screw.screwerName} on ${screweeName}.`, { screwer: round.screw.screwerName, screwee: screweeName })
          : getSnark("player.screw.selecting", `${round.screw.screwerName} is selecting a target...`, { screwer: round.screw.screwerName })}</p>
        <p class="muted">${getSnark("player.screw.timeLabel", "Time")}: <strong>${timeText}s</strong></p>
      </section>
    `;
  }

  // Show screw timer UI for the screwee (INDIVIDUAL screw only, all input modes)
  if (isVictimScrewActive(round) && mePlayer.id === round.screw?.screweeId) {
    // Post-buzz: answer locked in, waiting for the host's ruling — don't
    // leave dead buzzers up.
    const pendingId = getSafeState("pendingLogId", null);
    let pendingEntry = null;
    try { pendingEntry = (getLog() || []).find((e) => e && e.id === pendingId) || null; } catch {}
    const iBuzzed = Array.isArray(round.buzzedPlayerIds) && round.buzzedPlayerIds.includes(mePlayer.id);
    if ((pendingEntry && pendingEntry.playerId === mePlayer.id) || (iBuzzed && round.status === ROUND_STATUSES.LOCKED)) {
      const answerBits = pendingEntry
        ? pendingEntry.answerText
          ? `&ldquo;${escapeHtml(String(pendingEntry.answerText).slice(0, 80))}&rdquo;`
          : (pendingEntry.option !== null && pendingEntry.option !== undefined ? `Option ${escapeHtml(String(pendingEntry.option))}` : "")
        : "";
      return `
        <section class="card player-card">
          <h2>${getSnark("player.screw.answerSubmitted", "Answer submitted!")}</h2>
          ${answerBits ? `<p class="muted">${answerBits}</p>` : ""}
          <p class="muted">${getSnark("player.screw.waitingRuling", "Waiting for the host's ruling.")}</p>
        </section>
      `;
    }
    const timeText = getScrewTimerMs(round) !== null
      ? formatSeconds(Math.ceil(getScrewTimerMs(round) / 10))
      : getSnark("player.screw.waiting", "waiting");
    const buzzerDisabled = getScrewTimerMs(round) === null || getScrewTimerMs(round) <= 0;
    const disabledAttr = buzzerDisabled ? "disabled" : "";
    const screweeHead = `
          <h2>${getSnark("player.screw.youreScrewed", "You're Being Screwed!")}</h2>
          <p class="muted">${getSnark("player.screw.timerLabel", "Screw timer")}: <strong data-screw-timer>${timeText}s</strong></p>
          <p class="muted">${getSnark("player.screw.answerQuickly", "Answer quickly!")}</p>`;
    if (settings.inputMode === "text") {
      return `
        <section class="card player-card">
          ${screweeHead}
          <div class="text-entry">
            <input id="answer-entry" type="text" maxlength="120" placeholder="${getSnark("player.buzzer.answerPlaceholder", "Type your answer")}" ${disabledAttr} />
            <button class="${appendTeamButtonClass()}" data-answer-submit ${disabledAttr}>${getSnark("player.buzzer.submitAnswerButton", "Submit Answer")}</button>
          </div>
        </section>
      `;
    }
    
    if (settings.optionCount === 1) {
      return `
        <section class="card player-card">
          ${screweeHead}
          ${keyLegend}
          <button type="button" class="${appendTeamButtonClass("big-red")}" data-buzz="1" ${disabledAttr}>${singleBuzzerContent()}</button>
        </section>
      `;
    }

    if (settings.optionCount === 6 || settings.optionCount === 8) {
      const count = settings.optionCount;
      const buttons = Array.from({ length: count }, (_, i) => i + 1)
        .map((opt) => {
          const optDisabled = disabledAttr || !isOptionEnabled(settings, opt) || isPlayerAtOptionLimit(round, settings, mePlayer.id, opt) ? "disabled" : "";
          return `<button type="button" class="${appendTeamButtonClass()}" data-buzz="${opt}" ${optDisabled}>${buzzerButtonContent(opt)}</button>`;
        })
        .join("");
      return `
        <section class="card player-card">
          ${screweeHead}
          ${keyLegend}
          <div class="${count === 6 ? "six-grid" : "eight-grid"}">${buttons}</div>
        </section>
      `;
    }
    
    if (settings.optionCount === 4) {
      const defaultBuzzerClass = teamButtonClass ? "" : ["", "buzzer-a", "buzzer-b", "buzzer-x", "buzzer-y"];
      const button = (opt, cls) => {
        const extraClass = defaultBuzzerClass ? defaultBuzzerClass[opt] : "";
        const fullClass = [appendTeamButtonClass(cls), extraClass].filter(Boolean).join(" ");
        return `<button type="button" class="${fullClass}" data-buzz="${opt}" ${disabledAttr}>${buzzerButtonContent(opt)}</button>`;
      };
      const showValue = round.status === ROUND_STATUSES.OPEN || round.status === ROUND_STATUSES.LOCKED;
      const roundLabel = showValue
        ? settings.scoringMode === "jack"
          ? `<span class="diamond-value">${settings.jackMultiplier}x</span>`
          : `<span class="diamond-value">${computeBasePoints(settings, timeLeftCs, round)}</span>`
        : "";
      return `
        <section class="card player-card">
          ${screweeHead}
          ${keyLegend}
          ${renderChoiceLayout4(normalizeChoiceLayout(settings.choiceLayout), [[1, "pos-a"], [2, "pos-x"], [3, "pos-b"], [4, "pos-y"]], button, roundLabel)}
        </section>
      `;
    }
    // Fallback for any other option count: generic grid.
    const fallbackButtons = Array.from({ length: settings.optionCount || 4 }, (_, i) => i + 1)
      .map((opt) => `<button type="button" class="${appendTeamButtonClass()}" data-buzz="${opt}" ${disabledAttr}>${buzzerButtonContent(opt)}</button>`)
      .join("");
    return `
      <section class="card player-card">
        ${screweeHead}
        ${keyLegend}
        <div class="six-grid">${fallbackButtons}</div>
      </section>
    `;
  }

  const disabled = round.status !== ROUND_STATUSES.OPEN;
  const alreadyBuzzed = round.buzzedPlayerIds.includes(mePlayer.id);
  const rebuzzAllowed = Boolean(settings.rebuzzAllowed);
  const teamAlreadyBuzzed = settings.teamModeEnabled && settings.teamScoringMode === "shared" && !rebuzzAllowed
    ? getAllBuzzedTeamMemberIds(mePlayer.id, currentParticipants(), teamAssignments).some((id) => round.buzzedPlayerIds.includes(id))
    : false;
  const playerDisabled = !isPlayerBuzzerEnabled(settings, mePlayer.id);
  const screwInProgress = isVictimScrewActive(round);
  const screwUsedByMe = round.screwsUsedBy?.includes(mePlayer.id);
  const screwBlockedMe = isScrewBlocked(mePlayer.id, settings);
  const screwAvailable = settings.allowScrewing && !screwUsedByMe && !screwBlockedMe && !screwInProgress;
  const globalDisabled = disabled || (!rebuzzAllowed && (alreadyBuzzed || teamAlreadyBuzzed)) || playerDisabled || screwInProgress;
  const helperText = playerDisabled
    ? getSnark("player.buzzer.buzzerDisabledByHost", "Your buzzer is disabled by the Host.")
    : disabled
    ? getSnark("player.buzzer.buzzersClosed", "Buzzers are currently closed.")
    : teamAlreadyBuzzed
      ? getSnark("player.buzzer.teamAlreadyBuzzed", "Your team already buzzed this round.")
    : !rebuzzAllowed && alreadyBuzzed
      ? getSnark("player.buzzer.alreadyBuzzed", "You already buzzed this round.")
      : screwInProgress
      ? getSnark("player.buzzer.screwInProgress", "A screw is in progress.")
      : getSnark("player.buzzer.buzzNow", "Buzz now.");
  const notice = getRecentBuzzNotice();
  const timeText = timeLeftCs === null || timeLeftCs === undefined ? getSnark("player.buzzer.noTimerLabel", "No timer") : `${formatSeconds(timeLeftCs)}s`;
  const usingTextEntry = settings.inputMode === "text";
  
  // Option display order (scrambled in all-screw mode)
  const optionOrder = getPlayerOptionOrder(settings, round, mePlayer.id);

  // All-screw status for renderScrewAction
  const isAllScrewMode = isAllScrewActive(round);
  const allScrewGranted = isAllScrewMode && (round.screw?.grantedPlayerIds || []).includes(mePlayer.id);
  const allScrewUsed = isAllScrewMode && (round.screwsUsedBy || []).includes(mePlayer.id);

  
// If you came here just to find this, I am both impressed and disappointed.
  if (usingTextEntry) {
    if (fYouEasterEggUnlocked && settings.fYouEasterEggEnabled) {
      return `
        <section class="card player-card easter-egg-card">
          <h2>${escapeHtml(getSnark("player.easteregg.heading", F_YOU_EASTER_EGG_H2))}</h2>
          <p class="muted">
            This F You easter egg comes about by the fact that in the series "You Don't Know Jack" which this buzzer system is designed to allow for the recreation of games of, if you were to type "Fuck You" in a text field you would get scolded by the host (something like "F*** me? no F*** you") and lose some points the first time, the second time you would get told how unoriginal you are, and the third time the game would just end, I am here to emulate that, Your score has been decreased, and im sure your scolding will come in a moment or two, I guess you are either a fan of jack and just curious if I did something like this, a programmer who found this in the README, or most likely, a 30 year old degenerate living in the basement of your parents home (or your name is either SomeNightYT, fullwizard, or Psych82, hi guys!) whichever way you found yourself here, welcome! Consider this your entry into a club you will want out of right away
            <br /><br />-- Hedgehawk11 <3
            <br /><br />P.S. You might have noticed I'm giving you the Full Stream treatment here, which means its time for the chicken:
            <a href="https://www.youtube.com/watch?v=xEDIkKXPIHs" target="_blank" rel="noopener noreferrer">https://www.youtube.com/watch?v=xEDIkKXPIHs</a>
          </p>
          <div class="easter-egg-actions">
            <button type="button" data-f-you-close>${getSnark("player.easteregg.closeButton", "Let me play again")}</button>
          </div>
        </section>
      `;
    }

    const disabledAttr = globalDisabled ? "disabled" : "";
    const textHelper = playerDisabled
      ? getSnark("player.buzzer.answerDisabledByHost", "Your answer input is disabled by the Host.")
      : disabled
      ? getSnark("player.buzzer.answersClosed", "Answers are currently closed.")
      : teamAlreadyBuzzed
        ? getSnark("player.buzzer.teamAlreadyAnswered", "Your team already answered this round.")
      : !rebuzzAllowed && alreadyBuzzed
        ? getSnark("player.buzzer.alreadyAnswered", "You already submitted an answer this round.")
        : screwInProgress
        ? getSnark("player.buzzer.screwInProgress", "A screw is in progress.")
        : getSnark("player.buzzer.typeAnswerSubmit", "Type your answer and submit.");

    return `
      <section class="card player-card">
        <h2>${getSnark("player.buzzer.yourAnswerTitle", "Your Answer")}</h2>
        <p class="muted">${textHelper}</p>
        ${myScoreLine}
        <p class="muted">${getSnark("player.buzzer.timeLeftLabel", "Time left")}: <strong data-live-time-left>${timeText}</strong></p>
        ${notice ? `<p class="muted">${notice}</p>` : ""}
        <div class="text-entry">
          <input id="answer-entry" type="text" maxlength="120" placeholder="${getSnark("player.buzzer.answerPlaceholder", "Type your answer")}" ${disabledAttr} />
          <button class="${appendTeamButtonClass()}" data-answer-submit ${disabledAttr}>${getSnark("player.buzzer.submitAnswerButton", "Submit Answer")}</button>
        </div>
        ${renderScrewAction({ settings, screwBlockedMe, screwUsedByMe, screwInProgress, screwAvailable, disabled, playerDisabled, isAllScrew: isAllScrewMode, allScrewGranted, allScrewUsed })}
      </section>
    `;
  }

  if (settings.optionCount === 1) {
    const optionDisabled = !isOptionEnabled(settings, 1) || isPlayerAtOptionLimit(round, settings, mePlayer.id, 1);
    const disabledAttr = globalDisabled || optionDisabled ? "disabled" : "";
    const screwBtn = renderScrewAction({ settings, screwBlockedMe, screwUsedByMe, screwInProgress, screwAvailable, disabled, playerDisabled, isAllScrew: isAllScrewMode, allScrewGranted, allScrewUsed });
    
    return `
      <section class="card player-card">
        <h2>${getSnark("player.buzzer.yourBuzzerTitle", "Your Buzzer")}</h2>
        ${keyLegend}
        <p class="muted">${optionDisabled ? getSnark("player.buzzer.singleBuzzerDisabled", "This buzzer is disabled by the Host.") : helperText}</p>
        ${myScoreLine}
        <p class="muted">${getSnark("player.buzzer.timeLeftLabel", "Time left")}: <strong data-live-time-left>${timeText}</strong></p>
        ${notice ? `<p class="muted">${notice}</p>` : ""}
        <button type="button" class="${appendTeamButtonClass("big-red")}" data-buzz="1" ${disabledAttr}>${singleBuzzerContent()}</button>
        ${screwBtn}
      </section>
    `;
  }

  if (settings.optionCount === 6) {
    const buttons = optionOrder
      .filter(opt => opt <= 6)
      .map((opt) => {
        const disabledAttr = globalDisabled || !isOptionEnabled(settings, opt) || isPlayerAtOptionLimit(round, settings, mePlayer.id, opt) ? "disabled" : "";
        return `<button type="button" class="${appendTeamButtonClass()}" data-buzz="${opt}" ${disabledAttr}>${buzzerButtonContent(opt)}</button>`;
      })
      .join("");
    const screwBtn = renderScrewAction({ settings, screwBlockedMe, screwUsedByMe, screwInProgress, screwAvailable, disabled, playerDisabled, isAllScrew: isAllScrewMode, allScrewGranted, allScrewUsed });
    
    return `
      <section class="card player-card">
        <h2>${getSnark("player.buzzer.yourBuzzerTitle", "Your Buzzer")}</h2>
        ${keyLegend}
        <p class="muted">${helperText}</p>
        ${myScoreLine}
        <p class="muted">${getSnark("player.buzzer.timeLeftLabel", "Time left")}: <strong data-live-time-left>${timeText}</strong></p>
        ${notice ? `<p class="muted">${notice}</p>` : ""}
        <div class="six-grid">${buttons}</div>
        ${screwBtn}
      </section>
    `;
  }

  if (settings.optionCount === 8) {
    const buttons = optionOrder
      .filter(opt => opt <= 8)
      .map((opt) => {
        const disabledAttr = globalDisabled || !isOptionEnabled(settings, opt) || isPlayerAtOptionLimit(round, settings, mePlayer.id, opt) ? "disabled" : "";
        return `<button type="button" class="${appendTeamButtonClass()}" data-buzz="${opt}" ${disabledAttr}>${buzzerButtonContent(opt)}</button>`;
      })
      .join("");
    const screwBtn = renderScrewAction({ settings, screwBlockedMe, screwUsedByMe, screwInProgress, screwAvailable, disabled, playerDisabled, isAllScrew: isAllScrewMode, allScrewGranted, allScrewUsed });
    
    return `
      <section class="card player-card">
        <h2>${getSnark("player.buzzer.yourBuzzerTitle", "Your Buzzer")}</h2>
        ${keyLegend}
        <p class="muted">${helperText}</p>
        ${myScoreLine}
        <p class="muted">${getSnark("player.buzzer.timeLeftLabel", "Time left")}: <strong data-live-time-left>${timeText}</strong></p>
        ${notice ? `<p class="muted">${notice}</p>` : ""}
        <div class="eight-grid">${buttons}</div>
        ${screwBtn}
      </section>
    `;
  }

  if (settings.optionCount === 4) {
    const defaultBuzzerClass = teamButtonClass ? "" : ["", "buzzer-a", "buzzer-b", "buzzer-x", "buzzer-y"];
    // Create button factory that uses the scrambled order position for placement
    const button = (opt, cls) => {
      const disabledAttr = globalDisabled || !isOptionEnabled(settings, opt) || isPlayerAtOptionLimit(round, settings, mePlayer.id, opt) ? "disabled" : "";
      const extraClass = defaultBuzzerClass ? defaultBuzzerClass[opt] : "";
      const fullClass = [appendTeamButtonClass(cls), extraClass].filter(Boolean).join(" ");
      return `<button type="button" class="${fullClass}" data-buzz="${opt}" ${disabledAttr}>${buzzerButtonContent(opt)}</button>`;
    };
    const screwBtn = renderScrewAction({ settings, screwBlockedMe, screwUsedByMe, screwInProgress, screwAvailable, disabled, playerDisabled, isAllScrew: isAllScrewMode, allScrewGranted, allScrewUsed });

    const showValue = round.status === ROUND_STATUSES.OPEN || round.status === ROUND_STATUSES.LOCKED;
    const roundLabel = showValue
      ? settings.scoringMode === "jack"
        ? `<span class="diamond-value">${settings.jackMultiplier}x</span>`
        : `<span class="diamond-value">${computeBasePoints(settings, timeLeftCs, round)}</span>`
      : "";

    // Map optionOrder to diamond positions: pos-a=1, pos-x=3, pos-b=2, pos-y=4
    // (X and B swapped from default ABXY positions)
    // We map each option to its correct diamond position
    const scrambledPlacements = optionOrder.map((opt) => {
      const positionMap = { 1: "pos-a", 2: "pos-x", 3: "pos-b", 4: "pos-y" };
      return [opt, positionMap[opt] || "pos-a"];
    });

    return `
      <section class="card player-card">
        <h2>${getSnark("player.buzzer.yourBuzzerTitle", "Your Buzzer")}</h2>
        ${keyLegend}
        <p class="muted">${helperText}</p>
        ${myScoreLine}
        <p class="muted">${getSnark("player.buzzer.timeLeftLabel", "Time left")}: <strong data-live-time-left>${timeText}</strong></p>
        ${notice ? `<p class="muted">${notice}</p>` : ""}
        ${renderChoiceLayout4(normalizeChoiceLayout(settings.choiceLayout), scrambledPlacements, button, roundLabel)}
        ${screwBtn}
      </section>
    `;
  }

  const max = settings.optionCount;
  const buttons = optionOrder
    .filter((opt) => opt <= max)
    .map((opt) => {
      const disabledAttr = globalDisabled || !isOptionEnabled(settings, opt) || isPlayerAtOptionLimit(round, settings, mePlayer.id, opt) ? "disabled" : "";
      return `<button type="button" class="${appendTeamButtonClass()}" data-buzz="${opt}" ${disabledAttr}>${buzzerButtonContent(opt)}</button>`;
    })
    .join("");
  const screwBtn = renderScrewAction({ settings, screwBlockedMe, screwUsedByMe, screwInProgress, screwAvailable, disabled, playerDisabled, isAllScrew: isAllScrewMode, allScrewGranted, allScrewUsed });

  return `
    <section class="card player-card">
      <h2>${getSnark("player.buzzer.yourBuzzerTitle", "Your Buzzer")}</h2>
      ${keyLegend}
        ${myScoreLine}
      <p class="muted">${helperText}</p>
      <p class="muted">${getSnark("player.buzzer.timeLeftLabel", "Time left")}: <strong data-live-time-left>${timeText}</strong></p>
      ${notice ? `<p class="muted">${notice}</p>` : ""}
      <div class="abxy">${buttons}</div>
      ${screwBtn}
    </section>
  `;
}

// =============================================================================
// Audience/projection display — shows round status, buzz count, last result
// Projection-first: status pill, last-result strip, rank medals
// =============================================================================
function getAudienceStatusPill(status) {
  const map = {
    [ROUND_STATUSES.IDLE]: "audience.pill.idle",
    [ROUND_STATUSES.OPEN]: "audience.pill.open",
    [ROUND_STATUSES.ROULETTE]: "audience.pill.roulette",
    [ROUND_STATUSES.LOCKED]: "audience.pill.locked",
    [ROUND_STATUSES.CLOSED]: "audience.pill.closed",
  };
  const fallback = {
    [ROUND_STATUSES.IDLE]: "Idle",
    [ROUND_STATUSES.OPEN]: "Live",
    [ROUND_STATUSES.ROULETTE]: "Pick-a-Value",
    [ROUND_STATUSES.LOCKED]: "Locked",
    [ROUND_STATUSES.CLOSED]: "Results",
  }[status] || String(status || "unknown");
  const key = map[status] || "audience.pill.idle";
  return getSnark(key, fallback);
}

// Last resolved ruling for the current round — derived from gameLog only
// (already covered by getUiSignature's gameLogDigest, so no poll change).
function renderAudienceLastResult() {
  let log = [];
  try { log = getLog() || []; } catch { log = []; }
  let rid = null;
  try { rid = currentRoundId(); } catch { rid = null; }
  const resolved = log.filter((e) => e && Number(e.roundId) === Number(rid) && Number.isFinite(Number(e.awardedDelta)) && Number(e.awardedDelta) !== 0);
  const last = resolved[resolved.length - 1] || null;
  if (!last) return "";
  const delta = Number(last.awardedDelta);
  const good = delta > 0;
  const rawName = last.playerName || "Player";
  const name = escapeHtml(rawName);
  const answer = last.answerText
    ? ` &ldquo;${escapeHtml(String(last.answerText).slice(0, 80))}&rdquo;`
    : (last.option !== null && last.option !== undefined ? ` · Option ${escapeHtml(String(last.option))}` : "");
  return `
    <div class="audience-last-result ${good ? "is-correct" : "is-wrong"}" aria-live="polite">
      <span class="audience-last-badge">${good ? "✓" : "✕"}</span>
      <span class="audience-last-text">${getSnark(
        good ? "audience.lastResult.correct" : "audience.lastResult.wrong",
        good ? `${name} correct ${delta}` : `${name} ${delta}`,
        { player: rawName, delta: `${delta > 0 ? "+" : ""}${delta}` }
      )}${answer}</span>
    </div>`;
}

// Pre-game roster — IDLE has no live timer, so the big screen lists who's in
// the room instead of a static timer card.
function renderAudienceRoster(settings, players) {
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const kicked = new Set(settings.kickedPlayerIds || []);
  const visible = players.filter((p) => p.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(p.id)) && !kicked.has(p.id));
  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, controllerId);
  let rows = "";
  if (isCoopMode(settings)) {
    rows = visible.map((p) => {
      const count = getCoopSlotCount(p.id);
      if (count <= 1) return `<li><strong>${escapeHtml(getCoopSlotName(p.id, 0, getPlayerName(p)))}</strong></li>`;
      const group = escapeHtml(getCoopGroupName(p.id, getPlayerName(p)));
      const slots = [];
      for (let slot = 0; slot < count; slot++) {
        slots.push(escapeHtml(getCoopSlotName(p.id, slot, getPlayerName(p))));
      }
      return `<li><strong>${group}</strong> <small>(${slots.join(", ")})</small></li>`;
    }).join("");
  } else {
    rows = visible.map((p) => {
      const teamColor = getPlayerTeamColor(p.id, assignments);
      const teamPill = teamColor ? ` <span class="team-pill team-${teamColor}">${teamColor}</span>` : "";
      return `<li><strong>${escapeHtml(getPlayerName(p))}</strong>${teamPill}</li>`;
    }).join("");
  }
  return `
    <section class="card audience-card audience-primary audience-roster">
      <div class="audience-standings-head"><h2>${getSnark("audience.roster.title", "Players")}</h2><span class="audience-standings-mode">${visible.length}</span></div>
      <ul class="bingo-standings audience-standings-big">${rows || `<li class='muted'>${getSnark("audience.teamSelect.empty", "No one here yet.")}</li>`}</ul>
    </section>`;
}

function renderAudienceBuzzPanel(settings, round, players, timeLeftCs) {
  const isScrewActive = round.screw?.active;
  const screwTimerMs = getScrewTimerMs(round);
  let timerCs;
  let timerDisplay;
  if (isScrewActive && screwTimerMs !== null) {
    timerCs = Math.ceil(screwTimerMs / 10);
    timerDisplay = `${formatSeconds(timerCs)}s`;
  } else if (isScrewActive) {
    timerCs = null;
    timerDisplay = "SCREW";
  } else if (timeLeftCs === null || timeLeftCs === undefined) {
    timerCs = null;
    timerDisplay = getSnark("audience.buzzer.noTimerLabel", "No timer");
  } else {
    timerCs = timeLeftCs;
    timerDisplay = `${formatSeconds(timeLeftCs)}s`;
  }
  const producerIds = getSafeState("producerIds", []);
  const controllerId = getControllerId();
  // Projection shows a device count like the tablet timer — never names or
  // buzz order, so the big screen stays spoiler-free and fast to read.
  const buzzedCount = (round.buzzedPlayerIds || []).length;
  const totalPlayers = players.filter((player) => player.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(player.id)) && isPlayerBuzzerEnabled(settings, player.id)).length;

  const statusLabel = {
    [ROUND_STATUSES.IDLE]: getSnark("audience.buzzer.statusIdle", "Waiting for the round to start"),
    [ROUND_STATUSES.OPEN]: getSnark("audience.buzzer.statusOpen", "Buzzers open"),
    [ROUND_STATUSES.ROULETTE]: getSnark("audience.buzzer.statusRoulette", "Pick-a-value in progress"),
    [ROUND_STATUSES.LOCKED]: getSnark("audience.buzzer.statusLocked", "Buzz locked"),
    [ROUND_STATUSES.CLOSED]: getSnark("audience.buzzer.statusClosed", "Paused"),
  }[round.status];

  const pointsUpForGrabs = round.status === ROUND_STATUSES.OPEN || round.status === ROUND_STATUSES.LOCKED
    ? computeBasePoints(settings, timeLeftCs)
    : null;

  const pointsLabel = settings.scoringMode === "jack"
    ? `${settings.jackMultiplier}x multiplier`
    : `${pointsUpForGrabs} pts`;

  const buzzSection = `
    <div class="audience-count">
      <strong>${buzzedCount}/${totalPlayers}</strong>
      <span class="muted">${getSnark("audience.buzzer.buzzedLabel", "buzzed")}</span>
    </div>`;

  return `
    <section class="card audience-card audience-primary">
      <div class="audience-card-header">
        <div>
          <p class="prejoin-kicker">Audience display</p>
          <h2>${statusLabel}</h2>
        </div>
        <div class="audience-meta">
          <span class="audience-timer" data-audience-time-left>${timerDisplay}</span>
          ${pointsUpForGrabs !== null ? `<span class="audience-points">${pointsLabel}</span>` : ""}
        </div>
      </div>
      ${buzzSection}
      ${renderAudienceLastResult()}
    </section>
  `;
}

function renderAudienceRoulettePanel(settings, round, players) {
  const roulette = round.roulette || {};
  const currentFrame = getRouletteFrame(roulette);
  const completedCount = Array.isArray(roulette.completedPlayerIds) ? roulette.completedPlayerIds.length : 0;
  const expectedCount = getRouletteExpectedCount(roulette);
  const modeLabel = {
    additive: getSnark("audience.roulette.modeAdditive", "Additive"),
    highest: getSnark("audience.roulette.modeHighest", "Highest value"),
    "single-player": getSnark("audience.roulette.modeSingle", "Single-player"),
  }[roulette.mode || settings.rouletteMode] || getSnark("audience.roulette.modeAdditive", "Additive");
  const targetLabel = roulette.mode === "single-player"
    ? roulette.targetPlayerName
      ? getSnark("audience.roulette.onlyTarget", `Only ${roulette.targetPlayerName} can stop this round.`, { player: roulette.targetPlayerName })
      : getSnark("audience.roulette.waitingTarget", "Waiting to choose a player.")
    : getSnark("audience.roulette.everyoneStops", "Everyone can stop when they want to lock in their number.");
  const selectionCountLabel = expectedCount > 0
    ? getSnark("audience.roulette.playersLocked", `${completedCount}/${expectedCount} players locked in.`, { completed: completedCount, expected: expectedCount })
    : getSnark("audience.roulette.waitingPlayers", "Waiting for players.");
  const playerSelections = Object.values(roulette.selections || {});
  const accumulatedValue = playerSelections.reduce((total, selection) => total + (Number(selection.value) || 0), 0);
  const selections = playerSelections.length
    ? playerSelections
        .slice()
        .sort((a, b) => Number(a.stoppedAt || 0) - Number(b.stoppedAt || 0))
        .map((selection) => `<li><span>${escapeHtml(selection.playerName || "Player")}</span><strong>${Number(selection.value || 0)}</strong></li>`)
        .join("")
    : `<li class="audience-empty">${getSnark("audience.roulette.audienceNoLocked", "No one has locked in yet.")}</li>`;
  const finalValue = round.roulette?.finalValue;

  return `
    <section class="card audience-card roulette-card audience-roulette-card audience-primary">
      <div class="audience-card-header">
        <div>
          <p class="prejoin-kicker">Pick-a-Value · <span class="audience-pill audience-pill-roulette">${modeLabel}</span></p>
          <h2 class="audience-title" style="font-size:clamp(1.8rem,4vw,3rem)">${modeLabel} mode</h2>
        </div>
        <div class="audience-meta muted">
          <span>${getSnark("audience.roulette.topAmountLabel", `Top amount ${roulette.topAmount || normalizeRouletteTopAmount(settings.rouletteTopAmount)}`, { amount: roulette.topAmount || normalizeRouletteTopAmount(settings.rouletteTopAmount) })}</span>
          <span>${getSnark("audience.roulette.ceilingLabel", `Ceiling ${roulette.ceiling || 0}`, { ceiling: roulette.ceiling || 0 })}</span>
        </div>
      </div>

      <div class="roulette-display audience-roulette-display" aria-live="polite">
        <span class="roulette-value">${currentFrame.value}</span>
        <span class="roulette-label">${currentFrame.label}</span>
      </div>

      <p class="audience-roulette-total">${getSnark("audience.roulette.audienceTotalLabel", "Accumulated total")}: <strong>${accumulatedValue}</strong></p>
      <div class="audience-progress" aria-hidden="true"><span style="width:${expectedCount > 0 ? Math.min(100, Math.round((completedCount / expectedCount) * 100)) : 0}%"></span></div>
      <p class="muted">${targetLabel}</p>
      <p class="muted">${selectionCountLabel}</p>
      ${finalValue !== null && finalValue !== undefined ? `<p class="roulette-locked-note">${getSnark("audience.roulette.audienceFinalValue", `Final value: <strong>${Number(finalValue)}</strong>`, { value: Number(finalValue) })}</p>` : ""}
      <ol class="audience-roulette-list audience-standings-big">${selections}</ol>
    </section>
  `;
}

function renderAudienceScrewPanel(round) {
  const settings = getSettings();
  if (!settings.allowScrewing) {
    return "";
  }

  const screw = round.screw || {};
  const timeText = getScrewTimerMs(round) !== null ? formatSeconds(Math.ceil(getScrewTimerMs(round) / 10)) : getSnark("audience.screw.pending", "pending");

  if (!screw.active) {
    return `
      <section class="card audience-card audience-screw-card">
        <p class="prejoin-kicker">Screws</p>
        <h2>${getSnark("audience.screw.audienceEnabled", "Enabled")}</h2>
        <p class="muted">${getSnark("audience.screw.audienceNoneActive", "No screw is active right now.")}</p>
      </section>
    `;
  }

  // All-screw mode
  if (screw.kind === "all") {
    const otherCount = currentParticipants().filter(p =>
      p.id !== screw.screwerId &&
      p.id !== getControllerId() &&
      !(Array.isArray(getSafeState("producerIds", [])) && getSafeState("producerIds", []).includes(p.id)) &&
      !(Array.isArray(settings.disabledPlayerIds) && settings.disabledPlayerIds.includes(p.id)) &&
      !isPlayerKicked(p.id, settings)
    ).length;
    return `
      <section class="card audience-card audience-screw-card">
        <p class="prejoin-kicker">Screws</p>
        <h2>All Screw Active</h2>
        <p><strong>${escapeHtml(screw.screwerName || "A player")}</strong> used an All Screw!</p>
        <p class="muted">${otherCount} other player${otherCount !== 1 ? "s" : ""} have scrambled answers.</p>
        <p class="muted">Screwer gains ${ALL_SCREW_WRONG_BONUS} per wrong answer.</p>
      </section>
    `;
  }

  if (!screw.screweeId) {
    return `
      <section class="card audience-card audience-screw-card">
        <p class="prejoin-kicker">Screws</p>
        <h2>${getSnark("audience.screw.audienceTargetChoosing", "Target being chosen")}</h2>
        <p>${getSnark("audience.screw.audienceSelectingWho", `${screw.screwerName || "A player"} is selecting who to screw.`, { screwer: screw.screwerName || "A player" })}</p>
      </section>
    `;
  }

  return `
    <section class="card audience-card audience-screw-card">
      <p class="prejoin-kicker">Screws</p>
      <h2>${getSnark("audience.screw.audienceActiveTitle", "Active screw")}</h2>
      <p>${getSnark("audience.screw.audienceActiveOver", `${screw.screwerName || "A player"} is screwing over ${getScrewScreweeName(screw) || "another player"}.`, { screwer: screw.screwerName || "A player", screwee: getScrewScreweeName(screw) || "another player" })}</p>
      <p class="muted">${getSnark("audience.screw.audienceTimerLabel", "Timer")}: <strong>${timeText}s</strong></p>
    </section>
  `;
}

// =============================================================================
// Full audience display layout — combos primary panel + scores + screw card
// =============================================================================
// =============================================================================
// Tablet timer display — full-screen timer with player count, SCREW overlay
// =============================================================================
function renderTabletTimerNotUseful() {
  return `
    <main class="tablet-timer-layout" data-notuseful="true">
      <div class="tablet-timer-container">
        <div class="tablet-timer-value">${getSnark("tablet.misc.tabletNotUseful", "This screen is not useful right now, so stop reading, don't you have a game to be playing or hosting.")}</div>
      </div>
    </main>
  `;
}

function isTabletTimerFlashing(cs) {
  if (!Number.isFinite(cs) || cs <= 0 || cs > 500) return false;
  return Math.floor(now() / 250) % 2 === 0;
}

function renderTabletTimerDisplay(settings, round, players, timeLeftCs) {
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);

  // Bingo / Wen Dit Happn / Fibbage tablets handle separately
  if (isBingoMode()) {
    return renderTabletTimerNotUseful();
  }

  if (isRoadkillMode()) {
    return renderTabletTimerNotUseful();
  }

  if (isFibbageMode()) {
    const fb = getFibbage();
    if (fb.phase === "lying") {
      const cs = getFibbageLieTimeLeftCs(fb);
      const flash = isTabletTimerFlashing(cs);
      const label = cs === null || cs === undefined ? getSnark("player.fibbage.noTimerLabel", "No timer") : `${formatSeconds(cs)}s`;
      return `<main class="tablet-timer-layout"${flash?' data-flash="true"':""}><div class="tablet-timer-container"><div class="tablet-timer-value" data-tablet-time-left data-fibbage-time-left>${label}</div><div class="tablet-timer-players">Fibbage — Lie</div></div></main>`;
    }
    if (fb.phase === "voting") {
      const cs = getFibbageVoteTimeLeftCs(fb);
      const flash = isTabletTimerFlashing(cs);
      const label = cs === null || cs === undefined ? getSnark("player.fibbage.noTimerLabel", "No timer") : `${formatSeconds(cs)}s`;
      return `<main class="tablet-timer-layout"${flash?' data-flash="true"':""}><div class="tablet-timer-container"><div class="tablet-timer-value" data-tablet-time-left data-fibbage-time-left>${label}</div><div class="tablet-timer-players">Fibbage — Vote</div></div></main>`;
    }
    return renderTabletTimerNotUseful();
  }

  if (isDisOrDatMode()) {
    const dd = getDisOrDat();
    const isTimed = dd.mode === "onePlayTimed" || dd.mode === "allPlayTimed";
    if (isTimed && dd.active && dd.phase === "playing") {
      const ddCs = getDisOrDatTimeLeftCs(dd);
      const flash = isTabletTimerFlashing(ddCs);
      const label = ddCs === null || ddCs === undefined ? getSnark("player.disdat.noTimerLabel", "No timer") : `${formatSeconds(ddCs)}s`;
      return `
        <main class="tablet-timer-layout"${flash ? ' data-flash="true"' : ""}>
          <div class="tablet-timer-container">
            <div class="tablet-timer-value" data-tablet-time-left data-disordat-time-left>${label}</div>
            <div class="tablet-timer-players">Dis or Dat</div>
          </div>
        </main>
      `;
    }
    return renderTabletTimerNotUseful();
  }

  if (round.status === ROUND_STATUSES.ROULETTE) {
    const roulette = round.roulette || {};
    const completedCount = Array.isArray(roulette.completedPlayerIds) ? roulette.completedPlayerIds.length : 0;
    const expectedCount = getRouletteExpectedCount(roulette);
    const playerSelections = Object.values(roulette.selections || {});
    const accumulatedValue = playerSelections.reduce((total, selection) => total + (Number(selection.value) || 0), 0);

    return `
      <main class="tablet-timer-layout">
        <div class="tablet-timer-container">
          <div class="tablet-timer-value roulette-total">${accumulatedValue}</div>
          <div class="tablet-timer-players">${getSnark("tablet.roulette.playersLocked", `${completedCount}/${expectedCount} players locked in`, { completed: completedCount, expected: expectedCount })}</div>
        </div>
      </main>
    `;
  }

  const buzzedCount = (round.buzzedPlayerIds || []).length;
  const totalPlayers = players.filter((player) => player.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(player.id)) && isPlayerBuzzerEnabled(settings, player.id)).length;
  const isVictimScrew = isVictimScrewActive(round);
  const isAllScrew = isAllScrewActive(round);
  const isScrewActive = isVictimScrew || isAllScrew;
  const screwTimerMs = getScrewTimerMs(round);

  let timerDisplay;
  let timerCs;
  if (isVictimScrew && screwTimerMs !== null) {
    timerCs = Math.ceil(screwTimerMs / 10);
    timerDisplay = `${formatSeconds(timerCs)}s`;
  } else if (isVictimScrew) {
    timerCs = 0;
    timerDisplay = "SCREW";
  } else if (timeLeftCs === null || timeLeftCs === undefined) {
    timerCs = null;
    timerDisplay = getSnark("tablet.misc.noTimerLabel", "No timer");
  } else {
    timerCs = timeLeftCs;
    timerDisplay = `${formatSeconds(timeLeftCs)}s`;
  }
  const flash = !isVictimScrew && isTabletTimerFlashing(timerCs);

  return `
    <main class="tablet-timer-layout"${isScrewActive ? ' data-screw-active="true"' : ""}${flash ? ' data-flash="true"' : ""} data-round-status="${escapeHtml(round.status || "idle")}">
      <div class="tablet-timer-container">
        <div class="tablet-timer-value" data-tablet-time-left data-audience-time-left>${timerDisplay}</div>
        <div class="tablet-timer-players">${getSnark("tablet.misc.tabletAnswered", `${buzzedCount}/${totalPlayers} players answered`, { buzzed: buzzedCount, total: totalPlayers })}</div>
      </div>
    </main>
  `;
}

function renderRoomCodeModal(roomCode) {
  return `
    <div class="room-code-modal-overlay" data-room-code-overlay>
      <div class="room-code-modal" role="dialog" aria-modal="true" aria-label="${escapeHtml(getSnark("audience.misc.roomCodePopupTitle", "Room code"))}">
        <p class="prejoin-kicker">${escapeHtml(getSnark("audience.misc.roomCodePopupTitle", "Room code"))}</p>
        <div class="room-code-badge room-code-mega">${escapeHtml(roomCode)}</div>
        <p class="muted">${escapeHtml(getSnark("audience.misc.roomCodePopupHint", "Enter this code on your device to join the game"))}</p>
        <button type="button" data-room-code-close>${escapeHtml(getSnark("audience.misc.roomCodePopupClose", "Close"))}</button>
      </div>
    </div>`;
}

// =============================================================================
// Roll credits — host-started broadcast overlay (every screen except tablet).
// Shared `credits` state ({active, startedAt}) is host-written; ranking and
// the credits.txt body are resolved per-client at render time.
// =============================================================================
function getCreditsState() {
  const credits = getSafeState("credits", null);
  if (!credits || typeof credits !== "object" || !credits.active) return null;
  return credits;
}

function isTabletTimerClient() {
  return clientMode === "tablet_timer" || me()?.getState?.("clientMode") === "tablet_timer";
}

function startCredits() {
  if (!isHost()) return;
  creditsDismissedAt = null;
  setState("credits", { active: true, startedAt: now() }, true);
  scheduleRender(render);
}

function endCredits() {
  if (!isHost()) return;
  setState("credits", { active: false, startedAt: 0 }, true);
  scheduleRender(render);
}

function dismissCreditsLocally() {
  const credits = getCreditsState();
  creditsDismissedAt = credits ? credits.startedAt : null;
  scheduleRender(render);
}

// =============================================================================
// Room-code spotlight — host-started broadcast that forces the large room-code
// modal onto every audience display (shared `roomCodeSpotlight` state,
// {active, startedAt}, host-written like `credits`). Display-side badge/close
// only drive the local/auto modal; the spotlight stays until the host ends it.
// =============================================================================
function getRoomCodeSpotlight() {
  const spotlight = getSafeState("roomCodeSpotlight", null);
  if (!spotlight || typeof spotlight !== "object" || !spotlight.active) return null;
  return spotlight;
}

function startRoomCodeSpotlight() {
  if (!isHost()) return;
  setState("roomCodeSpotlight", { active: true, startedAt: now() }, true);
  scheduleRender(render);
}

function endRoomCodeSpotlight() {
  if (!isHost()) return;
  setState("roomCodeSpotlight", { active: false, startedAt: 0 }, true);
  scheduleRender(render);
}

// =============================================================================
// Analytics — current-round answer distribution (Buttons + Text only).
// Data is derived from gameLog buzz entries for the current roundId (each
// buzz = one vote, so rebuzz rounds count picks not players). Broadcasting
// reuses the credits/spotlight pattern: shared `analyticsSpotlight`
// ({active, startedAt}) written via host (or producer via producer-action),
// rendered on audience displays while active.
// =============================================================================
function getAnalyticsSpotlight() {
  const spotlight = getSafeState("analyticsSpotlight", null);
  if (!spotlight || typeof spotlight !== "object" || !spotlight.active) return null;
  return spotlight;
}

function startAnalyticsSpotlight() {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "startAnalyticsSpotlight", args: [] }, RPC.Mode.HOST);
    return;
  }
  setState("analyticsSpotlight", { active: true, startedAt: now() }, true);
  scheduleRender(render);
}

function endAnalyticsSpotlight() {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "endAnalyticsSpotlight", args: [] }, RPC.Mode.HOST);
    return;
  }
  setState("analyticsSpotlight", { active: false, startedAt: 0 }, true);
  scheduleRender(render);
}

// Aggregate current-round buzz entries. Returns { kind, roundId, total, rows }.
// kind: "buttons" | "text" | "minigame" | "idle". Rows sorted desc by count.
function getCurrentRoundAnalytics() {
  const settings = getSettings();
  const roundId = currentRoundId();
  if (isBingoMode() || isDisOrDatMode() || isFibbageMode() || isQuixortMode() || isRoadkillMode()) {
    return { kind: "minigame", roundId, total: 0, rows: [] };
  }
  const entries = (getLog() || []).filter((e) => e && e.type === "buzz" && Number(e.roundId) === Number(roundId));
  const total = entries.length;
  if (settings.inputMode === "text") {
    const groups = new Map();
    for (const e of entries) {
      const raw = String(e.answerText ?? "").trim().slice(0, 120) || "(blank)";
      const norm = normalizeAnswerForCompare(e.answerText);
      if (!groups.has(norm)) groups.set(norm, { label: raw, count: 0, voters: [] });
      const g = groups.get(norm);
      g.count += 1;
      if (e.playerName) g.voters.push(e.playerName);
    }
    const correctNorm = getRound()?.correctAnswer ? normalizeAnswerForCompare(getRound().correctAnswer) : null;
    const rows = [...groups.entries()].map(([norm, g]) => ({
      key: norm,
      label: g.label,
      count: g.count,
      pct: total ? Math.round((g.count / total) * 100) : 0,
      voters: g.voters,
      correct: correctNorm !== null && norm === correctNorm,
    })).sort((a, b) => b.count - a.count || String(a.label).localeCompare(String(b.label)));
    return { kind: "text", roundId, total, rows };
  }
  // Buttons mode (option picks).
  const optionCount = Number(settings.optionCount) || 4;
  const correctSet = new Set((getRound()?.correctOptions || []).map(Number));
  const rows = [];
  for (let opt = 1; opt <= optionCount; opt++) {
    const picked = entries.filter((e) => Number(e.option) === opt);
    rows.push({
      key: String(opt),
      label: settings.optionCount === 4 ? `Option ${optionButtonLabel(opt)} (${opt})` : `Option ${opt}`,
      count: picked.length,
      pct: total ? Math.round((picked.length / total) * 100) : 0,
      voters: picked.map((e) => e.playerName).filter(Boolean),
      correct: correctSet.has(Number(opt)),
    });
  }
  if (!total) return { kind: "idle", roundId, total: 0, rows };
  return { kind: "buttons", roundId, total, rows };
}

// Short mode badge for a gameLog entry. Used by renderLog and analytics.
function getLogEntryBadge(entry) {
  if (!entry || typeof entry !== "object") return { slug: "buzz", label: getSnark("shared.analytics.badgeBuzz", "Buzz") };
  if (entry.type === "manual-reset" || entry.type === "manual-adjust") return { slug: "manual", label: getSnark("shared.analytics.badgeManual", "Manual") };
  if (entry.type === "bingo") return { slug: "bingo", label: getSnark("shared.analytics.badgeBingo", "Bingo") };
  if (entry.type === "disordat") return { slug: "disordat", label: getSnark("shared.analytics.badgeDisOrDat", "DisOrDat") };
  if (entry.type === "quixort") return { slug: "quixort", label: getSnark("shared.analytics.badgeQuixort", "Quixort") };
  if (entry.type === "fibbage") return { slug: "fibbage", label: getSnark("shared.analytics.badgeFibbage", "Fibbage") };
  if (entry.type === "roadkill") return { slug: "roadkill", label: getSnark("shared.analytics.badgeRoadkill", "Roadkill") };
  if (entry.answerText !== null && entry.answerText !== undefined && String(entry.answerText) !== "") return { slug: "text", label: getSnark("shared.analytics.badgeText", "Text") };
  if (entry.option !== null && entry.option !== undefined) return { slug: "buttons", label: getSnark("shared.analytics.badgeButtons", "Buttons") };
  return { slug: "buzz", label: getSnark("shared.analytics.badgeBuzz", "Buzz") };
}

function renderAnalyticsCard(audience = false) {
  // Coopertition: analytics lives only in the post-round view. While a round
  // is live (or idle) the card stays hidden entirely — no waiting note, no
  // live percentages that would spoil correctness.
  try {
    if (isCoopMode() && getRound()?.status !== ROUND_STATUSES.CLOSED) return "";
  } catch {}
  const data = getCurrentRoundAnalytics();
  const modeBadge = data.kind === "buttons"
    ? getSnark("shared.analytics.badgeButtons", "Buttons")
    : data.kind === "text"
      ? getSnark("shared.analytics.badgeText", "Text")
      : data.kind === "minigame"
        ? getSnark("shared.analytics.badgeMinigame", "Minigame")
        : getSnark("shared.analytics.badgeBuzz", "Buzz");
  const title = audience
    ? getSnark("shared.analytics.audienceTitle", "Round results")
    : getSnark("shared.analytics.title", "Analytics");
  const roundLabel = Number(data.roundId) > 0 ? `Round ${data.roundId}` : "Pre-game";
  if (getRound().status === ROUND_STATUSES.OPEN) {
    // Scores/analytics land on close: while buzzers are open show a waiting
    // note instead of live percentages (which would spoil correctness).
    return `
    <section class="card analytics-card${audience ? " analytics-card-audience" : ""}" data-analytics-card>
      <h2>${escapeHtml(title)} <span class="log-badge log-badge-${data.kind === "text" ? "text" : "buttons"}">${escapeHtml(modeBadge)}</span> <span class="muted">· ${escapeHtml(roundLabel)}</span></h2>
      <p class="muted">${escapeHtml(getSnark("shared.analytics.waiting", "Buzzers are still open — results appear when the round closes."))}</p>
    </section>`;
  }
  if (data.kind === "minigame" || data.kind === "idle" || data.total === 0) {
    const emptyMsg = data.kind === "minigame"
      ? getSnark("shared.analytics.minigameNote", "Analytics covers Buttons/Text rounds only.")
      : getSnark("shared.analytics.empty", "No answers yet this round — percentages appear after the first buzz.");
    return `
    <section class="card analytics-card${audience ? " analytics-card-audience" : ""}" data-analytics-card>
      <h2>${escapeHtml(title)} <span class="log-badge log-badge-buzz">${escapeHtml(modeBadge)}</span> <span class="muted">· ${escapeHtml(roundLabel)}</span></h2>
      <p class="muted">${escapeHtml(emptyMsg)}</p>
    </section>`;
  }
  const rows = data.rows.map((row) => {
    const voters = row.voters.length
      ? `<span class="analytics-voters">${row.voters.map((v) => escapeHtml(v)).join(", ")}</span>`
      : `<span class="analytics-voters muted">—</span>`;
    const correct = row.correct ? ` <span class="analytics-correct" title="Correct">✓</span>` : "";
    return `
      <div class="analytics-row">
        <div class="analytics-row-head"><span><strong>${escapeHtml(row.label)}</strong>${correct}</span><span>${row.pct}% · ${row.count}/${data.total}</span></div>
        <div class="analytics-bar-track"><div class="analytics-bar-fill" style="width:${row.pct}%"></div></div>
        ${voters}
      </div>`;
  }).join("");
  return `
    <section class="card analytics-card${audience ? " analytics-card-audience" : ""}" data-analytics-card>
      <h2>${escapeHtml(title)} <span class="log-badge log-badge-${data.kind === "text" ? "text" : "buttons"}">${escapeHtml(modeBadge)}</span> <span class="muted">· ${escapeHtml(roundLabel)} · ${data.total} pick${data.total === 1 ? "" : "s"}</span></h2>
      <div class="analytics-rows">${rows}</div>
    </section>`;
}

// Merged show-controls card: credits + room-code spotlight + analytics mirror
// in one place (data attrs unchanged, so delegates keep working).
// Credits/spotlight rows stay strictly host-only; the analytics row is
// producer-accessible (relays through producer-action when clicked by a
// producer) and hides in minigame views (analytics covers Buttons/Text only).
// Returns "" when no row is visible (e.g. producers in minigame views).
// =============================================================================
// Episode creator helpers (pre-launch, local-only draft). Top-level on
// purpose: renderPrejoinScreen and the bindEvents delegates share them.
// =============================================================================
function ensureEpisodeDraft() {
  if (!episodeDraft) episodeDraft = epLoadDraft();
  return episodeDraft;
}
function enterEpisodeCreator() {
  ensureEpisodeDraft();
  renderPrejoinScreen("creator");
  probeEpisodeCloud(false);
}
// Re-probe cloud availability and refresh the creator if it is still open.
// force=true skips the 60s cache (Retry button after starting the server).
function probeEpisodeCloud(force = false) {
  try {
    isEpisodeCloudEnabled(force).then((ok) => {
      episodeCloudEnabled = ok;
      const d = epCloudDiagnosis();
      episodeCloudError = !d.url
        ? "Cloud is off — set VITE_EPISODE_API_URL and restart dev."
        : ok ? "" : `Cloud unreachable at ${d.url} — is the episode server running?`;
      if (prejoinMode === "creator") renderPrejoinScreen("creator");
      refreshAttachCloudRow();
    });
  } catch {
    episodeCloudEnabled = false;
    episodeCloudError = "Cloud check failed.";
    if (prejoinMode === "creator") renderPrejoinScreen("creator");
  }
}
// Harvest visible creator fields into the draft before any structural
// action, so switching questions never drops typed-but-uncommitted edits.
function harvestIntoDraft() {
  ensureEpisodeDraft();
  let harvested = null;
  try { harvested = harvestCreatorFields(getApp() || app); } catch { harvested = null; }
  if (!harvested) return;
  if (harvested.meta && Object.keys(harvested.meta).length) episodeDraft = epUpdateMeta(episodeDraft, harvested.meta);
  if (harvested.defaults && Object.keys(harvested.defaults).length) episodeDraft = epUpdateDefaults(episodeDraft, harvested.defaults);
  if (harvested.item && creatorSelectedId) {
    const patch = { ...harvested.item };
    const sel = episodeDraft.items.find((it) => it && it.id === creatorSelectedId);
    const count = Number(patch.optionCount ?? sel?.optionCount) || 0;
    if (Array.isArray(patch.correctOptions) && count > 0) {
      patch.correctOptions = patch.correctOptions.filter((n) => Number.isInteger(n) && n >= 1 && n <= count);
    }
    episodeDraft = epUpdateItem(episodeDraft, creatorSelectedId, patch);
  }
  epPersistDraft(episodeDraft);
}
function refreshCreator() { renderPrejoinScreen("creator"); }
// Expand/collapse a coop marker panel in place. Deliberately no re-render:
// the creator harvests text fields on actions, so toggling must not wipe them.
function toggleCoopPanel(panelId, btn) {
  try {
    const panel = document.querySelector(`#${panelId}`);
    if (!panel) return;
    const open = panel.hasAttribute("hidden");
    if (open) panel.removeAttribute("hidden");
    else panel.setAttribute("hidden", "");
    btn?.setAttribute("aria-expanded", open ? "true" : "false");
  } catch {}
}
// Patch the host form's cloud row without re-rendering (a re-render would
// wipe the typed host name). Top-level: probeEpisodeCloud calls it.
// Also patches the in-game loader's cloud row. No-ops when forms aren't showing.
  function refreshAttachCloudRow() {
    try {
      // Prejoin form
      const input = document.querySelector("#ep-attach-code");
      const btn = document.querySelector("[data-ep-attach-cloud]");
      const hint = document.querySelector("#ep-attach-cloud-hint");
      if (input) input.disabled = !episodeCloudEnabled;
      if (btn) btn.disabled = !episodeCloudEnabled;
      if (hint) hint.innerHTML = episodeCloudEnabled ? "" : `Cloud codes need the episode server — file or draft still work. <button class="secondary-action" data-ep-attach-cloud-retry type="button">Retry</button>`;
      // In-game loader card
      const loadInput = document.querySelector("#ep-load-code");
      const loadBtn = document.querySelector("[data-ep-load-cloud]");
      const loadHint = document.querySelector("#ep-load-cloud-hint");
      if (loadInput) loadInput.disabled = !episodeCloudEnabled;
      if (loadBtn) loadBtn.disabled = !episodeCloudEnabled;
      if (loadHint) loadHint.innerHTML = episodeCloudEnabled ? "" : `Cloud codes need the episode server — file or draft still work. <button class="secondary-action" data-ep-load-cloud-retry type="button">Retry</button>`;
    } catch {}
  }
function downloadEpisodeJson() {
  harvestIntoDraft();
  const { ok, errors } = epValidateEpisode(episodeDraft);
  try {
    const blob = new Blob([epExportText(episodeDraft)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = epExportFileName(episodeDraft);
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { try { URL.revokeObjectURL(url); a.remove(); } catch {} }, 1000);
  } catch {
    showToast("Export failed in this browser.", { variant: "error" });
    return;
  }
  showToast(ok ? `Exported ${episodeDraft.items.length} question${episodeDraft.items.length === 1 ? "" : "s"}.` : `Exported with ${errors.length} validation problem${errors.length === 1 ? "" : "s"} — fix before running.`, { variant: ok ? "info" : "error" });
}

// =============================================================================
// Game-results export + Result Reviewer (local-only unless cloud-saved)
// Payload shape: {kind,schemaVersion,exportedAt,scores,customNames,
// coopRosters,teamAssignments,gameLog[],episode?}. gameLog entries are the
// exact shared objects (see pushBuzzLogEntry + ruling/bingo/manual paths).
// Reviewer state below is module-local — never shared PlayroomKit state.
// =============================================================================
function getReviewerSafeState(key, fallback) {
  try {
    if (typeof getSafeState === "function") return getSafeState(key, fallback);
  } catch {}
  return fallback;
}

function slimEpisodeItemForResults(item) {
  if (!item || typeof item !== "object") return null;
  const out = { kind: String(item.kind || ""), prompt: String(item.prompt || "") };
  if (Array.isArray(item.options)) out.options = item.options.map((s) => String(s ?? "")).slice(0, 8);
  if (Array.isArray(item.questions)) out.questions = item.questions.map((s) => String(s ?? "")).slice(0, 7);
  if (typeof item.truth === "string" && item.truth.trim()) out.truth = item.truth.trim().slice(0, 120);
  if (typeof item.word === "string" && item.word.trim()) out.word = item.word.trim().slice(0, 12);
  if (Array.isArray(item.rounds)) {
    out.rounds = item.rounds.slice(0, 12).map((r) => ({
      prompt: String(r?.prompt || ""),
      answer: String(r?.answer || ""),
    }));
  }
  return out;
}

function buildResultsPayload() {
  let scores = {};
  try { scores = { ...getScores() }; } catch {}
  let customNames = {};
  try { customNames = { ...(typeof getCustomNames === "function" ? getCustomNames() : getReviewerSafeState("customNames", {})) }; } catch {}
  let coopRosters = {};
  try { coopRosters = { ...getReviewerSafeState("coopRosters", {}) }; } catch {}
  let teamAssignments = {};
  try { teamAssignments = { ...(typeof getTeamAssignments === "function" ? getTeamAssignments() : {}) }; } catch {}
  let log = [];
  try { log = [...(getLog() || [])]; } catch {}
  let episode = null;
  try {
    if (activeEpisode && Array.isArray(activeEpisode.items) && activeEpisode.items.length) {
      episode = {
        title: String(activeEpisode.meta?.title || ""),
        items: activeEpisode.items.map(slimEpisodeItemForResults).filter(Boolean),
      };
    }
  } catch {}
  return {
    kind: RESULTS_KIND_CONST,
    schemaVersion: RESULTS_SCHEMA_VERSION_CONST,
    exportedAt: new Date().toISOString(),
    scores,
    customNames,
    coopRosters,
    teamAssignments,
    gameLog: log,
    ...(episode ? { episode } : {}),
  };
}

function resultsExportFileName() {
  const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, "-").replace("T", "-");
  return `results-${stamp}.results.json`;
}

function downloadResultsJson() {
  const payload = buildResultsPayload();
  try {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = resultsExportFileName();
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { try { URL.revokeObjectURL(url); a.remove(); } catch {} }, 1000);
  } catch {
    showToast("Export failed in this browser.", { variant: "error" });
    return;
  }
  const n = (payload.gameLog || []).length;
  showToast(`Exported results (${Object.keys(payload.scores || {}).length} scores, ${n} log entries).`);
}

async function saveResultsToCloud() {
  if (resultsCloudBusy) return;
  resultsCloudBusy = true;
  scheduleRender(render);
  try {
    const payload = buildResultsPayload();
    try {
      const bytes = new Blob([JSON.stringify(payload)]).size;
      if (bytes > RESULTS_MAX_BODY_BYTES_CONST) {
        showToast(RESULTS_TOO_LARGE_REASON_CONST, { variant: "error" });
        return;
      }
    } catch {}
    if (!episodeCloudEnabled) {
      try { await probeEpisodeCloud(true); } catch {}
      if (!episodeCloudEnabled) {
        showToast("Cloud codes need the results server — file export still works.", { variant: "error" });
        return;
      }
    }
    const { code, expiresAt } = await cloudSaveResult(payload);
    resultsCloudCode = code;
    resultsCloudExpiresAt = expiresAt;
    showToast(`Saved to cloud: ${code} (lasts 14 days, renewed on view).`);
  } catch (e) {
    const reason = String(e?.message || "Save failed.");
    if (reason === RESULTS_TOO_LARGE_REASON_CONST) {
      showToast(`${RESULTS_TOO_LARGE_REASON_CONST} — use Export file instead.`, { variant: "error" });
    } else {
      showToast(reason, { variant: "error" });
    }
  } finally {
    resultsCloudBusy = false;
    scheduleRender(render);
  }
}

function renderResultsExportCard() {
  try {
    if (typeof isHost === "function" && !isHost()) return "";
  } catch {}
  const codeRow = resultsCloudCode
    ? `<p class="muted">Cloud code: <strong>${escapeHtml(resultsCloudCode)}</strong>${resultsCloudExpiresAt ? ` · expires ${escapeHtml(String(resultsCloudExpiresAt).slice(0, 10))}` : ""} <button type="button" class="secondary-action" data-results-cloud-copy>Copy</button></p>`
    : "";
  return `
    <section class="card results-export-card" data-results-export-card>
      <h2>${escapeHtml(getSnark("host.results.title", "Game results"))}</h2>
      <p class="muted">${escapeHtml(getSnark("host.results.blurb", "Export this game's scores + buzz log, or save to the cloud for 14 days."))}</p>
      <div class="prejoin-actions">
        <button type="button" class="secondary-action" data-results-export>Export file</button>
        <button type="button" class="secondary-action" data-results-cloud-save ${resultsCloudBusy ? "disabled" : ""}>${resultsCloudBusy ? "Saving…" : "Save to cloud"}</button>
      </div>
      ${codeRow}
      ${!episodeCloudEnabled ? `<p class="muted">Cloud unavailable — file export still works.</p>` : ""}
    </section>`;
}

// ---------------------------------------------------------------------------
// Result Reviewer: pure compute over a results payload (no PlayroomKit).
// Accuracy covers buzz + bingo/disordat/quixort/fibbage; manual-* and
// unresolved entries are listed but excluded from the denominator.
// ---------------------------------------------------------------------------
const REVIEW_ACCURACY_TYPES = ["buzz", "bingo", "disordat", "quixort", "fibbage", "roadkill"];

function reviewerEntryCorrect(e) {
  if (!e || typeof e !== "object") return false;
  if (e.result === "correct") return true;
  if (e.result === "incorrect") return false;
  const d = Number(e.awardedDelta);
  if (Number.isFinite(d) && d !== 0) return d > 0;
  return false;
}

function reviewerEntryAttempted(e) {
  if (!e || typeof e !== "object") return false;
  if (!REVIEW_ACCURACY_TYPES.includes(String(e.type))) return false;
  if (e.resolved !== true) return false;
  return true;
}

function resolveReviewerName(scoreKey, data) {
  const key = String(scoreKey || "");
  if (!key) return "Unknown";
  try {
    if (key.startsWith("team:")) {
      const color = key.slice(5) || "team";
      return `Team ${color.charAt(0).toUpperCase()}${color.slice(1)}`;
    }
    const names = (data && data.customNames) || {};
    const rosters = (data && data.coopRosters) || {};
    if (key.startsWith("coop:")) {
      const parts = key.split(":");
      const dev = parts[1] || "";
      const slot = Number(parts[2]);
      const roster = rosters[dev];
      if (roster && Array.isArray(roster.slots) && Number.isInteger(slot) && roster.slots[slot]) {
        return String(roster.slots[slot]);
      }
      if (roster && roster.group) return `${String(roster.group)} #${Number.isInteger(slot) ? slot + 1 : ""}`.trim();
    } else if (names[key]) {
      return String(names[key]);
    }
  } catch {}
  try {
    const log = (data && data.gameLog) || [];
    for (const e of log) {
      if (!e || typeof e !== "object") continue;
      if (e.scoreKey === key || e.coopKey === key || e.playerId === key) {
        if (e.playerName) return String(e.playerName);
        if (e.scoreTarget) return String(e.scoreTarget);
      }
    }
  } catch {}
  return key;
}

function reviewerQuestionLabel(item) {
  if (!item) return "";
  const bits = [String(item.prompt || "").trim()];
  if (Array.isArray(item.options) && item.options.some((s) => String(s || "").trim())) {
    bits.push(`Options: ${item.options.map((s) => String(s || "").trim()).filter(Boolean).join(" / ").slice(0, 120)}`);
  }
  if (Array.isArray(item.questions) && item.questions.some((s) => String(s || "").trim())) {
    bits.push(`Things: ${item.questions.map((s) => String(s || "").trim()).filter(Boolean).slice(0, 3).join(" · ")}`);
  }
  if (item.truth) bits.push(`Truth: ${String(item.truth).slice(0, 80)}`);
  if (item.word) bits.push(`Word: ${String(item.word)}`);
  return bits.filter(Boolean).join(" — ").slice(0, 220);
}

function computeResultsReview(data) {
  const log = Array.isArray(data?.gameLog) ? data.gameLog : [];
  const scores = (data && typeof data.scores === "object" && data.scores !== null) ? data.scores : {};
  const episodeItems = Array.isArray(data?.episode?.items) ? data.episode.items : [];

  const standings = Object.entries(scores)
    .map(([key, v]) => ({ key: String(key), name: resolveReviewerName(key, data), score: Number(v) || 0 }))
    .sort((a, b) => b.score - a.score);

  // Per-player accuracy.
  const byPlayer = new Map();
  const ensurePlayer = (key) => {
    if (!byPlayer.has(key)) byPlayer.set(key, { key, name: resolveReviewerName(key, data), attempts: 0, correct: 0 });
    return byPlayer.get(key);
  };
  for (const key of Object.keys(scores)) ensurePlayer(String(key));
  for (const e of log) {
    if (!reviewerEntryAttempted(e)) continue;
    const key = String(e.scoreKey || e.coopKey || e.playerId || "");
    if (!key) continue;
    const row = ensurePlayer(key);
    row.attempts += 1;
    if (reviewerEntryCorrect(e)) row.correct += 1;
  }
  const players = [...byPlayer.values()]
    .map((r) => ({ ...r, pct: r.attempts ? Math.round((r.correct / r.attempts) * 100) : null }))
    .sort((a, b) => b.correct - a.correct || (b.pct ?? -1) - (a.pct ?? -1));

  // Per-question accuracy, grouped by roundId. Prompt matching: prefer the
  // qIndex stamp when a round maps to exactly one episode position; else
  // positional fallback when counts line up; else unmatched (honest Round N).
  const roundIds = [...new Set(log.map((e) => Number(e?.roundId)).filter((n) => Number.isFinite(n)))].sort((a, b) => a - b);
  const positional = episodeItems.length > 0 && episodeItems.length === roundIds.length;
  const questions = roundIds.map((rid, orderIdx) => {
    const entries = log.filter((e) => Number(e?.roundId) === rid);
    const attempted = entries.filter(reviewerEntryAttempted);
    const correct = attempted.filter(reviewerEntryCorrect).length;
    let prompt = "";
    let matched = false;
    const qis = [...new Set(entries.map((e) => Number(e?.qIndex)).filter((n) => Number.isInteger(n) && n >= 0 && n < episodeItems.length))];
    if (qis.length === 1) {
      prompt = reviewerQuestionLabel(episodeItems[qis[0]]);
      matched = !!prompt;
    } else if (positional && episodeItems[orderIdx]) {
      prompt = reviewerQuestionLabel(episodeItems[orderIdx]);
      matched = !!prompt;
    }
    return {
      roundId: rid,
      prompt,
      matched,
      attempts: attempted.length,
      correct,
      pct: attempted.length ? Math.round((correct / attempted.length) * 100) : null,
    };
  });

  // Full per-player buzz table (every entry with attribution, incl. manual).
  const buzzRows = log
    .filter((e) => e && typeof e === "object")
    .map((e) => {
      const key = String(e.scoreKey || e.coopKey || e.playerId || "");
      const delta = Number(e.awardedDelta);
      let resultLabel = "pending";
      if (e.type === "manual-reset" || e.type === "manual-adjust") resultLabel = "manual";
      else if (e.resolved === true) resultLabel = reviewerEntryCorrect(e) ? "correct" : "wrong";
      const badge = getLogEntryBadge(e);
      const pick = e.option !== null && e.option !== undefined && String(e.option) !== ""
        ? `Option ${e.option}`
        : e.answerText !== null && e.answerText !== undefined && String(e.answerText) !== ""
          ? String(e.answerText)
          : e.item !== null && e.item !== undefined && String(e.item) !== ""
            ? String(e.item)
            : "—";
      return {
        roundId: Number(e.roundId),
        type: String(e.type || "buzz"),
        badge: badge.label,
        badgeSlug: badge.slug,
        playerKey: key,
        playerName: key ? resolveReviewerName(key, data) : String(e.playerName || "Unknown"),
        pick: String(pick).slice(0, 160),
        resultLabel,
        delta: Number.isFinite(delta) ? delta : 0,
      };
    })
    .sort((a, b) => (a.roundId || 0) - (b.roundId || 0));

  return { standings, players, questions, buzzRows };
}

function parseReviewerText(text, fileName) {
  let raw = null;
  try {
    raw = JSON.parse(String(text || ""));
  } catch {
    reviewerData = null;
    reviewerError = "That file is not valid JSON.";
    reviewerFileName = String(fileName || "");
    scheduleRender(render);
    return;
  }
  const normalized = normalizeResultFileFn(raw);
  const { ok, errors } = validateResultFileFn(normalized);
  if (!ok) {
    reviewerData = null;
    reviewerError = errors?.[0]?.message
      ? `Not a results file: ${errors[0].message}`
      : "Not a results file.";
    reviewerFileName = String(fileName || "");
    scheduleRender(render);
    return;
  }
  reviewerData = normalized;
  reviewerError = "";
  reviewerFileName = String(fileName || "");
  reviewerExpiresAt = null;
  scheduleRender(render);
  const n = (normalized.gameLog || []).length;
  showToast(`Loaded results (${n} log entr${n === 1 ? "y" : "ies"}).`);
}

async function loadReviewerByCode() {
  const code = String(reviewerCodeInput || "").trim().toUpperCase();
  if (!code) {
    reviewerError = "Enter a share code.";
    scheduleRender(render);
    return;
  }
  reviewerError = "";
  scheduleRender(render);
  try {
    if (!episodeCloudEnabled) {
      try { await probeEpisodeCloud(true); } catch {}
    }
    const { result, expiresAt } = await cloudLoadResult(code);
    const normalized = normalizeResultFileFn(result);
    const { ok, errors } = validateResultFileFn(normalized);
    if (!ok) {
      reviewerData = null;
      reviewerError = errors?.[0]?.message ? `Cloud file invalid: ${errors[0].message}` : "Cloud file invalid.";
      scheduleRender(render);
      return;
    }
    reviewerData = normalized;
    reviewerExpiresAt = expiresAt;
    reviewerFileName = `cloud:${code}`;
    showToast(`Loaded cloud results ${code}.`);
  } catch (e) {
    reviewerData = null;
    reviewerError = String(e?.message || "Load failed.");
  }
  scheduleRender(render);
}

function reviewerDownloadFileName() {
  const loaded = String(reviewerFileName || "");
  if (loaded.startsWith("cloud:")) {
    const code = loaded.slice(6).trim().toUpperCase().replace(/[^A-Z0-9]/g, "") || "game";
    return `results-${code}.results.json`;
  }
  if (/\.json$/i.test(loaded)) return loaded;
  return resultsExportFileName();
}

function downloadReviewerJson() {
  if (!reviewerData) {
    showToast("Nothing to download — load a results file or code first.", { variant: "error" });
    return;
  }
  try {
    const blob = new Blob([JSON.stringify(reviewerData, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = reviewerDownloadFileName();
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { try { URL.revokeObjectURL(url); a.remove(); } catch {} }, 1000);
  } catch {
    showToast("Download failed in this browser.", { variant: "error" });
    return;
  }
  showToast(`Downloaded ${reviewerDownloadFileName()}.`);
}

function renderReviewerResults(data) {
  const review = computeResultsReview(data);
  const standingsRows = review.standings.length
    ? review.standings.map((s, i) => `
        <tr><td>${i + 1}</td><td>${escapeHtml(s.name)}</td><td>${escapeHtml(String(s.score))}</td></tr>`).join("")
    : `<tr><td colspan="3" class="muted">No scores recorded.</td></tr>`;
  const playerRows = review.players.length
    ? review.players.map((p) => `
        <tr><td>${escapeHtml(p.name)}</td><td>${escapeHtml(String(p.score ?? review.standings.find((s) => s.key === p.key)?.score ?? 0))}</td><td>${p.correct}/${p.attempts}</td><td>${p.pct === null ? "—" : `${p.pct}%`}</td></tr>`).join("")
    : `<tr><td colspan="4" class="muted">No buzzes recorded.</td></tr>`;
  const questionRows = review.questions.length
    ? review.questions.map((q) => `
        <tr><td>Round ${escapeHtml(String(q.roundId))}</td><td>${q.prompt ? escapeHtml(q.prompt) : `<span class="muted">No prompt recorded${q.matched ? "" : " (ad-hoc / unmatched)"}.</span>`}</td><td>${q.correct}/${q.attempts}</td><td>${q.pct === null ? "—" : `${q.pct}%`}</td></tr>`).join("")
    : `<tr><td colspan="4" class="muted">No rounds recorded.</td></tr>`;
  const byPlayer = new Map();
  for (const row of review.buzzRows) {
    if (!byPlayer.has(row.playerKey)) byPlayer.set(row.playerKey, []);
    byPlayer.get(row.playerKey).push(row);
  }
  const detailSections = [...byPlayer.entries()].map(([key, rows], idx) => {
    const name = rows[0]?.playerName || key || "Unknown";
    const body = rows.map((r) => `
      <tr><td>Round ${escapeHtml(String(Number.isFinite(r.roundId) ? r.roundId : 0))}</td><td><span class="log-badge log-badge-${escapeHtml(r.badgeSlug)}">${escapeHtml(r.badge)}</span></td><td>${escapeHtml(r.pick)}</td><td>${escapeHtml(r.resultLabel)}</td><td>${escapeHtml(String(r.delta))}</td></tr>`).join("");
    return `
      <details class="reviewer-details" ${idx === 0 ? "open" : ""}>
        <summary>${escapeHtml(name)} — ${rows.length} buzz${rows.length === 1 ? "" : "es"}</summary>
        <table class="reviewer-table"><thead><tr><th>Round</th><th>Type</th><th>Pick / answer</th><th>Result</th><th>Points</th></tr></thead><tbody>${body}</tbody></table>
      </details>`;
  }).join("") || `<p class="muted">No buzzes recorded.</p>`;
  const expiryNote = reviewerExpiresAt ? `<p class="muted">Cloud copy expires ${escapeHtml(String(reviewerExpiresAt).slice(0, 10))} (renewed on view).</p>` : "";
  return `
    <section class="card reviewer-card" data-reviewer-standings>
      <h2>Final scores</h2>
      <table class="reviewer-table"><thead><tr><th>#</th><th>Player</th><th>Score</th></tr></thead><tbody>${standingsRows}</tbody></table>
    </section>
    <section class="card reviewer-card" data-reviewer-accuracy>
      <h2>Accuracy per player</h2>
      <table class="reviewer-table"><thead><tr><th>Player</th><th>Score</th><th>Correct / attempts</th><th>Accuracy</th></tr></thead><tbody>${playerRows}</tbody></table>
    </section>
    <section class="card reviewer-card" data-reviewer-questions>
      <h2>Accuracy per question</h2>
      <table class="reviewer-table"><thead><tr><th>Round</th><th>Question</th><th>Correct / attempts</th><th>Accuracy</th></tr></thead><tbody>${questionRows}</tbody></table>
    </section>
    <section class="card reviewer-card" data-reviewer-buzzes>
      <h2>Per-player buzzes</h2>
      ${expiryNote}
      ${detailSections}
    </section>`;
}

function renderReviewerScreen(error = "") {
  const errText = error || reviewerError;
  const body = reviewerData ? renderReviewerResults(reviewerData) : `<p class="muted">Pick a <strong>.results.json</strong> file exported from a game, or load one by cloud code. Nothing joins a room — this works offline.</p>`;
  return `
      <main class="prejoin-layout">
        <section class="card prejoin-panel">
          <div class="prejoin-header">
            <button class="prejoin-back" data-prejoin-back type="button">Back</button>
            <div>
              <p class="prejoin-kicker">Result reviewer</p>
              <h1>Review a game</h1>
              <p class="muted">${reviewerFileName ? `Loaded: <strong>${escapeHtml(reviewerFileName)}</strong>` : "Final scores, accuracy, and every buzz."}</p>
            </div>
          </div>
          <div class="ep-attach-actions">
            <button class="secondary-action" data-reviewer-file-btn type="button">Attach results file</button>
            <input type="file" id="reviewer-file" accept="application/json,.json" hidden />
            ${reviewerData ? `<button class="secondary-action" data-reviewer-download type="button">Download JSON</button>` : ""}
            ${reviewerData ? `<button class="secondary-action" data-reviewer-clear type="button">Clear</button>` : ""}
          </div>
          <div class="ep-attach-actions">
            <input id="reviewer-code" type="text" maxlength="12" placeholder="Cloud code (ABC123)" value="${escapeHtml(reviewerCodeInput)}" data-reviewer-code-input />
            <button class="secondary-action" data-reviewer-code-load type="button">Load by code</button>
          </div>
          ${!episodeCloudEnabled ? `<p class="muted">Cloud codes need the results server — file import still works.</p>` : ""}
          ${errText ? `<p class="error-text">${escapeHtml(errText)}</p>` : ""}
          ${body}
        </section>
      </main>
    `;
}

// =============================================================================
// Episode runner — ordered playlist loaded from the creator (host-local
// activeEpisode/episodeIndex; only the current prompt is shared state).
// "Load" switches inputMode first (which resets per-mode setup), then seeds
// the question's presets. The host then runs the question normally.
// =============================================================================
function getEpisodePrompt() {
  return getSafeState("episodePrompt", null);
}

// Answer rounds for a cycling question, with legacy single-answer fallback
// (pre-rounds episodes stored `answer`). Always an array (possibly empty).
function getEpisodeRounds(item) {
  if (!item) return [];
  if (Array.isArray(item.rounds) && item.rounds.length) return item.rounds;
  if ((item.kind === "bingo" || item.kind === "wendithapn") && typeof item.answer === "string" && item.answer.trim()) {
    return [{ answer: item.answer.trim().toUpperCase() }];
  }
  return [];
}

// A round's prompt, falling back to the question title when blank.
function episodeRoundPrompt(item, round) {
  const p = String(round?.prompt || "").trim();
  return p || String(item?.prompt || "");
}

function bingoTargetForAnswer(items, answer) {
  return Math.max(0, items.indexOf(String(answer || "").toUpperCase()));
}

// Per-control disabled flag for episode-locked settings (host panel).
// Returns "" for unmanaged keys, so shared markup is unaffected.
function episodeLockAttr(key) {
  try {
    if (activeEpisode && Array.isArray(episodeLockedKeys) && episodeLockedKeys.includes(key)) return "disabled";
  } catch {}
  return "";
}

const EPISODE_LOCK_LABELS = {
  scoringMode: "Scoring",
  uniformPoints: "Points",
  jackMultiplier: "JACK mult",
  timeOpen: "Buzz time",
  lockAfterBuzz: "Lock",
  rebuzzAllowed: "Rebuzz",
  maxBuzzesPerOption: "Max buzzes",
  closeBuzzersOnPointsGiven: "Close on points",
  choiceLayout: "Layout",
};

function episodeLockNote() {
  if (!activeEpisode || !Array.isArray(episodeLockedKeys) || !episodeLockedKeys.length) return "";
  const names = episodeLockedKeys.map((k) => EPISODE_LOCK_LABELS[k] || k).join(", ");
  return `<p class="muted">Locked by episode: ${escapeHtml(names)}</p>`;
}

function renderEpisodePromptBanner() {
  const ep = getEpisodePrompt();
  if (!ep || !ep.prompt) return "";
  const pos = `Q${Number(ep.index) + 1} of ${ep.total}`;
  const letter = Number.isInteger(ep.roundIndex) && Number.isInteger(ep.roundTotal) && ep.roundTotal > 1
    ? ` · Letter ${ep.roundIndex + 1} of ${ep.roundTotal}`
    : "";
  const labels = Array.isArray(ep.optionLabels) ? ep.optionLabels : [];
  const keys = Array.isArray(ep.optionKeys) ? ep.optionKeys : [];
  const optionsList = labels.length
    ? `<ul class="ep-prompt-options">${labels.map((label, i) => `<li><strong>${escapeHtml(keys[i] || String(i + 1))}</strong> ${escapeHtml(label)}</li>`).join("")}</ul>`
    : "";
  return `
    <section class="card ep-prompt-banner" data-episode-prompt="true">
      <p class="prejoin-kicker">${escapeHtml(ep.title ? `${ep.title} — ${pos}` : pos)}${escapeHtml(letter)} • ${escapeHtml(epKindLabel(ep.kind))}</p>
      <p class="ep-prompt-text">${escapeHtml(ep.prompt)}</p>
      ${optionsList}
    </section>`;
}

// Apply a settings-like object (episode defaults, or defaults merged with a
// question's overrides) through setHostSetting so live-game validation runs.
// Only touches keys that actually differ. Coop-gated values (JACK scoring,
// re-buzz) are skipped silently — the runner already verified the mode.
function applyEpisodeSettings(source) {
  if (!source || typeof source !== "object") return;
  episodeSettingsBypass = true;
  try {
    const settings = getSettings();
    const coop = isCoopMode(settings);
    const setIfDiff = (key, value) => {
      if (value === undefined) return;
      if (settings[key] === value) return;
      setHostSetting(key, value);
    };
    if (source.timeOpen !== undefined) {
      const t = Number(source.timeOpen);
      if (Number.isFinite(t) && t !== settings.timeOpen) setHostSetting("timeOpen", t);
    }
    // JACK needs a timer: skip it when the round is untimed after the
    // timeOpen apply above (same silent-skip as the coop gate).
    const untimedNow = Number(getSettings().timeOpen) <= 0;
    if (source.scoringMode !== undefined && source.scoringMode !== settings.scoringMode) {
      if (!(coop && source.scoringMode === "jack") && !(untimedNow && source.scoringMode === "jack")) setHostSetting("scoringMode", source.scoringMode);
    }
    setIfDiff("uniformPoints", source.uniformPoints !== undefined ? Number(source.uniformPoints) : undefined);
    setIfDiff("jackMultiplier", source.jackMultiplier !== undefined ? Number(source.jackMultiplier) : undefined);
    setIfDiff("maxBuzzesPerOption", source.maxBuzzesPerOption !== undefined ? Number(source.maxBuzzesPerOption) : undefined);
    setIfDiff("choiceLayout", source.choiceLayout);
    setIfDiff("lockAfterBuzz", source.lockAfterBuzz);
    setIfDiff("closeBuzzersOnPointsGiven", source.closeBuzzersOnPointsGiven);
    if (source.rebuzzAllowed !== undefined && !(coop && source.rebuzzAllowed === true)) {
      setIfDiff("rebuzzAllowed", source.rebuzzAllowed);
    }
  } finally {
    episodeSettingsBypass = false;
  }
}

// Attach a validated episode as the runner playlist. Usable pre-launch (via
// attachedEpisode) and live (host panel / producer action).
function attachEpisode(episode) {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "attachEpisode", args: [episode] }, RPC.Mode.HOST);
    return { ok: false, reason: "Not host." };
  }
  const check = epValidateEpisode(episode);
  if (!check.ok) {
    setBuzzNotice(`Episode has ${check.errors.length} problem${check.errors.length === 1 ? "" : "s"} — fix it in the creator first.`);
    render();
    return { ok: false, reason: "Invalid episode." };
  }
  activeEpisode = episode;
  episodeIndex = 0;
  episodeLetterIndex = 0;
  episodeLockedKeys = [];
  try { setState("episodePrompt", null, true); } catch {}
  // Apply episode defaults only when the round is not live (IDLE or CLOSED).
  // During a live round, loading a question is blocked anyway (see episodeRunLoad),
  // and the first load will apply effective settings then. This avoids shifting
  // scoring/timers mid-round.
  const liveRound = getRound();
  if (liveRound.status === ROUND_STATUSES.IDLE || liveRound.status === ROUND_STATUSES.CLOSED) {
    applyEpisodeSettings(episode.defaults);
  } else {
    setBuzzNotice("Episode attached — its settings apply when you load a question.");
  }
  render();
  return { ok: true };
}

function episodeRunLoad(index) {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "episodeRunLoad", args: [index] }, RPC.Mode.HOST);
    return false;
  }
  const ep = activeEpisode;
  if (!ep || !Array.isArray(ep.items)) {
    setBuzzNotice("No episode attached.");
    render();
    return false;
  }
  const item = ep.items[Number(index)];
  if (!item) return false;
  // Loading is locked while a round is live — the host must close/reset
  // first so a live round can never be wiped by a question load. Loading
  // from a closed round automatically drops into a fresh round (next round):
  // stale winner/buzz state is cleared to IDLE so the new question always
  // starts clean. Round-number counting still happens in openBuzzers.
  const liveRound = getRound();
  if (liveRound.status !== ROUND_STATUSES.IDLE && liveRound.status !== ROUND_STATUSES.CLOSED) {
    setBuzzNotice("Reset the round before loading the next question.");
    render();
    return false;
  }
  if (liveRound.status === ROUND_STATUSES.CLOSED) {
    const settingsNow = getSettings();
    const safeTimeOpenNow = normalizeTimeOpen(settingsNow.timeOpen);
    setState(
      "round",
      {
        status: ROUND_STATUSES.IDLE,
        opensAt: null,
        closesAt: null,
        remainingCs: safeTimeOpenNow > 0 ? safeTimeOpenNow * 100 : null,
        roundNumber: Number.isFinite(Number(liveRound.roundNumber)) ? Math.trunc(Number(liveRound.roundNumber)) : 0,
        pausedFrom: null,
        winnerId: null,
        winnerTeam: null,
        winnerOption: null,
        winnerAnswer: null,
        winnerName: null,
        winnerCoopKey: null,
        coopControl: null,
        correctOptions: null,
        correctAnswer: null,
        buzzedPlayerIds: [],
        buzzCounts: {},
        roulette: {
          active: false,
          startedAt: null,
          mode: settingsNow.rouletteMode,
          topAmount: normalizeRouletteTopAmount(settingsNow.rouletteTopAmount),
          ceiling: 0,
          seed: null,
          targetPlayerId: null,
          targetPlayerName: null,
          selections: {},
          completedPlayerIds: [],
          finalValue: liveRound.roulette?.finalValue ?? null,
          finishedAt: null,
        },
        screw: makeIdleScrew(),
        screwsUsedBy: [],
      },
      true,
    );
    setState("pendingLogId", null, true);
    try { rewindCoopWrongFaces(); } catch {}
  }
  setHostSetting("inputMode", item.kind);
  if (getSettings().inputMode !== item.kind) {
    setBuzzNotice(`${epKindLabel(item.kind)} is not available right now (coopertition limits special modes).`);
    render();
    return false;
  }
  // Episode defaults merged with this question's overrides (overrides win,
  // gaps fall back to defaults, absent keys leave the game setting alone).
  applyEpisodeSettings(epEffectiveSettings(ep, item));
  // Lock what the episode now manages; stepping re-locks to the new mix.
  episodeLockedKeys = Object.keys(epEffectiveSettings(ep, item));
  if (item.kind === "buttons") {
    if (Number(item.optionCount) !== Number(getSettings().optionCount)) setHostSetting("optionCount", item.optionCount);
    const r = getRound();
    setState("round", { ...r, correctOptions: [...(item.correctOptions || [])].map(Number).sort((a, b) => a - b), correctAnswer: null }, true);
  } else if (item.kind === "text") {
    const r = getRound();
    setState("round", { ...r, correctAnswer: item.correctAnswer, correctOptions: null }, true);
  } else if (item.kind === "fibbage") {
    setState("fibbage", { ...getFibbage(), truth: item.truth, lieTimeSec: item.lieTimeSec, voteTimeSec: item.voteTimeSec, multiplier: item.multiplier }, true);
  } else if (item.kind === "disordat") {
    const questions = Array.isArray(item.questions) && item.questions.length === DIS_OR_DAT_QUESTION_COUNT
      ? item.questions.map((s) => String(s ?? ""))
      : Array(DIS_OR_DAT_QUESTION_COUNT).fill("");
    setState("disordat", { ...getDisOrDat(), disLabel: item.disLabel, datLabel: item.datLabel, answers: [...item.answers], questions }, true);
  } else if (item.kind === "quixort") {
    setState("quixort", { ...getQuixort(), items: [...item.items], trash: [...(item.trash || [])], multiplier: item.multiplier, blockSec: item.blockSec }, true);
  } else if (item.kind === "roadkill") {
    const setup = buildRoadkillSetup(item);
    if (setup.error) {
      setBuzzNotice(setup.error);
      render();
      return false;
    }
    setState("roadkill", { ...freshRoadkillState(), ...setup }, true);
  } else if (item.kind === "fourway") {
    setState("fourway", {
      ...freshFourwayState(),
      fixedOptions: [...item.fixedOptions],
      correctPoints: normalizeFourwayPoints(item.correctPoints, FOURWAY_CORRECT_POINTS, 1),
      penaltyPoints: normalizeFourwayPoints(item.penaltyPoints, FOURWAY_INCORRECT_PENALTY, 0),
      rounds: item.rounds.map(r => ({
        category: r.category,
        rotatingOption: r.rotatingOption,
        correct: [...r.correct]
      }))
    }, true);
  } else if (item.kind === "bingo" || item.kind === "wendithapn") {
    // Fresh question state: reset per-question play (a stale active game
    // from the previous question must not leak in), seed the word + the
    // first round's target. Letter nav below advances rounds without this
    // reset, so bingo collection progress persists (Wen collects nothing).
    // The host still presses Start —
    // startBingo preserves an inactive pre-seeded target for the same word.
    const rounds = getEpisodeRounds(item);
    if (!rounds.length) {
      setBuzzNotice("That question has no answer rounds.");
      render();
      return false;
    }
    const isWen = item.kind === "wendithapn";
    const word = isWen ? "" : String(item.word || "").toUpperCase();
    const items = isWen ? [...WEN_DIT_HAPN_ITEMS] : word.split("");
    const first = rounds[0];
    const target = isWen
      ? Math.max(0, ["B", "N", "A"].indexOf(String(first.answer || "").toUpperCase()))
      : bingoTargetForAnswer(items, first.answer);
    setState("bingo", {
      ...getBingo(),
      active: false,
      word,
      items,
      itemStates: items.map(() => ({ collectedBy: null })),
      targetIndex: target,
      cycling: false,
      currentLitIndex: -1,
      currentLitSlot: 0,
      currentLitTs: 0,
      collectedCounts: {},
      winner: null,
      playerItems: {},
      scoredTracks: {},
      coopLockout: {},
    }, true);
    // startBingo reads the setup input, so keep it in sync when visible.
    try { const input = document.querySelector("#bingo-word"); if (input) input.value = word; } catch {}
    episodeLetterIndex = 0;
    setState("episodePrompt", {
      index: Number(index),
      total: ep.items.length,
      title: ep.meta?.title || "",
      kind: item.kind,
      prompt: episodeRoundPrompt(item, first),
      optionLabels: null,
      optionKeys: null,
      roundIndex: 0,
      roundTotal: rounds.length,
    }, true);
    episodeIndex = Number(index);
    render();
    return true;
  }
  // Custom option labels ride the prompt broadcast so every screen lists
  // them; keys use the live layout rule (ABXY in diamond ≤4, else numbers).
  // Non-cycling kinds carry no letter position (null-invariant: keys always
  // present, null when absent — same rule as the round null-invariant).
  let optionLabels = null;
  let optionKeys = null;
  if (item.kind === "buttons" && Array.isArray(item.options) && item.options.length) {
    optionLabels = item.options.map((s) => String(s || ""));
    const layout = getSettings().choiceLayout || "diamond";
    optionKeys = optionLabels.map((_, i) => (optionLabels.length <= 4 ? epOptionLabel(i + 1, layout) : String(i + 1)));
  }
  setState("episodePrompt", { index: Number(index), total: ep.items.length, title: ep.meta?.title || "", kind: item.kind, prompt: item.prompt, optionLabels, optionKeys, roundIndex: null, roundTotal: null }, true);
  episodeIndex = Number(index);
render();
  return true;
}

function episodeRunStep(dir) {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "episodeRunStep", args: [dir] }, RPC.Mode.HOST);
    return false;
  }
  const ep = activeEpisode;
  if (!ep || !Array.isArray(ep.items) || !ep.items.length) {
    setBuzzNotice("No episode attached.");
    render();
    return false;
  }
  const next = episodeIndex + (Number(dir) >= 0 ? 1 : -1);
  if (next < 0 || next >= ep.items.length) {
    setBuzzNotice(next < 0 ? "Already at the first question." : "That was the last question.");
    render();
    return false;
  }
  return episodeRunLoad(next);
}

// Advance within a cycling question's answer rounds. Unlike a fresh load
// this is a setBingoTarget-style transition: the target changes but bingo
// collection progress (playerItems/collectedCounts/itemStates) persists, so
// letters accumulate across rounds. Wen Dit Happn collects nothing — only
// the target changes.
function episodeRunLetter(dir) {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "episodeRunLetter", args: [dir] }, RPC.Mode.HOST);
    return false;
  }
  const ep = activeEpisode;
  const item = ep?.items?.[episodeIndex];
  if (!ep || !item || (item.kind !== "bingo" && item.kind !== "wendithapn")) {
    setBuzzNotice("No cycling question loaded.");
    render();
    return false;
  }
  const rounds = getEpisodeRounds(item);
  const next = episodeLetterIndex + (Number(dir) >= 0 ? 1 : -1);
  if (next < 0 || next >= rounds.length) {
    setBuzzNotice(next < 0 ? "Already at the first letter." : "That was the last letter — step to the next question.");
    render();
    return false;
  }
  const isWen = item.kind === "wendithapn";
  const bingo = getBingo();
  const liveItems = Array.isArray(bingo.items) && bingo.items.length
    ? bingo.items
    : (isWen ? [...WEN_DIT_HAPN_ITEMS] : String(item.word || "").toUpperCase().split(""));
  const target = isWen
    ? Math.max(0, ["B", "N", "A"].indexOf(String(rounds[next].answer || "").toUpperCase()))
    : bingoTargetForAnswer(liveItems, rounds[next].answer);
  setState("bingo", {
    ...bingo,
    items: liveItems,
    targetIndex: target,
    currentLitIndex: -1,
    currentLitSlot: 0,
    coopLockout: {},
    scoredTracks: {},
  }, true);
  episodeLetterIndex = next;
  setState("episodePrompt", {
    index: episodeIndex,
    total: ep.items.length,
    title: ep.meta?.title || "",
    kind: item.kind,
    prompt: episodeRoundPrompt(item, rounds[next]),
    optionLabels: null,
    optionKeys: null,
    roundIndex: next,
    roundTotal: rounds.length,
  }, true);
  render();
  return true;
}

function episodeRunEnd() {
  if (!isHost()) {
    if (isProducer()) RPC.call("producer-action", { fn: "episodeRunEnd", args: [] }, RPC.Mode.HOST);
    return;
  }
  activeEpisode = null;
  episodeIndex = 0;
  episodeLetterIndex = 0;
  const hadLocks = Array.isArray(episodeLockedKeys) && episodeLockedKeys.length > 0;
  episodeLockedKeys = [];
  try { setState("episodePrompt", null, true); } catch {}
  setBuzzNotice(hadLocks ? "Episode ended — episode settings unlocked." : "Episode ended.");
  render();
}

function renderEpisodeRunnerCard() {
  const ep = activeEpisode;
  if (!ep || !Array.isArray(ep.items) || !ep.items.length) return "";
  if (!isHost()) return "";
  const item = ep.items[episodeIndex] || ep.items[0];
  const idx = ep.items.indexOf(item);
  const round = getRound();
  const roundBusy = round.status !== ROUND_STATUSES.IDLE && round.status !== ROUND_STATUSES.CLOSED;
  const rounds = (item.kind === "bingo" || item.kind === "wendithapn") ? getEpisodeRounds(item) : [];
  return `
    <section class="card ep-runner">
      <div class="ep-edit-head">
        <h2>Episode: ${escapeHtml(ep.meta?.title || "Untitled")} (Q${idx + 1}/${ep.items.length})</h2>
        <button type="button" data-ep-run-end>End episode</button>
      </div>
      <p><span class="ep-badge">${escapeHtml(epKindLabel(item.kind))}</span>${epIsBetaKind(item.kind) ? `<span class="ep-badge ep-beta">BETA</span>` : ""} ${escapeHtml(item.prompt || "")}</p>
      ${episodeLockNote()}
      ${roundBusy ? `<p class="muted">Reset the round to load a question.</p>` : ""}
      <div class="ep-toolbar">
        <button type="button" data-ep-run-step="-1" ${idx <= 0 ? "disabled" : ""}>← Prev</button>
        <button type="button" class="primary-action" data-ep-run-load="${idx}" ${roundBusy ? "disabled" : ""}>Load Q${idx + 1}</button>
        <button type="button" data-ep-run-step="1" ${idx >= ep.items.length - 1 ? "disabled" : ""}>Next →</button>
      </div>
      ${rounds.length > 1 ? `<div class="ep-toolbar">
        <button type="button" data-ep-run-letter="-1" ${episodeLetterIndex <= 0 ? "disabled" : ""}>← Letter</button>
        <span class="muted">Letter ${episodeLetterIndex + 1}/${rounds.length}</span>
        <button type="button" data-ep-run-letter="1" ${episodeLetterIndex >= rounds.length - 1 ? "disabled" : ""}>Letter →</button>
      </div>` : ""}
    </section>`;
}

function renderEpisodeLoadCard() {
  if (!isHost()) return "";
  if (activeEpisode) return "";
  return `
    <section class="card ep-load">
      <div class="ep-edit-head">
        <h2>Load an episode</h2>
      </div>
      <div class="ep-attach-options">
        <div class="ep-attach-actions">
          <button class="secondary-action" data-ep-load-file type="button">Attach JSON file</button>
          <input type="file" id="ep-load-file" accept="application/json,.json" hidden />
          <button class="secondary-action" data-ep-load-draft type="button">Use creator draft</button>
        </div>
        <div class="ep-attach-actions">
          <input id="ep-load-code" type="text" maxlength="12" placeholder="Cloud code (ABC123)" ${episodeCloudEnabled ? "" : "disabled"} />
          <button class="secondary-action" data-ep-load-cloud type="button" ${episodeCloudEnabled ? "" : "disabled"}>Load by code</button>
        </div>
        <p class="muted" id="ep-load-cloud-hint">${episodeCloudEnabled ? "" : `Cloud codes need the episode server — file or draft still work. <button class="secondary-action" data-ep-load-cloud-retry type="button">Retry</button>`}</p>
      </div>
    </section>`;
}

function renderEpisodeHostCard() {
  return renderEpisodeRunnerCard() || renderEpisodeLoadCard();
}

function renderBroadcastHostCard() {
  const rows = [];
  if (isHost()) {
    const creditsActive = Boolean(getCreditsState());
    rows.push(`
      <div class="broadcast-row">
        <div class="broadcast-row-text">
          <strong>${escapeHtml(getSnark("shared.credits.title", "Credits"))}</strong>
          <p class="muted">${escapeHtml(getSnark("shared.credits.ctaHelper", "Roll the credits on every screen (except the timer tablet)."))}</p>
        </div>
        ${creditsActive
          ? `<button type="button" data-credits-end>${escapeHtml(getSnark("shared.credits.endButton", "End credits"))}</button>`
          : `<button type="button" data-credits-start>${escapeHtml(getSnark("shared.credits.rollButton", "Roll credits"))}</button>`}
      </div>`);
    const spotlightActive = Boolean(getRoomCodeSpotlight());
    rows.push(`
      <div class="broadcast-row">
        <div class="broadcast-row-text">
          <strong>${escapeHtml(getSnark("shared.misc.roomSpotlightTitle", "Room code spotlight"))}</strong>
          <p class="muted">${escapeHtml(getSnark("shared.misc.roomSpotlightHelper", "Show the large room code on every audience display."))}</p>
        </div>
        ${spotlightActive
          ? `<button type="button" data-room-code-spotlight-hide>${escapeHtml(getSnark("shared.misc.roomSpotlightHide", "Hide room code"))}</button>`
          : `<button type="button" data-room-code-spotlight-show>${escapeHtml(getSnark("shared.misc.roomSpotlightShow", "Show room code"))}</button>`}
      </div>`);
  }
  if (hasHostPrivileges() && !isBingoMode() && !isDisOrDatMode() && !isFibbageMode() && !isQuixortMode() && !isRoadkillMode()) {
    const analyticsActive = Boolean(getAnalyticsSpotlight());
    const audienceHint = hasAudienceDisplay()
      ? getSnark("shared.analytics.audienceConnected", "An audience display is connected.")
      : getSnark("shared.analytics.audienceMissing", "No audience display connected — the toggle still works and applies when one joins.");
    rows.push(`
      <div class="broadcast-row">
        <div class="broadcast-row-text">
          <strong>${escapeHtml(getSnark("shared.analytics.title", "Analytics"))}</strong>
          <p class="muted">${escapeHtml(getSnark("shared.analytics.ctaHelper", "Current-round answer percentages. Mirror them onto the audience display."))} ${escapeHtml(audienceHint)}</p>
        </div>
        ${analyticsActive
          ? `<button type="button" data-analytics-hide>${escapeHtml(getSnark("shared.analytics.hideButton", "Hide from audience"))}</button>`
          : `<button type="button" data-analytics-show>${escapeHtml(getSnark("shared.analytics.showButton", "Show on audience"))}</button>`}
      </div>`);
  }
  if (!rows.length) return "";
  return `
    <section class="card broadcast-card" data-broadcast-card>
      <h2>${escapeHtml(getSnark("shared.broadcast.title", "Audience display"))}</h2>
      ${rows.join("")}
    </section>`;
}

function getCreditsBaseUrl() {
  try {
    const base = import.meta?.env?.BASE_URL;
    if (typeof base === "string" && base) return base;
  } catch {}
  return "/";
}

// Fetch credits.txt once per broadcast; failures fall back to snark text.
// Guarded for non-browser runtimes (harness) where fetch has no page base.
function ensureCreditsText(startedAt) {
  if (creditsTextFor === startedAt && (creditsText !== null || creditsFetchFailed)) return;
  if (creditsFetchInFlight && creditsTextFor === startedAt) return;
  creditsTextFor = startedAt;
  creditsText = null;
  creditsFetchFailed = false;
  creditsFetchInFlight = true;
  const done = (text) => {
    creditsFetchInFlight = false;
    if (typeof text === "string") creditsText = text;
    else creditsFetchFailed = true;
    scheduleRender(render);
  };
  try {
    if (typeof fetch !== "function") { done(null); return; }
    fetch(`${getCreditsBaseUrl()}credits.txt`, { cache: "no-cache" })
      .then((res) => (res && res.ok ? res.text() : null))
      .then(done, () => done(null));
  } catch { done(null); }
}

// Player/section rows for the crawl, first to last place:
// - coop: whole groups by group total (never sub-player slots)
// - team mode (shared or individual scoring): winning team first, members
//   sorted inside each team; shared mode reads the team total key, individual
//   mode sums member totals. Unassigned players trail as their own section.
// - otherwise: individuals by score. Controller/producers/kicked excluded.
function getCreditsPlayerSections(players, scores, settings, controllerId, producerIds, assignments) {
  const kicked = new Set(settings.kickedPlayerIds || []);
  const eligible = players.filter((player) => player.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(player.id)) && !kicked.has(player.id));
  const byName = (a, b) => String(a.name).localeCompare(String(b.name));

  if (isCoopMode(settings)) {
    const groups = eligible
      .map((player) => {
        const groupName = getCoopGroupName(player.id, getPlayerName(player));
        const count = getCoopSlotCount(player.id);
        const members = [];
        for (let slot = 0; slot < count; slot++) members.push(getCoopSlotName(player.id, slot, groupName));
        return { name: groupName, total: getCoopGroupTotal(player.id, scores), members };
      })
      .sort((a, b) => b.total - a.total || byName(a, b));
    return { kind: "groups", groups };
  }

  if (settings.teamModeEnabled) {
    const isShared = settings.teamScoringMode === "shared";
    const teams = TEAM_COLORS
      .map((teamColor) => {
        const members = getTeamMembers(teamColor, players, assignments)
          .filter((player) => player.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(player.id)) && !kicked.has(player.id))
          .map((player) => ({ name: getPlayerName(player), total: Number(scores[player.id] || 0) }))
          .sort((a, b) => b.total - a.total || byName(a, b));
        if (members.length === 0) return null;
        const total = isShared
          ? Number(scores[getTeamScoreKey(teamColor)] || 0)
          : (() => {
              const baseTotal = members.reduce((sum, member) => sum + (Number.isFinite(member.total) ? member.total : 0), 0);
              if (settings.allianceScoringFairnessEnabled) {
                const fairness = getAllianceFairnessData(players, scores, settings, controllerId);
                const adj = fairness.adjustments[teamColor];
                if (adj && adj.memberCount > 0) {
                  return baseTotal + adj.adjustment;
                }
              }
              return baseTotal;
            })();
        return { name: teamColor, total, members };
      })
      .filter(Boolean);
    const unassigned = eligible
      .filter((player) => !getPlayerTeamColor(player.id, assignments))
      .map((player) => ({ name: getPlayerName(player), total: Number(scores[player.id] || 0) }))
      .sort((a, b) => b.total - a.total || byName(a, b));
    if (unassigned.length > 0) {
      teams.push({
        name: getSnark("shared.credits.unassignedTeam", "unassigned"),
        total: unassigned.reduce((sum, member) => sum + (Number.isFinite(member.total) ? member.total : 0), 0),
        members: unassigned,
      });
    }
    teams.sort((a, b) => b.total - a.total || byName(a, b));
    if (teams.length > 0) return { kind: "teams", teams };
  }

  const ranked = eligible
    .map((player) => ({ name: getPlayerName(player), total: Number(scores[player.id] || 0) }))
    .sort((a, b) => b.total - a.total || byName(a, b));
  return { kind: "players", ranked };
}

function renderCreditsOverlay() {
  const credits = getCreditsState();
  if (!credits) return "";
  if (isTabletTimerClient()) return "";
  if (!me()) return "";
  if (creditsDismissedAt === credits.startedAt) return "";
  ensureCreditsText(credits.startedAt);

  const players = currentParticipants();
  const settings = getSettings();
  const scores = getScores();
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, controllerId);
  const controller = players.find((p) => p.id === controllerId) || null;
  const hostName = controller ? getPlayerName(controller) : "-";
  const producerNames = (Array.isArray(producerIds) ? producerIds : []).map((id) => {
    const player = players.find((p) => p.id === id);
    return player ? getPlayerName(player) : "(disconnected)";
  });
  const sections = getCreditsPlayerSections(players, scores, settings, controllerId, producerIds, assignments);

  let playerHtml = "";
  if (sections.kind === "groups") {
    playerHtml = sections.groups.length === 0
      ? `<p class="muted">${escapeHtml(getSnark("shared.credits.noPlayersYet", "No players yet."))}</p>`
      : `<ol class="credits-ranked">${sections.groups.map((group, index) => `<li><span class="credits-rank">${index + 1}.</span> <strong>${escapeHtml(group.name)}</strong> <span class="credits-score">${group.total}</span><br /><small class="muted">${group.members.map(escapeHtml).join(", ")}</small></li>`).join("")}</ol>`;
  } else if (sections.kind === "teams") {
    playerHtml = sections.teams.length === 0
      ? `<p class="muted">${escapeHtml(getSnark("shared.credits.noPlayersYet", "No players yet."))}</p>`
      : sections.teams.map((team, index) => `<h4 class="credits-team-head"><span class="credits-rank">${index + 1}.</span> <span class="team-pill team-${escapeHtml(team.name)}">${escapeHtml(team.name)}</span> <span class="credits-score">${team.total}</span></h4><ol class="credits-ranked">${team.members.map((member) => `<li><strong>${escapeHtml(member.name)}</strong> <span class="credits-score">${member.total}</span></li>`).join("")}</ol>`).join("");
  } else {
    playerHtml = sections.ranked.length === 0
      ? `<p class="muted">${escapeHtml(getSnark("shared.credits.noPlayersYet", "No players yet."))}</p>`
      : `<ol class="credits-ranked">${sections.ranked.map((entry, index) => `<li><span class="credits-rank">${index + 1}.</span> <strong>${escapeHtml(entry.name)}</strong> <span class="credits-score">${entry.total}</span></li>`).join("")}</ol>`;
  }

  const thanksBody = creditsText !== null
    ? escapeHtml(creditsText)
    : creditsFetchFailed
      ? escapeHtml(getSnark("shared.credits.loadFailed", "Thanks for playing!"))
      : escapeHtml(getSnark("shared.credits.loading", "Loading credits…"));
  const endButton = isHost()
    ? `<button type="button" data-credits-end>${escapeHtml(getSnark("shared.credits.endButton", "End credits"))}</button>`
    : "";
  const closeButton = isHost()
    ? `<button type="button" data-credits-close>${escapeHtml(getSnark("shared.credits.closeButton", "Close"))}</button>`
    : "";

  return `
    <div class="credits-overlay" data-credits-overlay data-credits-since="${escapeHtml(String(credits.startedAt))}">
      <div class="credits-dialog" role="dialog" aria-modal="true" aria-label="${escapeHtml(getSnark("shared.credits.title", "Credits"))}">
        <div class="credits-topbar">
          <strong>${escapeHtml(getSnark("shared.credits.title", "Credits"))}</strong>
          <div class="credits-topbar-actions">
            ${endButton}
            ${closeButton}
          </div>
        </div>
        <div class="credits-viewport">
          <div class="credits-crawl">
            <h3>${escapeHtml(getSnark("shared.credits.hostHeading", "Host"))}</h3>
            <p><strong>${escapeHtml(hostName)}</strong></p>
            <h3>${escapeHtml(getSnark("shared.credits.producersHeading", "Producers"))}</h3>
            ${producerNames.length === 0 ? `<p class="muted">${escapeHtml(getSnark("shared.credits.noProducers", "No producers assigned."))}</p>` : producerNames.map((name) => `<p><strong>${escapeHtml(name)}</strong></p>`).join("")}
            ${activeEpisode && activeEpisode.meta && activeEpisode.meta.author
              ? `<h3>${escapeHtml(getSnark("shared.credits.writersHeading", "Writers"))}</h3>${String(activeEpisode.meta.author).split(",").map((name) => `<p><strong>${escapeHtml(name.trim())}</strong></p>`).join("")}`
              : `<h3>${escapeHtml(getSnark("shared.credits.writersHeading", "Writers"))}</h3><p class="muted">${escapeHtml(getSnark("shared.credits.noWriters", "No writers credited."))}</p>`}
            <h3>${escapeHtml(getSnark("shared.credits.playersHeading", "Players"))}</h3>
            ${playerHtml}
            <h3>${escapeHtml(getSnark("shared.credits.thanksHeading", "Credits"))}</h3>
            <p class="credits-thanks">${thanksBody}</p>
          </div>
        </div>
      </div>
    </div>`;
}

// Single mount point for the broadcast overlay: appended after the view so
// every render branch gets it without touching each template. Never used for
// the tablet_timer view (tablet clients never watch credits).
function mountView(mount, html, modeKey) {
  const full = `${html}${renderCreditsOverlay()}`;
  if (!transitionMount(mount, full, modeKey)) mount.innerHTML = full;
}

function renderAudienceDisplay(settings, round, players, scores, timeLeftCs, pendingEntry) {
  if (isTeamSelectActive()) return renderEpisodePromptBanner() + renderTeamSelectAudienceDisplay(settings, players);
  if (isBingoMode()) return renderEpisodePromptBanner() + renderBingoAudienceDisplay(settings, players);
  if (isDisOrDatMode()) return renderEpisodePromptBanner() + renderDisOrDatAudienceDisplay(settings, players);
  if (isFibbageMode()) return renderEpisodePromptBanner() + renderFibbageAudienceDisplay(settings, players);
  if (isQuixortMode()) return renderEpisodePromptBanner() + renderQuixortAudienceDisplay(settings, players);
  if (isRoadkillMode()) return renderEpisodePromptBanner() + renderRoadkillAudienceDisplay(settings, players);
  if (isFourwayMode()) return renderEpisodePromptBanner() + renderFourwayAudienceDisplay(settings, players);
  const showScores = Boolean(settings.showScoresToAudience);
  const screwActive = Boolean(round.screw?.active);
  // Results read side-by-side (analytics + scores); live play stacks the
  // stage on top with scores below.
  const mainColumns = round.status === ROUND_STATUSES.CLOSED ? "audience-grid" : "audience-stage";
  const primaryPanel = round.status === ROUND_STATUSES.ROULETTE
    ? renderAudienceRoulettePanel(settings, round, players)
    : round.status === ROUND_STATUSES.IDLE
      ? renderAudienceRoster(settings, players)
      : round.status === ROUND_STATUSES.CLOSED
        ? renderAnalyticsCard(true)
        : renderAudienceBuzzPanel(settings, round, players, timeLeftCs);
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const kicked = new Set(settings.kickedPlayerIds || []);
  const joinCount = players.filter((p) => p.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(p.id)) && !kicked.has(p.id)).length;
  const roomCode = getRoomCode() || getSnark("audience.misc.roomFallback", "....");
  // Auto-popup when the room is empty; re-arms once players join. Explicit
  // open/close via the badge always wins over the auto behavior. The host's
  // room-code spotlight (shared state) forces the modal on regardless.
  if (joinCount > 0) roomCodeModalAutoDismissed = false;
  const spotlightActive = Boolean(getRoomCodeSpotlight());
  const showRoomCodeModal = roomCodeModalOpen || spotlightActive || (joinCount === 0 && !roomCodeModalAutoDismissed);
  // Analytics: spotlight forces it below the stage; on CLOSED it is already
  // the primary panel, so the trailing card would just duplicate it.
  const showAnalyticsBelow = Boolean(getAnalyticsSpotlight()) && round.status !== ROUND_STATUSES.CLOSED;
  const screwPill = !settings.allowScrewing
    ? ""
    : screwActive
      ? `<span class="audience-pill audience-pill-screw">Screw active</span>`
      : `<span class="audience-pill audience-pill-quiet">Screws on</span>`;

  return `
    <main class="layout audience-layout"${round.screw?.active ? ' data-screw-active="true"' : ""}${isBuzzersOpenFlash(settings, round) ? ' data-buzzers-open="true"' : ""} data-round-status="${escapeHtml(round.status || "idle")}">
      <header class="hero audience-hero audience-join-hero">
        <div class="audience-hero-main">
          <p class="prejoin-kicker">Audience display · <span class="audience-pill audience-pill-${escapeHtml(round.status || "idle")}">${escapeHtml(getAudienceStatusPill(round.status))}</span> ${screwPill}</p>
          <h1 class="audience-title">${getSnark("audience.misc.appTitle", "Instant Buzzers")}</h1>
          <p class="muted">${getSnark("audience.misc.joinHint", "Join the game on your device — enter this room code")}</p>
          <div class="audience-join-row">
            <div class="room-code-badge room-code-clickable" data-room-code-open role="button" tabindex="0" title="${escapeHtml(getSnark("audience.misc.roomCodeBadgeHint", "Show large room code"))}">${escapeHtml(roomCode)}</div>
            <p class="muted audience-join-count">${getSnark("audience.misc.playersInRoom", `${joinCount} player${joinCount === 1 ? "" : "s"} in the room`, { count: joinCount })}</p>
          </div>
        </div>
        ${pendingEntry ? `<div class="hero-meta">
          <span class="audience-pill audience-pill-live">${getSnark("audience.misc.awaitingRuling", `Awaiting ruling on <strong>${escapeHtml(pendingEntry.playerName)}</strong>`, { player: pendingEntry.playerName })}</span>
        </div>` : ""}
      </header>

      ${renderEpisodePromptBanner()}
      <section class="${mainColumns}">
        ${primaryPanel}
        <div class="audience-side">
          ${showScores ? renderScores(players, scores, "audience-scores") : ""}
          ${screwActive ? renderAudienceScrewPanel(round) : ""}
        </div>
      </section>
      ${showAnalyticsBelow ? renderAnalyticsCard(true) : ""}
      ${showRoomCodeModal ? renderRoomCodeModal(roomCode) : ""}
    </main>
  `;
}

function renderBuzzerToggles(settings, settingDisabledAttr) {
  const options = Array.from({ length: settings.optionCount }, (_, index) => index + 1);
  const toggles = options
    .map((option) => {
      const enabled = isOptionEnabled(settings, option);
      const label = settings.optionCount <= 4 ? optionButtonLabel(option) : String(option);
      return `<button type="button" class="toggle-chip ${enabled ? "is-on" : "is-off"}" data-toggle-option="${option}" ${settingDisabledAttr}>${label} ${enabled ? "On" : "Off"}</button>`;
    })
    .join("");

  return `
    <div class="toggle-group">
      <span class="muted">Enabled buzzers</span>
      <div class="toggle-list">${toggles}</div>
    </div>
  `;
}

function renderPlayerToggles(settings, players, controllerId, settingDisabledAttr) {
  const producerIds = getSafeState("producerIds", []);
  const nonControllerPlayers = players.filter((player) => player.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(player.id)));
  if (nonControllerPlayers.length === 0) {
    return `
      <div class="toggle-group">
        <span class="muted">Player buzzers</span>
        <p class="muted">No non-Host participants connected yet.</p>
      </div>
    `;
  }

  const toggles = nonControllerPlayers
    .map((player) => {
      const enabled = isPlayerBuzzerEnabled(settings, player.id);
      return `<button class="toggle-chip ${enabled ? "is-on" : "is-off"}" data-toggle-player="${player.id}" ${settingDisabledAttr}>${escapeHtml(getPlayerName(player))} ${enabled ? "On" : "Off"}</button>`;
    })
    .join("");

  // Coopertition: per-slot mutes under each multi-slot device (whole-device
  // mute stays on the chip above).
  let coopSlotToggles = "";
  if (isCoopMode(settings)) {
    const rows = nonControllerPlayers
      .map((player) => {
        const count = getCoopSlotCount(player.id);
        if (count <= 1) return "";
        const chips = [];
        for (let slot = 0; slot < count; slot++) {
          const key = getCoopScoreKey(player.id, slot);
          const on = !isCoopSlotMuted(settings, player.id, slot);
          chips.push(`<button class="toggle-chip ${on ? "is-on" : "is-off"}" data-toggle-coop-slot="${escapeHtml(key)}" ${settingDisabledAttr}>${escapeHtml(getCoopSlotName(player.id, slot))} ${on ? "On" : "Off"}</button>`);
        }
        return `<div class="coop-mute-row"><span class="muted">${escapeHtml(getCoopGroupName(player.id, getPlayerName(player)))}</span><div class="toggle-list">${chips.join("")}</div></div>`;
      })
      .filter(Boolean)
      .join("");
    if (rows) coopSlotToggles = `<div class="toggle-group"><span class="muted">Coop players</span>${rows}</div>`;
  }

  return `
    <div class="toggle-group">
      <span class="muted">Player buzzers</span>
      <div class="toggle-list">${toggles}</div>
    </div>
    ${coopSlotToggles}
  `;
}

// Per-player host powers — score adjust/reset, rename, kick, screws.
// One row per non-controller, non-producer device.
function renderPerPlayerHostControls(settings, players, controllerId) {
  const producerIds = getSafeState("producerIds", []);
  const rows = players.filter((player) => player.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(player.id)));
  if (rows.length === 0) {
    return `
      <div class="toggle-group">
        <span class="muted">Per-player controls</span>
        <p class="muted">No non-Host participants connected yet.</p>
      </div>
    `;
  }
  const scores = getScores();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, controllerId);
  const round = getRound();
  const customNames = getCustomNames();
  const isAllScrew = settings.allowScrewing && settings.screwMode === "all" && !isCoopMode(settings);
  const grantedIds = isAllScrew ? (round.screw?.grantedPlayerIds || []) : [];
  const body = rows
    .map((player) => {
      const pid = player.id;
      const name = getPlayerName(player);
      const keys = getScoreKeysForDevice(pid, settings, assignments);
      const total = keys.reduce((sum, key) => sum + Number(scores[key] || 0), 0);
      const kicked = isPlayerKicked(pid, settings);
      const screwBlocked = isScrewBlocked(pid, settings);
      const screwUsed = Array.isArray(round.screwsUsedBy) && round.screwsUsedBy.includes(pid);
      const isSharedTeam = Boolean(settings.teamModeEnabled && settings.teamScoringMode === "shared" && getPlayerTeamColor(pid, assignments));
      const scoreNote = isSharedTeam ? " (team)" : isCoopMode(settings) && getCoopSlotCount(pid) > 1 ? " (group)" : "";
      const custom = customNames?.[pid] || "";
      const hasGrant = grantedIds.includes(pid);
      const isScrewer = isAllScrew && round.screw?.active && round.screw?.screwerId === pid;
      const canGrant = isAllScrew && !kicked && !screwBlocked && !screwUsed && !hasGrant && !isScrewer && round.status === ROUND_STATUSES.OPEN;
      return `
        <div class="team-assignment-row per-player-row" data-per-player="${escapeHtml(pid)}">
          <strong>${escapeHtml(name)}</strong>
          <span class="muted">Score: <strong>${total}</strong>${scoreNote}${kicked ? " • removed" : ""}</span>
          <div class="per-player-controls">
            <input type="number" step="1" min="-9999" max="9999" placeholder="+/- pts" data-adjust-input="${escapeHtml(pid)}" aria-label="Points to adjust for ${escapeHtml(name)}" />
            <button type="button" data-adjust-apply="${escapeHtml(pid)}">Apply</button>
            <button type="button" data-adjust-quick="plus" data-adjust-id="${escapeHtml(pid)}">+1000</button>
            <button type="button" class="red" data-adjust-quick="minus" data-adjust-id="${escapeHtml(pid)}">-1000</button>
            <button type="button" data-reset-score="${escapeHtml(pid)}">Reset score</button>
          </div>
          <div class="per-player-controls">
            <input type="text" maxlength="32" placeholder="Rename player" value="${escapeHtml(custom)}" data-rename-input="${escapeHtml(pid)}" aria-label="Rename ${escapeHtml(name)}" />
            <button type="button" data-rename-apply="${escapeHtml(pid)}">Rename</button>
            ${kicked
              ? `<button type="button" data-unkick-player="${escapeHtml(pid)}">Re-admit</button>`
              : `<button type="button" class="red" data-kick-player="${escapeHtml(pid)}">Remove</button>`}
          </div>
          ${isCoopMode(settings) ? "" : `
          <div class="per-player-controls">
            ${isAllScrew
              ? (hasGrant && !screwUsed
                  ? `<button type="button" class="toggle-chip is-off" data-screw-revoke="${escapeHtml(pid)}">Revoke screw</button>`
                  : screwUsed
                    ? `<button type="button" data-screw-refund="${escapeHtml(pid)}">Refund screw</button>`
                    : canGrant
                      ? `<button type="button" class="screw-btn" data-screw-grant="${escapeHtml(pid)}">Give screw</button>`
                      : `<span class="muted">${screwBlocked ? "Screw blocked" : kicked ? "Removed" : isScrewer ? "Screw in use" : "No screw"}</span>`
                )
              : `<button type="button" class="toggle-chip ${screwBlocked ? "is-off" : "is-on"}" data-screw-block="${escapeHtml(pid)}">Screw ${screwBlocked ? "blocked" : "allowed"}</button>
                 ${screwUsed ? `<button type="button" data-screw-refund="${escapeHtml(pid)}">Refund screw</button>` : ""}`}
          </div>`}
        </div>
      `;
    })
    .join("");
  return `
    <div class="toggle-group team-setup-group">
      <span class="muted">Per-player controls</span>
      <p class="setting-helper">Adjust or reset one player's score, rename them, remove/re-admit them, or manage their screws. Score edits are logged so the audience display updates.</p>
      <div class="team-assignment-list">${body}</div>
    </div>
  `;
}

function renderTeamAssignmentControls(settings, players, controllerId, settingDisabledAttr) {
  if (!settings.teamModeEnabled) {
    return "";
  }

  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, controllerId);
  const producerIds = getSafeState("producerIds", []);
  const nonControllerPlayers = players.filter((player) => player.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(player.id)));
  if (nonControllerPlayers.length === 0) {
    return `
      <div class="toggle-group team-setup-group">
        <span class="muted">Team assignments</span>
        <p class="muted">No non-Host participants connected yet.</p>
      </div>
    `;
  }

  const rows = nonControllerPlayers
    .map((player) => {
      const selected = assignments[player.id] || "";
      const teamPill = selected
        ? `<span class="team-pill team-${selected}">${selected}</span>`
        : `<span class="team-pill team-none">unassigned</span>`;
      return `
        <div class="team-assignment-row">
          <strong>${escapeHtml(getPlayerName(player))}</strong>
          ${teamPill}
          <select data-team-player="${player.id}" ${settingDisabledAttr}>
            <option value="">Unassigned</option>
            ${TEAM_COLORS.map((color) => `<option value="${color}" ${selected === color ? "selected" : ""}>${color}</option>`).join("")}
          </select>
        </div>
      `;
    })
    .join("");

  return `
    <div class="toggle-group team-setup-group">
      <span class="muted">Team assignments</span>
      <div class="team-assignment-list">${rows}</div>
      <button type="button" data-host-action="randomize-teams" ${nonControllerPlayers.length < 2 ? "disabled" : ""}>Randomize Teams</button>
    </div>
  `;
}

// =============================================================================
// Renders the producer list for the host to manage
// =============================================================================
function renderProducerList(players) {
  const producerIds = getSafeState("producerIds", []);
  if (!Array.isArray(producerIds) || producerIds.length === 0) {
    return `<span class="muted">No producers assigned.</span>`;
  }
  const rows = producerIds
    .map((id) => {
      const player = players.find((p) => p.id === id);
      const name = player ? getPlayerName(player) : "(disconnected)";
      const removeBtn = isHost()
        ? `<button type="button" class="toggle-chip is-off" data-remove-producer="${id}" style="margin-left:0.5rem">Remove</button>`
        : "";
      return `<div style="display:flex;align-items:center;gap:0.4rem;margin-bottom:0.3rem"><span>${escapeHtml(name)}</span>${removeBtn}</div>`;
    })
    .join("");
  return rows;
}

// =============================================================================
// Host settings panel — controls for timing, scoring, input mode, teams, etc.
// =============================================================================
function renderHostSettings(settings, round, timeLeftCs, players, controllerId) {
  if (!hasHostPrivileges()) {
    return "";
  }

  if (isBingoMode()) {
    if (!isHost()) return `<section class="card host-panel"><p>Producers cannot control BINGO/Wen Dit Happn. The host must manage it. This is a technical restriction I think</p></section>`;
    return renderBingoHostPanel(settings, players);
  }

  if (isDisOrDatMode()) {
    if (!isHost()) return `<section class="card host-panel"><p>Producers cannot control Dis or Dat. The host must manage it.</p></section>`;
    return renderDisOrDatHostPanel(settings, players);
  }

  if (isFibbageMode()) {
    if (!isHost()) return `<section class="card host-panel"><p>Producers cannot control Fibbage. The host must manage it.</p></section>`;
    return renderFibbageHostPanel(settings, players);
  }

  if (isQuixortMode()) {
    if (!isHost()) return `<section class="card host-panel"><p>Producers cannot control Quixort. The host must manage it.</p></section>`;
    return renderQuixortHostPanel(settings, players);
  }

  if (isRoadkillMode()) {
    if (!isHost()) return `<section class="card host-panel"><p>Producers cannot control Roadkill. The host must manage it.</p></section>`;
    return renderRoadkillHostPanel(settings, players);
  }

  if (isFourwayMode()) {
    if (!isHost()) return `<section class="card host-panel"><p>Producers cannot control 4-Way. The host must manage it.</p></section>`;
    return renderFourwayHostPanel(settings, players);
  }

  const settingsLocked = round.status === ROUND_STATUSES.OPEN || round.status === ROUND_STATUSES.ROULETTE;
  const settingDisabledAttr = settingsLocked ? "disabled" : "";
  // Presets also lock on terminally closed rounds (all answers in, timer
  // elapsed, ruled shut) unless re-buzz is on — scores already finalized.
  const presetDisabledAttr = (settingsLocked || (isTerminallyClosedRound(round) && !settings.rebuzzAllowed)) ? "disabled" : "";
  const producerIds = getSafeState("producerIds", []);
  const nonControllerPlayers = players.filter((player) => player.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(player.id)));
  const teamAssignments = normalizeTeamAssignments(getTeamAssignments(), players, controllerId);
  const missingTeamAssignments = hasUnassignedTeamPlayers(settings, players, teamAssignments);
  // Coopertition without lock-after-buzz requires a pre-set answer to open.
  const coopNeedsPreset = isCoopMode(settings)
    && !settings.lockAfterBuzz
    && !(settings.inputMode === "text"
      ? Boolean(String(round.correctAnswer || "").trim())
      : Array.isArray(round.correctOptions) && round.correctOptions.length > 0);
  const roulettePlayerCount = Math.max(1, nonControllerPlayers.length);
  const rouletteCeiling = Math.max(1, Math.floor(normalizeRouletteTopAmount(settings.rouletteTopAmount) / roulettePlayerCount));
  // Pre-set correct answer lives next to the Open button so hosts set it
  // right before opening (scores finalize at close when present, manual
  // ruling otherwise).
  const presetCorrectAnswerHtml = settings.inputMode === "text"
    ? `<label class="preset-field">Correct answer text
         <input id="correct-answer-entry" type="text" maxlength="120" value="${escapeHtml(round.correctAnswer || "")}" ${presetDisabledAttr} />
         <div class="preset-actions">
           <button type="button" data-set-correct-text ${presetDisabledAttr}>Set</button>
           <button type="button" data-clear-correct ${presetDisabledAttr}>Clear</button>
         </div>
       </label>`
    : `<div class="preset-field">
         <span class="muted">Correct options</span>
         <div class="toggle-list preset-options">
           ${Array.from({ length: settings.optionCount }, (_, i) => i + 1)
             .map((opt) => {
               const enabled = Array.isArray(round.correctOptions) && round.correctOptions.map(Number).includes(opt);
               const label = settings.optionCount <= 4 ? optionButtonLabel(opt) : String(opt);
               return `<button type="button" class="toggle-chip ${enabled ? "is-on" : "is-off"}" data-correct-option="${opt}" ${presetDisabledAttr}>${label} ${enabled ? "On" : "Off"}</button>`;
             })
             .join("")}
         </div>
         <div class="preset-actions"><button type="button" data-clear-correct ${presetDisabledAttr}>Clear</button></div>
       </div>`;

  const statusText = {
    [ROUND_STATUSES.IDLE]: "Idle",
    [ROUND_STATUSES.OPEN]: "Open",
    [ROUND_STATUSES.ROULETTE]: "Pick-a-Value",
    [ROUND_STATUSES.LOCKED]: "Locked",
    [ROUND_STATUSES.CLOSED]: "Paused",
  }[round.status];

  const toggleSwitch = (setting, value, labelOn = "On", labelOff = "Off") => {
    const isOn = value === true;
    const onCls = isOn ? "is-active" : "";
    const offCls = !isOn ? "is-active is-off-val" : "";
    return `<div class="toggle-switch">
      <button type="button" class="toggle-switch-btn ${onCls}" data-toggle-setting="${setting}" data-value="true" ${settingDisabledAttr} ${episodeLockAttr(setting)}>${labelOn}</button>
      <button type="button" class="toggle-switch-btn ${offCls}" data-toggle-setting="${setting}" data-value="false" ${settingDisabledAttr} ${episodeLockAttr(setting)}>${labelOff}</button>
    </div>`;
  };

  return `
    <section class="card host-panel">
      <h2>Host Controls</h2>

      <!-- Section: Round -->
      <div class="settings-section">
        <details ${settingsLocked ? "" : "open"}>
          <summary>Round</summary>
          <div class="section-body">
            <div class="control-grid">
              <label>
                Time open
                <select data-setting="timeOpen" ${settingDisabledAttr} ${episodeLockAttr("timeOpen")}>
                  ${TIME_OPEN_OPTIONS.map((s) => `<option value="${s}" ${normalizeTimeOpen(settings.timeOpen) === s ? "selected" : ""}>${s === 0 ? "No timer" : `${s}s`}</option>`).join("")}
                </select>
                <p class="setting-helper">How many seconds buzzers stay open each round. No timer stays open until you pause or close it.</p>
              </label>
              <label>
                Lock after buzz
                ${toggleSwitch("lockAfterBuzz", settings.lockAfterBuzz)}
                <p class="setting-helper">Pause the round after a player buzzes so you can rule on it.</p>
              </label>
              ${
                settings.lockAfterBuzz
                  ? `<label>
                      Pause on positive ruling
                      ${toggleSwitch("closeBuzzersOnPointsGiven", settings.closeBuzzersOnPointsGiven)}
                      <p class="setting-helper">Instead of re-opening, pause the timer after awarding points.</p>
                    </label>`
                  : ""
              }
              <label>
                Re-buzz allowed
                ${isCoopMode(settings)
                  ? `<p class="setting-helper">Off — coopertition allows one response per player per question.</p>`
                  : toggleSwitch("rebuzzAllowed", settings.rebuzzAllowed)}
                ${isCoopMode(settings) ? "" : `<p class="setting-helper">Let the same player buzz multiple times per round.</p>`}
              </label>
              ${
                settings.rebuzzAllowed
                  ? `<label>
                      Max buzzes per option
                      <input type="number" min="1" max="50" step="1" value="${settings.maxBuzzesPerOption}" data-setting="maxBuzzesPerOption" ${settingDisabledAttr} ${episodeLockAttr("maxBuzzesPerOption")} />
                      <p class="setting-helper">How many times a player can buzz the same choice while re-buzz is on.</p>
                    </label>`
                  : ""
              }
            </div>
          </div>
        </details>
      </div>

      <!-- Section: Answer Input -->
      <div class="settings-section">
        <details ${settingsLocked ? "" : "open"}>
          <summary>Answer Input</summary>
          <div class="section-body">
            <div class="control-grid">
              <label>
                Answer mode
                <select data-setting="inputMode" ${settingDisabledAttr}>
                  <option value="buttons" ${settings.inputMode !== "text" && settings.inputMode !== "bingo" && settings.inputMode !== "wendithapn" && settings.inputMode !== "disordat" ? "selected" : ""}>Button buzzer</option>
                  <option value="text" ${settings.inputMode === "text" ? "selected" : ""}>Text entry</option>
                </select>
                <p class="setting-helper">How players give their answers.</p>
              </label>
              ${
                settings.inputMode === "text"
                  ? ""
                  : `<label>
                      Option count
                      <select data-setting="optionCount" ${settingDisabledAttr}>
                        ${isCoopMode(settings) ? "" : `<option value="1" ${settings.optionCount === 1 ? "selected" : ""}>1</option>
                        <option value="2" ${settings.optionCount === 2 ? "selected" : ""}>2</option>`}
                        <option value="4" ${settings.optionCount === 4 ? "selected" : ""}>4</option>
                        <option value="6" ${settings.optionCount === 6 ? "selected" : ""}>6</option>
                        <option value="8" ${settings.optionCount === 8 ? "selected" : ""}>8</option>
                      </select>
                      <p class="setting-helper">How many buzzer buttons each player sees.${isCoopMode(settings) ? " Coopertition locks this to 4+." : ""}</p>
                    </label>`
              }
              ${
                settings.inputMode === "text" || settings.optionCount !== 4
                  ? ""
                  : `<label>
                      Choice layout
                      <select data-setting="choiceLayout" ${settingDisabledAttr} ${episodeLockAttr("choiceLayout")}>
                        <option value="diamond" ${settings.choiceLayout === "diamond" ? "selected" : ""}>Diamond (A/B/X/Y)</option>
                        <option value="grid" ${settings.choiceLayout === "grid" ? "selected" : ""}>Grid (1–4)</option>
                        <option value="list" ${settings.choiceLayout === "list" ? "selected" : ""}>List (1–4)</option>
                      </select>
                      <p class="setting-helper">How the 4 choice buttons are arranged. Grid and list use 1–4 labels.</p>
                    </label>`
              }
            </div>

            ${settings.inputMode === "text" ? "" : renderBuzzerToggles(settings, settingDisabledAttr)}
          </div>
        </details>
      </div>

      <!-- Section: Scoring -->
      <div class="settings-section">
        <details ${settingsLocked ? "" : "open"}>
          <summary>Scoring</summary>
          <div class="section-body">
            <div class="control-grid">
              <label>
                Scoring mode
                <select data-setting="scoringMode" ${settingDisabledAttr} ${episodeLockAttr("scoringMode")}>
                  <option value="uniform" ${settings.scoringMode === "uniform" ? "selected" : ""}>Uniform (fixed points)</option>
                  ${isCoopMode(settings) || !isMainTimerEnabled(settings) ? "" : `<option value="jack" ${settings.scoringMode === "jack" ? "selected" : ""}>JACK (time-based)</option>`}
                  <option value="roulette" ${settings.scoringMode === "roulette" ? "selected" : ""}>Pick-a-value (player-determined)</option>
                </select>
                <p class="setting-helper">How each buzz is valued.${isCoopMode(settings) ? " JACK is disabled in coopertition mode." : !isMainTimerEnabled(settings) ? " JACK needs a timer — pick a buzz time to enable it." : ""}</p>
              </label>
              ${
                settings.scoringMode === "uniform"
                  ? `<label>
                      Uniform points
                      <select data-setting="uniformPoints" ${settingDisabledAttr} ${episodeLockAttr("uniformPoints")}>
                        ${VALUE_OPTIONS.map((value) => `<option value="${value}" ${settings.uniformPoints === value ? "selected" : ""}>${value}</option>`).join("")}
                      </select>
                      <p class="setting-helper">Every correct answer is worth this many points.</p>
                    </label>`
                  : settings.scoringMode === "jack"
                    ? `<label>
                        JACK multiplier
                      <select data-setting="jackMultiplier" ${settingDisabledAttr} ${episodeLockAttr("jackMultiplier")}>
                        <option value="1" ${settings.jackMultiplier === 1 ? "selected" : ""}>1x</option>
                        <option value="1.5" ${settings.jackMultiplier === 1.5 ? "selected" : ""}>1.5x</option>
                        <option value="2" ${settings.jackMultiplier === 2 ? "selected" : ""}>2x</option>
                        <option value="2.5" ${settings.jackMultiplier === 2.5 ? "selected" : ""}>2.5x</option>
                        <option value="3" ${settings.jackMultiplier === 3 ? "selected" : ""}>3x</option>
                      </select>
                      <p class="setting-helper">Points = time left × multiplier (faster buzz = more points).</p>
                    </label>`
                    : ""
              }
            </div>
            ${
              settings.scoringMode === "roulette"
                ? `<div class="control-grid" style="margin-top:0.5rem">
                    <label>
                      Pick-a-value mode
                      <select data-setting="rouletteMode" ${settingDisabledAttr}>
                        <option value="additive" ${settings.rouletteMode === "additive" ? "selected" : ""}>Additive (everyone adds up)</option>
                        <option value="highest" ${settings.rouletteMode === "highest" ? "selected" : ""}>Highest value wins</option>
                        <option value="single-player" ${settings.rouletteMode === "single-player" ? "selected" : ""}>Single-player stops it</option>
                      </select>
                      <p class="setting-helper">How the pick-a-value result is calculated from all players.</p>
                    </label>
                    <label>
                      Top amount
                      <select data-setting="rouletteTopAmount" ${settingDisabledAttr}>
                        ${VALUE_OPTIONS.map((value) => `<option value="${value}" ${normalizeRouletteTopAmount(settings.rouletteTopAmount) === value ? "selected" : ""}>${value}</option>`).join("")}
                      </select>
                      <p class="setting-helper">Maximum possible value.</p>
                    </label>
                    ${settings.rouletteMode === "single-player"
                      ? `<label>
                          Target ${isCoopMode(settings) ? "group" : "player"}
                          <select data-setting="rouletteSinglePlayerTarget" ${settingDisabledAttr}>
                            <option value="random" ${settings.rouletteSinglePlayerTarget === "random" ? "selected" : ""}>Random ${isCoopMode(settings) ? "group" : "player"}</option>
                            ${nonControllerPlayers
                              .map((player) => `<option value="${player.id}" ${settings.rouletteSinglePlayerTarget === player.id ? "selected" : ""}>${escapeHtml(isCoopMode(settings) ? getCoopGroupName(player.id, getPlayerName(player)) : getPlayerName(player))}</option>`)
                              .join("")}
                          </select>
                          <p class="setting-helper">Which ${isCoopMode(settings) ? "group stops the pick-a-value (their last-correct player taps STOP)" : "player stops the pick-a-value"}.</p>
                        </label>`
                      : ""}
                    <span class="roulette-help muted">Ceiling per player: ${rouletteCeiling}.</span>
                  </div>`
                : ""
            }
          </div>
        </details>
      </div>

      <!-- Section: Teams -->
      <div class="settings-section">
        <details ${settingsLocked ? "" : "open"}>
          <summary>Teams</summary>
          <div class="section-body">
            <div class="control-grid">
              <label>
                Teams
                ${toggleSwitch("teamModeEnabled", settings.teamModeEnabled)}
                <p class="setting-helper">Group players into color teams.</p>
              </label>
              ${settings.teamModeEnabled
                ? `<label>
                    Team scoring
                    <select data-setting="teamScoringMode" ${settingDisabledAttr}>
                      <option value="alliance" ${settings.teamScoringMode === "alliance" ? "selected" : ""}>Alliance (individual + team totals)</option>
                      ${isCoopMode(settings) ? "" : `<option value="shared" ${settings.teamScoringMode === "shared" ? "selected" : ""}>Shared (one buzzer per team)</option>`}
                    </select>
                    <p class="setting-helper">"Alliance" keeps individual scores + tallies teams. "Shared" gives each team one buzzer.${isCoopMode(settings) ? " Shared is disabled in coopertition mode." : ""}</p>
                  </label>`
                : ""}
            </div>
            ${settings.teamModeEnabled ? renderTeamAssignmentControls(settings, players, controllerId, settingDisabledAttr) : ""}
            ${
              settings.teamModeEnabled && !isTeamSelectActive()
                ? `<div style="margin-top:0.6rem">
                    <button type="button" class="full-width-btn" data-teamselect-open ${round.status === ROUND_STATUSES.IDLE ? "" : "disabled"}>Open Team Selection</button>
                    <p class="setting-helper">Players pick their own teams on a full-screen selection. Starts locked; unlock it to let players choose. Requires an Idle round.</p>
                  </div>`
                : ""
            }
          </div>
        </details>
      </div>

      <!-- Section: Coopertition -->
      <div class="settings-section">
        <details ${settingsLocked ? "" : "open"}>
          <summary>Coopertition</summary>
          <div class="section-body">
            <div class="control-grid">
              <label>
                Coopertition mode
                ${toggleSwitch("coopertitionEnabled", settings.coopertitionEnabled)}
                <p class="setting-helper">Up to 3 players per device (Q/B/P keys). Switchable only from buzzer mode — locks screws, JACK, re-buzz and shared teams.</p>
              </label>
              ${settings.coopertitionEnabled
                ? `<label>
                    Allow group edits
                    ${toggleSwitch("coopAllowEdit", settings.coopAllowEdit)}
                    <p class="setting-helper">Let devices change player count/names mid-game.</p>
                  </label>`
                : ""}
            </div>
          </div>
        </details>
      </div>

      <!-- Section: Extras -->
      <div class="settings-section">
        <details ${settingsLocked ? "" : "open"}>
          <summary>Extras</summary>
          <div class="section-body">
            <div class="control-grid">
              <label>
                Screw mechanic
                ${isCoopMode(settings)
                  ? `<p class="setting-helper">Off — screws are disabled in coopertition mode.</p>`
                  : toggleSwitch("allowScrewing", settings.allowScrewing)}
                ${isCoopMode(settings) ? "" : `<p class="setting-helper">Players can force another player to answer under a ${getScrewTimerSec(settings)}s timer. Screwer gains ${getScrewBonus(settings)} if screwee gets it wrong, loses ${getScrewBonus(settings)} if they get it right.</p>`}
              </label>
              ${
                settings.allowScrewing && !isCoopMode(settings)
                  ? `<label>
                       Screw mode
                       <select data-setting="screwMode" ${settingDisabledAttr}>
                         <option value="individual" ${settings.screwMode === "individual" ? "selected" : ""}>Individual (pick a victim)</option>
                         <option value="all" ${settings.screwMode === "all" ? "selected" : ""}>All screw (host hands out)</option>
                       </select>
                       <p class="setting-helper">Individual: pick one victim. All screw: hand out single-use screws; using one scrambles everyone else's answers, screwer gains 300 per wrong answer.</p>
                     </label>`
                  : ""
              }
              ${
                settings.allowScrewing && settings.screwMode === "individual"
                  ? `<label>
                       Reopen buzzers after screw
                       ${toggleSwitch("reopenBuzzersAfterScrew", settings.reopenBuzzersAfterScrew)}
                       <p class="setting-helper">Instead of closing the round, reopen buzzers with the remaining time after a screw is ruled.</p>
                     </label>
                     <label>
                       Auto-start screw timer
                       ${toggleSwitch("screwAutoStart", getScrewAutoStart(settings))}
                       <p class="setting-helper">Start the countdown as soon as a victim is picked. Off = host presses Start Timer.</p>
                     </label>
                     <label>
                       Screw timer (sec)
                       <input type="number" min="3" max="30" step="1" value="${getScrewTimerSec(settings)}" data-setting="screwTimerSec" ${settingDisabledAttr} />
                       <p class="setting-helper">How long the screwed player has to answer (3–30s).</p>
                     </label>
                     <label>
                       Screw bonus
                       <input type="number" min="0" max="5000" step="100" value="${getScrewBonus(settings)}" data-setting="screwBonus" ${settingDisabledAttr} />
                       <p class="setting-helper">Mirror swing: screwer gains this on a screwee miss, loses it on a screwee hit (0–5000).</p>
                     </label>`
                  : ""
              }
              ${
                settings.allowScrewing && settings.screwMode === "all" && settings.inputMode === "text"
                  ? `<p class="setting-helper" style="color:#eb3d30">All screw is unavailable in text entry mode.</p>`
                  : ""
              }
              <label>
                Show scores to all
                ${toggleSwitch("showScoresToPlayers", settings.showScoresToPlayers)}
                <p class="setting-helper">Let non-host players see the scoreboard.</p>
              </label>
              <label>
                Show scores on audience display
                ${toggleSwitch("showScoresToAudience", settings.showScoresToAudience)}
                <p class="setting-helper">Show scores on the audience/projection screen.</p>
              </label>
              <label>
                UI animations
                ${toggleSwitch("uiAnimationsEnabled", settings.uiAnimationsEnabled)}
                <p class="setting-helper">Animated backgrounds and effects while buzzers are open.</p>
              </label>
              <label>
                Snark mode
                <select data-setting="snarkMode" ${settingDisabledAttr}>
                  <option value="off" ${settings.snarkMode === "off" ? "selected" : ""}>Off</option>
                  <option value="1" ${settings.snarkMode === "1" ? "selected" : ""}>Snark Level 1</option>
                  <option value="2" ${settings.snarkMode === "2" ? "selected" : ""}>Snark Level 2</option>
                </select>
                <p class="setting-helper">Swap player-facing text for snarky variants.</p>
              </label>
            </div>
            ${renderPlayerToggles(settings, players, controllerId, settingDisabledAttr)}
            <div class="control-grid" style="margin-top:0.75rem;border-top:1px solid var(--panel-border);padding-top:0.75rem">
              <label>
                Producer password
                <div class="room-code-badge" style="font-size:1.2rem;letter-spacing:0.3em;margin-top:0.3rem">${isHost() && getHostProducerPassword() ? escapeHtml(getHostProducerPassword()) : "•••••"}</div>
                <p class="setting-helper">Share this 5-digit code with your producers (producer option under host menu).</p>
              </label>
              <label>
                Producers
                <div style="margin-top:0.3rem">
                  ${renderProducerList(players)}
                </div>
              </label>
            </div>
          </div>
        </details>
      </div>

      <!-- Section: Special Questions -->
      <div class="settings-section">
        <details>
          <summary>Special Questions</summary>
          <div class="section-body">
            <p class="muted" style="font-size:0.82rem">Alternative question formats that replace the normal buzzer round, little minigames from various JACK games.</p>
            <div style="margin-top:0.5rem;display:flex;flex-direction:column;gap:0.6rem">
              <div>
                <button type="button" data-set-mode="bingo" ${settingDisabledAttr} ${settings.inputMode === "bingo" ? "disabled" : ""}>Bingo</button>
                <p class="setting-helper">Players race to be the first to collect all 5 letters of a word. Set the 5-letter word, choose a target letter, then Start Cycling — players buzz to grab the lit tile. Rinse and repeat First to complete the word wins. (From YDKJ Vol. 4: The Ride, Recommended for small games (2-5 players) or team mode, not reccomended for large games)</p>
              </div>
              <div>
                <button type="button" data-set-mode="wendithapn" ${settingDisabledAttr} ${settings.inputMode === "wendithapn" ? "disabled" : ""}>Wen Dit Happn</button>
                <p class="setting-helper">Same tiles but no collection race — the tiles are "Before, Never, After". Pick the correct one for every question, then Start Cycling — players buzz to score as tiles light up. Every round scores fresh, nothing is collected and there is no winner. (From YDKJ: Louder Faster Funnier, remade in the fangame YDKJ: The Re-ride, Recommended for small games (2-5 players) or team mode, not reccomended for large games)</p>
              </div>
              <div>
                <button type="button" data-set-mode="disordat" ${settingDisabledAttr} ${settings.inputMode === "disordat" || isCoopMode(settings) ? "disabled" : ""}>Dis or Dat</button>
                <p class="setting-helper">The YDKJ classic itself! You read 7 things aloud; players answer Dis, Dat, or Both on their devices. Set the correct answer for each question first, then pick a mode. Timed (One Play or All Play) is a ${Number(settings.disOrDatTimedSeconds ?? 30) === 0 ? "no-timer" : `${settings.disOrDatTimedSeconds || 30}-second`} race (30-second games carry a finish-fast bonus; longer timed games score no time bonus); Host Paced advances each question manually. (in every JACK game, One play recommended for small games, All play recommended for large games, may not be as enjoyable in team mode, but hey, im not your parental figure)${isCoopMode(settings) ? " Off limits in coopertition mode." : ""}</p>
              </div>
              <div>
                <button type="button" data-set-mode="fibbage" ${settingDisabledAttr} ${settings.inputMode === "fibbage" || isCoopMode(settings) ? "disabled" : ""}>Fibbage</button>
                <p class="setting-helper">The famous Jackbox fibbing game. Host sets truth (before the players start lying). Players submit lies, shows shuffled lies+truth, players vote, host reveals one-by-one or Show All. 500 per fool, 1000 for truth, (configurable).${isCoopMode(settings) ? " Off limits in coopertition mode." : ""}</p>
              </div>
              <div>
                <button type="button" data-set-mode="quixort" ${settingDisabledAttr} ${settings.inputMode === "quixort" || isCoopMode(settings) ? "disabled" : ""}>Quixort</button>
                <p class="setting-helper">Sort-em-up! Enter an ordered list (4-9 items) plus up to 3 trash answers. Every player or team sorts their own shuffled deck one block at a time, inserting each block into a row or trashing it. Scored at the end, pairwise: correctly-ordered pairs score, inverted pairs cost, trash +250 each (+250 all-trash bonus with 2+ trash blocks), wrong trash calls −500 (times multiplier), plus a clean-run bonus. All play, teammates rotate each block.${isCoopMode(settings) ? " Off limits in coopertition mode." : ""}</p>
              </div>
              <div>
                <p class="setting-helper"><strong>4-Way</strong> and <strong>Roadkill</strong> are episode-creator only — build a question in the Episode Creator and load it from the episode runner. It is not selectable here by design; Roadkill streams two clues on top and a connector word through the middle.${isCoopMode(settings) ? " 4-Way is off limits in coopertition mode; Roadkill is supported." : ""}</p>
              </div>
            </div>
            ${settings.inputMode === "bingo" || settings.inputMode === "wendithapn" || settings.inputMode === "disordat" || settings.inputMode === "fibbage" || settings.inputMode === "quixort" || isRoadkillMode()
              ? `<p class="setting-helper" style="margin-top:0.4rem">Currently active. Open the panel below to control the round.</p>`
              : ""}
          </div>
        </details>
      </div>

      <!-- Section: Per-player settings (collapsed by default) -->
      <div class="settings-section">
        <details>
          <summary>Per-player settings</summary>
          <div class="section-body">
            ${renderPerPlayerHostControls(settings, players, controllerId)}
          </div>
        </details>
      </div>

      <!-- Action buttons + pre-set answer -->
      <div style="margin-top:1rem">
        <div class="open-preset-row">
          <div class="preset-box">
            <h3>Pre-set correct answer</h3>
            <p class="muted">Auto-rule points when a player answers (wrong answers lose points).</p>
            ${presetCorrectAnswerHtml}
          </div>
          <div class="host-actions open-actions">
            ${settings.scoringMode === "roulette"
              ? `<button type="button" data-host-action="start-roulette" ${round.status === ROUND_STATUSES.OPEN || round.status === ROUND_STATUSES.ROULETTE ? "disabled" : ""}>Start Pick-a-Value</button>`
              : ""}
            <button type="button" data-host-action="open" ${round.status === ROUND_STATUSES.OPEN || missingTeamAssignments || coopNeedsPreset || (isTerminallyClosedRound(round) && !settings.rebuzzAllowed) ? "disabled" : ""}>Open Buzzers</button>
            <button type="button" data-host-action="pause" ${round.status !== ROUND_STATUSES.OPEN ? "disabled" : ""} ${round.status === ROUND_STATUSES.LOCKED ? `title="Timer is already paused for the ruling"` : ""}>Pause Timer</button>
            <button type="button" data-host-action="resume" ${!(round.status === ROUND_STATUSES.CLOSED && Number.isFinite(Number(round.remainingCs)) && Number(round.remainingCs) > 0 && (round.pausedFrom === ROUND_STATUSES.OPEN || settings.rebuzzAllowed)) ? "disabled" : ""}>Resume Timer</button>
            <button type="button" data-host-action="reset">Next Round</button>
            ${!round.screw?.active && round.status === ROUND_STATUSES.OPEN && !isCoopMode(settings) && settings.screwMode === "individual"
              ? `<button type="button" class="screw-btn" data-host-screw>Screw a Player</button>`
              : ""}
            <button type="button" data-host-action="reset-screws">Refund Screws</button>
            <button type="button" class="red" data-host-action="reset-all-scores">${escapeHtml(getSnark("shared.misc.resetAllScores", "Reset scores"))}</button>
          </div>
        </div>
        ${renderScrewNotice(round)}
        ${settings.allowScrewing && settings.inputMode !== "bingo" && settings.inputMode !== "wendithapn" && settings.inputMode !== "disordat" && players.length > 0
          ? `<div class="screw-status" style="margin-top:0.4rem;font-size:0.82rem">
              <span class="muted">Screw status:</span>
              ${settings.screwMode === "all"
                ? (() => {
                    const round = getRound();
                    const granted = round.screw?.grantedPlayerIds || [];
                    const used = round.screwsUsedBy || [];
                    return players
                      .filter(p => p.id !== controllerId)
                      .map(p => {
                        const pid = p.id;
                        const name = getPlayerName(p);
                        if (used.includes(pid)) return `<span style="display:inline-block;margin:0 0.3rem 0.2rem 0;padding:0.1rem 0.4rem;border-radius:4px;background:rgba(235,61,48,0.2)">${escapeHtml(name)} (used)</span>`;
                        if (granted.includes(pid)) return `<span style="display:inline-block;margin:0 0.3rem 0.2rem 0;padding:0.1rem 0.4rem;border-radius:4px;background:rgba(255,193,7,0.2)">${escapeHtml(name)} (granted)</span>`;
                        return `<span style="display:inline-block;margin:0 0.3rem 0.2rem 0;padding:0.1rem 0.4rem;border-radius:4px;background:rgba(29,185,84,0.2)">${escapeHtml(name)}</span>`;
                      })
                      .join("");
                  })()
                : players
                  .filter(p => p.id !== controllerId)
                  .map(p => `<span style="display:inline-block;margin:0 0.3rem 0.2rem 0;padding:0.1rem 0.4rem;border-radius:4px;background:${round.screwsUsedBy?.includes(p.id) ? "rgba(235,61,48,0.2)" : "rgba(29,185,84,0.2)"}">${escapeHtml(getPlayerName(p))}</span>`)
                  .join("")}
            </div>`
          : ""}
      </div>

      <div class="status-strip">
        <span>Status: <strong>${statusText}</strong></span>
        <span>Time left: <strong data-live-time-left>${timeLeftCs === null || timeLeftCs === undefined ? getSnark("player.buzzer.noTimerLabel", "No timer") : `${formatSeconds(timeLeftCs)}s`}</strong></span>
        ${settings.scoringMode === "roulette" && round.roulette?.finalValue !== null && round.roulette?.finalValue !== undefined
          ? `<span>Final value: <strong>${round.roulette.finalValue}</strong></span>`
          : ""}
        ${settings.rebuzzAllowed && settings.lockAfterBuzz ? "<span>Re-Buzz is on, so lock-after-buzz is ignored.</span>" : ""}
        ${settings.lockAfterBuzz && settings.closeBuzzersOnPointsGiven ? "<span>Timer pauses after a positive ruling.</span>" : ""}
        ${settings.allowScrewing && settings.reopenBuzzersAfterScrew ? "<span>Buzzers reopen with the remaining time after a screw.</span>" : ""}
        ${round.status === ROUND_STATUSES.ROULETTE && round.roulette?.active
          ? `<span>Pick-a-value: <strong>${getRouletteFrame(round.roulette).value}</strong> · ${Array.isArray(round.roulette.completedPlayerIds) ? round.roulette.completedPlayerIds.length : 0}/${getRouletteExpectedCount(round.roulette)} locked</span>`
          : ""}
        ${round.status === ROUND_STATUSES.ROULETTE && !round.roulette?.active ? "<span>Pick-a-value is running.</span>" : ""}
        ${settings.teamModeEnabled && missingTeamAssignments
          ? "<span>Assign every player to a team before opening buzzers.</span>"
          : ""}
        ${coopNeedsPreset
          ? "<span>Set a pre-set correct answer (or enable lock-after-buzz) to open buzzers.</span>"
          : ""}
        ${settingsLocked ? "<span>Settings are locked while buzzers are open.</span>" : ""}
      </div>
    </section>
  `;
}

function renderScrewNotice(round) {
  if (!hasHostPrivileges() || !round.screw?.active) {
    return "";
  }
  const settings = getSettings();
  const timerSec = getScrewTimerSec(settings);

  // All-screw mode: no victim selection, no timer
  if (round.screw.kind === "all") {
    const screwerName = round.screw.screwerName || "A player";
    const otherCount = currentParticipants().filter(p =>
      p.id !== round.screw.screwerId &&
      p.id !== getControllerId() &&
      !(Array.isArray(getSafeState("producerIds", [])) && getSafeState("producerIds", []).includes(p.id)) &&
      !(Array.isArray(settings.disabledPlayerIds) && settings.disabledPlayerIds.includes(p.id)) &&
      !isPlayerKicked(p.id, settings)
    ).length;
    return `
      <section class="card screw-card">
        <h3>All Screw Active</h3>
        <p><strong>${escapeHtml(screwerName)}</strong> used an All Screw!</p>
        <p class="muted">${otherCount} other player${otherCount !== 1 ? "s" : ""} have scrambled answers.</p>
        <p class="muted">Screwer gains ${ALL_SCREW_WRONG_BONUS} per wrong answer.</p>
        <div style="margin-top:0.5rem"><button type="button" data-screw-cancel>Cancel All Screw</button></div>
      </section>
    `;
  }

  // Screw is active but screwee not selected yet (individual mode)
  if (!round.screw?.screweeId) {
    // ... existing code
    const isScrewer = round.screw?.screwerId === me()?.id;
    if (isScrewer || isHost()) {
      const targets = getScrewEligibleVictims(round.screw?.screwerId, { settings });
      const targetButtons = targets.map(p =>
        `<button type="button" data-screw-player="${p.id}">${escapeHtml(getPlayerName(p))}</button>`
      ).join("") || `<p class="muted">No eligible targets.</p>`;
      return `
        <section class="card screw-card">
          <h3>Select a Target</h3>
          <p>Choose a player to screw:</p>
          <div class="screw-player-list">${targetButtons}</div>
          <div style="margin-top:0.5rem"><button type="button" data-screw-cancel>Cancel screw</button></div>
        </section>
      `;
    }
    return `
      <section class="card screw-card">
        <h3>Screw In Progress</h3>
        <p><strong>${escapeHtml(round.screw.screwerName)}</strong> is selecting a target...</p>
        <div style="margin-top:0.5rem"><button type="button" data-screw-cancel>Cancel screw</button></div>
      </section>
    `;
  }

  // Screwee selected but timer not started yet
  if (round.screw.screwTimerMs === null) {
    const screweeName = getScrewScreweeName(round.screw);
    return `
      <section class="card screw-card">
        <h3>Screw Status</h3>
        <p><strong>${escapeHtml(round.screw.screwerName)}</strong> is screwing over <strong>${escapeHtml(screweeName)}</strong>!</p>
        <button type="button" class="green" data-screw-start-timer>Start Timer (${timerSec}s)</button>
        <button type="button" data-screw-cancel>Cancel</button>
      </section>
    `;
  }

  // Timer is running
  const timeText = formatSeconds(Math.ceil(getScrewTimerMs(round) / 10));
  return `
    <section class="card screw-card">
      <h3>Screw Timer</h3>
      <p><strong>${escapeHtml(round.screw.screwerName)}</strong> is screwing over <strong>${escapeHtml(getScrewScreweeName(round.screw))}</strong>.</p>
      <p>Time left: <strong data-screw-timer>${timeText}s</strong></p>
      <div style="margin-top:0.5rem"><button type="button" data-screw-cancel>Cancel screw</button></div>
    </section>
  `;
}

// =============================================================================
// When lockAfterBuzz is on, show the host a Correct / Incorrect ruling prompt
// =============================================================================
function renderLockedRuling(settings, pendingEntry) {
  if (!hasHostPrivileges() || !settings.lockAfterBuzz || !pendingEntry) {
    return "";
  }

  const plusVal = pendingEntry.basePoints;
  const minusVal = -pendingEntry.basePoints;

  const renderedAnswer = pendingEntry.answerText ? `\"${escapeHtml(pendingEntry.answerText)}\"` : (pendingEntry.option ?? "in");

  return `
    <section class="card ruling-card">
      <h3>Locked Ruling</h3>
      <p>
        ${escapeHtml(pendingEntry.playerName)} buzzed
        <strong>${renderedAnswer}</strong> with
        <strong>${formatSeconds(pendingEntry.timeLeftCs)}s</strong> left.
      </p>
      <p>Base points: <strong>${pendingEntry.basePoints}</strong></p>
      <div class="ruling-actions">
        <button type="button" class="green" data-ruling="${plusVal}" data-log-id="${pendingEntry.id}">Correct (+${plusVal})</button>
        <button type="button" class="red" data-ruling="${minusVal}" data-log-id="${pendingEntry.id}">Incorrect (${minusVal})</button>
      </div>
    </section>
  `;
}

// =============================================================================
// Scoreboard — supports individual, team-shared, and alliance modes
// =============================================================================
// Coopertition scoreboard — group rows sorted by group total, each with its
// sub-player breakdown (avatar, name, key hint, score). Removed slots stay
// greyed in place; rank badges keep their 1st/2nd/3rd meaning on groups.
function renderCoopScores(players, scores, settings, controllerId, producerIds, assignments, extraClass = "") {
  const round = getRound();
  const kicked = new Set(settings.kickedPlayerIds || []);
  const devices = players.filter((player) => player.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(player.id)) && !kicked.has(player.id));
  const groups = devices
    .map((player) => {
      const deviceId = player.id;
      const count = getCoopSlotCount(deviceId);
      const groupName = getCoopGroupName(deviceId, getPlayerName(player));
      const teamColor = getPlayerTeamColor(deviceId, assignments);
      const slots = [];
      for (let slot = 0; slot < count; slot++) {
        const key = getCoopScoreKey(deviceId, slot);
        slots.push({
          slot, key,
          name: getCoopSlotName(deviceId, slot),
          score: Number(scores[key] || 0),
          mood: getCoopCharMoodForKey(key, round),
          muted: isCoopSlotMuted(settings, deviceId, slot),
          frozen: false,
        });
      }
      // Frozen removals: slots that left the group but keep points.
      for (let slot = count; slot < 3; slot++) {
        const key = `coop:${deviceId}:${slot}`;
        if (Number(scores[key] || 0) === 0) continue;
        slots.push({
          slot, key,
          name: `${getCoopSlotName(deviceId, slot)} (left)`,
          score: Number(scores[key] || 0),
          mood: "idle",
          muted: true,
          frozen: true,
        });
      }
      return { deviceId, groupName, teamColor, total: getCoopGroupTotal(deviceId, scores), slots };
    })
    .sort((a, b) => b.total - a.total);

  const items = groups
    .map(({ deviceId, groupName, teamColor, total, slots }, index) => {
      const teamPill = teamColor ? `<span class="team-pill team-${teamColor}">${teamColor}</span>` : "";
      const subRows = slots
        .map(({ slot, key, name, score, mood, muted, frozen }) => {
          const hint = !frozen ? getCoopKeyHint(slot, slots.filter((s) => !s.frozen).length || getCoopSlotCount(deviceId), settings.optionCount) : "";
          return `<li class="coop-sub-row${muted ? " is-muted" : ""}${frozen ? " is-frozen" : ""}" data-score-key="${escapeHtml(key)}"><span>${getCoopCharHtml(slot, mood, "", key)}${escapeHtml(name)}${hint ? ` <kbd>${hint}</kbd>` : ""}</span><strong data-score-value>${score}</strong></li>`;
        })
        .join("");
      return `<li class="coop-group" data-coop-group="${escapeHtml(deviceId)}"><div class="coop-group-head"><span>${getRankBadgeHtml(index + 1)}<strong>${escapeHtml(groupName)}</strong> ${teamPill}</span><strong>${total}</strong></div><ul class="coop-sub-list">${subRows || `<li class="muted">No players yet.</li>`}</ul></li>`;
    })
    .join("");

  const allianceTotals = settings.teamModeEnabled
    ? TEAM_COLORS
        .map((teamColor) => {
          const devs = groups.filter((g) => g.teamColor === teamColor);
          if (devs.length === 0) return "";
          return { teamColor, total: devs.reduce((sum, g) => sum + g.total, 0) };
        })
        .filter(Boolean)
        .sort((a, b) => b.total - a.total)
        .map(({ teamColor, total }, index) => `<li class="team-score-row" data-score-key="${escapeHtml(getTeamScoreKey(teamColor))}"><span>${getRankBadgeHtml(index + 1)}<span class="team-pill team-${teamColor}">${teamColor}</span></span><strong data-score-value>${total}</strong></li>`)
        .join("")
    : "";

  return `
    <section class="card score-card ${extraClass}">
      <h2>${getSnark("shared.scores.coopTitle", "Group Scores")}</h2>
      ${allianceTotals ? `<h3>${getSnark("shared.scores.allianceTotalsTitle", "Alliance totals")}</h3><ul>${allianceTotals}</ul>` : ""}
      <ul class="coop-group-list">${items || `<li>${getSnark("shared.bingo.noPlayersYet", "No players yet.")}</li>`}</ul>
    </section>
  `;
}

function renderScores(players, scores, extraClass = "") {
  const settings = getSettings();
  const controllerId = getControllerId();
  const producerIds = getSafeState("producerIds", []);
  const kicked = new Set(settings.kickedPlayerIds || []);
  // Hide player from scoreboard if their name normalizes to "fuck you" (easter egg)
  const fYouPlayerId = (() => {
    try {
      const all = Object.values(getParticipants() || {});
      for (const p of all) {
        const name = getPlayerName(p);
        if (normalizeAnswerForCompare(name) === "fuck you") return p.id;
      }
    } catch {}
    return null;
  })();
  const visiblePlayers = players.filter((player) => player.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(player.id)) && !kicked.has(player.id) && player.id !== fYouPlayerId);
  const assignments = normalizeTeamAssignments(getTeamAssignments(), players, controllerId);

  if (isCoopMode(settings)) {
    return renderCoopScores(players, scores, settings, controllerId, producerIds, assignments, extraClass);
  }

  if (settings.teamModeEnabled && settings.teamScoringMode === "shared") {
    const teamItems = TEAM_COLORS
      .map((teamColor) => {
        const members = getTeamMembers(teamColor, players, assignments);
        if (members.length === 0) {
          return "";
        }
        const teamScore = Number(scores[getTeamScoreKey(teamColor)] || 0);
        const memberNames = members.map((player) => escapeHtml(getPlayerName(player))).join(", ");
        return { teamColor, members, teamScore, memberNames };
      })
      .filter(Boolean)
      .sort((a, b) => b.teamScore - a.teamScore)
      .map(({ teamColor, teamScore, memberNames }, index) => {
        const podium = index === 0 ? " is-top is-leader" : index === 1 ? " is-top is-second" : index === 2 ? " is-top is-third" : "";
        return `<li class="team-score-row${podium}" data-score-key="${escapeHtml(getTeamScoreKey(teamColor))}"><span>${getRankBadgeHtml(index + 1)}<span class="team-pill team-${teamColor}">${teamColor}</span> <small>${memberNames}</small></span><strong data-score-value>${teamScore}</strong></li>`;
      })
      .join("");

    return `
      <section class="card score-card ${extraClass}">
        <h2>${getSnark("shared.scores.teamScoresTitle", "Team Scores")}</h2>
        <ul>${teamItems || `<li>${getSnark("shared.scores.noTeamsYet", "No teams assigned yet.")}</li>`}</ul>
      </section>
    `;
  }

  const items = visiblePlayers
    .map((player) => {
      const value = Number(scores[player.id] || 0);
      const teamColor = getPlayerTeamColor(player.id, assignments);
      const teamPill = teamColor ? `<span class="team-pill team-${teamColor}">${teamColor}</span>` : "";
      return { player, value, teamPill };
    })
    .sort((a, b) => b.value - a.value)
    .map(({ player, value, teamPill }, index) => {
      const podium = index === 0 ? ` class="is-top is-leader"` : index === 1 ? ` class="is-top is-second"` : index === 2 ? ` class="is-top is-third"` : "";
      return `<li${podium} data-score-key="${escapeHtml(player.id)}"><span>${getRankBadgeHtml(index + 1)}${escapeHtml(getPlayerName(player))} ${teamPill}</span><strong data-score-value>${value}</strong></li>`;
    })
    .join("");

  const teamTotals = settings.teamModeEnabled
    ? TEAM_COLORS
        .map((teamColor) => {
          const members = getTeamMembers(teamColor, players, assignments);
          if (members.length === 0) {
            return "";
          }
          let total = members.reduce((sum, member) => sum + Number(scores[member.id] || 0), 0);
          if (settings.allianceScoringFairnessEnabled) {
            const fairness = getAllianceFairnessData(players, scores, settings, getControllerId());
            const adj = fairness.adjustments[teamColor];
            if (adj && adj.memberCount > 0) {
              total += adj.adjustment;
            }
          }
          return { teamColor, total };
        })
        .filter(Boolean)
        .sort((a, b) => b.total - a.total)
        .map(({ teamColor, total }, index) => `<li class="team-score-row" data-score-key="${escapeHtml(getTeamScoreKey(teamColor))}"><span>${getRankBadgeHtml(index + 1)}<span class="team-pill team-${teamColor}">${teamColor}</span></span><strong data-score-value>${total}</strong></li>`)
        .join("")
    : "";

  return `
    <section class="card score-card ${extraClass}">
      <h2>${settings.teamModeEnabled ? getSnark("shared.scores.playerScoresTitle", "Player Scores") : getSnark("shared.scores.scoresTitle", "Scores")}</h2>
      ${teamTotals ? `<h3>${getSnark("shared.scores.allianceTotalsTitle", "Alliance totals")}</h3><ul>${teamTotals}</ul>` : ""}
      <ul>${items || `<li>${getSnark("shared.bingo.noPlayersYet", "No players yet.")}</li>`}</ul>
    </section>
  `;
}

// Alliance teammate strip — player screens only, shown instead of the hidden
// panel when the global scoreboard is off. Lists just the viewer's own
// alliance (individual scores + alliance total). Teams of 3 or fewer get the
// coop face avatars in a horizontal strip (animated buzz/correct/wrong via
// the shared face pipeline); larger teams fall back to rank badges in a
// vertical list. Face seats follow join order — earliest-joined teammate
// skates as 1, then 2, 3. Member rows carry
// data-score-key/data-score-value so score-delta pills animate.
function renderAllianceTeammateCard(players, scores) {
  try {
    if (hasHostPrivileges()) return "";
    if (isAudienceDisplayClient()) return "";
    const settings = getSettings();
    if (!isAllianceTeammatesMode(settings)) return "";
    if (settings.showScoresToPlayers) return "";
    const mePlayer = me();
    if (!mePlayer || mePlayer.id === getControllerId()) return "";
    const assignments = normalizeTeamAssignments(getTeamAssignments(), players, getControllerId());
    const myTeamColor = getPlayerTeamColor(mePlayer.id, assignments);
    if (!myTeamColor) return "";
    const members = getTeamMembers(myTeamColor, players, assignments);
    if (members.length === 0) return "";
    const round = getRound();
    // Face seats follow join order: earliest-joined teammate skates as 1,
    // then 2, 3. Larger teams keep the score-sorted leaderboard below.
    const useFaces = members.length <= 3;
    const rows = members
      .map((m) => ({ m, value: Number(scores[m.id] || 0) }))
      .sort((a, b) => (useFaces ? compareJoinOrder(a.m.id, b.m.id) : b.value - a.value))
      .map(({ m, value }, index) => {
        let badge = "";
        if (useFaces) {
          badge = getCoopCharHtml(index, getCoopCharMoodForKey(m.id, round), "", m.id);
        }
        if (!badge) badge = getRankBadgeHtml(index + 1);
        const you = m.id === mePlayer.id ? ` <small>(${getSnark("shared.scores.teammatesYou", "you")})</small>` : "";
        return `<li data-score-key="${escapeHtml(m.id)}"><span class="teammate-line">${badge}<span class="teammate-name">${escapeHtml(getPlayerName(m))}${you}</span></span><strong data-score-value>${value}</strong></li>`;
      })
      .join("");
    let total = members.reduce((sum, m) => sum + Number(scores[m.id] || 0), 0);
    if (settings.allianceScoringFairnessEnabled) {
      const fairness = getAllianceFairnessData(players, scores, settings, getControllerId());
      const adj = fairness.adjustments[myTeamColor];
      if (adj && adj.memberCount > 0) {
        total += adj.adjustment;
      }
    }
    return `
    <section class="card score-card alliance-teammates" data-alliance-teammates="${escapeHtml(myTeamColor)}">
      <h2>${getSnark("shared.scores.teammatesTitle", "Your alliance")} <span class="team-pill team-${myTeamColor}">${myTeamColor}</span></h2>
      <ul${useFaces ? ` class="teammate-faces"` : ""}>${rows}</ul>
      <p class="muted">${getSnark("shared.scores.teammatesTotal", "Alliance total")}: <strong data-score-value>${total}</strong></p>
    </section>
    `;
  } catch { return ""; }
}

// Roster flash: brief background wash when the viewer's own team changes.
// Local-only (module vars, never shared) — host/producer/audience/tablet
// clients carry no team, so only player screens ever flash. The persistent
// #roster-flash layer (created at boot, outside #app) survives full
// innerHTML re-renders mid-fade.
let lastRosterFlashKey = null;
let rosterFlashCount = 0; // test-seam counter (the DOM layer is stubbed out in tests)
let rosterFlashTimeout = null;
// The viewer's own team color, or null when this screen has no team context
// (host/producer/audience/controller) — those screens never flash.
function myRosterFlashKey() {
  try {
    const self = me();
    if (!self?.id || self.id === getControllerId()) return null;
    if (isAudienceDisplayClient()) return null;
    if (hasHostPrivileges()) return null;
    const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
    return String(getPlayerTeamColor(self.id, assignments) || "");
  } catch { return null; }
}
function ensureRosterFlashLayer() {
  try {
    let layer = document.getElementById("roster-flash");
    if (layer) return layer;
    layer = document.createElement("div");
    layer.id = "roster-flash";
    document.body.appendChild(layer);
    return layer;
  } catch { return null; }
}
function flashRosterBackground() {
  try {
    rosterFlashCount++;
    const layer = ensureRosterFlashLayer();
    if (!layer || !layer.classList) return;
    layer.classList.remove("is-flashing");
    void layer.offsetWidth;
    layer.classList.add("is-flashing");
    clearTimeout(rosterFlashTimeout);
    rosterFlashTimeout = setTimeout(() => { try { layer.classList.remove("is-flashing"); } catch {} }, 950);
  } catch {}
}
function maybeFlashRosterBackground() {
  try {
    const key = myRosterFlashKey();
    // No team context (host/audience/etc.): sit out without disturbing the
    // last-seen key — each client only ever renders its own view.
    if (key === null) return;
    if (lastRosterFlashKey !== null && key !== lastRosterFlashKey && gameLaunched) flashRosterBackground();
    lastRosterFlashKey = key;
  } catch {}
}

// =============================================================================
// Game log — reverse-chronological list of every buzz, editable by host
// =============================================================================
function renderLog(log, settings) {
  const renderEntry = (entry) => {
    const controls = hasHostPrivileges()
      ? `
        <div class="log-controls">
          <input type="number" value="${Number(entry.awardedDelta || 0)}" data-log-input="${entry.id}" />
          <button type="button" data-log-apply="${entry.id}">Apply</button>
          <button type="button" class="green" data-log-quick="plus" data-log-id="${entry.id}">+${entry.basePoints}</button>
          <button type="button" class="red" data-log-quick="minus" data-log-id="${entry.id}">-${entry.basePoints}</button>
        </div>
      `
      : "";
    const badge = getLogEntryBadge(entry);

    return `
      <li>
        <div class="log-main">
          <span class="log-badge log-badge-${badge.slug}">${escapeHtml(badge.label)}</span>
          <span class="log-player">${escapeHtml(entry.playerName)}</span>
          <span>${entry.scoreTarget ? `To ${escapeHtml(entry.scoreTarget)}` : ""}</span>
          <span>
            ${
              entry.answerText
                ? `Answer \"${escapeHtml(entry.answerText)}\"`
                : entry.option === null || entry.option === undefined
                  ? `Buzzed in`
                  : `Option ${settings.optionCount === 4 ? optionButtonLabel(entry.option) : entry.option}`
            }
          </span>
          <span>${formatSeconds(entry.timeLeftCs)}s</span>
          <span>${entry.scoringMode === "uniform" ? `U:${entry.uniformPoints}` : entry.scoringMode === "jack" ? `Jx${entry.jackMultiplier}` : `Pick-a-Value`}</span>
          <span>Base ${entry.basePoints}</span>
          <span>Score ${Number(entry.awardedDelta || 0)}</span>
        </div>
        ${controls}
      </li>
    `;
  };

  // Group entries by stamped roundId (newest round first). Entries from rooms
  // created before round tagging carry no roundId and trail as one group.
  const groups = new Map();
  const legacy = [];
  for (const entry of log || []) {
    const n = Number(entry?.roundId);
    if (entry && Number.isFinite(n)) {
      const rid = Math.trunc(n);
      if (!groups.has(rid)) groups.set(rid, []);
      groups.get(rid).push(entry);
    } else {
      legacy.push(entry);
    }
  }
  const sortedIds = [...groups.keys()].sort((a, b) => b - a);
  let currentId = null;
  try { currentId = currentRoundId(); } catch { currentId = null; }

  const groupHtml = sortedIds.map((rid) => {
    const entries = [...groups.get(rid)].reverse();
    const isCurrent = currentId !== null && rid === currentId;
    const title = rid > 0 ? `Round ${rid}` : `Pre-game`;
    const badge = isCurrent ? ` <span class="log-round-badge">Current</span>` : "";
    const count = entries.length === 1 ? "1 entry" : `${entries.length} entries`;
    return `
      <div class="log-round">
        <h3 class="log-round-header">${escapeHtml(title)}${badge} <span class="muted">· ${escapeHtml(count)}</span></h3>
        <ul class="log-list">${entries.map(renderEntry).join("")}</ul>
      </div>
    `;
  }).join("");

  const legacyHtml = legacy.length
    ? `
      <div class="log-round">
        <h3 class="log-round-header">Earlier rounds <span class="muted">· ${legacy.length === 1 ? "1 entry" : `${legacy.length} entries`}</span></h3>
        <ul class="log-list">${[...legacy].reverse().map(renderEntry).join("")}</ul>
      </div>
    `
    : "";

  const helper = settings.lockAfterBuzz
    ? "All rulings are editable here after they are made."
    : "Buzzers stay open. Use this log to apply and edit rulings.";

  const body = groupHtml + legacyHtml || "<li>No rulings yet.</li>";
  const listWrap = groupHtml || legacyHtml ? body : `<ul class="log-list">${body}</ul>`;

  return `
    <section class="card log-card">
      <h2>Game Log</h2>
      <p class="muted">${helper}</p>
      ${listWrap}
    </section>
  `;
}

// Placeholder card for content hidden from non-host players
function renderHiddenPanel(title, helper) {
  return `
    <section class="card muted-card">
      <h2>${title}</h2>
      <p class="muted">${helper}</p>
    </section>
  `;
}

// =============================================================================
// Top-level render — assembles the entire page HTML
// Input preservation is handled by render.js scheduler (generic, survives re-renders)
// =============================================================================
function render() {
  const mount = getApp() || app;
  if (!mount) {
    console.warn("[render] #app mount not found");
    return;
  }
  const mePlayer = me();
  if (!mePlayer) {
    // Not yet connected — show landing until PlayroomKit is ready
    try { renderPrejoinScreen(prejoinMode); } catch {}
    return;
  }
  const players = currentParticipants();
  const settings = getSettings();
  const round = getRound();
  const scores = getScores();
  // Feature 2: snapshot for delta animation (player-only, limit 3 via render.js)
  let scoreDeltas = null;
  try { if (!isAudienceDisplayClient()) scoreDeltas = trackScoreSnapshot(scores); } catch {}
  const gameLog = getLog();
  const timeLeftCs = isVictimScrewActive(round) && round.screw.frozenCs != null ? round.screw.frozenCs : getTimeLeftCs(round, settings);
  const pendingLogId = getSafeState("pendingLogId", null);
  const pendingEntry = gameLog.find((entry) => entry.id === pendingLogId) || null;
  const controller = getController();
  const teamAssignments = normalizeTeamAssignments(getTeamAssignments(), players, controller?.id || null);
  const myTeamColor = getPlayerTeamColor(mePlayer.id, teamAssignments);
  const showAdminData = hasHostPrivileges();
  if (settings.teamModeEnabled && myTeamColor && !isAudienceDisplayClient()) {
    document.body.dataset.team = myTeamColor;
  } else {
    delete document.body.dataset.team;
  }
  const showScoresToPlayers = Boolean(settings.showScoresToPlayers);
  if (settings.uiAnimationsEnabled) {
    document.body.dataset.uiAnims = "on";
  } else {
    document.body.dataset.uiAnims = "off";
  }
  // Background wash when the viewer's own team changed since last render.
  try { maybeFlashRosterBackground(); } catch {}

  if (isAudienceDisplayClient()) {
    const buzzedCount = (round.buzzedPlayerIds || []).length;
    const controllerId = controller?.id || getControllerId();
    const producerIds = getSafeState("producerIds", []);
    const totalPlayers = players.filter((p) => p.id !== controllerId && !(Array.isArray(producerIds) && producerIds.includes(p.id)) && isPlayerBuzzerEnabled(settings, p.id)).length;
    const timerRunning = round.status === ROUND_STATUSES.OPEN || round.status === ROUND_STATUSES.LOCKED;
    const allBuzzed = buzzedCount >= totalPlayers && totalPlayers > 0;
    // Use helper without mutating global inside render; keep global in sync via computed
    const computedFrozen = computeAudienceTimerFrozenCs({ round, timeLeftCs, totalPlayers, buzzedCount, timerRunning });
    if (computedFrozen !== null && audienceTimerFrozenCs === null) audienceTimerFrozenCs = computedFrozen;
    else if (computedFrozen === null) audienceTimerFrozenCs = null;
    const displayTimeLeftCs = audienceTimerFrozenCs !== null ? audienceTimerFrozenCs : timeLeftCs;

    if (clientMode === "tablet_timer" || me()?.getState?.("clientMode") === "tablet_timer") {
      const tabletKey = isTeamSelectActive() ? "tablet-teamselect" : isBingoMode() ? "tablet-bingo" : isDisOrDatMode() ? "tablet-disordat" : isFibbageMode() ? "tablet-fibbage" : isRoadkillMode() ? "tablet-roadkill" : "tablet";
      const html = renderTabletTimerDisplay(settings, round, players, displayTimeLeftCs);
      if (!transitionMount(mount, html, tabletKey)) mount.innerHTML = html;
    } else {
      const audienceKey = isTeamSelectActive() ? "audience-teamselect" : isBingoMode() ? "audience-bingo" : isDisOrDatMode() ? "audience-disordat" : isFibbageMode() ? "audience-fibbage" : isRoadkillMode() ? "audience-roadkill" : "audience";
      const html = renderAudienceDisplay(settings, round, players, scores, displayTimeLeftCs, pendingEntry);
      mountView(mount, html, audienceKey);
    }
    lastUiSignature = getUiSignature();
    // audience never shows delta per spec
    return;
  }

  if (isTeamSelectActive()) {
    const tsBody = showAdminData ? `
      ${renderTeamSelectHostPanel(settings, round, players, controller?.id || null)}
      ${renderBroadcastHostCard()}
      ${renderEpisodeHostCard()}
      <section class="grid">
        ${renderScores(players, scores, "score-card-host")}
      </section>
      ${renderAnalyticsCard(false)}
      ${renderLog(gameLog, settings)}` : `
      <section class="grid grid-single">
        ${renderTeamSelectPlayerPanel(settings, players, mePlayer)}
        ${showScoresToPlayers ? renderScores(players, scores) : renderHiddenPanel(getSnark("player.scores.scoresTitle", "Scores"), getSnark("player.scores.scoresHidden", "Only the Host can view scores right now."))}
      </section>` ;
    const _html_teamselect = `
      <main class="layout" data-teamselect-active="true">
        <header class="hero">
          <div>
            <h1>${getSnark("player.teamSelect.title", "Choose Your Teams")}</h1>
            <p class="muted" style="margin-bottom:0.15rem">${getSnark("player.misc.roomCodeLabel", "Room code")}</p>
            <div class="room-code-badge">${getRoomCode() || "..."}</div>
          </div>
          <div class="hero-meta">
            <span>${getSnark("player.misc.youLabel", `You: ${getPlayerName(mePlayer)}`, { name: getPlayerName(mePlayer) })}</span>
            ${settings.teamModeEnabled && !isControllerPlayer() && !isProducer() ? `<span>${getSnark("player.misc.allianceLabel", "Alliance")}: <strong>${myTeamColor || getSnark("player.misc.unassigned", "Unassigned")}</strong></span>` : ""}
            <span>${getSnark("player.misc.hostLabel", `Host: ${controller ? getPlayerName(controller) : "-"}`, { name: controller ? getPlayerName(controller) : "-" })}</span>
          </div>
        </header>
        ${tsBody}
      </main>
    `;
    mountView(mount, _html_teamselect, "teamselect");
    lastUiSignature = getUiSignature();
    requestAnimationFrame(()=>{ try{ if(!isAudienceDisplayClient()) applyScoreDeltas(scoreDeltas); }catch{}});
    return;
  }

  if (isBingoMode()) {
    const isWen = isWenDitHapnMode();
    const bingoBody = showAdminData ? `
      ${renderHostSettings(settings, round, timeLeftCs, players, controller?.id || null)}
      ${renderBroadcastHostCard()}
      ${renderEpisodeHostCard()}
      <section class="grid">
        ${renderScores(players, scores, "score-card-host")}
      </section>
      ${renderLog(gameLog, settings)}` : `
      <section class="grid grid-single">
        ${renderEpisodePromptBanner()}
        ${renderBuzzerPanel(settings, round, mePlayer, timeLeftCs)}
        ${showScoresToPlayers ? renderScores(players, scores) : (renderAllianceTeammateCard(players, scores) || renderHiddenPanel(getSnark("player.scores.scoresTitle", "Scores"), getSnark("player.scores.scoresHidden", "Only the Host can view scores right now.")))}
      </section>` ;
    const _html_bingo = `
      <main class="layout" data-bingo-active="true">
        <header class="hero">
          <div>
            <h1>${isWen ? "Wen Dit Happn" : "Bingo"}</h1>
            <p class="muted" style="margin-bottom:0.15rem">${getSnark("player.misc.roomCodeLabel", "Room code")}</p>
            <div class="room-code-badge">${getRoomCode() || "..."}</div>
          </div>
          <div class="hero-meta">
            <span>${getSnark("player.misc.youLabel", `You: ${getPlayerName(mePlayer)}`, { name: getPlayerName(mePlayer) })}</span>
            <span>${getSnark("player.misc.hostLabel", `Host: ${controller ? getPlayerName(controller) : "-"}`, { name: controller ? getPlayerName(controller) : "-" })}</span>
          </div>
        </header>
        ${bingoBody}
      </main>
    `;
    mountView(mount, _html_bingo, "bingo");
    lastUiSignature = getUiSignature();
    requestAnimationFrame(()=>{ try{ if(!isAudienceDisplayClient()) applyScoreDeltas(scoreDeltas); }catch{}});
    return;
  }

  if (isRoadkillMode()) {
    const roadkillBody = showAdminData ? `
      ${renderHostSettings(settings, round, timeLeftCs, players, controller?.id || null)}
      ${renderBroadcastHostCard()}
      ${renderEpisodeHostCard()}
      <section class="grid">
        ${renderScores(players, scores, "score-card-host")}
      </section>
      ${renderLog(gameLog, settings)}` : `
      <section class="grid grid-single">
        ${renderEpisodePromptBanner()}
        ${renderBuzzerPanel(settings, round, mePlayer, timeLeftCs)}
        ${showScoresToPlayers ? renderScores(players, scores) : (renderAllianceTeammateCard(players, scores) || renderHiddenPanel(getSnark("player.scores.scoresTitle", "Scores"), getSnark("player.scores.scoresHidden", "Only the Host can view scores right now.")))}
      </section>` ;
    const _html_roadkill = `
      <main class="layout" data-roadkill-active="true">
        <header class="hero">
          <div>
            <h1>Roadkill</h1>
            <p class="muted" style="margin-bottom:0.15rem">${getSnark("player.misc.roomCodeLabel", "Room code")}</p>
            <div class="room-code-badge">${getRoomCode() || "..."}</div>
          </div>
          <div class="hero-meta">
            <span>${getSnark("player.misc.youLabel", `You: ${getPlayerName(mePlayer)}`, { name: getPlayerName(mePlayer) })}</span>
            <span>${getSnark("player.misc.hostLabel", `Host: ${controller ? getPlayerName(controller) : "-"}`, { name: controller ? getPlayerName(controller) : "-" })}</span>
          </div>
        </header>
        ${roadkillBody}
      </main>
    `;
    mountView(mount, _html_roadkill, "roadkill");
    lastUiSignature = getUiSignature();
    requestAnimationFrame(()=>{ try{ if(!isAudienceDisplayClient()) applyScoreDeltas(scoreDeltas); }catch{}});
    return;
  }

  if (isDisOrDatMode()) {
    const ddBody = showAdminData ? `
      ${renderHostSettings(settings, round, timeLeftCs, players, controller?.id || null)}
      ${renderBroadcastHostCard()}
      ${renderEpisodeHostCard()}
      <section class="grid">
        ${renderScores(players, scores, "score-card-host")}
      </section>
      ${renderLog(gameLog, settings)}` : `
      <section class="grid grid-single">
        ${renderEpisodePromptBanner()}
        ${renderBuzzerPanel(settings, round, mePlayer, timeLeftCs)}
        ${showScoresToPlayers ? renderScores(players, scores) : (renderAllianceTeammateCard(players, scores) || renderHiddenPanel(getSnark("player.scores.scoresTitle", "Scores"), getSnark("player.scores.scoresHidden", "Only the Host can view scores right now.")))}
      </section>` ;
    const _html_disordat = `
      <main class="layout" data-disordat-active="true">
        <header class="hero">
          <div>
            <h1>Dis or Dat</h1>
            <p class="muted" style="margin-bottom:0.15rem">${getSnark("player.misc.roomCodeLabel", "Room code")}</p>
            <div class="room-code-badge">${getRoomCode() || "..."}</div>
          </div>
          <div class="hero-meta">
            <span>${getSnark("player.misc.youLabel", `You: ${getPlayerName(mePlayer)}`, { name: getPlayerName(mePlayer) })}</span>
            <span>${getSnark("player.misc.hostLabel", `Host: ${controller ? getPlayerName(controller) : "-"}`, { name: controller ? getPlayerName(controller) : "-" })}</span>
          </div>
        </header>
        ${ddBody}
      </main>
    `;
    mountView(mount, _html_disordat, "disordat");
    lastUiSignature = getUiSignature();
    requestAnimationFrame(()=>{ try{ if(!isAudienceDisplayClient()) applyScoreDeltas(scoreDeltas); }catch{}});
    return;
  }

  if (isFibbageMode()) {
    const hideScores = shouldHideFibbageScores();
    const fibScoresHost = hideScores ? renderHiddenPanel(getSnark("player.scores.scoresTitle", "Scores"), "Scores hidden during Fibbage round.") : renderScores(players, scores, "score-card-host");
    const fibScoresPlayer = hideScores ? renderHiddenPanel(getSnark("player.scores.scoresTitle", "Scores"), "Scores hidden during Fibbage round.") : (showScoresToPlayers ? renderScores(players, scores) : (renderAllianceTeammateCard(players, scores) || renderHiddenPanel(getSnark("player.scores.scoresTitle", "Scores"), getSnark("player.scores.scoresHidden", "Only the Host can view scores right now."))));
    const fibBody = showAdminData ? `
      ${renderHostSettings(settings, round, timeLeftCs, players, controller?.id || null)}
      ${renderBroadcastHostCard()}
      ${renderEpisodeHostCard()}
      <section class="grid">
        ${fibScoresHost}
      </section>
      ${renderLog(gameLog, settings)}` : `
      <section class="grid grid-single">
        ${renderEpisodePromptBanner()}
        ${renderBuzzerPanel(settings, round, mePlayer, timeLeftCs)}
        ${fibScoresPlayer}
      </section>` ;
    const _html_fibbage = `
      <main class="layout" data-fibbage-active="true">
        <header class="hero">
          <div>
            <h1>Fibbage</h1>
            <p class="muted" style="margin-bottom:0.15rem">${getSnark("player.misc.roomCodeLabel", "Room code")}</p>
            <div class="room-code-badge">${getRoomCode() || "..."}</div>
          </div>
          <div class="hero-meta">
            <span>${getSnark("player.misc.youLabel", `You: ${getPlayerName(mePlayer)}`, { name: getPlayerName(mePlayer) })}</span>
            <span>${getSnark("player.misc.hostLabel", `Host: ${controller ? getPlayerName(controller) : "-"}`, { name: controller ? getPlayerName(controller) : "-" })}</span>
          </div>
        </header>
        ${fibBody}
      </main>
    `;
    mountView(mount, _html_fibbage, "fibbage");
    lastUiSignature = getUiSignature();
    requestAnimationFrame(()=>{ try{ if(!isAudienceDisplayClient()) applyScoreDeltas(scoreDeltas); }catch{}});
    return;
  }

  if (isQuixortMode()) {
    const qxScoresHost = renderScores(players, scores, "score-card-host");
    const qxScoresPlayer = showScoresToPlayers ? renderScores(players, scores) : (renderAllianceTeammateCard(players, scores) || renderHiddenPanel(getSnark("player.scores.scoresTitle", "Scores"), getSnark("player.scores.scoresHidden", "Only the Host can view scores right now.")));
    const qxBody = showAdminData ? `
      ${renderHostSettings(settings, round, timeLeftCs, players, controller?.id || null)}
      ${renderBroadcastHostCard()}
      ${renderEpisodeHostCard()}
      <section class="grid">
        ${qxScoresHost}
      </section>
      ${renderLog(gameLog, settings)}` : `
      <section class="grid grid-single">
        ${renderEpisodePromptBanner()}
        ${renderBuzzerPanel(settings, round, mePlayer, timeLeftCs)}
        ${qxScoresPlayer}
      </section>` ;
    const _html_quixort = `
      <main class="layout" data-quixort-active="true">
        <header class="hero">
          <div>
            <h1>Quixort</h1>
            <p class="muted" style="margin-bottom:0.15rem">${getSnark("player.misc.roomCodeLabel", "Room code")}</p>
            <div class="room-code-badge">${getRoomCode() || "..."}</div>
          </div>
          <div class="hero-meta">
            <span>${getSnark("player.misc.youLabel", `You: ${getPlayerName(mePlayer)}`, { name: getPlayerName(mePlayer) })}</span>
            <span>${getSnark("player.misc.hostLabel", `Host: ${controller ? getPlayerName(controller) : "-"}`, { name: controller ? getPlayerName(controller) : "-" })}</span>
          </div>
        </header>
        ${qxBody}
      </main>
    `;
    mountView(mount, _html_quixort, "quixort");
    lastUiSignature = getUiSignature();
    requestAnimationFrame(()=>{ try{ if(!isAudienceDisplayClient()) applyScoreDeltas(scoreDeltas); }catch{}});
    return;
  }

  if (isFourwayMode()) {
    const fwBody = showAdminData ? `
      ${renderHostSettings(settings, round, timeLeftCs, players, controller?.id || null)}
      ${renderBroadcastHostCard()}
      ${renderEpisodeHostCard()}
      <section class="grid">
        ${renderScores(players, scores, "score-card-host")}
      </section>
      ${renderLog(gameLog, settings)}` : `
      <section class="grid grid-single">
        ${renderEpisodePromptBanner()}
        ${renderBuzzerPanel(settings, round, mePlayer, timeLeftCs)}
        ${showScoresToPlayers ? renderScores(players, scores) : (renderAllianceTeammateCard(players, scores) || renderHiddenPanel(getSnark("player.scores.scoresTitle", "Scores"), getSnark("player.scores.scoresHidden", "Only the Host can view scores right now.")))}
      </section>` ;
    const _html_fourway = `
      <main class="layout" data-fourway-active="true">
        <header class="hero">
          <div>
            <h1>4-Way</h1>
            <p class="muted" style="margin-bottom:0.15rem">${getSnark("player.misc.roomCodeLabel", "Room code")}</p>
            <div class="room-code-badge">${getRoomCode() || "..."}</div>
          </div>
          <div class="hero-meta">
            <span>${getSnark("player.misc.youLabel", `You: ${getPlayerName(mePlayer)}`, { name: getPlayerName(mePlayer) })}</span>
            <span>${getSnark("player.misc.hostLabel", `Host: ${controller ? getPlayerName(controller) : "-"}`, { name: controller ? getPlayerName(controller) : "-" })}</span>
          </div>
        </header>
        ${fwBody}
      </main>
    `;
    mountView(mount, _html_fourway, "fourway");
    lastUiSignature = getUiSignature();
    requestAnimationFrame(()=>{ try{ if(!isAudienceDisplayClient()) applyScoreDeltas(scoreDeltas); }catch{}});
    return;
  }

  const _html_default = `
    <main class="layout"${round.screw?.active ? ' data-screw-active="true"' : ""}${isBuzzersOpenFlash(settings, round) ? ' data-buzzers-open="true"' : ""} data-round-status="${escapeHtml(round.status || "idle")}">
      <header class="hero">
        <div>
          <h1>${getSnark("player.misc.appTitle", "Instant Buzzers")}</h1>
          <p class="muted" style="margin-bottom:0.15rem">${getSnark("player.misc.roomCodeLabel", "Room code")}</p>
          <div class="room-code-badge">${getRoomCode() || "..."}</div>
        </div>
        <div class="hero-meta">
          <span>${getSnark("player.misc.youLabel", `You: ${getPlayerName(mePlayer)}`, { name: getPlayerName(mePlayer) })}</span>
          ${isProducer() ? `<span class="producer-badge">${getSnark("player.misc.producerBadge", "Producer")}</span>` : ""}
          ${settings.teamModeEnabled && !isControllerPlayer() && !isProducer() ? `<span>${getSnark("player.misc.allianceLabel", "Alliance")}: <strong>${myTeamColor || getSnark("player.misc.unassigned", "Unassigned")}</strong></span>` : ""}
          <span>${getSnark("player.misc.hostLabel", `Host: ${controller ? getPlayerName(controller) : "-"}`, { name: controller ? getPlayerName(controller) : "-" })}</span>
        </div>
      </header>
      
      ${renderHostSettings(settings, round, timeLeftCs, players, controller?.id || null)}
      ${renderBroadcastHostCard()}
      ${renderEpisodeHostCard()}
      <section class="grid ${showAdminData ? "" : "grid-single"}">
        ${renderEpisodePromptBanner()}
        ${renderBuzzerPanel(settings, round, mePlayer, timeLeftCs)}
        ${(showAdminData || showScoresToPlayers)
          ? renderScores(players, scores, showAdminData ? "score-card-host" : "")
          : (renderAllianceTeammateCard(players, scores) || renderHiddenPanel(getSnark("player.scores.scoresTitle", "Scores"), getSnark("player.scores.scoresHiddenLong", "Only the Host can view scores right now, if you want to see them, ask the Host to enable.")))}
      </section>

      ${showAdminData ? renderAnalyticsCard(false) : ""}
      ${renderLockedRuling(settings, pendingEntry)}
      ${showAdminData ? renderResultsExportCard() : ""}
      ${showAdminData ? renderLog(gameLog, settings) : ""}
    </main>
  `;

  mountView(mount, _html_default, "default");
  lastUiSignature = getUiSignature();
  requestAnimationFrame(()=>{ try{ if(!isAudienceDisplayClient()) applyScoreDeltas(scoreDeltas); }catch{}});
}

// =============================================================================
// Event binding — attaches listeners to every data-* attribute in the DOM
// =============================================================================
// Delegated event bus — bound once, survives full innerHTML wipes
// Replaces the old per-render querySelectorAll+addEventListener churn.
// See src/render.js for scheduler + input preservation.
// =============================================================================
let delegatedBound = false;
function bindEvents() {
  if (delegatedBound) return;
  delegatedBound = true;
  const mount = getApp() || app;
  initRenderer(mount, render);
  // Preserve generic inputs via render.js; legacy fib draft no longer needed.

  // Global doc listener for roulette space — kept here once
  if (!rouletteKeydownBound) {
    document.addEventListener("keydown", handleRouletteKeydown);
    rouletteKeydownBound = true;
  }
  if (!coopKeydownBound) {
    document.addEventListener("keydown", handleCoopBuzzKeydown);
    coopKeydownBound = true;
  }
  if (!normalBuzzerKeydownBound) {
    document.addEventListener("keydown", handleNormalBuzzerKeydown);
    normalBuzzerKeydownBound = true;
  }
  if (!bingoSpaceKeydownBound) {
    document.addEventListener("keydown", handleBingoSpaceKeydown);
    bingoSpaceKeydownBound = true;
  }
  if (!roadkillKeydownBound) {
    document.addEventListener("keydown", handleRoadkillSpaceKeydown);
    roadkillKeydownBound = true;
  }
  if (!quixortKeydownBound) {
    document.addEventListener("keydown", handleQuixortKeydown);
    quixortKeydownBound = true;
  }

  // --- Delegated handlers below ---
  delegate("pointerdown", "[data-buzz]", (e, btn) => {
    e.preventDefault();
    submitResponse({ option: Number(btn.dataset.buzz) });
  });
  delegate("pointerdown", "[data-coop-buzz]", (e, btn) => {
    e.preventDefault();
    // Shared group grid: slot attribution happens host-side via control.
    submitResponse({ option: Number(btn.dataset.coopBuzz) });
  });
  delegate("pointerdown", "[data-coop-buzzin]", (e, btn) => {
    e.preventDefault();
    submitResponse({ coopSlot: Number(btn.dataset.coopSlot), buzzIn: true });
  });
  delegate("click", "[data-coop-submit]", async () => {
    const mount = getApp() || app;
    const group = mount.querySelector("#coop-group")?.value?.trim() || "";
    const count = clamp(parseInt(mount.querySelector("#coop-count")?.value, 10) || 1, 1, 3);
    const names = [0, 1, 2].map((i) => mount.querySelector(`#coop-name-${i}`)?.value?.trim() || "");
    try {
      localStorage.setItem(COOP_COUNT_KEY, String(count));
      localStorage.setItem(COOP_NAMES_KEY, JSON.stringify(names));
    } catch {}
    try {
      const result = await RPC.call("coop-roster", { group, count, names }, RPC.Mode.HOST);
      if (result?.ok === false) setBuzzNotice(result.reason || "Could not save group.");
      else {
        if (result?.message) setBuzzNotice(result.message);
        coopEditing = false;
      }
    } catch { setBuzzNotice("Could not save group. Check connection/room."); }
    scheduleRender(render);
  });
  delegate("click", "[data-coop-edit]", () => { coopEditing = true; scheduleRender(render); });
  delegate("click", "[data-coop-cancel]", () => { coopEditing = false; scheduleRender(render); });
  delegate("click", "[data-room-code-open]", () => { roomCodeModalOpen = true; scheduleRender(render); });
  delegate("keydown", "[data-room-code-open]", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); roomCodeModalOpen = true; scheduleRender(render); }
  });
  delegate("click", "[data-room-code-close]", () => { roomCodeModalOpen = false; roomCodeModalAutoDismissed = true; scheduleRender(render); });
  delegate("click", "[data-credits-start]", () => { startCredits(); });
  delegate("click", "[data-credits-end]", () => { endCredits(); });
  delegate("click", "[data-room-code-spotlight-show]", () => { startRoomCodeSpotlight(); });
  delegate("click", "[data-room-code-spotlight-hide]", () => { endRoomCodeSpotlight(); });
  delegate("click", "[data-analytics-show]", () => { startAnalyticsSpotlight(); });
  delegate("click", "[data-analytics-hide]", () => { endAnalyticsSpotlight(); });
  delegate("click", "[data-credits-close]", () => { dismissCreditsLocally(); });
  delegate("click", "[data-credits-overlay]", (e, el) => {
    if (e.target !== el) return; // backdrop only — dialog clicks stay open
    dismissCreditsLocally();
  });
  delegate("click", "[data-room-code-overlay]", (e, el) => {
    if (e.target !== el) return; // backdrop only — dialog clicks stay open
    roomCodeModalOpen = false;
    roomCodeModalAutoDismissed = true;
    scheduleRender(render);
  });
  delegate("change", "#coop-count", () => { scheduleRender(render); });
  delegate("click", "[data-answer-submit]", () => {
    const input = (getApp() || app).querySelector("#answer-entry");
    const answerText = String(input?.value || "").trim();
    const payload = { answerText };
    if (isCoopMode() && getCoopSlotCount(me()?.id) > 1) {
      payload.coopSlot = clamp(coopTextSlot, 0, getCoopSlotCount(me()?.id) - 1);
    }
    submitResponse(payload);
    if (input) input.value = "";
  });
  delegate("click", "[data-roulette-stop]", () => submitRouletteStop());
  delegate("click", "[data-pick-team]", async (e, btn) => {
    const teamColor = btn.dataset.pickTeam;
    const result = await RPC.call("select-team", { teamColor }, RPC.Mode.HOST);
    if (result?.ok === false) setBuzzNotice(result.reason || "Could not join that team.");
    else if (result?.message) setBuzzNotice(result.message);
    scheduleRender(render);
  });
  // #answer-entry Enter
  delegate("keydown", "#answer-entry", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const answerText = String(e.target.value || "").trim();
    const payload = { answerText };
    if (isCoopMode() && getCoopSlotCount(me()?.id) > 1) {
      payload.coopSlot = clamp(coopTextSlot, 0, getCoopSlotCount(me()?.id) - 1);
    }
    submitResponse(payload);
    e.target.value = "";
  });
  // Host-only delegated (guard at runtime)
  const requireHost = (fn) => (e, target) => { if (!hasHostPrivileges()) return; fn(e, target); };
  delegate("change", "[data-setting]", requireHost((e, input) => {
    const setting = input.dataset.setting;
    if (setting === "timeOpen") { setHostSetting("timeOpen", normalizeTimeOpen(input.value)); return; }
    if (setting === "inputMode") { setHostSetting("inputMode", input.value); return; }
    if (setting === "optionCount") { setHostSetting("optionCount", Number(input.value)); return; }
    if (setting === "scoringMode") { setHostSetting("scoringMode", input.value === "jack" ? "jack" : input.value === "roulette" ? "roulette" : "uniform"); return; }
    if (setting === "rouletteMode") { setHostSetting("rouletteMode", input.value === "highest" ? "highest" : input.value === "single-player" ? "single-player" : "additive"); return; }
    if (setting === "rouletteTopAmount") { setHostSetting("rouletteTopAmount", normalizeRouletteTopAmount(input.value)); return; }
    if (setting === "rouletteSinglePlayerTarget") { setHostSetting("rouletteSinglePlayerTarget", input.value || "random"); return; }
    if (setting === "uniformPoints") { setHostSetting("uniformPoints", normalizeUniformPoints(input.value)); return; }
    if (setting === "jackMultiplier") { setHostSetting("jackMultiplier", normalizeJackMultiplier(input.value)); return; }
    if (setting === "teamScoringMode") { setHostSetting("teamScoringMode", input.value === "shared" ? "shared" : "alliance"); return; }
    if (setting === "snarkMode") { setHostSetting("snarkMode", input.value === "1" ? "1" : input.value === "2" ? "2" : "off"); return; }
    if (setting === "choiceLayout") { setHostSetting("choiceLayout", normalizeChoiceLayout(input.value)); return; }
    if (setting === "maxBuzzesPerOption") { setHostSetting("maxBuzzesPerOption", clamp(parseInt(input.value, 10) || 1, 1, 50)); return; }
    if (setting === "screwTimerSec") { setHostSetting("screwTimerSec", normalizeScrewTimerSec(input.value)); return; }
    if (setting === "screwBonus") { setHostSetting("screwBonus", normalizeScrewBonus(input.value)); return; }
  }));
  delegate("click", "[data-toggle-setting]", requireHost((e, btn) => {
    const setting = btn.dataset.toggleSetting;
    const value = btn.dataset.value === "true";
    try {
      const parent = btn.parentElement;
      if (parent) {
        parent.querySelectorAll(".toggle-switch-btn").forEach((b) => b.classList.remove("is-active", "is-off-val"));
        btn.classList.add("is-active");
        if (!value) btn.classList.add("is-off-val");
      }
    } catch {}
    setHostSetting(setting, value);
  }));
  delegate("change", "[data-team-player]", requireHost((e, input) => setPlayerTeam(input.dataset.teamPlayer, String(input.value || ""))));
  delegate("click", "[data-host-action]", requireHost((e, btn) => {
    const action = btn.dataset.hostAction;
    if (action === "randomize-teams") randomizeTeams();
    else if (action === "open") openBuzzers();
    else if (action === "start-roulette") {
      const result = startRoulettePhase();
      if (result?.ok === false) setBuzzNotice(result.reason || "Could not start pick-a-value.");
      else if (result?.message) setBuzzNotice(result.message);
      scheduleRender(render);
    } else if (action === "close") pauseBuzzers();
    else if (action === "pause") pauseBuzzers();
    else if (action === "resume") resumeBuzzers();
    else if (action === "reset") resetRound();
    else if (action === "reset-screws") resetScrews();
    else if (action === "reset-all-scores") {
      if (typeof confirm === "function" && !confirm("Reset ALL scores to 0?")) return;
      resetAllScores();
    }
  }));
  delegate("click", "[data-host-screw]", requireHost(() => hostInitiateScrew()));
  delegate("click", "[data-teamselect-open]", requireHost(() => openTeamSelect()));
  delegate("click", "[data-teamselect-close]", requireHost(() => closeTeamSelect()));
  delegate("click", "[data-teamselect-lock]", requireHost((e, btn) => setTeamSelectLocked(btn.dataset.teamselectLock === "true")));
  delegate("change", "[data-teamselect-enable]", requireHost((e, input) => {
    const current = getTeamSelect().enabledTeams || [];
    const teamColor = input.dataset.teamselectEnable;
    const next = input.checked ? [...new Set([...current, teamColor])] : current.filter((c) => c !== teamColor);
    setTeamSelectTeams(next);
  }));
  delegate("change", "[data-teamselect-limit]", requireHost((e, input) => setTeamSelectLimit(input.value)));
  delegate("click", "[data-set-mode]", requireHost((e, btn) => setHostSetting("inputMode", btn.dataset.setMode)));
  delegate("click", "[data-toggle-option]", requireHost((e, btn) => toggleBuzzerOption(Number(btn.dataset.toggleOption))));
  delegate("click", "[data-toggle-player]", requireHost((e, btn) => togglePlayerBuzzer(btn.dataset.togglePlayer)));
  delegate("click", "[data-toggle-coop-slot]", requireHost((e, btn) => toggleCoopSlot(btn.dataset.toggleCoopSlot)));
  delegate("click", "[data-adjust-apply]", requireHost((e, btn) => {
    const id = btn.dataset.adjustApply;
    const input = (getApp() || app).querySelector(`[data-adjust-input="${id}"]`);
    adjustPlayerScore(id, Number(input?.value || 0));
  }));
  delegate("click", "[data-adjust-quick]", requireHost((e, btn) => {
    const id = btn.dataset.adjustId;
    adjustPlayerScore(id, btn.dataset.adjustQuick === "plus" ? 1000 : -1000);
  }));
  delegate("click", "[data-reset-score]", requireHost((e, btn) => {
    const id = btn.dataset.resetScore;
    if (typeof confirm === "function" && !confirm("Reset this player's score to 0?")) return;
    resetPlayerScore(id);
  }));
  delegate("click", "[data-rename-apply]", requireHost((e, btn) => {
    const id = btn.dataset.renameApply;
    const input = (getApp() || app).querySelector(`[data-rename-input="${id}"]`);
    setCustomPlayerName(id, String(input?.value || ""));
  }));
  delegate("click", "[data-kick-player]", requireHost((e, btn) => {
    const id = btn.dataset.kickPlayer;
    if (typeof confirm === "function" && !confirm("Remove this player from the game? They keep their connection but cannot buzz or score.")) return;
    kickPlayer(id);
  }));
  delegate("click", "[data-unkick-player]", requireHost((e, btn) => unkickPlayer(btn.dataset.unkickPlayer)));
  delegate("click", "[data-screw-block]", requireHost((e, btn) => {
    const id = btn.dataset.screwBlock;
    setPlayerScrewBlocked(id, !isScrewBlocked(id));
  }));
  delegate("click", "[data-screw-refund]", requireHost((e, btn) => refundPlayerScrew(btn.dataset.screwRefund)));
  delegate("click", "[data-set-correct-text]", requireHost(() => {
    const input = (getApp() || app).querySelector("#correct-answer-entry");
    const val = String(input?.value || "").trim();
    if (!val) return;
    setCorrectAnswerValue(val);
  }));
  delegate("click", "[data-clear-correct]", requireHost(() => clearCorrectAnswerValue()));
  delegate("click", "[data-correct-option]", requireHost((e, btn) => {
    const opt = Number(btn.dataset.correctOption);
    if (!Number.isInteger(opt)) return;
    toggleCorrectOption(opt);
  }));
  delegate("click", "[data-remove-producer]", (e, btn) => {
    if (!isHost()) return;
    const removeId = btn.dataset.removeProducer;
    const current = getSafeState("producerIds", []);
    if (Array.isArray(current) && current.includes(removeId)) {
      setState("producerIds", current.filter((id) => id !== removeId), true);
      scheduleRender(render);
    }
  });
  delegate("click", "[data-ruling]", requireHost((e, btn) => updateScoresForLogEntry(btn.dataset.logId, Number(btn.dataset.ruling))));
  delegate("click", "[data-log-apply]", requireHost((e, btn) => {
    const id = btn.dataset.logApply;
    const input = (getApp() || app).querySelector(`[data-log-input="${id}"]`);
    updateScoresForLogEntry(id, Number(input?.value || 0));
  }));
  delegate("click", "[data-log-quick]", requireHost((e, btn) => {
    const id = btn.dataset.logId;
    const entry = getLog().find((item) => item.id === id);
    if (!entry) return;
    updateScoresForLogEntry(id, btn.dataset.logQuick === "plus" ? entry.basePoints : -entry.basePoints);
  }));
  delegate("click", "[data-screw-start-timer]", requireHost(() => startScrewTimer()));
  delegate("click", "[data-screw-cancel]", async () => {
    if (hasHostPrivileges()) { cancelScrew(); return; }
    const self = me();
    if (!self) return;
    try {
      const result = await RPC.call("screw", { cancel: true }, RPC.Mode.HOST);
      if (!result?.ok) setBuzzNotice(result?.reason || "Cancel failed.");
    } catch { setBuzzNotice("Could not cancel screw. Check connection/room."); }
    scheduleRender(render);
  });

  // Player screw
  delegate("click", "[data-screw]", async () => {
    const self = me();
    if (!self) return;
    if (isHost()) initiateScrew(self.id);
    else {
      try {
        const result = await RPC.call("screw", { screweeId: null }, RPC.Mode.HOST);
        if (!result?.ok) setBuzzNotice(result?.reason || "Screw failed.");
      } catch { setBuzzNotice("Could not send screw. Check connection/room."); }
      scheduleRender(render);
    }
  });
  delegate("click", "[data-screw-player]", async (e, btn) => {
    const screweeId = btn.dataset.screwPlayer;
    if (isHost()) selectScrewee(screweeId);
    else {
      try {
        const result = await RPC.call("screw", { screweeId }, RPC.Mode.HOST);
        if (!result?.ok) setBuzzNotice(result?.reason || "Screw selection failed.");
      } catch { setBuzzNotice("Could not send screw selection. Check connection/room."); }
      scheduleRender(render);
    }
  });
  // Bingo
  delegate("click", "[data-bingo-init]", requireHost(() => startBingo()));
  delegate("click", "[data-bingo-end]", requireHost(() => endBingo()));
  delegate("click", "[data-bingo-target-pick]", requireHost((e, btn) => setBingoTarget(Number(btn?.dataset?.bingoTargetPick))));
  delegate("click", "[data-bingo-cycle]", requireHost(() => startBingoCycling()));
  delegate("click", "[data-bingo-stop-cycle]", requireHost(() => stopBingoCycling()));
  delegate("click", "[data-bingo-exit]", requireHost(() => { endBingo(); setHostSetting("inputMode", "buttons"); }));
  delegate("pointerdown", "[data-bingo-buzz]", async (e, btn) => {
    e.preventDefault();
    if (isControllerPlayer() || isProducer()) return;
    const slotRaw = btn?.dataset?.coopSlot;
    const slot = slotRaw === undefined || slotRaw === "" ? null : Number(slotRaw);
    await submitBingoBuzz(Number.isInteger(slot) ? slot : null);
  });
  // Roadkill host controls (host-only, like Bingo)
  delegate("click", "[data-roadkill-start]", requireHost(() => startRoadkill()));
  delegate("click", "[data-roadkill-pause]", requireHost(() => pauseRoadkill()));
  delegate("click", "[data-roadkill-resume]", requireHost(() => resumeRoadkill()));
  delegate("click", "[data-roadkill-next-word]", requireHost(() => advanceRoadkillWord()));
  delegate("click", "[data-roadkill-reveal]", requireHost(() => revealRoadkillAnswer()));
  delegate("click", "[data-roadkill-next-pair]", requireHost(() => nextRoadkillStage()));
  delegate("click", "[data-roadkill-restart]", requireHost(() => startRoadkill()));
  delegate("click", "[data-roadkill-end]", requireHost(() => endRoadkill(false)));
  delegate("click", "[data-roadkill-exit]", requireHost(() => endRoadkill(true)));
  delegate("pointerdown", "[data-roadkill-buzz]", async (e, btn) => {
    e.preventDefault();
    if (isControllerPlayer() || isProducer() || isAudienceDisplayClient()) return;
    const slotRaw = btn?.dataset?.coopSlot;
    const slot = slotRaw === undefined || slotRaw === "" ? null : Number(slotRaw);
    await submitRoadkillBuzz(Number.isInteger(slot) ? slot : null);
  });
  delegate("click", "[data-f-you-close]", () => { fYouEasterEggUnlocked = false; scheduleRender(render); });
  // DisOrDat host
  delegate("change", "#disordat-dis-label", requireHost((e) => setState("disordat", { ...getDisOrDat(), disLabel: String(e.target.value || "").trim() }, true)));
  delegate("change", "#disordat-dat-label", requireHost((e) => setState("disordat", { ...getDisOrDat(), datLabel: String(e.target.value || "").trim() }, true)));
  delegate("change", "[data-disordat-question-text]", requireHost((e, btn) => {
    const i = Number(btn?.dataset?.disordatQuestionText);
    if (!Number.isInteger(i) || i < 0 || i >= DIS_OR_DAT_QUESTION_COUNT) return;
    const dd = getDisOrDat();
    const questions = Array.from({ length: DIS_OR_DAT_QUESTION_COUNT }, (_, k) => getDisOrDatQuestionText(dd, k));
    questions[i] = String(e.target.value || "").trim().slice(0, 300);
    setState("disordat", { ...dd, questions }, true);
  }));
  delegate("change", "#disordat-timed-seconds", requireHost((e) => {
    const seconds = Number(e.target.value);
    if (DIS_OR_DAT_TIMED_OPTIONS.includes(seconds)) setState("disordat", { ...getDisOrDat(), timedSeconds: seconds }, true);
  }));
  delegate("click", "[data-disordat-answer-chip]", requireHost((e, btn) => {
    const q = Number(btn.dataset.q);
    if (!Number.isInteger(q) || q < 0 || q >= DIS_OR_DAT_QUESTION_COUNT) return;
    const dd = getDisOrDat();
    const answers = [...dd.answers];
    answers[q] = btn.dataset.answer;
    setState("disordat", { ...dd, answers }, true);
    scheduleRender(render);
  }));
  delegate("click", "[data-disordat-start]", requireHost((e, btn) => {
    const mode = btn.dataset.disordatStart;
    if (mode === "onePlayTimed") { setState("disordat", { ...getDisOrDat(), mode, pendingPick: true }, true); scheduleRender(render); }
    else startDisOrDat(mode);
  }));
  delegate("click", "[data-disordat-pick-player]", requireHost((e, btn) => startDisOrDat("onePlayTimed", btn.dataset.disordatPickPlayer)));
  delegate("click", "[data-disordat-next]", requireHost(() => nextDisOrDatQuestion()));
  delegate("click", "[data-disordat-end]", requireHost(() => endDisOrDat()));
  delegate("click", "[data-disordat-reset]", requireHost(() => resetDisOrDat()));
  delegate("click", "[data-disordat-exit]", requireHost(() => exitDisOrDat()));
  delegate("click", "[data-disordat-answer]", async (e, btn) => {
    if (isControllerPlayer() || isProducer()) return;
    const q = Number(btn.dataset.q);
    const answer = btn.dataset.answer;
    const slotRaw = btn?.dataset?.coopSlot;
    const payload = { q, answer };
    if (slotRaw !== undefined && slotRaw !== "") payload.coopSlot = Number(slotRaw);
    try {
      const result = await RPC.call("disordat-answer", payload, RPC.Mode.HOST);
      if (result?.ok === false && result?.reason) setBuzzNotice(result.reason);
      else if (result?.message) setBuzzNotice(result.message);
      disOrDatRevealUntil = now() + DIS_OR_DAT_REVEAL_MS;
      scheduleRender(render);
      setTimeout(() => scheduleRender(render), DIS_OR_DAT_REVEAL_MS + 30);
    } catch { setBuzzNotice(getSnark("player.disdat.answerSendFailed", "Could not send answer.")); scheduleRender(render); }
  });
  delegate("click", "[data-disordat-claim]", async (e, btn) => {
    if (isControllerPlayer() || isProducer()) return;
    const q = Number(btn.dataset.q);
    const slotRaw = btn?.dataset?.coopSlot;
    await submitDisOrDatClaim(q, slotRaw === undefined || slotRaw === "" ? null : Number(slotRaw));
  });

  // Four-Way host controls
  delegate("click", "[data-fourway-start]", requireHost((e, btn) => {
    const mode = btn.dataset.fourwayStart;
    startFourway(mode);
  }));
  delegate("click", "[data-fourway-next]", requireHost(() => nextFourwayQuestion()));
  delegate("click", "[data-fourway-reveal]", requireHost(() => revealFourwayRound()));
  delegate("click", "[data-fourway-end]", requireHost(() => finalizeFourway()));
  delegate("click", "[data-fourway-reset]", requireHost(() => resetFourway()));
  delegate("click", "[data-fourway-exit]", requireHost(() => exitFourway()));
  delegate("change", "[data-fourway-timed-seconds]", requireHost((e, sel) => {
    setFourwayTimedSeconds(sel.value);
  }));
  delegate("click", "[data-fourway-submit]", async (e, btn) => {
    if (isControllerPlayer() || isProducer()) return;
    const fw = getFourway();
    if (!fw.active) return;
    const round = Number(btn.dataset.round);
    if (!Number.isInteger(round) || round < 0) return;
    const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
    const trackKey = getTeamTrackKey(me()?.id, getSettings(), assignments);
    const selected = getFourwayLocalSelection(trackKey, round);
    if (!selected.length) return;
    try {
      const result = await RPC.call("fourway-answer", { round, selected }, RPC.Mode.HOST);
      if (result?.ok === false && result?.reason) setBuzzNotice(result.reason);
      else if (result?.message) setBuzzNotice(result.message);
      scheduleRender(render);
    } catch { setBuzzNotice(getSnark("player.fourway.answerSendFailed", "Could not send answer.")); scheduleRender(render); }
  });
  delegate("click", "[data-fourway-answer]", (e, btn) => {
    if (isControllerPlayer() || isProducer()) return;
    if (btn.disabled) return;
    const fw = getFourway();
    if (!fw.active || fw.phase !== "playing") return;
    const option = Number(btn.dataset.option);
    const round = Number(btn.dataset.round);
    if (!Number.isInteger(option) || !Number.isInteger(round)) return;
    const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
    const trackKey = getTeamTrackKey(me()?.id, getSettings(), assignments);
    const current = getFourwayLocalSelection(trackKey, round);
    const next = current.includes(option)
      ? current.filter(o => o !== option)
      : [...current, option];
    setFourwayLocalSelection(trackKey, round, next);
    scheduleRender(render);
  });

  delegate("click", "[data-coop-text-tab]", (e, btn) => {
    const slot = Number(btn?.dataset?.coopTextTab);
    if (Number.isInteger(slot)) {
      coopTextSlot = slot;
      scheduleRender(render);
      try {
        setTimeout(() => document.querySelector("#answer-entry")?.focus(), 60);
      } catch {}
    }
  });
  // Fibbage host
  delegate("click", "[data-fibbage-enter-lies]", requireHost(() => startFibbageLying()));
  delegate("click", "[data-fibbage-set-truth]", requireHost(() => {
    const inp = (getApp() || app).querySelector("#fibbage-truth");
    setFibbageTruth(inp ? inp.value : "");
  }));
  delegate("change", "#fibbage-lie-time", requireHost((e) => setFibbageLieTime(e.target.value)));
  delegate("change", "#fibbage-vote-time", requireHost((e) => setFibbageVoteTime(e.target.value)));
  delegate("change", "#fibbage-mult", requireHost((e) => setFibbageMultiplier(e.target.value)));
  delegate("click", "[data-fibbage-end-lying]", requireHost(() => endFibbageLyingEarly()));
  delegate("click", "[data-fibbage-show-responses]", requireHost(() => showFibbageResponses()));
  delegate("click", "[data-fibbage-start-vote]", requireHost(() => startFibbageVoteTimer()));
  delegate("click", "[data-fibbage-block]", requireHost((e, btn) => toggleFibbageBlock(btn.dataset.fibbageBlock)));
  delegate("click", "[data-fibbage-show-all]", requireHost(() => {
    const fb = getFibbage();
    setState("fibbage", { ...fb, revealed: { all: true, singleIdx: null, revealedIdxs: (fb.choices || []).map((_, i) => i) } }, true);
    scheduleRender(render);
  }));
  const handleSpotlight = (idx) => {
    if (!isHost()) return;
    const fb = getFibbage();
    const already = fb.revealed.singleIdx === idx ? null : idx;
    const revealedIdxs = already !== null ? [...new Set([...(fb.revealed.revealedIdxs || []), idx])] : (fb.revealed.revealedIdxs || []);
    setState("fibbage", { ...fb, revealed: { all: false, singleIdx: already, revealedIdxs } }, true);
    scheduleRender(render);
  };
  delegate("click", "[data-fibbage-spotlight]", requireHost((e, btn) => { e.preventDefault(); handleSpotlight(Number(btn.dataset.fibbageSpotlight)); }));
  delegate("click", "[data-fibbage-spotlight-clear]", requireHost((e) => { e.preventDefault(); const fb = getFibbage(); setState("fibbage", { ...fb, revealed: { all: false, singleIdx: null, revealedIdxs: fb.revealed.revealedIdxs || [] } }, true); scheduleRender(render); }));
  delegate("click", "[data-fibbage-reset]", requireHost(() => resetFibbage()));
  delegate("click", "[data-fibbage-exit]", requireHost(() => exitFibbage()));
  delegate("click", "[data-fibbage-submit-lie]", async () => {
    if (isControllerPlayer() || isProducer()) return;
    const inp = (getApp() || app).querySelector("#fibbage-lie-entry");
    const lieText = String(inp?.value || "").trim();
    try {
      const res = await RPC.call("fibbage-lie", { lieText }, RPC.Mode.HOST);
      if (res?.ok === false && res?.reason) setBuzzNotice(res.reason);
      else if (res?.message) setBuzzNotice(res.message);
      if (res?.ok && inp) inp.value = "";
    } catch { setBuzzNotice("Could not send lie."); }
    scheduleRender(render);
  });
  delegate("click", "[data-fibbage-vote]", async (e, btn) => {
    if (isControllerPlayer() || isProducer()) return;
    const idx = Number(btn.dataset.fibbageVote);
    try {
      const res = await RPC.call("fibbage-vote", { choiceIdx: idx }, RPC.Mode.HOST);
      if (res?.ok === false && res?.reason) setBuzzNotice(res.reason);
      else if (res?.message) setBuzzNotice(res.message);
    } catch { setBuzzNotice("Could not send vote."); }
    scheduleRender(render);
  });
  // Quixort host (text inputs commit on blur/Enter via change — committing per
  // keystroke would re-render under the typist and steal focus)
  delegate("change", "[data-quixort-item]", requireHost((e, btn) => setQuixortItem(btn.dataset.quixortItem, e.target.value)));
  delegate("change", "[data-quixort-trash]", requireHost((e, btn) => setQuixortTrashItem(btn.dataset.quixortTrash, e.target.value)));
  delegate("change", "#quixort-mult", requireHost((e) => setQuixortMultiplier(e.target.value)));
  delegate("change", "#quixort-block-sec", requireHost((e) => setQuixortBlockSec(e.target.value)));
  delegate("click", "[data-quixort-start]", requireHost(() => startQuixort()));
  delegate("click", "[data-quixort-end]", requireHost(() => endQuixort()));
  delegate("click", "[data-quixort-reset]", requireHost(() => resetQuixort()));
  delegate("click", "[data-quixort-exit]", requireHost(() => exitQuixort()));
  delegate("click", "[data-quixort-place]", async (e, btn) => {
    if (isControllerPlayer() || isProducer()) return;
    try {
      const result = await RPC.call("quixort-place", { insertIndex: Number(btn.dataset.insert) }, RPC.Mode.HOST);
      if (result?.ok === false && result?.reason) setBuzzNotice(result.reason);
      else if (result?.message) setBuzzNotice(result.message);
    } catch { setBuzzNotice(getSnark("player.quixort.placeSendFailed", "Could not send placement.")); }
    scheduleRender(render);
  });
  delegate("click", "[data-quixort-trash-block]", async () => {
    if (isControllerPlayer() || isProducer()) return;
    // Two-tap confirm (client-local): first tap arms, second tap sends.
    // Armed key includes deckPos so a new block auto-disarms a stale arm.
    try {
      const self = me();
      if (self?.id) {
        const qx = getQuixort();
        const settings = getSettings();
        const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
        const trackKey = getTeamTrackKey(self.id, settings, assignments);
        const run = qx.runs?.[trackKey];
        const armKey = `${trackKey}:${Number(run?.deckPos) || 0}`;
        if (quixortTrashArmedKey !== armKey) {
          quixortTrashArmedKey = armKey;
          scheduleRender(render);
          return;
        }
        quixortTrashArmedKey = null;
      }
    } catch {}
    try {
      const result = await RPC.call("quixort-place", { trash: true }, RPC.Mode.HOST);
      if (result?.ok === false && result?.reason) setBuzzNotice(result.reason);
      else if (result?.message) setBuzzNotice(result.message);
    } catch { setBuzzNotice(getSnark("player.quixort.placeSendFailed", "Could not send placement.")); }
    scheduleRender(render);
  });
  delegate("keydown", "#fibbage-lie-entry", (e) => {
    if (e.key === "Enter") { e.preventDefault(); (getApp() || app).querySelector("[data-fibbage-submit-lie]")?.click(); }
  });
  // Also keep old per-render pointerdown for buzz still uses delegate above.

  // Prejoin delegated (once) — keeps prejoin screen also resilient
  delegate("click", "[data-prejoin-open]", (e, btn) => {
    const next = btn.dataset.prejoinOpen || "landing";
    if (next === "creator") { enterEpisodeCreator(); return; }
    renderPrejoinScreen(next);
    // Fire-and-forget: enables the host form's cloud row in place (no
    // re-render, so typed input survives).
    if (next === "host") probeEpisodeCloud(false);
    if (next === "reviewer") probeEpisodeCloud(false);
  });
  delegate("click", "[data-prejoin-switch]", (e, btn) => renderPrejoinScreen(btn.dataset.prejoinSwitch || "landing"));
  delegate("click", "[data-prejoin-back]", () => renderPrejoinScreen());

  delegate("click", "[data-ep-add]", () => {
    harvestIntoDraft();
    let kind = "buttons";
    try { kind = document.querySelector("#ep-add-kind")?.value || "buttons"; } catch {}
    episodeDraft = epAddItem(episodeDraft, EP_CREATOR_KINDS.includes(kind) ? kind : "buttons");
    creatorSelectedId = episodeDraft.items[episodeDraft.items.length - 1]?.id || null;
    creatorImportErrors = [];
    epPersistDraft(episodeDraft);
    refreshCreator();
  });
  delegate("click", "[data-ep-edit]", (e, btn) => {
    harvestIntoDraft();
    creatorSelectedId = btn.dataset.epEdit || null;
    refreshCreator();
  });
  delegate("click", "[data-ep-round-add]", () => {
    harvestIntoDraft();
    const sel = episodeDraft.items.find((it) => it && it.id === creatorSelectedId);
    if (!sel) return;
    const isRoadkill = sel.kind === "roadkill";
    const isFourway = sel.kind === "fourway";
    if (sel.kind !== "bingo" && sel.kind !== "wendithapn" && !isRoadkill && !isFourway) return;
    const rounds = Array.isArray(sel.rounds) ? sel.rounds : [];
    const max = sel.kind === "bingo" ? EP_MAX_BINGO_ROUNDS : isRoadkill ? EP_MAX_ROADKILL_ROUNDS : isFourway ? EP_MAX_FOURWAY_ROUNDS : EP_MAX_WEN_ROUNDS;
    if (rounds.length >= max) return;
    const blank = isFourway
      ? { category: "", rotatingOption: "", correct: [] }
      : isRoadkill ? { clues: ["", ""], answer: "", decoys: [] } : { prompt: "", answer: "" };
    episodeDraft = epUpdateItem(episodeDraft, sel.id, { rounds: [...rounds, blank] });
    epPersistDraft(episodeDraft);
    refreshCreator();
  });
  delegate("click", "[data-ep-round-del]", (e, btn) => {
    harvestIntoDraft();
    const sel = episodeDraft.items.find((it) => it && it.id === creatorSelectedId);
    if (!sel || !Array.isArray(sel.rounds) || sel.rounds.length <= 1) return;
    const at = Number(btn.dataset.epRoundDel);
    if (!Number.isInteger(at) || at < 0 || at >= sel.rounds.length) return;
    episodeDraft = epUpdateItem(episodeDraft, sel.id, { rounds: sel.rounds.filter((_, i) => i !== at) });
    epPersistDraft(episodeDraft);
    refreshCreator();
  });
  delegate("click", "[data-ep-close-edit]", () => {
    harvestIntoDraft();
    creatorSelectedId = null;
    refreshCreator();
  });
  delegate("click", "[data-ep-del]", (e, btn) => {
    harvestIntoDraft();
    const id = btn.dataset.epDel;
    const target = episodeDraft.items.find((it) => it && it.id === id);
    const excerpt = String(target?.prompt || "").trim().slice(0, 60);
    let confirmed = true;
    try { confirmed = window.confirm(excerpt ? `Delete "${excerpt}"? This cannot be undone.` : "Delete this question? This cannot be undone."); } catch {}
    if (!confirmed) return;
    episodeDraft = epDeleteItem(episodeDraft, id);
    if (creatorSelectedId === id) creatorSelectedId = null;
    epPersistDraft(episodeDraft);
    refreshCreator();
  });
  delegate("click", "[data-ep-dup]", (e, btn) => {
    harvestIntoDraft();
    episodeDraft = epDuplicateItem(episodeDraft, btn.dataset.epDup);
    epPersistDraft(episodeDraft);
    refreshCreator();
  });
  delegate("click", "[data-ep-move]", (e, btn) => {
    harvestIntoDraft();
    episodeDraft = epMoveItem(episodeDraft, btn.dataset.epMove, Number(btn.dataset.dir) || 0);
    epPersistDraft(episodeDraft);
    refreshCreator();
  });
  delegate("click", "[data-ep-new]", () => {
    harvestIntoDraft();
    let confirmed = true;
    try { confirmed = window.confirm("Start a new episode? Unsaved work is kept only in the exported file."); } catch {}
    if (!confirmed) return;
    episodeDraft = epNewDraft();
    creatorSelectedId = null;
    creatorImportErrors = [];
    refreshCreator();
    showToast("Started a new episode.");
  });
  delegate("click", "[data-ep-export]", () => downloadEpisodeJson());
  delegate("click", "[data-ep-import-btn]", () => {
    harvestIntoDraft();
    try { document.querySelector("#ep-import-file")?.click(); } catch {}
  });
  delegate("change", "#ep-import-file", (e, input) => {
    const file = input?.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = epParseImportText(String(reader.result || ""));
      if (result.ok && result.episode) {
        if (!epIsBlankEpisode(episodeDraft)) {
          let confirmed = true;
          try { confirmed = window.confirm(`Replace the current episode with "${result.episode.meta?.title || "episode"}"? Unsaved work is lost unless exported.`); } catch {}
          if (!confirmed) { try { input.value = ""; } catch {} return; }
        }
        episodeDraft = result.episode;
        creatorSelectedId = null;
        creatorImportErrors = [];
        epPersistDraft(episodeDraft);
        showToast(`Imported "${episodeDraft.meta?.title || "episode"}" (${episodeDraft.items.length} questions).`);
      } else {
        creatorImportErrors = (result.errors || []).slice(0, 12).map((er) => ({
          index: -1,
          itemId: null,
          field: er.index >= 0 ? `Q${er.index + 1}${er.field ? ` (${er.field})` : ""}` : er.field,
          message: er.message,
        }));
        if (!creatorImportErrors.length) {
          creatorImportErrors = [{ index: -1, itemId: null, field: "", message: result.errorMessage || "Import failed." }];
        }
        showToast(result.errorMessage || "Import failed.", { variant: "error" });
      }
      try { input.value = ""; } catch {}
      refreshCreator();
    };
    reader.onerror = () => showToast("Could not read that file.", { variant: "error" });
    try { reader.readAsText(file); } catch { showToast("Could not read that file.", { variant: "error" }); }
  });
  // Selects/checkboxes commit immediately; text fields harvest on actions.
  delegate("change", "[data-ep-harvest]", () => {
    if (prejoinMode !== "creator") return;
    harvestIntoDraft();
    refreshCreator();
  });
  // Plain text fields (title, prompt, option labels, 4-Way options, clues…)
  // don't carry data-ep-harvest, so save the draft the moment focus leaves
  // them. Without this, clicking out then using Back / reloading (or any
  // re-render that doesn't harvest first) silently dropped typed text.
  // Re-render only once focus has fully left the creator (never steal focus
  // from a field the user just moved into).
  delegate("focusout", ".ep-layout input:not([data-ep-harvest]):not([type=file]), .ep-layout textarea:not([data-ep-harvest])", (e) => {
    if (prejoinMode !== "creator") return;
    harvestIntoDraft();
    const next = e.relatedTarget;
    if (next && next.closest && next.closest(".ep-layout")) return;
    setTimeout(() => {
      if (prejoinMode !== "creator") return;
      const active = document.activeElement;
      if (active && active.closest && active.closest(".ep-layout") && /^(INPUT|SELECT|TEXTAREA|BUTTON|A)$/.test(active.tagName)) return;
      refreshCreator();
    }, 0);
  });

  // Coop marker details (episode creator). In-place toggles, no re-render.
  delegate("click", "[data-ep-coop-problems]", (e, btn) => {
    toggleCoopPanel("ep-coop-problems", btn);
  });
  delegate("click", "[data-ep-coop-learn]", (e, btn) => {
    toggleCoopPanel("ep-coop-learn", btn);
  });

  // --- Episode runner (host + producer via producer-action relay) ---
  delegate("click", "[data-ep-run-load]", (e, btn) => {
    episodeRunLoad(Number(btn.dataset.epRunLoad));
  });
  delegate("click", "[data-ep-run-step]", (e, btn) => {
    episodeRunStep(Number(btn.dataset.epRunStep) || 0);
  });
  delegate("click", "[data-ep-run-letter]", (e, btn) => {
    episodeRunLetter(Number(btn.dataset.epRunLetter) || 0);
  });
  delegate("click", "[data-ep-run-end]", () => {
    episodeRunEnd();
  });

  // --- Episode load in-game (host only; live attach) ---
  delegate("click", "[data-ep-load-file]", () => {
    try { document.querySelector("#ep-load-file")?.click(); } catch {}
  });
  delegate("change", "#ep-load-file", (e, input) => {
    const file = input?.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = epParseImportText(String(reader.result || ""));
      if (result.ok && result.episode) {
        const res = attachEpisode(result.episode);
        if (res.ok) showToast(`Attached "${result.episode.meta?.title || "episode"}" (${result.episode.items.length} questions).`);
        else showToast(res.reason || "Attach failed.", { variant: "error" });
      } else {
        showToast(result.errorMessage || "Could not attach that file.", { variant: "error" });
      }
      try { input.value = ""; } catch {}
    };
    reader.onerror = () => showToast("Could not read that file.", { variant: "error" });
    try { reader.readAsText(file); } catch { showToast("Could not read that file.", { variant: "error" }); }
  });
  delegate("click", "[data-ep-load-draft]", () => {
    const draft = epLoadDraft();
    const check = epValidateEpisode(draft);
    if (!check.ok) {
      showToast(`Creator draft has ${check.errors.length} problem${check.errors.length === 1 ? "" : "s"} — fix it in the creator first.`, { variant: "error" });
      return;
    }
    const res = attachEpisode(draft);
    if (res.ok) showToast(`Attached "${draft.meta?.title || "Untitled"}".`);
    else showToast(res.reason || "Attach failed.", { variant: "error" });
  });
  delegate("click", "[data-ep-load-cloud-retry]", () => {
    probeEpisodeCloud(true);
  });
  delegate("click", "[data-ep-load-cloud]", async () => {
    if (!episodeCloudEnabled) return;
    let code = "";
    try { code = String(document.querySelector("#ep-load-code")?.value || "").trim().toUpperCase(); } catch {}
    if (!code) { showToast("Enter a cloud share code first.", { variant: "error" }); return; }
    try {
      const { episode } = await epCloudLoad(code);
      const check = epValidateEpisode(episode);
      if (!check.ok) throw new Error("That episode failed validation.");
      const res = attachEpisode(episode);
      if (res.ok) {
        try { const input = document.querySelector("#ep-load-code"); if (input) input.value = ""; } catch {}
        showToast(`Attached "${episode.meta?.title || "episode"}" (${episode.items.length} questions).`);
      } else {
        showToast(res.reason || "Attach failed.", { variant: "error" });
      }
    } catch (e) {
      showToast(e?.message || "Load failed.", { variant: "error" });
    }
  });

  // --- Episode attach on the host prejoin form ---
  function refreshAttachLabel() {
    try {
      const label = document.querySelector("#ep-attach-label");
      if (label) label.textContent = pendingEpisode ? `${pendingEpisode.meta?.title || "Untitled"} (${pendingEpisode.items.length})` : "none";
    } catch {}
  }
  delegate("click", "[data-ep-attach-btn]", () => {
    try { document.querySelector("#ep-attach-file")?.click(); } catch {}
  });
  delegate("click", "[data-ep-attach-draft]", () => {
    const draft = epLoadDraft();
    const check = epValidateEpisode(draft);
    if (!check.ok) {
      showToast(`Creator draft has ${check.errors.length} problem${check.errors.length === 1 ? "" : "s"} — fix it in the creator first.`, { variant: "error" });
      return;
    }
    pendingEpisode = draft;
    refreshAttachLabel();
    showToast(`Attached "${draft.meta?.title || "Untitled"}".`);
  });
  delegate("click", "[data-ep-attach-clear]", () => {
    pendingEpisode = null;
    refreshAttachLabel();
  });
  // Manual re-probe from the host form (server started after the form
  // opened). Patched in place — no re-render, typed input survives.
  delegate("click", "[data-ep-attach-cloud-retry]", () => {
    probeEpisodeCloud(true);
  });
  // Ticking the episode box re-probes too: the row enables itself if the
  // server has come up since the form opened. Cached probe = no extra fetch.
  delegate("change", "#prejoin-episode", (e, input) => {
    if (input?.checked) probeEpisodeCloud(false);
  });
  delegate("click", "[data-ep-attach-cloud]", async () => {
    if (!episodeCloudEnabled) return;
    let code = "";
    try { code = String(document.querySelector("#ep-attach-code")?.value || "").trim().toUpperCase(); } catch {}
    if (!code) { showToast("Enter a cloud share code first.", { variant: "error" }); return; }
    try {
      const { episode } = await epCloudLoad(code);
      const check = epValidateEpisode(episode);
      if (!check.ok) throw new Error("That episode failed validation.");
      pendingEpisode = episode;
      try { const input = document.querySelector("#ep-attach-code"); if (input) input.value = ""; } catch {}
      refreshAttachLabel();
      showToast(`Attached "${episode.meta?.title || "episode"}" (${episode.items.length} questions).`);
    } catch (e) {
      showToast(e?.message || "Load failed.", { variant: "error" });
    }
  });
  delegate("change", "#ep-attach-file", (e, input) => {
    const file = input?.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = epParseImportText(String(reader.result || ""));
      if (result.ok && result.episode) {
        pendingEpisode = result.episode;
        showToast(`Attached "${result.episode.meta?.title || "episode"}" (${result.episode.items.length} questions).`);
      } else {
        showToast(result.errorMessage || "Could not attach that file.", { variant: "error" });
      }
      try { input.value = ""; } catch {}
      refreshAttachLabel();
    };
    reader.onerror = () => showToast("Could not read that file.", { variant: "error" });
    try { reader.readAsText(file); } catch { showToast("Could not read that file.", { variant: "error" }); }
  });

  // --- Episode cloud save/load (creator toolbar; buttons disabled unless
  // a server is configured — see isEpisodeCloudEnabled) ---
  delegate("click", "[data-ep-cloud-save]", () => {
    if (!episodeCloudEnabled) return;
    cloudView = { mode: "save" };
    refreshCreator();
  });
  delegate("click", "[data-ep-cloud-load]", () => {
    if (!episodeCloudEnabled) return;
    cloudView = { mode: "load" };
    refreshCreator();
  });
  delegate("click", "[data-ep-cloud-cancel]", () => {
    cloudView = null;
    refreshCreator();
  });
  delegate("click", "[data-ep-cloud-retry]", () => {
    probeEpisodeCloud(true);
  });
  delegate("click", "[data-ep-cloud-copy]", (e, btn) => {
    const code = btn.dataset.epCloudCopy || "";
    try {
      if (navigator?.clipboard?.writeText) {
        navigator.clipboard.writeText(code).then(
          () => showToast("Code copied."),
          () => showToast("Copy failed — write it down.", { variant: "error" }),
        );
      } else {
        showToast("Copy not available — write it down.");
      }
    } catch { showToast("Copy failed — write it down.", { variant: "error" }); }
  });
  delegate("click", "[data-ep-cloud-save-confirm]", async () => {
    harvestIntoDraft();
    let password = "";
    let code = "";
    try {
      password = String(document.querySelector("#ep-cloud-password")?.value || "");
      code = String(document.querySelector("#ep-cloud-code")?.value || "").trim().toUpperCase();
    } catch {}
    const check = epValidateEpisode(episodeDraft);
    if (!check.ok) {
      cloudView = { mode: "save", error: `Fix ${check.errors.length} problem${check.errors.length === 1 ? "" : "s"} before saving.` };
      refreshCreator();
      return;
    }
    try {
      const result = code
        ? await epCloudOverwrite(code, password, episodeDraft)
        : await epCloudSave(episodeDraft, password);
      cloudView = { mode: "saved", code: result.code };
      showToast(code ? `Overwrote ${result.code}.` : `Saved — code ${result.code}.`);
    } catch (e) {
      cloudView = { mode: "save", error: e?.message || "Save failed." };
      showToast(e?.message || "Save failed.", { variant: "error" });
    }
    refreshCreator();
  });
  delegate("click", "[data-ep-cloud-load-confirm]", async () => {
    harvestIntoDraft();
    let code = "";
    try { code = String(document.querySelector("#ep-cloud-load-code")?.value || "").trim().toUpperCase(); } catch {}
    if (!code) {
      cloudView = { mode: "load", error: "Enter a share code." };
      refreshCreator();
      return;
    }
    try {
      const { episode } = await epCloudLoad(code);
      const check = epValidateEpisode(episode);
      if (!check.ok) throw new Error("That episode failed validation.");
      if (!epIsBlankEpisode(episodeDraft)) {
        let confirmed = true;
        try { confirmed = window.confirm(`Replace the current episode with "${episode.meta?.title || "episode"}"? Unsaved work is lost unless exported.`); } catch {}
        if (!confirmed) return;
      }
      episodeDraft = episode;
      creatorSelectedId = null;
      creatorImportErrors = [];
      cloudView = null;
      epPersistDraft(episodeDraft);
      showToast(`Loaded "${episode.meta?.title || "episode"}" (${episode.items.length} questions).`);
    } catch (e) {
      cloudView = { mode: "load", code, error: e?.message || "Load failed." };
      showToast(e?.message || "Load failed.", { variant: "error" });
    }
    refreshCreator();
  });
  delegate("input", "#prejoin-room-code", (e) => {
    const upper = e.target.value.toUpperCase();
    if (e.target.value !== upper) e.target.value = upper;
  });
  delegate("submit", "[data-prejoin-form]", async (e, form) => {
    e.preventDefault();
    const mount = getApp() || app;
    const mode = form.dataset.prejoinForm;
    const nameInput = mount.querySelector("#prejoin-name");
    const roomInput = mount.querySelector("#prejoin-room-code");
    const teamModeInput = mount.querySelector("#prejoin-team-mode");
    const chosenName = nameInput?.value?.trim() || "";
    const roomCode = roomInput?.value?.trim()?.toUpperCase() || "";
    const producerPasswordInput = mount.querySelector("#prejoin-producer-password");
    const producerPassword = producerPasswordInput?.value?.trim() || "";
    if (mode !== "display" && mode !== "tablet_timer" && !chosenName) { renderPrejoinScreen(mode || "landing", "Please choose a player name."); return; }
    if ((mode === "join" || mode === "producer") && !roomCode) { renderPrejoinScreen(mode, "Enter a room code to join."); return; }
    if (mode === "display" && !roomCode) { renderPrejoinScreen("display", "Enter a room code for the display."); return; }
    if (mode === "tablet_timer" && !roomCode) { renderPrejoinScreen("tablet_timer", "Enter a room code for the timer display."); return; }
    if (mode === "producer" && !/^\d{5}$/.test(producerPassword)) { renderPrejoinScreen("producer", "Enter a valid 5-digit producer password."); return; }
    if (mode !== "display" && mode !== "tablet_timer") {
      try { localStorage.setItem(NAME_KEY, chosenName); } catch {}
    }
    if (mode === "host") {
      const selectedTeamSetting = String(teamModeInput?.value || "off");
      hostPrejoinTeamSetting = selectedTeamSetting === "shared" ? "shared" : selectedTeamSetting === "alliance" ? "alliance" : "off";
      hostPrejoinCoopSetting = mount.querySelector("#prejoin-coop")?.checked === true;
      const episodeChecked = mount.querySelector("#prejoin-episode")?.checked === true;
      hostPrejoinEpisodeEnabled = episodeChecked;
      if (episodeChecked && !pendingEpisode) { renderPrejoinScreen("host", "Attach an episode file, use the creator draft, or load one by code — or uncheck the episode box."); return; }
      attachedEpisode = episodeChecked ? pendingEpisode : null;
      pendingEpisode = null;
    }
    const submitButton = form.querySelector("button[type='submit']");
    if (submitButton instanceof HTMLButtonElement) submitButton.disabled = true;
    await launchGame({
      playerName: mode === "display" ? "Audience Display" : mode === "tablet_timer" ? "Tablet Timer" : chosenName,
      roomCode: mode === "join" || mode === "display" || mode === "tablet_timer" || mode === "producer" ? roomCode : undefined,
      clientMode: mode === "display" ? "display" : mode === "tablet_timer" ? "tablet_timer" : "player",
      producerPassword: mode === "producer" ? producerPassword : undefined,
    });
  });
  delegate("click", "[data-results-export]", () => downloadResultsJson());
  delegate("click", "[data-results-cloud-save]", () => { saveResultsToCloud(); });
  delegate("click", "[data-results-cloud-copy]", () => {
    try {
      const done = () => showToast("Code copied.");
      if (navigator?.clipboard?.writeText) navigator.clipboard.writeText(resultsCloudCode).then(done, done);
      else showToast(resultsCloudCode);
    } catch { showToast(resultsCloudCode); }
  });
  delegate("click", "[data-reviewer-file-btn]", () => {
    try { document.querySelector("#reviewer-file")?.click(); } catch {}
  });
  delegate("change", "#reviewer-file", (e, input) => {
    const file = input?.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      parseReviewerText(String(reader.result || ""), file.name || "file");
      try { input.value = ""; } catch {}
    };
    reader.onerror = () => {
      reviewerData = null;
      reviewerError = "Could not read that file.";
      try { input.value = ""; } catch {}
      scheduleRender(render);
    };
    try { reader.readAsText(file); } catch {
      reviewerData = null;
      reviewerError = "Could not read that file.";
      scheduleRender(render);
    }
  });
  delegate("click", "[data-reviewer-download]", () => { downloadReviewerJson(); });
  delegate("click", "[data-reviewer-clear]", () => {    reviewerData = null;
    reviewerError = "";
    reviewerFileName = "";
    reviewerExpiresAt = null;
    renderPrejoinScreen("reviewer");
  });
  delegate("click", "[data-reviewer-code-load]", () => {
    try { reviewerCodeInput = document.querySelector("#reviewer-code")?.value || ""; } catch {}
    loadReviewerByCode();
  });
  delegate("change", "#reviewer-code", (e, input) => {
    try { reviewerCodeInput = input?.value || ""; } catch {}
  });
  // forms submit handled via submit listener below
  return;
}

// =============================================================================
// Space bar stops the roulette for players who are allowed to stop it
// =============================================================================
// Bingo / Wen Dit Happn cycling: Spacebar buzzes. Single-slot devices buzz
// directly; multi-slot coop fields its first eligible slot (same lockout and
// mute rules as the on-screen per-slot buttons).
function handleBingoSpaceKeydown(event) {
  if (event.code !== "Space" && event.key !== " ") {
    return;
  }
  if (event.repeat) return;
  if (isEditingControl()) {
    return;
  }
  // A focused button already activates on Space natively — don't double-fire.
  try { if (document.activeElement?.tagName === "BUTTON") return; } catch {}
  if (!isBingoMode()) return;
  const bingo = getBingo();
  if (!bingo.active || !bingo.cycling) return;
  if (isControllerPlayer() || isProducer() || isAudienceDisplayClient()) return;
  const self = me();
  if (!self?.id) return;
  const settings = getSettings();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
  if (!isBingoActiveViewer(bingo, bingo.currentLitSlot, self.id, settings, assignments)) return;
  // A client that already scored this target sees frozen bingo — space must
  // not re-buzz (the host rejects it anyway, but don't even send it).
  const scoredList = Array.isArray((bingo.scoredTracks || {})[bingo.targetIndex])
    ? bingo.scoredTracks[bingo.targetIndex]
    : [];
  let slot = null;
  if (isCoopMode(settings) && getCoopSlotCount(self.id) > 1) {
    const lockout = bingo.coopLockout || {};
    for (let s = 0; s < getCoopSlotCount(self.id); s++) {
      if (isCoopSlotFrozen(self.id, s) || isCoopSlotMuted(settings, self.id, s)) continue;
      if (lockout[self.id] && lockout[self.id] !== getCoopScoreKey(self.id, s)) continue;
      if (scoredList.includes(getCoopScoreKey(self.id, s))) continue;
      slot = s;
      break;
    }
    if (slot === null) return;
  } else {
    const myKey = isCoopMode(settings)
      ? getCoopScoreKey(self.id, 0)
      : getTeamTrackKey(self.id, settings, assignments);
    if (scoredList.includes(myKey)) return;
  }
  event.preventDefault();
  submitBingoBuzz(slot);
}

// Roadkill spacebar buzz. Multi-slot coop devices use Q/B/P (the per-slot
// buttons are the canonical target); Space covers single-slot devices and
// non-coop players.
function handleRoadkillSpaceKeydown(event) {
  if (event.code !== "Space" && event.key !== " ") return;
  if (event.repeat) return;
  if (isEditingControl()) return;
  try { if (document.activeElement?.tagName === "BUTTON") return; } catch {}
  if (!isRoadkillMode()) return;
  const rk = getRoadkill();
  if (!rk.active || rk.phase !== "playing") return;
  if (isControllerPlayer() || isProducer() || isAudienceDisplayClient()) return;
  const self = me();
  if (!self?.id) return;
  const settings = getSettings();
  if (isCoopMode(settings) && getCoopSlotCount(self.id) > 1) return;
  event.preventDefault();
  submitRoadkillBuzz(null);
}

// =============================================================================
function handleRouletteKeydown(event) {
  if (event.code !== "Space" && event.key !== " ") {
    return;
  }
  if (isEditingControl()) {
    return;
  }

  const round = getRound();
  if (round.status !== ROUND_STATUSES.ROULETTE || !round.roulette?.active) {
    return;
  }
  if (!isRoulettePlayerAllowed(round.roulette, me()?.id)) {
    return;
  }

  event.preventDefault();
  submitRouletteStop();
}

// =============================================================================
// Quixort keyboard placement — 1..9 picks the gap button, T arms/confirms
// trash (via the same delegated buttons, so disabled/turn/two-tap rules
// apply untouched). Quixort is banned in coop, so no slot routing here.
// =============================================================================
function handleQuixortKeydown(event) {
  if (event.repeat) return;
  if (isEditingControl()) return;
  const isDigit = /^Digit[1-9]$/.test(event.code || "") || /^[1-9]$/.test(event.key || "");
  const isTrash = event.code === "KeyT" || event.key === "t" || event.key === "T";
  if (!isDigit && !isTrash) return;
  if (!isQuixortMode()) return;
  if (isControllerPlayer() || isProducer() || isAudienceDisplayClient()) return;
  const mount = getApp() || app;
  if (!mount) return;
  try {
    if (isTrash) {
      const trashBtn = mount.querySelector("[data-quixort-trash-block]:not([disabled])");
      if (!trashBtn) return;
      event.preventDefault();
      trashBtn.click();
      return;
    }
    const n = Number(event.key);
    if (!Number.isInteger(n) || n < 1 || n > 9) return;
    const btn = mount.querySelector(`[data-quixort-place][data-insert="${n - 1}"]:not([disabled])`);
    if (!btn) return;
    event.preventDefault();
    btn.click();
  } catch {}
}

// Player submits their roulette stop (locks in current value)
function submitRouletteStop() {
  if (isControllerPlayer() || isProducer()) {
    return;
  }

  const round = getRound();
  const roulette = round.roulette;
  if (round.status !== ROUND_STATUSES.ROULETTE || !roulette?.active) {
    return;
  }
  if (!isRoulettePlayerAllowed(roulette, me()?.id)) {
    setBuzzNotice(getSnark("player.roulette.cannotStop", "You cannot stop this pick-a-value."));
    render();
    return;
  }
  if (Array.isArray(roulette.completedPlayerIds) && roulette.completedPlayerIds.includes(me()?.id)) {
    setBuzzNotice(getSnark("player.roulette.alreadyLocked", "You already locked in your value."));
    render();
    return;
  }

  RPC.call("roulette-stop", {}, RPC.Mode.HOST)
    .then((result) => {
      if (result?.ok === false) {
        setBuzzNotice(result.reason || getSnark("player.roulette.stopBlocked", "Pick-a-value stop blocked."));
      } else if (result?.message) {
        setBuzzNotice(result.message);
      } else {
        setBuzzNotice(getSnark("player.roulette.lockedIn", "Pick-a-value locked in."));
      }
      render();
    })
    .catch(() => {
      setBuzzNotice(getSnark("player.roulette.sendFailed", "Could not send pick-a-value stop. Check connection/room."));
      render();
    });
}

// =============================================================================
// Normal-mode buzzer keyboard: WASD/arrows for diamond, QWEASD for grid,
// number keys for list (and as a fallback in every layout / options 7-8).
// The rendered button is the gate, so screw timers, disabled options and
// option limits keep working exactly as they do for pointer input.
// =============================================================================
function handleNormalBuzzerKeydown(event) {
  const code = event?.code;
  if (!code) return;
  if (event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
  if (isEditingControl()) return;
  if (isControllerPlayer() || isProducer() || isAudienceDisplayClient()) return;
  const settings = getSettings();
  if (settings.inputMode !== "buttons") return;
  const self = me();
  if (!self?.id) return;
  // Multi-slot coop uses the per-slot clusters in handleCoopBuzzKeydown.
  if (isCoopMode(settings) && getCoopSlotCount(self.id) > 1) return;
  const option = getNormalOptionForCode(code, normalizeChoiceLayout(settings.choiceLayout), settings.optionCount);
  if (option === null) return;
  // Arrow keys would otherwise scroll the page even when buzzers are closed.
  if (code.startsWith("Arrow")) event.preventDefault();
  let btn = null;
  try {
    const mount = getApp() || app;
    btn = mount?.querySelector(`[data-buzz="${option}"]`) || mount?.querySelector(`[data-coop-buzz="${option}"]`);
  } catch {}
  if (!btn || btn.disabled) return;
  event.preventDefault();
  submitResponse({ option });
}

// =============================================================================
// Coopertition keyboard buzzers. Q/B/P claim control (2P: Q,P. 3P: Q,B,P);
// once a slot owns control, that slot's 6-key cluster (or a top-row number key)
// picks the option. Other slots' keys are gated by the host's control check.
// Text mode still uses Q/B/P to switch the answer-box tab; Bingo/Roadkill/
// DisOrDat use them to buzz that slot directly.
// =============================================================================
function handleCoopBuzzKeydown(event) {
  const code = event?.code;
  if (!code) return;
  // Held keys auto-repeat — one physical press must equal one buzz (the
  // submitResponse spam guard is the backstop, but don't even send repeats).
  if (event.repeat) return;
  if (event.ctrlKey || event.altKey || event.metaKey) return;
  if (isEditingControl()) return;
  if (isControllerPlayer() || isProducer() || isAudienceDisplayClient()) return;
  if (!isCoopMode()) return;
  const self = me();
  if (!self?.id) return;
  const count = getCoopSlotCount(self.id);
  if (count <= 1) return;

  const settings = getSettings();
  const round = getRound();

  // Option pick (buttons mode only): the key must belong to the slot that
  // currently holds this device's control. Checked before Q/B/P so those keys
  // double as options 1/5/2 for their owners once control is held.
  if (settings.inputMode === "buttons" && round.status === ROUND_STATUSES.OPEN) {
    const ctrl = parseCoopScoreKey(round.coopControl);
    if (ctrl && ctrl.deviceId === self.id) {
      const option = getCoopOptionForCode(code, ctrl.slot, settings.optionCount) ?? getNumberKeyOption(code);
      if (option !== null) {
        let btn = null;
        try { btn = (getApp() || app)?.querySelector(`[data-coop-buzz="${option}"]`); } catch {}
        // Swallow disabled/unrendered option keys — falling through to the
        // buzz-in branch here would just produce a "you have control" toast.
        if (!btn || btn.disabled) return;
        event.preventDefault();
        submitResponse({ option, coopSlot: ctrl.slot });
        return;
      }
    }
  }

  if (code !== "KeyQ" && code !== "KeyB" && code !== "KeyP") return;
  const slot = getCoopSlotForCode(code, count);
  if (slot === null || slot === undefined) return;

  if (isBingoMode()) {
    const bState = getBingo();
    if (!bState.active || !bState.cycling) return;
    event.preventDefault();
    submitBingoBuzz(slot);
    return;
  }
  if (isRoadkillMode()) {
    const rk = getRoadkill();
    if (!rk.active || rk.phase !== "playing") return;
    event.preventDefault();
    submitRoadkillBuzz(slot);
    return;
  }
  if (isDisOrDatMode()) {
    const dd = getDisOrDat();
    if (dd.active && dd.phase === "playing" && dd.mode === "allPlayHostPaced") {
      event.preventDefault();
      submitDisOrDatClaim(dd.currentQuestion, slot);
    }
    return;
  }
  if (isFibbageMode()) return;
  if (round.status === ROUND_STATUSES.ROULETTE) return;
  if (settings.inputMode === "text") {
    if (round.status !== ROUND_STATUSES.OPEN) return;
    event.preventDefault();
    coopTextSlot = slot;
    scheduleRender(render);
    try {
      setTimeout(() => document.querySelector("#answer-entry")?.focus(), 60);
    } catch {}
    return;
  }
  if (round.status !== ROUND_STATUSES.OPEN) return;
  event.preventDefault();
  submitResponse({ coopSlot: slot, buzzIn: true });
}

async function submitBingoBuzz(slot = null) {
  if (isControllerPlayer() || isProducer()) return;
  const bState = getBingo();
  if (bState.active && bState.cycling) {
    const scoredList = Array.isArray((bState.scoredTracks || {})[bState.targetIndex])
      ? bState.scoredTracks[bState.targetIndex]
      : [];
    const self = me();
    if (self?.id) {
      const settings = getSettings();
      const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
      let myKey = null;
      if (isCoopMode(settings)) {
        const count = getCoopSlotCount(self.id);
        if (count > 1 && Number.isInteger(slot) && slot >= 0 && slot < count) myKey = getCoopScoreKey(self.id, slot);
        else if (count <= 1) myKey = getCoopScoreKey(self.id, 0);
      } else {
        myKey = getTeamTrackKey(self.id, settings, assignments);
      }
      if (myKey && scoredList.includes(myKey)) {
        setBuzzNotice(getSnark("player.bingo.alreadyScored", "You got it! Cycling continues for everyone else."));
        scheduleRender(render);
        return;
      }
    }
  }
  const payload = { litIndex: bState.currentLitIndex, litSlot: bState.currentLitSlot };
  if (slot !== null && slot !== undefined) payload.coopSlot = slot;
  try {
    const result = await RPC.call("bingo-buzz", payload, RPC.Mode.HOST);
    if (result?.ok === false && result?.reason) setBuzzNotice(result.reason);
    else if (result?.message) setBuzzNotice(result.message);
  } catch { setBuzzNotice(getSnark("player.buzzer.buzzSendFailedShort", "Could not send buzz.")); }
  scheduleRender(render);
}

async function submitRoadkillBuzz(slot = null) {
  if (isControllerPlayer() || isProducer() || isAudienceDisplayClient()) return;
  const rk = getRoadkill();
  if (!rk.active || rk.phase !== "playing") return;
  const self = me();
  if (!self?.id) return;
  const settings = getSettings();
  const assignments = normalizeTeamAssignments(getTeamAssignments(), currentParticipants(), getControllerId());
  let myKey = null;
  if (isCoopMode(settings)) {
    const count = getCoopSlotCount(self.id);
    if (count > 1) {
      if (!Number.isInteger(slot) || slot < 0 || slot >= count) return;
      myKey = getCoopScoreKey(self.id, slot);
    } else {
      myKey = getCoopScoreKey(self.id, 0);
    }
  } else {
    myKey = getTeamTrackKey(self.id, settings, assignments);
  }
  if (myKey && Number(rk.guessed?.[myKey]) === Number(rk.wordSeq)) {
    setBuzzNotice(getSnark("player.roadkill.oneGuess", "One guess per word — wait for the next one."));
    scheduleRender(render);
    return;
  }
  if (myKey && isCoopMode(settings)) noteCoopLocalBuzz(myKey);
  const payload = { wordSeq: Number(rk.wordSeq) || 0 };
  if (slot !== null && slot !== undefined) payload.coopSlot = slot;
  try {
    const result = await RPC.call("roadkill-buzz", payload, RPC.Mode.HOST);
    if (result?.ok === false && result?.reason) setBuzzNotice(result.reason);
    else if (result?.message) setBuzzNotice(result.message);
  } catch { setBuzzNotice(getSnark("player.buzzer.buzzSendFailedShort", "Could not send buzz.")); }
  scheduleRender(render);
}

async function submitDisOrDatClaim(q, slot = null) {
  if (isControllerPlayer() || isProducer()) return;
  try {
    const result = await RPC.call("disordat-claim", { q, coopSlot: slot }, RPC.Mode.HOST);
    if (result?.ok === false && result?.reason) setBuzzNotice(result.reason);
    else if (result?.message) setBuzzNotice(result.message);
  } catch { setBuzzNotice(getSnark("player.disdat.answerSendFailed", "Could not send answer.")); }
  scheduleRender(render);
}

// =============================================================================
// Returns true when the user is focused on an input (to ignore space key)
// =============================================================================
function isEditingControl() {
  const active = document.activeElement;
  if (!active) {
    return false;
  }
  if (!(active instanceof HTMLElement)) {
    return false;
  }

  return Boolean(
    active.closest("[data-setting]") ||
      active.closest("[data-log-input]") ||
      active.closest("[data-coop-input]") ||
      active.closest("[data-teamselect-limit]") ||
      active.id === "answer-entry" ||
      active.id === "correct-answer-entry" ||
      active.id === "coop-group" ||
      active.id === "bingo-word" ||
      active.id === "disordat-dis-label" ||
      active.id === "disordat-dat-label" ||
      active.id === "disordat-timed-seconds" ||
      active.id === "teamselect-limit" ||
      active.id === "fibbage-lie-entry" ||
      active.id === "fibbage-truth" ||
      active.id === "fibbage-lie-time" ||
      active.id === "fibbage-vote-time" ||
      active.id === "fibbage-mult" ||
      active.matches("[data-prejoin-input]") ||
      active.tagName === "INPUT" ||
      active.tagName === "TEXTAREA" ||
      active.tagName === "SELECT" ||
      active.isContentEditable,
  );
}

// =============================================================================
// Pre-join / landing screen — three flows: host, join, or audience display
// =============================================================================
function getSavedPlayerName() {
  try {
    return localStorage.getItem(NAME_KEY) || "";
  } catch {
    return "";
  }
}

function getPrejoinNameDraft() {
  const draft = (getApp() || app)?.querySelector("#prejoin-name")?.value?.trim() || "";
  return draft || getSavedPlayerName();
}

// Render the correct pre-join form (landing / host / join / display)
function renderPrejoinScreen(mode = "landing", error = "") {
  prejoinMode = mode;
  // Ensure the site footer is visible while on the prejoin screens
  try {
    document.querySelector('.site-footer')?.classList.remove('hidden');
  } catch (e) {}
  const savedName = getPrejoinNameDraft();

  let prejoinHtml = "";
  if (mode === "host") {
    const isAlliance = hostPrejoinTeamSetting === "alliance";
    const isShared = hostPrejoinTeamSetting === "shared";
    const isCoop = hostPrejoinCoopSetting === true;
    const isEpisode = hostPrejoinEpisodeEnabled === true;
    prejoinHtml = `
      <main class="prejoin-layout">
        <section class="card prejoin-panel prejoin-panel-host">
          <div class="prejoin-header">
            <button class="prejoin-back" data-prejoin-back type="button">Back</button>
            <div>
              <p class="prejoin-kicker">Host game</p>
              <h1>Set up a room</h1>
              <p class="muted">Create the game, then let players join with the room code.</p>
            </div>
          </div>

          <form class="prejoin-form" data-prejoin-form="host">
            <label>
              Host name
              <input data-prejoin-input id="prejoin-name" type="text" maxlength="32" value="${escapeHtml(savedName)}" placeholder="Your name" />
            </label>

            <label>
              Team setup
              <select data-prejoin-input id="prejoin-team-mode">
                <option value="off" ${!isAlliance && !isShared ? "selected" : ""}>Off (free-for-all)</option>
                <option value="alliance" ${isAlliance ? "selected" : ""}>Alliance mode (individual buzzers + summed team score)</option>
                <option value="shared" ${isShared ? "selected" : ""}>Team mode (shared team buzzer + team score)</option>
              </select>
            </label>

            <label class="prejoin-check">
              <input data-prejoin-input id="prejoin-coop" type="checkbox" ${isCoop ? "checked" : ""} />
              <span>Coopertition mode (up to 3 players per device)</span>
            </label>

            <label class="prejoin-check">
              <input data-prejoin-input id="prejoin-episode" type="checkbox" ${isEpisode ? "checked" : ""} />
              <span>Run an episode (question playlist)</span>
            </label>

            <div class="ep-attach-options">
              <span class="muted">Attached: <strong id="ep-attach-label">none</strong></span>
              <div class="ep-attach-actions">
                <button class="secondary-action" data-ep-attach-btn type="button">Attach JSON file</button>
                <input type="file" id="ep-attach-file" accept="application/json,.json" hidden />
                <button class="secondary-action" data-ep-attach-draft type="button">Use creator draft</button>
                <button class="secondary-action" data-ep-attach-clear type="button">Clear</button>
              </div>
              <div class="ep-attach-actions">
                <input id="ep-attach-code" type="text" maxlength="12" placeholder="Cloud code (ABC123)" ${episodeCloudEnabled ? "" : "disabled"} />
                <button class="secondary-action" data-ep-attach-cloud type="button" ${episodeCloudEnabled ? "" : "disabled"}>Load by code</button>
              </div>
              <p class="muted" id="ep-attach-cloud-hint">${episodeCloudEnabled ? "" : `Cloud codes need the episode server — file or draft still work. <button class="secondary-action" data-ep-attach-cloud-retry type="button">Retry</button>`}</p>
            </div>

            ${error ? `<p class="error-text">${escapeHtml(error)}</p>` : ""}

            <div class="prejoin-actions">
              <button class="primary-action" type="submit">Host Game</button>
              <button class="secondary-action" data-prejoin-switch="producer" type="button">Join as producer Instead</button>
              <button class="secondary-action" data-prejoin-switch="join" type="button">Join Instead</button>
            </div>
          </form>
        </section>
      </main>
    `;
  } else if (mode === "producer") {
    prejoinHtml = `
      <main class="prejoin-layout">
        <section class="card prejoin-panel prejoin-panel-join">
          <div class="prejoin-header">
            <button class="prejoin-back" data-prejoin-back type="button">Back</button>
            <div>
              <p class="prejoin-kicker">Producer game</p>
              <h1>Enter room code &amp; password</h1>
              <p class="muted">Ask the host for the room code and the 5-digit producer password.</p>
            </div>
          </div>

          <form class="prejoin-form" data-prejoin-form="producer">
            <label>
              Your name
              <input data-prejoin-input id="prejoin-name" type="text" maxlength="32" value="${escapeHtml(savedName)}" placeholder="Your name" />
            </label>

            <label>
              Room code
              <input data-prejoin-input id="prejoin-room-code" type="text" maxlength="4" placeholder="XXXX" />
            </label>

            <label>
              Producer password
              <input data-prejoin-input id="prejoin-producer-password" type="text" maxlength="5" placeholder="12345" />
            </label>

            ${error ? `<p class="error-text">${escapeHtml(error)}</p>` : ""}

            <div class="prejoin-actions">
              <button class="primary-action" type="submit">Join as Producer</button>
              <button class="secondary-action" data-prejoin-switch="host" type="button">Host Instead</button>
            </div>
          </form>
        </section>
      </main>
    `;
  } else if (mode === "join") {
    prejoinHtml = `
      <main class="prejoin-layout">
        <section class="card prejoin-panel prejoin-panel-join">
          <div class="prejoin-header">
            <button class="prejoin-back" data-prejoin-back type="button">Back</button>
            <div>
              <p class="prejoin-kicker">Join game</p>
              <h1>Enter the room code</h1>
              <p class="muted">Use the code from the host to connect as a player.</p>
            </div>
          </div>

          <form class="prejoin-form" data-prejoin-form="join">
            <label>
              Player name
              <input data-prejoin-input id="prejoin-name" type="text" maxlength="32" value="${escapeHtml(savedName)}" placeholder="Your name" />
            </label>

            <label>
              Room code
              <input data-prejoin-input id="prejoin-room-code" type="text" maxlength="4" placeholder="XXXX" />
            </label>

            ${error ? `<p class="error-text">${escapeHtml(error)}</p>` : ""}

            <div class="prejoin-actions">
              <button class="primary-action" type="submit">Join Game</button>
              <button class="secondary-action" data-prejoin-switch="host" type="button">Host Instead</button>
            </div>
          </form>
        </section>
      </main>
    `;
  } else if (mode === "display") {
    prejoinHtml = `
      <main class="prejoin-layout">
        <section class="card prejoin-panel prejoin-panel-display">
          <div class="prejoin-header">
            <button class="prejoin-back" data-prejoin-back type="button">Back</button>
            <div>
              <p class="prejoin-kicker">Audience display</p>
              <h1>Open the display screen</h1>
              <p class="muted">Enter the room code for the show screen you want to project.</p>
            </div>
          </div>

          <form class="prejoin-form" data-prejoin-form="display">
            <label>
              Room code
              <input data-prejoin-input id="prejoin-room-code" type="text" maxlength="4" placeholder="XXXX" />
            </label>

            ${error ? `<p class="error-text">${escapeHtml(error)}</p>` : ""}

            <div class="prejoin-actions">
              <button class="primary-action" type="submit">Open Display</button>
              <button class="secondary-action" data-prejoin-switch="tablet_timer" type="button">Timer Display Instead</button>
              <button class="secondary-action" data-prejoin-switch="landing" type="button">Back</button>
            </div>
          </form>
        </section>
      </main>
    `;
  } else if (mode === "tablet_timer") {
    prejoinHtml = `
      <main class="prejoin-layout">
        <section class="card prejoin-panel prejoin-panel-display">
          <div class="prejoin-header">
            <button class="prejoin-back" data-prejoin-back type="button">Back</button>
            <div>
              <p class="prejoin-kicker">Tablet Timer Display</p>
              <h1>Open the timer display</h1>
              <p class="muted">Enter the room code to show a full-screen timer with buzz count.</p>
            </div>
          </div>

          <form class="prejoin-form" data-prejoin-form="tablet_timer">
            <label>
              Room code
              <input data-prejoin-input id="prejoin-room-code" type="text" maxlength="4" placeholder="XXXX" />
            </label>

            ${error ? `<p class="error-text">${escapeHtml(error)}</p>` : ""}

            <div class="prejoin-actions">
              <button class="primary-action" type="submit">Open Timer Display</button>
              <button class="secondary-action" data-prejoin-switch="display" type="button">Display Instead</button>
              <button class="secondary-action" data-prejoin-switch="landing" type="button">Back</button>
            </div>
          </form>
        </section>
      </main>
    `;
  } else if (mode === "reviewer") {
    prejoinHtml = renderReviewerScreen(error);
  } else {
    prejoinHtml = `
      <main class="prejoin-layout">
        <section class="card prejoin-landing">
          <div class="prejoin-hero">
            <p class="prejoin-kicker">Instant Buzzers</p>
            <h1>Pick how you want to start</h1>
            <p class="muted">Host a new room or jump into an existing one with a code.</p>
          </div>

          ${error ? `<p class="error-text">${escapeHtml(error)}</p>` : ""}

          <div class="prejoin-choice-grid">
            <button class="prejoin-choice" data-prejoin-open="host" type="button">
              <span class="prejoin-choice-label">Host game</span>
              <span class="muted">Create a new room and control the round.</span>
            </button>
            <button class="prejoin-choice" data-prejoin-open="join" type="button">
              <span class="prejoin-choice-label">Join game</span>
              <span class="muted">Enter a room code and play.</span>
            </button>
            <button class="prejoin-choice" data-prejoin-open="display" type="button">
              <span class="prejoin-choice-label">Audience display</span>
              <span class="muted">Show the live buzzer board beside a slide deck.</span>
            </button>
            <button class="prejoin-choice" data-prejoin-open="creator" type="button">
              <span class="prejoin-choice-label">Episode creator</span>
              <span class="muted">Build a question playlist to run when hosting.</span>
            </button>
            <button class="prejoin-choice" data-prejoin-open="reviewer" type="button">
              <span class="prejoin-choice-label">Review results</span>
              <span class="muted">Open a saved game file or cloud code.</span>
            </button>
          </div>
        </section>
      </main>
    `;
  }
  if (mode === "creator") {
    ensureEpisodeDraft();
    const creatorCheck = epValidateEpisode(episodeDraft);
    prejoinHtml = renderCreatorScreen({
      ep: episodeDraft,
      selectedId: creatorSelectedId,
      errors: creatorCheck.errors,
      importErrors: creatorImportErrors,
      cloudEnabled: episodeCloudEnabled,
      cloud: cloudView,
      cloudError: episodeCloudError,
      esc: escapeHtml,
    });
  }
  const mount = getApp() || app;
  const prejoinKey = `prejoin-${mode}` + (error ? "-error" : "");
  if (!transitionMount(mount, prejoinHtml, prejoinKey)) mount.innerHTML = prejoinHtml;

  // Pre-join form submit + room-code uppercasing are handled via delegated handlers in bindEvents()
}

// =============================================================================
// Claim producer status by sending the password to the host via RPC
// =============================================================================
async function claimProducer(password, maxRetries = 15) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      const result = await RPC.call("claim-producer", { password }, RPC.Mode.HOST);
      if (result?.ok) return true;
    } catch {
      // host may not be ready yet
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

// =============================================================================
// Game launch — insert coin into PlayroomKit, register RPC handlers, start loops
// =============================================================================
async function launchGame({ playerName, roomCode, clientMode: nextClientMode = "player", producerPassword: joinProducerPassword }) {
  if (gameLaunched) {
    return;
  }

  clientMode = nextClientMode;

  // Clear any stale room code from the URL hash. PlayroomKit always prioritises
  // the hash "r" parameter over the roomCode option, so a leftover hash from a
  // previous session would make it attempt to join the old room instead of
  // creating a new one (host flow) or joining the intended room (join flow).
  history.replaceState(null, "", window.location.pathname + window.location.search);

  try {
    const insertCoinOptions = {
      skipLobby: true,
      maxPlayersPerRoom: 42,
    };
    if (clientMode === "display" || clientMode === "tablet_timer") {
      insertCoinOptions.clientMode = "display";
    }
    if (roomCode) {
      insertCoinOptions.roomCode = roomCode;
    }
    await insertCoin(insertCoinOptions);
  } catch {
    renderPrejoinScreen(prejoinMode, "Could not connect to Playroom. Try again.");
    return;
  }

  gameLaunched = true;

  // Hide the site footer once the game launches
  try {
    document.querySelector('.site-footer')?.classList.add('hidden');
  } catch (e) {}

  me().setState("displayName", String(playerName || "").trim().slice(0, 32), true);
  me().setState("clientMode", clientMode, true);
  if (clientMode === "display" || clientMode === "tablet_timer") {
    me().setState("isAudienceDisplay", true, true);
  }
  // Stable device identity for rejoin continuity (players only — audience
  // screens hold no per-device state). Broadcasts just the hash (safe);
  // the raw key goes only to the host via link-device, and is re-sent once
  // a few seconds later to cover a host handover mid-login.
  try {
    if (!isAudienceDisplayClient()) {
      const deviceKey = getOrCreateDeviceKey();
      try { me().setState("deviceHash", hashDeviceKey(deviceKey), true); } catch {}
      const sendLink = () => {
        try {
          const p = RPC.call("link-device", { key: deviceKey }, RPC.Mode.HOST);
          if (p && typeof p.catch === "function") p.catch(() => {});
        } catch {}
      };
      sendLink();
      setTimeout(sendLink, 3000);
    }
  } catch {}

  RPC.register("buzz", async (payload, senderPlayer) => {
    if (!isHost()) {
      return { ok: false, reason: "Not host" };
    }
    return hostHandleBuzz(senderPlayer, payload);
  });

  RPC.register("roulette-stop", async (_payload, senderPlayer) => {
    if (!isHost()) {
      return { ok: false, reason: "Not host" };
    }

    const round = getRound();
    const roulette = round.roulette;
    if (round.status !== ROUND_STATUSES.ROULETTE || !roulette?.active) {
      return { ok: false, reason: getSnark("player.roulette.notActive", "Pick-a-value is not active.") };
    }
    if (!isRoulettePlayerAllowed(roulette, senderPlayer.id)) {
      return { ok: false, reason: getSnark("player.roulette.cannotStop", "You cannot stop this pick-a-value.") };
    }
    if (Array.isArray(roulette.completedPlayerIds) && roulette.completedPlayerIds.includes(senderPlayer.id)) {
      return { ok: false, reason: getSnark("player.roulette.alreadyLockedShort", "You already locked in.") };
    }

    const frame = getRouletteFrame(roulette);
    let selName = getPlayerName(senderPlayer);
    if (isCoopMode()) {
      const repKey = getRouletteRepKeyForDevice(roulette, senderPlayer.id);
      const repSlot = parseCoopScoreKey(repKey)?.slot ?? 0;
      selName = `${getCoopGroupName(senderPlayer.id, selName)} — ${getCoopSlotName(senderPlayer.id, repSlot)}`;
    }
    const nextSelections = {
      ...(roulette.selections || {}),
      [senderPlayer.id]: {
        playerId: senderPlayer.id,
        playerName: selName,
        value: frame.value,
        label: frame.label,
        tick: frame.tick,
        stoppedAt: now(),
      },
    };
    const nextCompleted = Array.isArray(roulette.completedPlayerIds)
      ? [...roulette.completedPlayerIds, senderPlayer.id]
      : [senderPlayer.id];

    setState(
      "round",
      {
        ...round,
        roulette: {
          ...roulette,
          selections: nextSelections,
          completedPlayerIds: nextCompleted,
        },
      },
      true,
    );

    if (maybeFinalizeRoulettePhase()) {
      return { ok: true, message: getSnark("player.roulette.lockedValue", `${getPlayerName(senderPlayer)} locked in ${frame.value}.`, { player: getPlayerName(senderPlayer), value: frame.value }) };
    }

    render();
    return { ok: true, message: getSnark("player.roulette.lockedValue", `${getPlayerName(senderPlayer)} locked in ${frame.value}.`, { player: getPlayerName(senderPlayer), value: frame.value }) };
  });

  RPC.register("bingo-buzz", async (payload, senderPlayer) => {
    if (!isHost()) return { ok: false, reason: "Not host" };
    return handleBingoBuzz(senderPlayer, payload);
  });

  RPC.register("roadkill-buzz", async (payload, senderPlayer) => {
    if (!isHost()) return { ok: false, reason: "Not host" };
    return handleRoadkillBuzz(senderPlayer, payload);
  });

  RPC.register("disordat-answer", async (payload, senderPlayer) => {
    if (!isHost()) return { ok: false, reason: "Not host" };
    return handleDisOrDatAnswer(senderPlayer, payload);
  });

  RPC.register("fourway-answer", async (payload, senderPlayer) => {
    if (!isHost()) return { ok: false, reason: "Not host" };
    return handleFourwayAnswer(senderPlayer, payload);
  });

  RPC.register("fourway-submit", async (payload, senderPlayer) => {
    if (!isHost()) return { ok: false, reason: "Not host" };
    return handleFourwayAnswer(senderPlayer, { ...payload, submitted: true });
  });

  RPC.register("select-team", async (payload, senderPlayer) => {
    if (!isHost()) {
      return { ok: false, reason: "Not host" };
    }
    const teamColor = payload?.teamColor ? String(payload.teamColor) : "";
    return handleSelectTeam(senderPlayer, teamColor || null);
  });

  RPC.register("coop-roster", async (payload, senderPlayer) => {
    if (!isHost()) {
      return { ok: false, reason: "Not host" };
    }
    return handleCoopRoster(senderPlayer, payload);
  });

  // Stable device identity: links the sender's authenticated pid to their
  // device hash so a rejoin under a rotated pid migrates home. The raw key
  // never enters readable state — only its hash is stored.
  RPC.register("link-device", async (payload, senderPlayer) => {
    if (!isHost()) {
      return { ok: false, reason: "Not host" };
    }
    const pid = senderPlayer?.id;
    const raw = payload?.key;
    if (typeof pid !== "string" || !pid) return { ok: false, reason: "No sender." };
    if (typeof raw !== "string" || raw.length < 1 || raw.length > 256) {
      return { ok: false, reason: "Bad key." };
    }
    try {
      const links = { ...getDeviceLinks() };
      links[pid] = hashDeviceKey(raw);
      // Cap the map: drop oldest entries for departed pids first.
      const ids = Object.keys(links);
      if (ids.length > DEVICE_LINKS_CAP) {
        let liveIds = new Set();
        try { liveIds = new Set(currentParticipants().map((p) => p.id)); } catch {}
        const keep = {};
        let dropped = 0;
        for (const id of ids) {
          if (ids.length - dropped <= DEVICE_LINKS_CAP) {
            keep[id] = links[id];
            continue;
          }
          if (liveIds.has(id)) {
            keep[id] = links[id];
          } else {
            dropped++;
          }
        }
        setState("deviceLinks", keep, true);
      } else {
        setState("deviceLinks", links, true);
      }
      return { ok: true };
    } catch {
      return { ok: false, reason: "Link failed." };
    }
  });

  RPC.register("disordat-claim", async (payload, senderPlayer) => {
    if (!isHost()) {
      return { ok: false, reason: "Not host" };
    }
    return handleDisOrDatClaim(senderPlayer, payload);
  });

  RPC.register("screw", async (payload, senderPlayer) => {
    if (!isHost()) {
      return { ok: false, reason: "Not host" };
    }
    const round = getRound();
    // Screwer (or producer) cancels their own pending screw.
    if (payload?.cancel === true) {
      if (!round.screw?.active) {
        return { ok: false, reason: getSnark("player.screw.noScrewInProgress", "No screw in progress") };
      }
      const producerIds = getSafeState("producerIds", []);
      const isSenderProducer = Array.isArray(producerIds) && producerIds.includes(senderPlayer?.id);
      if (senderPlayer?.id !== round.screw?.screwerId && !isSenderProducer) {
        return { ok: false, reason: "Only the screwer can cancel." };
      }
      return cancelScrew();
    }

    // All-screw initiation
    if (payload?.all === true) {
      return initiateAllScrew(senderPlayer.id);
    }

    const screweeId = payload?.screweeId;

    // If screweeId is null, player is initiating a screw (first step)
    if (screweeId === null || screweeId === undefined) {
      return initiateScrew(senderPlayer.id);
    }

    // Otherwise, they're selecting a screwee — only the screwer (or a
    // producer) may pick the victim.
    if (!round.screw?.active) {
      return { ok: false, reason: getSnark("player.screw.noScrewInProgress", "No screw in progress") };
    }
    const producerIds = getSafeState("producerIds", []);
    const isSenderProducer = Array.isArray(producerIds) && producerIds.includes(senderPlayer?.id);
    if (senderPlayer?.id !== round.screw?.screwerId && !isSenderProducer) {
      return { ok: false, reason: "Only the screwer can pick a victim." };
    }
    return selectScrewee(screweeId);
  });

  RPC.register("fibbage-lie", async (payload, senderPlayer) => {
    if (!isHost()) return { ok: false, reason: "Not host" };
    return handleFibbageLie(senderPlayer, payload);
  });
  RPC.register("fibbage-vote", async (payload, senderPlayer) => {
    if (!isHost()) return { ok: false, reason: "Not host" };
    return handleFibbageVote(senderPlayer, payload);
  });

  RPC.register("quixort-place", async (payload, senderPlayer) => {
    if (!isHost()) return { ok: false, reason: "Not host" };
    return handleQuixortPlace(senderPlayer, payload);
  });

  RPC.register("claim-producer", async (payload, senderPlayer) => {
    if (!isHost()) {
      return { ok: false, reason: "Not host" };
    }
    const storedPassword = getHostProducerPassword();
    if (!/^\d{5}$/.test(storedPassword || "")) {
      return { ok: false, reason: "Invalid producer password." };
    }
    if (payload?.password === storedPassword) {
      const current = getSafeState("producerIds", []);
      if (!Array.isArray(current) || !current.includes(senderPlayer.id)) {
        setState("producerIds", Array.isArray(current) ? [...current, senderPlayer.id] : [senderPlayer.id], true);
        render();
      }
      return { ok: true };
    }
    return { ok: false, reason: "Invalid producer password." };
  });

  // Producer actions RPC — relays producer UI actions through the host
  const HOST_ACTIONS = {
    openBuzzers, closeBuzzers, pauseBuzzers, resumeBuzzers, resetRound, resetScrews,
    startRoulettePhase, startScrewTimer, closeScrewMode, cancelScrew,
    initiateScrew, selectScrewee,
    startBingo, endBingo, setBingoTarget, startBingoCycling, stopBingoCycling,
    setHostSetting, toggleBuzzerOption, togglePlayerBuzzer, toggleCoopSlot,
    setPlayerTeam, randomizeTeams,
    openTeamSelect, closeTeamSelect, setTeamSelectLocked, setTeamSelectTeams, setTeamSelectLimit,
    updateScoresForLogEntry, resolveLogEntryWithForcedDelta,
    setCorrectAnswerValue, clearCorrectAnswerValue, toggleCorrectOption,
    adjustPlayerScore, resetPlayerScore, resetAllScores, setCustomPlayerName,
    kickPlayer, unkickPlayer, setPlayerScrewBlocked, refundPlayerScrew,
    setQuixortItem, setQuixortTrashItem, setQuixortMultiplier, setQuixortBlockSec,
    startQuixort, endQuixort, resetQuixort, exitQuixort,
    startAnalyticsSpotlight, endAnalyticsSpotlight,
    attachEpisode, episodeRunLoad, episodeRunStep, episodeRunLetter, episodeRunEnd,
  };
  RPC.register("producer-action", async (payload, senderPlayer) => {
    if (!isHost()) return { ok: false };
    const producerIds = getSafeState("producerIds", []);
    if (!senderPlayer?.id || !Array.isArray(producerIds) || !producerIds.includes(senderPlayer.id)) {
      return { ok: false, reason: "Not producer." };
    }
    const { fn, args } = payload || {};
    if (HOST_ACTIONS[fn]) {
      HOST_ACTIONS[fn](...(args || []));
      render();
      return { ok: true };
    }
    return { ok: false, reason: "Unknown action" };
  });

  ensureHostInit();

  if (joinProducerPassword) {
    claimProducer(joinProducerPassword).then((ok) => {
      if (!ok) {
        setBuzzNotice("Could not verify producer password.");
      }
      render();
    });
  }
  // Ensure delegated listeners are bound once before first render
  bindEvents();
  renderImmediate(render);
  // Re-render 0.25s after login: displayName/controllerId can lag the first
  // render, leaving the host with a wrong top-right name and a player buzzer.
  // Same-key remount is a plain innerHTML swap (no transition flash).
  setTimeout(() => {
    try { scheduleRender(render); } catch {}
  }, 250);
  startRouletteAnimationLoop();
  // Roadkill stream driver: host-only work inside; 100 ms keeps the 800 ms
  // word cadence sharp without a fat 1 s tick.
  setInterval(() => {
    try { roadkillHostTick(); } catch (e) { console.warn("[roadkill] tick failed", e); }
  }, 100);

  setInterval(() => {
    try { ensureHostInit(); } catch (e) { console.warn("[hostInit] failed", e); }
    try { hostTick(); } catch (e) { console.warn("[hostTick] failed", e); }
    const signature = getUiSignature();
    if (signature !== lastUiSignature) {
      scheduleRender(render);
      return;
    }
    try { updateTimerDisplays(); } catch (e) { console.warn("[timer] patch failed", e); }
  }, 1000);

  // init audience join tracker to avoid spurious 1s refresh on first poll
  try { lastAudienceParticipantCount = currentParticipants().length; } catch {}
  // Audience/tablet polling — signature-aware so it doesn't thrash transitions
  // Smooth timer handles live clock via rAF patchText; we only full-render when state changes
  setInterval(() => {
    if (!isAudienceDisplayClient()) return;
    if (isFibbageMode() && getFibbage().revealed?.singleIdx !== null) return;
    const sig = getUiSignature();
    if (sig !== lastUiSignature) {
      scheduleRender(render);
      // Refresh audience 1s after a player joins (displayName/state may arrive slightly after participant appears)
      try {
        const curCount = currentParticipants().length;
        if (curCount > lastAudienceParticipantCount) {
          clearTimeout(audienceJoinRefreshTimeout);
          audienceJoinRefreshTimeout = setTimeout(() => {
            try { scheduleRender(render); } catch {}
          }, 1000);
        }
        lastAudienceParticipantCount = curCount;
      } catch {}
    } else {
      // still keep timers crisp for audience even if smooth timer hasn't ticked yet
      try { updateTimerDisplays(); } catch {}
      try { lastAudienceParticipantCount = currentParticipants().length; } catch {}
    }
  }, 250);

  // Bingo mode re-render — only fires when the bingo state actually changes
  setInterval(() => {
    if (!isBingoMode()) return;
    const b = getBingo();
    const key = `${b.active}|${b.cycling}|${b.currentLitIndex}|${b.currentLitSlot}|${b.targetIndex}|${JSON.stringify(b.items)}|${JSON.stringify(b.itemStates)}|${JSON.stringify(b.playerItems || {})}|${JSON.stringify(b.collectedCounts || {})}|${JSON.stringify(b.coopLockout || {})}|${JSON.stringify(b.scoredTracks || {})}|${b.winner || ""}`;
    if (key === lastBingoRenderKey) return;
    lastBingoRenderKey = key;
    scheduleRender(render);
  }, BINGO_RENDER_INTERVAL_MS);

  // Roadkill mode re-render — the 800 ms word stream needs a tighter poll than
  // the 1 s signature tick (players included; audience has its own 250 ms one).
  setInterval(() => {
    if (!isRoadkillMode()) return;
    const rk = getRoadkill();
    const key = `${rk.active}|${rk.phase}|${rk.pairIndex}|${rk.wordIndex}|${rk.wordSeq}|${rk.paused}|${rk.revealAnswer || ""}|${rk.outcome?.ts || ""}|${rk.correctKey || ""}|${JSON.stringify(rk.guessed || {})}`;
    if (key === lastRoadkillRenderKey) return;
    lastRoadkillRenderKey = key;
    scheduleRender(render);
  }, ROADKILL_RENDER_INTERVAL_MS);
}

// =============================================================================
// PWA update handling — with autoUpdate a new SW installs + activates silently,
// but the open tab keeps running the old JS/CSS until it reloads. Nudge the
// user with a toast instead of letting the screen go stale, and poll hourly so
// long-open tabs (audience displays) discover updates mid-event. Never
// force-reload: a live game must not reboot mid-round.
// Build-only (the SW exists solely in `vite build` output); fully guarded so
// the node test harness and `vite dev` no-op.
// =============================================================================
function registerServiceWorker() {
  try {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    if (!import.meta.env?.PROD) return;
    import("virtual:pwa-register").then(({ registerSW }) => {
      try {
        registerSW({
          immediate: true,
          onRegisteredSW(_swUrl, registration) {
            try {
              if (!registration) return;
              setInterval(() => {
                try { registration.update(); } catch {}
              }, 60 * 60 * 1000);
            } catch {}
          },
          onRegisterError(e) {
            try { console.warn("[pwa] SW registration failed", e); } catch {}
          },
        });
      } catch {}
      // The first controllerchange is the initial install taking control (no
      // toast); every later one means an update activated under this tab.
      try {
        let firstChange = true;
        navigator.serviceWorker.addEventListener("controllerchange", () => {
          try {
            if (!firstChange) {
              showToast("Update available — refresh to get the latest version.", { ttlMs: 12000, variant: "info" });
            }
            firstChange = false;
          } catch {}
        });
      } catch {}
    }).catch(() => {});
  } catch {}
}

// =============================================================================
// Entry point — show the landing screen
// =============================================================================
function boot() {
  // Register the PWA service worker (build-only no-op elsewhere)
  try { registerServiceWorker(); } catch (e) { console.warn("[boot] SW registration failed", e); }
  // Bind delegated handlers once before any screen renders (prejoin needs them too)
  try { bindEvents(); } catch (e) { console.warn("[boot] bindEvents failed", e); }
  // Feature 3: smooth rAF timer (display/tablet + player OPEN; audience/tablet reuse same timers)
  try {
    startSmoothTimer([
      { getCs: () => { const r=getRound(); const s=getSettings(); return getTimeLeftCs(r,s); }, selector: "[data-live-time-left]", isUrgent: (cs) => { const r=getRound(); return cs <= 500 && cs > 0 && r?.status === ROUND_STATUSES.OPEN; } },
      // audience main timer mirrors live timer, but shows SCREW when screw active without timer
      { getCs: () => { const r=getRound(); if (r.screw?.active && getScrewTimerMs(r)==null) return null; const s=getSettings(); return getTimeLeftCs(r,s); }, selector: "[data-audience-time-left]", isUrgent: (cs) => { const r=getRound(); return cs <= 500 && cs > 0 && (r?.status === ROUND_STATUSES.OPEN || r?.screw?.active); } },
      // tablet main timer: screw overrides live, otherwise live; SCREW shows static text
      { getCs: () => { const r=getRound(); if (r.screw?.active && getScrewTimerMs(r)==null) return null; const ms=getScrewTimerMs(r); if (ms!=null) return Math.ceil(ms/10); const s=getSettings(); return getTimeLeftCs(r,s); }, selector: "[data-tablet-time-left]", isUrgent: (cs) => { const r=getRound(); return cs <= 500 && cs > 0 && (r?.status === ROUND_STATUSES.OPEN || r?.screw?.active); } },
      { getCs: () => getDisOrDatTimeLeftCs(getDisOrDat()), selector: "[data-disordat-time-left]", isUrgent: (cs) => cs <= 500 && cs > 0 },
      { getCs: () => { const fb=getFibbage(); return fb.phase==="lying"?getFibbageLieTimeLeftCs(fb): fb.phase==="voting"?getFibbageVoteTimeLeftCs(fb): null; }, selector: "[data-fibbage-time-left]", isUrgent: (cs) => cs <= 500 && cs > 0 },
      { getCs: () => { const r=getRound(); const ms=getScrewTimerMs(r); return ms!=null? Math.ceil(ms/10): null; }, selector: "[data-screw-timer]", isUrgent: (cs) => { const r=getRound(); return r?.screw?.active && cs > 0; } },
    ]);
  } catch (e) { console.warn("[boot] smooth timer failed", e); }
  renderPrejoinScreen();
  probeRankBadges();
  probeCoopChars();
  try { ensureRosterFlashLayer(); } catch (e) { console.warn("[boot] roster flash layer failed", e); }
}


boot();

// Test seam for test-harness/run.mjs churn tests (no production use):
// exposes ensureHostInit so flicker/leave/empty-snapshot cases can drive it
// deterministically instead of waiting on the 1s interval.
try {
  globalThis.__BUZZER_TEST__ = globalThis.__BUZZER_TEST__ || {};
  Object.assign(globalThis.__BUZZER_TEST__, {
    ensureHostInit,
    migrateDeviceState,
    reconcileDeviceLinks,
    hashDeviceKey,
    resetPruneTracking: () => {
      departedPresenceCounts.clear();
      lastPruneRosterSize = null;
    },
    pruneGraceTicks: HOST_PRUNE_GRACE_TICKS,
    retainTicks: HOST_RETAIN_TICKS,
    hostTick,
    renderNow: () => { render(); },
    // Keyboard mapping seams (pure functions, no DOM/RPC).
    getDiamondOptionForCode,
    getGridOptionForCode,
    getNumberKeyOption,
    getCoopOptionForCode,
    getNormalOptionForCode,
    getCoopSlotForCode,
    renderNormalKeyLegend,
    renderCoopKeyLegend,
    getTimeLeftCs,
    normalizeTimeOpen,
    setFibbageLieTime,
    setFibbageVoteTime,
    normalizeFibbageLieTime,
    normalizeFibbageTime,
    normalizeQuixortBlockSec,
    getFibbageLieTimeLeftCs,
    getFibbageVoteTimeLeftCs,
    getDisOrDatTimeLeftCs,
    getDisOrDatTimedSeconds,
    isDisOrDatBonusEligible,
    getQuixortRunTimeLeftCs,
    getCoopCharMoodForKey,
    getCoopCharHtml,
    getRosterFlashCount: () => rosterFlashCount,
    getCoopFaceKey,
    isFreshCoopFace,
    resetCoopFaceSeen: () => { coopFaceSeen.clear(); coopFaceHeld.clear(); },
    setCoopCharArt: (charNum, state, url, frames = 0) => {
      const n = Number(charNum);
      if (!coopCharUrls[n]) return;
      coopCharUrls[n][state] = url;
      if (coopCharFrames[n] && (state === "buzz" || state === "correct" || state === "wrong")) {
        coopCharFrames[n][state] = Number(frames) || 0;
      }
    },
    getCurrentRoundBuzzMap,
    noteCoopLocalBuzz,
    computeResultsReview,
    resolveReviewerName,
    reviewerEntryCorrect,
    reviewerEntryAttempted,
    reviewerQuestionLabel,
    buildResultsPayload,
    normalizeResultFileFn,
    validateResultFileFn,
    parseReviewerText,
    renderReviewerScreen,
    loadReviewerByCode,
    downloadReviewerJson,
    reviewerDownloadFileName,
    // Roadkill test seams (host-only actions + RPC handler + setup builder).
    buildRoadkillSetup,
    getRoadkill,
    startRoadkill,
    endRoadkill,
    roadkillHostTick,
    advanceRoadkillWord,
    pauseRoadkill,
    resumeRoadkill,
    revealRoadkillAnswer,
    nextRoadkillStage,
    handleRoadkillBuzz,
    roadkillStageState,
    renderRoadkillPlayerPanel,
    // Four-Way test seams
    getFourway,
    startFourway,
    setFourwayTimedSeconds,
    fourwayRoundPoints,
    fourwayMissedRoundPoints,
    getFourwayTrackRound,
    getFourwayLocalSelection,
    setFourwayLocalSelection,
    clearFourwayLocalSelection,
    revealFourwayRound,
    nextFourwayQuestion,
    finalizeFourway,
    resetFourway,
    exitFourway,
    handleFourwayTick,
    handleFourwayAnswer,
    renderFourwayPlayerPanel,
    renderFourwayAudienceDisplay,
    renderFourwayHostPanel,
  });
} catch {}
