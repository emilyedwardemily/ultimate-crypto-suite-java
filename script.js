/* ═══════════════════════════════════════════════════════════════
   ULTIMATECRYPTOSUITE — CLOUD PLATFORM (BROWSER-FIRST)
   - Cloud landing + Sign In / Sign Up / Forgot Password on this page
   - Authenticated cloud workspace (dashboard, crypto lab, CTF arena, MFA)
   - Node.js gateway (auth, JWT, email OTP, TOTP) + FastAPI core (AES, stats)
   - No secrets / API keys embedded in the browser
   ═══════════════════════════════════════════════════════════════ */

(function () {
    "use strict";

    const GATEWAY = "https://ultimate-crypto-node-gateway.onrender.com";
    const CORE = "https://ultimate-crypto-python.onrender.com";
    const SESSION_KEY = "ucsuite_cloud_session";
    const LEGACY_SESSION_KEY = "ucsuite_session";

    let currentUser = null;
    let currentToken = null;
    let workspaceActive = false;
    let activeWsTab = "overview";

    function $(id) {
        return document.getElementById(id);
    }

    function toggleHidden(el, shouldHide) {
        if (el) el.classList.toggle("is-hidden", !!shouldHide);
    }

    function setBoxMessage(el, text, kind) {
        if (!el) return;
        if (!text) {
            el.textContent = "";
            el.classList.add("is-hidden");
            el.className = "font-mono text-xs rounded-lg px-3 py-2.5 border leading-relaxed is-hidden";
            return;
        }
        el.className = "font-mono text-xs rounded-lg px-3 py-2.5 border leading-relaxed auth-alert-" + (kind || "error");
        el.textContent = text;
    }

    function setPlainStatus(el, text, kind) {
        if (!el) return;
        el.classList.remove("is-hidden", "text-red-400", "text-emerald-400", "text-cyan-300");
        el.classList.add(kind === "error" ? "text-red-400" : kind === "ok" ? "text-emerald-400" : "text-cyan-300");
        el.textContent = text;
    }

    async function postJson(base, path, payload, timeoutMs) {
        const controller = new AbortController();
        const timer = setTimeout(function () { controller.abort(); }, timeoutMs || 60000);
        const started = performance.now();
        try {
            const res = await fetch(base + path, {
                method: "POST",
                mode: "cors",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
                signal: controller.signal
            });
            const body = await res.text();
            return {
                ok: res.ok,
                status: res.status,
                body: body,
                ms: Math.round(performance.now() - started)
            };
        } catch (err) {
            return {
                ok: false,
                status: 0,
                body: err && err.name === "AbortError" ? "Request timed out while contacting the cloud server." : "",
                ms: Math.round(performance.now() - started)
            };
        } finally {
            clearTimeout(timer);
        }
    }

    function parseBody(raw) {
        try { return JSON.parse(raw); } catch (e) { return null; }
    }

    /* ─────────────────────────────────────────────
       PURE-JS SHA-256 (hex) — used for CTF flag verification
       so plaintext flags never appear in page source
       ───────────────────────────────────────────── */
    const K256 = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];

    function rotr(x, n) {
        return ((x >>> n) | (x << (32 - n))) >>> 0;
    }

    function sha256HexSync(input) {
        const bytes = [];
        const str = String(input);
        for (let i = 0; i < str.length; i++) {
            let code = str.charCodeAt(i);
            if (code < 0x80) {
                bytes.push(code);
            } else if (code < 0x800) {
                bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
            } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
                const next = str.charCodeAt(i + 1);
                const cp = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
                bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
                i++;
            } else {
                bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
            }
        }

        const bitLenHi = Math.floor((bytes.length * 8) / 0x100000000);
        const bitLenLo = (bytes.length * 8) >>> 0;
        bytes.push(0x80);
        while (bytes.length % 64 !== 56) bytes.push(0);

        for (let s = 24; s >= 0; s -= 8) bytes.push((bitLenHi >>> s) & 0xff);
        for (let s = 24; s >= 0; s -= 8) bytes.push((bitLenLo >>> s) & 0xff);

        let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
        let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
        const w = new Uint32Array(64);

        for (let offset = 0; offset < bytes.length; offset += 64) {
            for (let i = 0; i < 16; i++) {
                const j = offset + i * 4;
                w[i] = ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) >>> 0;
            }
            for (let i = 16; i < 64; i++) {
                const s0 = (rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)) >>> 0;
                const s1 = (rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)) >>> 0;
                w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
            }

            let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;

            for (let i = 0; i < 64; i++) {
                const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
                const ch = ((e & f) ^ (~e & g)) >>> 0;
                const temp1 = (h + S1 + ch + K256[i] + w[i]) >>> 0;
                const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
                const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
                const temp2 = (S0 + maj) >>> 0;

                h = g;
                g = f;
                f = e;
                e = (d + temp1) >>> 0;
                d = c;
                c = b;
                b = a;
                a = (temp1 + temp2) >>> 0;
            }

            h0 = (h0 + a) >>> 0;
            h1 = (h1 + b) >>> 0;
            h2 = (h2 + c) >>> 0;
            h3 = (h3 + d) >>> 0;
            h4 = (h4 + e) >>> 0;
            h5 = (h5 + f) >>> 0;
            h6 = (h6 + g) >>> 0;
            h7 = (h7 + h) >>> 0;
        }

        return [h0, h1, h2, h3, h4, h5, h6, h7]
            .map(function (n) { return ("00000000" + n.toString(16)).slice(-8); })
            .join("");
    }

    /* ─────────────────────────────────────────────
       1. HEALTH CHECK & PLATFORM TELEMETRY
       ───────────────────────────────────────────── */
    async function probeGet(url, timeoutMs) {
        const controller = new AbortController();
        const timer = setTimeout(function () { controller.abort(); }, timeoutMs || 10000);
        const started = performance.now();
        try {
            const res = await fetch(url, { method: "GET", mode: "cors", cache: "no-store", signal: controller.signal });
            return { ok: res.ok, ms: Math.round(performance.now() - started) };
        } catch (err) {
            return { ok: false, ms: Math.round(performance.now() - started) };
        } finally {
            clearTimeout(timer);
        }
    }

    function setHealthUI(state, text, latency) {
        const dot = $("status-dot");
        const label = $("status-text");
        const latencyEl = $("status-latency");
        const cDot = $("console-status-dot");
        const cText = $("console-status-text");
        const cLog = $("console-log");

        if (dot) dot.className = "status-dot status-dot-" + state;
        if (label) {
            label.textContent = text;
            label.className = "font-mono text-sm font-bold " +
                (state === "online" ? "text-emerald-400" : state === "offline" ? "text-red-400" : "text-cyan-300");
        }
        if (latencyEl) {
            latencyEl.textContent = latency ? "~" + latency + "ms" : "";
            toggleHidden(latencyEl, !latency);
        }
        if (cDot) cDot.className = "status-dot status-dot-" + state;
        if (cText) cText.textContent = text.toUpperCase();
        if (cLog) {
            cLog.textContent = state === "online"
                ? "$ curl " + GATEWAY + "/status\n\nHTTP/1.1 200 OK\n{ \"status\": \"Online\", \"db\": true }"
                : "$ curl " + GATEWAY + "/status\n\n{ \"status\": \"unreachable\" }";
        }
    }

    async function checkHealth() {
        setHealthUI("checking", "CHECKING...", null);
        const results = await Promise.all([
            probeGet(GATEWAY + "/status", 12000),
            probeGet(CORE + "/health", 12000)
        ]);
        const gwOk = results[0].ok;
        const coreOk = results[1].ok;
        if (gwOk && coreOk) {
            setHealthUI("online", "ONLINE", Math.max(results[0].ms, results[1].ms));
        } else if (gwOk || coreOk) {
            setHealthUI("online", gwOk ? "GATEWAY ONLINE" : "CORE ONLINE", results[0].ms || results[1].ms);
        } else {
            setHealthUI("offline", "OFFLINE", null);
        }
    }

    async function loadPlatformStats() {
        try {
            const controller = new AbortController();
            const timer = setTimeout(function () { controller.abort(); }, 20000);
            const res = await fetch(CORE + "/dashboard/stats", { mode: "cors", cache: "no-store", signal: controller.signal });
            clearTimeout(timer);
            if (!res.ok) return;
            const d = await res.json();
            const map = {
                "stat-users": d.totalUsers,
                "stat-solved": d.ctfChallengesSolved,
                "stat-encryptions": d.totalEncryptions,
                "stat-uptime": d.uptime ? d.uptime : "99.9%",
                "ws-stat-users": d.totalUsers,
                "ws-stat-solved": d.ctfChallengesSolved,
                "ws-stat-enc": d.totalEncryptions,
                "ws-stat-uptime": d.uptime ? d.uptime : "99.9%"
            };
            Object.keys(map).forEach(function (id) {
                const el = $(id);
                if (el && map[id] !== undefined && map[id] !== null) el.textContent = String(map[id]);
            });
        } catch (err) {
            /* telemetry is decorative; ignore network errors */
        }
    }

    /* ─────────────────────────────────────────────
       2. SESSION & VIEW ROUTING
       ───────────────────────────────────────────── */
    function saveSession(user, token) {
        try {
            localStorage.setItem(SESSION_KEY, JSON.stringify({ user: user, token: token, ts: Date.now() }));
            sessionStorage.removeItem(LEGACY_SESSION_KEY);
        } catch (err) { /* storage disabled */ }
    }

    function getSavedSession() {
        try {
            const raw = localStorage.getItem(SESSION_KEY) || sessionStorage.getItem(LEGACY_SESSION_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (!parsed || !parsed.user || !(parsed.user.email || parsed.user.username)) return null;
            if (!parsed.token && !localStorage.getItem(SESSION_KEY)) {
                /* legacy sessionStorage entry had only user object */
                return { user: parsed, token: null };
            }
            return parsed;
        } catch (err) {
            return null;
        }
    }

    function clearSession() {
        try {
            localStorage.removeItem(SESSION_KEY);
            sessionStorage.removeItem(LEGACY_SESSION_KEY);
        } catch (err) { /* ignore */ }
        currentUser = null;
        currentToken = null;
    }

    function setView(mode) {
        const landing = $("landing-view");
        const workspace = $("workspace-view");
        const hLanding = $("header-landing-links");
        const hWs = $("header-ws-links");
        const hAuth = $("header-auth-actions");
        const hUser = $("header-user-actions");

        workspaceActive = mode === "workspace";
        toggleHidden(landing, workspaceActive);
        toggleHidden(workspace, !workspaceActive);
        toggleHidden(hLanding, workspaceActive);
        toggleHidden(hWs, !workspaceActive);
        toggleHidden(hAuth, workspaceActive || !!currentUser);
        toggleHidden(hUser, !currentUser);

        if (workspaceActive) {
            switchWsTab(activeWsTab);
        }
    }

    function openAuth(mode) {
        setView("landing");
        setAuthMode(mode);
        closeMobileMenu();
        const card = $("account");
        if (card) card.scrollIntoView({ behavior: "smooth", block: "start" });
        setTimeout(function () {
            if (mode === "register") $("auth-username") && $("auth-username").focus();
            else if ($("auth-email")) $("auth-email").focus();
        }, 350);
    }

    function handleHashRoute() {
        const hash = (window.location.hash || "").toLowerCase();
        if (hash === "#login" || hash === "#signin") {
            openAuth("login");
        } else if (hash === "#signup" || hash === "#register") {
            openAuth("register");
        } else if (hash === "#forgot" || hash === "#forgot-password") {
            openAuth("forgot");
        }
    }

    /* ─────────────────────────────────────────────
       3. AUTHENTICATION (login, register, forgot password)
       ───────────────────────────────────────────── */
    let authMode = "login";
    let authBusy = false;
    let otpSent = false;

    function authEls() {
        return {
            form: $("auth-form"),
            panel: $("account-panel"),
            tabs: document.querySelectorAll(".auth-tab[data-auth]"),
            tabBar: document.querySelector("#account [role='tablist']"),
            subtitle: $("auth-subtitle"),
            usernameField: $("field-username"),
            username: $("auth-username"),
            email: $("auth-email"),
            passwordField: $("field-password"),
            password: $("auth-password"),
            otpField: $("field-otp"),
            otp: $("auth-otp"),
            newPasswordField: $("field-new-password"),
            newPassword: $("auth-new-password"),
            message: $("auth-message"),
            submit: $("auth-submit-btn"),
            submitLabel: $("auth-submit-label"),
            forgotBtn: $("forgot-toggle-btn"),
            switchBtn: $("auth-switch-mode-btn"),
            logout: $("logout-btn")
        };
    }

    function defaultSubmitLabel() {
        if (authMode === "register") return "CREATE FREE ACCOUNT";
        if (authMode === "forgot") return otpSent ? "RESET PASSWORD" : "SEND SECURITY CODE";
        return "SIGN IN";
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

        toggleHidden(e.tabBar, isForgot);
        toggleHidden(e.usernameField, !isRegister);
        e.username.required = isRegister;
        toggleHidden(e.passwordField, isForgot);
        e.password.required = !isForgot;
        toggleHidden(e.otpField, true);
        toggleHidden(e.newPasswordField, true);
        e.otp.required = false;
        e.newPassword.required = false;
        e.otp.value = "";
        e.newPassword.value = "";

        e.password.setAttribute("autocomplete", isRegister ? "new-password" : "current-password");
        e.submitLabel.textContent = defaultSubmitLabel();

        if (e.subtitle) {
            e.subtitle.textContent = isRegister
                ? "Create a free account — sign in once and compute from any device."
                : (isForgot
                    ? "We will send a 6-digit security code to your email address."
                    : "Enter your credentials to open your cloud workspace.");
        }
        if (e.forgotBtn) {
            e.forgotBtn.textContent = isForgot ? "← Back to Sign In" : "Forgot password?";
            toggleHidden(e.forgotBtn, isRegister);
        }
        if (e.switchBtn) {
            if (isForgot) {
                e.switchBtn.textContent = "Back to Sign In";
            } else if (isRegister) {
                e.switchBtn.textContent = "Already registered? Sign in";
            } else {
                e.switchBtn.textContent = "Need an account? Sign up";
            }
        }
        setBoxMessage(e.message, "", "");
    }

    function setLoading(loading, label, note) {
        const e = authEls();
        authBusy = loading;
        if (e.submit) {
            e.submit.disabled = loading;
            e.submit.classList.toggle("opacity-60", loading);
        }
        if (e.submitLabel) e.submitLabel.textContent = loading ? label : defaultSubmitLabel();
        if (loading && note) setBoxMessage(e.message, note, "loading");
    }

    function describeAuthError(status, body, mode) {
        const parsed = parseBody(body);
        const serverMsg = parsed ? (parsed.message || parsed.error || (Array.isArray(parsed.detail) ? parsed.detail[0].msg : parsed.detail) || "") : "";

        if (status === 0) return "Cloud server unreachable or waking up from sleep. Please wait a few seconds and try again.";
        if (mode === "login") {
            if (status === 404 || /user not found/i.test(serverMsg)) return "No account found for that email. Create an account via the Sign Up tab.";
            if (status === 401 || /wrong password/i.test(serverMsg)) return "Incorrect password. Try again or use Forgot password?";
        }
        if (mode === "register") {
            if (status === 400 || /user exists/i.test(serverMsg)) return "An account with this email already exists. Switch to Sign In.";
        }
        if (mode === "forgot-send") {
            if (status === 500 && /smtp|email/i.test(serverMsg)) return "Email service is temporarily unavailable on the server. Please try again later.";
        }
        if (mode === "forgot-reset") {
            if (status === 401 || /invalid|expired/i.test(serverMsg)) return "Invalid or expired security code. Request a new code and try again.";
            if (status === 404 || /account not found/i.test(serverMsg)) return "No account found for that email address.";
        }
        if (serverMsg) return String(serverMsg);
        return "Request failed (HTTP " + status + "). Please try again.";
    }

    function isValidEmail(email) {
        return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    }

    function populateUserUI(user) {
        const username = user.username || "Operator";
        const email = user.email || "";
        const role = user.role || "FREE";

        const map = {
            "nav-username": username,
            "nav-role": role,
            "account-username": username,
            "account-email": email,
            "account-role": role,
            "ov-username": username,
            "ov-email": email,
            "sec-username": username,
            "sec-email": email,
            "sec-role": role
        };
        Object.keys(map).forEach(function (id) {
            const el = $(id);
            if (el) el.textContent = map[id];
        });
        const title = $("ws-welcome-title");
        if (title) title.textContent = "Welcome back, " + username;
        const wEmail = $("ws-welcome-email");
        if (wEmail) wEmail.textContent = email + "  •  Role: " + role;
    }

    function enterWorkspace(user, token, freshLogin) {
        currentUser = user;
        currentToken = token || null;
        if (token) saveSession(user, token);
        populateUserUI(user);
        activeWsTab = freshLogin ? "overview" : activeWsTab;
        setView("workspace");
        setAuthMode("login");
        renderCtfGrid();
        updateCtfStats();
        loadPlatformStats();
        window.scrollTo({ top: 0, behavior: "smooth" });
        if (freshLogin && window.location.hash) {
            try { history.replaceState(null, "", window.location.pathname); } catch (e) { /* ignore */ }
        }
    }

    async function submitAuth(event) {
        event.preventDefault();
        if (authBusy) return;
        const e = authEls();

        const email = e.email.value.trim().toLowerCase();
        const password = e.password.value;
        const username = e.username.value.trim();
        const otp = e.otp.value.trim();
        const newPassword = e.newPassword.value;

        if (authMode === "forgot") {
            if (!email || !isValidEmail(email)) {
                setBoxMessage(e.message, "Enter a valid email address for your account.", "error");
                return;
            }
            if (!otpSent) {
                setLoading(true, "SENDING CODE...", "Contacting the cloud gateway — sending a security code to your email...");
                const r = await postJson(GATEWAY, "/api/auth/send-otp", { email: email });
                setLoading(false);
                if (!r.ok) {
                    setBoxMessage(e.message, describeAuthError(r.status, r.body, "forgot-send"), "error");
                    return;
                }
                otpSent = true;
                toggleHidden(e.otpField, false);
                toggleHidden(e.newPasswordField, false);
                e.otp.required = true;
                e.newPassword.required = true;
                if (e.submitLabel) e.submitLabel.textContent = defaultSubmitLabel();
                if (e.subtitle) e.subtitle.textContent = "Check your email inbox (and spam) for the 6-digit code.";
                setBoxMessage(e.message, "Security code sent to " + email + ". Enter the code and your new password below (code expires in 5 minutes).", "success");
                e.otp.focus();
                return;
            }
            if (!/^\d{6}$/.test(otp)) {
                setBoxMessage(e.message, "Enter the 6-digit numeric security code from your email.", "error");
                return;
            }
            if (!newPassword || newPassword.length < 6) {
                setBoxMessage(e.message, "Your new password must be at least 6 characters.", "error");
                return;
            }
            setLoading(true, "RESETTING PASSWORD...", "Verifying security code and updating your password...");
            const r = await postJson(GATEWAY, "/api/auth/reset-password", { email: email, otp: otp, password: newPassword });
            setLoading(false);
            if (!r.ok) {
                setBoxMessage(e.message, describeAuthError(r.status, r.body, "forgot-reset"), "error");
                return;
            }
            const keepEmail = email;
            e.password.value = "";
            setAuthMode("login");
            e.email.value = keepEmail;
            setBoxMessage(e.message, "Password updated successfully! Sign in now with your new password.", "success");
            return;
        }

        if (!email || !isValidEmail(email)) {
            setBoxMessage(e.message, "Please enter a valid email address.", "error");
            return;
        }
        if (!password) {
            setBoxMessage(e.message, "Please enter your password.", "error");
            return;
        }
        if (authMode === "register") {
            if (!username) {
                setBoxMessage(e.message, "Please choose a username for your account.", "error");
                e.username.focus();
                return;
            }
            if (password.length < 6) {
                setBoxMessage(e.message, "Password must be at least 6 characters long.", "error");
                return;
            }
        }

        const payload = authMode === "register"
            ? { username: username, email: email, password: password }
            : { email: email, password: password };

        setLoading(true, authMode === "register" ? "CREATING ACCOUNT..." : "SIGNING IN...", "Contacting the live cloud gateway. If the server was sleeping this can take up to a minute.");
        const r = await postJson(GATEWAY, authMode === "register" ? "/api/auth/register" : "/api/auth/login", payload);
        setLoading(false);
        if (!r.ok) {
            setBoxMessage(e.message, describeAuthError(r.status, r.body, authMode), "error");
            return;
        }
        const data = parseBody(r.body);
        if (!data || !data.token || !data.user) {
            setBoxMessage(e.message, "Unexpected response from cloud server. Please try again.", "error");
            return;
        }
        e.password.value = "";
        enterWorkspace(data.user, data.token, true);
    }

    function logout() {
        clearSession();
        const e = authEls();
        if (e.password) e.password.value = "";
        if (e.otp) e.otp.value = "";
        if (e.newPassword) e.newPassword.value = "";
        otpSent = false;
        setView("landing");
        setAuthMode("login");
        setBoxMessage(e.message, "You have been signed out of your cloud account.", "success");
        window.scrollTo({ top: 0, behavior: "smooth" });
    }

    function initAuth() {
        const e = authEls();
        if (!e.form) return;

        e.tabs.forEach(function (tab) {
            tab.addEventListener("click", function () { setAuthMode(tab.getAttribute("data-auth")); });
        });
        e.form.addEventListener("submit", submitAuth);

        if (e.forgotBtn) {
            e.forgotBtn.addEventListener("click", function () {
                setAuthMode(authMode === "forgot" ? "login" : "forgot");
            });
        }
        if (e.switchBtn) {
            e.switchBtn.addEventListener("click", function () {
                if (authMode === "login") setAuthMode("register");
                else setAuthMode("login");
            });
        }

        const togglePw = $("toggle-password-btn");
        if (togglePw && e.password) {
            togglePw.addEventListener("click", function () {
                const hidden = e.password.type === "password";
                e.password.type = hidden ? "text" : "password";
                togglePw.textContent = hidden ? "Hide" : "Show";
            });
        }

        document.querySelectorAll("[data-open-auth]").forEach(function (btn) {
            btn.addEventListener("click", function () {
                openAuth(btn.getAttribute("data-open-auth") || "login");
            });
        });

        const brand = $("brand-link");
        if (brand) {
            brand.addEventListener("click", function (ev) {
                if (workspaceActive) {
                    ev.preventDefault();
                    switchWsTab("overview");
                    setView("workspace");
                    window.scrollTo({ top: 0, behavior: "smooth" });
                }
            });
        }

        ["logout-btn", "ws-logout-btn", "nav-logout-btn"].forEach(function (id) {
            const btn = $(id);
            if (btn) btn.addEventListener("click", logout);
        });

        const navWsBtn = $("nav-ws-btn");
        if (navWsBtn) {
            navWsBtn.addEventListener("click", function () {
                setView("workspace");
                window.scrollTo({ top: 0, behavior: "smooth" });
            });
        }

        setAuthMode("login");

        const saved = getSavedSession();
        if (saved && saved.user) {
            currentUser = saved.user;
            currentToken = saved.token || null;
            enterWorkspace(saved.user, saved.token, false);
        }
    }

    /* ─────────────────────────────────────────────
       4. WORKSPACE NAVIGATION
       ───────────────────────────────────────────── */
    function switchWsTab(name) {
        activeWsTab = name || "overview";
        document.querySelectorAll(".ws-panel").forEach(function (panel) {
            toggleHidden(panel, panel.id !== "ws-panel-" + activeWsTab);
        });
        document.querySelectorAll(".ws-tab[data-ws-tab]").forEach(function (btn) {
            const active = btn.getAttribute("data-ws-tab") === activeWsTab;
            btn.classList.toggle("ws-tab-active", active);
            if (active) {
                btn.classList.add("text-emerald-400", "border-emerald-500/40");
            } else {
                btn.classList.remove("text-emerald-400");
            }
        });
        if (activeWsTab === "ctf") renderCtfGrid();
    }

    function initWorkspaceNav() {
        document.querySelectorAll(".ws-tab[data-ws-tab]").forEach(function (btn) {
            btn.addEventListener("click", function () {
                if (!currentUser) return;
                if (!workspaceActive) setView("workspace");
                switchWsTab(btn.getAttribute("data-ws-tab"));
            });
        });

        document.querySelectorAll("[data-ws-goto]").forEach(function (btn) {
            btn.addEventListener("click", function () {
                switchWsTab(btn.getAttribute("data-ws-goto"));
                window.scrollTo({ top: 0, behavior: "smooth" });
            });
        });

        const viewSiteBtn = $("ws-view-site-btn");
        if (viewSiteBtn) {
            viewSiteBtn.addEventListener("click", function () {
                setView("landing");
                window.scrollTo({ top: 0, behavior: "smooth" });
            });
        }

        switchWsTab("overview");
    }

    /* ─────────────────────────────────────────────
       4b. UC-LABS (browser tools)
       ───────────────────────────────────────────── */
    function switchLabPanel(name) {
        document.querySelectorAll(".lab-panel").forEach(function (panel) {
            toggleHidden(panel, panel.id !== "lab-" + name);
        });
        document.querySelectorAll(".labs-nav-btn[data-lab]").forEach(function (btn) {
            const active = btn.getAttribute("data-lab") === name;
            btn.classList.toggle("ws-subtab-active", active);
        });
    }

    function hexFromBuffer(buf) {
        return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, "0"); }).join("");
    }

    async function webHash(algorithm, text) {
        const data = new TextEncoder().encode(text);
        const digest = await crypto.subtle.digest(algorithm, data);
        return hexFromBuffer(digest);
    }

    async function webHmac(algorithm, keyText, text) {
        const enc = new TextEncoder();
        const key = await crypto.subtle.importKey("raw", enc.encode(keyText), { name: "HMAC", hash: { name: algorithm } }, false, ["sign"]);
        const sig = await crypto.subtle.sign("HMAC", key, enc.encode(text));
        return hexFromBuffer(sig);
    }

    function hexToBits(hex) {
        let bits = "";
        for (let i = 0; i < hex.length; i++) {
            bits += parseInt(hex[i], 16).toString(2).padStart(4, "0");
        }
        return bits;
    }

    function countBitDiff(hexA, hexB) {
        const a = hexToBits(hexA);
        const b = hexToBits(hexB);
        const len = Math.max(a.length, b.length);
        let diff = 0;
        for (let i = 0; i < len; i++) {
            if ((a[i] || "0") !== (b[i] || "0")) diff += 1;
        }
        return { diff: diff, total: len };
    }

    function calcEntropy(text) {
        if (!text) return 0;
        const freq = Object.create(null);
        for (let i = 0; i < text.length; i++) {
            const ch = text[i];
            freq[ch] = (freq[ch] || 0) + 1;
        }
        let entropy = 0;
        const len = text.length;
        Object.keys(freq).forEach(function (ch) {
            const p = freq[ch] / len;
            entropy -= p * Math.log2(p);
        });
        return entropy;
    }

    function renderFrequencyChart(text) {
        const chart = $("lab-freq-chart");
        if (!chart) return;
        const counts = {};
        const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
        for (let i = 0; i < letters.length; i++) counts[letters[i]] = 0;
        let total = 0;
        for (let i = 0; i < text.length; i++) {
            const c = text[i].toUpperCase();
            if (c >= "A" && c <= "Z") { counts[c] += 1; total += 1; }
        }
        const max = Math.max(1, ...letters.split("").map(function (l) { return counts[l]; }));
        chart.innerHTML = "";
        letters.split("").forEach(function (l) {
            const count = counts[l];
            const pct = total ? ((count / total) * 100) : 0;
            const width = Math.round((count / max) * 100);
            const row = document.createElement("div");
            row.className = "flex items-center gap-2";
            row.innerHTML = '<span class="w-4 text-slate-500">' + l + '</span>' +
                '<div class="flex-1 h-2 bg-[#060a12] rounded overflow-hidden"><div class="h-full bg-emerald-500/70" style="width:' + width + '%"></div></div>' +
                '<span class="w-14 text-right text-slate-400">' + pct.toFixed(1) + '%</span>';
            chart.appendChild(row);
        });
        return { total: total, unique: new Set((text.toUpperCase().match(/[A-Z]/g) || [])).size };
    }

    async function runBitFlipDemo() {
        const out = $("lab-bitflip-output");
        const input = ($("lab-bitflip-input").value || "").trim();
        const passphrase = $("lab-bitflip-key").value || "";
        if (!input || !passphrase) {
            if (out) out.textContent = "Enter plaintext and a passphrase.";
            return;
        }
        if (out) out.textContent = "Running AES-GCM encrypt -> flip 1 bit -> decrypt ...";
        try {
            const enc = new TextEncoder();
            const keyMaterial = await crypto.subtle.importKey("raw", enc.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
            const key = await crypto.subtle.deriveKey(
                { name: "PBKDF2", salt: enc.encode("uc-labs-bitflip-salt"), iterations: 100000, hash: "SHA-256" },
                keyMaterial,
                { name: "AES-GCM", length: 256 },
                false,
                ["encrypt", "decrypt"]
            );
            const iv = crypto.getRandomValues(new Uint8Array(12));
            const cipherBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, key, enc.encode(input));
            const cipher = new Uint8Array(cipherBuf);
            const flipped = new Uint8Array(cipher);
            const byteIndex = Math.floor(flipped.length / 2);
            flipped[byteIndex] = flipped[byteIndex] ^ 0x01;
            let decryptResult = "";
            try {
                const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv }, key, flipped.buffer);
                decryptResult = "UNEXPECTED: decrypted to \"" + new TextDecoder().decode(plainBuf) + "\"";
            } catch (e) {
                decryptResult = "DECRYPT FAILED (expected): " + (e && e.name ? e.name : "error") + " — integrity/auth tag rejected the tampered ciphertext.";
            }
            if (out) out.textContent =
                "Original ciphertext (hex, first 32 bytes): " + hexFromBuffer(cipher.slice(0, 32)) + (cipher.length > 32 ? "..." : "") + "\n" +
                "Flipped byte index: " + byteIndex + " (bit 0 toggled)\n" +
                "Tampered  ciphertext (hex, first 32 bytes): " + hexFromBuffer(flipped.slice(0, 32)) + (flipped.length > 32 ? "..." : "") + "\n\n" +
                decryptResult;
        } catch (err) {
            if (out) out.textContent = "Bit-flip demo error: " + (err && err.message ? err.message : String(err));
        }
    }

    function initLabs() {
        document.querySelectorAll(".labs-nav-btn[data-lab]").forEach(function (btn) {
            btn.addEventListener("click", function () {
                switchLabPanel(btn.getAttribute("data-lab"));
            });
        });
        switchLabPanel("crypto-lab");

        const hashBtn = $("lab-hash-run-btn");
        const hmacBtn = $("lab-hmac-run-btn");
        const copyBtn = $("lab-hash-copy-btn");
        const avalancheBtn = $("lab-avalanche-run-btn");
        const pbkdf2Btn = $("lab-pbkdf2-run-btn");
        const freqBtn = $("lab-freq-btn");
        const entropyBtn = $("lab-entropy-btn");
        const bitflipBtn = $("lab-bitflip-run-btn");

        if (hashBtn) hashBtn.addEventListener("click", async function () {
            const status = $("lab-hash-status");
            const input = $("lab-hash-input").value || "";
            const algo = $("lab-hash-algo").value || "SHA-256";
            try {
                setPlainStatus(status, "Hashing locally...", "loading");
                $("lab-hash-output").value = await webHash(algo, input);
                setPlainStatus(status, algo + " computed locally in your browser.", "ok");
            } catch (err) {
                setPlainStatus(status, "Hash failed: " + (err && err.message ? err.message : String(err)), "err");
            }
        });

        if (hmacBtn) hmacBtn.addEventListener("click", async function () {
            const status = $("lab-hash-status");
            const input = $("lab-hash-input").value || "";
            const algo = $("lab-hash-algo").value || "SHA-256";
            const key = $("lab-hmac-key").value || "";
            if (!key) { setPlainStatus(status, "Enter an HMAC key.", "warn"); return; }
            try {
                setPlainStatus(status, "Computing HMAC locally...", "loading");
                $("lab-hash-output").value = await webHmac(algo, key, input);
                setPlainStatus(status, "HMAC-" + algo.replace("SHA-", "SHA") + " computed locally.", "ok");
            } catch (err) {
                setPlainStatus(status, "HMAC failed: " + (err && err.message ? err.message : String(err)), "err");
            }
        });

        if (copyBtn) copyBtn.addEventListener("click", function () { copyText($("lab-hash-output").value, copyBtn); });

        if (avalancheBtn) avalancheBtn.addEventListener("click", async function () {
            const a = $("lab-avalanche-a").value || "";
            const b = $("lab-avalanche-b").value || "";
            try {
                const ha = await webHash("SHA-256", a);
                const hb = await webHash("SHA-256", b);
                const r = countBitDiff(ha, hb);
                const pct = ((r.diff / r.total) * 100);
                $("avalanche-bits").textContent = r.diff + " / " + r.total;
                $("avalanche-ratio").textContent = pct.toFixed(2) + "%";
                $("avalanche-verdict").textContent = pct > 35 && pct < 65 ? "Strong avalanche" : "Noticeable difference";
                $("avalanche-details").textContent = "A: " + ha + "\nB: " + hb;
            } catch (err) {
                $("avalanche-details").textContent = "Avalanche error: " + (err && err.message ? err.message : String(err));
            }
        });

        if (pbkdf2Btn) pbkdf2Btn.addEventListener("click", async function () {
            const status = $("lab-pbkdf2-status");
            const pass = $("lab-pbkdf2-pass").value || "";
            const salt = $("lab-pbkdf2-salt").value || "";
            const iterations = Math.max(1000, Math.min(500000, parseInt($("lab-pbkdf2-iter").value || "100000", 10) || 100000));
            $("lab-pbkdf2-iter").value = String(iterations);
            if (!pass) { setPlainStatus(status, "Enter a password.", "warn"); return; }
            try {
                setPlainStatus(status, "Deriving key locally (" + iterations.toLocaleString() + " iterations)...", "loading");
                const enc = new TextEncoder();
                const keyMaterial = await crypto.subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveBits"]);
                const bits = await crypto.subtle.deriveBits(
                    { name: "PBKDF2", salt: enc.encode(salt), iterations: iterations, hash: "SHA-256" },
                    keyMaterial,
                    256
                );
                $("lab-pbkdf2-output").value = hexFromBuffer(bits);
                setPlainStatus(status, "PBKDF2-SHA256 derived 256-bit key locally.", "ok");
            } catch (err) {
                setPlainStatus(status, "PBKDF2 failed: " + (err && err.message ? err.message : String(err)), "err");
            }
        });

        if (freqBtn) freqBtn.addEventListener("click", function () {
            const text = $("lab-analysis-input").value || "";
            renderFrequencyChart(text);
            const ent = calcEntropy(text);
            $("lab-entropy-value").textContent = ent.toFixed(4) + " bits/char";
            $("lab-input-len").textContent = String(text.length);
            $("lab-unique-chars").textContent = String(new Set(text.split("")).size);
            setPlainStatus($("lab-analysis-status"), "Frequency analysis computed locally.", "ok");
        });

        if (entropyBtn) entropyBtn.addEventListener("click", function () {
            const text = $("lab-analysis-input").value || "";
            const ent = calcEntropy(text);
            $("lab-entropy-value").textContent = ent.toFixed(4) + " bits/char";
            $("lab-input-len").textContent = String(text.length);
            $("lab-unique-chars").textContent = String(new Set(text.split("")).size);
            setPlainStatus($("lab-analysis-status"), "Entropy computed locally. Higher ≈ more random/compressed/encrypted.", "ok");
        });

        if (bitflipBtn) bitflipBtn.addEventListener("click", runBitFlipDemo);
    }

    /* ─────────────────────────────────────────────
       5. CRYPTO LAB (Cloud AES + Classical + Hash)
       ───────────────────────────────────────────── */
    async function copyText(text, buttonEl) {
        if (!text) return;
        const original = buttonEl ? buttonEl.textContent : "";
        try {
            if (navigator.clipboard && window.isSecureContext) {
                await navigator.clipboard.writeText(text);
            } else {
                const ta = document.createElement("textarea");
                ta.value = text;
                document.body.appendChild(ta);
                ta.select();
                document.execCommand("copy");
                document.body.removeChild(ta);
            }
            if (buttonEl) {
                buttonEl.textContent = "Copied!";
                setTimeout(function () { buttonEl.textContent = original; }, 1800);
            }
        } catch (err) {
            if (buttonEl) {
                buttonEl.textContent = "Select & copy manually";
                setTimeout(function () { buttonEl.textContent = original; }, 2000);
            }
        }
    }

    async function runCloudAes(mode) {
        const input = $("aes-input").value;
        const key = $("aes-key").value;
        if (!input.trim()) {
            setPlainStatus($("aes-status"), "Please enter text or ciphertext to process.", "error");
            return;
        }
        if (!key) {
            setPlainStatus($("aes-status"), "Please enter a secret passphrase / key.", "error");
            return;
        }

        const encBtn = $("aes-encrypt-btn");
        const decBtn = $("aes-decrypt-btn");
        encBtn.disabled = decBtn.disabled = true;
        setPlainStatus($("aes-status"), "Processing on the cloud FastAPI crypto engine (" + (mode === "encrypt" ? "encrypt" : "decrypt") + ")... if the core was asleep, cold start may take ~30s.", "info");

        const r = await postJson(CORE, mode === "encrypt" ? "/encrypt" : "/decrypt", { data: input, key: key }, 90000);
        encBtn.disabled = decBtn.disabled = false;

        if (!r.ok) {
            const p = parseBody(r.body);
            setPlainStatus($("aes-status"), mode === "decrypt"
                ? "Decryption failed — check that the ciphertext and passphrase match. " + (p && p.detail ? "(" + p.detail + ")" : "")
                : "Cloud engine error (" + (r.status || "network") + "). Please try again.", "error");
            return;
        }
        const data = parseBody(r.body);
        if (data && typeof data.result === "string") {
            $("aes-output").value = data.result;
            setPlainStatus($("aes-status"), (mode === "encrypt" ? "Encrypted" : "Decrypted") + " in the cloud in " + r.ms + "ms. Copy the result below.", "ok");
        } else {
            setPlainStatus($("aes-status"), "Unexpected response from cloud engine.", "error");
        }
    }

    function shiftCipherChar(ch, amount) {
        const code = ch.charCodeAt(0);
        if (code >= 65 && code <= 90) return String.fromCharCode(((code - 65 + amount) % 26 + 26) % 26 + 65);
        if (code >= 97 && code <= 122) return String.fromCharCode(((code - 97 + amount) % 26 + 26) % 26 + 97);
        return ch;
    }

    function caesarText(text, shift) {
        return text.split("").map(function (ch) { return shiftCipherChar(ch, shift); }).join("");
    }

    function atbashText(text) {
        return text.split("").map(function (ch) {
            const code = ch.charCodeAt(0);
            if (code >= 65 && code <= 90) return String.fromCharCode(90 - (code - 65));
            if (code >= 97 && code <= 122) return String.fromCharCode(122 - (code - 97));
            return ch;
        }).join("");
    }

    function vigenereText(text, keyword, encrypting) {
        const letters = keyword.toUpperCase().replace(/[^A-Z]/g, "");
        if (!letters) throw new Error("Vigenère keyword must contain at least one letter (A-Z).");
        let k = 0;
        return text.split("").map(function (ch) {
            const code = ch.charCodeAt(0);
            const isUpper = code >= 65 && code <= 90;
            const isLower = code >= 97 && code <= 122;
            if (!isUpper && !isLower) return ch;
            const shift = letters.charCodeAt(k % letters.length) - 65;
            k++;
            const base = isUpper ? 65 : 97;
            const val = (code - base + (encrypting ? shift : -shift) + 26) % 26;
            return String.fromCharCode(base + val);
        }).join("");
    }

    function parseXorKey(raw) {
        const trimmed = String(raw || "").trim();
        if (/^0x[0-9a-f]+$/i.test(trimmed)) {
            const n = parseInt(trimmed.slice(2), 16);
            if (n >= 0 && n <= 255) return n;
        }
        if (/^\d+$/.test(trimmed)) {
            const n = parseInt(trimmed, 10);
            if (n >= 0 && n <= 255) return n;
        }
        return null;
    }

    function xorText(text, rawKey, encode) {
        const numKey = parseXorKey(rawKey);
        if (numKey !== null) {
            if (encode) {
                return text.split("").map(function (ch) {
                    return ("0" + (ch.charCodeAt(0) ^ numKey).toString(16)).slice(-2);
                }).join(" ");
            }
            const clean = text.trim().replace(/,/g, " ").split(/\s+/).filter(Boolean);
            if (!clean.length) throw new Error("Enter hex bytes to decode (e.g. 4c 46 4b).");
            return clean.map(function (part) {
                const b = parseInt(part, 16);
                if (isNaN(b)) throw new Error("Invalid hex byte: " + part);
                return String.fromCharCode(b ^ numKey);
            }).join("");
        }
        const k = String(rawKey || "").trim();
        if (!k) throw new Error("Enter an XOR key (a number 0-255 or a keyword).");
        const keyBytes = k.split("").map(function (c) { return c.charCodeAt(0); });
        if (encode) {
            return text.split("").map(function (ch, i) {
                return ("0" + (ch.charCodeAt(0) ^ keyBytes[i % keyBytes.length]).toString(16)).slice(-2);
            }).join(" ");
        }
        const clean = text.trim().replace(/,/g, " ").split(/\s+/).filter(Boolean);
        return clean.map(function (part, i) {
            const b = parseInt(part, 16);
            if (isNaN(b)) throw new Error("Invalid hex byte: " + part);
            return String.fromCharCode(b ^ keyBytes[i % keyBytes.length]);
        }).join("");
    }

    function b64Encode(str) {
        return btoa(unescape(encodeURIComponent(str)));
    }

    function b64Decode(str) {
        const clean = String(str).replace(/\s+/g, "");
        return decodeURIComponent(escape(atob(clean)));
    }

    function runClassical(encode) {
        const type = $("cipher-select").value;
        const key = $("cipher-key").value;
        const text = $("cipher-input").value;
        try {
            let out = "";
            if (type === "caesar") {
                const shift = parseInt(key, 10);
                if (isNaN(shift)) throw new Error("Caesar shift must be an integer (e.g. 3 or -3).");
                out = caesarText(text, encode ? shift : -shift);
            } else if (type === "atbash") {
                out = atbashText(text);
            } else if (type === "vigenere") {
                out = vigenereText(text, key, encode);
            } else if (type === "xor") {
                out = xorText(text, key, encode);
            } else if (type === "base64") {
                out = encode ? b64Encode(text) : b64Decode(text);
            }
            $("cipher-output").value = out;
            setPlainStatus($("cipher-status"), (encode ? "Encoded / encrypted" : "Decoded / decrypted") + " locally in your browser.", "ok");
        } catch (err) {
            $("cipher-output").value = "";
            setPlainStatus($("cipher-status"), err.message || "Invalid input.", "error");
        }
    }

    function updateCipherKeyUI() {
        const type = $("cipher-select").value;
        const wrap = $("cipher-key-wrap");
        const label = $("cipher-key-label");
        const keyInput = $("cipher-key");
        toggleHidden(wrap, type === "atbash" || type === "base64");
        if (type === "caesar") {
            label.textContent = "SHIFT (INTEGER)";
            keyInput.placeholder = "e.g. 11";
        } else if (type === "vigenere") {
            label.textContent = "KEYWORD";
            keyInput.placeholder = "e.g. OMEGA";
        } else if (type === "xor") {
            label.textContent = "KEY BYTE (0-255 / 0x2a) OR KEYWORD";
            keyInput.placeholder = "e.g. 42 or 0x2a";
        }
    }

    async function runHash(algo) {
        const input = $("hash-input").value;
        try {
            if (window.crypto && crypto.subtle) {
                const enc = new TextEncoder();
                const buf = await crypto.subtle.digest(algo, enc.encode(input));
                const hex = Array.from(new Uint8Array(buf)).map(function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
                $("hash-output").value = hex;
                setPlainStatus($("hash-status"), algo + " digest computed (" + hex.length + " hex chars).", "ok");
            } else if (algo === "SHA-256") {
                $("hash-output").value = sha256HexSync(input);
                setPlainStatus($("hash-status"), "SHA-256 digest computed locally.", "ok");
            } else {
                setPlainStatus($("hash-status"), "SHA-512 requires HTTPS (Web Crypto). Open via https://emilyedward.me.", "error");
            }
        } catch (err) {
            setPlainStatus($("hash-status"), "Hash failed: " + (err.message || "error"), "error");
        }
    }

    function initCryptoLab() {
        document.querySelectorAll(".crypto-tool-tab").forEach(function (btn) {
            btn.addEventListener("click", function () {
                const tool = btn.getAttribute("data-crypto-tool");
                document.querySelectorAll(".crypto-tool-tab").forEach(function (b) {
                    b.classList.toggle("ws-subtab-active", b === btn);
                });
                ["aes", "classical", "hash"].forEach(function (name) {
                    toggleHidden($("crypto-" + name), name !== tool);
                });
            });
        });

        const encBtn = $("aes-encrypt-btn");
        if (encBtn) encBtn.addEventListener("click", function () { runCloudAes("encrypt"); });
        const decBtn = $("aes-decrypt-btn");
        if (decBtn) decBtn.addEventListener("click", function () { runCloudAes("decrypt"); });
        const aesCopy = $("aes-copy-btn");
        if (aesCopy) aesCopy.addEventListener("click", function () { copyText($("aes-output").value, aesCopy); });

        const sel = $("cipher-select");
        if (sel) {
            sel.addEventListener("change", updateCipherKeyUI);
            updateCipherKeyUI();
        }
        const cEnc = $("cipher-enc-btn");
        if (cEnc) cEnc.addEventListener("click", function () { runClassical(true); });
        const cDec = $("cipher-dec-btn");
        if (cDec) cDec.addEventListener("click", function () { runClassical(false); });

        const h256 = $("hash-sha256-btn");
        if (h256) h256.addEventListener("click", function () { runHash("SHA-256"); });
        const h512 = $("hash-sha512-btn");
        if (h512) h512.addEventListener("click", function () { runHash("SHA-512"); });
        const bEnc = $("b64-enc-btn");
        if (bEnc) bEnc.addEventListener("click", function () {
            try {
                $("hash-output").value = b64Encode($("hash-input").value);
                setPlainStatus($("hash-status"), "Base64 encoded.", "ok");
            } catch (err) { setPlainStatus($("hash-status"), "Encoding failed.", "error"); }
        });
        const bDec = $("b64-dec-btn");
        if (bDec) bDec.addEventListener("click", function () {
            try {
                $("hash-output").value = b64Decode($("hash-input").value);
                setPlainStatus($("hash-status"), "Base64 decoded.", "ok");
            } catch (err) { setPlainStatus($("hash-status"), "Invalid Base64 string.", "error"); }
        });
    }

    /* ─────────────────────────────────────────────
       6. CTF ARENA (TryHackMe / HTB style browser labs)
       ───────────────────────────────────────────── */
    const CHALLENGES = [
        {
            id: "c1",
            title: "Operation Cloud Shift",
            category: "Cryptography",
            difficulty: "easy",
            points: 50,
            brief: "An agent on a remote terminal intercepted this Caesar-shifted transmission. Find the shift value and recover the original flag.",
            artifact: "qwlr{dstqe_ez_esp_nwzfo}",
            hint: "Try shifting letters backwards. Hint: the plaintext starts with 'flag'.",
            hash: "e4db2b3234cdffec9171914c36e45954f349f27bff30e9262a7112a04005d449"
        },
        {
            id: "c2",
            title: "Base64 Payload Drop",
            category: "Encoding",
            difficulty: "easy",
            points: 50,
            brief: "Data exfiltrated from a cloud node was encoded with standard Base64. Decode it to recover the flag.",
            artifact: "ZmxhZ3tiNjRfaW5fdGhlX2Jyb3dzZXJ9",
            hint: "Open Crypto Lab → Hash & Base64 (or Classical Ciphers → Base64) and click Base64 Decode.",
            hash: "1eb500f628029a4bd4f221f4d014baa777c85f53e670675f5f9df3011ccef7a0"
        },
        {
            id: "c3",
            title: "Single-Byte XOR Leak",
            category: "Cryptography",
            difficulty: "medium",
            points: 100,
            brief: "These hex bytes were XORed with a single-byte key: 0x2A (decimal 42). Recover the flag.",
            artifact: "4c 46 4b 4d 51 52 45 58 75 48 53 5e 4f 75 42 5f 44 5e 4f 58 57",
            hint: "Use Crypto Lab → Classical Ciphers → XOR Cipher with key 42 (or 0x2a), paste the hex string, and click Decode.",
            hash: "d7e835097b895bb461490706ed69121311dfffbd5cdae738217abf103962551c"
        },
        {
            id: "c4",
            title: "The Atbash Mirror",
            category: "Classical",
            difficulty: "easy",
            points: 50,
            brief: "In Atbash, A becomes Z and Z becomes A. Mirror this ciphertext back into plaintext to get the flag.",
            artifact: "uozt{nriili_nzgs}",
            hint: "Select Atbash Mirror in Crypto Lab → Classical Ciphers and click Decode.",
            hash: "51800858699ca1937675dcecfd09e2814f8680b5c938eb5f0e3376e16ee6d6d4"
        },
        {
            id: "c5",
            title: "Vigenère Intercept",
            category: "Classical",
            difficulty: "medium",
            points: 120,
            brief: "A message was encrypted with Vigenère using the secret keyword OMEGA. Decrypt it to find the flag.",
            artifact: "txem{pcxc_gldte_qem}",
            hint: "Crypto Lab → Classical Ciphers → Vigenère Cipher, keyword OMEGA, click Decode.",
            hash: "3047182810b31168999c26cdbb5f40b2e4beb80bd54ca331d8f7b24a3bc9dc57"
        },
        {
            id: "c6",
            title: "Morse Radio Beacon",
            category: "Forensics",
            difficulty: "easy",
            points: 60,
            brief: "Decode this Morse transmission (letters separated by spaces) to reveal a secret keyword. Wrap the decoded keyword in flag{...} — e.g., if the word were SECRET, submit flag{secret}.",
            artifact: "-.-. .-.. --- ..- -..",
            hint: "Letters: -.-. = C, .-.. = L, --- = O, ..- = U, -.. = D. Read the five-letter word.",
            hash: "6f0c41f7ac693bf8911023fdf41f3c3073578fcbdf9ec14e4e1c501e9e1bdea2"
        },
        {
            id: "c7",
            title: "PIN Hash Recovery",
            category: "Hash Cracking",
            difficulty: "hard",
            points: 150,
            brief: "The SHA-256 hash below belongs to a 4-digit numeric PIN (0000–9999). Crack the hash, then submit flag{PIN} (e.g. flag{1234}).",
            artifact: "cd91c5876cd288087223b6e1b844a78dfeb0d2298d56814e3388934274fb9277",
            hint: "The PIN is between 7000 and 8000. Hash candidates with Crypto Lab → Hash & Base64 → SHA-256 until they match, or write a quick script.",
            hash: "497db947043543095a43d53006a300694eb7b864b66a336a9802c4488f2dce05"
        },
        {
            id: "c8",
            title: "Binary Stream Uplink",
            category: "Encoding",
            difficulty: "medium",
            points: 80,
            brief: "These 8-bit binary groups represent ASCII characters. Convert binary to text to read the flag.",
            artifact: "01100110 01101100 01100001 01100111 01111011 01100010 01101001 01110100 01011111 01110011 01110100 01110010 01100101 01100001 01101101 01011111 00110001 00110000 00110001 01111101",
            hint: "Each 8-bit group is one ASCII character: 01100110 = 102 = 'f'.",
            hash: "4136a966b2f7738c957973b7e814963b912bdd12a7d68692d34357577d1c2162"
        }
    ];

    const RANKS = [
        { min: 0, name: "Script Kiddie" },
        { min: 100, name: "Cipher Apprentice" },
        { min: 250, name: "Code Breaker" },
        { min: 500, name: "Crypto Analyst" },
        { min: 800, name: "Cipher Specialist" },
        { min: 1100, name: "Cryptographer" }
    ];

    function getProgressKey() {
        const keyPart = currentUser && (currentUser.email || currentUser.username) ? (currentUser.email || currentUser.username) : "guest";
        return "ucsuite_ctf_progress_" + String(keyPart).toLowerCase();
    }

    function getSolvedIds() {
        try {
            const raw = localStorage.getItem(getProgressKey());
            const arr = raw ? JSON.parse(raw) : [];
            return Array.isArray(arr) ? arr : [];
        } catch (err) {
            return [];
        }
    }

    function saveSolvedIds(ids) {
        try { localStorage.setItem(getProgressKey(), JSON.stringify(ids)); } catch (err) { /* ignore */ }
    }

    function getRankInfo(xp) {
        let current = RANKS[0];
        for (let i = 0; i < RANKS.length; i++) {
            if (xp >= RANKS[i].min) current = RANKS[i];
        }
        return current;
    }

    function computeUserStats() {
        const solved = getSolvedIds();
        let xp = 0;
        CHALLENGES.forEach(function (ch) {
            if (solved.indexOf(ch.id) !== -1) xp += ch.points;
        });
        const maxXp = CHALLENGES.reduce(function (sum, ch) { return sum + ch.points; }, 0);
        const pct = Math.min(100, Math.round((xp / maxXp) * 100));
        const rank = getRankInfo(xp).name;
        return { xp: xp, solvedCount: solved.length, total: CHALLENGES.length, pct: pct, rank: rank };
    }

    function updateCtfStats() {
        const s = computeUserStats();
        const set = function (id, val) { const el = $(id); if (el) el.textContent = val; };
        set("ctf-xp", String(s.xp));
        set("ctf-rank", s.rank);
        set("ctf-solved", String(s.solvedCount));
        set("ctf-total", String(s.total));
        set("ov-rank", s.rank);
        set("ov-xp", s.xp + " XP");
        set("ov-solved", s.solvedCount + " / " + s.total);
        ["ov-progress-bar", "ctf-progress-bar"].forEach(function (id) {
            const bar = $(id);
            if (bar) bar.style.width = s.pct + "%";
        });
    }

    function difficultyBadge(diff) {
        if (diff === "easy") return '<span class="px-2 py-0.5 rounded font-mono text-[10px] uppercase bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">Easy</span>';
        if (diff === "medium") return '<span class="px-2 py-0.5 rounded font-mono text-[10px] uppercase bg-amber-500/10 text-amber-300 border border-amber-500/30">Medium</span>';
        return '<span class="px-2 py-0.5 rounded font-mono text-[10px] uppercase bg-red-500/10 text-red-300 border border-red-500/30">Hard</span>';
    }

    function escapeHtml(s) {
        return String(s).replace(/[&<>"']/g, function (c) {
            return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
        });
    }

    function renderCtfGrid() {
        const grid = $("ctf-grid");
        if (!grid) return;
        const solved = getSolvedIds();

        grid.innerHTML = CHALLENGES.map(function (ch, idx) {
            const isSolved = solved.indexOf(ch.id) !== -1;
            const borderCls = isSolved ? "border-emerald-500/60" : "border-slate-800";
            return (
                '<article class="rounded-xl bg-[#0d1322] border ' + borderCls + ' p-6 flex flex-col justify-between gap-4">' +
                    '<div>' +
                        '<div class="flex items-center justify-between gap-2 flex-wrap">' +
                            '<span class="font-mono text-[11px] text-slate-500">CHALLENGE ' + ("0" + (idx + 1)).slice(-2) + ' &bull; ' + escapeHtml(ch.category).toUpperCase() + '</span>' +
                            difficultyBadge(ch.difficulty) +
                        '</div>' +
                        '<h3 class="font-mono font-bold text-lg text-white mt-3">' + escapeHtml(ch.title) + '</h3>' +
                        '<div class="flex items-center gap-3 mt-2 font-mono text-xs">' +
                            '<span class="text-emerald-400">' + ch.points + ' XP</span>' +
                            (isSolved ? '<span class="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold">&#10003; SOLVED</span>' : '<span class="text-slate-500">Unsolved</span>') +
                        '</div>' +
                        '<p class="text-xs text-slate-400 mt-3 leading-relaxed">' + escapeHtml(ch.brief) + '</p>' +
                        '<div class="mt-4 p-3 rounded-lg bg-[#060a12] border border-slate-800 relative">' +
                            '<pre class="font-mono text-xs text-cyan-300 overflow-x-auto whitespace-pre-wrap break-all pr-2">' + escapeHtml(ch.artifact) + '</pre>' +
                            '<button type="button" data-copy-artifact="' + ch.id + '" class="mt-2 font-mono text-[11px] text-slate-400 hover:text-cyan-300">Copy ciphertext</button>' +
                        '</div>' +
                        '<div class="mt-3">' +
                            '<button type="button" data-hint-toggle="' + ch.id + '" class="font-mono text-[11px] text-slate-400 hover:text-emerald-400 underline underline-offset-4">Show hint</button>' +
                            '<p id="hint-' + ch.id + '" class="is-hidden font-mono text-[11px] text-emerald-300/90 mt-2 p-2.5 rounded bg-emerald-500/5 border border-emerald-500/20">' + escapeHtml(ch.hint) + '</p>' +
                        '</div>' +
                    '</div>' +
                    '<div>' +
                        '<div class="flex gap-2">' +
                            '<input id="flag-input-' + ch.id + '" type="text" class="ctf-flag-input flex-1 min-w-0 px-3 py-2.5 rounded-lg bg-[#0a0e17] border border-slate-700 font-mono text-xs text-white placeholder-slate-600 focus:outline-none focus:border-emerald-500" placeholder="flag{...}" value="' + (isSolved ? "" : "") + '" />' +
                            '<button type="button" data-submit-flag="' + ch.id + '" class="px-4 py-2.5 rounded-lg bg-emerald-500 text-black font-mono text-xs font-bold hover:bg-emerald-400 transition-all whitespace-nowrap">' + (isSolved ? "Verify Again" : "Submit Flag") + '</button>' +
                        '</div>' +
                        '<p id="flag-msg-' + ch.id + '" class="is-hidden font-mono text-xs mt-2.5"></p>' +
                    '</div>' +
                '</article>'
            );
        }).join("");
    }

    function submitFlagFor(cid) {
        const ch = CHALLENGES.find(function (c) { return c.id === cid; });
        const input = $("flag-input-" + cid);
        const msg = $("flag-msg-" + cid);
        if (!ch || !input || !msg) return;

        const val = input.value.trim();
        if (!val) {
            msg.className = "font-mono text-xs mt-2.5 text-red-400";
            msg.textContent = "Enter your flag before submitting.";
            return;
        }

        const digest = sha256HexSync(val);
        const solved = getSolvedIds();

        if (digest === ch.hash) {
            const firstTime = solved.indexOf(ch.id) === -1;
            if (firstTime) {
                solved.push(ch.id);
                saveSolvedIds(solved);
            }
            updateCtfStats();
            renderCtfGrid();
            const m = $("flag-msg-" + ch.id);
            if (m) {
                m.className = "font-mono text-xs mt-2.5 text-emerald-400";
                m.textContent = firstTime ? "Correct! Flag accepted. +" + ch.points + " XP earned." : "Correct! You already earned the XP for this challenge.";
            }
        } else {
            msg.className = "font-mono text-xs mt-2.5 text-red-400";
            msg.textContent = "Incorrect flag. Double-check case/spacing or open the hint.";
        }
    }

    function initCtfArena() {
        const grid = $("ctf-grid");
        if (!grid) return;

        grid.addEventListener("click", function (ev) {
            const target = ev.target.closest("button");
            if (!target) return;

            const copyId = target.getAttribute("data-copy-artifact");
            if (copyId) {
                const ch = CHALLENGES.find(function (c) { return c.id === copyId; });
                if (ch) copyText(ch.artifact, target);
                return;
            }

            const hintId = target.getAttribute("data-hint-toggle");
            if (hintId) {
                const hintEl = $("hint-" + hintId);
                if (hintEl) {
                    const willShow = hintEl.classList.contains("is-hidden");
                    toggleHidden(hintEl, !willShow);
                    target.textContent = willShow ? "Hide hint" : "Show hint";
                }
                return;
            }

            const subId = target.getAttribute("data-submit-flag");
            if (subId) submitFlagFor(subId);
        });

        grid.addEventListener("keydown", function (ev) {
            if (ev.key === "Enter" && ev.target && ev.target.classList.contains("ctf-flag-input")) {
                ev.preventDefault();
                const id = ev.target.id.replace("flag-input-", "");
                submitFlagFor(id);
            }
        });

        const resetBtn = $("ctf-reset-btn");
        if (resetBtn) {
            resetBtn.addEventListener("click", function () {
                if (!window.confirm("Reset your CTF progress (XP and solved flags) on this device?")) return;
                saveSolvedIds([]);
                updateCtfStats();
                renderCtfGrid();
            });
        }

        renderCtfGrid();
        updateCtfStats();
    }

    /* ─────────────────────────────────────────────
       7. SECURITY & MFA PANEL (live Node gateway routes)
       ───────────────────────────────────────────── */
    function requireUserMessage(el) {
        if (currentUser && currentUser.email) return true;
        setPlainStatus(el, "No active session email found. Please sign in again.", "error");
        return false;
    }

    function initSecurityPanel() {
        const mfaSend = $("mfa-send-otp-btn");
        const mfaVerify = $("mfa-verify-btn");
        const mfaInput = $("mfa-otp-input");
        const mfaMsg = $("mfa-message");

        if (mfaSend) {
            mfaSend.addEventListener("click", async function () {
                if (!requireUserMessage(mfaMsg)) return;
                mfaSend.disabled = true;
                setPlainStatus(mfaMsg, "Sending security code to " + currentUser.email + "...", "info");
                const r = await postJson(GATEWAY, "/api/auth/send-otp", { email: currentUser.email });
                mfaSend.disabled = false;
                if (!r.ok) {
                    setPlainStatus(mfaMsg, describeAuthError(r.status, r.body, "forgot-send"), "error");
                    return;
                }
                setPlainStatus(mfaMsg, "Security code sent! Check your inbox (and spam) — valid for 5 minutes.", "ok");
                if (mfaInput) mfaInput.focus();
            });
        }

        if (mfaVerify) {
            mfaVerify.addEventListener("click", async function () {
                if (!requireUserMessage(mfaMsg)) return;
                const otp = mfaInput ? mfaInput.value.trim() : "";
                if (!otp) {
                    setPlainStatus(mfaMsg, "Enter the 6-digit code to verify.", "error");
                    return;
                }
                mfaVerify.disabled = true;
                setPlainStatus(mfaMsg, "Verifying code on gateway...", "info");
                const r = await postJson(GATEWAY, "/api/auth/verify-otp", { email: currentUser.email, otp: otp });
                mfaVerify.disabled = false;
                if (!r.ok) {
                    setPlainStatus(mfaMsg, "Verification failed: invalid or expired code.", "error");
                    return;
                }
                const d = parseBody(r.body) || {};
                const methodLabel = d.method === "totp" ? "Authenticator App (TOTP)" : "Email Security Code";
                setPlainStatus(mfaMsg, "Verified via " + methodLabel + " — MFA check passed.", "ok");
            });
        }

        const totpSetupBtn = $("totp-setup-btn");
        if (totpSetupBtn) {
            totpSetupBtn.addEventListener("click", async function () {
                const msg = $("totp-msg");
                if (!requireUserMessage(msg)) return;
                if (!$("totp-box").classList.contains("is-hidden")) {
                    if (!window.confirm("Generating a new secret replaces your current authenticator secret. Continue?")) return;
                }
                totpSetupBtn.disabled = true;
                setPlainStatus(msg, "Generating TOTP secret on gateway...", "info");
                const r = await postJson(GATEWAY, "/api/auth/setup-totp", { email: currentUser.email });
                totpSetupBtn.disabled = false;
                if (!r.ok) {
                    setPlainStatus(msg, "Failed to generate authenticator secret (" + (r.status || "network") + ").", "error");
                    return;
                }
                const d = parseBody(r.body);
                if (!d || !d.secret) {
                    setPlainStatus(msg, "Unexpected response from gateway.", "error");
                    return;
                }
                $("totp-secret").textContent = d.secret;
                $("totp-uri").textContent = d.otpauth || "";
                toggleHidden($("totp-box"), false);
                setPlainStatus(msg, "Secret generated for " + currentUser.email + ". Add it to your authenticator app, then enter the 6-digit code below.", "ok");
            });
        }

        const totpCopySec = $("totp-copy-secret-btn");
        if (totpCopySec) totpCopySec.addEventListener("click", function () {
            copyText($("totp-secret").textContent, totpCopySec);
        });
        const totpCopyUri = $("totp-copy-uri-btn");
        if (totpCopyUri) totpCopyUri.addEventListener("click", function () {
            copyText($("totp-uri").textContent, totpCopyUri);
        });

        const totpVerifyBtn = $("totp-verify-btn");
        if (totpVerifyBtn) {
            totpVerifyBtn.addEventListener("click", async function () {
                const msg = $("totp-msg");
                if (!requireUserMessage(msg)) return;
                const input = $("totp-verify-input");
                const code = input ? input.value.trim() : "";
                if (!code) {
                    setPlainStatus(msg, "Enter the 6-digit code shown in your authenticator app.", "error");
                    return;
                }
                totpVerifyBtn.disabled = true;
                setPlainStatus(msg, "Checking TOTP code...", "info");
                const r = await postJson(GATEWAY, "/api/auth/verify-otp", { email: currentUser.email, otp: code });
                totpVerifyBtn.disabled = false;
                const d = parseBody(r.body);
                if (r.ok && d && d.method === "totp") {
                    setPlainStatus(msg, "Authenticator linked & verified! Your TOTP code is valid.", "ok");
                } else {
                    setPlainStatus(msg, "Code did not match an authenticator TOTP code. Check app clock and try the current 6-digit code.", "error");
                }
            });
        }

        const cpSend = $("cp-send-btn");
        const cpFields = $("cp-fields");
        const cpSubmit = $("cp-submit-btn");
        const cpMsg = $("cp-message");

        if (cpSend) {
            cpSend.addEventListener("click", async function () {
                if (!requireUserMessage(cpMsg)) return;
                cpSend.disabled = true;
                setPlainStatus(cpMsg, "Sending password reset code to " + currentUser.email + "...", "info");
                const r = await postJson(GATEWAY, "/api/auth/send-otp", { email: currentUser.email });
                cpSend.disabled = false;
                if (!r.ok) {
                    setPlainStatus(cpMsg, describeAuthError(r.status, r.body, "forgot-send"), "error");
                    return;
                }
                toggleHidden(cpFields, false);
                setPlainStatus(cpMsg, "Code sent. Enter the 6-digit code and your new password.", "ok");
            });
        }

        if (cpSubmit) {
            cpSubmit.addEventListener("click", async function () {
                if (!requireUserMessage(cpMsg)) return;
                const otp = $("cp-otp").value.trim();
                const npw = $("cp-new-password").value;
                if (!otp || npw.length < 6) {
                    setPlainStatus(cpMsg, "Enter the 6-digit code and a new password of at least 6 characters.", "error");
                    return;
                }
                cpSubmit.disabled = true;
                setPlainStatus(cpMsg, "Updating password...", "info");
                const r = await postJson(GATEWAY, "/api/auth/reset-password", { email: currentUser.email, otp: otp, password: npw });
                cpSubmit.disabled = false;
                if (!r.ok) {
                    setPlainStatus(cpMsg, describeAuthError(r.status, r.body, "forgot-reset"), "error");
                    return;
                }
                $("cp-otp").value = "";
                $("cp-new-password").value = "";
                setPlainStatus(cpMsg, "Password updated successfully.", "ok");
            });
        }
    }

    /* ─────────────────────────────────────────────
       8. MOBILE NAV & SCROLL EFFECTS
       ───────────────────────────────────────────── */
    function closeMobileMenu() {
        const menu = $("mobile-menu");
        const btn = $("mobile-menu-btn");
        if (menu) toggleHidden(menu, true);
        if (btn) btn.setAttribute("aria-expanded", "false");
    }

    function initMobileMenu() {
        const btn = $("mobile-menu-btn");
        const menu = $("mobile-menu");
        if (!btn || !menu) return;

        btn.addEventListener("click", function () {
            const willOpen = menu.classList.contains("is-hidden");
            toggleHidden(menu, !willOpen);
            btn.setAttribute("aria-expanded", String(willOpen));
        });

        menu.querySelectorAll("a.mobile-link").forEach(function (link) {
            link.addEventListener("click", closeMobileMenu);
        });
    }

    function initScrollEffects() {
        const header = $("site-header");
        function onScroll() {
            if (header) header.classList.toggle("header-scrolled", window.scrollY > 24);
        }
        window.addEventListener("scroll", onScroll, { passive: true });
        onScroll();
    }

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
        const yearEl = $("year");
        if (yearEl) yearEl.textContent = String(new Date().getFullYear());

        initAuth();
        initWorkspaceNav();
        initCryptoLab();
        initLabs();
        initCtfArena();
        initSecurityPanel();
        initMobileMenu();
        initScrollEffects();
        initCursorGlow();

        handleHashRoute();
        window.addEventListener("hashchange", handleHashRoute);

        checkHealth();
        loadPlatformStats();
        setInterval(checkHealth, 60000);
    });

    /* Expose lightweight hooks for self-tests */
    window.__ucsTest = {
        sha256HexSync: sha256HexSync,
        caesarText: caesarText,
        atbashText: atbashText,
        vigenereText: vigenereText,
        xorText: xorText
    };
})();
