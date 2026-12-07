const role = new URL(import.meta.url).searchParams.get("role") || "admin";
const isStaff = role === "staff";
const frame = document.getElementById("app-content");
const allowedPages = isStaff
    ? new Set(["STAFF/dashboard.html", "STAFF/inventory.html", "STAFF/pos.html", "STAFF/sales.html", "STAFF/products.html", "STAFF/cash-flow.html"])
    : new Set(["admin-dashboard.html", "inventory.html", "pos.html", "sales.html", "products.html", "cash-flow.html", "pending-transactions.html", "reports.html", "staff.html", "categories.html"]);
const defaultPage = isStaff ? "STAFF/dashboard.html" : "admin-dashboard.html";
let currentPage = normalizePage(new URLSearchParams(location.search).get("page")) || defaultPage;

function normalizePage(value) {
    if (!value) return null;
    let page = decodeURIComponent(String(value)).replaceAll("\\", "/").replace(/^\/+/, "");
    if (isStaff && !page.startsWith("STAFF/")) page = `STAFF/${page}`;
    return allowedPages.has(page) ? page : null;
}

function updateAddress(page, push) {
    const next = new URL(location.href);
    next.searchParams.set("page", page);
    const state = { page };
    if (push) history.pushState(state, "", next);
    else history.replaceState(state, "", next);
}

function setActiveLink(page) {
    const pageName = page.split("/").pop().toLowerCase();
    const selector = isStaff ? ".staff-navigation a" : "#sidebarNav .nav-item";
    document.querySelectorAll(selector).forEach(link => {
        const target = (link.dataset.page || link.getAttribute("href") || "").split("/").pop().toLowerCase();
        const active = target === pageName;
        link.classList.toggle("active", active);
        if (active) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
    });
}

function loadPage(page, push = true) {
    const normalized = normalizePage(page);
    if (!normalized || !frame) return;
    if (normalized === currentPage && frame.getAttribute("src")) return;
    currentPage = normalized;
    setActiveLink(currentPage);
    if (push) updateAddress(currentPage, true);
    frame.src = new URL(currentPage, location.origin + "/").href;
}

document.getElementById("sidebar-container")?.addEventListener("click", event => {
    const link = event.target.closest("a[href]");
    if (!link || link.id === "logoutLink" || link.id === "staffLogout" || link.target === "_blank" || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    const target = new URL(link.href, location.href);
    if (target.origin !== location.origin || target.hash && target.pathname === location.pathname) return;
    event.preventDefault();
    let page = target.pathname.split("/").filter(Boolean).join("/");
    if (isStaff && !page.startsWith("STAFF/")) page = `STAFF/${page.split("/").pop()}`;
    loadPage(page);
});

window.addEventListener("app:navigate", event => loadPage(event.detail?.page));
window.addEventListener("popstate", event => {
    currentPage = normalizePage(event.state?.page || new URLSearchParams(location.search).get("page")) || defaultPage;
    setActiveLink(currentPage);
    frame.src = new URL(currentPage, location.origin + "/").href;
});

frame?.addEventListener("load", () => {
    try {
        const childUrl = new URL(frame.contentWindow.location.href);
        if (childUrl.origin !== location.origin) return;
        const file = childUrl.pathname.split("/").filter(Boolean).slice(-2).join("/");
        const candidate = normalizePage(isStaff ? file : file.split("/").pop());
        if (candidate) {
            if (candidate !== currentPage) {
                currentPage = candidate;
                updateAddress(currentPage, true);
            }
            setActiveLink(currentPage);
            return;
        }
        if (childUrl.pathname.endsWith("/login.html") || childUrl.pathname.endsWith("/index.html")) {
            location.replace(childUrl.href);
        }
    } catch (error) {
        console.error("Could not read the current workspace page:", error);
    }
});

updateAddress(currentPage, false);
setActiveLink(currentPage);
if (frame) frame.src = new URL(currentPage, location.origin + "/").href;
