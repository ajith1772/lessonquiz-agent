import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  increment,
  query,
  orderBy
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
    name: "",
    mobile: "",
    email: "",
    designation: "",
    school: "",
    photoURL: "",
    preferredClass: "",
    preferredSubject: "",
    preferredMedium: "English",
    assignments: [],
    profileCompleted: false,
    following: false
  },
  showAllConcerned: false,
  textbooks: [],
  selectedTextbook: null,
  sharedLessons: [],
  sharedActivities: [],
  sharedExams: [],
  savedItems: [],
  currentLesson: null,
  currentActivity: null,
  currentExam: null,
  showAllExamAnswers: false,
  publicPreviewItem: null,
  publicPreviewShowAnswers: false
};

let auth = null;
let db = null;

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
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

// ==================== SIGN IN MODAL ====================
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
  const errBox = $("#si-error");
  errBox.classList.add("hidden");
  try {
    const { email, password } = validateSigninInputs();
    await signInWithEmailAndPassword(auth, email, password);
    $("#signin-modal").classList.add("hidden");
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove("hidden");
  }
  if (!auth) throw new Error("Firebase is not initialized. Check docs/firebase-config.js.");
}

async function handleCreateEmailLogin() {
  const errBox = $("#si-error");
  errBox.classList.add("hidden");
  try {
    const { email, password } = validateSigninInputs();
    await createUserWithEmailAndPassword(auth, email, password);
    $("#signin-modal").classList.add("hidden");
    showToast("Email login created! Please complete your profile.");
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove("hidden");
  }
  if (!auth) throw new Error("Firebase is not initialized. Check docs/firebase-config.js.");
}

async function handleSigninGoogle() {
  if (!auth) { errBox.textContent = "Firebase is not initialized."; errBox.classList.remove("hidden"); return; } 
  const errBox = $("#si-error");
  errBox.classList.add("hidden");
  const provider = new GoogleAuthProvider();
  try {
    await signInWithPopup(auth, provider);
    $("#signin-modal").classList.add("hidden");
  } catch (err) {
    if (err.code === "auth/popup-blocked") {
      await signInWithRedirect(auth, provider);
    } else {
      errBox.textContent = err.message;
      errBox.classList.remove("hidden");
    }
  }
}

// ==================== FIRST-TIME & EDITABLE PROFILE ====================
function addProfilePairRow(defaultCls = "7", defaultSubj = "") {
  const container = $("#pf-pairs-container");
  const isFirst = container.children.length === 0;
  const row = document.createElement("div");
  row.className = "pair-row";
  row.innerHTML = `
    <select class="pair-class" required>
      ${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}" ${String(i + 1) === String(defaultCls) ? "selected" : ""}>Class ${i + 1}</option>`).join("")}
    </select>
    <input class="pair-subject" type="text" list="subject-suggestions" value="${escapeHtml(defaultSubj)}" placeholder="Subject (e.g., Basic Science)" required />
    <button type="button" class="btn btn-danger btn-sm remove-pair-btn ${isFirst ? "hidden" : ""}" title="Remove">✕</button>
  `;
  row.querySelector(".remove-pair-btn").addEventListener("click", () => row.remove());
  container.appendChild(row);
}

function updateAvatarPreview(photoUrl, nameForInitials) {
  state.draftPhotoUrl = photoUrl || "";
  const img = $("#pf-avatar-preview");
  const fb = $("#pf-avatar-fallback");
  const rm = $("#pf-remove-photo-btn");

  if (state.draftPhotoUrl) {
    img.src = state.draftPhotoUrl;
    img.classList.remove("hidden");
    fb.classList.add("hidden");
    rm.classList.remove("hidden");
  } else {
    img.src = "";
    img.classList.add("hidden");
    fb.textContent = ((nameForInitials || "T").trim()[0] || "T").toUpperCase();
    fb.classList.remove("hidden");
    rm.classList.add("hidden");
  }
}

async function compressAvatarFile(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const size = 220;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      const minSide = Math.min(img.width, img.height);
      const sx = (img.width - minSide) / 2;
      const sy = (img.height - minSide) / 2;
      ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/jpeg", 0.75));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Could not read image.")); };
    img.src = url;
  });
}

function openProfileModal(isFirstTime) {
  $("#pf-error").classList.add("hidden");
  $("#pf-link-row").classList.add("hidden");

  $("#profile-modal-title").textContent = isFirstTime ? "Complete Your Teacher Profile" : "Teacher Profile";
  $("#profile-modal-sub").textContent = isFirstTime
    ? "Required once on first sign-in before entering the portal."
    : "Update your details, photo, and Classes & Subjects.";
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

  const box = $("#pf-pairs-container");
  box.innerHTML = "";
  const pairs = Array.isArray(p.assignments) && p.assignments.length
    ? p.assignments
    : [{ classLevel: p.preferredClass || "7", subject: p.preferredSubject || "" }];
  pairs.forEach((pair) => addProfilePairRow(pair.classLevel, pair.subject));

  $("#profile-modal").classList.remove("hidden");
}

async function handleProfileSubmit(e) {
  e.preventDefault();
  const errBox = $("#pf-error");
  errBox.classList.add("hidden");

  try {
    const name = $("#pf-name").value.trim();
    const mobile = $("#pf-mobile").value.trim();
    const email = state.user.email || $("#pf-email").value.trim();
    const designation = $("#pf-designation").value;
    const school = $("#pf-school").value.trim();
    const preferredMedium = $("#pf-medium").value;

    if (!name) throw new Error("Please enter your Full Name.");
    if (!/^\d{10}$/.test(mobile)) throw new Error("Please enter a valid 10-digit Mobile Number.");
    if (!designation) throw new Error("Please select your Designation.");
    if (!school) throw new Error("Please enter your School.");

    const assignments = $$("#pf-pairs-container .pair-row")
      .map((r) => ({ classLevel: r.querySelector(".pair-class").value, subject: r.querySelector(".pair-subject").value.trim() }))
      .filter((x) => x.subject);

    if (!assignments.length) throw new Error("Please enter at least one Class & Subject.");

    const updated = {
      ...state.profile,
      name,
      mobile,
      email,
      designation,
      school,
      photoURL: state.draftPhotoUrl || "",
      preferredMedium,
      assignments,
      preferredClass: state.profile.preferredClass || assignments[0].classLevel,
      preferredSubject: state.profile.preferredSubject || assignments[0].subject,
      profileCompleted: true,
      updatedAt: new Date().toISOString()
    };

    await setDoc(doc(db, "users", state.user.uid), updated, { merge: true });
    state.profile = updated;

    $("#profile-modal").classList.add("hidden");
    $("#landing-view").classList.add("hidden");
    $("#app-shell").classList.remove("hidden");

    updateUserUI();
    applyConcernedContextToForms();
    await Promise.all([loadAllSharedCollections(), loadSavedItems(), loadPortalStatsAndPublicShowcase()]);
    showToast("Profile saved!");
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove("hidden");
  }
}

// ==================== FOLLOW / UNFOLLOW WITH GREEN STATE ====================
function isCurrentlyFollowing() {
  return localStorage.getItem(FOLLOW_KEY) === "1" || state.profile.following === true;
}

function updateFollowButtonsUI(followersCount) {
  const following = isCurrentlyFollowing();
  ["#landing-follow-btn", "#desk-follow-btn", "#mob-follow-btn"].forEach((sel) => {
    const btn = $(sel);
    if (btn) btn.classList.toggle("is-following", following);
  });
  $("#landing-follow-text").textContent = following ? "Following" : "Follow";
  $("#desk-follow-text").textContent = following ? "Following" : "Follow";
  if (typeof followersCount === "number") {
    $("#stat-followers").textContent = String(followersCount);
    $("#desk-followers-count").textContent = String(followersCount);
    $("#mob-followers-count").textContent = String(followersCount);
  }
}

async function handleToggleFollow() {
  if (!db) {
    showToast("Firebase is not connected. Check docs/firebase-config.js.");
    return;
  }
  const currentlyFollowing = isCurrentlyFollowing();
  try {
    const statsRef = doc(db, "portal_stats", "summary");
    const snap = await getDoc(statsRef);
    const currentCount = snap.exists() ? Number(snap.data().followers || 0) : 0;

    if (currentlyFollowing) {
      const nextCount = Math.max(0, currentCount - 1);
      if (snap.exists() && currentCount > 0) {
        await setDoc(statsRef, { followers: nextCount }, { merge: true });
      }
      localStorage.removeItem(FOLLOW_KEY);
      if (state.user) {
        state.profile.following = false;
        await setDoc(doc(db, "users", state.user.uid), { following: false }, { merge: true });
      }
      updateFollowButtonsUI(nextCount);
      showToast("Unfollowed EDuAI.");
    } else {
      const nextCount = currentCount + 1;
      await setDoc(statsRef, { followers: nextCount }, { merge: true });
      localStorage.setItem(FOLLOW_KEY, "1");
      if (state.user) {
        state.profile.following = true;
        await setDoc(doc(db, "users", state.user.uid), { following: true }, { merge: true });
      }
      updateFollowButtonsUI(nextCount);
      showToast("Following EDuAI!");
    }
  } catch (err) {
    showToast(`Follow failed: ${err.message}`);
  }
}

// ==================== HOME ROLE TABS & SHOWCASE ====================
function setHomeRole(role) {
  state.homeRole = role;
  state.homeCategory = "all";
  const isTeacher = role === "teachers";

  $$(".role-tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.role === role));
  $("#teacher-auth-bar").classList.toggle("hidden", !isTeacher);
  $("#teachers-quotes-block").classList.toggle("hidden", !isTeacher);
  $("#students-quotes-block").classList.toggle("hidden", isTeacher);

  $("#showcase-title").textContent = isTeacher ? "Teacher Shared Resources" : "Student Practice & Activities";
  $("#showcase-subtitle").textContent = isTeacher
    ? "Categorized by Class, Medium & Subject — Lesson Plans, Activities & Exams by signed-in users."
    : "Categorized by Class, Medium & Subject — Activities, Worksheets, Exams & Quizzes by signed-in users.";

  renderShowcaseCategoryPills();
  renderHomeShowcase();
}

function renderShowcaseCategoryPills() {
  const pills = state.homeRole === "students"
    ? [{ key: "all", label: "All" }, { key: "activity", label: "Activity / Worksheet" }, { key: "exam", label: "Exam & Quiz" }]
    : [{ key: "all", label: "All" }, { key: "lesson", label: "Lesson Plans" }, { key: "activity", label: "Activity / Worksheet" }, { key: "exam", label: "Exam & Quiz" }];

  const box = $("#showcase-category-pills");
  box.innerHTML = "";
  pills.forEach((p) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `focus-chip ${state.homeCategory === p.key ? "active" : ""}`;
    btn.textContent = p.label;
    btn.addEventListener("click", () => {
      state.homeCategory = p.key;
      renderShowcaseCategoryPills();
      renderHomeShowcase();
    });
    box.appendChild(btn);
  });
}

function populateHomeSubjectFilter(items) {
  const sel = $("#home-filter-subject");
  const prev = sel.value;
  const subjects = Array.from(new Set(items.map((x) => (x.meta?.subject || "").trim()).filter(Boolean))).sort();
  sel.innerHTML = `<option value="all">All Subjects</option>`;
  subjects.forEach((s) => {
    const o = document.createElement("option");
    o.value = s; o.textContent = s;
    sel.appendChild(o);
  });
  if (subjects.includes(prev)) sel.value = prev;
}

function renderHomeShowcase() {
  const isTeacher = state.homeRole === "teachers";
  const allItems = [];
  if (isTeacher) {
    state.sharedLessons.forEach((l) => allItems.push({ kind: "lesson", kindLabel: "Lesson Plan", title: `${l.meta.dayLabel}: ${l.plan.title}`, meta: l.meta, authorName: l.authorName || "Teacher", raw: l }));
  }
  state.sharedActivities.forEach((a) => allItems.push({ kind: "activity", kindLabel: a.meta.type || "Activity / Worksheet", title: a.activity.title, meta: a.meta, authorName: a.authorName || "Teacher", raw: a }));
  state.sharedExams.forEach((e) => allItems.push({ kind: "exam", kindLabel: e.mode === "quiz" ? "MCQ Quiz" : "Exam Paper", title: e.mode === "quiz" ? `${e.meta.subject} — ${e.meta.topic}` : e.paper.exam_title, meta: e.meta, authorName: e.authorName || "Teacher", raw: e }));

  populateHomeSubjectFilter(allItems);

  const clsF = $("#home-filter-class").value, medF = $("#home-filter-medium").value, subjF = $("#home-filter-subject").value;
  const filtered = allItems.filter((item) => {
    if (state.homeCategory !== "all" && item.kind !== state.homeCategory) return false;
    if (clsF !== "all" && String(item.meta.classLevel) !== clsF) return false;
    if (medF !== "all" && (item.meta.medium || "") !== medF) return false;
    if (subjF !== "all" && (item.meta.subject || "") !== subjF) return false;
    return true;
  });

  const container = $("#home-showcase-list");
  if (!filtered.length) {
    container.innerHTML = `<div class="showcase-group-card"><p class="muted" style="margin:0">No shared items match these filters yet.</p></div>`;
    return;
  }

  const groups = new Map();
  filtered.forEach((item) => {
    const key = `Class ${item.meta.classLevel || "?"} • ${item.meta.medium || "English"} • ${item.meta.subject || "General"}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  });

  container.innerHTML = "";
  groups.forEach((groupItems, groupLabel) => {
    const groupCard = document.createElement("div");
    groupCard.className = "showcase-group-card";
    groupCard.innerHTML = `
      <div class="showcase-group-head"><strong>${escapeHtml(groupLabel)}</strong><span class="green-badge">${groupItems.length} resource${groupItems.length === 1 ? "" : "s"}</span></div>
      <div class="showcase-items-grid"></div>`;
    const grid = groupCard.querySelector(".showcase-items-grid");
    groupItems.forEach((item) => {
      const card = document.createElement("div");
      card.className = "showcase-item-card";
      card.innerHTML = `
        <div><span class="${item.kind === "lesson" ? "green-badge" : "tangerine-badge"}">${escapeHtml(item.kindLabel)}</span>
        <div style="font-weight:600;margin-top:6px">${escapeHtml(item.title)}</div><div class="muted mt-sm">By ${escapeHtml(item.authorName)}</div></div>
        <button type="button" class="btn btn-primary btn-sm open-pub-btn">Open</button>`;
      card.querySelector(".open-pub-btn").addEventListener("click", () => openPublicPreview(item));
      grid.appendChild(card);
    });
    container.appendChild(groupCard);
  });
}

function openPublicPreview(item) {
  state.publicPreviewItem = item;
  state.publicPreviewShowAnswers = false;
  $("#pub-prev-title").textContent = item.title;
  $("#pub-prev-meta").textContent = `Class ${item.meta.classLevel} • ${item.meta.medium} • ${item.meta.subject} • By ${item.authorName}`;
  $("#pub-prev-answers-btn").classList.toggle("hidden", item.kind !== "exam");
  renderPublicPreviewBody();
  $("#public-preview-modal").classList.remove("hidden");
}

function renderPublicPreviewBody() {
  const item = state.publicPreviewItem;
  if (!item) return;
  const body = $("#pub-prev-body");
  if (item.kind === "lesson") {
    const plan = item.raw.plan;
    body.innerHTML = `
      <div class="lesson-section"><h4>Objectives</h4><ul>${(plan.learning_objectives || []).map((o) => `<li>${escapeHtml(o)}</li>`).join("")}</ul></div>
      <div class="lesson-section"><h4>Warm-Up (${escapeHtml(plan.warm_up?.duration_mins)}m)</h4><p>${escapeHtml(plan.warm_up?.activity)}</p></div>
      <div class="lesson-section"><h4>Teaching Steps</h4>${(plan.teaching_manual_steps || []).map((s, i) => `
        <div class="lesson-step-card"><strong>Step ${i + 1}: ${escapeHtml(s.step_title)} (${escapeHtml(s.duration_mins)}m)</strong>
        <p class="mt-sm"><strong>Teacher:</strong> ${escapeHtml(s.teacher_activity)}<br/><strong>Student:</strong> ${escapeHtml(s.student_activity)}</p></div>`).join("")}</div>
      <div class="lesson-section"><h4>Homework</h4><p>${escapeHtml(plan.homework)}</p></div>`;
  } else if (item.kind === "activity") {
    const act = item.raw.activity;
    const hasWidget = act.interactive_html && act.interactive_html.trim().length > 20;
    body.innerHTML = `<p><strong>Objective:</strong> ${escapeHtml(act.objective)}</p><div id="pub-sandbox-slot"></div>
      <div class="lesson-section"><h4>Instructions &amp; Content</h4><pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(act.printable_content)}</pre></div>`;
    if (hasWidget) {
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

// ==================== FIREBASE INIT & AUTH GATE ====================
function initFirebase() {
  if (!firebaseConfig?.apiKey || firebaseConfig.apiKey.startsWith("YOUR_")) {
    showToast("Configure docs/firebase-config.js first.");
    return;
  }

  const app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = getFirestore(app);

  loadPortalStatsAndPublicShowcase();

  onAuthStateChanged(auth, async (user) => {
    if (!user || user.isAnonymous) {
      if (user?.isAnonymous) await signOut(auth);
      state.user = null;
      state.isAdmin = false;
      $("#profile-modal").classList.add("hidden");
      $("#app-shell").classList.add("hidden");
      $("#landing-view").classList.remove("hidden");
      loadPortalStatsAndPublicShowcase();
      return;
    }

    state.user = user;
    state.isAdmin = isUserAdmin(user);

    const profileSnap = await getDoc(doc(db, "users", user.uid));
    if (profileSnap.exists()) {
      state.profile = { ...state.profile, ...profileSnap.data() };
    } else {
      state.profile = {
        name: user.displayName || "",
        mobile: "",
        email: user.email || "",
        designation: "",
        school: "",
        photoURL: user.photoURL || "",
        preferredClass: "7",
        preferredSubject: "",
        preferredMedium: "English",
        assignments: [],
        profileCompleted: false,
        following: isCurrentlyFollowing()
      };
    }

    $("#signin-modal").classList.add("hidden");

    if (!state.profile.profileCompleted) {
      $("#app-shell").classList.add("hidden");
      $("#landing-view").classList.remove("hidden");
      openProfileModal(true);
      return;
    }

    $("#profile-modal").classList.add("hidden");
    $("#landing-view").classList.add("hidden");
    $("#app-shell").classList.remove("hidden");

    updateUserUI();
    applyConcernedContextToForms();
    await Promise.all([loadAllSharedCollections(), loadSavedItems(), loadPortalStatsAndPublicShowcase()]);
  });
}

async function loadPortalStatsAndPublicShowcase() {
  if (!db) return;
  try {
    const [statsSnap, books, lessons, acts, exams] = await Promise.all([
      getDoc(doc(db, "portal_stats", "summary")),
      fetchCollection("textbooks"),
      fetchCollection("shared_lessons"),
      fetchCollection("shared_activities"),
      fetchCollection("shared_exams")
    ]);

    state.textbooks = books;
    state.sharedLessons = lessons;
    state.sharedActivities = acts;
    state.sharedExams = exams;

    const followers = statsSnap.exists() ? Number(statsSnap.data().followers || 0) : 0;
    $("#stat-books").textContent = String(books.length);
    $("#stat-lessons").textContent = String(lessons.length);
    $("#stat-activities").textContent = String(acts.length);
    $("#stat-exams").textContent = String(exams.length);
    updateFollowButtonsUI(followers);
    renderHomeShowcase();
  } catch (err) {
    console.warn("Stats/showcase load:", err.message);
  }
}

function updateUserUI() {
  const name = state.profile.name || state.user?.displayName || "Teacher";
  const sub = [state.profile.designation, state.profile.school].filter(Boolean).join(" • ") || (state.user?.email || "");
  $("#desk-user-name").textContent = name;
  $("#desk-user-sub").textContent = sub;
  $("#desk-admin-badge").classList.toggle("hidden", !state.isAdmin);
  $("#mob-admin-badge").classList.toggle("hidden", !state.isAdmin);

  const photo = state.profile.photoURL || "";
  const initial = (name.trim()[0] || "T").toUpperCase();
  if (photo) {
    $("#desk-avatar-img").src = photo; $("#desk-avatar-img").classList.remove("hidden");
    $("#desk-avatar-fallback").classList.add("hidden");
    $("#mob-avatar-img").src = photo; $("#mob-avatar-img").classList.remove("hidden");
    $("#mob-avatar-fallback").classList.add("hidden");
  } else {
    $("#desk-avatar-img").classList.add("hidden");
    $("#desk-avatar-fallback").textContent = initial; $("#desk-avatar-fallback").classList.remove("hidden");
    $("#mob-avatar-img").classList.add("hidden");
    $("#mob-avatar-fallback").classList.remove("hidden");
  }
}

// ==================== FOCUS SWITCHER ====================
function openFocusModal() {
  $("#foc-class").value = state.profile.preferredClass || "7";
  $("#foc-subject").value = state.profile.preferredSubject || "";
  $("#foc-medium").value = state.profile.preferredMedium || "English";

  const chips = $("#focus-registered-chips");
  chips.innerHTML = "";
  (state.profile.assignments || []).forEach((pair) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "focus-chip";
    b.textContent = `Class ${pair.classLevel} • ${pair.subject}`;
    b.addEventListener("click", () => {
      $("#foc-class").value = pair.classLevel;
      $("#foc-subject").value = pair.subject;
    });
    chips.appendChild(b);
  });
  $("#focus-modal").classList.remove("hidden");
}

function applyConcernedContextToForms() {
  const { preferredClass, preferredSubject, preferredMedium } = state.profile;
  if (!preferredClass || !preferredSubject) return;

  ["lesson", "act", "exam", "tb"].forEach((p) => {
    const c = $(`#${p}-class`);
    const s = $(`#${p}-subject`);
    const m = $(`#${p}-medium`);
    if (c) c.value = preferredClass;
    if (s) s.value = preferredSubject;
    if (m) m.value = preferredMedium || "English";
  });

  $("#context-summary").textContent = state.showAllConcerned
    ? "Showing All Classes & Subjects"
    : `Focused: Class ${preferredClass} • ${preferredSubject} • ${preferredMedium}`;
  $("#toggle-filter-scope-btn").textContent = state.showAllConcerned ? "Show Only Mine" : "Show All Classes";
  refreshAllBookDropdowns();
}

function matchesConcerned(itemMetaOrBook) {
  if (state.showAllConcerned || !state.profile.preferredClass || !state.profile.preferredSubject) return true;
  const clsMatch = String(itemMetaOrBook.classLevel) === String(state.profile.preferredClass);
  const userSubj = state.profile.preferredSubject.trim().toLowerCase();
  const itemSubj = (itemMetaOrBook.subject || "").trim().toLowerCase();
  return clsMatch && (!userSubj || itemSubj.includes(userSubj) || userSubj.includes(itemSubj));
}

// ==================== SHARED & SAVED COLLECTIONS ====================
async function fetchCollection(colName) {
  if (!db) return [];
  const q = query(collection(db, colName), orderBy("createdAt", "desc"));
  const snap = await getDocs(q);
  const items = [];
  snap.forEach((d) => items.push(d.data()));
  return items;
}

async function loadAllSharedCollections() {
  if (!db) return;
  const [books, lessons, acts, exams] = await Promise.all([
    fetchCollection("textbooks"),
    fetchCollection("shared_lessons"),
    fetchCollection("shared_activities"),
    fetchCollection("shared_exams")
  ]);
  state.textbooks = books;
  state.sharedLessons = lessons;
  state.sharedActivities = acts;
  state.sharedExams = exams;
  renderAllLists();
}

function renderAllLists() {
  renderTextbooksList();
  refreshAllBookDropdowns();
  renderSharedLessons();
  renderSharedActivities();
  renderSharedExams();
  renderSavedList();
}

async function adminDeleteSharedItem(colName, itemId) {
  if (!state.isAdmin) { showToast("Admin only."); return; }
  if (!confirm("Admin Delete: Permanently delete this item for all users?")) return;
  try {
    await deleteDoc(doc(db, colName, itemId));
    await loadAllSharedCollections();
    await loadPortalStatsAndPublicShowcase();
    showToast("Deleted by Admin.");
  } catch (err) {
    showToast(`Delete failed: ${err.message}`);
  }
}

async function loadSavedItems() {
  if (!db || !state.user) return;
  try {
    const q = query(collection(db, "users", state.user.uid, "saved"), orderBy("savedAt", "desc"));
    const snap = await getDocs(q);
    const items = [];
    snap.forEach((d) => items.push(d.data()));
    state.savedItems = items;
    localStorage.setItem(`lq_saved_${state.user.uid}`, JSON.stringify(items));
    renderSavedList();
  } catch {
    const cached = localStorage.getItem(`lq_saved_${state.user.uid}`);
    state.savedItems = cached ? JSON.parse(cached) : [];
    renderSavedList();
  }
}

async function saveToPersonalLibrary(savedType, title, payload) {
  if (!state.user || !db) return;
  const record = { id: payload.id || `${savedType}_${Date.now()}`, savedType, title, savedAt: new Date().toISOString(), payload };
  await setDoc(doc(db, "users", state.user.uid, "saved", record.id), record);
  await loadSavedItems();
  showToast("Saved to your Saved tab!");
}

async function removeSavedItem(id) {
  if (!state.user || !db) return;
  await deleteDoc(doc(db, "users", state.user.uid, "saved", id));
  await loadSavedItems();
  showToast("Removed from Saved.");
}

function renderSavedList() {
  const count = state.savedItems.length;
  $("#saved-badge-desk").textContent = String(count);
  $("#saved-count-badge").textContent = `${count} saved`;

  const q = $("#saved-search").value.trim().toLowerCase();
  const f = $("#saved-filter").value;
  const filtered = state.savedItems.filter((item) => (f === "all" || item.savedType === f) && (!q || item.title.toLowerCase().includes(q)));

  const list = $("#saved-list");
  list.innerHTML = filtered.length ? "" : `<p class="muted">No saved items yet.</p>`;
  filtered.forEach((item) => {
    const el = document.createElement("div");
    el.className = "library-item";
    el.innerHTML = `
      <div><span class="tangerine-badge">${escapeHtml(item.savedType.toUpperCase())}</span><strong style="margin-left:6px">${escapeHtml(item.title)}</strong></div>
      <div class="library-item-actions">
        <button type="button" class="btn btn-primary btn-sm open-btn">Open</button>
        <button type="button" class="btn btn-danger btn-sm del-btn">Remove</button>
      </div>`;
    el.querySelector(".open-btn").addEventListener("click", () => {
      if (item.savedType === "lesson") { renderLessonOutput(item.payload, true); switchTab("lesson"); }
      else if (item.savedType === "activity") { renderActivityOutput(item.payload, true); switchTab("activity"); }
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
  if (!raw) throw new Error("Model returned empty response.");
  return safeParseJson(raw);
}

// ==================== PDF & IMAGE EXTRACTION ====================
async function compressImageFileToPart(file, maxWidth = 1150) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, maxWidth / img.width);
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      const base64 = canvas.toDataURL("image/jpeg", 0.72).split(",")[1];
      URL.revokeObjectURL(url);
      resolve({ inlineData: { mimeType: "image/jpeg", data: base64 } });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Invalid image")); };
    img.src = url;
  });
}

async function extractPartsFromPdf(file, pdfMode, pageRangeStr, unitQuery, statusEl) {
  statusEl.textContent = "Loading PDF reader...";
  const pdfjsLib = await import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.min.mjs");
  pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.worker.min.mjs";
  const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;

  if (pdfMode === "unit" && unitQuery) {
    statusEl.textContent = `Scanning PDF for "${unitQuery}"...`;
    const maxScan = Math.min(pdf.numPages, 120);
    const pagesText = [];
    for (let p = 1; p <= maxScan; p++) {
      const tc = await (await pdf.getPage(p)).getTextContent();
      pagesText.push({ page: p, text: tc.items.map((it) => it.str).join(" ") });
    }
    const idx = pagesText.findIndex((pt) => pt.text.toLowerCase().includes(unitQuery.toLowerCase()));
    if (idx >= 0) {
      const combined = pagesText.slice(idx, Math.min(pagesText.length, idx + 18)).map((s) => `\n--- Page ${s.page} ---\n${s.text}`).join("");
      if (combined.replace(/\s+/g, "").length > 200) return [{ text: combined.slice(0, 120000) }];
    }
    throw new Error(`Could not locate selectable text for "${unitQuery}". Try PDF Page Range.`);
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

  const imgEnd = Math.min(end, start + 9);
  statusEl.textContent = `Scanned PDF — converting pages ${start}-${imgEnd}...`;
  const parts = [];
  for (let p = start; p <= imgEnd; p++) {
    const page = await pdf.getPage(p);
    const vp = page.getViewport({ scale: 1.35 });
    const canvas = document.createElement("canvas");
    canvas.width = vp.width; canvas.height = vp.height;
    await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
    parts.push({ inlineData: { mimeType: "image/jpeg", data: canvas.toDataURL("image/jpeg", 0.72).split(",")[1] } });
  }
  return parts;
}

// ==================== TEXTBOOKS, LESSON, ACTIVITY, EXAM ====================
const TEXTBOOK_SCHEMA = {
  type: "OBJECT",
  properties: {
    book_summary: { type: "STRING" },
    units: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: { unit_number: { type: "STRING" }, unit_title: { type: "STRING" }, summary: { type: "STRING" }, key_concepts: { type: "ARRAY", items: { type: "STRING" } }, cos: { type: "ARRAY", items: { type: "STRING" } } },
        required: ["unit_number", "unit_title", "summary", "key_concepts", "cos"]
      }
    }
  },
  required: ["book_summary", "units"]
};

async function handleTextbookSubmit(e) {
  e.preventDefault();
  const statusEl = $("#tb-status"), errEl = $("#tb-error");
  statusEl.classList.add("hidden"); errEl.classList.add("hidden");
  const sourceType = $("#tb-source-type").value, pdfMode = $("#tb-pdf-mode").value;
  const classLevel = $("#tb-class").value, subject = $("#tb-subject").value.trim(), medium = $("#tb-medium").value, title = $("#tb-title").value.trim(), extraNotes = $("#tb-notes").value.trim();
  const btn = $("#tb-submit-btn"); btn.disabled = true;

  try {
    statusEl.classList.remove("hidden");
    let parts = [];
    if (sourceType === "pdf") {
      const file = $("#tb-pdf-file").files[0]; if (!file) throw new Error("Select a PDF file.");
      parts = await extractPartsFromPdf(file, pdfMode, $("#tb-pdf-pages").value, $("#tb-pdf-unit-query").value.trim(), statusEl);
    } else {
      const files = Array.from($("#tb-images-files").files || []).slice(0, 10);
      if (!files.length) throw new Error("Select textbook images.");
      statusEl.textContent = `Compressing ${files.length} image(s)...`;
      parts = await Promise.all(files.map((f) => compressImageFileToPart(f)));
    }
    statusEl.textContent = "Extracting Units & all COs...";
    const extracted = await callBackend({
      taskType: "accurate",
      systemPrompt: "Extract EVERY Unit/Chapter, summary, key_concepts, and ALL COs per unit (3-6 measurable COs per unit, e.g. 'CO1: ...').",
      parts: [{ text: `Title: ${title}\nClass: ${classLevel}\nSubject: ${subject}\nMedium: ${medium}\n${extraNotes ? `Notes: ${extraNotes}\n` : ""}Extract Units & COs.` }, ...parts],
      responseSchema: TEXTBOOK_SCHEMA
    });
    if (!extracted.units?.length) throw new Error("No units detected.");
    const bookRecord = {
      id: `book_${Date.now()}`, createdAt: new Date().toISOString(), classLevel, subject, medium, title,
      sourceType: sourceType === "pdf" ? "PDF" : "Images", book_summary: extracted.book_summary || "", units: extracted.units,
      authorId: state.user.uid, authorName: state.profile.name || state.user.email, authorSchool: state.profile.school || ""
    };
    await setDoc(doc(db, "textbooks", bookRecord.id), bookRecord);
    await Promise.all([loadAllSharedCollections(), loadPortalStatsAndPublicShowcase()]);
    renderSelectedTextbook(bookRecord);
    showToast(`Extracted ${bookRecord.units.length} units & published!`);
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
  const list = $("#tb-list");
  list.innerHTML = filtered.length ? "" : `<p class="muted">No textbooks match your Class/Subject filter.</p>`;
  filtered.forEach((b) => {
    const totalCos = (b.units || []).reduce((acc, u) => acc + (u.cos?.length || 0), 0);
    const el = document.createElement("div"); el.className = "library-item";
    el.innerHTML = `
      <div><span class="green-badge">Class ${escapeHtml(b.classLevel)} • ${escapeHtml(b.subject)}</span> <strong style="margin-left:6px">${escapeHtml(b.title)}</strong>
      <div class="muted mt-sm">${b.units.length} Units • ${totalCos} COs • By ${escapeHtml(b.authorName)}</div></div>
      <div class="library-item-actions"><button type="button" class="btn btn-primary btn-sm open-btn">View</button>
      ${state.isAdmin ? `<button type="button" class="btn btn-danger btn-sm admin-del-btn">🗑️</button>` : ""}</div>`;
    el.querySelector(".open-btn").addEventListener("click", () => renderSelectedTextbook(b));
    const d = el.querySelector(".admin-del-btn"); if (d) d.addEventListener("click", () => adminDeleteSharedItem("textbooks", b.id));
    list.appendChild(el);
  });
}

function jumpWithBook(tab, prefix) {
  if (!state.selectedTextbook) return;
  const b = state.selectedTextbook;
  $(`#${prefix}-class`).value = b.classLevel; $(`#${prefix}-subject`).value = b.subject; $(`#${prefix}-medium`).value = b.medium;
  populateBookDropdown(prefix); $(`#${prefix}-book-select`).value = b.id; renderUnitAndCoPicker(prefix, b.id); switchTab(tab);
}

function populateBookDropdown(prefix) {
  const cls = $(`#${prefix}-class`).value, subj = $(`#${prefix}-subject`).value.trim().toLowerCase(), sel = $(`#${prefix}-book-select`), prev = sel.value;
  const matching = state.textbooks.filter((b) => String(b.classLevel) === String(cls) && (!subj || b.subject.toLowerCase().includes(subj) || subj.includes(b.subject.toLowerCase())));
  sel.innerHTML = `<option value="">-- Manual Topic --</option>`;
  matching.forEach((b) => { const o = document.createElement("option"); o.value = b.id; o.textContent = `${b.title} (${b.units.length} Units)`; sel.appendChild(o); });
  if (matching.some((b) => b.id === prev)) sel.value = prev;
}
function refreshAllBookDropdowns() { ["lesson", "act", "exam"].forEach(populateBookDropdown); }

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

const LESSON_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" }, mapped_units: { type: "ARRAY", items: { type: "STRING" } }, mapped_cos: { type: "ARRAY", items: { type: "STRING" } }, learning_objectives: { type: "ARRAY", items: { type: "STRING" } },
    warm_up: { type: "OBJECT", properties: { duration_mins: { type: "INTEGER" }, activity: { type: "STRING" } }, required: ["duration_mins", "activity"] },
    teaching_manual_steps: { type: "ARRAY", items: { type: "OBJECT", properties: { step_title: { type: "STRING" }, duration_mins: { type: "INTEGER" }, teacher_activity: { type: "STRING" }, student_activity: { type: "STRING" }, blackboard_or_tlm: { type: "STRING" } }, required: ["step_title", "duration_mins", "teacher_activity", "student_activity", "blackboard_or_tlm"] } },
    discussion_prompt: { type: "STRING" },
    exit_ticket: { type: "ARRAY", items: { type: "OBJECT", properties: { question: { type: "STRING" }, answer: { type: "STRING" } }, required: ["question", "answer"] } },
    homework: { type: "STRING" }
  },
  required: ["title", "mapped_units", "mapped_cos", "learning_objectives", "warm_up", "teaching_manual_steps", "discussion_prompt", "exit_ticket", "homework"]
};

async function handleLessonSubmit(e) {
  e.preventDefault();
  const errBox = $("#lesson-error"); errBox.classList.add("hidden");
  const ctx = getBookCtx("lesson"), manualTopic = $("#lesson-manual-topic").value.trim();
  if (!ctx && !manualTopic) { errBox.textContent = "Select a Textbook or enter a Topic."; errBox.classList.remove("hidden"); return; }
  const meta = {
    classLevel: $("#lesson-class").value, subject: $("#lesson-subject").value.trim(), medium: $("#lesson-medium").value,
    dayLabel: $("#lesson-day").value.trim(), duration: Number($("#lesson-duration").value) || 40,
    resources: $$('input[name="lesson-resource"]:checked').map((x) => x.value).join(", ") || "Blackboard",
    topic: manualTopic || ctx.units.map((u) => u.unit_title).join(", ")
  };
  const btn = $("#lesson-submit-btn"); btn.disabled = true; btn.textContent = "Generating...";
  try {
    const res = await callBackend({
      taskType: meta.medium === "English" ? "fast" : "accurate",
      systemPrompt: "Create a practical, timed one-day Lesson Plan & Teaching Manual aligned to the selected Units and COs.",
      parts: [{ text: `Class: ${meta.classLevel}\nSubject: ${meta.subject}\nMedium: ${meta.medium}\nDay: ${meta.dayLabel}\nDuration: ${meta.duration} mins\nResources: ${meta.resources}\nTopic: ${meta.topic}\n${ctx ? `\nUnits:\n${ctx.units.map((u) => `Unit ${u.unit_number} (${u.unit_title}): ${u.summary}`).join("\n")}\nCOs:\n${ctx.cos.join("\n")}` : ""}` }],
      responseSchema: LESSON_SCHEMA
    });
    state.currentLesson = { id: `lesson_${Date.now()}`, createdAt: new Date().toISOString(), meta, plan: res, authorId: state.user.uid, authorName: state.profile.name || state.user.email, authorSchool: state.profile.school || "" };
    renderLessonOutput(state.currentLesson, false);
  } catch (err) { errBox.textContent = err.message; errBox.classList.remove("hidden"); }
  finally { btn.disabled = false; btn.textContent = "Generate Day Lesson Plan"; }
}

function renderLessonOutput(rec, isPub) {
  state.currentLesson = rec;
  const { meta, plan } = rec;
  $("#lesson-output-section").classList.remove("hidden");
  $("#lesson-output-title").textContent = `${meta.dayLabel}: ${plan.title}`;
  $("#lesson-meta-summary").textContent = `Class ${meta.classLevel} • ${meta.subject} • ${meta.duration} mins • By ${rec.authorName}`;
  $("#lesson-author-badge").textContent = isPub ? `Shared by ${rec.authorName}` : "Draft";
  $("#lesson-plan-container").innerHTML = `
    <h3>${escapeHtml(meta.dayLabel)} — ${escapeHtml(plan.title)}</h3>
    <p class="muted">Class ${escapeHtml(meta.classLevel)} | ${escapeHtml(meta.subject)} | Author: ${escapeHtml(rec.authorName)}</p>
    <div class="lesson-section"><h4>Units &amp; COs</h4><ul>${(plan.mapped_cos || []).map((c) => `<li>${escapeHtml(c)}</li>`).join("")}</ul></div>
    <div class="lesson-section"><h4>Objectives</h4><ul>${(plan.learning_objectives || []).map((o) => `<li>${escapeHtml(o)}</li>`).join("")}</ul></div>
    <div class="lesson-section"><div class="lesson-section-header"><h4>Warm-Up</h4><span class="tangerine-badge">${escapeHtml(plan.warm_up?.duration_mins)}m</span></div><p>${escapeHtml(plan.warm_up?.activity)}</p></div>
    <div class="lesson-section"><h4>Teaching Manual</h4>${(plan.teaching_manual_steps || []).map((s, i) => `
      <div class="lesson-step-card"><div class="lesson-section-header"><strong>Step ${i + 1}: ${escapeHtml(s.step_title)}</strong><span class="tangerine-badge">${escapeHtml(s.duration_mins)}m</span></div>
      <div class="lesson-step-grid"><div><strong>Teacher:</strong> ${escapeHtml(s.teacher_activity)}</div><div><strong>Student:</strong> ${escapeHtml(s.student_activity)}</div></div>
      <small class="muted">TLM/Board: ${escapeHtml(s.blackboard_or_tlm)}</small></div>`).join("")}</div>
    <div class="lesson-section"><h4>Exit Ticket</h4><ol>${(plan.exit_ticket || []).map((q) => `<li>${escapeHtml(q.question)} <span class="muted">(${escapeHtml(q.answer)})</span></li>`).join("")}</ol></div>
    <div class="lesson-section"><h4>Homework</h4><p>${escapeHtml(plan.homework)}</p></div>`;
}

function renderSharedLessons() {
  const q = $("#shared-lessons-search").value.trim().toLowerCase();
  const filtered = state.sharedLessons.filter((l) => matchesConcerned(l.meta) && (!q || `${l.plan.title} ${l.authorName}`.toLowerCase().includes(q)));
  const list = $("#shared-lessons-list"); list.innerHTML = filtered.length ? "" : `<p class="muted">No shared lesson plans match your filter.</p>`;
  filtered.forEach((item) => {
    const el = document.createElement("div"); el.className = "library-item";
    el.innerHTML = `
      <div><span class="green-badge">Class ${escapeHtml(item.meta.classLevel)} • ${escapeHtml(item.meta.subject)}</span> <strong style="margin-left:6px">${escapeHtml(item.meta.dayLabel)}: ${escapeHtml(item.plan.title)}</strong>
      <div class="muted mt-sm">By ${escapeHtml(item.authorName)}</div></div>
      <div class="library-item-actions"><button type="button" class="btn btn-primary btn-sm open-btn">Open</button>${state.isAdmin ? `<button type="button" class="btn btn-danger btn-sm admin-del-btn">🗑️</button>` : ""}</div>`;
    el.querySelector(".open-btn").addEventListener("click", () => renderLessonOutput(item, true));
    const d = el.querySelector(".admin-del-btn"); if (d) d.addEventListener("click", () => adminDeleteSharedItem("shared_lessons", item.id));
    list.appendChild(el);
  });
}

const ACTIVITY_SCHEMA = {
  type: "OBJECT",
  properties: { title: { type: "STRING" }, objective: { type: "STRING" }, teacher_instructions: { type: "STRING" }, student_steps: { type: "ARRAY", items: { type: "STRING" } }, interactive_html: { type: "STRING" }, printable_content: { type: "STRING" }, answer_key: { type: "STRING" } },
  required: ["title", "objective", "teacher_instructions", "student_steps", "interactive_html", "printable_content", "answer_key"]
};

async function handleActivitySubmit(e) {
  e.preventDefault();
  const errBox = $("#act-error"); errBox.classList.add("hidden");
  const ctx = getBookCtx("act"), topic = $("#act-topic").value.trim() || ctx?.units.map((u) => u.unit_title).join(", ") || "";
  if (!topic) { errBox.textContent = "Select a Textbook or enter a Topic."; errBox.classList.remove("hidden"); return; }
  const meta = { classLevel: $("#act-class").value, subject: $("#act-subject").value.trim(), medium: $("#act-medium").value, type: $("#act-type").value, topic, instructions: $("#act-instructions").value.trim() };
  const btn = $("#act-submit-btn"); btn.disabled = true; btn.textContent = "Creating...";
  try {
    const isWidget = ["Interactive Game", "Puzzle", "Interactive Simulator", "Image / SVG Diagram"].includes(meta.type);
    const res = await callBackend({
      taskType: isWidget || meta.medium !== "English" ? "accurate" : "fast",
      systemPrompt: isWidget ? "Generate a complete self-contained single-file HTML5+CSS+JS interactive widget/SVG in interactive_html with NO external URLs/CDNs, responsive & fun." : "Leave interactive_html empty and put rich structured content in printable_content.",
      parts: [{ text: `Type: ${meta.type}\nClass: ${meta.classLevel}\nSubject: ${meta.subject}\nMedium: ${meta.medium}\nTopic: ${meta.topic}\n${meta.instructions ? `Notes: ${meta.instructions}\n` : ""}${ctx ? `\nUnits:\n${ctx.units.map((u) => u.summary).join("\n")}\nCOs:\n${ctx.cos.join("\n")}` : ""}` }],
      responseSchema: ACTIVITY_SCHEMA
    });
    state.currentActivity = { id: `act_${Date.now()}`, createdAt: new Date().toISOString(), meta, activity: res, authorId: state.user.uid, authorName: state.profile.name || state.user.email, authorSchool: state.profile.school || "" };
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
  const list = $("#shared-act-list"); list.innerHTML = filtered.length ? "" : `<p class="muted">No shared activities match your filter.</p>`;
  filtered.forEach((item) => {
    const el = document.createElement("div"); el.className = "library-item";
    el.innerHTML = `
      <div><span class="tangerine-badge">${escapeHtml(item.meta.type)}</span> <strong style="margin-left:6px">${escapeHtml(item.activity.title)}</strong>
      <div class="muted mt-sm">Class ${escapeHtml(item.meta.classLevel)} • By ${escapeHtml(item.authorName)}</div></div>
      <div class="library-item-actions"><button type="button" class="btn btn-primary btn-sm open-btn">Open</button>${state.isAdmin ? `<button type="button" class="btn btn-danger btn-sm admin-del-btn">🗑️</button>` : ""}</div>`;
    el.querySelector(".open-btn").addEventListener("click", () => renderActivityOutput(item, true));
    const d = el.querySelector(".admin-del-btn"); if (d) d.addEventListener("click", () => adminDeleteSharedItem("shared_activities", item.id));
    list.appendChild(el);
  });
}

const QUIZ_SCHEMA = {
  type: "OBJECT",
  properties: {
    questions: { type: "ARRAY", items: { type: "OBJECT", properties: { subject: { type: "STRING" }, question: { type: "STRING" }, option_a: { type: "STRING" }, option_b: { type: "STRING" }, option_c: { type: "STRING" }, option_d: { type: "STRING" }, correct_answer: { type: "STRING", enum: ["A", "B", "C", "D"] }, explanation: { type: "STRING" }, image_url: { type: "STRING" } }, required: ["subject", "question", "option_a", "option_b", "option_c", "option_d", "correct_answer", "explanation", "image_url"] } }
  },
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
  const mode = $("#exam-mode").value, ctx = getBookCtx("exam"), topic = $("#exam-topic").value.trim() || ctx?.units.map((u) => u.unit_title).join(", ") || "Assessment";
  const meta = { mode, classLevel: $("#exam-class").value, subject: $("#exam-subject").value.trim(), medium: $("#exam-medium").value, topic, qCount: Number($("#exam-q-count").value) || 10, difficulty: $("#exam-difficulty").value, examTitle: $("#exam-title").value.trim(), totalMarks: Number($("#exam-marks").value) || 40, timeAllowed: $("#exam-time").value.trim(), notes: $("#exam-notes").value.trim() };
  const btn = $("#exam-submit-btn"); btn.disabled = true; btn.textContent = "Generating...";
  try {
    const contextText = (ctx ? `\nUnits:\n${ctx.units.map((u) => u.summary).join("\n")}\nCOs:\n${ctx.cos.join("\n")}` : "") + (meta.notes ? `\nNotes:\n${meta.notes}` : "");
    const author = { authorId: state.user.uid, authorName: state.profile.name || state.user.email, authorSchool: state.profile.school || "" };
    if (mode === "quiz") {
      const res = await callBackend({ taskType: meta.medium === "English" ? "fast" : "accurate", systemPrompt: "Generate clean MCQs with 4 distinct options, 1 correct_answer (A/B/C/D), and empty image_url.", parts: [{ text: `Generate ${meta.qCount} MCQs for Class ${meta.classLevel} ${meta.subject} (${meta.medium}, ${meta.difficulty}) on ${meta.topic}.${contextText}` }], responseSchema: QUIZ_SCHEMA });
      state.currentExam = { id: `exam_${Date.now()}`, createdAt: new Date().toISOString(), mode: "quiz", meta, questions: res.questions || [], ...author };
    } else {
      const res = await callBackend({ taskType: "accurate", systemPrompt: "Create a structured multi-section Question Paper whose section marks sum exactly to total_marks, mapping every question to a CO.", parts: [{ text: `Exam: ${meta.examTitle}\nClass ${meta.classLevel} ${meta.subject} (${meta.medium})\nMarks: ${meta.totalMarks}\nTime: ${meta.timeAllowed}\nTopic: ${meta.topic}${contextText}` }], responseSchema: EXAM_PAPER_SCHEMA });
      state.currentExam = { id: `exam_${Date.now()}`, createdAt: new Date().toISOString(), mode: "exam", meta, paper: res, ...author };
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
  const list = $("#shared-exam-list"); list.innerHTML = filtered.length ? "" : `<p class="muted">No shared exams/quizzes match your filter.</p>`;
  filtered.forEach((item) => {
    const el = document.createElement("div"); el.className = "library-item";
    const title = item.mode === "quiz" ? `${item.meta.subject} — ${item.meta.topic}` : item.paper.exam_title;
    el.innerHTML = `
      <div><span class="${item.mode === "quiz" ? "green-badge" : "tangerine-badge"}">${item.mode === "quiz" ? "Quiz" : "Exam"}</span> <strong style="margin-left:6px">Class ${escapeHtml(item.meta.classLevel)} • ${escapeHtml(title)}</strong><div class="muted mt-sm">By ${escapeHtml(item.authorName)}</div></div>
      <div class="library-item-actions"><button type="button" class="btn btn-primary btn-sm open-btn">Open</button>${state.isAdmin ? `<button type="button" class="btn btn-danger btn-sm admin-del-btn">🗑️</button>` : ""}</div>`;
    el.querySelector(".open-btn").addEventListener("click", () => { state.showAllExamAnswers = false; renderExamOutput(item, true); });
    const d = el.querySelector(".admin-del-btn"); if (d) d.addEventListener("click", () => adminDeleteSharedItem("shared_exams", item.id));
    list.appendChild(el);
  });
}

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

  // Role Tabs
  $$(".role-tab-btn").forEach((btn) => btn.addEventListener("click", () => setHomeRole(btn.dataset.role)));
  setHomeRole("teachers");

  // Home Showcase & Public Preview
  ["#home-filter-class", "#home-filter-medium", "#home-filter-subject"].forEach((s) => $(s).addEventListener("change", renderHomeShowcase));
  $("#close-pub-prev-btn").addEventListener("click", () => $("#public-preview-modal").classList.add("hidden"));
  $("#public-preview-modal").addEventListener("click", (e) => { if (e.target.id === "public-preview-modal") $("#public-preview-modal").classList.add("hidden"); });
  $("#pub-prev-answers-btn").addEventListener("click", () => { state.publicPreviewShowAnswers = !state.publicPreviewShowAnswers; renderPublicPreviewBody(); });
  $("#pub-prev-print-btn").addEventListener("click", () => window.print());

  // Sign In Modal (Email/Password Show-Hide + Google)
  $("#open-signin-btn").addEventListener("click", openSigninModal);
  $("#close-signin-btn").addEventListener("click", () => $("#signin-modal").classList.add("hidden"));
  $("#signin-modal").addEventListener("click", (e) => { if (e.target.id === "signin-modal") $("#signin-modal").classList.add("hidden"); });
  $("#si-toggle-pass-btn").addEventListener("click", () => {
    const inp = $("#si-password");
    const isPass = inp.type === "password";
    inp.type = isPass ? "text" : "password";
    $("#si-toggle-pass-btn").textContent = isPass ? "🙈" : "👁️";
  });
  $("#signin-form").addEventListener("submit", handleSigninEmail);
  $("#si-create-email-btn").addEventListener("click", handleCreateEmailLogin);
  $("#si-google-btn").addEventListener("click", handleSigninGoogle);

  // First-Time & Editable Teacher Profile + Photo Upload (Camera / Files / Link)
  $("#desk-open-profile-btn").addEventListener("click", () => openProfileModal(false));
  $("#mob-open-profile-btn").addEventListener("click", () => openProfileModal(false));
  $("#close-profile-btn").addEventListener("click", () => $("#profile-modal").classList.add("hidden"));
  $("#pf-signout-btn").addEventListener("click", () => auth && signOut(auth));
  $("#pf-add-pair-btn").addEventListener("click", () => addProfilePairRow("7", ""));
  $("#pf-name").addEventListener("input", () => {
    if (!state.draftPhotoUrl) $("#pf-avatar-fallback").textContent = ($("#pf-name").value.trim()[0] || "T").toUpperCase();
  });

  $("#pf-camera-btn").addEventListener("click", () => $("#pf-camera-input").click());
  $("#pf-files-btn").addEventListener("click", () => $("#pf-files-input").click());
  $("#pf-link-toggle-btn").addEventListener("click", () => $("#pf-link-row").classList.toggle("hidden"));
  $("#pf-remove-photo-btn").addEventListener("click", () => updateAvatarPreview("", $("#pf-name").value));

  ["#pf-camera-input", "#pf-files-input"].forEach((sel) => {
    $(sel).addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const dataUrl = await compressAvatarFile(file);
        updateAvatarPreview(dataUrl, $("#pf-name").value);
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  $("#pf-apply-link-btn").addEventListener("click", () => {
    const url = $("#pf-photo-link").value.trim();
    if (!/^https?:\/\/.+/i.test(url)) {
      showToast("Enter a valid http/https image URL.");
      return;
    }
    updateAvatarPreview(url, $("#pf-name").value);
    $("#pf-link-row").classList.add("hidden");
  });

  $("#profile-form").addEventListener("submit", handleProfileSubmit);

  // Follow / Unfollow & Sign Out
  ["#landing-follow-btn", "#desk-follow-btn", "#mob-follow-btn"].forEach((s) => $(s).addEventListener("click", handleToggleFollow));
  ["#desk-signout-btn", "#mob-signout-btn"].forEach((s) => $(s).addEventListener("click", () => auth && signOut(auth)));

  $$(".nav-item, .mob-nav-btn").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));

  // Focus Modal
  $("#change-context-btn").addEventListener("click", openFocusModal);
  $("#close-focus-btn").addEventListener("click", () => $("#focus-modal").classList.add("hidden"));
  $("#toggle-filter-scope-btn").addEventListener("click", () => {
    state.showAllConcerned = !state.showAllConcerned;
    applyConcernedContextToForms();
    renderAllLists();
  });
  $("#focus-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    state.profile.preferredClass = $("#foc-class").value;
    state.profile.preferredSubject = $("#foc-subject").value.trim();
    state.profile.preferredMedium = $("#foc-medium").value;
    await setDoc(doc(db, "users", state.user.uid), {
      preferredClass: state.profile.preferredClass,
      preferredSubject: state.profile.preferredSubject,
      preferredMedium: state.profile.preferredMedium
    }, { merge: true });
    $("#focus-modal").classList.add("hidden");
    applyConcernedContextToForms();
    renderAllLists();
    showToast(`Focused on Class ${state.profile.preferredClass} • ${state.profile.preferredSubject}`);
  });

  // Textbooks
  $("#tb-source-type").addEventListener("change", () => {
    const isPdf = $("#tb-source-type").value === "pdf";
    $("#tb-pdf-group").classList.toggle("hidden", !isPdf);
    $("#tb-pdf-mode-group").classList.toggle("hidden", !isPdf);
    $("#tb-images-group").classList.toggle("hidden", isPdf);
  });
  $("#tb-pdf-mode").addEventListener("change", () => {
    const isUnit = $("#tb-pdf-mode").value === "unit";
    $("#tb-range-group").classList.toggle("hidden", isUnit);
    $("#tb-unit-group").classList.toggle("hidden", !isUnit);
  });
  $("#tb-form").addEventListener("submit", handleTextbookSubmit);
  $("#tb-search").addEventListener("input", renderTextbooksList);
  $("#tb-use-lesson-btn").addEventListener("click", () => jumpWithBook("lesson", "lesson"));
  $("#tb-use-activity-btn").addEventListener("click", () => jumpWithBook("activity", "act"));
  $("#tb-use-exam-btn").addEventListener("click", () => jumpWithBook("exam", "exam"));
  $("#tb-save-btn").addEventListener("click", () => state.selectedTextbook && saveToPersonalLibrary("textbook", state.selectedTextbook.title, state.selectedTextbook));

  ["lesson", "act", "exam"].forEach((p) => {
    $(`#${p}-class`).addEventListener("change", () => populateBookDropdown(p));
    $(`#${p}-subject`).addEventListener("input", () => populateBookDropdown(p));
    $(`#${p}-book-select`).addEventListener("change", (e) => renderUnitAndCoPicker(p, e.target.value));
  });

  // Lesson, Activity, Exam & Saved
  $("#lesson-form").addEventListener("submit", handleLessonSubmit);
  $("#lesson-print-btn").addEventListener("click", () => window.print());
  $("#lesson-copy-btn").addEventListener("click", () => state.currentLesson && copyText($("#lesson-plan-container").innerText).then(() => showToast("Copied!")));
  $("#lesson-wa-btn").addEventListener("click", () => state.currentLesson && shareWhatsApp($("#lesson-plan-container").innerText));
  $("#lesson-save-btn").addEventListener("click", () => state.currentLesson && saveToPersonalLibrary("lesson", `${state.currentLesson.meta.dayLabel}: ${state.currentLesson.plan.title}`, state.currentLesson));
  $("#lesson-publish-btn").addEventListener("click", async () => {
    if (!state.currentLesson) return;
    await setDoc(doc(db, "shared_lessons", state.currentLesson.id), state.currentLesson);
    await Promise.all([loadAllSharedCollections(), loadPortalStatsAndPublicShowcase()]);
    renderLessonOutput(state.currentLesson, true);
    showToast("Shared with all teachers!");
  });
  $("#shared-lessons-search").addEventListener("input", renderSharedLessons);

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

  $("#exam-mode").addEventListener("change", () => {
    const isQuiz = $("#exam-mode").value === "quiz";
    $("#exam-quiz-fields").classList.toggle("hidden", !isQuiz);
    $("#exam-paper-fields").classList.toggle("hidden", isQuiz);
  });
  $("#exam-form").addEventListener("submit", handleExamSubmit);
  $("#exam-toggle-answers-btn").addEventListener("click", () => {
    state.showAllExamAnswers = !state.showAllExamAnswers;
    if (state.currentExam) renderExamOutput(state.currentExam, false);
  });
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
