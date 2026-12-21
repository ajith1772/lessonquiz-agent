import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  signInAnonymously,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signOut
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  query,
  orderBy
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

import { firebaseConfig, GENERATE_FUNCTION_URL } from "./firebase-config.js";

// ==================== STATE & STORAGE ====================
const SETTINGS_KEY = "lessonquiz_v3_settings";
const THEME_KEY = "lessonquiz_theme_v1";

const DEFAULT_SETTINGS = {
  model: "gemini-3.8-flash",
  functionUrl: ""
};

const state = {
  activeTab: "textbooks",
  settings: loadSettings(),
  user: null,
  profile: { name: "Guest Teacher", school: "" },
  textbooks: [],
  selectedTextbook: null,
  sharedLessons: [],
  sharedActivities: [],
  sharedExams: [],
  currentLesson: null,
  currentActivity: null,
  currentExam: null,
  showAllExamAnswers: false
};

let auth = null;
let db = null;
let recaptchaVerifier = null;
let confirmationResult = null;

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
  setTimeout(() => el.remove(), 3600);
}

function loadSettings() {
  try {
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
}

function getAuthorInfo() {
  const name =
    (state.profile?.name || "").trim() ||
    (state.user && !state.user.isAnonymous
      ? state.user.displayName || state.user.phoneNumber || state.user.email
      : "Anonymous Teacher");
  return {
    authorId: state.user?.uid || "local",
    authorName: name,
    authorSchool: (state.profile?.school || "").trim()
  };
}

// ==================== FIREBASE INIT & AUTH ====================
function initFirebase() {
  if (!firebaseConfig?.apiKey || firebaseConfig.apiKey.startsWith("YOUR_")) {
    showToast("Configure docs/firebase-config.js to connect Firebase.");
    return;
  }

  try {
    const app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app);

    onAuthStateChanged(auth, async (user) => {
      if (!user) {
        try {
          await signInAnonymously(auth);
        } catch (e) {
          console.warn("Anonymous auth skipped:", e.message);
        }
        return;
      }

      state.user = user;
      await loadUserProfile();
      updateAuthHeader();
      await loadAllSharedCollections();
    });
  } catch (err) {
    console.error("Firebase init error:", err);
    const errEl = $("#tb-error");
    if (errEl) {
      errEl.textContent = `Firebase Config Error: ${err.message}`;
      errEl.classList.remove("hidden");
    }
  }
}

async function loadUserProfile() {
  if (!db || !state.user) return;
  try {
    const snap = await getDoc(doc(db, "users", state.user.uid));
    if (snap.exists()) {
      state.profile = snap.data();
    } else {
      state.profile = {
        name:
          state.user.displayName ||
          state.user.phoneNumber ||
          (state.user.email ? state.user.email.split("@")[0] : "Teacher"),
        school: ""
      };
    }
  } catch (err) {
    console.warn("Profile read skipped:", err.message);
  }
}

function updateAuthHeader() {
  const txt = $("#auth-status-text");
  if (!state.user || state.user.isAnonymous) {
    txt.textContent = "Sign Up / Sign In";
    $("#auth-signin-section").classList.remove("hidden");
    $("#profile-section").classList.add("hidden");
  } else {
    const label = state.profile.name || state.user.displayName || state.user.phoneNumber || "Teacher";
    txt.textContent = label.split(" ")[0];
    $("#auth-signin-section").classList.add("hidden");
    $("#profile-section").classList.remove("hidden");
    $("#signed-in-summary").textContent = `Signed in: ${state.user.phoneNumber || state.user.email || state.user.displayName || "Teacher"}`;
    $("#profile-name").value = state.profile.name || "";
    $("#profile-school").value = state.profile.school || "";
  }
}

async function handleSendOtp() {
  const errBox = $("#auth-error");
  errBox.classList.add("hidden");
  const phone = $("#otp-phone").value.trim();
  if (!/^\+\d{8,15}$/.test(phone)) {
    errBox.textContent = "Enter valid phone with country code (e.g., +919876543210).";
    errBox.classList.remove("hidden");
    return;
  }

  try {
    if (!recaptchaVerifier) {
      recaptchaVerifier = new RecaptchaVerifier(auth, "recaptcha-container", { size: "normal" });
    }
    $("#otp-send-btn").disabled = true;
    $("#otp-send-btn").textContent = "Sending OTP...";
    confirmationResult = await signInWithPhoneNumber(auth, phone, recaptchaVerifier);
    $("#otp-verify-group").classList.remove("hidden");
    showToast("OTP sent! Check your SMS.");
  } catch (err) {
    errBox.textContent = `${err.message} (Note: Real SMS OTP requires Firebase Blaze plan; Email/Google sign-in works free on Spark.)`;
    errBox.classList.remove("hidden");
  } finally {
    $("#otp-send-btn").disabled = false;
    $("#otp-send-btn").textContent = "Send OTP";
  }
}

async function handleVerifyOtp() {
  const errBox = $("#auth-error");
  errBox.classList.add("hidden");
  if (!confirmationResult) return;
  try {
    await confirmationResult.confirm($("#otp-code").value.trim());
    showToast("Mobile verified! Please set your Author Name.");
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove("hidden");
  }
}

async function handleEmailAuth(isSignup) {
  const errBox = $("#auth-error");
  errBox.classList.add("hidden");
  const email = $("#email-auth-input").value.trim();
  const pass = $("#email-pass-input").value;
  try {
    if (isSignup) await createUserWithEmailAndPassword(auth, email, pass);
    else await signInWithEmailAndPassword(auth, email, pass);
    showToast(isSignup ? "Account created!" : "Signed in!");
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove("hidden");
  }
}

async function handleGoogleSignIn() {
  const errBox = $("#auth-error");
  errBox.classList.add("hidden");
  const provider = new GoogleAuthProvider();
  try {
    await signInWithPopup(auth, provider);
    showToast("Signed in with Google!");
  } catch (err) {
    if (err.code === "auth/popup-blocked") await signInWithRedirect(auth, provider);
    else {
      errBox.textContent = err.message;
      errBox.classList.remove("hidden");
    }
  }
}

async function saveAuthorProfile() {
  if (!db || !state.user) return;
  state.profile = {
    name: $("#profile-name").value.trim() || "Teacher",
    school: $("#profile-school").value.trim()
  };
  await setDoc(doc(db, "users", state.user.uid), state.profile, { merge: true });
  updateAuthHeader();
  $("#auth-modal").classList.add("hidden");
  showToast("Author profile saved!");
}

// ==================== LOAD SHARED COMMUNITY DATA ====================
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
  try {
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

    renderTextbooksList();
    refreshAllBookDropdowns();
    renderSharedLessons();
    renderSharedActivities();
    renderSharedExams();
  } catch (err) {
    console.warn("Community load note:", err.message);
  }
}

async function publishToCollection(colName, payload) {
  if (!db || !state.user) throw new Error("Firebase is not connected.");
  if (state.user.isAnonymous) {
    const go = confirm(
      "You are currently using a Guest session. Click Cancel to sign in with your Author Name, or OK to publish as Anonymous Teacher."
    );
    if (!go) {
      $("#auth-modal").classList.remove("hidden");
      return false;
    }
  }

  const sizeBytes = new Blob([JSON.stringify(payload)]).size;
  if (sizeBytes > 950000) {
    throw new Error("Item exceeds 950KB Firestore document limit. Please shorten text or split units.");
  }

  await setDoc(doc(db, colName, payload.id), payload);
  return true;
}

// ==================== WORKER GEMINI CALL ====================
function safeParseJson(text) {
  const cleaned = String(text || "")
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "");
  return JSON.parse(cleaned);
}

async function callBackend({ systemPrompt, parts, responseSchema }) {
  const endpoint = (state.settings.functionUrl || GENERATE_FUNCTION_URL || "").trim();
  if (!endpoint || endpoint.includes("YOUR_SUBDOMAIN")) {
    throw new Error("Set GENERATE_FUNCTION_URL in docs/firebase-config.js.");
  }
  if (!auth?.currentUser) {
    throw new Error("Authenticating session... Wait 1 second and try again.");
  }

  const idToken = await auth.currentUser.getIdToken();
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
    body: JSON.stringify({
      model: state.settings.model,
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: "user", parts }],
      generationConfig: { temperature: 0.35, responseMimeType: "application/json", responseSchema }
    })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `Backend error (${res.status})`);

  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) throw new Error("Model returned empty response.");
  return safeParseJson(rawText);
}

// ==================== PDF & IMAGE PROCESSING ====================
function parsePageRange(rangeStr, totalPages) {
  const m = String(rangeStr || "").trim().match(/^(\d+)\s*-\s*(\d+)$/);
  if (m) {
    const start = Math.max(1, Number(m[1]));
    const end = Math.min(totalPages, Math.max(start, Number(m[2])));
    return { start, end: Math.min(end, start + 29) };
  }
  return { start: 1, end: Math.min(totalPages, 20) };
}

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
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Could not read image ${file.name}`));
    };
    img.src = url;
  });
}

async function extractPartsFromPdf(file, pageRangeStr, statusEl) {
  statusEl.textContent = "Loading PDF reader...";
  const pdfjsLib = await import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.min.mjs");
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.worker.min.mjs";

  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const { start, end } = parsePageRange(pageRangeStr, pdf.numPages);

  statusEl.textContent = `Reading PDF pages ${start}-${end} of ${pdf.numPages}...`;
  let fullText = "";
  for (let p = start; p <= end; p++) {
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    const pageStr = tc.items.map((it) => it.str).join(" ");
    fullText += `\n--- Page ${p} ---\n${pageStr}`;
  }

  if (fullText.replace(/\s+/g, "").length > 300) {
    return [{ text: fullText.slice(0, 120000) }];
  }

  const imgEnd = Math.min(end, start + 9);
  statusEl.textContent = `Scanned PDF detected — converting pages ${start}-${imgEnd} for Vision AI...`;
  const parts = [];
  for (let p = start; p <= imgEnd; p++) {
    const page = await pdf.getPage(p);
    const vp = page.getViewport({ scale: 1.35 });
    const canvas = document.createElement("canvas");
    canvas.width = vp.width;
    canvas.height = vp.height;
    await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
    const base64 = canvas.toDataURL("image/jpeg", 0.72).split(",")[1];
    parts.push({ inlineData: { mimeType: "image/jpeg", data: base64 } });
  }
  return parts;
}

// ==================== TAB 1: TEXTBOOKS & CO EXTRACTION ====================
const TEXTBOOK_SCHEMA = {
  type: "OBJECT",
  properties: {
    book_summary: { type: "STRING" },
    units: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          unit_number: { type: "STRING" },
          unit_title: { type: "STRING" },
          summary: { type: "STRING" },
          key_concepts: { type: "ARRAY", items: { type: "STRING" } },
          cos: { type: "ARRAY", items: { type: "STRING" } }
        },
        required: ["unit_number", "unit_title", "summary", "key_concepts", "cos"]
      }
    }
  },
  required: ["book_summary", "units"]
};

async function handleTextbookSubmit(e) {
  e.preventDefault();
  const statusEl = $("#tb-status");
  const errEl = $("#tb-error");
  statusEl.classList.add("hidden");
  errEl.classList.add("hidden");

  const sourceType = $("#tb-source-type").value;
  const classLevel = $("#tb-class").value;
  const subject = $("#tb-subject").value.trim();
  const medium = $("#tb-medium").value;
  const title = $("#tb-title").value.trim();
  const extraNotes = $("#tb-notes").value.trim();

  const btn = $("#tb-submit-btn");
  btn.disabled = true;

  try {
    statusEl.classList.remove("hidden");
    let contentParts = [];

    if (sourceType === "pdf") {
      const file = $("#tb-pdf-file").files[0];
      if (!file) throw new Error("Please select a PDF textbook file.");
      contentParts = await extractPartsFromPdf(file, $("#tb-pdf-pages").value, statusEl);
    } else {
      const files = Array.from($("#tb-images-files").files || []).slice(0, 10);
      if (!files.length) throw new Error("Please select 1 to 10 textbook images.");
      statusEl.textContent = `Compressing ${files.length} textbook image(s)...`;
      contentParts = await Promise.all(files.map((f) => compressImageFileToPart(f)));
    }

    statusEl.textContent = "Analyzing textbook with Gemini AI to extract Units & all COs...";
    const systemPrompt =
      "You are an expert SCERT/NCERT curriculum analyzer. Carefully inspect the uploaded textbook material. " +
      "Extract EVERY Unit/Chapter present, write a rich factual summary of its concepts, " +
      "list key_concepts, and extract ALL Course/Learning Outcomes (COs) for EVERY unit (at least 3 to 6 specific, measurable COs per unit, prefixed like 'CO1: ...'). " +
      "Preserve Malayalam terms cleanly if the textbook or medium is Malayalam/Bilingual.";

    const promptText =
      `Textbook Title: ${title}\nClass: ${classLevel}\nSubject: ${subject}\nMedium: ${medium}\n` +
      (extraNotes ? `Teacher Notes: ${extraNotes}\n` : "") +
      "Extract all Units and all COs from each unit in the attached textbook pages.";

    const extracted = await callBackend({
      systemPrompt,
      parts: [{ text: promptText }, ...contentParts],
      responseSchema: TEXTBOOK_SCHEMA
    });

    if (!extracted.units?.length) throw new Error("Could not detect units in the uploaded file.");

    const author = getAuthorInfo();
    const bookRecord = {
      id: `book_${Date.now()}`,
      createdAt: new Date().toISOString(),
      classLevel,
      subject,
      medium,
      title,
      sourceType: sourceType === "pdf" ? "PDF" : "Images",
      book_summary: extracted.book_summary || "",
      units: extracted.units,
      ...author
    };

    statusEl.textContent = "Publishing shared textbook to Firestore...";
    await publishToCollection("textbooks", bookRecord);
    state.textbooks.unshift(bookRecord);
    state.selectedTextbook = bookRecord;
    renderTextbooksList();
    renderSelectedTextbook(bookRecord);
    refreshAllBookDropdowns();
    showToast(`Extracted ${bookRecord.units.length} units & shared textbook for all users!`);
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove("hidden");
  } finally {
    statusEl.classList.add("hidden");
    btn.disabled = false;
  }
}

function renderSelectedTextbook(book) {
  state.selectedTextbook = book;
  $("#tb-detail-card").classList.remove("hidden");
  $("#tb-detail-title").textContent = `${book.title} (Class ${book.classLevel} • ${book.subject})`;
  $("#tb-detail-meta").textContent =
    `${book.medium} • Source: ${book.sourceType} • Uploaded by ${book.authorName}${book.authorSchool ? ` (${book.authorSchool})` : ""} • ${book.units.length} Units`;

  const container = $("#tb-units-preview");
  container.innerHTML = (book.units || [])
    .map(
      (u) => `
    <div class="unit-card">
      <h4>Unit ${escapeHtml(u.unit_number)}: ${escapeHtml(u.unit_title)}</h4>
      <p class="muted">${escapeHtml(u.summary)}</p>
      <div><strong>Extracted COs (${(u.cos || []).length}):</strong></div>
      ${(u.cos || []).map((co) => `<span class="co-chip">${escapeHtml(co)}</span>`).join("")}
    </div>
  `
    )
    .join("");
}

function renderTextbooksList() {
  const q = $("#tb-search").value.trim().toLowerCase();
  const cls = $("#tb-filter-class").value;
  const filtered = state.textbooks.filter((b) => {
    if (cls !== "all" && String(b.classLevel) !== cls) return false;
    if (!q) return true;
    return `${b.title} ${b.subject} ${b.authorName}`.toLowerCase().includes(q);
  });

  $("#tb-count-badge").textContent = `${filtered.length} book${filtered.length === 1 ? "" : "s"}`;
  const list = $("#tb-list");
  list.innerHTML = filtered.length ? "" : `<p class="muted">No uploaded textbooks yet. Upload a PDF or Images above!</p>`;

  filtered.forEach((b) => {
    const totalCos = (b.units || []).reduce((acc, u) => acc + (u.cos?.length || 0), 0);
    const el = document.createElement("div");
    el.className = "library-item";
    el.innerHTML = `
      <div>
        <span class="green-badge">Class ${escapeHtml(b.classLevel)} • ${escapeHtml(b.subject)}</span>
        <span class="tangerine-badge">${escapeHtml(b.sourceType)}</span>
        <strong style="margin-left:6px">${escapeHtml(b.title)}</strong>
        <div class="muted mt-sm">${b.units.length} Units • ${totalCos} COs • By <strong>${escapeHtml(b.authorName)}</strong></div>
      </div>
      <div class="library-item-actions">
        <button type="button" class="btn btn-primary open-tb-btn">View Units &amp; COs</button>
      </div>
    `;
    el.querySelector(".open-tb-btn").addEventListener("click", () => {
      renderSelectedTextbook(b);
      $("#tb-detail-card").scrollIntoView({ behavior: "smooth" });
    });
    list.appendChild(el);
  });
}

function jumpWithSelectedBook(targetTab, prefix) {
  if (!state.selectedTextbook) return;
  const b = state.selectedTextbook;
  $(`#${prefix}-class`).value = b.classLevel;
  $(`#${prefix}-subject`).value = b.subject;
  $(`#${prefix}-medium`).value = b.medium;
  populateBookDropdown(prefix);
  $(`#${prefix}-book-select`).value = b.id;
  renderUnitAndCoPicker(prefix, b.id);
  switchTab(targetTab);
}

// ==================== SHARED TEXTBOOK -> UNIT -> CO PICKERS ====================
function populateBookDropdown(prefix) {
  const cls = $(`#${prefix}-class`).value;
  const subj = $(`#${prefix}-subject`).value.trim().toLowerCase();
  const select = $(`#${prefix}-book-select`);
  const prevVal = select.value;

  const matching = state.textbooks.filter((b) => {
    const classMatch = !cls || String(b.classLevel) === String(cls);
    const subjMatch = !subj || b.subject.toLowerCase().includes(subj) || subj.includes(b.subject.toLowerCase());
    return classMatch && subjMatch;
  });

  select.innerHTML = `<option value="">-- Manual Topic (No Textbook) --</option>`;
  matching.forEach((b) => {
    const opt = document.createElement("option");
    opt.value = b.id;
    opt.textContent = `${b.title} (${b.units.length} Units • By ${b.authorName})`;
    select.appendChild(opt);
  });

  if (matching.some((b) => b.id === prevVal)) select.value = prevVal;
}

function refreshAllBookDropdowns() {
  ["lesson", "act", "exam"].forEach((p) => populateBookDropdown(p));
}

function renderUnitAndCoPicker(prefix, bookId) {
  const box = $(`#${prefix}-unit-co-box`);
  const unitsList = $(`#${prefix}-units-list`);
  const cosList = $(`#${prefix}-cos-list`);

  const book = state.textbooks.find((b) => b.id === bookId);
  if (!book) {
    box.classList.add("hidden");
    unitsList.innerHTML = "";
    cosList.innerHTML = "";
    return;
  }

  box.classList.remove("hidden");
  unitsList.innerHTML = "";

  book.units.forEach((u, idx) => {
    const lbl = document.createElement("label");
    lbl.className = "picker-item";
    lbl.innerHTML = `<input type="checkbox" value="${idx}" ${idx === 0 ? "checked" : ""}/> <span><strong>Unit ${escapeHtml(u.unit_number)}:</strong> ${escapeHtml(u.unit_title)}</span>`;
    lbl.querySelector("input").addEventListener("change", () => syncCosForSelectedUnits(prefix, book));
    unitsList.appendChild(lbl);
  });

  syncCosForSelectedUnits(prefix, book);
}

function syncCosForSelectedUnits(prefix, book) {
  const selectedIndices = $$(`#${prefix}-units-list input:checked`).map((el) => Number(el.value));
  const cosList = $(`#${prefix}-cos-list`);
  cosList.innerHTML = "";

  selectedIndices.forEach((idx) => {
    const u = book.units[idx];
    if (!u) return;
    (u.cos || []).forEach((co) => {
      const lbl = document.createElement("label");
      lbl.className = "picker-item";
      lbl.innerHTML = `<input type="checkbox" value="${escapeHtml(co)}" checked /> <span><small class="muted">[U${escapeHtml(u.unit_number)}]</small> ${escapeHtml(co)}</span>`;
      cosList.appendChild(lbl);
    });
  });
}

function getSelectedTextbookContext(prefix) {
  const bookId = $(`#${prefix}-book-select`).value;
  const book = state.textbooks.find((b) => b.id === bookId);
  if (!book) return null;

  const unitIdxs = $$(`#${prefix}-units-list input:checked`).map((el) => Number(el.value));
  const selectedUnits = unitIdxs.map((i) => book.units[i]).filter(Boolean);
  const selectedCos = $$(`#${prefix}-cos-list input:checked`).map((el) => el.value);

  return {
    bookId: book.id,
    bookTitle: book.title,
    selectedUnits,
    selectedCos
  };
}

// ==================== TAB 2: DAILY LESSON PLANNER ====================
const LESSON_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" },
    mapped_units: { type: "ARRAY", items: { type: "STRING" } },
    mapped_cos: { type: "ARRAY", items: { type: "STRING" } },
    learning_objectives: { type: "ARRAY", items: { type: "STRING" } },
    warm_up: {
      type: "OBJECT",
      properties: { duration_mins: { type: "INTEGER" }, activity: { type: "STRING" } },
      required: ["duration_mins", "activity"]
    },
    teaching_manual_steps: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          step_title: { type: "STRING" },
          duration_mins: { type: "INTEGER" },
          teacher_activity: { type: "STRING" },
          student_activity: { type: "STRING" },
          blackboard_or_tlm: { type: "STRING" }
        },
        required: ["step_title", "duration_mins", "teacher_activity", "student_activity", "blackboard_or_tlm"]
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
  required: [
    "title",
    "mapped_units",
    "mapped_cos",
    "learning_objectives",
    "warm_up",
    "teaching_manual_steps",
    "discussion_prompt",
    "exit_ticket",
    "homework"
  ]
};

async function handleLessonSubmit(e) {
  e.preventDefault();
  const errBox = $("#lesson-error");
  errBox.classList.add("hidden");

  const ctx = getSelectedTextbookContext("lesson");
  const manualTopic = $("#lesson-manual-topic").value.trim();
  if (!ctx && !manualTopic) {
    errBox.textContent = "Select an uploaded Textbook + Unit(s), or enter a Topic manually.";
    errBox.classList.remove("hidden");
    return;
  }

  const resources = $$('input[name="lesson-resource"]:checked').map((el) => el.value);
  const customRes = $("#lesson-custom-resource").value.trim();
  if (customRes) resources.push(customRes);

  const meta = {
    classLevel: $("#lesson-class").value,
    subject: $("#lesson-subject").value.trim(),
    medium: $("#lesson-medium").value,
    dayLabel: $("#lesson-day").value.trim(),
    duration: Math.max(20, Number($("#lesson-duration").value) || 40),
    resources: resources.join(", ") || "Blackboard",
    topic: manualTopic || ctx?.selectedUnits.map((u) => u.unit_title).join(", ") || "Daily Lesson",
    bookTitle: ctx?.bookTitle || ""
  };

  const btn = $("#lesson-submit-btn");
  btn.disabled = true;
  btn.textContent = "Generating Teaching Manual...";

  try {
    const unitDetails = ctx
      ? ctx.selectedUnits.map((u) => `Unit ${u.unit_number} (${u.unit_title}): ${u.summary}`).join("\n")
      : "";
    const coDetails = ctx ? ctx.selectedCos.join("\n") : "";

    const result = await callBackend({
      systemPrompt:
        "You are an expert SCERT/NCERT Daily Lesson Plan & Teaching Manual creator. Create a practical, timed one-day Lesson Plan and Teaching Manual directly aligned to the selected Units and COs. Match language to the requested Class & Medium.",
      parts: [
        {
          text:
            `Class: ${meta.classLevel}\nSubject: ${meta.subject}\nMedium: ${meta.medium}\nDay: ${meta.dayLabel}\nDuration: ${meta.duration} mins\nResources: ${meta.resources}\nFocus Topic: ${meta.topic}\n` +
            (unitDetails ? `\nSelected Textbook Units:\n${unitDetails}` : "") +
            (coDetails ? `\nSelected COs:\n${coDetails}` : "")
        }
      ],
      responseSchema: LESSON_SCHEMA
    });

    const author = getAuthorInfo();
    state.currentLesson = {
      id: `lesson_${Date.now()}`,
      createdAt: new Date().toISOString(),
      meta,
      plan: result,
      ...author
    };

    renderLessonOutput(state.currentLesson, false);
    showToast("Daily Lesson Plan & Teaching Manual ready!");
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.textContent = "Generate Day Lesson Plan & Manual";
  }
}

function renderLessonOutput(record, isPublished) {
  state.currentLesson = record;
  const { meta, plan } = record;
  $("#lesson-output-section").classList.remove("hidden");
  $("#lesson-output-title").textContent = `${meta.dayLabel}: ${plan.title}`;
  $("#lesson-meta-summary").textContent = `Class ${meta.classLevel} • ${meta.subject} • ${meta.duration} mins • By ${record.authorName}`;
  $("#lesson-author-badge").textContent = isPublished ? `Published by ${record.authorName}` : "Draft (Click Publish to share)";

  const stepsHtml = (plan.teaching_manual_steps || [])
    .map(
      (s, i) => `
    <div class="lesson-step-card">
      <div class="lesson-section-header">
        <strong>Step ${i + 1}: ${escapeHtml(s.step_title)}</strong>
        <span class="tangerine-badge">${escapeHtml(s.duration_mins)} mins</span>
      </div>
      <div class="lesson-step-grid">
        <div><strong>Teacher Activity:</strong><br/>${escapeHtml(s.teacher_activity)}</div>
        <div><strong>Student Activity:</strong><br/>${escapeHtml(s.student_activity)}</div>
      </div>
      <div class="mt-sm muted"><strong>Blackboard / TLM:</strong> ${escapeHtml(s.blackboard_or_tlm)}</div>
    </div>`
    )
    .join("");

  $("#lesson-plan-container").innerHTML = `
    <h3>${escapeHtml(meta.dayLabel)} — ${escapeHtml(plan.title)}</h3>
    <p class="muted"><strong>Class:</strong> ${escapeHtml(meta.classLevel)} | <strong>Subject:</strong> ${escapeHtml(meta.subject)} | <strong>Author:</strong> ${escapeHtml(record.authorName)} | <strong>Resources:</strong> ${escapeHtml(meta.resources)}</p>
    <div class="lesson-section"><h4>Mapped Units &amp; COs</h4>
      <p><strong>Units:</strong> ${escapeHtml((plan.mapped_units || []).join(", "))}</p>
      <ul>${(plan.mapped_cos || []).map((c) => `<li>${escapeHtml(c)}</li>`).join("")}</ul>
    </div>
    <div class="lesson-section"><h4>Day Learning Objectives</h4><ul>${(plan.learning_objectives || []).map((o) => `<li>${escapeHtml(o)}</li>`).join("")}</ul></div>
    <div class="lesson-section"><div class="lesson-section-header"><h4>Warm-Up</h4><span class="tangerine-badge">${escapeHtml(plan.warm_up?.duration_mins)} mins</span></div><p>${escapeHtml(plan.warm_up?.activity)}</p></div>
    <div class="lesson-section"><h4>Teaching Manual Steps</h4>${stepsHtml}</div>
    <div class="lesson-section"><h4>Classroom Discussion Prompt</h4><p>${escapeHtml(plan.discussion_prompt)}</p></div>
    <div class="lesson-section"><h4>Exit Ticket</h4><ol>${(plan.exit_ticket || []).map((q) => `<li>${escapeHtml(q.question)} <span class="muted">(Ans: ${escapeHtml(q.answer)})</span></li>`).join("")}</ol></div>
    <div class="lesson-section"><h4>Follow-up / Homework</h4><p>${escapeHtml(plan.homework)}</p></div>
  `;
}

function renderSharedLessons() {
  const q = $("#shared-lessons-search").value.trim().toLowerCase();
  const list = $("#shared-lessons-list");
  const filtered = state.sharedLessons.filter((l) => !q || `${l.plan.title} ${l.meta.subject} ${l.authorName}`.toLowerCase().includes(q));
  list.innerHTML = filtered.length ? "" : `<p class="muted">No shared lesson plans yet.</p>`;

  filtered.forEach((item) => {
    const el = document.createElement("div");
    el.className = "library-item";
    el.innerHTML = `
      <div>
        <span class="green-badge">Class ${escapeHtml(item.meta.classLevel)} • ${escapeHtml(item.meta.subject)}</span>
        <strong style="margin-left:6px">${escapeHtml(item.meta.dayLabel)}: ${escapeHtml(item.plan.title)}</strong>
        <div class="muted mt-sm">By <strong>${escapeHtml(item.authorName)}</strong>${item.authorSchool ? ` (${escapeHtml(item.authorSchool)})` : ""} • ${escapeHtml(item.meta.duration)} mins</div>
      </div>
      <button type="button" class="btn btn-primary open-btn">Open Manual</button>
    `;
    el.querySelector(".open-btn").addEventListener("click", () => {
      renderLessonOutput(item, true);
      $("#lesson-output-section").scrollIntoView({ behavior: "smooth" });
    });
    list.appendChild(el);
  });
}

// ==================== TAB 3: ACTIVITY & WORKSHEET GENERATOR ====================
const ACTIVITY_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" },
    activity_type: { type: "STRING" },
    objective: { type: "STRING" },
    materials_needed: { type: "ARRAY", items: { type: "STRING" } },
    teacher_instructions: { type: "STRING" },
    student_steps: { type: "ARRAY", items: { type: "STRING" } },
    interactive_html: { type: "STRING" },
    printable_content: { type: "STRING" },
    answer_key: { type: "STRING" }
  },
  required: [
    "title",
    "activity_type",
    "objective",
    "materials_needed",
    "teacher_instructions",
    "student_steps",
    "interactive_html",
    "printable_content",
    "answer_key"
  ]
};

async function handleActivitySubmit(e) {
  e.preventDefault();
  const errBox = $("#act-error");
  errBox.classList.add("hidden");

  const ctx = getSelectedTextbookContext("act");
  const topic = $("#act-topic").value.trim() || ctx?.selectedUnits.map((u) => u.unit_title).join(", ") || "";
  if (!topic) {
    errBox.textContent = "Select a Textbook Unit or enter a Topic.";
    errBox.classList.remove("hidden");
    return;
  }

  const meta = {
    classLevel: $("#act-class").value,
    subject: $("#act-subject").value.trim(),
    medium: $("#act-medium").value,
    type: $("#act-type").value,
    topic,
    instructions: $("#act-instructions").value.trim()
  };

  const btn = $("#act-submit-btn");
  btn.disabled = true;
  btn.textContent = "Building Activity...";

  try {
    const unitInfo = ctx ? ctx.selectedUnits.map((u) => `Unit ${u.unit_number} (${u.unit_title}): ${u.summary}`).join("\n") : "";
    const coInfo = ctx ? ctx.selectedCos.join("\n") : "";
    const isInteractiveWidget = ["Interactive Game", "Puzzle", "Interactive Simulator", "Image / SVG Diagram"].includes(meta.type);

    const systemPrompt =
      "You are an innovative classroom Activity, EdTech Game, Simulator & Worksheet Designer. " +
      (isInteractiveWidget
        ? "For interactive_html, generate a complete, self-contained, single-file HTML5 + CSS + Vanilla JS (or crisp SVG diagram) interactive experience with NO external URLs/CDNs, responsive to mobile/tablet, visually engaging with leaf-green & tangerine colors. "
        : "Leave interactive_html as empty string if not needed, and put rich structured script/storyboard or worksheet questions in printable_content.") +
      " Also provide printable_content (clean plain text/sections for printing) and answer_key.";

    const result = await callBackend({
      systemPrompt,
      parts: [
        {
          text:
            `Resource Type: ${meta.type}\nClass: ${meta.classLevel}\nSubject: ${meta.subject}\nMedium: ${meta.medium}\nTopic: ${meta.topic}\n` +
            (meta.instructions ? `Custom Instructions: ${meta.instructions}\n` : "") +
            (unitInfo ? `\nTextbook Context:\n${unitInfo}` : "") +
            (coInfo ? `\nCOs:\n${coInfo}` : "")
        }
      ],
      responseSchema: ACTIVITY_SCHEMA
    });

    const author = getAuthorInfo();
    state.currentActivity = {
      id: `act_${Date.now()}`,
      createdAt: new Date().toISOString(),
      meta,
      activity: result,
      ...author
    };

    renderActivityOutput(state.currentActivity, false);
    showToast(`${meta.type} created!`);
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.textContent = "Generate Activity / Resource";
  }
}

function renderActivityOutput(record, isPublished) {
  state.currentActivity = record;
  const { meta, activity } = record;
  $("#act-output-section").classList.remove("hidden");
  $("#act-output-title").textContent = activity.title;
  $("#act-meta-summary").textContent = `${meta.type} • Class ${meta.classLevel} • ${meta.subject} • By ${record.authorName}`;
  $("#act-author-badge").textContent = isPublished ? `Published by ${record.authorName}` : "Draft";

  const container = $("#act-preview-container");
  const hasWidget = activity.interactive_html && activity.interactive_html.trim().length > 20;

  container.innerHTML = `
    <h3>${escapeHtml(activity.title)}</h3>
    <p class="muted"><strong>Type:</strong> ${escapeHtml(meta.type)} | <strong>Author:</strong> ${escapeHtml(record.authorName)}</p>
    <p><strong>Objective:</strong> ${escapeHtml(activity.objective)}</p>
    <p><strong>Teacher Instructions:</strong> ${escapeHtml(activity.teacher_instructions)}</p>
    <div id="act-sandbox-slot"></div>
    <div class="lesson-section"><h4>Student Steps</h4><ol>${(activity.student_steps || []).map((s) => `<li>${escapeHtml(s)}</li>`).join("")}</ol></div>
    <div class="lesson-section"><h4>Worksheet / Script / Details</h4><pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(activity.printable_content)}</pre></div>
    <div class="lesson-section"><h4>Answer Key / Notes</h4><pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(activity.answer_key)}</pre></div>
  `;

  if (hasWidget) {
    const slot = $("#act-sandbox-slot");
    slot.innerHTML = `
      <div class="sandbox-wrap no-print">
        <div class="sandbox-bar">
          <span>Live Interactive ${escapeHtml(meta.type)}</span>
          <button type="button" class="btn btn-outline" id="act-fullscreen-btn" style="min-height:32px;padding:4px 10px;">Fullscreen</button>
        </div>
        <iframe id="act-sandbox-iframe" class="sandbox-frame" sandbox="allow-scripts" title="Interactive Activity"></iframe>
      </div>
    `;
    const iframe = $("#act-sandbox-iframe");
    iframe.srcdoc = activity.interactive_html;
    $("#act-fullscreen-btn").addEventListener("click", () => iframe.requestFullscreen?.());
  }
}

function renderSharedActivities() {
  const q = $("#shared-act-search").value.trim().toLowerCase();
  const typeF = $("#shared-act-type").value;
  const list = $("#shared-act-list");
  const filtered = state.sharedActivities.filter((a) => {
    if (typeF !== "all" && a.meta.type !== typeF) return false;
    return !q || `${a.activity.title} ${a.meta.subject} ${a.authorName}`.toLowerCase().includes(q);
  });

  list.innerHTML = filtered.length ? "" : `<p class="muted">No shared activities yet.</p>`;
  filtered.forEach((item) => {
    const el = document.createElement("div");
    el.className = "library-item";
    el.innerHTML = `
      <div>
        <span class="tangerine-badge">${escapeHtml(item.meta.type)}</span>
        <span class="green-badge">Class ${escapeHtml(item.meta.classLevel)} • ${escapeHtml(item.meta.subject)}</span>
        <strong style="margin-left:6px">${escapeHtml(item.activity.title)}</strong>
        <div class="muted mt-sm">By <strong>${escapeHtml(item.authorName)}</strong>${item.authorSchool ? ` (${escapeHtml(item.authorSchool)})` : ""}</div>
      </div>
      <button type="button" class="btn btn-primary open-btn">Open / Play</button>
    `;
    el.querySelector(".open-btn").addEventListener("click", () => {
      renderActivityOutput(item, true);
      $("#act-output-section").scrollIntoView({ behavior: "smooth" });
    });
    list.appendChild(el);
  });
}

// ==================== TAB 4: EXAM & QUIZ GENERATOR ====================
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
          "subject",
          "question",
          "option_a",
          "option_b",
          "option_c",
          "option_d",
          "correct_answer",
          "explanation",
          "image_url"
        ]
      }
    }
  },
  required: ["questions"]
};

const EXAM_PAPER_SCHEMA = {
  type: "OBJECT",
  properties: {
    exam_title: { type: "STRING" },
    total_marks: { type: "INTEGER" },
    time_allowed: { type: "STRING" },
    general_instructions: { type: "ARRAY", items: { type: "STRING" } },
    sections: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          section_name: { type: "STRING" },
          section_instructions: { type: "STRING" },
          questions: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                q_no: { type: "STRING" },
                question: { type: "STRING" },
                co_mapped: { type: "STRING" },
                marks: { type: "INTEGER" },
                answer: { type: "STRING" }
              },
              required: ["q_no", "question", "co_mapped", "marks", "answer"]
            }
          }
        },
        required: ["section_name", "section_instructions", "questions"]
      }
    }
  },
  required: ["exam_title", "total_marks", "time_allowed", "general_instructions", "sections"]
};

async function handleExamSubmit(e) {
  e.preventDefault();
  const errBox = $("#exam-error");
  errBox.classList.add("hidden");

  const mode = $("#exam-mode").value;
  const ctx = getSelectedTextbookContext("exam");
  const topic = $("#exam-topic").value.trim() || ctx?.selectedUnits.map((u) => u.unit_title).join(", ") || "General Assessment";

  const meta = {
    mode,
    classLevel: $("#exam-class").value,
    subject: $("#exam-subject").value.trim(),
    medium: $("#exam-medium").value,
    topic,
    qCount: Math.min(30, Math.max(5, Number($("#exam-q-count").value) || 10)),
    difficulty: $("#exam-difficulty").value,
    examTitle: $("#exam-title").value.trim() || "Unit Evaluation",
    totalMarks: Number($("#exam-marks").value) || 40,
    timeAllowed: $("#exam-time").value.trim() || "1 Hour 30 Minutes",
    notes: $("#exam-notes").value.trim()
  };

  const btn = $("#exam-submit-btn");
  btn.disabled = true;
  btn.textContent = "Generating...";

  try {
    const unitInfo = ctx ? ctx.selectedUnits.map((u) => `Unit ${u.unit_number} (${u.unit_title}): ${u.summary}`).join("\n") : "";
    const coInfo = ctx ? ctx.selectedCos.join("\n") : "";
    const author = getAuthorInfo();

    if (mode === "quiz") {
      const res = await callBackend({
        systemPrompt:
          "You are an expert school MCQ generator. Every question must have 4 distinct options, 1 unambiguous correct_answer (A/B/C/D), no markdown inside fields, and image_url as empty string.",
        parts: [
          {
            text:
              `Generate ${meta.qCount} MCQs.\nClass: ${meta.classLevel}\nSubject: ${meta.subject}\nMedium: ${meta.medium}\nDifficulty: ${meta.difficulty}\nTopic: ${meta.topic}\n` +
              (unitInfo ? `\nTextbook Units:\n${unitInfo}` : "") +
              (coInfo ? `\nCOs:\n${coInfo}` : "") +
              (meta.notes ? `\nNotes:\n${meta.notes}` : "")
          }
        ],
        responseSchema: QUIZ_SCHEMA
      });

      const valid = (res.questions || []).filter(
        (q) => q.question && q.option_a && q.option_b && q.option_c && q.option_d && ["A", "B", "C", "D"].includes(q.correct_answer)
      );
      if (!valid.length) throw new Error("Failed to generate valid MCQs.");

      state.currentExam = {
        id: `exam_${Date.now()}`,
        createdAt: new Date().toISOString(),
        mode: "quiz",
        meta,
        questions: valid,
        ...author
      };
    } else {
      const res = await callBackend({
        systemPrompt:
          "You are an expert SCERT/CBSE question paper setter. Design a balanced multi-section Question Paper (Section A: Objective/1-mark, Section B: Short Answer/2-3 marks, Section C: Essay/5 marks) whose marks sum exactly to total_marks, mapping every question to a CO.",
        parts: [
          {
            text:
              `Exam Title: ${meta.examTitle}\nClass: ${meta.classLevel}\nSubject: ${meta.subject}\nMedium: ${meta.medium}\nTotal Marks: ${meta.totalMarks}\nTime: ${meta.timeAllowed}\nScope: ${meta.topic}\n` +
              (unitInfo ? `\nTextbook Units:\n${unitInfo}` : "") +
              (coInfo ? `\nCOs:\n${coInfo}` : "") +
              (meta.notes ? `\nBlueprint Notes:\n${meta.notes}` : "")
          }
        ],
        responseSchema: EXAM_PAPER_SCHEMA
      });

      state.currentExam = {
        id: `exam_${Date.now()}`,
        createdAt: new Date().toISOString(),
        mode: "exam",
        meta,
        paper: res,
        ...author
      };
    }

    state.showAllExamAnswers = false;
    renderExamOutput(state.currentExam, false);
    showToast("Generated successfully!");
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.textContent = "Generate Quiz / Exam";
  }
}

function renderExamOutput(record, isPublished) {
  state.currentExam = record;
  const isQuiz = record.mode === "quiz";
  $("#exam-output-section").classList.remove("hidden");
  $("#exam-export-csv-btn").classList.toggle("hidden", !isQuiz);
  $("#exam-copy-tsv-btn").classList.toggle("hidden", !isQuiz);

  $("#exam-output-title").textContent = isQuiz ? `${record.meta.subject} — ${record.meta.topic}` : record.paper.exam_title;
  $("#exam-meta-summary").textContent = isQuiz
    ? `Class ${record.meta.classLevel} • ${record.questions.length} MCQs • By ${record.authorName}`
    : `Class ${record.meta.classLevel} • ${record.paper.total_marks} Marks • ${record.paper.time_allowed} • By ${record.authorName}`;
  $("#exam-author-badge").textContent = isPublished ? `Published by ${record.authorName}` : "Draft";
  $("#exam-toggle-answers-btn").textContent = state.showAllExamAnswers ? "Hide Answers" : "Show All Answers";

  const container = $("#exam-output-container");
  container.innerHTML = "";

  if (isQuiz) {
    const show = state.showAllExamAnswers;
    record.questions.forEach((q, i) => {
      const card = document.createElement("article");
      card.className = "quiz-card";
      card.innerHTML = `
        <div class="quiz-q-header"><span class="quiz-q-num">Q${i + 1}</span><div class="quiz-q-text">${escapeHtml(q.question)}</div></div>
        <div class="options-grid">
          <div class="option-item ${show && q.correct_answer === "A" ? "is-correct" : ""}"><strong>A.</strong> ${escapeHtml(q.option_a)}</div>
          <div class="option-item ${show && q.correct_answer === "B" ? "is-correct" : ""}"><strong>B.</strong> ${escapeHtml(q.option_b)}</div>
          <div class="option-item ${show && q.correct_answer === "C" ? "is-correct" : ""}"><strong>C.</strong> ${escapeHtml(q.option_c)}</div>
          <div class="option-item ${show && q.correct_answer === "D" ? "is-correct" : ""}"><strong>D.</strong> ${escapeHtml(q.option_d)}</div>
        </div>
        <div class="answer-box ${show ? "" : "hidden"}"><strong>Answer: ${escapeHtml(q.correct_answer)}</strong> ${q.explanation ? `— ${escapeHtml(q.explanation)}` : ""}</div>
      `;
      container.appendChild(card);
    });
  } else {
    const p = record.paper;
    const show = state.showAllExamAnswers;
    const docCard = document.createElement("article");
    docCard.className = "card";
    docCard.innerHTML = `
      <div style="text-align:center;border-bottom:2px solid var(--border);padding-bottom:12px;margin-bottom:14px">
        <h2 style="margin-bottom:4px">${escapeHtml(p.exam_title)}</h2>
        <p class="muted"><strong>Class:</strong> ${escapeHtml(record.meta.classLevel)} | <strong>Subject:</strong> ${escapeHtml(record.meta.subject)} | <strong>Time:</strong> ${escapeHtml(p.time_allowed)} | <strong>Max Marks:</strong> ${escapeHtml(p.total_marks)}</p>
      </div>
      <ul>${(p.general_instructions || []).map((ins) => `<li>${escapeHtml(ins)}</li>`).join("")}</ul>
      ${(p.sections || [])
        .map(
          (sec) => `
        <div class="lesson-section">
          <h4>${escapeHtml(sec.section_name)}</h4>
          <p class="muted">${escapeHtml(sec.section_instructions)}</p>
          ${(sec.questions || [])
            .map(
              (q) => `
            <div style="margin:10px 0">
              <div style="display:flex;justify-content:space-between;gap:8px">
                <div><strong>${escapeHtml(q.q_no)}.</strong> ${escapeHtml(q.question)} <small class="tangerine-badge">${escapeHtml(q.co_mapped)}</small></div>
                <strong>[${escapeHtml(q.marks)}M]</strong>
              </div>
              <div class="answer-box ${show ? "" : "hidden"} mt-sm"><strong>Answer Key:</strong> ${escapeHtml(q.answer)}</div>
            </div>`
            )
            .join("")}
        </div>`
        )
        .join("")}
    `;
    container.appendChild(docCard);
  }
}

function renderSharedExams() {
  const q = $("#shared-exam-search").value.trim().toLowerCase();
  const modeF = $("#shared-exam-mode").value;
  const list = $("#shared-exam-list");
  const filtered = state.sharedExams.filter((e) => {
    if (modeF !== "all" && e.mode !== modeF) return false;
    return !q || `${e.meta.topic} ${e.meta.subject} ${e.authorName}`.toLowerCase().includes(q);
  });

  list.innerHTML = filtered.length ? "" : `<p class="muted">No shared exams or quizzes yet.</p>`;
  filtered.forEach((item) => {
    const el = document.createElement("div");
    el.className = "library-item";
    const title = item.mode === "quiz" ? `${item.meta.subject} — ${item.meta.topic}` : item.paper.exam_title;
    el.innerHTML = `
      <div>
        <span class="${item.mode === "quiz" ? "green-badge" : "tangerine-badge"}">${item.mode === "quiz" ? "MCQ Quiz" : "Exam Paper"}</span>
        <strong style="margin-left:6px">Class ${escapeHtml(item.meta.classLevel)} • ${escapeHtml(title)}</strong>
        <div class="muted mt-sm">By <strong>${escapeHtml(item.authorName)}</strong></div>
      </div>
      <button type="button" class="btn btn-primary open-btn">Open</button>
    `;
    el.querySelector(".open-btn").addEventListener("click", () => {
      state.showAllExamAnswers = false;
      renderExamOutput(item, true);
      $("#exam-output-section").scrollIntoView({ behavior: "smooth" });
    });
    list.appendChild(el);
  });
}

// ==================== CSV / TSV / CLIPBOARD / WHATSAPP ====================
function escapeCsvField(v) {
  const s = String(v ?? "").replace(/\r\n/g, "\n").trim();
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function exportCurrentQuizCsv() {
  if (!state.currentExam || state.currentExam.mode !== "quiz") return;
  const rows = ["subject,question,option_a,option_b,option_c,option_d,correct_answer,image_url"];
  state.currentExam.questions.forEach((q) => {
    rows.push(
      [q.subject, q.question, q.option_a, q.option_b, q.option_c, q.option_d, q.correct_answer, q.image_url || ""]
        .map(escapeCsvField)
        .join(",")
    );
  });
  const blob = new Blob(["\uFEFF" + rows.join("\r\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `class${state.currentExam.meta.classLevel}_quiz.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast("CSV downloaded (Google Sheets ready)!");
}

async function copyCurrentQuizTsv() {
  if (!state.currentExam || state.currentExam.mode !== "quiz") return;
  const clean = (v) => String(v ?? "").replace(/[\t\r\n]+/g, " ").trim();
  const rows = ["subject\tquestion\toption_a\toption_b\toption_c\toption_d\tcorrect_answer\timage_url"];
  state.currentExam.questions.forEach((q) => {
    rows.push(
      [q.subject, q.question, q.option_a, q.option_b, q.option_c, q.option_d, q.correct_answer, q.image_url || ""]
        .map(clean)
        .join("\t")
    );
  });
  await copyText(rows.join("\n"));
  showToast("TSV copied for Google Sheets!");
}

async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  document.execCommand("copy");
  ta.remove();
}

async function shareWhatsApp(text) {
  const enc = encodeURIComponent(text);
  if (enc.length > 1800) {
    await copyText(text);
    showToast("Too long for wa.me link — copied full text! Paste in WhatsApp.");
    return;
  }
  window.open(`https://wa.me/?text=${enc}`, "_blank", "noopener,noreferrer");
}

// ==================== NAVIGATION & INIT ====================
function switchTab(tab) {
  state.activeTab = tab;
  $$(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  $$(".tab-view").forEach((v) => v.classList.toggle("active", v.id === `view-${tab}`));
}

function syncModelPills() {
  ["#model-pill-tb", "#model-pill-lesson", "#model-pill-act", "#model-pill-exam"].forEach((s) => {
    const el = $(s);
    if (el) el.textContent = state.settings.model;
  });
}

function init() {
  const savedTheme = localStorage.getItem(THEME_KEY) || "light";
  document.documentElement.setAttribute("data-theme", savedTheme);
  $("#theme-icon").textContent = savedTheme === "dark" ? "☀️" : "🌙";
  $("#theme-toggle").addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    $("#theme-icon").textContent = next === "dark" ? "☀️" : "🌙";
    localStorage.setItem(THEME_KEY, next);
  });

  let lastY = window.scrollY;
  window.addEventListener(
    "scroll",
    () => {
      const y = window.scrollY;
      $("#app-header").classList.toggle("header-hidden", y > 90 && y > lastY);
      lastY = y;
    },
    { passive: true }
  );

  syncModelPills();

  // Tabs
  $$(".tab-btn").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));

  // Auth Modal
  $("#auth-btn").addEventListener("click", () => $("#auth-modal").classList.remove("hidden"));
  $("#close-auth-btn").addEventListener("click", () => $("#auth-modal").classList.add("hidden"));
  $$(".auth-tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      $$(".auth-tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
      $$(".auth-pane").forEach((p) => p.classList.toggle("hidden", p.id !== `auth-tab-${btn.dataset.authTab}`));
    });
  });
  $("#otp-send-btn").addEventListener("click", handleSendOtp);
  $("#otp-verify-btn").addEventListener("click", handleVerifyOtp);
  $("#email-auth-form").addEventListener("submit", (e) => {
    e.preventDefault();
    handleEmailAuth(false);
  });
  $("#email-signup-btn").addEventListener("click", () => handleEmailAuth(true));
  $("#google-signin-btn").addEventListener("click", handleGoogleSignIn);
  $("#profile-save-btn").addEventListener("click", saveAuthorProfile);
  $("#signout-btn").addEventListener("click", async () => {
    if (auth) await signOut(auth);
    showToast("Signed out.");
  });

  // Settings Modal
  $("#settings-btn").addEventListener("click", () => {
    $("#setting-model").value = state.settings.model;
    $("#setting-function-url").value = state.settings.functionUrl || "";
    $("#settings-modal").classList.remove("hidden");
  });
  $("#close-settings-btn").addEventListener("click", () => $("#settings-modal").classList.add("hidden"));
  $("#settings-form").addEventListener("submit", (e) => {
    e.preventDefault();
    state.settings = { model: $("#setting-model").value, functionUrl: $("#setting-function-url").value.trim() };
    saveSettings();
    syncModelPills();
    $("#settings-modal").classList.add("hidden");
    showToast("Settings saved!");
  });
  $("#reset-settings-btn").addEventListener("click", () => {
    state.settings = { ...DEFAULT_SETTINGS };
    saveSettings();
    syncModelPills();
    $("#settings-modal").classList.add("hidden");
  });

  // Tab 1: Textbooks
  $("#tb-source-type").addEventListener("change", () => {
    const isPdf = $("#tb-source-type").value === "pdf";
    $("#tb-pdf-group").classList.toggle("hidden", !isPdf);
    $("#tb-pages-group").classList.toggle("hidden", !isPdf);
    $("#tb-images-group").classList.toggle("hidden", isPdf);
  });
  $("#tb-form").addEventListener("submit", handleTextbookSubmit);
  $("#tb-search").addEventListener("input", renderTextbooksList);
  $("#tb-filter-class").addEventListener("change", renderTextbooksList);
  $("#tb-use-lesson-btn").addEventListener("click", () => jumpWithSelectedBook("lesson", "lesson"));
  $("#tb-use-activity-btn").addEventListener("click", () => jumpWithSelectedBook("activity", "act"));
  $("#tb-use-exam-btn").addEventListener("click", () => jumpWithSelectedBook("exam", "exam"));

  ["lesson", "act", "exam"].forEach((prefix) => {
    $(`#${prefix}-class`).addEventListener("change", () => populateBookDropdown(prefix));
    $(`#${prefix}-subject`).addEventListener("input", () => populateBookDropdown(prefix));
    $(`#${prefix}-book-select`).addEventListener("change", (e) => renderUnitAndCoPicker(prefix, e.target.value));
  });

  // Tab 2: Lesson Actions
  $("#lesson-form").addEventListener("submit", handleLessonSubmit);
  $("#lesson-print-btn").addEventListener("click", () => window.print());
  $("#lesson-copy-btn").addEventListener("click", async () => {
    if (!state.currentLesson) return;
    await copyText($("#lesson-plan-container").innerText);
    showToast("Teaching Manual copied!");
  });
  $("#lesson-wa-btn").addEventListener("click", () => {
    if (state.currentLesson) shareWhatsApp($("#lesson-plan-container").innerText);
  });
  $("#lesson-publish-btn").addEventListener("click", async () => {
    if (!state.currentLesson) return;
    try {
      const ok = await publishToCollection("shared_lessons", state.currentLesson);
      if (ok) {
        await loadAllSharedCollections();
        renderLessonOutput(state.currentLesson, true);
        showToast("Published Lesson Plan for all users!");
      }
    } catch (e) {
      showToast(e.message);
    }
  });
  $("#shared-lessons-search").addEventListener("input", renderSharedLessons);

  // Tab 3: Activity Actions
  $("#act-form").addEventListener("submit", handleActivitySubmit);
  $("#act-print-btn").addEventListener("click", () => window.print());
  $("#act-copy-btn").addEventListener("click", async () => {
    if (!state.currentActivity) return;
    await copyText($("#act-preview-container").innerText);
    showToast("Activity details copied!");
  });
  $("#act-wa-btn").addEventListener("click", () => {
    if (state.currentActivity) shareWhatsApp($("#act-preview-container").innerText);
  });
  $("#act-publish-btn").addEventListener("click", async () => {
    if (!state.currentActivity) return;
    try {
      const ok = await publishToCollection("shared_activities", state.currentActivity);
      if (ok) {
        await loadAllSharedCollections();
        renderActivityOutput(state.currentActivity, true);
        showToast("Published Activity for all users!");
      }
    } catch (e) {
      showToast(e.message);
    }
  });
  $("#shared-act-search").addEventListener("input", renderSharedActivities);
  $("#shared-act-type").addEventListener("change", renderSharedActivities);

  // Tab 4: Exam & Quiz Actions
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
  $("#exam-export-csv-btn").addEventListener("click", exportCurrentQuizCsv);
  $("#exam-copy-tsv-btn").addEventListener("click", copyCurrentQuizTsv);
  $("#exam-print-btn").addEventListener("click", () => window.print());
  $("#exam-wa-btn").addEventListener("click", () => {
    if (state.currentExam) shareWhatsApp($("#exam-output-container").innerText);
  });
  $("#exam-publish-btn").addEventListener("click", async () => {
    if (!state.currentExam) return;
    try {
      const ok = await publishToCollection("shared_exams", state.currentExam);
      if (ok) {
        await loadAllSharedCollections();
        renderExamOutput(state.currentExam, true);
        showToast("Published for all users!");
      }
    } catch (e) {
      showToast(e.message);
    }
  });
  $("#shared-exam-search").addEventListener("input", renderSharedExams);
  $("#shared-exam-mode").addEventListener("change", renderSharedExams);

  // Run Firebase init last so UI tabs/forms are always interactive
  initFirebase();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
