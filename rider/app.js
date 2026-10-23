import { db } from "./firebase.js";
import {
  collection, doc, getDoc, updateDoc, getDocs, onSnapshot, query, where, limit, serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";
import { session, onSession, logout } from "./auth.js";

const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const inr = n => "₹" + Number(n || 0).toLocaleString("en-IN");

/* ---------- Bell ---------- */
let actx = null;
let ringTimer = null;

const unlockAudio = () => {
  if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
  if (actx.state === "suspended") actx.resume();
};
["click", "touchstart", "keydown"].forEach(ev =>
  document.addEventListener(ev, unlockAudio, { passive: true })
);

function ding(t0, freq = 1568) {
  [[1, 1], [2.76, .5], [5.4, .25], [8.93, .12]].forEach(([m, a]) => {
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = "sine";
    o.frequency.value = freq * m;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(a * 0.35, t0 + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.3 / Math.sqrt(m));
    o.connect(g).connect(actx.destination);
    o.start(t0);
    o.stop(t0 + 1.4);
  });
}

function ring() {
  navigator.vibrate?.([300, 150, 300, 150, 300]);
  if (!actx || actx.state !== "running") return;
  const t = actx.currentTime;
  ding(t);
  ding(t + 0.45);
  ding(t + 0.9);
}

function startRing() {
  if (ringTimer) return;
  ring();
  ringTimer = setInterval(ring, 5000);
}

function stopRing() {
  clearInterval(ringTimer);
  ringTimer = null;
  navigator.vibrate?.(0);
}

const LABEL = { ready: "Ready for pickup", out_for_delivery: "On the way", delivered: "Delivered", cancelled: "Cancelled" };
const TITLES = { orders: "Orders", history: "History", profile: "Profile" };

let R = null;
let unsub = null;
let active = [];
let history = [];
let cancelId = null;
const muted = new Set();
const hotels = new Map();

const when = o => o.createdAt?.toDate?.().toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) || "";
const newest = (a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0);

function toast(m) {
  const t = $("#toast");
  t.textContent = m;
  t.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove("show"), 2600);
}

function setView(v) {
  Object.keys(TITLES).forEach(k => ($("#v" + k[0].toUpperCase() + k.slice(1)).hidden = k !== v));
  document.querySelectorAll("[data-view]").forEach(b => b.classList.toggle("on", b.dataset.view === v));
  $("#viewTitle").textContent = TITLES[v];
  scrollTo(0, 0);
  if (v === "history") loadHistory();
}

function renderTop() {
  $("#riderName").textContent = R.name;
  $("#banner").hidden = !!R.approved;
  $("#onlineSw").checked = !!R.online;
  $("#onlineLabel").textContent = R.online ? "Online" : "Offline";
  $("#pName").value = R.name || "";
  $("#pPhone").value = R.phone || "";
  $("#pVehicle").value = R.vehicle || "Bike";
}

async function loadHotels(list) {
  const ids = [...new Set(list.map(o => o.hotelId))].filter(id => id && !hotels.has(id));
  await Promise.all(ids.map(async id => {
    try {
      const s = await getDoc(doc(db, "hotels", id));
      hotels.set(id, s.exists() ? s.data() : null);
    } catch { hotels.set(id, null); }
  }));
}

const mapLink = o => {
  const l = o.location || {};
  const dest = l.lat != null ? `${l.lat},${l.lng}` : encodeURIComponent(`${o.address}, ${o.place}`);
  return `https://www.google.com/maps/dir/?api=1&destination=${dest}`;
};

function orderCard(o, withActions) {
  const h = hotels.get(o.hotelId);
  const pickup = h
    ? `${esc(o.hotelName)}${h.area ? ", " + esc(h.area) : ""}${h.phone ? ` <a href="tel:${esc(h.phone)}">${esc(h.phone)}</a>` : ""}`
    : esc(o.hotelName);
    const acts = !withActions ? "" : o.status === "ready"
    ? `<div class="o-acts"><button class="btn btn-ghost sm" data-cancel="${esc(o.id)}">Cancel</button><button class="btn btn-ghost sm" data-mute="${esc(o.id)}">${muted.has(o.id) ? "Unmute" : "Mute"}</button><button class="btn btn-green sm" data-pick="${esc(o.id)}">Picked up</button></div>`
    : `<div class="o-acts"><button class="btn btn-ghost sm" data-cancel="${esc(o.id)}">Cancel</button><button class="btn btn-green sm" data-done="${esc(o.id)}">Mark delivered</button></div>`;
    const del = o.deliveryCharge;
    const sub = o.subtotal ?? o.total;
    const hotelPhone = h?.phone ? `<a class="navbtn call" href="tel:${esc(h.phone)}">Call hotel</a>` : "";
const custPhone = o.phone ? `<a class="navbtn call" href="tel:${esc(o.phone)}">Call customer</a>` : "";

  
return `
<article class="order ${esc(o.status)}${muted.has(o.id) ? " muted" : ""}">
  <div class="o-head"><b>#${esc(o.id.slice(0, 6).toUpperCase())}</b><span class="pill ${esc(o.status)}">${LABEL[o.status] || esc(o.status)}</span></div>
  <p class="o-time">${esc(when(o))}</p>
    <div class="leg"><span>Pickup</span><p>${pickup}</p>${hotelPhone}</div>
  <div class="leg"><span>Deliver to</span>
    <p><strong>${esc(o.name)}</strong> <a href="tel:${esc(o.phone)}">${esc(o.phone)}</a><br>${esc(o.address)}, ${esc(o.place)}</p>
    <a class="navbtn" href="${mapLink(o)}" target="_blank" rel="noopener">Open in Maps</a>${custPhone}</div>
  ${o.note ? `<p class="o-note">Note: ${esc(o.note)}</p>` : ""}
  ${o.riderNote ? `<p class="o-note">Reason: ${esc(o.riderNote)}</p>` : ""}
  <ul class="o-items">${(o.items || []).map(i => `<li><span>${esc(i.name)} × ${i.qty}</span><span>${inr(i.price * i.qty)}</span></li>`).join("")}</ul>
  ${del != null ? `<div class="o-bill"><span>Items subtotal</span><span>${inr(sub)}</span></div><div class="o-bill"><span>Delivery${o.deliveryDistanceKm != null ? ` (${esc(o.deliveryDistanceKm)} km)` : ""}</span><span>${del === 0 ? "FREE" : inr(del)}</span></div>` : ""}
  <div class="cash"><span>${o.status === "delivered" ? "Cash collected" : "Collect cash"}</span><strong>${inr(o.total)}</strong></div>
  ${acts}
</article>`;
}

function renderActive() {
  const list = active.slice().sort(newest);
  $("#orderList").innerHTML = list.length
    ? list.map(o => orderCard(o, true)).join("")
    : `<div class="empty">${R.approved ? "No deliveries assigned right now." : "Waiting for account approval."}</div>`;
  const b = $("#orderBadge");
    b.hidden = !list.length;
  b.textContent = list.length;
    for (const id of muted) if (!active.some(o => o.id === id && o.status === "ready")) muted.delete(id);
  active.some(o => o.status === "ready" && !muted.has(o.id)) ? startRing() : stopRing();
}

function listen() {
  unsub?.();
  let first = true;
  const q = query(collection(db, "orders"), where("riderId", "==", R.id), where("status", "in", ["ready", "out_for_delivery"]));
  unsub = onSnapshot(q, async snap => {
    active = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    await loadHotels(active);
    if (!first && snap.docChanges().some(c => c.type === "added")) toast("New delivery assigned");
    first = false;
    renderActive();
  }, e => { console.error(e); toast("Could not load orders"); });
}

async function loadHistory() {
  $("#histList").innerHTML = '<div class="empty">Loading…</div>';
  try {
    const snap = await getDocs(query(collection(db, "orders"), where("riderId", "==", R.id), where("status", "in", ["delivered", "cancelled"]), limit(50)));
    history = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.deliveredAt?.seconds || b.createdAt?.seconds || 0) - (a.deliveredAt?.seconds || a.createdAt?.seconds || 0));
    await loadHotels(history);
  } catch (e) { console.error(e); toast("Could not load history"); history = []; }
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const today = history.filter(o => o.status === "delivered" && (o.deliveredAt?.seconds || 0) * 1000 >= start.getTime());
  $("#stDone").textContent = today.length;
  $("#stCash").textContent = inr(today.reduce((a, o) => a + (o.total || 0), 0));
  $("#histList").innerHTML = history.length ? history.map(o => orderCard(o, false)).join("") : '<div class="empty">No past deliveries yet.</div>';
}

async function setStatus(id, data, ok) {
  try {
    await updateDoc(doc(db, "orders", id), data);
    toast(ok);
  } catch (e) { console.error(e); toast("Could not update order"); }
}

document.addEventListener("click", e => {
  let b;
  if ((b = e.target.closest("[data-view]"))) return setView(b.dataset.view);
    if ((b = e.target.closest("[data-mute]"))) {
    const id = b.dataset.mute;
    muted.has(id) ? muted.delete(id) : muted.add(id);
    return renderActive();
  }
  if ((b = e.target.closest("[data-pick]"))) return setStatus(b.dataset.pick, { status: "out_for_delivery" }, "Marked as picked up");
  if ((b = e.target.closest("[data-done]"))) {
    if (!confirm("Confirm the order is delivered and cash is collected?")) return;
    return setStatus(b.dataset.done, { status: "delivered", deliveredAt: serverTimestamp() }, "Marked as delivered");
  }
  if ((b = e.target.closest("[data-cancel]"))) {
    cancelId = b.dataset.cancel;
    $("#cancelModal").classList.add("open");
  }
});

setInterval(() => {
  document.querySelectorAll(".order.muted").forEach(el => {
    el.classList.remove("nudge");
    void el.offsetWidth;
    el.classList.add("nudge");
  });
}, 5000);

$("#cBack").addEventListener("click", () => $("#cancelModal").classList.remove("open"));
$("#cConfirm").addEventListener("click", async () => {
  const id = cancelId;
  $("#cancelModal").classList.remove("open");
  await setStatus(id, { status: "cancelled", riderNote: $("#cReason").value }, "Order cancelled");
});

$("#onlineSw").addEventListener("change", async e => {
  const v = e.target.checked;
  try {
    await updateDoc(doc(db, "riders", R.id), { online: v });
    R.online = v;
    renderTop();
  } catch (err) { console.error(err); e.target.checked = !v; toast("Could not update"); }
});

$("#saveProfile").addEventListener("click", async () => {
  const d = { name: $("#pName").value.trim(), phone: $("#pPhone").value.trim(), vehicle: $("#pVehicle").value };
  if (!d.name) return toast("Name is required");
  if (!/^\+?[\d\s-]{10,15}$/.test(d.phone)) return toast("Enter a valid phone number");
  try {
    await updateDoc(doc(db, "riders", R.id), d);
    Object.assign(R, d);
    renderTop();
    toast("Profile saved");
  } catch (e) { console.error(e); toast("Could not save profile"); }
});

$("#histRefresh").addEventListener("click", loadHistory);
$("#logoutBtn").addEventListener("click", logout);
$("#year").textContent = new Date().getFullYear();

onSession(s => {
  if (s.user && s.rider) {
    R = s.rider;
    $("#landing").hidden = true;
    $("#dash").hidden = false;
    renderTop();
    setView("orders");
    if (R.approved) listen(); else renderActive();
  } else {
    unsub?.();
    unsub = null;
    stopRing();
    active = [];
    muted.clear();
    history = [];
    R = null;
    $("#dash").hidden = true;
    $("#landing").hidden = false;
  }
});
