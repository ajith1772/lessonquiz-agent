import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  signInAnonymously,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  signOut
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  getDocs,
  setDoc,
  deleteDoc,
  query,
  orderBy
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

import { firebaseConfig, GENERATE_FUNCTION_URL } from "./firebase-config.js";

// ==================== CONSTANTS & STATE ====================
const STORAGE_KEYS = {
  LIBRARY: "lessonquiz_library_v2",
  SETTINGS: "lessonquiz_settings_v2",
  THEME: "lessonquiz_theme_v1"
};

const DEFAULT_SETTINGS = {
  model: "gemini-3.5-flash-lite",
  functionUrl: ""
};

const state = {
  activeTab: "quiz",
  currentQuiz: null,
  currentLesson: null,
  showAllAnswers: false,
  settings: loadSettings(),
  library: loadLocalLibrary(),
  firebaseReady: false,
  user: null
};

let auth = null;
let db = null;

// ==================== DOM HELPERS ====================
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

function showToast(message) {
  const container = $("#toast-container");
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 3500);
}

// ==================== FIREBASE INITIALIZATION & SYNC ====================
function isFirebaseConfigured() {
  return (
    firebaseConfig?.apiKey &&
    !firebaseConfig.apiKey.startsWith("YOUR_") &&
    firebaseConfig?.projectId &&
    !firebaseConfig.projectId.startsWith("YOUR_")
  );
}

function initFirebase() {
  if (!isFirebaseConfigured()) {
    updateAuthUI(null);
    $("#library-sync-note").textContent =
      "Firebase config not yet set in firebase-config.js — running in offline localStorage mode.";
    return;
  }

  const app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = getFirestore(app);
  state.firebaseReady = true;

  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      try {
        await signInAnonymously(auth);
      } catch (err) {
        console.warn("Anonymous auth failed:", err.message);
      }
      return;
    }

    state.user = user;
    updateAuthUI(user);
    await syncLibraryFromFirestore();
  });
}

function updateAuthUI(user) {
  const btn = $("#auth-btn");
  const txt = $("#auth-status-text");

  if (!state.firebaseReady || !user) {
    txt.textContent = "Local Mode";
    btn.disabled = !state.firebaseReady;
    return;
  }

  btn.disabled = false;
  if (user.isAnonymous) {
    txt.textContent = "Sign in (Sync)";
    $("#library-sync-note").textContent =
      "Saved locally & backed up to this browser session. Sign in with Google to sync across devices.";
  } else {
    const firstName = (user.displayName || user.email || "Teacher").split(" ")[0];
    txt.textContent = `${firstName} • Sign Out`;
    $("#library-sync-note").textContent =
      `Cloud synced to ${user.email || "your Google account"} & cached offline.`;
  }
}

async function handleAuthClick() {
  if (!state.firebaseReady || !auth) return;

  if (state.user && !state.user.isAnonymous) {
    await signOut(auth);
    showToast("Signed out. Switched to local session.");
    return;
  }

  const provider = new GoogleAuthProvider();
  try {
    await signInWithPopup(auth, provider);
    showToast("Signed in with Google! Syncing library...");
  } catch (err) {
    if (err.code === "auth/popup-blocked" || !err.code) {
      await signInWithRedirect(auth, provider);
    } else {
      showToast(`Sign-in error: ${err.message}`);
    }
  }
}

async function syncLibraryFromFirestore() {
  if (!db || !state.user) return;

  try {
    const colRef = collection(db, "users", state.user.uid, "library");
    const q = query(colRef, orderBy("createdAt", "desc"));
    const snap = await getDocs(q);

    const cloudItems = [];
    snap.forEach((docSnap) => cloudItems.push(docSnap.data()));

    const mergedMap = new Map();
    for (const item of cloudItems) mergedMap.set(item.id, item);
    for (const localItem of state.library) {
      if (!mergedMap.has(localItem.id)) {
        mergedMap.set(localItem.id, localItem);
        await setDoc(doc(db, "users", state.user.uid, "library", localItem.id), localItem);
      }
    }

    state.library = Array.from(mergedMap.values()).sort((a, b) =>
      String(b.createdAt).localeCompare(String(a.createdAt))
    );
    saveLocalLibrary();
    if (state.activeTab === "library") renderLibrary();
  } catch (err) {
    console.warn("Firestore sync skipped:", err.message);
  }
}

// ==================== LOCAL STORAGE ====================
function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SETTINGS);
    return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : { ...DEFAULT_SETTINGS };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings() {
  localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(state.settings));
}

function loadLocalLibrary() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.LIBRARY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalLibrary() {
  localStorage.setItem(STORAGE_KEYS.LIBRARY, JSON.stringify(state.library));
  $("#library-badge").textContent = String(state.library.length);
}

// ==================== THEME & AUTO-HIDE HEADER ====================
function initTheme() {
  const saved = localStorage.getItem(STORAGE_KEYS.THEME) || "light";
  applyTheme(saved);

  $("#theme-toggle").addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    applyTheme(next);
    localStorage.setItem(STORAGE_KEYS.THEME, next);
  });
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  $("#theme-icon").textContent = theme === "dark" ? "☀️" : "🌙";
}

function initAutoHideHeader() {
  const header = $("#app-header");
  let lastScrollY = window.scrollY;
  window.addEventListener("scroll", () => {
    const currentY = window.scrollY;
    header.classList.toggle("header-hidden", currentY > 90 && currentY > lastScrollY);
    lastScrollY = currentY;
  }, { passive: true });
}

// ==================== NAVIGATION & SETTINGS ====================
function switchTab(tabName) {
  state.activeTab = tabName;
  $$(".tab-btn").forEach((btn) => btn.classList.toggle("active", btn.dataset.tab === tabName));
  $$(".tab-view").forEach((view) => view.classList.toggle("active", view.id === `view-${tabName}`));
  if (tabName === "library") renderLibrary();
}

function syncModelPills() {
  $("#active-model-pill-quiz").textContent = state.settings.model;
  $("#active-model-pill-lesson").textContent = state.settings.model;
}

function openSettings() {
  $("#setting-model").value = state.settings.model;
  $("#setting-function-url").value = state.settings.functionUrl || "";
  $("#settings-modal").classList.remove("hidden");
}

function closeSettings() {
  $("#settings-modal").classList.add("hidden");
}

// ==================== BACKEND PROXY CALL ====================
function safeParseJson(text) {
  const cleaned = String(text || "")
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "");
  return JSON.parse(cleaned);
}

async function callBackendGenerate({ systemPrompt, userPrompt, responseSchema }) {
  const endpoint = (state.settings.functionUrl || GENERATE_FUNCTION_URL || "").trim();
  if (!endpoint || endpoint.includes("YOUR_SUBDOMAIN") || endpoint.includes("YOUR_HASH")) {
    throw new Error("Please set GENERATE_FUNCTION_URL in docs/firebase-config.js (or override it in Settings).");
  }

  if (!auth || !auth.currentUser) {
    throw new Error("Connecting to Firebase Auth... Please wait 1 second and try again.");
  }

  const idToken = await auth.currentUser.getIdToken();
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`
    },
    body: JSON.stringify({
      model: state.settings.model,
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: "user", parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: 0.4,
        responseMimeType: "application/json",
        responseSchema
      }
    })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || `Backend error (${res.status})`);
  }

  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new Error("Empty AI response. Please try again.");
  }

  return safeParseJson(rawText);
}

// ==================== QUIZ GENERATOR ====================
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
          correct_answer: { type: "STRING", enum: ["A", "B", "C", "D"] },
          explanation: { type: "STRING" },
          image_url: { type: "STRING" }
        },
        required: [
          "subject", "question", "option_a", "option_b",
          "option_c", "option_d", "correct_answer", "explanation", "image_url"
        ]
      }
    }
  },
  required: ["questions"]
};

function validateQuizQuestions(questions, fallbackSubject) {
  if (!Array.isArray(questions)) return [];
  const seen = new Set();
  const valid = [];

  for (const q of questions) {
    const text = String(q.question || "").trim();
    const opts = [q.option_a, q.option_b, q.option_c, q.option_d].map((o) => String(o || "").trim());
    const ans = String(q.correct_answer || "").trim().toUpperCase();

    if (!text || opts.some((o) => !o)) continue;
    if (!["A", "B", "C", "D"].includes(ans)) continue;
    if (new Set(opts.map((o) => o.toLowerCase())).size < 4) continue;

    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    valid.push({
      subject: String(q.subject || fallbackSubject).trim(),
      question: text,
      option_a: opts[0],
      option_b: opts[1],
      option_c: opts[2],
      option_d: opts[3],
      correct_answer: ans,
      explanation: String(q.explanation || "").trim(),
      image_url: String(q.image_url || "").trim()
    });
  }
  return valid;
}

async function handleQuizSubmit(e) {
  e.preventDefault();
  const errBox = $("#quiz-error");
  errBox.classList.add("hidden");

  const meta = {
    classLevel: $("#quiz-class").value,
    subject: $("#quiz-subject").value.trim(),
    topic: $("#quiz-topic").value.trim(),
    medium: $("#quiz-medium").value,
    count: Math.min(30, Math.max(5, Number($("#quiz-count").value) || 10)),
    difficulty: $("#quiz-difficulty").value,
    notes: $("#quiz-notes").value.trim()
  };

  const btn = $("#quiz-submit-btn");
  btn.disabled = true;
  btn.textContent = "Generating Quiz...";

  try {
    const systemPrompt =
      "You are LessonQuiz Agent, an expert SCERT Kerala & school curriculum quiz creator. " +
      "Match vocabulary and cognitive depth strictly to the requested Class level. " +
      "For Malayalam or Bilingual medium, use natural academic Malayalam without awkward literal translations. " +
      "Every question must have 4 completely distinct options, exactly one unambiguous correct_answer (A, B, C, or D), " +
      "no markdown formatting inside fields, and image_url set to an empty string.";

    const userPrompt =
      `Generate exactly ${meta.count} multiple-choice questions.\n` +
      `Class: ${meta.classLevel}\nSubject: ${meta.subject}\nChapter/Topic: ${meta.topic}\n` +
      `Medium: ${meta.medium}\nDifficulty: ${meta.difficulty}\n` +
      (meta.notes ? `Ground questions in these textbook notes:\n${meta.notes}\n` : "");

    const result = await callBackendGenerate({
      systemPrompt,
      userPrompt,
      responseSchema: QUIZ_SCHEMA
    });

    const validated = validateQuizQuestions(result.questions, meta.subject);
    if (!validated.length) throw new Error("Generated questions failed validation. Please try again.");

    state.currentQuiz = {
      id: `quiz_${Date.now()}`,
      type: "quiz",
      createdAt: new Date().toISOString(),
      meta,
      questions: validated
    };
    state.showAllAnswers = false;
    renderQuizOutput();
    showToast(`Generated ${validated.length} verified questions!`);
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.textContent = "Generate Quiz";
  }
}

function renderQuizOutput() {
  if (!state.currentQuiz) return;
  const { meta, questions } = state.currentQuiz;

  $("#quiz-output-section").classList.remove("hidden");
  $("#quiz-output-title").textContent = `${meta.subject} — ${meta.topic}`;
  $("#quiz-meta-summary").textContent =
    `Class ${meta.classLevel} • ${meta.medium} • ${meta.difficulty} • ${questions.length} Questions`;
  $("#quiz-validation-badge").textContent = `${questions.length} Validated`;
  $("#toggle-all-answers-btn").textContent = state.showAllAnswers ? "Hide All Answers" : "Show All Answers";

  const container = $("#quiz-cards-container");
  container.innerHTML = "";

  questions.forEach((q, idx) => {
    const card = document.createElement("article");
    card.className = "quiz-card";
    const showAns = state.showAllAnswers;

    card.innerHTML = `
      <div class="quiz-q-header">
        <span class="quiz-q-num">Q${idx + 1}</span>
        <div class="quiz-q-text">${escapeHtml(q.question)}</div>
      </div>
      <div class="options-grid">
        <div class="option-item ${showAns && q.correct_answer === "A" ? "is-correct" : ""}"><strong>A.</strong> ${escapeHtml(q.option_a)}</div>
        <div class="option-item ${showAns && q.correct_answer === "B" ? "is-correct" : ""}"><strong>B.</strong> ${escapeHtml(q.option_b)}</div>
        <div class="option-item ${showAns && q.correct_answer === "C" ? "is-correct" : ""}"><strong>C.</strong> ${escapeHtml(q.option_c)}</div>
        <div class="option-item ${showAns && q.correct_answer === "D" ? "is-correct" : ""}"><strong>D.</strong> ${escapeHtml(q.option_d)}</div>
      </div>
      <div class="answer-box ${showAns ? "" : "hidden"}">
        <strong>Correct Answer: ${escapeHtml(q.correct_answer)}</strong>
        ${q.explanation ? ` — ${escapeHtml(q.explanation)}` : ""}
      </div>
      <button type="button" class="btn btn-outline toggle-single-ans">
        ${showAns ? "Hide Answer" : "Show Answer"}
      </button>
    `;

    const toggleBtn = card.querySelector(".toggle-single-ans");
    const ansBox = card.querySelector(".answer-box");
    const optionEls = card.querySelectorAll(".option-item");
    const letterMap = { A: 0, B: 1, C: 2, D: 3 };

    toggleBtn.addEventListener("click", () => {
      const isHidden = ansBox.classList.toggle("hidden");
      toggleBtn.textContent = isHidden ? "Show Answer" : "Hide Answer";
      const correctIdx = letterMap[q.correct_answer];
      if (optionEls[correctIdx]) optionEls[correctIdx].classList.toggle("is-correct", !isHidden);
    });

    container.appendChild(card);
  });
}

// ==================== EXPORTERS ====================
function escapeCsvField(value) {
  const str = String(value ?? "").replace(/\r\n/g, "\n").trim();
  return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

function exportQuizCsv() {
  if (!state.currentQuiz) return;
  const headers = ["subject", "question", "option_a", "option_b", "option_c", "option_d", "correct_answer", "image_url"];
  const rows = [headers.join(",")];

  for (const q of state.currentQuiz.questions) {
    rows.push([
      escapeCsvField(q.subject),
      escapeCsvField(q.question),
      escapeCsvField(q.option_a),
      escapeCsvField(q.option_b),
      escapeCsvField(q.option_c),
      escapeCsvField(q.option_d),
      escapeCsvField(q.correct_answer),
      escapeCsvField(q.image_url || "")
    ].join(","));
  }

  const csvContent = "\uFEFF" + rows.join("\r\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const safeName = state.currentQuiz.meta.topic.toLowerCase().replace(/[^a-z0-9]+/gi, "_").slice(0, 40) || "quiz";
  a.href = url;
  a.download = `class${state.currentQuiz.meta.classLevel}_${safeName}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast("CSV downloaded (Google Sheets ready)!");
}

function sanitizeTsvCell(val) {
  return String(val ?? "").replace(/[\t\r\n]+/g, " ").trim();
}

async function copyQuizTsv() {
  if (!state.currentQuiz) return;
  const headers = ["subject", "question", "option_a", "option_b", "option_c", "option_d", "correct_answer", "image_url"];
  const lines = [headers.join("\t")];

  for (const q of state.currentQuiz.questions) {
    lines.push([
      sanitizeTsvCell(q.subject),
      sanitizeTsvCell(q.question),
      sanitizeTsvCell(q.option_a),
      sanitizeTsvCell(q.option_b),
      sanitizeTsvCell(q.option_c),
      sanitizeTsvCell(q.option_d),
      sanitizeTsvCell(q.correct_answer),
      sanitizeTsvCell(q.image_url || "")
    ].join("\t"));
  }

  await copyTextToClipboard(lines.join("\n"));
  showToast("TSV copied! Paste directly into Google Sheets.");
}

function formatQuizForWhatsApp() {
  const { meta, questions } = state.currentQuiz;
  const lines = [`*${meta.subject} — ${meta.topic}*`, `Class ${meta.classLevel} | ${meta.difficulty}`, ""];
  questions.forEach((q, idx) => {
    lines.push(`*${idx + 1}. ${q.question}*`);
    lines.push(`A) ${q.option_a}`, `B) ${q.option_b}`, `C) ${q.option_c}`, `D) ${q.option_d}`, "");
  });
  lines.push("*Answer Key:*", questions.map((q, idx) => `${idx + 1}:${q.correct_answer}`).join("  "));
  return lines.join("\n");
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  document.execCommand("copy");
  ta.remove();
}

async function shareToWhatsApp(text) {
  const encoded = encodeURIComponent(text);
  if (encoded.length > 1800) {
    await copyTextToClipboard(text);
    showToast("Too long for a wa.me link — copied full text! Paste directly in WhatsApp.");
    return;
  }
  window.open(`https://wa.me/?text=${encoded}`, "_blank", "noopener,noreferrer");
}

// ==================== LESSON PLANNER ====================
const LESSON_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" },
    learning_outcomes: { type: "ARRAY", items: { type: "STRING" } },
    warm_up: {
      type: "OBJECT",
      properties: { duration_mins: { type: "INTEGER" }, activity: { type: "STRING" } },
      required: ["duration_mins", "activity"]
    },
    lesson_steps: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          step_title: { type: "STRING" },
          duration_mins: { type: "INTEGER" },
          teacher_activity: { type: "STRING" },
          student_activity: { type: "STRING" }
        },
        required: ["step_title", "duration_mins", "teacher_activity", "student_activity"]
      }
    },
    discussion_prompt: { type: "STRING" },
    exit_ticket: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: { question: { type: "STRING" }, answer: { type: "STRING" } },
        required: ["question", "answer"]
      }
    },
    homework: { type: "STRING" }
  },
  required: ["title", "learning_outcomes", "warm_up", "lesson_steps", "discussion_prompt", "exit_ticket", "homework"]
};

async function handleLessonSubmit(e) {
  e.preventDefault();
  const errBox = $("#lesson-error");
  errBox.classList.add("hidden");

  const checkedResources = $$('input[name="lesson-resource"]:checked').map((el) => el.value);
  const customRes = $("#lesson-custom-resource").value.trim();
  if (customRes) checkedResources.push(customRes);

  const meta = {
    classLevel: $("#lesson-class").value,
    subject: $("#lesson-subject").value.trim(),
    unit: $("#lesson-unit").value.trim(),
    topic: $("#lesson-topic").value.trim(),
    duration: Math.max(20, Number($("#lesson-duration").value) || 40),
    medium: $("#lesson-medium").value,
    resources: checkedResources.length ? checkedResources.join(", ") : "Blackboard"
  };

  const btn = $("#lesson-submit-btn");
  btn.disabled = true;
  btn.textContent = "Creating Lesson Plan...";

  try {
    const systemPrompt =
      "You are LessonQuiz Agent, an expert SCERT Kerala & school pedagogy planner. " +
      "Design practical, engaging, timed classroom teaching manuals tailored to the Class level and available resources. " +
      "Ensure step durations sum close to the total period duration, and provide exactly 3 quick exit_ticket assessment questions.";

    const userPrompt =
      `Create a structured daily lesson plan:\n` +
      `Class: ${meta.classLevel}\nSubject: ${meta.subject}\nUnit/Chapter: ${meta.unit}\n` +
      `Topic: ${meta.topic}\nTotal Period Duration: ${meta.duration} minutes\n` +
      `Language: ${meta.medium}\nAvailable Resources: ${meta.resources}`;

    const plan = await callBackendGenerate({
      systemPrompt,
      userPrompt,
      responseSchema: LESSON_SCHEMA
    });

    state.currentLesson = {
      id: `lesson_${Date.now()}`,
      type: "lesson",
      createdAt: new Date().toISOString(),
      meta,
      plan
    };
    renderLessonOutput();
    showToast("Lesson plan generated!");
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.textContent = "Generate Lesson Plan";
  }
}

function renderLessonOutput() {
  if (!state.currentLesson) return;
  const { meta, plan } = state.currentLesson;

  $("#lesson-output-section").classList.remove("hidden");
  $("#lesson-output-title").textContent = plan.title || meta.topic;
  $("#lesson-meta-summary").textContent =
    `Class ${meta.classLevel} • ${meta.subject} • ${meta.duration} mins • ${meta.medium}`;

  const outcomesHtml = (plan.learning_outcomes || []).map((item) => `<li>${escapeHtml(item)}</li>`).join("");
  const stepsHtml = (plan.lesson_steps || []).map((step, i) => `
    <div class="lesson-step-card">
      <div class="lesson-section-header">
        <strong>Step ${i + 1}: ${escapeHtml(step.step_title)}</strong>
        <span class="tangerine-badge">${escapeHtml(step.duration_mins)} mins</span>
      </div>
      <div class="lesson-step-grid">
        <div><strong>Teacher Activity:</strong><br/>${escapeHtml(step.teacher_activity)}</div>
        <div><strong>Student Activity:</strong><br/>${escapeHtml(step.student_activity)}</div>
      </div>
    </div>`).join("");

  const exitHtml = (plan.exit_ticket || []).map((q, i) => `
    <li><strong>Q${i + 1}:</strong> ${escapeHtml(q.question)}<br/>
    <span class="muted">Answer: ${escapeHtml(q.answer)}</span></li>`).join("");

  $("#lesson-plan-container").innerHTML = `
    <h3>${escapeHtml(plan.title || meta.topic)}</h3>
    <p class="muted">
      <strong>Class:</strong> ${escapeHtml(meta.classLevel)} |
      <strong>Subject:</strong> ${escapeHtml(meta.subject)} |
      <strong>Unit:</strong> ${escapeHtml(meta.unit)} |
      <strong>Duration:</strong> ${escapeHtml(meta.duration)} mins |
      <strong>Resources:</strong> ${escapeHtml(meta.resources)}
    </p>
    <div class="lesson-section"><h4>Learning Outcomes</h4><ul>${outcomesHtml}</ul></div>
    <div class="lesson-section">
      <div class="lesson-section-header">
        <h4>Previous Knowledge &amp; Warm-Up</h4>
        <span class="tangerine-badge">${escapeHtml(plan.warm_up?.duration_mins ?? 5)} mins</span>
      </div>
      <p>${escapeHtml(plan.warm_up?.activity || "")}</p>
    </div>
    <div class="lesson-section"><h4>Core Lesson Delivery</h4>${stepsHtml}</div>
    <div class="lesson-section"><h4>Interactive Classroom Discussion Prompt</h4><p>${escapeHtml(plan.discussion_prompt || "")}</p></div>
    <div class="lesson-section"><h4>Assessment / Exit Ticket</h4><ol>${exitHtml}</ol></div>
    <div class="lesson-section"><h4>Homework / Follow-Up Activity</h4><p>${escapeHtml(plan.homework || "")}</p></div>
  `;
}

function formatLessonText() {
  const { meta, plan } = state.currentLesson;
  const lines = [
    `*Teaching Manual: ${plan.title || meta.topic}*`,
    `Class ${meta.classLevel} | ${meta.subject} | ${meta.duration} mins`,
    "", "*Learning Outcomes:*"
  ];
  (plan.learning_outcomes || []).forEach((o) => lines.push(`- ${o}`));
  lines.push("", `*Warm-Up (${plan.warm_up?.duration_mins ?? 5} mins):*`, plan.warm_up?.activity || "");
  lines.push("", "*Lesson Steps:*");
  (plan.lesson_steps || []).forEach((s, i) => {
    lines.push(`${i + 1}. ${s.step_title} (${s.duration_mins} mins)`);
    lines.push(`   Teacher: ${s.teacher_activity}`, `   Student: ${s.student_activity}`);
  });
  lines.push("", "*Discussion Prompt:*", plan.discussion_prompt || "");
  lines.push("", "*Exit Ticket:*");
  (plan.exit_ticket || []).forEach((q, i) => lines.push(`${i + 1}. ${q.question} (Ans: ${q.answer})`));
  lines.push("", "*Homework:*", plan.homework || "");
  return lines.join("\n");
}

// ==================== HYBRID LIBRARY (LOCAL + FIRESTORE) ====================
async function saveItemToLibrary(item) {
  if (!item) return;
  const idx = state.library.findIndex((x) => x.id === item.id);
  if (idx >= 0) state.library[idx] = item;
  else state.library.unshift(item);

  saveLocalLibrary();

  if (db && state.user) {
    try {
      await setDoc(doc(db, "users", state.user.uid, "library", item.id), item);
      showToast("Saved & synced to Firebase!");
      return;
    } catch (err) {
      console.warn("Cloud save failed, kept locally:", err.message);
    }
  }
  showToast("Saved locally!");
}

async function deleteLibraryItem(itemId) {
  state.library = state.library.filter((x) => x.id !== itemId);
  saveLocalLibrary();
  renderLibrary();

  if (db && state.user) {
    try {
      await deleteDoc(doc(db, "users", state.user.uid, "library", itemId));
    } catch (err) {
      console.warn("Cloud delete failed:", err.message);
    }
  }
  showToast("Deleted from Library.");
}

function renderLibrary() {
  const queryText = $("#library-search").value.trim().toLowerCase();
  const filter = $("#library-filter").value;

  const filtered = state.library.filter((item) => {
    if (filter !== "all" && item.type !== filter) return false;
    if (!queryText) return true;
    const hay = `${item.meta.subject} ${item.meta.topic} ${item.meta.unit || ""} class ${item.meta.classLevel}`.toLowerCase();
    return hay.includes(queryText);
  });

  $("#library-count").textContent = `${filtered.length} item${filtered.length === 1 ? "" : "s"}`;
  const list = $("#library-list");
  list.innerHTML = "";

  if (!filtered.length) {
    list.innerHTML = `<p class="muted">No saved quizzes or lesson plans match your filter yet.</p>`;
    return;
  }

  filtered.forEach((item) => {
    const el = document.createElement("div");
    el.className = "library-item";
    const isQuiz = item.type === "quiz";
    const dateStr = new Date(item.createdAt).toLocaleDateString();

    el.innerHTML = `
      <div>
        <span class="${isQuiz ? "green-badge" : "tangerine-badge"}">${isQuiz ? "Quiz" : "Lesson Plan"}</span>
        <strong style="margin-left:8px;">${escapeHtml(item.meta.subject)} — ${escapeHtml(item.meta.topic)}</strong>
        <div class="muted mt-sm">
          Class ${escapeHtml(item.meta.classLevel)} • ${escapeHtml(item.meta.medium)} •
          ${isQuiz ? `${item.questions.length} Qs` : `${item.meta.duration} mins`} • Saved ${escapeHtml(dateStr)}
        </div>
      </div>
      <div class="library-item-actions">
        <button type="button" class="btn btn-primary open-lib-btn">Open</button>
        <button type="button" class="btn btn-danger del-lib-btn">Delete</button>
      </div>
    `;

    el.querySelector(".open-lib-btn").addEventListener("click", () => {
      if (isQuiz) {
        state.currentQuiz = item;
        state.showAllAnswers = false;
        renderQuizOutput();
        switchTab("quiz");
      } else {
        state.currentLesson = item;
        renderLessonOutput();
        switchTab("lesson");
      }
    });

    el.querySelector(".del-lib-btn").addEventListener("click", () => deleteLibraryItem(item.id));
    list.appendChild(el);
  });
}

// ==================== INIT ====================
function init() {
  initTheme();
  initAutoHideHeader();
  syncModelPills();
  saveLocalLibrary();
  initFirebase();

  $("#auth-btn").addEventListener("click", handleAuthClick);
  $$(".tab-btn").forEach((btn) => btn.addEventListener("click", () => switchTab(btn.dataset.tab)));

  $("#settings-btn").addEventListener("click", openSettings);
  $("#close-settings-btn").addEventListener("click", closeSettings);
  $("#settings-modal").addEventListener("click", (e) => {
    if (e.target.id === "settings-modal") closeSettings();
  });

  $("#settings-form").addEventListener("submit", (e) => {
    e.preventDefault();
    state.settings = {
      model: $("#setting-model").value,
      functionUrl: $("#setting-function-url").value.trim()
    };
    saveSettings();
    syncModelPills();
    closeSettings();
    showToast("Settings saved!");
  });

  $("#reset-settings-btn").addEventListener("click", () => {
    state.settings = { ...DEFAULT_SETTINGS };
    saveSettings();
    syncModelPills();
    closeSettings();
    showToast("Settings reset to defaults.");
  });

  $("#quiz-form").addEventListener("submit", handleQuizSubmit);
  $("#toggle-all-answers-btn").addEventListener("click", () => {
    state.showAllAnswers = !state.showAllAnswers;
    renderQuizOutput();
  });
  $("#export-csv-btn").addEventListener("click", exportQuizCsv);
  $("#copy-tsv-btn").addEventListener("click", copyQuizTsv);
  $("#copy-quiz-wa-btn").addEventListener("click", async () => {
    if (!state.currentQuiz) return;
    await copyTextToClipboard(formatQuizForWhatsApp());
    showToast("Quiz formatted & copied for WhatsApp!");
  });
  $("#share-quiz-wa-btn").addEventListener("click", () => {
    if (!state.currentQuiz) return;
    shareToWhatsApp(formatQuizForWhatsApp());
  });
  $("#save-quiz-btn").addEventListener("click", () => saveItemToLibrary(state.currentQuiz));

  $("#lesson-form").addEventListener("submit", handleLessonSubmit);
  $("#print-lesson-btn").addEventListener("click", () => window.print());
  $("#copy-lesson-btn").addEventListener("click", async () => {
    if (!state.currentLesson) return;
    await copyTextToClipboard(formatLessonText());
    showToast("Lesson plan copied to clipboard!");
  });
  $("#share-lesson-wa-btn").addEventListener("click", () => {
    if (!state.currentLesson) return;
    shareToWhatsApp(formatLessonText());
  });
  $("#save-lesson-btn").addEventListener("click", () => saveItemToLibrary(state.currentLesson));

  $("#library-search").addEventListener("input", renderLibrary);
  $("#library-filter").addEventListener("change", renderLibrary);
}

document.addEventListener("DOMContentLoaded", init);
