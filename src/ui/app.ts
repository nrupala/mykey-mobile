// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.
//
// Copyright (c) 2026 2351485 ALBERTA INC.

/** The whole user interface: plain DOM, no framework. Design
 * rules (the product's simplicity doctrine): one obvious next
 * action per screen, plain words, big touch targets, every secret
 * rendered through textContent (never innerHTML), full keyboard
 * and screen-reader semantics. */

import { BRAND, DEVICE_SLOT_ID, VAULT_FILENAME } from "../brand.js";
import {
  BackupRefusedError,
  exportPackage,
  importPackageWithDevice,
  importPackageWithRecovery,
  inspectPackage,
  type ExportPackageResult,
} from "../vault/backup.js";
import {
  DeviceIdentity,
  PairingTargetIdentity,
  verifyDeviceCard,
} from "../vault/device.js";
import {
  pairingBlockReason,
  validateScopes,
  verifyPairingPayload,
  type PairingRecord,
  type PairingScope,
  type PairingType,
} from "../vault/pairings.js";
import {
  b64decode,
  b64encode,
  nowSeconds,
  randomBytes,
  utf8Decode,
  utf8Encode,
} from "../vault/encoding.js";
import {
  classifyImport,
  exportCsv,
  EXPORT_FILENAME,
  genericMapEntries,
  parseImportCsv,
  rowsFromCsv,
  type ConflictPolicy,
  type GenericMapping,
  type ImportRecord,
} from "../vault/csvio.js";
import {
  rotationDueCount,
  rotationLine,
  rotationReport,
  rotationStatus,
} from "../vault/rotation.js";
import { store, type AppSettings } from "../vault/store.js";
import { chooseTheme, currentThemeChoice } from "./appearance.js";
import {
  aboutInfo,
  FAQ_MARKDOWN,
  HELP_MARKDOWN,
  licenceSlotLines,
} from "./help.js";
import { renderMarkdown } from "./markdown.js";
import {
  CHAKRA_SPECTRUM,
  DEVICE_DARK,
  DEVICE_LIGHT,
  THEMES,
  THEME_ORDER,
} from "./themes.js";
import { totpNow, totpSecondsRemaining } from "../vault/totp.js";
import {
  VaultSession,
  WrongPasswordError,
  generatePassword,
  type VaultEntry,
} from "../vault/vault.js";
import {
  biometricAvailable,
  fetchDeviceWrapKey,
  isNativeApp,
  removeDeviceWrapKey,
  storeDeviceWrapKey,
} from "../platform/biometric.js";
import {
  chooseSyncFolder,
  exportFile,
  pickFile,
  syncFolderPull,
  syncFolderPush,
  syncFolderSupported,
} from "../platform/filesync.js";
import {
  clampClipboardClearSeconds,
  clipboardGuard,
} from "../platform/clipboard.js";
import { verifyToken } from "../vault/licence.js";
import { buyLicence, tipJar } from "../platform/purchase.js";
import { digestHex, HomeCopyService } from "../vault/homecopy.js";
import { getHomeCopyAdapter } from "../platform/homecopy.js";
import {
  clearPasskeyWarmIndex,
  completePasskeyRequest,
  failPasskeyRequest,
  getPendingPasskeyRequest,
  setPasskeyWarmIndex,
  type PendingPasskeyRequest,
} from "../platform/passkey.js";
import {
  b64urlEncode,
  checkCloneRegression,
  createCredential,
  getAssertion,
  updateHighWater,
} from "../vault/passkey.js";
import {
  chooserLabel,
  classifyAppMatch,
  groupEntriesForTarget,
  targetName,
} from "../vault/autofill.js";
import {
  acknowledgeAutofillSave,
  autofillServiceState,
  cancelAutofillRequest,
  completeAutofillFill,
  onAutofillRequest,
  openAutofillSettings,
  pendingAutofillRequest,
  pendingAutofillSaveValues,
  reportAutofillSession,
  type PendingAutofill,
} from "../platform/autofill.js";

// ------------------------------------------------------------------
// Tiny DOM helpers
// ------------------------------------------------------------------

type Child = Node | string | null | undefined | false;

/** Create a DOM element with attributes and children; null, undefined, and false children are skipped. */
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") node.className = v;
    else if (k.startsWith("aria-") || k === "role" || k === "id" || k === "type" ||
             k === "name" || k === "value" || k === "autocomplete" || k === "inputmode" ||
             k === "placeholder" || k === "for" || k === "href") {
      node.setAttribute(k, v);
    } else node.setAttribute(k, v);
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

function button(
  label: string,
  onClick: (ev: Event) => void | Promise<void>,
  variant: "primary" | "plain" | "danger" = "plain",
): HTMLButtonElement {
  const b = el("button", { type: "button", class: `btn btn-${variant}` }, label);
  b.addEventListener("click", (ev) => {
    void Promise.resolve(onClick(ev)).catch(showFatal);
  });
  return b;
}

function field(
  labelText: string,
  input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  hint?: string,
): HTMLElement {
  const id = `f-${Math.random().toString(36).slice(2, 9)}`;
  input.id = id;
  const wrap = el("div", { class: "field" });
  const lab = el("label", { for: id }, labelText);
  wrap.append(lab, input);
  if (hint) wrap.append(el("p", { class: "hint", id: `${id}-hint` }, hint));
  return wrap;
}

function input(attrs: Record<string, string> = {}): HTMLInputElement {
  return el("input", { class: "text-input", ...attrs });
}

function showFatal(err: unknown): void {
  console.error(err);
  const main = document.querySelector("main")!;
  const alert = el(
    "div",
    { class: "alert alert-error", role: "alert" },
    err instanceof Error ? err.message : "Something went wrong.",
  );
  main.prepend(alert);
  alert.scrollIntoView();
}

function errorText(err: unknown): string {
  if (err instanceof WrongPasswordError) return err.message;
  if (err instanceof BackupRefusedError) return err.message;
  if (err instanceof Error) return err.message;
  return "Something went wrong. Please try again.";
}

// ------------------------------------------------------------------
// App state
// ------------------------------------------------------------------

interface AppState {
  settings: AppSettings;
  storedBytes: Uint8Array | null;
  session: VaultSession | null;
  syncHandle: FileSystemDirectoryHandle | null;
  /** Pairing target the sync folder is tied to (blob wave). When
   *  set, folder saves/loads are allowed only while that pairing
   *  is active with the matching permission. */
  syncTargetId: string | null;
  autoLockTimer: number | null;
  totpTimer: number | null;
  /** Vault home (homecopy wave): set at boot when the copy
   * inside the app and the copy in the home folder both moved
   * since they last agreed. The user unlocks the copy they
   * trust; the other is preserved as a dated file, never
   * deleted, and the conflict is settled at entry. */
  homeConflict: {
    cacheBytes: Uint8Array;
    homeBytes: Uint8Array;
    folderName: string;
  } | null;
  homeUnlockTarget: "cache" | "home";
  /** One-line home-copy notice (a failed write), shown once at
   * the next unlock screen. */
  homeNotice: string | null;
  /** No vault inside the app, but a home folder is granted and
   * holds one: the recovery offer on the welcome screen. */
  homeRecovery: { folderName: string; bytes: Uint8Array } | null;
}

let pendingAutofill: PendingAutofill | null = null;

const state: AppState = {
  settings: null as unknown as AppSettings,
  storedBytes: null,
  session: null,
  syncHandle: null,
  syncTargetId: null,
  autoLockTimer: null,
  totpTimer: null,
  homeConflict: null,
  homeUnlockTarget: "cache",
  homeNotice: null,
  homeRecovery: null,
};

/** The exact bytes the current session was unlocked from. The
 * vault-home conflict resolution keys off this: whichever copy
 * the user opened is the winner. */
let lastUnlockBytes: Uint8Array | null = null;

/** The vault's home outside the app (Android only; inert
 * everywhere else). Config and bookkeeping live in the store;
 * the folder grant lives in the native plugin. */
const homeCopy = new HomeCopyService(getHomeCopyAdapter(), {
  getConfig: () => store.getMirrorConfig(),
  setConfig: (c) => store.setMirrorConfig(c),
  getBook: () => store.getMirrorBook(),
  setBook: (b) => store.setMirrorBook(b),
});

const main = () => document.querySelector("main")!;

function render(node: HTMLElement): void {
  stopTimers();
  const m = main();
  m.replaceChildren(node);
  const heading = m.querySelector("h2");
  if (heading) {
    heading.setAttribute("tabindex", "-1");
    (heading as HTMLElement).focus({ preventScroll: true });
  }
  window.scrollTo(0, 0);
}

function stopTimers(): void {
  if (state.autoLockTimer !== null) window.clearTimeout(state.autoLockTimer);
  if (state.totpTimer !== null) window.clearInterval(state.totpTimer);
  state.autoLockTimer = null;
  state.totpTimer = null;
}

// ------------------------------------------------------------------
// Persistence + locking
// ------------------------------------------------------------------

async function persist(): Promise<void> {
  if (!state.session) return;
  const bytes = await state.session.serialize();
  state.storedBytes = bytes;
  await store.setVaultBytes(bytes);
  // The vault's home outside the app gets the same ciphertext on
  // every save. It never throws and never blocks this save; a
  // failure is recorded and surfaced (see homecopy.ts).
  await homeCopy.afterPersist(bytes);
  if (state.syncHandle && !syncGate("push")) {
    await syncFolderPush(state.syncHandle, bytes).catch(() => false);
  }
}

/** The pairing gate for folder sync: when the folder is tied to a
 *  pairing target, saves/loads run only while that pairing is on,
 *  unexpired, and holds the matching permission. Returns a plain
 *  reason when blocked, null when allowed (or untied). */
function syncGate(scope: PairingScope): string | null {
  if (!state.syncTargetId || !state.session) return null;
  const rec = state.session.pairingsRegistry()[state.syncTargetId] as
    | PairingRecord
    | undefined;
  return pairingBlockReason(rec ?? null, scope, state.syncTargetId);
}

// ---------------------------------------------------------- autofill
//
// The Android AutofillService hands requests to this app through the
// MyKeyAutofill plugin (see src/platform/autofill.ts). A request is
// only ever answered from an unlocked session, after the user taps
// an entry — nothing is filled silently, and the vault lock stays
// the single gate.

async function refreshPendingAutofill(): Promise<void> {
  try {
    pendingAutofill = await pendingAutofillRequest();
  } catch {
    pendingAutofill = null;
  }
}

async function cancelPendingAutofill(): Promise<void> {
  const req = pendingAutofill;
  pendingAutofill = null;
  if (req) {
    try {
      await cancelAutofillRequest(req.token);
    } catch { /* best effort */ }
  }
}

/** Route after entering the vault. First entry of a vault on the
 * Android app offers it a home outside the app (once per vault;
 * Settings keeps a plain status line until it is set up). A
 * pending autofill request is time-sensitive and always wins —
 * the offer waits for a calmer entry. */
async function afterEnterVault(): Promise<void> {
  try {
    if (
      !pendingAutofill &&
      state.session &&
      (await homeCopy.offerNeeded(state.session.vaultId))
    ) {
      await homeCopy.markOffered(state.session.vaultId);
      renderHomeSetup(() => enterVaultHome());
      return;
    }
  } catch {
    /* the offer must never block entering the vault */
  }
  enterVaultHome();
}

/** Where an entered vault lands: a pending autofill request
 * takes over the home screen; everything else lands as usual. */
function enterVaultHome(): void {
  void reportAutofillSession(
    true,
    state.settings.autoLockMinutes > 0
      ? Date.now() + state.settings.autoLockMinutes * 60_000
      : 0,
  );
  if (pendingAutofill?.kind === "fill") {
    renderAutofillChooser();
  } else if (pendingAutofill?.kind === "save") {
    renderAutofillSave();
  } else {
    renderUnlocked();
  }
}

function armAutoLock(): void {
  if (state.autoLockTimer !== null) window.clearTimeout(state.autoLockTimer);
  state.autoLockTimer = null;
  const minutes = state.settings.autoLockMinutes;
  if (minutes > 0 && state.session) {
    state.autoLockTimer = window.setTimeout(() => {
      lock("Your vault locked itself after a quiet spell.");
    }, minutes * 60_000);
  }
}

function lock(notice?: string): void {
  state.session?.lock();
  state.session = null;
  stopTimers();
  // Locking is a save point for the home copy too (the file on
  // the device is already current — every change persists — so
  // this is a cheap no-op unless a write is owed a retry).
  if (state.storedBytes) void homeCopy.afterPersist(state.storedBytes);
  // Locking clears a copied secret right away — it never waits
  // for the clipboard timer (platform/clipboard.ts holds the rule).
  void clipboardGuard.clearNow();
  void clearPasskeyWarmIndex();
  // A locked vault answers no autofill request: cancel a pending
  // fill natively at once and report the session as locked. A
  // pending save keeps its values on the native side only; the
  // confirm screen is unreachable while locked.
  if (pendingAutofill?.kind === "fill") {
    const req = pendingAutofill;
    pendingAutofill = null;
    void cancelAutofillRequest(req.token).catch(() => undefined);
  }
  void reportAutofillSession(false, 0);
  void renderLocked(notice);
}

function clearDelayLabel(seconds: number): string {
  return seconds % 60 === 0
    ? `${seconds / 60} minute${seconds === 60 ? "" : "s"}`
    : `${seconds} seconds`;
}

async function copySecret(value: string, what: string, status: HTMLElement): Promise<void> {
  const seconds = clampClipboardClearSeconds(state.settings.clipboardClearSeconds);
  try {
    await clipboardGuard.copy(value, seconds);
  } catch {
    status.textContent = `Copy failed — your browser blocked it. You can reveal and copy by hand.`;
    return;
  }
  status.textContent =
    `${what} copied. It clears itself from the clipboard after ${clearDelayLabel(seconds)}.`;
}

// ------------------------------------------------------------------
// Locked screens
// ------------------------------------------------------------------

async function renderLocked(notice?: string): Promise<void> {
  const root = el("section", { class: "screen" });
  if (notice) root.append(el("p", { class: "alert alert-info", role: "status" }, notice));
  // A home-copy notice (a failed home write, a copy that won)
  // is shown once, here at unlock — never silently.
  const homeNote = state.homeNotice;
  state.homeNotice = null;
  if (homeNote) root.append(el("p", { class: "alert alert-info", role: "status" }, homeNote));
  root.append(el("h2", {}, state.storedBytes ? "Your vault is locked" : "Welcome to MyKey"));
  root.append(
    el(
      "p",
      { class: "lede" },
      state.storedBytes
        ? "Enter your master password to open your vault. Your passwords never leave this device."
        : "MyKey keeps your passwords in one encrypted file that only you can open. Nothing is sent anywhere — there is no account and no server.",
    ),
  );

  if (state.storedBytes) {
    if (state.homeConflict) root.append(homeConflictCard());
    root.append(await unlockForm());
  } else {
    const actions = el("div", { class: "action-stack" });
    if (state.homeRecovery) {
      // The vault's home outlived the app copy (fresh install,
      // or the inside copy was removed): offer it FIRST.
      const rec = state.homeRecovery;
      actions.append(
        button(`Open the vault found in “${rec.folderName}”`, () => {
          renderHomeOpen(rec.bytes, rec.folderName);
        }, "primary"),
      );
    }
    if (homeCopy.supported()) {
      actions.append(
        button("I have a vault in a folder", async () => {
          const probe = await homeCopy.pickAndProbe(null);
          if (!probe) return;
          if (probe.kind === "found" && probe.bytes) {
            renderHomeOpen(probe.bytes, probe.folderName);
          } else {
            void renderLocked(
              `No vault file was found in “${probe.folderName}”. If your vault's home folder is somewhere else, try again and pick that one.`,
            );
          }
        }),
      );
    }
    actions.append(
      button("Create a new vault", () => renderCreate(), state.homeRecovery ? "plain" : "primary"),
      button("Open a vault file", () => renderOpenFile()),
      button("Restore from a backup package", () => renderRestore()),
    );
    root.append(actions);
  }

  if (pendingAutofill) {
    root.append(
      el("p", { class: "alert alert-info", role: "status" },
        pendingAutofill.kind === "fill"
          ? `Unlock to fill your sign-in for ${targetName(pendingAutofill)}.`
          : `Unlock to review the new sign-in for ${targetName(pendingAutofill)}.`),
    );
  }

  if (!state.storedBytes) {
    // Help must be reachable while locked out — the FAQ is where a
    // user with a forgotten password or a lost phone lands. With a
    // vault present, the button sits inside the unlock card directly
    // under the unlock controls instead (see unlockForm).
    root.append(helpButtonRow());
  }
  render(root);
}

function helpButtonRow(): HTMLElement {
  const row = el("div", { class: "action-stack" });
  row.append(button("Help and questions", () => renderHelp("locked")));
  return row;
}

// ------------------------------------------------------------------
// The vault's home (Android): offer, conflict, recovery
// ------------------------------------------------------------------

/** Shown above the unlock form when the copy inside the app and
 * the copy in the home folder both changed since they last
 * agreed. The user picks which copy to open; the other is
 * preserved as a dated file in the folder when they unlock. */
function homeConflictCard(): HTMLElement {
  const conflict = state.homeConflict!;
  const card = el("div", { class: "card" });
  card.append(el("h3", {}, "Two copies of your vault"));
  card.append(
    el("p", {},
      `The copy inside the app and the copy in its home folder (“${conflict.folderName}”) have both changed since they last agreed. ` +
      "Choose which copy to open below. The other copy is kept in the folder as a dated file — nothing is deleted."),
  );
  card.append(el("p", { class: "status" },
    state.homeUnlockTarget === "home"
      ? `You will open: the copy from “${conflict.folderName}”.`
      : "You will open: the copy on this device."));
  const row = el("div", { class: "action-stack" });
  row.append(
    button("Open the copy on this device", () => {
      state.homeUnlockTarget = "cache";
      void renderLocked();
    }),
    button(`Open the copy from “${conflict.folderName}”`, () => {
      state.homeUnlockTarget = "home";
      void renderLocked();
    }),
  );
  card.append(row);
  return card;
}

/** The home setup offer: after a vault is first opened on the
 * Android app, and from Settings ("Give your vault a home" /
 * "Change folder"). `next` continues to wherever the caller was
 * headed. Skippable, always — Settings keeps the plain status
 * line until a folder is set. */
function renderHomeSetup(next: () => void): void {
  const root = el("section", { class: "screen" });
  root.append(el("h2", {}, "Give your vault a home"));
  root.append(
    el("p", { class: "lede" },
      "Your vault is a file. MyKey is its opener. The file alone opens nothing — it is encrypted, and only your master password opens it."),
    el("p", {},
      "Choose a folder outside the app — for example, a folder in your cloud drive. MyKey keeps your vault file there (MyKey/vault.mykey) and updates it on every save. " +
      "If the app is ever removed, the file stays where it is, and MyKey finds it again when you reinstall. The copy inside the app stays as a working copy, so the app still opens when the folder can't be reached."),
  );
  const status = el("p", { class: "status", "aria-live": "polite" });
  const choose = button("Choose a folder", async () => {
    const current =
      state.storedBytes ?? (state.session ? await state.session.serialize() : null);
    if (!current) {
      next();
      return;
    }
    const probe = await homeCopy.pickAndProbe(current);
    if (!probe) {
      status.textContent =
        "No folder was chosen. Nothing changed — you can set this up any time in Settings.";
      return;
    }
    if (probe.kind === "different-vault") {
      await homeCopy.abandonPickedFolder();
      status.textContent =
        `The folder “${probe.folderName}” already holds a different vault's home file, so it can't be this vault's home. ` +
        "MyKey wrote nothing there. Pick a different folder, or tap “Not now”.";
      return;
    }
    if (probe.kind === "same-vault-diff") {
      choose.disabled = true;
      const decide = el("div", { class: "action-stack" });
      decide.append(
        el("p", {},
          `That folder already holds a home file for this same vault, but the two copies differ. Which copy should be the vault's home? ` +
          "The other one is kept in the folder as a dated file — nothing is lost either way."),
        button("Use the folder's copy", async () => {
          const homeBytes = await homeCopy.completeSetup(current, probe, "home");
          if (homeBytes) {
            // The open session is the losing copy: drop it and
            // let the user unlock the copy that won.
            state.session?.lock();
            state.session = null;
            state.storedBytes = homeBytes;
            await store.setVaultBytes(homeBytes);
            void renderLocked(
              "The folder's copy is now the vault on this device. Unlock to open it.",
            );
          } else {
            next();
          }
        }, "primary"),
        button("Make this device's copy the home", async () => {
          await homeCopy.completeSetup(current, probe, "device");
          next();
        }),
      );
      root.append(decide);
      return;
    }
    try {
      await homeCopy.completeSetup(current, probe);
      next();
    } catch {
      status.textContent =
        "That folder couldn't be used. Your vault is safe in the app — you can try again in Settings.";
    }
  }, "primary");
  root.append(choose, button("Not now", () => next()), status);
  render(root);
}

/** Open a vault file found in its home folder (the recovery
 * flow): password only — the same honesty as opening any vault
 * file. Success adopts it as the device copy and keeps the
 * folder as its home. */
function renderHomeOpen(bytes: Uint8Array, folderName: string): void {
  const root = el("section", { class: "screen" });
  root.append(el("h2", {}, "Open the vault from its home"));
  root.append(
    el("p", { class: "lede" },
      `MyKey found your vault file in “${folderName}”. Enter your master password to open it. ` +
      "It becomes the vault on this device, and its home stays in that folder."),
  );
  const error = el("p", { class: "alert alert-error hidden", role: "alert" });
  const pw = input({ type: "password", autocomplete: "current-password" });
  const form = el("form", { class: "form" });
  form.append(field("Master password", pw), error);
  const submit = button("Open this vault", async () => {}, "primary");
  submit.type = "submit";
  form.append(submit, button("Back", () => void renderLocked()));
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    error.classList.add("hidden");
    try {
      const session = await VaultSession.openWithPassword(bytes, pw.value);
      state.storedBytes = bytes;
      await store.setVaultBytes(bytes);
      lastUnlockBytes = bytes;
      await homeCopy.adoptFromHome(bytes, folderName);
      state.homeRecovery = null;
      pw.value = "";
      await enterVault(session);
    } catch (err) {
      error.textContent =
        err instanceof WrongPasswordError
          ? "That password doesn't match this vault. Please try again."
          : errorText(err);
      error.classList.remove("hidden");
    }
  });
  root.append(form);
  render(root);
}

// ------------------------------------------------------------------
// Help & About screens (fully offline — the text ships in the app)
// ------------------------------------------------------------------

function backFromHelp(origin: "locked" | "unlocked"): void {
  if (origin === "unlocked" && state.session) renderUnlocked();
  else void renderLocked();
}

function renderHelp(origin: "locked" | "unlocked"): void {
  const root = el("section", { class: "screen" });
  root.append(el("h2", {}, "Help and questions"));
  root.append(
    el("p", { class: "lede" },
      "How MyKey works, and answers to common questions. This help is inside the app — no internet needed."),
  );
  const top = el("div", { class: "action-stack" });
  top.append(
    button("About MyKey", () => renderAbout(() => renderHelp(origin))),
    button("Back", () => backFromHelp(origin), "primary"),
  );
  root.append(top);
  root.append(renderMarkdown(HELP_MARKDOWN));
  root.append(renderMarkdown(FAQ_MARKDOWN));
  root.append(button("Back", () => backFromHelp(origin), "primary"));
  render(root);
}

function renderAbout(back: () => void): void {
  const info = aboutInfo();
  const root = el("section", { class: "screen" });
  root.append(el("h2", {}, `About ${info.productName}`));
  const card = el("div", { class: "card" });
  card.append(el("h3", {}, `${info.productName} — ${info.tagline}`));
  card.append(el("p", {}, `Version ${info.version} · ${info.vaultFormat}`));
  card.append(el("p", {}, `Sold by ${info.vendor} · ${info.domain}`));
  card.append(el("p", {}, `Support: ${info.supportEmail}`));
  const attribution = el("p", {});
  attribution.append(
    document.createTextNode("Owned by "),
    el("a", { href: info.ownerUrl }, info.ownerName),
    document.createTextNode(" · Built with "),
    document.createTextNode(info.builderName),
    document.createTextNode("."),
  );
  card.append(attribution);
  card.append(el("p", {}, `Licence: ${info.licenceSummary} ${info.termsPointer}`));
  for (const line of licenceSlotLines(state.session?.licenceStatusLine())) {
    card.append(el("p", {}, line));
  }
  card.append(el("p", { class: "hint" }, info.whatsNewPointer));
  root.append(card);
  root.append(button("Back", back, "primary"));
  render(root);
}

/** Which bytes an unlock attempt opens: normally the copy
 * inside the app; during a home conflict, the copy the user
 * picked on the conflict card. */
function activeBytes(): Uint8Array | null {
  if (state.homeConflict) {
    return state.homeUnlockTarget === "home"
      ? state.homeConflict.homeBytes
      : state.homeConflict.cacheBytes;
  }
  return state.storedBytes;
}

async function unlockForm(): Promise<HTMLElement> {
  const box = el("div", { class: "card" });
  const error = el("p", { class: "alert alert-error hidden", role: "alert" });
  const status = el("p", { class: "status", "aria-live": "polite" });

  // Fingerprint / biometric unlock (Android app, opt-in).
  if (isNativeApp() && state.settings.deviceSlotEnabled && (await biometricAvailable())) {
    box.append(
      button("Unlock with fingerprint", async () => {
        const keyB64 = await fetchDeviceWrapKey();
        if (!keyB64) {
          error.textContent = "Fingerprint unlock didn't work. Use your master password.";
          error.classList.remove("hidden");
          return;
        }
        try {
          const src = activeBytes()!;
          const session = await VaultSession.openWithWrapKey(
            src,
            DEVICE_SLOT_ID,
            b64decode(keyB64),
          );
          lastUnlockBytes = src;
          await enterVault(session);
        } catch {
          error.textContent =
            "Fingerprint unlock no longer matches this vault. Use your master password.";
          error.classList.remove("hidden");
        }
      }, "primary"),
    );
    box.append(el("p", { class: "or" }, "or"));
  }

  const password = input({ type: "password", autocomplete: "current-password" });
  const phrase = el("textarea", {
    class: "text-input",
    rows: "3",
    autocomplete: "off",
    "aria-label": "Recovery phrase (12 words)",
  }) as HTMLTextAreaElement;
  let mode: "password" | "phrase" = "password";

  const form = el("form", { class: "form" });
  const pwField = field("Master password", password);
  const phraseField = field(
    "Recovery phrase",
    phrase,
    "The 12 words you saved when you set up recovery.",
  );
  phraseField.classList.add("hidden");
  form.append(pwField, phraseField, error);
  const submit = button(mode === "password" ? "Unlock" : "Unlock with phrase", async () => {}, "primary");
  submit.type = "submit";
  form.append(submit);

  const toggle = button("Use my recovery phrase instead", () => {
    mode = mode === "password" ? "phrase" : "password";
    pwField.classList.toggle("hidden", mode !== "password");
    phraseField.classList.toggle("hidden", mode !== "phrase");
    submit.textContent = mode === "password" ? "Unlock" : "Unlock with phrase";
    toggle.textContent =
      mode === "password" ? "Use my recovery phrase instead" : "Use my master password instead";
  });

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    error.classList.add("hidden");
    status.textContent = "Unlocking… this can take a few seconds.";
    try {
      const src = activeBytes()!;
      const session =
        mode === "password"
          ? await VaultSession.openWithPassword(src, password.value)
          : await VaultSession.openWithPhrase(src, phrase.value);
      lastUnlockBytes = src;
      password.value = "";
      phrase.value = "";
      await enterVault(session);
    } catch (err) {
      status.textContent = "";
      error.textContent =
        err instanceof WrongPasswordError
          ? mode === "password"
            ? "That password doesn't match this vault. Please try again."
            : "That recovery phrase doesn't match this vault. Check the words and try again."
          : errorText(err);
      error.classList.remove("hidden");
    }
  });

  box.append(form, toggle, status);

  // Help directly under the unlock controls: on a phone, the
  // secondary actions below push it past the fold when it comes
  // last, and a locked-out user never sees it (owner's report,
  // 2026-10-14).
  box.append(helpButtonRow());

  const other = el("div", { class: "action-stack" });
  other.append(
    button("Open a different vault file", () => renderOpenFile()),
    button("Restore from a backup package", () => renderRestore()),
    button("Remove this vault from this device", async () => {
      if (!window.confirm(
        "Remove the vault copy from this device? Your vault file and any backup packages stay safe wherever you saved them. You will need the file again to open it here.",
      )) return;
      await store.clearVault();
      await store.clearLastBackupAt();
      // The vault's home file in its folder is NOT touched —
      // removing the app copy never deletes the outside file.
      // Only the device-local home bookkeeping goes.
      await store.clearMirrorConfig();
      await store.clearMirrorBook();
      state.homeConflict = null;
      state.homeRecovery = null;
      state.storedBytes = null;
      if (state.settings.deviceSlotEnabled) {
        await removeDeviceWrapKey();
        state.settings = { ...state.settings, deviceSlotEnabled: false };
        await store.setSettings(state.settings);
      }
      void renderLocked("The vault copy was removed from this device.");
    }, "danger"),
  );
  box.append(other);
  return box;
}

function renderCreate(): void {
  const root = el("section", { class: "screen" });
  root.append(el("h2", {}, "Create your vault"));
  root.append(
    el("p", { class: "lede" },
      "Choose a master password you can remember. It is the only key to your vault — nobody can reset it for you, not even us."),
  );
  const error = el("p", { class: "alert alert-error hidden", role: "alert" });
  const pw = input({ type: "password", autocomplete: "new-password" });
  const pw2 = input({ type: "password", autocomplete: "new-password" });
  const form = el("form", { class: "form" });
  form.append(
    field("Master password (at least 12 characters)", pw),
    field("Type it again", pw2),
    error,
  );
  const submit = button("Create vault", async () => {}, "primary");
  submit.type = "submit";
  form.append(submit, button("Back", () => void renderLocked()));
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    error.classList.add("hidden");
    if (pw.value.length < 12) {
      error.textContent = "Please use at least 12 characters.";
      error.classList.remove("hidden");
      return;
    }
    if (pw.value !== pw2.value) {
      error.textContent = "The two passwords don't match.";
      error.classList.remove("hidden");
      return;
    }
    try {
      const session = await VaultSession.createNew(pw.value);
      state.session = session;
      await applyLicenceState(session);
      pw.value = "";
      pw2.value = "";
      renderPhraseSetup(session, true);
    } catch (err) {
      error.textContent = errorText(err);
      error.classList.remove("hidden");
    }
  });
  root.append(form);
  render(root);
}

function renderPhraseSetup(session: VaultSession, firstTime: boolean): void {
  const root = el("section", { class: "screen" });
  root.append(el("h2", {}, "Save your recovery phrase"));
  root.append(
    el("p", { class: "lede" },
      "These 12 words are the only way back into your vault if you forget your master password. Write them on paper and keep the paper somewhere safe. Anyone with these words can open your vault."),
  );
  const grid = el("ol", { class: "phrase-grid" });
  const done = button(firstTime ? "I've saved my phrase — open my vault" : "Done", async () => {
    await persist();
    await afterEnterVault();
  }, "primary");
  done.disabled = true;
  const confirmBox = el("input", { type: "checkbox" }) as HTMLInputElement;
  confirmBox.addEventListener("change", () => {
    done.disabled = !confirmBox.checked;
  });
  const confirmLabel = el(
    "label",
    { class: "checkbox" },
    confirmBox,
    " I wrote these words down and stored them safely.",
  );
  root.append(grid, confirmLabel, done);
  render(root);
  void session.setupRecovery().then((phrase) => {
    for (const word of phrase.split(" ")) {
      grid.append(el("li", {}, word));
    }
    void persist();
  });
}

function renderOpenFile(): void {
  const root = el("section", { class: "screen" });
  root.append(el("h2", {}, "Open a vault file"));
  root.append(
    el("p", { class: "lede" },
      "Pick your vault file (it ends in .mykey). A copy is kept on this device so you can open it again without the file."),
  );
  const error = el("p", { class: "alert alert-error hidden", role: "alert" });
  let bytes: Uint8Array | null = null;
  const fileName = el("p", { class: "status", "aria-live": "polite" });
  const pw = input({ type: "password", autocomplete: "current-password" });
  const form = el("form", { class: "form" });
  form.append(
    button("Choose vault file", async () => {
      const picked = await pickFile();
      if (picked) {
        bytes = picked.bytes;
        fileName.textContent = `Selected: ${picked.name}`;
      }
    }),
    fileName,
    field("Master password", pw),
    error,
  );
  const submit = button("Open this vault", async () => {}, "primary");
  submit.type = "submit";
  form.append(submit, button("Back", () => void renderLocked()));
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    error.classList.add("hidden");
    if (!bytes) {
      error.textContent = "Choose your vault file first.";
      error.classList.remove("hidden");
      return;
    }
    try {
      const session = await VaultSession.openWithPassword(bytes, pw.value);
      if (state.storedBytes && session.vaultId !== storedVaultId()) {
        if (!window.confirm(
          "This is a different vault from the one on this device. Replace the device copy? The other vault stays safe in its own file.",
        )) return;
      }
      state.storedBytes = bytes;
      await store.setVaultBytes(bytes);
      lastUnlockBytes = bytes;
      // A vault adopted by hand becomes canonical — the home
      // copy follows it (a different vault's home is untouched).
      await homeCopy.adopt(bytes);
      state.homeConflict = null;
      pw.value = "";
      await enterVault(session);
    } catch (err) {
      error.textContent =
        err instanceof WrongPasswordError
          ? "That password doesn't match this vault file."
          : errorText(err);
      error.classList.remove("hidden");
    }
  });
  root.append(form);
  render(root);
}

function vaultIdOf(bytes: Uint8Array | null): string | null {
  if (!bytes) return null;
  try {
    return JSON.parse(new TextDecoder().decode(bytes)).vault_id ?? null;
  } catch {
    return null;
  }
}

function storedVaultId(): string | null {
  return vaultIdOf(state.storedBytes);
}

function renderRestore(): void {
  const root = el("section", { class: "screen" });
  root.append(el("h2", {}, "Restore from a backup package"));
  root.append(
    el("p", { class: "lede" },
      "A backup package (ends in .mykeybak) restores your vault. If this device was enrolled in the vault, it can restore directly. Otherwise use your recovery phrase — and for newer backups, the backup code too: the phrase and the code are both needed, either one alone opens nothing. Also type the source fingerprint you recorded when the backup was made — a package cannot vouch for itself."),
  );
  const error = el("p", { class: "alert alert-error hidden", role: "alert" });
  const status = el("p", { class: "status", "aria-live": "polite" });
  let pkgBytes: Uint8Array | null = null;
  let identity: DeviceIdentity | null = null;
  void store.getDeviceIdentity().then((json) => {
    if (!json) return;
    try {
      identity = DeviceIdentity.parse(json);
    } catch {
      identity = null;
    }
  });
  const info = el("div", { class: "card hidden" });
  const phrase = el("textarea", {
    class: "text-input", rows: "3", autocomplete: "off",
    "aria-label": "Recovery phrase (12 words)",
  }) as HTMLTextAreaElement;
  const code = el("textarea", {
    class: "text-input", rows: "2", autocomplete: "off",
    "aria-label": "Backup code (8 words)",
  }) as HTMLTextAreaElement;
  const codeField = field("Backup code (8 words — needed for newer backups)", code);
  codeField.classList.add("hidden");
  const fingerprint = input({ autocomplete: "off", placeholder: "e.g. 48aa:1618:ba56:…" });
  const pw = input({ type: "password", autocomplete: "current-password" });
  const deviceRestore = button("Restore with this device", async () => {});
  deviceRestore.classList.add("hidden");

  const finishRestore = async (
    result: Awaited<ReturnType<typeof importPackageWithRecovery>>,
    meta: ReturnType<typeof inspectPackage>,
  ) => {
    const lastSeen = await store.getLastBackupAt();
    if (lastSeen !== undefined && meta.createdAt < lastSeen) {
      if (!window.confirm(
        "This backup is older than one you already restored on this device. Restore it anyway? Anything added since then won't be in it.",
      )) return;
    }
    const session = await VaultSession.openWithPassword(result.vaultBytes, pw.value);
    state.storedBytes = result.vaultBytes;
    await store.setVaultBytes(result.vaultBytes);
    lastUnlockBytes = result.vaultBytes;
    await homeCopy.adopt(result.vaultBytes);
    state.homeConflict = null;
    await store.setLastBackupAt(meta.createdAt);
    phrase.value = "";
    code.value = "";
    pw.value = "";
    await enterVault(session);
  };

  const form = el("form", { class: "form" });
  form.append(
    button("Choose backup package", async () => {
      const picked = await pickFile();
      if (!picked) return;
      error.classList.add("hidden");
      try {
        const meta = inspectPackage(picked.bytes);
        pkgBytes = picked.bytes;
        const lines = [
          el("p", {}, `From device: ${meta.sourceDeviceId}`),
          el("p", {}, `Package fingerprint: ${meta.sourceFingerprint}`),
          el("p", {}, meta.signatureValid
            ? "Package signature: valid"
            : "Package signature: INVALID — do not trust this package."),
        ];
        if (meta.legacy) {
          lines.push(el("p", {}, "This is an older backup: the recovery phrase alone opens it."));
        } else {
          lines.push(el("p", {}, "This backup needs your recovery phrase AND its backup code."));
        }
        info.replaceChildren(...lines);
        info.classList.remove("hidden");
        codeField.classList.toggle("hidden", meta.legacy);
        const mine = identity && meta.recipients.some(
          (r) => r.type === "device" && r.deviceId === identity!.deviceId,
        );
        deviceRestore.classList.toggle("hidden", !mine);
      } catch (err) {
        error.textContent = errorText(err);
        error.classList.remove("hidden");
      }
    }),
    info,
    deviceRestore,
    field("Your recovery phrase", phrase),
    codeField,
    field("Source fingerprint (from when the backup was made)", fingerprint),
    field("Master password for the restored vault", pw),
    error,
    status,
  );
  deviceRestore.addEventListener("click", async () => {
    error.classList.add("hidden");
    if (!pkgBytes || !identity) return;
    try {
      const meta = inspectPackage(pkgBytes);
      const result = await importPackageWithDevice(pkgBytes, identity, fingerprint.value);
      await finishRestore(result, meta);
    } catch (err) {
      error.textContent = errorText(err);
      error.classList.remove("hidden");
    }
  });
  const submit = button("Restore my vault", async () => {}, "primary");
  submit.type = "submit";
  form.append(submit, button("Back", () => void renderLocked()));
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    error.classList.add("hidden");
    if (!pkgBytes) {
      error.textContent = "Choose your backup package first.";
      error.classList.remove("hidden");
      return;
    }
    try {
      const meta = inspectPackage(pkgBytes);
      const result = await importPackageWithRecovery(
        pkgBytes,
        phrase.value,
        fingerprint.value,
        code.value.trim() ? code.value : undefined,
      );
      await finishRestore(result, meta);
    } catch (err) {
      error.textContent = errorText(err);
      error.classList.remove("hidden");
    }
  });
  root.append(form);
  render(root);
}

// ------------------------------------------------------------------
// Backup packages + pairing (blob wave)
// ------------------------------------------------------------------

async function loadDeviceIdentity(): Promise<DeviceIdentity | null> {
  const json = await store.getDeviceIdentity().catch(() => undefined);
  if (!json) return null;
  try {
    return DeviceIdentity.parse(json);
  } catch {
    return null;
  }
}

async function ensureDeviceIdentity(): Promise<DeviceIdentity> {
  const existing = await loadDeviceIdentity();
  if (existing) return existing;
  const ident = DeviceIdentity.generate(isNativeApp() ? "This phone" : "This browser");
  await store.setDeviceIdentity(ident.serialize());
  return ident;
}

/** Enroll this device in the open vault if it isn't already, so its
 *  own backups always have a device recipient (desktop rule). */
async function ensureEnrolled(session: VaultSession, identity: DeviceIdentity): Promise<void> {
  const existing = session.devicesRegistry()[identity.deviceId];
  if (existing && !existing.revoked_at) return;
  if (existing?.revoked_at) {
    throw new BackupRefusedError(
      "This device was revoked in this vault, so it can't make backups the vault will trust. Remove its keys in Backup targets & pairing, then set it up fresh.",
    );
  }
  const record = verifyDeviceCard(identity.card() as unknown as Record<string, unknown>);
  session.putDeviceRecord({ ...record, enrolled_at: nowSeconds(), revoked_at: null });
  await persist();
}

async function doExportBackup(): Promise<void> {
  const session = state.session!;
  const pub = session.backupRecoveryPub();
  if (!pub) {
    throw new BackupRefusedError(
      "Set up a recovery phrase first — every backup package needs one, so you can still recover after losing every device.",
    );
  }
  const identity = await ensureDeviceIdentity();
  await ensureEnrolled(session, identity);
  const result = await exportPackage({
    vaultBytes: state.storedBytes ?? (await session.serialize()),
    vaultId: session.vaultId,
    source: identity,
    devices: session.devicesRegistry(),
    pairings: session.pairingsRegistry() as Record<string, PairingRecord>,
    backupRecoveryPub: pub,
  });
  renderBackupCode(result, identity);
}

function renderBackupCode(result: ExportPackageResult, identity: DeviceIdentity): void {
  const root = el("section", { class: "screen" });
  root.append(el("h2", {}, "Save your backup code"));
  root.append(
    el("p", { class: "lede" },
      "Your backup package is ready. This code is the second key to it: outside the app, the backup opens only with your recovery phrase AND this code together. Either one alone opens nothing."),
    el("p", {},
      "Write this code down and keep it somewhere DIFFERENT from your recovery phrase. It is shown once — MyKey does not keep a copy."),
  );
  const grid = el("ol", { class: "phrase-grid" });
  for (const word of result.backupCode.split(" ")) {
    grid.append(el("li", {}, word));
  }
  root.append(grid);
  const status = el("p", { class: "status", "aria-live": "polite" });
  root.append(button("Copy the code", () => void copySecret(result.backupCode, "Backup code", status)));

  const who = el("div", { class: "card" });
  who.append(el("p", {}, "This backup can be opened by:"));
  const list = el("ul", {});
  for (const label of result.recipientLabels) {
    list.append(el("li", {},
      label === "recovery"
        ? "Your recovery phrase + this backup code"
        : label === `device:${identity.deviceId}`
          ? "This device"
          : label.startsWith("device:")
            ? "Another enrolled device"
            : "A paired backup target"));
  }
  who.append(list);
  root.append(who);

  const savedBox = el("input", { type: "checkbox" }) as HTMLInputElement;
  const saveBtn = button("Save the backup package", async () => {
    const stamp = new Date().toISOString().slice(0, 10);
    const ok = await exportFile(`mykey-backup-${stamp}.mykeybak`, result.packageBytes);
    status.textContent = ok
      ? "Backup package saved. Keep it wherever you keep important files — without the phrase and code it opens nothing."
      : "Save cancelled — use the button again when you're ready.";
  }, "primary") as HTMLButtonElement;
  saveBtn.disabled = true;
  savedBox.addEventListener("change", () => {
    saveBtn.disabled = !savedBox.checked;
  });
  root.append(
    el("label", { class: "checkbox" }, savedBox,
      " I saved this code somewhere different from my recovery phrase"),
    saveBtn,
    status,
    button("Back to my vault", () => renderUnlocked()),
  );
  render(root);
}

function pairingTypeName(t: string): string {
  return t === "cloud-folder" ? "Cloud folder" : t === "export" ? "Backup target" : "Device";
}

function scopeName(s: string): string {
  return s === "push" ? "Save to it" : s === "pull" ? "Load from it" : "Receive backups";
}

function pairingStateName(rec: PairingRecord): string {
  if (rec.revoked_at) return "Revoked";
  if (!rec.enabled) return "Turned off";
  if (rec.expires_at && nowSeconds() > rec.expires_at) return "Expired";
  return "Active";
}

async function renderPairings(): Promise<void> {
  const session = state.session!;
  const root = el("section", { class: "screen" });
  root.append(el("h2", {}, "Backup targets & pairing"));
  root.append(
    el("p", { class: "lede" },
      "Pairing decides which folders and targets your encrypted backups and sync files may go to. Nothing is ever sent to an unpaired or revoked target. Only you can pair or revoke — from this screen, while your vault is open."),
  );
  const status = el("p", { class: "status", "aria-live": "polite" });
  const identity = await loadDeviceIdentity();

  // --- This device -------------------------------------------------
  const deviceCard = el("section", { class: "card" });
  deviceCard.append(el("h3", {}, "This device"));
  if (!identity) {
    deviceCard.append(
      el("p", {}, "This device has no backup identity yet. Set one up so backups you make can be restored here without the phrase and code."),
      button("Set up this device", async () => {
        await ensureDeviceIdentity();
        await renderPairings();
      }, "primary"),
    );
  } else {
    const record = session.devicesRegistry()[identity.deviceId] as
      | { revoked_at?: number | null }
      | undefined;
    deviceCard.append(
      el("p", {}, `Name: ${identity.label || "This device"}`),
      el("p", {}, `Fingerprint: ${identity.fingerprint}`),
    );
    if (record?.revoked_at) {
      deviceCard.append(el("p", { class: "alert alert-error" },
        "This device was revoked in this vault. Its old backups stay as they are, but it gets no new ones."));
    } else if (record) {
      deviceCard.append(el("p", {}, "Enrolled in this vault: this device can restore this vault's backups directly."));
    } else {
      deviceCard.append(
        el("p", {}, "Not enrolled in this vault yet."),
        button("Add this device to this vault", async () => {
          try {
            await ensureEnrolled(session, identity);
            status.textContent = "This device is enrolled. New backups will include it.";
            await renderPairings();
          } catch (err) {
            status.textContent = errorText(err);
          }
        }, "primary"),
      );
    }
    deviceCard.append(button("Remove this device's keys from this device", async () => {
      if (!window.confirm(
        "Remove this device's backup keys? Backups already made stay valid for their other recipients, but this device won't be able to restore backups directly any more.",
      )) return;
      await store.clearDeviceIdentity();
      status.textContent = "This device's keys were removed.";
      await renderPairings();
    }));
  }
  root.append(deviceCard);

  // --- Paired targets ----------------------------------------------
  const listCard = el("section", { class: "card" });
  listCard.append(el("h3", {}, "Paired targets"));
  const pairings = session.pairingsRegistry() as Record<string, PairingRecord>;
  const ids = Object.keys(pairings).sort();
  if (ids.length === 0) {
    listCard.append(el("p", {}, "Nothing paired yet. Pair a target below."));
  }
  for (const id of ids) {
    const rec = pairings[id]!;
    const item = el("div", { class: "card" });
    item.append(
      el("p", {}, `${rec.label || id.slice(0, 8)} — ${pairingTypeName(rec.type)}`),
      el("p", {}, `Fingerprint: ${rec.fingerprint}`),
      el("p", {}, `Can: ${rec.scopes.map(scopeName).join(" · ")}`),
      el("p", {}, `State: ${pairingStateName(rec)}`),
    );
    if (rec.expires_at) {
      item.append(el("p", {}, `Expires: ${new Date(rec.expires_at * 1000).toLocaleDateString()}`));
    }
    const row = el("div", { class: "action-stack" });
    if (!rec.revoked_at) {
      row.append(button(rec.enabled ? "Turn off" : "Turn on", async () => {
        session.putPairingRecord({ ...rec, enabled: !rec.enabled });
        await persist();
        await renderPairings();
      }));
      if (rec.type === "cloud-folder") {
        row.append(button(
          state.syncTargetId === id ? "Stop using for my sync folder" : "Use for my sync folder",
          async () => {
            if (state.syncTargetId === id) {
              state.syncTargetId = null;
              await store.clearSyncTargetId();
              status.textContent = "Sync folder no longer tied to a pairing.";
            } else {
              state.syncTargetId = id;
              await store.setSyncTargetId(id);
              status.textContent =
                "Sync folder tied to this pairing. Saves and loads run only while it is active — pick the folder itself in Settings.";
            }
            await renderPairings();
          },
        ));
      }
      row.append(button("Revoke", async () => {
        if (!window.confirm(
          "Revoke this pairing? The target gets no new backups and no sync access from now on. Backups already made stay openable by it — that can't be undone.",
        )) return;
        session.putPairingRecord({ ...rec, revoked_at: nowSeconds(), enabled: false });
        if (state.syncTargetId === id) {
          state.syncTargetId = null;
          await store.clearSyncTargetId();
        }
        await persist();
        status.textContent = "Pairing revoked.";
        await renderPairings();
      }));
    }
    item.append(row);
    listCard.append(item);
  }
  root.append(listCard);

  // --- Pair a new target --------------------------------------------
  const addCard = el("section", { class: "card" });
  addCard.append(el("h3", {}, "Pair a new target"));
  addCard.append(el("p", {},
    "The target shows a pairing code (text you can paste). Paste it here, check the fingerprint against the one the target shows, then pair it."));
  const payloadBox = el("textarea", {
    class: "text-input", rows: "4", autocomplete: "off",
    "aria-label": "Pairing code from the target",
  }) as HTMLTextAreaElement;
  const preview = el("div", { class: "hidden" });
  const scopeBoxes = new Map<PairingScope, HTMLInputElement>();
  const scopeRow = el("div", {});
  for (const scope of ["push", "pull", "export"] as PairingScope[]) {
    const box = el("input", { type: "checkbox" }) as HTMLInputElement;
    scopeBoxes.set(scope, box);
    scopeRow.append(el("label", { class: "checkbox" }, box, ` ${scopeName(scope)}`));
  }
  const expiry = el("select", { class: "text-input" }) as HTMLSelectElement;
  expiry.append(
    el("option", { value: "0" }, "Never expires"),
    el("option", { value: "30" }, "Expires in 30 days"),
    el("option", { value: "365" }, "Expires in 1 year"),
  );
  let pending: Omit<PairingRecord, "scopes" | "enrolled_at" | "expires_at" | "enabled" | "revoked_at"> | null = null;
  const confirmBtn = button("Pair this target", async () => {
    if (!pending) return;
    const chosen = [...scopeBoxes.entries()].filter(([, b]) => b.checked).map(([s]) => s);
    try {
      const scopes = validateScopes(chosen);
      const existing = (session.pairingsRegistry() as Record<string, PairingRecord>)[pending.target_id];
      if (existing?.revoked_at) {
        status.textContent = "That target was revoked before and can't be paired again — it needs a fresh pairing code.";
        return;
      }
      if (existing) {
        status.textContent = "That target is already paired.";
        return;
      }
      const days = Number(expiry.value);
      session.putPairingRecord({
        ...pending,
        scopes,
        enrolled_at: nowSeconds(),
        expires_at: days > 0 ? nowSeconds() + days * 86400 : null,
        enabled: true,
        revoked_at: null,
      });
      await persist();
      status.textContent = "Target paired. It will receive only what its permissions allow.";
      await renderPairings();
    } catch (err) {
      status.textContent = errorText(err);
    }
  }, "primary") as HTMLButtonElement;
  confirmBtn.disabled = true;
  addCard.append(
    field("Pairing code from the target", payloadBox),
    button("Check the pairing code", () => {
      try {
        const parsed = JSON.parse(payloadBox.value) as Record<string, unknown>;
        pending = verifyPairingPayload(parsed);
        preview.replaceChildren(
          el("p", {}, `Target: ${pending.label || pending.target_id.slice(0, 8)} (${pairingTypeName(pending.type)})`),
          el("p", {}, `Fingerprint: ${pending.fingerprint}`),
          el("p", {}, "Pair only if this fingerprint matches the one the target itself shows."),
        );
        preview.classList.remove("hidden");
        scopeBoxes.get("push")!.checked = pending.type === "cloud-folder";
        scopeBoxes.get("pull")!.checked = pending.type === "cloud-folder";
        scopeBoxes.get("export")!.checked = pending.type !== "cloud-folder";
        confirmBtn.disabled = false;
      } catch (err) {
        pending = null;
        confirmBtn.disabled = true;
        status.textContent = errorText(err);
      }
    }),
    preview,
    el("p", {}, "It may:"),
    scopeRow,
    field("How long the pairing lasts", expiry),
    confirmBtn,
  );
  root.append(addCard);

  // --- A target on this device ---------------------------------------
  const targetCard = el("section", { class: "card" });
  targetCard.append(el("h3", {}, "A target on this device"));
  targetCard.append(el("p", {},
    "Create a pairing target here — for example, so another of your devices can send backups to a folder this device manages. Give its pairing code to that device; it decides what to send."));
  const targetLabel = input({ placeholder: "Name, e.g. Home folder" });
  const targetType = el("select", { class: "text-input" }) as HTMLSelectElement;
  targetType.append(
    el("option", { value: "cloud-folder" }, "Cloud folder"),
    el("option", { value: "export" }, "Backup target"),
  );
  targetCard.append(
    field("Target name", targetLabel),
    field("Target kind", targetType),
    button("Create a target here", async () => {
      const t = PairingTargetIdentity.generate(
        targetType.value as PairingType,
        targetLabel.value.trim() || "Target",
      );
      await store.setPairingTargetKeys(t.targetId, t.serialize());
      await renderPairings();
    }),
  );
  const keys = (await store.getPairingTargetKeys().catch(() => undefined)) ?? {};
  for (const [id, json] of Object.entries(keys)) {
    try {
      const t = PairingTargetIdentity.parse(json);
      const box = el("textarea", {
        class: "text-input", rows: "4", readonly: "readonly",
        "aria-label": `Pairing code for ${t.label}`,
      }) as HTMLTextAreaElement;
      box.value = JSON.stringify(t.payload());
      targetCard.append(
        el("p", {}, `${t.label} — ${pairingTypeName(t.targetType)}`),
        el("p", {}, `Fingerprint: ${t.fingerprint}`),
        box,
        button("Copy the pairing code", () => void copySecret(box.value, "Pairing code", status)),
        button("Remove this target's keys", async () => {
          if (!window.confirm("Remove this target's keys from this device? Anything paired to it elsewhere keeps its record, but this target will no longer be able to open what it receives.")) return;
          await store.deletePairingTargetKeys(id);
          await renderPairings();
        }),
      );
    } catch {
      /* damaged entry — skip it */
    }
  }
  root.append(targetCard, status, button("Back", () => renderUnlocked()));
  render(root);
  armAutoLock();
}

// ------------------------------------------------------------------
// Unlocked screens
// ------------------------------------------------------------------

/** Licensing wave: apply the device-local licence slot to a fresh
 * session, and mirror a licence stored inside the vault back into
 * the device slot (so a NEW vault created here starts licensed).
 * Either copy of the key alone suffices. Storage trouble must
 * never block opening a vault, so everything here is best-effort. */
async function applyLicenceState(session: VaultSession): Promise<void> {
  try {
    const deviceToken = await store.getLicenceKey();
    if (deviceToken) {
      try {
        session.setDeviceLicence(
          verifyToken(deviceToken, session.licencePublicKeyB64),
        );
      } catch {
        /* a stored key that no longer verifies is simply ignored */
      }
    }
    const vaultToken = session.licenceKey();
    if (vaultToken) await store.setLicenceKey(vaultToken);
  } catch {
    /* device slot unavailable — the vault still opens normally */
  }
}

async function enterVault(session: VaultSession): Promise<void> {
  // Vault home: settle a copies conflict before anything else.
  // The copy the user just opened wins; the other is preserved
  // as a dated file in the home folder. If the device copy
  // moved on by other means since the conflict was recorded,
  // the record no longer describes the live copies — re-baseline
  // instead. Neither path may block entry.
  if (state.homeConflict && lastUnlockBytes) {
    const conflict = state.homeConflict;
    try {
      const currentDigest = state.storedBytes ? digestHex(state.storedBytes) : null;
      const stillLive =
        currentDigest === digestHex(conflict.cacheBytes) ||
        currentDigest === digestHex(conflict.homeBytes);
      if (!stillLive && state.storedBytes) {
        await homeCopy.abandonConflict(state.storedBytes);
      } else {
        const winner =
          digestHex(lastUnlockBytes) === digestHex(conflict.homeBytes)
            ? "home"
            : "device";
        await homeCopy.resolveConflict(winner, conflict.cacheBytes, conflict.homeBytes);
        if (winner === "home") {
          state.storedBytes = conflict.homeBytes;
          await store.setVaultBytes(conflict.homeBytes);
        }
      }
      state.homeConflict = null;
    } catch {
      /* the conflict stays recorded for the next unlock */
    }
  }
  state.session = session;
  await applyLicenceState(session);
  if (session.needsPersist()) await persist();
  // Passkeys: refresh the system picker's warm index (metadata
  // only) and the device-local clone high-water marks. The unlock
  // that just happened IS the user verification for any pending
  // Credential Manager request handled below.
  const records = session.listPasskeys().map((e) => e.passkey!).filter(Boolean);
  if (records.length) {
    await setPasskeyWarmIndex(records.map((r) => ({
      credentialId: b64urlEncode(b64decode(r.credential_id)),
      rpId: r.rp_id,
      username: r.user_name,
      displayName: r.user_display_name,
    })));
    const hw = (await store.getPasskeyHighWater().catch(() => undefined)) ?? {};
    const warnings = checkCloneRegression(records, hw);
    await store.setPasskeyHighWater(updateHighWater(records, hw)).catch(() => undefined);
    if (warnings.length) {
      renderUnlocked();
      showFatal(new Error(
        "A passkey's sign-in count went backwards compared with what this phone has seen before. " +
        "That can happen when an older copy of your vault was restored — or if a copy of a passkey is being used somewhere else. " +
        "Check the passkey in your list and change it at the site if you did not expect this.",
      ));
      return;
    }
  }
  const pending = await getPendingPasskeyRequest();
  if (pending) {
    renderPasskeyRequest(pending);
    return;
  }
  await afterEnterVault();
}

// ------------------------------------------------------------------
// Passkey requests from the system (Android Credential Manager)
// ------------------------------------------------------------------

function renderPasskeyRequest(pending: PendingPasskeyRequest): void {
  const session = state.session!;
  const root = el("section", { class: "screen" });
  const status = el("p", { class: "status", "aria-live": "polite" });
  const done = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err) {
      status.textContent = errorText(err);
      await failPasskeyRequest(pending.bridgeId, "error");
      return;
    }
    renderUnlocked();
  };
  const cancel = button("Cancel", async () => {
    await failPasskeyRequest(pending.bridgeId, "cancelled");
    renderUnlocked();
  });

  if (pending.kind === "create") {
    let rpLabel = pending.origin;
    let userLabel = "";
    try {
      const opts = JSON.parse(pending.requestJson);
      rpLabel = opts.rp?.name ?? opts.rp?.id ?? rpLabel;
      userLabel = opts.user?.name ?? "";
    } catch { /* labels are cosmetic; the ceremony re-parses strictly */ }
    root.append(
      el("h2", {}, "Create a passkey?"),
      el("p", { class: "lede" },
        `${rpLabel} wants to create a passkey${userLabel ? ` for ${userLabel}` : ""}. ` +
        "It will be saved inside your encrypted vault. You unlocked your vault just now, and that unlock is the verification for this passkey."),
      button("Create passkey", () => done(async () => {
        const res = await createCredential(session, {
          origin: pending.origin,
          optionsJson: pending.requestJson,
          userVerified: true,
        });
        await persist();
        await completePasskeyRequest(pending.bridgeId, JSON.stringify(res));
      }), "primary"),
      cancel,
      status,
    );
    render(root);
    armAutoLock();
    return;
  }

  // kind === "get"
  let rpId = pending.origin;
  try {
    const opts = JSON.parse(pending.requestJson);
    rpId = opts.rpId ?? opts.rp?.id ?? new URL(pending.origin).hostname;
  } catch {
    try { rpId = new URL(pending.origin).hostname; } catch { /* ceremony validates */ }
  }
  const candidates = session.listPasskeys().filter((e) => e.passkey?.rp_id === rpId || e.service === rpId);
  root.append(el("h2", {}, "Sign in with a passkey?"));
  if (candidates.length === 0) {
    root.append(
      el("p", { class: "lede" },
        `You have no passkey for ${rpId} in this vault.`),
      button("Back", async () => {
        await failPasskeyRequest(pending.bridgeId, "no-credential");
        renderUnlocked();
      }, "primary"),
      status,
    );
    render(root);
    armAutoLock();
    return;
  }
  root.append(el("p", { class: "lede" },
    `Use a passkey to sign in to ${rpId}? You unlocked your vault just now, and that unlock is the verification.`));
  for (const entry of candidates) {
    root.append(button(
      `Sign in as ${entry.passkey!.user_name || entry.username}`,
      () => done(async () => {
        const res = await getAssertion(session, {
          origin: pending.origin,
          optionsJson: pending.requestJson,
          userVerified: true,
          selectCredentialId: b64urlEncode(b64decode(entry.passkey!.credential_id)),
        });
        await persist();
        await completePasskeyRequest(pending.bridgeId, JSON.stringify(res));
      }),
      "primary",
    ));
  }
  root.append(cancel, status);
  render(root);
  armAutoLock();
}

function renderUnlocked(selectedId?: string): void {
  const session = state.session!;
  const root = el("section", { class: "screen" });
  root.append(el("h2", {}, "Your passwords"));
  const defaultRotateDays = session.vaultSettings().default_rotate_days;

  const dueCount = rotationDueCount(session.listEntries(), defaultRotateDays);
  if (dueCount > 0) {
    root.append(
      el("p", { class: "alert alert-info", role: "note" },
        `${dueCount} password${dueCount === 1 ? " is" : "s are"} due for a change — see Password rotation below.`),
    );
  }

  if (session.auditSealed) {
    root.append(
      el("p", { class: "alert alert-info", role: "note" },
        "This vault was sealed by the desktop app's audit log. The app can't check that log here, so it can't confirm nothing was rolled back. Your passwords themselves are fully verified."),
    );
  }

  const toolbar = el("div", { class: "toolbar" });
  const search = input({ type: "search", placeholder: "Search service, name, or tag", "aria-label": "Search your passwords" });
  toolbar.append(search, button("Lock now", () => lock()));
  root.append(toolbar);

  const listRegion = el("div", { class: "entry-list" });
  root.append(listRegion);

  const detail = el("div", { class: "detail" });
  root.append(detail);

  root.append(
    button("Add a password", () => renderEditor(null, selectedId), "primary"),
  );
  root.append(rotationPanel());
  root.append(settingsPanel());

  const drawList = () => {
    listRegion.replaceChildren();
    const entries = session.searchEntries(search.value.trim());
    if (entries.length === 0) {
      listRegion.append(
        el("p", { class: "status" },
          search.value.trim() ? "Nothing matches that search." : "No passwords yet. Add your first one below."),
      );
    }
    const sorted = [...entries].sort((a, b) =>
      a.favourite === b.favourite
        ? a.service.localeCompare(b.service)
        : a.favourite ? -1 : 1,
    );
    for (const entry of sorted) {
      const item = el("button", {
        type: "button",
        class: `entry-item${entry.id === selectedId ? " selected" : ""}`,
        "aria-current": entry.id === selectedId ? "true" : "false",
      });
      item.append(
        el("span", { class: "entry-service" }, (entry.favourite ? "★ " : "") + entry.service),
        el("span", { class: "entry-user" }, entry.username),
      );
      if (entry.kind === "passkey") {
        item.append(el("span", { class: "entry-badge" }, "Passkey"));
      }
      if (entry.totp_secret) {
        const code = el("span", { class: "entry-totp", "data-totp-for": entry.id }, "······");
        item.append(code);
      }
      const rState = rotationStatus(entry, defaultRotateDays).state;
      if (rState === "overdue" || rState === "due_soon") {
        item.append(el("span", { class: "entry-rotation" },
          rState === "overdue" ? "⚠️ change overdue" : "⏰ change due"));
      }
      item.addEventListener("click", () => {
        renderUnlocked(entry.id);
      });
      listRegion.append(item);
    }
  };

  search.addEventListener("input", drawList);
  drawList();

  if (selectedId) {
    try {
      detail.append(entryDetail(session.getEntry(selectedId)));
    } catch {
      /* entry was deleted */
    }
  }

  render(root);
  armAutoLock();

  // Live TOTP codes.
  const tick = async () => {
    if (!state.session) return;
    for (const node of document.querySelectorAll<HTMLElement>("[data-totp-for]")) {
      const entry = session.listEntries().find((e) => e.id === node.dataset.totpFor);
      if (entry?.totp_secret) {
        node.textContent = `Code: ${await totpNow(entry.totp_secret)} (${totpSecondsRemaining()}s)`;
      }
    }
  };
  void tick();
  state.totpTimer = window.setInterval(() => void tick(), 1000);
}

/** The calm Rotation section of the unlocked screen: only what
 * needs attention (due soon, overdue, date not recorded), each
 * with its plain-language line. No nagging anywhere else. */
function rotationPanel(): HTMLElement {
  const session = state.session!;
  const panel = el("section", { class: "card rotation", "aria-label": "Password rotation" });
  panel.append(el("h3", {}, "Password rotation"));
  const defaultDays = session.vaultSettings().default_rotate_days;
  const rows = rotationReport(session.listEntries(), defaultDays)
    .filter((r) => r.state === "overdue" || r.state === "due_soon" || r.state === "unknown");
  if (rows.length === 0) {
    panel.append(el("p", { class: "status" }, "Nothing needs changing right now."));
    return panel;
  }
  for (const r of rows) {
    const line = rotationLine(
      { password_set_at: r.password_set_at, rotate_days: r.rotate_days }, null);
    const suffix = r.state === "overdue" ? " — overdue"
      : r.state === "due_soon" ? " — due soon" : "";
    const item = el("button", { type: "button", class: "entry-item" });
    item.append(
      el("span", { class: "entry-service" }, r.service),
      el("span", { class: "entry-user" }, `${line}${suffix}`),
    );
    item.addEventListener("click", () => renderUnlocked(r.id));
    panel.append(item);
  }
  return panel;
}

function entryDetail(entry: VaultEntry): HTMLElement {
  const session = state.session!;
  const box = el("article", { class: "card", "aria-label": `${entry.service} details` });
  box.append(el("h3", {}, (entry.favourite ? "★ " : "") + entry.service));
  const status = el("p", { class: "status", "aria-live": "polite" });

  if (entry.kind === "passkey" && entry.passkey) {
    // Passkeys have no password fields: they are used at sign-in
    // time through the system passkey picker, never copied or shown.
    const rec = entry.passkey;
    const row = (labelText: string, value: string) => {
      const r = el("div", { class: "kv" });
      r.append(el("span", { class: "kv-label" }, labelText), el("span", { class: "kv-value" }, value));
      box.append(r);
    };
    box.append(el("p", {}, "Passkey — sign in without a password."));
    row("Website", rec.rp_id);
    row("User", rec.user_name || "—");
    if (rec.user_display_name) row("Name", rec.user_display_name);
    row("Created", new Date(rec.created_at * 1000).toLocaleDateString());
    row("Times used", String(rec.sign_count));
    if (entry.notes) row("Notes", entry.notes);
    box.append(el("p", { class: "hint" },
      "To use this passkey, go to the site's sign-in page and choose the passkey option — pick MyKey when your phone asks where your passkeys are. " +
      "Deleting it here means this device can no longer sign in with it; the site may still list it until you remove it there too."));
    const actions = el("div", { class: "action-row" });
    actions.append(
      button("Delete", async (ev) => {
        const btn = ev.currentTarget as HTMLButtonElement;
        if (btn.dataset.armed !== "1") {
          btn.dataset.armed = "1";
          btn.textContent = "Tap again to delete for good";
          return;
        }
        await session.deleteEntry(entry.id);
        await persist();
        renderUnlocked();
      }, "danger"),
    );
    box.append(actions, status);
    return box;
  }

  const showRow = (labelText: string, value: string, copyLabel?: string) => {
    const row = el("div", { class: "kv" });
    row.append(el("span", { class: "kv-label" }, labelText), el("span", { class: "kv-value" }, value));
    if (copyLabel) {
      row.append(button(copyLabel, () => copySecret(value, labelText, status)));
    }
    box.append(row);
  };

  showRow("Username", entry.username || "—", entry.username ? "Copy" : undefined);
  const pwRow = el("div", { class: "kv" });
  const pwValue = el("span", { class: "kv-value" }, "••••••••");
  let shown = false;
  const showBtn = button("Show", () => {
    shown = !shown;
    pwValue.textContent = shown ? entry.password : "••••••••";
    showBtn.textContent = shown ? "Hide" : "Show";
  });
  pwRow.append(el("span", { class: "kv-label" }, "Password"), pwValue, showBtn,
    button("Copy", () => copySecret(entry.password, "Password", status)));
  if (pendingAutofill?.kind === "fill" && state.session) {
    const session = state.session;
    const req = pendingAutofill;
    const fillBtn = button("Fill this into the other app", async () => {
      const done = await completeAutofillFill(req.token, entry.username, entry.password);
      if (done) {
        pendingAutofill = null;
        status.textContent = "Sent back to the other app. If it did not fill, tap the field there once more.";
      } else {
        status.textContent = "That autofill request is no longer waiting (it may have timed out).";
      }
    }, "primary");
    box.append(fillBtn);
    if (req.packageName && !req.webDomain && classifyAppMatch(entry.android_app, req.packageName, req.certSha256) === "unbound") {
      const linkBtn = button(`Link this entry to ${req.appLabel ?? req.packageName}`, async () => {
        if (!window.confirm(
          `Link "${entry.service}" to the app "${req.appLabel ?? req.packageName}" (${req.packageName})?\n\n` +
          "MyKey checks the app's signing certificate, so a different app — or a re-signed copy — will not be filled silently. You can unlink at any time from this entry.",
        )) return;
        await session.updateEntry(entry.id, {
          android_app: {
            package: req.packageName!,
            cert_sha256: req.certSha256 ?? "",
            ...(req.appLabel ? { label: req.appLabel } : {}),
          },
        });
        await persist();
        status.textContent = "Linked. This entry will be offered first for that app.";
        renderUnlocked(entry.id);
      });
      box.append(linkBtn);
    }
  }
  if (entry.android_app) {
    box.append(
      el("p", { class: "hint" },
        `Linked Android app: ${entry.android_app.label ?? entry.android_app.package} (${entry.android_app.package}). ` +
        "Shown for information — the link lives in the encrypted entry and travels with the vault."),
      button("Unlink Android app", async () => {
        if (!state.session) return;
        await state.session.updateEntry(entry.id, { android_app: null });
        await persist();
        renderUnlocked(entry.id);
      }),
    );
  }
  box.append(pwRow);

  if (entry.totp_secret) {
    const totpRow = el("div", { class: "kv" });
    const totpValue = el("span", { class: "kv-value code", "data-totp-for": entry.id }, "······");
    totpRow.append(el("span", { class: "kv-label" }, "Sign-in code"), totpValue,
      button("Copy", async () => {
        await copySecret(await totpNow(entry.totp_secret), "Sign-in code", status);
      }));
    box.append(totpRow);
  }
  if (entry.url) showRow("Website", entry.url);
  if (entry.notes) showRow("Notes", entry.notes);
  if (entry.tags.length) showRow("Tags", entry.tags.join(", "));
  showRow("Password age",
    rotationLine(entry, session.vaultSettings().default_rotate_days));

  const actions = el("div", { class: "action-row" });
  actions.append(
    button("Edit", () => renderEditor(entry, entry.id)),
    button("Mark as changed today", async () => {
      await session.markPasswordChanged(entry.id);
      await persist();
      renderUnlocked(entry.id);
    }),
    button("Delete", async (ev) => {
      const btn = ev.currentTarget as HTMLButtonElement;
      if (btn.dataset.armed !== "1") {
        btn.dataset.armed = "1";
        btn.textContent = "Tap again to delete for good";
        return;
      }
      await session.deleteEntry(entry.id);
      await persist();
      renderUnlocked();
    }, "danger"),
  );
  box.append(actions, status);
  return box;
}

/** Strength estimate for the editor's meter: length and variety,
 * shown as five segments plus a word — never colour alone. */
function passwordStrength(pw: string): { score: number; word: string } {
  if (!pw) return { score: 0, word: "" };
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (pw.length >= 16) score++;
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/]
    .filter((r) => r.test(pw)).length;
  if (classes >= 3) score++;
  if (classes === 4 && pw.length >= 12) score++;
  const words = ["", "Very weak", "Weak", "Fair", "Strong", "Excellent"];
  return { score: Math.min(5, score), word: words[Math.min(5, score)]! };
}

function strengthMeter(): {
  root: HTMLElement;
  update: (pw: string) => void;
} {
  const segs: HTMLElement[] = [];
  const bar = el("div", { class: "meter", "aria-hidden": "true" });
  for (let i = 0; i < 5; i++) {
    const seg = el("span", { class: "meter-seg" });
    segs.push(seg);
    bar.append(seg);
  }
  const word = el("p", { class: "meter-word", "aria-live": "polite" });
  const root = el("div", {}, bar, word);
  return {
    root,
    update(pw: string) {
      const { score, word: label } = passwordStrength(pw);
      segs.forEach((seg, i) => {
        seg.classList.toggle("on", i < score);
        seg.dataset.level = String(Math.max(1, score));
      });
      word.textContent = pw ? `Password strength: ${label}` : "";
    },
  };
}

function renderEditor(entry: VaultEntry | null, backTo?: string): void {
  const session = state.session!;
  const root = el("section", { class: "screen" });
  root.append(el("h2", {}, entry ? `Edit ${entry.service}` : "Add a password"));
  const error = el("p", { class: "alert alert-error hidden", role: "alert" });
  const f = {
    service: input({ autocomplete: "off", value: entry?.service ?? "" }),
    username: input({ autocomplete: "off", value: entry?.username ?? "" }),
    password: input({ type: "text", autocomplete: "off", value: entry?.password ?? "" }),
    url: input({ inputmode: "url", autocomplete: "off", value: entry?.url ?? "" }),
    totp: input({ autocomplete: "off", value: entry?.totp_secret ?? "" }),
    tags: input({ autocomplete: "off", value: entry?.tags.join(", ") ?? "" }),
  };
  const notes = el("textarea", { class: "text-input", rows: "3" }) as HTMLTextAreaElement;
  notes.value = entry?.notes ?? "";
  const favourite = el("input", { type: "checkbox" }) as HTMLInputElement;
  favourite.checked = entry?.favourite ?? false;

  const meter = strengthMeter();
  f.password.addEventListener("input", () => meter.update(f.password.value));
  meter.update(f.password.value);

  // Per-entry rotation override: vault default, never, a preset
  // period, or a custom number of days.
  const rotateSelect = el("select", { class: "text-input" }) as HTMLSelectElement;
  const ROTATE_PRESETS = ["30", "90", "180", "365"];
  for (const [label, value] of [
    ["Use the vault default", "default"],
    ["Never — don't remind me about this one", "never"],
    ...ROTATE_PRESETS.map((d) => [`Every ${d} days`, d] as [string, string]),
    ["Custom…", "custom"],
  ] as [string, string][]) {
    rotateSelect.append(el("option", { value }, label));
  }
  const rotateCustom = input({ type: "number", min: "1", max: "36500", inputmode: "numeric" });
  const currentRotate = entry?.rotate_days ?? null;
  if (currentRotate === null) rotateSelect.value = "default";
  else if (currentRotate === 0) rotateSelect.value = "never";
  else if (ROTATE_PRESETS.includes(String(currentRotate))) {
    rotateSelect.value = String(currentRotate);
  } else {
    rotateSelect.value = "custom";
    rotateCustom.value = String(currentRotate);
  }
  const rotateCustomField = field("Custom period (days)", rotateCustom);
  const syncRotateCustom = () => {
    rotateCustomField.classList.toggle("hidden", rotateSelect.value !== "custom");
  };
  rotateSelect.addEventListener("change", syncRotateCustom);
  syncRotateCustom();
  const readRotateDays = (): number | null => {
    if (rotateSelect.value === "default") return null;
    if (rotateSelect.value === "never") return 0;
    if (rotateSelect.value === "custom") {
      const days = Number(rotateCustom.value);
      if (!Number.isInteger(days) || days < 1) {
        throw new Error("Type a whole number of days (1 or more), or pick another choice.");
      }
      return days;
    }
    return Number(rotateSelect.value);
  };

  const form = el("form", { class: "form" });
  form.append(
    field("Service or app name", f.service),
    field("Username or email", f.username),
    field("Password", f.password),
    meter.root,
    button("Make a strong password for me", () => {
      f.password.value = generatePassword(20);
      f.password.type = "text";
      meter.update(f.password.value);
    }),
    field("Website (optional)", f.url),
    field("Notes (optional)", notes),
    field("Sign-in code secret (optional)", f.totp,
      "The setup key from the service, if it uses one-time sign-in codes."),
    field("Tags (optional, separated by commas)", f.tags),
    el("label", { class: "checkbox" }, favourite, " Favourite"),
    field("Remind me to change this password", rotateSelect,
      "MyKey notes the day each password was set and works out the change date from this."),
    rotateCustomField,
    error,
  );
  const submit = button(entry ? "Save changes" : "Save password", async () => {}, "primary");
  submit.type = "submit";
  form.append(submit, button("Cancel", () => renderUnlocked(backTo)));
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    error.classList.add("hidden");
    const values = {
      service: f.service.value.trim(),
      username: f.username.value,
      password: f.password.value,
      url: f.url.value.trim(),
      notes: notes.value,
      totp_secret: f.totp.value.trim(),
      tags: f.tags.value.split(",").map((t) => t.trim()).filter(Boolean),
      favourite: favourite.checked,
      rotate_days: null as number | null,
    };
    try {
      values.rotate_days = readRotateDays();
    } catch (err) {
      error.textContent = errorText(err);
      error.classList.remove("hidden");
      return;
    }
    try {
      const saved = entry
        ? await session.updateEntry(entry.id, values)
        : await session.addEntry(values);
      await persist();
      renderUnlocked(saved.id);
    } catch (err) {
      error.textContent = errorText(err);
      error.classList.remove("hidden");
    }
  });
  root.append(form);
  render(root);
  armAutoLock();
}

// ------------------------------------------------------------------
// Settings
// ------------------------------------------------------------------

function licenceBlock(status: HTMLElement): HTMLElement {
  const session = state.session!;
  const box = el("div", { class: "licence-block" });
  box.append(el("p", { class: "status" }, session.licenceStatusLine()));
  const row = el("div", { class: "action-stack" });
  row.append(button("Enter a licence key", () => renderLicenceKey()));
  if (!session.isLicensed()) {
    row.append(button("Buy a licence", () => buyLicence(status)));
  }
  row.append(button("Tip jar", () => tipJar(status)));
  box.append(row);
  return box;
}

function renderLicenceKey(): void {
  const session = state.session!;
  const root = el("section", { class: "screen" });
  root.append(el("h2", {}, "Enter a licence key"));
  root.append(
    el("p", { class: "lede" },
      "Paste the licence key from your purchase email. It is checked on this device only — nothing is sent anywhere, and it works with no connection at all."),
  );
  const error = el("p", { class: "alert alert-error hidden", role: "alert" });
  const done = el("p", { class: "alert alert-info hidden", role: "status" });
  const area = el("textarea", {
    class: "text-input", rows: "4", "aria-label": "Licence key",
    placeholder: "MKLIC1.…",
  }) as HTMLTextAreaElement;
  const form = el("div", { class: "form" });
  form.append(field("Licence key", area), error, done);
  form.append(
    button("Save my licence key", async () => {
      error.classList.add("hidden");
      done.classList.add("hidden");
      try {
        const payload = session.setLicenceKey(area.value);
        await store.setLicenceKey(session.licenceKey());
        await persist();
        done.textContent =
          `Licence active — thank you. Licensed to ${payload.licensee}: ` +
          `unlimited passwords, ${payload.max_connections} connections. ` +
          "The key is saved inside this vault (it travels with it) and on this device.";
        done.classList.remove("hidden");
      } catch (err) {
        error.textContent = errorText(err);
        error.classList.remove("hidden");
      }
    }, "primary"),
    button("Back", () => renderUnlocked()),
  );
  root.append(form);
  render(root);
  armAutoLock();
}

/** The vault's home, in Settings: the status in plain words and
 * the few actions that belong with it. Android app only — the
 * caller adds this section solely when a home copy can exist.
 * Turning it off never deletes the outside file: the status
 * line says so, and deleting it is the user's own act in their
 * file manager. */
function homeSettingsSection(): HTMLElement {
  const box = el("div", { class: "action-stack" });
  box.append(el("h3", {}, "Your vault's home"));
  const line = el("p", { class: "status", "aria-live": "polite" }, "Checking…");
  box.append(line);
  const row = el("div", { class: "action-stack" });
  box.append(row);
  void (async () => {
    const st = await homeCopy.status();
    line.textContent = st.line;
    if (st.kind === "not-setup") {
      row.append(
        button("Give your vault a home", () =>
          renderHomeSetup(() => renderUnlocked()), "primary"),
      );
    } else if (st.kind === "ok" || st.kind === "error") {
      row.append(
        button("Change folder", () => renderHomeSetup(() => renderUnlocked())),
        button("Turn off", async () => {
          await homeCopy.setEnabled(false, null);
          renderUnlocked();
        }),
      );
    } else if (st.kind === "off") {
      row.append(
        button("Turn on", async () => {
          await homeCopy.setEnabled(true, state.storedBytes);
          renderUnlocked();
        }, "primary"),
        button("Change folder", () => renderHomeSetup(() => renderUnlocked())),
      );
    } else if (st.kind === "different-vault") {
      row.append(
        button("Change folder", () => renderHomeSetup(() => renderUnlocked())),
      );
    }
    // "conflict": the line explains; it is settled at unlock.
  })();
  return box;
}

function autofillSettingsSection(): HTMLElement {
  const box = el("div", { class: "action-stack" });
  box.append(el("h3", {}, "Autofill in other apps"));
  const status = el("p", { class: "hint", role: "status" });
  box.append(status);
  void (async () => {
    const st = await autofillServiceState();
    if (!st.supported) {
      status.textContent =
        "Autofill works in the Android app. In the web app there is nothing to turn on — use copy and paste.";
      return;
    }
    status.textContent = st.enabled
      ? "MyKey Autofill is ON. Other apps and browsers can ask MyKey to fill your sign-ins — you always unlock and tap the entry first; nothing is filled on its own."
      : "MyKey Autofill is off. Turn it on in Android Settings → Passwords & accounts → Autofill service → MyKey.";
    if (!st.enabled) {
      box.append(button("Open Android autofill settings", () => void openAutofillSettings()));
    }
  })();
  return box;
}

function renderAutofillChooser(): void {
  const session = state.session;
  const req = pendingAutofill;
  if (!session || !req || req.kind !== "fill") {
    renderUnlocked();
    return;
  }
  const root = el("section", { class: "screen" });
  const target = targetName(req);
  root.append(el("h2", {}, `Fill a sign-in for ${target}`));
  root.append(
    el("p", { class: "lede" },
      "Tap the entry to send its username and password back to the app or site that asked. Nothing is filled until you tap."),
  );
  const status = el("p", { class: "hint", role: "status" });
  const groups = groupEntriesForTarget(session.listEntries(), req);
  const fillWith = async (entry: VaultEntry, linkFirst: boolean) => {
    try {
      if (linkFirst && req.packageName) {
        if (!window.confirm(
          `Link "${entry.service}" to the app "${req.appLabel ?? req.packageName}" (${req.packageName})?\n\n` +
          "MyKey checks the app's signing certificate, so a different app — or a re-signed copy — will not be filled silently. You can unlink at any time from the entry.",
        )) return;
        await session.updateEntry(entry.id, {
          android_app: {
            package: req.packageName,
            cert_sha256: req.certSha256 ?? "",
            ...(req.appLabel ? { label: req.appLabel } : {}),
          },
        });
        await persist();
      }
      const done = await completeAutofillFill(req.token, entry.username, entry.password);
      pendingAutofill = null;
      if (done) {
        status.textContent = "Sent back. If the fields did not fill, tap the password field in the other app once more.";
      } else {
        status.textContent = "That request is no longer waiting (it may have timed out). Go back to the other app and tap its password field again.";
      }
    } catch (err) {
      status.textContent = errorText(err);
    }
  };
  const entryButton = (entry: VaultEntry, linkFirst: boolean) => {
    const label = chooserLabel(entry);
    return button(`${label.title} — ${label.subtitle}`, () => void fillWith(entry, linkFirst), "primary");
  };

  if (groups.matched.length > 0) {
    root.append(el("h3", {}, req.webDomain ? "Matching this site" : "Linked to this app"));
    for (const e of groups.matched) root.append(entryButton(e, false));
  }
  if (groups.certMismatch.length > 0) {
    root.append(el("h3", {}, "Linked app — signature changed"));
    root.append(
      el("p", { class: "alert alert-warn", role: "alert" },
        "This app's signing certificate does not match the one saved with the entry below. It may have been re-signed or replaced. " +
        "It is NOT offered for filling. If you trust this app, open the entry from your vault list and link it again."),
    );
    for (const e of groups.certMismatch) {
      root.append(el("p", { class: "hint" }, `${e.service} — ${e.username}`));
    }
  }
  const showAll = button("Show all entries", () => {
    const list = el("div", { class: "action-stack" });
    for (const e of groups.others) {
      const row = el("div", { class: "action-stack" });
      row.append(entryButton(e, false));
      if (req.packageName && !req.webDomain && classifyAppMatch(e.android_app, req.packageName, req.certSha256) === "unbound") {
        row.append(button(`Link ${e.service} to this app and fill`, () => void fillWith(e, true)));
      }
      row.append(button("Copy password instead", () => void copySecret(e.password, "Password", status)));
      list.append(row);
    }
    showAll.replaceWith(list);
  });
  if (groups.others.length > 0) root.append(showAll);
  if (groups.matched.length === 0 && groups.others.length === 0 && groups.certMismatch.length === 0) {
    root.append(el("p", { class: "hint" }, "Your vault has no entries yet. Add one from the vault home screen, then come back."));
  }
  root.append(
    status,
    button("Not now", () => {
      void cancelPendingAutofill();
      renderUnlocked();
    }),
    button("Lock", () => lock()),
  );
  render(root);
}

function renderAutofillSave(): void {
  const session = state.session;
  const req = pendingAutofill;
  if (!session || !req || req.kind !== "save") {
    renderUnlocked();
    return;
  }
  const root = el("section", { class: "screen" });
  root.append(el("h2", {}, "Save this sign-in to MyKey?"));
  root.append(
    el("p", { class: "lede" },
      `You just signed in to ${targetName(req)}. Review it below — nothing is saved until you tap Save.`),
  );
  const status = el("p", { class: "hint", role: "status" });
  status.textContent = "Getting the sign-in details…";
  const serviceInput = input({ type: "text", value: req.webDomain ?? req.appLabel ?? "", autocomplete: "off" });
  const userInput = input({ type: "text", autocomplete: "off" });
  const passInput = input({ type: "password", autocomplete: "off" });
  const urlInput = input({ type: "url", value: req.webDomain ?? "", autocomplete: "off" });
  const form = el("form", { class: "form" });
  form.append(
    field("Service", serviceInput),
    field("Username", userInput),
    field("Password", passInput),
    field("Website", urlInput),
  );
  void (async () => {
    const values = await pendingAutofillSaveValues(req.token);
    if (!values) {
      status.textContent = "Those sign-in details are no longer available (the request may have timed out). Nothing was saved.";
      return;
    }
    userInput.value = values.username;
    passInput.value = values.password;
    status.textContent = "";
  })();
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const service = serviceInput.value.trim();
    if (!service) {
      status.textContent = "Give the entry a service name first.";
      return;
    }
    if (session.listEntries().length >= session.entryLimit()) {
      status.textContent =
        "Your vault has reached the free limit, so this sign-in was not saved. Unlock MyKey with a licence to add more.";
      return;
    }
    try {
      const newEntry = await session.addEntry({
        service,
        username: userInput.value.trim(),
        password: passInput.value,
        url: urlInput.value.trim(),
        notes: "",
        totp_secret: "",
        tags: [],
        favourite: false,
        android_app:
          !req.webDomain && req.packageName && req.certSha256
            ? {
                package: req.packageName,
                cert_sha256: req.certSha256,
                ...(req.appLabel ? { label: req.appLabel } : {}),
              }
            : null,
      });
      await persist();
      await acknowledgeAutofillSave(req.token);
      pendingAutofill = null;
      passInput.value = "";
      renderUnlocked(newEntry.id);
    } catch (err) {
      status.textContent = errorText(err);
    }
  });
  const discard = button("Discard", async () => {
    passInput.value = "";
    await acknowledgeAutofillSave(req.token);
    pendingAutofill = null;
    renderUnlocked();
  });
  form.append(button("Save to MyKey", () => form.requestSubmit(), "primary"), discard);
  root.append(form, status);
  render(root);
}

function settingsPanel(): HTMLElement {
  const session = state.session!;
  const panel = el("section", { class: "card settings", "aria-label": "Settings" });
  panel.append(el("h3", {}, "Settings"));
  const status = el("p", { class: "status", "aria-live": "polite" });
  panel.append(licenceBlock(status));

  // Auto-lock
  const lockSelect = el("select", { class: "text-input" }) as HTMLSelectElement;
  for (const [label, value] of [
    ["After 1 minute", "1"], ["After 5 minutes", "5"],
    ["After 15 minutes", "15"], ["Never (not recommended)", "0"],
  ] as const) {
    const opt = el("option", { value }, label);
    if (Number(value) === state.settings.autoLockMinutes) opt.selected = true;
    lockSelect.append(opt);
  }
  lockSelect.addEventListener("change", async () => {
    state.settings = { ...state.settings, autoLockMinutes: Number(lockSelect.value) };
    await store.setSettings(state.settings);
    armAutoLock();
    status.textContent = "Auto-lock setting saved.";
  });
  panel.append(field("Lock the vault when it's been quiet", lockSelect));

  const hideBox = el("input", { type: "checkbox" }) as HTMLInputElement;
  hideBox.checked = state.settings.lockOnHide;
  hideBox.addEventListener("change", async () => {
    state.settings = { ...state.settings, lockOnHide: hideBox.checked };
    await store.setSettings(state.settings);
  });
  panel.append(el("label", { class: "checkbox" }, hideBox,
    " Lock when the app is hidden or the screen turns off"));

  // Vault-wide password rotation default (stored in the encrypted
  // vault itself, so every client agrees). Per-entry choices win.
  const vaultDefault = session.vaultSettings().default_rotate_days;
  const rotateDefaultSelect = el("select", { class: "text-input" }) as HTMLSelectElement;
  const ROTATE_DEFAULT_PRESETS = ["30", "90", "180", "365"];
  for (const [label, value] of [
    ["No rotation by default", "never"],
    ...ROTATE_DEFAULT_PRESETS.map((d) => [`Change every ${d} days`, d] as [string, string]),
    ["Custom…", "custom"],
  ] as [string, string][]) {
    rotateDefaultSelect.append(el("option", { value }, label));
  }
  const rotateDefaultCustom = input({ type: "number", min: "1", max: "36500", inputmode: "numeric" });
  if (vaultDefault === null || vaultDefault === 0) rotateDefaultSelect.value = "never";
  else if (ROTATE_DEFAULT_PRESETS.includes(String(vaultDefault))) {
    rotateDefaultSelect.value = String(vaultDefault);
  } else {
    rotateDefaultSelect.value = "custom";
    rotateDefaultCustom.value = String(vaultDefault);
  }
  const rotateDefaultCustomField = field("Custom default period (days)", rotateDefaultCustom);
  const applyRotateDefault = async (days: number | null) => {
    session.setDefaultRotateDays(days);
    await persist();
    renderUnlocked();
  };
  rotateDefaultSelect.addEventListener("change", async () => {
    rotateDefaultCustomField.classList.toggle(
      "hidden", rotateDefaultSelect.value !== "custom");
    if (rotateDefaultSelect.value === "never") await applyRotateDefault(null);
    else if (rotateDefaultSelect.value !== "custom") {
      await applyRotateDefault(Number(rotateDefaultSelect.value));
    }
  });
  rotateDefaultCustom.addEventListener("change", async () => {
    const days = Number(rotateDefaultCustom.value);
    if (Number.isInteger(days) && days >= 1) await applyRotateDefault(days);
  });
  rotateDefaultCustomField.classList.toggle(
    "hidden", rotateDefaultSelect.value !== "custom");
  panel.append(
    field("Password change reminders (vault default)", rotateDefaultSelect,
      "Passwords are due for a change this long after they were set, unless an entry has its own period."),
    rotateDefaultCustomField,
  );

  // Clipboard clear delay — bounded by the product rule (1–5
  // minutes; platform/clipboard.ts clamps anything outside).
  const clipSelect = el("select", { class: "text-input" }) as HTMLSelectElement;
  for (const [label, value] of [
    ["1 minute", "60"], ["2 minutes", "120"], ["3 minutes", "180"],
    ["4 minutes", "240"], ["5 minutes", "300"],
  ] as const) {
    const opt = el("option", { value }, label);
    if (Number(value) === clampClipboardClearSeconds(state.settings.clipboardClearSeconds)) {
      opt.selected = true;
    }
    clipSelect.append(opt);
  }
  clipSelect.addEventListener("change", async () => {
    state.settings = {
      ...state.settings,
      clipboardClearSeconds: clampClipboardClearSeconds(Number(clipSelect.value)),
    };
    await store.setSettings(state.settings);
    status.textContent = "Clipboard clear time saved.";
  });
  panel.append(field("Clear copied passwords after", clipSelect));

  const actions = el("div", { class: "action-stack" });
  actions.append(
    button("Download my vault file", async () => {
      const ok = await exportFile(VAULT_FILENAME, state.storedBytes ?? (await session.serialize()));
      status.textContent = ok
        ? "Vault file saved. Keep it somewhere safe — it's encrypted, but it's the only copy on some setups."
        : "Save cancelled.";
    }),
    button(session.hasRecovery() ? "Replace my recovery phrase" : "Set up a recovery phrase",
      () => renderPhraseSetup(session, false)),
    button("Change master password", () => renderChangeMaster()),
    button("Save a backup package", async () => {
      try {
        await doExportBackup();
      } catch (err) {
        status.textContent = errorText(err);
      }
    }),
    button("Backup targets & pairing", () => void renderPairings()),
    button("Appearance — colours and skins", () => renderAppearance()),
    button("Import passwords from a browser file", () => renderImportCsv()),
    button("Export passwords as a readable file (CSV)", () => renderExportCsv()),
    button("Help and questions", () => renderHelp("unlocked")),
    button("About MyKey", () => renderAbout(() => renderUnlocked())),
  );

  if (syncFolderSupported()) {
    actions.append(
      button(state.syncHandle ? "Save vault to my sync folder now" : "Use a sync folder (e.g. your cloud drive)",
        async () => {
          if (!state.syncHandle) {
            const handle = await chooseSyncFolder();
            if (!handle) return;
            state.syncHandle = handle;
            await store.setSyncDirHandle(handle);
          }
          const blocked = syncGate("push");
          if (blocked) {
            status.textContent = blocked;
            return;
          }
          const ok = await syncFolderPush(state.syncHandle, state.storedBytes ?? (await session.serialize()));
          status.textContent = ok
            ? "Vault saved to your folder. Your cloud app carries the encrypted file; MyKey itself never connects anywhere."
            : "Couldn't write to that folder. It may need permission again.";
        }),
      button("Load the vault from my sync folder", async () => {
        if (!state.syncHandle) {
          status.textContent = "Choose a sync folder first (button above).";
          return;
        }
        const blockedPull = syncGate("pull");
        if (blockedPull) {
          status.textContent = blockedPull;
          return;
        }
        const bytes = await syncFolderPull(state.syncHandle);
        if (!bytes) {
          status.textContent = "No vault file in that folder yet.";
          return;
        }
        if (!window.confirm(
          "Replace the vault on this device with the folder's copy? Passwords added here since the last save to the folder will be lost.",
        )) return;
        state.storedBytes = bytes;
        await store.setVaultBytes(bytes);
        await homeCopy.adopt(bytes);
        state.homeConflict = null;
        lock("Vault replaced from your sync folder. Unlock to open it.");
      }),
    );
  } else if (isNativeApp()) {
    // The WebView has no folder picker of its own. The vault's
    // home (the section above) uses the native folder bridge;
    // sync here stays an honest file flow through the user's own
    // cloud app — labelled as exactly that.
    actions.append(
      button("Load a vault file from my cloud app", async () => {
        const picked = await pickFile();
        if (!picked) return;
        const pickedId = vaultIdOf(picked.bytes);
        if (!pickedId) {
          status.textContent = "That file isn't a MyKey vault file.";
          return;
        }
        const message =
          pickedId === session.vaultId
            ? "Replace the vault on this phone with this file's copy? Do this when the file is the newer one — changes made here since then will be lost."
            : "This file holds a different vault from the one open now. Replace the vault on this phone with it? The vault open now stays safe in its own file, wherever you saved it.";
        if (!window.confirm(message)) return;
        state.storedBytes = picked.bytes;
        await store.setVaultBytes(picked.bytes);
        await homeCopy.adopt(picked.bytes);
        state.homeConflict = null;
        lock("Vault loaded from the file. Unlock to open it.");
      }),
    );
    panel.append(el("p", { class: "hint" },
      "Syncing in the app works through files: “Download my vault file” saves the encrypted vault into your cloud app (Drive, iCloud, and the like), and “Load a vault file” brings a newer copy back. MyKey itself never connects anywhere — your cloud app carries the file."));
  } else {
    panel.append(el("p", { class: "hint" },
      "Folder sync needs a desktop Chromium browser. In this browser, use “Download my vault file”, carry it with your cloud app, and choose “Open a vault file” on the other device."));
  }

  if (isNativeApp()) {
    const toggle = button(
      state.settings.deviceSlotEnabled ? "Turn off fingerprint unlock" : "Turn on fingerprint unlock",
      async () => {
        if (state.settings.deviceSlotEnabled) {
          session.removeSlot(DEVICE_SLOT_ID);
          await removeDeviceWrapKey();
          state.settings = { ...state.settings, deviceSlotEnabled: false };
          await store.setSettings(state.settings);
          await persist();
          renderUnlocked();
          return;
        }
        if (!(await biometricAvailable())) {
          status.textContent = "No fingerprint or face unlock is set up on this phone.";
          return;
        }
        const wrapKey = randomBytes(32);
        await session.addWrappedSlot(DEVICE_SLOT_ID, wrapKey);
        await storeDeviceWrapKey(b64encode(wrapKey));
        wrapKey.fill(0);
        state.settings = { ...state.settings, deviceSlotEnabled: true };
        await store.setSettings(state.settings);
        await persist();
        renderUnlocked();
      },
    );
    actions.append(toggle);
  }

  if (homeCopy.supported()) {
    panel.append(homeSettingsSection());
  }
  panel.append(actions, status);
  panel.append(autofillSettingsSection());
  panel.append(
    el("p", { class: "hint" }, `${BRAND.productName} ${"2.2.0"} · ${BRAND.vendor}`),
    el("p", { class: "hint" }, BRAND.attribution),
  );
  return panel;
}

function renderChangeMaster(): void {
  const session = state.session!;
  const root = el("section", { class: "screen" });
  root.append(el("h2", {}, "Change master password"));
  const error = el("p", { class: "alert alert-error hidden", role: "alert" });
  const pw = input({ type: "password", autocomplete: "new-password" });
  const pw2 = input({ type: "password", autocomplete: "new-password" });
  const form = el("form", { class: "form" });
  form.append(field("New master password (at least 12 characters)", pw),
    field("Type it again", pw2), error);
  const submit = button("Change password", async () => {}, "primary");
  submit.type = "submit";
  form.append(submit, button("Cancel", () => renderUnlocked()));
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    error.classList.add("hidden");
    if (pw.value !== pw2.value) {
      error.textContent = "The two passwords don't match.";
      error.classList.remove("hidden");
      return;
    }
    try {
      await session.changeMaster(pw.value);
      await persist();
      renderUnlocked();
    } catch (err) {
      error.textContent = errorText(err);
      error.classList.remove("hidden");
    }
  });
  root.append(form);
  render(root);
  armAutoLock();
}

// ------------------------------------------------------------------
// Appearance (skins)
// ------------------------------------------------------------------

function skinSwatches(choiceId: string): HTMLElement {
  const wrap = el("span", { class: "swatches" });
  const dot = (colour: string) => {
    const d = el("span", { class: "swatch" });
    d.style.background = colour;
    return d;
  };
  if (choiceId === "device") {
    wrap.append(
      dot(THEMES[DEVICE_LIGHT]!.tokens.brand),
      dot(THEMES[DEVICE_DARK]!.tokens.brand),
    );
    return wrap;
  }
  const def = THEMES[choiceId]!;
  wrap.append(dot(def.tokens.paper), dot(def.tokens.brand), dot(def.tokens.accent));
  if (choiceId === "chakra") {
    const band = el("span", { class: "swatch-band" });
    band.style.background =
      `linear-gradient(90deg, ${CHAKRA_SPECTRUM.join(", ")})`;
    wrap.append(band);
  }
  return wrap;
}

function renderAppearance(): void {
  const root = el("section", { class: "screen" });
  root.append(el("h2", {}, "Appearance"));
  root.append(
    el("p", { class: "lede" },
      "Pick the colours that feel right to you. Tapping a skin changes the whole app at once, so you can see it before you decide. Your choice is saved on this device only."),
  );
  const list = el("div", { class: "skin-list" });
  const draw = () => {
    list.replaceChildren();
    const choice = currentThemeChoice();
    const option = (id: string, name: string, blurb: string) => {
      const active = choice === id;
      const btn = el("button", {
        type: "button",
        class: "skin-option",
        "aria-pressed": active ? "true" : "false",
      });
      btn.append(
        skinSwatches(id),
        el("span", { class: "skin-text" },
          el("span", { class: "skin-name" }, name),
          el("span", { class: "skin-blurb" }, blurb)),
      );
      if (active) btn.append(el("span", { class: "skin-now" }, "In use"));
      btn.addEventListener("click", () => {
        chooseTheme(id);
        draw();
      });
      return btn;
    };
    list.append(option(
      "device",
      "Use device settings",
      "Follows this device: light or dark, as the device itself is set.",
    ));
    for (const id of THEME_ORDER) {
      const def = THEMES[id]!;
      list.append(option(id, def.name, def.blurb));
    }
  };
  draw();
  root.append(
    list,
    el("div", { class: "action-stack" },
      button("Back", () => renderUnlocked())),
  );
  render(root);
  armAutoLock();
}

// ------------------------------------------------------------------
// CSV import (browser exports) + export
// ------------------------------------------------------------------

function renderImportCsv(): void {
  const session = state.session!;
  const root = el("section", { class: "screen" });
  root.append(el("h2", {}, "Import passwords"));
  root.append(
    el("p", { class: "lede" },
      "Bring in passwords you saved in a browser. First export them from that browser into a file (in Chrome: Settings, then Passwords, then Export). Then pick the file here. It is read on this device only and never sent anywhere — everything lands inside your encrypted vault."),
  );
  const error = el("p", { class: "alert alert-error hidden", role: "alert" });
  const work = el("div", {});
  root.append(error, work);

  let entries: ImportRecord[] = [];
  let skippedEmpty = 0;
  let policyInputs: HTMLInputElement[] = [];

  const showError = (msg: string) => {
    error.textContent = msg;
    error.classList.remove("hidden");
  };

  const chosenPolicy = (): ConflictPolicy =>
    (policyInputs.find((i) => i.checked)?.value ?? "skip") as ConflictPolicy;

  const showPreview = (formatLabel: string) => {
    work.replaceChildren();
    policyInputs = [];
    const cls = classifyImport(entries, session.listEntries());
    const box = el("div", { class: "card" });
    box.append(el("h3", {}, "Check before importing"));
    box.append(el("p", {}, `This looks like ${formatLabel}.`));
    box.append(el("p", {},
      `${entries.length} password${entries.length === 1 ? "" : "s"} in the file` +
      (skippedEmpty ? `, with ${skippedEmpty} blank row${skippedEmpty === 1 ? "" : "s"} skipped.` : ".")));
    box.append(el("p", {}, `${cls.fresh.length} are new to your vault.`));
    if (cls.duplicates.length) {
      box.append(el("p", {},
        `${cls.duplicates.length} are already in your vault with the same password — those are skipped.`));
    }
    if (cls.conflicts.length) {
      box.append(el("p", {},
        `${cls.conflicts.length} match a name already in your vault, but with a different password. What should happen to those?`));
      const group = el("div", { class: "form", role: "radiogroup",
        "aria-label": "What to do when a password differs" });
      for (const [value, label] of [
        ["skip", "Keep the password already in my vault"],
        ["overwrite", "Use the password from the file instead"],
        ["keep_both", "Keep both — add the file's as a second entry"],
      ] as const) {
        const radio = el("input", { type: "radio", name: "conflict-policy", value }) as HTMLInputElement;
        if (value === "skip") radio.checked = true;
        policyInputs.push(radio);
        group.append(el("label", { class: "radio" }, radio, ` ${label}`));
      }
      box.append(group);
    }
    const doImport = button("Add them to my vault", async () => {
      const stats = await session.importEntries(entries, chosenPolicy());
      await persist();
      const parts = [`Added ${stats.added} new password${stats.added === 1 ? "" : "s"}.`];
      if (stats.overwritten) parts.push(`Replaced ${stats.overwritten} with the file's version.`);
      if (stats.keptBoth) parts.push(`Kept both copies of ${stats.keptBoth}.`);
      if (stats.skippedConflicts) parts.push(`Left ${stats.skippedConflicts} unchanged, as you chose.`);
      if (stats.duplicates) parts.push(`Skipped ${stats.duplicates} that were already here.`);
      if (stats.heldBack) parts.push(
        `${stats.heldBack} password${stats.heldBack === 1 ? " was" : "s were"} NOT imported: the free version holds up to 50. ` +
        "Enter a licence key in Settings and import this same file again to bring them in.");
      work.replaceChildren(
        el("div", { class: "card" },
          el("h3", {}, "Import finished"),
          el("p", {}, parts.join(" ")),
          el("p", { class: "hint" },
            "You can delete the exported file now — everything you need is inside your vault."),
          button("See my passwords", () => renderUnlocked(), "primary")),
      );
    }, "primary");
    if (cls.fresh.length + cls.conflicts.length === 0) doImport.disabled = true;
    box.append(
      doImport,
      button("Choose a different file", () => renderImportCsv()),
      button("Cancel", () => renderUnlocked()),
    );
    work.append(box);
  };

  const showMapping = (headers: string[], rows: Array<Record<string, string>>) => {
    work.replaceChildren();
    const box = el("div", { class: "card" });
    box.append(el("h3", {}, "Which column is which?"));
    box.append(el("p", {},
      "We couldn't place this file on our own. Tell us which column holds each thing, and we'll take it from there."));
    const guesses: Record<string, string[]> = {
      service: ["name", "Title", "service", "Service", "site", "Site"],
      username: ["username", "Username", "login_username", "user", "email"],
      password: ["password", "Password", "login_password"],
      url: ["url", "URL", "login_uri", "website", "Website"],
      notes: ["notes", "Notes", "note"],
      totp_secret: ["totp", "login_totp", "OTPAuth", "totp_secret"],
    };
    const selects = new Map<string, HTMLSelectElement>();
    const form = el("div", { class: "form" });
    for (const [key, label] of [
      ["service", "Service or app name (needed)"],
      ["username", "Username or email"],
      ["password", "Password (needed)"],
      ["url", "Website"],
      ["notes", "Notes"],
      ["totp_secret", "Sign-in code secret"],
    ] as const) {
      const select = el("select", { class: "text-input" }) as HTMLSelectElement;
      select.append(el("option", { value: "" }, "Not in the file"));
      for (const h of headers) select.append(el("option", { value: h }, h));
      const guess = guesses[key]!.find((g) => headers.includes(g));
      if (guess) select.value = guess;
      selects.set(key, select);
      form.append(field(label, select));
    }
    box.append(form);
    box.append(
      button("Preview the import", () => {
        const mapping: GenericMapping = {};
        for (const [key, select] of selects) {
          if (select.value) {
            (mapping as Record<string, string>)[key] = select.value;
          }
        }
        if (!mapping.service || !mapping.password) {
          showError("Pick the columns for the service name and the password — those two are needed.");
          return;
        }
        error.classList.add("hidden");
        const mapped = genericMapEntries(rows, mapping);
        entries = mapped.filter((e) => e.service || e.username);
        skippedEmpty = mapped.length - entries.length;
        showPreview("a file you matched by hand");
      }, "primary"),
      button("Cancel", () => renderUnlocked()),
    );
    work.append(box);
  };

  const start = el("div", { class: "action-stack" });
  start.append(
    button("Choose the exported file", async () => {
      error.classList.add("hidden");
      const picked = await pickFile(".csv,text/csv,text/plain");
      if (!picked) return;
      const text = utf8Decode(picked.bytes);
      let parsed;
      try {
        parsed = parseImportCsv(text);
      } catch {
        showError("That file doesn't look like a password export — it needs a first row naming its columns.");
        return;
      }
      if (parsed.format === "generic") {
        let rows: Array<Record<string, string>>;
        try {
          rows = rowsFromCsv(text).rows;
        } catch {
          showError("That file doesn't look like a password export.");
          return;
        }
        showMapping(parsed.headers, rows);
        return;
      }
      const totalRows = rowsFromCsv(text).rows.length;
      entries = parsed.entries;
      skippedEmpty = Math.max(0, totalRows - entries.length);
      showPreview(
        parsed.format === "chromium"
          ? "a Chrome-family export (Chrome, Edge, Brave, and similar)"
          : "a Firefox export",
      );
    }, "primary"),
    button("Back", () => renderUnlocked()),
  );
  work.append(start);
  render(root);
  armAutoLock();
}

function renderExportCsv(): void {
  const session = state.session!;
  const root = el("section", { class: "screen" });
  root.append(el("h2", {}, "Export passwords as a readable file"));
  // Passkeys are never in a CSV — there is no readable form of a
  // passkey that would still work, and the private key must never
  // appear in a plaintext file.
  const entries = session.listEntries().filter((e) => e.kind !== "passkey");
  const passkeyCount = session.listPasskeys().length;
  const status = el("p", { class: "status", "aria-live": "polite" });

  const warning = el("div", { class: "warning-panel" });
  warning.append(
    el("h3", {}, "Please read this first"),
    el("p", {},
      "This makes a file (a CSV) that lists your passwords in plain words. It is NOT encrypted — anyone who opens it can read every password in your vault."),
    el("p", {},
      "Only make this file if you are moving your passwords somewhere else. Delete it as soon as you are finished, and empty the trash afterwards."),
  );
  root.append(warning);

  if (passkeyCount) {
    root.append(el("p", { class: "hint" },
      `Your vault also holds ${passkeyCount} passkey${passkeyCount === 1 ? "" : "s"}. Passkeys are not included in this file — they cannot be exported as readable text.`));
  }
  const confirmBox = el("input", { type: "checkbox" }) as HTMLInputElement;
  const exportBtn = button("Export the readable file", async () => {
    const csv = exportCsv(entries);
    const ok = await exportFile(EXPORT_FILENAME, utf8Encode(csv), "text/csv");
    status.textContent = ok
      ? `Saved as ${EXPORT_FILENAME}. Delete it as soon as you are done with it.`
      : "Save cancelled — no file was made.";
  }, "primary");
  exportBtn.disabled = true;
  confirmBox.addEventListener("change", () => {
    exportBtn.disabled = !confirmBox.checked || entries.length === 0;
  });
  if (entries.length === 0) {
    status.textContent = "Your vault has no passwords to export yet.";
  }
  root.append(
    el("label", { class: "checkbox" }, confirmBox,
      " I understand this file shows my passwords in plain text."),
    el("div", { class: "action-stack" },
      exportBtn,
      button("Cancel", () => renderUnlocked())),
    status,
  );
  render(root);
  armAutoLock();
}

// ------------------------------------------------------------------
// Boot + global behaviour
// ------------------------------------------------------------------

export async function boot(): Promise<void> {
  state.settings = await store.getSettings();
  state.storedBytes = (await store.getVaultBytes()) ?? null;
  state.syncHandle = (await store.getSyncDirHandle().catch(() => undefined)) ?? null;
  state.syncTargetId = (await store.getSyncTargetId().catch(() => undefined)) ?? null;

  // The vault's home: reconcile the inside copy against the
  // home file before anything is shown. A newer home file
  // refreshes the inside copy; a conflict is presented at
  // unlock; a granted folder holding a vault file while the
  // inside copy is gone becomes the recovery offer on the
  // welcome screen. Inert on web (no adapter).
  if (homeCopy.supported()) {
    if (state.storedBytes) {
      const rec = await homeCopy.reconcile(state.storedBytes);
      if (rec.decision.kind === "home-newer" && rec.homeBytes) {
        state.storedBytes = rec.homeBytes;
        await store.setVaultBytes(rec.homeBytes);
      }
      if (rec.decision.kind === "conflict" && rec.homeBytes) {
        state.homeConflict = {
          cacheBytes: state.storedBytes,
          homeBytes: rec.homeBytes,
          folderName: rec.folderName ?? "your folder",
        };
        state.homeUnlockTarget = "cache";
      }
      state.homeNotice = await homeCopy.takePendingNotice();
    } else {
      const candidate = await homeCopy.recoveryCandidate();
      if (candidate) {
        state.homeRecovery = {
          folderName: candidate.folderName,
          bytes: candidate.bytes,
        };
      }
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && state.session && state.settings.lockOnHide) {
      lock();
    }
  });
  for (const evt of ["pointerdown", "keydown"]) {
    document.addEventListener(evt, () => {
      if (state.session) armAutoLock();
    }, { passive: true });
  }
  await refreshPendingAutofill();
  void reportAutofillSession(false, 0);
  void onAutofillRequest(async () => {
    await refreshPendingAutofill();
    if (state.session) void afterEnterVault();
    else void renderLocked();
  });
  await renderLocked();
}
