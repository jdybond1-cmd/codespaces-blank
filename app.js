const STORAGE_KEY = "ohdapnote.entries.v1";
const REVIEW_INTERVALS = [1, 3, 7, 14, 30];
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const dateOnly = (date = new Date()) => {
  const value = new Date(date);
  value.setHours(0, 0, 0, 0);
  return value;
};
const toDateKey = (date) => {
  const value = dateOnly(date);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
};
const todayKey = toDateKey(new Date());
const REVIEWED_KEY = `${STORAGE_KEY}.reviewed.${todayKey}`;
const formatDate = (key) => {
  if (!key) return "미정";
  const date = new Date(`${key}T00:00:00`);
  return `${date.getMonth() + 1}월 ${date.getDate()}일`;
};
const isDue = (entry) => !entry.mastered && (!entry.nextReview || entry.nextReview <= todayKey);
const readEntries = () => {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return [];
  const entries = JSON.parse(raw);
  if (!Array.isArray(entries)) throw new Error("저장된 오답노트 형식이 올바르지 않습니다.");
  return entries;
};

let entries = readEntries();
let activeView = "dashboard";
let studyQueue = [];
let studyIndex = 0;
let studyTotal = 0;
let studyEntryIds = [];
let repeatedIds = new Set();
let reviewedToday = new Set(JSON.parse(localStorage.getItem(REVIEWED_KEY) || "[]"));
let toastTimer;

function saveEntries() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
}

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
}

function setView(view) {
  activeView = view;
  $$(".view").forEach((section) => section.classList.toggle("active", section.id === `${view}-view`));
  $$(".nav-item").forEach((button) => button.classList.toggle("active", button.dataset.view === view));
  const titles = { dashboard: "대시보드", notes: "내 오답노트", review: "오늘의 복습" };
  $("#breadcrumb-current").textContent = titles[view];
  if (view === "review") startReview();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function updateStats() {
  const dueEntries = entries.filter(isDue);
  const masteredEntries = entries.filter((entry) => entry.mastered);
  $("#total-count").innerHTML = `${entries.length}<span>개</span>`;
  $("#due-count").innerHTML = `${dueEntries.length}<span>개</span>`;
  $("#mastered-count").innerHTML = `${masteredEntries.length}<span>개</span>`;
  $("#nav-count").textContent = entries.length;
  $("#nav-dot").hidden = dueEntries.length === 0;
  const completed = dueEntries.filter((entry) => reviewedToday.has(entry.id)).length;
  const percent = dueEntries.length ? Math.round((completed / dueEntries.length) * 100) : 0;
  $("#progress-label").textContent = `${completed} / ${dueEntries.length}`;
  $("#progress-fill").style.width = `${percent}%`;
  $("#review-message").textContent = dueEntries.length ? `${dueEntries.length - completed}개의 문제가 기다리고 있어요` : "복습할 문제가 없어요";
  $("#review-submessage").textContent = dueEntries.length ? "오늘 복습하고 기억에 오래 남겨봐요." : "오답을 기록하면 여기에 모아볼 수 있어요.";
  $("#review-cta").disabled = dueEntries.length === 0;
  $("#review-cta").classList.toggle("button-secondary", dueEntries.length === 0);
  $("#streak-count").textContent = calculateStreak();
  renderRecent();
  renderSubjects();
  renderNotes();
  populateSubjectFilter();
}

function calculateStreak() {
  const studyDays = new Set(entries.map((entry) => entry.createdAt).filter(Boolean));
  const reviewDays = JSON.parse(localStorage.getItem(`${STORAGE_KEY}.days`) || "[]");
  reviewDays.forEach((day) => studyDays.add(day));
  let cursor = dateOnly();
  if (!studyDays.has(toDateKey(cursor))) cursor.setDate(cursor.getDate() - 1);
  let count = 0;
  while (studyDays.has(toDateKey(cursor))) {
    count += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return count;
}

function logStudyDay() {
  const days = new Set(JSON.parse(localStorage.getItem(`${STORAGE_KEY}.days`) || "[]"));
  days.add(todayKey);
  localStorage.setItem(`${STORAGE_KEY}.days`, JSON.stringify([...days]));
}

function renderRecent() {
  const container = $("#recent-list");
  const recent = [...entries].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 4);
  if (!recent.length) {
    container.innerHTML = '<div class="empty-mini">아직 오답 기록이 없어요. 첫 오답을 추가해 보세요!</div>';
    return;
  }
  container.innerHTML = recent.map((entry, index) => `
    <div class="recent-item">
      <span class="subject-mark tone-${index % 4}">${escapeHtml(entry.subject.slice(0, 1))}</span>
      <div class="recent-text"><strong>${escapeHtml(entry.question)}</strong><small>${escapeHtml(entry.subject)} · ${entry.reason ? escapeHtml(entry.reason) : "오답 원인을 기록해 보세요"}</small></div>
      <span class="item-date">${formatDate(entry.createdAt)}</span>
    </div>`).join("");
}

function renderSubjects() {
  const counts = entries.reduce((result, entry) => {
    result[entry.subject] = (result[entry.subject] || 0) + 1;
    return result;
  }, {});
  const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 4);
  $("#subject-summary").innerHTML = sorted.length ? sorted.map(([subject, count], index) => `
    <div class="subject-summary-item"><div class="subject-summary-top"><span>${escapeHtml(subject)}</span><strong>${count}문제</strong></div><div class="subject-bar"><i style="width:${Math.max(14, count / entries.length * 100)}%;background:${["#a995e5", "#e7b46d", "#75b89a", "#e292a4"][index]}"></i></div></div>`).join("") : '<div class="empty-mini">과목별 기록이 여기에 표시돼요.</div>';
}

function populateSubjectFilter() {
  const filter = $("#subject-filter");
  const selected = filter.value;
  const subjects = [...new Set(entries.map((entry) => entry.subject))].sort((a, b) => a.localeCompare(b, "ko"));
  filter.innerHTML = '<option value="">모든 과목</option>' + subjects.map((subject) => `<option value="${escapeHtml(subject)}">${escapeHtml(subject)}</option>`).join("");
  filter.value = subjects.includes(selected) ? selected : "";
}

function renderNotes() {
  const query = $("#search-input").value.trim().toLocaleLowerCase();
  const subject = $("#subject-filter").value;
  const status = $("#status-filter").value;
  const filtered = [...entries].filter((entry) => {
    const matchesText = [entry.subject, entry.question, entry.answer, entry.reason].join(" ").toLocaleLowerCase().includes(query);
    const matchesSubject = !subject || entry.subject === subject;
    const matchesStatus = !status || (status === "mastered" ? entry.mastered : !entry.mastered);
    return matchesText && matchesSubject && matchesStatus;
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  $("#empty-notes").hidden = entries.length > 0;
  $(".notes-table-head").hidden = entries.length === 0;
  $("#notes-list").innerHTML = filtered.map((entry, index) => `
    <div class="note-row">
      <div class="note-title"><span class="subject-mark tone-${index % 4}">${escapeHtml(entry.subject.slice(0, 1))}</span><div class="note-title-content"><strong>${escapeHtml(entry.question)}</strong><small>${escapeHtml(entry.subject)} · ${formatDate(entry.createdAt)} 기록</small></div></div>
      <span class="note-reason">${escapeHtml(entry.reason || "미기록")}</span>
      <span class="note-date">${entry.mastered ? "복습 완료" : formatDate(entry.nextReview)}</span>
      <span class="status-pill ${entry.mastered ? "mastered" : ""}">${entry.mastered ? "정복 완료" : "복습 예정"}</span>
      <div class="row-actions"><button class="icon-button" data-edit="${entry.id}" aria-label="오답 수정">✎</button><button class="icon-button" data-delete="${entry.id}" aria-label="오답 삭제">×</button></div>
    </div>`).join("");
  if (entries.length && !filtered.length) {
    $("#notes-list").innerHTML = '<div class="empty-mini">검색 결과가 없어요. 다른 검색어나 필터를 사용해 보세요.</div>';
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function openEntry(entry = null) {
  $("#entry-form").reset();
  $("#entry-id").value = entry?.id || "";
  $("#entry-subject").value = entry?.subject || "";
  $("#entry-question").value = entry?.question || "";
  $("#entry-answer").value = entry?.answer || "";
  $("#entry-reason").value = entry?.reason || "";
  $("#dialog-title").textContent = entry ? "오답 수정하기" : "새 오답 기록하기";
  $("#entry-dialog").showModal();
  $("#entry-subject").focus();
}

function submitEntry(event) {
  event.preventDefault();
  const id = $("#entry-id").value;
  const existing = entries.find((entry) => entry.id === id);
  const entry = {
    id: existing?.id || crypto.randomUUID(),
    subject: $("#entry-subject").value.trim(),
    question: $("#entry-question").value.trim(),
    answer: $("#entry-answer").value.trim(),
    reason: $("#entry-reason").value.trim(),
    createdAt: existing?.createdAt || todayKey,
    nextReview: existing?.nextReview || todayKey,
    reviewCount: existing?.reviewCount || 0,
    mastered: existing?.mastered || false,
  };
  if (existing) entries = entries.map((item) => item.id === id ? entry : item);
  else entries.unshift(entry);
  saveEntries();
  logStudyDay();
  $("#entry-dialog").close();
  updateStats();
  showToast(existing ? "오답노트를 수정했어요." : "오답노트를 기록했어요. 첫 복습을 시작해 봐요!");
}

function startReview() {
  const due = entries.filter(isDue).sort((a, b) => a.nextReview.localeCompare(b.nextReview) || a.createdAt.localeCompare(b.createdAt));
  studyQueue = due;
  studyIndex = 0;
  studyTotal = due.length;
  studyEntryIds = due.map((entry) => entry.id);
  repeatedIds = new Set();
  const completed = due.filter((entry) => reviewedToday.has(entry.id)).length;
  $("#study-done-count").textContent = completed;
  $("#study-total-count").textContent = due.length;
  $("#study-progress-fill").style.width = `${due.length ? Math.round(completed / due.length * 100) : 0}%`;
  if (!due.length) {
    $("#study-card").hidden = true;
    $("#study-empty").hidden = false;
    return;
  }
  $("#study-empty").hidden = true;
  showStudyCard();
}

function showStudyCard() {
  if (studyIndex >= studyQueue.length) {
    $("#study-card").hidden = true;
    $("#study-empty").hidden = false;
    return;
  }
  const entry = studyQueue[studyIndex];
  $("#study-card").hidden = false;
  $("#study-position").textContent = studyIndex < studyTotal
    ? `${String(studyIndex + 1).padStart(2, "0")} / ${String(studyTotal).padStart(2, "0")}`
    : `↻ / ${String(studyTotal).padStart(2, "0")}`;
  $("#study-subject").textContent = entry.subject;
  $("#study-question").textContent = entry.question;
  $("#study-reason").textContent = entry.reason || "기록된 오답 원인이 없어요.";
  $("#study-answer").textContent = entry.answer || "정답과 해설이 기록되지 않았어요. 수정 버튼으로 추가할 수 있어요.";
  $("#answer-area").hidden = true;
  $("#review-actions").hidden = true;
  $("#reveal-answer").hidden = false;
}

function reviewRemembered(remembered) {
  const entry = studyQueue[studyIndex];
  if (!entry) return;
  if (remembered) {
    const count = entry.reviewCount + 1;
    const mastered = count >= REVIEW_INTERVALS.length;
    const nextReview = new Date();
    nextReview.setDate(nextReview.getDate() + REVIEW_INTERVALS[Math.min(count - 1, REVIEW_INTERVALS.length - 1)]);
    entries = entries.map((item) => item.id === entry.id ? { ...item, reviewCount: count, nextReview: toDateKey(nextReview), mastered } : item);
    reviewedToday.add(entry.id);
    localStorage.setItem(REVIEWED_KEY, JSON.stringify([...reviewedToday]));
    logStudyDay();
    saveEntries();
    showToast(mastered ? "문제를 정복했어요. 정말 멋져요!" : "기억했어요! 다음 복습 날짜를 정했어요.");
  } else {
    entries = entries.map((item) => item.id === entry.id ? { ...item, nextReview: todayKey } : item);
    if (!repeatedIds.has(entry.id)) {
      repeatedIds.add(entry.id);
      studyQueue.push(entry);
    }
    saveEntries();
    showToast("오늘 다시 복습할 수 있도록 남겨뒀어요.");
  }
  studyIndex += 1;
  updateStats();
  const completed = studyEntryIds.filter((id) => reviewedToday.has(id)).length;
  $("#study-done-count").textContent = completed;
  $("#study-total-count").textContent = studyTotal;
  $("#study-progress-fill").style.width = `${studyTotal ? Math.round(completed / studyTotal * 100) : 0}%`;
  showStudyCard();
}

function confirmDelete(id) {
  const entry = entries.find((item) => item.id === id);
  if (!entry || !window.confirm("이 오답 기록을 삭제할까요?")) return;
  entries = entries.filter((item) => item.id !== id);
  reviewedToday.delete(id);
  localStorage.setItem(REVIEWED_KEY, JSON.stringify([...reviewedToday]));
  saveEntries();
  updateStats();
  showToast("오답 기록을 삭제했어요.");
}

$("#today-date").textContent = new Intl.DateTimeFormat("ko-KR", { year: "numeric", month: "long", day: "numeric" }).format(new Date());
$$(".nav-item").forEach((button) => button.addEventListener("click", () => setView(button.dataset.view)));
$$("[data-go]").forEach((button) => button.addEventListener("click", () => setView(button.dataset.go)));
$("#tip-review").addEventListener("click", () => setView("review"));
$("#review-cta").addEventListener("click", () => setView("review"));
$("#add-open").addEventListener("click", () => openEntry());
$("#notes-add").addEventListener("click", () => openEntry());
$("#empty-add").addEventListener("click", () => openEntry());
$("#dialog-close").addEventListener("click", () => $("#entry-dialog").close());
$("#cancel-entry").addEventListener("click", () => $("#entry-dialog").close());
$("#entry-form").addEventListener("submit", submitEntry);
$("#search-input").addEventListener("input", renderNotes);
$("#subject-filter").addEventListener("change", renderNotes);
$("#status-filter").addEventListener("change", renderNotes);
$("#notes-list").addEventListener("click", (event) => {
  const editButton = event.target.closest("[data-edit]");
  const deleteButton = event.target.closest("[data-delete]");
  if (editButton) openEntry(entries.find((entry) => entry.id === editButton.dataset.edit));
  if (deleteButton) confirmDelete(deleteButton.dataset.delete);
});
$("#reveal-answer").addEventListener("click", () => {
  $("#answer-area").hidden = false;
  $("#review-actions").hidden = false;
  $("#reveal-answer").hidden = true;
});
$("#review-remembered").addEventListener("click", () => reviewRemembered(true));
$("#review-again").addEventListener("click", () => reviewRemembered(false));

updateStats();
