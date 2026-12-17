import { db } from "./firebase.js";
import {
  collection, doc, getDoc, updateDoc, getDocs, onSnapshot, query, where, limit, serverTimestamp, orderBy
} from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";
import { session, onSession, logout } from "./auth.js";
import { enablePush, disablePush } from "./push.js";

(() => {
  const BOTTOM = 12; 
  const HIDE_DAYS = 3;
  if (matchMedia("(display-mode: standalone)").matches || navigator.standalone) return;
  try { if (Date.now() - (+localStorage.getItem("gozzo_install_at") || 0) < HIDE_DAYS * 864e5) return; } catch {}
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  let deferred = null;
  const bar = document.createElement("div");
    bar.style.cssText = "position:fixed;inset:0;z-index:99999;display:none;align-items:center;justify-content:center;padding:20px;background:rgba(0,0,0,.5);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);font-family:Poppins,sans-serif";
  const b = "border:0;border-radius:10px;padding:9px 14px;font:600 13px Poppins,sans-serif;";
    const card = "background:#fff;color:#1a140d;border-radius:22px;width:min(400px,100%);padding:28px;text-align:center;box-shadow:0 22px 60px rgba(0,0,0,.14);display:flex;flex-direction:column;gap:18px";
  bar.innerHTML = ios
    ? `<div style="${card}"><span>Install Gozzo: tap <b>Share</b>, then <b>Add to Home Screen</b></span><button data-x style="${b}background:#1d8c52;color:#fff">Got it</button></div>`
    : `<div style="${card}"><span>Install the app for faster access and alerts</span><div style="display:flex;gap:10px;justify-content:center"><button data-x style="${b}background:#f0e9db;color:#5a4a38">Not now</button><button data-i style="${b}background:#1d8c52;color:#fff">Install</button></div></div>`;
  document.body.appendChild(bar);
    const hide = () => (bar.style.display = "none");
  const snooze = () => { try { localStorage.setItem("gozzo_install_at", Date.now()); } catch {} };

  bar.querySelector("[data-x]").onclick = () => { snooze(); hide(); };
  bar.addEventListener("click", e => { if (e.target === bar) bar.querySelector("[data-x]").click(); });

  bar.querySelector("[data-i]")?.addEventListener("click", async () => {
    snooze();
    if (deferred) { deferred.prompt(); await deferred.userChoice; deferred = null; }
    hide();
  });

  window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); deferred = e; bar.style.display = "flex"; });
  window.addEventListener("appinstalled", () => { snooze(); hide(); });

  if (ios) setTimeout(() => (bar.style.display = "flex"), 1500);
})();

const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const inr = n => "₹" + Number(n || 0).toLocaleString("en-IN");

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

const LABEL = { preparing: "Preparing", ready: "Ready for pickup", out_for_delivery: "On the way", delivered: "Delivered", cancelled: "Cancelled" };
const TITLES = { orders: "Orders", history: "History", profile: "Profile" };

let R = null;
let unsub = null;
let active = [];
let history = [];
const muted = new Map();   // order id -> time (ms) when the reminder ends
const snoozed = id => (muted.get(id) || 0) > Date.now();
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
        const acts = !withActions ? "" : o.status === "preparing"
  ? `<p class="o-note">Head to the hotel now. You can pick up once it's marked ready.</p>`
  : o.status === "ready"
  ? `<div class="o-acts"><button class="btn btn-ghost sm" data-mute="${esc(o.id)}" ${snoozed(o.id) ? "disabled" : ""}>${snoozed(o.id) ? "Reminder set" : "Remind in 5 min"}</button><button class="btn btn-green sm" data-pick="${esc(o.id)}">Picked up</button></div>`
    : !o.arrivedAt
  ? `<div class="o-acts"><button class="btn btn-green sm" data-arrived="${esc(o.id)}">Arrived</button></div>`
  : !payPick.get(o.id)
  ? `<p class="o-note">How did the customer pay?</p><div class="o-acts"><button class="btn btn-ghost sm" data-pay="${esc(o.id)}" data-m="cash">Cash</button><button class="btn btn-ghost sm" data-pay="${esc(o.id)}" data-m="upi">UPI</button></div>`
  : `${payPick.get(o.id) === "upi" ? `<img class="upi-qr" src="/assets/upi.jpg" alt="Gozzo UPI QR">` : ""}<div class="o-acts"><button class="btn btn-ghost sm" data-pay="${esc(o.id)}" data-m="${payPick.get(o.id) === "upi" ? "cash" : "upi"}">Switch to ${payPick.get(o.id) === "upi" ? "Cash" : "UPI"}</button><button class="btn btn-green sm" data-done="${esc(o.id)}">Mark delivered</button></div>`;
    const del = o.deliveryCharge;
    const sub = o.subtotal ?? o.total;
    const hotelPhone = h?.phone ? `<a class="navbtn call" href="tel:${esc(h.phone)}">Call hotel</a>` : "";
const custPhone = o.phone ? `<a class="navbtn call" href="tel:${esc(o.phone)}">Call customer</a>` : "";

  
return `
<article class="order ${esc(o.status)}${snoozed(o.id) ? " muted" : ""}">
  <div class="o-head"><b>#${esc(o.id.slice(0, 6).toUpperCase())}</b><span class="pill ${esc(o.status)}">${LABEL[o.status] || esc(o.status)}</span></div>
  <p class="o-time">${esc(when(o))}</p>
    <div class="leg"><span>Pickup</span><p>${pickup}</p>${hotelPhone}</div>
  <div class="leg"><span>Deliver to</span>
    <p><strong>${esc(o.name)}</strong> <a href="tel:${esc(o.phone)}">${esc(o.phone)}</a><br>${esc(o.address)}, ${esc(o.place)}</p>
    <a class="navbtn" href="${mapLink(o)}" target="_blank" rel="noopener">Open in Maps</a>${custPhone}</div>
  ${o.note ? `<p class="o-note">Note: ${esc(o.note)}</p>` : ""}
      ${o.status === "cancelled" ? `<p class="o-note">${o.cancelledBy === "admin" ? "Cancelled by admin" : o.cancelledBy === "hotel" ? "Rejected by hotel" : "Cancelled"}${o.cancelReason ? ": " + esc(o.cancelReason) : ""}</p>` : ""}
  <ul class="o-items">${(o.items || []).map(i => `<li><span>${esc(i.name)} × ${i.qty}</span><span>${inr(i.price * i.qty)}</span></li>`).join("")}</ul>
  ${del != null ? `<div class="o-bill"><span>Items subtotal</span><span>${inr(sub)}</span></div><div class="o-bill"><span>Delivery${o.deliveryDistanceKm != null ? ` (${esc(o.deliveryDistanceKm)} km)` : ""}</span><span>${del === 0 ? "FREE" : inr(del)}</span></div>${o.tip > 0 ? `<div class="o-bill"><span>Tip</span><span>${inr(o.tip)}</span></div>` : ""}` : ""}
  <div class="cash"><span>${o.status === "delivered" ? (o.paymentMethod === "upi" ? "Paid via UPI" : "Cash collected") : "Amount to collect"}</span><strong>${inr(o.total)}</strong></div>
  ${acts}
</article>`;
}

function renderActive() {
  for (const id of payPick.keys()) if (!active.some(o => o.id === id)) payPick.delete(id);
  for (const id of muted.keys()) if (!active.some(o => o.id === id && o.status === "ready")) muted.delete(id);
  const list = active.slice().sort(newest);
  $("#orderList").innerHTML = list.length
    ? list.map(o => orderCard(o, true)).join("")
    : `<div class="empty">${R.approved ? "No deliveries assigned right now." : "Waiting for account approval."}</div>`;
  const b = $("#orderBadge");
  b.hidden = !list.length;
  b.textContent = list.length;
  active.some(o => o.status === "ready" && !snoozed(o.id)) ? startRing() : stopRing();
}

const mine = new Set();
const payPick = new Map(); // order id -> 'cash' | 'upi'

function listen() {
  unsub?.();
  let first = true;
  const q = query(collection(db, "orders"), where("riderId", "==", R.id), where("status", "in", ["preparing", "ready", "out_for_delivery"]));
  unsub = onSnapshot(q, async snap => {
    active = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    await loadHotels(active);
    if (!first && snap.docChanges().some(c => c.type === "added")) toast("New delivery assigned");
    if (!first && snap.docChanges().some(c => c.type === "removed" && !mine.has(c.doc.id))) toast("A delivery was cancelled or reassigned");
    first = false;
    renderActive();
  }, e => { console.error(e); toast("Could not load orders"); });
}

let histShown = 50;

function renderHist() {
  const f = $("#histFilter").value;
  const list = history.filter(o => f === "all" || (o.status === "delivered" && (f === "upi" ? o.paymentMethod === "upi" : o.paymentMethod !== "upi")));
  const part = list.slice(0, histShown);
  $("#histList").innerHTML = list.length
    ? part.map(o => orderCard(o, false)).join("") + (list.length > histShown ? '<button class="btn btn-ghost block" data-more>Load more</button>' : "")
    : '<div class="empty">No deliveries found.</div>';
}

async function loadHistory() {
  $("#histList").innerHTML = '<div class="empty">Loading…</div>';
  try {
    const snap = await getDocs(query(collection(db, "orders"), where("riderId", "==", R.id), where("status", "in", ["delivered", "cancelled"]), limit(200)));
    history = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.deliveredAt?.seconds || b.createdAt?.seconds || 0) - (a.deliveredAt?.seconds || a.createdAt?.seconds || 0));
    await loadHotels(history);
  } catch (e) { console.error(e); toast("Could not load history"); history = []; }
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const today = history.filter(o => o.status === "delivered" && (o.deliveredAt?.seconds || 0) * 1000 >= start.getTime());
  $("#stDone").textContent = today.length;
  $("#stCash").textContent = inr(today.filter(o => o.paymentMethod !== "upi").reduce((a, o) => a + (o.total || 0), 0));
  histShown = 50;
  renderHist();
}

async function setStatus(id, data, ok) {
  mine.add(id); 
  try {
    await updateDoc(doc(db, "orders", id), data);
    toast(ok);
  } catch (e) { console.error(e); toast("Could not update order"); }
}

document.addEventListener("click", e => {
  let b;
  if ((b = e.target.closest("[data-view]"))) return setView(b.dataset.view);
  if (e.target.closest("[data-more]")) { histShown += 50; return renderHist(); }
      if ((b = e.target.closest("[data-mute]"))) {
    muted.set(b.dataset.mute, Date.now() + 5 * 60 * 1000);
    toast("Will remind you in 5 minutes");
    return renderActive();
  }
  if ((b = e.target.closest("[data-pick]"))) return setStatus(b.dataset.pick, { status: "out_for_delivery" }, "Marked as picked up");
  if ((b = e.target.closest("[data-arrived]"))) return setStatus(b.dataset.arrived, { arrivedAt: serverTimestamp() }, "Marked as arrived");
  if ((b = e.target.closest("[data-pay]"))) { payPick.set(b.dataset.pay, b.dataset.m); return renderActive(); }
  if ((b = e.target.closest("[data-done]"))) {
    const m = payPick.get(b.dataset.done);
    if (!m) return;
    if (!confirm(m === "upi" ? "Confirm UPI payment received?" : "Confirm cash collected?")) return;
    return setStatus(b.dataset.done, { status: "delivered", deliveredAt: serverTimestamp(), paymentMethod: m }, "Marked as delivered");
  }
});

setInterval(() => {
  document.querySelectorAll(".order.ready.muted").forEach(el => {
    el.classList.remove("nudge");
    void el.offsetWidth;
    el.classList.add("nudge");
  });
}, 5000);

setInterval(() => {
  const now = Date.now();
  let hit = false;
  for (const [id, t] of muted) if (t <= now) { muted.delete(id); hit = true; }
  if (hit) renderActive();
}, 1000);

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
$("#histFilter").addEventListener("change", () => { histShown = 50; renderHist(); });
$("#logoutBtn").addEventListener("click", async () => { await disablePush(); logout(); });
$("#year").textContent = new Date().getFullYear();

document.addEventListener("click", e => {
  const b = e.target.closest("[data-pw]");
  if (!b) return;
  const i = document.getElementById(b.dataset.pw);
  const show = i.type === "password";
  i.type = show ? "text" : "password";
  b.textContent = show ? "Hide" : "Show";
  b.setAttribute("aria-label", show ? "Hide password" : "Show password");
});

onSession(s => {
  if (s.user && s.rider) {
  remindPush();
  enablePush(s.user.uid);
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

function remindPush() {
  if ("Notification" in window && Notification.permission === "denied")
    toast("Notifications are blocked. Enable them in Chrome site settings.");
}

if (window.Capacitor?.isNativePlatform?.()) {
  const { App } = window.Capacitor.Plugins;
  App.addListener("backButton", () => {
    if (!$("#dash").hidden && $("#vOrders").hidden) setView("orders");
    else App.minimizeApp();
  });
}