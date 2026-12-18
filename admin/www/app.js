import { auth, db, storage, app } from "./firebase.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-functions.js";
import { ref, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-storage.js";
import { reauthenticateWithCredential, EmailAuthProvider } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js";
import { enablePush, disablePush } from "./push.js";
import {
  collection, doc, setDoc, addDoc, updateDoc, deleteDoc, getDocs, getCountFromServer, query, where, orderBy, limit,
  startAfter, writeBatch, serverTimestamp, Timestamp, onSnapshot, getDoc, deleteField
} from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";
import { session, onSession, logout, note } from "./auth.js";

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

const CATS = ["Biryani", "Meals", "North Indian", "South Indian", "Chinese", "Pizza", "Burger", "Sandwich", "Rolls & Wraps", "Chicken", "Seafood", "Snacks", "Bakery", "Desserts", "Ice Cream", "Juices", "Drinks"];
const STATUSES = ["placed", "accepted", "preparing", "ready", "out_for_delivery", "delivered", "cancelled"];
const LABEL = { placed: "New", accepted: "Accepted", preparing: "Preparing", ready: "Ready", out_for_delivery: "On the way", delivered: "Delivered", cancelled: "Cancelled" };
const ACTIVE = STATUSES.slice(0, 5);
const ROLE = { user: "Customer", hotel: "Hotel", rider: "Rider", admin: "Admin" };
const TITLES = { dashboard: "Dashboard", orders: "Orders", riders: "Riders", hotels: "Hotels", foods: "Foods", users: "Users", deleted: "Deleted accounts", timeouts: "Timeouts", broadcast: "Broadcast", sections: "Sections", maintenance: "Maintenance"  };
const hotels = new Map();
const users = new Map();
const riders = new Map();
let view = "dashboard";
let htab = "all";
let utab = "";
let modalOrders = [];

const media = o => o.imageUrl ? `<img src="${esc(o.imageUrl)}" alt="${esc(o.name)}" loading="lazy">` : `<span class="emo"><img class="ico-lg" src="/assets/icons/meals.svg" alt="Meals"></span>`;
const when = o => o.createdAt?.toDate?.().toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) || "Just now";
const byName = (a, b) => String(a.name || "").localeCompare(String(b.name || ""));

function toast(m) {
  const t = $("#toast");
  t.textContent = m;
  t.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove("show"), 2800);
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
    async upload(folder, hotelId) {
      if (!blob) return val;
      const r = ref(storage, `${folder}/${hotelId}/${Date.now()}.jpg`);
      await uploadBytes(r, blob, { contentType: "image/jpeg", cacheControl: "public,max-age=31536000" });
      return getDownloadURL(r);
    }
  };
}

const hotelPic = picker("h");
const foodPic = picker("f");

let lastAuth = 0;
let pwRes = null;
const closePw = () => $("#pwModal").classList.remove("open");

function sensitive(text) {
  if (Date.now() - lastAuth < 120000) return Promise.resolve(true);
  $("#pwText").textContent = text;
  $("#pwInput").value = "";
  $("#pwErr").textContent = "";
  $("#pwErr").className = "msg";
  $("#pwModal").classList.add("open");
  $("#pwInput").focus();
  return new Promise(r => (pwRes = r));
}

async function pwConfirm() {
  try {
    await reauthenticateWithCredential(auth.currentUser, EmailAuthProvider.credential(auth.currentUser.email, $("#pwInput").value));
    lastAuth = Date.now();
    closePw();
    pwRes?.(true);
  } catch {
    $("#pwErr").textContent = "Incorrect password";
    $("#pwErr").className = "msg err";
  }
}

$("#pwOk").addEventListener("click", pwConfirm);
$("#pwInput").addEventListener("keydown", e => { if (e.key === "Enter") pwConfirm(); });
$("#pwCancel").addEventListener("click", () => { closePw(); pwRes?.(false); });


function makeList({ col, size, grid, pagerEl, render, empty, order, sort, searchEl, searchFields, searchCap }) {
  const s = { filters: [], cursors: [null], page: 0, items: [], hasNext: false, noOrder: false };
  const sk = Array(4).fill('<div class="sk"><div class="media"></div><div class="body"><i></i><i></i></div></div>').join("");

  const draw = () => {
    grid.innerHTML = s.items.length ? s.items.map(render).join("") : `<div class="empty"><b><img class="ico" src="/assets/icons/folder.svg" alt="Empty"></b>${empty}</div>`;
    pagerEl.innerHTML = s.page || s.hasNext
      ? `<button data-d="-1" ${s.page ? "" : "disabled"}>‹</button><span>Page ${s.page + 1}</span><button data-d="1" ${s.hasNext ? "" : "disabled"}>›</button>`
      : "";
  };

  const run = useOrder => {
    const parts = [collection(db, col), ...s.filters.map(f => where(...f))];
    if (order && useOrder) parts.push(orderBy(...order));
    if (s.cursors[s.page]) parts.push(startAfter(s.cursors[s.page]));
    parts.push(limit(size + 1));
    return getDocs(query(...parts));
  };

    const load = async (silent = false) => {
    if (!silent) grid.innerHTML = sk;

    const term = searchEl?.value.trim().toLocaleLowerCase("en-IN");

    if (term) {
      try {
        const parts = [collection(db, col), ...s.filters.map(f => where(...f))];
if (searchCap) {
  if (order) parts.push(orderBy(...order));
  parts.push(limit(searchCap));
}
const snap = await getDocs(query(...parts));

        let results = snap.docs
          .map(d => ({ id: d.id, ...d.data() }))
          .filter(item => searchFields(item).some(value =>
            String(value ?? "").toLocaleLowerCase("en-IN").includes(term)
          ));

        const cmp = sort || (order
          ? (a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0)
          : null);

        if (cmp) results.sort(cmp);

        const start = s.page * size;
        s.items = results.slice(start, start + size);
        s.hasNext = start + size < results.length;

        if (!s.items.length && s.page > 0) {
          s.page--;
          return load();
        }

        return draw();
      } catch (e) {
        console.error(e);
        toast("Could not search data");
        s.items = [];
        s.hasNext = false;
        return draw();
      }
    }

    let snap;

    try {
      try {
        snap = await run(!s.noOrder);
      } catch (e) {
        if (!order || s.noOrder || e.code !== "failed-precondition") throw e;
        console.error(e);
        toast("Sorting needs an index. Open the browser console for the link.");
        s.noOrder = true;
        s.cursors = [null];
        s.page = 0;
        snap = await run(false);
      }
    } catch (e) {
      console.error(e);
      toast("Could not load data");
      s.items = [];
      s.hasNext = false;
      return draw();
    }

    s.hasNext = snap.docs.length > size;
    if (s.hasNext) s.cursors[s.page + 1] = snap.docs[size - 1];

    s.items = snap.docs.slice(0, size).map(d => ({ id: d.id, ...d.data() }));

    if (!s.items.length && s.page > 0) {
      s.page--;
      return load();
    }

    if (sort) s.items.sort(sort);
    draw();
  };

  pagerEl.addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b || b.disabled) return;
    s.page += Number(b.dataset.d);
    load();
    scrollTo({ top: 0, behavior: "smooth" });
  });

  return {
    load,
    redraw: draw,
    items: () => s.items,
    reset(filters) {
      s.filters = filters;
      s.cursors = [null];
      s.page = 0;
      s.noOrder = false;
      return load();
    },
    search() {
      s.page = 0;
      s.cursors = [null];
      return load();
    }
  };
}


/* ---------- Cards ---------- */

function riderBlock(o) {
  if (o.status === "preparing" || o.status === "ready") {
    const list = [...riders.values()].filter(r => r.approved)
      .sort((a, b) => (b.online ? 1 : 0) - (a.online ? 1 : 0) || byName(a, b));
    if (!list.length) return '<p class="flag">No approved riders. Approve one in the Riders tab.</p>';
    const opts = list.map(r => `<option value="${esc(r.id)}" ${r.id === o.riderId ? "selected" : ""}>${r.online ? "● " : "○ "}${esc(r.name)} · ${esc(r.vehicle || "")}</option>`).join("");
    const since = (o.status === "ready" ? o.readyAt : o.preparingAt)?.toMillis?.();
    const wait = since && !o.riderId ? `<span class="wait" data-since="${since}"></span>` : "";
    return `<div class="assign"><label>${o.riderId ? "Assigned to " + esc(o.riderName || "rider") + " · reassign" : "Assign rider"}${wait}</label><select data-assign="${esc(o.id)}"><option value="">Choose rider…</option>${opts}</select></div>`;
  }
  if (o.status === "delivered" && (o.deliveredByName || o.riderName)) {
  const ph = o.deliveredByPhone || o.riderPhone;
  return `<p class="o-note">Delivered by: ${esc(o.deliveredByName || o.riderName)}${o.deliveredVia === "admin" ? " (marked by admin)" : ""}${ph ? ` · <a href="tel:${esc(ph)}">${esc(ph)}</a>` : ""}</p>`;
}
    if (o.riderId) return `<p class="o-note">Rider: ${esc(o.riderName || o.riderId)}${o.riderPhone ? ` · <a href="tel:${esc(o.riderPhone)}">${esc(o.riderPhone)}</a>` : ""}</p>`;
  return "";
}

const payLabel = o => o.status === "delivered"
  ? (o.paymentMethod === "upi" ? "Paid via UPI" : o.paymentMethod === "cash" ? "Cash collected" : "Cash on delivery")
  : "Cash on delivery";
const fmt = t => t?.toDate?.().toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function timeline(o) {
  const steps = [
    ["Placed", o.createdAt], ["Accepted", o.acceptedAt], ["Preparing", o.preparingAt],
    ["Ready", o.readyAt], ["Rider assigned", o.assignedAt], ["Picked up", o.pickedUpAt], ["Arrived", o.arrivedAt], ["Delivered", o.deliveredAt]
  ].filter(([, t]) => t?.toDate);
  if (!steps.length) return "";
  let prev = null;
  const rows = steps.map(([label, t]) => {
    const ms = t.toMillis();
    const gap = prev ? `<i>+${Math.max(0, Math.round((ms - prev) / 60000))} min</i>` : "";
    prev = ms;
    return `<li><span>${label}</span><span>${esc(fmt(t))} ${gap}</span></li>`;
  });
  if (o.prepExtensions > 0) rows.push("<li><span>Extension</span><span>+10 min used</span></li>");
  return `<ul class="tl">${rows.join("")}</ul>`;
}

function cancelInfo(o) {
  if (o.status !== "cancelled") return "";
  if (o.cancelledBy === "admin") return `<p class="flag">Cancelled by admin: ${esc(o.cancelReason || "")}</p>`;
  if (o.cancelledBy === "hotel") return `<p class="flag">Rejected by hotel: ${esc(o.cancelReason || "")}</p>`;
  if (o.cancelReason) return `<p class="flag auto">Auto-cancelled: ${esc(o.cancelReason)}</p>`;
  if (o.riderNote) return `<p class="flag">Cancelled by rider: ${esc(o.riderNote)}</p>`;
  return '<p class="flag soft">Cancelled manually (hotel or admin)</p>';
}

function orderCard(o) {
  const loc = o.location || {};
  const flag = loc.status === "out" ? `<p class="flag"><img class="ico" src="/assets/icons/warning.svg" alt="Warning">Outside delivery area · ${esc(loc.distanceKm)} km</p>` : loc.status === "denied" ? '<p class="flag soft">Location not shared</p>' : "";
  const map = loc.lat != null ? `<a href="https://maps.google.com/?q=${loc.lat},${loc.lng}" target="_blank" rel="noopener">Open map</a>` : "";
  const del = o.deliveryCharge;
  const sub = o.subtotal ?? o.total;
  const needCall = !["delivered", "cancelled"].includes(o.status);
  
  return `
<article class="order ${esc(o.status)}">
  <div class="o-head"><b>#${esc(o.id.slice(0, 6).toUpperCase())}</b>
    <select class="st" data-status="${esc(o.id)}">${STATUSES.map(s => `<option value="${s}" ${s === o.status ? "selected" : ""}>${LABEL[s]}</option>`).join("")}</select></div>
  <p class="o-time">${esc(when(o))} · ${esc(o.hotelName)} · ${o.userType === "user" ? "Customer" : "Guest"}</p>
  ${cancelInfo(o)}
  <div class="o-cust"><strong>${esc(o.name)}</strong><a href="tel:${esc(o.phone)}">${esc(o.phone)}</a></div>
  <p class="o-addr">${esc(o.address)}, ${esc(o.place)} ${map}</p>
  ${flag}
  ${needCall ? `<p class="flag">Delivery charge ₹${del ?? 0}. Call the customer to confirm the distance and change if needed</p>` : ""}
  ${o.note ? `<p class="o-note"><img class="ico" src="/assets/icons/note.svg" alt="Note"> ${esc(o.note)}</p>` : ""}
  <ul class="o-items">${(o.items || []).map(i => `<li><span>${esc(i.name)} × ${i.qty}</span><span>${inr(i.price * i.qty)}</span></li>`).join("")}</ul>
  ${timeline(o)}
  ${del != null ? `<div class="o-bill"><span>Items subtotal</span><span>${inr(sub)}</span></div><div class="o-bill"><span>Delivery${o.deliveryDistanceKm != null ? ` (${esc(o.deliveryDistanceKm)} km)` : ""}</span><span>${del === 0 ? "FREE" : inr(del)}</span></div>${o.tip > 0 ? `<div class="o-bill"><span>Tip</span><span>${inr(o.tip)}</span></div>` : ""}` : ""}
  <div class="o-foot"><span>${payLabel(o)}</span><strong>${inr(o.total)}</strong></div>
  ${riderBlock(o)}
<div class="o-acts">
  ${needCall ? `<button class="btn btn-ghost sm" data-ocharge="${esc(o.id)}">Edit delivery charge</button>` : ""}
  <button class="btn btn-ghost sm" data-odel="${esc(o.id)}">Delete order</button>
</div>
</article>`;
}

function hotelCard(h) {
  hotels.set(h.id, h);
  return `
<article class="hcard">
  <div class="media">${media(h)}</div>
  <div class="body">
    <h3>${esc(h.name)}</h3>
    <p>${esc(h.cuisine)} · ${esc(h.area)}<br>${esc(h.phone || "")}</p>
    <div class="fssai ${h.fssai ? "" : "miss"}">FSSAI: ${esc(h.fssai || "not provided")}</div>
    <div class="pills"><span class="pill ${h.approved ? "" : "warn"}">${h.approved ? "Approved" : "Pending"}</span><span class="pill ${h.isOpen === false ? "off" : ""}">${h.isOpen === false ? "Closed" : "Open"}</span></div>
    <div class="acts three">
      <button class="mini ${h.approved ? "" : "ok"}" data-happ="${esc(h.id)}">${h.approved ? "Unapprove" : "Approve"}</button>
      <button class="mini" data-hedit="${esc(h.id)}">Edit</button>
      <button class="mini del" data-hdel="${esc(h.id)}">Delete</button>
    </div>
  </div>
</article>`;
}

function foodCard(f) {
  return `
<article class="fcard ${f.inStock === false ? "off" : ""}">
  <div class="media">${media(f)}${f.inStock === false ? '<span class="tag">Sold out</span>' : ""}</div>
  <div class="body">
    <div class="row"><span class="veg ${f.veg === false ? "nv" : ""}"></span><h3>${esc(f.name)}</h3></div>
    <p class="by">${esc(f.hotelName)} · ${esc(f.category || "")}</p>
    <div class="foot">
      <div class="price">${f.variants?.length ? `${f.variants.length} sizes · from ` : ""}${inr(f.price)}${f.originalPrice > f.price ? `<s>${inr(f.originalPrice)}</s>` : ""}</div>
      <label class="sw" title="In stock"><input type="checkbox" data-stock="${esc(f.id)}" ${f.inStock !== false ? "checked" : ""}><i></i></label>
    </div>
    <div class="acts two"><button class="mini" data-fedit="${esc(f.id)}">Edit</button><button class="mini del" data-fdel="${esc(f.id)}">Delete</button></div>
  </div>
</article>`;
}

function userRow(u) {
  users.set(u.id, u);
  const me = u.id === session.user?.uid;
  return `
<div class="u">
  <div class="av">${esc((u.name || u.email || u.phone || "?")[0].toUpperCase())}</div>
  <div class="u-info"><b>${esc(u.name || "—")}</b><small>${esc(u.email)}</small><small>${esc(u.phone || "")}</small></div>
  <span class="pill ${esc(u.role)}">${ROLE[u.role] || esc(u.role)}</span>
  ${u.deleted ? '<span class="pill cancelled">Deleted</span>' : u.blocked ? '<span class="pill cancelled">Blocked</span>' : ""}
  <div class="acts">
    <button class="mini" data-uorders="${esc(u.id)}">Orders</button>
    <button class="mini" data-uedit="${esc(u.id)}">Edit</button>
    ${me || u.deleted ? "" : `<button class="mini" data-ublock="${esc(u.id)}">${u.blocked ? "Unblock" : "Block"}</button><button class="mini del" data-udel="${esc(u.id)}">Delete</button>`}
  </div>
</div>`;
}


// Lists 
const lists = {
  orders: makeList({
    col: "orders",
    searchCap: 500,
    size: 10,
    grid: $("#orderList"),
    pagerEl: $("#orderPager"),
    render: orderCard,
    empty: "No orders found",
    order: ["createdAt", "desc"],
    searchEl: $("#oSearch"),
    searchFields: o => [
      o.id, o.name, o.phone, o.hotelName, o.hotelId,
      o.address, o.place, o.status, o.note, o.riderName, o.deliveredByName,
      ...(o.items || []).map(i => i.name)
    ]
  }),

  hotels: makeList({
    col: "hotels",
    size: 12,
    grid: $("#hotelGrid"),
    pagerEl: $("#hotelPager"),
    render: hotelCard,
    empty: "No hotels found",
    sort: byName,
    searchEl: $("#hSearch"),
    searchFields: h => [
      h.id, h.name, h.cuisine, h.area, h.phone, h.ownerUid, h.fssai
    ]
  }),

  foods: makeList({
    col: "foods",
    size: 12,
    grid: $("#foodGrid"),
    pagerEl: $("#foodPager"),
    render: foodCard,
    empty: "No items found",
    sort: byName,
    searchEl: $("#fSearch"),
    searchFields: f => [
      f.id, f.name, f.category, f.hotelName, f.hotelId, f.description
    ]
  }),

  users: makeList({
    col: "users",
    size: 15,
    grid: $("#userList"),
    pagerEl: $("#userPager"),
    render: userRow,
    empty: "No users found",
    sort: byName,
    searchEl: $("#uSearch"),
    searchFields: u => [
      u.id, u.name, u.email, u.phone, u.role, u.place, u.address
    ]
  })
};


const filters = {
  orders: () => [["#oStatus", "status"], ["#oHotel", "hotelId"]].filter(([s]) => $(s).value).map(([s, f]) => [f, "==", $(s).value]),
  hotels: () => htab === "pending" ? [["approved", "==", false]] : htab === "approved" ? [["approved", "==", true]] : [],
  foods: () => {
    const f = [];
    if ($("#fHotelF").value) f.push(["hotelId", "==", $("#fHotelF").value]);
    if ($("#fCatF").value) f.push(["category", "==", $("#fCatF").value]);
    if ($("#fStockF").value) f.push(["inStock", "==", $("#fStockF").value === "1"]);
    return f;
  },
  users: () => utab ? [["role", "==", utab]] : []
};

async function loadHotels() {
  try {
    const snap = await getDocs(query(collection(db, "hotels"), limit(500)));
    hotels.clear();
    snap.docs.forEach(d => hotels.set(d.id, { id: d.id, ...d.data() }));
  } catch (e) { console.error(e); }
  const opts = [...hotels.values()].sort(byName).map(h => `<option value="${esc(h.id)}">${esc(h.name)}</option>`).join("");
  [["#oHotel", "All hotels"], ["#fHotelF", "All hotels"]].forEach(([s, l]) => {
    const v = $(s).value;
    $(s).innerHTML = `<option value="">${l}</option>` + opts;
    $(s).value = v;
  });
  const v = $("#fHotel").value;
  $("#fHotel").innerHTML = opts;
  if (v) $("#fHotel").value = v;
}

async function loadDash() {
  const cnt = (col, ...w) => getCountFromServer(query(collection(db, col), ...w.map(x => where(...x)))).then(r => r.data().count);
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  try {
    const [nh, np, nu, nf, no, na, today, pend, recent] = await Promise.all([
      cnt("hotels"), cnt("hotels", ["approved", "==", false]), cnt("users"), cnt("foods"), cnt("orders"), cnt("orders", ["status", "in", ACTIVE]),
      getDocs(query(collection(db, "orders"), where("createdAt", ">=", Timestamp.fromDate(start)), limit(500))),
      getDocs(query(collection(db, "hotels"), where("approved", "==", false), limit(5))),
      getDocs(query(collection(db, "orders"), orderBy("createdAt", "desc"), limit(6)))
    ]);
    const td = today.docs.map(d => d.data());
    const rev = td.filter(o => o.status !== "cancelled").reduce((a, o) => a + (o.total || 0), 0);
    const cards = [
      ["Revenue today", inr(rev), "excl. cancelled"], ["Orders today", td.length, ""],
      ["Active orders", na, "in progress", "orders"],
      ["Pending hotels", np, np ? "needs approval" : "all clear", "hotels", np ? "warn" : ""],
      ["Hotels", nh, "", "hotels"], ["Foods", nf, "", "foods"], ["Users", nu, "", "users"], ["All orders", no, "", "orders"]
    ];
    $("#stats").innerHTML = cards.map(([l, v, s, go, c]) => `<${go ? "button" : "div"} class="stat ${c || ""}" ${go ? `data-go="${go}" ${l === "Pending hotels" ? 'data-htab="pending"' : ""}` : ""}><span>${l}</span><strong>${v}</strong>${s ? `<small>${s}</small>` : ""}</${go ? "button" : "div"}>`).join("");
    const pb = $("#pendBadge");
    pb.hidden = !np;
    pb.textContent = np;
    const pl = pend.docs.map(d => ({ id: d.id, ...d.data() }));
    pl.forEach(h => hotels.set(h.id, h));
    $("#pendList").innerHTML = pl.length
      ? pl.map(h => `<div class="rowi"><div><b>${esc(h.name)}</b><small>${esc(h.cuisine)} · ${esc(h.area)}</small><small>FSSAI: ${esc(h.fssai || "not provided")}</small></div><div class="r"><button class="mini ok" data-happ="${esc(h.id)}">Approve</button></div></div>`).join("")
      : '<p class="sub">No hotels waiting for approval.</p>';
    $("#recentList").innerHTML = recent.docs.length
      ? recent.docs.map(d => { const o = d.data(); return `<div class="rowi"><div><b>#${esc(d.id.slice(0, 6).toUpperCase())} · ${esc(o.name)}</b><small>${esc(o.hotelName)} · ${inr(o.total)}</small></div><div class="r"><span class="pill ${esc(o.status)}">${LABEL[o.status] || esc(o.status)}</span></div></div>`; }).join("")
      : '<p class="sub">No orders yet.</p>';
  } catch (e) { console.error(e); toast("Could not load dashboard"); }
}


/* ---------- Riders ---------- */

async function loadRiders() {
  try {
    const snap = await getDocs(query(collection(db, "riders"), limit(200)));
    riders.clear();
    snap.docs.forEach(d => riders.set(d.id, { id: d.id, ...d.data() }));
  } catch (e) { console.error(e); }
}

function renderRiders() {
  const list = [...riders.values()].sort((a, b) => (a.approved ? 1 : 0) - (b.approved ? 1 : 0) || byName(a, b));
  $("#riderGrid").innerHTML = list.length ? list.map(r => `
<div class="u">
  <div class="av">${esc((r.name || "?")[0].toUpperCase())}</div>
  <div class="u-info"><b>${esc(r.name)}</b><small>${esc(r.email || "")}</small><small>${esc(r.phone || "")} · ${esc(r.vehicle || "")}</small></div>
  <span class="pill ${r.approved ? "" : "warn"}">${r.approved ? "Approved" : "Pending"}</span>
  <span class="pill ${r.online ? "" : "off"}">${r.online ? "Online" : "Offline"}</span>
  <div class="acts"><button class="mini ${r.approved ? "" : "ok"}" data-rapp="${esc(r.id)}">${r.approved ? "Unapprove" : "Approve"}</button></div>
</div>`).join("") : '<div class="empty">No riders yet.</div>';
}

async function toggleRider(id) {
  const r = riders.get(id);
  if (!r) return;
  const v = !r.approved;
  try {
    await updateDoc(doc(db, "riders", id), { approved: v });
    r.approved = v;
    renderRiders();
    toast(v ? "Rider approved" : "Rider unapproved");
  } catch (e) { console.error(e); toast("Could not update rider"); }
}

let readyUnsub = null;
let liveOrders = [];
let liveT = null;

function syncAdminRing() {
  const need = liveOrders.filter(o => (o.status === "ready" || o.status === "preparing") && !o.riderId);
  const b = $("#readyBadge");
  b.hidden = !need.length;
  b.textContent = need.length;
  need.some(o => o.status === "ready") ? startRing() : stopRing();
  renderTimeouts();
}

function scheduleLive() {
  clearTimeout(liveT);
  liveT = setTimeout(() => {
    const a = document.activeElement;
    if (a && a.tagName === "SELECT" && a.closest("#orderList, #omBody")) return scheduleLive();
    if (view === "orders" && !$("#oSearch").value.trim()) loadRiders().then(() => lists.orders.load(true));
    else if (view === "dashboard") loadDash();
  }, 800);
}

function watchReady() {
  if (readyUnsub) return;
  let first = true;
  readyUnsub = onSnapshot(query(collection(db, "orders"), where("status", "in", ACTIVE)), snap => {
    liveOrders = snap.docs.map(d => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) }));
    syncAdminRing();
    if (!first) {
      const ch = snap.docChanges();
      if (ch.some(c => c.type === "added" && c.doc.data().status === "placed")) toast("New order received");
      if (ch.some(c => c.type !== "removed" &&
    ["preparing", "ready"].includes(c.doc.data().status) &&
    !c.doc.data().riderId)) toast("Order is being prepared. Assign a rider");
      if (ch.length) scheduleLive();
    }
    first = false;
  }, e => { console.error(e); readyUnsub = null; });
}

let badgeUnsubs = [];
function watchBadges() {
  if (badgeUnsubs.length) return;
  badgeUnsubs = [
    onSnapshot(query(collection(db, "hotels"), where("approved", "==", false)), s => {
      const b = $("#pendBadge");
      b.hidden = !s.size;
      b.textContent = s.size;
      if (view === "dashboard") scheduleLive();
    }, e => console.error(e)),
    onSnapshot(collection(db, "deletedAccounts"), s => {
      const b = $("#delBadge");
      b.hidden = !s.size;
      b.textContent = s.size;
      if (view === "deleted") loaders.deleted();
    }, e => console.error(e))
  ];
}

// waiting timers on Ready cards
setInterval(() => {
  const now = Date.now();
  document.querySelectorAll("[data-since]").forEach(el => {
    const s = Math.max(0, Math.floor((now - +el.dataset.since) / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    el.textContent = h ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}:${String(sec).padStart(2, "0")}`;
    el.classList.toggle("late", s >= 900);
  });
}, 1000);

async function assignRider(orderId, riderId) {
  const r = riders.get(riderId);
  if (!r) return;
  try {
    await updateDoc(doc(db, "orders", orderId), { riderId: r.id, riderName: r.name, riderPhone: r.phone || "", assignedAt: serverTimestamp() });
    [lists.orders.items(), modalOrders].forEach(l => { const o = l.find(x => x.id === orderId); if (o) { o.riderId = r.id; o.riderName = r.name; } });
    lists.orders.redraw();
    if ($("#ordersModal").classList.contains("open")) renderModalOrders();
    toast("Assigned to " + r.name);
  } catch (e) { console.error(e); toast("Could not assign rider"); loaders[view](); }
}

const LIMITS = {
  placed: { mins: 15, from: "createdAt", label: "Not accepted" },
  accepted: { mins: 15, from: "acceptedAt", label: "Not started preparing" },
  preparing: { mins: 30, from: "preparingAt", label: "Not marked ready" }
};

function overdue() {
  const now = Date.now();
  return liveOrders.map(o => {
    const r = LIMITS[o.status];
    const start = r && o[r.from]?.toMillis?.();
    return start && now - start >= r.mins * 60000 ? { o, r, mins: Math.floor((now - start) / 60000) } : null;
  }).filter(Boolean).sort((a, b) => b.mins - a.mins);
}

function renderTimeouts() {
  const list = overdue();
  const b = $("#toBadge");
  b.hidden = !list.length;
  b.textContent = list.length;
  if (view !== "timeouts") return;
  $("#timeoutList").innerHTML = list.length ? list.map(({ o, r, mins }) => {
    const h = hotels.get(o.hotelId);
    const call = h?.phone ? `<a class="btn btn-ghost sm" href="tel:${esc(h.phone)}">Call hotel</a>` : "";
    return `
<article class="order ${esc(o.status)}">
  <div class="o-head"><b>#${esc(o.id.slice(0, 6).toUpperCase())}</b><span class="pill warn">${esc(r.label)} · ${mins} min</span></div>
  <p class="o-time">${esc(when(o))} · ${esc(o.hotelName)} · ${LABEL[o.status]}</p>
  <div class="o-cust"><strong>${esc(o.name)}</strong><a href="tel:${esc(o.phone)}">${esc(o.phone)}</a></div>
  <div class="o-foot"><span>Cash on delivery</span><strong>${inr(o.total)}</strong></div>
  <div class="o-acts">${call}<button class="btn btn-ghost sm" data-tocancel="${esc(o.id)}">Cancel order</button></div>
</article>`;
  }).join("") : '<div class="empty">No delayed orders right now.</div>';
}
setInterval(renderTimeouts, 30000);

const sendBroadcast = httpsCallable(getFunctions(app, "asia-south1"), "broadcast");

$("#bSend").addEventListener("click", async () => {
  const title = $("#bTitle").value.trim();
  const body = $("#bBody").value.trim();
  const audience = $("#bAudience").value;
  if (!title || !body) return toast("Enter a title and a message");
  if (!confirm(`Send "${title}" to ${$("#bAudience").selectedOptions[0].textContent}?`)) return;
  const btn = $("#bSend");
  btn.classList.add("loading");
  btn.disabled = true;
  try {
    const r = await sendBroadcast({ title, body, audience });
    const { sent, devices, guests } = r.data;
toast(audience === "guests"
  ? (guests ? "Sent to guest subscribers" : "Could not reach guests")
  : `Sent to ${sent} of ${devices} devices` + (guests ? " + guests" : ""));
    $("#bTitle").value = "";
    $("#bBody").value = "";
  } catch (e) {
    console.error(e);
    toast(e.code === "functions/resource-exhausted" ? "Wait 30 seconds between broadcasts" : "Could not send");
  }
  btn.classList.remove("loading");
  btn.disabled = false;
});

/* ---------- Sections (home page banners) ---------- */
const MAX_SEC_ITEMS = 10;
let sections = [];
let editSec = null;
let secItems = [];

const secPrev = it => {
  if (it.blob) { if (!it.preview) it.preview = URL.createObjectURL(it.blob); return it.preview; }
  return it.imageUrl || "";
};

async function loadSections() {
  $("#sectionList").innerHTML = '<div class="empty">Loading…</div>';
  try {
    const snap = await getDocs(query(collection(db, "sections"), limit(100)));
    sections = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.order || 0) - (b.order || 0));
  } catch (e) { console.error(e); toast("Could not load sections"); sections = []; }
  renderSections();
}

function renderSections() {
  $("#sectionList").innerHTML = sections.length ? sections.map(s => {
    const items = Array.isArray(s.items) ? s.items : [];
    return `
<div class="sec ${s.active === false ? "off" : ""}">
  <div class="sec-top">
    <div><b>${esc(s.heading || "Untitled section")}</b><small>Order ${esc(s.order ?? 0)} · ${esc(s.layout || "row")} · ${items.length} banner${items.length === 1 ? "" : "s"}${s.active === false ? " · hidden" : ""}</small></div>
    <label class="sw" title="Active"><input type="checkbox" data-sactive="${esc(s.id)}" ${s.active !== false ? "checked" : ""}><i></i></label>
  </div>
  <div class="sec-thumbs">${items.map(i => `<div class="sth">${i.imageUrl ? `<img src="${esc(i.imageUrl)}" alt="" loading="lazy">` : ""}<small>${esc(i.title || (i.hotelId ? hotels.get(i.hotelId)?.name || "" : ""))}</small></div>`).join("")}</div>
  <div class="acts two"><button class="mini" data-sedit="${esc(s.id)}">Edit</button><button class="mini del" data-sdel="${esc(s.id)}">Delete</button></div>
</div>`;
  }).join("") : '<div class="empty"><b><img class="ico" src="/assets/icons/folder.svg" alt="Empty"></b>No sections yet. Tap “Add section” to create a home page banner row.</div>';
}

function renderSecItems() {
  const opts = '<option value="">No link</option>' + [...hotels.values()].sort(byName).map(h => `<option value="${esc(h.id)}">${esc(h.name)}</option>`).join("");
  $("#sItems").innerHTML = secItems.map((it, i) => `
<div class="sitem" data-i="${i}">
  <div class="sprev">${secPrev(it) ? `<img src="${esc(secPrev(it))}" alt="">` : "<span>No image</span>"}</div>
  <div class="sctl">
    <label class="btn btn-ghost sm up">Upload image<input type="file" accept="image/*" data-sfile="${i}" hidden></label>
    <input type="text" class="s-url" placeholder="or paste image URL" value="${it.blob ? "" : esc(it.imageUrl)}">
    <input type="text" class="s-title" maxlength="40" placeholder="Caption (optional)" value="${esc(it.title)}">
    <select class="s-hotel">${opts}</select>
  </div>
  <button type="button" class="x" data-sidel="${i}" aria-label="Remove banner">✕</button>
</div>`).join("");
  $("#sItems").querySelectorAll(".sitem").forEach((el, i) => { el.querySelector(".s-hotel").value = secItems[i].hotelId || ""; });
  $("#sItemAdd").hidden = secItems.length >= MAX_SEC_ITEMS;
}

const blankItem = () => ({ imageUrl: "", title: "", hotelId: "", blob: null, preview: null });

function openSection(s) {
  editSec = s || null;
  $("#sTitle").textContent = s ? "Edit section" : "Add section";
  $("#sHeading").value = s?.heading || "";
  $("#sLayout").value = s?.layout || "row";
  $("#sOrder").value = s ? (s.order ?? 0) : (sections.length ? Math.max(...sections.map(x => Number(x.order) || 0)) + 1 : 1);
  $("#sActive").checked = s ? s.active !== false : true;
  secItems = (Array.isArray(s?.items) ? s.items : []).map(i => ({ ...blankItem(), imageUrl: i.imageUrl || "", title: i.title || "", hotelId: i.hotelId || "" }));
  if (!secItems.length) secItems.push(blankItem());
  renderSecItems();
  $("#sectionModal").classList.add("open");
}

$("#sItemAdd").addEventListener("click", () => { if (secItems.length < MAX_SEC_ITEMS) { secItems.push(blankItem()); renderSecItems(); } });

$("#sItems").addEventListener("click", e => {
  const b = e.target.closest("[data-sidel]");
  if (!b) return;
  secItems.splice(+b.dataset.sidel, 1);
  if (!secItems.length) secItems.push(blankItem());
  renderSecItems();
});

$("#sItems").addEventListener("input", e => {
  const row = e.target.closest(".sitem");
  const it = row && secItems[+row.dataset.i];
  if (!it) return;
  if (e.target.classList.contains("s-url")) {
    it.blob = null;
    it.preview = null;
    it.imageUrl = e.target.value.trim();
    row.querySelector(".sprev").innerHTML = it.imageUrl ? `<img src="${esc(it.imageUrl)}" alt="">` : "<span>No image</span>";
  } else if (e.target.classList.contains("s-title")) it.title = e.target.value;
  else if (e.target.classList.contains("s-hotel")) it.hotelId = e.target.value;
});

$("#sItems").addEventListener("change", async e => {
  if (e.target.dataset.sfile === undefined) return;
  const it = secItems[+e.target.dataset.sfile];
  const f = e.target.files[0];
  if (!it || !f) return;
  try {
    it.blob = await resize(f, 1600);
    it.preview = null;
    it.imageUrl = "";
    renderSecItems();
  } catch { toast("Could not read image"); }
});

async function saveSection() {
  const heading = $("#sHeading").value.trim();
  const order = Number($("#sOrder").value);
  if (!Number.isFinite(order)) return toast("Enter a valid order number");
  if (!secItems.length || secItems.some(it => !it.blob && !it.imageUrl)) return toast("Every banner needs an image");
  const btn = $("#sSave");
  btn.classList.add("loading");
  btn.disabled = true;
  try {
    const sref = editSec ? doc(db, "sections", editSec.id) : doc(collection(db, "sections"));
    const items = [];
    for (let i = 0; i < secItems.length; i++) {
      const it = secItems[i];
      let imageUrl = it.imageUrl;
      if (it.blob) {
        const r = ref(storage, `sections/${sref.id}/${Date.now()}-${i}.jpg`);
        await uploadBytes(r, it.blob, { contentType: "image/jpeg", cacheControl: "public,max-age=31536000" });
        imageUrl = await getDownloadURL(r);
      }
      items.push({ imageUrl, title: (it.title || "").trim(), hotelId: it.hotelId || "" });
    }
    const d = { heading, order, layout: $("#sLayout").value, active: $("#sActive").checked, items, updatedAt: serverTimestamp() };
    if (editSec) await updateDoc(sref, d);
    else await setDoc(sref, { ...d, createdAt: serverTimestamp() });
    $("#sectionModal").classList.remove("open");
    toast("Section saved");
    await loadSections();
  } catch (e) { console.error(e); toast("Could not save section"); }
  btn.classList.remove("loading");
  btn.disabled = false;
}

$("#sSave").addEventListener("click", saveSection);

document.addEventListener("click", async e => {
  let b;
  if ((b = e.target.closest("[data-sedit]"))) return openSection(sections.find(s => s.id === b.dataset.sedit));
  if ((b = e.target.closest("[data-sdel]"))) {
    const s = sections.find(x => x.id === b.dataset.sdel);
    if (!s || !confirm(`Delete section "${s.heading || "Untitled"}"? It will disappear from the home page.`)) return;
    try { await deleteDoc(doc(db, "sections", s.id)); toast("Section deleted"); loadSections(); }
    catch (err) { console.error(err); toast("Could not delete section"); }
  }
});

document.addEventListener("change", async e => {
  const t = e.target;
  if (!t.dataset.sactive) return;
  try {
    await updateDoc(doc(db, "sections", t.dataset.sactive), { active: t.checked });
    const s = sections.find(x => x.id === t.dataset.sactive);
    if (s) s.active = t.checked;
    renderSections();
  } catch (err) { console.error(err); t.checked = !t.checked; toast("Could not update"); }
});

async function loadMaintenance() {
  try {
    const s = await getDoc(doc(db, "config", "maintenance"));
    const d = s.exists() ? s.data() : {};
    $("#mOn").checked = d.on === true;
    $("#mMsg").value = d.message || "";
  } catch (err) { console.error(err); toast("Could not load"); }
}

$("#mSave").addEventListener("click", async () => {
  const btn = $("#mSave");
  btn.disabled = true;
  try {
    await setDoc(doc(db, "config", "maintenance"), { on: $("#mOn").checked, message: $("#mMsg").value.trim(), updatedAt: serverTimestamp() });
    toast($("#mOn").checked ? "Maintenance mode is ON" : "Maintenance mode is OFF");
  } catch (err) { console.error(err); toast("Could not save"); }
  btn.disabled = false;
});

const loaders = {
  dashboard: loadDash,
  orders: async () => { await loadRiders(); return lists.orders.reset(filters.orders()); },
  riders: async () => { await loadRiders(); renderRiders(); },
  hotels: () => lists.hotels.reset(filters.hotels()),
  foods: () => lists.foods.reset(filters.foods()),
  users: () => lists.users.reset(filters.users()),
  deleted: loadDeleted,
  timeouts: async () => renderTimeouts(),
  broadcast: async () => {},
  maintenance: loadMaintenance,
  sections: loadSections,
};

function setView(v) {
  watchReady();
  watchBadges();
  view = v;
  Object.keys(TITLES).forEach(k => ($("#v" + k[0].toUpperCase() + k.slice(1)).hidden = k !== v));
  document.querySelectorAll("[data-view]").forEach(b => b.classList.toggle("on", b.dataset.view === v));
  $("#viewTitle").textContent = TITLES[v];
  $("#addBtn").hidden = !(v === "hotels" || v === "foods" || v === "sections");
  $("#addBtn").textContent = v === "hotels" ? "+ Add hotel" : v === "sections" ? "+ Add section" : "+ Add item";
  scrollTo(0, 0);
  loaders[v]();
}

function setHtab(t) {
  htab = t;
  document.querySelectorAll("[data-htab]").forEach(b => b.classList.toggle("on", b.dataset.htab === t && b.closest("#hTabs")));
}

const STAMP = { accepted: "acceptedAt", preparing: "preparingAt", ready: "readyAt", out_for_delivery: "pickedUpAt", delivered: "deliveredAt" };

async function patchOrder(id, status) {
  const data = { status };
  if (status === "cancelled") {
    const r = (prompt("Reason for cancelling (e.g. Rider not available, Customer not reachable, Wrong address, Customer refused, Hotel issue):") || "").trim();
    if (!r) {
      lists.orders.redraw();
      if ($("#ordersModal").classList.contains("open")) renderModalOrders();
      return toast("Cancel reason is required");
    }
    data.cancelReason = r.slice(0, 200);
    data.cancelledBy = "admin";
  }
  if (STAMP[status]) data[STAMP[status]] = serverTimestamp();
if (status === "cancelled") data.cancelledAt = serverTimestamp();
else {
  const flow = ["placed", "accepted", "preparing", "ready", "out_for_delivery", "delivered"];
  const idx = flow.indexOf(status);
  flow.forEach((s, i) => { if (i > idx && STAMP[s]) data[STAMP[s]] = deleteField(); });
  if (idx < 5) data.arrivedAt = deleteField();
  if (idx < 5) Object.assign(data, { deliveredBy: deleteField(), deliveredByName: deleteField(), deliveredVia: deleteField(), deliveredByPhone: deleteField() });
  Object.assign(data, { cancelledAt: deleteField(), cancelReason: deleteField(), cancelledBy: deleteField() });
}
  if (status === "delivered") {
  const cur = [...lists.orders.items(), ...modalOrders].find(x => x.id === id);
  data.deliveredBy = cur?.riderId || "admin";
  data.deliveredByName = cur?.riderName || "Admin";
  data.deliveredVia = "admin";
}
  if (status === "preparing") data.prepExtensions = 0;
  try {
    await updateDoc(doc(db, "orders", id), data);
    toast("Order updated");
    if ($("#ordersModal").classList.contains("open")) {
      const o = modalOrders.find(x => x.id === id);
      if (o) o.status = status;
      renderModalOrders();
    }
    lists.orders.load(true);
    if (view === "dashboard") loadDash();
  } catch (e) { console.error(e); toast("Could not update order"); loaders[view](); }
}

async function editCharge(id) {
  const o = [...lists.orders.items(), ...modalOrders].find(x => x.id === id);
  if (!o) return;
  const input = prompt(`New delivery charge for #${id.slice(0, 6).toUpperCase()} (current ₹${o.deliveryCharge ?? 0}):`, o.deliveryCharge ?? 0);
  if (input === null) return;
  const charge = Number(input);
  if (!Number.isFinite(charge) || charge < 0) return toast("Enter a valid amount");
  const tipAmt = o.tip || 0;
  const base = o.subtotal ?? (o.total - (o.deliveryCharge || 0) - tipAmt);
  const data = { deliveryCharge: charge, total: base + charge + tipAmt };
  try {
    await updateDoc(doc(db, "orders", id), data);
    [lists.orders.items(), modalOrders].forEach(l => { const x = l.find(y => y.id === id); if (x) Object.assign(x, data); });
    lists.orders.redraw();
    if ($("#ordersModal").classList.contains("open")) renderModalOrders();
    toast("Delivery charge updated");

  } catch (e) { console.error(e); toast("Could not update charge"); }
}

async function delOrder(id) {
  if (!confirm("Delete this order permanently?")) return;
  if (!await sensitive("Deleting an order cannot be undone.")) return;
  try {
    await deleteDoc(doc(db, "orders", id));
    modalOrders = modalOrders.filter(o => o.id !== id);
    if ($("#ordersModal").classList.contains("open")) renderModalOrders();
    toast("Order deleted");
    loaders[view]();
  } catch (e) { console.error(e); toast("Could not delete order"); }
}

async function toggleApprove(id) {
  const h = hotels.get(id);
  if (!h) return;
  const v = !h.approved;
  try {
    await updateDoc(doc(db, "hotels", id), { approved: v });
    await syncApproved(id, v);
    h.approved = v;
    toast(v ? "Hotel approved" : "Hotel unapproved");
    loaders[view]();
  } catch (e) { console.error(e); toast("Could not update hotel"); }
}

async function syncApproved(id, val) {
  const snap = await getDocs(query(collection(db, "foods"), where("hotelId", "==", id)));
  for (let i = 0; i < snap.docs.length; i += 400) {
    const b = writeBatch(db);
    snap.docs.slice(i, i + 400).forEach(x => b.update(x.ref, { hotelApproved: val }));
    await b.commit();
  }
}

async function renameFoods(id, name) {
  const snap = await getDocs(query(collection(db, "foods"), where("hotelId", "==", id)));
  for (let i = 0; i < snap.docs.length; i += 400) {
    const b = writeBatch(db);
    snap.docs.slice(i, i + 400).forEach(x => b.update(x.ref, { hotelName: name }));
    await b.commit();
  }
}

async function delHotel(id) {
  const h = hotels.get(id);
  if (!h || !confirm(`Delete ${h.name} and all its menu items?`)) return;
  if (!await sensitive("This deletes the hotel and every item on its menu.")) return;
  try {
    const snap = await getDocs(query(collection(db, "foods"), where("hotelId", "==", id)));
    for (let i = 0; i < snap.docs.length; i += 400) {
      const b = writeBatch(db);
      snap.docs.slice(i, i + 400).forEach(x => b.delete(x.ref));
      await b.commit();
    }
    await deleteDoc(doc(db, "hotels", id));
    hotels.delete(id);
    await loadHotels();
    toast("Hotel deleted");
    loaders[view]();
  } catch (e) { console.error(e); toast("Could not delete hotel"); }
}

const MAP_DEFAULT = [11.9599668, 75.3629005];

let leafletReady = null;
const loadLeaflet = () => leafletReady || (leafletReady = new Promise((res, rej) => {
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css";
  document.head.appendChild(css);
  const js = document.createElement("script");
  js.src = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js";
  js.onload = res;
  js.onerror = () => { leafletReady = null; rej(new Error("leaflet")); };
  document.head.appendChild(js);
}));

let hMap = null, hPin = null;
const setPin = (lat, lng, pan) => {
  if (!hMap) return;
  $("#hLat").value = lat.toFixed(6);
  $("#hLng").value = lng.toFixed(6);
  if (!hPin) {
    hPin = L.marker([lat, lng], { draggable: true }).addTo(hMap);
    hPin.on("dragend", () => { const p = hPin.getLatLng(); setPin(p.lat, p.lng); });
  } else hPin.setLatLng([lat, lng]);
  if (pan) hMap.setView([lat, lng], 17);
};

async function initHotelMap() {
  try { await loadLeaflet(); } catch { return toast("Map failed to load"); }
  if (!hMap) {
    hMap = L.map("hMap").setView(MAP_DEFAULT, 13);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(hMap);
    hMap.on("click", e => setPin(e.latlng.lat, e.latlng.lng));
  }
  if (hPin) { hMap.removeLayer(hPin); hPin = null; }
  const lat = parseFloat($("#hLat").value), lng = parseFloat($("#hLng").value);
  if (Number.isFinite(lat) && Number.isFinite(lng)) setPin(lat, lng, true);
  else hMap.setView(MAP_DEFAULT, 13);
  setTimeout(() => hMap.invalidateSize(), 250);
}

const busy = (b, on) => { b.disabled = on; b.classList.toggle("loading", on); };

$("#hLocate").addEventListener("click", e => {
  const b = e.currentTarget;
  if (!navigator.geolocation) return toast("Location not supported");
  busy(b, true);
  navigator.geolocation.getCurrentPosition(
    p => { busy(b, false); setPin(p.coords.latitude, p.coords.longitude, true); },
        err => { busy(b, false); toast(err.code === 1 ? "Location blocked" : err.code === 2 ? "Location unavailable" : "Location timed out"); },
    { enableHighAccuracy: true, timeout: 10000 }
  );
});

$("#hGeo").addEventListener("click", async e => {
  const b = e.currentTarget;
  const q = [$("#hName").value, $("#hArea").value].map(s => s.trim()).filter(Boolean).join(", ");
  if (!q) return toast("Enter hotel name or area first");
  busy(b, true);
  try {
    const r = await fetch("https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=in&q=" + encodeURIComponent(q));
    const j = await r.json();
    if (!j.length) toast("Place not found. Tap the map instead");
    else setPin(+j[0].lat, +j[0].lon, true);
  } catch { toast("Could not get coordinates"); }
  busy(b, false);
});

["#hLat", "#hLng"].forEach(s => $(s).addEventListener("change", () => {
  const a = parseFloat($("#hLat").value), o = parseFloat($("#hLng").value);
  if (Number.isFinite(a) && Number.isFinite(o)) setPin(a, o, true);
}));

let editHotel = null;
function openHotel(h) {
  editHotel = h || null;
  $("#hTitle").textContent = h ? "Edit hotel" : "Add hotel";
  $("#hName").value = h?.name || "";
  $("#hCuisine").value = h?.cuisine || "";
  $("#hArea").value = h?.area || "";
  $("#hLat").value = h?.lat ?? h?.location?.lat ?? "";
  $("#hLng").value = h?.lng ?? h?.location?.lng ?? "";
  $("#hPhone").value = h?.phone || "";
  $("#hTime").value = h?.deliveryTime || "30–40 min";
  $("#hRating").value = h?.rating ?? "";
  $("#hOwner").value = h?.ownerUid || "";
  $("#hApproved").checked = h ? !!h.approved : true;
  $("#hOpen").checked = h ? h.isOpen !== false : true;
  hotelPic.set(h?.imageUrl);
  $("#hotelModal").classList.add("open");
  initHotelMap();
}

async function saveHotel() {
  const r = parseFloat($("#hRating").value);
    const latV = $("#hLat").value.trim(), lngV = $("#hLng").value.trim();
  const lat = latV === "" ? null : Number(latV);
  const lng = lngV === "" ? null : Number(lngV);
  if (lat === null || lng === null) return toast("Pick the hotel location on the map");
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return toast("Invalid location");
  const d = {
    name: $("#hName").value.trim(), cuisine: $("#hCuisine").value.trim(), area: $("#hArea").value.trim(),
     lat, lng,
    phone: $("#hPhone").value.trim(), deliveryTime: $("#hTime").value.trim(),
    rating: isNaN(r) ? null : r, ownerUid: $("#hOwner").value.trim(),
    approved: $("#hApproved").checked, isOpen: $("#hOpen").checked
  };
  if (!d.name) return toast("Name is required");
  const btn = $("#hSave");
  btn.classList.add("loading");
  btn.disabled = true;
  try {
        if (editHotel) {
      d.imageUrl = await hotelPic.upload("hotels", editHotel.id);
      await updateDoc(doc(db, "hotels", editHotel.id), d);
      if (!!editHotel.approved !== d.approved) await syncApproved(editHotel.id, d.approved);

      if (d.name !== editHotel.name) await renameFoods(editHotel.id, d.name);
    } else {
      const nref = doc(collection(db, "hotels"));
      d.imageUrl = await hotelPic.upload("hotels", nref.id);
      await setDoc(nref, { ...d, createdAt: serverTimestamp() });
    }
    $("#hotelModal").classList.remove("open");
    toast("Hotel saved");
    await loadHotels();
    loaders[view]();
  } catch (e) { console.error(e); toast("Could not save hotel"); }
  btn.classList.remove("loading");
  btn.disabled = false;
}

let editFood = null;
let veg = true;
const setVeg = v => { veg = v; document.querySelectorAll("[data-veg]").forEach(b => b.classList.toggle("on", (b.dataset.veg === "1") === v)); };

function openFood(f) {
  if (!hotels.size) return toast("Add a hotel first");
  editFood = f || null;
  $("#fTitle").textContent = f ? "Edit item" : "Add item";
  $("#fHotel").value = f?.hotelId || $("#fHotelF").value || [...hotels.keys()][0];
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

async function saveFood() {
  const price = Number($("#fPrice").value);
  const orig = Number($("#fOrig").value);
  const name = $("#fName").value.trim();
  const hid = $("#fHotel").value;
  if (!name) return toast("Enter item name");
  const variants = readVariants();
  if (variants === null) return toast("Fill every size name and price");
  if (variants.length === 1) return toast("Add at least 2 sizes, or turn sizes off");
  if (new Set(variants.map(v => v.name.toLowerCase())).size !== variants.length) return toast("Size names must be different");
  if (!variants.length && !(price > 0)) return toast("Enter a valid price");
  if (!hotels.has(hid)) return toast("Select a hotel");
  const d = {
    hotelId: hid, hotelName: hotels.get(hid).name, hotelApproved: hotels.get(hid).approved === true, name, description: $("#fDesc").value.trim(),
    price: variants.length ? Math.min(...variants.map(v => v.price)) : price,
    ...(variants.length || editFood?.variants?.length ? { variants } : {}),
    originalPrice: !variants.length && orig > price ? orig : null, category: $("#fCat").value, veg,
     inStock: $("#fStock").checked
  };
  const btn = $("#fSave");
  btn.classList.add("loading");
  btn.disabled = true;
  try {
    d.imageUrl = await foodPic.upload("foods", hid);
    if (editFood) await updateDoc(doc(db, "foods", editFood.id), d);
    else await addDoc(collection(db, "foods"), { ...d, createdAt: serverTimestamp() });
    $("#foodModal").classList.remove("open");
    toast("Item saved");
    loaders[view]();
  } catch (e) { console.error(e); toast("Could not save item"); }
  btn.classList.remove("loading");
  btn.disabled = false;
}

let editUser = null;
function openUser(u) {
  editUser = u;
  const me = u.id === session.user.uid;
  $("#uEmail").value = u.email || "";
  $("#uName").value = u.name || "";
  $("#uPhone").value = u.phone || "";
  $("#uPlace").value = u.place || "";
  $("#uAddress").value = u.address || "";
  $("#uRole").value = u.role || "user";
  $("#uBlocked").checked = !!u.blocked;
  $("#uRole").disabled = me;
  $("#uBlocked").disabled = me;
  $("#userModal").classList.add("open");
}

async function saveUser() {
  const d = {
    name: $("#uName").value.trim(), phone: $("#uPhone").value.trim(), place: $("#uPlace").value.trim(),
    address: $("#uAddress").value.trim(), role: $("#uRole").value, blocked: $("#uBlocked").checked
  };
  if (d.role !== editUser.role && !await sensitive("Changing a user's role changes what they can access.")) return;
  const btn = $("#uSave");
  btn.classList.add("loading");
  btn.disabled = true;
  try {
    await updateDoc(doc(db, "users", editUser.id), d);
    $("#userModal").classList.remove("open");
    toast("User saved");
    loaders[view]();
  } catch (e) { console.error(e); toast("Could not save user"); }
  btn.classList.remove("loading");
  btn.disabled = false;
}

async function blockUser(id) {
  const u = users.get(id);
  if (!u) return;
  try {
    await updateDoc(doc(db, "users", id), { blocked: !u.blocked });
    toast(u.blocked ? "User unblocked" : "User blocked");
    loaders[view]();
  } catch (e) { console.error(e); toast("Could not update user"); }
}


async function delUser(id) {
  const u = users.get(id);
  if (!u) return;
  if (!confirm(`Delete ${u.name || u.email || u.phone}?\n\nThey will be blocked and their profile data removed. You must also delete their login in Firebase Authentication. We'll remind you.`)) return;
  if (!await sensitive("This blocks the account and removes its profile data.")) return;
  try {
    await setDoc(doc(db, "deletedAccounts", id), {
  email: u.email || "", phone: u.phone || "", uid: id,
  name: u.name || "", role: u.role || "user",
  deletedAt: serverTimestamp(), deletedBy: session.user.email || ""
});
    await updateDoc(doc(db, "users", id), { blocked: true, deleted: true, phone: "", place: "", address: "" , fcmTokens: []});
    if (u.role === "rider") await deleteDoc(doc(db, "riders", id)).catch(() => {});
    showDeleted(u);
    refreshDelBadge();
    loaders[view]();
  } catch (e) { console.error(e); toast("Could not delete account"); }
}

function showDeleted(u) {
  const who = u.email || u.phone || u.id;
  $("#delText").innerHTML = `<b>${esc(u.name || who)}</b> is now blocked and removed from Gozzo.<br><br>One step left: the login still exists, so <b>${esc(who)}</b> can't register again yet. Delete it in Firebase Console → Authentication → Users (search by phone or UID), then tap <b>Done</b> in the Deleted tab.`;
  $("#delCopy").dataset.dcopy = who;
  $("#delModal").classList.add("open");
}

async function copyEmail(text) {
  try { await navigator.clipboard.writeText(text); toast("Copied"); }
  catch { toast("Could not copy"); }
}

async function refreshDelBadge() {
  try {
    const n = (await getCountFromServer(collection(db, "deletedAccounts"))).data().count;
    const b = $("#delBadge");
    b.hidden = !n;
    b.textContent = n;
  } catch (e) { console.error(e); }
}

async function loadDeleted() {
  try {
    const snap = await getDocs(query(collection(db, "deletedAccounts"), limit(200)));
    const list = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.deletedAt?.seconds || 9e9) - (a.deletedAt?.seconds || 9e9));
    $("#deletedList").innerHTML = list.length ? list.map(d => `
<div class="u">
  <div class="av">${esc((d.name || d.email || d.phone || "?")[0].toUpperCase())}</div>
  <div class="u-info"><b>${esc(d.name || "—")}</b><small>${esc(d.email || d.phone || d.uid || d.id)}</small><small>${esc(ROLE[d.role] || d.role)} · deleted ${esc(fmt(d.deletedAt) || "just now")} by ${esc(d.deletedBy || "admin")}</small></div>
  <span class="pill warn">Login still exists</span>
  <div class="acts"><button class="mini" data-dcopy="${esc(d.email || d.phone || d.uid || d.id)}">Copy</button><button class="mini ok" data-ddone="${esc(d.id)}">Done</button></div>
</div>`).join("") : '<div class="empty">Nothing waiting. All deleted accounts are fully removed.</div>';
  } catch (e) { console.error(e); toast("Could not load deleted accounts"); }
}

async function doneDeleted(id) {
  if (!confirm("Did you delete this email in Firebase Console → Authentication?\n\nOnly tap OK after it is removed there.")) return;
  try {
    await deleteDoc(doc(db, "deletedAccounts", id));
    await deleteDoc(doc(db, "users", id));
    toast("Fully deleted");
    refreshDelBadge();
    loaders.deleted();
  } catch (e) { console.error(e); toast("Could not finish"); }
}

function renderModalOrders() {
  $("#omBody").innerHTML = modalOrders.length ? modalOrders.map(orderCard).join("") : '<div class="empty"><b><img class="ico" src="/assets/icons/box.svg" alt="Orders"></b>No orders</div>';
}

async function showUserOrders(id) {
  const u = users.get(id);
  $("#omTitle").textContent = `Orders · ${u?.name || u?.email || u?.phone || ""}`;
  $("#omBody").innerHTML = '<div class="empty">Loading…</div>';
  $("#ordersModal").classList.add("open");
  try {
    const snap = await getDocs(query(collection(db, "orders"), where("userId", "==", id), limit(50)));
    modalOrders = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt?.seconds || 9e9) - (a.createdAt?.seconds || 9e9));
  } catch (e) { console.error(e); modalOrders = []; toast("Could not load orders"); }
  renderModalOrders();
}

document.addEventListener("click", async e => {
  const t = e.target;
  let b;
  if ((b = t.closest("[data-view]"))) return setView(b.dataset.view);
  if ((b = t.closest("[data-go]"))) {
    if (b.dataset.htab) setHtab(b.dataset.htab);
    return setView(b.dataset.go);
  }
  if ((b = t.closest("[data-close]"))) return $("#" + b.dataset.close).classList.remove("open");
  if ((b = t.closest("[data-htab]")) && b.closest("#hTabs")) { setHtab(b.dataset.htab); return loaders.hotels(); }
  if ((b = t.closest("[data-utab]"))) {
    utab = b.dataset.utab;
    document.querySelectorAll("[data-utab]").forEach(x => x.classList.toggle("on", x === b));
    return loaders.users();
  }
  if ((b = t.closest("[data-dcopy]"))) return copyEmail(b.dataset.dcopy);
  if ((b = t.closest("[data-ddone]"))) return doneDeleted(b.dataset.ddone);
  if ((b = t.closest("[data-rapp]"))) return toggleRider(b.dataset.rapp);
  if ((b = t.closest("[data-happ]"))) return toggleApprove(b.dataset.happ);
  if ((b = t.closest("[data-hedit]"))) return openHotel(hotels.get(b.dataset.hedit));
  if ((b = t.closest("[data-hdel]"))) return delHotel(b.dataset.hdel);
  if ((b = t.closest("[data-fedit]"))) return openFood(lists.foods.items().find(f => f.id === b.dataset.fedit));
  if ((b = t.closest("[data-fdel]"))) {
    if (!confirm("Delete this item?")) return;
    try { await deleteDoc(doc(db, "foods", b.dataset.fdel)); toast("Item deleted"); loaders.foods(); }
    catch (err) { console.error(err); toast("Could not delete item"); }
    return;
  }
    if ((b = t.closest("[data-tocancel]"))) {
    if (confirm("Cancel this order? The customer will see it as cancelled.")) patchOrder(b.dataset.tocancel, "cancelled");
    return;
  }
  if ((b = t.closest("[data-ocharge]"))) return editCharge(b.dataset.ocharge);
  if ((b = t.closest("[data-odel]"))) return delOrder(b.dataset.odel);
  if ((b = t.closest("[data-uedit]"))) return openUser(users.get(b.dataset.uedit));
  if ((b = t.closest("[data-ublock]"))) return blockUser(b.dataset.ublock);
  if ((b = t.closest("[data-udel]"))) return delUser(b.dataset.udel);
  if ((b = t.closest("[data-uorders]"))) return showUserOrders(b.dataset.uorders);
  if (t.classList.contains("modal-overlay") && t.id !== "pwModal") {
    if (["hotelModal", "foodModal", "userModal", "sectionModal"].includes(t.id) && !confirm("Discard changes?")) return;
    t.classList.remove("open");
  }
});

document.addEventListener("change", async e => {
  const t = e.target;
  if (t.dataset.status) return patchOrder(t.dataset.status, t.value);
  if (t.dataset.assign) { if (t.value) assignRider(t.dataset.assign, t.value); return; }
  if (t.dataset.stock) {
    try {
      await updateDoc(doc(db, "foods", t.dataset.stock), { inStock: t.checked });
      const f = lists.foods.items().find(x => x.id === t.dataset.stock);
      if (f) f.inStock = t.checked;
      lists.foods.redraw();
    } catch (err) { console.error(err); t.checked = !t.checked; toast("Could not update"); }
  }
});

["#oStatus", "#oHotel"].forEach(s => $(s).addEventListener("change", () => loaders.orders()));
["#fHotelF", "#fCatF", "#fStockF"].forEach(s => $(s).addEventListener("change", () => loaders.foods()));
$("#oRefresh").addEventListener("click", () => loaders.orders());
$("#oStatus").innerHTML += STATUSES.map(s => `<option value="${s}">${LABEL[s]}</option>`).join("");
$("#fCatF").innerHTML += CATS.map(c => `<option>${c}</option>`).join("");
$("#fCat").innerHTML = CATS.map(c => `<option>${c}</option>`).join("");
document.querySelectorAll("[data-veg]").forEach(b => b.addEventListener("click", () => setVeg(b.dataset.veg === "1")));
$("#addBtn").addEventListener("click", () => (view === "hotels" ? openHotel() : view === "sections" ? openSection() : openFood()));
$("#hSave").addEventListener("click", saveHotel);
$("#fSave").addEventListener("click", saveFood);
$("#uSave").addEventListener("click", saveUser);

let idle;
let lastBump = 0;
const bump = () => {
  clearTimeout(idle);
  idle = setTimeout(async () => {
    if (ringTimer) return bump();   // an order is waiting, stay signed in
    await disablePush();
    await logout();
    note("You have been automatically signed out after 2 days.");
  }, 2 * 24 * 60 * 60 * 1000);
};
["click", "keydown", "touchstart", "mousemove"].forEach(ev => addEventListener(ev, () => {
  if (!$("#dash").hidden && Date.now() - lastBump > 5000) { lastBump = Date.now(); bump(); }
}, { passive: true }));

$("#logoutBtn").addEventListener("click", async () => { await disablePush(); logout(); });

onSession(async s => {
  if (s.user) {
    remindPush();
    enablePush(s.user.uid);
    $("#login").hidden = true;
    $("#dash").hidden = false;
    $("#adminEmail").textContent = s.user.email;
    bump();
    await loadHotels();
    refreshDelBadge();
    setView("dashboard");
  } else {
    clearTimeout(idle);
    lastAuth = 0;
    readyUnsub?.();
    readyUnsub = null;
    badgeUnsubs.forEach(u => u());
    badgeUnsubs = [];
    stopRing();
    liveOrders = [];
    hotels.clear();
    users.clear();
    riders.clear();
    document.querySelectorAll(".modal-overlay").forEach(m => m.classList.remove("open"));
    $("#dash").hidden = true;
    $("#login").hidden = false;
  }
});


const searchTimers = {};

[
  ["#oSearch", "orders"],
  ["#hSearch", "hotels"],
  ["#fSearch", "foods"],
  ["#uSearch", "users"]
].forEach(([selector, name]) => {
  $(selector).addEventListener("input", () => {
    clearTimeout(searchTimers[name]);
    searchTimers[name] = setTimeout(() => lists[name].search(), 250);
  });
});

function remindPush() {
  if ("Notification" in window && Notification.permission === "denied")
    toast("Notifications are blocked. Enable them in Chrome site settings.");
}
