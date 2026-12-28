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
    let otpSent = false;

    function authEls() {
        return {
            form: document.getElementById("auth-form"),
            panel: document.getElementById("account-panel"),
            tabs: document.querySelectorAll(".auth-tab"),
            tabBar: document.querySelector(".auth-tab") ? document.querySelector(".auth-tab").parentElement : null,
            usernameField: document.getElementById("field-username"),
            username: document.getElementById("auth-username"),
            email: document.getElementById("auth-email"),
            passwordField: document.getElementById("field-password"),
            password: document.getElementById("auth-password"),
            otpField: document.getElementById("field-otp"),
            otp: document.getElementById("auth-otp"),
            newPasswordField: document.getElementById("field-new-password"),
            newPassword: document.getElementById("auth-new-password"),
            message: document.getElementById("auth-message"),
            submit: document.getElementById("auth-submit-btn"),
            submitLabel: document.getElementById("auth-submit-label"),
            forgotBtn: document.getElementById("forgot-toggle-btn"),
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
        if (e.tabBar) e.tabBar.classList.add("hidden");
    }

    function showForm(message, kind) {
        const e = authEls();
        if (!e.form || !e.panel) return;
        e.panel.classList.add("hidden");
        e.form.classList.remove("hidden");
        if (e.tabBar) e.tabBar.classList.remove("hidden");
        setMessage(e.message, message || "", kind || "error");
    }

    function setAuthMode(mode) {
        const e = authEls();
        authMode = mode;
        otpSent = false;

        e.tabs.forEach(function (tab) {
            const active = tab.getAttribute("data-auth") === mode;
            tab.classList.toggle("auth-tab-active", active);
            tab.setAttribute("aria-selected", String(active));
        });

        const isRegister = mode === "register";
        const isForgot = mode === "forgot";

        e.usernameField.classList.toggle("hidden", !isRegister);
        e.username.required = isRegister;
        e.passwordField.classList.toggle("hidden", isForgot);
        e.password.required = !isForgot;
        e.otpField.classList.add("hidden");
        e.newPasswordField.classList.add("hidden");
        e.otp.required = false;
        e.newPassword.required = false;
        e.otp.value = "";
        e.newPassword.value = "";

        e.password.setAttribute("autocomplete", isRegister ? "new-password" : "current-password");
        e.submitLabel.textContent = isRegister ? "CREATE ACCOUNT" : (isForgot ? "SEND SECURITY CODE" : "SIGN IN");
        e.forgotBtn.textContent = isForgot ? "Back to Sign In" : "Forgot your security password? Recover here";
        e.forgotBtn.classList.toggle("hidden", isRegister);
        setMessage(e.message, "", "");
    }

    function setLoading(loading, label, note) {
        const e = authEls();
        authBusy = loading;
        e.submit.disabled = loading;
        e.submit.classList.toggle("opacity-60", loading);
        e.submitLabel.textContent = loading ? label : defaultSubmitLabel();
        if (loading && note) {
            setMessage(e.message, note, "loading");
        }
    }

    function defaultSubmitLabel() {
        if (authMode === "register") return "CREATE ACCOUNT";
        if (authMode === "forgot") return otpSent ? "RESET PASSWORD" : "SEND SECURITY CODE";
        return "SIGN IN";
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
        if (mode === "forgot-send") {
            if (status === 500 && /smtp|email/i.test(serverMsg)) return "Email service is not configured on the server. Contact support.";
        }
        if (mode === "forgot-reset") {
            if (status === 401 || /invalid|expired/i.test(serverMsg)) return "Invalid or expired security code. Request a new one.";
            if (status === 404 || /account not found/i.test(serverMsg)) return "No account found for that email.";
        }
        if (serverMsg) return serverMsg;
        return "Request failed (HTTP " + status + "). Please try again.";
    }

    async function postJson(path, payload) {
        const controller = new AbortController();
        const timer = setTimeout(function () { controller.abort(); }, 60000);
        try {
            const res = await fetch(GATEWAY + path, {
                method: "POST",
                mode: "cors",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
                signal: controller.signal
            });
            const body = await res.text();
            return { ok: res.ok, status: res.status, body: body };
        } catch (err) {
            return { ok: false, status: 0, body: "" };
        } finally {
            clearTimeout(timer);
        }
    }

    async function submitAuth(event) {
        event.preventDefault();
        if (authBusy) return;
        const e = authEls();
        const email = e.email.value.trim();
        const password = e.password.value;
        const username = e.username.value.trim();
        const otp = e.otp.value.trim();
        const newPassword = e.newPassword.value;

        if (authMode === "forgot") {
            if (!email) { setMessage(e.message, "Enter your registered email.", "error"); return; }
            if (!otpSent) {
                setLoading(true, "SENDING CODE...", "Contacting the live gateway. Render may be waking up — this can take up to a minute.");
                const r = await postJson("/api/auth/send-otp", { email: email });
                setLoading(false);
                if (!r.ok) { setMessage(e.message, describeError(r.status, r.body, "forgot-send"), "error"); return; }
                otpSent = true;
                e.otpField.classList.remove("hidden");
                e.newPasswordField.classList.remove("hidden");
                e.otp.required = true;
                e.newPassword.required = true;
                e.submitLabel.textContent = "RESET PASSWORD";
                setMessage(e.message, "Security code sent. Check your email inbox (and spam), then enter the code and your new password.", "success");
                return;
            }
            if (!otp || !newPassword) { setMessage(e.message, "Enter the security code and your new password.", "error"); return; }
            if (newPassword.length < 6) { setMessage(e.message, "New password must be at least 6 characters.", "error"); return; }
            setLoading(true, "RESETTING PASSWORD...", "Contacting the live gateway. Render may be waking up — this can take up to a minute.");
            const r = await postJson("/api/auth/reset-password", { email: email, otp: otp, password: newPassword });
            setLoading(false);
            if (!r.ok) { setMessage(e.message, describeError(r.status, r.body, "forgot-reset"), "error"); return; }
            e.password.value = "";
            e.otp.value = "";
            e.newPassword.value = "";
            otpSent = false;
            setAuthMode("login");
            e.email.value = email;
            setMessage(e.message, "Password updated. Sign in with your new password.", "success");
            return;
        }

        if (!email || !password || (authMode === "register" && !username)) {
            setMessage(e.message, "Please fill in all required fields.", "error");
            return;
        }

        const payload = authMode === "register"
            ? { username: username, email: email, password: password }
            : { email: email, password: password };

        setLoading(true, "CONNECTING TO GATEWAY...", "Contacting the live gateway. Render may be waking up — this can take up to a minute.");
        const r = await postJson(authMode === "register" ? "/api/auth/register" : "/api/auth/login", payload);
        setLoading(false);
        if (!r.ok) { setMessage(e.message, describeError(r.status, r.body, authMode), "error"); return; }
        let data;
        try { data = JSON.parse(r.body); } catch (err) { data = null; }
        if (!data || !data.token || !data.user) {
            setMessage(e.message, "Unexpected server response. Please try again.", "error");
            return;
        }
        sessionStorage.setItem(SESSION_KEY, JSON.stringify(data.user));
        e.password.value = "";
        showAccount(data.user);
    }

    function initAuth() {
        const e = authEls();
        if (!e.form || !e.panel) return;

        e.tabs.forEach(function (tab) {
            tab.addEventListener("click", function () { setAuthMode(tab.getAttribute("data-auth")); });
        });
        e.form.addEventListener("submit", submitAuth);
        e.forgotBtn.addEventListener("click", function () {
            if (authMode === "forgot") setAuthMode("login");
            else setAuthMode("forgot");
        });
        e.logout.addEventListener("click", function () {
            sessionStorage.removeItem(SESSION_KEY);
            e.password.value = "";
            e.otp.value = "";
            e.newPassword.value = "";
            otpSent = false;
            showForm("Signed out.", "success");
            if (e.tabBar) e.tabBar.classList.remove("hidden");
            setAuthMode("login");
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
