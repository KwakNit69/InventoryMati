import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js";
import { auth, db } from "./firebase-config.js";
import { doc, getDoc } from "./firestore-compat.js";

const topbars = [...document.querySelectorAll("header.topbar, header.staff-topbar")];
if (topbars.length) {
  let identity = null;
  const initials = name => String(name || "User").trim().split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join("").toUpperCase() || "U";
  const paint = () => {
    if (!identity) return;
    for (const header of topbars) {
      const nameNodes = header.querySelectorAll("#profileName, #currentUserName, #topbarName, #staffName");
      const roleNodes = header.querySelectorAll("#profileRole, #currentUserRole, #staffRole, .profile-name small, .profile-text small, .staff-profile-text small");
      const avatarNodes = header.querySelectorAll("#profileAvatar, #currentUserAvatar, #topbarAvatar, #staffAvatar");
      nameNodes.forEach(node => { if (node.textContent !== identity.name) node.textContent = identity.name; });
      roleNodes.forEach(node => { if (node.textContent.trim() !== identity.role) node.textContent = identity.role; });
      avatarNodes.forEach(node => { if (node.textContent.trim() !== initials(identity.name)) node.textContent = initials(identity.name); });
    }
    const greeting = document.getElementById("greeting");
    if (greeting) {
      const hour = new Date().getHours();
      const salutation = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
      const text = `${salutation}, ${identity.name}!`;
      if (greeting.textContent !== text) greeting.textContent = text;
    }
    const welcomeName = document.getElementById("welcomeName");
    if (welcomeName && welcomeName.textContent !== identity.name) welcomeName.textContent = identity.name;
  };

  const observer = new MutationObserver(paint);
  topbars.forEach(header => observer.observe(header, { subtree: true, childList: true, characterData: true }));
  onAuthStateChanged(auth, async user => {
    if (!user) return;
    let profile = {};
    try {
      const snapshot = await getDoc(doc(db, "users", user.uid));
      if (snapshot.exists()) profile = snapshot.data();
    } catch (error) {
      console.warn("Could not load the top bar profile:", error);
    }
    const roleValue = String(profile.role || (location.pathname.toLowerCase().includes("/staff/") ? "staff" : "admin")).trim().toLowerCase();
    const role = ["admin", "administrator", "administrator / admin"].includes(roleValue)
      ? "Administrator"
      : ["staff", "cashier", "staff / cashier"].includes(roleValue)
        ? "Staff / Cashier"
        : String(profile.role || "User").trim();
    identity = {
      name: String(profile.name || user.displayName || user.email?.split("@")[0] || "User").trim(),
      role
    };
    paint();
  });
}
