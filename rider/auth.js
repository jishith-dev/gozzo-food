import { auth, db } from "./firebase.js";
import {
  createUserWithEmailAndPassword, signInWithEmailAndPassword, sendEmailVerification,
  sendPasswordResetEmail, signOut, onAuthStateChanged, updateProfile
} from "https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js";
import { doc, getDoc, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";

export const session = { user: null, rider: null };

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
  submit.textContent = reg ? "Create rider account" : "Log in";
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
  session.rider = null;
  if (u && u.emailVerified) {
    try {
      const [us, rs] = await retry(() => Promise.all([
        getDoc(doc(db, "users", u.uid)), getDoc(doc(db, "riders", u.uid))
      ]));
      if (!us.exists() || us.data().role !== "rider" || !rs.exists()) {
        await signOut(auth);
        note("This is not a rider account.");
        return done();
      }
      session.user = u;
      session.rider = { id: rs.id, ...rs.data() };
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

form.addEventListener("submit", async e => {
  e.preventDefault();
  const v = id => $(id).value.trim();
  const email = v("#aEmail");
  const pass = $("#aPass").value;
  note("");
  submit.classList.add("loading");
  submit.disabled = true;
  try {
    if (mode === "register") {
      const name = v("#aName"), phone = v("#aPhone"), vehicle = $("#aVehicle").value;
      if (!name) throw { code: "x-name" };
      if (!/^\+?[\d\s-]{10,15}$/.test(phone)) throw { code: "x-phone" };
      if (pass.length < 6) throw { code: "x-pass-length" };
  if (!/[A-Z]/.test(pass)) throw { code: "x-pass-upper" };
  if (!/[a-z]/.test(pass)) throw { code: "x-pass-lower" };
  if (!/[0-9]/.test(pass)) throw { code: "x-pass-number" };
  if (!/[^A-Za-z0-9]/.test(pass)) throw { code: "x-pass-symbol" };
      if (!$("#aAgree").checked) throw { code: "x-terms" };
      
      const c = await createUserWithEmailAndPassword(auth, email, pass);
      await updateProfile(c.user, { displayName: name });
      await setDoc(doc(db, "users", c.user.uid), { name, email, phone, role: "rider", createdAt: serverTimestamp() });
      await setDoc(doc(db, "riders", c.user.uid), { name, email, phone, vehicle, approved: false, online: false, createdAt: serverTimestamp() });
      await sendEmailVerification(c.user);
      await signOut(auth);
      form.reset();
      setMode("login");
      $("#aEmail").value = email;
      note("Verification link sent to " + email + ". Verify your email, then log in.", "ok");
    } else {
      const c = await signInWithEmailAndPassword(auth, email, pass);
      if (!c.user.emailVerified) {
        await sendEmailVerification(c.user).catch(() => {});
        await signOut(auth);
        note("Email not verified. We sent a fresh link, check your inbox.");
      }
    }
  } catch (err) {
    if (err.code === "x-name") note("Enter your name");
else if (err.code === "x-terms") note("Please accept the Terms & Privacy Policy to register");
    else if (err.code === "x-phone") note("Enter a valid phone number");
    else if (err.code === "x-pass-length") note("Password must be at least 6 characters");
else if (err.code === "x-pass-upper") note("Password must contain at least one uppercase letter");
else if (err.code === "x-pass-lower") note("Password must contain at least one lowercase letter");
else if (err.code === "x-pass-number") note("Password must contain at least one number");
else if (err.code === "x-pass-symbol") note("Password must contain at least one symbol");
else if (err.code === "x-email")
  note("Enter a valid email address");
    else { console.error(err); note(ERRORS[err.code] || "Something went wrong. Try again"); }
  }
  submit.classList.remove("loading");
  submit.disabled = false;
});

export const logout = () => signOut(auth);
