import {
  EmailAuthProvider,
  onAuthStateChanged,
  reauthenticateWithCredential,
  updateEmail,
  updatePassword,
  updateProfile
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js";
import { auth, db } from "./firebase-config.js";
import { doc, getDoc, serverTimestamp, updateOwnProfile } from "./firestore-compat.js";

const isStaff = new URL(import.meta.url).searchParams.get("role") === "staff";
const loginUrl = isStaff ? "../login.html?role=staff" : "login.html?role=admin";
const accountForm = document.getElementById("accountForm");
const accountName = document.getElementById("accountName");
const accountEmail = document.getElementById("accountEmail");
const emailReauthFields = document.getElementById("emailReauthFields");
const emailCurrentPassword = document.getElementById("emailCurrentPassword");
const accountMessage = document.getElementById("accountMessage");
const saveAccountButton = document.getElementById("saveAccountButton");
const passwordForm = document.getElementById("passwordForm");
const currentPassword = document.getElementById("currentPassword");
const newPassword = document.getElementById("newPassword");
const confirmPassword = document.getElementById("confirmPassword");
const passwordMessage = document.getElementById("passwordMessage");
const savePasswordButton = document.getElementById("savePasswordButton");
let signedInUser = null;
let savedEmail = "";

function showMessage(element, message, error = false) {
  element.textContent = message;
  element.classList.toggle("error", error);
}

function authMessage(error) {
  if (["auth/wrong-password", "auth/invalid-credential", "auth/invalid-login-credentials"].includes(error?.code)) return "The current password is incorrect.";
  if (error?.code === "auth/email-already-in-use") return "That email is already linked to another account.";
  if (error?.code === "auth/invalid-email") return "Enter a valid email address.";
  if (error?.code === "auth/weak-password") return "Choose a stronger password.";
  if (error?.code === "auth/requires-recent-login") return "Please sign in again, then retry this change.";
  return error?.message || "The change could not be saved. Please try again.";
}

async function reauthenticate(password) {
  if (!signedInUser?.email) throw new Error("This account does not have a password sign-in email.");
  const credential = EmailAuthProvider.credential(signedInUser.email, password);
  await reauthenticateWithCredential(signedInUser, credential);
}

onAuthStateChanged(auth, async user => {
  if (!user) {
    window.location.replace(loginUrl);
    return;
  }
  signedInUser = user;
  savedEmail = user.email || "";
  try {
    const snapshot = await getDoc(doc(db, "users", user.uid));
    const profile = snapshot.exists() ? snapshot.data() : {};
    const name = profile.name || user.displayName || user.email?.split("@")[0] || "User";
    accountName.value = name;
    accountEmail.value = user.email || profile.email || "";
    document.getElementById("settingsUserName").textContent = name;
    document.getElementById("settingsUserRole").textContent = profile.role || (isStaff ? "Staff / Cashier" : "Administrator");
  } catch (error) {
    showMessage(accountMessage, error.message || "Could not load your profile.", true);
  }
});

accountEmail.addEventListener("input", () => {
  const changingEmail = accountEmail.value.trim().toLowerCase() !== savedEmail.toLowerCase();
  emailReauthFields.hidden = !changingEmail;
  emailCurrentPassword.required = changingEmail;
});

accountForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (!signedInUser) return;
  showMessage(accountMessage, "");
  const name = accountName.value.trim();
  const email = accountEmail.value.trim();
  if (!name) return showMessage(accountMessage, "Enter your display name.", true);
  if (!accountEmail.checkValidity()) return showMessage(accountMessage, "Enter a valid email address.", true);
  const emailChanged = email.toLowerCase() !== savedEmail.toLowerCase();
  if (emailChanged && !emailCurrentPassword.value) return showMessage(accountMessage, "Enter your current password to change your email.", true);

  saveAccountButton.disabled = true;
  saveAccountButton.textContent = "Saving…";
  let authEmailChanged = false;
  try {
    if (emailChanged) {
      await reauthenticate(emailCurrentPassword.value);
      await updateEmail(signedInUser, email);
      authEmailChanged = true;
    }
    await updateOwnProfile({ name, email: signedInUser.email || email, updatedAt: serverTimestamp() });
    try { await updateProfile(signedInUser, { displayName: name }); } catch (error) { console.warn("Auth display name sync skipped:", error); }
    savedEmail = signedInUser.email || email;
    accountEmail.value = savedEmail;
    emailCurrentPassword.value = "";
    emailReauthFields.hidden = true;
    emailCurrentPassword.required = false;
    document.getElementById("settingsUserName").textContent = name;
    sessionStorage.setItem("userName", name);
    localStorage.setItem("userName", name);
    window.parent.postMessage({ type: "mati-profile-updated", name, email: savedEmail }, location.origin);
    showMessage(accountMessage, emailChanged ? "Name and login email updated." : "Name updated.");
  } catch (error) {
    const message = authEmailChanged
      ? `Your login email changed, but your profile could not sync: ${authMessage(error)}. Save again to retry the profile sync.`
      : authMessage(error);
    showMessage(accountMessage, message, true);
  } finally {
    saveAccountButton.disabled = false;
    saveAccountButton.textContent = "Save profile";
  }
});

passwordForm.addEventListener("submit", async event => {
  event.preventDefault();
  showMessage(passwordMessage, "");
  if (!signedInUser) return;
  if (newPassword.value.length < 6) return showMessage(passwordMessage, "Use at least 6 characters for the new password.", true);
  if (newPassword.value !== confirmPassword.value) return showMessage(passwordMessage, "The new passwords do not match.", true);

  savePasswordButton.disabled = true;
  savePasswordButton.textContent = "Updating…";
  try {
    await reauthenticate(currentPassword.value);
    await updatePassword(signedInUser, newPassword.value);
    passwordForm.reset();
    showMessage(passwordMessage, "Password updated successfully.");
  } catch (error) {
    showMessage(passwordMessage, authMessage(error), true);
  } finally {
    savePasswordButton.disabled = false;
    savePasswordButton.textContent = "Update password";
  }
});
