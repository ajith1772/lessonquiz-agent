import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  getAuth, onAuthStateChanged, GoogleAuthProvider, signInWithPopup,
  signInWithRedirect, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  getFirestore, collection, doc, getDoc, getDocs, setDoc, deleteDoc,
  arrayUnion, arrayRemove, increment, query, orderBy
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

import * as fbCfg from "./firebase-config.js";
const firebaseConfig = fbCfg.firebaseConfig || fbCfg.default || null;
const GENERATE_FUNCTION_URL = fbCfg.GENERATE_FUNCTION_URL || "";
const ADMIN_EMAILS = Array.isArray(fbCfg.ADMIN_EMAILS) ? fbCfg.ADMIN_EMAILS : [];

const THEME_KEY = "lessonquiz_theme_v1";
const FOLLOW_KEY = "eduai_followed_v3";
const TB_CONFIRMED_CACHE_KEY = "eduai_tb_confirmed_units_v1";
const PDF_IDB_NAME = "eduai_pdf_cache_v1";
const PDF_IDB_STORE = "pdfs";
const FIRESTORE_SAFE_LIMIT_BYTES = 940 * 1024; // Safe ceiling under Firestore's 1 MiB (1,048,576 B) limit

const state = {
  activeTab: "library",
  homeRole: "teachers",
  homeCategory: "all",
  initError: "",
  user: null,
  isAdmin: false,
  draftPhotoUrl: "",
  profile: {
    name: "", mobile: "", email: "", designation: "", school: "", photoURL: "",
    preferredClass: "7", preferredSubject: "", preferredMedium: "English",
    assignments: [], termsAccepted: false, profileCompleted: false, following: false, isAdmin: false,
    moderationNotices: []
  },
  textbooks: [],
  selectedTextbook: null,
  tbLoadedPdf: null,
  tbDetectedUnits: [],
  tbConfirmedUnits: [],
  tbUnitsConfirmed: false,
  tbExtractedVerified: false,
  tbExistingBookId: null,
  tbMergeTargetId: null,
  sharedLessons: [],
  sharedActivities: [],
  sharedExams: [],
  savedItems: [],
  pendingApprovals: [],
  coveredCosMap: {},
  allUsers: [],
  mpUsedCoMap: {},
  mpUnitPlans: [],
  currentUnitPlan: null,
  currentActivity: null,
  currentExam: null,
  isEditingActivity: false,
  isEditingExam: false,
  printMode: "student",
  showAllExamAnswers: false,
  publicPreviewItem: null,
  publicPreviewShowAnswers: false,
  publicPreviewQuizPlaying: false,
  examQuizPlaying: false,
  deepLinkHandled: false
};

let auth = null;
let db = null;
let deferredInstallPrompt = null;
const audioEngine = new Audio();
const activeAudioState = { groupId: null, src: "" };

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function syncAllAudioPlayerUIs() {
  $$(".custom-audio-box").forEach((ap) => {
    const btn = ap.querySelector(".play-a-btn");
    if (!btn) return;
    const isPlaying = Boolean(
      activeAudioState.groupId &&
      ap.dataset.groupId === activeAudioState.groupId &&
      activeAudioState.src === (ap.dataset.activeSrc || "") &&
      !audioEngine.paused &&
      !audioEngine.ended
    );
    btn.textContent = isPlaying ? "⏸" : "▶";
    ap.classList.toggle("is-playing", isPlaying);
  });
}

["play", "pause", "ended", "emptied"].forEach((ev) => {
  audioEngine.addEventListener(ev, syncAllAudioPlayerUIs);
});

// ==================== PWA INSTALLATION HELPERS ====================
function isAppStandalone() {
  return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
}

function updateInstallButtonsVisibility() {
  const hide = isAppStandalone();
  ["#landing-install-btn", "#desk-install-btn", "#mob-install-btn"].forEach((sel) => {
    $(sel)?.classList.toggle("hidden", hide);
  });
}

function openPwaInstallGuideModal() {
  const ua = navigator.userAgent || "";
  const isIOS = /iPad|iPhone|iPod/i.test(ua) && !window.MSStream;
  const isAndroid = /Android/i.test(ua);

  let msg = "To install EDuAI on your device for quick access and offline Saved resources:<br/><br/>";
  if (isIOS) {
    msg += "1. Tap the <strong>Share (⬆️)</strong> button in Safari's toolbar.<br/>2. Scroll down and tap <strong>Add to Home Screen</strong>.<br/>3. Tap <strong>Add</strong> in the top-right corner.";
  } else if (isAndroid) {
    msg += "1. Tap the <strong>⋮ Menu</strong> in Chrome (top-right).<br/>2. Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.";
  } else {
    msg += "1. Look for the <strong>⊕ Install</strong> icon on the right side of your browser's address bar (Chrome / Edge), or open the browser menu (<strong>⋮</strong>) and choose <strong>Install EDuAI</strong>.";
  }

  if ($("#pwa-install-instructions")) $("#pwa-install-instructions").innerHTML = msg;
  $("#pwa-install-modal")?.classList.remove("hidden");
}

async function handleInstallClick() {
  if (isAppStandalone()) {
    showToast("EDuAI is already installed!");
    updateInstallButtonsVisibility();
    return;
  }
  if (deferredInstallPrompt) {
    try {
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      if (choice?.outcome === "accepted") {
        deferredInstallPrompt = null;
        updateInstallButtonsVisibility();
        showToast("Installing EDuAI App...");
      }
      return;
    } catch {}
  }
  openPwaInstallGuideModal();
}

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  updateInstallButtonsVisibility();
});

window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  updateInstallButtonsVisibility();
  $("#pwa-install-modal")?.classList.add("hidden");
  showToast("EDuAI installed successfully!");
});

// ==================== GENERAL HELPERS ====================
function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function safeMediaUrl(url) {
  const s = String(url || "").trim();
  if (!s) return "";
  if (/^(https?:\/\/|blob:|data:image\/)/i.test(s)) return s;
  return "";
}

function showToast(msg) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  $("#toast-container")?.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

async function copyText(text) {
  const val = String(text ?? "");
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(val);
    return;
  }
  const ta = document.createElement("textarea");
  ta.value = val;
  document.body.appendChild(ta);
  ta.select();
  document.execCommand("copy");
  ta.remove();
}

function shareWhatsApp(text) {
  const msg = String(text || "").trim().slice(0, 3500);
  window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, "_blank", "noopener,noreferrer");
}

function buildShareLink(kind, id, extra = "") {
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set("res", extra ? `${kind}:${id}:${extra}` : `${kind}:${id}`);
  return url.toString();
}

function clearDeepLinkParam() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("res")) return;
  url.searchParams.delete("res");
  window.history.replaceState({}, "", url.pathname + url.search + url.hash);
}

function getShowcaseItemShareLink(item) {
  if (!item?.raw) return "";
  if (item.kind === "media") {
    const pid = item.raw.parentLessonId;
    const mid = item.raw.id || "";
    return pid ? buildShareLink("media", pid, mid) : "";
  }
  const docId = item.raw._docId || item.raw.id;
  return docId ? buildShareLink(item.kind, docId) : "";
}

function mountInteractiveSandbox(slotEl, htmlContent, title, label = "Activity") {
  if (!slotEl || !htmlContent || htmlContent.trim().length <= 20) return;
  slotEl.innerHTML = `
    <div class="sandbox-wrap no-print">
      <div class="sandbox-bar">
        <span>Interactive ${escapeHtml(label)}</span>
        <div class="action-bar">
          <button type="button" class="btn btn-outline btn-sm sb-dl-html-btn" title="Download Offline HTML">⬇️ HTML</button>
          <button type="button" class="btn btn-primary btn-sm sb-full-btn" title="Fullscreen">⛶ Fullscreen</button>
        </div>
      </div>
      <iframe class="sandbox-frame" sandbox="allow-scripts" allowfullscreen></iframe>
    </div>`;

  const wrap = slotEl.querySelector(".sandbox-wrap");
  const frame = slotEl.querySelector(".sandbox-frame");
  const fullBtn = slotEl.querySelector(".sb-full-btn");
  frame.srcdoc = htmlContent;

  slotEl.querySelector(".sb-dl-html-btn").addEventListener("click", () => {
    const trimmed = htmlContent.trim();
    const standalone = /<html[\s>]/i.test(trimmed)
      ? trimmed
      : `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1.0"/><title>${escapeHtml(title || "EDuAI Activity")}</title></head><body>${trimmed}</body></html>`;
    const blob = new Blob([standalone], { type: "text/html;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${(title || "interactive_activity").replace(/[^a-z0-9]+/gi, "_").slice(0, 45)}.html`;
    a.click();
    URL.revokeObjectURL(a.href);
    showToast("Offline HTML downloaded!");
  });

  const syncFullLabel = () => {
    const isFull = document.fullscreenElement === wrap || wrap.classList.contains("is-pseudo-fullscreen");
    fullBtn.textContent = isFull ? "✕ Exit Fullscreen" : "⛶ Fullscreen";
  };
  document.addEventListener("fullscreenchange", syncFullLabel);

  fullBtn.addEventListener("click", async () => {
    if (document.fullscreenElement === wrap) {
      await document.exitFullscreen().catch(() => {});
      return;
    }
    if (wrap.classList.contains("is-pseudo-fullscreen")) {
      wrap.classList.remove("is-pseudo-fullscreen");
      syncFullLabel();
      return;
    }
    if (wrap.requestFullscreen) {
      try {
        await wrap.requestFullscreen();
        return;
      } catch {}
    }
    wrap.classList.add("is-pseudo-fullscreen");
    syncFullLabel();
  });
}

function stopQuizRunnerTimer(containerEl) {
  if (containerEl?._quizTimerId) {
    clearInterval(containerEl._quizTimerId);
    containerEl._quizTimerId = null;
  }
}

function renderInteractiveQuizRunner(containerEl, questions, { title = "Quiz", onExitAndReview } = {}) {
  if (!containerEl || !questions?.length) return;
  stopQuizRunnerTimer(containerEl);

  let currentIndex = 0;
  const answers = {};
  let elapsedSecs = 0;
  let finished = false;

  const formatTime = (s) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  const getScore = () => questions.reduce((acc, q, i) => acc + (answers[i] === q.correct_answer ? 1 : 0), 0);

  const timerId = setInterval(() => {
    if (!document.body.contains(containerEl) || containerEl.offsetParent === null || finished) {
      stopQuizRunnerTimer(containerEl);
      return;
    }
    elapsedSecs++;
    const tEl = containerEl.querySelector(".qr-timer");
    if (tEl) tEl.textContent = `⏱️ ${formatTime(elapsedSecs)}`;
  }, 1000);
  containerEl._quizTimerId = timerId;

  const render = () => {
    const answeredCount = Object.keys(answers).length;
    const score = getScore();

    if (finished) {
      stopQuizRunnerTimer(containerEl);
      const pct = Math.round((score / questions.length) * 100);
      const msg = pct >= 80 ? "Excellent mastery! 🌟" : pct >= 50 ? "Good effort! Keep practicing. 👍" : "Review the explanations and try again! 💪";
      containerEl.innerHTML = `
        <div class="quiz-runner-card quiz-summary-box">
          <span class="green-badge">Quiz Completed</span>
          <h3 class="mt-sm">${escapeHtml(title)}</h3>
          <div class="quiz-score-big">${score} / ${questions.length} (${pct}%)</div>
          <p class="muted">Time Taken: <strong>${formatTime(elapsedSecs)}</strong> • ${msg}</p>
          <div class="action-bar mt-md" style="justify-content:center">
            <button type="button" class="btn btn-primary qr-retry-btn">🔄 Retry Quiz</button>
            <button type="button" class="btn btn-outline qr-review-btn">📋 Review All Answers</button>
          </div>
        </div>`;
      containerEl.querySelector(".qr-retry-btn").addEventListener("click", () => {
        stopQuizRunnerTimer(containerEl);
        renderInteractiveQuizRunner(containerEl, questions, { title, onExitAndReview });
      });
      containerEl.querySelector(".qr-review-btn").addEventListener("click", () => {
        stopQuizRunnerTimer(containerEl);
        onExitAndReview?.(true);
      });
      return;
    }

    const q = questions[currentIndex];
    const picked = answers[currentIndex] || null;
    const opts = [
      { key: "A", text: q.option_a },
      { key: "B", text: q.option_b },
      { key: "C", text: q.option_c },
      { key: "D", text: q.option_d }
    ];

    containerEl.innerHTML = `
      <div class="quiz-runner-card">
        <div class="quiz-runner-bar">
          <div class="quiz-runner-stats">
            <span class="tangerine-badge">Q ${currentIndex + 1} / ${questions.length}</span>
            <span class="green-badge">Score: ${score} / ${answeredCount}</span>
            <span class="muted qr-timer">⏱️ ${formatTime(elapsedSecs)}</span>
          </div>
          <button type="button" class="btn btn-outline btn-sm qr-exit-btn">✖ Exit Quiz</button>
        </div>
        <div class="quiz-q-text" style="font-size:1.02rem">${escapeHtml(q.question)}</div>
        <div class="quiz-opt-list">
          ${opts.map((o) => {
            let cls = "";
            if (picked) {
              if (o.key === q.correct_answer) cls = "is-correct";
              else if (o.key === picked) cls = "is-wrong";
            }
            return `<button type="button" class="quiz-opt-btn ${cls}" data-opt="${o.key}" ${picked ? "disabled" : ""}><strong>${o.key}.</strong> ${escapeHtml(o.text)}</button>`;
          }).join("")}
        </div>
        <div class="answer-box ${picked ? "" : "hidden"}">
          <strong>${picked === q.correct_answer ? "✅ Correct!" : `❌ Answer: ${escapeHtml(q.correct_answer)}`}</strong>
          ${q.explanation ? ` — ${escapeHtml(q.explanation)}` : ""}
        </div>
        <div class="quiz-runner-nav">
          <button type="button" class="btn btn-outline btn-sm qr-prev-btn" ${currentIndex === 0 ? "disabled" : ""}>← Previous</button>
          <button type="button" class="btn btn-primary btn-sm qr-next-btn">${currentIndex === questions.length - 1 ? "🏁 Finish Quiz" : "Next Question →"}</button>
        </div>
      </div>`;

    containerEl.querySelectorAll(".quiz-opt-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (answers[currentIndex]) return;
        answers[currentIndex] = btn.dataset.opt;
        render();
      });
    });
    containerEl.querySelector(".qr-prev-btn").addEventListener("click", () => {
      if (currentIndex > 0) { currentIndex--; render(); }
    });
    containerEl.querySelector(".qr-next-btn").addEventListener("click", () => {
      if (currentIndex < questions.length - 1) { currentIndex++; render(); }
      else { finished = true; stopQuizRunnerTimer(containerEl); render(); }
    });
    containerEl.querySelector(".qr-exit-btn").addEventListener("click", () => {
      stopQuizRunnerTimer(containerEl);
      onExitAndReview?.(false);
    });
  };

  render();
}

function isUserAdmin(user, profileData = null) {
  if (profileData?.isAdmin === true) return true;
  const email = (user?.email || "").trim().toLowerCase();
  return Boolean(email && ADMIN_EMAILS.map((e) => e.trim().toLowerCase()).includes(email));
}

function getUtf8ByteSize(obj) {
  return new TextEncoder().encode(JSON.stringify(obj ?? {})).length;
}

function assertFirestoreDocSize(docObj, label = "Document") {
  const bytes = getUtf8ByteSize(docObj);
  if (bytes > FIRESTORE_SAFE_LIMIT_BYTES) {
    const kb = Math.round(bytes / 1024);
    throw new Error(
      `${label} is too large (${kb} KB) for Firestore's 1 MB limit. Use 🔗 Link URLs instead of large embedded images.`
    );
  }
  return bytes;
}

async function compressAttachedImageDataUrl(file, maxBytes = 150 * 1024) {
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const attempts = [
        { maxW: 760, q: 0.68 },
        { maxW: 640, q: 0.56 },
        { maxW: 520, q: 0.45 }
      ];
      let result = "";
      for (const { maxW, q } of attempts) {
        const scale = Math.min(1, maxW / img.width);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        result = canvas.toDataURL("image/jpeg", q);
        if (result.length <= maxBytes) break;
      }
      resolve(result);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Invalid image")); };
    img.src = url;
  });
}

// ==================== CORE DATA LOADERS ====================
async function fetchCollection(colName) {
  if (!db) return [];
  try {
    const snap = await getDocs(query(collection(db, colName), orderBy("createdAt", "desc")));
    const items = [];
    snap.forEach((d) => items.push({ ...d.data(), _docId: d.id }));
    return items;
  } catch (e) {
    console.warn(`fetchCollection (${colName}) warning:`, e.message);
    return [];
  }
}

function updatePortalStatsUI(followersCount = null) {
  if ($("#stat-books")) $("#stat-books").textContent = String(state.textbooks.length);
  if ($("#stat-lessons")) $("#stat-lessons").textContent = String(state.sharedLessons.length);
  if ($("#stat-activities")) $("#stat-activities").textContent = String(state.sharedActivities.length);
  if ($("#stat-exams")) $("#stat-exams").textContent = String(state.sharedExams.length);
  if (typeof followersCount === "number") {
    updateFollowButtonsUI(followersCount);
  }
}

function resolveDeepLinkAndOpen() {
  if (state.deepLinkHandled) return;
  const resParam = new URLSearchParams(window.location.search).get("res");
  if (!resParam) return;
  state.deepLinkHandled = true;

  const [kind, id, extra] = resParam.split(":");
  if (!kind || !id) return;

  let item = null;
  if (kind === "textbook") {
    const b = state.textbooks.find((x) => (x._docId || x.id) === id);
    if (b) item = { kind: "textbook", kindLabel: "Textbook", title: b.title, unitLabel: (b.units || []).map((u) => `U${u.unit_number}: ${u.unit_title}`).slice(0, 3).join(", "), meta: { classLevel: b.classLevel, medium: b.medium, subject: b.subject }, authorName: b.authorName || "Teacher", authorSchool: b.authorSchool || "", raw: b };
  } else if (kind === "lesson") {
    const l = state.sharedLessons.find((x) => (x._docId || x.id) === id);
    if (l) item = { kind: "lesson", kindLabel: l.isUnitPlan ? "Unit Plan" : "Micro Plan", title: l.title || `${l.meta?.dayLabel || "Day"}: ${l.plan?.title || ""}`, unitLabel: l.unitLabel || "", meta: l.meta, authorName: l.authorName || "Teacher", authorSchool: l.authorSchool || "", raw: l };
  } else if (kind === "media") {
    const mediaList = extractSharedMediaShowcaseItems();
    item = mediaList.find((m) => m.raw.parentLessonId === id && (!extra || m.raw.id === extra)) || null;
  } else if (kind === "activity") {
    const a = state.sharedActivities.find((x) => (x._docId || x.id) === id);
    if (a) item = { kind: "activity", kindLabel: a.meta?.type || "Activity", title: a.activity?.title || "Activity", unitLabel: a.unitLabel || "", meta: a.meta, authorName: a.authorName || "Teacher", authorSchool: a.authorSchool || "", raw: a };
  } else if (kind === "exam") {
    const e = state.sharedExams.find((x) => (x._docId || x.id) === id);
    if (e) item = { kind: "exam", kindLabel: e.mode === "quiz" ? "MCQ Quiz" : "Exam Paper", title: e.mode === "quiz" ? `${e.meta?.subject || "Subject"} — ${e.meta?.topic || "Topic"}` : e.paper?.exam_title || "Exam", unitLabel: e.unitLabel || "", meta: e.meta, authorName: e.authorName || "Teacher", authorSchool: e.authorSchool || "", raw: e };
  }

  if (item) openPublicPreview(item);
  else showToast("Shared resource not found or pending approval.");
}

async function loadPortalStatsAndPublicShowcase() {
  if (!db) return;
  try {
    const [statsSnap, books, lessons, acts, exams] = await Promise.all([
      getDoc(doc(db, "portal_stats", "summary")).catch(() => null),
      fetchCollection("textbooks"),
      fetchCollection("shared_lessons"),
      fetchCollection("shared_activities"),
      fetchCollection("shared_exams")
    ]);
    state.textbooks = books;
    state.sharedLessons = lessons;
    state.sharedActivities = acts;
    state.sharedExams = exams;

    const followers = statsSnap && statsSnap.exists() ? Number(statsSnap.data().followers || 0) : 0;
    updatePortalStatsUI(followers);
    renderHomeShowcase();
    resolveDeepLinkAndOpen();
  } catch (err) {
    console.warn("Stats/showcase load:", err.message);
  }
}

// ==================== SIGN IN & PROFILE ====================
function formatAuthError(err) {
  const code = err?.code || "";
  const msg = String(err?.message || "");
  if (
    code === "auth/invalid-credential" ||
    code === "auth/wrong-password" ||
    code === "auth/user-not-found" ||
    /invalid-credential/i.test(msg)
  ) {
    return "Invalid Credential";
  }
  return msg || "Authentication failed.";
}

function openSigninModal() {
  $("#si-error").classList.add("hidden");
  $("#si-password").type = "password";
  $("#si-toggle-pass-btn").textContent = "👁️";
  $("#signin-modal").classList.remove("hidden");
}

function validateSigninInputs() {
  const email = $("#si-email").value.trim();
  const password = $("#si-password").value;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address.");
  if (!password || password.length < 6) throw new Error("Password must be at least 6 characters.");
  return { email, password };
}

async function handleSigninEmail(e) {
  e.preventDefault();
  const errBox = $("#si-error"); errBox.classList.add("hidden");
  try {
    if (!auth) throw new Error(state.initError || "Firebase not initialized. Check firebase-config.js.");
    const { email, password } = validateSigninInputs();
    await signInWithEmailAndPassword(auth, email, password);
    $("#signin-modal").classList.add("hidden");
  } catch (err) {
    errBox.textContent = formatAuthError(err);
    errBox.classList.remove("hidden");
  }
}

async function handleCreateEmailLogin() {
  const errBox = $("#si-error"); errBox.classList.add("hidden");
  try {
    if (!auth) throw new Error(state.initError || "Firebase not initialized. Check firebase-config.js.");
    const { email, password } = validateSigninInputs();
    await createUserWithEmailAndPassword(auth, email, password);
    $("#signin-modal").classList.add("hidden");
    showToast("Email login created! Please complete your profile.");
  } catch (err) {
    errBox.textContent = formatAuthError(err);
    errBox.classList.remove("hidden");
  }
}

async function handleSigninGoogle() {
  const errBox = $("#si-error"); errBox.classList.add("hidden");
  if (!auth) {
    errBox.textContent = state.initError || "Firebase not initialized. Check firebase-config.js.";
    errBox.classList.remove("hidden");
    return;
  }
  const provider = new GoogleAuthProvider();
  try {
    await signInWithPopup(auth, provider);
    $("#signin-modal").classList.add("hidden");
  } catch (err) {
    if (err.code === "auth/popup-blocked") await signInWithRedirect(auth, provider);
    else { errBox.textContent = formatAuthError(err); errBox.classList.remove("hidden"); }
  }
}

function addProfilePairRow(defaultCls = "7", defaultSubj = "") {
  const container = $("#pf-pairs-container");
  const isFirst = container.children.length === 0;
  const row = document.createElement("div");
  row.className = "pair-row";
  row.innerHTML = `
    <select class="pair-class" required>
      ${state.isAdmin ? `<option value="all" ${String(defaultCls) === "all" ? "selected" : ""}>All Classes</option>` : ""}
      ${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}" ${String(i + 1) === String(defaultCls) ? "selected" : ""}>Class ${i + 1}</option>`).join("")}
    </select>
    <input class="pair-subject" type="text" list="subject-suggestions" value="${escapeHtml(defaultSubj)}" placeholder="${state.isAdmin ? "All Subjects or Subject name" : "Subject"}" required />
    <button type="button" class="btn btn-danger btn-sm remove-pair-btn ${isFirst ? "hidden" : ""}">✕</button>`;
  row.querySelector(".remove-pair-btn").addEventListener("click", () => row.remove());
  container.appendChild(row);
}

function updateAvatarPreview(photoUrl, nameForInitials) {
  state.draftPhotoUrl = safeMediaUrl(photoUrl);
  const img = $("#pf-avatar-preview"), fb = $("#pf-avatar-fallback"), rm = $("#pf-remove-photo-btn");
  if (state.draftPhotoUrl) {
    img.src = state.draftPhotoUrl; img.classList.remove("hidden"); fb.classList.add("hidden"); rm.classList.remove("hidden");
  } else {
    img.src = ""; img.classList.add("hidden"); fb.textContent = ((nameForInitials || "T").trim()[0] || "T").toUpperCase();
    fb.classList.remove("hidden"); rm.classList.add("hidden");
  }
}

async function compressAvatarFile(file) {
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const s = 220, c = document.createElement("canvas"); c.width = s; c.height = s;
      const minSide = Math.min(img.width, img.height);
      c.getContext("2d").drawImage(img, (img.width - minSide) / 2, (img.height - minSide) / 2, minSide, minSide, 0, 0, s, s);
      URL.revokeObjectURL(url); resolve(c.toDataURL("image/jpeg", 0.75));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Invalid image")); };
    img.src = url;
  });
}

function openProfileModal(isFirstTime) {
  $("#pf-error").classList.add("hidden"); $("#pf-link-row").classList.add("hidden");
  $$(".pf-teacher-only").forEach((el) => el.classList.remove("hidden"));

  $("#profile-modal-title").textContent = state.isAdmin
    ? "Admin Profile (All Classes, Subjects & Mediums)"
    : (isFirstTime ? "Complete Your Teacher Profile" : "Teacher Profile");
  $("#profile-modal-sub").textContent = isFirstTime
    ? "Required once on first sign-in before entering the portal."
    : "Update your photo, details & Classes/Subjects.";
  $("#close-profile-btn").classList.toggle("hidden", isFirstTime);
  $("#pf-submit-btn").textContent = isFirstTime ? "Save Profile & Enter Portal →" : "Save Profile Changes";

  const p = state.profile;
  $("#pf-name").value = p.name || state.user?.displayName || (state.isAdmin ? "Admin" : "");
  $("#pf-mobile").value = p.mobile || "";
  $("#pf-email").value = state.user?.email || p.email || "";
  $("#pf-designation").value = p.designation || (state.isAdmin ? "Headmaster / Principal" : "");
  $("#pf-school").value = p.school || "";

  const pfMed = $("#pf-medium");
  const allMedOpt = pfMed.querySelector('option[value="all"]');
  if (state.isAdmin && !allMedOpt) {
    const o = document.createElement("option"); o.value = "all"; o.textContent = "All Mediums (English, Malayalam & Bilingual)";
    pfMed.insertBefore(o, pfMed.firstChild);
  } else if (!state.isAdmin && allMedOpt) {
    allMedOpt.remove();
  }
  pfMed.value = p.preferredMedium || (state.isAdmin ? "all" : "English");

  const addPairBtn = $("#pf-add-pair-btn");
  let allBtn = $("#pf-admin-all-btn");
  if (state.isAdmin && !allBtn && addPairBtn) {
    allBtn = document.createElement("button");
    allBtn.type = "button"; allBtn.id = "pf-admin-all-btn"; allBtn.className = "btn btn-tangerine btn-sm";
    allBtn.textContent = "🌐 All Classes & Subjects";
    allBtn.addEventListener("click", () => {
      $("#pf-pairs-container").innerHTML = "";
      addProfilePairRow("all", "All Subjects");
      $("#pf-medium").value = "all";
      showToast("Set to All Classes, All Subjects & All Mediums!");
    });
    addPairBtn.parentElement.insertBefore(allBtn, addPairBtn);
  }
  if (allBtn) allBtn.classList.toggle("hidden", !state.isAdmin);

  updateAvatarPreview(p.photoURL || state.user?.photoURL || "", $("#pf-name").value);

  const box = $("#pf-pairs-container"); box.innerHTML = "";
  const pairs = Array.isArray(p.assignments) && p.assignments.length
    ? p.assignments
    : [state.isAdmin ? { classLevel: "all", subject: "All Subjects" } : { classLevel: p.preferredClass || "7", subject: p.preferredSubject || "" }];
  pairs.forEach((pair) => addProfilePairRow(pair.classLevel, pair.subject));

  const agreeEl = $("#pf-agree-terms");
  agreeEl.checked = Boolean(p.termsAccepted && !isFirstTime);
  $("#pf-submit-btn").disabled = !agreeEl.checked;
  $("#profile-modal").classList.remove("hidden");
}

async function handleProfileSubmit(e) {
  e.preventDefault();
  const errBox = $("#pf-error"); errBox.classList.add("hidden");
  try {
    if (!$("#pf-agree-terms").checked) throw new Error("Please tick 'I agree' to accept the Terms & Conditions.");
    const name = $("#pf-name").value.trim(), mobile = $("#pf-mobile").value.trim();
    const email = state.user.email || $("#pf-email").value.trim();
    const designation = $("#pf-designation").value, school = $("#pf-school").value.trim();
    const preferredMedium = $("#pf-medium").value;

    if (!name) throw new Error("Please enter Full Name.");
    if (!/^\d{10}$/.test(mobile)) throw new Error("Please enter a valid 10-digit Mobile Number.");
    if (!designation) throw new Error("Please select Designation.");
    if (!school) throw new Error("Please enter School.");
    const assignments = $$("#pf-pairs-container .pair-row")
      .map((r) => ({ classLevel: r.querySelector(".pair-class").value, subject: r.querySelector(".pair-subject").value.trim() }))
      .filter((x) => x.subject);
    if (!assignments.length) throw new Error("Add at least one Class & Subject.");

    const updated = {
      ...state.profile, name, mobile, email, designation, school, photoURL: state.draftPhotoUrl || "",
      preferredMedium, assignments,
      preferredClass: assignments[0].classLevel === "all" ? "7" : assignments[0].classLevel,
      preferredSubject: assignments[0].subject === "All Subjects" ? "Basic Science" : assignments[0].subject,
      termsAccepted: true, termsAcceptedAt: state.profile.termsAcceptedAt || new Date().toISOString(),
      profileCompleted: true, updatedAt: new Date().toISOString()
    };

    assertFirestoreDocSize(updated, "Teacher Profile");
    await setDoc(doc(db, "users", state.user.uid), updated, { merge: true });
    state.profile = updated;
    $("#profile-modal").classList.add("hidden");
    $("#landing-view").classList.add("hidden");
    $("#app-shell").classList.remove("hidden");

    updateUserUI();
    renderModerationNotices();
    syncTbMetadataInputsFromContext();
    refreshAllBookDropdowns();
    await Promise.all([
      loadAllSharedCollections({ refreshStatsAndShowcase: true }),
      loadSavedItems()
    ]);
    showToast("Profile saved!");
  } catch (err) { errBox.textContent = err.message; errBox.classList.remove("hidden"); }
}

// ==================== FOLLOW / UNFOLLOW ====================
function isCurrentlyFollowing() {
  return localStorage.getItem(FOLLOW_KEY) === "1" || state.profile.following === true;
}

function updateFollowButtonsUI(followersCount) {
  const following = isCurrentlyFollowing();
  ["#landing-follow-btn", "#desk-follow-btn", "#mob-follow-btn"].forEach((s) => $(s)?.classList.toggle("is-following", following));
  if ($("#landing-follow-text")) $("#landing-follow-text").textContent = following ? "Following" : "Follow";
  if ($("#desk-follow-text")) $("#desk-follow-text").textContent = following ? "Following" : "Follow";
  if (typeof followersCount === "number") {
    if ($("#stat-followers")) $("#stat-followers").textContent = String(followersCount);
    if ($("#desk-followers-count")) $("#desk-followers-count").textContent = String(followersCount);
    if ($("#mob-followers-count")) $("#mob-followers-count").textContent = String(followersCount);
  }
}

async function handleToggleFollow() {
  if (!db) { showToast(state.initError || "Firebase not connected."); return; }
  const currentlyFollowing = isCurrentlyFollowing();
  const delta = currentlyFollowing ? -1 : 1;
  try {
    const statsRef = doc(db, "portal_stats", "summary");
    await setDoc(statsRef, { followers: increment(delta) }, { merge: true });
    const afterSnap = await getDoc(statsRef);
    let next = Number(afterSnap.data()?.followers || 0);
    if (next < 0) next = 0;

    if (currentlyFollowing) {
      localStorage.removeItem(FOLLOW_KEY);
      if (state.user) { state.profile.following = false; await setDoc(doc(db, "users", state.user.uid), { following: false }, { merge: true }); }
      updateFollowButtonsUI(next); showToast("Unfollowed EDuAI.");
    } else {
      localStorage.setItem(FOLLOW_KEY, "1");
      if (state.user) { state.profile.following = true; await setDoc(doc(db, "users", state.user.uid), { following: true }, { merge: true }); }
      updateFollowButtonsUI(next); showToast("Following EDuAI!");
    }
  } catch (err) { showToast(`Follow failed: ${err.message}`); }
}

// ==================== STUDENT / TEACHER PRINT HEADER & A4 PRINT ====================
function buildPrintIdentityHeader({ docType, title, meta = {}, unitLabel = "", authorName = "", authorSchool = "", mode = state.printMode }) {
  const isTeacher = mode === "teacher";
  const filledAuthor = authorName || state.profile.name || "Teacher";
  const filledSchool = authorSchool || state.profile.school || "—";
  const todayStr = new Date().toLocaleDateString("en-IN");

  return `
    <div class="print-identity-header">
      <div class="print-id-top">
        <span class="print-id-badge">${escapeHtml(docType)} ${isTeacher ? "• TEACHER COPY" : "• STUDENT COPY"}</span>
        <span style="font-size:0.86rem;font-weight:600">
          ${meta.classLevel ? `Class ${escapeHtml(meta.classLevel)}` : ""}
          ${meta.subject ? ` • ${escapeHtml(meta.subject)}` : ""}
          ${meta.medium ? ` • ${escapeHtml(meta.medium)}` : ""}
          ${unitLabel ? ` • ${escapeHtml(unitLabel)}` : ""}
        </span>
      </div>
      <h2 class="print-id-title">${escapeHtml(title)}</h2>
      <div class="print-write-grid">
        <div class="print-write-field">
          <span>${isTeacher ? "Teacher / Author:" : "Name / Author:"}</span>
          ${isTeacher ? `<div style="font-weight:600;padding-top:6px">${escapeHtml(filledAuthor)}</div>` : `<div class="print-blank-line"></div>`}
        </div>
        <div class="print-write-field">
          <span>School:</span>
          ${isTeacher ? `<div style="font-weight:600;padding-top:6px">${escapeHtml(filledSchool)}</div>` : `<div class="print-blank-line"></div>`}
        </div>
        <div class="print-write-field">
          <span>Date:</span>
          ${isTeacher ? `<div style="font-weight:600;padding-top:6px">${escapeHtml(todayStr)}</div>` : `<div class="print-blank-line"></div>`}
        </div>
      </div>
    </div>`;
}

function triggerA4PrintWithHtml(innerHtml) {
  const sheet = $("#print-only-sheet");
  if (!sheet) { window.print(); return; }
  sheet.innerHTML = innerHtml;
  document.body.classList.add("printing-shared-sheet");
  const cleanup = () => document.body.classList.remove("printing-shared-sheet");
  window.addEventListener("afterprint", cleanup, { once: true });
  setTimeout(() => { window.print(); }, 120);
}

function printPublicOrShowcaseItemA4(item, modeOverride = null) {
  const mode = modeOverride || state.printMode || "student";
  const includeAnswers = mode === "teacher";

  const headerHtml = buildPrintIdentityHeader({
    docType: item.kindLabel || item.kind,
    title: item.title,
    meta: item.meta || {},
    unitLabel: item.unitLabel || "",
    authorName: item.authorName || item.raw?.authorName || "",
    authorSchool: item.authorSchool || item.raw?.authorSchool || "",
    mode
  });

  let bodyHtml = "";
  if (item.kind === "textbook") {
    const b = item.raw;
    const unitsHtml = (b.units || []).map((u) => {
      const pageTag = u.from_page ? ` (PDF Pages ${u.from_page}–${u.to_page || u.from_page})` : "";
      const ci = u.chapter_intro;
      const introHtml = ci && (ci.welcome_message || ci.highlights?.length) ? `
        <div class="welcome-intro-card mb-sm">
          <strong style="color:var(--tangerine)">👋 ${escapeHtml(ci.heading || "Chapter Introduction / Welcome")}</strong>
          ${ci.welcome_message ? `<p style="margin:4px 0;font-size:0.88rem">${escapeHtml(ci.welcome_message)}</p>` : ""}
          ${(ci.highlights || []).length ? `<ul style="margin:4px 0;padding-left:18px;font-size:0.85rem">${ci.highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join("")}</ul>` : ""}
        </div>` : "";
      const cosHtml = (u.cos || []).length ? `
        <div class="mt-sm"><strong style="font-size:0.84rem;color:var(--tangerine)">Concept / Course Outcomes (COs):</strong>
          ${u.cos.map((c) => `<span class="co-chip">${escapeHtml(c)}</span>`).join("")}</div>` : "";
      return `
        <div class="unit-card mb-sm">
          <h4>Unit ${escapeHtml(u.unit_number)}: ${escapeHtml(u.unit_title)}${escapeHtml(pageTag)}</h4>
          ${introHtml}
          ${u.summary ? `<p class="muted">${escapeHtml(u.summary)}</p>` : ""}
          ${(u.key_concepts || []).length ? `<p class="muted" style="font-size:0.82rem"><strong>Key Concepts:</strong> ${escapeHtml(u.key_concepts.join(", "))}</p>` : ""}
          ${cosHtml}
        </div>`;
    }).join("");
    bodyHtml = `${b.book_summary ? `<p class="muted mb-sm">${escapeHtml(b.book_summary)}</p>` : ""}${unitsHtml}`;
  } else if (item.kind === "lesson") {
    const list = item.raw.isUnitPlan ? (item.raw.microPlans || []) : [item.raw];
    bodyHtml = list.map((mp, idx) => renderMicroPlanHtml(mp, idx, false, false)).join("");
  } else if (item.kind === "media") {
    const m = item.raw;
    const safeSrc = safeMediaUrl(m.src);
    bodyHtml = m.kind === "image" && safeSrc
      ? `<img src="${escapeHtml(safeSrc)}" class="media-img-full" alt=""/><p class="mt-sm"><strong>Description:</strong> ${escapeHtml(m.desc)}</p>`
      : `<p><strong>Media Type:</strong> ${escapeHtml(m.kind)}</p><p><strong>Description:</strong> ${escapeHtml(m.desc)}</p><p><strong>Source Link:</strong> ${escapeHtml(safeSrc || "Local file")}</p>`;
  } else if (item.kind === "activity") {
    const act = item.raw.activity;
    bodyHtml = `<p><strong>Objective:</strong> ${escapeHtml(act.objective)}</p>
      <p><strong>Instructions:</strong> ${escapeHtml(act.teacher_instructions)}</p>
      <h4>Steps</h4><ol>${(act.student_steps || []).map((s) => `<li>${escapeHtml(s)}</li>`).join("")}</ol>
      <h4>Content</h4><pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(act.printable_content)}</pre>
      ${includeAnswers ? `<h4>Answer Key</h4><pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(act.answer_key)}</pre>` : ""}`;
  } else if (item.kind === "exam") {
    const rec = item.raw;
    if (rec.mode === "quiz") {
      bodyHtml = (rec.questions || []).map((q, i) => `
        <div class="quiz-card"><div><strong>Q${i + 1}. ${escapeHtml(q.question)}</strong></div>
        <div class="options-grid mt-sm"><div>A. ${escapeHtml(q.option_a)}</div><div>B. ${escapeHtml(q.option_b)}</div><div>C. ${escapeHtml(q.option_c)}</div><div>D. ${escapeHtml(q.option_d)}</div></div></div>`).join("") +
        (includeAnswers ? `<div class="lesson-section"><h4>Answer Key</h4><p>${(rec.questions || []).map((q, i) => `${i + 1}: ${q.correct_answer}`).join(" | ")}</p></div>` : "");
    } else {
      const p = rec.paper;
      bodyHtml = `<p><strong>Time:</strong> ${escapeHtml(p.time_allowed)} | <strong>Max Marks:</strong> ${escapeHtml(p.total_marks)}</p>
        <ul>${(p.general_instructions || []).map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>` +
        (p.sections || []).map((s) => `
          <div class="lesson-section"><h4>${escapeHtml(s.section_name)}</h4>
            ${(s.questions || []).map((q) => `
              <p><strong>${escapeHtml(q.q_no)}.</strong> ${escapeHtml(q.question)} <strong>[${escapeHtml(q.marks)}M]</strong></p>
              ${includeAnswers ? `<div class="answer-box"><strong>Ans:</strong> ${escapeHtml(q.answer)}</div>` : ""}
            `).join("")}
          </div>`).join("");
    }
  }

  triggerA4PrintWithHtml(headerHtml + bodyHtml);
}

function downloadShowcaseItem(item) {
  const safeName = (item.title || "resource").replace(/[^a-z0-9]+/gi, "_").slice(0, 45);
  if (item.kind === "textbook") { downloadTextbookSummary(item.raw); return; }
  if (item.kind === "media" && item.raw.kind === "image") {
    const safeSrc = safeMediaUrl(item.raw.src);
    if (safeSrc) {
      const a = document.createElement("a"); a.href = safeSrc;
      a.download = `${safeName}.${safeSrc.includes("svg+xml") ? "svg" : "jpg"}`; a.click();
      showToast("Media downloaded!"); return;
    }
  }
  if (item.kind === "exam" && item.raw.mode === "quiz") {
    const esc = (v) => { const s = String(v ?? "").replace(/\r\n/g, "\n").trim(); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const rows = ["subject,question,option_a,option_b,option_c,option_d,correct_answer,image_url"];
    (item.raw.questions || []).forEach((q) => rows.push([q.subject, q.question, q.option_a, q.option_b, q.option_c, q.option_d, q.correct_answer, q.image_url || ""].map(esc).join(",")));
    const blob = new Blob(["\uFEFF" + rows.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `${safeName}.csv`; a.click();
    showToast("Quiz CSV downloaded!"); return;
  }

  let text = `${item.kindLabel}\nTitle: ${item.title}\nClass ${item.meta?.classLevel || "?"} | ${item.meta?.subject || ""} | ${item.meta?.medium || ""}\n\n`;
  if (item.kind === "lesson") {
    const list = item.raw.isUnitPlan ? (item.raw.microPlans || []) : [item.raw];
    list.forEach((mp, idx) => {
      const objs = mp.plan.learning_objectives || mp.plan.learning_outcomes || [];
      const steps = mp.plan.teaching_manual_steps || mp.plan.lesson_steps || [];
      text += `\n--- Micro Plan ${idx + 1}: ${mp.plan.title} ---\nObjectives:\n${objs.join("\n")}\n`;
      steps.forEach((s, si) => {
        const { bb, tlm } = getStepBlackboardAndTlm(s);
        text += `Step ${si + 1}: ${s.step_title} (${s.duration_mins}m)\nTeacher: ${s.teacher_activity}\nStudent: ${s.student_activity}\nResponse: ${s.expected_response || ""}\nBlackboard: ${bb}\nTLM: ${tlm}\n\n`;
      });
      text += `CWSN Support:\n${normalizeCwsnPoints(mp.plan.cwsn_support).map((p) => `- ${p}`).join("\n")}\nHomework: ${mp.plan.homework}\n`;
    });
  } else if (item.kind === "activity") {
    text += `Objective: ${item.raw.activity.objective}\n\n${item.raw.activity.printable_content}\n\nAnswer Key:\n${item.raw.activity.answer_key}`;
  } else if (item.kind === "exam") {
    (item.raw.paper?.sections || []).forEach((s) => {
      text += `\n${s.section_name}\n`;
      (s.questions || []).forEach((q) => { text += `${q.q_no}. ${q.question} [${q.marks}M]\nAns: ${q.answer}\n`; });
    });
  } else if (item.kind === "media") {
    text += `Media Type: ${item.raw.kind}\nDescription: ${item.raw.desc}\nLink: ${safeMediaUrl(item.raw.src)}\n`;
  }

  const blob = new Blob(["\uFEFF" + text], { type: "text/plain;charset=utf-8;" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `${safeName}.txt`; a.click();
  showToast("Downloaded!");
}

// ==================== HOME SHOWCASE ====================
function setHomeRole(role) {
  state.homeRole = role; state.homeCategory = "all";
  const isTeacher = role === "teachers";
  $$(".role-tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.role === role));
  $("#teacher-auth-bar")?.classList.toggle("hidden", !isTeacher);
  $("#teachers-quotes-block")?.classList.toggle("hidden", !isTeacher);
  $("#students-quotes-block")?.classList.toggle("hidden", isTeacher);
  if ($("#showcase-title")) $("#showcase-title").textContent = isTeacher ? "Teacher Shared Resources" : "Student Practice & Activities";
  renderShowcaseCategoryPills(); renderHomeShowcase();
}

function renderShowcaseCategoryPills() {
  const pills = state.homeRole === "students"
    ? [{ key: "all", label: "All" }, { key: "textbook", label: "Textbooks & Units" }, { key: "media", label: "Media & Created Content" }, { key: "activity", label: "Activity / Worksheet" }, { key: "exam", label: "Exam & Quiz" }]
    : [{ key: "all", label: "All" }, { key: "textbook", label: "Textbooks & Units" }, { key: "lesson", label: "Micro & Unit Plans" }, { key: "media", label: "Media & Created Content" }, { key: "activity", label: "Activity / Worksheet" }, { key: "exam", label: "Exam & Quiz" }];
  const box = $("#showcase-category-pills"); if (!box) return; box.innerHTML = "";
  pills.forEach((p) => {
    const btn = document.createElement("button"); btn.type = "button";
    btn.className = `focus-chip ${state.homeCategory === p.key ? "active" : ""}`; btn.textContent = p.label;
    btn.addEventListener("click", () => { state.homeCategory = p.key; renderShowcaseCategoryPills(); renderHomeShowcase(); });
    box.appendChild(btn);
  });
}

function downloadTextbookSummary(book) {
  const lines = [
    `${book.title} (Class ${book.classLevel} • ${book.subject} • ${book.medium})`,
    `Uploaded by: ${book.authorName || "Teacher"}${book.authorSchool ? ` (${book.authorSchool})` : ""}`,
    ""
  ];

  if (book.book_summary) {
    lines.push("OVERALL BOOK SUMMARY:", book.book_summary, "");
  }

  (book.units || []).forEach((u) => {
    const pageTag = u.from_page ? ` (PDF Pages ${u.from_page}–${u.to_page || u.from_page})` : "";
    lines.push(`==================================================`);
    lines.push(`UNIT ${u.unit_number}: ${u.unit_title}${pageTag}`);
    lines.push(`==================================================`);

    const ci = u.chapter_intro;
    if (ci && (ci.welcome_message || ci.highlights?.length)) {
      lines.push("");
      lines.push(`[${ci.heading || "Chapter Introduction / Welcome"}]`);
      if (ci.welcome_message) lines.push(ci.welcome_message);
      if (ci.highlights?.length) {
        lines.push("Highlights:");
        ci.highlights.forEach((h) => lines.push(`  * ${h}`));
      }
    }

    if (u.summary) {
      lines.push("");
      lines.push("Unit Summary:", u.summary);
    }

    if (u.key_concepts?.length) {
      lines.push("");
      lines.push("Key Concepts: " + u.key_concepts.join(", "));
    }

    if (u.cos?.length) {
      lines.push("");
      lines.push("Concept / Course Outcomes (COs):");
      u.cos.forEach((co) => lines.push(`  - ${co}`));
    }

    lines.push("", "");
  });

  const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/plain;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${(book.title || "Textbook").replace(/[^a-z0-9]+/gi, "_")}_Units_COs.txt`;
  a.click();
  URL.revokeObjectURL(a.href);
  showToast("Textbook Units, Chapter Intros & COs downloaded!");
}

function extractSharedMediaShowcaseItems() {
  const mediaItems = [];
  const collectFromMicroPlan = (mp, parentAuthor, parentSchool, parentLessonId) => {
    const uLabel = mp.unitLabel || "", meta = mp.meta || {};
    const authorName = mp.authorName || parentAuthor || "Teacher", authorSchool = mp.authorSchool || parentSchool || "";
    (mp.plan?.teaching_manual_steps || []).forEach((s) => {
      (s.media || []).forEach((m) => {
        if (!safeMediaUrl(m.src)) return;
        mediaItems.push({ kind: "media", kindLabel: m.kind === "image" ? "Image / Diagram" : m.kind === "audio" ? "Audio" : "Video", title: m.desc || s.step_title || "Classroom Media", unitLabel: uLabel, meta, authorName, authorSchool, raw: { ...m, authorName, authorSchool, meta, parentLessonId } });
      });
    });
    (mp.plan?.cwsn_media || []).forEach((m) => {
      if (!safeMediaUrl(m.src)) return;
      mediaItems.push({ kind: "media", kindLabel: `CWSN ${m.kind === "image" ? "Diagram" : m.kind === "audio" ? "Audio" : "Video"}`, title: m.desc || "CWSN Learning Media", unitLabel: uLabel, meta, authorName, authorSchool, raw: { ...m, authorName, authorSchool, meta, parentLessonId } });
    });
  };
  state.sharedLessons.forEach((l) => {
    const lid = l._docId || l.id;
    if (l.isUnitPlan) (l.microPlans || []).forEach((mp) => collectFromMicroPlan(mp, l.authorName, l.authorSchool, lid));
    else collectFromMicroPlan(l, l.authorName, l.authorSchool, lid);
  });
  return mediaItems;
}

function renderHomeShowcase() {
  const container = $("#home-showcase-list"); if (!container) return;
  const isTeacher = state.homeRole === "teachers", allItems = [];
  state.textbooks.forEach((b) => allItems.push({ kind: "textbook", kindLabel: "Textbook", title: b.title, unitLabel: (b.units || []).map((u) => `U${u.unit_number}: ${u.unit_title}`).slice(0, 3).join(", "), meta: { classLevel: b.classLevel, medium: b.medium, subject: b.subject }, authorName: b.authorName || "Teacher", authorSchool: b.authorSchool || "", raw: b }));
  if (isTeacher) {
    state.sharedLessons.forEach((l) => allItems.push({ kind: "lesson", kindLabel: l.isUnitPlan ? "Unit Plan" : "Micro Plan", title: l.title || `${l.meta?.dayLabel || "Day"}: ${l.plan?.title || ""}`, unitLabel: l.unitLabel || (l.plan?.mapped_units || []).join(", "), meta: l.meta, authorName: l.authorName || "Teacher", authorSchool: l.authorSchool || "", raw: l }));
  }
  extractSharedMediaShowcaseItems().forEach((mi) => allItems.push(mi));
  state.sharedActivities.forEach((a) => allItems.push({ kind: "activity", kindLabel: a.meta?.type || "Activity", title: a.activity?.title || "Activity", unitLabel: a.unitLabel || "", meta: a.meta, authorName: a.authorName || "Teacher", authorSchool: a.authorSchool || "", raw: a }));
  state.sharedExams.forEach((e) => allItems.push({ kind: "exam", kindLabel: e.mode === "quiz" ? "MCQ Quiz" : "Exam Paper", title: e.mode === "quiz" ? `${e.meta?.subject || "Subject"} — ${e.meta?.topic || "Topic"}` : e.paper?.exam_title || "Exam", unitLabel: e.unitLabel || "", meta: e.meta, authorName: e.authorName || "Teacher", authorSchool: e.authorSchool || "", raw: e }));

  const sel = $("#home-filter-subject");
  if (sel) {
    const prev = sel.value;
    const subjects = Array.from(new Set(allItems.map((x) => (x.meta?.subject || "").trim()).filter(Boolean))).sort();
    sel.innerHTML = `<option value="all">All Subjects</option>`;
    subjects.forEach((s) => { const o = document.createElement("option"); o.value = s; o.textContent = s; sel.appendChild(o); });
    if (subjects.includes(prev)) sel.value = prev;
  }

  const clsF = $("#home-filter-class")?.value || "all";
  const medF = $("#home-filter-medium")?.value || "all";
  const subjF = $("#home-filter-subject")?.value || "all";
  const filtered = allItems.filter((item) => {
    if (state.homeCategory !== "all" && item.kind !== state.homeCategory) return false;
    if (clsF !== "all" && String(item.meta?.classLevel) !== clsF) return false;
    if (medF !== "all" && (item.meta?.medium || "") !== medF) return false;
    if (subjF !== "all" && (item.meta?.subject || "") !== subjF) return false;
    return true;
  });

  if (!filtered.length) { container.innerHTML = `<div class="showcase-group-card"><p class="muted" style="margin:0">No shared items match these filters yet.</p></div>`; return; }

  const groups = new Map();
  filtered.forEach((item) => {
    const key = `Class ${item.meta?.classLevel || "?"} • ${item.meta?.medium || "English"} • ${item.meta?.subject || "General"}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  });

  container.innerHTML = "";
  groups.forEach((groupItems, groupLabel) => {
    const gc = document.createElement("div"); gc.className = "showcase-group-card";
    gc.innerHTML = `<div class="showcase-group-head"><strong>${escapeHtml(groupLabel)}</strong><span class="green-badge">${groupItems.length} resource${groupItems.length === 1 ? "" : "s"}</span></div><div class="showcase-items-grid"></div>`;
    const grid = gc.querySelector(".showcase-items-grid");
    groupItems.forEach((item) => {
      const shareUrl = getShowcaseItemShareLink(item);
      const card = document.createElement("div"); card.className = "showcase-item-card";
      card.innerHTML = `
        <div>
          <span class="${item.kind === "textbook" || item.kind === "lesson" ? "green-badge" : "tangerine-badge"}">${escapeHtml(item.kindLabel)}</span>
          <div style="font-weight:600;margin-top:6px">${escapeHtml(item.title)}</div>
          ${item.unitLabel ? `<div class="muted" style="font-size:0.78rem;margin-top:3px">📚 ${escapeHtml(item.unitLabel)}</div>` : ""}
          <div class="muted mt-sm">By ${escapeHtml(item.authorName)}</div>
        </div>
        <div class="action-bar">
          <button type="button" class="icon-btn sm open-pub-btn" title="Preview" aria-label="Preview">👁️</button>
          ${shareUrl ? `<button type="button" class="icon-btn sm link-pub-btn" title="Copy Share Link" aria-label="Copy Share Link">🔗</button>` : ""}
          <button type="button" class="icon-btn sm dl-pub-btn" title="Download" aria-label="Download">⬇️</button>
          <button type="button" class="icon-btn sm print-pub-btn" title="Print (A4 Portrait)" aria-label="Print">🖨️</button>
        </div>`;
      card.querySelector(".open-pub-btn").addEventListener("click", () => openPublicPreview(item));
      card.querySelector(".link-pub-btn")?.addEventListener("click", async () => {
        try {
          await copyText(shareUrl);
          showToast("Direct share link copied!");
        } catch {
          showToast("Could not copy link.");
        }
      });
      card.querySelector(".dl-pub-btn").addEventListener("click", () => downloadShowcaseItem(item));
      card.querySelector(".print-pub-btn").addEventListener("click", () => printPublicOrShowcaseItemA4(item));
      grid.appendChild(card);
    });
    container.appendChild(gc);
  });
}

function openPublicPreview(item) {
  state.publicPreviewItem = item;
  state.publicPreviewShowAnswers = false;
  state.publicPreviewQuizPlaying = false;
  stopQuizRunnerTimer($("#pub-prev-body"));

  $("#pub-prev-title").textContent = item.title;
  $("#pub-prev-meta").textContent = `Class ${item.meta?.classLevel || "?"} • ${item.meta?.medium || "English"} • ${item.meta?.subject || "General"} • By ${item.authorName}`;

  const isQuiz = item.kind === "exam" && item.raw?.mode === "quiz";
  const shareUrl = getShowcaseItemShareLink(item);

  $("#pub-prev-play-quiz-btn")?.classList.toggle("hidden", !isQuiz);
  if ($("#pub-prev-play-quiz-btn")) $("#pub-prev-play-quiz-btn").textContent = "🎮 Play Quiz";
  $("#pub-prev-answers-btn")?.classList.toggle("hidden", item.kind !== "exam");
  $("#pub-prev-link-btn")?.classList.toggle("hidden", !shareUrl);
  $("#pub-prev-wa-btn")?.classList.toggle("hidden", !shareUrl);
  $("#pub-prev-download-btn")?.classList.remove("hidden");
  $("#pub-prev-pdf-btn")?.classList.add("hidden");
  if ($("#pub-prev-print-mode")) $("#pub-prev-print-mode").value = state.printMode || "student";

  if ($("#pub-prev-link-btn")) {
    $("#pub-prev-link-btn").onclick = async () => {
      await copyText(shareUrl);
      showToast("Direct share link copied!");
    };
  }
  if ($("#pub-prev-wa-btn")) {
    $("#pub-prev-wa-btn").onclick = () => {
      shareWhatsApp(`📚 *${item.title}* (${item.kindLabel})\nClass ${item.meta?.classLevel || "?"} • ${item.meta?.subject || ""}\nOpen in EDuAI:\n${shareUrl}`);
    };
  }
  if ($("#pub-prev-download-btn")) $("#pub-prev-download-btn").onclick = () => downloadShowcaseItem(item);
  if ($("#pub-prev-print-btn")) {
    $("#pub-prev-print-btn").onclick = () => printPublicOrShowcaseItemA4(item, $("#pub-prev-print-mode")?.value || state.printMode);
  }

  renderPublicPreviewBody();
  $("#public-preview-modal").classList.remove("hidden");
}

function renderPublicPreviewBody() {
  const item = state.publicPreviewItem;
  if (!item) return;
  const body = $("#pub-prev-body");
  if (!body) return;
  stopQuizRunnerTimer(body);
  const canFull = Boolean(state.user);

  if (item.kind === "textbook") {
    const b = item.raw;
    const unitsHtml = (b.units || []).map((u) => {
      const pageTag = u.from_page ? ` (PDF Pages ${u.from_page}–${u.to_page || u.from_page})` : "";
      const ci = u.chapter_intro;
      const introHtml = ci && (ci.welcome_message || ci.highlights?.length) ? `
        <div class="welcome-intro-card mb-sm">
          <strong style="color:var(--tangerine)">👋 ${escapeHtml(ci.heading || "Chapter Introduction / Welcome")}</strong>
          ${ci.welcome_message ? `<p style="margin:4px 0;font-size:0.88rem">${escapeHtml(ci.welcome_message)}</p>` : ""}
          ${(ci.highlights || []).length ? `<ul style="margin:4px 0;padding-left:18px;font-size:0.85rem">${ci.highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join("")}</ul>` : ""}
        </div>` : "";

      const cosHtml = (u.cos || []).length ? `
        <div class="mt-sm">
          <strong style="font-size:0.84rem;color:var(--tangerine)">Concept / Course Outcomes (COs):</strong>
          ${u.cos.map((c) => `<span class="co-chip">${escapeHtml(c)}</span>`).join("")}
        </div>` : "";

      return `
        <div class="unit-card mb-sm">
          <h4>Unit ${escapeHtml(u.unit_number)}: ${escapeHtml(u.unit_title)}${escapeHtml(pageTag)}</h4>
          ${introHtml}
          ${u.summary ? `<p class="muted">${escapeHtml(u.summary)}</p>` : ""}
          ${(u.key_concepts || []).length ? `<p class="muted" style="font-size:0.82rem"><strong>Key Concepts:</strong> ${escapeHtml(u.key_concepts.join(", "))}</p>` : ""}
          ${cosHtml}
        </div>`;
    }).join("");

    body.innerHTML = `
      ${b.book_summary ? `<p class="muted mb-sm">${escapeHtml(b.book_summary)}</p>` : ""}
      ${unitsHtml || `<p class="muted">No units available.</p>`}
    `;
  } else if (item.kind === "media") {
    body.innerHTML = `<div id="pub-media-slot"></div>`;
    renderCustomMediaPlayersInto($("#pub-media-slot"), [item.raw], "pub-media-only", { canModify: false, canFullscreen: canFull });
  } else if (item.kind === "lesson") {
    const list = item.raw.isUnitPlan ? (item.raw.microPlans || []) : [item.raw];
    body.innerHTML = list.map((mp, idx) => renderMicroPlanHtml(mp, idx, false, false)).join("");
    list.forEach((mp, idx) => {
      (mp.plan?.teaching_manual_steps || mp.plan?.lesson_steps || []).forEach((s, sIdx) => {
        renderCustomMediaPlayersInto(body.querySelector(`#step-players-${idx}-${sIdx}`), s.media || [], `pub-${idx}-${sIdx}`, { canModify: false, canFullscreen: canFull });
      });
      renderCustomMediaPlayersInto(body.querySelector(`#cwsn-players-${idx}`), mp.plan?.cwsn_media || [], `pub-cwsn-${idx}`, { canModify: false, canFullscreen: canFull });
    });
  } else if (item.kind === "activity") {
    const act = item.raw.activity || {}, hasW = act.interactive_html && act.interactive_html.trim().length > 20;
    body.innerHTML = `
      <p><strong>Objective:</strong> ${escapeHtml(act.objective || "")}</p>
      <div id="pub-sandbox-slot"></div>
      <div class="lesson-section"><h4>Content</h4><pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(act.printable_content || "")}</pre></div>
      <div class="lesson-section"><h4>Answer Key</h4><pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(act.answer_key || "")}</pre></div>`;
    if (hasW) {
      mountInteractiveSandbox($("#pub-sandbox-slot"), act.interactive_html, item.title, item.kindLabel);
    }
  } else if (item.kind === "exam") {
    const rec = item.raw, show = state.publicPreviewShowAnswers;
    if (rec.mode === "quiz" && state.publicPreviewQuizPlaying) {
      if ($("#pub-prev-play-quiz-btn")) $("#pub-prev-play-quiz-btn").textContent = "📋 Exit Quiz";
      $("#pub-prev-answers-btn")?.classList.add("hidden");
      renderInteractiveQuizRunner(body, rec.questions || [], {
        title: item.title,
        onExitAndReview: (revealAnswers) => {
          state.publicPreviewQuizPlaying = false;
          state.publicPreviewShowAnswers = Boolean(revealAnswers);
          if ($("#pub-prev-play-quiz-btn")) $("#pub-prev-play-quiz-btn").textContent = "🎮 Play Quiz";
          $("#pub-prev-answers-btn")?.classList.remove("hidden");
          renderPublicPreviewBody();
        }
      });
      return;
    }

    if (rec.mode === "quiz") {
      if ($("#pub-prev-play-quiz-btn")) $("#pub-prev-play-quiz-btn").textContent = "🎮 Play Quiz";
      $("#pub-prev-answers-btn")?.classList.remove("hidden");
      body.innerHTML = (rec.questions || []).map((q, i) => `
        <div class="quiz-card"><div class="quiz-q-header"><span class="quiz-q-num">Q${i + 1}</span><div class="quiz-q-text">${escapeHtml(q.question)}</div></div>
        <div class="options-grid">
          <div class="option-item ${show && q.correct_answer === "A" ? "is-correct" : ""}">A. ${escapeHtml(q.option_a)}</div>
          <div class="option-item ${show && q.correct_answer === "B" ? "is-correct" : ""}">B. ${escapeHtml(q.option_b)}</div>
          <div class="option-item ${show && q.correct_answer === "C" ? "is-correct" : ""}">C. ${escapeHtml(q.option_c)}</div>
          <div class="option-item ${show && q.correct_answer === "D" ? "is-correct" : ""}">D. ${escapeHtml(q.option_d)}</div>
        </div>
        <div class="answer-box ${show ? "" : "hidden"}"><strong>Answer: ${escapeHtml(q.correct_answer)}</strong> ${q.explanation ? `— ${escapeHtml(q.explanation)}` : ""}</div></div>`).join("");
    } else {
      body.innerHTML = (rec.paper?.sections || []).map((s) => `
        <div class="lesson-section"><h4>${escapeHtml(s.section_name)}</h4>${(s.questions || []).map((q) => `<p><strong>${escapeHtml(q.q_no)}.</strong> ${escapeHtml(q.question)} <strong>[${escapeHtml(q.marks)}M]</strong></p><div class="answer-box ${show ? "" : "hidden"}">${escapeHtml(q.answer)}</div>`).join("")}</div>`).join("");
    }
  }
}

// ==================== FIREBASE INIT & MODERATION NOTICES ====================
function renderModerationNotices() {
  const bar = $("#moderation-notices-bar");
  if (!bar) return;
  const notices = Array.isArray(state.profile.moderationNotices) ? state.profile.moderationNotices : [];
  if (!notices.length) {
    bar.classList.add("hidden");
    bar.innerHTML = "";
    return;
  }
  bar.classList.remove("hidden");
  bar.innerHTML = "";
  notices.forEach((n, idx) => {
    const el = document.createElement("div");
    el.className = "notice-banner";
    el.innerHTML = `
      <div>
        <strong>⚠️ Submission Returned (${escapeHtml(n.kindLabel || "Resource")})</strong>: "${escapeHtml(n.title || "Untitled")}"
        ${n.reason ? `<div class="muted" style="margin-top:2px">Admin Note: <strong>${escapeHtml(n.reason)}</strong></div>` : ""}
      </div>
      <button type="button" class="btn btn-outline btn-sm dismiss-notice-btn">Dismiss</button>`;
    el.querySelector(".dismiss-notice-btn").addEventListener("click", async () => {
      const next = notices.filter((_, i) => i !== idx);
      state.profile.moderationNotices = next;
      renderModerationNotices();
      if (state.user && db) {
        await setDoc(doc(db, "users", state.user.uid), { moderationNotices: next }, { merge: true }).catch(() => {});
      }
    });
    bar.appendChild(el);
  });
}

function initFirebase() {
  try {
    if (!firebaseConfig) {
      state.initError = `firebaseConfig not exported in firebase-config.js (found keys: ${Object.keys(fbCfg).join(", ") || "none"}).`;
      showToast(state.initError);
      return;
    }
    if (!firebaseConfig.apiKey || String(firebaseConfig.apiKey).startsWith("YOUR_")) {
      state.initError = "Replace placeholder apiKey in firebase-config.js with your real Firebase Web API key.";
      showToast(state.initError);
      return;
    }

    const app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app);
    state.initError = "";

    onAuthStateChanged(auth, async (user) => {
      if (!user || user.isAnonymous) {
        if (user?.isAnonymous) await signOut(auth);
        state.user = null;
        state.isAdmin = false;
        $("#profile-modal")?.classList.add("hidden");
        $("#app-shell")?.classList.add("hidden");
        $("#landing-view")?.classList.remove("hidden");
        await loadPortalStatsAndPublicShowcase();
        return;
      }

      state.user = user;
      const [snap, adminDocSnap] = await Promise.all([
        getDoc(doc(db, "users", user.uid)),
        getDoc(doc(db, "admins", user.uid)).catch(() => null)
      ]);

      if (snap.exists()) {
        state.profile = { ...state.profile, ...snap.data() };
      } else {
        state.profile = {
          name: user.displayName || "", mobile: "", email: user.email || "", designation: "", school: "",
          photoURL: user.photoURL || "", preferredClass: "7", preferredSubject: "", preferredMedium: "English",
          assignments: [], termsAccepted: false, profileCompleted: false, following: isCurrentlyFollowing(), isAdmin: false,
          moderationNotices: []
        };
      }

      state.isAdmin = isUserAdmin(user, null) || Boolean(adminDocSnap?.exists());

      if (state.profile.blocked === true && !state.isAdmin) {
        await signOut(auth);
        showToast("Your account has been blocked by the Administrator.");
        return;
      }

      $("#signin-modal")?.classList.add("hidden");
      if (!state.profile.profileCompleted || !state.profile.termsAccepted) {
        $("#app-shell")?.classList.add("hidden");
        $("#landing-view")?.classList.remove("hidden");
        await loadPortalStatsAndPublicShowcase();
        openProfileModal(true);
        return;
      }

      $("#profile-modal")?.classList.add("hidden");
      $("#landing-view")?.classList.add("hidden");
      $("#app-shell")?.classList.remove("hidden");
      updateUserUI();
      renderModerationNotices();
      syncTbMetadataInputsFromContext();
      refreshAllBookDropdowns();
      await Promise.all([
        loadAllSharedCollections({ refreshStatsAndShowcase: true }),
        loadSavedItems()
      ]);
    });
  } catch (err) {
    state.initError = `Firebase Init Error: ${err.message}`;
    showToast(state.initError);
    console.error(err);
  }
}

function updateUserUI() {
  const name = state.profile.name || state.user?.displayName || (state.isAdmin ? "Admin" : "Teacher");
  const sub = [state.profile.designation, state.profile.school].filter(Boolean).join(" • ") || (state.user?.email || "");
  if ($("#desk-user-name")) $("#desk-user-name").textContent = name;
  if ($("#desk-user-sub")) $("#desk-user-sub").textContent = sub;
  $("#desk-admin-badge")?.classList.toggle("hidden", !state.isAdmin);
  $("#mob-admin-badge")?.classList.toggle("hidden", !state.isAdmin);
  $$(".admin-only-nav").forEach((el) => el.classList.toggle("hidden", !state.isAdmin));
  $(".mobile-bottom-nav")?.classList.toggle("has-admin", state.isAdmin);

  const photo = safeMediaUrl(state.profile.photoURL || ""), initial = (name.trim()[0] || "T").toUpperCase();
  if (photo) {
    if ($("#desk-avatar-img")) { $("#desk-avatar-img").src = photo; $("#desk-avatar-img").classList.remove("hidden"); }
    $("#desk-avatar-fallback")?.classList.add("hidden");
    if ($("#mob-avatar-img")) { $("#mob-avatar-img").src = photo; $("#mob-avatar-img").classList.remove("hidden"); }
    $("#mob-avatar-fallback")?.classList.add("hidden");
  } else {
    $("#desk-avatar-img")?.classList.add("hidden");
    if ($("#desk-avatar-fallback")) { $("#desk-avatar-fallback").textContent = initial; $("#desk-avatar-fallback").classList.remove("hidden"); }
    $("#mob-avatar-img")?.classList.add("hidden");
    $("#mob-avatar-fallback")?.classList.remove("hidden");
  }
}

// ==================== ACTIVE PROFILE CONTEXT & FILTERING ====================
function getActiveContext() {
  const p = state.profile || {};
  const firstAssign = Array.isArray(p.assignments) && p.assignments.length ? p.assignments[0] : null;
  const rawCls = p.preferredClass || firstAssign?.classLevel || "7";
  const rawSubj = p.preferredSubject || firstAssign?.subject || "";
  const rawMed = p.preferredMedium || "English";

  return {
    classLevel: rawCls === "all" ? "7" : rawCls,
    subject: (!rawSubj || rawSubj.toLowerCase() === "all" || rawSubj.toLowerCase() === "all subjects") ? "General" : rawSubj,
    medium: rawMed === "all" ? "English" : rawMed
  };
}

function matchesConcerned(itemMetaOrBook) {
  if (!itemMetaOrBook) return true;
  if (state.isAdmin) return true;

  const assignments = Array.isArray(state.profile.assignments) && state.profile.assignments.length
    ? state.profile.assignments
    : [{ classLevel: state.profile.preferredClass || "7", subject: state.profile.preferredSubject || "" }];

  if (assignments.some((a) => String(a.classLevel) === "all")) return true;

  const iCls = String(itemMetaOrBook.classLevel || "");
  const iSubj = String(itemMetaOrBook.subject || "").trim().toLowerCase();

  return assignments.some((a) => {
    const aCls = String(a.classLevel || "");
    const aSubj = String(a.subject || "").trim().toLowerCase();
    if (!aSubj) return aCls === iCls;
    return aCls === iCls && (iSubj.includes(aSubj) || aSubj.includes(iSubj));
  });
}

// ==================== SHARED, LIBRARY & CROSS-LOGIN CO TRACKING ====================
function normCoText(s) {
  return String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
}

function makeCoveredCosDocId(bookId, unitLabel) {
  return `${bookId}__${String(unitLabel || "unit").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80)}`;
}

async function recordCoveredCos(bookId, unitLabel, cosList) {
  if (!db || !state.user || !bookId || !unitLabel || !cosList?.length) return;
  const docId = makeCoveredCosDocId(bookId, unitLabel);
  const key = `${bookId}|||${unitLabel}`;
  if (!state.coveredCosMap[key]) state.coveredCosMap[key] = new Set();
  cosList.forEach((c) => state.coveredCosMap[key].add(normCoText(c)));
  try {
    await setDoc(doc(db, "covered_cos", docId), { bookId, unitLabel, cos: arrayUnion(...cosList), updatedAt: new Date().toISOString() }, { merge: true });
  } catch (err) { console.warn("Covered COs sync:", err.message); }
}

async function releaseCoveredCos(payload) {
  if (!db || !state.isAdmin || !payload) return;
  const freeFromMp = async (mp) => {
    const bookId = mp?.meta?.bookId, unitLabel = mp?.unitLabel;
    const cos = mp?.selectedCos || mp?.plan?.mapped_cos || [];
    if (!bookId || !unitLabel || !cos.length) return;
    await setDoc(doc(db, "covered_cos", makeCoveredCosDocId(bookId, unitLabel)), { cos: arrayRemove(...cos) }, { merge: true }).catch(() => {});
  };
  if (payload.isUnitPlan) {
    for (const mp of (payload.microPlans || [])) await freeFromMp(mp);
  } else {
    await freeFromMp(payload);
  }
}

async function refreshGlobalCoLocks() {
  if (!db || !state.user) return;
  try {
    const [lessons, pending, coveredSnap] = await Promise.all([
      fetchCollection("shared_lessons"),
      fetchCollection("pending_approvals"),
      getDocs(collection(db, "covered_cos"))
    ]);
    state.sharedLessons = lessons;
    state.pendingApprovals = pending;
    const map = {};
    coveredSnap.forEach((d) => {
      const data = d.data();
      if (data.bookId && data.unitLabel) {
        map[`${data.bookId}|||${data.unitLabel}`] = new Set((data.cos || []).map(normCoText));
      }
    });
    state.coveredCosMap = map;
    populateMicroPlanCos();
    renderCoCoverageDashboard();
  } catch (err) { console.warn("CO lock refresh:", err.message); }
}

async function loadAllSharedCollections({ refreshStatsAndShowcase = false } = {}) {
  if (!db) return;
  const [statsSnap, books, lessons, acts, exams] = await Promise.all([
    refreshStatsAndShowcase ? getDoc(doc(db, "portal_stats", "summary")).catch(() => null) : Promise.resolve(null),
    fetchCollection("textbooks"),
    fetchCollection("shared_lessons"),
    fetchCollection("shared_activities"),
    fetchCollection("shared_exams")
  ]);
  state.textbooks = books;
  state.sharedLessons = lessons;
  state.sharedActivities = acts;
  state.sharedExams = exams;

  if (state.user) {
    try {
      const [pending, coveredSnap] = await Promise.all([fetchCollection("pending_approvals"), getDocs(collection(db, "covered_cos"))]);
      state.pendingApprovals = pending;
      const map = {};
      coveredSnap.forEach((d) => {
        const data = d.data();
        if (data.bookId && data.unitLabel) map[`${data.bookId}|||${data.unitLabel}`] = new Set((data.cos || []).map(normCoText));
      });
      state.coveredCosMap = map;
    } catch (err) { console.warn("Global CO lock load:", err.message); }
  }

  renderAllLists();
  populateMicroPlanCos();
  if (refreshStatsAndShowcase) {
    const followers = statsSnap && statsSnap.exists() ? Number(statsSnap.data().followers || 0) : null;
    updatePortalStatsUI(followers);
    renderHomeShowcase();
    resolveDeepLinkAndOpen();
  }
  if (state.isAdmin) loadAdminCollections();
}

function renderAllLists() {
  renderUploadedTextbooksDirectory();
  renderTextbooksList();
  renderCoCoverageDashboard();
  refreshAllBookDropdowns();
  renderSharedLessons();
  renderSharedActivities();
  renderSharedExams();
  renderSavedList();
  renderLibrarySharedSection();
}

async function deleteTextbookSourceFromFirestore(pdfHash) {
  if (!db || !pdfHash || !state.isAdmin) return;
  try {
    const metaRef = doc(db, "textbook_sources", pdfHash);
    const metaSnap = await getDoc(metaRef).catch(() => null);
    if (metaSnap && metaSnap.exists()) {
      const count = Number(metaSnap.data()?.chunkCount || 0);
      for (let i = 0; i < count; i++) {
        await deleteDoc(doc(db, "textbook_sources", pdfHash, "chunks", String(i))).catch(() => {});
      }
      await deleteDoc(metaRef).catch(() => {});
    }
  } catch {}
}

async function adminDeleteSharedItem(colName, itemId) {
  if (!state.isAdmin) { showToast("Only Admin can delete shared items."); return; }
  if (!confirm("Admin Delete: Permanently delete this item for all users?")) return;
  try {
    if (colName === "shared_lessons") {
      const target = state.sharedLessons.find((x) => (x._docId || x.id) === itemId);
      if (target) await releaseCoveredCos(target);
    }
    if (colName === "textbooks") {
      const target = state.textbooks.find((x) => (x._docId || x.id) === itemId);
      if (target?.pdfHash) {
        const stillReferencedElsewhere = state.textbooks.some((x) => (x._docId || x.id) !== itemId && x.pdfHash === target.pdfHash);
        if (!stillReferencedElsewhere) await deleteTextbookSourceFromFirestore(target.pdfHash);
      }
    }
    await deleteDoc(doc(db, colName, itemId));
    await loadAllSharedCollections({ refreshStatsAndShowcase: true });
    showToast("Deleted by Admin.");
  } catch (err) {
    const lowerEmail = (state.user?.email || "").toLowerCase();
    showToast(`Delete failed: ${err.message} (Email: ${lowerEmail})`);
    console.error("Admin delete error:", err, "User email:", lowerEmail);
  }
}

async function loadSavedItems() {
  if (!db || !state.user) return;
  try {
    const snap = await getDocs(query(collection(db, "users", state.user.uid, "saved"), orderBy("savedAt", "desc")));
    const items = []; snap.forEach((d) => items.push(d.data()));
    state.savedItems = items; localStorage.setItem(`lq_saved_${state.user.uid}`, JSON.stringify(items));
    renderSavedList(); populateMicroPlanCos(); renderCoCoverageDashboard();
  } catch {
    state.savedItems = JSON.parse(localStorage.getItem(`lq_saved_${state.user.uid}`) || "[]");
    renderSavedList(); populateMicroPlanCos(); renderCoCoverageDashboard();
  }
}

async function saveToPersonalLibrary(savedType, title, payload) {
  if (!state.user || !db) return false;
  try {
    const record = { id: payload.id || `${savedType}_${Date.now()}`, savedType, title, savedAt: new Date().toISOString(), payload };
    assertFirestoreDocSize(record, "Saved item");
    await setDoc(doc(db, "users", state.user.uid, "saved", record.id), record);
    await loadSavedItems();
    showToast("Saved!");
    return true;
  } catch (err) {
    showToast(`Save failed: ${err.message}`);
    console.error("saveToPersonalLibrary error:", err);
    return false;
  }
}

async function removeSavedItem(id) {
  if (!state.user || !db) return;
  try {
    await deleteDoc(doc(db, "users", state.user.uid, "saved", id));
    await loadSavedItems();
    showToast("Removed from Saved.");
  } catch (err) {
    showToast(`Remove failed: ${err.message}`);
    console.error("removeSavedItem error:", err);
  }
}

function renderSavedList() {
  const count = state.savedItems.length;
  if ($("#saved-badge-desk")) $("#saved-badge-desk").textContent = String(count);
  if ($("#saved-count-badge")) $("#saved-count-badge").textContent = `${count} saved`;
  const q = ($("#saved-search")?.value || "").trim().toLowerCase(), f = $("#saved-filter")?.value || "all";
  const filtered = state.savedItems.filter((item) => (f === "all" || item.savedType === f) && (!q || item.title.toLowerCase().includes(q)));
  const list = $("#saved-list"); if (!list) return;
  list.innerHTML = filtered.length ? "" : `<p class="muted">No saved items yet.</p>`;
  filtered.forEach((item) => {
    const el = document.createElement("div"); el.className = "library-item";
    el.innerHTML = `<div><span class="tangerine-badge">${escapeHtml(item.savedType.toUpperCase())}</span><strong style="margin-left:6px">${escapeHtml(item.title)}</strong></div>
      <div class="library-item-actions"><button type="button" class="btn btn-primary btn-sm open-btn">Open</button><button type="button" class="btn btn-danger btn-sm del-btn">Remove</button></div>`;
    el.querySelector(".open-btn").addEventListener("click", () => {
      if (item.savedType === "lesson") {
        if (item.payload.isUnitPlan) renderCombinedUnitPlan(item.payload, true);
        else { state.mpUnitPlans = [item.payload]; renderMicroPlansWorkspace(); }
        switchTab("lesson");
      } else if (item.savedType === "activity") { renderActivityOutput(item.payload, true); switchTab("activity"); }
      else if (item.savedType === "exam") { state.showAllExamAnswers = false; state.examQuizPlaying = false; renderExamOutput(item.payload, true); switchTab("exam"); }
      else if (item.savedType === "textbook") { renderSelectedTextbook(item.payload, false); switchTab("textbooks"); }
    });
    el.querySelector(".del-btn").addEventListener("click", () => removeSavedItem(item.id));
    list.appendChild(el);
  });
}

function renderLibrarySharedSection() {
  const container = $("#library-shared-groups");
  const badge = $("#library-shared-count-badge");
  if (!container) return;

  const q = ($("#library-shared-search")?.value || "").trim().toLowerCase();
  const typeF = $("#library-shared-filter")?.value || "all";

  const items = [];
  state.textbooks.forEach((b) => {
    const meta = { classLevel: b.classLevel, medium: b.medium, subject: b.subject };
    if (!matchesConcerned(meta)) return;
    items.push({
      kind: "textbook", col: "textbooks", kindLabel: "Textbook",
      title: b.title, unitLabel: (b.units || []).map((u) => `U${u.unit_number}: ${u.unit_title}`).slice(0, 3).join(", "),
      meta, authorName: b.authorName || "Teacher", authorSchool: b.authorSchool || "", raw: b
    });
  });

  state.sharedLessons.forEach((l) => {
    if (!matchesConcerned(l.meta)) return;
    items.push({
      kind: "lesson", col: "shared_lessons", kindLabel: l.isUnitPlan ? "Unit Plan" : "Micro Plan",
      title: l.isUnitPlan ? l.title : `${l.meta?.dayLabel || "Day"}: ${l.plan?.title || ""}`,
      unitLabel: l.unitLabel || "", meta: l.meta || {},
      authorName: l.authorName || "Teacher", authorSchool: l.authorSchool || "", raw: l
    });
  });

  state.sharedActivities.forEach((a) => {
    if (!matchesConcerned(a.meta)) return;
    items.push({
      kind: "activity", col: "shared_activities", kindLabel: a.meta?.type || "Activity",
      title: a.activity?.title || "Activity", unitLabel: a.unitLabel || "",
      meta: a.meta || {}, authorName: a.authorName || "Teacher", authorSchool: a.authorSchool || "", raw: a
    });
  });

  state.sharedExams.forEach((e) => {
    if (!matchesConcerned(e.meta)) return;
    const isQ = e.mode === "quiz";
    items.push({
      kind: "exam", col: "shared_exams", kindLabel: isQ ? "MCQ Quiz" : "Question Paper",
      title: isQ ? `${e.meta?.subject || "Subject"} — ${e.meta?.topic || "Quiz"}` : (e.paper?.exam_title || "Exam Paper"),
      unitLabel: e.unitLabel || "", meta: e.meta || {},
      authorName: e.authorName || "Teacher", authorSchool: e.authorSchool || "", raw: e
    });
  });

  const filtered = items.filter((it) =>
    (typeF === "all" || it.kind === typeF) &&
    (!q || `${it.title} ${it.unitLabel} ${it.authorName} ${it.meta?.subject || ""} Class ${it.meta?.classLevel || ""}`.toLowerCase().includes(q))
  );

  if (badge) badge.textContent = `${filtered.length} shared`;
  if (!filtered.length) {
    container.innerHTML = `<p class="muted">No shared items match your concerned Classes &amp; Subjects.</p>`;
    return;
  }

  const groups = new Map();
  filtered.forEach((it) => {
    const key = `Class ${it.meta?.classLevel || "?"} • ${it.meta?.medium || "English"} • ${it.meta?.subject || "General"}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(it);
  });

  container.innerHTML = "";
  groups.forEach((groupItems, groupLabel) => {
    const details = document.createElement("details");
    details.className = "library-group-details"; // Collapsed by default
    details.innerHTML = `
      <summary>
        <div class="collapse-summary-left">
          <span class="collapse-chevron">▸</span>
          <span>${escapeHtml(groupLabel)}</span>
        </div>
        <span class="green-badge">${groupItems.length} resource${groupItems.length === 1 ? "" : "s"}</span>
      </summary>
      <div class="library-group-body"></div>`;

    const body = details.querySelector(".library-group-body");
    groupItems.forEach((item) => {
      const docId = item.raw._docId || item.raw.id;
      const row = document.createElement("div");
      row.className = "library-item";
      row.innerHTML = `
        <div style="flex:1;min-width:200px">
          <span class="${item.kind === "textbook" || item.kind === "lesson" ? "green-badge" : "tangerine-badge"}">${escapeHtml(item.kindLabel)}</span>
          <strong style="margin-left:6px">${escapeHtml(item.title)}</strong>
          ${item.unitLabel ? `<div class="muted" style="font-size:0.78rem;margin-top:3px">📚 ${escapeHtml(item.unitLabel)}</div>` : ""}
          <div class="muted mt-sm">By ${escapeHtml(item.authorName)}</div>
        </div>
        <div class="library-item-actions">
          <button type="button" class="btn btn-primary btn-sm lib-open-btn">Open</button>
          <button type="button" class="icon-btn sm lib-prev-btn" title="Preview">👁️</button>
          <button type="button" class="icon-btn sm lib-link-btn" title="Copy Share Link">🔗</button>
          <button type="button" class="icon-btn sm lib-print-btn" title="Print A4 Portrait">🖨️</button>
          ${state.isAdmin ? `<button type="button" class="icon-btn sm lib-del-btn" style="color:var(--danger)" title="Admin Delete">🗑️</button>` : ""}
        </div>`;

      row.querySelector(".lib-open-btn").addEventListener("click", () => {
        if (item.kind === "textbook") { renderSelectedTextbook(item.raw, false); switchTab("textbooks"); }
        else if (item.kind === "lesson") {
          if (item.raw.isUnitPlan) renderCombinedUnitPlan(item.raw, true);
          else { state.mpUnitPlans = [{ ...item.raw, wasSubmittedOrShared: true }]; renderMicroPlansWorkspace(); }
          switchTab("lesson");
        } else if (item.kind === "activity") { renderActivityOutput(item.raw, true); switchTab("activity"); }
        else if (item.kind === "exam") { state.showAllExamAnswers = false; state.examQuizPlaying = false; state.isEditingExam = false; renderExamOutput(item.raw, true); switchTab("exam"); }
      });
      row.querySelector(".lib-prev-btn").addEventListener("click", () => openPublicPreview(item));
      row.querySelector(".lib-link-btn").addEventListener("click", () => copyText(buildShareLink(item.kind, docId)).then(() => showToast("Share link copied!")));
      row.querySelector(".lib-print-btn").addEventListener("click", () => printPublicOrShowcaseItemA4(item));
      row.querySelector(".lib-del-btn")?.addEventListener("click", () => adminDeleteSharedItem(item.col, docId));
      body.appendChild(row);
    });

    container.appendChild(details);
  });
}

// ==================== ADMIN: APPROVAL QUEUE & MANAGE USERS ====================
async function submitForApprovalOrPublish({ targetCollection, kindLabel, title, payload, reason = "New Share" }) {
  if (!db || !state.user) return null;

  try {
    if (state.isAdmin) {
      const publicPayload = { ...payload, isPublic: true, approvedBy: state.user.email || "Admin" };
      delete publicPayload.mergeTargetId;
      delete publicPayload.newlyExtractedUnits;
      assertFirestoreDocSize(publicPayload, kindLabel || "Document");
      if (payload?.meta?.bookId && payload?.unitLabel && payload?.selectedCos?.length) {
        await recordCoveredCos(payload.meta.bookId, payload.unitLabel, payload.selectedCos);
      }
      await setDoc(doc(db, targetCollection, publicPayload.id), publicPayload);
      await deleteDoc(doc(db, "pending_approvals", publicPayload.id)).catch(() => {});
      await loadAllSharedCollections({ refreshStatsAndShowcase: true });
      showToast("Published directly as Public (Admin)!");
      return "published";
    }

    const derivedMeta = payload.meta || {
      classLevel: payload.classLevel || "",
      subject: payload.subject || "",
      medium: payload.medium || ""
    };
    const derivedUnitLabel = payload.unitLabel || (
      Array.isArray(payload.units)
        ? payload.units.map((u) => `U${u.unit_number}: ${u.unit_title}`).slice(0, 3).join(", ")
        : ""
    );

    const reqDoc = {
      id: payload.mergeTargetId ? `merge_${payload.mergeTargetId}_${Date.now()}` : payload.id,
      targetCollection,
      kindLabel,
      title,
      meta: derivedMeta,
      unitLabel: derivedUnitLabel,
      authorId: state.user.uid,
      authorName: state.profile.name || state.user.email,
      authorSchool: state.profile.school || "",
      status: "pending",
      reason,
      submittedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      payload
    };
    assertFirestoreDocSize(reqDoc, `${kindLabel || "Submission"} (Approval Queue)`);

    if (payload?.meta?.bookId && payload?.unitLabel && payload?.selectedCos?.length) {
      await recordCoveredCos(payload.meta.bookId, payload.unitLabel, payload.selectedCos);
    }
    await setDoc(doc(db, "pending_approvals", reqDoc.id), reqDoc);
    await loadAllSharedCollections();
    showToast("Submitted for Admin Approval! It will be public once approved.");
    return "pending";
  } catch (err) {
    showToast(`Share failed: ${err.message}`);
    console.error("submitForApprovalOrPublish error:", err);
    return null;
  }
}

async function loadAdminCollections() {
  if (!db || !state.isAdmin) return;
  try {
    state.pendingApprovals = await fetchCollection("pending_approvals");
    renderApprovalList();
  } catch (err) {
    if ($("#approval-list")) $("#approval-list").innerHTML = `<div class="error-banner">Approval load error: ${escapeHtml(err.message)}. Check Firestore Rules &amp; Publish.</div>`;
  }

  try {
    const usersSnap = await getDocs(collection(db, "users"));
    const users = []; usersSnap.forEach((d) => users.push({ ...d.data(), _docId: d.id }));
    state.allUsers = users.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
    renderUsersList();
  } catch (err) {
    const lowerEmail = (state.user?.email || "").toLowerCase();
    if ($("#users-list")) $("#users-list").innerHTML = `<div class="error-banner">Users load error: ${escapeHtml(err.message)}<br/>Signed-in email: <strong>${escapeHtml(lowerEmail)}</strong> — make sure this exact lowercase email is in Firestore Rules <code>isRootAdmin()</code> and Published.</div>`;
  }
}

function countMediaInPayload(payload) {
  if (!payload) return 0;
  const countMp = (mp) => {
    let n = (mp?.plan?.cwsn_media || []).filter((m) => m.src).length;
    (mp?.plan?.teaching_manual_steps || []).forEach((s) => { n += (s.media || []).filter((m) => m.src).length; });
    return n;
  };
  if (payload.isUnitPlan) return (payload.microPlans || []).reduce((a, mp) => a + countMp(mp), 0);
  return countMp(payload);
}

function renderApprovalList() {
  const list = $("#approval-list"); if (!list) return;
  const count = state.pendingApprovals.length;
  if ($("#approval-badge-desk")) $("#approval-badge-desk").textContent = String(count);
  if ($("#approval-count-badge")) $("#approval-count-badge").textContent = `${count} pending`;
  const q = ($("#approval-search")?.value || "").trim().toLowerCase();
  const filtered = state.pendingApprovals.filter((it) => !q || `${it.title} ${it.authorName} ${it.meta?.subject || ""}`.toLowerCase().includes(q));
  list.innerHTML = filtered.length ? "" : `<p class="muted">No items waiting for approval.</p>`;

  filtered.forEach((item) => {
    const docId = item._docId || item.id, mediaCount = countMediaInPayload(item.payload);
    const el = document.createElement("div"); el.className = "library-item";
    el.innerHTML = `
      <div style="flex:1;min-width:220px">
        <span class="tangerine-badge">${escapeHtml(item.kindLabel)}</span>
        <span class="green-badge">${escapeHtml(item.reason || "New Share")}</span>
        ${mediaCount ? `<span class="tangerine-badge">📎 ${mediaCount} media</span>` : ""}
        <strong style="margin-left:6px">${escapeHtml(item.title)}</strong>
        <div class="muted mt-sm">Class ${escapeHtml(item.meta?.classLevel || "?")} • ${escapeHtml(item.meta?.medium || "English")} • ${escapeHtml(item.meta?.subject || "")} • By <strong>${escapeHtml(item.authorName)}</strong></div>
      </div>
      <div class="library-item-actions">
        <button type="button" class="btn btn-outline btn-sm app-prev-btn">👁️ Preview</button>
        <button type="button" class="btn btn-outline btn-sm app-edit-btn">✏️ Edit Meta</button>
        <button type="button" class="btn btn-primary btn-sm app-ok-btn">✅ Approve</button>
        <button type="button" class="btn btn-danger btn-sm app-rej-btn">❌ Reject</button>
      </div>

      <div class="u-mod-panel app-edit-panel hidden">
        <div class="form-grid-2">
          <input type="text" class="inline-edit-input ae-title" value="${escapeHtml(item.title || "")}" placeholder="Title"/>
          <input type="text" class="inline-edit-input ae-subject" value="${escapeHtml(item.meta?.subject || "")}" placeholder="Subject"/>
          <select class="inline-edit-input ae-class">
            ${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}" ${String(item.meta?.classLevel) === String(i + 1) ? "selected" : ""}>Class ${i + 1}</option>`).join("")}
          </select>
          <select class="inline-edit-input ae-medium">
            <option value="English" ${item.meta?.medium === "English" ? "selected" : ""}>English</option>
            <option value="Malayalam" ${item.meta?.medium === "Malayalam" ? "selected" : ""}>Malayalam</option>
            <option value="Bilingual" ${item.meta?.medium === "Bilingual" ? "selected" : ""}>Bilingual</option>
          </select>
        </div>
        <div class="action-bar">
          <button type="button" class="btn btn-primary btn-sm ae-save-btn">💾 Save Metadata</button>
          <button type="button" class="btn btn-outline btn-sm ae-cancel-btn">Cancel</button>
        </div>
      </div>

      <div class="u-mod-panel app-rej-panel hidden">
        <input type="text" class="inline-edit-input ar-reason" placeholder="Optional rejection note for teacher (e.g., Incorrect unit page range / duplicate)..."/>
        <div class="action-bar">
          <button type="button" class="btn btn-danger btn-sm ar-confirm-btn">Confirm Reject &amp; Notify</button>
          <button type="button" class="btn btn-outline btn-sm ar-cancel-btn">Cancel</button>
        </div>
      </div>`;

    el.querySelector(".app-prev-btn").addEventListener("click", () => {
      const kindMap = { textbooks: "textbook", shared_lessons: "lesson", shared_activities: "activity", shared_exams: "exam" };
      openPublicPreview({
        kind: kindMap[item.targetCollection] || "lesson", kindLabel: item.kindLabel,
        title: item.title, meta: item.meta || {}, unitLabel: item.unitLabel || "", authorName: item.authorName, raw: item.payload
      });
    });

    const editPanel = el.querySelector(".app-edit-panel");
    const rejPanel = el.querySelector(".app-rej-panel");
    el.querySelector(".app-edit-btn").addEventListener("click", () => { rejPanel.classList.add("hidden"); editPanel.classList.toggle("hidden"); });
    el.querySelector(".ae-cancel-btn").addEventListener("click", () => editPanel.classList.add("hidden"));
    el.querySelector(".ae-save-btn").addEventListener("click", async () => {
      try {
        const nextTitle = el.querySelector(".ae-title").value.trim() || item.title;
        const nextMeta = {
          ...(item.meta || {}),
          classLevel: el.querySelector(".ae-class").value,
          subject: el.querySelector(".ae-subject").value.trim() || item.meta?.subject || "",
          medium: el.querySelector(".ae-medium").value
        };
        const updatedPayload = { ...item.payload };
        if (updatedPayload.meta) updatedPayload.meta = { ...updatedPayload.meta, ...nextMeta };
        if (item.targetCollection === "textbooks") {
          updatedPayload.title = nextTitle;
          updatedPayload.classLevel = nextMeta.classLevel;
          updatedPayload.subject = nextMeta.subject;
          updatedPayload.medium = nextMeta.medium;
        } else if (updatedPayload.title !== undefined) {
          updatedPayload.title = nextTitle;
        }
        await setDoc(doc(db, "pending_approvals", docId), { title: nextTitle, meta: nextMeta, payload: updatedPayload }, { merge: true });
        item.title = nextTitle; item.meta = nextMeta; item.payload = updatedPayload;
        renderApprovalList();
        showToast("Metadata updated!");
      } catch (err) {
        showToast(`Metadata save failed: ${err.message}`);
      }
    });

    el.querySelector(".app-ok-btn").addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        if (item.targetCollection === "textbooks" && item.payload?.mergeTargetId) {
          const targetRef = doc(db, "textbooks", item.payload.mergeTargetId);
          const targetSnap = await getDoc(targetRef);
          if (targetSnap.exists()) {
            const existingBook = targetSnap.data();
            const incomingUnits = item.payload.newlyExtractedUnits || item.payload.units || [];
            const mergedUnits = [...(existingBook.units || [])];
            incomingUnits.forEach((nu) => {
              if (!isUnitAlreadyExtracted(nu, mergedUnits)) mergedUnits.push(nu);
            });
            mergedUnits.sort((a, b) => Number(a.unit_number || 0) - Number(b.unit_number || 0));
            const contributors = Array.from(new Set([...(existingBook.contributors || [existingBook.authorName]), item.authorName].filter(Boolean)));
            const mergedBook = {
              ...existingBook,
              hasCloudSource: Boolean(existingBook.hasCloudSource || item.payload.hasCloudSource),
              pdfHash: existingBook.pdfHash || item.payload.pdfHash || "",
              pdfFileName: existingBook.pdfFileName || item.payload.pdfFileName || "",
              pdfFileSize: existingBook.pdfFileSize || item.payload.pdfFileSize || 0,
              confirmedUnits: (existingBook.confirmedUnits?.length ? existingBook.confirmedUnits : item.payload.confirmedUnits) || [],
              units: mergedUnits,
              contributors,
              updatedAt: new Date().toISOString(),
              approvedBy: state.user?.email || "Admin"
            };
            assertFirestoreDocSize(mergedBook, "Merged Textbook");
            await setDoc(targetRef, mergedBook, { merge: true });
            await deleteDoc(doc(db, "pending_approvals", docId));
            await loadAllSharedCollections({ refreshStatsAndShowcase: true });
            showToast(`Merged ${incomingUnits.length} unit(s) into "${existingBook.title}"!`);
            return;
          }
        }

        const approvedPayload = { ...item.payload, isPublic: true, approvedBy: state.user?.email || "Admin" };
        delete approvedPayload.mergeTargetId;
        delete approvedPayload.newlyExtractedUnits;
        assertFirestoreDocSize(approvedPayload, item.kindLabel || "Approved item");
        await setDoc(doc(db, item.targetCollection, approvedPayload.id), approvedPayload);
        await deleteDoc(doc(db, "pending_approvals", docId));
        await loadAllSharedCollections({ refreshStatsAndShowcase: true });
        showToast("Approved & published to all users!");
      } catch (err) {
        btn.disabled = false;
        showToast(`Approve failed: ${err.message}`);
        console.error("Approve error:", err);
      }
    });

    el.querySelector(".app-rej-btn").addEventListener("click", () => { editPanel.classList.add("hidden"); rejPanel.classList.toggle("hidden"); });
    el.querySelector(".ar-cancel-btn").addEventListener("click", () => rejPanel.classList.add("hidden"));
    el.querySelector(".ar-confirm-btn").addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      const reasonText = el.querySelector(".ar-reason").value.trim();
      try {
        await releaseCoveredCos(item.payload);
        await deleteDoc(doc(db, "pending_approvals", docId));
        if (item.authorId) {
          await setDoc(doc(db, "users", item.authorId), {
            moderationNotices: arrayUnion({
              id: docId,
              title: item.title || "Submission",
              kindLabel: item.kindLabel || "Resource",
              reason: reasonText || "Did not meet publishing criteria.",
              rejectedAt: new Date().toISOString()
            })
          }, { merge: true }).catch(() => {});
        }
        await loadAllSharedCollections();
        showToast("Submission rejected and author notified.");
      } catch (err) {
        btn.disabled = false;
        showToast(`Reject failed: ${err.message}`);
        console.error("Reject error:", err);
      }
    });

    list.appendChild(el);
  });
}

function renderUsersList() {
  const list = $("#users-list"); if (!list) return;
  const q = ($("#users-search")?.value || "").trim().toLowerCase(), f = $("#users-filter")?.value || "all";
  const filtered = state.allUsers.filter((u) => {
    const isAdm = isUserAdmin({ email: u.email }, u);
    if (f === "new" && u.welcomed) return false;
    if (f === "admins" && !isAdm) return false;
    if (!q) return true;
    return `${u.name} ${u.email} ${u.mobile} ${u.school} ${u.designation}`.toLowerCase().includes(q);
  });

  if ($("#users-count-badge")) $("#users-count-badge").textContent = `${filtered.length} users`;
  list.innerHTML = filtered.length ? "" : `<p class="muted">No matching users.</p>`;

  filtered.forEach((u) => {
    const isRootAdm = ADMIN_EMAILS.map((e) => e.trim().toLowerCase()).includes((u.email || "").trim().toLowerCase());
    const isAdm = isUserAdmin({ email: u.email }, u);
    const isBlocked = u.blocked === true;
    const assignStr = (u.assignments || []).map((a) => `Class ${a.classLevel} ${a.subject}`).join(", ");
    const pairsCsv = (u.assignments || []).map((a) => `${a.classLevel}:${a.subject}`).join(", ");
    const avatarUrl = safeMediaUrl(u.photoURL);

    const el = document.createElement("div"); el.className = "library-item";
    el.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;flex:1;min-width:220px">
        ${avatarUrl ? `<img src="${escapeHtml(avatarUrl)}" class="mini-avatar" alt=""/>` : `<div class="mini-avatar-fallback">${escapeHtml((u.name || "T")[0].toUpperCase())}</div>`}
        <div>
          <div>
            <strong>${escapeHtml(u.name || "Unnamed")}</strong>
            <span class="${isAdm ? "tangerine-badge" : "green-badge"}" style="margin-left:6px">${isAdm ? "ADMIN" : (u.designation || "Teacher")}</span>
            <span class="${u.welcomed ? "green-badge" : "tangerine-badge"}" style="margin-left:4px">${u.welcomed ? "✓ Welcomed" : "New"}</span>
            ${isBlocked ? `<span class="tangerine-badge" style="background:var(--danger-soft);color:var(--danger);margin-left:4px">🚫 BLOCKED</span>` : ""}
          </div>
          <div class="muted mt-sm">📧 ${escapeHtml(u.email || "")} • 📱 ${escapeHtml(u.mobile || "N/A")} • 🏫 ${escapeHtml(u.school || "")}<br/>
            📚 ${escapeHtml(assignStr || "No classes")} (${escapeHtml(u.preferredMedium || "English")})</div>
        </div>
      </div>

      <div class="library-item-actions">
        <button type="button" class="btn btn-whatsapp btn-sm u-wa-btn">${u.welcomed ? "💬 Message" : "💬 Welcome"}</button>
        <button type="button" class="btn btn-outline btn-sm u-edit-btn">✏️ Modify</button>
        ${!isRootAdm ? `
          <button type="button" class="btn btn-outline btn-sm u-adm-btn">${isAdm ? "Remove Admin" : "🛡️ Make Admin"}</button>
          <button type="button" class="btn ${isBlocked ? "btn-primary" : "btn-tangerine"} btn-sm u-blk-btn">${isBlocked ? "✅ Unblock" : "🚫 Block"}</button>
          <button type="button" class="btn btn-danger btn-sm u-del-btn">🗑️ Delete</button>
        ` : `<span class="muted" style="font-size:0.78rem">Root Admin</span>`}
      </div>

      <div class="u-mod-panel hidden">
        <div class="form-grid-2">
          <input type="text" class="inline-edit-input um-name" value="${escapeHtml(u.name || "")}" placeholder="Name"/>
          <input type="tel" class="inline-edit-input um-mobile" maxlength="10" value="${escapeHtml(u.mobile || "")}" placeholder="10-Digit Mobile"/>
          <input type="text" class="inline-edit-input um-desig" value="${escapeHtml(u.designation || "")}" placeholder="Designation"/>
          <input type="text" class="inline-edit-input um-school" value="${escapeHtml(u.school || "")}" placeholder="School"/>
          <select class="inline-edit-input um-medium">
            <option value="English" ${u.preferredMedium === "English" ? "selected" : ""}>English</option>
            <option value="Malayalam" ${u.preferredMedium === "Malayalam" ? "selected" : ""}>Malayalam</option>
            <option value="Bilingual" ${u.preferredMedium === "Bilingual" ? "selected" : ""}>Bilingual</option>
            <option value="all" ${u.preferredMedium === "all" ? "selected" : ""}>All Mediums</option>
          </select>
          <input type="text" class="inline-edit-input um-pairs" value="${escapeHtml(pairsCsv)}" placeholder="7:Basic Science, 8:Physics"/>
        </div>
        <div class="action-bar">
          <button type="button" class="btn btn-primary btn-sm um-save-btn">💾 Save User</button>
          <button type="button" class="btn btn-outline btn-sm um-cancel-btn">Cancel</button>
        </div>
      </div>`;

    el.querySelector(".u-wa-btn").addEventListener("click", async () => {
      const digits = String(u.mobile || "").replace(/\D/g, "");
      if (!digits) { showToast("No mobile number on user profile."); return; }
      const waPhone = digits.length === 10 ? `91${digits}` : digits;
      let msg = "";
      if (!u.welcomed) {
        msg = `Hello ${u.name || "Teacher"},\nWelcome to our EDuAI Teaching Community! 🎉\nWe are excited to have you (${u.designation || "Teacher"}, ${u.school || ""}) on board for ${assignStr || "your classes"}.\nFeel free to message here anytime for support.`;
        try {
          await setDoc(doc(db, "users", u._docId), { welcomed: true, welcomedAt: new Date().toISOString() }, { merge: true });
          u.welcomed = true; renderUsersList();
        } catch (err) {
          showToast(`Could not mark welcomed: ${err.message}`);
        }
      } else {
        msg = `Hello ${u.name || "Teacher"}, `;
      }
      window.open(`https://wa.me/${waPhone}?text=${encodeURIComponent(msg)}`, "_blank", "noopener,noreferrer");
    });

    const modPanel = el.querySelector(".u-mod-panel");
    el.querySelector(".u-edit-btn").addEventListener("click", () => modPanel.classList.toggle("hidden"));
    el.querySelector(".um-cancel-btn").addEventListener("click", () => modPanel.classList.add("hidden"));
    el.querySelector(".um-save-btn").addEventListener("click", async () => {
      try {
        const parsedPairs = el.querySelector(".um-pairs").value.split(",").map((s) => s.trim()).filter(Boolean).map((item) => {
          const [cls, ...rest] = item.split(":");
          const cStr = (cls || "").trim().toLowerCase() === "all" ? "all" : ((cls || "7").replace(/\D/g, "") || "7");
          return { classLevel: cStr, subject: rest.join(":").trim() || "General" };
        });
        const patch = {
          name: el.querySelector(".um-name").value.trim() || u.name,
          mobile: el.querySelector(".um-mobile").value.trim(),
          designation: el.querySelector(".um-desig").value.trim(),
          school: el.querySelector(".um-school").value.trim(),
          preferredMedium: el.querySelector(".um-medium").value,
          assignments: parsedPairs.length ? parsedPairs : (u.assignments || []),
          preferredClass: parsedPairs[0]?.classLevel || u.preferredClass || "7",
          preferredSubject: parsedPairs[0]?.subject || u.preferredSubject || "",
          updatedAt: new Date().toISOString()
        };
        await setDoc(doc(db, "users", u._docId), patch, { merge: true });
        Object.assign(u, patch); renderUsersList(); showToast(`Updated ${u.name}!`);
      } catch (err) {
        showToast(`User update failed: ${err.message}`);
        console.error("User update error:", err);
      }
    });

    el.querySelector(".u-adm-btn")?.addEventListener("click", async () => {
      const nextAdmin = !isAdm;
      if (!confirm(`${nextAdmin ? "Grant Admin access to" : "Remove Admin access from"} ${u.name || u.email}?`)) return;
      try {
        if (nextAdmin) await setDoc(doc(db, "admins", u._docId), { email: u.email || "", grantedAt: new Date().toISOString() });
        else await deleteDoc(doc(db, "admins", u._docId));
        await setDoc(doc(db, "users", u._docId), { isAdmin: nextAdmin }, { merge: true });
        u.isAdmin = nextAdmin; renderUsersList(); showToast(`${u.name || u.email} is now ${nextAdmin ? "an Admin" : "a Teacher"}.`);
      } catch (err) {
        showToast(`Admin role change failed: ${err.message}`);
        console.error("Admin role error:", err);
      }
    });

    el.querySelector(".u-blk-btn")?.addEventListener("click", async () => {
      const nextBlocked = !isBlocked;
      if (!confirm(`${nextBlocked ? "Block" : "Unblock"} ${u.name || u.email}?`)) return;
      try {
        await setDoc(doc(db, "users", u._docId), { blocked: nextBlocked }, { merge: true });
        u.blocked = nextBlocked; renderUsersList(); showToast(`${u.name || u.email} ${nextBlocked ? "blocked" : "unblocked"}.`);
      } catch (err) {
        showToast(`Block toggle failed: ${err.message}`);
        console.error("Block toggle error:", err);
      }
    });

    el.querySelector(".u-del-btn")?.addEventListener("click", async () => {
      if (!confirm(`Delete user profile for ${u.name || u.email}? This removes their profile and admin privileges.`)) return;
      try {
        await deleteDoc(doc(db, "admins", u._docId)).catch(() => {});
        await deleteDoc(doc(db, "users", u._docId));
        state.allUsers = state.allUsers.filter((x) => x._docId !== u._docId);
        renderUsersList(); showToast("User deleted.");
      } catch (err) {
        showToast(`Delete user failed: ${err.message}`);
        console.error("Delete user error:", err);
      }
    });

    list.appendChild(el);
  });
}

// ==================== WORKER GEMINI CALL (RETRY + FRIENDLY FALLBACK) ====================
function safeParseJson(text) {
  return JSON.parse(String(text || "").trim().replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/i, ""));
}

async function callBackend({ taskType = "accurate", systemPrompt, parts, responseSchema, onRetryStatus = null }) {
  if (!auth?.currentUser) throw new Error("Please sign in first.");
  const maxAttempts = 3; // 1 initial + 2 automatic retries
  let lastErr = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const idToken = await auth.currentUser.getIdToken(attempt > 1);
      const res = await fetch(GENERATE_FUNCTION_URL.trim(), {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({
          taskType,
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: "user", parts }],
          generationConfig: { temperature: 0.35, responseMimeType: "application/json", responseSchema }
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error?.message || `Backend error (${res.status})`);
      const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!raw) throw new Error("Empty model response.");
      return safeParseJson(raw);
    } catch (err) {
      lastErr = err;
      console.warn(`callBackend attempt ${attempt}/${maxAttempts} failed:`, err.message);
      if (attempt < maxAttempts) {
        const retryMsg = "We are trying to connect...";
        showToast(retryMsg);
        onRetryStatus?.(retryMsg);
        await new Promise((resolve) => setTimeout(resolve, attempt * 1800));
      }
    }
  }

  console.error("callBackend failed after retries:", lastErr);
  throw new Error("Too busy to reply. Try again after sometime.");
}

// ==================== LIGHTBOX & CUSTOM MEDIA PLAYERS ====================
function openMediaFullscreen(mediaItem) {
  if (!state.user) return;
  const content = $("#lightbox-content"); if (!content) return;
  const safeSrc = safeMediaUrl(mediaItem.src);
  if (!safeSrc) { showToast("Media URL unavailable."); return; }
  if ($("#lightbox-caption")) $("#lightbox-caption").textContent = mediaItem.desc || "";
  if (mediaItem.kind === "image") {
    content.innerHTML = `<img src="${escapeHtml(safeSrc)}" alt="${escapeHtml(mediaItem.desc)}"/>`;
  } else if (mediaItem.kind === "video") {
    const info = parseVideoEmbed(safeSrc);
    content.innerHTML = info.platform === "direct"
      ? `<video controls autoplay playsinline src="${escapeHtml(info.src)}" style="width:100%;max-height:76vh"></video>`
      : `<iframe src="${escapeHtml(info.src)}" style="width:100%;height:70vh;border:none" allow="autoplay; encrypted-media"></iframe>`;
  }
  $("#media-lightbox-modal")?.classList.remove("hidden");
}

function parseVideoEmbed(url) {
  const u = safeMediaUrl(url);
  if (!u) return { platform: "direct", src: "" };
  const yt = u.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
  if (yt) {
    const originParam = window.location.origin.startsWith("http") ? `&origin=${encodeURIComponent(window.location.origin)}` : "";
    return {
      platform: "youtube",
      src: `https://www.youtube-nocookie.com/embed/${yt[1]}?controls=0&modestbranding=1&rel=0&iv_load_policy=3&disablekb=1&fs=0&enablejsapi=1${originParam}`
    };
  }
  const ig = u.match(/instagram\.com\/(?:reel|p|tv)\/([a-zA-Z0-9_-]+)/);
  if (ig) return { platform: "instagram", src: `https://www.instagram.com/p/${ig[1]}/embed` };
  if (/facebook\.com|fb\.watch/i.test(u)) return { platform: "facebook", src: `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(u)}&show_text=false&autoplay=0` };
  return { platform: "direct", src: u };
}

function renderCustomMediaPlayersInto(box, mediaList, groupId, opts = {}) {
  if (!box) return;
  if (!mediaList || !mediaList.length) { box.classList.add("hidden"); box.innerHTML = ""; return; }
  box.classList.remove("hidden"); box.innerHTML = "";

  const canModify = Boolean(opts.canModify && state.user);
  const canFullscreen = Boolean(opts.canFullscreen && state.user);

  const attachToolbar = (cardEl, m, mIdx, onBeforeDelete = null) => {
    if (!canModify && !canFullscreen) return;
    const validSrc = safeMediaUrl(m.src);
    const tb = document.createElement("div"); tb.className = "media-toolbar no-print";
    tb.innerHTML = `<small class="muted">${escapeHtml(m.desc || m.kind)}</small>
      <div class="action-bar">
        ${canFullscreen && m.kind !== "audio" && validSrc ? `<button type="button" class="icon-btn sm m-full-btn" title="Fullscreen">⛶</button>` : ""}
        ${canModify ? `<button type="button" class="icon-btn sm m-mod-btn" title="Modify">✏️</button><button type="button" class="icon-btn sm m-del-btn" title="Remove">🗑️</button>` : ""}
      </div>`;
    tb.querySelector(".m-full-btn")?.addEventListener("click", () => openMediaFullscreen(m));
    tb.querySelector(".m-del-btn")?.addEventListener("click", () => {
      onBeforeDelete?.();
      mediaList.splice(mIdx, 1);
      opts.onChanged?.();
    });
    tb.querySelector(".m-mod-btn")?.addEventListener("click", () => {
      let modForm = cardEl.querySelector(".media-modify-form");
      if (modForm) { modForm.classList.toggle("hidden"); return; }
      modForm = document.createElement("div"); modForm.className = "media-modify-form no-print";
      modForm.innerHTML = `<input type="text" class="inline-edit-input mod-desc" value="${escapeHtml(m.desc || "")}" placeholder="Description..."/>
        ${!String(m.src || "").startsWith("data:") ? `<input type="url" class="inline-edit-input mod-src" value="${escapeHtml(validSrc)}" placeholder="Media URL..."/>` : ""}
        <div class="action-bar"><button type="button" class="btn btn-primary btn-sm mod-save-btn">Save</button>
        ${m.isGeneratedDiagram && opts.onRegenDiagram ? `<button type="button" class="btn btn-outline btn-sm mod-redraw-btn">🔄 Redraw Diagram</button>` : ""}</div>`;
      modForm.querySelector(".mod-save-btn").addEventListener("click", () => {
        m.desc = modForm.querySelector(".mod-desc").value.trim() || m.desc;
        const srcInp = modForm.querySelector(".mod-src");
        if (srcInp && /^https?:\/\/.+/i.test(srcInp.value.trim())) m.src = srcInp.value.trim();
        opts.onChanged?.();
      });
      modForm.querySelector(".mod-redraw-btn")?.addEventListener("click", async (e) => {
        e.currentTarget.disabled = true; e.currentTarget.textContent = "⏳"; await opts.onRegenDiagram(mIdx);
      });
      cardEl.appendChild(modForm);
    });
    cardEl.appendChild(tb);
  };

  mediaList.forEach((m, mIdx) => {
    if (m.kind !== "image") return;
    const safeSrc = safeMediaUrl(m.src);
    const cardEl = document.createElement("div"); cardEl.className = "media-item-card";
    cardEl.innerHTML = safeSrc ? `<img src="${escapeHtml(safeSrc)}" class="media-img-full" alt="${escapeHtml(m.desc)}"/>` : `<div class="muted">Image unavailable</div>`;
    attachToolbar(cardEl, m, mIdx); box.appendChild(cardEl);
  });

  mediaList.forEach((v, mIdx) => {
    if (v.kind !== "video") return;
    const info = parseVideoEmbed(v.src), cardEl = document.createElement("div"); cardEl.className = "media-item-card";
    const wrap = document.createElement("div"); wrap.className = "clean-video-box"; wrap.style.marginBottom = "0";
    if (!info.src) {
      wrap.innerHTML = `<div class="muted" style="color:#fff;padding:12px">Local video file (${escapeHtml(v.desc)}) — use Link to share across devices.</div>`;
    } else if (info.platform === "direct") {
      wrap.innerHTML = `<video class="clean-video-el" playsinline src="${escapeHtml(info.src)}"></video>
        <div class="clean-video-shield"><button type="button" class="video-playpause-btn" aria-label="Play or Pause">▶</button></div>`;
      const vid = wrap.querySelector("video"), btn = wrap.querySelector(".video-playpause-btn");
      wrap.querySelector(".clean-video-shield").addEventListener("click", () => {
        if (vid.paused) { vid.play(); btn.textContent = "⏸"; wrap.classList.add("is-playing"); }
        else { vid.pause(); btn.textContent = "▶"; wrap.classList.remove("is-playing"); }
      });
    } else {
      wrap.innerHTML = `<iframe class="clean-video-iframe" src="${escapeHtml(info.src)}" allow="autoplay; encrypted-media"></iframe>
        <div class="clean-video-shield"><button type="button" class="video-playpause-btn" aria-label="Play or Pause">▶</button></div>`;
      const frame = wrap.querySelector("iframe"), btn = wrap.querySelector(".video-playpause-btn"); let playing = false;
      wrap.querySelector(".clean-video-shield").addEventListener("click", () => {
        playing = !playing;
        if (info.platform === "youtube") frame.contentWindow?.postMessage(JSON.stringify({ event: "command", func: playing ? "playVideo" : "pauseVideo", args: [] }), "*");
        else frame.src = playing ? `${info.src}${info.src.includes("?") ? "&" : "?"}autoplay=1` : info.src;
        btn.textContent = playing ? "⏸" : "▶"; wrap.classList.toggle("is-playing", playing);
      });
    }
    cardEl.appendChild(wrap); attachToolbar(cardEl, v, mIdx); box.appendChild(cardEl);
  });

  const audioPairs = mediaList.map((m, i) => ({ m, i })).filter((x) => x.m.kind === "audio");
  if (audioPairs.length) {
    let idx = 0;
    const ap = document.createElement("div");
    ap.className = "custom-audio-box";
    ap.dataset.groupId = groupId;
    ap.innerHTML = `<div class="audio-ticker-wrap"><span class="audio-ticker-text" id="ticker-${groupId}"></span></div>
      <div class="audio-controls-row"><button type="button" class="audio-nav-btn prev-a-btn">⏮</button><button type="button" class="audio-main-btn play-a-btn">▶</button><button type="button" class="audio-nav-btn next-a-btn">⏭</button></div>
      <div class="audio-toolbar-slot"></div>`;
    box.appendChild(ap);

    const tickerEl = ap.querySelector(`#ticker-${groupId}`);
    const playBtn = ap.querySelector(".play-a-btn");
    const toolbarSlot = ap.querySelector(".audio-toolbar-slot");

    const syncAudioToolbar = () => {
      toolbarSlot.innerHTML = "";
      const active = audioPairs[idx];
      if (!active) return;
      attachToolbar(toolbarSlot, active.m, active.i, () => {
        if (activeAudioState.groupId === groupId && activeAudioState.src === safeMediaUrl(active.m.src)) {
          audioEngine.pause();
        }
      });
    };

    const loadTrack = (newIdx, autoPlay) => {
      idx = (newIdx + audioPairs.length) % audioPairs.length;
      const track = audioPairs[idx].m;
      const trackSrc = safeMediaUrl(track.src);
      ap.dataset.activeSrc = trackSrc;
      tickerEl.textContent = `${track.desc || "Classroom Audio"} (${idx + 1}/${audioPairs.length})`;
      syncAudioToolbar();

      if (!trackSrc) {
        if (autoPlay) showToast("Local audio file not cloud-synced.");
        syncAllAudioPlayerUIs();
        return;
      }

      if (autoPlay) {
        activeAudioState.groupId = groupId;
        activeAudioState.src = trackSrc;
        audioEngine.src = trackSrc;
        audioEngine.play().catch(() => {});
      }
      syncAllAudioPlayerUIs();
    };

    loadTrack(0, false);

    playBtn.addEventListener("click", () => {
      const track = audioPairs[idx].m;
      const trackSrc = safeMediaUrl(track?.src);
      if (!trackSrc) { showToast("Local audio file not cloud-synced."); return; }

      const isSameActive = activeAudioState.groupId === groupId && activeAudioState.src === trackSrc;
      if (!isSameActive) {
        activeAudioState.groupId = groupId;
        activeAudioState.src = trackSrc;
        audioEngine.src = trackSrc;
        audioEngine.play().catch(() => {});
      } else if (audioEngine.paused || audioEngine.ended) {
        audioEngine.play().catch(() => {});
      } else {
        audioEngine.pause();
      }
      syncAllAudioPlayerUIs();
    });

    ap.querySelector(".prev-a-btn").addEventListener("click", () => loadTrack(idx - 1, true));
    ap.querySelector(".next-a-btn").addEventListener("click", () => loadTrack(idx + 1, true));
  }
}

// ==================== MICRO PLAN & UNIT PLAN ====================
function getCurrentUnitKey() { return `${$("#mp-book-select")?.value || "manual"}_${$("#mp-unit-select")?.value || "0"}`; }

function getCompletedMicroPlansAndCos(book, unit) {
  const usedNormCos = new Set(), matchingPlansMap = new Map();
  if (!book || !unit) return { usedCos: new Set(), matchingSavedPlans: [] };
  const unitLabel = `Unit ${unit.unit_number}: ${unit.unit_title}`, key = getCurrentUnitKey();
  const addCos = (arr) => (arr || []).forEach((c) => usedNormCos.add(normCoText(c)));

  (state.mpUsedCoMap[key] || new Set()).forEach((c) => usedNormCos.add(normCoText(c)));
  state.mpUnitPlans.forEach((mp) => {
    if (mp.meta?.bookId === book.id && mp.unitLabel === unitLabel) {
      addCos(mp.selectedCos); addCos(mp.plan?.mapped_cos);
      matchingPlansMap.set(mp.id, mp);
    }
  });

  state.savedItems.filter((s) => s.savedType === "lesson").forEach((s) => {
    const p = s.payload; if (!p) return;
    if (p.isUnitPlan && p.meta?.bookId === book.id && p.unitLabel === unitLabel) {
      (p.microPlans || []).forEach((mp) => { addCos(mp.selectedCos); addCos(mp.plan?.mapped_cos); matchingPlansMap.set(mp.id, mp); });
    } else if (!p.isUnitPlan && p.meta?.bookId === book.id && p.unitLabel === unitLabel) {
      addCos(p.selectedCos); addCos(p.plan?.mapped_cos); matchingPlansMap.set(p.id, p);
    }
  });

  state.sharedLessons.forEach((p) => {
    if (p.isUnitPlan && p.meta?.bookId === book.id && p.unitLabel === unitLabel) {
      (p.microPlans || []).forEach((mp) => { addCos(mp.selectedCos); addCos(mp.plan?.mapped_cos); matchingPlansMap.set(mp.id, mp); });
    } else if (!p.isUnitPlan && p.meta?.bookId === book.id && p.unitLabel === unitLabel) {
      addCos(p.selectedCos); addCos(p.plan?.mapped_cos); matchingPlansMap.set(p.id, p);
    }
  });

  state.pendingApprovals.filter((a) => a.targetCollection === "shared_lessons").forEach((a) => {
    const p = a.payload; if (!p) return;
    if (p.isUnitPlan && p.meta?.bookId === book.id && p.unitLabel === unitLabel) {
      (p.microPlans || []).forEach((mp) => { addCos(mp.selectedCos); addCos(mp.plan?.mapped_cos); });
    } else if (!p.isUnitPlan && p.meta?.bookId === book.id && p.unitLabel === unitLabel) {
      addCos(p.selectedCos); addCos(p.plan?.mapped_cos);
    }
  });

  (state.coveredCosMap[`${book.id}|||${unitLabel}`] || new Set()).forEach((c) => usedNormCos.add(normCoText(c)));
  const matchedOriginalCos = new Set((unit.cos || []).filter((co) => usedNormCos.has(normCoText(co))));
  return { usedCos: matchedOriginalCos, matchingSavedPlans: Array.from(matchingPlansMap.values()) };
}

function populateMicroPlanUnits() {
  const book = state.textbooks.find((b) => b.id === $("#mp-book-select")?.value);
  const uGrp = $("#mp-unit-group"), uSel = $("#mp-unit-select");
  if (!book || !uGrp || !uSel) {
    uGrp?.classList.add("hidden"); $("#mp-co-group")?.classList.add("hidden");
    if ($("#mp-co-progress")) $("#mp-co-progress").textContent = "Manual Mode";
    if ($("#mp-topic-suggestions")) $("#mp-topic-suggestions").innerHTML = "";
    if ($("#mp-resource-suggestions")) $("#mp-resource-suggestions").innerHTML = "";
    updateSaveUnitPlanButton(); return;
  }
  uGrp.classList.remove("hidden"); uSel.innerHTML = "";
  (book.units || []).forEach((u, idx) => { const o = document.createElement("option"); o.value = String(idx); o.textContent = `Unit ${u.unit_number}: ${u.unit_title}`; uSel.appendChild(o); });
  populateMicroPlanCos();
}

function getSelectedMicroCos() { return $$("#mp-co-list .mp-co-cb:checked").map((cb) => cb.value); }

function updateCoDrivenFields() {
  const ctx = getActiveContext(), book = state.textbooks.find((b) => b.id === $("#mp-book-select")?.value);
  const unit = book ? book.units[Number($("#mp-unit-select")?.value)] : null, selectedCos = getSelectedMicroCos();
  const effCls = book?.classLevel || ctx.classLevel, effSubj = book?.subject || ctx.subject;
  if (selectedCos.length && $("#lesson-day")) {
    const tags = selectedCos.map((co, i) => {
      const m = co.match(/CO\s*\d+/i); if (m) return m[0].replace(/\s+/g, "").toUpperCase();
      const idxInUnit = (unit?.cos || []).indexOf(co); return `CO${idxInUnit >= 0 ? idxInUnit + 1 : i + 1}`;
    });
    const firstNum = tags[0].match(/\d+/)?.[0] || "1";
    $("#lesson-day").value = tags.length === 1 ? `Day ${firstNum} • ${tags[0]}` : `Session • ${tags.join(", ")}`;
  }
  const topicInput = $("#lesson-manual-topic"), topicBox = $("#mp-topic-suggestions"), resBox = $("#mp-resource-suggestions");
  if (!topicInput || !topicBox || !resBox) return;
  topicBox.innerHTML = ""; resBox.innerHTML = ""; if (!selectedCos.length) return;
  const cleanPrimary = selectedCos[0].replace(/^CO\s*\d+\s*[:.\-–]?\s*/i, "").trim(); topicInput.value = cleanPrimary;
  const suggestions = new Set();
  selectedCos.forEach((co) => { const c = co.replace(/^CO\s*\d+\s*[:.\-–]?\s*/i, "").trim(); if (c) suggestions.add(c); });
  if (unit?.key_concepts?.length) {
    const coWords = selectedCos.join(" ").toLowerCase();
    const matched = unit.key_concepts.filter((kc) => kc.toLowerCase().split(/\s+/).some((w) => w.length > 3 && coWords.includes(w)));
    (matched.length ? matched : unit.key_concepts).slice(0, 3).forEach((kc) => suggestions.add(kc));
  }
  Array.from(suggestions).slice(0, 4).forEach((text) => {
    const btn = document.createElement("button"); btn.type = "button"; btn.className = "focus-chip"; btn.textContent = `💡 ${text}`;
    btn.addEventListener("click", () => { topicInput.value = text; $$("#mp-topic-suggestions .focus-chip").forEach((c) => c.classList.remove("active")); btn.classList.add("active"); });
    topicBox.appendChild(btn);
  });
  const shortTopic = cleanPrimary.split(/[.;,]/)[0].slice(0, 55);
  [
    { label: `🎨 AI Image Prompt: Diagram/Blackboard flowchart for "${shortTopic}"`, text: `Include labeled blackboard diagram & visual chart for ${shortTopic}` },
    { label: `🎬 AI Video Prompt: 2-min animated explanation of "${shortTopic}"`, text: `Include 2-min visual animation video script & scene cues for ${shortTopic}` },
    { label: `▶ YouTube Guide: Search "${shortTopic} Class ${effCls} ${effSubj}"`, text: `Find YouTube video explaining ${shortTopic} for Class ${effCls}` },
    { label: `🧪 Hands-on TLM: Flashcards & real specimens for "${shortTopic}"`, text: `Include flashcards, real specimens & student activity on ${shortTopic}` }
  ].forEach((idea) => {
    const btn = document.createElement("button"); btn.type = "button"; btn.className = "focus-chip"; btn.textContent = idea.label;
    btn.addEventListener("click", () => { const inp = $("#lesson-custom-resource"); if (inp) inp.value = inp.value.trim() ? `${inp.value.trim()}; ${idea.text}` : idea.text; btn.classList.add("active"); });
    resBox.appendChild(btn);
  });
}

function updateSaveUnitPlanButton() {
  const saveBtn = $("#save-unit-plan-btn"); if (!saveBtn) return;
  const book = state.textbooks.find((b) => b.id === $("#mp-book-select")?.value), unit = book ? book.units[Number($("#mp-unit-select")?.value)] : null;
  if (book && unit) {
    const { usedCos } = getCompletedMicroPlansAndCos(book, unit), totalCos = (unit.cos || []).length, allDone = totalCos > 0 && usedCos.size >= totalCos;
    saveBtn.disabled = !allDone;
    saveBtn.textContent = allDone ? "📚 Save Combined Unit Plan" : `📚 Save Combined Unit Plan (${usedCos.size}/${totalCos} COs)`;
  } else {
    saveBtn.disabled = state.mpUnitPlans.length === 0; saveBtn.textContent = "📚 Save Combined Unit Plan";
  }
}

function populateMicroPlanCos() {
  const book = state.textbooks.find((b) => b.id === $("#mp-book-select")?.value);
  const cGrp = $("#mp-co-group"), cList = $("#mp-co-list"), prog = $("#mp-co-progress");
  if (!cGrp || !cList) return;
  if (!book) { cGrp.classList.add("hidden"); updateSaveUnitPlanButton(); return; }
  const unit = book.units[Number($("#mp-unit-select")?.value)];
  if (!unit) { cGrp.classList.add("hidden"); updateSaveUnitPlanButton(); return; }
  const { usedCos } = getCompletedMicroPlansAndCos(book, unit), allCos = unit.cos || [], remaining = allCos.filter((co) => !usedCos.has(co));
  cGrp.classList.remove("hidden"); cList.innerHTML = "";
  if (remaining.length === 0 && allCos.length > 0) {
    cList.innerHTML = `<p class="muted" style="margin:4px 0">All COs in this Unit are generated, saved, or shared! Click <strong>Save Combined Unit Plan</strong>.</p>`;
  } else {
    remaining.forEach((co, i) => {
      const row = document.createElement("div"); row.className = "co-check-row";
      row.innerHTML = `<label class="co-check-label"><input type="checkbox" class="mp-co-cb" value="${escapeHtml(co)}" ${i === 0 ? "checked" : ""}/><span>${escapeHtml(co)}</span></label><button type="button" class="co-copy-btn" title="Copy CO">📋</button>`;
      row.querySelector(".mp-co-cb").addEventListener("change", updateCoDrivenFields);
      row.querySelector(".co-copy-btn").addEventListener("click", async () => { await copyText(co); showToast("CO copied!"); });
      cList.appendChild(row);
    });
  }
  if (prog) prog.textContent = `${usedCos.size}/${allCos.length} COs Done`;
  updateCoDrivenFields(); updateSaveUnitPlanButton();
}

const MICRO_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" }, mapped_cos: { type: "ARRAY", items: { type: "STRING" } }, learning_objectives: { type: "ARRAY", items: { type: "STRING" } },
    warm_up: { type: "OBJECT", properties: { duration_mins: { type: "INTEGER" }, activity: { type: "STRING" } }, required: ["duration_mins", "activity"] },
    teaching_manual_steps: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          step_title: { type: "STRING" }, duration_mins: { type: "INTEGER" }, teacher_activity: { type: "STRING" }, student_activity: { type: "STRING" },
          expected_response: { type: "STRING" }, blackboard_work: { type: "STRING" }, tlm_used: { type: "STRING" },
          ai_image_prompt: { type: "STRING" }, ai_video_prompt: { type: "STRING" }, youtube_search_query: { type: "STRING" }
        },
        required: ["step_title", "duration_mins", "teacher_activity", "student_activity", "expected_response", "blackboard_work", "tlm_used", "ai_image_prompt", "ai_video_prompt", "youtube_search_query"]
      }
    },
    cwsn_support: { type: "ARRAY", items: { type: "STRING" } },
    cwsn_image_prompt: { type: "STRING" }, cwsn_video_prompt: { type: "STRING" }, cwsn_youtube_query: { type: "STRING" },
    exit_ticket: { type: "ARRAY", items: { type: "OBJECT", properties: { question: { type: "STRING" }, answer: { type: "STRING" } }, required: ["question", "answer"] } },
    homework: { type: "STRING" }
  },
  required: ["title", "mapped_cos", "learning_objectives", "warm_up", "teaching_manual_steps", "cwsn_support", "cwsn_image_prompt", "cwsn_video_prompt", "cwsn_youtube_query", "exit_ticket", "homework"]
};

const STEP_SVG_SCHEMA = { type: "OBJECT", properties: { diagram_title: { type: "STRING" }, svg_markup: { type: "STRING" } }, required: ["diagram_title", "svg_markup"] };

function getStepBlackboardAndTlm(step) {
  if (step.blackboard_work !== undefined || step.tlm_used !== undefined) return { bb: String(step.blackboard_work || "").trim(), tlm: String(step.tlm_used || "").trim() };
  const raw = String(step.blackboard_or_tlm || ""), m = raw.match(/TLM\s*Used\s*:\s*([\s\S]*)/i);
  if (m) return { bb: raw.slice(0, m.index).replace(/Blackboard\s*Layout\s*:\s*/i, "").trim(), tlm: m[1].trim() };
  return { bb: raw.trim(), tlm: "" };
}

function normalizeCwsnPoints(cwsn) {
  if (Array.isArray(cwsn)) return cwsn.map((x) => String(x || "").trim()).filter(Boolean);
  return String(cwsn || "").split(/\n|(?<=\.)\s+/).map((x) => x.replace(/^[-•*]\s*/, "").trim()).filter(Boolean);
}

async function generateDiagramFromContext({ title, bb, tlm, prompt }) {
  const res = await callBackend({
    taskType: "accurate",
    systemPrompt: "Generate a crisp, clean, self-contained SVG (<svg viewBox='0 0 800 460' width='100%' preserveAspectRatio='xMidYMid meet' xmlns='http://www.w3.org/2000/svg'>...</svg>) expressing the exact Blackboard Layout, Venn diagram, formula, or visual concept. Use white background, readable fonts, leaf-green & tangerine accents. NO <script>, NO external URLs.",
    parts: [{ text: `Title: ${title}\nBlackboard Layout: ${bb}\nTLM Used: ${tlm}\nImage Prompt: ${prompt}` }],
    responseSchema: STEP_SVG_SCHEMA
  });
  let cleanSvg = String(res.svg_markup || "").replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, "").replace(/\son\w+="[^"]*"/gi, "").replace(/\son\w+='[^']*'/gi, "").trim();
  if (!cleanSvg.includes("<svg")) throw new Error("Could not build valid SVG diagram.");
  cleanSvg = cleanSvg
    .replace(/<svg\b([^>]*)>/i, (m, attrs) => `<svg width="100%"${attrs.replace(/\bwidth\s*=\s*["'][^"']*["']/gi, "")}>`)
    .replace(/>\s+</g, "><")
    .replace(/\s{2,}/g, " ");
  return { id: `m_${Date.now()}`, kind: "image", isGeneratedDiagram: true, desc: res.diagram_title || title, src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cleanSvg)}`, isLocalFile: false };
}

async function generateMicroPlanForParams({ book, unit, selectedCos, dayLabel, duration, focusTopic, resources, onRetryStatus = null }) {
  const baseCtx = getActiveContext();
  const ctx = {
    classLevel: book?.classLevel || baseCtx.classLevel,
    subject: book?.subject || baseCtx.subject,
    medium: book?.medium || baseCtx.medium
  };
  const res = await callBackend({
    taskType: ctx.medium === "English" ? "fast" : "accurate",
    systemPrompt:
      "Create a deeply pedagogical Micro Lesson Plan & Teaching Manual for the selected CO(s).\n" +
      "For each teaching_manual_step include teacher_activity, student_activity, expected_response, blackboard_work (columns/diagrams/formulas), tlm_used (animations/flashcards/specimens), ai_image_prompt, ai_video_prompt, youtube_search_query.\n" +
      "For CWSN & backward learners: return cwsn_support (array of 4-6 short, simple point-wise directions), PLUS cwsn_image_prompt, cwsn_video_prompt, and cwsn_youtube_query.",
    parts: [{ text: `Class: ${ctx.classLevel}\nSubject: ${ctx.subject}\nMedium: ${ctx.medium}\nDay: ${dayLabel}\nDuration: ${duration} mins\nResources: ${resources}\nTopic: ${focusTopic}\n${unit ? `\nUnit ${unit.unit_number} (${unit.unit_title}): ${unit.summary}\nTarget CO(s):\n${selectedCos.join("\n")}` : ""}` }],
    responseSchema: MICRO_SCHEMA,
    onRetryStatus
  });
  res.teaching_manual_steps = (res.teaching_manual_steps || []).map((s) => ({ ...s, media: s.media || [] }));
  res.cwsn_media = res.cwsn_media || [];
  return {
    id: `mp_${Date.now()}`, createdAt: new Date().toISOString(), isSavedOrShared: false, wasSubmittedOrShared: false, _isEditing: false, _isExpanded: false,
    meta: { ...ctx, dayLabel, duration, resources, topic: focusTopic, bookId: book?.id || "", bookTitle: book?.title || "" },
    unitLabel: unit ? `Unit ${unit.unit_number}: ${unit.unit_title}` : "", selectedCos, plan: res,
    authorId: state.user.uid, authorName: state.profile.name || state.user.email, authorSchool: state.profile.school || ""
  };
}

async function handleMicroPlanSubmit(e) {
  e.preventDefault();
  const errBox = $("#lesson-error"); errBox.classList.add("hidden");
  const book = state.textbooks.find((b) => b.id === $("#mp-book-select")?.value) || null;
  const unit = book ? book.units[Number($("#mp-unit-select")?.value)] : null;
  const selectedCos = getSelectedMicroCos(), focusTopic = $("#lesson-manual-topic").value.trim() || (selectedCos[0] || unit?.unit_title || "");
  if (!book && !focusTopic) { errBox.textContent = "Select a Textbook/CO or enter a Focus Topic."; errBox.classList.remove("hidden"); return; }
  if (book && unit?.cos?.length && !selectedCos.length) { errBox.textContent = "Select at least one CO."; errBox.classList.remove("hidden"); return; }

  const checkedRes = $$('input[name="lesson-resource"]:checked').map((x) => x.value);
  const customRes = $("#lesson-custom-resource").value.trim(); if (customRes) checkedRes.push(customRes);
  const btn = $("#lesson-submit-btn"); btn.disabled = true; btn.textContent = "Generating Micro Plan...";
  try {
    const mp = await generateMicroPlanForParams({
      book, unit, selectedCos,
      dayLabel: $("#lesson-day").value.trim(),
      duration: Number($("#lesson-duration").value) || 40,
      focusTopic,
      resources: checkedRes.join(", ") || "Blackboard",
      onRetryStatus: (msg) => { btn.textContent = msg; }
    });
    const key = getCurrentUnitKey(); if (!state.mpUsedCoMap[key]) state.mpUsedCoMap[key] = new Set();
    selectedCos.forEach((c) => state.mpUsedCoMap[key].add(c));

    state.mpUnitPlans.push(mp); $("#lesson-custom-resource").value = "";
    populateMicroPlanCos(); renderCoCoverageDashboard(); renderMicroPlansWorkspace(); showToast("Micro Plan ready (collapsed — tap to expand)!");
  } catch (err) { errBox.textContent = err.message; errBox.classList.remove("hidden"); }
  finally { btn.disabled = false; btn.textContent = "Generate Micro Plan"; }
}

function serializeMediaForCloud(mp) {
  const clone = JSON.parse(JSON.stringify(mp));
  delete clone._isEditing;
  delete clone._isExpanded;
  clone.isSavedOrShared = true;
  delete clone.plan.cwsn_image_prompt; delete clone.plan.cwsn_video_prompt; delete clone.plan.cwsn_youtube_query;
  clone.plan.cwsn_media = (clone.plan.cwsn_media || []).map((m) => (m.isLocalFile ? { ...m, src: "" } : m));
  clone.plan.teaching_manual_steps = (clone.plan.teaching_manual_steps || []).map((s) => {
    const copy = { ...s };
    delete copy.ai_image_prompt; delete copy.ai_video_prompt; delete copy.youtube_search_query;
    copy.media = (s.media || []).map((m) => (m.isLocalFile ? { ...m, src: "" } : m));
    return copy;
  });
  return clone;
}

function renderAttachMediaWidgetHtml(extraClass = "") {
  return `
    <div class="step-media-attach no-print ${extraClass}">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <small style="font-weight:700">📎 Attach Classroom Media (Optional)</small>
        <button type="button" class="btn btn-outline btn-sm toggle-step-media-btn">+ Media</button>
      </div>
      <div class="step-media-form hidden mt-sm">
        <div class="form-grid-2">
          <select class="sm-kind"><option value="image">🖼️ Image</option><option value="audio">🎧 Audio (Video → Audio-Only)</option><option value="video">🎬 Video (Play/Pause Only)</option></select>
          <input type="text" class="sm-desc" placeholder="Short description..."/>
        </div>
        <div class="action-bar mt-sm">
          <button type="button" class="btn btn-outline btn-sm sm-cam-btn">📷 Camera</button>
          <button type="button" class="btn btn-outline btn-sm sm-file-btn">📁 File</button>
          <button type="button" class="btn btn-outline btn-sm sm-link-btn">🔗 Link (YT/IG/FB)</button>
        </div>
        <input type="file" accept="image/*,video/*" capture="environment" class="sm-cam-inp hidden"/>
        <input type="file" accept="image/*,audio/*,video/*" class="sm-file-inp hidden"/>
        <div class="link-input-row sm-link-row hidden mt-sm">
          <input type="url" class="sm-url-inp" placeholder="Paste YouTube, Instagram, Facebook, or URL..."/>
          <button type="button" class="btn btn-primary btn-sm sm-add-url-btn">Add</button>
        </div>
      </div>
    </div>`;
}

function renderGuideHtml(heading, imgPrompt, vidPrompt, ytQuery, imgBtnClass, vidBtnClass, genBtnClass) {
  if (!imgPrompt && !vidPrompt && !ytQuery) return "";
  return `
    <div class="step-guide-box no-print">
      <div class="step-guide-title">${heading}</div>
      ${imgPrompt ? `<div class="guide-row"><div class="guide-row-head"><strong>🖼️ AI Image / Diagram Prompt</strong><div class="action-bar"><button type="button" class="btn btn-outline btn-sm ${imgBtnClass}">📋 Copy Prompt</button><button type="button" class="btn btn-primary btn-sm ${genBtnClass}">🎨 Generate Diagram</button></div></div><p class="guide-prompt-text">${escapeHtml(imgPrompt)}</p></div>` : ""}
      ${vidPrompt ? `<div class="guide-row"><div class="guide-row-head"><strong>🎬 AI Video Animation Prompt</strong><button type="button" class="btn btn-outline btn-sm ${vidBtnClass}">📋 Copy Prompt</button></div><p class="guide-prompt-text">${escapeHtml(vidPrompt)}</p></div>` : ""}
      ${ytQuery ? `<div class="guide-row"><div class="guide-row-head"><strong>▶ YouTube Search Guide</strong><a class="btn btn-outline btn-sm" href="https://www.youtube.com/results?search_query=${encodeURIComponent(ytQuery)}" target="_blank" rel="noopener noreferrer">🔍 Search YouTube</a></div><p class="guide-prompt-text">${escapeHtml(ytQuery)}</p></div>` : ""}
    </div>`;
}

function renderMicroPlanHtml(mp, idx, withActions = true, collapsible = false) {
  const meta = mp.meta || {}, plan = mp.plan || {};
  const objectives = plan.learning_objectives || plan.learning_outcomes || [];
  const rawSteps = plan.teaching_manual_steps || plan.lesson_steps || [];
  const isEditing = Boolean(withActions && mp._isEditing);
  const showGuides = Boolean(withActions && !isEditing && !mp.isSavedOrShared);
  const cwsnPoints = normalizeCwsnPoints(plan.cwsn_support);

  const stepsHtml = rawSteps.map((s, sIdx) => {
    const { bb, tlm } = getStepBlackboardAndTlm(s);
    return `
    <div class="lesson-step-card" data-step-idx="${sIdx}">
      <div class="lesson-section-header">
        ${isEditing
          ? `<input type="text" class="inline-edit-input es-title" value="${escapeHtml(s.step_title)}" style="flex:1"/><input type="number" class="inline-edit-input es-mins" value="${escapeHtml(s.duration_mins)}" style="width:84px"/>`
          : `<strong>Step ${sIdx + 1}: ${escapeHtml(s.step_title)}</strong><span class="tangerine-badge">${escapeHtml(s.duration_mins)}m</span>`}
      </div>
      <div class="lesson-step-grid-3">
        <div class="step-col-box"><strong>Teacher</strong><br/>${isEditing ? `<textarea class="inline-edit-area es-teacher mt-sm">${escapeHtml(s.teacher_activity)}</textarea>` : escapeHtml(s.teacher_activity)}</div>
        <div class="step-col-box"><strong>Student</strong><br/>${isEditing ? `<textarea class="inline-edit-area es-student mt-sm">${escapeHtml(s.student_activity)}</textarea>` : escapeHtml(s.student_activity)}</div>
        <div class="step-col-box"><strong>Response</strong><br/>${isEditing ? `<textarea class="inline-edit-area es-resp mt-sm">${escapeHtml(s.expected_response || "")}</textarea>` : escapeHtml(s.expected_response || "—")}</div>
      </div>
      <div class="tlm-bb-split">
        <div class="bb-subbox"><div class="subbox-title">🧑‍🏫 Blackboard Layout</div>${isEditing ? `<textarea class="inline-edit-area es-bb">${escapeHtml(bb)}</textarea>` : `<div style="white-space:pre-line">${escapeHtml(bb || "—")}</div>`}</div>
        <div class="tlm-subbox"><div class="subbox-title">🧰 TLM Used</div>${isEditing ? `<textarea class="inline-edit-area es-tlm">${escapeHtml(tlm)}</textarea>` : `<div style="white-space:pre-line">${escapeHtml(tlm || "—")}</div>`}</div>
      </div>
      <div class="step-media-players mt-sm" id="step-players-${idx}-${sIdx}"></div>
      ${showGuides ? renderGuideHtml(`🤖 Step ${sIdx + 1} Content Creation Guide (Image / Video / YouTube)`, s.ai_image_prompt, s.ai_video_prompt, s.youtube_search_query, "copy-img-prompt-btn", "copy-vid-prompt-btn", "gen-step-svg-btn") : ""}
      ${withActions && !isEditing ? renderAttachMediaWidgetHtml() : ""}
    </div>`;
  }).join("");

  const headerTitleHtml = isEditing
    ? `<div class="form-grid-2" style="width:100%"><input type="text" class="inline-edit-input mp-edit-day" value="${escapeHtml(meta.dayLabel)}"/><input type="text" class="inline-edit-input mp-edit-title" value="${escapeHtml(plan.title)}"/></div>`
    : `<strong>${escapeHtml(meta.dayLabel || "Lesson")} — ${escapeHtml(plan.title || meta.topic || "")}</strong>
       <div class="muted">Class ${escapeHtml(meta.classLevel)} • ${escapeHtml(meta.subject)} • ${escapeHtml(meta.duration)} mins • ${escapeHtml(mp.unitLabel || "Manual")}</div>`;

  const actionsHtml = withActions ? `<div class="action-bar no-print">
    ${isEditing
      ? `<button type="button" class="btn btn-primary btn-sm mp-save-edit-btn">💾 Save</button><button type="button" class="btn btn-outline btn-sm mp-cancel-edit-btn">✖ Cancel</button>`
      : `<button type="button" class="icon-btn sm mp-edit-btn" title="Edit In-Place">✏️</button>
         <button type="button" class="icon-btn sm mp-regen-btn" title="Regenerate">🔄</button>
         <button type="button" class="icon-btn sm mp-save-btn" title="Save">🔖</button>
         <button type="button" class="icon-btn sm mp-share-btn" title="${state.isAdmin ? "Share to All" : "Submit for Admin Approval"}">🌐</button>`}
  </div>` : "";

  const innerBodyHtml = `
    <div class="lesson-section" style="border-top:none;padding-top:0;margin-top:0"><h4>Target CO(s)</h4>
      ${isEditing ? `<textarea class="inline-edit-area mp-edit-cos">${escapeHtml((plan.mapped_cos || mp.selectedCos || []).join("\n"))}</textarea>` : `<ul>${(plan.mapped_cos || mp.selectedCos || []).map((c) => `<li>${escapeHtml(c)}</li>`).join("")}</ul>`}
    </div>
    <div class="lesson-section"><h4>Objectives</h4>
      ${isEditing ? `<textarea class="inline-edit-area mp-edit-objs">${escapeHtml(objectives.join("\n"))}</textarea>` : `<ul>${objectives.map((o) => `<li>${escapeHtml(o)}</li>`).join("")}</ul>`}
    </div>
    <div class="lesson-section">
      <div class="lesson-section-header"><h4>Warm-Up</h4>${isEditing ? `<input type="number" class="inline-edit-input mp-edit-wmins" value="${escapeHtml(plan.warm_up?.duration_mins || 5)}" style="width:84px"/>` : `<span class="tangerine-badge">${escapeHtml(plan.warm_up?.duration_mins)}m</span>`}</div>
      ${isEditing ? `<textarea class="inline-edit-area mp-edit-warmup">${escapeHtml(plan.warm_up?.activity || "")}</textarea>` : `<p>${escapeHtml(plan.warm_up?.activity)}</p>`}
    </div>

    <div class="lesson-section"><h4>Teaching Manual Steps</h4>${stepsHtml}</div>

    <div class="cwsn-box">
      <h4>♿ CWSN &amp; Backward Students Support</h4>
      ${isEditing ? `<textarea class="inline-edit-area mp-edit-cwsn" placeholder="One simple direction per line...">${escapeHtml(cwsnPoints.join("\n"))}</textarea>` : `<ul class="cwsn-points-list">${cwsnPoints.map((pt) => `<li>${escapeHtml(pt)}</li>`).join("")}</ul>`}
      <div class="cwsn-media-players mt-sm" id="cwsn-players-${idx}"></div>
      ${showGuides ? renderGuideHtml("🤖 CWSN Content Creation Guide (Image / Video / YouTube)", plan.cwsn_image_prompt, plan.cwsn_video_prompt, plan.cwsn_youtube_query, "cwsn-copy-img-btn", "cwsn-copy-vid-btn", "cwsn-gen-svg-btn") : ""}
      ${withActions && !isEditing ? renderAttachMediaWidgetHtml("cwsn-media-attach") : ""}
    </div>

    <div class="lesson-section"><h4>Exit Ticket</h4>
      ${isEditing ? `<textarea class="inline-edit-area mp-edit-exit">${escapeHtml((plan.exit_ticket || []).map((q) => `${q.question} | ${q.answer}`).join("\n"))}</textarea>` : `<ol>${(plan.exit_ticket || []).map((q) => `<li>${escapeHtml(q.question)} <span class="muted">(${escapeHtml(q.answer)})</span></li>`).join("")}</ol>`}
    </div>

    <div class="homework-box">
      <h4>🏠 Follow-Up / Homework</h4>
      ${isEditing ? `<textarea class="inline-edit-area mp-edit-hw">${escapeHtml(plan.homework || "")}</textarea>` : `<p style="margin:0">${escapeHtml(plan.homework)}</p>`}
    </div>

    ${isEditing ? `<div class="action-bar mt-md no-print"><button type="button" class="btn btn-primary btn-sm mp-save-edit-bottom-btn">💾 Save In-Place Edits</button><button type="button" class="btn btn-outline btn-sm mp-cancel-edit-bottom-btn">✖ Cancel</button></div>` : ""}`;

  if (collapsible) {
    const isOpen = Boolean(mp._isEditing || mp._isExpanded);
    return `
      <details class="collapsible-card mp-collapsible unit-plan-break" data-mp-index="${idx}" ${isOpen ? "open" : ""}>
        <summary>
          <div class="collapse-summary-left">
            <span class="collapse-chevron">▸</span>
            <div style="flex:1;min-width:0">${headerTitleHtml}</div>
          </div>
          ${actionsHtml}
        </summary>
        <div class="collapsible-body lesson-document">${innerBodyHtml}</div>
      </details>`;
  }

  return `
    <article class="card lesson-document unit-plan-break" data-mp-index="${idx}">
      <div class="toolbar-top">
        <div style="flex:1;min-width:0">${headerTitleHtml}</div>
        ${actionsHtml}
      </div>
      ${innerBodyHtml}
    </article>`;
}

function wireAttachMediaWidget(containerEl, targetArray, labelContext, onUpdate) {
  if (!containerEl) return;
  const toggleBtn = containerEl.querySelector(".toggle-step-media-btn"); if (!toggleBtn) return;
  const formBox = containerEl.querySelector(".step-media-form");
  toggleBtn.addEventListener("click", () => formBox.classList.toggle("hidden"));
  containerEl.querySelector(".sm-cam-btn").addEventListener("click", () => containerEl.querySelector(".sm-cam-inp").click());
  containerEl.querySelector(".sm-file-btn").addEventListener("click", () => containerEl.querySelector(".sm-file-inp").click());
  containerEl.querySelector(".sm-link-btn").addEventListener("click", () => containerEl.querySelector(".sm-link-row").classList.toggle("hidden"));

  const addFileMedia = async (file) => {
    try {
      const kind = containerEl.querySelector(".sm-kind").value, desc = containerEl.querySelector(".sm-desc").value.trim() || file.name;
      if (kind === "image") {
        const dataUrl = await compressAttachedImageDataUrl(file);
        targetArray.push({ id: `m_${Date.now()}`, kind: "image", desc, src: dataUrl, isLocalFile: false });
      } else {
        const objUrl = URL.createObjectURL(file), note = kind === "audio" && file.type.startsWith("video/") ? `${desc} (Audio-only from video)` : desc;
        targetArray.push({ id: `m_${Date.now()}`, kind, desc: note, src: objUrl, isLocalFile: true });
      }
      onUpdate(); showToast(`Attached ${kind} to ${labelContext}!`);
    } catch (err) {
      showToast(`Attachment failed: ${err.message}`);
    }
  };
  containerEl.querySelector(".sm-cam-inp").addEventListener("change", (e) => e.target.files?.[0] && addFileMedia(e.target.files[0]));
  containerEl.querySelector(".sm-file-inp").addEventListener("change", (e) => e.target.files?.[0] && addFileMedia(e.target.files[0]));
  containerEl.querySelector(".sm-add-url-btn").addEventListener("click", () => {
    const url = containerEl.querySelector(".sm-url-inp").value.trim();
    if (!/^https?:\/\/.+/i.test(url)) { showToast("Enter valid http/https link."); return; }
    targetArray.push({ id: `m_${Date.now()}`, kind: containerEl.querySelector(".sm-kind").value, desc: containerEl.querySelector(".sm-desc").value.trim() || url, src: url, isLocalFile: false });
    onUpdate(); showToast(`Media link attached to ${labelContext}!`);
  });
}

function renderMicroPlansWorkspace() {
  const ws = $("#mp-unit-workspace"); if (!ws) return;
  if (!state.mpUnitPlans.length) { ws.classList.add("hidden"); updateSaveUnitPlanButton(); return; }
  ws.classList.remove("hidden");
  if ($("#mp-unit-progress-badge")) $("#mp-unit-progress-badge").textContent = `${state.mpUnitPlans.length} Micro Plan${state.mpUnitPlans.length === 1 ? "" : "s"}`;
  updateSaveUnitPlanButton();

  const list = $("#mp-microplans-list");
  list.innerHTML = state.mpUnitPlans.map((mp, idx) => renderMicroPlanHtml(mp, idx, true, true)).join("");

  list.querySelectorAll("[data-mp-index]").forEach((card) => {
    const idx = Number(card.dataset.mpIndex), mp = state.mpUnitPlans[idx];
    const canModify = Boolean(state.user && (state.isAdmin || mp.authorId === state.user.uid)), canFull = Boolean(state.user);

    card.addEventListener("toggle", () => { mp._isExpanded = card.open; });
    card.querySelectorAll("summary .action-bar button, summary input").forEach((el) => {
      el.addEventListener("click", (ev) => ev.stopPropagation());
    });

    card.querySelectorAll(".lesson-step-card[data-step-idx]").forEach((stepEl) => {
      const sIdx = Number(stepEl.dataset.stepIdx);
      const stepsArr = mp.plan.teaching_manual_steps || mp.plan.lesson_steps || [];
      const step = stepsArr[sIdx]; if (!step) return;
      if (!step.media) step.media = [];
      const { bb, tlm } = getStepBlackboardAndTlm(step);
      renderCustomMediaPlayersInto(stepEl.querySelector(`#step-players-${idx}-${sIdx}`), step.media, `${idx}-${sIdx}`, {
        canModify, canFullscreen: canFull, onChanged: () => renderMicroPlansWorkspace(),
        onRegenDiagram: async (mIdx) => { step.media[mIdx] = await generateDiagramFromContext({ title: step.step_title, bb, tlm, prompt: step.ai_image_prompt || bb }); renderMicroPlansWorkspace(); showToast("Diagram regenerated!"); }
      });
      stepEl.querySelector(".copy-img-prompt-btn")?.addEventListener("click", () => copyText(step.ai_image_prompt).then(() => showToast("AI Image Prompt copied!")));
      stepEl.querySelector(".copy-vid-prompt-btn")?.addEventListener("click", () => copyText(step.ai_video_prompt).then(() => showToast("AI Video Prompt copied!")));
      stepEl.querySelector(".gen-step-svg-btn")?.addEventListener("click", async (e) => {
        const b = e.currentTarget; b.disabled = true; b.textContent = "⏳ Drawing...";
        try { step.media.push(await generateDiagramFromContext({ title: step.step_title, bb, tlm, prompt: step.ai_image_prompt || bb })); renderMicroPlansWorkspace(); showToast(`Diagram attached to Step ${sIdx + 1}!`); }
        catch (err) { showToast(err.message); b.disabled = false; b.textContent = "🎨 Generate Diagram"; }
      });
      wireAttachMediaWidget(stepEl.querySelector(".step-media-attach"), step.media, `Step ${sIdx + 1}`, renderMicroPlansWorkspace);
    });

    const cwsnBox = card.querySelector(".cwsn-box");
    if (!mp.plan.cwsn_media) mp.plan.cwsn_media = [];
    renderCustomMediaPlayersInto(card.querySelector(`#cwsn-players-${idx}`), mp.plan.cwsn_media, `cwsn-${idx}`, {
      canModify, canFullscreen: canFull, onChanged: () => renderMicroPlansWorkspace(),
      onRegenDiagram: async (mIdx) => { mp.plan.cwsn_media[mIdx] = await generateDiagramFromContext({ title: "CWSN Visual Support", bb: normalizeCwsnPoints(mp.plan.cwsn_support).join("; "), tlm: "CWSN simplified visual aid", prompt: mp.plan.cwsn_image_prompt || "" }); renderMicroPlansWorkspace(); showToast("CWSN diagram regenerated!"); }
    });
    cwsnBox?.querySelector(".cwsn-copy-img-btn")?.addEventListener("click", () => copyText(mp.plan.cwsn_image_prompt).then(() => showToast("CWSN Image Prompt copied!")));
    cwsnBox?.querySelector(".cwsn-copy-vid-btn")?.addEventListener("click", () => copyText(mp.plan.cwsn_video_prompt).then(() => showToast("CWSN Video Prompt copied!")));
    cwsnBox?.querySelector(".cwsn-gen-svg-btn")?.addEventListener("click", async (e) => {
      const b = e.currentTarget; b.disabled = true; b.textContent = "⏳ Drawing...";
      try { mp.plan.cwsn_media.push(await generateDiagramFromContext({ title: "CWSN Visual Aid", bb: normalizeCwsnPoints(mp.plan.cwsn_support).join("; "), tlm: "Simplified CWSN visual", prompt: mp.plan.cwsn_image_prompt || "" })); renderMicroPlansWorkspace(); showToast("CWSN diagram generated!"); }
      catch (err) { showToast(err.message); b.disabled = false; b.textContent = "🎨 Generate Diagram"; }
    });
    wireAttachMediaWidget(cwsnBox?.querySelector(".cwsn-media-attach"), mp.plan.cwsn_media, "CWSN Support", renderMicroPlansWorkspace);

    const saveInPlaceEdits = async () => {
      mp.meta.dayLabel = card.querySelector(".mp-edit-day").value.trim() || mp.meta.dayLabel;
      mp.plan.title = card.querySelector(".mp-edit-title").value.trim() || mp.plan.title;
      mp.plan.mapped_cos = card.querySelector(".mp-edit-cos").value.split("\n").map((s) => s.trim()).filter(Boolean);
      mp.plan.learning_objectives = card.querySelector(".mp-edit-objs").value.split("\n").map((s) => s.trim()).filter(Boolean);
      mp.plan.warm_up = { duration_mins: Number(card.querySelector(".mp-edit-wmins").value) || 5, activity: card.querySelector(".mp-edit-warmup").value.trim() };
      const stepsArr = mp.plan.teaching_manual_steps || mp.plan.lesson_steps || [];
      card.querySelectorAll(".lesson-step-card[data-step-idx]").forEach((stepEl) => {
        const sIdx = Number(stepEl.dataset.stepIdx), target = stepsArr[sIdx]; if (!target) return;
        target.step_title = stepEl.querySelector(".es-title").value.trim();
        target.duration_mins = Number(stepEl.querySelector(".es-mins").value) || target.duration_mins;
        target.teacher_activity = stepEl.querySelector(".es-teacher").value.trim();
        target.student_activity = stepEl.querySelector(".es-student").value.trim();
        target.expected_response = stepEl.querySelector(".es-resp").value.trim();
        target.blackboard_work = stepEl.querySelector(".es-bb").value.trim();
        target.tlm_used = stepEl.querySelector(".es-tlm").value.trim();
        delete target.blackboard_or_tlm;
      });
      mp.plan.cwsn_support = card.querySelector(".mp-edit-cwsn").value.split("\n").map((s) => s.trim()).filter(Boolean);
      mp.plan.exit_ticket = card.querySelector(".mp-edit-exit").value.split("\n").filter((l) => l.trim()).map((l) => { const [q, a] = l.split("|"); return { question: (q || "").trim(), answer: (a || "").trim() }; });
      mp.plan.homework = card.querySelector(".mp-edit-hw").value.trim();
      mp._isEditing = false; renderMicroPlansWorkspace();
      if (mp.wasSubmittedOrShared && !state.isAdmin) {
        await submitForApprovalOrPublish({ targetCollection: "shared_lessons", kindLabel: "Micro Plan", title: `${mp.meta.dayLabel}: ${mp.plan.title}`, payload: serializeMediaForCloud(mp), reason: "Edited Content" });
      } else { showToast("Micro Plan updated in-place!"); }
    };

    card.querySelector(".mp-edit-btn")?.addEventListener("click", (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      mp._isEditing = true; mp._isExpanded = true; renderMicroPlansWorkspace();
    });
    card.querySelector(".mp-save-edit-btn")?.addEventListener("click", (ev) => { ev.preventDefault(); ev.stopPropagation(); saveInPlaceEdits(); });
    card.querySelector(".mp-save-edit-bottom-btn")?.addEventListener("click", saveInPlaceEdits);
    card.querySelector(".mp-cancel-edit-btn")?.addEventListener("click", (ev) => { ev.preventDefault(); ev.stopPropagation(); mp._isEditing = false; renderMicroPlansWorkspace(); });
    card.querySelector(".mp-cancel-edit-bottom-btn")?.addEventListener("click", () => { mp._isEditing = false; renderMicroPlansWorkspace(); });

    card.querySelector(".mp-regen-btn")?.addEventListener("click", async (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      const btn = card.querySelector(".mp-regen-btn"); btn.disabled = true; btn.textContent = "⏳";
      try {
        const wasShared = Boolean(mp.wasSubmittedOrShared), oldId = mp.id;
        const book = state.textbooks.find((b) => b.id === mp.meta.bookId) || null;
        const unit = book?.units?.find((u) => `Unit ${u.unit_number}: ${u.unit_title}` === mp.unitLabel) || null;
        const regen = await generateMicroPlanForParams({
          book, unit, selectedCos: mp.selectedCos, dayLabel: mp.meta.dayLabel,
          duration: mp.meta.duration, focusTopic: mp.meta.topic, resources: mp.meta.resources
        });
        regen.id = oldId; regen.wasSubmittedOrShared = wasShared; regen._isExpanded = false;
        state.mpUnitPlans[idx] = regen; renderMicroPlansWorkspace();
        if (wasShared && !state.isAdmin) {
          await submitForApprovalOrPublish({ targetCollection: "shared_lessons", kindLabel: "Micro Plan", title: `${regen.meta.dayLabel}: ${regen.plan.title}`, payload: serializeMediaForCloud(regen), reason: "Regenerated Content" });
        } else { showToast("Micro Plan regenerated!"); }
      } catch (err) { showToast(err.message); btn.disabled = false; btn.textContent = "🔄"; }
    });

    card.querySelector(".mp-save-btn")?.addEventListener("click", (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      saveToPersonalLibrary("lesson", `${mp.meta.dayLabel}: ${mp.plan.title}`, serializeMediaForCloud(mp));
    });

    card.querySelector(".mp-share-btn")?.addEventListener("click", async (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      const payload = serializeMediaForCloud(mp);
      const status = await submitForApprovalOrPublish({ targetCollection: "shared_lessons", kindLabel: "Micro Plan", title: `${mp.meta.dayLabel}: ${mp.plan.title}`, payload, reason: "New Share" });
      if (status === "pending") mp.wasSubmittedOrShared = true;
    });
  });
}

async function handleCombineAndSaveUnitPlan() {
  const book = state.textbooks.find((b) => b.id === $("#mp-book-select")?.value), unit = book ? book.units[Number($("#mp-unit-select")?.value)] : null;
  const { matchingSavedPlans } = getCompletedMicroPlansAndCos(book, unit);
  const mergedMap = new Map();
  matchingSavedPlans.forEach((p) => mergedMap.set(p.id, p));
  state.mpUnitPlans.forEach((p) => mergedMap.set(p.id, p));
  const combinedPlans = Array.from(mergedMap.values());
  if (!combinedPlans.length) {
    showToast("No accessible Micro Plans in this unit to combine yet (pending items must be approved first).");
    return;
  }

  const first = combinedPlans[0], unitTitle = first.unitLabel || first.meta.topic || "Complete Unit Plan";
  const combined = {
    id: `unitplan_${Date.now()}`, isUnitPlan: true, createdAt: new Date().toISOString(),
    title: `Unit Plan: ${unitTitle}`, unitLabel: unitTitle, meta: { ...first.meta, dayLabel: `${combinedPlans.length} Micro Plans` },
    microPlans: combinedPlans.map(serializeMediaForCloud), authorId: state.user.uid, authorName: state.profile.name || state.user.email, authorSchool: state.profile.school || ""
  };
  renderCombinedUnitPlan(combined, false);
  await saveToPersonalLibrary("lesson", combined.title, combined);
}

function renderCombinedUnitPlan(unitPlan, isShared) {
  state.currentUnitPlan = unitPlan;
  $("#unit-plan-output-card")?.classList.remove("hidden");
  if ($("#unit-plan-title")) $("#unit-plan-title").textContent = unitPlan.title;
  if ($("#unit-plan-meta")) $("#unit-plan-meta").textContent = `Class ${unitPlan.meta.classLevel} • ${unitPlan.meta.subject} • ${unitPlan.microPlans.length} Combined Micro Plans • By ${unitPlan.authorName}`;
  if ($("#unit-plan-author-badge")) $("#unit-plan-author-badge").textContent = isShared ? `Shared by ${unitPlan.authorName}` : "Saved Unit Plan";

  const detailsEl = $("#unit-plan-details");
  if (detailsEl) detailsEl.open = false;
  if ($("#unit-plan-collapse-title")) $("#unit-plan-collapse-title").textContent = unitPlan.title;
  if ($("#unit-plan-collapse-sub")) $("#unit-plan-collapse-sub").textContent = `${unitPlan.microPlans.length} Micro Plan(s) inside — click to expand`;
  if ($("#unit-plan-collapse-badge")) $("#unit-plan-collapse-badge").textContent = `${unitPlan.microPlans.length} Plans`;

  const body = $("#unit-plan-body"), canFull = Boolean(state.user);
  if (!body) return;
  body.innerHTML = unitPlan.microPlans.map((mp, idx) => renderMicroPlanHtml({ ...mp, _isExpanded: false }, idx, false, true)).join("");
  unitPlan.microPlans.forEach((mp, idx) => {
    (mp.plan?.teaching_manual_steps || mp.plan?.lesson_steps || []).forEach((s, sIdx) => renderCustomMediaPlayersInto(body.querySelector(`#step-players-${idx}-${sIdx}`), s.media || [], `up-${idx}-${sIdx}`, { canModify: false, canFullscreen: canFull }));
    renderCustomMediaPlayersInto(body.querySelector(`#cwsn-players-${idx}`), mp.plan?.cwsn_media || [], `up-cwsn-${idx}`, { canModify: false, canFullscreen: canFull });
  });
  $("#unit-plan-output-card")?.scrollIntoView({ behavior: "smooth" });
}

function renderSharedLessons() {
  const list = $("#shared-lessons-list"); if (!list) return;
  const q = ($("#shared-lessons-search")?.value || "").trim().toLowerCase();
  const filtered = state.sharedLessons.filter((l) => matchesConcerned(l.meta) && (!q || `${l.title || l.plan?.title || ""} ${l.unitLabel || ""} ${l.authorName || ""}`.toLowerCase().includes(q)));
  if ($("#shared-lessons-count-badge")) $("#shared-lessons-count-badge").textContent = String(filtered.length);
  list.innerHTML = filtered.length ? "" : `<p class="muted">No shared Micro/Unit Plans match your Class &amp; Subject.</p>`;
  filtered.forEach((item) => {
    const title = item.isUnitPlan ? item.title : `${item.meta?.dayLabel || "Lesson"}: ${item.plan?.title || ""}`, docId = item._docId || item.id;
    const el = document.createElement("div"); el.className = "library-item";
    el.innerHTML = `
      <div><span class="${item.isUnitPlan ? "tangerine-badge" : "green-badge"}">${item.isUnitPlan ? "Unit Plan" : "Micro Plan"}</span>
      <strong style="margin-left:6px">${escapeHtml(title)}</strong><div class="muted mt-sm">Class ${escapeHtml(item.meta?.classLevel || "?")} • ${escapeHtml(item.meta?.subject || "")} • By ${escapeHtml(item.authorName || "Teacher")}</div></div>
      <div class="library-item-actions"><button type="button" class="btn btn-primary btn-sm open-btn">Open</button>
      <button type="button" class="btn btn-outline btn-sm link-shared-btn" title="Copy Share Link">🔗</button>
      <button type="button" class="btn btn-outline btn-sm print-shared-btn" title="Print A4 Portrait">🖨️ Print</button>
      ${state.isAdmin ? `<button type="button" class="btn btn-danger btn-sm admin-del-btn" title="Delete">🗑️</button>` : ""}</div>`;
    el.querySelector(".open-btn").addEventListener("click", () => {
      if (item.isUnitPlan) renderCombinedUnitPlan(item, true);
      else { state.mpUnitPlans = [{ ...item, wasSubmittedOrShared: true, _isExpanded: false }]; renderMicroPlansWorkspace(); }
    });
    el.querySelector(".link-shared-btn").addEventListener("click", () => copyText(buildShareLink("lesson", docId)).then(() => showToast("Share link copied!")));
    el.querySelector(".print-shared-btn").addEventListener("click", () => printPublicOrShowcaseItemA4({ kind: "lesson", kindLabel: item.isUnitPlan ? "Combined Unit Plan" : "Micro Lesson Plan", title, meta: item.meta || {}, unitLabel: item.unitLabel || "", authorName: item.authorName || "", authorSchool: item.authorSchool || "", raw: item }));
    const d = el.querySelector(".admin-del-btn"); if (d) d.addEventListener("click", () => adminDeleteSharedItem("shared_lessons", docId));
    list.appendChild(el);
  });
}

// ==================== CO COVERAGE DASHBOARD ====================
function renderCoCoverageDashboard() {
  const list = $("#co-coverage-list");
  const badge = $("#co-coverage-summary-badge");
  if (!list || !badge) return;

  const matchingBooks = state.textbooks.filter(matchesConcerned);
  if (!matchingBooks.length) {
    badge.textContent = "0% Covered";
    list.innerHTML = `<p class="muted" style="margin:0">Upload or select a textbook matching your Class &amp; Subject to track CO coverage.</p>`;
    return;
  }

  let grandTotal = 0, grandCovered = 0;
  list.innerHTML = "";

  matchingBooks.forEach((book) => {
    let bookTotal = 0, bookCovered = 0;
    let firstIncompleteUnitIdx = 0;
    let foundIncomplete = false;

    const unitPills = (book.units || []).map((u, uIdx) => {
      const total = (u.cos || []).length;
      const { usedCos } = getCompletedMicroPlansAndCos(book, u);
      const done = usedCos.size;
      bookTotal += total;
      bookCovered += done;
      if (!foundIncomplete && total > 0 && done < total) {
        firstIncompleteUnitIdx = uIdx;
        foundIncomplete = true;
      }
      const isDone = total > 0 && done >= total;
      return `<span class="coverage-unit-pill ${isDone ? "done" : ""}">U${escapeHtml(u.unit_number)}: ${done}/${total}${isDone ? " ✓" : ""}</span>`;
    }).join("");

    grandTotal += bookTotal;
    grandCovered += bookCovered;
    const pct = bookTotal > 0 ? Math.round((bookCovered / bookTotal) * 100) : 0;

    const row = document.createElement("div");
    row.className = "coverage-item";
    row.innerHTML = `
      <div class="coverage-head">
        <strong>${escapeHtml(book.title)} <small class="muted">(Class ${escapeHtml(book.classLevel)} • ${escapeHtml(book.subject)})</small></strong>
        <span class="${pct === 100 ? "green-badge" : "tangerine-badge"}">${bookCovered} / ${bookTotal} COs (${pct}%)</span>
      </div>
      <div class="coverage-bar-track"><div class="coverage-bar-fill" style="width:${pct}%"></div></div>
      <div class="coverage-units-row">${unitPills || `<span class="muted">No COs extracted</span>`}</div>
      <div class="action-bar mt-sm">
        <button type="button" class="btn btn-outline btn-sm cov-plan-btn">🗓️ Plan Next CO →</button>
      </div>`;
    row.querySelector(".cov-plan-btn").addEventListener("click", () => {
      $("#mp-book-select").value = book.id;
      populateMicroPlanUnits();
      if ($("#mp-unit-select")) {
        $("#mp-unit-select").value = String(firstIncompleteUnitIdx);
        populateMicroPlanCos();
      }
      switchTab("lesson");
    });
    list.appendChild(row);
  });

  const overallPct = grandTotal > 0 ? Math.round((grandCovered / grandTotal) * 100) : 0;
  badge.textContent = `${grandCovered}/${grandTotal} COs (${overallPct}%)`;
}

// ==================== PDF & IMAGE TEXTBOOK EXTRACTOR (SPARK PLAN) ====================
function inferClassFromText(text) {
  const s = String(text || "");
  const romanMap = { I: "1", II: "2", III: "3", IV: "4", V: "5", VI: "6", VII: "7", VIII: "8", IX: "9", X: "10", XI: "11", XII: "12" };
  const mNum = s.match(/\b(?:standard|std|class|grade)\s*[:.\-–]?\s*(1[0-2]|[1-9])\b/i);
  if (mNum) return mNum[1];
  const mRom = s.match(/\b(?:standard|std|class|grade)\s*[:.\-–]?\s*(XII|XI|IX|X|VIII|VII|VI|IV|V|III|II|I)\b/i);
  if (mRom) return romanMap[mRom[1].toUpperCase()] || "";
  return "";
}

function normalizeClassValue(val, fallbackText = "") {
  const raw = String(val || "").trim();
  if (/^(1[0-2]|[1-9])$/.test(raw)) return raw;
  const inferred = inferClassFromText(raw) || inferClassFromText(fallbackText);
  if (inferred) return inferred;
  const romanOnly = { I: "1", II: "2", III: "3", IV: "4", V: "5", VI: "6", VII: "7", VIII: "8", IX: "9", X: "10", XI: "11", XII: "12" }[raw.toUpperCase()];
  return romanOnly || "";
}

function syncTbMetadataInputsFromContext() {
  const ctx = getActiveContext();
  if ($("#tb-class")) $("#tb-class").value = ctx.classLevel || "7";
  if ($("#tb-subject") && !$("#tb-subject").value.trim()) $("#tb-subject").value = ctx.subject === "General" ? "" : ctx.subject;
  if ($("#tb-medium")) $("#tb-medium").value = ctx.medium || "English";
}

function openPdfIdb() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) { reject(new Error("IndexedDB unavailable")); return; }
    const req = indexedDB.open(PDF_IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const dbInst = req.result;
      if (!dbInst.objectStoreNames.contains(PDF_IDB_STORE)) {
        dbInst.createObjectStore(PDF_IDB_STORE, { keyPath: "hash" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IndexedDB open failed"));
  });
}

async function savePdfToIdb(pdfHash, arrayBuffer, fileName) {
  if (!pdfHash || !arrayBuffer) return;
  try {
    const idb = await openPdfIdb();
    await new Promise((resolve, reject) => {
      const tx = idb.transaction(PDF_IDB_STORE, "readwrite");
      tx.objectStore(PDF_IDB_STORE).put({
        hash: pdfHash,
        fileName: fileName || "textbook.pdf",
        buffer: arrayBuffer.slice(0),
        savedAt: Date.now()
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    idb.close();
  } catch (err) {
    console.warn("IndexedDB PDF cache warning:", err.message);
  }
}

async function getPdfFromIdb(pdfHash) {
  if (!pdfHash) return null;
  try {
    const idb = await openPdfIdb();
    const rec = await new Promise((resolve, reject) => {
      const tx = idb.transaction(PDF_IDB_STORE, "readonly");
      const req = tx.objectStore(PDF_IDB_STORE).get(pdfHash);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    idb.close();
    return rec?.buffer ? rec : null;
  } catch {
    return null;
  }
}

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(bin);
}

function base64ToArrayBuffer(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

function serializePageMapInfo(info) {
  if (!info) return null;
  return {
    offset: info.offset ?? null,
    printedToPdf: Array.from(info.printedToPdf?.entries?.() || []).map(([k, v]) => ({ k: Number(k), v: Number(v) })),
    pdfToPrinted: Array.from(info.pdfToPrinted?.entries?.() || []).map(([k, v]) => ({ k: Number(k), v: Number(v) })),
    minPrinted: info.minPrinted ?? null,
    maxPrinted: info.maxPrinted ?? null,
    numPages: info.numPages || 0
  };
}

function deserializePageMapInfo(raw) {
  if (!raw) return { offset: null, printedToPdf: new Map(), pdfToPrinted: new Map(), minPrinted: null, maxPrinted: null, numPages: 0 };
  const toMap = (arr) => {
    const m = new Map();
    (arr || []).forEach((item) => {
      if (Array.isArray(item)) m.set(Number(item[0]), Number(item[1]));
      else if (item && item.k !== undefined) m.set(Number(item.k), Number(item.v));
    });
    return m;
  };
  return {
    offset: raw.offset ?? null,
    printedToPdf: toMap(raw.printedToPdf),
    pdfToPrinted: toMap(raw.pdfToPrinted),
    minPrinted: raw.minPrinted ?? null,
    maxPrinted: raw.maxPrinted ?? null,
    numPages: raw.numPages || 0
  };
}

async function saveTextbookSourceToFirestore({
  pdfHash, fileName, fileSize, numPages, isScanned, metaTitle, pagesText, pageMapInfo, arrayBuffer, statusEl
}) {
  if (!db || !state.user || !pdfHash) return { ok: false, reason: "Not signed in" };
  try {
    const metaRef = doc(db, "textbook_sources", pdfHash);
    const existingMeta = await getDoc(metaRef).catch(() => null);
    if (existingMeta && existingMeta.exists() && Number(existingMeta.data()?.chunkCount || 0) > 0) {
      return { ok: true, mode: existingMeta.data().mode };
    }

    let mode = "text";
    let payloadStr = "";
    if (isScanned) {
      if (!arrayBuffer || arrayBuffer.byteLength > 10 * 1024 * 1024) {
        return { ok: false, reason: "Scanned PDF > 10 MB cached locally only" };
      }
      mode = "pdf_b64";
      payloadStr = arrayBufferToBase64(arrayBuffer);
    } else {
      payloadStr = JSON.stringify(pagesText || []);
    }

    const CHUNK_SIZE = 500000;
    const chunks = [];
    for (let i = 0; i < payloadStr.length; i += CHUNK_SIZE) {
      chunks.push(payloadStr.slice(i, i + CHUNK_SIZE));
    }

    if (statusEl) statusEl.textContent = `Saving textbook pages to cloud (${chunks.length} chunk${chunks.length === 1 ? "" : "s"})...`;
    for (let i = 0; i < chunks.length; i++) {
      await setDoc(doc(db, "textbook_sources", pdfHash, "chunks", String(i)), {
        index: i,
        data: chunks[i]
      });
    }

    await setDoc(metaRef, {
      pdfHash,
      fileName: fileName || "textbook.pdf",
      fileSize: Number(fileSize || 0),
      numPages: Number(numPages || 0),
      isScanned: Boolean(isScanned),
      metaTitle: metaTitle || "",
      pageMap: serializePageMapInfo(pageMapInfo),
      mode,
      chunkCount: chunks.length,
      authorId: state.user.uid,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });

    return { ok: true, mode };
  } catch (err) {
    console.warn("Firestore textbook_sources sync warning:", err.message);
    return { ok: false, reason: err.message };
  }
}

async function loadTextbookSourceFromFirestore(pdfHash) {
  if (!db || !state.user || !pdfHash) return null;
  const metaSnap = await getDoc(doc(db, "textbook_sources", pdfHash));
  if (!metaSnap.exists()) return null;
  const meta = metaSnap.data();
  const count = Number(meta.chunkCount || 0);
  if (!count) return null;

  const chunkSnaps = await Promise.all(
    Array.from({ length: count }, (_, i) => getDoc(doc(db, "textbook_sources", pdfHash, "chunks", String(i))))
  );
  const fullStr = chunkSnaps.map((s) => (s.exists() ? String(s.data()?.data || "") : "")).join("");
  if (!fullStr) return null;

  if (meta.mode === "pdf_b64") {
    return {
      mode: "pdf_b64",
      arrayBuffer: base64ToArrayBuffer(fullStr),
      fileName: meta.fileName || "textbook.pdf",
      fileSize: Number(meta.fileSize || 0),
      numPages: Number(meta.numPages || 0),
      isScanned: Boolean(meta.isScanned),
      metaTitle: meta.metaTitle || ""
    };
  }

  return {
    mode: "text",
    pagesText: JSON.parse(fullStr),
    pageMapInfo: deserializePageMapInfo(meta.pageMap),
    numPages: Number(meta.numPages || 0),
    isScanned: false,
    fileName: meta.fileName || "textbook.pdf",
    fileSize: Number(meta.fileSize || 0),
    metaTitle: meta.metaTitle || ""
  };
}

function normalizeUnitNum(num) {
  return String(num ?? "")
    .trim()
    .toLowerCase()
    .replace(/^(unit|chapter|lesson|module)\s*[:.\-–]?\s*/i, "")
    .trim();
}

function normalizeUnitTitle(title) {
  return String(title ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function isUnitAlreadyExtracted(unit, extractedUnits = []) {
  const uNum = normalizeUnitNum(unit?.unit_number);
  const uTitle = normalizeUnitTitle(unit?.unit_title);
  return (extractedUnits || []).some((eu) => {
    const eNum = normalizeUnitNum(eu?.unit_number);
    const eTitle = normalizeUnitTitle(eu?.unit_title);
    if (uNum && eNum && uNum === eNum) return true;
    if (uTitle && eTitle && uTitle === eTitle) return true;
    return false;
  });
}

function sanitizeConfirmedUnits(units = []) {
  return (units || []).map((u) => ({
    unit_number: String(u.unit_number || "").trim(),
    unit_title: String(u.unit_title || "").trim(),
    from_page: Number(u.from_page) || 1,
    to_page: Number(u.to_page) || Number(u.from_page) || 1,
    ...(u.book_from_page ? { book_from_page: Number(u.book_from_page) } : {}),
    ...(u.book_to_page ? { book_to_page: Number(u.book_to_page) } : {})
  }));
}

function saveConfirmedUnitsCache(pdfHash, title, confirmedUnits) {
  if (!pdfHash || !confirmedUnits?.length) return;
  try {
    const map = JSON.parse(localStorage.getItem(TB_CONFIRMED_CACHE_KEY) || "{}");
    map[pdfHash] = {
      title: title || "",
      confirmedUnits: sanitizeConfirmedUnits(confirmedUnits),
      updatedAt: new Date().toISOString()
    };
    localStorage.setItem(TB_CONFIRMED_CACHE_KEY, JSON.stringify(map));
  } catch {}
}

function loadConfirmedUnitsCache(pdfHash) {
  if (!pdfHash) return null;
  try {
    const map = JSON.parse(localStorage.getItem(TB_CONFIRMED_CACHE_KEY) || "{}");
    return map[pdfHash] || null;
  } catch {
    return null;
  }
}

async function computePdfHash(arrayBuffer) {
  const hashBuf = await crypto.subtle.digest("SHA-256", arrayBuffer);
  return Array.from(new Uint8Array(hashBuf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function findDuplicateTextbook(pdfHash, fileName, fileSize) {
  const checkList = [
    ...state.textbooks,
    ...state.savedItems.filter((s) => s.savedType === "textbook").map((s) => s.payload)
  ].filter(Boolean);

  const matches = checkList.filter((b) =>
    (pdfHash && b.pdfHash && b.pdfHash === pdfHash) ||
    (fileName && fileSize && b.pdfFileName === fileName && Number(b.pdfFileSize) === Number(fileSize))
  );

  if (!matches.length) return null;

  const primary = matches[0];
  const mergedUnits = [];
  matches.forEach((m) => {
    (m.units || []).forEach((u) => {
      if (!isUnitAlreadyExtracted(u, mergedUnits)) mergedUnits.push(u);
    });
  });

  const storedConfirmed =
    matches.find((m) => Array.isArray(m.confirmedUnits) && m.confirmedUnits.length)?.confirmedUnits ||
    loadConfirmedUnitsCache(pdfHash)?.confirmedUnits ||
    null;

  const editableDoc = matches.find((b) => b.authorId === state.user?.uid || state.isAdmin) || null;
  const publicPrimary = matches.find((b) => b.isPublic || state.textbooks.some((tb) => tb.id === b.id)) || null;
  const mergeTargetId = (!editableDoc && publicPrimary) ? (publicPrimary._docId || publicPrimary.id) : null;

  return {
    ...primary,
    hasCloudSource: matches.some((m) => m.hasCloudSource),
    _editableId: editableDoc ? editableDoc.id : null,
    _mergeTargetId: mergeTargetId,
    units: mergedUnits,
    confirmedUnits: storedConfirmed ? sanitizeConfirmedUnits(storedConfirmed) : null
  };
}

async function compressImageFileToPart(file, maxWidth = 1150) {
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, maxWidth / img.width), canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale); canvas.height = Math.round(img.height * scale);
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url); resolve({ inlineData: { mimeType: "image/jpeg", data: canvas.toDataURL("image/jpeg", 0.72).split(",")[1] } });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Invalid image")); };
    img.src = url;
  });
}

async function renderPdfPagesToImages(pdf, startPage, endPage, statusEl) {
  const parts = [];
  for (let p = startPage; p <= endPage; p++) {
    if (statusEl) statusEl.textContent = `Converting scanned page ${p} of ${endPage} for Vision AI...`;
    const page = await pdf.getPage(p), vp = page.getViewport({ scale: 1.35 }), canvas = document.createElement("canvas");
    canvas.width = vp.width; canvas.height = vp.height;
    await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
    parts.push({ inlineData: { mimeType: "image/jpeg", data: canvas.toDataURL("image/jpeg", 0.72).split(",")[1] } });
  }
  return parts;
}

function extractPageNumberCandidates(tcItems, pageHeight) {
  const nonEmpty = (tcItems || []).filter((it) => String(it.str || "").trim().length > 0);
  if (!nonEmpty.length) return [];

  const candidates = new Set();
  const lastIdx = nonEmpty.length - 1;

  nonEmpty.forEach((it, idx) => {
    const raw = String(it.str || "").trim();
    const y = Array.isArray(it.transform) ? Number(it.transform[5]) : null;
    const isMargin = pageHeight && y !== null && (y > pageHeight * 0.84 || y < pageHeight * 0.16);
    const isEdgeItem = idx <= 2 || idx >= lastIdx - 2;
    if (!isMargin && !isEdgeItem) return;

    if (/\b(class|std|unit|chapter|part|term|lesson|fig|table)\b\s*[:.\-–]?\s*\d+\s*$/i.test(raw)) return;

    const exact = raw.match(/^[-–—|•[\]()]*\s*(\d{1,3})\s*[-–—|•[\]()]*$/);
    if (exact) {
      const n = Number(exact[1]);
      if (n >= 1 && n <= 999) candidates.add(n);
      return;
    }

    if (isMargin && raw.length <= 45) {
      const edgeNum = raw.match(/^(\d{1,3})\s+\D/) || raw.match(/\D\s+(\d{1,3})$/);
      if (edgeNum) {
        const n = Number(edgeNum[1]);
        if (n >= 1 && n <= 999) candidates.add(n);
      }
    }
  });

  return Array.from(candidates);
}

async function buildPdfPrintedPageMap(pdf, pagesMeta, numPages) {
  const offsetVotes = new Map();
  const addVote = (offset, weight = 1) => {
    offsetVotes.set(offset, (offsetVotes.get(offset) || 0) + weight);
  };

  pagesMeta.forEach((pm) => {
    if (pm.page <= 2 || pm.candidates.length === 0 || pm.candidates.length > 4) return;
    pm.candidates.forEach((n) => addVote(n - pm.page, pm.candidates.length === 1 ? 2 : 1));
  });

  const pageLabels = await pdf.getPageLabels().catch(() => null);
  const hasCustomLabels = Array.isArray(pageLabels) && pageLabels.some((lbl, idx) => {
    const n = Number(String(lbl || "").trim());
    return Number.isInteger(n) && n >= 1 && n !== idx + 1;
  });
  if (hasCustomLabels) {
    pageLabels.forEach((lbl, idx) => {
      const p = idx + 1;
      const n = Number(String(lbl || "").trim());
      if (Number.isInteger(n) && n >= 1 && n <= 999) addVote(n - p, 2);
    });
  }

  let bestOffset = null;
  let bestVotes = 0;
  offsetVotes.forEach((votes, offset) => {
    if (votes > bestVotes) {
      bestVotes = votes;
      bestOffset = offset;
    }
  });
  if (bestVotes < 2) bestOffset = null;

  const printedToPdf = new Map();
  const pdfToPrinted = new Map();

  if (bestOffset !== null) {
    pagesMeta.forEach((pm) => {
      const matched = pm.candidates.find((n) => Math.abs((n - pm.page) - bestOffset) <= 2);
      if (matched !== undefined) {
        printedToPdf.set(matched, pm.page);
        pdfToPrinted.set(pm.page, matched);
      }
    });

    if (Array.isArray(pageLabels)) {
      pageLabels.forEach((lbl, idx) => {
        const p = idx + 1;
        const n = Number(String(lbl || "").trim());
        if (Number.isInteger(n) && Math.abs((n - p) - bestOffset) <= 2 && !pdfToPrinted.has(p)) {
          printedToPdf.set(n, p);
          pdfToPrinted.set(p, n);
        }
      });
    }
  }

  const printedNums = Array.from(printedToPdf.keys()).sort((a, b) => a - b);
  return {
    offset: bestOffset,
    printedToPdf,
    pdfToPrinted,
    minPrinted: printedNums[0] ?? null,
    maxPrinted: printedNums[printedNums.length - 1] ?? null,
    numPages
  };
}

function resolvePdfPageFromPrinted(printedNum, pageMapInfo, fallbackPdfPage, numPages) {
  const n = Number(printedNum);
  if (Number.isInteger(n) && n >= 1 && pageMapInfo) {
    if (pageMapInfo.printedToPdf.has(n)) return pageMapInfo.printedToPdf.get(n);
    if (pageMapInfo.printedToPdf.has(n + 1)) return Math.max(1, pageMapInfo.printedToPdf.get(n + 1) - 1);
    if (pageMapInfo.printedToPdf.has(n - 1)) return Math.min(numPages, pageMapInfo.printedToPdf.get(n - 1) + 1);
    if (pageMapInfo.offset !== null) {
      const mapped = n - pageMapInfo.offset;
      if (mapped >= 1 && mapped <= numPages) return mapped;
    }
  }
  return Math.max(1, Math.min(numPages, Number(fallbackPdfPage) || 1));
}

const TEXTBOOK_TOC_SCHEMA = {
  type: "OBJECT",
  properties: {
    detected_title: { type: "STRING" },
    detected_class: { type: "STRING" },
    detected_subject: { type: "STRING" },
    detected_medium: { type: "STRING" },
    sample_pdf_page: { type: "INTEGER" },
    sample_printed_page: { type: "INTEGER" },
    units: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          unit_number: { type: "STRING" },
          unit_title: { type: "STRING" },
          book_from_page: { type: "INTEGER" },
          book_to_page: { type: "INTEGER" },
          from_page: { type: "INTEGER" },
          to_page: { type: "INTEGER" }
        },
        required: ["unit_number", "unit_title", "book_from_page", "book_to_page", "from_page", "to_page"]
      }
    }
  },
  required: ["detected_title", "detected_class", "detected_subject", "detected_medium", "units"]
};

const TEXTBOOK_L6_SCHEMA = {
  type: "OBJECT",
  properties: {
    book_summary: { type: "STRING" },
    units: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          unit_number: { type: "STRING" }, unit_title: { type: "STRING" },
          from_page: { type: "INTEGER" }, to_page: { type: "INTEGER" },
          chapter_intro: {
            type: "OBJECT",
            properties: {
              heading: { type: "STRING" },
              welcome_message: { type: "STRING" },
              highlights: { type: "ARRAY", items: { type: "STRING" } }
            },
            required: ["heading", "welcome_message", "highlights"]
          },
          summary: { type: "STRING" },
          key_concepts: { type: "ARRAY", items: { type: "STRING" } },
          cos: { type: "ARRAY", items: { type: "STRING" } }
        },
        required: ["unit_number", "unit_title", "from_page", "to_page", "chapter_intro", "summary", "key_concepts", "cos"]
      }
    }
  },
  required: ["book_summary", "units"]
};

async function applyLoadedPdfToExtractorState(loadedObj, { autoResumeConfirmed = false, cloudNote = "" } = {}) {
  const upBox = $("#tb-upload-success"), waitBox = $("#tb-please-wait");
  state.tbLoadedPdf = loadedObj;

  const { pageMapInfo, numPages, isScanned, pdfFileName, existingDoc, pdfHash } = loadedObj;
  const bookRangeHint = pageMapInfo?.minPrinted !== null && pageMapInfo?.minPrinted !== undefined
    ? ` • Book pages ${pageMapInfo.minPrinted}–${pageMapInfo.maxPrinted}`
    : "";
  upBox.classList.remove("hidden");
  upBox.textContent = `✅ Ready: ${pdfFileName} (${numPages} PDF pages${bookRangeHint}${isScanned ? " • Scanned/Vision mode" : ""}${cloudNote})`;

  if (autoResumeConfirmed && existingDoc) {
    const storedConfirmed =
      (existingDoc.confirmedUnits?.length ? existingDoc.confirmedUnits : null) ||
      loadConfirmedUnitsCache(pdfHash)?.confirmedUnits ||
      null;

    if (storedConfirmed && storedConfirmed.length) {
      const extractedUnits = existingDoc.units || [];
      state.tbConfirmedUnits = sanitizeConfirmedUnits(storedConfirmed);
      const remaining = state.tbConfirmedUnits
        .filter((u) => !isUnitAlreadyExtracted(u, extractedUnits))
        .map((u) => ({ ...u, checked: true, alreadyExtracted: false }));
      state.tbDetectedUnits = remaining;
      state.tbUnitsConfirmed = true;
      $("#tb-resume-prompt")?.classList.add("hidden");
      $("#tb-step4-wrap")?.classList.add("hidden");
      renderStep5UnitSelector();
      waitBox.classList.add("hidden");
      showToast(
        remaining.length
          ? `PDF loaded! ${remaining.length} remaining unit(s) ready to extract in Step 5.`
          : "PDF loaded — all units in this textbook are already extracted!"
      );
      return;
    }
    waitBox.classList.add("hidden");
    await detectTitleAndUnitsFromPdf();
    return;
  }

  if (!existingDoc) {
    await detectTitleAndUnitsFromPdf();
  } else {
    waitBox.classList.add("hidden");
  }
}

async function parsePdfArrayBuffer(arrayBuffer) {
  const pdfjsLib = await import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.min.mjs");
  pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.worker.min.mjs";
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer.slice(0) }).promise;
  const metaInfo = await pdf.getMetadata().catch(() => null);
  const metaTitle = (metaInfo?.info?.Title || "").trim();

  const pagesText = [];
  const pagesMeta = [];
  let totalChars = 0;
  const maxRead = Math.min(pdf.numPages, 250);
  for (let p = 1; p <= maxRead; p++) {
    $("#tb-please-wait-text").textContent = `Reading PDF page ${p} of ${pdf.numPages}...`;
    const page = await pdf.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const str = tc.items.map((it) => it.str).join(" ");
    if (p <= 15) totalChars += str.replace(/\s+/g, "").length;
    pagesText.push({ page: p, text: str });
    pagesMeta.push({ page: p, candidates: extractPageNumberCandidates(tc.items, vp.height) });
  }

  const isScanned = totalChars < 300;
  const pageMapInfo = await buildPdfPrintedPageMap(pdf, pagesMeta, pdf.numPages);
  return { pdf, numPages: pdf.numPages, pagesText, pageMapInfo, isScanned, metaTitle };
}

async function handlePdfFileSelected(file) {
  const upBox = $("#tb-upload-success"), errEl = $("#tb-error"), waitBox = $("#tb-please-wait");
  errEl.classList.add("hidden"); upBox.classList.add("hidden");
  waitBox.classList.remove("hidden");
  $("#tb-please-wait-text").textContent = `Checking "${file.name}" and reading PDF pages...`;

  state.tbUnitsConfirmed = false;
  state.tbDetectedUnits = [];
  state.tbConfirmedUnits = [];
  state.tbLoadedPdf = null;
  state.tbExistingBookId = null;
  state.tbMergeTargetId = null;
  if ($("#tb-submit-btn")) $("#tb-submit-btn").disabled = false;
  $("#tb-resume-prompt")?.classList.add("hidden");
  $("#tb-step4-wrap")?.classList.add("hidden");
  $("#tb-step5-wrap")?.classList.add("hidden");

  try {
    const arrayBuffer = await file.arrayBuffer();
    const pdfHash = await computePdfHash(arrayBuffer);
    await savePdfToIdb(pdfHash, arrayBuffer, file.name);

    const parsed = await parsePdfArrayBuffer(arrayBuffer);
    const syncRes = await saveTextbookSourceToFirestore({
      pdfHash,
      fileName: file.name,
      fileSize: file.size,
      numPages: parsed.numPages,
      isScanned: parsed.isScanned,
      metaTitle: parsed.metaTitle,
      pagesText: parsed.pagesText,
      pageMapInfo: parsed.pageMapInfo,
      arrayBuffer,
      statusEl: $("#tb-please-wait-text")
    });

    const existing = findDuplicateTextbook(pdfHash, file.name, file.size);
    if (existing) {
      state.tbExistingBookId = existing._editableId || null;
      state.tbMergeTargetId = existing._mergeTargetId || null;
      const extractedUnitCount = (existing.units || []).length;
      $("#tb-resume-text").textContent = state.tbMergeTargetId
        ? `"${existing.title}" is already shared (${extractedUnitCount} unit(s) extracted). Continue to extract remaining units and merge them into the shared textbook.`
        : `"${existing.title}" is already registered (${extractedUnitCount} unit(s) extracted). You can continue with the remaining units or start fresh.`;
      $("#tb-resume-prompt")?.classList.remove("hidden");
      if ($("#tb-title")) $("#tb-title").value = existing.title || "";
      const infCls = normalizeClassValue(existing.classLevel, existing.title);
      if ($("#tb-class") && infCls) $("#tb-class").value = infCls;
      if ($("#tb-subject") && existing.subject) $("#tb-subject").value = existing.subject;
      if ($("#tb-medium") && existing.medium) $("#tb-medium").value = existing.medium;
    }

    const cloudNote = syncRes.ok
      ? " • ☁️ Synced for all users"
      : (syncRes.reason ? ` • Local cache (${syncRes.reason})` : "");

    await applyLoadedPdfToExtractorState({
      file: { name: file.name, size: file.size },
      ...parsed,
      pdfHash,
      pdfFileName: file.name,
      pdfFileSize: file.size,
      hasCloudSource: Boolean(syncRes.ok || existing?.hasCloudSource),
      existingDoc: existing
    }, { cloudNote });
  } catch (err) {
    waitBox.classList.add("hidden");
    errEl.textContent = `PDF upload error: ${err.message}`;
    errEl.classList.remove("hidden");
  }
}

async function continueUnitsFromUploadedBook(book) {
  const upBox = $("#tb-upload-success"), errEl = $("#tb-error"), waitBox = $("#tb-please-wait");
  errEl.classList.add("hidden");

  if ($("#tb-title")) $("#tb-title").value = book.title || "";
  if ($("#tb-class") && book.classLevel) $("#tb-class").value = normalizeClassValue(book.classLevel, book.title) || "7";
  if ($("#tb-subject") && book.subject) $("#tb-subject").value = book.subject;
  if ($("#tb-medium") && book.medium) $("#tb-medium").value = book.medium;

  const isOwnOrAdmin = Boolean(book.authorId === state.user?.uid || state.isAdmin);
  state.tbExistingBookId = isOwnOrAdmin ? book.id : null;
  state.tbMergeTargetId = isOwnOrAdmin ? null : (book._docId || book.id);
  renderSelectedTextbook(book, false);

  try {
    waitBox.classList.remove("hidden");
    $("#tb-please-wait-text").textContent = `Loading uploaded textbook "${book.title}"...`;
    $("#tb-resume-prompt")?.classList.add("hidden");
    $("#tb-step4-wrap")?.classList.add("hidden");
    $("#tb-step5-wrap")?.classList.add("hidden");

    // 1) Try local exact PDF binary from IndexedDB
    const idbRec = await getPdfFromIdb(book.pdfHash);
    if (idbRec?.buffer) {
      const parsed = await parsePdfArrayBuffer(idbRec.buffer);
      await applyLoadedPdfToExtractorState({
        file: { name: book.pdfFileName || idbRec.fileName || `${book.title}.pdf`, size: book.pdfFileSize || idbRec.buffer.byteLength },
        ...parsed,
        pdfHash: book.pdfHash || "",
        pdfFileName: book.pdfFileName || idbRec.fileName || `${book.title}.pdf`,
        pdfFileSize: book.pdfFileSize || idbRec.buffer.byteLength,
        hasCloudSource: Boolean(book.hasCloudSource),
        existingDoc: book
      }, { autoResumeConfirmed: true, cloudNote: " • 💾 Exact local PDF" });

      const targetEl = $("#tb-step5-wrap")?.classList.contains("hidden") ? $("#tb-step4-wrap") : $("#tb-step5-wrap");
      targetEl?.scrollIntoView({ behavior: "smooth" });
      return;
    }

    // 2) Try Firestore Spark-safe textbook_sources
    const cloudSrc = await loadTextbookSourceFromFirestore(book.pdfHash);
    if (cloudSrc) {
      if (cloudSrc.mode === "pdf_b64") {
        await savePdfToIdb(book.pdfHash, cloudSrc.arrayBuffer, cloudSrc.fileName);
        const parsed = await parsePdfArrayBuffer(cloudSrc.arrayBuffer);
        await applyLoadedPdfToExtractorState({
          file: { name: cloudSrc.fileName, size: cloudSrc.fileSize },
          ...parsed,
          pdfHash: book.pdfHash || "",
          pdfFileName: cloudSrc.fileName,
          pdfFileSize: cloudSrc.fileSize,
          hasCloudSource: true,
          existingDoc: book
        }, { autoResumeConfirmed: true, cloudNote: " • ☁️ Cloud PDF loaded" });
      } else {
        await applyLoadedPdfToExtractorState({
          file: { name: cloudSrc.fileName, size: cloudSrc.fileSize },
          pdf: null,
          numPages: cloudSrc.numPages,
          pagesText: cloudSrc.pagesText,
          pageMapInfo: cloudSrc.pageMapInfo,
          isScanned: false,
          metaTitle: cloudSrc.metaTitle,
          pdfHash: book.pdfHash || "",
          pdfFileName: cloudSrc.fileName,
          pdfFileSize: cloudSrc.fileSize,
          hasCloudSource: true,
          existingDoc: book
        }, { autoResumeConfirmed: true, cloudNote: " • ☁️ Cloud pages loaded" });
      }

      const targetEl = $("#tb-step5-wrap")?.classList.contains("hidden") ? $("#tb-step4-wrap") : $("#tb-step5-wrap");
      targetEl?.scrollIntoView({ behavior: "smooth" });
      return;
    }

    // 3) Older textbook uploaded before Cloud Source sync
    waitBox.classList.add("hidden");
    upBox.classList.remove("hidden");
    upBox.textContent = `ℹ️ "${book.title}" was uploaded before Cloud Sync. Select its PDF file in Choose File above once to save it for all users and extract remaining units.`;
    $("#tb-pdf-file")?.focus();
    showToast("Select the PDF file once above to link it for remaining units.");
  } catch (err) {
    waitBox.classList.add("hidden");
    errEl.textContent = `Could not load textbook source: ${err.message}`;
    errEl.classList.remove("hidden");
  }
}

async function detectTitleAndUnitsFromPdf() {
  if (!state.tbLoadedPdf) return;
  const { pdf, numPages, pagesText, pageMapInfo, isScanned, metaTitle, file, existingDoc } = state.tbLoadedPdf;
  const waitBox = $("#tb-please-wait"), errEl = $("#tb-error");
  errEl.classList.add("hidden");
  waitBox.classList.remove("hidden");
  $("#tb-please-wait-text").textContent = "Please wait — auto-detecting Book Title, Class, Subject, Units & exact PDF Page Numbers...";

  state.tbUnitsConfirmed = false;
  $("#tb-step5-wrap")?.classList.add("hidden");
  if ($("#tb-confirm-units-btn")) $("#tb-confirm-units-btn").disabled = false;
  if ($("#tb-reextract-units-btn")) $("#tb-reextract-units-btn").disabled = false;
  if ($("#tb-submit-btn")) $("#tb-submit-btn").disabled = false;
  if ($("#tb-units-verified-badge")) {
    $("#tb-units-verified-badge").textContent = "Pending Verification";
    $("#tb-units-verified-badge").className = "tangerine-badge";
  }

  try {
    const hintStr = ($("#tb-toc-pages-hint")?.value || "").trim();
    const m = hintStr.match(/^(\d+)\s*-\s*(\d+)$/);
    const startP = m ? Math.max(1, Number(m[1])) : 1;
    const endP = m ? Math.min(numPages, Math.max(startP, Number(m[2])), startP + 14) : Math.min(numPages, isScanned ? 9 : 14);

    let parts = [];
    let openingCombinedText = "";
    if (isScanned) {
      if (!pdf) throw new Error("Scanned PDF requires uploading the PDF file on this device.");
      parts = await renderPdfPagesToImages(pdf, startP, Math.min(endP, startP + 8), $("#tb-please-wait-text"));
    } else {
      openingCombinedText = pagesText.slice(startP - 1, endP).map((s) => {
        const printed = pageMapInfo?.pdfToPrinted?.get(s.page);
        return `\n--- PDF Page ${s.page}${printed ? ` (Printed Book Page ${printed})` : ""} ---\n${s.text}`;
      }).join("");
      parts = [{ text: openingCombinedText.slice(0, 60000) }];
    }

    const offsetNote = pageMapInfo?.offset !== null
      ? `Detected printed page mapping in this PDF: Book pages run ${pageMapInfo.minPrinted} to ${pageMapInfo.maxPrinted} (offset: printed = PDF + ${pageMapInfo.offset}).`
      : "This textbook may be Part I or Part II where printed page numbers continue from Part I (e.g. 89, 90...).";

    const ctx = getActiveContext();
    const res = await callBackend({
      taskType: "accurate",
      systemPrompt:
        "Inspect the opening pages (Cover, Title Page, and Table of Contents) of this textbook PDF.\n" +
        "1) Return detected_title (clean full textbook title).\n" +
        "2) Return detected_class as digits \"1\"..\"12\" ONLY (convert Standard V / Std V / Class V -> \"5\", Standard VIII -> \"8\", etc.).\n" +
        "3) Return detected_subject (e.g. \"Social Science\", \"Basic Science\", \"Mathematics\", \"English\", \"Malayalam\") and detected_medium (\"English\", \"Malayalam\", or \"Bilingual\").\n" +
        "4) Read the Table of Contents carefully. Do NOT assume printed pages start from 1, 2, 3 (Part II textbooks continue printed page numbers from Part I, e.g., 89, 105, 123).\n" +
        "5) For EACH unit, return:\n" +
        "   - book_from_page and book_to_page: the EXACT printed book page numbers listed in the Table of Contents (if the TOC only prints start pages, set book_to_page = next unit's start - 1, or last printed page of the book).\n" +
        "   - from_page and to_page: corresponding 1-based PDF file page numbers (1.." + numPages + ").\n" +
        "6) If you see a printed page number on any opening body page (e.g. PDF Page 6 has printed page 90), also return sample_pdf_page and sample_printed_page.",
      parts: [{
        text: `File Name: ${file.name}\nPDF Metadata Title: ${metaTitle}\nTotal PDF Pages: ${numPages}\n${offsetNote}\nFallback Teacher Context: Class ${ctx.classLevel}, ${ctx.subject}, ${ctx.medium}\nDetect Book Title, Class (1-12), Subject, Medium, and list ALL Units with exact book_from_page/book_to_page and from_page/to_page.`
      }, ...parts],
      responseSchema: TEXTBOOK_TOC_SCHEMA,
      onRetryStatus: (msg) => {
        if ($("#tb-please-wait-text")) $("#tb-please-wait-text").textContent = msg;
      }
    });

    if (res.detected_title && $("#tb-title")) $("#tb-title").value = res.detected_title;

    const detectedCls = normalizeClassValue(res.detected_class, `${res.detected_title || ""} ${file.name} ${openingCombinedText.slice(0, 2500)}`);
    if (detectedCls && $("#tb-class")) $("#tb-class").value = detectedCls;
    if (res.detected_subject && $("#tb-subject")) $("#tb-subject").value = res.detected_subject.trim();
    if (res.detected_medium && $("#tb-medium")) {
      const med = ["English", "Malayalam", "Bilingual"].find((x) => x.toLowerCase() === res.detected_medium.trim().toLowerCase());
      if (med) $("#tb-medium").value = med;
    }

    let effectiveMapInfo = pageMapInfo;
    if (effectiveMapInfo && effectiveMapInfo.offset === null && res.sample_pdf_page && res.sample_printed_page) {
      const sampleOffset = Number(res.sample_printed_page) - Number(res.sample_pdf_page);
      effectiveMapInfo = { ...effectiveMapInfo, offset: sampleOffset };
    }

    const existingUnits = existingDoc?.units || [];
    const rawUnits = res.units || [];

    let units = rawUnits.map((u, idx) => {
      const bookFrom = Number(u.book_from_page) || null;
      const nextBookFrom = idx + 1 < rawUnits.length ? (Number(rawUnits[idx + 1].book_from_page) || null) : null;
      let bookTo = Number(u.book_to_page) || null;
      if (nextBookFrom && (!bookTo || bookTo >= nextBookFrom)) {
        bookTo = nextBookFrom - 1;
      } else if (!bookTo && effectiveMapInfo?.maxPrinted && idx === rawUnits.length - 1) {
        bookTo = effectiveMapInfo.maxPrinted;
      }

      const fromPdf = resolvePdfPageFromPrinted(bookFrom, effectiveMapInfo, u.from_page, numPages);
      const fallbackTo = idx === rawUnits.length - 1 ? numPages : u.to_page;
      const toPdf = resolvePdfPageFromPrinted(bookTo, effectiveMapInfo, fallbackTo, numPages);

      const candidate = {
        unit_number: String(u.unit_number || "").trim(),
        unit_title: String(u.unit_title || "").trim(),
        from_page: fromPdf,
        to_page: Math.max(fromPdf, toPdf),
        ...(bookFrom ? { book_from_page: bookFrom } : {}),
        ...(bookTo ? { book_to_page: Math.max(bookFrom || 1, bookTo) } : {})
      };
      const extractedAlready = isUnitAlreadyExtracted(candidate, existingUnits);
      return {
        ...candidate,
        checked: !extractedAlready,
        alreadyExtracted: extractedAlready
      };
    });

    units = units.map((u, i) => {
      if (i + 1 < units.length && units[i + 1].from_page > u.from_page) {
        const adjTo = units[i + 1].from_page - 1;
        return { ...u, to_page: Math.max(u.from_page, Math.min(u.to_page, adjTo)) };
      }
      return u;
    });

    state.tbDetectedUnits = units;
    state.tbConfirmedUnits = [];
    $("#tb-step4-wrap")?.classList.remove("hidden");
    renderDetectedUnitsForStep4();
    showToast(`Detected "${$("#tb-title")?.value}" (Class ${$("#tb-class")?.value || "?"} • ${$("#tb-subject")?.value || ""}) with ${units.length} unit(s). Verify & Confirm!`);
  } catch (err) {
    errEl.textContent = err.message; errEl.classList.remove("hidden");
  } finally {
    waitBox.classList.add("hidden");
  }
}

function renderDetectedUnitsForStep4() {
  const box = $("#tb-detected-units-list"); if (!box) return;
  box.innerHTML = "";
  if (!state.tbDetectedUnits.length) {
    box.innerHTML = `<p class="muted">No units detected. Enter TOC pages (e.g., 3-8) and click Re-Extract.</p>`;
    return;
  }

  const pageMapInfo = state.tbLoadedPdf?.pageMapInfo;

  state.tbDetectedUnits.forEach((u) => {
    const bookRangeText = u.book_from_page
      ? ` (Book p. ${u.book_from_page}${u.book_to_page ? `–${u.book_to_page}` : ""})`
      : "";
    const row = document.createElement("div");
    row.className = "unit-verify-row";
    row.innerHTML = `
      <div class="unit-verify-top">
        <input type="text" class="inline-edit-input du-num" value="${escapeHtml(u.unit_number)}" style="width:62px" title="Unit No"/>
        <input type="text" class="inline-edit-input du-title" value="${escapeHtml(u.unit_title)}" style="flex:1;min-width:140px" title="Unit Title"/>
        ${u.alreadyExtracted ? `<span class="green-badge" style="font-size:0.7rem">In Cloud</span>` : ""}
      </div>
      <div class="unit-pages-row">
        <span>PDF Pages:</span>
        <input type="number" class="du-from" min="1" max="${state.tbLoadedPdf?.numPages || 999}" value="${u.from_page}" title="From PDF Page"/>
        <span>to</span>
        <input type="number" class="du-to" min="1" max="${state.tbLoadedPdf?.numPages || 999}" value="${u.to_page}" title="To PDF Page"/>
        <small class="muted du-book-range">${escapeHtml(bookRangeText)}</small>
        <button type="button" class="btn btn-outline btn-sm du-peek-btn" title="Preview PDF Page">👁️ Peek</button>
      </div>
      <div class="pdf-peek-box hidden"></div>`;

    const syncBookRangeHint = () => {
      const bf = pageMapInfo?.pdfToPrinted?.get(u.from_page) ?? (pageMapInfo?.offset !== null && pageMapInfo?.offset !== undefined ? u.from_page + pageMapInfo.offset : null);
      const bt = pageMapInfo?.pdfToPrinted?.get(u.to_page) ?? (pageMapInfo?.offset !== null && pageMapInfo?.offset !== undefined ? u.to_page + pageMapInfo.offset : null);
      if (bf) u.book_from_page = bf;
      if (bt) u.book_to_page = bt;
      const hintEl = row.querySelector(".du-book-range");
      if (hintEl) hintEl.textContent = u.book_from_page ? ` (Book p. ${u.book_from_page}${u.book_to_page ? `–${u.book_to_page}` : ""})` : "";
    };

    row.querySelector(".du-num").addEventListener("input", (e) => { u.unit_number = e.target.value; });
    row.querySelector(".du-title").addEventListener("input", (e) => { u.unit_title = e.target.value; });
    row.querySelector(".du-from").addEventListener("input", (e) => { u.from_page = Number(e.target.value) || 1; syncBookRangeHint(); });
    row.querySelector(".du-to").addEventListener("input", (e) => { u.to_page = Number(e.target.value) || u.from_page; syncBookRangeHint(); });

    row.querySelector(".du-peek-btn").addEventListener("click", async () => {
      const peekBox = row.querySelector(".pdf-peek-box");
      if (!peekBox.classList.contains("hidden")) { peekBox.classList.add("hidden"); return; }
      if (!state.tbLoadedPdf) return;
      const pNum = Math.max(1, Math.min(state.tbLoadedPdf.numPages, Number(row.querySelector(".du-from").value) || 1));
      const printedP = pageMapInfo?.pdfToPrinted?.get(pNum) ?? u.book_from_page ?? null;
      peekBox.classList.remove("hidden");

      if (state.tbLoadedPdf.pdf) {
        peekBox.innerHTML = `<small class="muted">Rendering PDF Page ${pNum}...</small>`;
        const page = await state.tbLoadedPdf.pdf.getPage(pNum);
        const vp = page.getViewport({ scale: 0.7 });
        const canvas = document.createElement("canvas");
        canvas.width = vp.width; canvas.height = vp.height;
        await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
        peekBox.innerHTML = `<div class="muted mb-sm">PDF Page ${pNum}${printedP ? ` (Book Page ${printedP})` : ""}</div>`;
        peekBox.appendChild(canvas);
      } else {
        const txt = state.tbLoadedPdf.pagesText?.[pNum - 1]?.text || "";
        peekBox.innerHTML = `<div class="muted mb-sm">PDF Page ${pNum}${printedP ? ` (Book Page ${printedP})` : ""} — Cloud Text Preview</div>
          <p style="text-align:left;font-size:0.8rem;margin:0;white-space:pre-wrap">${escapeHtml(txt.slice(0, 650))}${txt.length > 650 ? "..." : ""}</p>`;
      }
    });

    box.appendChild(row);
  });
}

function renderStep5UnitSelector() {
  const wrap = $("#tb-step5-wrap"), list = $("#tb-select-units-list");
  if (!wrap || !list) return;
  wrap.classList.remove("hidden");
  list.innerHTML = "";

  const existingUnits = state.tbLoadedPdf?.existingDoc?.units || [];
  const visibleUnits = state.tbLoadedPdf?.existingDoc
    ? state.tbDetectedUnits.filter((u) => !u.alreadyExtracted && !isUnitAlreadyExtracted(u, existingUnits))
    : state.tbDetectedUnits;

  state.tbDetectedUnits.forEach((u) => {
    if (!visibleUnits.includes(u)) u.checked = false;
  });

  const submitBtn = $("#tb-submit-btn");
  const selectAllBtn = $("#tb-select-all-units-btn");

  if (!visibleUnits.length) {
    list.innerHTML = `
      <div class="info-banner" style="margin:4px 0">
        ✅ All units in this textbook have already been extracted. No remaining units left.
        ${state.tbLoadedPdf?.existingDoc ? `<div class="mt-sm"><button type="button" id="tb-open-existing-btn" class="btn btn-primary btn-sm">👁️ View Existing Textbook</button></div>` : ""}
      </div>`;
    if (submitBtn) submitBtn.disabled = true;
    if (selectAllBtn) selectAllBtn.disabled = true;
    $("#tb-open-existing-btn")?.addEventListener("click", () => {
      if (state.tbLoadedPdf?.existingDoc) renderSelectedTextbook(state.tbLoadedPdf.existingDoc, false);
    });
    return;
  }

  if (submitBtn) submitBtn.disabled = false;
  if (selectAllBtn) selectAllBtn.disabled = false;

  visibleUnits.forEach((u) => {
    const bookTag = u.book_from_page ? ` • Book p. ${u.book_from_page}–${u.book_to_page || u.book_from_page}` : "";
    const row = document.createElement("div");
    row.className = "co-check-row";
    row.innerHTML = `
      <label class="co-check-label">
        <input type="checkbox" class="s5-unit-cb" ${u.checked ? "checked" : ""}/>
        <span>
          <strong>Unit ${escapeHtml(u.unit_number)}:</strong> ${escapeHtml(u.unit_title)}
          <small class="muted">(PDF Pages ${u.from_page}–${u.to_page}${escapeHtml(bookTag)})</small>
        </span>
      </label>`;
    row.querySelector(".s5-unit-cb").addEventListener("change", (e) => { u.checked = e.target.checked; });
    list.appendChild(row);
  });
}

async function handleTextbookSubmit(e) {
  e.preventDefault();
  const statusEl = $("#tb-status"), errEl = $("#tb-error");
  statusEl.classList.add("hidden"); errEl.classList.add("hidden");
  const ctx = getActiveContext(), sourceType = $("#tb-source-type").value;
  const title = $("#tb-title").value.trim(), extraNotes = $("#tb-notes").value.trim();
  const classLevel = normalizeClassValue($("#tb-class")?.value, title) || ctx.classLevel;
  const subject = ($("#tb-subject")?.value || "").trim() || ctx.subject;
  const medium = $("#tb-medium")?.value || ctx.medium;
  const btn = $("#tb-submit-btn"); btn.disabled = true;

  try {
    statusEl.classList.remove("hidden");
    let parts = [], selectedUnitSummary = "", pdfMeta = {};

    if (sourceType === "pdf") {
      if (!state.tbLoadedPdf) throw new Error("Please select and upload a PDF file first (or click Continue Units on an uploaded textbook below).");
      if (!state.tbUnitsConfirmed) throw new Error("Please confirm Step 4 (Units & PDF Page Numbers) first.");

      const existingUnits = state.tbLoadedPdf?.existingDoc?.units || [];
      const picked = state.tbDetectedUnits.filter((u) =>
        u.checked && (!state.tbLoadedPdf?.existingDoc || (!u.alreadyExtracted && !isUnitAlreadyExtracted(u, existingUnits)))
      );
      if (!picked.length) throw new Error("Please select at least one remaining Unit in Step 5 to extract.");

      const { pdf, pagesText, isScanned, numPages, pdfHash, pdfFileName, pdfFileSize, hasCloudSource } = state.tbLoadedPdf;
      pdfMeta = {
        pdfHash, pdfFileName, pdfFileSize,
        hasCloudSource: Boolean(hasCloudSource || state.tbLoadedPdf.existingDoc?.hasCloudSource)
      };

      if (isScanned) {
        if (!pdf) throw new Error("Scanned PDF requires selecting the PDF file on this device.");
        statusEl.textContent = "Converting selected chapters for Vision AI...";
        for (const u of picked) {
          const endCap = Math.min(u.to_page, u.from_page + 7, numPages);
          const uImgs = await renderPdfPagesToImages(pdf, u.from_page, endCap, statusEl);
          parts.push({ text: `CHAPTER / UNIT ${u.unit_number}: ${u.unit_title} (PDF Pages ${u.from_page}-${u.to_page}):` }, ...uImgs);
        }
      } else {
        let unitsText = "";
        picked.forEach((u) => {
          const slice = pagesText.slice(u.from_page - 1, Math.min(numPages, u.to_page));
          unitsText += `\n=== CHAPTER / UNIT ${u.unit_number}: ${u.unit_title} (PDF Pages ${u.from_page}-${u.to_page}) ===\n` +
            slice.map((s) => `\n--- PDF Page ${s.page} ---\n${s.text}`).join("");
        });
        parts = [{ text: unitsText.slice(0, 125000) }];
      }
      selectedUnitSummary = picked.map((u) => `Unit ${u.unit_number}: ${u.unit_title} (PDF Pages ${u.from_page}-${u.to_page})`).join("\n");
    } else {
      const files = Array.from($("#tb-images-files").files || []).slice(0, 10);
      if (!files.length) throw new Error("Select textbook images.");
      statusEl.textContent = `Compressing ${files.length} image(s)...`;
      parts = await Promise.all(files.map((f) => compressImageFileToPart(f)));
    }

    statusEl.textContent = "Extracting Chapter Introduction / Welcome Page & COs...";
    const extracted = await callBackend({
      taskType: "accurate",
      systemPrompt:
        "You are an expert SCERT/NCERT curriculum analyzer. " +
        "For EACH selected chapter/unit, extract:\n" +
        "1) chapter_intro: the Chapter's own Introduction / Welcome Page (the opening introductory text, motivational story, discussion hook, or overview at the start of that chapter), with heading, welcome_message, and key highlights[].\n" +
        "2) summary & key_concepts.\n" +
        "3) ALL Concept / Course Outcomes (cos, e.g. 'CO1: ...') for that chapter.",
      parts: [{
        text: `Title: ${title}\nClass: ${classLevel}\nSubject: ${subject}\nMedium: ${medium}\n` +
          (selectedUnitSummary ? `Selected Units:\n${selectedUnitSummary}\n` : "") +
          (extraNotes ? `Instructions:\n${extraNotes}\n` : "") +
          "Extract each selected chapter's Introduction/Welcome Page and all Concept/Course Outcomes (COs) clearly."
      }, ...parts],
      responseSchema: TEXTBOOK_L6_SCHEMA,
      onRetryStatus: (msg) => { statusEl.textContent = msg; }
    });

    if (!extracted.units?.length) throw new Error("No units extracted.");

    let combinedUnits = extracted.units;
    let existingDoc = state.tbLoadedPdf?.existingDoc;
    if (existingDoc && Array.isArray(existingDoc.units)) {
      const priorUnits = existingDoc.units.filter((u) => !isUnitAlreadyExtracted(u, extracted.units));
      combinedUnits = [...priorUnits, ...extracted.units].sort((a, b) => Number(a.unit_number || 0) - Number(b.unit_number || 0));
    }

    const confirmedUnits = state.tbConfirmedUnits?.length
      ? state.tbConfirmedUnits
      : sanitizeConfirmedUnits(existingDoc?.confirmedUnits || state.tbDetectedUnits);

    if (state.tbLoadedPdf?.pdfHash && confirmedUnits.length) {
      saveConfirmedUnitsCache(state.tbLoadedPdf.pdfHash, title, confirmedUnits);
    }

    const draftBook = {
      id: state.tbExistingBookId || `book_${Date.now()}`,
      createdAt: existingDoc?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      classLevel,
      subject,
      medium,
      title,
      sourceType: sourceType === "pdf" ? "PDF" : "Images",
      ...pdfMeta,
      confirmedUnits,
      book_summary: extracted.book_summary || existingDoc?.book_summary || "",
      units: combinedUnits,
      ...(state.tbMergeTargetId ? { mergeTargetId: state.tbMergeTargetId, newlyExtractedUnits: extracted.units } : {}),
      isDraft: true,
      authorId: state.user.uid,
      authorName: state.profile.name || state.user.email,
      authorSchool: state.profile.school || ""
    };

    state.tbExtractedVerified = false;
    renderSelectedTextbook(draftBook, true);
    showToast("Extracted! Review, Add/Modify/Delete on the right, then tick Verify to Save & Share.");
  } catch (err) {
    errEl.textContent = err.message; errEl.classList.remove("hidden");
  } finally {
    statusEl.classList.add("hidden"); btn.disabled = false;
  }
}

function resetTextbookExtractorForm() {
  state.tbLoadedPdf = null;
  state.tbDetectedUnits = [];
  state.tbConfirmedUnits = [];
  state.tbUnitsConfirmed = false;
  state.tbExtractedVerified = false;
  state.tbExistingBookId = null;
  state.tbMergeTargetId = null;
  if ($("#tb-pdf-file")) $("#tb-pdf-file").value = "";
  if ($("#tb-title")) $("#tb-title").value = "";
  if ($("#tb-subject")) $("#tb-subject").value = "";
  syncTbMetadataInputsFromContext();
  if ($("#tb-toc-pages-hint")) $("#tb-toc-pages-hint").value = "";
  $("#tb-upload-success")?.classList.add("hidden");
  $("#tb-resume-prompt")?.classList.add("hidden");
  $("#tb-step4-wrap")?.classList.add("hidden");
  $("#tb-step5-wrap")?.classList.add("hidden");
  $("#tb-detail-card")?.classList.add("hidden");
  $("#tb-add-unit-form")?.classList.add("hidden");
  $("#tb-edit-meta-form")?.classList.add("hidden");
  if ($("#tb-confirm-units-btn")) $("#tb-confirm-units-btn").disabled = false;
  if ($("#tb-reextract-units-btn")) $("#tb-reextract-units-btn").disabled = false;
  if ($("#tb-submit-btn")) $("#tb-submit-btn").disabled = false;
  if ($("#tb-select-all-units-btn")) $("#tb-select-all-units-btn").disabled = false;
}

function renderUploadedTextbooksDirectory() {
  const list = $("#tb-uploaded-list");
  const badge = $("#tb-uploaded-count");
  if (!list) return;

  const q = ($("#tb-uploaded-search")?.value || "").trim().toLowerCase();
  // Uploaded by ANY user for ALL users
  const filtered = state.textbooks.filter((b) =>
    !q || `${b.title} Class ${b.classLevel} ${b.subject} ${b.medium} ${b.authorName || ""}`.toLowerCase().includes(q)
  );

  if (badge) badge.textContent = String(filtered.length);
  if (!filtered.length) {
    list.innerHTML = `<p class="muted" style="margin:4px 0;font-size:0.82rem">No uploaded textbooks found.</p>`;
    return;
  }

  list.innerHTML = "";
  filtered.forEach((b) => {
    const docId = b._docId || b.id;
    const totalCos = (b.units || []).reduce((acc, u) => acc + (u.cos?.length || 0), 0);
    const hasCloudSrc = Boolean(b.hasCloudSource);
    const row = document.createElement("div");
    row.className = "tb-uploaded-row";
    row.innerHTML = `
      <div style="flex:1;min-width:150px">
        <div style="font-weight:600;font-size:0.85rem">
          ${escapeHtml(b.title)}
          <span class="${hasCloudSrc ? "green-badge" : "tangerine-badge"}" style="font-size:0.68rem;padding:2px 6px;margin-left:4px">${hasCloudSrc ? "☁️ PDF Ready" : "⚠️ Link PDF"}</span>
        </div>
        <div class="muted" style="font-size:0.76rem">
          Class ${escapeHtml(b.classLevel)} • ${escapeHtml(b.subject)} • ${escapeHtml(b.medium)} • ${(b.units || []).length}U / ${totalCos} COs • By ${escapeHtml(b.authorName || "Teacher")}
        </div>
      </div>
      <div class="action-bar">
        <button type="button" class="btn btn-primary btn-sm tb-dir-sel-btn" title="Load this Textbook &amp; Continue Extracting Remaining Units">Continue Units</button>
        <button type="button" class="icon-btn sm tb-dir-prev-btn" title="Preview">👁️</button>
        ${state.isAdmin ? `<button type="button" class="icon-btn sm tb-dir-del-btn" style="color:var(--danger)" title="Admin Delete">🗑️</button>` : ""}
      </div>`;

    row.querySelector(".tb-dir-sel-btn").addEventListener("click", () => continueUnitsFromUploadedBook(b));

    row.querySelector(".tb-dir-prev-btn").addEventListener("click", () => {
      openPublicPreview({
        kind: "textbook",
        kindLabel: "Textbook",
        title: b.title,
        unitLabel: (b.units || []).map((u) => `U${u.unit_number}: ${u.unit_title}`).slice(0, 3).join(", "),
        meta: { classLevel: b.classLevel, medium: b.medium, subject: b.subject },
        authorName: b.authorName || "Teacher",
        authorSchool: b.authorSchool || "",
        raw: b
      });
    });

    row.querySelector(".tb-dir-del-btn")?.addEventListener("click", () => adminDeleteSharedItem("textbooks", docId));
    list.appendChild(row);
  });
}

function renderSelectedTextbook(book, isEditableDraft = false) {
  state.selectedTextbook = book;
  $("#tb-detail-card")?.classList.remove("hidden");
  $("#tb-edit-meta-form")?.classList.add("hidden");
  if ($("#tb-detail-title")) $("#tb-detail-title").textContent = `${book.title} (Class ${book.classLevel} • ${book.subject})`;
  if ($("#tb-detail-meta")) $("#tb-detail-meta").textContent = `${book.medium} • By ${book.authorName} • ${book.units.length} Unit(s)${book.isDraft ? " • Draft (Verify to Save/Share)" : ""}`;

  const canEditBookMeta = Boolean(book.isDraft || state.isAdmin || book.authorId === state.user?.uid);
  $("#tb-edit-meta-btn")?.classList.toggle("hidden", !canEditBookMeta);

  const verifyCb = $("#tb-verify-checkbox");
  if (verifyCb) {
    verifyCb.checked = !book.isDraft && state.tbExtractedVerified;
    if ($("#tb-save-btn")) $("#tb-save-btn").disabled = !verifyCb.checked;
    if ($("#tb-publish-btn")) $("#tb-publish-btn").disabled = !verifyCb.checked;
  }

  const container = $("#tb-units-preview"); if (!container) return;
  container.innerHTML = "";
  (book.units || []).forEach((u, uIdx) => {
    const uCard = document.createElement("div"); uCard.className = "unit-card";
    const pageTag = u.from_page ? ` (PDF Pages ${u.from_page}–${u.to_page || u.from_page})` : "";
    const cIntro = u.chapter_intro;

    uCard.innerHTML = `
      <div class="toolbar-top" style="margin-bottom:4px">
        <h4 style="margin:0">Unit ${escapeHtml(u.unit_number)}: ${escapeHtml(u.unit_title)}${escapeHtml(pageTag)}</h4>
        <div class="action-bar no-print">
          <button type="button" class="icon-btn sm u-mod-btn" title="Modify Unit">✏️</button>
          <button type="button" class="icon-btn sm u-del-btn" title="Delete Unit">🗑️</button>
        </div>
      </div>

      <div class="ch-intro-slot mb-sm">
        ${cIntro && (cIntro.welcome_message || cIntro.highlights?.length) ? `
          <div class="welcome-intro-card">
            <div class="toolbar-top" style="margin-bottom:4px">
              <strong style="color:var(--tangerine)">👋 ${escapeHtml(cIntro.heading || "Chapter Introduction / Welcome")}</strong>
              <div class="action-bar no-print">
                <button type="button" class="co-copy-btn ci-edit-btn" title="Modify Chapter Intro">✏️</button>
                <button type="button" class="co-copy-btn ci-del-btn" title="Delete Chapter Intro">🗑️</button>
              </div>
            </div>
            <p style="margin:4px 0;font-size:0.88rem">${escapeHtml(cIntro.welcome_message || "")}</p>
            ${(cIntro.highlights || []).length ? `<ul style="margin:4px 0;padding-left:18px;font-size:0.85rem">${cIntro.highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join("")}</ul>` : ""}
            <div class="ci-edit-form hidden mt-sm no-print">
              <input type="text" class="inline-edit-input ci-head" value="${escapeHtml(cIntro.heading || "")}" placeholder="Chapter Intro Heading"/>
              <textarea class="inline-edit-area ci-msg mt-sm" placeholder="Chapter Welcome / Intro text...">${escapeHtml(cIntro.welcome_message || "")}</textarea>
              <textarea class="inline-edit-area ci-hl mt-sm" placeholder="Highlights (one per line)">${escapeHtml((cIntro.highlights || []).join("\n"))}</textarea>
              <button type="button" class="btn btn-primary btn-sm mt-sm ci-save-btn">Save Chapter Intro</button>
            </div>
          </div>` : `<button type="button" class="btn btn-outline btn-sm add-ci-btn no-print">+ Add Chapter Intro / Welcome</button>`}
      </div>

      <p class="muted">${escapeHtml(u.summary || "")}</p>
      <div class="u-edit-box hidden mb-sm no-print">
        <div class="form-grid-2">
          <input type="text" class="inline-edit-input ue-num" value="${escapeHtml(u.unit_number)}" placeholder="Unit No"/>
          <input type="text" class="inline-edit-input ue-title" value="${escapeHtml(u.unit_title)}" placeholder="Unit Title"/>
        </div>
        <textarea class="inline-edit-area ue-sum mt-sm" placeholder="Unit Summary">${escapeHtml(u.summary || "")}</textarea>
        <button type="button" class="btn btn-primary btn-sm mt-sm ue-save-btn">Save Unit</button>
      </div>

      <div class="mt-sm">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
          <strong style="font-size:0.84rem;color:var(--tangerine)">Concept / Course Outcomes (COs)</strong>
          <button type="button" class="btn btn-outline btn-sm add-co-btn no-print">+ Add CO</button>
        </div>
        <div class="co-rows-box"></div>
        <div class="add-co-inline-form hidden mt-sm no-print">
          <div class="link-input-row">
            <input type="text" class="inline-edit-input new-co-input" placeholder="Enter new Concept/Course Outcome (CO)..."/>
            <button type="button" class="btn btn-primary btn-sm save-new-co-btn">Add</button>
            <button type="button" class="btn btn-outline btn-sm cancel-new-co-btn">Cancel</button>
          </div>
        </div>
      </div>`;

    uCard.querySelector(".ci-edit-btn")?.addEventListener("click", () => uCard.querySelector(".ci-edit-form").classList.toggle("hidden"));
    uCard.querySelector(".ci-del-btn")?.addEventListener("click", () => { u.chapter_intro = null; renderSelectedTextbook(book, isEditableDraft); });
    uCard.querySelector(".ci-save-btn")?.addEventListener("click", () => {
      u.chapter_intro = {
        heading: uCard.querySelector(".ci-head").value.trim() || "Chapter Introduction",
        welcome_message: uCard.querySelector(".ci-msg").value.trim(),
        highlights: uCard.querySelector(".ci-hl").value.split("\n").map((x) => x.trim()).filter(Boolean)
      };
      renderSelectedTextbook(book, isEditableDraft);
    });
    uCard.querySelector(".add-ci-btn")?.addEventListener("click", () => {
      u.chapter_intro = { heading: "Chapter Introduction / Welcome", welcome_message: "Welcome to this chapter.", highlights: [] };
      renderSelectedTextbook(book, isEditableDraft);
    });

    uCard.querySelector(".u-mod-btn").addEventListener("click", () => uCard.querySelector(".u-edit-box").classList.toggle("hidden"));
    uCard.querySelector(".ue-save-btn").addEventListener("click", () => {
      u.unit_number = uCard.querySelector(".ue-num").value.trim() || u.unit_number;
      u.unit_title = uCard.querySelector(".ue-title").value.trim() || u.unit_title;
      u.summary = uCard.querySelector(".ue-sum").value.trim();
      renderSelectedTextbook(book, isEditableDraft);
    });
    uCard.querySelector(".u-del-btn").addEventListener("click", () => {
      if (!confirm(`Delete Unit ${u.unit_number}: ${u.unit_title}?`)) return;
      book.units.splice(uIdx, 1); renderSelectedTextbook(book, isEditableDraft);
    });

    if (!u.cos) u.cos = [];
    const coBox = uCard.querySelector(".co-rows-box");
    const renderCoRows = () => {
      coBox.innerHTML = "";
      u.cos.forEach((txt, oIdx) => {
        const r = document.createElement("div"); r.className = "outcome-edit-row";
        r.innerHTML = `
          <span class="co-row-text" style="flex:1">${escapeHtml(txt)}</span>
          <div class="co-inline-edit hidden no-print" style="flex:1;display:flex;gap:6px;align-items:center">
            <input type="text" class="inline-edit-input co-edit-inp" value="${escapeHtml(txt)}" style="flex:1"/>
            <button type="button" class="btn btn-primary btn-sm co-edit-save">Save</button>
            <button type="button" class="btn btn-outline btn-sm co-edit-cancel">Cancel</button>
          </div>
          <div class="action-bar co-row-actions no-print">
            <button type="button" class="co-copy-btn o-edit" title="Modify CO">✏️</button>
            <button type="button" class="co-copy-btn o-del" title="Delete CO">🗑️</button>
          </div>`;

        const txtSpan = r.querySelector(".co-row-text");
        const editWrap = r.querySelector(".co-inline-edit");
        const actionsWrap = r.querySelector(".co-row-actions");
        const editInp = r.querySelector(".co-edit-inp");

        const commitEdit = () => {
          const next = editInp.value.trim();
          if (next) u.cos[oIdx] = next;
          renderSelectedTextbook(book, isEditableDraft);
        };

        r.querySelector(".o-edit").addEventListener("click", () => {
          txtSpan.classList.add("hidden");
          actionsWrap.classList.add("hidden");
          editWrap.classList.remove("hidden");
          editInp.focus();
          editInp.select();
        });
        r.querySelector(".co-edit-save").addEventListener("click", commitEdit);
        r.querySelector(".co-edit-cancel").addEventListener("click", () => {
          editWrap.classList.add("hidden");
          txtSpan.classList.remove("hidden");
          actionsWrap.classList.remove("hidden");
        });
        editInp.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter") { ev.preventDefault(); commitEdit(); }
          if (ev.key === "Escape") r.querySelector(".co-edit-cancel").click();
        });
        r.querySelector(".o-del").addEventListener("click", () => {
          u.cos.splice(oIdx, 1);
          renderSelectedTextbook(book, isEditableDraft);
        });
        coBox.appendChild(r);
      });
    };
    renderCoRows();

    const addCoForm = uCard.querySelector(".add-co-inline-form");
    const newCoInp = uCard.querySelector(".new-co-input");
    const commitNewCo = () => {
      const val = newCoInp.value.trim();
      if (!val) { newCoInp.focus(); return; }
      u.cos.push(val);
      renderSelectedTextbook(book, isEditableDraft);
    };

    uCard.querySelector(".add-co-btn").addEventListener("click", () => {
      addCoForm.classList.toggle("hidden");
      if (!addCoForm.classList.contains("hidden")) newCoInp.focus();
    });
    uCard.querySelector(".save-new-co-btn").addEventListener("click", commitNewCo);
    uCard.querySelector(".cancel-new-co-btn").addEventListener("click", () => {
      newCoInp.value = "";
      addCoForm.classList.add("hidden");
    });
    newCoInp.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") { ev.preventDefault(); commitNewCo(); }
      if (ev.key === "Escape") uCard.querySelector(".cancel-new-co-btn").click();
    });

    container.appendChild(uCard);
  });
}

function renderTextbooksList() {
  const list = $("#tb-list"); if (!list) return;
  const q = ($("#tb-search")?.value || "").trim().toLowerCase();
  const filtered = state.textbooks.filter((b) => matchesConcerned(b) && (!q || `${b.title} ${b.subject} ${b.authorName}`.toLowerCase().includes(q)));
  if ($("#tb-count-badge")) $("#tb-count-badge").textContent = String(filtered.length);
  list.innerHTML = filtered.length ? "" : `<p class="muted">No textbooks match your active Class & Subject.</p>`;
  filtered.forEach((b) => {
    const totalCos = (b.units || []).reduce((acc, u) => acc + (u.cos?.length || 0), 0), docId = b._docId || b.id;
    const el = document.createElement("div"); el.className = "library-item";
    el.innerHTML = `<div><span class="green-badge">Class ${escapeHtml(b.classLevel)} • ${escapeHtml(b.subject)}</span> <strong style="margin-left:6px">${escapeHtml(b.title)}</strong><div class="muted mt-sm">${b.units.length} Units • ${totalCos} COs • By ${escapeHtml(b.authorName)}${Array.isArray(b.contributors) && b.contributors.length > 1 ? ` (+${b.contributors.length - 1})` : ""}</div></div>
      <div class="library-item-actions"><button type="button" class="icon-btn sm open-btn" title="View">👁️</button><button type="button" class="icon-btn sm link-btn" title="Copy Share Link">🔗</button><button type="button" class="icon-btn sm dl-btn" title="Download">⬇️</button>${state.isAdmin ? `<button type="button" class="icon-btn sm admin-del-btn" style="color:var(--danger)" title="Delete">🗑️</button>` : ""}</div>`;
    el.querySelector(".open-btn").addEventListener("click", () => renderSelectedTextbook(b, false));
    el.querySelector(".link-btn").addEventListener("click", () => copyText(buildShareLink("textbook", docId)).then(() => showToast("Share link copied!")));
    el.querySelector(".dl-btn").addEventListener("click", () => downloadTextbookSummary(b));
    const d = el.querySelector(".admin-del-btn"); if (d) d.addEventListener("click", () => adminDeleteSharedItem("textbooks", docId));
    list.appendChild(el);
  });
}

// ==================== BOOK DROPDOWNS, PICKERS, ACTIVITY & EXAM ====================
function refreshAllBookDropdowns() {
  const matching = state.textbooks.filter(matchesConcerned);
  ["#mp-book-select", "#act-book-select", "#exam-book-select"].forEach((selId) => {
    const sel = $(selId);
    if (!sel) return;
    const prev = sel.value;
    const defaultLabel = selId === "#mp-book-select" ? "-- Manual Topic (No Textbook) --" : "-- Manual Topic --";
    sel.innerHTML = `<option value="">${defaultLabel}</option>`;
    matching.forEach((b) => {
      const opt = document.createElement("option");
      opt.value = b.id;
      opt.textContent = `${b.title} (Class ${b.classLevel} • ${b.subject})`;
      sel.appendChild(opt);
    });
    if (matching.some((b) => b.id === prev)) sel.value = prev;
    else sel.value = "";
  });
  populateMicroPlanUnits();
  renderUnitAndCoPicker("act", $("#act-book-select")?.value || "");
  renderUnitAndCoPicker("exam", $("#exam-book-select")?.value || "");
}

function renderUnitAndCoPicker(prefix, bookId) {
  const box = $(`#${prefix}-unit-co-box`);
  const uList = $(`#${prefix}-units-list`);
  const cList = $(`#${prefix}-cos-list`);
  if (!box || !uList || !cList) return;
  const book = state.textbooks.find((b) => b.id === bookId);
  if (!book || !book.units?.length) {
    box.classList.add("hidden");
    uList.innerHTML = "";
    cList.innerHTML = "";
    return;
  }

  box.classList.remove("hidden");
  uList.innerHTML = "";

  const syncCos = () => {
    const checkedIdxs = Array.from(uList.querySelectorAll(`.${prefix}-unit-cb:checked`)).map((cb) => Number(cb.value));
    const targetUnits = checkedIdxs.length ? checkedIdxs.map((i) => book.units[i]).filter(Boolean) : book.units;
    cList.innerHTML = "";
    targetUnits.forEach((u) => {
      (u.cos || []).forEach((co) => {
        const lbl = document.createElement("label");
        lbl.className = "picker-item";
        lbl.innerHTML = `<input type="checkbox" class="${prefix}-co-cb" value="${escapeHtml(co)}"/><span>${escapeHtml(co)}</span>`;
        cList.appendChild(lbl);
      });
    });
  };

  book.units.forEach((u, idx) => {
    const lbl = document.createElement("label");
    lbl.className = "picker-item";
    lbl.innerHTML = `<input type="checkbox" class="${prefix}-unit-cb" value="${idx}" ${idx === 0 ? "checked" : ""}/><span>Unit ${escapeHtml(u.unit_number)}: ${escapeHtml(u.unit_title)}</span>`;
    lbl.querySelector("input").addEventListener("change", syncCos);
    uList.appendChild(lbl);
  });
  syncCos();
}

function getPickedUnitsAndCos(prefix, bookId) {
  const book = state.textbooks.find((b) => b.id === bookId);
  if (!book) return { book: null, unitLabel: "", selectedCos: [] };
  const unitIdxs = Array.from(document.querySelectorAll(`#${prefix}-units-list .${prefix}-unit-cb:checked`)).map((cb) => Number(cb.value));
  const pickedUnits = unitIdxs.map((i) => book.units[i]).filter(Boolean);
  const unitLabel = pickedUnits.map((u) => `Unit ${u.unit_number}: ${u.unit_title}`).join(", ");
  const selectedCos = Array.from(document.querySelectorAll(`#${prefix}-cos-list .${prefix}-co-cb:checked`)).map((cb) => cb.value);
  return { book, unitLabel, selectedCos };
}

const ACTIVITY_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" },
    objective: { type: "STRING" },
    teacher_instructions: { type: "STRING" },
    student_steps: { type: "ARRAY", items: { type: "STRING" } },
    printable_content: { type: "STRING" },
    answer_key: { type: "STRING" },
    interactive_html: { type: "STRING" }
  },
  required: ["title", "objective", "teacher_instructions", "student_steps", "printable_content", "answer_key", "interactive_html"]
};

async function handleActivitySubmit(e) {
  e.preventDefault();
  const errBox = $("#act-error"); errBox.classList.add("hidden");
  const baseCtx = getActiveContext();
  const type = $("#act-type").value;
  const bookId = $("#act-book-select")?.value || "";
  const { book, unitLabel, selectedCos } = getPickedUnitsAndCos("act", bookId);
  const ctx = {
    classLevel: book?.classLevel || baseCtx.classLevel,
    subject: book?.subject || baseCtx.subject,
    medium: book?.medium || baseCtx.medium
  };
  const topic = $("#act-topic").value.trim() || unitLabel || selectedCos[0] || "";
  const instructions = $("#act-instructions").value.trim();

  if (!topic && !book) {
    errBox.textContent = "Enter a Topic or select a Textbook.";
    errBox.classList.remove("hidden");
    return;
  }

  const btn = $("#act-submit-btn"); btn.disabled = true; btn.textContent = "Generating...";
  try {
    const needsHtml = ["Interactive Game", "Puzzle", "Interactive Simulator", "Image / SVG Diagram"].includes(type);
    const activity = await callBackend({
      taskType: "accurate",
      systemPrompt:
        `Create a classroom ${type} for Class ${ctx.classLevel} ${ctx.subject} (${ctx.medium} medium). ` +
        (needsHtml
          ? "Provide a complete, self-contained HTML5/SVG/JS widget in interactive_html (clean light background, touch-friendly, no external links/CDN)."
          : "Leave interactive_html as empty string \"\" and provide rich printable_content and answer_key."),
      parts: [{
        text: `Type: ${type}\nTopic: ${topic}\n${unitLabel ? `Units: ${unitLabel}\n` : ""}${selectedCos.length ? `COs:\n${selectedCos.join("\n")}\n` : ""}${instructions ? `Instructions: ${instructions}` : ""}`
      }],
      responseSchema: ACTIVITY_SCHEMA,
      onRetryStatus: (msg) => { btn.textContent = msg; }
    });

    const record = {
      id: `act_${Date.now()}`,
      createdAt: new Date().toISOString(),
      meta: { ...ctx, type, topic, bookId: book?.id || "", bookTitle: book?.title || "" },
      unitLabel,
      selectedCos,
      activity,
      authorId: state.user.uid,
      authorName: state.profile.name || state.user.email,
      authorSchool: state.profile.school || ""
    };
    state.isEditingActivity = false;
    renderActivityOutput(record, false);
    showToast("Activity generated!");
  } catch (err) {
    errBox.textContent = err.message; errBox.classList.remove("hidden");
  } finally {
    btn.disabled = false; btn.textContent = "Generate Activity / Worksheet";
  }
}

function renderActivityOutput(record, isShared) {
  if (state.currentActivity?.id !== record?.id) state.isEditingActivity = false;
  state.currentActivity = record;

  const sec = $("#act-output-section"); if (!sec) return;
  sec.classList.remove("hidden");
  const act = record.activity || {};
  if ($("#act-output-title")) $("#act-output-title").textContent = act.title || "Generated Activity";
  if ($("#act-meta-summary")) $("#act-meta-summary").textContent = `Class ${record.meta?.classLevel || "?"} • ${record.meta?.subject || ""} • ${record.meta?.type || ""}`;
  if ($("#act-author-badge")) $("#act-author-badge").textContent = isShared ? `By ${record.authorName || "Teacher"}` : "Draft";
  if ($("#act-edit-btn")) $("#act-edit-btn").textContent = state.isEditingActivity ? "✖ Cancel Edit" : "✏️ Edit";

  const box = $("#act-preview-container");
  if (!box) return;

  if (state.isEditingActivity) {
    box.innerHTML = `
      <div class="field"><label>Activity Title</label><input type="text" id="ae-act-title" class="inline-edit-input" value="${escapeHtml(act.title || "")}"/></div>
      <div class="field mt-sm"><label>Objective</label><textarea id="ae-act-obj" class="inline-edit-area">${escapeHtml(act.objective || "")}</textarea></div>
      <div class="field mt-sm"><label>Teacher Instructions</label><textarea id="ae-act-inst" class="inline-edit-area">${escapeHtml(act.teacher_instructions || "")}</textarea></div>
      <div class="field mt-sm"><label>Student Steps (one per line)</label><textarea id="ae-act-steps" class="inline-edit-area">${escapeHtml((act.student_steps || []).join("\n"))}</textarea></div>
      <div class="field mt-sm"><label>Printable Content</label><textarea id="ae-act-content" class="inline-edit-area" style="min-height:130px">${escapeHtml(act.printable_content || "")}</textarea></div>
      <div class="field mt-sm"><label>Answer Key</label><textarea id="ae-act-key" class="inline-edit-area">${escapeHtml(act.answer_key || "")}</textarea></div>
      ${act.interactive_html ? `<div class="field mt-sm"><label>Interactive HTML / SVG</label><textarea id="ae-act-html" class="inline-edit-area" style="font-family:monospace;font-size:0.8rem">${escapeHtml(act.interactive_html)}</textarea></div>` : ""}
      <div class="action-bar mt-md">
        <button type="button" id="ae-act-save-btn" class="btn btn-primary btn-sm">💾 Save Edits</button>
        <button type="button" id="ae-act-cancel-btn" class="btn btn-outline btn-sm">✖ Cancel</button>
      </div>`;
    $("#ae-act-save-btn").addEventListener("click", () => {
      act.title = $("#ae-act-title").value.trim() || act.title;
      act.objective = $("#ae-act-obj").value.trim();
      act.teacher_instructions = $("#ae-act-inst").value.trim();
      act.student_steps = $("#ae-act-steps").value.split("\n").map((s) => s.trim()).filter(Boolean);
      act.printable_content = $("#ae-act-content").value;
      act.answer_key = $("#ae-act-key").value;
      if ($("#ae-act-html")) act.interactive_html = $("#ae-act-html").value;
      state.isEditingActivity = false;
      renderActivityOutput(record, isShared);
      showToast("Activity updated in-place!");
    });
    $("#ae-act-cancel-btn").addEventListener("click", () => {
      state.isEditingActivity = false;
      renderActivityOutput(record, isShared);
    });
    return;
  }

  const hasW = act.interactive_html && act.interactive_html.trim().length > 20;
  box.innerHTML = `
    <p><strong>Objective:</strong> ${escapeHtml(act.objective || "")}</p>
    <p><strong>Teacher Instructions:</strong> ${escapeHtml(act.teacher_instructions || "")}</p>
    ${(act.student_steps || []).length ? `<div class="lesson-section"><h4>Student Steps</h4><ol>${act.student_steps.map((s) => `<li>${escapeHtml(s)}</li>`).join("")}</ol></div>` : ""}
    <div id="act-sandbox-slot"></div>
    <div class="lesson-section"><h4>Printable Content</h4><pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(act.printable_content || "")}</pre></div>
    <div class="lesson-section"><h4>Answer Key</h4><pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(act.answer_key || "")}</pre></div>`;

  if (hasW) {
    mountInteractiveSandbox($("#act-sandbox-slot"), act.interactive_html, act.title || "Activity", record.meta?.type || "Activity");
  }
  sec.scrollIntoView({ behavior: "smooth" });
}

function renderSharedActivities() {
  const list = $("#shared-act-list"); if (!list) return;
  const q = ($("#shared-act-search")?.value || "").trim().toLowerCase();
  const typeF = $("#shared-act-type")?.value || "all";
  const filtered = state.sharedActivities.filter((a) =>
    matchesConcerned(a.meta) &&
    (typeF === "all" || a.meta?.type === typeF) &&
    (!q || `${a.activity?.title || ""} ${a.meta?.topic || ""} ${a.authorName || ""}`.toLowerCase().includes(q))
  );
  list.innerHTML = filtered.length ? "" : `<p class="muted">No shared activities match your Class &amp; Subject.</p>`;
  filtered.forEach((item) => {
    const docId = item._docId || item.id;
    const el = document.createElement("div"); el.className = "library-item";
    el.innerHTML = `
      <div><span class="tangerine-badge">${escapeHtml(item.meta?.type || "Activity")}</span>
      <strong style="margin-left:6px">${escapeHtml(item.activity?.title || "Activity")}</strong>
      <div class="muted mt-sm">Class ${escapeHtml(item.meta?.classLevel || "?")} • ${escapeHtml(item.meta?.subject || "")} • By ${escapeHtml(item.authorName || "Teacher")}</div></div>
      <div class="library-item-actions">
        <button type="button" class="btn btn-primary btn-sm open-btn">Open</button>
        <button type="button" class="btn btn-outline btn-sm link-shared-btn" title="Copy Share Link">🔗</button>
        <button type="button" class="btn btn-outline btn-sm print-shared-btn">🖨️ Print</button>
        ${state.isAdmin ? `<button type="button" class="btn btn-danger btn-sm admin-del-btn">🗑️</button>` : ""}
      </div>`;
    el.querySelector(".open-btn").addEventListener("click", () => renderActivityOutput(item, true));
    el.querySelector(".link-shared-btn").addEventListener("click", () => copyText(buildShareLink("activity", docId)).then(() => showToast("Share link copied!")));
    el.querySelector(".print-shared-btn").addEventListener("click", () => printPublicOrShowcaseItemA4({ kind: "activity", kindLabel: item.meta?.type || "Activity", title: item.activity?.title || "Activity", meta: item.meta || {}, unitLabel: item.unitLabel || "", authorName: item.authorName || "", authorSchool: item.authorSchool || "", raw: item }));
    const d = el.querySelector(".admin-del-btn"); if (d) d.addEventListener("click", () => adminDeleteSharedItem("shared_activities", docId));
    list.appendChild(el);
  });
}

const QUIZ_SCHEMA = {
  type: "OBJECT",
  properties: {
    questions: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          subject: { type: "STRING" },
          question: { type: "STRING" },
          option_a: { type: "STRING" },
          option_b: { type: "STRING" },
          option_c: { type: "STRING" },
          option_d: { type: "STRING" },
          correct_answer: { type: "STRING" },
          explanation: { type: "STRING" }
        },
        required: ["subject", "question", "option_a", "option_b", "option_c", "option_d", "correct_answer", "explanation"]
      }
    }
  },
  required: ["questions"]
};

const EXAM_PAPER_SCHEMA = {
  type: "OBJECT",
  properties: {
    exam_title: { type: "STRING" },
    time_allowed: { type: "STRING" },
    total_marks: { type: "INTEGER" },
    general_instructions: { type: "ARRAY", items: { type: "STRING" } },
    sections: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          section_name: { type: "STRING" },
          questions: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: { q_no: { type: "STRING" }, question: { type: "STRING" }, marks: { type: "INTEGER" }, answer: { type: "STRING" } },
              required: ["q_no", "question", "marks", "answer"]
            }
          }
        },
        required: ["section_name", "questions"]
      }
    }
  },
  required: ["exam_title", "time_allowed", "total_marks", "general_instructions", "sections"]
};

async function handleExamSubmit(e) {
  e.preventDefault();
  const errBox = $("#exam-error"); errBox.classList.add("hidden");
  const baseCtx = getActiveContext();
  const mode = $("#exam-mode").value;
  const bookId = $("#exam-book-select")?.value || "";
  const { book, unitLabel, selectedCos } = getPickedUnitsAndCos("exam", bookId);
  const ctx = {
    classLevel: book?.classLevel || baseCtx.classLevel,
    subject: book?.subject || baseCtx.subject,
    medium: book?.medium || baseCtx.medium
  };
  const topic = $("#exam-topic").value.trim() || unitLabel || selectedCos[0] || "";
  const notes = $("#exam-notes").value.trim();

  if (!topic && !book) {
    errBox.textContent = "Enter a Topic or select a Textbook.";
    errBox.classList.remove("hidden");
    return;
  }

  const btn = $("#exam-submit-btn"); btn.disabled = true; btn.textContent = "Generating...";
  try {
    let record;
    if (mode === "quiz") {
      const count = Math.min(30, Math.max(5, Number($("#exam-q-count").value) || 10));
      const difficulty = $("#exam-difficulty").value;
      const res = await callBackend({
        taskType: "accurate",
        systemPrompt: `Generate ${count} ${difficulty}-level MCQ questions for Class ${ctx.classLevel} ${ctx.subject} (${ctx.medium} medium). Return correct_answer strictly as "A", "B", "C", or "D".`,
        parts: [{ text: `Topic: ${topic}\n${unitLabel ? `Units: ${unitLabel}\n` : ""}${selectedCos.length ? `COs:\n${selectedCos.join("\n")}\n` : ""}${notes ? `Notes: ${notes}` : ""}` }],
        responseSchema: QUIZ_SCHEMA,
        onRetryStatus: (msg) => { btn.textContent = msg; }
      });
      record = {
        id: `exam_${Date.now()}`,
        mode: "quiz",
        createdAt: new Date().toISOString(),
        meta: { ...ctx, topic, difficulty, bookId: book?.id || "", bookTitle: book?.title || "" },
        unitLabel,
        selectedCos,
        questions: res.questions || [],
        authorId: state.user.uid,
        authorName: state.profile.name || state.user.email,
        authorSchool: state.profile.school || ""
      };
    } else {
      const examTitle = $("#exam-title").value.trim() || "Unit Evaluation";
      const totalMarks = Number($("#exam-marks").value) || 40;
      const timeAllowed = $("#exam-time").value.trim() || "90 Minutes";
      const paper = await callBackend({
        taskType: "accurate",
        systemPrompt: `Generate a structured Question Paper (${examTitle}) for Class ${ctx.classLevel} ${ctx.subject} (${ctx.medium} medium), total ${totalMarks} marks, time ${timeAllowed}, with complete model answers.`,
        parts: [{ text: `Topic: ${topic}\n${unitLabel ? `Units: ${unitLabel}\n` : ""}${selectedCos.length ? `COs:\n${selectedCos.join("\n")}\n` : ""}${notes ? `Blueprint / Notes: ${notes}` : ""}` }],
        responseSchema: EXAM_PAPER_SCHEMA,
        onRetryStatus: (msg) => { btn.textContent = msg; }
      });
      record = {
        id: `exam_${Date.now()}`,
        mode: "exam",
        createdAt: new Date().toISOString(),
        meta: { ...ctx, topic, bookId: book?.id || "", bookTitle: book?.title || "" },
        unitLabel,
        selectedCos,
        paper,
        authorId: state.user.uid,
        authorName: state.profile.name || state.user.email,
        authorSchool: state.profile.school || ""
      };
    }

    state.showAllExamAnswers = false;
    state.examQuizPlaying = false;
    state.isEditingExam = false;
    renderExamOutput(record, false);
    showToast("Assessment generated!");
  } catch (err) {
    errBox.textContent = err.message; errBox.classList.remove("hidden");
  } finally {
    btn.disabled = false; btn.textContent = "Generate Quiz / Exam";
  }
}

function renderExamOutput(record, isShared) {
  if (state.currentExam?.id !== record?.id) {
    state.examQuizPlaying = false;
    state.isEditingExam = false;
  }
  state.currentExam = record;

  const sec = $("#exam-output-section"); if (!sec) return;
  sec.classList.remove("hidden");
  const isQuiz = record.mode === "quiz";
  const title = isQuiz ? `${record.meta?.subject || "Subject"} — ${record.meta?.topic || "Quiz"}` : (record.paper?.exam_title || "Exam Paper");
  if ($("#exam-output-title")) $("#exam-output-title").textContent = title;
  if ($("#exam-meta-summary")) $("#exam-meta-summary").textContent = `Class ${record.meta?.classLevel || "?"} • ${record.meta?.subject || ""} • ${isQuiz ? `${(record.questions || []).length} MCQs` : `${record.paper?.total_marks || ""} Marks`}`;
  if ($("#exam-author-badge")) $("#exam-author-badge").textContent = isShared ? `By ${record.authorName || "Teacher"}` : "Draft";

  $("#exam-play-quiz-btn")?.classList.toggle("hidden", !isQuiz || state.isEditingExam);
  $("#exam-export-csv-btn")?.classList.toggle("hidden", !isQuiz);
  $("#exam-copy-tsv-btn")?.classList.toggle("hidden", !isQuiz);
  if ($("#exam-edit-btn")) $("#exam-edit-btn").textContent = state.isEditingExam ? "✖ Cancel Edit" : "✏️ Edit";

  const box = $("#exam-output-container"); if (!box) return;
  stopQuizRunnerTimer(box);

  if (state.isEditingExam) {
    $("#exam-toggle-answers-btn")?.classList.add("hidden");
    if (isQuiz) {
      const qs = record.questions || [];
      box.innerHTML = qs.map((q, i) => `
        <div class="quiz-card eq-edit-card" data-q-idx="${i}">
          <div class="toolbar-top"><strong>Question ${i + 1}</strong><button type="button" class="btn btn-danger btn-sm eq-del-btn">🗑️ Remove</button></div>
          <textarea class="inline-edit-area eq-q">${escapeHtml(q.question)}</textarea>
          <div class="form-grid-2 mt-sm">
            <input type="text" class="inline-edit-input eq-a" value="${escapeHtml(q.option_a)}" placeholder="Option A"/>
            <input type="text" class="inline-edit-input eq-b" value="${escapeHtml(q.option_b)}" placeholder="Option B"/>
            <input type="text" class="inline-edit-input eq-c" value="${escapeHtml(q.option_c)}" placeholder="Option C"/>
            <input type="text" class="inline-edit-input eq-d" value="${escapeHtml(q.option_d)}" placeholder="Option D"/>
          </div>
          <div class="form-grid-2 mt-sm">
            <select class="inline-edit-input eq-ans">
              ${["A", "B", "C", "D"].map((k) => `<option value="${k}" ${q.correct_answer === k ? "selected" : ""}>Correct: ${k}</option>`).join("")}
            </select>
            <input type="text" class="inline-edit-input eq-exp" value="${escapeHtml(q.explanation || "")}" placeholder="Explanation"/>
          </div>
        </div>`).join("") + `
        <div class="action-bar mt-sm">
          <button type="button" id="eq-add-btn" class="btn btn-outline btn-sm">+ Add Question</button>
          <button type="button" id="eq-save-btn" class="btn btn-primary btn-sm">💾 Save Quiz Edits</button>
          <button type="button" id="eq-cancel-btn" class="btn btn-outline btn-sm">✖ Cancel</button>
        </div>`;

      const collectQuizEdits = () => Array.from(box.querySelectorAll(".eq-edit-card")).map((c, idx) => ({
        subject: qs[idx]?.subject || record.meta?.subject || "General",
        question: c.querySelector(".eq-q").value.trim(),
        option_a: c.querySelector(".eq-a").value.trim(),
        option_b: c.querySelector(".eq-b").value.trim(),
        option_c: c.querySelector(".eq-c").value.trim(),
        option_d: c.querySelector(".eq-d").value.trim(),
        correct_answer: c.querySelector(".eq-ans").value,
        explanation: c.querySelector(".eq-exp").value.trim()
      }));

      box.querySelectorAll(".eq-del-btn").forEach((btn, i) => btn.addEventListener("click", () => {
        const updated = collectQuizEdits(); updated.splice(i, 1); record.questions = updated; renderExamOutput(record, isShared);
      }));
      $("#eq-add-btn").addEventListener("click", () => {
        const updated = collectQuizEdits();
        updated.push({ subject: record.meta?.subject || "General", question: "New Question", option_a: "Option A", option_b: "Option B", option_c: "Option C", option_d: "Option D", correct_answer: "A", explanation: "" });
        record.questions = updated; renderExamOutput(record, isShared);
      });
      $("#eq-save-btn").addEventListener("click", () => {
        record.questions = collectQuizEdits();
        state.isEditingExam = false;
        renderExamOutput(record, isShared);
        showToast("Quiz updated in-place!");
      });
      $("#eq-cancel-btn").addEventListener("click", () => { state.isEditingExam = false; renderExamOutput(record, isShared); });
    } else {
      const p = record.paper || {};
      box.innerHTML = `
        <div class="card">
          <div class="form-grid-2">
            <div class="field"><label>Exam Title</label><input type="text" id="ep-title" class="inline-edit-input" value="${escapeHtml(p.exam_title || "")}"/></div>
            <div class="field"><label>Time Allowed</label><input type="text" id="ep-time" class="inline-edit-input" value="${escapeHtml(p.time_allowed || "")}"/></div>
            <div class="field"><label>Total Marks</label><input type="number" id="ep-marks" class="inline-edit-input" value="${escapeHtml(p.total_marks || 40)}"/></div>
          </div>
          <div class="field mt-sm"><label>General Instructions (one per line)</label><textarea id="ep-inst" class="inline-edit-area">${escapeHtml((p.general_instructions || []).join("\n"))}</textarea></div>
          ${(p.sections || []).map((s, sIdx) => `
            <div class="lesson-section ep-sec-box" data-s-idx="${sIdx}">
              <input type="text" class="inline-edit-input ep-sec-name mb-sm" value="${escapeHtml(s.section_name)}" style="font-weight:700"/>
              ${(s.questions || []).map((q, qIdx) => `
                <div class="unit-card mb-sm ep-q-row">
                  <div class="form-grid-2">
                    <input type="text" class="inline-edit-input ep-qno" value="${escapeHtml(q.q_no)}" placeholder="Q.No"/>
                    <input type="number" class="inline-edit-input ep-qmarks" value="${escapeHtml(q.marks)}" placeholder="Marks"/>
                  </div>
                  <textarea class="inline-edit-area ep-qtext mt-sm" placeholder="Question">${escapeHtml(q.question)}</textarea>
                  <textarea class="inline-edit-area ep-qans mt-sm" placeholder="Model Answer">${escapeHtml(q.answer)}</textarea>
                  <button type="button" class="btn btn-danger btn-sm mt-sm ep-qdel-btn" data-s="${sIdx}" data-q="${qIdx}">🗑️ Remove Question</button>
                </div>`).join("")}
            </div>`).join("")}
          <div class="action-bar mt-md">
            <button type="button" id="ep-save-btn" class="btn btn-primary btn-sm">💾 Save Exam Edits</button>
            <button type="button" id="ep-cancel-btn" class="btn btn-outline btn-sm">✖ Cancel</button>
          </div>
        </div>`;

      const collectPaperEdits = () => ({
        exam_title: $("#ep-title").value.trim() || p.exam_title,
        time_allowed: $("#ep-time").value.trim() || p.time_allowed,
        total_marks: Number($("#ep-marks").value) || p.total_marks,
        general_instructions: $("#ep-inst").value.split("\n").map((x) => x.trim()).filter(Boolean),
        sections: Array.from(box.querySelectorAll(".ep-sec-box")).map((sEl) => ({
          section_name: sEl.querySelector(".ep-sec-name").value.trim(),
          questions: Array.from(sEl.querySelectorAll(".ep-q-row")).map((qEl) => ({
            q_no: qEl.querySelector(".ep-qno").value.trim(),
            marks: Number(qEl.querySelector(".ep-qmarks").value) || 1,
            question: qEl.querySelector(".ep-qtext").value.trim(),
            answer: qEl.querySelector(".ep-qans").value.trim()
          }))
        }))
      });

      box.querySelectorAll(".ep-qdel-btn").forEach((btn) => btn.addEventListener("click", () => {
        const nextPaper = collectPaperEdits();
        nextPaper.sections[Number(btn.dataset.s)].questions.splice(Number(btn.dataset.q), 1);
        record.paper = nextPaper;
        renderExamOutput(record, isShared);
      }));
      $("#ep-save-btn").addEventListener("click", () => {
        record.paper = collectPaperEdits();
        state.isEditingExam = false;
        renderExamOutput(record, isShared);
        showToast("Question Paper updated in-place!");
      });
      $("#ep-cancel-btn").addEventListener("click", () => { state.isEditingExam = false; renderExamOutput(record, isShared); });
    }
    return;
  }

  if (isQuiz && state.examQuizPlaying) {
    if ($("#exam-play-quiz-btn")) $("#exam-play-quiz-btn").textContent = "📋 Exit Quiz";
    $("#exam-toggle-answers-btn")?.classList.add("hidden");
    renderInteractiveQuizRunner(box, record.questions || [], {
      title,
      onExitAndReview: (revealAnswers) => {
        state.examQuizPlaying = false;
        state.showAllExamAnswers = Boolean(revealAnswers);
        renderExamOutput(record, isShared);
      }
    });
    sec.scrollIntoView({ behavior: "smooth" });
    return;
  }

  if ($("#exam-play-quiz-btn")) $("#exam-play-quiz-btn").textContent = "🎮 Play Quiz";
  $("#exam-toggle-answers-btn")?.classList.remove("hidden");

  const show = Boolean(state.showAllExamAnswers);
  if (isQuiz) {
    box.innerHTML = (record.questions || []).map((q, i) => `
      <div class="quiz-card">
        <div class="quiz-q-header"><span class="quiz-q-num">Q${i + 1}</span><div class="quiz-q-text">${escapeHtml(q.question)}</div></div>
        <div class="options-grid">
          <div class="option-item ${show && q.correct_answer === "A" ? "is-correct" : ""}">A. ${escapeHtml(q.option_a)}</div>
          <div class="option-item ${show && q.correct_answer === "B" ? "is-correct" : ""}">B. ${escapeHtml(q.option_b)}</div>
          <div class="option-item ${show && q.correct_answer === "C" ? "is-correct" : ""}">C. ${escapeHtml(q.option_c)}</div>
          <div class="option-item ${show && q.correct_answer === "D" ? "is-correct" : ""}">D. ${escapeHtml(q.option_d)}</div>
        </div>
        <div class="answer-box ${show ? "" : "hidden"}"><strong>Answer: ${escapeHtml(q.correct_answer)}</strong>${q.explanation ? ` — ${escapeHtml(q.explanation)}` : ""}</div>
      </div>`).join("");
  } else {
    const p = record.paper || {};
    box.innerHTML = `
      <div class="card">
        <p><strong>Time:</strong> ${escapeHtml(p.time_allowed || "")} | <strong>Max Marks:</strong> ${escapeHtml(p.total_marks || "")}</p>
        <ul>${(p.general_instructions || []).map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>
        ${(p.sections || []).map((s) => `
          <div class="lesson-section">
            <h4>${escapeHtml(s.section_name)}</h4>
            ${(s.questions || []).map((q) => `
              <p><strong>${escapeHtml(q.q_no)}.</strong> ${escapeHtml(q.question)} <strong>[${escapeHtml(q.marks)}M]</strong></p>
              <div class="answer-box ${show ? "" : "hidden"}">${escapeHtml(q.answer)}</div>
            `).join("")}
          </div>`).join("")}
      </div>`;
  }
  sec.scrollIntoView({ behavior: "smooth" });
}

function renderSharedExams() {
  const list = $("#shared-exam-list"); if (!list) return;
  const q = ($("#shared-exam-search")?.value || "").trim().toLowerCase();
  const modeF = $("#shared-exam-mode")?.value || "all";
  const filtered = state.sharedExams.filter((e) =>
    matchesConcerned(e.meta) &&
    (modeF === "all" || e.mode === modeF) &&
    (!q || `${e.paper?.exam_title || ""} ${e.meta?.topic || ""} ${e.authorName || ""}`.toLowerCase().includes(q))
  );
  list.innerHTML = filtered.length ? "" : `<p class="muted">No shared exams or quizzes match your Class &amp; Subject.</p>`;
  filtered.forEach((item) => {
    const isQ = item.mode === "quiz";
    const title = isQ ? `${item.meta?.subject || "Subject"} — ${item.meta?.topic || "Quiz"}` : (item.paper?.exam_title || "Exam Paper");
    const docId = item._docId || item.id;
    const el = document.createElement("div"); el.className = "library-item";
    el.innerHTML = `
      <div><span class="${isQ ? "green-badge" : "tangerine-badge"}">${isQ ? "MCQ Quiz" : "Exam Paper"}</span>
      <strong style="margin-left:6px">${escapeHtml(title)}</strong>
      <div class="muted mt-sm">Class ${escapeHtml(item.meta?.classLevel || "?")} • ${escapeHtml(item.meta?.subject || "")} • By ${escapeHtml(item.authorName || "Teacher")}</div></div>
      <div class="library-item-actions">
        <button type="button" class="btn btn-primary btn-sm open-btn">Open</button>
        <button type="button" class="btn btn-outline btn-sm link-shared-btn" title="Copy Share Link">🔗</button>
        <button type="button" class="btn btn-outline btn-sm print-shared-btn">🖨️ Print</button>
        ${state.isAdmin ? `<button type="button" class="btn btn-danger btn-sm admin-del-btn">🗑️</button>` : ""}
      </div>`;
    el.querySelector(".open-btn").addEventListener("click", () => { state.showAllExamAnswers = false; state.examQuizPlaying = false; state.isEditingExam = false; renderExamOutput(item, true); });
    el.querySelector(".link-shared-btn").addEventListener("click", () => copyText(buildShareLink("exam", docId)).then(() => showToast("Share link copied!")));
    el.querySelector(".print-shared-btn").addEventListener("click", () => printPublicOrShowcaseItemA4({ kind: "exam", kindLabel: isQ ? "MCQ Quiz" : "Question Paper", title, meta: item.meta || {}, unitLabel: item.unitLabel || "", authorName: item.authorName || "", authorSchool: item.authorSchool || "", raw: item }));
    const d = el.querySelector(".admin-del-btn"); if (d) d.addEventListener("click", () => adminDeleteSharedItem("shared_exams", docId));
    list.appendChild(el);
  });
}

function exportQuizCsv() {
  if (!state.currentExam || state.currentExam.mode !== "quiz") return;
  const esc = (v) => { const s = String(v ?? "").replace(/\r\n/g, "\n").trim(); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const rows = ["subject,question,option_a,option_b,option_c,option_d,correct_answer,image_url"];
  (state.currentExam.questions || []).forEach((q) => {
    rows.push([q.subject, q.question, q.option_a, q.option_b, q.option_c, q.option_d, q.correct_answer, q.image_url || ""].map(esc).join(","));
  });
  const blob = new Blob(["\uFEFF" + rows.join("\r\n")], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "quiz_export.csv"; a.click();
  showToast("CSV exported!");
}

async function copyQuizTsv() {
  if (!state.currentExam || state.currentExam.mode !== "quiz") return;
  const clean = (v) => String(v ?? "").replace(/[\t\r\n]+/g, " ").trim();
  const rows = ["subject\tquestion\toption_a\toption_b\toption_c\toption_d\tcorrect_answer\timage_url"];
  (state.currentExam.questions || []).forEach((q) => {
    rows.push([q.subject, q.question, q.option_a, q.option_b, q.option_c, q.option_d, q.correct_answer, q.image_url || ""].map(clean).join("\t"));
  });
  await copyText(rows.join("\n"));
  showToast("TSV copied for Google Sheets!");
}

// ==================== NAVIGATION & EVENT WIRING ====================
function switchTab(tab) {
  state.activeTab = tab;
  if (tab !== "exam") stopQuizRunnerTimer($("#exam-output-container"));
  $$(".nav-item, .mob-nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  $$(".tab-view").forEach((v) => v.classList.toggle("active", v.id === `view-${tab}`));
  if (tab === "library") { loadSavedItems(); renderLibrarySharedSection(); }
  if (tab === "lesson") refreshGlobalCoLocks();
  if (tab === "textbooks") { renderUploadedTextbooksDirectory(); renderCoCoverageDashboard(); }
  if ((tab === "users" || tab === "approval") && state.isAdmin) loadAdminCollections();
}

function toggleTheme() {
  const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next); localStorage.setItem(THEME_KEY, next);
  const ico = next === "dark" ? "☀️" : "🌙";
  ["#landing-theme-btn", "#desk-theme-btn", "#mob-theme-btn"].forEach((s) => { if ($(s)) $(s).textContent = ico; });
}

function init() {
  if ("serviceWorker" in navigator && window.location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }

  updateInstallButtonsVisibility();
  ["#landing-install-btn", "#desk-install-btn", "#mob-install-btn"].forEach((s) => $(s)?.addEventListener("click", handleInstallClick));
  $("#close-pwa-install-btn")?.addEventListener("click", () => $("#pwa-install-modal")?.classList.add("hidden"));
  $("#pwa-install-ok-btn")?.addEventListener("click", () => $("#pwa-install-modal")?.classList.add("hidden"));
  $("#pwa-install-modal")?.addEventListener("click", (e) => { if (e.target.id === "pwa-install-modal") $("#pwa-install-modal")?.classList.add("hidden"); });

  const savedTheme = localStorage.getItem(THEME_KEY) || "light";
  document.documentElement.setAttribute("data-theme", savedTheme);
  const ico = savedTheme === "dark" ? "☀️" : "🌙";
  ["#landing-theme-btn", "#desk-theme-btn", "#mob-theme-btn"].forEach((s) => { if ($(s)) $(s).textContent = ico; });
  ["#landing-theme-btn", "#desk-theme-btn", "#mob-theme-btn"].forEach((s) => $(s)?.addEventListener("click", toggleTheme));

  initFirebase();

  $("#close-lightbox-btn")?.addEventListener("click", () => { if ($("#lightbox-content")) $("#lightbox-content").innerHTML = ""; $("#media-lightbox-modal")?.classList.add("hidden"); });
  $("#media-lightbox-modal")?.addEventListener("click", (e) => { if (e.target.id === "media-lightbox-modal") { if ($("#lightbox-content")) $("#lightbox-content").innerHTML = ""; $("#media-lightbox-modal")?.classList.add("hidden"); } });

  $$(".role-tab-btn").forEach((btn) => btn.addEventListener("click", () => setHomeRole(btn.dataset.role)));
  setHomeRole("teachers");
  ["#home-filter-class", "#home-filter-medium", "#home-filter-subject"].forEach((s) => $(s)?.addEventListener("change", renderHomeShowcase));
  $("#close-pub-prev-btn")?.addEventListener("click", () => {
    state.publicPreviewQuizPlaying = false;
    stopQuizRunnerTimer($("#pub-prev-body"));
    $("#public-preview-modal")?.classList.add("hidden");
    clearDeepLinkParam();
  });
  $("#public-preview-modal")?.addEventListener("click", (e) => {
    if (e.target.id === "public-preview-modal") {
      state.publicPreviewQuizPlaying = false;
      stopQuizRunnerTimer($("#pub-prev-body"));
      $("#public-preview-modal")?.classList.add("hidden");
      clearDeepLinkParam();
    }
  });
  $("#pub-prev-play-quiz-btn")?.addEventListener("click", () => {
    state.publicPreviewQuizPlaying = !state.publicPreviewQuizPlaying;
    renderPublicPreviewBody();
  });
  $("#pub-prev-answers-btn")?.addEventListener("click", () => {
    state.publicPreviewQuizPlaying = false;
    state.publicPreviewShowAnswers = !state.publicPreviewShowAnswers;
    renderPublicPreviewBody();
  });
  $("#pub-prev-print-mode")?.addEventListener("change", () => {
    state.printMode = $("#pub-prev-print-mode").value;
  });

  $("#open-signin-btn")?.addEventListener("click", openSigninModal);
  $("#close-signin-btn")?.addEventListener("click", () => $("#signin-modal")?.classList.add("hidden"));
  $("#signin-modal")?.addEventListener("click", (e) => { if (e.target.id === "signin-modal") $("#signin-modal")?.classList.add("hidden"); });
  $("#si-toggle-pass-btn")?.addEventListener("click", () => { const inp = $("#si-password"), p = inp.type === "password"; inp.type = p ? "text" : "password"; $("#si-toggle-pass-btn").textContent = p ? "🙈" : "👁️"; });
  $("#signin-form")?.addEventListener("submit", handleSigninEmail);
  $("#si-create-email-btn")?.addEventListener("click", handleCreateEmailLogin);
  $("#si-google-btn")?.addEventListener("click", handleSigninGoogle);

  $("#desk-open-profile-btn")?.addEventListener("click", () => openProfileModal(false));
  $("#mob-open-profile-btn")?.addEventListener("click", () => openProfileModal(false));
  $("#close-profile-btn")?.addEventListener("click", () => $("#profile-modal")?.classList.add("hidden"));
  $("#pf-signout-btn")?.addEventListener("click", () => auth && signOut(auth));
  $("#pf-add-pair-btn")?.addEventListener("click", () => addProfilePairRow("7", ""));
  $("#pf-agree-terms")?.addEventListener("change", () => { if ($("#pf-submit-btn")) $("#pf-submit-btn").disabled = !$("#pf-agree-terms").checked; });
  $("#pf-name")?.addEventListener("input", () => { if (!state.draftPhotoUrl && $("#pf-avatar-fallback")) $("#pf-avatar-fallback").textContent = ($("#pf-name").value.trim()[0] || "T").toUpperCase(); });
  $("#pf-camera-btn")?.addEventListener("click", () => $("#pf-camera-input").click());
  $("#pf-files-btn")?.addEventListener("click", () => $("#pf-files-input").click());
  $("#pf-link-toggle-btn")?.addEventListener("click", () => $("#pf-link-row").classList.toggle("hidden"));
  $("#pf-remove-photo-btn")?.addEventListener("click", () => updateAvatarPreview("", $("#pf-name").value));
  ["#pf-camera-input", "#pf-files-input"].forEach((sel) => $(sel)?.addEventListener("change", async (e) => { const f = e.target.files?.[0]; if (f) try { updateAvatarPreview(await compressAvatarFile(f), $("#pf-name").value); } catch (err) { showToast(err.message); } }));
  $("#pf-apply-link-btn")?.addEventListener("click", () => { const url = $("#pf-photo-link").value.trim(); if (!/^https?:\/\/.+/i.test(url)) { showToast("Enter valid image URL."); return; } updateAvatarPreview(url, $("#pf-name").value); $("#pf-link-row").classList.add("hidden"); });
  $("#profile-form")?.addEventListener("submit", handleProfileSubmit);

  ["#landing-follow-btn", "#desk-follow-btn", "#mob-follow-btn"].forEach((s) => $(s)?.addEventListener("click", handleToggleFollow));
  ["#desk-signout-btn", "#mob-signout-btn"].forEach((s) => $(s)?.addEventListener("click", () => auth && signOut(auth)));
  $$(".nav-item, .mob-nav-btn").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));

  $("#mp-book-select")?.addEventListener("change", populateMicroPlanUnits);
  $("#mp-unit-select")?.addEventListener("change", populateMicroPlanCos);
  $("#lesson-form")?.addEventListener("submit", handleMicroPlanSubmit);
  $("#save-unit-plan-btn")?.addEventListener("click", handleCombineAndSaveUnitPlan);
  $("#unit-plan-print-btn")?.addEventListener("click", () => {
    if (!state.currentUnitPlan) return;
    printPublicOrShowcaseItemA4({ kind: "lesson", kindLabel: "Combined Unit Plan", title: state.currentUnitPlan.title, meta: state.currentUnitPlan.meta, unitLabel: state.currentUnitPlan.unitLabel || "", authorName: state.currentUnitPlan.authorName || "", authorSchool: state.currentUnitPlan.authorSchool || "", raw: state.currentUnitPlan });
  });
  $("#unit-plan-copy-btn")?.addEventListener("click", () => state.currentUnitPlan && copyText($("#unit-plan-body").innerText).then(() => showToast("Unit Plan copied!")));
  $("#unit-plan-wa-btn")?.addEventListener("click", () => state.currentUnitPlan && shareWhatsApp($("#unit-plan-body").innerText));
  $("#unit-plan-save-btn")?.addEventListener("click", () => state.currentUnitPlan && saveToPersonalLibrary("lesson", state.currentUnitPlan.title, state.currentUnitPlan));
  $("#unit-plan-publish-btn")?.addEventListener("click", async () => {
    if (!state.currentUnitPlan) return;
    await submitForApprovalOrPublish({ targetCollection: "shared_lessons", kindLabel: "Unit Plan", title: state.currentUnitPlan.title, payload: state.currentUnitPlan, reason: "New Share" });
  });
  $("#shared-lessons-search")?.addEventListener("input", renderSharedLessons);

  // Level 6 Textbooks & CO Extractor Wiring
  const syncTbUploadUI = () => {
    if (!$("#tb-source-type")) return;
    const isPdf = $("#tb-source-type").value === "pdf";
    $("#tb-pdf-file-wrap")?.classList.toggle("hidden", !isPdf);
    $("#tb-step4-wrap")?.classList.toggle("hidden", !isPdf || state.tbUnitsConfirmed || !state.tbDetectedUnits.length);
    $("#tb-step5-wrap")?.classList.toggle("hidden", !isPdf || !state.tbUnitsConfirmed);
    $("#tb-images-group")?.classList.toggle("hidden", isPdf);
  };
  $("#tb-source-type")?.addEventListener("change", syncTbUploadUI);
  syncTbUploadUI();

  $("#tb-uploaded-search")?.addEventListener("input", renderUploadedTextbooksDirectory);
  $("#tb-goto-coverage-btn")?.addEventListener("click", () => {
    if ($("#co-coverage-details")) $("#co-coverage-details").open = true;
    $("#co-coverage-details")?.scrollIntoView({ behavior: "smooth" });
  });
  $("#tb-goto-shared-btn")?.addEventListener("click", () => {
    if ($("#tb-shared-details")) $("#tb-shared-details").open = true;
    $("#tb-shared-details")?.scrollIntoView({ behavior: "smooth" });
  });

  $("#tb-pdf-file")?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (file) handlePdfFileSelected(file);
  });

  $("#tb-resume-continue-btn")?.addEventListener("click", () => {
    $("#tb-resume-prompt")?.classList.add("hidden");
    const existingDoc = state.tbLoadedPdf?.existingDoc;
    const storedConfirmed =
      (existingDoc?.confirmedUnits?.length ? existingDoc.confirmedUnits : null) ||
      loadConfirmedUnitsCache(state.tbLoadedPdf?.pdfHash)?.confirmedUnits ||
      null;

    if (storedConfirmed && storedConfirmed.length) {
      const extractedUnits = existingDoc?.units || [];
      state.tbConfirmedUnits = sanitizeConfirmedUnits(storedConfirmed);
      const remaining = state.tbConfirmedUnits
        .filter((u) => !isUnitAlreadyExtracted(u, extractedUnits))
        .map((u) => ({ ...u, checked: true, alreadyExtracted: false }));

      state.tbDetectedUnits = remaining;
      state.tbUnitsConfirmed = true;
      $("#tb-step4-wrap")?.classList.add("hidden");
      renderStep5UnitSelector();
      showToast(
        remaining.length
          ? `Loaded ${remaining.length} remaining unit(s) — Step 4 skipped.`
          : "All units in this textbook are already extracted!"
      );
      return;
    }

    if (!state.tbDetectedUnits.length) {
      detectTitleAndUnitsFromPdf();
    } else {
      $("#tb-step4-wrap")?.classList.remove("hidden");
    }
  });

  $("#tb-resume-fresh-btn")?.addEventListener("click", () => {
    $("#tb-resume-prompt")?.classList.add("hidden");
    state.tbExistingBookId = null;
    state.tbMergeTargetId = null;
    if (state.tbLoadedPdf) state.tbLoadedPdf.existingDoc = null;
    if ($("#tb-submit-btn")) $("#tb-submit-btn").disabled = false;
    detectTitleAndUnitsFromPdf();
  });

  $("#tb-reextract-units-btn")?.addEventListener("click", detectTitleAndUnitsFromPdf);

  $("#tb-confirm-units-btn")?.addEventListener("click", () => {
    state.tbUnitsConfirmed = true;
    state.tbConfirmedUnits = sanitizeConfirmedUnits(state.tbDetectedUnits);
    if (state.tbLoadedPdf?.pdfHash) {
      saveConfirmedUnitsCache(state.tbLoadedPdf.pdfHash, $("#tb-title")?.value.trim(), state.tbConfirmedUnits);
    }
    $("#tb-confirm-units-btn").disabled = true;
    $("#tb-reextract-units-btn").disabled = true;
    $$("#tb-detected-units-list input").forEach((inp) => { inp.disabled = true; });
    if ($("#tb-units-verified-badge")) {
      $("#tb-units-verified-badge").textContent = "✓ Confirmed";
      $("#tb-units-verified-badge").className = "green-badge";
    }
    renderStep5UnitSelector();
    showToast("Units & PDF page numbers confirmed! Now select the unit(s) in Step 5.");
  });

  $("#tb-select-all-units-btn")?.addEventListener("click", () => {
    const existingUnits = state.tbLoadedPdf?.existingDoc?.units || [];
    const selectable = state.tbLoadedPdf?.existingDoc
      ? state.tbDetectedUnits.filter((u) => !u.alreadyExtracted && !isUnitAlreadyExtracted(u, existingUnits))
      : state.tbDetectedUnits;
    const allChecked = selectable.length > 0 && selectable.every((u) => u.checked);
    selectable.forEach((u) => { u.checked = !allChecked; });
    renderStep5UnitSelector();
  });

  $$(".tb-note-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const note = (chip.dataset.note || "").trim();
      const area = $("#tb-notes");
      if (area) area.value = area.value.trim() ? `${area.value.trim()}\n${note}` : note;
      chip.classList.add("active");
    });
  });

  $("#tb-verify-checkbox")?.addEventListener("change", () => {
    const ok = $("#tb-verify-checkbox").checked;
    state.tbExtractedVerified = ok;
    if ($("#tb-save-btn")) $("#tb-save-btn").disabled = !ok;
    if ($("#tb-publish-btn")) $("#tb-publish-btn").disabled = !ok;
  });

  $("#tb-edit-meta-btn")?.addEventListener("click", () => {
    const b = state.selectedTextbook;
    if (!b) return;
    const form = $("#tb-edit-meta-form");
    if (!form) return;
    form.classList.toggle("hidden");
    if (!form.classList.contains("hidden")) {
      if ($("#tb-edit-title-inp")) $("#tb-edit-title-inp").value = b.title || "";
      if ($("#tb-edit-class-inp")) $("#tb-edit-class-inp").value = normalizeClassValue(b.classLevel, b.title) || "7";
      if ($("#tb-edit-subject-inp")) $("#tb-edit-subject-inp").value = b.subject || "";
      if ($("#tb-edit-medium-inp")) $("#tb-edit-medium-inp").value = b.medium || "English";
    }
  });

  $("#tb-cancel-meta-btn")?.addEventListener("click", () => {
    $("#tb-edit-meta-form")?.classList.add("hidden");
  });

  $("#tb-save-meta-btn")?.addEventListener("click", async () => {
    const b = state.selectedTextbook;
    if (!b) return;
    const nextTitle = ($("#tb-edit-title-inp")?.value || "").trim() || b.title;
    const nextClass = $("#tb-edit-class-inp")?.value || b.classLevel;
    const nextSubject = ($("#tb-edit-subject-inp")?.value || "").trim() || b.subject;
    const nextMedium = $("#tb-edit-medium-inp")?.value || b.medium;

    b.title = nextTitle;
    b.classLevel = nextClass;
    b.subject = nextSubject;
    b.medium = nextMedium;
    b.updatedAt = new Date().toISOString();

    if ($("#tb-title") && b.isDraft) $("#tb-title").value = nextTitle;
    if ($("#tb-class") && b.isDraft) $("#tb-class").value = nextClass;
    if ($("#tb-subject") && b.isDraft) $("#tb-subject").value = nextSubject;
    if ($("#tb-medium") && b.isDraft) $("#tb-medium").value = nextMedium;

    $("#tb-edit-meta-form")?.classList.add("hidden");

    if (!b.isDraft && b.isPublic && state.isAdmin && db) {
      try {
        const docId = b._docId || b.id;
        await setDoc(doc(db, "textbooks", docId), {
          title: nextTitle,
          classLevel: nextClass,
          subject: nextSubject,
          medium: nextMedium,
          updatedAt: b.updatedAt
        }, { merge: true });
        await loadAllSharedCollections({ refreshStatsAndShowcase: true });
        renderSelectedTextbook(b, false);
        showToast("Shared textbook info updated in cloud!");
        return;
      } catch (err) {
        showToast(`Cloud update failed: ${err.message}`);
      }
    }

    renderSelectedTextbook(b, Boolean(b.isDraft));
    showToast("Book info updated!");
  });

  $("#tb-add-unit-btn")?.addEventListener("click", () => {
    if (!state.selectedTextbook) return;
    const form = $("#tb-add-unit-form");
    if (!form) return;
    form.classList.toggle("hidden");
    if (!form.classList.contains("hidden")) {
      if ($("#tb-new-unit-num")) $("#tb-new-unit-num").value = String((state.selectedTextbook.units?.length || 0) + 1);
      if ($("#tb-new-unit-title")) {
        $("#tb-new-unit-title").value = "";
        $("#tb-new-unit-title").focus();
      }
    }
  });

  $("#tb-cancel-new-unit-btn")?.addEventListener("click", () => {
    $("#tb-add-unit-form")?.classList.add("hidden");
  });

  $("#tb-save-new-unit-btn")?.addEventListener("click", () => {
    if (!state.selectedTextbook) return;
    const uNum = ($("#tb-new-unit-num")?.value || "").trim() || String((state.selectedTextbook.units?.length || 0) + 1);
    const uTitle = ($("#tb-new-unit-title")?.value || "").trim();
    if (!uTitle) { $("#tb-new-unit-title")?.focus(); return; }
    state.selectedTextbook.units.push({
      unit_number: uNum,
      unit_title: uTitle,
      chapter_intro: { heading: "Chapter Introduction", welcome_message: "", highlights: [] },
      summary: "",
      key_concepts: [],
      cos: []
    });
    $("#tb-add-unit-form")?.classList.add("hidden");
    renderSelectedTextbook(state.selectedTextbook, true);
  });

  $("#tb-form")?.addEventListener("submit", handleTextbookSubmit);
  $("#tb-search")?.addEventListener("input", renderTextbooksList);
  $("#tb-download-btn")?.addEventListener("click", () => state.selectedTextbook && downloadTextbookSummary(state.selectedTextbook));

  $("#tb-save-btn")?.addEventListener("click", async () => {
    if (!state.selectedTextbook) return;
    const clean = { ...state.selectedTextbook, isDraft: false };
    const ok = await saveToPersonalLibrary("textbook", clean.title, clean);
    if (ok && state.tbLoadedPdf && clean.pdfHash && state.tbLoadedPdf.pdfHash === clean.pdfHash) {
      state.tbLoadedPdf.existingDoc = clean;
      state.tbExistingBookId = clean.id;
      if (state.tbUnitsConfirmed) renderStep5UnitSelector();
    }
  });

  $("#tb-publish-btn")?.addEventListener("click", async (e) => {
    if (!state.selectedTextbook) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const toPublish = { ...state.selectedTextbook, isDraft: false };
      if (toPublish.mergeTargetId && state.isAdmin) {
        const targetRef = doc(db, "textbooks", toPublish.mergeTargetId);
        const targetSnap = await getDoc(targetRef);
        if (targetSnap.exists()) {
          const existingBook = targetSnap.data();
          const incomingUnits = toPublish.newlyExtractedUnits || toPublish.units || [];
          const mergedUnits = [...(existingBook.units || [])];
          incomingUnits.forEach((nu) => {
            if (!isUnitAlreadyExtracted(nu, mergedUnits)) mergedUnits.push(nu);
          });
          mergedUnits.sort((a, b) => Number(a.unit_number || 0) - Number(b.unit_number || 0));
          const contributors = Array.from(new Set([...(existingBook.contributors || [existingBook.authorName]), toPublish.authorName].filter(Boolean)));
          const mergedBook = {
            ...existingBook,
            hasCloudSource: Boolean(existingBook.hasCloudSource || toPublish.hasCloudSource),
            pdfHash: existingBook.pdfHash || toPublish.pdfHash || "",
            pdfFileName: existingBook.pdfFileName || toPublish.pdfFileName || "",
            pdfFileSize: existingBook.pdfFileSize || toPublish.pdfFileSize || 0,
            confirmedUnits: (existingBook.confirmedUnits?.length ? existingBook.confirmedUnits : toPublish.confirmedUnits) || [],
            units: mergedUnits,
            contributors,
            updatedAt: new Date().toISOString(),
            approvedBy: state.user?.email || "Admin"
          };
          assertFirestoreDocSize(mergedBook, "Merged Textbook");
          await setDoc(targetRef, mergedBook, { merge: true });
          await loadAllSharedCollections({ refreshStatsAndShowcase: true });
          resetTextbookExtractorForm();
          $("#tb-coverage-shared-group")?.scrollIntoView({ behavior: "smooth" });
          showToast(`Merged ${incomingUnits.length} unit(s) into "${existingBook.title}"!`);
          return;
        }
      }

      const status = await submitForApprovalOrPublish({
        targetCollection: "textbooks",
        kindLabel: toPublish.mergeTargetId ? "Textbook Unit Merge" : "Textbook",
        title: toPublish.title,
        payload: toPublish,
        reason: toPublish.mergeTargetId ? "Merge New Units" : "New Share"
      });
      if (status === "published") {
        state.selectedTextbook = { ...toPublish, isPublic: true };
        resetTextbookExtractorForm();
        $("#tb-coverage-shared-group")?.scrollIntoView({ behavior: "smooth" });
      } else if (status === "pending") {
        state.selectedTextbook = toPublish;
        if ($("#tb-detail-meta")) {
          $("#tb-detail-meta").textContent = `${toPublish.medium} • By ${toPublish.authorName} • ${toPublish.units.length} Unit(s) • Pending Admin Approval`;
        }
      }
    } catch (err) {
      showToast(`Share failed: ${err.message}`);
    } finally {
      btn.disabled = !$("#tb-verify-checkbox")?.checked;
    }
  });

  $("#tb-use-lesson-btn")?.addEventListener("click", () => { if (state.selectedTextbook) { $("#mp-book-select").value = state.selectedTextbook.id; populateMicroPlanUnits(); switchTab("lesson"); } });
  $("#tb-use-activity-btn")?.addEventListener("click", () => { if (state.selectedTextbook) { $("#act-book-select").value = state.selectedTextbook.id; renderUnitAndCoPicker("act", state.selectedTextbook.id); switchTab("activity"); } });
  $("#tb-use-exam-btn")?.addEventListener("click", () => { if (state.selectedTextbook) { $("#exam-book-select").value = state.selectedTextbook.id; renderUnitAndCoPicker("exam", state.selectedTextbook.id); switchTab("exam"); } });

  ["act", "exam"].forEach((p) => $(`#${p}-book-select`)?.addEventListener("change", (e) => renderUnitAndCoPicker(p, e.target.value)));

  $("#act-form")?.addEventListener("submit", handleActivitySubmit);
  $("#act-edit-btn")?.addEventListener("click", () => {
    if (!state.currentActivity) return;
    state.isEditingActivity = !state.isEditingActivity;
    renderActivityOutput(state.currentActivity, false);
  });
  $("#act-print-btn")?.addEventListener("click", () => {
    if (!state.currentActivity) return;
    printPublicOrShowcaseItemA4({ kind: "activity", kindLabel: state.currentActivity.meta?.type || "Activity", title: state.currentActivity.activity.title, meta: state.currentActivity.meta, unitLabel: state.currentActivity.unitLabel || "", authorName: state.currentActivity.authorName || "", authorSchool: state.currentActivity.authorSchool || "", raw: state.currentActivity });
  });
  $("#act-copy-btn")?.addEventListener("click", () => state.currentActivity && copyText($("#act-preview-container").innerText).then(() => showToast("Copied!")));
  $("#act-wa-btn")?.addEventListener("click", () => state.currentActivity && shareWhatsApp($("#act-preview-container").innerText));
  $("#act-save-btn")?.addEventListener("click", () => state.currentActivity && saveToPersonalLibrary("activity", state.currentActivity.activity.title, state.currentActivity));
  $("#act-publish-btn")?.addEventListener("click", async () => {
    if (!state.currentActivity) return;
    await submitForApprovalOrPublish({ targetCollection: "shared_activities", kindLabel: state.currentActivity.meta?.type || "Activity", title: state.currentActivity.activity.title, payload: state.currentActivity, reason: "New Share" });
  });
  $("#shared-act-search")?.addEventListener("input", renderSharedActivities);
  $("#shared-act-type")?.addEventListener("change", renderSharedActivities);

  $("#exam-mode")?.addEventListener("change", () => { const isQ = $("#exam-mode").value === "quiz"; $("#exam-quiz-fields")?.classList.toggle("hidden", !isQ); $("#exam-paper-fields")?.classList.toggle("hidden", isQ); });
  $("#exam-form")?.addEventListener("submit", handleExamSubmit);
  $("#exam-play-quiz-btn")?.addEventListener("click", () => {
    if (!state.currentExam || state.currentExam.mode !== "quiz") return;
    state.isEditingExam = false;
    state.examQuizPlaying = !state.examQuizPlaying;
    renderExamOutput(state.currentExam, false);
  });
  $("#exam-edit-btn")?.addEventListener("click", () => {
    if (!state.currentExam) return;
    state.examQuizPlaying = false;
    state.isEditingExam = !state.isEditingExam;
    renderExamOutput(state.currentExam, false);
  });
  $("#exam-toggle-answers-btn")?.addEventListener("click", () => {
    state.examQuizPlaying = false;
    state.isEditingExam = false;
    state.showAllExamAnswers = !state.showAllExamAnswers;
    if (state.currentExam) renderExamOutput(state.currentExam, false);
  });
  $("#exam-export-csv-btn")?.addEventListener("click", exportQuizCsv);
  $("#exam-copy-tsv-btn")?.addEventListener("click", copyQuizTsv);
  $("#exam-print-btn")?.addEventListener("click", () => {
    if (!state.currentExam) return;
    const isQ = state.currentExam.mode === "quiz";
    printPublicOrShowcaseItemA4({ kind: "exam", kindLabel: isQ ? "MCQ Quiz" : "Question Paper", title: isQ ? `${state.currentExam.meta?.subject || "Subject"} — ${state.currentExam.meta?.topic || "Topic"}` : state.currentExam.paper?.exam_title || "Exam", meta: state.currentExam.meta, unitLabel: state.currentExam.unitLabel || "", authorName: state.currentExam.authorName || "", authorSchool: state.currentExam.authorSchool || "", raw: state.currentExam });
  });
  $("#exam-wa-btn")?.addEventListener("click", () => state.currentExam && shareWhatsApp($("#exam-output-container").innerText));
  $("#exam-save-btn")?.addEventListener("click", () => {
    if (!state.currentExam) return;
    const t = state.currentExam.mode === "quiz" ? `${state.currentExam.meta?.subject || "Subject"} — ${state.currentExam.meta?.topic || "Topic"}` : state.currentExam.paper?.exam_title || "Exam";
    saveToPersonalLibrary("exam", t, state.currentExam);
  });
  $("#exam-publish-btn")?.addEventListener("click", async () => {
    if (!state.currentExam) return;
    const t = state.currentExam.mode === "quiz" ? `${state.currentExam.meta?.subject || "Subject"} — ${state.currentExam.meta?.topic || "Topic"}` : state.currentExam.paper?.exam_title || "Exam";
    await submitForApprovalOrPublish({ targetCollection: "shared_exams", kindLabel: state.currentExam.mode === "quiz" ? "MCQ Quiz" : "Exam Paper", title: t, payload: state.currentExam, reason: "New Share" });
  });
  $("#shared-exam-search")?.addEventListener("input", renderSharedExams);
  $("#shared-exam-mode")?.addEventListener("change", renderSharedExams);

  $("#saved-search")?.addEventListener("input", renderSavedList);
  $("#saved-filter")?.addEventListener("change", renderSavedList);
  $("#library-shared-search")?.addEventListener("input", renderLibrarySharedSection);
  $("#library-shared-filter")?.addEventListener("change", renderLibrarySharedSection);

  $("#approval-search")?.addEventListener("input", renderApprovalList);
  $("#users-search")?.addEventListener("input", renderUsersList);
  $("#users-filter")?.addEventListener("change", renderUsersList);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
