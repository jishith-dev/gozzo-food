import { db, app, SERVICE, PHONE, WHATSAPP } from "./firebase.js";
import {
  collection, doc, getDoc, getDocs, query, where, orderBy, limit, startAfter, addDoc, serverTimestamp, onSnapshot
} from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";
import { session, onSession, ready, openAuth, logout, saveProfile } from "./auth.js";
import { enablePush, enableGuestPush, disablePush } from "./push.js";

import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-functions.js";
const placeOrderFn = httpsCallable(getFunctions(app, "asia-south1"), "placeOrder");

if (window.Capacitor?.isNativePlatform?.()) { document.body.classList.add("app"); document.documentElement.classList.add("app"); }

(() => {
  const BOTTOM = 12;
  const HIDE_DAYS = 3;
  if (matchMedia("(display-mode: standalone)").matches || navigator.standalone) return;
  try { if (Date.now() - (+localStorage.getItem("gozzo_install_at") || 0) < HIDE_DAYS * 864e5) return; } catch { }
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
  const snooze = () => { try { localStorage.setItem("gozzo_install_at", Date.now()); } catch { } };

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

const $ = (s, r = document) => r.querySelector(s);
let pushAsked = false;
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const inr = n => "₹" + Number(n).toLocaleString("en-IN");

const HOTEL_PAGE = 6;
const FOOD_PAGE = 12;
const CATS = [["All", "all.svg"], ["Biryani", "biryani.svg"], ["Meals", "meals.svg"], ["North Indian", "northindian.svg"], ["South Indian", "dosa.svg"], ["Chinese", "chinese_food.svg"], ["Pizza", "pizza.svg"], ["Burger", "burger.svg"], ["Sandwich", "sandwich.svg"], ["Rolls & Wraps", "roll.svg"], ["Chicken", "chicken.svg"], ["Seafood", "seafood.svg"], ["Snacks", "snack.svg"], ["Bakery", "bakery.svg"], ["Desserts", "dessert.svg"], ["Ice Cream", "icecream.svg"], ["Juices", "juice.svg"], ["Drinks", "drinks.svg"]];

const media = o => o.imageUrl ? `<img src="${esc(o.imageUrl)}" alt="${esc(o.name)}" loading="lazy">` : `<span class="emo">${o.emoji ? esc(o.emoji) : '<img class="ico-thumbnail" src="/assets/icons/dining.svg" alt="">'}</span>`;

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove("show"), 2600);
}

function makeList({ col, size, grid, pagerEl, anchor, render, emptyText }) {
  const s = { filters: [], cursors: [null], page: 0, items: [], hasNext: false, loaded: false };
  let unsub = null;
  const skeleton = Array(Math.min(size, 6)).fill('<div class="sk"><div class="media"></div><div class="body"><i></i><i></i></div></div>').join("");
  const draw = () => {
    grid.innerHTML = s.items.length ? s.items.map(render).join("") : `<div class="empty"><b><img class="ico" src="/assets/icons/dining.svg" alt="meals"></b>${emptyText}</div>`;
    pagerEl.innerHTML = s.page || s.hasNext
      ? `<button data-d="-1" ${s.page ? "" : "disabled"} aria-label="Previous">‹</button><span>Page ${s.page + 1}</span><button data-d="1" ${s.hasNext ? "" : "disabled"} aria-label="Next">›</button>`
      : "";
  };
  const load = () => {
    unsub?.();
    s.loaded = false;
    grid.innerHTML = skeleton;
    const parts = [collection(db, col), ...s.filters.map(f => where(...f))];
    if (!s.filters.length) parts.push(orderBy("name"));
    if (s.cursors[s.page]) parts.push(startAfter(s.cursors[s.page]));
    parts.push(limit(size + 1));
    unsub = onSnapshot(query(...parts), snap => {
      s.hasNext = snap.docs.length > size;
      if (s.hasNext) s.cursors[s.page + 1] = snap.docs[size - 1];
      s.items = snap.docs.slice(0, size).map(d => ({ id: d.id, ...d.data() }));
      if (!s.items.length && s.page > 0) { s.page--; return load(); }
      s.loaded = true;
      draw();
    }, e => {
      console.error(e);
      toast("Could not load data");
      s.items = []; s.hasNext = false; s.loaded = true;
      draw();
    });
  };
  pagerEl.addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b || b.disabled) return;
    s.page += +b.dataset.d;
    load();
    anchor.scrollIntoView({ behavior: "smooth" });
  });
  return {
    items: () => s.items,
    redraw: () => { if (s.loaded) draw(); },
    load,
    reset(filters) { s.filters = filters; s.cursors = [null]; s.page = 0; load(); }
  };
}

const foods = new Map();
let cart = { hotelId: null, hotelName: "", items: {} };
try { cart = JSON.parse(localStorage.getItem("gozzo_cart")) || cart; } catch { }
const persist = () => { try { localStorage.setItem("gozzo_cart", JSON.stringify(cart)); } catch { } };

const hotelCard = h => `
<article class="hcard ${h.isOpen === false ? "closed" : ""}" data-hotel="${esc(h.id)}" data-name="${esc(h.name)}">
  <div class="media">${media(h)}${h.isOpen === false ? '<span class="tag">Closed</span>' : ""}</div>
  <div class="body">
    <h3>${esc(h.name)}</h3>
    <p>${esc(h.cuisine)}</p>
    <p>fssai: ${esc(h.fssai)}</p>
    <div class="meta"><span class="rate">${h.rating ? "★ " + esc(h.rating) : "New"}</span><span>${esc(h.deliveryTime || "30–40 min")}</span>${h.area ? `<span>${esc(h.area)}</span>` : ""}</div>
  </div>
</article>`;

const stepper = (id, q) => `<div class="step"><button data-dec="${esc(id)}" aria-label="Remove one">−</button><span>${q}</span><button data-add="${esc(id)}" aria-label="Add one">+</button></div>`;

const vars = f => (Array.isArray(f.variants) ? f.variants : []).filter(v => v && v.name && Number(v.price) > 0);

const foodCard = f => {
  foods.set(f.id, f);
  const vs = vars(f);
  const q = vs.length
    ? cartList().filter(i => (i.foodId || i.id) === f.id).reduce((a, i) => a + i.qty, 0)
    : (cart.items[f.id]?.qty || 0);
  const closed = closedIds.has(f.hotelId);
  const ok = f.inStock !== false && !closed;
  const off = !vs.length && f.originalPrice > f.price;
  return `
<article class="fcard ${ok ? "" : "out"}" data-food="${esc(f.id)}" style="cursor:pointer">
  <div class="media">${media(f)}${off ? `<span class="tag sale">${Math.round(100 - f.price / f.originalPrice * 100)}% off</span>` : ""}</div>
  <div class="body">
    <div class="row"><span class="veg ${f.veg === false ? "nv" : ""}"></span><h3>${esc(f.name)}</h3></div>
    <p class="by">${esc(f.hotelName)}</p>
    <p class="desc">${esc(f.description) || ""}</p>
    <div class="foot">
      <div class="price">${vs.length ? `<small class="from">from</small> ${inr(Math.min(...vs.map(v => +v.price)))}` : inr(f.price)}${off ? `<s>${inr(f.originalPrice)}</s>` : ""}</div>
      ${!ok ? `<span class="oos">${closed ? "Hotel closed" : "Sold out"}</span>` : vs.length ? `<button class="add" data-pick="${esc(f.id)}">Add${q ? " · " + q : ""}</button>` : q ? stepper(f.id, q) : `<button class="add" data-add="${esc(f.id)}">Add</button>`}
    </div>
  </div>
</article>`;
};

const hotelList = makeList({ col: "hotels", size: HOTEL_PAGE, grid: $("#hotelGrid"), pagerEl: $("#hotelPager"), anchor: $("#hotels"), render: hotelCard, emptyText: "No hotels available yet" });
const foodList = makeList({ col: "foods", size: FOOD_PAGE, grid: $("#foodGrid"), pagerEl: $("#foodPager"), anchor: $("#menu"), render: foodCard, emptyText: "Nothing found for these filters" });

const filt = { hotel: null, hotelName: "", cat: "All", veg: false };

let closedIds = new Set();
const loadClosed = () => getDocs(query(collection(db, "hotels"), where("approved", "==", true), where("isOpen", "==", false)))
  .then(s => { closedIds = new Set(s.docs.map(d => d.id)); })
  .catch(() => { });

onSnapshot(query(collection(db, "hotels"), where("approved", "==", true), where("isOpen", "==", false)), s => {
  closedIds = new Set(s.docs.map(d => d.id));
  foodList.redraw();
}, e => console.error(e));

const searchInput = $("#searchInput");
const searchClear = $("#searchClear");
const searchHint = $("#searchHint");
const searchResults = $("#searchResults");
const searchHotelGrid = $("#searchHotelGrid");
const searchFoodGrid = $("#searchFoodGrid");

let searchCache = null;
let searchRequest = null;
let searchTimer;
let searchVersion = 0;

const normalize = value => String(value ?? "").toLowerCase().trim();

let searchAt = 0;
async function getSearchData() {
  if (searchCache && Date.now() - searchAt < 30000) return searchCache;

  if (searchRequest) return searchRequest;

  searchRequest = Promise.all([
    getDocs(query(
      collection(db, "hotels"),
      where("approved", "==", true)
    )),
    getDocs(query(
      collection(db, "foods"),
      where("hotelApproved", "==", true)
    ))
  ]).then(([hotelsSnap, foodsSnap]) => {
    searchAt = Date.now();
    searchCache = {
      hotels: hotelsSnap.docs.map(d => ({ id: d.id, ...d.data() })),
      foods: foodsSnap.docs.map(d => ({ id: d.id, ...d.data() }))
    };
    return searchCache;
  }).finally(() => {
    searchRequest = null;
  });

  return searchRequest;
}

function showSearchEmpty(grid, message) {
  grid.innerHTML = `<div class="search-empty">${esc(message)}</div>`;
}

async function runSearch() {
  const version = ++searchVersion;
  const term = normalize(searchInput.value);

  searchClear.hidden = !term;
  document.body.classList.toggle("searching", !!term);
  searchResults.hidden = !term;

  if (!term) {
    searchHint.textContent = "Try “Biryani”, “Pizza” or a hotel name.";
    searchHotelGrid.innerHTML = "";
    searchFoodGrid.innerHTML = "";
    return;
  }

  searchHint.textContent = "Searching hotels and foods...";
  searchHotelGrid.innerHTML = "";
  searchFoodGrid.innerHTML = "";

  showSearchEmpty(searchHotelGrid, "Searching...");
  showSearchEmpty(searchFoodGrid, "Searching...");

  try {
    const data = await getSearchData();
    if (version !== searchVersion) return;

    const matches = value => normalize(value).includes(term);

    const hotels = data.hotels.filter(h =>
      matches(h.name) ||
      matches(h.cuisine) ||
      matches(h.area)
    );

    const foodsFound = data.foods.filter(f =>
      matches(f.name) ||
      matches(f.description) ||
      matches(f.category) ||
      matches(f.hotelName)
    );

    $("#searchHotelCount").textContent =
      `${hotels.length} ${hotels.length === 1 ? "result" : "results"}`;

    $("#searchFoodCount").textContent =
      `${foodsFound.length} ${foodsFound.length === 1 ? "result" : "results"}`;

    searchHotelGrid.innerHTML = hotels.length
      ? hotels.map(hotelCard).join("")
      : '<div class="search-empty">No matching hotels found.</div>';

    searchFoodGrid.innerHTML = foodsFound.length
      ? foodsFound.map(foodCard).join("")
      : '<div class="search-empty">No matching foods found.</div>';

    searchHint.textContent = hotels.length || foodsFound.length
      ? `Results for "${term}"`
      : `No results found for "${term}". Try another name or dish.`;
  } catch (e) {
    console.error(e);

    if (version !== searchVersion) return;

    showSearchEmpty(searchHotelGrid, "Could not load hotels.");
    showSearchEmpty(searchFoodGrid, "Could not load foods.");
    searchHint.textContent = "Search failed. Please try again.";
  }
}

searchInput.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runSearch, 250);
});

searchClear.addEventListener("click", () => {
  searchInput.value = "";
  clearTimeout(searchTimer);
  runSearch();
  searchInput.focus();
});

searchInput.addEventListener("keydown", e => {
  if (e.key === "Escape") {
    searchInput.value = "";
    clearTimeout(searchTimer);
    runSearch();
  }
});

function applyFilters() {
  const f = [["hotelApproved", "==", true]];
  if (filt.hotel) f.push(["hotelId", "==", filt.hotel]);

  if (filt.cat !== "All") f.push(["category", "==", filt.cat]);
  if (filt.veg) f.push(["veg", "==", true]);
  $("#menuTitle").textContent = filt.hotelName || "What are you craving?";
  const chip = $("#hotelChip");
  chip.hidden = !filt.hotel;
  chip.textContent = "Clear hotel ✕";
  $("#cats").innerHTML = CATS.map(([c, f]) => `<button data-cat="${c}" class="${c === filt.cat ? "on" : ""}"><img class="ico" src="assets/icons/${f}" alt="">${c}</button>`).join("");
  $("#vegBtn").classList.toggle("on", filt.veg);
  return loadClosed().then(() => foodList.reset(f));
}

function change(id, d) {
  let it = cart.items[id];
  if (!it) {
    const k = id.indexOf("::");
    const fid = k < 0 ? id : id.slice(0, k);
    const variant = k < 0 ? "" : id.slice(k + 2);
    const f = foods.get(fid);
    if (!f || d < 0) return;
    let price = f.price;
    if (variant) {
      const v = vars(f).find(x => x.name === variant);
      if (!v) return;
      price = +v.price;
    }
    if (closedIds.has(f.hotelId)) return toast("This hotel is closed right now");
    const has = Object.keys(cart.items).length;
    if (has && cart.hotelId !== f.hotelId) {
      if (!confirm(`Your cart has items from ${cart.hotelName}. Start a new cart with ${f.hotelName}?`)) return;
      cart = { hotelId: null, hotelName: "", items: {} };
    }
    if (Object.keys(cart.items).length >= 10) return toast("You can add up to 10 different items per order");
    cart.hotelId = f.hotelId;
    cart.hotelName = f.hotelName;
    it = cart.items[id] = { id, foodId: fid, variant, name: variant ? `${f.name} (${variant})` : f.name, price, qty: 0, imageUrl: f.imageUrl || "", emoji: f.emoji || "" };
  }
  it.qty += d;
  if (it.qty <= 0) delete cart.items[id];
  if (!Object.keys(cart.items).length) cart = { hotelId: null, hotelName: "", items: {} };
  persist();
  foodList.redraw();
  if ($("#varOverlay").classList.contains("open")) renderPicker();
  renderCart(d > 0);
  if (fd.classList.contains("open")) renderFood();
  if (cart.hotelId && deliveryQuote.hotelId !== cart.hotelId) refreshQuote();
}

const cartList = () => Object.values(cart.items);
const cartTotal = () => cartList().reduce((a, i) => a + i.price * i.qty, 0);


const DELIVERY_FALLBACK = 35;
const OVER_RANGE_CHARGE = 69;
const TIERS = [[1, 15], [3, 35], [6, 59]];
const chargeFor = km => (TIERS.find(([max]) => km <= max) || [])[1] ?? OVER_RANGE_CHARGE;

let deliveryQuote = {
  hotelId: null,
  charge: DELIVERY_FALLBACK,
  distanceKm: null
};

function getCoordinates(data) {
  // Supports common coordinate fields used in Firestore.
  const candidates = [
    data,
    data?.location,
    data?.coordinates,
    data?.geo,
    data?.position
  ];

  for (const p of candidates) {
    if (!p) continue;

    const lat = Number(p.lat ?? p.latitude);
    const lng = Number(p.lng ?? p.lon ?? p.longitude);

    if (
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 && lat <= 90 &&
      lng >= -180 && lng <= 180 &&
      (p.lat != null || p.latitude != null) &&
      (p.lng != null || p.lon != null || p.longitude != null)
    ) {
      return { lat, lng };
    }
  }

  return null;
}

async function roadKm(a, b, c, d) {
  try {
    const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${b},${a};${d},${c}?overview=false`, { signal: AbortSignal.timeout(4000) });
    const m = (await r.json()).routes?.[0]?.distance;
    if (m > 0) return m / 1000;
  } catch { }
  return distKm(a, b, c, d) * 1.3;
}

async function calculateDeliveryQuote() {
  const quote = {
    hotelId: cart.hotelId,
    charge: DELIVERY_FALLBACK,
    distanceKm: null
  };

  if (!cart.hotelId) return quote;

  try {
    const snap = await getDoc(doc(db, "hotels", cart.hotelId));
    if (!snap.exists()) return quote;

    const hotel = snap.data();
    const hotelCoords = getCoordinates(hotel);

    if (
      !hotelCoords ||
      !Number.isFinite(geo.lat) ||
      !Number.isFinite(geo.lng)
    ) {
      return quote;
    }

    const km = await roadKm(hotelCoords.lat, hotelCoords.lng, geo.lat, geo.lng);

    quote.distanceKm = +km.toFixed(2);
    quote.charge = chargeFor(km);

    return quote;
  } catch (e) {
    console.error("Delivery charge calculation failed:", e);
    return quote;
  }
}

// Draws the order summary box in the checkout popup
let tip = 0;
let tipCustomOn = false;
const TIP_MAX = 500;

function renderSummary() {
  const subtotal = cartTotal();
  const q = deliveryQuote;
  $("#coSummary").innerHTML =
    cartList().map(i =>
      `<div><span>${esc(i.name)} × ${i.qty}</span><span>${inr(i.price * i.qty)}</span></div>`
    ).join("")
    + `<div><span>Item subtotal</span><span>${inr(subtotal)}</span></div>`
    + `<div><span>Delivery charge</span><span>${q.firstFree ? "FREE (first order)" : q.charge === 0 ? "FREE" : inr(q.charge)}</span></div>`
    + (tip ? `<div><span>Tip</span><span>${inr(tip)}</span></div>` : "")
    + `<div class="t"><span>Total · ${esc(cart.hotelName)}</span><strong>${inr(subtotal + q.charge + tip)}</strong></div>`;
  if (q.charge >= OVER_RANGE_CHARGE) {
    $("#coSummary").insertAdjacentHTML("beforeend", `<p class="far-note">~${q.distanceKm?.toFixed(1) ?? "?"} km away (approx). Delivery not guaranteed. We'll call you to confirm, and the delivery charge may be adjusted.</p>`);
  }
}

const tipChips = $("#tipChips");
const tipCustom = $("#tipCustom");

function drawTip() {
  tipChips.querySelectorAll("button").forEach(b => {
    const custom = b.dataset.tip === "custom";
    b.classList.toggle("on", custom ? tipCustomOn : !tipCustomOn && +b.dataset.tip === tip);
  });
  tipCustom.hidden = !tipCustomOn;
}

function resetTip() {
  tip = 0;
  tipCustomOn = false;
  tipCustom.value = "";
  drawTip();
}

tipChips.addEventListener("click", e => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.tip === "custom") {
    tipCustomOn = !tipCustomOn;
    tip = 0;
    tipCustom.value = "";
  } else {
    const n = +b.dataset.tip;
    tipCustomOn = false;
    tipCustom.value = "";
    tip = tip === n ? 0 : n;
  }
  drawTip();
  renderSummary();
  if (tipCustomOn) tipCustom.focus();
});

tipCustom.addEventListener("input", () => {
  tip = Math.min(TIP_MAX, Math.max(0, Math.floor(+tipCustom.value || 0)));
  if (+tipCustom.value > TIP_MAX) tipCustom.value = TIP_MAX;
  renderSummary();
});

let noFree = false;
async function isFirstOrder() {
  if (!session.user || noFree) return false;
  try {
    const s = await getDocs(query(collection(db, "orders"), where("userId", "==", session.user.uid), limit(30)));
    return s.docs.every(d => d.data().status === "cancelled");
  } catch { return false; }
}

async function refreshQuote(forceLocate = false) {
  if (forceLocate || !Number.isFinite(geo.lat) || !Number.isFinite(geo.lng)) await locate(forceLocate);
  const [q, first] = await Promise.all([calculateDeliveryQuote(), isFirstOrder()]);
  q.firstFree = first && q.distanceKm != null && q.charge > 0 && q.charge < OVER_RANGE_CHARGE;
  if (q.firstFree) q.charge = 0;
  deliveryQuote = q;
  renderSummary();
  renderCart();
}


function renderCart(pop) {
  const list = cartList();
  const n = list.reduce((a, i) => a + i.qty, 0);
  const c = $("#cartCount");
  c.textContent = n;
  $("#fabCartCount").textContent = n;
  $("#cartBar").hidden = !n;
  document.body.classList.toggle("has-cart", n > 0);
  $("#cbCount").textContent = n + (n === 1 ? " item" : " items");
  $("#cbTotal").textContent = inr(cartTotal());
  if (pop) { c.classList.remove("pop"); void c.offsetWidth; c.classList.add("pop"); }
  $("#cartHotel").textContent = cart.hotelName;
  $("#drawerFoot").hidden = !list.length;
  const q = deliveryQuote;
  $("#cartDelLabel").textContent = "Delivery charge";
  const known = q.distanceKm != null && geo.src === "pin";
  $("#cartDel").textContent = !known ? "Calculated at checkout" : q.firstFree ? "FREE (first order)" : q.charge === 0 ? "FREE" : inr(q.charge);
  $("#cartTotal").textContent = inr(cartTotal() + (known ? q.charge : 0));
  $("#drawerBody").innerHTML = list.length ? list.map(i => `
    <div class="ci">
      <div class="th">${media(i)}</div>
      <div class="info"><b>${esc(i.name)}</b><span>${inr(i.price)} × ${i.qty} = ${inr(i.price * i.qty)}</span></div>
      ${stepper(i.id, i.qty)}
    </div>`).join("") : '<div class="cart-empty"><b><img class="ico" src="/assets/icons/cart.svg" alt="cart"></b>Your cart is empty.<br>Add something tasty!</div>';
}

/* re-check cart lines against live food data (sizes/prices may have changed) */
async function syncCart() {
  const ids = [...new Set(cartList().map(i => i.foodId || i.id))];
  let changed = false;
  await Promise.all(ids.map(async fid => {
    let f;
    try { const s = await getDoc(doc(db, "foods", fid)); f = s.exists() ? s.data() : null; } catch { return; }
    const vs = f ? vars(f) : [];
    for (const [key, it] of Object.entries(cart.items)) {
      if ((it.foodId || it.id) !== fid) continue;
      const v = it.variant ? vs.find(x => x.name === it.variant) : null;
      if (!f || (it.variant && !v) || (!it.variant && vs.length)) { delete cart.items[key]; changed = true; continue; }
      const p = it.variant ? +v.price : f.price;
      if (p !== it.price) { it.price = p; changed = true; }
    }
  }));
  if (changed) {
    if (!cartList().length) cart = { hotelId: null, hotelName: "", items: {} };
    persist();
    foodList.redraw();
    renderCart();
  }
  return changed;
}

const openCart = () => {
  $("#overlay").classList.add("open");
  $("#drawer").classList.add("open");
  if (cartList().length) { refreshQuote(); syncCart().then(c => c && toast("Some items in your cart changed")); }
};
const closeCart = () => { $("#overlay").classList.remove("open"); $("#drawer").classList.remove("open"); };

const withTimeout = (p, ms) => Promise.race([p, new Promise(r => setTimeout(r, ms))]);

function pickLocation() {
  return new Promise(res => {
    const ok = $("#mapOk"), close = $("#mapClose"), ov = $("#mapOverlay");
    const finish = v => {
      ok.removeEventListener("click", onOk);
      close.removeEventListener("click", onX);
      ov.removeEventListener("click", onOv);
      res(v);
    };
    const onOk = () => { if (geo.src === "pin" && !ov.classList.contains("open")) finish(true); };
    const onX = () => finish(false);
    const onOv = e => { if (e.target.id === "mapOverlay") finish(false); };
    ok.addEventListener("click", onOk);
    close.addEventListener("click", onX);
    ov.addEventListener("click", onOv);
    openMap();
  });
}

async function checkout() {
  const btn = $("#checkoutBtn");
  if (btn.disabled) return;
  const label = btn.textContent;
  btn.disabled = true;
  btn.classList.add("loading");
  btn.textContent = "Getting location…";
  if (await syncCart()) {
    btn.disabled = false;
    btn.classList.remove("loading");
    btn.textContent = label;
    return toast("Some items in your cart changed. Please check your cart.");
  }
  try {
    await loadClosed();
    if (closedIds.has(cart.hotelId)) return toast(`${cart.hotelName} is closed right now`);

    if (!session.user && !session.guest) {
      closeCart();
      if (!await openAuth()) return;
      toast("Getting your location…");
    }

    const p = session.user ? session.profile || {} : {};
    $("#cName").value = p.name || "";
    const verifiedPhone = session.user?.phoneNumber || "";
    $("#cPhone").value = verifiedPhone || p.phone || "";
    $("#cPhone").readOnly = !!verifiedPhone;
    $("#cPlace").value = p.place || "";
    $("#cAddress").value = p.address || "";
    $("#cNote").value = "";
    resetTip();
    $("#coHint").textContent = session.user
      ? (p.phone && p.address ? "Your saved details are filled in. Edit if needed." : "Fill this once. We'll remember it for next time.")
      : "Ordering as guest. Sign in to save your details for next time.";

     if (geo.src !== "pin") {
  closeCart();
  toast("Confirm your delivery location on the map");
  if (!await pickLocation()) return;
}

    await withTimeout(refreshQuote(), 6000);
    renderSummary();

    geo.confirmed = false;
    $("#geoWarn").hidden = true;
    renderGeo();
    $("#coForm").hidden = false;
    $("#coDone").hidden = true;
    closeCart();
    $("#coOverlay").classList.add("open");
  } finally {
    btn.disabled = false;
    btn.classList.remove("loading");
    btn.textContent = label;
  }
}

async function placeOrder() {
  const btn = $("#placeBtn");
  if (btn.disabled) return;
  btn.classList.add("loading");
  btn.disabled = true;
  try { await placeOrderInner(); }
  finally {
    btn.classList.remove("loading");
    btn.disabled = false;
  }
}

async function placeOrderInner() {
  await loadClosed();
  if (closedIds.has(cart.hotelId)) return toast(`${cart.hotelName} is closed right now`);
  const v = id => $(id).value.trim();
  const d = { name: v("#cName"), phone: v("#cPhone"), place: v("#cPlace"), address: v("#cAddress"), note: v("#cNote") };
  if (!d.name || !d.place || !d.address) return toast("Please fill name, place and address");
  if (!/^\+?[\d\s-]{10,15}$/.test(d.phone)) return toast("Enter a valid phone number");
  const list = cartList();
  if (!list.length) return toast("Your cart is empty");

  if (geo.status === "idle") await locate();
  if (geo.lat == null) return toast("Please pin your location on the map");
  if (geo.status === "out") return toast(`Sorry, we deliver only within ${SERVICE.radiusKm} km of ${SERVICE.name}`);

  const subtotal = cartTotal();
  const total = subtotal + deliveryQuote.charge;
  const km = geo.km == null ? null : +geo.km.toFixed(1);
  try {
    const res = await placeOrderFn({
      ...d,
      hotelId: cart.hotelId,
      items: list.map(i => ({ id: i.foodId || i.id, qty: i.qty, ...(i.variant ? { variant: i.variant } : {}) })),
      tip,
      deliveryCharge: deliveryQuote.charge,
      deliveryDistanceKm: deliveryQuote.distanceKm,
      location: { status: geo.status, distanceKm: km, lat: geo.lat, lng: geo.lng, confirmed: geo.confirmed }
    });
    const ref = { id: res.data.id };
    rememberOrder(ref.id);
    if (session.user) saveProfile({ name: d.name, phone: d.phone, place: d.place, address: d.address }).catch(() => { });
    if (session.user) enablePush(session.user.uid);
    const hotel = cart.hotelName;
    cart = { hotelId: null, hotelName: "", items: {} };
    persist();
    deliveryQuote = { hotelId: null, charge: DELIVERY_FALLBACK, distanceKm: null };
    foodList.redraw();
    renderCart();
    $("#doneMsg").innerHTML = `Order <b>#${ref.id.slice(0, 6).toUpperCase()}</b> is confirmed with ${esc(hotel)}.<br>Keep cash ready. We'll call you if anything changes.`;
    $("#coForm").hidden = true;
    $("#coDone").hidden = false;
  } catch (e) {
    console.error(e);
    const show = ["functions/invalid-argument", "functions/failed-precondition", "functions/permission-denied"];
    toast(show.includes(e.code) ? e.message : "Could not place order. Please try again");
    if (e.code === "functions/failed-precondition") {
      if (e.details?.offerUsed) noFree = true;
      refreshQuote();
    }
  }
}

const geo = { status: "idle", km: null, lat: null, lng: null, confirmed: false, src: null };
const rad = x => x * Math.PI / 180;
const distKm = (a, b, c, d) => {
  const h = Math.sin(rad(c - a) / 2) ** 2 + Math.cos(rad(a)) * Math.cos(rad(c)) * Math.sin(rad(d - b) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};

const LOC_KEY = "gozzo_loc";
const savedLoc = () => { try { return JSON.parse(localStorage.getItem(LOC_KEY)); } catch { return null; } };

function setPoint(lat, lng, src) {
  geo.lat = lat; geo.lng = lng; geo.src = src;
  geo.km = distKm(SERVICE.lat, SERVICE.lng, lat, lng);
  geo.status = geo.km <= SERVICE.radiusKm ? "in" : "out";
}

const s0 = savedLoc();
if (s0 && Number.isFinite(s0.lat) && Number.isFinite(s0.lng)) setPoint(s0.lat, s0.lng, "pin");

function renderGeo() {
  const m = {
    idle: `Delivery area: within ${SERVICE.radiusKm} km of ${SERVICE.name}.`,
    in: `<img class="ico" src="/assets/icons/done.svg" alt="done" > You're ${geo.km?.toFixed(0)} km away. We deliver to your location.`,
    out: `<img class="ico" src="/assets/icons/warning.svg" alt="warning" > You're ${geo.km?.toFixed(0)} km away, outside our ${SERVICE.radiusKm} km area.`,
    denied: "Location not available. We'll confirm your area by phone."
  };
  $("#geoText").innerHTML = m[geo.status];
  $("#geoBox").className = "geo " + geo.status;
}

function geoReset() {
  Object.assign(geo, { status: "idle", km: null, lat: null, lng: null, confirmed: false, src: null });
  $("#geoWarn").hidden = true;
  renderGeo();
}

function getPos(o) {
  return new Promise((ok, no) => navigator.geolocation.getCurrentPosition(ok, no, o));
}

async function locate(force = false) {
  if (!force && geo.src === "pin") return;
  if (!navigator.geolocation) { if (geo.src !== "pin") geo.status = "denied"; renderGeo(); return; }
  let p;
  try {
    p = await getPos({ enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 });
  } catch {
    try {
      p = await getPos({ enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
    } catch {
      if (geo.src !== "pin") geo.status = "denied";
      renderGeo();
      return;
    }
  }
  if (force) { try { localStorage.removeItem(LOC_KEY); } catch { } renderLoc(); }
  setPoint(p.coords.latitude, p.coords.longitude, "gps");
  renderGeo();
}

const STEPS = [["placed", "Placed"], ["accepted", "Accepted"], ["preparing", "Preparing"], ["ready", "Ready"], ["out_for_delivery", "On the way"], ["delivered", "Delivered"]];

const myOrders = () => { try { return JSON.parse(localStorage.getItem("gozzo_orders")) || []; } catch { return []; } };
const rememberOrder = id => { try { localStorage.setItem("gozzo_orders", JSON.stringify([id, ...myOrders()].slice(0, 20))); } catch { } };

function trackCard(o) {
  const i = STEPS.findIndex(s => s[0] === o.status);
  const bad = o.status === "cancelled";
  const when = o.createdAt?.toDate?.().toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) || "Just now";
  return `
<div class="to">
  <div class="to-head">
    <b>#${esc(o.id.slice(0, 6).toUpperCase())}</b>
    <span class="pill ${bad ? "bad" : `status-${esc(o.status)}`}">${bad ? "Cancelled" : esc(STEPS[i]?.[1] || o.status)}</span>
  </div>
  <p class="to-sub">${esc(o.hotelName)} · ${esc(when)}</p>
  <p class="to-items">${(o.items || []).map(x => `${esc(x.name)} × ${x.qty}`).join(", ")}</p>
    ${bad ? `<p class="to-reason"><b>${o.cancelledBy === "admin" ? "Cancelled by Gozzo" : o.cancelledBy === "hotel" ? "Cancelled by " + esc(o.hotelName) : "Cancelled"}</b>${o.cancelReason ? `<br>Reason: ${esc(o.cancelReason)}` : ""}</p>` : ""}
  ${bad ? "" : `<div class="bar">${STEPS.map((s, k) => `<i class="${k <= i ? "on" : ""}"></i>`).join("")}</div>`}
  <div class="to-foot"><span>Cash on delivery   </span><strong>${inr(o.total)}</strong></div>
</div>
<hr class="to-divider">`;
}

async function loadTrack() {
  const body = $("#trBody");
  body.innerHTML = '<p class="sub">Loading…</p>';
  let orders = [];
  try {
    if (session.user) {
      const snap = await getDocs(query(collection(db, "orders"), where("userId", "==", session.user.uid), limit(30)));
      orders = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    } else {
      const snaps = await Promise.all(myOrders().map(id => getDoc(doc(db, "orders", id)).catch(() => null)));
      orders = snaps.filter(s => s && s.exists()).map(s => ({ id: s.id, ...s.data() }));
    }
  } catch (e) {
    console.error(e);
    body.innerHTML = '<p class="sub">Could not load orders. Try again.</p>';
    return;
  }
  orders.sort((a, b) => (b.createdAt?.seconds || 9e9) - (a.createdAt?.seconds || 9e9));
  body.innerHTML = orders.length
    ? orders.map(trackCard).join("") + (session.user ? "" : '<p class="sub">Showing guest orders from this device. Sign in to keep all your orders in one place.</p>')
    : `<div class="empty-t"><b><img class="ico-lg" src="/assets/icons/box.svg" alt="box"></b>No orders yet.${session.user ? "" : "<br>Orders you place as a guest on this device appear here."}</div>`;
}

function openTrack() {
  $("#trOverlay").classList.add("open");
  loadTrack();
}

function renderAccount() {
  const btn = $("#acctBtn");
  const menu = $("#acctMenu");
  if (session.user) {
    const name = session.profile?.name || "";
    btn.textContent = name ? "Hi, " + name.split(" ")[0] : "Account";
    menu.innerHTML = `<b>${esc(name || "Your account")}</b><small>${esc(session.user.phoneNumber || "")}</small><button data-act="logout">Sign out</button>`;
  } else if (session.guest) {
    btn.textContent = "Guest";
    menu.innerHTML = `<b>Browsing as guest</b><small>Sign in to save your details</small><button data-act="signin">Sign in / Sign up</button>`;
  } else {
    btn.textContent = "Sign in";
    menu.innerHTML = "";
  }
}

onSnapshot(query(collection(db, "sections"), where("active", "==", true)), snap => {
  const secs = snap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .map(s => ({ ...s, items: (Array.isArray(s.items) ? s.items : []).filter(i => i && i.imageUrl) }))
    .filter(s => s.items.length)
    .sort((a, b) => (a.order || 0) - (b.order || 0));
   $("#promoBox").innerHTML = secs.map(s => {
    const layout = ["banner", "mosaic"].includes(s.layout) ? s.layout : "row";
    const items = layout === "mosaic" ? s.items.slice(0, 5) : s.items;
    return `
<div class="promo-sec">
  ${s.heading ? `<div class="head"><div><h2>${esc(s.heading)}</h2></div></div>` : ""}
  <div class="promo-${layout}">${items.map(i => `<div class="promo-card"${i.hotelId ? ` data-hotel="${esc(i.hotelId)}"` : ""}><img src="${esc(i.imageUrl)}" alt="${esc(i.title || s.heading)}" loading="lazy">${i.title ? `<span>${esc(i.title)}</span>` : ""}</div>`).join("")}</div>
</div>`;
  }).join("");
  $("#promo").hidden = !secs.length;
}, e => console.error(e));

let pickId = null;

function renderPicker() {
  const f = foods.get(pickId);
  if (!f) return;
  $("#varTitle").textContent = f.name;
  $("#varBy").textContent = f.hotelName || "";
  $("#varList").innerHTML = vars(f).map(v => {
    const key = `${f.id}::${v.name}`;
    const q = cart.items[key]?.qty || 0;
    return `<div class="vrow"><div><b>${esc(v.name)}</b><small class="vp">${inr(v.price)}</small></div>${q ? stepper(key, q) : `<button class="add" data-add="${esc(key)}">Add</button>`}</div>`;
  }).join("");
}

function openPicker(id) {
  const f = foods.get(id);
  if (!f) return;
  if (closedIds.has(f.hotelId)) return toast("This hotel is closed right now");
  pickId = id;
  renderPicker();
  $("#varOverlay").classList.add("open");
}

const closePicker = () => $("#varOverlay").classList.remove("open");
$("#varClose").addEventListener("click", closePicker);
$("#varDone").addEventListener("click", closePicker);
$("#varOverlay").addEventListener("click", e => { if (e.target.id === "varOverlay") closePicker(); });

let leafletReady = null;
const loadLeaflet = () => leafletReady || (leafletReady = new Promise((res, rej) => {
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css";
  document.head.appendChild(css);
  const js = document.createElement("script");
  js.src = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js";
  js.onload = () => res(window.L);
  js.onerror = () => { leafletReady = null; rej(new Error("leaflet")); };
  document.head.appendChild(js);
}));

const pin = { map: null, timer: 0, v: 0, addr: null };

async function lookupPin() {
  if (!pin.map) return;
  const c = pin.map.getCenter();
  const v = ++pin.v;
  pin.addr = { text: "", place: "" };
  $("#mapAddr").textContent = "Finding address…";
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=18&accept-language=en&lat=${c.lat}&lon=${c.lng}`);
    if (!r.ok) throw new Error(r.status);
    const j = await r.json();
    if (v !== pin.v) return;
    const a = j.address || {};
    pin.addr = { text: j.display_name || "", place: a.suburb || a.neighbourhood || a.village || a.town || a.city_district || a.city || a.county || "" };
    $("#mapAddr").textContent = pin.addr.text || "No address found here. You can still confirm and type it.";
  } catch (e) {
    if (v === pin.v) $("#mapAddr").textContent = "Could not get the address. You can still confirm and type it.";
  }
}

async function openMap() {
  $("#mapOverlay").classList.add("open");
  let L;
  try {
    $("#mapAddr").textContent = "Loading map…";
    L = await loadLeaflet();
  } catch {
    $("#mapAddr").textContent = "Could not load the map. Please type your address.";
    return;
  }
  if (!pin.map) {
    pin.map = L.map("mapView");
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "&copy; OpenStreetMap" }).addTo(pin.map);
    pin.map.on("moveend", () => { clearTimeout(pin.timer); pin.timer = setTimeout(lookupPin, 700); });
    pin.map.setView([SERVICE.lat, SERVICE.lng], 12);
    pin.ring = L.circle([SERVICE.lat, SERVICE.lng], { radius: SERVICE.radiusKm * 1000, color: "#1d8c52", fillOpacity: 0.06, interactive: false }).addTo(pin.map);
    pin.map.setMaxBounds(L.latLng(SERVICE.lat, SERVICE.lng).toBounds(SERVICE.radiusKm * 2600));
  } else if (pin.addr?.text) {
    $("#mapAddr").textContent = pin.addr.text;
  }
  setTimeout(() => {
    pin.map.invalidateSize();
    if (pin.ready) return;
    pin.ready = true;
    pin.map.setMinZoom(pin.map.getBoundsZoom(pin.ring.getBounds()) - 1);
    const s = savedLoc();
    if (s && Number.isFinite(s.lat)) pin.map.setView([s.lat, s.lng], 17);
    else pin.map.fitBounds(pin.ring.getBounds());
  }, 350);
}

$("#mapOpen").addEventListener("click", openMap);
$("#mapClose").addEventListener("click", () => $("#mapOverlay").classList.remove("open"));
$("#mapOverlay").addEventListener("click", e => { if (e.target.id === "mapOverlay") e.target.classList.remove("open"); });

$("#mapMe").addEventListener("click", async () => {
  try {
    const p = await getPos({ enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
    pin.map?.setView([p.coords.latitude, p.coords.longitude], 17);
  } catch { toast("Could not get your location"); }
});

$("#mapOk").addEventListener("click", () => {
  if (!pin.map) return;
  const c = pin.map.getCenter();
  if (distKm(SERVICE.lat, SERVICE.lng, c.lat, c.lng) > SERVICE.radiusKm)
  return toast("We don't deliver there. Move the pin inside the circle.");
  setPoint(c.lat, c.lng, "pin");
  geo.confirmed = false;
  try { localStorage.setItem(LOC_KEY, JSON.stringify({ place: pin.addr?.place || "", text: pin.addr?.text || "", lat: c.lat, lng: c.lng })); } catch { }
  renderLoc();
  $("#geoWarn").hidden = true;
  renderGeo();
  if (pin.addr?.text && !$("#cAddress").value.trim()) $("#cAddress").value = pin.addr.text;
  if (pin.addr?.place && !$("#cPlace").value.trim()) $("#cPlace").value = pin.addr.place;
  $("#mapOverlay").classList.remove("open");
  toast("Location pinned");
  refreshQuote();
});

const fd = document.createElement("div");
fd.id = "fdOverlay";
document.body.appendChild(fd);
let fdId = null;

const foodPrice = f => {
  const vs = vars(f);
  return vs.length ? `<small class="from">from</small> ${inr(Math.min(...vs.map(v => +v.price)))}` : inr(f.price);
};

const foodBtn = f => {
  const vs = vars(f);
  const closed = closedIds.has(f.hotelId);
  if (f.inStock === false || closed) return `<span class="oos">${closed ? "Hotel closed" : "Sold out"}</span>`;
  if (vs.length) {
    const q = cartList().filter(i => (i.foodId || i.id) === f.id).reduce((a, i) => a + i.qty, 0);
    return `<button class="add" data-pick="${esc(f.id)}">Add${q ? " · " + q : ""}</button>`;
  }
  const q = cart.items[f.id]?.qty || 0;
  return q ? stepper(f.id, q) : `<button class="add" data-add="${esc(f.id)}">Add</button>`;
};

function renderFood() {
  const f = foods.get(fdId);
  if (!f) return;
  const rec = [...foods.values()]
    .filter(x => x.id !== f.id && x.inStock !== false && !closedIds.has(x.hotelId))
    .sort((a, b) => (b.hotelId === f.hotelId) - (a.hotelId === f.hotelId))
    .slice(0, 8);
  fd.innerHTML = `
<div style="position:sticky;top:0;z-index:2;background:#fff;padding:12px 16px"><button id="fdClose" style="border:0;background:#f0e9db;border-radius:10px;padding:8px 14px;font:600 14px Poppins,sans-serif">← Back</button></div>
<div style="max-width:640px;margin:0 auto;padding:0 16px 40px">
  <div class="media" style="border-radius:16px;overflow:hidden">${media(f)}</div>
  <div class="row" style="margin-top:14px"><span class="veg ${f.veg === false ? "nv" : ""}"></span><h2 style="margin:0">${esc(f.name)}</h2></div>
  <p class="by">${esc(f.hotelName)}</p>
  <p class="desc" style="white-space:normal;-webkit-line-clamp:unset;display:block">${esc(f.description) || ""}</p>
  <div class="foot" style="margin-top:12px"><div class="price">${foodPrice(f)}</div>${foodBtn(f)}</div>
  ${rec.length ? `<h3 style="margin:28px 0 12px">Recommended</h3><div class="grid foods">${rec.map(foodCard).join("")}</div>` : ""}
</div>`;
}

function openFood(id) {
  const was = fd.classList.contains("open");
  fdId = id;
  renderFood();
  fd.scrollTop = 0;
  if (was) return;
  history.pushState({ fd: 1 }, "");
  fd.classList.remove("open");
  void fd.offsetWidth;
  fd.classList.add("open");
  document.body.style.overflow = "hidden";
}

function closeFood() {
  if (!fd.classList.contains("open")) return;
  fd.classList.remove("open");
  document.body.style.overflow = "";
}

window.addEventListener("popstate", closeFood);

fd.addEventListener("click", e => {
  if (e.target.closest("#fdClose")) return history.back();
  setTimeout(renderFood, 60);
});

document.addEventListener("click", async e => {
  const t = e.target;
  let b;
  if ((b = t.closest("[data-track]"))) { e.preventDefault(); return openTrack(); }
  if ((b = t.closest("[data-pick]"))) return openPicker(b.dataset.pick);
  if ((b = t.closest("[data-add]"))) return change(b.dataset.add, 1);
  if ((b = t.closest("[data-dec]"))) return change(b.dataset.dec, -1);
  if ((b = t.closest("[data-food]"))) return openFood(b.dataset.food);
  if ((b = t.closest("[data-hotel]"))) {
    filt.hotel = b.dataset.hotel;
    filt.hotelName = b.dataset.name || "";
    await applyFilters();
    return $("#menu").scrollIntoView({ behavior: "smooth" });
  }
  if ((b = t.closest("[data-cat]"))) { filt.cat = b.dataset.cat; return applyFilters(); }
  if ((b = t.closest("[data-act]"))) {
    $("#acctMenu").classList.remove("open");
    if (b.dataset.act === "logout") {
      await disablePush();
      await logout();
      toast("Signed out");
    }
    else openAuth();
    return;
  }
  if (!t.closest(".acct")) $("#acctMenu").classList.remove("open");
});

$("#hotelChip").addEventListener("click", () => { filt.hotel = null; filt.hotelName = ""; applyFilters(); });
$("#vegBtn").addEventListener("click", () => { filt.veg = !filt.veg; applyFilters(); });
$("#acctBtn").addEventListener("click", () => {
  if (session.user || session.guest) $("#acctMenu").classList.toggle("open");
  else openAuth();
});
$("#cartBar").addEventListener("click", openCart);
$("#cartBtn").addEventListener("click", openCart);
$("#fabCart").addEventListener("click", e => {
  e.preventDefault();
  openCart();
});
$("#cartClose").addEventListener("click", closeCart);
$("#overlay").addEventListener("click", closeCart);
$("#checkoutBtn").addEventListener("click", checkout);
$("#placeBtn").addEventListener("click", placeOrder);
$("#coClose").addEventListener("click", () => $("#coOverlay").classList.remove("open"));
$("#doneBtn").addEventListener("click", () => $("#coOverlay").classList.remove("open"));
$("#coOverlay").addEventListener("click", e => { if (e.target.id === "coOverlay") e.target.classList.remove("open"); });

const ham = $("#ham");
const mob = $("#mob");
ham.addEventListener("click", () => { ham.classList.toggle("open"); mob.classList.toggle("open"); });
mob.addEventListener("click", e => { if (e.target.closest("a")) { ham.classList.remove("open"); mob.classList.remove("open"); } });
window.addEventListener("scroll", () => $("#hdr").classList.toggle("scrolled", scrollY > 10), { passive: true });

/*const fp = $("#fabPhone"); if (fp) fp.href = "tel:+" + PHONE;*/
$("#footPhone").href = "tel:+" + PHONE;
$("#footPhone").textContent = "+" + PHONE.replace(/^(\d{2})(\d{5})(\d{5})$/, "$1 $2 $3");
$("#fabWa").href = $("#footWa").href = "https://wa.me/" + WHATSAPP + "?text=" + encodeURIComponent("Hi Gozzo, I need help with my order");
$("#year").textContent = new Date().getFullYear() + " Gozzo. All rights reserved.";

$("#geoBtn").addEventListener("click", async () => { $("#geoWarn").hidden = true; await refreshQuote(true); });
$("#geoCancel").addEventListener("click", () => { $("#geoWarn").hidden = true; });
$("#geoGo").addEventListener("click", () => { geo.confirmed = true; $("#geoWarn").hidden = true; placeOrder(); });
$("#trRefresh").addEventListener("click", loadTrack);
$("#trClose").addEventListener("click", () => $("#trOverlay").classList.remove("open"));
$("#trOverlay").addEventListener("click", e => { if (e.target.id === "trOverlay") e.target.classList.remove("open"); });

onSession(() => {
  renderAccount();
  remindPush();
  ready.then(() => areaDone).then(() => {
  if (window.Capacitor?.isNativePlatform?.() || ("Notification" in window && Notification.permission === "granted")) {
    session.user ? enablePush(session.user.uid) : enableGuestPush();
  }
});
  noFree = false;
  if (cartList().length) refreshQuote();
});
renderAccount();
ready.then(() => { $("#acctBtn").disabled = false; });
renderCart();
hotelList.reset([["approved", "==", true]]);
applyFilters();

function areaPopup() {
  return new Promise(res => {
    const d = document.createElement("div");
    d.style.cssText = "position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:20px";
    d.innerHTML = `<div style="background:#fff;border-radius:16px;max-width:360px;width:100%;padding:22px;text-align:center">
      <h3 style="margin:0 0 8px">You're outside our delivery area</h3>
      <p style="margin:0 0 16px;color:#555;line-height:1.5">You're about ${geo.km.toFixed(0)} km from ${esc(SERVICE.name)}. We deliver only within ${SERVICE.radiusKm} km, so we may not be able to deliver to you.</p>
      <button style="width:100%;padding:12px;border:0;border-radius:10px;background:#1d8c52;color:#fff;font-weight:600;font-size:15px">Continue anyway</button>
    </div>`;
    d.querySelector("button").onclick = () => { d.remove(); res(); };
    document.body.appendChild(d);
  });
}

async function checkArea() {
  await locate();
  if (geo.status === "out" && !sessionStorage.getItem("gozzo_area_seen")) {
    sessionStorage.setItem("gozzo_area_seen", "1");
    await areaPopup();
  }
}
const areaDone = checkArea();

ready.then(async () => {
  await areaDone;
  if (!session.user && !session.guest && !sessionStorage.getItem("gozzo_seen")) {
    setTimeout(() => { sessionStorage.setItem("gozzo_seen", "1"); openAuth(); }, 1500);
  }
});

function remindPush() {
  if (pushAsked || !("Notification" in window)) return;
  pushAsked = true;

  if (Notification.permission === "denied") {
    toast("Notifications are blocked. Enable them in Chrome site settings.");
    return;
  }
  if (Notification.permission === "default") {
    document.addEventListener("click", async () => {
      if (await Notification.requestPermission() === "granted") {
        session.user ? enablePush(session.user.uid) : enableGuestPush();
      }
    }, { once: true });
  }
}

(() => {
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;inset:0;z-index:100000;display:none;align-items:center;justify-content:center;padding:20px;background:rgba(0,0,0,.6);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);font-family:Poppins,sans-serif";
  box.innerHTML = `<div style="background:#fff;color:#1a140d;border-radius:22px;width:min(400px,100%);padding:28px;text-align:center;box-shadow:0 22px 60px rgba(0,0,0,.14);display:flex;flex-direction:column;gap:12px"><h3 style="margin:0">We'll be back soon</h3><p data-m style="margin:0;color:#555;line-height:1.5"></p></div>`;
  document.body.appendChild(box);
  onSnapshot(doc(db, "config", "maintenance"), s => {
    const d = s.exists() ? s.data() : {};
    box.querySelector("[data-m]").textContent = d.message || "Gozzo is under maintenance. Please check back shortly.";
    box.style.display = d.on === true ? "flex" : "none";
    document.body.style.overflow = d.on === true ? "hidden" : "";
  }, () => { });
})();

if (window.Capacitor?.isNativePlatform?.()) {
  window.Capacitor.Plugins.App?.addListener("backButton", ({ canGoBack }) => {
    if (fd.classList.contains("open")) return history.back();
    const layers = [
      ["#fdOverlay", "#fdClose"], ["#mapOverlay", "#mapClose"], ["#varOverlay", "#varClose"], ["#authOverlay", "#authClose"],
      ["#coOverlay", "#coClose"], ["#trOverlay", "#trClose"], ["#drawer", "#cartClose"], ["#mob", "#ham"]
    ];
    const top = layers.find(([el]) => $(el).classList.contains("open"));
    if (top) $(top[1]).click();
    else if (canGoBack) history.back();
    else window.Capacitor.Plugins.App.exitApp();
  });
}

function renderLoc() {
  const s = savedLoc();
  $("#hLocText").textContent = s ? (s.place || (s.text || "").split(",").slice(0, 2).join(",") || "Pinned location") : "Set delivery location";
}
$("#hLoc").addEventListener("click", openMap);
renderLoc();

const cc = $("#cartCount"), bc = $("#bnCount");
const syncBn = () => { bc.textContent = cc.textContent; bc.hidden = !+cc.textContent; };
new MutationObserver(syncBn).observe(cc, { childList: true, characterData: true, subtree: true });
syncBn();
$("#bnCart").addEventListener("click", () => $("#cartBtn").click());

document.querySelectorAll("#bnav a").forEach(a => a.addEventListener("click", () => {
  if (!a.getAttribute("href").startsWith("#") || a.hasAttribute("data-track") || a.getAttribute("href") === "#") return;
  document.querySelectorAll("#bnav a").forEach(x => x.classList.remove("on"));
  a.classList.add("on");
}));