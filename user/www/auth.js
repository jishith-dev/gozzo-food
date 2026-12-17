import { auth, db } from "./firebase.js";
import {
  RecaptchaVerifier, signInWithPhoneNumber, signOut, onAuthStateChanged, signInWithCredential, PhoneAuthProvider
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
  overlay: $("#authOverlay"), form: $("#authForm"), sub: $("#authSub"),
  phone: $("#aPhone"), otp: $("#aOtp"), msg: $("#authMsg"),
  submit: $("#authSubmit"), resend: $("#authResend"), change: $("#authChange"),
  phoneStep: $("#authPhoneStep"), otpStep: $("#authOtpStep")
};

const ERRORS = {
  "auth/invalid-phone-number": "Enter a valid mobile number",
  "auth/missing-phone-number": "Enter your mobile number",
  "auth/invalid-verification-code": "Wrong OTP. Check the code and try again",
  "auth/missing-verification-code": "Enter the 6-digit OTP",
  "auth/code-expired": "OTP expired. Please request a new one",
  "auth/session-expired": "OTP expired. Please request a new one",
  "auth/too-many-requests": "Too many attempts. Try again later",
  "auth/quota-exceeded": "OTP service is busy right now. Try again later",
  "auth/captcha-check-failed": "Verification failed. Refresh the page and try again",
  "auth/network-request-failed": "Network error. Check your connection",
  "auth/operation-not-allowed": "OTP is not available for this number right now",
  "auth/api-key-not-valid.-please-pass-a-valid-api-key.": "Firebase is not configured yet"
};

const RESEND_SECONDS = 120;
const MAX_OTP_PER_DAY = 5;
let step = "phone";
let confirmation = null;
let verifier = null;
let tick = 0;
let resolver = null;

const inflight = new Map();
function sync(u) {
  if (!inflight.has(u.uid)) {
    inflight.set(u.uid, doSync(u).finally(() => setTimeout(() => inflight.delete(u.uid), 0)));
  }
  return inflight.get(u.uid);
}

async function doSync(u) {
  session.user = u;
  session.guest = false;
  sessionStorage.removeItem("gozzo_guest");
  const ref = doc(db, "users", u.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      session.profile = snap.data();
      if (!session.profile.phone && u.phoneNumber) {
        session.profile.phone = u.phoneNumber;
        await setDoc(ref, { phone: u.phoneNumber }, { merge: true }).catch(() => {});
      }
    } else {
      session.profile = { name: "", phone: u.phoneNumber || "", role: "user" };
      await setDoc(ref, { ...session.profile, createdAt: serverTimestamp() });
    }
  } catch (err) {
  console.error("profile sync failed", err);
  session.profile = null;
  return "error";
}

  if (session.profile?.blocked === true) {
    await signOut(auth);
    session.user = null;
    session.profile = null;
    return "blocked";
  }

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
  if (u && u.phoneNumber) await sync(u);
  else {
    // old v1 email/password sessions are signed out; users log in with OTP now
    if (u) await signOut(auth).catch(() => {});
    session.user = null;
    session.profile = null;
  }
  emit();
  readyDone();
});

function note(text, type = "err") {
  el.msg.textContent = text;
  el.msg.className = "msg " + (text ? type : "");
}

function busy(on) {
  el.submit.disabled = on;
  el.submit.classList.toggle("loading", on);
}

const phone10 = v => {
  let d = String(v || "").replace(/\D/g, "");
  if (d.length > 10) d = d.slice(-10);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
};

const fmt = n => Math.floor(n / 60) + ":" + String(n % 60).padStart(2, "0");

function startResend() {
  clearInterval(tick);
  let left = RESEND_SECONDS;
  el.resend.disabled = true;
  el.resend.textContent = `Resend OTP in ${fmt(left)}`;
  tick = setInterval(() => {
    left--;
    if (left <= 0) {
      clearInterval(tick);
      el.resend.disabled = false;
      el.resend.textContent = "Resend OTP";
    } else {
      el.resend.textContent = `Resend OTP in ${fmt(left)}`;
    }
  }, 1000);
}

function setStep(s) {
  step = s;
  const otp = s === "otp";
  el.phoneStep.hidden = otp;
  el.otpStep.hidden = !otp;
  el.resend.hidden = !otp;
  el.change.hidden = !otp;
  el.submit.textContent = otp ? "Verify & continue" : "Send OTP";
  el.sub.textContent = otp
    ? `Enter the 6-digit code sent to +91 ${phone10(el.phone.value) || ""}`
    : "Enter your mobile number to log in or sign up.";
  note("");
  if (otp) { el.otp.value = ""; el.otp.focus(); startResend(); }
  else { clearInterval(tick); confirmation = null; }
}

function resetVerifier() {
  try { verifier?.clear(); } catch {}
  verifier = null;
  const box = $("#recaptcha-container");
  if (box) box.replaceWith(box.cloneNode(false));
}

const otpKey = () => "gozzo_otp_" + new Date().toLocaleDateString("en-CA");
const otpSent = () => { try { return +localStorage.getItem(otpKey()) || 0; } catch { return 0; } };
const otpCount = () => { try { localStorage.setItem(otpKey(), otpSent() + 1); } catch {} };

const isNative = window.Capacitor?.isNativePlatform?.() === true;

function nativeSend(phoneNumber, resendCode) {
  const FA = window.Capacitor.Plugins.FirebaseAuthentication;
  return new Promise(async (resolve, reject) => {
    try {
      await FA.removeAllListeners();
      await FA.addListener("phoneCodeSent", ({ verificationId }) => resolve({
        confirm: code => signInWithCredential(auth, PhoneAuthProvider.credential(verificationId, code))
      }));
      await FA.addListener("phoneVerificationCompleted", e => {
        if (e.verificationCode) { el.otp.value = e.verificationCode; el.form.requestSubmit(); }
        else reject(new Error("instant verification without code"));
      });
      await FA.addListener("phoneVerificationFailed", e => reject(new Error(e.message)));
      await FA.signInWithPhoneNumber({ phoneNumber, resendCode });
    } catch (err) { reject(err); }
  });
}

async function sendCode() {
  const p = phone10(el.phone.value);
  if (!p) { note("Enter a valid 10-digit mobile number"); return false; }
  if (otpSent() >= MAX_OTP_PER_DAY) { note("Daily OTP limit reached. Try again tomorrow, or continue as guest."); return false; }
  resetVerifier();
  try {
    if (isNative) {
      confirmation = await nativeSend("+91" + p, step === "otp");
    } else {
      verifier = new RecaptchaVerifier(auth, "recaptcha-container", { size: "invisible" });
      confirmation = await signInWithPhoneNumber(auth, "+91" + p, verifier);
    }
    otpCount();
  } catch (err) {
    resetVerifier();
    throw err;
  }
  setStep("otp");
  return true;
}

export async function openAuth() {
  await ready;
  if (session.user) return true;
  setStep("phone");
  el.overlay.classList.add("open");
  return new Promise(r => (resolver = r));
}

function closeAuth(ok) {
  el.overlay.classList.remove("open");
  el.form.reset();
  clearInterval(tick);
  resetVerifier();
  confirmation = null;
  setStep("phone");
  if (resolver) resolver(ok);
  resolver = null;
}

$("#authClose").addEventListener("click", () => closeAuth(false));
el.overlay.addEventListener("click", e => { if (e.target === el.overlay) closeAuth(false); });

$("#authGuest").addEventListener("click", () => {
  session.guest = true;
  sessionStorage.setItem("gozzo_guest", "1");
  emit();
  closeAuth(true);
});

el.change.addEventListener("click", () => { resetVerifier(); setStep("phone"); el.phone.focus(); });

el.resend.addEventListener("click", async () => {
  if (el.resend.disabled) return;
  busy(true);
  try { if (await sendCode()) note("A new OTP has been sent", "ok"); }
    catch (err) { console.error(err.code, err.message); note(ERRORS[err.code] || "Could not send OTP. Try again"); }
  busy(false);
});

el.form.addEventListener("submit", async e => {
  e.preventDefault();
  busy(true);
  note("");
  try {
    if (step === "phone") {
      await sendCode();
    } else {
      const code = el.otp.value.trim();
      if (!/^\d{6}$/.test(code)) {
        note("Enter the 6-digit OTP");
      } else if (!confirmation) {
        setStep("phone");
note("OTP expired. Please request a new one");
      } else {
        const c = await confirmation.confirm(code);
        
const res = await sync(c.user);
if (res === "blocked") { setStep("phone"); note("This account has been blocked."); }
else if (res === "role") { setStep("phone"); note("This number belongs to a partner, rider or admin account. Use the matching portal."); }
else if (res === "error") { setStep("phone"); note("Could not load your account. Check your connection and try again."); }
else {
  emit();
  closeAuth(true);
}
      }
    }
  } catch (err) {
        console.error(err.code, err.message);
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
