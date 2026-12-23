/* ═══════════════════════════════════════════════════════════════
   ULTIMATECRYPTOSUITE — LANDING PAGE INTERACTIONS
   - Live API health check (Render gateway + python core)
   - Browser sign-in / sign-up via the public Node gateway auth routes
   - Mobile navigation
   - Scroll effects + reveal animations
   ═══════════════════════════════════════════════════════════════ */

(function () {
    "use strict";

    const GATEWAY = "https://ultimate-crypto-node-gateway.onrender.com";
    const SESSION_KEY = "ucsuite_session";

    /* ─────────────────────────────────────────────
       1. API HEALTH CHECK
       Probes the live Render backends directly:
       the Node gateway (auth/TOTP/vault) first, then
       the Python core (crypto/forensics). api.emilyedward.me
       is not yet pointed, so it is intentionally absent.
       ───────────────────────────────────────────── */
    const HEALTH_PROBES = [
        { url: "https://ultimate-crypto-node-gateway.onrender.com/status", label: "node-gateway" },
        { url: "https://ultimate-crypto-python.onrender.com/health", label: "python-core" }
    ];

    function setStatus(state, text, latency) {
        const dot = document.getElementById("status-dot");
        const label = document.getElementById("status-text");
        const latencyEl = document.getElementById("status-latency");
        const cDot = document.getElementById("console-status-dot");
        const cText = document.getElementById("console-status-text");
        const cLog = document.getElementById("console-log");

        dot.className = "status-dot status-dot-" + state;
        label.textContent = text;
        label.className = "font-mono text-sm font-bold " +
            (state === "online" ? "text-emerald-400" : state === "offline" ? "text-red-400" : "text-cyan-300");

        if (latencyEl) {
            latencyEl.textContent = latency ? "~" + latency + "ms" : "";
            latencyEl.classList.toggle("hidden", !latency);
        }
        if (cDot) cDot.className = "status-dot status-dot-" + state;
        if (cText) cText.textContent = text.toUpperCase();
        if (cLog) cLog.textContent = state === "online"
            ? "$ curl " + HEALTH_PROBES[0].url + "\n\nHTTP/1.1 200 OK\n{ \"status\": \"online\" }"
            : "$ curl " + HEALTH_PROBES[0].url + "\n\nHTTP/1.1 000\n{ \"status\": \"unreachable\" }";
    }

    async function probe(url, timeoutMs) {
        const controller = new AbortController();
        const timer = setTimeout(function () { controller.abort(); }, timeoutMs);
        const started = performance.now();
        try {
            const res = await fetch(url, {
                method: "GET",
                mode: "cors",
                cache: "no-store",
                signal: controller.signal
            });
            return { ok: res.ok, ms: Math.round(performance.now() - started) };
        } catch (err) {
            return { ok: false, ms: Math.round(performance.now() - started) };
        } finally {
            clearTimeout(timer);
        }
    }

    async function checkHealth() {
        setStatus("checking", "CHECKING...", null);
        for (let i = 0; i < HEALTH_PROBES.length; i++) {
            const r = await probe(HEALTH_PROBES[i].url, 8000);
            if (r.ok) {
                setStatus("online", "ONLINE", r.ms);
                return;
            }
        }
        setStatus("offline", "OFFLINE", null);
    }

    /* ─────────────────────────────────────────────
       2. AUTHENTICATION (public routes, no secrets in browser)
       ───────────────────────────────────────────── */
    let authMode = "login";
    let authBusy = false;

    function authEls() {
        return {
            form: document.getElementById("auth-form"),
            panel: document.getElementById("account-panel"),
            tabs: document.querySelectorAll(".auth-tab"),
            usernameField: document.getElementById("field-username"),
            username: document.getElementById("auth-username"),
            email: document.getElementById("auth-email"),
            password: document.getElementById("auth-password"),
            message: document.getElementById("auth-message"),
            submit: document.getElementById("auth-submit-btn"),
            submitLabel: document.getElementById("auth-submit-label"),
            logout: document.getElementById("logout-btn"),
            accUsername: document.getElementById("account-username"),
            accEmail: document.getElementById("account-email"),
            accRole: document.getElementById("account-role")
        };
    }

    function setMessage(el, text, kind) {
        if (!el) return;
        if (!text) {
            el.textContent = "";
            el.className = "hidden font-mono text-xs rounded-lg px-3 py-2.5 border";
            return;
        }
        el.textContent = text;
        el.className = "font-mono text-xs rounded-lg px-3 py-2.5 border auth-alert-" + kind;
    }

    function showAccount(user) {
        const e = authEls();
        if (!e.form || !e.panel) return;
        e.accUsername.textContent = user.username || "Operator";
        e.accEmail.textContent = user.email || "";
        e.accRole.textContent = user.role || "FREE";
        e.form.classList.add("hidden");
        e.panel.classList.remove("hidden");
        e.tabs.forEach(function (tab) { tab.parentElement.classList.add("hidden"); });
    }

    function showForm(message, kind) {
        const e = authEls();
        if (!e.form || !e.panel) return;
        e.panel.classList.add("hidden");
        e.form.classList.remove("hidden");
        e.tabs.forEach(function (tab) { tab.parentElement.classList.remove("hidden"); });
        setMessage(e.message, message || "", kind || "error");
    }

    function setAuthMode(mode) {
        const e = authEls();
        authMode = mode;
        e.tabs.forEach(function (tab) {
            const active = tab.getAttribute("data-auth") === mode;
            tab.classList.toggle("auth-tab-active", active);
            tab.setAttribute("aria-selected", String(active));
        });
        e.usernameField.classList.toggle("hidden", mode !== "register");
        e.username.required = mode === "register";
        e.password.setAttribute("autocomplete", mode === "register" ? "new-password" : "current-password");
        e.submitLabel.textContent = mode === "register" ? "CREATE ACCOUNT" : "SIGN IN";
        setMessage(e.message, "", "");
    }

    function setLoading(loading) {
        const e = authEls();
        authBusy = loading;
        e.submit.disabled = loading;
        e.submit.classList.toggle("opacity-60", loading);
        e.submitLabel.textContent = loading
            ? "CONNECTING TO GATEWAY..."
            : (authMode === "register" ? "CREATE ACCOUNT" : "SIGN IN");
        if (loading) {
            setMessage(e.message, "Contacting the live gateway. Render may be waking up — this can take up to a minute.", "loading");
        }
    }

    function restoreSession() {
        try {
            const raw = sessionStorage.getItem(SESSION_KEY);
            if (!raw) return;
            const user = JSON.parse(raw);
            if (user && (user.username || user.email)) showAccount(user);
            else sessionStorage.removeItem(SESSION_KEY);
        } catch (err) {
            sessionStorage.removeItem(SESSION_KEY);
        }
    }

    function describeError(status, body, mode) {
        let serverMsg = "";
        try {
            const parsed = JSON.parse(body);
            serverMsg = parsed.message || parsed.error || "";
        } catch (err) { /* non-JSON response */ }

        if (status === 0) return "Server unreachable or still waking up. Please try again in a moment.";
        if (mode === "login") {
            if (status === 404 || /user not found/i.test(serverMsg)) return "No account found for that email. Sign up instead.";
            if (status === 401 || /wrong password/i.test(serverMsg)) return "Wrong password. Please try again.";
        }
        if (mode === "register" && (status === 400 || /user exists/i.test(serverMsg))) {
            return "This email is already used. Sign in instead.";
        }
        if (serverMsg) return serverMsg;
        return "Request failed (HTTP " + status + "). Please try again.";
    }

    async function submitAuth(event) {
        event.preventDefault();
        if (authBusy) return;
        const e = authEls();
        const email = e.email.value.trim();
        const password = e.password.value;
        const username = e.username.value.trim();

        if (!email || !password || (authMode === "register" && !username)) {
            setMessage(e.message, "Please fill in all required fields.", "error");
            return;
        }

        const payload = authMode === "register"
            ? { username: username, email: email, password: password }
            : { email: email, password: password };

        setLoading(true);
        const controller = new AbortController();
        const timer = setTimeout(function () { controller.abort(); }, 60000);
        try {
            const res = await fetch(GATEWAY + (authMode === "register" ? "/api/auth/register" : "/api/auth/login"), {
                method: "POST",
                mode: "cors",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
                signal: controller.signal
            });
            const body = await res.text();
            if (!res.ok) {
                setMessage(e.message, describeError(res.status, body, authMode), "error");
                return;
            }
            const data = JSON.parse(body);
            if (!data.token || !data.user) {
                setMessage(e.message, "Unexpected server response. Please try again.", "error");
                return;
            }
            sessionStorage.setItem(SESSION_KEY, JSON.stringify(data.user));
            e.password.value = "";
            showAccount(data.user);
        } catch (err) {
            setMessage(e.message, describeError(0, "", authMode), "error");
        } finally {
            clearTimeout(timer);
            setLoading(false);
        }
    }

    function initAuth() {
        const e = authEls();
        if (!e.form || !e.panel) return;

        e.tabs.forEach(function (tab) {
            tab.addEventListener("click", function () { setAuthMode(tab.getAttribute("data-auth")); });
        });
        e.form.addEventListener("submit", submitAuth);
        e.logout.addEventListener("click", function () {
            sessionStorage.removeItem(SESSION_KEY);
            e.password.value = "";
            showForm("Signed out.", "success");
        });

        setAuthMode("login");
        restoreSession();
    }

    /* ─────────────────────────────────────────────
       3. MOBILE NAVIGATION
       ───────────────────────────────────────────── */
    function initMobileMenu() {
        const btn = document.getElementById("mobile-menu-btn");
        const menu = document.getElementById("mobile-menu");
        if (!btn || !menu) return;

        btn.addEventListener("click", function () {
            const open = menu.classList.toggle("hidden");
            btn.setAttribute("aria-expanded", String(!open));
        });

        menu.querySelectorAll(".mobile-link").forEach(function (link) {
            link.addEventListener("click", function () {
                menu.classList.add("hidden");
                btn.setAttribute("aria-expanded", "false");
            });
        });
    }

    /* ─────────────────────────────────────────────
       4. SCROLL: sticky header + reveal animations
       ───────────────────────────────────────────── */
    function initScrollEffects() {
        const header = document.getElementById("site-header");
        const revealEls = document.querySelectorAll(".feature-card, .arch-card, .section-tag");

        function onScroll() {
            if (header) {
                header.classList.toggle("header-scrolled", window.scrollY > 24);
            }
            revealEls.forEach(function (el) {
                const rect = el.getBoundingClientRect();
                if (rect.top < window.innerHeight - 60) {
                    el.classList.add("reveal-visible");
                }
            });
        }

        /* Add reveal base classes (skip if already visible on load) */
        revealEls.forEach(function (el) {
            if (!el.classList.contains("reveal")) el.classList.add("reveal");
        });

        window.addEventListener("scroll", onScroll, { passive: true });
        onScroll();
    }

    /* ─────────────────────────────────────────────
       5. FEATURE CARD CURSOR GLOW
       ───────────────────────────────────────────── */
    function initCursorGlow() {
        document.querySelectorAll(".feature-card").forEach(function (card) {
            card.addEventListener("mousemove", function (e) {
                const rect = card.getBoundingClientRect();
                card.style.setProperty("--mx", (e.clientX - rect.left) + "px");
                card.style.setProperty("--my", (e.clientY - rect.top) + "px");
            });
        });
    }

    /* ─────────────────────────────────────────────
       BOOT
       ───────────────────────────────────────────── */
    document.addEventListener("DOMContentLoaded", function () {
        const yearEl = document.getElementById("year");
        if (yearEl) yearEl.textContent = String(new Date().getFullYear());

        initAuth();
        initMobileMenu();
        initScrollEffects();
        initCursorGlow();
        checkHealth();
        setInterval(checkHealth, 60000); /* re-check every minute */
    });
})();
