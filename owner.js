import { auth, db } from "./firebase.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, getDocs, doc, getDoc, updateDoc, addDoc, deleteDoc, query, where, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

/* ---------- State ---------- */

let shops = [];
let tenants = [];
let payments = [];
let tickets = [];
let announcements = [];

const NOTICE_TYPES = ["General", "Construction", "Owner away", "Power / water outage", "Urgent"];

const VACANT_SHOP = { tenantId: "", tenantName: "", businessName: "", status: "vacant" };
const UNASSIGNED_TENANT = { shopId: "", shopNumber: "", floor: "", shopFloor: "", shopStatus: "unassigned", monthlyRent: 0 };

/* ---------- Small helpers ---------- */

const $ = (id) => document.getElementById(id);
const setText = (id, text) => { const el = $(id); if (el) el.textContent = text; };
const money = (n) => `KSh ${Number(n || 0).toLocaleString("en-KE", { maximumFractionDigits: 0 })}`;
const thisMonth = () => new Date().toLocaleDateString("en-CA").slice(0, 7); // "2026-12"
const formatDate = (ts) => ts?.toDate?.().toLocaleDateString("en-KE") ?? "—";
const millis = (ts) => ts?.toMillis?.() ?? 0;
const newestFirst = (a, b) => millis(b.createdAt) - millis(a.createdAt);
const matches = (text, fields) => fields.some((value) => String(value || "").toLowerCase().includes(text));

const safe = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function showNotice(message, type = "") {
  const bar = $("noticeBar");
  bar.textContent = message;
  bar.className = `notice-bar ${type}`.trim();
}
const clearNotice = () => $("noticeBar").classList.add("hidden");

function setMessage(id, message, type = "") {
  const el = $(id);
  el.textContent = message;
  el.className = `form-message ${type}`.trim();
}

function pill(status) {
  const value = String(status || "vacant").toLowerCase();
  const green = ["occupied", "paid", "resolved", "active", "verified"];
  const amber = ["pending", "open", "partial", "overdue"];
  const color = green.includes(value) ? "green" : amber.includes(value) ? "amber" : "grey";
  return `<span class="pill pill-${color}">${safe(value)}</span>`;
}

// Fills a table body. Each row is an array of ready-made HTML cells.
function fillTable(bodyId, rows, emptyText) {
  const columns = $(bodyId).closest("table").querySelectorAll("th").length;
  $(bodyId).innerHTML = rows.length
    ? rows.map((cells) => `<tr>${cells.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")
    : `<tr><td colspan="${columns}" class="empty-cell">${emptyText}</td></tr>`;
}

function fillSelect(select, placeholder, items, label) {
  select.innerHTML =
    `<option value="">${placeholder}</option>` +
    items.map((item) => `<option value="${safe(item.id)}">${safe(label(item))}</option>`).join("");
}

/* ---------- Lookups ---------- */

const tenantOf = (id) => tenants.find((t) => t.id === id);
const nameOf = (tenant) => tenant?.fullName || tenant?.name || tenant?.email || "—";
const rentOf = (shop) => Number(shop?.rent ?? shop?.monthlyRent ?? 0);
const isOccupied = (shop) => Boolean(shop.tenantId) || String(shop.status).toLowerCase() === "occupied";
const isResolved = (ticket) => String(ticket.status).toLowerCase() === "resolved";
const isPending = (payment) => String(payment.status).toLowerCase() === "pending";

// Only verified payments count towards rent (older records with no status still count)
const countsAsPaid = (payment) =>
  !payment.status || ["verified", "confirmed", "approved", "paid"].includes(String(payment.status).toLowerCase());

// Which month a payment belongs to: its own month field, else the date paid, else when it was submitted
function monthOf(payment) {
  if (payment.month) return payment.month;
  if (/^\d{4}-\d{2}/.test(payment.datePaid || "")) return payment.datePaid.slice(0, 7);
  const submitted = payment.createdAt?.toDate?.();
  return submitted ? submitted.toLocaleDateString("en-CA").slice(0, 7) : "";
}
const shopNumberOf = (tenant) =>
  tenant.shopNumber || shops.find((s) => s.id === tenant.shopId)?.shopNumber || "Not assigned";

// Rent due vs. paid this month for one tenant.
function billingFor(tenant) {
  const shop = shops.find((s) => s.id === tenant.shopId || s.tenantId === tenant.id);
  const rent = Number(tenant.monthlyRent ?? rentOf(shop));
  const paid = payments
    .filter((p) => p.tenantId === tenant.id && countsAsPaid(p) && monthOf(p) === thisMonth())
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const status = !rent ? "unassigned" : paid >= rent ? "paid" : paid > 0 ? "partial" : "pending";
  return { rent, paid, outstanding: Math.max(rent - paid, 0), status };
}

/* ---------- Loading data ---------- */

async function fetchAll(name, ...filters) {
  const snapshot = await getDocs(query(collection(db, name), ...filters));
  return snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
}

// Each collection loads on its own, so one permission error doesn't break the rest.
async function loadData() {
  clearNotice();
  const sources = [
    ["shops", fetchAll("shops")],
    ["tenants", fetchAll("users", where("role", "==", "tenant"))],
    ["payments", fetchAll("payments")],
    ["maintenance requests", fetchAll("maintenanceRequests")],
    ["announcements", fetchAll("announcements")]
  ];
  const results = await Promise.allSettled(sources.map(([, request]) => request));
  const failed = [];
  const [loadedShops, loadedTenants, loadedPayments, loadedTickets, loadedNotices] = results.map((result, i) => {
    if (result.status === "fulfilled") return result.value;
    console.error(`Could not load ${sources[i][0]}:`, result.reason);
    failed.push(sources[i][0]);
    return [];
  });

  shops = loadedShops;
  tenants = loadedTenants;
  payments = loadedPayments.sort(newestFirst);
  tickets = loadedTickets.sort(newestFirst);
  announcements = loadedNotices.sort(newestFirst);
  renderAll();

  if (failed.length) showNotice(`Could not load: ${failed.join(", ")}. Check your Firestore rules.`, "error");
}

/* ---------- Rendering ---------- */

function shopCells(shop) {
  const tenant = tenantOf(shop.tenantId);
  return [
    `<strong>${safe(shop.shopName || shop.shopNumber || "Unnamed shop")}</strong><br><small>${safe(shop.shopNumber || "")}</small>`,
    safe(shop.floor || "—"),
    safe(shop.tenantName || nameOf(tenant)),
    safe(shop.businessName || tenant?.businessName || "—"),
    money(rentOf(shop)),
    pill(isOccupied(shop) ? "occupied" : "vacant")
  ];
}

function renderStats() {
  const occupied = shops.filter(isOccupied);
  const rent = occupied.reduce((sum, shop) => sum + rentOf(shop), 0);
  setText("totalShops", shops.length);
  setText("occupiedShops", occupied.length);
  setText("vacantShops", shops.length - occupied.length);
  setText("monthlyRent", money(rent));
  setText("reportRent", money(rent));
  setText("occupancyRate", shops.length ? `${Math.round((occupied.length / shops.length) * 100)}%` : "0%");
}

function renderDashboard() {
  fillTable("dashboardShopBody", shops.slice(0, 6).map(shopCells), "No shop records found. Add your first shop in Shops.");
}

function renderShops() {
  const search = $("shopSearch").value.trim().toLowerCase();
  const visible = shops.filter((s) => matches(search, [s.shopName, s.shopNumber, s.floor, s.tenantName, s.businessName, s.status]));
  setText("shopCountLabel", `${visible.length} of ${shops.length} shops`);

  const rows = visible.map((shop) => {
    const button = isOccupied(shop)
      ? `<button class="table-action" data-action="unassign" data-shop-id="${safe(shop.id)}">Unassign</button>`
      : `<button class="table-action" data-action="assign" data-shop-id="${safe(shop.id)}">Assign tenant</button>`;
    return [...shopCells(shop), button];
  });
  fillTable("shopBody", rows, shops.length ? "No shops match your search." : "No shops have been added yet.");
}

function renderTenants() {
  const search = $("tenantSearch").value.trim().toLowerCase();
  const visible = tenants.filter((t) => matches(search, [t.fullName, t.name, t.businessName, t.email, t.shopNumber, t.shopFloor]));
  setText("tenantCountLabel", `${visible.length} of ${tenants.length} tenants`);

  const rows = visible.map((tenant) => {
    const assigned = Boolean(tenant.shopId || tenant.shopNumber);
    return [
      `<strong>${safe(nameOf(tenant))}</strong>`,
      safe(tenant.businessName || "—"),
      safe(shopNumberOf(tenant)),
      safe(tenant.email || "—"),
      pill(assigned ? "occupied" : "unassigned"),
      `<button class="table-action" data-action="assign-tenant" data-tenant-id="${safe(tenant.id)}">${assigned ? "Change shop" : "Assign shop"}</button>`
    ];
  });
  fillTable("tenantBody", rows, tenants.length ? "No tenants match your search." : "No tenant accounts found.");
}

function renderBilling() {
  const rows = tenants.map((tenant) => {
    const bill = billingFor(tenant);
    return [safe(nameOf(tenant)), safe(shopNumberOf(tenant)), money(bill.rent), pill(bill.status), money(bill.outstanding)];
  });
  fillTable("billingBody", rows, "No tenant rent records found.");
}

function renderPayments() {
  // Tenant dropdown (only tenants who have a shop and rent to pay)
  const select = $("paymentTenant");
  const chosen = select.value;
  fillSelect(select, "Choose a tenant", tenants.filter((t) => billingFor(t).rent > 0), (t) => `${nameOf(t)} — ${shopNumberOf(t)}`);
  select.value = chosen;

  setText("paymentMonthLabel", `Counted towards ${new Date().toLocaleString("en-KE", { month: "long", year: "numeric" })}`);
  const waiting = payments.filter(isPending).length;
  setText("paymentCountLabel", `${payments.length} payments, ${waiting} awaiting verification`);

  // Payments waiting for the owner come first (the sort is stable, so each group stays newest first)
  const rows = [...payments].sort((a, b) => isPending(b) - isPending(a)).map((p) => {
    const tenant = tenantOf(p.tenantId);
    const actions = isPending(p)
      ? `<button class="table-action" data-action="verify-payment" data-payment-id="${safe(p.id)}">Verify</button> ` +
        `<button class="table-action" data-action="reject-payment" data-payment-id="${safe(p.id)}">Reject</button>`
      : "—";
    return [
      safe(p.datePaid || formatDate(p.createdAt)),
      `<strong>${safe(p.tenantName || nameOf(tenant))}</strong>`,
      safe(p.shopNumber || (tenant ? shopNumberOf(tenant) : "—")),
      money(p.amount),
      safe(p.method || "—"),
      safe(p.receiptNumber || p.reference || "—"),
      pill(p.status || "verified"),
      actions
    ];
  });
  fillTable("paymentBody", rows, "No payments recorded yet.");
}

function renderMaintenance() {
  const rows = tickets.map((ticket) => {
    const tenant = tenantOf(ticket.tenantId);
    const status = ticket.status || "Pending";
    const action = isResolved(ticket)
      ? "—"
      : `<button class="table-action" data-action="resolve-ticket" data-ticket-id="${safe(ticket.id)}">Mark resolved</button>`;
    return [
      `<strong>${safe(ticket.title || ticket.issue || "Maintenance request")}</strong>`,
      safe(ticket.tenantName || nameOf(tenant)),
      safe(ticket.shopNumber || tenant?.shopNumber || "—"),
      safe(ticket.description || ticket.details || "—"),
      formatDate(ticket.createdAt),
      pill(status),
      action
    ];
  });
  fillTable("maintenanceBody", rows, "No maintenance requests submitted yet.");
}

function renderReports() {
  const bills = tenants.map(billingFor);
  const total = (key) => bills.reduce((sum, bill) => sum + bill[key], 0);
  setText("reportCollected", money(total("paid")));
  setText("reportOutstanding", money(total("outstanding")));
  setText("reportOpenTickets", tickets.filter((t) => !isResolved(t)).length);
}

function renderNotices() {
  const today = new Date().toLocaleDateString("en-CA");
  setText("noticeCountLabel", `${announcements.length} announcements`);

  const rows = announcements.map((n) => {
    const expired = n.expiresOn && n.expiresOn < today;
    return [
      formatDate(n.createdAt),
      `<span class="pill pill-${n.type === "Urgent" ? "amber" : "grey"}">${safe(n.type || "General")}</span>`,
      `<strong>${safe(n.title)}</strong><br><small>${safe(n.message)}</small>`,
      n.expiresOn ? `${safe(n.expiresOn)}${expired ? " (expired)" : ""}` : "No end date",
      `<button class="table-action" data-action="delete-notice" data-notice-id="${safe(n.id)}">Remove</button>`
    ];
  });
  fillTable("noticeBody", rows, "No announcements posted yet.");
}

function renderAll() {
  const renderers = [renderStats, renderDashboard, renderShops, renderTenants, renderBilling, renderPayments, renderMaintenance, renderNotices, renderReports];
  for (const render of renderers) {
    try { render(); } catch (error) { console.error(`${render.name} failed:`, error); }
  }
}

/* ---------- Page parts the HTML doesn't have yet (added once at startup) ---------- */

function addMissingPageParts() {
  // Payments page
  $("paymentsPage").innerHTML = `
    <div class="page-intro"><div><h2>Payments</h2><p>Record rent payments received from tenants.</p></div></div>
    <div class="content-card form-panel">
      <div class="card-heading"><div><h3>Record a payment</h3><p id="paymentMonthLabel"></p></div></div>
      <form id="paymentForm" class="form-grid">
        <label>Tenant<select id="paymentTenant" required></select></label>
        <label>Amount (KSh)<input id="paymentAmount" type="number" min="1" step="1" required></label>
        <label>Method<select id="paymentMethod"><option>M-Pesa</option><option>Cash</option><option>Bank Transfer</option></select></label>
        <label>Receipt number<input id="paymentReference" maxlength="40" placeholder="e.g. M-Pesa code"></label>
        <div class="form-actions"><button class="button button-primary" type="submit" id="savePaymentButton">Save payment</button></div>
        <p id="paymentMessage" class="form-message" aria-live="polite"></p>
      </form>
    </div>
    <div class="content-card">
      <div class="card-heading"><div><h3>Payment history</h3><p id="paymentCountLabel"></p></div></div>
      <div class="table-wrap"><table>
        <thead><tr><th>Date paid</th><th>Tenant</th><th>Shop</th><th>Amount</th><th>Method</th><th>Receipt</th><th>Status</th><th>Action</th></tr></thead>
        <tbody id="paymentBody"></tbody>
      </table></div>
    </div>`;

  // Notices page
  $("noticesPage").innerHTML = `
    <div class="page-intro"><div><h2>Announcements</h2><p>Post updates for tenants, such as ongoing construction or when you will be away.</p></div></div>
    <div class="content-card form-panel">
      <div class="card-heading"><div><h3>New announcement</h3><p>Tenants will see this in their app.</p></div></div>
      <form id="noticeForm" class="form-grid">
        <label>Type<select id="noticeType">${NOTICE_TYPES.map((t) => `<option>${t}</option>`).join("")}</select></label>
        <label>Title<input id="noticeTitle" maxlength="80" placeholder="e.g. Construction on the east wing" required></label>
        <label>Show until (optional)<input id="noticeUntil" type="date"></label>
        <label style="grid-column: 1 / -1">Message<textarea id="noticeText" rows="3" maxlength="500" style="width:100%" placeholder="Write the details tenants need to know" required></textarea></label>
        <div class="form-actions"><button class="button button-primary" type="submit" id="saveNoticeButton">Post announcement</button></div>
        <p id="noticeFormMessage" class="form-message" aria-live="polite"></p>
      </form>
    </div>
    <div class="content-card">
      <div class="card-heading"><div><h3>Posted announcements</h3><p id="noticeCountLabel"></p></div></div>
      <div class="table-wrap"><table>
        <thead><tr><th>Posted</th><th>Type</th><th>Announcement</th><th>Until</th><th>Action</th></tr></thead>
        <tbody id="noticeBody"></tbody>
      </table></div>
    </div>`;

  // Extra report cards
  const card = (id, title, icon, note) =>
    `<article class="stat-card"><div class="stat-top"><span>${title}</span><span class="stat-icon">${icon}</span></div><strong id="${id}">0</strong><small>${note}</small></article>`;
  document.querySelector(".report-grid").insertAdjacentHTML("beforeend",
    card("reportCollected", "Collected this month", "KSh", "Payments recorded this month") +
    card("reportOutstanding", "Outstanding rent", "KSh", "Still unpaid this month") +
    card("reportOpenTickets", "Open maintenance", "⚒", "Requests not yet resolved"));

  // Tenant picker inside the assign modal (used when assigning from the Shops page)
  $("assignForm").insertBefore(
    Object.assign(document.createElement("label"), {
      id: "tenantPick",
      className: "hidden",
      innerHTML: 'Tenant<select id="tenantSelect"></select>'
    }),
    $("assignMessage")
  );
}

/* ---------- Navigation ---------- */

function showPage(name) {
  document.querySelectorAll(".page, .nav-link").forEach((el) => el.classList.remove("active"));
  $(`${name}Page`)?.classList.add("active");
  const nav = document.querySelector(`.nav-link[data-page="${name}"]`);
  nav?.classList.add("active");
  $("pageTitle").textContent = nav ? nav.lastChild.textContent.trim() : "Dashboard";
}

/* ---------- Shops: add ---------- */

function closeAddShop() {
  $("addShopPanel").classList.add("hidden");
  $("shopForm").reset();
  setMessage("shopMessage", "");
}

async function addShop(event) {
  event.preventDefault();
  const shopName = $("newShopName").value.trim();
  const shopNumber = $("newShopNumber").value.trim().toUpperCase();
  const floor = $("newShopFloor").value.trim();
  const rent = Number($("newShopRent").value);

  if (!shopName || !shopNumber || !floor || !Number.isFinite(rent) || rent < 0) {
    return setMessage("shopMessage", "Enter valid details for all fields.", "error");
  }
  if (shops.some((s) => String(s.shopNumber || "").toUpperCase() === shopNumber)) {
    return setMessage("shopMessage", "That shop number already exists. Use a different number.", "error");
  }

  $("saveShopButton").disabled = true;
  setMessage("shopMessage", "Saving shop...");
  try {
    await addDoc(collection(db, "shops"), { shopName, shopNumber, floor, rent, ...VACANT_SHOP, createdAt: serverTimestamp() });
    closeAddShop();
    showNotice("Shop added successfully.", "success");
    await loadData();
  } catch (error) {
    console.error("Unable to add shop:", error);
    setMessage("shopMessage", "Unable to add shop. Check Firestore permissions and try again.", "error");
  } finally {
    $("saveShopButton").disabled = false;
  }
}

/* ---------- Shops: assign / unassign ---------- */

// Opens the assign modal from a tenant row ({ tenantId }) or from a shop row ({ shopId }).
function openAssign({ tenantId = "", shopId = "" }) {
  const tenant = tenantOf(tenantId);
  const shopChoices = shopId
    ? shops.filter((s) => s.id === shopId)
    : shops.filter((s) => !isOccupied(s) || s.tenantId === tenantId);

  fillSelect($("shopSelect"), "Choose a vacant shop", shopChoices,
    (s) => `${s.shopNumber || s.shopName || "Shop"} — ${s.floor || "Floor not set"} — ${money(rentOf(s))}`);
  fillSelect($("tenantSelect"), "Choose a tenant", tenants.filter((t) => !t.shopId && !t.shopNumber), nameOf);

  const currentShop = shops.find((s) => s.tenantId === tenantId && tenantId);
  $("shopSelect").value = shopId || currentShop?.id || "";

  $("assignTenantId").value = tenantId;
  $("tenantPick").classList.toggle("hidden", Boolean(tenantId));
  $("tenantSelect").required = !tenantId;
  setText("assignTenantLabel", tenant ? `Choose a vacant shop for ${nameOf(tenant)}.` : "Choose a tenant for this shop.");
  setMessage("assignMessage", shopChoices.length ? "" : "There are no vacant shops available.");
  $("assignModal").classList.remove("hidden");
}

function closeAssign() {
  $("assignModal").classList.add("hidden");
  setMessage("assignMessage", "");
}

async function assignShop(tenantId, shopId) {
  const tenant = tenantOf(tenantId);
  const shop = shops.find((s) => s.id === shopId);
  if (!tenant || !shop) throw new Error("The selected tenant or shop could not be found.");
  if (isOccupied(shop) && shop.tenantId !== tenantId) throw new Error("That shop is no longer vacant. Refresh and try again.");

  // Free the tenant's old shop if they are moving
  const oldShop = shops.find((s) => s.id !== shopId && (s.tenantId === tenantId || s.id === tenant.shopId));
  if (oldShop) await updateDoc(doc(db, "shops", oldShop.id), VACANT_SHOP);

  await updateDoc(doc(db, "shops", shopId), {
    tenantId,
    tenantName: nameOf(tenant),
    businessName: tenant.businessName || "",
    status: "occupied"
  });
  await updateDoc(doc(db, "users", tenantId), {
    shopId,
    shopNumber: shop.shopNumber || shop.shopName || "",
    floor: shop.floor || "",
    shopFloor: shop.floor || "",
    shopStatus: "occupied",
    monthlyRent: rentOf(shop)
  });
}

async function unassignShop(shopId) {
  const shop = shops.find((s) => s.id === shopId);
  if (!shop?.tenantId) return;
  const label = shop.shopNumber || shop.shopName || "this shop";
  if (!window.confirm(`Unassign ${nameOf(tenantOf(shop.tenantId))} from ${label}?`)) return;

  await updateDoc(doc(db, "shops", shopId), VACANT_SHOP);
  if (tenantOf(shop.tenantId)) await updateDoc(doc(db, "users", shop.tenantId), UNASSIGNED_TENANT);
  showNotice("Shop unassigned successfully.", "success");
  await loadData();
}

/* ---------- Payments ---------- */

// Copies this month's payment status and balance onto the tenant's own record,
// so the tenant app shows the up-to-date figures.
async function syncTenantBalance(tenantId) {
  const { status, outstanding } = billingFor(tenantOf(tenantId));
  await updateDoc(doc(db, "users", tenantId), { paymentStatus: status, outstandingAmount: outstanding });
}

// Owner records a payment directly (already verified)
async function recordPayment(tenantId, amount, method, receiptNumber) {
  const tenant = tenantOf(tenantId);
  const entry = {
    tenantId, tenantName: nameOf(tenant), shopNumber: shopNumberOf(tenant),
    amount, method, receiptNumber,
    datePaid: new Date().toLocaleDateString("en-CA"),
    status: "Verified"
  };

  await addDoc(collection(db, "payments"), { ...entry, createdAt: serverTimestamp() });
  payments.push(entry);
  await syncTenantBalance(tenantId);
}

// Owner verifies or rejects a payment a tenant reported
async function reviewPayment(paymentId, status) {
  const payment = payments.find((p) => p.id === paymentId);
  if (!payment) return;

  const changes = { status, reviewedAt: serverTimestamp(), reviewedBy: auth.currentUser.uid };
  if (status === "Rejected") {
    const reason = window.prompt("Reason for rejecting this payment (optional):");
    if (reason === null) return; // owner cancelled
    changes.rejectReason = reason.trim();
  } else if (!window.confirm(`Verify ${money(payment.amount)} from ${nameOf(tenantOf(payment.tenantId))}?`)) {
    return;
  }

  await updateDoc(doc(db, "payments", paymentId), changes);
  payment.status = status;
  if (tenantOf(payment.tenantId)) await syncTenantBalance(payment.tenantId);
  showNotice(`Payment ${status.toLowerCase()}.`, "success");
  await loadData();
}

async function submitPayment(event) {
  event.preventDefault();
  const tenantId = $("paymentTenant").value;
  const amount = Number($("paymentAmount").value);
  if (!tenantId || !(amount > 0)) {
    return setMessage("paymentMessage", "Choose a tenant and enter a valid amount.", "error");
  }

  $("savePaymentButton").disabled = true;
  try {
    await recordPayment(tenantId, amount, $("paymentMethod").value, $("paymentReference").value.trim());
    $("paymentForm").reset();
    setMessage("paymentMessage", "Payment recorded.", "success");
    await loadData();
  } catch (error) {
    console.error("Unable to record payment:", error);
    setMessage("paymentMessage", "Unable to save payment. Check Firestore permissions.", "error");
  } finally {
    $("savePaymentButton").disabled = false;
  }
}

/* ---------- Announcements ---------- */

async function postNotice(event) {
  event.preventDefault();
  const title = $("noticeTitle").value.trim();
  const message = $("noticeText").value.trim();
  const expiresOn = $("noticeUntil").value; // "" when left empty, otherwise "YYYY-MM-DD"
  const today = new Date().toLocaleDateString("en-CA");

  if (!title || !message) return setMessage("noticeFormMessage", "Enter a title and a message.", "error");
  if (expiresOn && expiresOn < today) return setMessage("noticeFormMessage", "The end date can't be in the past.", "error");

  $("saveNoticeButton").disabled = true;
  try {
    await addDoc(collection(db, "announcements"), {
      title, message, expiresOn,
      type: $("noticeType").value,
      createdAt: serverTimestamp(),
      createdBy: auth.currentUser.uid
    });
    $("noticeForm").reset();
    setMessage("noticeFormMessage", "Announcement posted.", "success");
    await loadData();
  } catch (error) {
    console.error("Unable to post announcement:", error);
    setMessage("noticeFormMessage", "Unable to post. Check Firestore permissions.", "error");
  } finally {
    $("saveNoticeButton").disabled = false;
  }
}

async function deleteNotice(noticeId) {
  if (!window.confirm("Remove this announcement? Tenants will no longer see it.")) return;
  await deleteDoc(doc(db, "announcements", noticeId));
  showNotice("Announcement removed.", "success");
  await loadData();
}

/* ---------- Maintenance ---------- */

async function resolveTicket(ticketId) {
  if (!window.confirm("Mark this maintenance request as resolved?")) return;
  await updateDoc(doc(db, "maintenanceRequests", ticketId), { status: "Resolved", resolvedAt: serverTimestamp() });
  showNotice("Maintenance request marked as resolved.", "success");
  await loadData();
}

/* ---------- Event listeners ---------- */

function setUpEvents() {
  document.querySelectorAll(".nav-link").forEach((b) => b.addEventListener("click", () => showPage(b.dataset.page)));
  document.querySelectorAll("[data-open-page]").forEach((b) => b.addEventListener("click", () => showPage(b.dataset.openPage)));

  $("showAddShopButton").addEventListener("click", () => { $("addShopPanel").classList.remove("hidden"); $("newShopName").focus(); });
  $("closeAddShopButton").addEventListener("click", closeAddShop);
  $("cancelAddShopButton").addEventListener("click", closeAddShop);
  $("shopForm").addEventListener("submit", addShop);
  $("shopSearch").addEventListener("input", renderShops);
  $("tenantSearch").addEventListener("input", renderTenants);

  $("closeAssignButton").addEventListener("click", closeAssign);
  $("cancelAssignButton").addEventListener("click", closeAssign);
  $("assignForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const tenantId = $("assignTenantId").value || $("tenantSelect").value;
    const shopId = $("shopSelect").value;
    if (!tenantId || !shopId) return setMessage("assignMessage", "Choose both a tenant and a shop.", "error");

    $("confirmAssignButton").disabled = true;
    try {
      await assignShop(tenantId, shopId);
      closeAssign();
      showNotice("Shop assignment saved successfully.", "success");
      await loadData();
    } catch (error) {
      console.error("Unable to assign shop:", error);
      setMessage("assignMessage", error.message || "Unable to assign shop. Check Firestore permissions.", "error");
    } finally {
      $("confirmAssignButton").disabled = false;
    }
  });

  $("paymentForm").addEventListener("submit", submitPayment);
  $("paymentTenant").addEventListener("change", () => {
    const tenant = tenantOf($("paymentTenant").value);
    $("paymentAmount").value = tenant ? billingFor(tenant).outstanding || "" : "";
  });

  $("noticeForm").addEventListener("submit", postNotice);
  $("refreshMaintenanceButton").addEventListener("click", loadData);

  // One click handler for every table button
  document.addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    const { action, shopId, tenantId, ticketId, noticeId, paymentId } = button.dataset;
    try {
      if (action === "assign") openAssign({ shopId });
      if (action === "assign-tenant") openAssign({ tenantId });
      if (action === "unassign") await unassignShop(shopId);
      if (action === "resolve-ticket") await resolveTicket(ticketId);
      if (action === "delete-notice") await deleteNotice(noticeId);
      if (action === "verify-payment") await reviewPayment(paymentId, "Verified");
      if (action === "reject-payment") await reviewPayment(paymentId, "Rejected");
    } catch (error) {
      console.error(`${action} failed:`, error);
      showNotice("That action failed. Check Firestore permissions.", "error");
    }
  });

  $("logoutButton").addEventListener("click", async () => {
    try {
      await signOut(auth);
      window.location.href = "login.html";
    } catch (error) {
      console.error("Sign out failed:", error);
      showNotice("Could not sign out. Please try again.", "error");
    }
  });
}

/* ---------- Start ---------- */

addMissingPageParts();
setUpEvents();

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    window.location.href = "login.html";
    return;
  }

  try {
    const profileSnapshot = await getDoc(doc(db, "users", user.uid));
    const profile = profileSnapshot.data();
    if (profile?.role !== "owner") {
      await signOut(auth);
      window.location.href = "login.html";
      return;
    }

    const name = profile.fullName || profile.name || user.displayName || "Mall Owner";
    setText("ownerName", name);
    setText("welcomeName", name.split(" ")[0]);
    setText("ownerAvatar", name.charAt(0).toUpperCase());
    setText("settingsAvatar", name.charAt(0).toUpperCase());
    setText("settingsName", name);
    setText("settingsEmail", profile.email || user.email || "No email recorded");
    await loadData();
  } catch (error) {
    console.error("Owner profile check failed:", error);
    showNotice("Could not verify your owner profile. Check the users collection and Firestore rules.", "error");
  }
});
