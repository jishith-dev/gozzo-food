import { db, storage } from "./firebase.js";
import { ref, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-storage.js";
import {
  collection, doc, addDoc, updateDoc, deleteDoc, getDocs, onSnapshot, query, where, limit, startAfter, writeBatch, serverTimestamp, runTransaction, getDoc
, orderBy } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";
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
const inr = n => "₹" + Number(n).toLocaleString("en-IN");

const CATS = ["Biryani", "Meals", "North Indian", "South Indian", "Chinese", "Pizza", "Burger", "Sandwich", "Rolls & Wraps", "Chicken", "Seafood", "Snacks", "Bakery", "Desserts", "Ice Cream", "Juices", "Drinks"];
const ACTIVE = ["placed", "accepted", "preparing", "ready", "out_for_delivery"];
const LABEL = { placed: "New", accepted: "Accepted", preparing: "Preparing", ready: "Ready", out_for_delivery: "On the way", delivered: "Delivered", cancelled: "Cancelled" };
const NEXT = { placed: ["accepted", "Accept"], accepted: ["preparing", "Start preparing"], preparing: ["ready", "Mark ready"] };
const PAGE = 10;

/* ---------- New order bell ---------- */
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

/* ---------- State ---------- */
let H = null;
let unsub = null;
let unsubHotel = null;
let active = [];
let history = [];
let otab = "active";

const media = o => o.imageUrl ? `<img src="${esc(o.imageUrl)}" alt="${esc(o.name)}" loading="lazy">` : `<span class="emo"><img class="ico" src="/assets/icons/meals.svg" alt="Meals"></span>`;

function toast(m) {
  const t = $("#toast");
  t.textContent = m;
  t.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove("show"), 2600);
}

function resize(file, max = 480) {
  return new Promise((res, rej) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const r = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * r);
      c.height = Math.round(img.height * r);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob(b => b ? res(b) : rej(new Error("blob")), "image/jpeg", 0.72);
    };
    img.onerror = rej;
    img.src = url;
  });
}

function picker(p) {
  let val = "", blob = null;
  const prev = $(`#${p}Prev`), url = $(`#${p}Url`), file = $(`#${p}File`);
  const show = () => {
    const src = blob ? URL.createObjectURL(blob) : val;
    prev.innerHTML = src ? `<img src="${esc(src)}" alt="">` : "<span>No photo</span>";
    url.value = blob || val.startsWith("data:") ? "" : val;
  };
  file.addEventListener("change", async () => {
    const f = file.files[0];
    if (!f) return;
    try { blob = await resize(f); val = ""; show(); } catch { toast("Could not read image"); }
    file.value = "";
  });
  url.addEventListener("input", () => { blob = null; val = url.value.trim(); prev.innerHTML = val ? `<img src="${esc(val)}" alt="">` : "<span>No photo</span>"; });
  $(`#${p}Clear`).addEventListener("click", () => { val = ""; blob = null; show(); });
  show();
  return {
    set: v => { val = v || ""; blob = null; show(); },
    async upload(folder) {
      if (!blob) return val;
      const r = ref(storage, `${folder}/${H.id}/${Date.now()}.jpg`);
      await uploadBytes(r, blob, { contentType: "image/jpeg", cacheControl: "public,max-age=31536000" });
      return getDownloadURL(r);
    }
  };
}

const foodPic = picker("f");
const profPic = picker("p");

const views = { orders: "Orders", menu: "Menu", profile: "Profile" };
function setView(v) {
  Object.keys(views).forEach(k => {
    $("#v" + k[0].toUpperCase() + k.slice(1)).hidden = k !== v;
  });
  document.querySelectorAll("[data-view]").forEach(b => b.classList.toggle("on", b.dataset.view === v));
  $("#viewTitle").textContent = views[v];
  scrollTo(0, 0);
}

function fillProfile() {
  $("#pName").value = H.name || "";
  $("#pCuisine").value = H.cuisine || "";
  $("#pArea").value = H.area || "";
  $("#pPhone").value = H.phone || "";
  $("#pTime").value = H.deliveryTime || "";
  profPic.set(H.imageUrl);
}

function renderTop() {
  $("#hotelName").textContent = H.name;
  $('#fssaiNo').textContent = "fssai: " + H.fssai;
  $("#banner").hidden = !!H.approved;
  $("#openSw").checked = H.isOpen !== false;
  $("#openLabel").textContent = H.isOpen !== false ? "Open" : "Closed";
}

function showDash() {
  $("#landing").hidden = true;
  $("#dash").hidden = false;
  renderTop();
  fillProfile();
  setView("orders");
  listenActive();
  unsubHotel?.();
unsubHotel = onSnapshot(doc(db, "hotels", H.id), s => {
  if (!s.exists()) return;
  Object.assign(H, s.data());
  renderTop();
  if (!$("#vProfile").contains(document.activeElement)) fillProfile();
}, e => console.error(e));
  menu.reset();
}

function showLanding() {
  stopRing();
  unsub?.();
  unsub = null;
  unsubHotel?.();
unsubHotel = null;
  active = [];
  history = [];
  H = null;
  $("#dash").hidden = true;
  $("#landing").hidden = false;
}

/* ---------- Orders ---------- */
const when = o => o.createdAt?.toDate?.().toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) || "Just now";
const sortNew = (a, b) => (b.createdAt?.seconds || 9e9) - (a.createdAt?.seconds || 9e9);

const MIN = 60000;

// Returns { start, end } in ms for the current timer window, or null
function timerWindow(o) {
  if (o.status === "accepted") {
    const s = o.acceptedAt?.toMillis?.();
    return s ? { start: s, end: s + 5 * MIN } : null;
  }
  if (o.status === "preparing") {
    const s = o.preparingAt?.toMillis?.();
    return s ? { start: s, end: s + 10 * MIN * (1 + (o.prepExtensions || 0)) } : null;
  }
  return null;
}

// Ring while any order is new, or its accept/prepare timer has run out
function syncRing() {
  const now = Date.now();
  const needs = active.some(o => {
    if (o.status === "placed") return true;
    const w = timerWindow(o);
    return w && now > w.end;
  });
  needs ? startRing() : stopRing();
}

const AUTO_CANCEL = {
  placed:    { mins: 15, from: "createdAt",   why: "Hotel did not accept in time" },
  accepted:  { mins: 15, from: "acceptedAt",  why: "Hotel did not start preparing in time" },
  preparing: { mins: 30, from: "preparingAt", why: "Hotel did not mark ready in time" }
};
const cancelling = new Set();

const asked = new Set();

async function autoCancel() {
  if (document.visibilityState !== "visible") return;
  const now = Date.now();
  for (const o of active) {
    const r = AUTO_CANCEL[o.status];
    const start = r && o[r.from]?.toMillis?.();
    const key = o.id + o.status;
    if (!start || now - start < r.mins * MIN || asked.has(key)) continue;
    asked.add(key);
    if (confirm(`Order #${o.id.slice(0, 6).toUpperCase()} has waited over ${r.mins} min. Cancel it?`)) await setStatus(o.id, "cancelled", r.why);
    break;
  }
}

function tick() {
  const now = Date.now();
  document.querySelectorAll("[data-dl]").forEach(el => {
    const end = +el.dataset.dl, start = +el.dataset.st;
    const left = end - now;
    const pct = Math.min(100, Math.max(0, ((now - start) / (end - start)) * 100));
    const fill = el.querySelector(".fill");
    if (fill) fill.style.width = pct + "%";
    const s = Math.abs(Math.round(left / 1000));
    const txt = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    const t = el.querySelector(".left");
    if (t) t.textContent = left >= 0 ? txt : `+${txt}`;
    el.classList.toggle("late", left < 0);
  });
  syncRing();
  autoCancel();
}
setInterval(tick, 1000);

function orderCard(o) {
  const loc = o.location || {};
  const flag = loc.status === "out" ? `<p class="flag"><img class="ico" src="/assets/icons/warning.svg" alt="Warning"> Outside delivery area · ${esc(loc.distanceKm)} km</p>` : loc.status === "denied" ? '<p class="flag soft">Location not shared</p>' : "";
  const map = loc.lat != null ? `<a href="https://maps.google.com/?q=${loc.lat},${loc.lng}" target="_blank" rel="noopener">Open map</a>` : "";

  const nx = NEXT[o.status];
  const w = timerWindow(o);
  const note = o.status === "ready" ? '<p class="o-note">Waiting for a delivery rider</p>' : o.status === "out_for_delivery" ? '<p class="o-note">Out with the rider</p>' : "";
  const extra = o.status === "placed"
    ? `<button class="btn btn-ghost sm" data-set="${o.id}" data-to="cancelled">Reject</button>`
    : o.status === "preparing" && !(o.prepExtensions > 0)
      ? `<button class="btn btn-ghost sm" data-ext="${o.id}">+10 min</button>` : "";
  const main = nx
    ? (w
      ? `<button class="btn btn-green sm timed" data-set="${o.id}" data-to="${nx[0]}" data-st="${w.start}" data-dl="${w.end}"><i class="fill"></i><span class="lbl">${nx[1]}</span><em class="left"></em></button>`
      : `<button class="btn btn-green sm" data-set="${o.id}" data-to="${nx[0]}">${nx[1]}</button>`)
    : "";
  const acts = nx ? `<div class="o-acts">${extra}${main}</div>` : note;
  const del = o.deliveryCharge;
  const sub = o.subtotal ?? o.total;
  
  

  return `
<article class="order ${o.status}">
  <div class="o-head"><b>#${esc(o.id.slice(0, 6).toUpperCase())}</b><span class="pill ${o.status}">${LABEL[o.status] || esc(o.status)}</span></div>
  <p class="o-time">${esc(when(o))}</p>
      ${o.status === "cancelled" && o.cancelReason ? `<p class="flag">${o.cancelledBy === "admin" ? "Cancelled by admin" : o.cancelledBy === "hotel" ? "Rejected by you" : "Cancelled"}: ${esc(o.cancelReason)}</p>` : ""}
  <div class="o-cust"><strong>${esc(o.name)}</strong><a href="tel:${esc(o.phone)}">${esc(o.phone)}</a></div>
  <p class="o-addr">${esc(o.address)}, ${esc(o.place)} ${map}</p>
  ${flag}
  ${o.note ? `<p class="o-note"><img class="ico" src="/assets/icons/note.svg" alt="Note"> ${esc(o.note)}</p>` : ""}
  <ul class="o-items">${(o.items || []).map(i => `<li><span>${esc(i.name)} × ${i.qty}</span><span>${inr(i.price * i.qty)}</span></li>`).join("")}</ul>
  ${del != null ? `<div class="o-bill"><span>Items subtotal</span><span>${inr(sub)}</span></div><div class="o-bill"><span>Delivery${o.deliveryDistanceKm != null ? ` (${esc(o.deliveryDistanceKm)} km)` : ""}</span><span>${del === 0 ? "FREE" : inr(del)}</span></div>${o.tip > 0 ? `<div class="o-bill"><span>Tip (Gozzo)</span><span>${inr(o.tip)}</span></div>` : ""}` : ""}
  <div class="o-foot"><span>Cash on delivery</span><strong>${inr(o.total)}</strong></div>
  ${acts}
</article>`;
}

function renderOrders() {
  const list = (otab === "active" ? active : history).slice().sort(sortNew);
  $("#orderList").innerHTML = list.length
    ? list.map(orderCard).join("")
    : `<div class="empty"><b>${otab === "active" ? '<img class="ico" src="/assets/icons/orders.svg" alt="orders">' : '<img class="ico" src="/assets/icons/box.svg" alt="Orders">'}</b>${otab === "active" ? "No active orders right now." : "No past orders yet."}</div>`;
    if (otab === "history" && histMore) $("#orderList").insertAdjacentHTML("beforeend", '<button class="btn btn-ghost" data-more="1" style="width:100%;margin:12px 0">Load more</button>');

  const n = active.filter(o => o.status === "placed").length;
  syncRing();
  const b = $("#newBadge");
  b.hidden = !n;
  b.textContent = n;
  tick();
}

function listenActive() {
  unsub?.();
  let first = true;
  const q = query(collection(db, "orders"), where("hotelId", "==", H.id), where("status", "in", ACTIVE));
  unsub = onSnapshot(q, snap => {
    active = snap.docs.map(d => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) }));
    if (!first && snap.docChanges().some(c => c.type === "added")) toast("New order received");
    first = false;
    renderOrders();
  }, e => { console.error(e); toast("Could not load orders"); });
}

let histLast = null;
let histMore = false;
let histBusy = false;

async function fetchHistory(after) {
  const parts = [collection(db, "orders"), where("hotelId", "==", H.id), where("status", "in", ["delivered", "cancelled"]), orderBy("createdAt", "desc")];
  if (after) parts.push(startAfter(after));
  parts.push(limit(51));
  const snap = await getDocs(query(...parts));
  histMore = snap.docs.length > 50;
  const docs = snap.docs.slice(0, 50);
  histLast = docs.length ? docs[docs.length - 1] : histLast;
  return docs.map(d => ({ id: d.id, ...d.data() }));
}

async function loadHistory() {
  $("#orderList").innerHTML = '<div class="empty">Loading…</div>';
  histLast = null;
  histMore = false;
  try {
    history = await fetchHistory(null);
  } catch (e) { console.error(e); toast("Could not load history"); history = []; }
  renderOrders();
}

async function loadMoreHistory() {
  if (histBusy || !histMore) return;
  histBusy = true;
  try {
    history = history.concat(await fetchHistory(histLast));
  } catch (e) { console.error(e); toast("Could not load more"); }
  histBusy = false;
  renderOrders();
}

const STAMP = { accepted: "acceptedAt", preparing: "preparingAt", ready: "readyAt" };

async function setStatus(id, status, auto = "") {
  const data = { status };
  if (status === "cancelled") {
    const r = auto || (prompt("Reason for rejecting (e.g. Item not available, Kitchen closed, Too busy, Out of stock, Cannot deliver to this area):") || "").trim();
    if (!r) return toast("Reject reason is required");
    data.cancelReason = r.slice(0, 200);
    data.cancelledBy = "hotel";
  }
  if (STAMP[status]) data[STAMP[status]] = serverTimestamp();
  if (status === "preparing") data.prepExtensions = 0;
  try {
    await updateDoc(doc(db, "orders", id), data);
    toast(status === "cancelled" ? "Order rejected" : "Order updated");
  } catch (e) { console.error(e); toast("Could not update order"); }
}

async function extendPrep(id) {
  const o = active.find(x => x.id === id);
  if (!o || (o.prepExtensions || 0) >= 1) return;
  try {
    await updateDoc(doc(db, "orders", id), { prepExtensions: 1 });
    toast("Added 10 minutes");
  } catch (e) { console.error(e); toast("Could not extend time"); }
}

/* ---------- Menu ---------- */
const foodCard = f => `
<article class="fcard ${f.inStock === false ? "off" : ""}">
  <div class="media">${media(f)}${f.inStock === false ? '<span class="tag">Hidden</span>' : ""}</div>
  <div class="body">
    <div class="row"><span class="veg ${f.veg === false ? "nv" : ""}"></span><h3>${esc(f.name)}</h3></div>
    <p class="by">${esc(f.category || "")}</p>
    <div class="foot">
      <div class="price">${f.variants?.length ? `${f.variants.length} sizes · from ` : ""}${inr(f.price)}${f.originalPrice > f.price ? `<s>${inr(f.originalPrice)}</s>` : ""}</div>
      <label class="sw" title="In stock"><input type="checkbox" data-stock="${f.id}" ${f.inStock !== false ? "checked" : ""}><i></i></label>
    </div>
    <div class="acts"><button class="mini" data-edit="${f.id}">Edit</button><button class="mini del" data-del="${f.id}">Delete</button></div>
  </div>
</article>`;

const menu = (() => {
  const s = { cursors: [null], page: 0, items: [], hasNext: false };
  const grid = $("#foodGrid"), pager = $("#foodPager");
  const sk = Array(4).fill('<div class="sk"><div class="media"></div><div class="body"><i></i><i></i></div></div>').join("");
  const draw = () => {
    const term = $("#foodSearch").value.trim().toLowerCase();
    const filtered = term
      ? s.items.filter(f =>
          [f.name, f.description, f.category]
            .some(v => String(v || "").toLowerCase().includes(term))
        )
      : s.items;

    grid.innerHTML = filtered.length
      ? filtered.map(foodCard).join("")
      : `<div class="empty"><b><img class="ico" src="/assets/icons/meals.svg" alt="Meals"></b>${term ? "No matching foods found." : "No items yet. Tap “Add item” to create your first dish."}</div>`;

    $("#menuCount").textContent = term
      ? `${filtered.length} matching item${filtered.length === 1 ? "" : "s"} on this page`
      : s.items.length || s.page
        ? `Page ${s.page + 1}`
        : "";

    pager.innerHTML = !term && (s.page || s.hasNext)
      ? `<button data-d="-1" ${s.page ? "" : "disabled"}>‹</button><span>Page ${s.page + 1}</span><button data-d="1" ${s.hasNext ? "" : "disabled"}>›</button>`
      : "";
  };
  const load = async () => {
    grid.innerHTML = sk;
    try {
      const parts = [collection(db, "foods"), where("hotelId", "==", H.id)];
      if (s.cursors[s.page]) parts.push(startAfter(s.cursors[s.page]));
      parts.push(limit(PAGE + 1));
      const snap = await getDocs(query(...parts));
      s.hasNext = snap.docs.length > PAGE;
      if (s.hasNext) s.cursors[s.page + 1] = snap.docs[PAGE - 1];
      s.items = snap.docs.slice(0, PAGE).map(d => ({ id: d.id, ...d.data() }));
      if (!s.items.length && s.page > 0) { s.page--; return load(); }
    } catch (e) { console.error(e); toast("Could not load menu"); s.items = []; s.hasNext = false; }
    draw();
  };
  pager.addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b || b.disabled) return;
    s.page += +b.dataset.d;
    load();
    scrollTo({ top: 0, behavior: "smooth" });
  });
  return { load, draw, items: () => s.items, reset() { s.cursors = [null]; s.page = 0; return load(); } };
})();

let editing = null;
let veg = true;

$("#fCat").innerHTML = CATS.map(c => `<option>${c}</option>`).join("");

function setVeg(v) {
  veg = v;
  document.querySelectorAll("[data-veg]").forEach(b => b.classList.toggle("on", (b.dataset.veg === "1") === v));
}

function openFood(f) {
  editing = f || null;
  $("#foodTitle").textContent = f ? "Edit item" : "Add item";
  $("#fName").value = f?.name || "";
  $("#fDesc").value = f?.description || "";
  $("#fPrice").value = f?.price ?? "";
  $("#fOrig").value = f?.originalPrice ?? "";
  $("#fCat").value = f?.category || CATS[0];
  $("#fStock").checked = f ? f.inStock !== false : true;
  setVeg(f ? f.veg !== false : true);
  foodPic.set(f?.imageUrl);
  setVariants(f?.variants);
  $("#foodModal").classList.add("open");
}

const MAX_VARIANTS = 6;

function addVarRow(n = "", p = "") {
  const d = document.createElement("div");
  d.className = "vr";
  d.innerHTML = `<input class="vn" type="text" maxlength="20" placeholder="Name e.g. Half" value="${esc(n)}"><input class="vp" type="number" min="1" inputmode="numeric" placeholder="₹" value="${esc(p)}"><button type="button" class="x" data-vdel aria-label="Remove">✕</button>`;
  $("#fVarRows").appendChild(d);
}

function syncVarUI() {
  const on = $("#fVarOn").checked;
  $("#fVarBox").hidden = !on;
  $("#fPriceF").hidden = on;
  $("#fOrigF").hidden = on;
  $("#fVarAdd").hidden = $("#fVarRows").children.length >= MAX_VARIANTS;
}

function setVariants(list) {
  const vs = Array.isArray(list) ? list : [];
  $("#fVarRows").innerHTML = "";
  vs.forEach(v => addVarRow(v.name, v.price));
  $("#fVarOn").checked = vs.length > 0;
  syncVarUI();
}

function readVariants() {
  if (!$("#fVarOn").checked) return [];
  const out = [];
  for (const r of $("#fVarRows").children) {
    const name = r.querySelector(".vn").value.trim();
    const price = Number(r.querySelector(".vp").value);
    if (!name || !(price > 0)) return null;
    out.push({ name, price });
  }
  return out;
}

const closeFood = () => $("#foodModal").classList.remove("open");

async function saveFood() {
  const price = Number($("#fPrice").value);
  const orig = Number($("#fOrig").value);
  const name = $("#fName").value.trim();
  if (!name) return toast("Enter item name");
  const variants = readVariants();
  if (variants === null) return toast("Fill every size name and price");
  if (variants.length === 1) return toast("Add at least 2 sizes, or turn sizes off");
  if (new Set(variants.map(v => v.name.toLowerCase())).size !== variants.length) return toast("Size names must be different");
  if (!variants.length && !(price > 0)) return toast("Enter a valid price");
  const data = {
    name, description: $("#fDesc").value.trim(),
    price: variants.length ? Math.min(...variants.map(v => v.price)) : price,
    ...(variants.length || editing?.variants?.length ? { variants } : {}),
    originalPrice: !variants.length && orig > price ? orig : null,
    category: $("#fCat").value, veg,
    inStock: $("#fStock").checked
  };
  const btn = $("#foodSave");
  btn.classList.add("loading");
  btn.disabled = true;
  try {
  data.imageUrl = await foodPic.upload("foods");
    if (editing) await updateDoc(doc(db, "foods", editing.id), { ...data, hotelName: H.name });
    else {
  const hs = await getDoc(doc(db, "hotels", H.id));
  H.approved = hs.data()?.approved === true;
  await addDoc(collection(db, "foods"), { ...data, hotelId: H.id, hotelName: H.name, hotelApproved: H.approved, createdAt: serverTimestamp() });
}
    closeFood();
    toast(editing ? "Item updated" : "Item added");
    await menu.load();
  } catch (e) { console.error(e); toast("Could not save item"); }
  btn.classList.remove("loading");
  btn.disabled = false;
}

async function saveProfile() {
  const d = {
    name: $("#pName").value.trim(), cuisine: $("#pCuisine").value.trim(), area: $("#pArea").value.trim(),
    phone: $("#pPhone").value.trim(), deliveryTime: $("#pTime").value.trim()
  };
  if (!d.name) return toast("Hotel name is required");
  const btn = $("#saveProfile");
  btn.classList.add("loading");
  btn.disabled = true;
      try {
      d.imageUrl = await profPic.upload("hotels");
    const oldName = H.name;
    await updateDoc(doc(db, "hotels", H.id), d);
    if (d.name !== oldName) {
      const snap = await getDocs(query(collection(db, "foods"), where("hotelId", "==", H.id)));
      for (let i = 0; i < snap.docs.length; i += 400) {
        const b = writeBatch(db);
        snap.docs.slice(i, i + 400).forEach(x => b.update(x.ref, { hotelName: d.name }));
        await b.commit();
      }
    }
    Object.assign(H, d);
    renderTop();
    toast("Profile saved");
  } catch (e) { console.error(e); toast("Could not save profile"); }
  btn.classList.remove("loading");
  btn.disabled = false;
}

/* ---------- Events ---------- */
document.addEventListener("click", async e => {
  let b;
  if ((b = e.target.closest("[data-view]"))) return setView(b.dataset.view);
  if ((b = e.target.closest("[data-otab]"))) {
    otab = b.dataset.otab;
    document.querySelectorAll("[data-otab]").forEach(x => x.classList.toggle("on", x === b));
    $("#histRefresh").hidden = otab !== "history";
    return otab === "history" ? loadHistory() : renderOrders();
  }
    if ((b = e.target.closest("[data-more]"))) return loadMoreHistory();
  if ((b = e.target.closest("[data-ext]"))) return extendPrep(b.dataset.ext);
  if ((b = e.target.closest("[data-set]"))) return setStatus(b.dataset.set, b.dataset.to);
  if ((b = e.target.closest("[data-edit]"))) return openFood(menu.items().find(f => f.id === b.dataset.edit));
  if ((b = e.target.closest("[data-del]"))) {
    if (!confirm("Delete this item?")) return;
    try { await deleteDoc(doc(db, "foods", b.dataset.del)); toast("Item deleted"); menu.load(); }
    catch (err) { console.error(err); toast("Could not delete item"); }
  }
});

document.addEventListener("change", async e => {
  const t = e.target;
  if (t.dataset.stock) {
    try {
      await updateDoc(doc(db, "foods", t.dataset.stock), { inStock: t.checked });
      const f = menu.items().find(x => x.id === t.dataset.stock);
      if (f) f.inStock = t.checked;
      menu.draw();
    } catch (err) { console.error(err); t.checked = !t.checked; toast("Could not update"); }
  }
});

$("#openSw").addEventListener("change", async e => {
  const v = e.target.checked;
  try {
    await updateDoc(doc(db, "hotels", H.id), { isOpen: v });
    H.isOpen = v;
    renderTop();
  } catch (err) { console.error(err); e.target.checked = !v; toast("Could not update"); }
});

document.querySelectorAll("[data-veg]").forEach(b => b.addEventListener("click", () => setVeg(b.dataset.veg === "1")));
$("#addFood").addEventListener("click", () => openFood());
$("#foodClose").addEventListener("click", closeFood);
$("#foodModal").addEventListener("click", e => { if (e.target.id === "foodModal" && confirm("Discard changes?")) closeFood(); });
$("#foodSave").addEventListener("click", saveFood);
$("#fVarOn").addEventListener("change", () => {
  if ($("#fVarOn").checked && !$("#fVarRows").children.length) { addVarRow("Half"); addVarRow("Full"); }
  syncVarUI();
});
$("#fVarAdd").addEventListener("click", () => { addVarRow(); syncVarUI(); });
$("#fVarRows").addEventListener("click", e => {
  const b = e.target.closest("[data-vdel]");
  if (!b) return;
  b.parentElement.remove();
  if (!$("#fVarRows").children.length) $("#fVarOn").checked = false;
  syncVarUI();
});
$("#saveProfile").addEventListener("click", saveProfile);
$("#histRefresh").addEventListener("click", loadHistory);
$("#logoutBtn").addEventListener("click", async () => { await disablePush(); logout(); });
$("#year").textContent = new Date().getFullYear();

onSession(s => {
  if (s.user && s.hotel) {
    H = s.hotel;
    remindPush();
    enablePush(s.user.uid);
    showDash();
  } else showLanding();
});

$("#foodSearch").addEventListener("input", () => {
  $("#foodSearchClear").hidden = !$("#foodSearch").value.trim();
  menu.draw();
});

$("#foodSearchClear").addEventListener("click", () => {
  $("#foodSearch").value = "";
  $("#foodSearchClear").hidden = true;
  menu.draw();
  $("#foodSearch").focus();
});

function remindPush() {
  if ("Notification" in window && Notification.permission === "denied")
    toast("Notifications are blocked. Enable them in Chrome site settings.");
}

if (window.Capacitor?.isNativePlatform?.()) {
  const { App } = window.Capacitor.Plugins;
  App.addListener("backButton", () => {
    if ($("#foodModal").classList.contains("open")) { if (confirm("Discard changes?")) closeFood(); }
    else if (!$("#dash").hidden && $("#vOrders").hidden) setView("orders");
    else App.minimizeApp();
  });
}