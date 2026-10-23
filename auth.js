import { auth, db } from "./firebase.js";
import {
  createUserWithEmailAndPassword, signInWithEmailAndPassword, sendEmailVerification,
  sendPasswordResetEmail, signOut, onAuthStateChanged, updateProfile
} from "https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js";
import { doc, getDoc, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";

export const session = { user: null, profile: null, guest: sessionStorage.getItem("gozzo_guest") === "1" };

const subs = [];
export const onSession = fn => subs.push(fn);
const emit = () => subs.forEach(fn => fn(session));

let readyDone;
export const ready = new Promise(r => (readyDone = r));

const $ = s => document.querySelector(s);
const el = {
  overlay: $("#authOverlay"), form: $("#authForm"), title: $("#authTitle"), sub: $("#authSub"),
  name: $("#aName"), email: $("#aEmail"), pass: $("#aPass"), msg: $("#authMsg"),
  submit: $("#authSubmit"), forgot: $("#authForgot"), tabs: document.querySelectorAll("[data-tab]")
};

const ERRORS = {
  "auth/invalid-credential": "Wrong email or password",
  "auth/user-not-found": "No account with this email",
  "auth/wrong-password": "Wrong email or password",
  "auth/email-already-in-use": "This email is already registered",
  "auth/weak-password": "Password must be at least 6 characters",
  "auth/invalid-email": "Enter a valid email address",
  "auth/too-many-requests": "Too many attempts. Try again later",
  "auth/network-request-failed": "Network error. Check your connection",
  "auth/api-key-not-valid.-please-pass-a-valid-api-key.": "Firebase is not configured yet"
};

let mode = "login";
let resolver = null;

async function sync(u) {
  session.user = u;
  session.guest = false;
  sessionStorage.removeItem("gozzo_guest");
  const ref = doc(db, "users", u.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) session.profile = snap.data();
    else {
      session.profile = { name: u.displayName || "", email: u.email, role: "user" };
      await setDoc(ref, { ...session.profile, createdAt: serverTimestamp() });
    }
  } catch {
    session.profile = session.profile || { name: u.displayName || "" };
  }

  if (session.profile?.blocked === true) {
    await signOut(auth);
    session.user = null;
    session.profile = null;
    return "blocked";
  }

  // only customers may use this site
  const role = session.profile?.role;
  if (role && role !== "user") {
    await signOut(auth);
    session.user = null;
    session.profile = null;
    return "role";
  }

  return "ok";
}

onAuthStateChanged(auth, async u => {
  if (u && u.emailVerified) await sync(u);
  else { session.user = null; session.profile = null; }
  emit();
  readyDone();
});

function setMode(m) {
  mode = m;
  const signup = m === "signup";
  el.tabs.forEach(t => t.classList.toggle("on", t.dataset.tab === m));
  $("#aNameField").hidden = !signup;
  $("#authTerms").hidden = !signup;
  el.name.required = signup;
  el.submit.textContent = signup ? "Create account" : "Log in";
  el.forgot.hidden = signup;
  el.pass.autocomplete = signup ? "new-password" : "current-password";
  note("");
}

function note(text, type = "err") {
  el.msg.textContent = text;
  el.msg.className = "msg " + (text ? type : "");
}

function busy(on) {
  el.submit.disabled = on;
  el.submit.classList.toggle("loading", on);
}

export function openAuth() {
  setMode("login");
  el.overlay.classList.add("open");
  return new Promise(r => (resolver = r));
}

function closeAuth(ok) {
  el.overlay.classList.remove("open");
  el.form.reset();
  note("");
  if (resolver) resolver(ok);
  resolver = null;
}

el.tabs.forEach(t => t.addEventListener("click", () => setMode(t.dataset.tab)));
$("#authClose").addEventListener("click", () => closeAuth(false));
el.overlay.addEventListener("click", e => { if (e.target === el.overlay) closeAuth(false); });

$("#authGuest").addEventListener("click", () => {
  session.guest = true;
  sessionStorage.setItem("gozzo_guest", "1");
  emit();
  closeAuth(true);
});

el.forgot.addEventListener("click", async () => {
  const email = el.email.value.trim();
  if (!email) return note("Enter your email first");
  try {
    await sendPasswordResetEmail(auth, email);
    note("Password reset link sent to your email", "ok");
  } catch (e) { note(ERRORS[e.code] || "Could not send reset link"); }
});

el.form.addEventListener("submit", async e => {
  e.preventDefault();
  const email = el.email.value.trim();
  const pass = el.pass.value;
  busy(true);
  note("");
  try {
    if (mode === "signup") {
      const name = el.name.value.trim();
      const c = await createUserWithEmailAndPassword(auth, email, pass);
      await updateProfile(c.user, { displayName: name });
      await setDoc(doc(db, "users", c.user.uid), { name, email, role: "user", createdAt: serverTimestamp() });
      await sendEmailVerification(c.user);
      await signOut(auth);
      setMode("login");
      el.email.value = email;
      note("Verification link sent to " + email + ". Verify your email, then log in.", "ok");
    } else {
      const c = await signInWithEmailAndPassword(auth, email, pass);
      if (!c.user.emailVerified) {
        await sendEmailVerification(c.user).catch(() => {});
        await signOut(auth);
        note("Email not verified. We sent a fresh link, check your inbox.");
      } else {
                const res = await sync(c.user);
        if (res === "blocked") note("This account has been blocked.");
        else if (res === "role") note("This is not a customer account. Please use the partner, rider or admin portal.");
        else {
          emit();
          closeAuth(true);
        }
      }
    }
  } catch (err) {
    note(ERRORS[err.code] || "Something went wrong. Try again");
  }
  busy(false);
});

export async function logout() {
  await signOut(auth);
  session.guest = false;
  sessionStorage.removeItem("gozzo_guest");
  emit();
}

export async function saveProfile(data) {
  if (!session.user) return;
  await setDoc(doc(db, "users", session.user.uid), data, { merge: true });
  session.profile = { ...session.profile, ...data };
}
