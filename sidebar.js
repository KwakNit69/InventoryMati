import { signOut } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js";
import { auth } from "./Firebase/firebase-config.js";

(() => {
    "use strict";

    const requestedPage = new URLSearchParams(window.location.search).get("page");
    const file = requestedPage?.split("/").filter(Boolean).pop()?.toLowerCase()
        || window.location.pathname.split("/").filter(Boolean).pop()?.toLowerCase()
        || "admin-dashboard.html";
    const currentPage = file.endsWith(".html") ? file : `${file}.html`;

    document.querySelectorAll("#sidebarNav .nav-item").forEach(item => {
        const active = (item.dataset.page || "").toLowerCase() === currentPage;
        item.classList.toggle("active", active);
        if (active) item.setAttribute("aria-current", "page");
        else item.removeAttribute("aria-current");
    });

    for (const id of ["settingsLink", "helpLink"]) {
        document.getElementById(id)?.addEventListener("click", event => event.preventDefault());
    }

    const logoutLink = document.getElementById("logoutLink");
    logoutLink?.addEventListener("click", async event => {
        event.preventDefault();
        logoutLink.setAttribute("aria-disabled", "true");
        try {
            await signOut(auth);
            sessionStorage.clear();
            for (const key of ["userName", "userRole", "userEmail", "userUid", "selectedRole"]) {
                localStorage.removeItem(key);
            }
            window.location.replace("login.html?role=admin");
        } catch (error) {
            console.error("Logout error:", error);
            logoutLink.removeAttribute("aria-disabled");
            alert("Unable to log out. Please try again.");
        }
    });
})();
