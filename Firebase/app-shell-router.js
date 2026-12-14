const role = new URL(import.meta.url).searchParams.get("role") || "admin";
const isStaff = role === "staff";
const initialFrame = document.getElementById("app-content");
const loading = document.getElementById("page-loading");
const workspace = initialFrame?.parentElement;
const allowedPages = isStaff
    ? new Set(["STAFF/dashboard.html", "STAFF/inventory.html", "STAFF/pos.html", "STAFF/sales.html", "STAFF/products.html", "STAFF/cash-flow.html", "STAFF/settings.html"])
    : new Set(["admin-dashboard.html", "inventory.html", "pos.html", "sales.html", "products.html", "cash-flow.html", "pending-transactions.html", "reports.html", "staff.html", "categories.html", "settings.html"]);
const defaultPage = isStaff ? "STAFF/dashboard.html" : "admin-dashboard.html";
let currentPage = normalizePage(new URLSearchParams(location.search).get("page")) || defaultPage;
let activeFrame = initialFrame;
let frameSerial = 0;
const pageFrames = new Map();
const readyFrames = new WeakSet();
const dataReadyFrames = new WeakSet();
const dataReadyWaiters = new WeakMap();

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

function setLoading(isLoading) {
    if (loading) loading.hidden = !isLoading;
}

function notifyFrameVisibility(frame, visible) {
    try {
        frame.contentWindow.dispatchEvent(new CustomEvent("app:workspace-visibility", { detail: { visible } }));
    } catch {
        // The frame may not have loaded yet; its load handler sends the current state.
    }
}

function setActiveLink(page) {
    const pageName = page.split("/").pop().toLowerCase();
    const selector = isStaff ? ".staff-navigation a, .staff-settings-link" : "#sidebarNav .nav-item, #settingsLink";
    document.querySelectorAll(selector).forEach(link => {
        const target = (link.dataset.page || link.getAttribute("href") || "").split("/").pop().toLowerCase();
        const active = target === pageName;
        link.classList.toggle("active", active);
        if (active) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
    });
}

async function waitForAuthorizedPage(frame) {
    const startedAt = Date.now();
    while (Date.now() - startedAt < 20000) {
        try {
            const child = frame.contentDocument;
            if (child?.readyState === "complete" && child.documentElement && !child.documentElement.classList.contains("auth-pending")) return true;
        } catch {
            return false;
        }
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    return false;
}

function setVisibleFrame(frame) {
    activeFrame = frame;
    for (const cachedFrame of pageFrames.values()) {
        const visible = cachedFrame === frame;
        cachedFrame.hidden = !visible;
        notifyFrameVisibility(cachedFrame, visible);
    }
}

function waitForPageData(frame, timeout = 25000) {
    if (dataReadyFrames.has(frame)) return Promise.resolve(true);
    return new Promise(resolve => {
        const timer = setTimeout(() => finish(false), timeout);
        const finish = ready => {
            clearTimeout(timer);
            dataReadyWaiters.delete(frame);
            resolve(ready);
        };
        dataReadyWaiters.set(frame, () => finish(true));
    });
}

window.addEventListener("message", event => {
    if (event.origin !== location.origin || event.data?.type !== "mati-page-data-ready") return;
    const frame = [...(workspace?.querySelectorAll("iframe") || [])].find(item => item.contentWindow === event.source);
    if (!frame) return;
    dataReadyFrames.add(frame);
    dataReadyWaiters.get(frame)?.();
});

window.addEventListener("message", event => {
    if (event.origin !== location.origin || event.data?.type !== "mati-profile-updated" || !isStaff) return;
    const name = String(event.data.name || "").trim();
    const accountName = document.getElementById("staffAccountName");
    if (name && accountName) accountName.textContent = name;
});

function attachFrame(frame) {
    frame.addEventListener("load", async () => {
        try {
            notifyFrameVisibility(frame, frame === activeFrame);
            const childUrl = new URL(frame.contentWindow.location.href);
            if (childUrl.origin !== location.origin) return;
            const file = childUrl.pathname.split("/").filter(Boolean).slice(-2).join("/");
            const candidate = normalizePage(isStaff ? file : file.split("/").pop());
            if (candidate) {
                const previousPage = frame.dataset.page;
                const existing = pageFrames.get(candidate);
                if (existing && existing !== frame) {
                    if (frame.dataset.refreshTarget === candidate) {
                        const authorized = await waitForAuthorizedPage(frame);
                        if (authorized) readyFrames.add(frame);
                        const dataReady = authorized && await waitForPageData(frame);
                        if (dataReady && pageFrames.get(candidate) === existing) {
                            frame.dataset.page = candidate;
                            delete frame.dataset.refreshTarget;
                            pageFrames.set(candidate, frame);
                            existing.remove();
                            if (activeFrame === existing) {
                                setVisibleFrame(frame);
                                setLoading(false);
                            }
                        } else {
                            frame.remove();
                            delete existing.dataset.refreshing;
                        }
                        return;
                    }
                    if (previousPage && pageFrames.get(previousPage) === frame) pageFrames.delete(previousPage);
                    frame.remove();
                    if (frame === activeFrame) {
                        setVisibleFrame(existing);
                        currentPage = candidate;
                        setActiveLink(candidate);
                        updateAddress(candidate, true);
                        if (readyFrames.has(existing)) {
                            readyFrames.delete(existing);
                            setLoading(true);
                            existing.contentWindow.location.reload();
                        } else {
                            setLoading(true);
                        }
                    }
                    return;
                }
                if (previousPage && previousPage !== candidate && pageFrames.get(previousPage) === frame) pageFrames.delete(previousPage);
                frame.dataset.page = candidate;
                pageFrames.set(candidate, frame);
                if (frame === activeFrame) {
                    if (candidate !== currentPage) {
                        currentPage = candidate;
                        updateAddress(currentPage, true);
                    }
                    setActiveLink(currentPage);
                }
                const authorized = await waitForAuthorizedPage(frame);
                if (authorized) readyFrames.add(frame);
                if (frame === activeFrame && frame.dataset.page === currentPage) setLoading(!authorized);
                return;
            }
            if (childUrl.pathname.endsWith("/login.html") || childUrl.pathname.endsWith("/index.html")) location.replace(childUrl.href);
        } catch (error) {
            console.error("Could not read the current workspace page:", error);
        }
    });
}

function createFrame(page, refreshTarget = null) {
    const frame = document.createElement("iframe");
    frame.className = "cached-app-frame";
    frame.name = `app-content-${++frameSerial}`;
    frame.title = `${isStaff ? "Staff" : "Admin"} ${page.split("/").pop().replace(".html", "")}`;
    frame.dataset.page = page;
    if (refreshTarget) frame.dataset.refreshTarget = page;
    frame.hidden = true;
    workspace.appendChild(frame);
    if (!refreshTarget) pageFrames.set(page, frame);
    attachFrame(frame);
    frame.src = new URL(page, location.origin + "/").href;
    return frame;
}

function refreshFrameInBackground(page, frame) {
    if (frame.dataset.refreshing === "true") return;
    frame.dataset.refreshing = "true";
    createFrame(page, frame);
}

function showPage(page, push = true) {
    const normalized = normalizePage(page);
    if (!normalized || !workspace) return;
    const existing = pageFrames.get(normalized);
    if (normalized === currentPage && existing === activeFrame) return;

    currentPage = normalized;
    setActiveLink(normalized);
    if (push) updateAddress(normalized, true);
    const target = existing || createFrame(normalized);
    setVisibleFrame(target);
    if (readyFrames.has(target)) {
        setLoading(false);
        refreshFrameInBackground(normalized, target);
        return;
    }
    setLoading(!readyFrames.has(target));
}

const prefetchedPages = new Set();
function prefetchPage(page) {
    const normalized = normalizePage(page);
    if (!normalized || prefetchedPages.has(normalized) || pageFrames.has(normalized)) return;
    prefetchedPages.add(normalized);
    const link = document.createElement("link");
    link.rel = "prefetch";
    link.as = "document";
    link.href = new URL(normalized, location.origin + "/").href;
    document.head.appendChild(link);
}

function pageFromLinkEvent(event) {
    const link = event.target.closest?.("a[href]");
    if (!link || link.id === "logoutLink" || link.id === "staffLogout" || link.target === "_blank") return null;
    const target = new URL(link.href, location.href);
    if (target.origin !== location.origin) return null;
    let page = target.pathname.split("/").filter(Boolean).join("/");
    if (isStaff && !page.startsWith("STAFF/")) page = `STAFF/${page.split("/").pop()}`;
    return page;
}

const sidebar = document.getElementById("sidebar-container");
sidebar?.addEventListener("pointerover", event => {
    const page = pageFromLinkEvent(event);
    if (page) prefetchPage(page);
});
sidebar?.addEventListener("focusin", event => {
    const page = pageFromLinkEvent(event);
    if (page) prefetchPage(page);
});
sidebar?.addEventListener("click", event => {
    const link = event.target.closest?.("a[href]");
    if (!link || link.id === "logoutLink" || link.id === "staffLogout" || link.target === "_blank" || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    const page = pageFromLinkEvent(event);
    if (!page || !normalizePage(page)) return;
    event.preventDefault();
    showPage(page);
});

window.addEventListener("app:navigate", event => showPage(event.detail?.page));
window.addEventListener("popstate", event => {
    const page = normalizePage(event.state?.page || new URLSearchParams(location.search).get("page")) || defaultPage;
    showPage(page, false);
});

if (initialFrame && workspace) {
    initialFrame.dataset.page = currentPage;
    pageFrames.set(currentPage, initialFrame);
    attachFrame(initialFrame);
    updateAddress(currentPage, false);
    setActiveLink(currentPage);
    setLoading(true);
    initialFrame.src = new URL(currentPage, location.origin + "/").href;
}
