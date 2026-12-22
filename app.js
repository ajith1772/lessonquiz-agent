import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  getAuth, onAuthStateChanged, GoogleAuthProvider, signInWithPopup,
  signInWithRedirect, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  getFirestore, collection, doc, getDoc, getDocs, setDoc, deleteDoc, query, orderBy
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

import * as fbCfg from "./firebase-config.js";
const firebaseConfig = fbCfg.firebaseConfig;
const GENERATE_FUNCTION_URL = fbCfg.GENERATE_FUNCTION_URL || "";
const ADMIN_EMAILS = Array.isArray(fbCfg.ADMIN_EMAILS) ? fbCfg.ADMIN_EMAILS : [];

const THEME_KEY = "lessonquiz_theme_v1";
const FOLLOW_KEY = "eduai_followed_v3";

const state = {
  activeTab: "lesson",
  homeRole: "teachers",
  homeCategory: "all",
  user: null,
  isAdmin: false,
  draftPhotoUrl: "",
  profile: {
    name: "", mobile: "", email: "", designation: "", school: "", photoURL: "",
    preferredClass: "7", preferredSubject: "", preferredMedium: "English",
    assignments: [], profileCompleted: false, following: false
  },
  textbooks: [],
  selectedTextbook: null,
  sharedLessons: [],
  sharedActivities: [],
  sharedExams: [],
  savedItems: [],
  mpUsedCoMap: {},
  mpUnitPlans: [],
  currentUnitPlan: null,
  currentActivity: null,
  currentExam: null,
  showAllExamAnswers: false,
  publicPreviewItem: null,
  publicPreviewShowAnswers: false
};

let auth = null;
let db = null;
const audioEngine = new Audio();

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function showToast(msg) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  $("#toast-container").appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

function isUserAdmin(user) {
  const email = (user?.email || "").trim().toLowerCase();
  return Boolean(email && ADMIN_EMAILS.map((e) => e.trim().toLowerCase()).includes(email));
}

// ==================== SIGN IN & PROFILE ====================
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
    if (!auth) throw new Error("Firebase not configured.");
    const { email, password } = validateSigninInputs();
    await signInWithEmailAndPassword(auth, email, password);
    $("#signin-modal").classList.add("hidden");
  } catch (err) { errBox.textContent = err.message; errBox.classList.remove("hidden"); }
}

async function handleCreateEmailLogin() {
  const errBox = $("#si-error"); errBox.classList.add("hidden");
  try {
    if (!auth) throw new Error("Firebase not configured.");
    const { email, password } = validateSigninInputs();
    await createUserWithEmailAndPassword(auth, email, password);
    $("#signin-modal").classList.add("hidden");
    showToast("Email login created! Please complete your profile.");
  } catch (err) { errBox.textContent = err.message; errBox.classList.remove("hidden"); }
}

async function handleSigninGoogle() {
  const errBox = $("#si-error"); errBox.classList.add("hidden");
  if (!auth) { errBox.textContent = "Firebase not configured."; errBox.classList.remove("hidden"); return; }
  const provider = new GoogleAuthProvider();
  try {
    await signInWithPopup(auth, provider);
    $("#signin-modal").classList.add("hidden");
  } catch (err) {
    if (err.code === "auth/popup-blocked") await signInWithRedirect(auth, provider);
    else { errBox.textContent = err.message; errBox.classList.remove("hidden"); }
  }
}

function addProfilePairRow(defaultCls = "7", defaultSubj = "") {
  const container = $("#pf-pairs-container");
  const isFirst = container.children.length === 0;
  const row = document.createElement("div");
  row.className = "pair-row";
  row.innerHTML = `
    <select class="pair-class" required>
      ${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}" ${String(i + 1) === String(defaultCls) ? "selected" : ""}>Class ${i + 1}</option>`).join("")}
    </select>
    <input class="pair-subject" type="text" list="subject-suggestions" value="${escapeHtml(defaultSubj)}" placeholder="Subject" required />
    <button type="button" class="btn btn-danger btn-sm remove-pair-btn ${isFirst ? "hidden" : ""}">✕</button>`;
  row.querySelector(".remove-pair-btn").addEventListener("click", () => row.remove());
  container.appendChild(row);
}

function updateAvatarPreview(photoUrl, nameForInitials) {
  state.draftPhotoUrl = photoUrl || "";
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
  $("#profile-modal-title").textContent = isFirstTime ? "Complete Your Teacher Profile" : "Teacher Profile";
  $("#profile-modal-sub").textContent = isFirstTime ? "Required once on first sign-in before entering the portal." : "Update your photo, details & Classes/Subjects.";
  $("#close-profile-btn").classList.toggle("hidden", isFirstTime);
  $("#pf-submit-btn").textContent = isFirstTime ? "Save Profile & Enter Portal →" : "Save Profile Changes";

  const p = state.profile;
  $("#pf-name").value = p.name || state.user?.displayName || "";
  $("#pf-mobile").value = p.mobile || "";
  $("#pf-email").value = state.user?.email || p.email || "";
  $("#pf-designation").value = p.designation || "";
  $("#pf-school").value = p.school || "";
  $("#pf-medium").value = p.preferredMedium || "English";
  updateAvatarPreview(p.photoURL || state.user?.photoURL || "", $("#pf-name").value);

  const box = $("#pf-pairs-container"); box.innerHTML = "";
  const pairs = Array.isArray(p.assignments) && p.assignments.length ? p.assignments : [{ classLevel: p.preferredClass || "7", subject: p.preferredSubject || "" }];
  pairs.forEach((pair) => addProfilePairRow(pair.classLevel, pair.subject));
  $("#profile-modal").classList.remove("hidden");
}

async function handleProfileSubmit(e) {
  e.preventDefault();
  const errBox = $("#pf-error"); errBox.classList.add("hidden");
  try {
    const name = $("#pf-name").value.trim(), mobile = $("#pf-mobile").value.trim(), email = state.user.email || $("#pf-email").value.trim();
    const designation = $("#pf-designation").value, school = $("#pf-school").value.trim(), preferredMedium = $("#pf-medium").value;
    if (!name) throw new Error("Please enter Full Name.");
    if (!/^\d{10}$/.test(mobile)) throw new Error("Please enter a valid 10-digit Mobile Number.");
    if (!designation) throw new Error("Please select Designation.");
    if (!school) throw new Error("Please enter School.");
    const assignments = $$("#pf-pairs-container .pair-row").map((r) => ({ classLevel: r.querySelector(".pair-class").value, subject: r.querySelector(".pair-subject").value.trim() })).filter((x) => x.subject);
    if (!assignments.length) throw new Error("Add at least one Class & Subject.");

    const updated = {
      ...state.profile, name, mobile, email, designation, school, photoURL: state.draftPhotoUrl || "",
      preferredMedium, assignments, preferredClass: assignments[0].classLevel, preferredSubject: assignments[0].subject,
      profileCompleted: true, updatedAt: new Date().toISOString()
    };
    await setDoc(doc(db, "users", state.user.uid), updated, { merge: true });
    state.profile = updated;
    $("#profile-modal").classList.add("hidden");
    $("#landing-view").classList.add("hidden");
    $("#app-shell").classList.remove("hidden");

    updateUserUI();
    populateTopContextSelectors();
    await Promise.all([loadAllSharedCollections(), loadSavedItems(), loadPortalStatsAndPublicShowcase()]);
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
  $("#landing-follow-text").textContent = following ? "Following" : "Follow";
  $("#desk-follow-text").textContent = following ? "Following" : "Follow";
  if (typeof followersCount === "number") {
    $("#stat-followers").textContent = String(followersCount);
    $("#desk-followers-count").textContent = String(followersCount);
    $("#mob-followers-count").textContent = String(followersCount);
  }
}

async function handleToggleFollow() {
  if (!db) { showToast("Firebase not connected."); return; }
  const currentlyFollowing = isCurrentlyFollowing();
  try {
    const statsRef = doc(db, "portal_stats", "summary");
    const snap = await getDoc(statsRef);
    const currentCount = snap.exists() ? Number(snap.data().followers || 0) : 0;
    if (currentlyFollowing) {
      const next = Math.max(0, currentCount - 1);
      if (snap.exists() && currentCount > 0) await setDoc(statsRef, { followers: next }, { merge: true });
      localStorage.removeItem(FOLLOW_KEY);
      if (state.user) { state.profile.following = false; await setDoc(doc(db, "users", state.user.uid), { following: false }, { merge: true }); }
      updateFollowButtonsUI(next);
      showToast("Unfollowed EDuAI.");
    } else {
      const next = currentCount + 1;
      await setDoc(statsRef, { followers: next }, { merge: true });
      localStorage.setItem(FOLLOW_KEY, "1");
      if (state.user) { state.profile.following = true; await setDoc(doc(db, "users", state.user.uid), { following: true }, { merge: true }); }
      updateFollowButtonsUI(next);
      showToast("Following EDuAI!");
    }
  } catch (err) { showToast(`Follow failed: ${err.message}`); }
}

// ==================== HOME SHOWCASE ====================
function setHomeRole(role) {
  state.homeRole = role;
  state.homeCategory = "all";
  const isTeacher = role === "teachers";
  $$(".role-tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.role === role));
  $("#teacher-auth-bar").classList.toggle("hidden", !isTeacher);
  $("#teachers-quotes-block").classList.toggle("hidden", !isTeacher);
  $("#students-quotes-block").classList.toggle("hidden", isTeacher);
  $("#showcase-title").textContent = isTeacher ? "Teacher Shared Resources" : "Student Practice & Activities";
  renderShowcaseCategoryPills();
  renderHomeShowcase();
}

function renderShowcaseCategoryPills() {
  const pills = state.homeRole === "students"
    ? [{ key: "all", label: "All" }, { key: "textbook", label: "Textbooks & Units" }, { key: "activity", label: "Activity / Worksheet" }, { key: "exam", label: "Exam & Quiz" }]
    : [{ key: "all", label: "All" }, { key: "textbook", label: "Textbooks & Units" }, { key: "lesson", label: "Micro & Unit Plans" }, { key: "activity", label: "Activity / Worksheet" }, { key: "exam", label: "Exam & Quiz" }];

  const box = $("#showcase-category-pills"); box.innerHTML = "";
  pills.forEach((p) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `focus-chip ${state.homeCategory === p.key ? "active" : ""}`;
    btn.textContent = p.label;
    btn.addEventListener("click", () => { state.homeCategory = p.key; renderShowcaseCategoryPills(); renderHomeShowcase(); });
    box.appendChild(btn);
  });
}

function downloadTextbookSummary(book) {
  const lines = [`${book.title} (Class ${book.classLevel} • ${book.subject} • ${book.medium})`, `Uploaded by: ${book.authorName}`, "", book.book_summary || "", ""];
  (book.units || []).forEach((u) => {
    lines.push(`=== Unit ${u.unit_number}: ${u.unit_title} ===`, u.summary || "", "COs:");
    (u.cos || []).forEach((c) => lines.push(`  - ${c}`));
    lines.push("");
  });
  const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/plain;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${book.title.replace(/[^a-z0-9]+/gi, "_")}_Units_COs.txt`;
  a.click();
  showToast("Textbook Units & COs downloaded!");
}

function renderHomeShowcase() {
  const isTeacher = state.homeRole === "teachers";
  const allItems = [];

  state.textbooks.forEach((b) => allItems.push({
    kind: "textbook", kindLabel: "Textbook", title: b.title,
    unitLabel: (b.units || []).map((u) => `U${u.unit_number}: ${u.unit_title}`).slice(0, 3).join(", "),
    meta: { classLevel: b.classLevel, medium: b.medium, subject: b.subject },
    authorName: b.authorName || "Teacher", raw: b
  }));

  if (isTeacher) {
    state.sharedLessons.forEach((l) => allItems.push({
      kind: "lesson", kindLabel: l.isUnitPlan ? "Unit Plan" : "Micro Plan",
      title: l.title || `${l.meta.dayLabel}: ${l.plan?.title || ""}`,
      unitLabel: l.unitLabel || (l.plan?.mapped_units || []).join(", "),
      meta: l.meta, authorName: l.authorName || "Teacher", raw: l
    }));
  }

  state.sharedActivities.forEach((a) => allItems.push({
    kind: "activity", kindLabel: a.meta.type || "Activity", title: a.activity.title,
    unitLabel: a.unitLabel || "", meta: a.meta, authorName: a.authorName || "Teacher", raw: a
  }));

  state.sharedExams.forEach((e) => allItems.push({
    kind: "exam", kindLabel: e.mode === "quiz" ? "MCQ Quiz" : "Exam Paper",
    title: e.mode === "quiz" ? `${e.meta.subject} — ${e.meta.topic}` : e.paper.exam_title,
    unitLabel: e.unitLabel || "", meta: e.meta, authorName: e.authorName || "Teacher", raw: e
  }));

  const sel = $("#home-filter-subject"), prev = sel.value;
  const subjects = Array.from(new Set(allItems.map((x) => (x.meta?.subject || "").trim()).filter(Boolean))).sort();
  sel.innerHTML = `<option value="all">All Subjects</option>`;
  subjects.forEach((s) => { const o = document.createElement("option"); o.value = s; o.textContent = s; sel.appendChild(o); });
  if (subjects.includes(prev)) sel.value = prev;

  const clsF = $("#home-filter-class").value, medF = $("#home-filter-medium").value, subjF = $("#home-filter-subject").value;
  const filtered = allItems.filter((item) => {
    if (state.homeCategory !== "all" && item.kind !== state.homeCategory) return false;
    if (clsF !== "all" && String(item.meta.classLevel) !== clsF) return false;
    if (medF !== "all" && (item.meta.medium || "") !== medF) return false;
    if (subjF !== "all" && (item.meta.subject || "") !== subjF) return false;
    return true;
  });

  const container = $("#home-showcase-list");
  if (!filtered.length) { container.innerHTML = `<div class="showcase-group-card"><p class="muted" style="margin:0">No shared items match these filters yet.</p></div>`; return; }

  const groups = new Map();
  filtered.forEach((item) => {
    const key = `Class ${item.meta.classLevel || "?"} • ${item.meta.medium || "English"} • ${item.meta.subject || "General"}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  });

  container.innerHTML = "";
  groups.forEach((groupItems, groupLabel) => {
    const gc = document.createElement("div"); gc.className = "showcase-group-card";
    gc.innerHTML = `<div class="showcase-group-head"><strong>${escapeHtml(groupLabel)}</strong><span class="green-badge">${groupItems.length} resource${groupItems.length === 1 ? "" : "s"}</span></div><div class="showcase-items-grid"></div>`;
    const grid = gc.querySelector(".showcase-items-grid");
    groupItems.forEach((item) => {
      const card = document.createElement("div"); card.className = "showcase-item-card";
      card.innerHTML = `
        <div>
          <span class="${item.kind === "textbook" || item.kind === "lesson" ? "green-badge" : "tangerine-badge"}">${escapeHtml(item.kindLabel)}</span>
          <div style="font-weight:600;margin-top:6px">${escapeHtml(item.title)}</div>
          ${item.unitLabel ? `<div class="muted" style="font-size:0.78rem;margin-top:3px">📚 ${escapeHtml(item.unitLabel)}</div>` : ""}
          <div class="muted mt-sm">By ${escapeHtml(item.authorName)}</div>
        </div>
        <div class="action-bar">
          <button type="button" class="btn btn-primary btn-sm open-pub-btn" title="Preview">👁️ Preview</button>
          ${item.kind === "textbook" ? `<button type="button" class="btn btn-outline btn-sm dl-pub-btn" title="Download">⬇️ Download</button>` : ""}
        </div>`;
      card.querySelector(".open-pub-btn").addEventListener("click", () => openPublicPreview(item));
      const dl = card.querySelector(".dl-pub-btn");
      if (dl) dl.addEventListener("click", () => downloadTextbookSummary(item.raw));
      grid.appendChild(card);
    });
    container.appendChild(gc);
  });
}

function openPublicPreview(item) {
  state.publicPreviewItem = item;
  state.publicPreviewShowAnswers = false;
  $("#pub-prev-title").textContent = item.title;
  $("#pub-prev-meta").textContent = `Class ${item.meta.classLevel} • ${item.meta.medium} • ${item.meta.subject} • By ${item.authorName}`;
  $("#pub-prev-answers-btn").classList.toggle("hidden", item.kind !== "exam");
  $("#pub-prev-download-btn").classList.toggle("hidden", item.kind !== "textbook");
  $("#pub-prev-download-btn").onclick = () => item.kind === "textbook" && downloadTextbookSummary(item.raw);
  renderPublicPreviewBody();
  $("#public-preview-modal").classList.remove("hidden");
}

function renderPublicPreviewBody() {
  const item = state.publicPreviewItem; if (!item) return;
  const body = $("#pub-prev-body");
  if (item.kind === "textbook") {
    const b = item.raw;
    body.innerHTML = `<p class="muted">${escapeHtml(b.book_summary)}</p>` + (b.units || []).map((u) => `
      <div class="unit-card mb-sm"><h4>Unit ${escapeHtml(u.unit_number)}: ${escapeHtml(u.unit_title)}</h4><p class="muted">${escapeHtml(u.summary)}</p>
      ${(u.cos || []).map((c) => `<span class="co-chip">${escapeHtml(c)}</span>`).join("")}</div>`).join("");
  } else if (item.kind === "lesson") {
    const list = item.raw.isUnitPlan ? (item.raw.microPlans || []) : [item.raw];
    body.innerHTML = list.map((mp, idx) => renderMicroPlanHtml(mp, idx, false)).join("");
    list.forEach((mp, idx) => {
      (mp.plan?.teaching_manual_steps || []).forEach((s, sIdx) => {
        renderCustomMediaPlayersInto(body.querySelector(`#step-players-${idx}-${sIdx}`), s.media || [], `pub-${idx}-${sIdx}`);
      });
    });
  } else if (item.kind === "activity") {
    const act = item.raw.activity, hasW = act.interactive_html && act.interactive_html.trim().length > 20;
    body.innerHTML = `<p><strong>Objective:</strong> ${escapeHtml(act.objective)}</p><div id="pub-sandbox-slot"></div>
      <div class="lesson-section"><h4>Content</h4><pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(act.printable_content)}</pre></div>`;
    if (hasW) {
      $("#pub-sandbox-slot").innerHTML = `<div class="sandbox-wrap no-print"><div class="sandbox-bar"><span>Interactive ${escapeHtml(item.kindLabel)}</span></div><iframe id="pub-iframe" class="sandbox-frame" sandbox="allow-scripts"></iframe></div>`;
      $("#pub-iframe").srcdoc = act.interactive_html;
    }
  } else if (item.kind === "exam") {
    const rec = item.raw, show = state.publicPreviewShowAnswers;
    if (rec.mode === "quiz") {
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
      body.innerHTML = (rec.paper.sections || []).map((s) => `<div class="lesson-section"><h4>${escapeHtml(s.section_name)}</h4>${(s.questions || []).map((q) => `<p><strong>${escapeHtml(q.q_no)}.</strong> ${escapeHtml(q.question)} <strong>[${escapeHtml(q.marks)}M]</strong></p><div class="answer-box ${show ? "" : "hidden"}">${escapeHtml(q.answer)}</div>`).join("")}</div>`).join("");
    }
  }
}

// ==================== FIREBASE INIT ====================
function initFirebase() {
  if (!firebaseConfig?.apiKey || firebaseConfig.apiKey.startsWith("YOUR_")) {
    showToast("Configure docs/firebase-config.js first."); return;
  }
  const app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = getFirestore(app);
  loadPortalStatsAndPublicShowcase();

  onAuthStateChanged(auth, async (user) => {
    if (!user || user.isAnonymous) {
      if (user?.isAnonymous) await signOut(auth);
      state.user = null; state.isAdmin = false;
      $("#profile-modal").classList.add("hidden"); $("#app-shell").classList.add("hidden"); $("#landing-view").classList.remove("hidden");
      loadPortalStatsAndPublicShowcase();
      return;
    }
    state.user = user;
    state.isAdmin = isUserAdmin(user);
    const snap = await getDoc(doc(db, "users", user.uid));
    if (snap.exists()) {
      state.profile = { ...state.profile, ...snap.data() };
    } else {
      state.profile = {
        name: user.displayName || "", mobile: "", email: user.email || "", designation: "", school: "",
        photoURL: user.photoURL || "", preferredClass: "7", preferredSubject: "", preferredMedium: "English",
        assignments: [], profileCompleted: false, following: isCurrentlyFollowing()
      };
    }

    $("#signin-modal").classList.add("hidden");
    if (!state.profile.profileCompleted) {
      $("#app-shell").classList.add("hidden"); $("#landing-view").classList.remove("hidden");
      openProfileModal(true); return;
    }

    $("#profile-modal").classList.add("hidden"); $("#landing-view").classList.add("hidden"); $("#app-shell").classList.remove("hidden");
    updateUserUI();
    populateTopContextSelectors();
    await Promise.all([loadAllSharedCollections(), loadSavedItems(), loadPortalStatsAndPublicShowcase()]);
  });
}

async function loadPortalStatsAndPublicShowcase() {
  if (!db) return;
  try {
    const [statsSnap, books, lessons, acts, exams] = await Promise.all([
      getDoc(doc(db, "portal_stats", "summary")), fetchCollection("textbooks"),
      fetchCollection("shared_lessons"), fetchCollection("shared_activities"), fetchCollection("shared_exams")
    ]);
    state.textbooks = books; state.sharedLessons = lessons; state.sharedActivities = acts; state.sharedExams = exams;
    const followers = statsSnap.exists() ? Number(statsSnap.data().followers || 0) : 0;
    $("#stat-books").textContent = String(books.length);
    $("#stat-lessons").textContent = String(lessons.length);
    $("#stat-activities").textContent = String(acts.length);
    $("#stat-exams").textContent = String(exams.length);
    updateFollowButtonsUI(followers);
    renderHomeShowcase();
  } catch (err) { console.warn("Stats/showcase:", err.message); }
}

function updateUserUI() {
  const name = state.profile.name || state.user?.displayName || "Teacher";
  const sub = [state.profile.designation, state.profile.school].filter(Boolean).join(" • ") || (state.user?.email || "");
  $("#desk-user-name").textContent = name; $("#desk-user-sub").textContent = sub;
  $("#desk-admin-badge").classList.toggle("hidden", !state.isAdmin);
  $("#mob-admin-badge").classList.toggle("hidden", !state.isAdmin);
  $("#admin-preview-bar").classList.toggle("hidden", !state.isAdmin);

  const photo = state.profile.photoURL || "", initial = (name.trim()[0] || "T").toUpperCase();
  if (photo) {
    $("#desk-avatar-img").src = photo; $("#desk-avatar-img").classList.remove("hidden"); $("#desk-avatar-fallback").classList.add("hidden");
    $("#mob-avatar-img").src = photo; $("#mob-avatar-img").classList.remove("hidden"); $("#mob-avatar-fallback").classList.add("hidden");
  } else {
    $("#desk-avatar-img").classList.add("hidden"); $("#desk-avatar-fallback").textContent = initial; $("#desk-avatar-fallback").classList.remove("hidden");
    $("#mob-avatar-img").classList.add("hidden"); $("#mob-avatar-fallback").classList.remove("hidden");
  }
}

// ==================== TOP CONTEXT SELECTORS (PROFILE ONLY) ====================
function populateTopContextSelectors() {
  const medSel = $("#ctx-medium-select");
  medSel.value = state.profile.preferredMedium || "English";

  const csSel = $("#ctx-class-subject-select");
  const pairs = Array.isArray(state.profile.assignments) && state.profile.assignments.length
    ? state.profile.assignments
    : [{ classLevel: state.profile.preferredClass || "7", subject: state.profile.preferredSubject || "General" }];

  csSel.innerHTML = "";
  pairs.forEach((p, idx) => {
    const opt = document.createElement("option");
    opt.value = `${p.classLevel}|||${p.subject}`;
    opt.textContent = `Class ${p.classLevel} • ${p.subject}`;
    if (String(p.classLevel) === String(state.profile.preferredClass) && p.subject === state.profile.preferredSubject) opt.selected = true;
    else if (idx === 0 && !state.profile.preferredSubject) opt.selected = true;
    csSel.appendChild(opt);
  });

  if (csSel.value) {
    const [c, s] = csSel.value.split("|||");
    state.profile.preferredClass = c;
    state.profile.preferredSubject = s;
  }
  refreshAllBookDropdowns();
}

function getActiveContext() {
  return {
    classLevel: state.profile.preferredClass || "7",
    subject: state.profile.preferredSubject || "",
    medium: state.profile.preferredMedium || "English"
  };
}

function matchesConcerned(itemMetaOrBook) {
  const ctx = getActiveContext();
  if (!ctx.classLevel || !ctx.subject) return true;
  const clsMatch = String(itemMetaOrBook.classLevel) === String(ctx.classLevel);
  const uSubj = ctx.subject.trim().toLowerCase(), iSubj = (itemMetaOrBook.subject || "").trim().toLowerCase();
  return clsMatch && (!uSubj || iSubj.includes(uSubj) || uSubj.includes(iSubj));
}

// ==================== SHARED & SAVED ====================
async function fetchCollection(colName) {
  if (!db) return [];
  const snap = await getDocs(query(collection(db, colName), orderBy("createdAt", "desc")));
  const items = []; snap.forEach((d) => items.push({ ...d.data(), _docId: d.id })); return items;
}

async function loadAllSharedCollections() {
  if (!db) return;
  const [books, lessons, acts, exams] = await Promise.all([
    fetchCollection("textbooks"), fetchCollection("shared_lessons"), fetchCollection("shared_activities"), fetchCollection("shared_exams")
  ]);
  state.textbooks = books; state.sharedLessons = lessons; state.sharedActivities = acts; state.sharedExams = exams;
  renderAllLists();
}

function renderAllLists() {
  renderTextbooksList(); refreshAllBookDropdowns();
  renderSharedLessons(); renderSharedActivities(); renderSharedExams(); renderSavedList();
}

async function adminDeleteSharedItem(colName, itemId) {
  if (!state.isAdmin) { showToast("Only Admin can delete shared items."); return; }
  if (!confirm("Admin Delete: Permanently delete this item for all users?")) return;
  try {
    await deleteDoc(doc(db, colName, itemId));
    await Promise.all([loadAllSharedCollections(), loadPortalStatsAndPublicShowcase()]);
    showToast("Deleted by Admin.");
  } catch (err) {
    showToast(`Delete failed: ${err.message}`);
    console.error("Admin delete error:", err);
  }
}

async function loadSavedItems() {
  if (!db || !state.user) return;
  try {
    const snap = await getDocs(query(collection(db, "users", state.user.uid, "saved"), orderBy("savedAt", "desc")));
    const items = []; snap.forEach((d) => items.push(d.data()));
    state.savedItems = items; localStorage.setItem(`lq_saved_${state.user.uid}`, JSON.stringify(items));
    renderSavedList();
    populateMicroPlanCos();
  } catch {
    state.savedItems = JSON.parse(localStorage.getItem(`lq_saved_${state.user.uid}`) || "[]");
    renderSavedList();
    populateMicroPlanCos();
  }
}

async function saveToPersonalLibrary(savedType, title, payload) {
  if (!state.user || !db) return;
  const record = { id: payload.id || `${savedType}_${Date.now()}`, savedType, title, savedAt: new Date().toISOString(), payload };
  await setDoc(doc(db, "users", state.user.uid, "saved", record.id), record);
  await loadSavedItems();
  showToast("Saved!");
}

async function removeSavedItem(id) {
  await deleteDoc(doc(db, "users", state.user.uid, "saved", id));
  await loadSavedItems();
  showToast("Removed from Saved.");
}

function renderSavedList() {
  const count = state.savedItems.length;
  $("#saved-badge-desk").textContent = String(count); $("#saved-count-badge").textContent = `${count} saved`;
  const q = $("#saved-search").value.trim().toLowerCase(), f = $("#saved-filter").value;
  const filtered = state.savedItems.filter((item) => (f === "all" || item.savedType === f) && (!q || item.title.toLowerCase().includes(q)));
  const list = $("#saved-list"); list.innerHTML = filtered.length ? "" : `<p class="muted">No saved items yet.</p>`;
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
      else if (item.savedType === "exam") { state.showAllExamAnswers = false; renderExamOutput(item.payload, true); switchTab("exam"); }
      else if (item.savedType === "textbook") { renderSelectedTextbook(item.payload); switchTab("textbooks"); }
    });
    el.querySelector(".del-btn").addEventListener("click", () => removeSavedItem(item.id));
    list.appendChild(el);
  });
}

// ==================== WORKER GEMINI CALL ====================
function safeParseJson(text) {
  return JSON.parse(String(text || "").trim().replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/i, ""));
}

async function callBackend({ taskType = "accurate", systemPrompt, parts, responseSchema }) {
  if (!auth?.currentUser) throw new Error("Please sign in first.");
  const idToken = await auth.currentUser.getIdToken();
  const res = await fetch(GENERATE_FUNCTION_URL.trim(), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
    body: JSON.stringify({ taskType, systemInstruction: { parts: [{ text: systemPrompt }] }, contents: [{ role: "user", parts }], generationConfig: { temperature: 0.35, responseMimeType: "application/json", responseSchema } })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `Backend error (${res.status})`);
  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!raw) throw new Error("Empty model response.");
  return safeParseJson(raw);
}

// ==================== LEVEL 3: MICRO PLAN & UNIT PLAN + PER-STEP MEDIA ====================
function parseVideoEmbed(url) {
  const u = String(url || "").trim();
  const yt = u.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
  if (yt) return { platform: "youtube", src: `https://www.youtube-nocookie.com/embed/${yt[1]}?controls=0&modestbranding=1&rel=0&iv_load_policy=3&disablekb=1&fs=0&enablejsapi=1` };
  const ig = u.match(/instagram\.com\/(?:reel|p|tv)\/([a-zA-Z0-9_-]+)/);
  if (ig) return { platform: "instagram", src: `https://www.instagram.com/p/${ig[1]}/embed` };
  if (/facebook\.com|fb\.watch/i.test(u)) return { platform: "facebook", src: `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(u)}&show_text=false&autoplay=0` };
  return { platform: "direct", src: u };
}

function renderCustomMediaPlayersInto(box, mediaList, groupId) {
  if (!box) return;
  if (!mediaList || !mediaList.length) { box.classList.add("hidden"); box.innerHTML = ""; return; }
  box.classList.remove("hidden");
  box.innerHTML = "";

  // 1. Videos (Play/Pause ONLY — hides controls, author, logos)
  mediaList.filter((m) => m.kind === "video").forEach((v) => {
    const info = parseVideoEmbed(v.src);
    const wrap = document.createElement("div");
    wrap.className = "clean-video-box";
    if (!v.src) {
      wrap.innerHTML = `<div class="muted" style="color:#fff;padding:12px">Local video file (${escapeHtml(v.desc)}) — attach a Link to play across devices.</div>`;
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
      const frame = wrap.querySelector("iframe"), btn = wrap.querySelector(".video-playpause-btn");
      let playing = false;
      wrap.querySelector(".clean-video-shield").addEventListener("click", () => {
        playing = !playing;
        if (info.platform === "youtube") {
          frame.contentWindow?.postMessage(JSON.stringify({ event: "command", func: playing ? "playVideo" : "pauseVideo", args: [] }), "*");
        } else {
          frame.src = playing ? `${info.src}${info.src.includes("?") ? "&" : "?"}autoplay=1` : info.src;
        }
        btn.textContent = playing ? "⏸" : "▶";
        wrap.classList.toggle("is-playing", playing);
      });
    }
    box.appendChild(wrap);
  });

  // 2. Audio Player (Scroll-to-left small description + Left Prev | Center Play/Pause | Right Next)
  const audios = mediaList.filter((m) => m.kind === "audio");
  if (audios.length) {
    let idx = 0;
    const ap = document.createElement("div");
    ap.className = "custom-audio-box";
    ap.innerHTML = `
      <div class="audio-ticker-wrap"><span class="audio-ticker-text" id="ticker-${groupId}"></span></div>
      <div class="audio-controls-row">
        <button type="button" class="audio-nav-btn prev-a-btn" aria-label="Previous Audio">⏮</button>
        <button type="button" class="audio-main-btn play-a-btn" aria-label="Play or Pause Audio">▶</button>
        <button type="button" class="audio-nav-btn next-a-btn" aria-label="Next Audio">⏭</button>
      </div>`;
    box.appendChild(ap);

    const tickerEl = ap.querySelector(`#ticker-${groupId}`), playBtn = ap.querySelector(".play-a-btn");
    const loadTrack = (newIdx, autoPlay) => {
      idx = (newIdx + audios.length) % audios.length;
      const track = audios[idx];
      tickerEl.textContent = `${track.desc || "Classroom Audio"} (${idx + 1}/${audios.length})`;
      if (!track.src) { showToast("Local audio file not cloud-synced. Use a Link for cross-device playback."); return; }
      audioEngine.src = track.src;
      if (autoPlay) {
        audioEngine.play().catch(() => showToast("Tap Play to start audio."));
        playBtn.textContent = "⏸";
      } else {
        playBtn.textContent = "▶";
      }
    };
    loadTrack(0, false);
    playBtn.addEventListener("click", () => {
      if (!audios[idx]?.src) return;
      if (audioEngine.src !== audios[idx].src) audioEngine.src = audios[idx].src;
      if (audioEngine.paused) { audioEngine.play(); playBtn.textContent = "⏸"; }
      else { audioEngine.pause(); playBtn.textContent = "▶"; }
    });
    ap.querySelector(".prev-a-btn").addEventListener("click", () => loadTrack(idx - 1, true));
    ap.querySelector(".next-a-btn").addEventListener("click", () => loadTrack(idx + 1, true));
  }

  // 3. Images
  const imgs = mediaList.filter((m) => m.kind === "image");
  if (imgs.length) {
    const imgGrid = document.createElement("div");
    imgGrid.className = "showcase-items-grid mt-sm";
    imgs.forEach((im) => {
      if (!im.src) return;
      imgGrid.innerHTML += `<div class="card" style="padding:8px;margin:0"><img src="${escapeHtml(im.src)}" alt="" style="width:100%;border-radius:8px;max-height:220px;object-fit:contain"/><small class="muted">${escapeHtml(im.desc)}</small></div>`;
    });
    box.appendChild(imgGrid);
  }
}

function getCurrentUnitKey() {
  return `${$("#mp-book-select").value || "manual"}_${$("#mp-unit-select").value || "0"}`;
}

function getCompletedMicroPlansAndCos(book, unit) {
  const usedCos = new Set();
  const matchingSavedPlans = [];
  if (!book || !unit) return { usedCos, matchingSavedPlans };

  const unitLabel = `Unit ${unit.unit_number}: ${unit.unit_title}`;
  const key = getCurrentUnitKey();
  (state.mpUsedCoMap[key] || new Set()).forEach((c) => usedCos.add(c));

  state.mpUnitPlans.forEach((mp) => {
    if (mp.meta?.bookId === book.id && mp.unitLabel === unitLabel) {
      (mp.selectedCos || []).forEach((c) => usedCos.add(c));
    }
  });

  state.savedItems.filter((s) => s.savedType === "lesson").forEach((s) => {
    const p = s.payload;
    if (!p) return;
    if (p.isUnitPlan && p.meta?.bookId === book.id && p.unitLabel === unitLabel) {
      (p.microPlans || []).forEach((mp) => {
        (mp.selectedCos || []).forEach((c) => usedCos.add(c));
        matchingSavedPlans.push(mp);
      });
    } else if (p.meta?.bookId === book.id && p.unitLabel === unitLabel) {
      (p.selectedCos || []).forEach((c) => usedCos.add(c));
      matchingSavedPlans.push(p);
    }
  });

  return { usedCos, matchingSavedPlans };
}

function populateMicroPlanUnits() {
  const book = state.textbooks.find((b) => b.id === $("#mp-book-select").value);
  const uGrp = $("#mp-unit-group"), uSel = $("#mp-unit-select");
  if (!book) {
    uGrp.classList.add("hidden"); $("#mp-co-group").classList.add("hidden");
    $("#mp-co-progress").textContent = "Manual Mode";
    $("#mp-topic-suggestions").innerHTML = "";
    $("#mp-resource-suggestions").innerHTML = "";
    updateSaveUnitPlanButton();
    return;
  }
  uGrp.classList.remove("hidden");
  uSel.innerHTML = "";
  (book.units || []).forEach((u, idx) => {
    const o = document.createElement("option");
    o.value = String(idx);
    o.textContent = `Unit ${u.unit_number}: ${u.unit_title}`;
    uSel.appendChild(o);
  });
  populateMicroPlanCos();
}

function getSelectedMicroCos() {
  return $$("#mp-co-list .mp-co-cb:checked").map((cb) => cb.value);
}

function updateCoDrivenFields() {
  const ctx = getActiveContext();
  const book = state.textbooks.find((b) => b.id === $("#mp-book-select").value);
  const unit = book ? book.units[Number($("#mp-unit-select").value)] : null;
  const selectedCos = getSelectedMicroCos();

  if (selectedCos.length) {
    const tags = selectedCos.map((co, i) => {
      const m = co.match(/CO\s*\d+/i);
      if (m) return m[0].replace(/\s+/g, "").toUpperCase();
      const idxInUnit = (unit?.cos || []).indexOf(co);
      return `CO${idxInUnit >= 0 ? idxInUnit + 1 : i + 1}`;
    });
    const firstNum = tags[0].match(/\d+/)?.[0] || "1";
    $("#lesson-day").value = tags.length === 1 ? `Day ${firstNum} • ${tags[0]}` : `Session • ${tags.join(", ")}`;
  }

  const topicInput = $("#lesson-manual-topic");
  const topicBox = $("#mp-topic-suggestions");
  const resBox = $("#mp-resource-suggestions");
  topicBox.innerHTML = "";
  resBox.innerHTML = "";
  if (!selectedCos.length) return;

  const cleanPrimary = selectedCos[0].replace(/^CO\s*\d+\s*[:.\-–]?\s*/i, "").trim();
  topicInput.value = cleanPrimary;

  const suggestions = new Set();
  selectedCos.forEach((co) => {
    const cleaned = co.replace(/^CO\s*\d+\s*[:.\-–]?\s*/i, "").trim();
    if (cleaned) suggestions.add(cleaned);
  });

  if (unit?.key_concepts?.length) {
    const coWords = selectedCos.join(" ").toLowerCase();
    const matched = unit.key_concepts.filter((kc) =>
      kc.toLowerCase().split(/\s+/).some((w) => w.length > 3 && coWords.includes(w))
    );
    (matched.length ? matched : unit.key_concepts).slice(0, 3).forEach((kc) => suggestions.add(kc));
  }

  Array.from(suggestions).slice(0, 4).forEach((text) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "focus-chip";
    btn.textContent = `💡 ${text}`;
    btn.addEventListener("click", () => {
      topicInput.value = text;
      $$("#mp-topic-suggestions .focus-chip").forEach((c) => c.classList.remove("active"));
      btn.classList.add("active");
    });
    topicBox.appendChild(btn);
  });

  // Actionable YouTube & AI Image/Video Generation Guidance Chips
  const shortTopic = cleanPrimary.split(/[.;,]/)[0].slice(0, 55);
  const guideIdeas = [
    {
      label: `🎨 AI Image Prompt: Diagram/Blackboard flowchart for "${shortTopic}" (Class ${ctx.classLevel} ${ctx.subject})`,
      text: `Include labeled blackboard diagram & visual chart for ${shortTopic}`
    },
    {
      label: `🎬 AI Video Prompt: 2-min animated explanation of "${shortTopic}" with visual scenes & key terms`,
      text: `Include 2-min visual animation video script & scene cues for ${shortTopic}`
    },
    {
      label: `▶ YouTube Guide: Search "${shortTopic} Class ${ctx.classLevel} ${ctx.subject} ${ctx.medium} animation"`,
      text: `Find YouTube video explaining ${shortTopic} for Class ${ctx.classLevel}`
    },
    {
      label: `🧪 Hands-on TLM: Flashcards, real specimens & quick activity sheet on "${shortTopic}"`,
      text: `Include flashcards, real specimens & student activity on ${shortTopic}`
    }
  ];

  guideIdeas.forEach((idea) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "focus-chip";
    btn.textContent = idea.label;
    btn.addEventListener("click", () => {
      const inp = $("#lesson-custom-resource");
      inp.value = inp.value.trim() ? `${inp.value.trim()}; ${idea.text}` : idea.text;
      btn.classList.add("active");
    });
    resBox.appendChild(btn);
  });
}

function updateSaveUnitPlanButton() {
  const saveBtn = $("#save-unit-plan-btn");
  if (!saveBtn) return;
  const book = state.textbooks.find((b) => b.id === $("#mp-book-select").value);
  const unit = book ? book.units[Number($("#mp-unit-select").value)] : null;

  if (book && unit) {
    const { usedCos } = getCompletedMicroPlansAndCos(book, unit);
    const totalCos = (unit.cos || []).length;
    const allDone = totalCos > 0 && usedCos.size >= totalCos;
    saveBtn.disabled = !allDone;
    saveBtn.textContent = allDone
      ? "📚 Save Combined Unit Plan"
      : `📚 Save Combined Unit Plan (${usedCos.size}/${totalCos} COs)`;
  } else {
    saveBtn.disabled = state.mpUnitPlans.length === 0;
    saveBtn.textContent = "📚 Save Combined Unit Plan";
  }
}

function populateMicroPlanCos() {
  const book = state.textbooks.find((b) => b.id === $("#mp-book-select").value);
  const cGrp = $("#mp-co-group"), cList = $("#mp-co-list"), prog = $("#mp-co-progress");
  if (!book) { cGrp.classList.add("hidden"); updateSaveUnitPlanButton(); return; }

  const unit = book.units[Number($("#mp-unit-select").value)];
  if (!unit) { cGrp.classList.add("hidden"); updateSaveUnitPlanButton(); return; }

  const { usedCos } = getCompletedMicroPlansAndCos(book, unit);
  const allCos = unit.cos || [];
  const remaining = allCos.filter((co) => !usedCos.has(co));

  cGrp.classList.remove("hidden");
  cList.innerHTML = "";

  if (remaining.length === 0 && allCos.length > 0) {
    cList.innerHTML = `<p class="muted" style="margin:4px 0">All COs in this Unit are generated/saved! Click <strong>Save Combined Unit Plan</strong>.</p>`;
  } else {
    remaining.forEach((co, i) => {
      const row = document.createElement("div");
      row.className = "co-check-row";
      row.innerHTML = `
        <label class="co-check-label">
          <input type="checkbox" class="mp-co-cb" value="${escapeHtml(co)}" ${i === 0 ? "checked" : ""} />
          <span>${escapeHtml(co)}</span>
        </label>
        <button type="button" class="co-copy-btn" title="Copy CO" aria-label="Copy CO">📋</button>`;
      row.querySelector(".mp-co-cb").addEventListener("change", updateCoDrivenFields);
      row.querySelector(".co-copy-btn").addEventListener("click", async () => { await copyText(co); showToast("CO copied!"); });
      cList.appendChild(row);
    });
  }

  prog.textContent = `${usedCos.size}/${allCos.length} COs Done`;
  updateCoDrivenFields();
  updateSaveUnitPlanButton();
}

const MICRO_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" },
    mapped_cos: { type: "ARRAY", items: { type: "STRING" } },
    learning_objectives: { type: "ARRAY", items: { type: "STRING" } },
    warm_up: { type: "OBJECT", properties: { duration_mins: { type: "INTEGER" }, activity: { type: "STRING" } }, required: ["duration_mins", "activity"] },
    teaching_manual_steps: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          step_title: { type: "STRING" },
          duration_mins: { type: "INTEGER" },
          teacher_activity: { type: "STRING" },
          student_activity: { type: "STRING" },
          expected_response: { type: "STRING" },
          blackboard_work: { type: "STRING" },
          tlm_used: { type: "STRING" },
          ai_image_prompt: { type: "STRING" },
          ai_video_prompt: { type: "STRING" },
          youtube_search_query: { type: "STRING" }
        },
        required: [
          "step_title", "duration_mins", "teacher_activity", "student_activity",
          "expected_response", "blackboard_work", "tlm_used",
          "ai_image_prompt", "ai_video_prompt", "youtube_search_query"
        ]
      }
    },
    cwsn_support: { type: "ARRAY", items: { type: "STRING" } },
    exit_ticket: { type: "ARRAY", items: { type: "OBJECT", properties: { question: { type: "STRING" }, answer: { type: "STRING" } }, required: ["question", "answer"] } },
    homework: { type: "STRING" }
  },
  required: ["title", "mapped_cos", "learning_objectives", "warm_up", "teaching_manual_steps", "cwsn_support", "exit_ticket", "homework"]
};

const STEP_SVG_SCHEMA = {
  type: "OBJECT",
  properties: {
    diagram_title: { type: "STRING" },
    svg_markup: { type: "STRING" }
  },
  required: ["diagram_title", "svg_markup"]
};

function getStepBlackboardAndTlm(step) {
  if (step.blackboard_work !== undefined || step.tlm_used !== undefined) {
    return {
      bb: String(step.blackboard_work || "").trim(),
      tlm: String(step.tlm_used || "").trim()
    };
  }
  const raw = String(step.blackboard_or_tlm || "");
  const tlmMatch = raw.match(/TLM\s*Used\s*:\s*([\s\S]*)/i);
  if (tlmMatch) {
    return {
      bb: raw.slice(0, tlmMatch.index).replace(/Blackboard\s*Layout\s*:\s*/i, "").trim(),
      tlm: tlmMatch[1].trim()
    };
  }
  return { bb: raw.trim(), tlm: "" };
}

function normalizeCwsnPoints(cwsn) {
  if (Array.isArray(cwsn)) return cwsn.map((x) => String(x || "").trim()).filter(Boolean);
  return String(cwsn || "")
    .split(/\n|(?<=\.)\s+/)
    .map((x) => x.replace(/^[-•*]\s*/, "").trim())
    .filter(Boolean);
}

async function generateStepSvgDiagram(step) {
  const { bb, tlm } = getStepBlackboardAndTlm(step);
  const res = await callBackend({
    taskType: "accurate",
    systemPrompt:
      "You are an educational diagram illustrator. Generate a crisp, clean, self-contained SVG (<svg viewBox='0 0 800 460' xmlns='http://www.w3.org/2000/svg'>...</svg>) " +
      "expressing the exact Blackboard Layout, Venn diagram, formula, chart, or visual concept described. " +
      "Use high-contrast readable text (font-family='sans-serif'), clean shapes, white background (#ffffff), leaf-green (#2e7d32), and tangerine (#f57c00) accents. " +
      "NO <script> tags, NO external images/fonts, NO overlapping text.",
    parts: [{
      text: `Step: ${step.step_title}\nBlackboard Layout: ${bb}\nTLM Used: ${tlm}\nImage Prompt: ${step.ai_image_prompt}`
    }],
    responseSchema: STEP_SVG_SCHEMA
  });

  const cleanSvg = String(res.svg_markup || "")
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, "")
    .replace(/\son\w+="[^"]*"/gi, "")
    .replace(/\son\w+='[^']*'/gi, "")
    .trim();

  if (!cleanSvg.includes("<svg")) throw new Error("Could not build valid SVG diagram.");
  return {
    id: `m_${Date.now()}`,
    kind: "image",
    desc: res.diagram_title || step.step_title,
    src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cleanSvg)}`,
    isLocalFile: false
  };
}

async function generateMicroPlanForParams({ book, unit, selectedCos, dayLabel, duration, focusTopic, resources }) {
  const ctx = getActiveContext();
  const res = await callBackend({
    taskType: ctx.medium === "English" ? "fast" : "accurate",
    systemPrompt:
      "Create a deeply pedagogical Micro Lesson Plan & Teaching Manual for the selected CO(s). " +
      "For each teaching_manual_step include:\n" +
      "1) teacher_activity, student_activity, and expected_response.\n" +
      "2) blackboard_work: exact Blackboard Layout (columns, Venn diagrams, formulas, tables, key terms).\n" +
      "3) tlm_used: exact TLM Used (visual animation, flashcards, specimens, models).\n" +
      "4) ai_image_prompt: detailed prompt starting with 'Generate an educational diagram/image showing...' expressing the exact Blackboard Layout & concept.\n" +
      "5) ai_video_prompt: detailed prompt starting with 'Create a 2-min visual animation video explaining...' expressing the exact TLM animation & visual scenes.\n" +
      "6) youtube_search_query: concise YouTube search phrase for this step.\n" +
      "For cwsn_support, return an array of 4 to 6 short, simple, point-wise directions (one clear practical action per item) exclusively for CWSN & backward learners.",
    parts: [{
      text: `Class: ${ctx.classLevel}\nSubject: ${ctx.subject}\nMedium: ${ctx.medium}\nDay: ${dayLabel}\nDuration: ${duration} mins\nResources & Content: ${resources}\nTopic: ${focusTopic}\n` +
        (unit ? `\nUnit ${unit.unit_number} (${unit.unit_title}): ${unit.summary}\nTarget CO(s):\n${selectedCos.join("\n")}` : "")
    }],
    responseSchema: MICRO_SCHEMA
  });

  res.teaching_manual_steps = (res.teaching_manual_steps || []).map((s) => ({ ...s, media: s.media || [] }));

  return {
    id: `mp_${Date.now()}`,
    createdAt: new Date().toISOString(),
    isSavedOrShared: false,
    _isEditing: false,
    meta: { ...ctx, dayLabel, duration, resources, topic: focusTopic, bookId: book?.id || "", bookTitle: book?.title || "" },
    unitLabel: unit ? `Unit ${unit.unit_number}: ${unit.unit_title}` : "",
    selectedCos,
    plan: res,
    authorId: state.user.uid,
    authorName: state.profile.name || state.user.email,
    authorSchool: state.profile.school || ""
  };
}

async function handleMicroPlanSubmit(e) {
  e.preventDefault();
  const errBox = $("#lesson-error"); errBox.classList.add("hidden");

  const book = state.textbooks.find((b) => b.id === $("#mp-book-select").value) || null;
  const unit = book ? book.units[Number($("#mp-unit-select").value)] : null;
  const selectedCos = getSelectedMicroCos();
  const focusTopic = $("#lesson-manual-topic").value.trim() || (selectedCos[0] || unit?.unit_title || "");

  if (!book && !focusTopic) { errBox.textContent = "Select a Textbook/CO or enter a Focus Topic."; errBox.classList.remove("hidden"); return; }
  if (book && unit?.cos?.length && !selectedCos.length) { errBox.textContent = "Select at least one CO."; errBox.classList.remove("hidden"); return; }

  const checkedRes = $$('input[name="lesson-resource"]:checked').map((x) => x.value);
  const customRes = $("#lesson-custom-resource").value.trim();
  if (customRes) checkedRes.push(customRes);

  const btn = $("#lesson-submit-btn"); btn.disabled = true; btn.textContent = "Generating Micro Plan...";
  try {
    const mp = await generateMicroPlanForParams({
      book, unit, selectedCos,
      dayLabel: $("#lesson-day").value.trim(),
      duration: Number($("#lesson-duration").value) || 40,
      focusTopic,
      resources: checkedRes.join(", ") || "Blackboard"
    });

    const key = getCurrentUnitKey();
    if (!state.mpUsedCoMap[key]) state.mpUsedCoMap[key] = new Set();
    selectedCos.forEach((c) => state.mpUsedCoMap[key].add(c));

    state.mpUnitPlans.push(mp);
    $("#lesson-custom-resource").value = "";
    populateMicroPlanCos();
    renderMicroPlansWorkspace();
    showToast("Micro Plan ready!");
  } catch (err) {
    errBox.textContent = err.message; errBox.classList.remove("hidden");
  } finally {
    btn.disabled = false; btn.textContent = "Generate Micro Plan";
  }
}

// Hides Content Creation Guide & strips local-only blob URLs when Saving or Sharing
function serializeMediaForCloud(mp) {
  const clone = JSON.parse(JSON.stringify(mp));
  delete clone._isEditing;
  clone.isSavedOrShared = true;
  clone.plan.teaching_manual_steps = (clone.plan.teaching_manual_steps || []).map((s) => {
    const copy = { ...s };
    delete copy.ai_image_prompt;
    delete copy.ai_video_prompt;
    delete copy.youtube_search_query;
    copy.media = (s.media || []).map((m) => (m.isLocalFile ? { ...m, src: "" } : m));
    return copy;
  });
  return clone;
}

function renderMicroPlanHtml(mp, idx, withActions = true) {
  const { meta, plan } = mp;
  const isEditing = Boolean(withActions && mp._isEditing);
  const showGuides = Boolean(withActions && !isEditing && !mp.isSavedOrShared);
  const cwsnPoints = normalizeCwsnPoints(plan.cwsn_support);

  const stepsHtml = (plan.teaching_manual_steps || []).map((s, sIdx) => {
    const { bb, tlm } = getStepBlackboardAndTlm(s);
    const hasGuides = s.ai_image_prompt || s.ai_video_prompt || s.youtube_search_query;

    return `
    <div class="lesson-step-card" data-step-idx="${sIdx}">
      <div class="lesson-section-header">
        ${isEditing
          ? `<input type="text" class="inline-edit-input es-title" value="${escapeHtml(s.step_title)}" style="flex:1"/>
             <input type="number" class="inline-edit-input es-mins" value="${escapeHtml(s.duration_mins)}" style="width:84px"/>`
          : `<strong>Step ${sIdx + 1}: ${escapeHtml(s.step_title)}</strong>
             <span class="tangerine-badge">${escapeHtml(s.duration_mins)}m</span>`
        }
      </div>

      <div class="lesson-step-grid-3">
        <div class="step-col-box">
          <strong>Teacher</strong><br/>
          ${isEditing ? `<textarea class="inline-edit-area es-teacher mt-sm">${escapeHtml(s.teacher_activity)}</textarea>` : escapeHtml(s.teacher_activity)}
        </div>
        <div class="step-col-box">
          <strong>Student</strong><br/>
          ${isEditing ? `<textarea class="inline-edit-area es-student mt-sm">${escapeHtml(s.student_activity)}</textarea>` : escapeHtml(s.student_activity)}
        </div>
        <div class="step-col-box">
          <strong>Response</strong><br/>
          ${isEditing ? `<textarea class="inline-edit-area es-resp mt-sm">${escapeHtml(s.expected_response || "")}</textarea>` : escapeHtml(s.expected_response || "—")}
        </div>
      </div>

      <!-- Neatly Separated Blackboard Work & TLM Used -->
      <div class="tlm-bb-split">
        <div class="bb-subbox">
          <div class="subbox-title">🧑‍🏫 Blackboard Layout</div>
          ${isEditing
            ? `<textarea class="inline-edit-area es-bb">${escapeHtml(bb)}</textarea>`
            : `<div style="white-space:pre-line">${escapeHtml(bb || "—")}</div>`}
        </div>
        <div class="tlm-subbox">
          <div class="subbox-title">🧰 TLM Used</div>
          ${isEditing
            ? `<textarea class="inline-edit-area es-tlm">${escapeHtml(tlm)}</textarea>`
            : `<div style="white-space:pre-line">${escapeHtml(tlm || "—")}</div>`}
        </div>
      </div>

      <div class="step-media-players mt-sm" id="step-players-${idx}-${sIdx}"></div>

      ${showGuides && hasGuides ? `
      <div class="step-guide-box no-print">
        <div class="step-guide-title">🤖 Step ${sIdx + 1} Content Creation Guide (Image / Video / YouTube)</div>
        ${s.ai_image_prompt ? `
        <div class="guide-row">
          <div class="guide-row-head">
            <strong>🖼️ AI Image / Diagram Prompt</strong>
            <div class="action-bar">
              <button type="button" class="btn btn-outline btn-sm copy-img-prompt-btn">📋 Copy Prompt</button>
              <button type="button" class="btn btn-primary btn-sm gen-step-svg-btn">🎨 Generate Diagram</button>
            </div>
          </div>
          <p class="guide-prompt-text">${escapeHtml(s.ai_image_prompt)}</p>
        </div>` : ""}

        ${s.ai_video_prompt ? `
        <div class="guide-row">
          <div class="guide-row-head">
            <strong>🎬 AI Video Animation Prompt</strong>
            <button type="button" class="btn btn-outline btn-sm copy-vid-prompt-btn">📋 Copy Prompt</button>
          </div>
          <p class="guide-prompt-text">${escapeHtml(s.ai_video_prompt)}</p>
        </div>` : ""}

        ${s.youtube_search_query ? `
        <div class="guide-row">
          <div class="guide-row-head">
            <strong>▶ YouTube Search Guide</strong>
            <a class="btn btn-outline btn-sm" href="https://www.youtube.com/results?search_query=${encodeURIComponent(s.youtube_search_query)}" target="_blank" rel="noopener noreferrer">🔍 Search YouTube</a>
          </div>
          <p class="guide-prompt-text">${escapeHtml(s.youtube_search_query)}</p>
        </div>` : ""}
      </div>` : ""}

      ${withActions && !isEditing ? `
      <div class="step-media-attach no-print">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <small style="font-weight:700">📎 Attach Classroom Media (Optional)</small>
          <button type="button" class="btn btn-outline btn-sm toggle-step-media-btn">+ Media</button>
        </div>
        <div class="step-media-form hidden mt-sm">
          <div class="form-grid-2">
            <select class="sm-kind">
              <option value="image">🖼️ Image</option>
              <option value="audio">🎧 Audio (Video → Audio-Only)</option>
              <option value="video">🎬 Video (Play/Pause Only)</option>
            </select>
            <input type="text" class="sm-desc" placeholder="Short description..." />
          </div>
          <div class="action-bar mt-sm">
            <button type="button" class="btn btn-outline btn-sm sm-cam-btn">📷 Camera</button>
            <button type="button" class="btn btn-outline btn-sm sm-file-btn">📁 File</button>
            <button type="button" class="btn btn-outline btn-sm sm-link-btn">🔗 Link (YT/IG/FB)</button>
          </div>
          <input type="file" accept="image/*,video/*" capture="environment" class="sm-cam-inp hidden" />
          <input type="file" accept="image/*,audio/*,video/*" class="sm-file-inp hidden" />
          <div class="link-input-row sm-link-row hidden mt-sm">
            <input type="url" class="sm-url-inp" placeholder="Paste YouTube, Instagram, Facebook, or URL..." />
            <button type="button" class="btn btn-primary btn-sm sm-add-url-btn">Add</button>
          </div>
        </div>
      </div>` : ""}
    </div>`;
  }).join("");

  return `
    <article class="card lesson-document unit-plan-break" data-mp-index="${idx}">
      <div class="toolbar-top">
        <div style="flex:1;min-width:0">
          ${isEditing
            ? `<div class="form-grid-2">
                 <input type="text" class="inline-edit-input mp-edit-day" value="${escapeHtml(meta.dayLabel)}" placeholder="Day Label"/>
                 <input type="text" class="inline-edit-input mp-edit-title" value="${escapeHtml(plan.title)}" placeholder="Micro Plan Title"/>
               </div>`
            : `<h3>${escapeHtml(meta.dayLabel)} — ${escapeHtml(plan.title)}</h3>
               <p class="muted">Class ${escapeHtml(meta.classLevel)} • ${escapeHtml(meta.subject)} • ${escapeHtml(meta.duration)} mins • ${escapeHtml(mp.unitLabel || "Manual")}</p>`
          }
        </div>
        ${withActions ? `<div class="action-bar no-print">
          ${isEditing
            ? `<button type="button" class="btn btn-primary btn-sm mp-save-edit-btn">💾 Save</button>
               <button type="button" class="btn btn-outline btn-sm mp-cancel-edit-btn">✖ Cancel</button>`
            : `<button type="button" class="icon-btn sm mp-edit-btn" title="Edit In-Place" aria-label="Edit">✏️</button>
               <button type="button" class="icon-btn sm mp-regen-btn" title="Regenerate" aria-label="Regenerate">🔄</button>
               <button type="button" class="icon-btn sm mp-save-btn" title="Save" aria-label="Save">🔖</button>
               <button type="button" class="icon-btn sm mp-share-btn" title="Share to All" aria-label="Share">🌐</button>`
          }
        </div>` : ""}
      </div>

      <div class="lesson-section">
        <h4>Target CO(s)</h4>
        ${isEditing
          ? `<textarea class="inline-edit-area mp-edit-cos">${escapeHtml((plan.mapped_cos || mp.selectedCos || []).join("\n"))}</textarea>`
          : `<ul>${(plan.mapped_cos || mp.selectedCos || []).map((c) => `<li>${escapeHtml(c)}</li>`).join("")}</ul>`
        }
      </div>

      <div class="lesson-section">
        <h4>Objectives</h4>
        ${isEditing
          ? `<textarea class="inline-edit-area mp-edit-objs">${escapeHtml((plan.learning_objectives || []).join("\n"))}</textarea>`
          : `<ul>${(plan.learning_objectives || []).map((o) => `<li>${escapeHtml(o)}</li>`).join("")}</ul>`
        }
      </div>

      <div class="lesson-section">
        <div class="lesson-section-header">
          <h4>Warm-Up</h4>
          ${isEditing
            ? `<input type="number" class="inline-edit-input mp-edit-wmins" value="${escapeHtml(plan.warm_up?.duration_mins || 5)}" style="width:84px"/>`
            : `<span class="tangerine-badge">${escapeHtml(plan.warm_up?.duration_mins)}m</span>`
          }
        </div>
        ${isEditing
          ? `<textarea class="inline-edit-area mp-edit-warmup">${escapeHtml(plan.warm_up?.activity || "")}</textarea>`
          : `<p>${escapeHtml(plan.warm_up?.activity)}</p>`
        }
      </div>

      <div class="lesson-section">
        <h4>Teaching Manual Steps</h4>
        ${stepsHtml}
      </div>

      <div class="cwsn-box">
        <h4>♿ CWSN &amp; Backward Students Support</h4>
        ${isEditing
          ? `<textarea class="inline-edit-area mp-edit-cwsn" placeholder="One simple direction per line...">${escapeHtml(cwsnPoints.join("\n"))}</textarea>`
          : `<ul class="cwsn-points-list">${cwsnPoints.map((pt) => `<li>${escapeHtml(pt)}</li>`).join("")}</ul>`
        }
      </div>

      <div class="lesson-section">
        <h4>Exit Ticket</h4>
        ${isEditing
          ? `<textarea class="inline-edit-area mp-edit-exit" placeholder="Question | Answer per line">${escapeHtml((plan.exit_ticket || []).map((q) => `${q.question} | ${q.answer}`).join("\n"))}</textarea>`
          : `<ol>${(plan.exit_ticket || []).map((q) => `<li>${escapeHtml(q.question)} <span class="muted">(${escapeHtml(q.answer)})</span></li>`).join("")}</ol>`
        }
      </div>

      <div class="homework-box">
        <h4>🏠 Follow-Up / Homework</h4>
        ${isEditing
          ? `<textarea class="inline-edit-area mp-edit-hw">${escapeHtml(plan.homework || "")}</textarea>`
          : `<p style="margin:0">${escapeHtml(plan.homework)}</p>`
        }
      </div>

      ${isEditing ? `
      <div class="action-bar mt-md no-print">
        <button type="button" class="btn btn-primary btn-sm mp-save-edit-bottom-btn">💾 Save In-Place Edits</button>
        <button type="button" class="btn btn-outline btn-sm mp-cancel-edit-bottom-btn">✖ Cancel</button>
      </div>` : ""}
    </article>`;
}

function renderMicroPlansWorkspace() {
  const ws = $("#mp-unit-workspace");
  if (!state.mpUnitPlans.length) { ws.classList.add("hidden"); updateSaveUnitPlanButton(); return; }
  ws.classList.remove("hidden");
  $("#mp-unit-progress-badge").textContent = `${state.mpUnitPlans.length} Micro Plan${state.mpUnitPlans.length === 1 ? "" : "s"}`;
  updateSaveUnitPlanButton();

  const list = $("#mp-microplans-list");
  list.innerHTML = state.mpUnitPlans.map((mp, idx) => renderMicroPlanHtml(mp, idx, true)).join("");

  list.querySelectorAll("article[data-mp-index]").forEach((card) => {
    const idx = Number(card.dataset.mpIndex);
    const mp = state.mpUnitPlans[idx];

    card.querySelectorAll(".lesson-step-card[data-step-idx]").forEach((stepEl) => {
      const sIdx = Number(stepEl.dataset.stepIdx);
      const step = mp.plan.teaching_manual_steps[sIdx];
      renderCustomMediaPlayersInto(stepEl.querySelector(`#step-players-${idx}-${sIdx}`), step.media || [], `${idx}-${sIdx}`);

      stepEl.querySelector(".copy-img-prompt-btn")?.addEventListener("click", () =>
        copyText(step.ai_image_prompt).then(() => showToast("AI Image Prompt copied!"))
      );
      stepEl.querySelector(".copy-vid-prompt-btn")?.addEventListener("click", () =>
        copyText(step.ai_video_prompt).then(() => showToast("AI Video Prompt copied!"))
      );
      stepEl.querySelector(".gen-step-svg-btn")?.addEventListener("click", async (e) => {
        const b = e.currentTarget;
        b.disabled = true; b.textContent = "⏳ Drawing...";
        try {
          const svgMedia = await generateStepSvgDiagram(step);
          if (!step.media) step.media = [];
          step.media.push(svgMedia);
          renderMicroPlansWorkspace();
          showToast(`Diagram generated & attached to Step ${sIdx + 1}!`);
        } catch (err) {
          showToast(err.message);
          b.disabled = false; b.textContent = "🎨 Generate Diagram";
        }
      });

      const toggleMediaBtn = stepEl.querySelector(".toggle-step-media-btn");
      if (toggleMediaBtn) {
        const formBox = stepEl.querySelector(".step-media-form");
        toggleMediaBtn.addEventListener("click", () => formBox.classList.toggle("hidden"));
        stepEl.querySelector(".sm-cam-btn").addEventListener("click", () => stepEl.querySelector(".sm-cam-inp").click());
        stepEl.querySelector(".sm-file-btn").addEventListener("click", () => stepEl.querySelector(".sm-file-inp").click());
        stepEl.querySelector(".sm-link-btn").addEventListener("click", () => stepEl.querySelector(".sm-link-row").classList.toggle("hidden"));

        const addStepMedia = async (file) => {
          const kind = stepEl.querySelector(".sm-kind").value;
          const desc = stepEl.querySelector(".sm-desc").value.trim() || file.name;
          if (!step.media) step.media = [];
          if (kind === "image") {
            const part = await compressImageFileToPart(file, 850);
            step.media.push({ id: `m_${Date.now()}`, kind: "image", desc, src: `data:image/jpeg;base64,${part.inlineData.data}`, isLocalFile: false });
          } else {
            const objUrl = URL.createObjectURL(file);
            const note = kind === "audio" && file.type.startsWith("video/") ? `${desc} (Audio-only from video)` : desc;
            step.media.push({ id: `m_${Date.now()}`, kind, desc: note, src: objUrl, isLocalFile: true });
          }
          renderMicroPlansWorkspace();
          showToast(`Attached ${kind} to Step ${sIdx + 1}!`);
        };

        stepEl.querySelector(".sm-cam-inp").addEventListener("change", (e) => e.target.files?.[0] && addStepMedia(e.target.files[0]));
        stepEl.querySelector(".sm-file-inp").addEventListener("change", (e) => e.target.files?.[0] && addStepMedia(e.target.files[0]));
        stepEl.querySelector(".sm-add-url-btn").addEventListener("click", () => {
          const url = stepEl.querySelector(".sm-url-inp").value.trim();
          if (!/^https?:\/\/.+/i.test(url)) { showToast("Enter valid http/https link."); return; }
          if (!step.media) step.media = [];
          step.media.push({
            id: `m_${Date.now()}`, kind: stepEl.querySelector(".sm-kind").value,
            desc: stepEl.querySelector(".sm-desc").value.trim() || url, src: url, isLocalFile: false
          });
          renderMicroPlansWorkspace();
          showToast(`Media link attached to Step ${sIdx + 1}!`);
        });
      }
    });

    // In-Place Edit Toggle, Save & Cancel
    const saveInPlaceEdits = () => {
      mp.meta.dayLabel = card.querySelector(".mp-edit-day").value.trim() || mp.meta.dayLabel;
      mp.plan.title = card.querySelector(".mp-edit-title").value.trim() || mp.plan.title;
      mp.plan.mapped_cos = card.querySelector(".mp-edit-cos").value.split("\n").map((s) => s.trim()).filter(Boolean);
      mp.plan.learning_objectives = card.querySelector(".mp-edit-objs").value.split("\n").map((s) => s.trim()).filter(Boolean);
      mp.plan.warm_up = {
        duration_mins: Number(card.querySelector(".mp-edit-wmins").value) || 5,
        activity: card.querySelector(".mp-edit-warmup").value.trim()
      };
      card.querySelectorAll(".lesson-step-card[data-step-idx]").forEach((stepEl) => {
        const sIdx = Number(stepEl.dataset.stepIdx), target = mp.plan.teaching_manual_steps[sIdx];
        if (!target) return;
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
      mp.plan.exit_ticket = card.querySelector(".mp-edit-exit").value.split("\n").filter((l) => l.trim()).map((l) => {
        const [q, a] = l.split("|");
        return { question: (q || "").trim(), answer: (a || "").trim() };
      });
      mp.plan.homework = card.querySelector(".mp-edit-hw").value.trim();
      mp._isEditing = false;
      renderMicroPlansWorkspace();
      showToast("Micro Plan updated in-place!");
    };

    card.querySelector(".mp-edit-btn")?.addEventListener("click", () => { mp._isEditing = true; renderMicroPlansWorkspace(); });
    card.querySelector(".mp-save-edit-btn")?.addEventListener("click", saveInPlaceEdits);
    card.querySelector(".mp-save-edit-bottom-btn")?.addEventListener("click", saveInPlaceEdits);
    card.querySelector(".mp-cancel-edit-btn")?.addEventListener("click", () => { mp._isEditing = false; renderMicroPlansWorkspace(); });
    card.querySelector(".mp-cancel-edit-bottom-btn")?.addEventListener("click", () => { mp._isEditing = false; renderMicroPlansWorkspace(); });

    card.querySelector(".mp-regen-btn")?.addEventListener("click", async () => {
      const btn = card.querySelector(".mp-regen-btn");
      btn.disabled = true; btn.textContent = "⏳";
      try {
        const book = state.textbooks.find((b) => b.id === mp.meta.bookId) || null;
        const unit = book?.units?.find((u) => `Unit ${u.unit_number}: ${u.unit_title}` === mp.unitLabel) || null;
        const regen = await generateMicroPlanForParams({
          book, unit, selectedCos: mp.selectedCos, dayLabel: mp.meta.dayLabel, duration: mp.meta.duration,
          focusTopic: mp.meta.topic, resources: mp.meta.resources
        });
        state.mpUnitPlans[idx] = regen;
        renderMicroPlansWorkspace();
        showToast("Micro Plan regenerated!");
      } catch (err) { showToast(err.message); btn.disabled = false; btn.textContent = "🔄"; }
    });

    card.querySelector(".mp-save-btn")?.addEventListener("click", () => {
      saveToPersonalLibrary("lesson", `${mp.meta.dayLabel}: ${mp.plan.title}`, serializeMediaForCloud(mp));
    });

    card.querySelector(".mp-share-btn")?.addEventListener("click", async () => {
      const payload = serializeMediaForCloud(mp);
      await setDoc(doc(db, "shared_lessons", payload.id), payload);
      await Promise.all([loadAllSharedCollections(), loadPortalStatsAndPublicShowcase()]);
      showToast("Micro Plan shared for all users (Content Guide hidden)!");
    });
  });
}

function handleCombineAndSaveUnitPlan() {
  const book = state.textbooks.find((b) => b.id === $("#mp-book-select").value);
  const unit = book ? book.units[Number($("#mp-unit-select").value)] : null;
  const { matchingSavedPlans } = getCompletedMicroPlansAndCos(book, unit);

  const mergedMap = new Map();
  matchingSavedPlans.forEach((p) => mergedMap.set(p.id, p));
  state.mpUnitPlans.forEach((p) => mergedMap.set(p.id, p));
  const combinedPlans = Array.from(mergedMap.values());

  if (!combinedPlans.length) { showToast("Generate Micro Plans first."); return; }
  const first = combinedPlans[0];
  const unitTitle = first.unitLabel || first.meta.topic || "Complete Unit Plan";
  const combined = {
    id: `unitplan_${Date.now()}`,
    isUnitPlan: true,
    createdAt: new Date().toISOString(),
    title: `Unit Plan: ${unitTitle}`,
    unitLabel: unitTitle,
    meta: { ...first.meta, dayLabel: `${combinedPlans.length} Micro Plans` },
    microPlans: combinedPlans.map(serializeMediaForCloud),
    authorId: state.user.uid,
    authorName: state.profile.name || state.user.email,
    authorSchool: state.profile.school || ""
  };
  renderCombinedUnitPlan(combined, false);
  saveToPersonalLibrary("lesson", combined.title, combined);
}

function renderCombinedUnitPlan(unitPlan, isShared) {
  state.currentUnitPlan = unitPlan;
  $("#unit-plan-output-card").classList.remove("hidden");
  $("#unit-plan-title").textContent = unitPlan.title;
  $("#unit-plan-meta").textContent = `Class ${unitPlan.meta.classLevel} • ${unitPlan.meta.subject} • ${unitPlan.microPlans.length} Combined Micro Plans • By ${unitPlan.authorName}`;
  $("#unit-plan-author-badge").textContent = isShared ? `Shared by ${unitPlan.authorName}` : "Saved Unit Plan";
  const body = $("#unit-plan-body");
  body.innerHTML = unitPlan.microPlans.map((mp, idx) => renderMicroPlanHtml(mp, idx, false)).join("");
  unitPlan.microPlans.forEach((mp, idx) => {
    (mp.plan?.teaching_manual_steps || []).forEach((s, sIdx) => {
      renderCustomMediaPlayersInto(body.querySelector(`#step-players-${idx}-${sIdx}`), s.media || [], `up-${idx}-${sIdx}`);
    });
  });
  $("#unit-plan-output-card").scrollIntoView({ behavior: "smooth" });
}

function printSharedLessonA4(item) {
  const sheet = $("#print-only-sheet");
  sheet.innerHTML = item.isUnitPlan
    ? (item.microPlans || []).map((mp, i) => renderMicroPlanHtml(mp, i, false)).join("")
    : renderMicroPlanHtml(item, 0, false);

  document.body.classList.add("printing-shared-sheet");
  const cleanup = () => document.body.classList.remove("printing-shared-sheet");
  window.addEventListener("afterprint", cleanup, { once: true });
  setTimeout(() => { window.print(); setTimeout(cleanup, 1000); }, 100);
}

function renderSharedLessons() {
  const q = $("#shared-lessons-search").value.trim().toLowerCase();
  const filtered = state.sharedLessons.filter((l) => matchesConcerned(l.meta) && (!q || `${l.title || l.plan?.title} ${l.authorName}`.toLowerCase().includes(q)));
  const list = $("#shared-lessons-list"); list.innerHTML = filtered.length ? "" : `<p class="muted">No shared Micro/Unit Plans match your Class & Subject.</p>`;
  filtered.forEach((item) => {
    const title = item.isUnitPlan ? item.title : `${item.meta.dayLabel}: ${item.plan?.title || ""}`;
    const docId = item._docId || item.id;
    const el = document.createElement("div"); el.className = "library-item";
    el.innerHTML = `
      <div><span class="${item.isUnitPlan ? "tangerine-badge" : "green-badge"}">${item.isUnitPlan ? "Unit Plan" : "Micro Plan"}</span>
      <strong style="margin-left:6px">${escapeHtml(title)}</strong>
      <div class="muted mt-sm">Class ${escapeHtml(item.meta.classLevel)} • ${escapeHtml(item.meta.subject)} • By ${escapeHtml(item.authorName)}</div></div>
      <div class="library-item-actions">
        <button type="button" class="btn btn-primary btn-sm open-btn">Open</button>
        <button type="button" class="btn btn-outline btn-sm print-shared-btn" title="Print A4 Portrait">🖨️ Print</button>
        ${state.isAdmin ? `<button type="button" class="btn btn-danger btn-sm admin-del-btn" title="Delete">🗑️</button>` : ""}
      </div>`;
    el.querySelector(".open-btn").addEventListener("click", () => {
      if (item.isUnitPlan) renderCombinedUnitPlan(item, true);
      else { state.mpUnitPlans = [item]; renderMicroPlansWorkspace(); }
    });
    el.querySelector(".print-shared-btn").addEventListener("click", () => printSharedLessonA4(item));
    const d = el.querySelector(".admin-del-btn");
    if (d) d.addEventListener("click", () => adminDeleteSharedItem("shared_lessons", docId));
    list.appendChild(el);
  });
}

// ==================== PDF & IMAGE TEXTBOOK EXTRACTOR ====================
async function compressImageFileToPart(file, maxWidth = 1150) {
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, maxWidth / img.width);
      const canvas = document.createElement("canvas"); canvas.width = Math.round(img.width * scale); canvas.height = Math.round(img.height * scale);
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
    statusEl.textContent = `Converting scanned page ${p} of ${endPage} for Vision AI...`;
    const page = await pdf.getPage(p), vp = page.getViewport({ scale: 1.35 });
    const canvas = document.createElement("canvas"); canvas.width = vp.width; canvas.height = vp.height;
    await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
    parts.push({ inlineData: { mimeType: "image/jpeg", data: canvas.toDataURL("image/jpeg", 0.72).split(",")[1] } });
  }
  return parts;
}

function findBestUnitPageIndex(pagesText, unitQuery) {
  const q = unitQuery.trim().toLowerCase();
  const numMatch = q.match(/\d+/);
  const romans = ["", "i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii"];
  const candidates = [q];
  if (numMatch) {
    const n = Number(numMatch[0]), rom = romans[n] || "";
    candidates.push(`unit ${n}`, `unit-${n}`, `unit:${n}`, `chapter ${n}`, `chapter-${n}`, `lesson ${n}`, `module ${n}`, `യൂണിറ്റ് ${n}`, `അധ്യായം ${n}`);
    if (rom) candidates.push(`unit ${rom}`, `unit-${rom}`, `chapter ${rom}`, `part ${rom}`);
  }
  const matchesPage = (raw) => {
    const norm = raw.toLowerCase().replace(/\s+/g, " "), compact = norm.replace(/\s+/g, "");
    return candidates.some((c) => norm.includes(c) || compact.includes(c.replace(/\s+/g, "")));
  };
  const bodyIdx = pagesText.findIndex((pt, idx) => idx >= 4 && matchesPage(pt.text));
  return bodyIdx >= 0 ? bodyIdx : pagesText.findIndex((pt) => matchesPage(pt.text));
}

async function extractPartsFromPdf(file, pdfMode, pageRangeStr, unitQuery, statusEl) {
  statusEl.textContent = "Loading PDF reader...";
  const pdfjsLib = await import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.min.mjs");
  pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.worker.min.mjs";
  const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;

  if (pdfMode === "unit" && unitQuery) {
    statusEl.textContent = `Scanning PDF for "${unitQuery}" (${pdf.numPages} pages)...`;
    const maxScan = Math.min(pdf.numPages, 120), pagesText = [];
    let totalChars = 0;
    for (let p = 1; p <= maxScan; p++) {
      const tc = await (await pdf.getPage(p)).getTextContent();
      const str = tc.items.map((it) => it.str).join(" ");
      totalChars += str.replace(/\s+/g, "").length;
      pagesText.push({ page: p, text: str });
    }
    if (totalChars < 300) return renderPdfPagesToImages(pdf, 1, Math.min(pdf.numPages, 10), statusEl);

    const idx = findBestUnitPageIndex(pagesText, unitQuery);
    if (idx >= 0) {
      const combined = pagesText.slice(idx, Math.min(pagesText.length, idx + 18)).map((s) => `\n--- Page ${s.page} ---\n${s.text}`).join("");
      if (combined.replace(/\s+/g, "").length > 150) return [{ text: combined.slice(0, 120000) }];
    }
    if (pdf.numPages <= 25) return [{ text: pagesText.map((s) => `\n--- Page ${s.page} ---\n${s.text}`).join("").slice(0, 120000) }];
    throw new Error(`Could not find "${unitQuery}" in this ${pdf.numPages}-page PDF. Try typing the exact Chapter Title word or switch to PDF Page Range.`);
  }

  const m = String(pageRangeStr || "").trim().match(/^(\d+)\s*-\s*(\d+)$/);
  const start = m ? Math.max(1, Number(m[1])) : 1;
  const end = m ? Math.min(pdf.numPages, Math.max(start, Number(m[2])), start + 24) : Math.min(pdf.numPages, 20);
  statusEl.textContent = `Reading PDF pages ${start}-${end}...`;
  let fullText = "";
  for (let p = start; p <= end; p++) {
    const tc = await (await pdf.getPage(p)).getTextContent();
    fullText += `\n--- Page ${p} ---\n${tc.items.map((it) => it.str).join(" ")}`;
  }
  if (fullText.replace(/\s+/g, "").length > 300) return [{ text: fullText.slice(0, 120000) }];
  return renderPdfPagesToImages(pdf, start, Math.min(end, start + 9), statusEl);
}

const TEXTBOOK_SCHEMA = {
  type: "OBJECT",
  properties: {
    book_summary: { type: "STRING" },
    units: { type: "ARRAY", items: { type: "OBJECT", properties: { unit_number: { type: "STRING" }, unit_title: { type: "STRING" }, summary: { type: "STRING" }, key_concepts: { type: "ARRAY", items: { type: "STRING" } }, cos: { type: "ARRAY", items: { type: "STRING" } } }, required: ["unit_number", "unit_title", "summary", "key_concepts", "cos"] } }
  },
  required: ["book_summary", "units"]
};

async function handleTextbookSubmit(e) {
  e.preventDefault();
  const statusEl = $("#tb-status"), errEl = $("#tb-error");
  statusEl.classList.add("hidden"); errEl.classList.add("hidden");
  const ctx = getActiveContext();
  const sourceType = $("#tb-source-type").value, pdfMode = $("#tb-pdf-mode").value, title = $("#tb-title").value.trim(), extraNotes = $("#tb-notes").value.trim();
  const unitQuery = $("#tb-pdf-unit-query").value.trim();
  const btn = $("#tb-submit-btn"); btn.disabled = true;

  try {
    statusEl.classList.remove("hidden");
    let parts = [];
    if (sourceType === "pdf") {
      const file = $("#tb-pdf-file").files[0]; if (!file) throw new Error("Select a PDF file.");
      parts = await extractPartsFromPdf(file, pdfMode, $("#tb-pdf-pages").value, unitQuery, statusEl);
    } else {
      const files = Array.from($("#tb-images-files").files || []).slice(0, 10);
      if (!files.length) throw new Error("Select textbook images.");
      statusEl.textContent = `Compressing ${files.length} image(s)...`;
      parts = await Promise.all(files.map((f) => compressImageFileToPart(f)));
    }

    const unitFocusRule = sourceType === "pdf" && pdfMode === "unit" && unitQuery
      ? `Target Concerned Unit: "${unitQuery}". Focus strictly on extracting ONLY "${unitQuery}" (do not include unrelated adjacent units) and extract ALL of its Learning Outcomes (LOs) & Concept Outcomes (COs) clearly.`
      : "Extract EVERY Unit/Chapter found in the uploaded pages and ALL of its LOs & COs clearly.";

    statusEl.textContent = "Extracting Units & all COs...";
    const extracted = await callBackend({
      taskType: "accurate",
      systemPrompt: `You are an expert SCERT/NCERT curriculum analyzer. ${unitFocusRule} Provide a thorough unit summary, key_concepts, and all specific measurable COs/LOs (e.g. 'CO1: ...').`,
      parts: [{
        text: `Title: ${title}\nClass: ${ctx.classLevel}\nSubject: ${ctx.subject}\nMedium: ${ctx.medium}\n` +
          (sourceType === "pdf" && pdfMode === "unit" && unitQuery ? `Concerned Unit Selected: ${unitQuery}\n` : "") +
          (extraNotes ? `Extra Syllabus Notes: ${extraNotes}\n` : "") +
          "Extract the concerned Unit(s) and all LOs & COs clearly."
      }, ...parts],
      responseSchema: TEXTBOOK_SCHEMA
    });

    if (!extracted.units?.length) throw new Error("No units detected.");
    const bookRecord = {
      id: `book_${Date.now()}`, createdAt: new Date().toISOString(), classLevel: ctx.classLevel, subject: ctx.subject, medium: ctx.medium,
      title, sourceType: sourceType === "pdf" ? "PDF" : "Images", book_summary: extracted.book_summary || "", units: extracted.units,
      authorId: state.user.uid, authorName: state.profile.name || state.user.email, authorSchool: state.profile.school || ""
    };
    await setDoc(doc(db, "textbooks", bookRecord.id), bookRecord);
    await Promise.all([loadAllSharedCollections(), loadPortalStatsAndPublicShowcase()]);
    renderSelectedTextbook(bookRecord);
    showToast(`Extracted ${bookRecord.units.length} units & shared!`);
  } catch (err) { errEl.textContent = err.message; errEl.classList.remove("hidden"); }
  finally { statusEl.classList.add("hidden"); btn.disabled = false; }
}

function renderSelectedTextbook(book) {
  state.selectedTextbook = book;
  $("#tb-detail-card").classList.remove("hidden");
  $("#tb-detail-title").textContent = `${book.title} (Class ${book.classLevel} • ${book.subject})`;
  $("#tb-detail-meta").textContent = `${book.medium} • By ${book.authorName} • ${book.units.length} Units`;
  $("#tb-units-preview").innerHTML = (book.units || []).map((u) => `
    <div class="unit-card"><h4>Unit ${escapeHtml(u.unit_number)}: ${escapeHtml(u.unit_title)}</h4><p class="muted">${escapeHtml(u.summary)}</p>
    ${(u.cos || []).map((co) => `<span class="co-chip">${escapeHtml(co)}</span>`).join("")}</div>`).join("");
}

function renderTextbooksList() {
  const q = $("#tb-search").value.trim().toLowerCase();
  const filtered = state.textbooks.filter((b) => matchesConcerned(b) && (!q || `${b.title} ${b.subject} ${b.authorName}`.toLowerCase().includes(q)));
  $("#tb-count-badge").textContent = String(filtered.length);
  const list = $("#tb-list"); list.innerHTML = filtered.length ? "" : `<p class="muted">No textbooks match your active Class & Subject.</p>`;
  filtered.forEach((b) => {
    const totalCos = (b.units || []).reduce((acc, u) => acc + (u.cos?.length || 0), 0);
    const docId = b._docId || b.id;
    const el = document.createElement("div"); el.className = "library-item";
    el.innerHTML = `
      <div><span class="green-badge">Class ${escapeHtml(b.classLevel)} • ${escapeHtml(b.subject)}</span> <strong style="margin-left:6px">${escapeHtml(b.title)}</strong>
      <div class="muted mt-sm">${b.units.length} Units • ${totalCos} COs • By ${escapeHtml(b.authorName)}</div></div>
      <div class="library-item-actions">
        <button type="button" class="btn btn-primary btn-sm open-btn">👁️ View</button>
        <button type="button" class="btn btn-outline btn-sm dl-btn">⬇️</button>
        ${state.isAdmin ? `<button type="button" class="btn btn-danger btn-sm admin-del-btn">🗑️</button>` : ""}
      </div>`;
    el.querySelector(".open-btn").addEventListener("click", () => renderSelectedTextbook(b));
    el.querySelector(".dl-btn").addEventListener("click", () => downloadTextbookSummary(b));
    const d = el.querySelector(".admin-del-btn"); if (d) d.addEventListener("click", () => adminDeleteSharedItem("textbooks", docId));
    list.appendChild(el);
  });
}

// ==================== SHARED PICKERS (ACTIVITY & EXAM) ====================
function populateBookDropdown(prefix) {
  const ctx = getActiveContext(), sel = $(`#${prefix}-book-select`), prev = sel.value;
  const matching = state.textbooks.filter((b) =>
    String(b.classLevel) === String(ctx.classLevel) && (!ctx.subject || b.subject.toLowerCase().includes(ctx.subject.toLowerCase()) || ctx.subject.toLowerCase().includes(b.subject.toLowerCase()))
  );
  sel.innerHTML = `<option value="">-- Manual Topic --</option>`;
  matching.forEach((b) => { const o = document.createElement("option"); o.value = b.id; o.textContent = `${b.title} (${b.units.length} Units)`; sel.appendChild(o); });
  if (matching.some((b) => b.id === prev)) sel.value = prev;
  if (prefix === "mp") populateMicroPlanUnits();
}
function refreshAllBookDropdowns() { ["mp", "act", "exam"].forEach(populateBookDropdown); }

function renderUnitAndCoPicker(prefix, bookId) {
  const box = $(`#${prefix}-unit-co-box`), uList = $(`#${prefix}-units-list`), cList = $(`#${prefix}-cos-list`), book = state.textbooks.find((b) => b.id === bookId);
  if (!book) { box.classList.add("hidden"); uList.innerHTML = ""; cList.innerHTML = ""; return; }
  box.classList.remove("hidden"); uList.innerHTML = "";
  book.units.forEach((u, idx) => {
    const lbl = document.createElement("label"); lbl.className = "picker-item";
    lbl.innerHTML = `<input type="checkbox" value="${idx}" ${idx === 0 ? "checked" : ""}/> <span>U${escapeHtml(u.unit_number)}: ${escapeHtml(u.unit_title)}</span>`;
    lbl.querySelector("input").addEventListener("change", () => syncCos(prefix, book));
    uList.appendChild(lbl);
  });
  syncCos(prefix, book);
}

function syncCos(prefix, book) {
  const idxs = $$(`#${prefix}-units-list input:checked`).map((e) => Number(e.value)), cList = $(`#${prefix}-cos-list`);
  cList.innerHTML = "";
  idxs.forEach((i) => (book.units[i]?.cos || []).forEach((co) => {
    const lbl = document.createElement("label"); lbl.className = "picker-item";
    lbl.innerHTML = `<input type="checkbox" value="${escapeHtml(co)}" checked/> <span>${escapeHtml(co)}</span>`;
    cList.appendChild(lbl);
  }));
}

function getBookCtx(prefix) {
  const book = state.textbooks.find((b) => b.id === $(`#${prefix}-book-select`).value);
  if (!book) return null;
  const units = $$(`#${prefix}-units-list input:checked`).map((e) => book.units[Number(e.value)]).filter(Boolean);
  const cos = $$(`#${prefix}-cos-list input:checked`).map((e) => e.value);
  return { book, units, cos };
}

// ==================== ACTIVITY & EXAM ====================
const ACTIVITY_SCHEMA = {
  type: "OBJECT",
  properties: { title: { type: "STRING" }, objective: { type: "STRING" }, teacher_instructions: { type: "STRING" }, student_steps: { type: "ARRAY", items: { type: "STRING" } }, interactive_html: { type: "STRING" }, printable_content: { type: "STRING" }, answer_key: { type: "STRING" } },
  required: ["title", "objective", "teacher_instructions", "student_steps", "interactive_html", "printable_content", "answer_key"]
};

async function handleActivitySubmit(e) {
  e.preventDefault();
  const errBox = $("#act-error"); errBox.classList.add("hidden");
  const ctx = getBookCtx("act"), active = getActiveContext(), topic = $("#act-topic").value.trim() || ctx?.units.map((u) => u.unit_title).join(", ") || "";
  if (!topic) { errBox.textContent = "Select a Textbook or enter a Topic."; errBox.classList.remove("hidden"); return; }
  const meta = { classLevel: active.classLevel, subject: active.subject, medium: active.medium, type: $("#act-type").value, topic, instructions: $("#act-instructions").value.trim() };
  const btn = $("#act-submit-btn"); btn.disabled = true; btn.textContent = "Creating...";
  try {
    const isWidget = ["Interactive Game", "Puzzle", "Interactive Simulator", "Image / SVG Diagram"].includes(meta.type);
    const res = await callBackend({
      taskType: isWidget || meta.medium !== "English" ? "accurate" : "fast",
      systemPrompt: isWidget ? "Generate a complete self-contained single-file HTML5+CSS+JS interactive widget/SVG in interactive_html with NO external URLs/CDNs." : "Leave interactive_html empty and put rich structured content in printable_content.",
      parts: [{ text: `Type: ${meta.type}\nClass: ${meta.classLevel}\nSubject: ${meta.subject}\nMedium: ${meta.medium}\nTopic: ${meta.topic}\n${meta.instructions ? `Notes: ${meta.instructions}\n` : ""}${ctx ? `\nUnits:\n${ctx.units.map((u) => u.summary).join("\n")}\nCOs:\n${ctx.cos.join("\n")}` : ""}` }],
      responseSchema: ACTIVITY_SCHEMA
    });
    state.currentActivity = {
      id: `act_${Date.now()}`, createdAt: new Date().toISOString(), meta, activity: res,
      unitLabel: ctx ? ctx.units.map((u) => `U${u.unit_number}: ${u.unit_title}`).join(", ") : "",
      authorId: state.user.uid, authorName: state.profile.name || state.user.email, authorSchool: state.profile.school || ""
    };
    renderActivityOutput(state.currentActivity, false);
  } catch (err) { errBox.textContent = err.message; errBox.classList.remove("hidden"); }
  finally { btn.disabled = false; btn.textContent = "Generate Activity / Worksheet"; }
}

function renderActivityOutput(rec, isPub) {
  state.currentActivity = rec;
  const { meta, activity } = rec;
  $("#act-output-section").classList.remove("hidden");
  $("#act-output-title").textContent = activity.title;
  $("#act-meta-summary").textContent = `${meta.type} • Class ${meta.classLevel} • ${meta.subject} • By ${rec.authorName}`;
  $("#act-author-badge").textContent = isPub ? `Shared by ${rec.authorName}` : "Draft";
  const hasWidget = activity.interactive_html && activity.interactive_html.trim().length > 20;
  $("#act-preview-container").innerHTML = `
    <h3>${escapeHtml(activity.title)}</h3>
    <p><strong>Objective:</strong> ${escapeHtml(activity.objective)}</p>
    <p><strong>Teacher Instructions:</strong> ${escapeHtml(activity.teacher_instructions)}</p>
    <div id="act-sandbox-slot"></div>
    <div class="lesson-section"><h4>Steps</h4><ol>${(activity.student_steps || []).map((s) => `<li>${escapeHtml(s)}</li>`).join("")}</ol></div>
    <div class="lesson-section"><h4>Content</h4><pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(activity.printable_content)}</pre></div>
    <div class="lesson-section"><h4>Answer Key</h4><pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(activity.answer_key)}</pre></div>`;
  if (hasWidget) {
    $("#act-sandbox-slot").innerHTML = `<div class="sandbox-wrap no-print"><div class="sandbox-bar"><span>Interactive ${escapeHtml(meta.type)}</span></div><iframe id="act-iframe" class="sandbox-frame" sandbox="allow-scripts"></iframe></div>`;
    $("#act-iframe").srcdoc = activity.interactive_html;
  }
}

function renderSharedActivities() {
  const q = $("#shared-act-search").value.trim().toLowerCase(), tf = $("#shared-act-type").value;
  const filtered = state.sharedActivities.filter((a) => matchesConcerned(a.meta) && (tf === "all" || a.meta.type === tf) && (!q || `${a.activity.title} ${a.authorName}`.toLowerCase().includes(q)));
  const list = $("#shared-act-list"); list.innerHTML = filtered.length ? "" : `<p class="muted">No shared activities match your active Class & Subject.</p>`;
  filtered.forEach((item) => {
    const docId = item._docId || item.id;
    const el = document.createElement("div"); el.className = "library-item";
    el.innerHTML = `
      <div><span class="tangerine-badge">${escapeHtml(item.meta.type)}</span> <strong style="margin-left:6px">${escapeHtml(item.activity.title)}</strong>
      <div class="muted mt-sm">Class ${escapeHtml(item.meta.classLevel)} • By ${escapeHtml(item.authorName)}</div></div>
      <div class="library-item-actions"><button type="button" class="btn btn-primary btn-sm open-btn">Open</button>${state.isAdmin ? `<button type="button" class="btn btn-danger btn-sm admin-del-btn">🗑️</button>` : ""}</div>`;
    el.querySelector(".open-btn").addEventListener("click", () => renderActivityOutput(item, true));
    const d = el.querySelector(".admin-del-btn"); if (d) d.addEventListener("click", () => adminDeleteSharedItem("shared_activities", docId));
    list.appendChild(el);
  });
}

const QUIZ_SCHEMA = {
  type: "OBJECT",
  properties: { questions: { type: "ARRAY", items: { type: "OBJECT", properties: { subject: { type: "STRING" }, question: { type: "STRING" }, option_a: { type: "STRING" }, option_b: { type: "STRING" }, option_c: { type: "STRING" }, option_d: { type: "STRING" }, correct_answer: { type: "STRING", enum: ["A", "B", "C", "D"] }, explanation: { type: "STRING" }, image_url: { type: "STRING" } }, required: ["subject", "question", "option_a", "option_b", "option_c", "option_d", "correct_answer", "explanation", "image_url"] } } },
  required: ["questions"]
};

const EXAM_PAPER_SCHEMA = {
  type: "OBJECT",
  properties: {
    exam_title: { type: "STRING" }, total_marks: { type: "INTEGER" }, time_allowed: { type: "STRING" }, general_instructions: { type: "ARRAY", items: { type: "STRING" } },
    sections: { type: "ARRAY", items: { type: "OBJECT", properties: { section_name: { type: "STRING" }, section_instructions: { type: "STRING" }, questions: { type: "ARRAY", items: { type: "OBJECT", properties: { q_no: { type: "STRING" }, question: { type: "STRING" }, co_mapped: { type: "STRING" }, marks: { type: "INTEGER" }, answer: { type: "STRING" } }, required: ["q_no", "question", "co_mapped", "marks", "answer"] } } }, required: ["section_name", "section_instructions", "questions"] } }
  },
  required: ["exam_title", "total_marks", "time_allowed", "general_instructions", "sections"]
};

async function handleExamSubmit(e) {
  e.preventDefault();
  const errBox = $("#exam-error"); errBox.classList.add("hidden");
  const mode = $("#exam-mode").value, ctx = getBookCtx("exam"), active = getActiveContext(), topic = $("#exam-topic").value.trim() || ctx?.units.map((u) => u.unit_title).join(", ") || "Assessment";
  const meta = { mode, classLevel: active.classLevel, subject: active.subject, medium: active.medium, topic, qCount: Number($("#exam-q-count").value) || 10, difficulty: $("#exam-difficulty").value, examTitle: $("#exam-title").value.trim(), totalMarks: Number($("#exam-marks").value) || 40, timeAllowed: $("#exam-time").value.trim(), notes: $("#exam-notes").value.trim() };
  const btn = $("#exam-submit-btn"); btn.disabled = true; btn.textContent = "Generating...";
  try {
    const contextText = (ctx ? `\nUnits:\n${ctx.units.map((u) => u.summary).join("\n")}\nCOs:\n${ctx.cos.join("\n")}` : "") + (meta.notes ? `\nNotes:\n${meta.notes}` : "");
    const base = {
      unitLabel: ctx ? ctx.units.map((u) => `U${u.unit_number}: ${u.unit_title}`).join(", ") : "",
      authorId: state.user.uid, authorName: state.profile.name || state.user.email, authorSchool: state.profile.school || ""
    };
    if (mode === "quiz") {
      const res = await callBackend({ taskType: meta.medium === "English" ? "fast" : "accurate", systemPrompt: "Generate clean MCQs with 4 distinct options, 1 correct_answer (A/B/C/D), and empty image_url.", parts: [{ text: `Generate ${meta.qCount} MCQs for Class ${meta.classLevel} ${meta.subject} (${meta.medium}, ${meta.difficulty}) on ${meta.topic}.${contextText}` }], responseSchema: QUIZ_SCHEMA });
      state.currentExam = { id: `exam_${Date.now()}`, createdAt: new Date().toISOString(), mode: "quiz", meta, questions: res.questions || [], ...base };
    } else {
      const res = await callBackend({ taskType: "accurate", systemPrompt: "Create a structured multi-section Question Paper whose section marks sum exactly to total_marks, mapping every question to a CO.", parts: [{ text: `Exam: ${meta.examTitle}\nClass ${meta.classLevel} ${meta.subject} (${meta.medium})\nMarks: ${meta.totalMarks}\nTime: ${meta.timeAllowed}\nTopic: ${meta.topic}${contextText}` }], responseSchema: EXAM_PAPER_SCHEMA });
      state.currentExam = { id: `exam_${Date.now()}`, createdAt: new Date().toISOString(), mode: "exam", meta, paper: res, ...base };
    }
    state.showAllExamAnswers = false;
    renderExamOutput(state.currentExam, false);
  } catch (err) { errBox.textContent = err.message; errBox.classList.remove("hidden"); }
  finally { btn.disabled = false; btn.textContent = "Generate Quiz / Exam"; }
}

function renderExamOutput(rec, isPub) {
  state.currentExam = rec;
  const isQuiz = rec.mode === "quiz";
  $("#exam-output-section").classList.remove("hidden");
  $("#exam-export-csv-btn").classList.toggle("hidden", !isQuiz);
  $("#exam-copy-tsv-btn").classList.toggle("hidden", !isQuiz);
  $("#exam-output-title").textContent = isQuiz ? `${rec.meta.subject} — ${rec.meta.topic}` : rec.paper.exam_title;
  $("#exam-meta-summary").textContent = `Class ${rec.meta.classLevel} • By ${rec.authorName}`;
  $("#exam-author-badge").textContent = isPub ? `Shared by ${rec.authorName}` : "Draft";
  const c = $("#exam-output-container"); c.innerHTML = "";
  const show = state.showAllExamAnswers;
  if (isQuiz) {
    rec.questions.forEach((q, i) => {
      const card = document.createElement("article"); card.className = "quiz-card";
      card.innerHTML = `
        <div class="quiz-q-header"><span class="quiz-q-num">Q${i + 1}</span><div class="quiz-q-text">${escapeHtml(q.question)}</div></div>
        <div class="options-grid">
          <div class="option-item ${show && q.correct_answer === "A" ? "is-correct" : ""}">A. ${escapeHtml(q.option_a)}</div>
          <div class="option-item ${show && q.correct_answer === "B" ? "is-correct" : ""}">B. ${escapeHtml(q.option_b)}</div>
          <div class="option-item ${show && q.correct_answer === "C" ? "is-correct" : ""}">C. ${escapeHtml(q.option_c)}</div>
          <div class="option-item ${show && q.correct_answer === "D" ? "is-correct" : ""}">D. ${escapeHtml(q.option_d)}</div>
        </div>
        <div class="answer-box ${show ? "" : "hidden"}"><strong>Answer: ${escapeHtml(q.correct_answer)}</strong> ${q.explanation ? `— ${escapeHtml(q.explanation)}` : ""}</div>`;
      c.appendChild(card);
    });
  } else {
    const p = rec.paper;
    c.innerHTML = `<article class="card"><div style="text-align:center;border-bottom:1px solid var(--border);padding-bottom:10px"><h2>${escapeHtml(p.exam_title)}</h2><p class="muted">Class ${escapeHtml(rec.meta.classLevel)} | ${escapeHtml(rec.meta.subject)} | ${escapeHtml(p.time_allowed)} | ${escapeHtml(p.total_marks)} Marks</p></div>
      <ul>${(p.general_instructions || []).map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>
      ${(p.sections || []).map((s) => `<div class="lesson-section"><h4>${escapeHtml(s.section_name)}</h4>${(s.questions || []).map((q) => `<p><strong>${escapeHtml(q.q_no)}.</strong> ${escapeHtml(q.question)} <strong>[${escapeHtml(q.marks)}M]</strong> <small class="tangerine-badge">${escapeHtml(q.co_mapped)}</small></p><div class="answer-box ${show ? "" : "hidden"}">${escapeHtml(q.answer)}</div>`).join("")}</div>`).join("")}</article>`;
  }
}

function renderSharedExams() {
  const q = $("#shared-exam-search").value.trim().toLowerCase(), mf = $("#shared-exam-mode").value;
  const filtered = state.sharedExams.filter((e) => matchesConcerned(e.meta) && (mf === "all" || e.mode === mf) && (!q || `${e.meta.topic} ${e.authorName}`.toLowerCase().includes(q)));
  const list = $("#shared-exam-list"); list.innerHTML = filtered.length ? "" : `<p class="muted">No shared exams/quizzes match your active Class & Subject.</p>`;
  filtered.forEach((item) => {
    const docId = item._docId || item.id;
    const el = document.createElement("div"); el.className = "library-item";
    const title = item.mode === "quiz" ? `${item.meta.subject} — ${item.meta.topic}` : item.paper.exam_title;
    el.innerHTML = `
      <div><span class="${item.mode === "quiz" ? "green-badge" : "tangerine-badge"}">${item.mode === "quiz" ? "Quiz" : "Exam"}</span> <strong style="margin-left:6px">Class ${escapeHtml(item.meta.classLevel)} • ${escapeHtml(title)}</strong><div class="muted mt-sm">By ${escapeHtml(item.authorName)}</div></div>
      <div class="library-item-actions"><button type="button" class="btn btn-primary btn-sm open-btn">Open</button>${state.isAdmin ? `<button type="button" class="btn btn-danger btn-sm admin-del-btn">🗑️</button>` : ""}</div>`;
    el.querySelector(".open-btn").addEventListener("click", () => { state.showAllExamAnswers = false; renderExamOutput(item, true); });
    const d = el.querySelector(".admin-del-btn"); if (d) d.addEventListener("click", () => adminDeleteSharedItem("shared_exams", docId));
    list.appendChild(el);
  });
}

// ==================== CSV / TSV / CLIPBOARD / WHATSAPP ====================
function exportQuizCsv() {
  if (!state.currentExam || state.currentExam.mode !== "quiz") return;
  const esc = (v) => { const s = String(v ?? "").replace(/\r\n/g, "\n").trim(); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const rows = ["subject,question,option_a,option_b,option_c,option_d,correct_answer,image_url"];
  state.currentExam.questions.forEach((q) => rows.push([q.subject, q.question, q.option_a, q.option_b, q.option_c, q.option_d, q.correct_answer, q.image_url || ""].map(esc).join(",")));
  const blob = new Blob(["\uFEFF" + rows.join("\r\n")], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `class${state.currentExam.meta.classLevel}_quiz.csv`; a.click();
  showToast("CSV downloaded!");
}

async function copyQuizTsv() {
  if (!state.currentExam || state.currentExam.mode !== "quiz") return;
  const c = (v) => String(v ?? "").replace(/[\t\r\n]+/g, " ").trim();
  const rows = ["subject\tquestion\toption_a\toption_b\toption_c\toption_d\tcorrect_answer\timage_url"];
  state.currentExam.questions.forEach((q) => rows.push([q.subject, q.question, q.option_a, q.option_b, q.option_c, q.option_d, q.correct_answer, q.image_url || ""].map(c).join("\t")));
  await copyText(rows.join("\n")); showToast("TSV copied for Google Sheets!");
}

async function copyText(t) {
  if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(t); return; }
  const ta = document.createElement("textarea"); ta.value = t; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove();
}

async function shareWhatsApp(text) {
  const enc = encodeURIComponent(text);
  if (enc.length > 1800) { await copyText(text); showToast("Copied full text for WhatsApp!"); return; }
  window.open(`https://wa.me/?text=${enc}`, "_blank", "noopener,noreferrer");
}

function switchTab(tab) {
  state.activeTab = tab;
  $$(".nav-item, .mob-nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  $$(".tab-view").forEach((v) => v.classList.toggle("active", v.id === `view-${tab}`));
}

function toggleTheme() {
  const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem(THEME_KEY, next);
  const ico = next === "dark" ? "☀️" : "🌙";
  ["#landing-theme-btn", "#desk-theme-btn", "#mob-theme-btn"].forEach((s) => { if ($(s)) $(s).textContent = ico; });
}

function init() {
  const savedTheme = localStorage.getItem(THEME_KEY) || "light";
  document.documentElement.setAttribute("data-theme", savedTheme);
  const ico = savedTheme === "dark" ? "☀️" : "🌙";
  ["#landing-theme-btn", "#desk-theme-btn", "#mob-theme-btn"].forEach((s) => { if ($(s)) $(s).textContent = ico; });
  ["#landing-theme-btn", "#desk-theme-btn", "#mob-theme-btn"].forEach((s) => $(s)?.addEventListener("click", toggleTheme));

  // Role Tabs & Home Showcase
  $$(".role-tab-btn").forEach((btn) => btn.addEventListener("click", () => setHomeRole(btn.dataset.role)));
  setHomeRole("teachers");
  ["#home-filter-class", "#home-filter-medium", "#home-filter-subject"].forEach((s) => $(s).addEventListener("change", renderHomeShowcase));
  $("#close-pub-prev-btn").addEventListener("click", () => $("#public-preview-modal").classList.add("hidden"));
  $("#public-preview-modal").addEventListener("click", (e) => { if (e.target.id === "public-preview-modal") $("#public-preview-modal").classList.add("hidden"); });
  $("#pub-prev-answers-btn").addEventListener("click", () => { state.publicPreviewShowAnswers = !state.publicPreviewShowAnswers; renderPublicPreviewBody(); });
  $("#pub-prev-print-btn").addEventListener("click", () => window.print());

  // Sign In Modal
  $("#open-signin-btn").addEventListener("click", openSigninModal);
  $("#close-signin-btn").addEventListener("click", () => $("#signin-modal").classList.add("hidden"));
  $("#signin-modal").addEventListener("click", (e) => { if (e.target.id === "signin-modal") $("#signin-modal").classList.add("hidden"); });
  $("#si-toggle-pass-btn").addEventListener("click", () => {
    const inp = $("#si-password"), isPass = inp.type === "password";
    inp.type = isPass ? "text" : "password"; $("#si-toggle-pass-btn").textContent = isPass ? "🙈" : "👁️";
  });
  $("#signin-form").addEventListener("submit", handleSigninEmail);
  $("#si-create-email-btn").addEventListener("click", handleCreateEmailLogin);
  $("#si-google-btn").addEventListener("click", handleSigninGoogle);

  // Profile Modal + Photo (Camera / Files / Link)
  $("#desk-open-profile-btn").addEventListener("click", () => openProfileModal(false));
  $("#mob-open-profile-btn").addEventListener("click", () => openProfileModal(false));
  $("#close-profile-btn").addEventListener("click", () => $("#profile-modal").classList.add("hidden"));
  $("#pf-signout-btn").addEventListener("click", () => auth && signOut(auth));
  $("#pf-add-pair-btn").addEventListener("click", () => addProfilePairRow("7", ""));
  $("#pf-name").addEventListener("input", () => { if (!state.draftPhotoUrl) $("#pf-avatar-fallback").textContent = ($("#pf-name").value.trim()[0] || "T").toUpperCase(); });
  $("#pf-camera-btn").addEventListener("click", () => $("#pf-camera-input").click());
  $("#pf-files-btn").addEventListener("click", () => $("#pf-files-input").click());
  $("#pf-link-toggle-btn").addEventListener("click", () => $("#pf-link-row").classList.toggle("hidden"));
  $("#pf-remove-photo-btn").addEventListener("click", () => updateAvatarPreview("", $("#pf-name").value));
  ["#pf-camera-input", "#pf-files-input"].forEach((sel) => {
    $(sel).addEventListener("change", async (e) => {
      const f = e.target.files?.[0]; if (!f) return;
      try { updateAvatarPreview(await compressAvatarFile(f), $("#pf-name").value); } catch (err) { showToast(err.message); }
    });
  });
  $("#pf-apply-link-btn").addEventListener("click", () => {
    const url = $("#pf-photo-link").value.trim();
    if (!/^https?:\/\/.+/i.test(url)) { showToast("Enter valid image URL."); return; }
    updateAvatarPreview(url, $("#pf-name").value); $("#pf-link-row").classList.add("hidden");
  });
  $("#profile-form").addEventListener("submit", handleProfileSubmit);

  // Follow & Sign Out & Nav
  ["#landing-follow-btn", "#desk-follow-btn", "#mob-follow-btn"].forEach((s) => $(s).addEventListener("click", handleToggleFollow));
  ["#desk-signout-btn", "#mob-signout-btn"].forEach((s) => $(s).addEventListener("click", () => auth && signOut(auth)));
  $$(".nav-item, .mob-nav-btn").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));

  // Top-Left Context Bar (Medium + Class/Subject Selectors from Profile)
  $("#ctx-medium-select").addEventListener("change", () => {
    state.profile.preferredMedium = $("#ctx-medium-select").value;
    renderAllLists();
    populateMicroPlanCos();
  });
  $("#ctx-class-subject-select").addEventListener("change", () => {
    const [c, s] = $("#ctx-class-subject-select").value.split("|||");
    state.profile.preferredClass = c;
    state.profile.preferredSubject = s;
    renderAllLists();
    populateMicroPlanCos();
  });

  // Admin Device Preview Switcher
  $$(".preview-mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.preview;
      $$(".preview-mode-btn").forEach((b) => b.classList.toggle("active", b === btn));
      const main = $("#workspace-main");
      main.classList.remove("preview-tablet", "preview-mobile");
      if (mode === "tablet") main.classList.add("preview-tablet");
      if (mode === "mobile") main.classList.add("preview-mobile");
    });
  });

  // Micro & Unit Plan Events (Per-step media handled dynamically inside renderMicroPlansWorkspace)
  $("#mp-book-select").addEventListener("change", populateMicroPlanUnits);
  $("#mp-unit-select").addEventListener("change", populateMicroPlanCos);
  $("#lesson-form").addEventListener("submit", handleMicroPlanSubmit);
  $("#save-unit-plan-btn").addEventListener("click", handleCombineAndSaveUnitPlan);
  $("#unit-plan-print-btn").addEventListener("click", () => window.print());
  $("#unit-plan-copy-btn").addEventListener("click", () => state.currentUnitPlan && copyText($("#unit-plan-body").innerText).then(() => showToast("Unit Plan copied!")));
  $("#unit-plan-wa-btn").addEventListener("click", () => state.currentUnitPlan && shareWhatsApp($("#unit-plan-body").innerText));
  $("#unit-plan-save-btn").addEventListener("click", () => state.currentUnitPlan && saveToPersonalLibrary("lesson", state.currentUnitPlan.title, state.currentUnitPlan));
  $("#unit-plan-publish-btn").addEventListener("click", async () => {
    if (!state.currentUnitPlan) return;
    await setDoc(doc(db, "shared_lessons", state.currentUnitPlan.id), state.currentUnitPlan);
    await Promise.all([loadAllSharedCollections(), loadPortalStatsAndPublicShowcase()]);
    renderCombinedUnitPlan(state.currentUnitPlan, true);
    showToast("Combined Unit Plan shared with all teachers!");
  });
  $("#shared-lessons-search").addEventListener("input", renderSharedLessons);

  // Textbooks (Upgraded Order + Unit-Wise Default + Note Suggestions)
  const syncTbUploadUI = () => {
    const isPdf = $("#tb-source-type").value === "pdf";
    $("#tb-pdf-file-wrap").classList.toggle("hidden", !isPdf);
    $("#tb-pdf-options-wrap").classList.toggle("hidden", !isPdf);
    $("#tb-images-group").classList.toggle("hidden", isPdf);
  };
  const syncTbPdfModeUI = () => {
    const isUnit = $("#tb-pdf-mode").value === "unit";
    $("#tb-unit-group").classList.toggle("hidden", !isUnit);
    $("#tb-range-group").classList.toggle("hidden", isUnit);
  };
  $("#tb-source-type").addEventListener("change", syncTbUploadUI);
  $("#tb-pdf-mode").addEventListener("change", syncTbPdfModeUI);
  syncTbUploadUI();
  syncTbPdfModeUI();

  $$(".tb-note-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const baseNote = (chip.dataset.note || "").replace(/from this unit\.?$/i, "").replace(/\.$/, "").trim();
      const unitVal = $("#tb-pdf-unit-query").value.trim();
      const suffix = unitVal ? `from the concerned unit (${unitVal}).` : "from the concerned unit.";
      const fullNote = `${baseNote} ${suffix}`;
      const area = $("#tb-notes");
      area.value = area.value.trim() ? `${area.value.trim()}\n${fullNote}` : fullNote;
      chip.classList.add("active");
    });
  });

  $("#tb-form").addEventListener("submit", handleTextbookSubmit);
  $("#tb-search").addEventListener("input", renderTextbooksList);
  $("#tb-download-btn").addEventListener("click", () => state.selectedTextbook && downloadTextbookSummary(state.selectedTextbook));
  $("#tb-save-btn").addEventListener("click", () => state.selectedTextbook && saveToPersonalLibrary("textbook", state.selectedTextbook.title, state.selectedTextbook));
  $("#tb-use-lesson-btn").addEventListener("click", () => {
    if (!state.selectedTextbook) return;
    $("#mp-book-select").value = state.selectedTextbook.id; populateMicroPlanUnits(); switchTab("lesson");
  });
  $("#tb-use-activity-btn").addEventListener("click", () => {
    if (!state.selectedTextbook) return;
    $("#act-book-select").value = state.selectedTextbook.id; renderUnitAndCoPicker("act", state.selectedTextbook.id); switchTab("activity");
  });
  $("#tb-use-exam-btn").addEventListener("click", () => {
    if (!state.selectedTextbook) return;
    $("#exam-book-select").value = state.selectedTextbook.id; renderUnitAndCoPicker("exam", state.selectedTextbook.id); switchTab("exam");
  });

  ["act", "exam"].forEach((p) => $(`#${p}-book-select`).addEventListener("change", (e) => renderUnitAndCoPicker(p, e.target.value)));

  // Activity
  $("#act-form").addEventListener("submit", handleActivitySubmit);
  $("#act-print-btn").addEventListener("click", () => window.print());
  $("#act-copy-btn").addEventListener("click", () => state.currentActivity && copyText($("#act-preview-container").innerText).then(() => showToast("Copied!")));
  $("#act-wa-btn").addEventListener("click", () => state.currentActivity && shareWhatsApp($("#act-preview-container").innerText));
  $("#act-save-btn").addEventListener("click", () => state.currentActivity && saveToPersonalLibrary("activity", state.currentActivity.activity.title, state.currentActivity));
  $("#act-publish-btn").addEventListener("click", async () => {
    if (!state.currentActivity) return;
    await setDoc(doc(db, "shared_activities", state.currentActivity.id), state.currentActivity);
    await Promise.all([loadAllSharedCollections(), loadPortalStatsAndPublicShowcase()]);
    renderActivityOutput(state.currentActivity, true);
    showToast("Shared with all teachers!");
  });
  $("#shared-act-search").addEventListener("input", renderSharedActivities);
  $("#shared-act-type").addEventListener("change", renderSharedActivities);

  // Exam & Saved
  $("#exam-mode").addEventListener("change", () => {
    const isQuiz = $("#exam-mode").value === "quiz";
    $("#exam-quiz-fields").classList.toggle("hidden", !isQuiz);
    $("#exam-paper-fields").classList.toggle("hidden", isQuiz);
  });
  $("#exam-form").addEventListener("submit", handleExamSubmit);
  $("#exam-toggle-answers-btn").addEventListener("click", () => { state.showAllExamAnswers = !state.showAllExamAnswers; if (state.currentExam) renderExamOutput(state.currentExam, false); });
  $("#exam-export-csv-btn").addEventListener("click", exportQuizCsv);
  $("#exam-copy-tsv-btn").addEventListener("click", copyQuizTsv);
  $("#exam-print-btn").addEventListener("click", () => window.print());
  $("#exam-wa-btn").addEventListener("click", () => state.currentExam && shareWhatsApp($("#exam-output-container").innerText));
  $("#exam-save-btn").addEventListener("click", () => {
    if (!state.currentExam) return;
    const t = state.currentExam.mode === "quiz" ? `${state.currentExam.meta.subject} — ${state.currentExam.meta.topic}` : state.currentExam.paper.exam_title;
    saveToPersonalLibrary("exam", t, state.currentExam);
  });
  $("#exam-publish-btn").addEventListener("click", async () => {
    if (!state.currentExam) return;
    await setDoc(doc(db, "shared_exams", state.currentExam.id), state.currentExam);
    await Promise.all([loadAllSharedCollections(), loadPortalStatsAndPublicShowcase()]);
    renderExamOutput(state.currentExam, true);
    showToast("Shared with all teachers!");
  });
  $("#shared-exam-search").addEventListener("input", renderSharedExams);
  $("#shared-exam-mode").addEventListener("change", renderSharedExams);
  $("#saved-search").addEventListener("input", renderSavedList);
  $("#saved-filter").addEventListener("change", renderSavedList);

  initFirebase();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
