const STORAGE_KEY = "checkpoint-desk-demo-v1";
const INITIAL_TAG_COUNT = 120;
const TAG_WARNING_ABSOLUTE = 5;
const TAG_WARNING_PERCENT = 0.05;

const roster = [
  { id: "m-01", name: "Amina Nansubuga", subDepartment: "Captains", usualRoles: ["Registration", "Welfare"] },
  { id: "m-02", name: "Brian Ssembatya", subDepartment: "Lieutenants", usualRoles: ["Welfare"] },
  { id: "m-03", name: "Christine Nakato", subDepartment: "Sergeants", usualRoles: ["Registration"] },
  { id: "m-04", name: "David Okello", subDepartment: "Captains", usualRoles: ["Teacher", "Welfare"] },
  { id: "m-05", name: "Esther Akello", subDepartment: "Lieutenants", usualRoles: ["Registration"] },
  { id: "m-06", name: "Fiona Namusoke", subDepartment: "Sergeants", usualRoles: ["Welfare"] },
  { id: "m-07", name: "George Kato", subDepartment: "Captains", usualRoles: ["Teacher"] },
  { id: "m-08", name: "Hannah Atim", subDepartment: "Lieutenants", usualRoles: ["Welfare", "Registration"] },
  { id: "m-09", name: "Isaac Mugisha", subDepartment: "Sergeants", usualRoles: ["Teacher"] },
  { id: "m-10", name: "Joan Namutebi", subDepartment: "Captains", usualRoles: ["Registration"] },
  { id: "m-11", name: "Kevin Ouma", subDepartment: "Lieutenants", usualRoles: ["Teacher"] },
  { id: "m-12", name: "Lydia Nakanwagi", subDepartment: "Sergeants", usualRoles: ["Welfare", "Registration"] },
];

const initialState = {
  physicalCount: 117,
  checkins: [
    { id: "visit-01", ministerId: "m-01", roles: ["Captains · Registration", "Captains · Welfare"], tagsTaken: 2, tagsReturned: 0, checkedInAt: "9:04 AM", checkedOutAt: null },
    { id: "visit-02", ministerId: "m-02", roles: ["Lieutenants · Welfare"], tagsTaken: 1, tagsReturned: 1, checkedInAt: "9:11 AM", checkedOutAt: "10:06 AM" },
    { id: "visit-03", ministerId: "m-03", roles: ["Sergeants · Registration"], tagsTaken: 0, tagsReturned: 0, checkedInAt: "9:19 AM", checkedOutAt: null },
    { id: "visit-04", ministerId: "m-04", roles: ["Captains · Teacher", "Captains · Welfare"], tagsTaken: 2, tagsReturned: 1, checkedInAt: "9:27 AM", checkedOutAt: null },
  ],
};

const allRoles = ["Lieutenants", "Captains", "Sergeants"].flatMap((subDepartment) =>
  ["Registration", "Welfare", "Teacher"].map((role) => `${subDepartment} · ${role}`),
);
const clone = (value) => JSON.parse(JSON.stringify(value));
let state = clone(initialState);
let modalPersonId = null;
let modalSearchTerm = "";
let toastTimer = null;
let loadWarning = "";

const $ = (selector, root = document) => root.querySelector(selector);
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
}[character]));

function loadState() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return clone(initialState);
    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed.checkins) || !Number.isInteger(parsed.physicalCount) || parsed.physicalCount < 0) {
      throw new Error("Saved demo data has an unexpected format.");
    }
    return parsed;
  } catch (error) {
    console.error("Could not load Checkpoint demo data:", error);
    loadWarning = "Saved demo data could not be read. Showing the fresh sample instead.";
    return clone(initialState);
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch (error) {
    console.error("Could not save Checkpoint demo data:", error);
    return false;
  }
}

function personFor(checkin) {
  return roster.find((person) => person.id === checkin.ministerId);
}

function checkedIn() {
  return state.checkins.filter((entry) => Boolean(personFor(entry)));
}

function onDuty() {
  return checkedIn().filter((entry) => !entry.checkedOutAt);
}

function tagsOutstanding() {
  return state.checkins.reduce((total, entry) => total + Math.max(0, entry.tagsTaken - entry.tagsReturned), 0);
}

function expectedTags() {
  return Math.max(0, INITIAL_TAG_COUNT - tagsOutstanding());
}

function initials(name) {
  return name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
}

function dateLabel(date, options) {
  return new Intl.DateTimeFormat("en-UG", options).format(date);
}

function renderDates() {
  const now = new Date();
  $("#today-label").textContent = dateLabel(now, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  const serviceDay = new Date(now);
  serviceDay.setDate(now.getDate() - now.getDay());
  $("#service-date").textContent = dateLabel(serviceDay, { weekday: "long", day: "numeric", month: "long" });
}

function renderMetrics() {
  const total = checkedIn().length;
  const active = onDuty().length;
  const waiting = Math.max(0, roster.length - total);
  $("#metric-checked-in").textContent = String(total).padStart(2, "0");
  $("#metric-on-duty").textContent = String(active).padStart(2, "0");
  $("#metric-tags-out").textContent = String(tagsOutstanding()).padStart(2, "0");
  $("#metric-yet-to-arrive").textContent = String(waiting).padStart(2, "0");
  $("#metric-attendance-note").textContent = `of ${roster.length} in demo roster`;
  $("#metric-roster-note").textContent = `${total} arrived so far`;
  $("#duty-count").textContent = String(active);
}

function renderActiveList() {
  const query = $("#duty-search").value.trim().toLowerCase();
  const visible = onDuty().filter((entry) => {
    const person = personFor(entry);
    return person && `${person.name} ${entry.roles.join(" ")}`.toLowerCase().includes(query);
  });
  $("#active-list").innerHTML = visible.map((entry) => {
    const person = personFor(entry);
    const rowIndex = roster.findIndex((item) => item.id === person.id) % 4;
    const tagsOut = Math.max(0, entry.tagsTaken - entry.tagsReturned);
    const roleChips = entry.roles.map((role) => `<span class="role-chip">${escapeHtml(role)}</span>`).join("");
    return `<article class="person-row">
      <div class="person-main">
        <span class="person-avatar avatar-${rowIndex}">${escapeHtml(initials(person.name))}</span>
        <span class="person-name-wrap"><span class="person-name">${escapeHtml(person.name)}</span><span class="person-time">In since ${escapeHtml(entry.checkedInAt)}</span></span>
      </div>
      <div class="role-stack">${roleChips}</div>
      <span class="tag-number ${tagsOut > 0 ? "has-tags" : ""}">${tagsOut}</span>
      <button class="checkout-button" type="button" data-checkout="${escapeHtml(entry.id)}">Check out</button>
    </article>`;
  }).join("");
  $("#empty-roster").hidden = visible.length > 0;
}

function renderRecent() {
  const returned = checkedIn().filter((entry) => entry.checkedOutAt).slice().reverse();
  $("#recent-summary").textContent = returned.length
    ? `${returned.length} minister${returned.length === 1 ? "" : "s"} signed out`
    : "No sign-outs yet";
  $("#recent-list").innerHTML = returned.length
    ? returned.slice(0, 3).map((entry) => {
      const person = personFor(entry);
      return `<span class="recent-person"><span class="mini-avatar">${escapeHtml(initials(person.name))}</span>${escapeHtml(person.name.split(" ")[0])}<span aria-label="signed out">✓</span></span>`;
    }).join("")
    : '<span class="recent-empty">Your first sign-out will appear here.</span>';
}

function renderTagCount() {
  const expected = expectedTags();
  const threshold = Math.max(TAG_WARNING_ABSOLUTE, Math.ceil(INITIAL_TAG_COUNT * TAG_WARNING_PERCENT));
  const difference = Number($("#physical-count").value) - expected;
  $("#expected-tags").textContent = String(expected);
  $("#initial-tags").textContent = String(INITIAL_TAG_COUNT);
  const status = $("#tag-status");
  if (!Number.isFinite(difference) || $("#physical-count").value === "") {
    status.textContent = "Enter the number physically at the desk.";
    status.className = "tag-status";
  } else if (Math.abs(difference) > threshold) {
    status.textContent = `Check count: ${Math.abs(difference)} off expected (warning threshold ${threshold}).`;
    status.className = "tag-status status-warning";
  } else {
    status.textContent = `Looks close — ${expected} expected at the desk.`;
    status.className = "tag-status status-match";
  }
}

function render() {
  $("#physical-count").value = String(state.physicalCount);
  renderMetrics();
  renderActiveList();
  renderRecent();
  renderTagCount();
}

function showToast(message, isError = false) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.toggle("toast-error", isError);
  toast.classList.add("visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("visible"), 3000);
}

function openCheckinModal(personId = null) {
  modalPersonId = personId;
  modalSearchTerm = "";
  renderCheckinModal();
  $("#modal-root").querySelector(".modal-search input")?.focus();
}

function renderCheckinModal(errorMessage = "") {
  const modalRoot = $("#modal-root");
  const person = roster.find((entry) => entry.id === modalPersonId);
  if (!person) {
    const alreadyHere = new Set(checkedIn().map((entry) => entry.ministerId));
    const candidates = roster.filter((entry) => !alreadyHere.has(entry.id) && entry.name.toLowerCase().includes(modalSearchTerm));
    modalRoot.innerHTML = `<div class="modal-backdrop" data-backdrop>
      <section class="modal" role="dialog" aria-modal="true" aria-labelledby="checkin-modal-title">
        <div class="modal-head">
          <div><p class="modal-eyebrow">NEW ARRIVAL · STEP 1 OF 2</p><h2 id="checkin-modal-title">Who just arrived?</h2><p class="modal-subtitle">Search the demo roster to start check-in.</p></div>
          <button class="modal-close" type="button" data-close aria-label="Close dialog">×</button>
        </div>
        <div class="modal-body">
          <label class="modal-search">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" /></svg>
            <input id="modal-roster-search" type="search" placeholder="Type a name…" value="${escapeHtml(modalSearchTerm)}" autocomplete="off" />
          </label>
          <p class="modal-section-label">AVAILABLE IN DEMO ROSTER · ${candidates.length}</p>
          <div class="candidate-list">
            ${candidates.length ? candidates.map((candidate) => `<button class="candidate-button" type="button" data-person="${escapeHtml(candidate.id)}">
              <span class="person-avatar">${escapeHtml(initials(candidate.name))}</span>
              <span class="candidate-copy"><strong>${escapeHtml(candidate.name)}</strong><small>${escapeHtml(candidate.subDepartment)} · ${escapeHtml(candidate.usualRoles.join(", "))}</small></span>
              <span class="candidate-arrow" aria-hidden="true">›</span>
            </button>`).join("") : '<div class="no-candidates">No available match. Everyone in the sample roster may already be checked in.</div>'}
          </div>
        </div>
      </section>
    </div>`;
    $("#modal-roster-search").addEventListener("input", (event) => {
      modalSearchTerm = event.currentTarget.value.trim().toLowerCase();
      const focusAt = event.currentTarget.selectionStart;
      renderCheckinModal();
      const nextSearch = $("#modal-roster-search");
      nextSearch.focus();
      nextSearch.setSelectionRange(focusAt, focusAt);
    });
    return;
  }

  const preselected = person.usualRoles.map((role) => `${person.subDepartment} · ${role}`);
  const roleOptions = allRoles.map((role) => `<label class="role-option">
    <input type="checkbox" name="role" value="${escapeHtml(role)}" ${preselected.includes(role) ? "checked" : ""} />
    <span>${escapeHtml(role)}</span>
  </label>`).join("");
  modalRoot.innerHTML = `<div class="modal-backdrop" data-backdrop>
    <section class="modal" role="dialog" aria-modal="true" aria-labelledby="checkin-modal-title">
      <div class="modal-head">
        <div><p class="modal-eyebrow">NEW ARRIVAL · STEP 2 OF 2</p><h2 id="checkin-modal-title">Set up today’s check-in</h2><p class="modal-subtitle">Confirm the roles and tags for this visit.</p></div>
        <button class="modal-close" type="button" data-close aria-label="Close dialog">×</button>
      </div>
      <form id="checkin-form" class="modal-body">
        <div class="selected-person"><span class="person-avatar">${escapeHtml(initials(person.name))}</span><span><strong>${escapeHtml(person.name)}</strong><small>${escapeHtml(person.subDepartment)} · usual roles pre-selected</small></span></div>
        <label class="form-label">Roles serving today</label>
        <div class="role-options">${roleOptions}</div>
        <p class="form-help">Usual roles are pre-filled. Add or remove any for today.</p>
        <p id="checkin-error" class="modal-error" role="alert">${escapeHtml(errorMessage)}</p>
        <div class="form-divider"></div>
        <div class="form-field"><label for="tags-taken">Tags taken</label><input id="tags-taken" type="number" min="0" max="99" value="0" inputmode="numeric" required /></div>
        <div class="modal-actions"><button class="button button-quiet" type="button" data-close>Cancel</button><button class="button button-primary" type="submit">Confirm check-in <span aria-hidden="true">→</span></button></div>
      </form>
    </section>
  </div>`;
}

function openCheckoutModal(checkinId) {
  const entry = state.checkins.find((item) => item.id === checkinId);
  const person = entry && personFor(entry);
  if (!entry || !person || entry.checkedOutAt) return;
  const tagsOut = Math.max(0, entry.tagsTaken - entry.tagsReturned);
  $("#modal-root").innerHTML = `<div class="modal-backdrop" data-backdrop>
    <section class="modal" role="dialog" aria-modal="true" aria-labelledby="checkout-modal-title">
      <div class="modal-head">
        <div><p class="modal-eyebrow">SIGN-OUT · SERVICE #014</p><h2 id="checkout-modal-title">Check out ${escapeHtml(person.name)}</h2><p class="modal-subtitle">Confirm how many tags came back to the desk.</p></div>
        <button class="modal-close" type="button" data-close aria-label="Close dialog">×</button>
      </div>
      <form id="checkout-form" class="modal-body" data-checkin-id="${escapeHtml(entry.id)}">
        <div class="checkout-summary"><strong>${escapeHtml(person.name)}</strong> checked in at ${escapeHtml(entry.checkedInAt)}.<br />${tagsOut} tag${tagsOut === 1 ? "" : "s"} currently outstanding from this visit.</div>
        <div class="form-field"><label for="tags-returned">Tags returned now</label><input id="tags-returned" type="number" min="0" max="${tagsOut}" value="${tagsOut}" inputmode="numeric" required /></div>
        <p id="checkout-error" class="modal-error" role="alert"></p>
        <div class="modal-actions"><button class="button button-quiet" type="button" data-close>Cancel</button><button class="button button-primary" type="submit">Confirm sign-out <span aria-hidden="true">→</span></button></div>
      </form>
    </section>
  </div>`;
  $("#tags-returned").focus();
  $("#tags-returned").select();
}

function closeModal() {
  $("#modal-root").innerHTML = "";
  modalPersonId = null;
}

function currentTime() {
  return dateLabel(new Date(), { hour: "numeric", minute: "2-digit" });
}

function handleCheckinSubmit(event) {
  event.preventDefault();
  const roles = [...$("#checkin-form").querySelectorAll('input[name="role"]:checked')].map((input) => input.value);
  const tagsTaken = Number($("#tags-taken").value);
  if (roles.length === 0) {
    $("#checkin-error").textContent = "Select at least one role to continue.";
    return;
  }
  if (!Number.isInteger(tagsTaken) || tagsTaken < 0 || tagsTaken > 99) {
    $("#checkin-error").textContent = "Enter a whole number from 0 to 99.";
    return;
  }
  if (checkedIn().some((entry) => entry.ministerId === modalPersonId)) {
    $("#checkin-error").textContent = "This minister is already checked in for this service.";
    return;
  }
  const person = roster.find((entry) => entry.id === modalPersonId);
  state.checkins.push({
    id: `visit-${crypto.randomUUID()}`,
    ministerId: person.id,
    roles,
    tagsTaken,
    tagsReturned: 0,
    checkedInAt: currentTime(),
    checkedOutAt: null,
  });
  const saved = saveState();
  closeModal();
  render();
  showToast(
    saved
      ? `${person.name} checked in. Their roles are recorded.`
      : `${person.name} checked in for this session, but changes could not be saved in this browser.`,
    !saved,
  );
}

function handleCheckoutSubmit(event) {
  event.preventDefault();
  const form = event.target;
  const entry = state.checkins.find((item) => item.id === form.dataset.checkinId);
  const returnedNow = Number($("#tags-returned").value);
  const outstanding = entry ? Math.max(0, entry.tagsTaken - entry.tagsReturned) : 0;
  if (!entry) {
    showToast("That check-in could not be found. Refresh the demo and try again.", true);
    closeModal();
    return;
  }
  if (!Number.isInteger(returnedNow) || returnedNow < 0 || returnedNow > outstanding) {
    $("#checkout-error").textContent = `Enter a whole number from 0 to ${outstanding}.`;
    return;
  }
  entry.tagsReturned += returnedNow;
  entry.checkedOutAt = currentTime();
  const person = personFor(entry);
  const saved = saveState();
  closeModal();
  render();
  const remaining = Math.max(0, entry.tagsTaken - entry.tagsReturned);
  const message = remaining
    ? `${person.name} signed out. ${remaining} tag${remaining === 1 ? "" : "s"} still outstanding.`
    : `${person.name} signed out and returned all tags.`;
  showToast(saved ? message : `${message} This change could not be saved in this browser.`, !saved);
}

function handleTagCount(event) {
  event.preventDefault();
  const count = Number($("#physical-count").value);
  if (!Number.isInteger(count) || count < 0 || count > 9999) {
    showToast("Enter a whole-number tag count from 0 to 9,999.", true);
    return;
  }
  state.physicalCount = count;
  const saved = saveState();
  render();
  const difference = Math.abs(count - expectedTags());
  const threshold = Math.max(TAG_WARNING_ABSOLUTE, Math.ceil(INITIAL_TAG_COUNT * TAG_WARNING_PERCENT));
  const message = difference > threshold
    ? `Count recorded. ${difference} tags from expected — flag this for a leader.`
    : "Tag count recorded. The physical count is within the warning range.";
  showToast(saved ? message : `${message} This change could not be saved in this browser.`, !saved || difference > threshold);
}

function bindEvents() {
  $("#open-checkin").addEventListener("click", () => openCheckinModal());
  $("#panel-checkin").addEventListener("click", () => openCheckinModal());
  $("#arrival-search").addEventListener("click", () => openCheckinModal());
  $("#duty-search").addEventListener("input", renderActiveList);
  $("#physical-count").addEventListener("input", renderTagCount);
  $("#tag-count-form").addEventListener("submit", handleTagCount);
  $("#reset-demo").addEventListener("click", () => {
    state = clone(initialState);
    const saved = saveState();
    render();
    showToast(saved ? "Demo reset. Your sample service is ready." : "Demo reset for this session only; browser storage is unavailable.", !saved);
  });

  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const checkinButton = target.closest("[data-person]");
    if (checkinButton) {
      modalPersonId = checkinButton.dataset.person;
      renderCheckinModal();
      return;
    }
    const checkoutButton = target.closest("[data-checkout]");
    if (checkoutButton) {
      openCheckoutModal(checkoutButton.dataset.checkout);
      return;
    }
    if (target.closest("[data-close]") || target.matches("[data-backdrop]")) closeModal();
  });

  $("#modal-root").addEventListener("submit", (event) => {
    if (event.target.id === "checkin-form") handleCheckinSubmit(event);
    if (event.target.id === "checkout-form") handleCheckoutSubmit(event);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeModal();
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      openCheckinModal();
    }
    if (event.key === "/" && !["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName)) {
      event.preventDefault();
      $("#duty-search").focus();
    }
  });
}

function start() {
  state = loadState();
  renderDates();
  render();
  bindEvents();
  if (loadWarning) showToast(loadWarning, true);
}

start();
