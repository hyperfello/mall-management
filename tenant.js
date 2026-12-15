import { auth, db } from "./firebase.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  doc, getDoc, addDoc, collection, getDocs, query, where, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

let currentTenant = null;

/* ---------- Small helpers ---------- */

const $ = (id) => document.getElementById(id);
const setText = (id, text) => { const el = $(id); if (el) el.textContent = text; };
const today = () => new Date().toLocaleDateString("en-CA"); // "YYYY-MM-DD" in local time
const newestFirst = (a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0);

function formatDate(value) {
  if (!value) return "Not Available";
  const date = value.toDate ? value.toDate() : new Date(value);
  if (isNaN(date.getTime())) return "Not Available";
  return date.toLocaleDateString("en-KE", { day: "2-digit", month: "short", year: "numeric" });
}

function addRow(table, values) {
  const row = document.createElement("tr");
  values.forEach((value) => {
    const cell = document.createElement("td");
    cell.textContent = value;
    row.appendChild(cell);
  });
  table.appendChild(row);
}

// A box with a title, some paragraphs and an optional small footer line
function addCard(list, titleText, lines, footer) {
  const card = document.createElement("div");
  card.className = "info-box";

  const title = document.createElement("h3");
  title.textContent = titleText;
  card.appendChild(title);

  lines.forEach((line) => {
    const p = document.createElement("p");
    p.textContent = line;
    card.appendChild(p);
  });

  if (footer) {
    const small = document.createElement("small");
    small.textContent = footer;
    card.appendChild(small);
  }
  list.appendChild(card);
}

// Everything in a collection that belongs to the signed-in tenant
async function fetchMine(collectionName) {
  const snapshot = await getDocs(
    query(collection(db, collectionName), where("tenantId", "==", currentTenant.uid))
  );
  return snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/* ---------- Payments ---------- */

$("paymentForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = $("paymentMessage");
  const button = $("submitPaymentButton");

  if (!currentTenant) {
    message.textContent = "Please log in again.";
    return;
  }

  const amount = Number($("paymentAmount").value);
  const datePaid = $("paymentDate").value;
  if (!Number.isFinite(amount) || amount <= 0 || !datePaid) {
    message.textContent = "Enter a valid amount and date.";
    return;
  }

  button.disabled = true;
  message.textContent = "Submitting payment report...";

  try {
    await addDoc(collection(db, "payments"), {
      tenantId: currentTenant.uid,
      tenantName: currentTenant.fullName,
      shopNumber: currentTenant.shopNumber,
      amount,
      method: $("paymentMethod").value,
      receiptNumber: $("receiptNumber").value.trim(),
      datePaid,
      status: "Pending",
      createdAt: serverTimestamp()
    });

    message.textContent = "Payment report submitted. Awaiting verification.";
    $("paymentForm").reset();
    $("paymentDate").value = today();
    await loadPaymentHistory();
  } catch (error) {
    console.error("Payment error:", error);
    message.textContent = "Unable to submit payment: " + error.message;
  } finally {
    button.disabled = false;
  }
});

async function loadPaymentHistory() {
  const table = $("paymentHistory");
  try {
    const payments = await fetchMine("payments");
    table.replaceChildren();

    if (!payments.length) {
      table.innerHTML = '<tr><td colspan="5">No payment reports yet.</td></tr>';
      return;
    }

    payments.sort((a, b) => (b.datePaid || "").localeCompare(a.datePaid || ""));
    payments.forEach((p) => addRow(table, [
      "KSh " + Number(p.amount).toLocaleString("en-KE"),
      p.method || "Not specified",
      p.receiptNumber || "Not provided",
      p.datePaid || "Not available",
      // e.g. "Rejected (wrong receipt number)"
      (p.status || "Pending") + (p.rejectReason ? ` (${p.rejectReason})` : "")
    ]));
  } catch (error) {
    console.error("Payment history error:", error);
    table.innerHTML = '<tr><td colspan="5">Unable to load payment history.</td></tr>';
  }
}

/* ---------- Maintenance ---------- */

$("ticketForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = $("ticketMessage");
  const button = event.target.querySelector("button");

  if (!currentTenant) {
    message.textContent = "Please log in again.";
    return;
  }

  const title = $("ticketTitle").value.trim();
  const description = $("ticketDesc").value.trim();
  if (!title || !description) {
    message.textContent = "Please fill in all fields.";
    return;
  }

  button.disabled = true;
  message.textContent = "Submitting request...";

  try {
    await addDoc(collection(db, "maintenanceRequests"), {
      tenantId: currentTenant.uid,
      tenantName: currentTenant.fullName,
      shopNumber: currentTenant.shopNumber,
      title,
      description,
      status: "Pending",
      createdAt: serverTimestamp()
    });

    message.textContent = "Maintenance request submitted successfully.";
    $("ticketForm").reset();
    await loadMaintenanceRequests();
  } catch (error) {
    console.error("Maintenance error:", error);
    message.textContent = "Unable to submit request: " + error.message;
  } finally {
    button.disabled = false;
  }
});

async function loadMaintenanceRequests() {
  const list = $("ticketsList");
  try {
    const requests = (await fetchMine("maintenanceRequests")).sort(newestFirst);
    list.replaceChildren();

    if (!requests.length) {
      list.textContent = "No maintenance requests yet.";
      return;
    }
    requests.forEach((r) =>
      addCard(list, r.title || "Maintenance Request", [r.description || "", "Status: " + (r.status || "Pending")])
    );
  } catch (error) {
    console.error("Maintenance history error:", error);
    list.textContent = "Unable to load maintenance requests.";
  }
}

/* ---------- Mall announcements ---------- */

async function loadAnnouncements() {
  const list = $("announcementsList");
  try {
    const snapshot = await getDocs(collection(db, "announcements"));

    // Hide announcements whose "show until" date has passed
    const current = snapshot.docs
      .map((d) => d.data())
      .filter((a) => !a.expiresOn || a.expiresOn >= today())
      .sort(newestFirst);

    list.replaceChildren();
    if (!current.length) {
      list.textContent = "No announcements available.";
      return;
    }
    current.forEach((a) =>
      addCard(list, a.title || "Mall Announcement", [a.message || ""], `${a.type || "General"} · ${formatDate(a.createdAt)}`)
    );
  } catch (error) {
    console.error("Announcements error:", error);
    list.textContent = "Unable to load announcements.";
  }
}

/* ---------- Sign-in and dashboard ---------- */

onAuthStateChanged(auth, async (user) => {
  const loading = $("loadingMessage");

  if (!user) {
    window.location.href = "login.html";
    return;
  }

  try {
    const snapshot = await getDoc(doc(db, "users", user.uid));
    if (!snapshot.exists()) {
      loading.textContent = "Tenant profile could not be found.";
      return;
    }

    const data = snapshot.data();
    if (data.role !== "tenant") {
      loading.textContent = "You do not have permission to access this page.";
      return;
    }

    const name = data.fullName || user.displayName || "Tenant";
    currentTenant = { uid: user.uid, fullName: name, shopNumber: data.shopNumber || "" };

    // Account
    setText("welcomeName", name);
    setText("profileName", name);
    setText("accountName", name);
    setText("accountEmail", user.email || "Not available");

    // Shop
    setText("shopNumber", data.shopNumber || "Not Assigned");
    setText("shopNumberDetails", data.shopNumber || "Not Assigned");
    setText("shopFloor", data.floor || "Not Assigned");
    setText("businessName", data.businessName || "Not Assigned");
    setText("shopStatus", data.shopStatus || "Awaiting Assignment");

    // Lease
    setText("leaseRent", data.monthlyRent ? "KSh " + Number(data.monthlyRent).toLocaleString("en-KE") : "Not Assigned");

    // Registration date
    const registered = formatDate(data.createdAt || data.registrationDate);
    setText("registrationDate", registered);
    setText("accountRegistrationDate", registered);

    $("paymentDate").value = today();

    await Promise.all([loadPaymentHistory(), loadMaintenanceRequests(), loadAnnouncements()]);
    loading.style.display = "none";
  } catch (error) {
    console.error("Tenant dashboard error:", error);
    loading.textContent = "Unable to load account data: " + error.message;
  }
});

/* ---------- Logout ---------- */

$("logoutButton").addEventListener("click", async (event) => {
  event.preventDefault();
  try {
    await signOut(auth);
    window.location.href = "login.html";
  } catch (error) {
    console.error(error);
    alert("Unable to log out. Please try again.");
  }
});
