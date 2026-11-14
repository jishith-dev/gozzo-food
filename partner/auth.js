import { auth, db } from "./firebase.js";
import {
  createUserWithEmailAndPassword, signInWithEmailAndPassword, sendEmailVerification,
  sendPasswordResetEmail, signOut, onAuthStateChanged, updateProfile
} from "https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js";
import {
  doc, getDoc, setDoc, addDoc, collection, query, where, limit, getDocs, serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";

export const session = { user: null, hotel: null };

let listener = () => {};
export const onSession = fn => (listener = fn);

const $ = s => document.querySelector(s);
const form = $("#authForm");
const regFields = document.querySelectorAll("[data-reg]");
const tabs = document.querySelectorAll("[data-tab]");
const msg = $("#authMsg");
const submit = $("#authSubmit");
let mode = "login";

const ERRORS = {
  "auth/invalid-credential": "Wrong email or password",
  "auth/user-not-found": "No account with this email",
  "auth/wrong-password": "Wrong email or password",
  "auth/email-already-in-use": "This email is already registered",
  "auth/weak-password": "Password must be at least 6 characters",
  "auth/invalid-email": "Enter a valid email address",
  "auth/too-many-requests": "Too many attempts. Try again later",
  "auth/network-request-failed": "Network error. Check your connection"
};

function note(text, type = "err") {
  msg.textContent = text;
  msg.className = "msg " + (text ? type : "");
}

function setMode(m) {
  mode = m;
  const reg = m === "register";
  tabs.forEach(t => t.classList.toggle("on", t.dataset.tab === m));
  regFields.forEach(f => (f.hidden = !reg));
  $("#authForgot").hidden = reg;
  submit.textContent = reg ? "Register my hotel" : "Log in";
  note("");
}

tabs.forEach(t => t.addEventListener("click", () => setMode(t.dataset.tab)));
document.querySelectorAll("[data-go]").forEach(b => b.addEventListener("click", () => {
  setMode(b.dataset.go);
  $("#authCard").scrollIntoView({ behavior: "smooth", block: "center" });
}));

const retry = async (fn, tries = 3) => {
  for (let i = 1; ; i++) {
    try { return await fn(); }
    catch (e) { if (i >= tries) throw e; await new Promise(r => setTimeout(r, 1500 * i)); }
  }
};

const hideBoot = () => {
  const boot = document.getElementById("boot");
  if (boot) { boot.classList.add("hide"); setTimeout(() => boot.remove(), 300); }
};

onAuthStateChanged(auth, async u => {
  const done = () => {
    try { listener(session); }
    finally { hideBoot(); }
  };
  session.user = null;
  session.hotel = null;
  if (u && u.emailVerified) {
    try {
      const us = await retry(() => getDoc(doc(db, "users", u.uid)));
      if (!us.exists() || us.data().role !== "hotel") {
        await signOut(auth);
        note("This is not a hotel account. Use the customer site to order food.");
        return done();
      }
      const hs = await retry(async () => {
        const r = await getDocs(query(collection(db, "hotels"), where("ownerUid", "==", u.uid), limit(1)));
        if (r.metadata.fromCache) throw new Error("offline");
        return r;
      });
      if (hs.empty) {
        await signOut(auth);
        note("Hotel profile not found. Contact support.");
        return done();
      }
      session.user = u;
      session.hotel = { id: hs.docs[0].id, ...hs.docs[0].data() };
    } catch (e) {
      console.error(e);
      note("Could not load your account. Check your connection.");
      addEventListener("online", () => location.reload(), { once: true });
    }
  }
  done();
});

$("#authForgot").addEventListener("click", async () => {
  const email = $("#aEmail").value.trim();
  if (!email) return note("Enter your email first");
  try {
    await sendPasswordResetEmail(auth, email);
    note("Password reset link sent to your email", "ok");
  } catch (e) { note(ERRORS[e.code] || "Could not send reset link"); }
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function checkPassword(p) {
  if (p.length < 6) return "Password must be at least 6 characters";
  if (!/[A-Z]/.test(p)) return "Password needs an uppercase letter";
  if (!/[a-z]/.test(p)) return "Password needs a lowercase letter";
  if (!/[0-9]/.test(p)) return "Password needs a number";
  if (!/[^A-Za-z0-9]/.test(p)) return "Password needs a symbol (e.g. @ # $ !)";
  return "";
}

form.addEventListener("submit", async e => {
  e.preventDefault();
  const v = id => $(id).value.trim();
  const email = v("#aEmail");
  const pass = $("#aPass").value;
  note("");

  if (!EMAIL_RE.test(email)) return note("Enter a valid email address");

  if (mode === "register") {
    const owner = v("#aOwner"), hotel = v("#aHotel"), cuisine = v("#aCuisine"),
          phone = v("#aPhone"), area = v("#aArea"), fssai = v("#aFssai");

    if (owner.length < 2) return note("Enter the owner's name");
    if (hotel.length < 2) return note("Enter the hotel name");
    if (!cuisine) return note("Enter the cuisine");
    if (!area) return note("Enter the area");
    if (!/^\+?[\d\s-]{10,15}$/.test(phone)) return note("Enter a valid phone number");
    if (!/^\d{14}$/.test(fssai)) return note("Enter a valid 14-digit FSSAI number");
    const pErr = checkPassword(pass);
    if (pErr) return note(pErr);
    if (!$("#aTerms").checked) return note("Please accept the Terms and Conditions to register");

    submit.classList.add("loading");
    submit.disabled = true;
    try {
      const c = await createUserWithEmailAndPassword(auth, email, pass);
      await updateProfile(c.user, { displayName: owner });
      await setDoc(doc(db, "users", c.user.uid), { name: owner, email, role: "hotel", createdAt: serverTimestamp() });
      await addDoc(collection(db, "hotels"), {
        ownerUid: c.user.uid, name: hotel, cuisine, area, phone, fssai, imageUrl: "",
        deliveryTime: "30–40 min", approved: false, isOpen: true, createdAt: serverTimestamp()
      });
      await sendEmailVerification(c.user);
      await signOut(auth);
      form.reset();
      setMode("login");
      $("#aEmail").value = email;
      note("Verification link sent to " + email + ". Verify your email, then log in.", "ok");
    } catch (err) {
      console.error(err);
      note(ERRORS[err.code] || "Registration failed. Try again");
    }
  } else {
    if (!pass) return note("Enter your password");
    submit.classList.add("loading");
    submit.disabled = true;
    try {
      const c = await signInWithEmailAndPassword(auth, email, pass);
      if (!c.user.emailVerified) {
        await sendEmailVerification(c.user).catch(() => {});
        await signOut(auth);
        note("Email not verified. We sent a fresh link, check your inbox.");
      }
    } catch (err) {
      note(ERRORS[err.code] || "Something went wrong. Try again");
    }
  }
  submit.classList.remove("loading");
  submit.disabled = false;
});

export const logout = () => signOut(auth);
