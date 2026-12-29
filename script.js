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
       4c. UC-LABS EXTENDED — helpers, stream & engine ciphers
       ───────────────────────────────────────────── */
    const PY_BASE_KEY = "ucs_uc_labs_py_base";

    function ucRandBytes(n) {
        const b = new Uint8Array(n);
        crypto.getRandomValues(b);
        return b;
    }

    function bytesToHex(bytes) {
        const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        let s = "";
        for (let i = 0; i < u.length; i++) s += u[i].toString(16).padStart(2, "0");
        return s;
    }

    function hexClean(s) {
        return String(s || "").replace(/^0x/i, "").replace(/\s+/g, "");
    }

    function hexToBytesStrict(s, label) {
        const h = hexClean(s);
        if (!h || h.length % 2 !== 0 || /[^0-9a-fA-F]/.test(h)) {
            throw new Error((label || "Hex input") + " must be an even-length hex string (bytes 00–FF).");
        }
        const out = new Uint8Array(h.length / 2);
        for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
        return out;
    }

    function looksLikeHex(s) {
        const h = hexClean(s);
        return h.length > 0 && h.length % 2 === 0 && /^[0-9a-fA-F]+$/.test(h);
    }

    function bufToB64(bytes) {
        const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        let bin = "";
        for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
        return btoa(bin);
    }

    function b64ToBytes(str) {
        const clean = String(str || "").replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
        if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) throw new Error("Invalid base64/base64url input.");
        const pad = clean.length % 4 ? clean + "=".repeat(4 - (clean.length % 4)) : clean;
        const bin = atob(pad);
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
    }

    function pemToBytes(pem, expectedHeader) {
        const s = String(pem || "").trim();
        if (!s.includes("-----BEGIN")) throw new Error("Expected PEM block (" + expectedHeader + "). Generate a keypair or paste PEM.");
        const b64 = s.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
        return b64ToBytes(b64);
    }

    function bytesToPem(bytes, header) {
        const b64 = bufToB64(bytes).replace(/(.{64})/g, "$1\n").replace(/\n$/, "");
        return "-----BEGIN " + header + "-----\n" + b64 + "\n-----END " + header + "-----";
    }

    function le32(b, i) {
        return ((b[i] & 0xff) | ((b[i + 1] & 0xff) << 8) | ((b[i + 2] & 0xff) << 16) | ((b[i + 3] & 0xff) << 24)) >>> 0;
    }

    function putLe32(out, i, w) {
        out[i] = w & 0xff;
        out[i + 1] = (w >>> 8) & 0xff;
        out[i + 2] = (w >>> 16) & 0xff;
        out[i + 3] = (w >>> 24) & 0xff;
    }

    function rol32(w, n) {
        w = w >>> 0;
        return ((w << n) | (w >>> (32 - n))) >>> 0;
    }

    function chacha20Qr(x, a, b, c, d) {
        x[a] = (x[a] + x[b]) >>> 0; x[d] = rol32(x[d] ^ x[a], 16);
        x[c] = (x[c] + x[d]) >>> 0; x[b] = rol32(x[b] ^ x[c], 12);
        x[a] = (x[a] + x[b]) >>> 0; x[d] = rol32(x[d] ^ x[a], 8);
        x[c] = (x[c] + x[d]) >>> 0; x[b] = rol32(x[b] ^ x[c], 7);
    }

    function chacha20Block(key, nonce, counter) {
        const init = new Uint32Array(16);
        init[0] = 0x61707865; init[1] = 0x3320646e; init[2] = 0x79622d32; init[3] = 0x6b206574;
        for (let i = 0; i < 8; i++) init[4 + i] = le32(key, i * 4);
        init[12] = (counter || 0) >>> 0;
        init[13] = le32(nonce, 0); init[14] = le32(nonce, 4); init[15] = le32(nonce, 8);
        const x = new Uint32Array(init);
        for (let r = 0; r < 10; r++) {
            chacha20Qr(x, 0, 4, 8, 12); chacha20Qr(x, 1, 5, 9, 13); chacha20Qr(x, 2, 6, 10, 14); chacha20Qr(x, 3, 7, 11, 15);
            chacha20Qr(x, 0, 5, 10, 15); chacha20Qr(x, 1, 6, 11, 12); chacha20Qr(x, 2, 7, 8, 13); chacha20Qr(x, 3, 4, 9, 14);
        }
        const out = new Uint8Array(64);
        for (let i = 0; i < 16; i++) putLe32(out, i * 4, (x[i] + init[i]) >>> 0);
        return out;
    }

    function chacha20Crypt(key, nonce, data, counter) {
        if (!(key instanceof Uint8Array) || key.length !== 32) throw new Error("ChaCha20 key must be exactly 32 bytes (64 hex chars).");
        if (!(nonce instanceof Uint8Array) || nonce.length !== 12) throw new Error("ChaCha20 nonce must be exactly 12 bytes (24 hex chars).");
        const out = new Uint8Array(data.length);
        const blocks = Math.ceil(data.length / 64);
        let ctr = (counter || 0) >>> 0;
        for (let b = 0; b < blocks; b++) {
            const ks = chacha20Block(key, nonce, ctr);
            ctr = (ctr + 1) >>> 0;
            const off = b * 64;
            const n = Math.min(64, data.length - off);
            for (let i = 0; i < n; i++) out[off + i] = data[off + i] ^ ks[i];
        }
        return out;
    }

    function salsa20Qr(x, a, b, c, d) {
        x[b] = (x[b] ^ rol32((x[a] + x[d]) >>> 0, 7)) >>> 0;
        x[c] = (x[c] ^ rol32((x[b] + x[a]) >>> 0, 9)) >>> 0;
        x[d] = (x[d] ^ rol32((x[c] + x[b]) >>> 0, 13)) >>> 0;
        x[a] = (x[a] ^ rol32((x[d] + x[c]) >>> 0, 18)) >>> 0;
    }

    const SALSA_TAU_BYTES = new TextEncoder().encode("expand 16-byte k");
    const SALSA_SIGMA_BYTES = new TextEncoder().encode("expand 32-byte k");

    function salsa20Block(key, nonce, counterLow, counterHigh) {
        if (key.length !== 16 && key.length !== 32) throw new Error("Salsa20 key must be 16 or 32 bytes.");
        const k = new Uint8Array(32);
        if (key.length === 32) k.set(key, 0); else { k.set(key, 0); k.set(key, 16); }
        const cb = key.length === 16 ? SALSA_TAU_BYTES : SALSA_SIGMA_BYTES;
        const init = new Uint32Array([
            le32(cb, 0), le32(k, 0), le32(k, 4), le32(k, 8),
            le32(k, 12), le32(cb, 4), le32(nonce, 0), le32(nonce, 4),
            (counterLow || 0) >>> 0, (counterHigh || 0) >>> 0, le32(cb, 8), le32(k, 16),
            le32(k, 20), le32(k, 24), le32(k, 28), le32(cb, 12)
        ]);
        const x = new Uint32Array(init);
        for (let r = 0; r < 10; r++) {
            salsa20Qr(x, 0, 4, 8, 12); salsa20Qr(x, 5, 9, 13, 1); salsa20Qr(x, 10, 14, 2, 6); salsa20Qr(x, 15, 3, 7, 11);
            salsa20Qr(x, 0, 1, 2, 3); salsa20Qr(x, 5, 6, 7, 4); salsa20Qr(x, 10, 11, 8, 9); salsa20Qr(x, 15, 12, 13, 14);
        }
        const out = new Uint8Array(64);
        for (let i = 0; i < 16; i++) putLe32(out, i * 4, (x[i] + init[i]) >>> 0);
        return out;
    }

    function salsa20Crypt(key, nonce, data, counter) {
        if (!(nonce instanceof Uint8Array) || nonce.length !== 8) throw new Error("Salsa20 nonce must be exactly 8 bytes (16 hex chars).");
        const out = new Uint8Array(data.length);
        const blocks = Math.ceil(data.length / 64);
        const baseCounter = Math.max(0, Number(counter) || 0);
        for (let b = 0; b < blocks; b++) {
            const ctr = baseCounter + b;
            const lo = ctr >>> 0;
            const hi = Math.floor(ctr / 4294967296) >>> 0;
            const ks = salsa20Block(key, nonce, lo, hi);
            const off = b * 64;
            const n = Math.min(64, data.length - off);
            for (let i = 0; i < n; i++) out[off + i] = data[off + i] ^ ks[i];
        }
        return out;
    }

    function ucLabsPythonBase() {
        try {
            const saved = localStorage.getItem(PY_BASE_KEY);
            if (saved && saved.trim()) return saved.trim().replace(/\/+$/, "");
        } catch (e) { /* storage unavailable */ }
        return CORE;
    }

    async function ucLabsApi(path, payload, timeoutMs) {
        const base = ucLabsPythonBase();
        const r = await postJson(base, path, payload, timeoutMs || 90000);
        const j = parseBody(r.body);
        if (!r.ok) {
            let msg = (j && j.detail)
                ? (typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail))
                : (r.body || ("HTTP " + r.status));
            if (r.status === 404) {
                msg = "404 — " + path + " is not deployed on " + base + " yet. Deploy the Python branch web-uc-labs to Render, or paste your local server URL (e.g. http://127.0.0.1:8011) in PYTHON ENGINE API above and click APPLY.";
            } else if (r.status === 0) {
                msg = "Cannot reach Python engine API at " + base + (r.body ? " (" + r.body + ")" : "") + ". Check the URL in PYTHON ENGINE API above (local server: http://127.0.0.1:8011).";
            }
            const err = new Error(msg);
            err.status = r.status;
            throw err;
        }
        return j || {};
    }

    function goLabTab(tabKey, cardId) {
        if (!workspaceActive) setView("workspace");
        switchWsTab("labs");
        switchLabPanel(tabKey);
        window.scrollTo({ top: 0, behavior: "smooth" });
        if (cardId) {
            setTimeout(function () {
                const el = $(cardId);
                if (el) {
                    el.scrollIntoView({ behavior: "smooth", block: "start" });
                    el.classList.remove("uc-flash");
                    void el.offsetWidth;
                    el.classList.add("uc-flash");
                }
            }, 80);
        }
    }

    function goCryptoTab(subTool, cipherName) {
        if (!workspaceActive) setView("workspace");
        switchWsTab("crypto");
        const tabBtn = document.querySelector('.crypto-tool-tab[data-crypto-tool="' + subTool + '"]');
        if (tabBtn) tabBtn.click();
        else {
            document.querySelectorAll(".crypto-tool-tab").forEach(function (b) {
                b.classList.toggle("ws-subtab-active", b.getAttribute("data-crypto-tool") === subTool);
            });
            ["aes", "classical", "hash"].forEach(function (n) { toggleHidden($("crypto-" + n), n !== subTool); });
        }
        if (subTool === "classical" && cipherName) {
            const sel = $("cipher-select");
            if (sel) { sel.value = cipherName; sel.dispatchEvent(new Event("change")); }
        }
        window.scrollTo({ top: 0, behavior: "smooth" });
    }

    function statusText(id, msg, kind) {
        setPlainStatus($(id), msg, kind || "ok");
    }

    async function deriveAesGcmKey() {
        const mode = $("aesgcm-keytype").value;
        if (mode === "pass") {
            const pass = $("aesgcm-key").value;
            if (!pass) throw new Error("Enter a passphrase (or switch to hex key mode).");
            const saltText = $("aesgcm-salt").value || "uc-labs-aesgcm-salt";
            const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveKey"]);
            return crypto.subtle.deriveKey(
                { name: "PBKDF2", salt: new TextEncoder().encode(saltText), iterations: 100000, hash: "SHA-256" },
                base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
            );
        }
        const kb = hexToBytesStrict($("aesgcm-key").value, "AES key");
        if (kb.length !== 16 && kb.length !== 24 && kb.length !== 32) {
            throw new Error("AES hex key must be 16, 24 or 32 bytes (32/48/64 hex chars). Click RANDOM for a fresh 256-bit key.");
        }
        return crypto.subtle.importKey("raw", kb, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
    }

    async function runLocalAesGcm(action) {
        try {
            const key = await deriveAesGcmKey();
            const ivInput = $("aesgcm-iv").value.trim();
            let iv;
            if (ivInput) {
                iv = hexToBytesStrict(ivInput, "IV");
                if (iv.length !== 12) throw new Error("AES-GCM IV must be 12 bytes (24 hex chars).");
            } else if (action === "encrypt") {
                iv = ucRandBytes(12);
                $("aesgcm-iv").value = bytesToHex(iv);
            } else {
                throw new Error("IV is required for decryption (run ENCRYPT to generate one, or paste the original 24-hex IV).");
            }
            if (action === "encrypt") {
                const pt = new TextEncoder().encode($("aesgcm-data").value);
                const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, key, pt);
                const hex = bytesToHex(ct);
                $("aesgcm-out").value = hex;
                statusText("aesgcm-status", "Encrypted locally · " + pt.length + " B plaintext → " + (ct.byteLength) + " B ciphertext+tag (hex). IV auto-saved above.", "ok");
                return { ok: true, out: hex };
            }
            const rawInput = $("aesgcm-data").value.trim();
            const ctBytes = looksLikeHex(rawInput) ? hexToBytesStrict(rawInput, "Ciphertext") : b64ToBytes(rawInput);
            const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv }, key, ctBytes);
            const text = new TextDecoder().decode(pt);
            $("aesgcm-out").value = text;
            statusText("aesgcm-status", "Decrypted & authenticity verified (AES-GCM tag OK).", "ok");
            return { ok: true, out: text };
        } catch (err) {
            const msg = (err && err.name === "OperationError")
                ? "Decryption failed — wrong key/IV or authentication tag mismatch (ciphertext modified or corrupted)."
                : (err && err.message ? err.message : String(err));
            $("aesgcm-out").value = "";
            statusText("aesgcm-status", msg, "error");
            return { ok: false, error: msg };
        }
    }

    async function runRsaGenerate() {
        const bits = parseInt($("rsa-bits").value, 10) || 2048;
        statusText("rsa-status", "Generating RSA-" + bits + " keypair locally… (4096-bit can take several seconds)", "info");
        try {
            const pair = await crypto.subtle.generateKey(
                { name: "RSA-OAEP", modulusLength: bits, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
                true, ["encrypt", "decrypt"]
            );
            const spki = await crypto.subtle.exportKey("spki", pair.publicKey);
            const pkcs8 = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
            $("rsa-pub").value = bytesToPem(new Uint8Array(spki), "PUBLIC KEY");
            $("rsa-priv").value = bytesToPem(new Uint8Array(pkcs8), "PRIVATE KEY");
            statusText("rsa-status", "Generated fresh RSA-" + bits + "-OAEP (SHA-256) keypair in this browser. Save PEMs if you want to reuse them.", "ok");
            return true;
        } catch (err) {
            statusText("rsa-status", "Key generation failed: " + (err.message || err), "error");
            return false;
        }
    }

    async function runRsaCrypt(action) {
        try {
            if (action === "encrypt") {
                const pubBytes = pemToBytes($("rsa-pub").value, "PUBLIC KEY");
                const key = await crypto.subtle.importKey("spki", pubBytes, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
                const pt = new TextEncoder().encode($("rsa-data").value);
                const maxPt = Math.floor(key.algorithm.modulusLength / 8) - 42;
                if (pt.length > maxPt) throw new Error("Plaintext is " + pt.length + " bytes, over the " + maxPt + "-byte OAEP-SHA256 limit for RSA-" + key.algorithm.modulusLength + ". Shorten the message (use AES-GCM for large data).");
                const ct = await crypto.subtle.encrypt({ name: "RSA-OAEP" }, key, pt);
                $("rsa-out").value = bytesToHex(ct);
                statusText("rsa-status", "Encrypted with RSA-" + key.algorithm.modulusLength + "-OAEP-SHA256 (" + ct.byteLength + " bytes, hex shown). Paste this hex into RSA input to decrypt with the private key.", "ok");
            } else {
                const privBytes = pemToBytes($("rsa-priv").value, "PRIVATE KEY");
                const key = await crypto.subtle.importKey("pkcs8", privBytes, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["decrypt"]);
                const src = $("rsa-data").value.trim();
                const ct = looksLikeHex(src) ? hexToBytesStrict(src, "RSA ciphertext") : b64ToBytes(src);
                const pt = await crypto.subtle.decrypt({ name: "RSA-OAEP" }, key, ct);
                $("rsa-out").value = new TextDecoder().decode(pt);
                statusText("rsa-status", "Decrypted " + pt.byteLength + " bytes with RSA private key.", "ok");
            }
        } catch (err) {
            statusText("rsa-status", action === "encrypt"
                ? ("RSA encrypt error: " + (err.message || err))
                : "RSA decrypt failed — wrong private key or corrupted ciphertext. (" + (err.message || err) + ")", "error");
        }
    }

    async function runEccGenerate() {
        try {
            const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
            const privJwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
            const pubJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
            $("ecc-priv-jwk").value = JSON.stringify(privJwk, null, 2);
            $("ecc-pub-jwk").value = JSON.stringify(pubJwk, null, 2);
            $("ecc-out").textContent = "Generated new ECDSA P-256 keypair (JWK shown above).\nPublic point x: " + pubJwk.x + "\nPublic point y: " + pubJwk.y;
        } catch (err) {
            $("ecc-out").textContent = "ECC key generation failed: " + (err.message || err);
        }
    }

    async function runEccSign() {
        try {
            if (!$("ecc-priv-jwk").value.trim()) await runEccGenerate();
            const jwk = JSON.parse($("ecc-priv-jwk").value);
            const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
            const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode($("ecc-msg").value));
            const hex = bytesToHex(sig);
            $("ecc-sig").value = hex;
            $("ecc-out").textContent = "ECDSA P-256 signature (raw r‖s hex, " + hex.length / 2 + " bytes):\n" + hex + "\n\nMessage signed: \"" + $("ecc-msg").value + "\"\nClick VERIFY SIGNATURE to check against the public key.";
            return { ok: true, sig: hex };
        } catch (err) {
            $("ecc-out").textContent = "Sign failed: " + (err.message || err) + " (check private JWK field).";
            return { ok: false, error: String(err) };
        }
    }

    async function runEccVerify() {
        try {
            const jwk = JSON.parse($("ecc-pub-jwk").value);
            const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
            const sig = hexToBytesStrict($("ecc-sig").value, "Signature");
            const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, sig, new TextEncoder().encode($("ecc-msg").value));
            $("ecc-out").textContent = (ok
                ? "✓ SIGNATURE VALID — message authenticity and integrity confirmed by P-256 public key."
                : "✗ SIGNATURE INVALID — message was modified, wrong signature, or wrong public key.") + "\n\nMessage: \"" + $("ecc-msg").value + "\"";
            return ok;
        } catch (err) {
            $("ecc-out").textContent = "Verify error: " + (err.message || err) + " (need valid public JWK and hex signature).";
            return false;
        }
    }

    async function runEcdhDemo() {
        try {
            const alg = { name: "ECDH", namedCurve: "P-256" };
            const alice = await crypto.subtle.generateKey(alg, false, ["deriveBits"]);
            const bob = await crypto.subtle.generateKey(alg, false, ["deriveBits"]);
            const ab = await crypto.subtle.deriveBits({ name: "ECDH", public: bob.publicKey }, alice.privateKey, 256);
            const ba = await crypto.subtle.deriveBits({ name: "ECDH", public: alice.publicKey }, bob.privateKey, 256);
            const h1 = bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", ab)));
            const h2 = bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", ba)));
            const aPub = await crypto.subtle.exportKey("jwk", alice.publicKey);
            const bPub = await crypto.subtle.exportKey("jwk", bob.publicKey);
            const match = bytesToHex(ab) === bytesToHex(ba) && h1 === h2;
            $("ecc-out").textContent =
                "ALICE public key (JWK x,y): " + aPub.x + " , " + aPub.y + "\n" +
                "BOB   public key (JWK x,y): " + bPub.x + " , " + bPub.y + "\n\n" +
                "Alice derives S = a·B (256-bit hex):\n" + bytesToHex(ab) + "\n\n" +
                "Bob   derives S = b·A (256-bit hex):\n" + bytesToHex(ba) + "\n\n" +
                "Secrets identical: " + match + "\nSHA-256 fingerprint (use as symmetric key): " + h1 + "\n\nTwo strangers on an open network just agreed on one shared secret without ever sending it.";
            return { match: match, secretHex: bytesToHex(ab) };
        } catch (err) {
            $("ecc-out").textContent = "ECDH demo failed: " + (err.message || err);
            return { match: false, error: String(err) };
        }
    }

    function runStreamCipher(kind, action) {
        const isCc = kind === "cc20";
        const outId = isCc ? "cc20-out" : "s20-out";
        const stId = isCc ? "cc20-status" : "s20-status";
        const prefix = isCc ? "cc20" : "s20";
        try {
            const keyHex = $(prefix + "-key").value;
            const nonceHex = $(prefix + "-nonce").value;
            const key = hexToBytesStrict(keyHex, "Key");
            let nonce = hexClean(nonceHex) ? hexToBytesStrict(nonceHex, "Nonce") : new Uint8Array(0);
            const nonceBytes = isCc ? 12 : 8;
            if (!nonce.length && action === "encrypt") {
                nonce = ucRandBytes(nonceBytes);
                $(prefix + "-nonce").value = bytesToHex(nonce);
            }
            const fmtSel = $(prefix + "-fmt").value;
            const raw = $(prefix + "-data").value;
            const counter = parseInt($(prefix + "-counter").value, 10) || 0;
            let input;
            if (action === "encrypt") {
                input = fmtSel === "hex" ? hexToBytesStrict(raw, "Plaintext hex") : new TextEncoder().encode(raw);
            } else {
                const last = (runStreamCipher._last || {})[prefix];
                const ctRaw = (last && last.plain === raw && $(outId).value.trim()) ? $(outId).value.trim() : raw;
                input = (fmtSel === "hex" || looksLikeHex(ctRaw)) ? hexToBytesStrict(ctRaw, "Ciphertext") : b64ToBytes(ctRaw);
            }
            const result = isCc ? chacha20Crypt(key, nonce, input, counter) : salsa20Crypt(key, nonce, input, counter);
            if (action === "encrypt") {
                runStreamCipher._last = runStreamCipher._last || {};
                runStreamCipher._last[prefix] = { plain: raw, cipherHex: bytesToHex(result) };
                $(outId).value = bytesToHex(result);
                statusText(stId, "Encrypted locally (" + kind.toUpperCase() + ") · nonce auto-saved if blank · " + result.length + " B ciphertext in hex (click DECRYPT to round-trip).", "ok");
            } else {
                $(outId).value = new TextDecoder().decode(result);
                statusText(stId, "Decrypted " + result.length + " bytes locally. Compare with original plaintext.", "ok");
            }
        } catch (err) {
            $(outId).value = "";
            statusText(stId, err.message || String(err), "error");
        }
    }

    const BC_CFG = {
        des: { label: "DES", block: 8, randKey: 8 },
        blowfish: { label: "Blowfish", block: 8, randKey: 16 },
        twofish: { label: "Twofish", block: 16, randKey: 32 }
    };

    async function runPythonBlockCipher(pfx, action) {
        const cfg = BC_CFG[pfx];
        const out = $(pfx + "-out");
        const st = $(pfx + "-status");
        out.value = "";
        statusText(pfx + "-status", "Contacting Python engine at " + ucLabsPythonBase() + "…", "info");
        try {
            runPythonBlockCipher._last = runPythonBlockCipher._last || {};
            const dataRaw = $(pfx + "-data").value;
            const last = runPythonBlockCipher._last[pfx];
            const useLastOut = action === "decrypt" && last && last.plain === dataRaw && out.dataset.lastCipher;
            const body = {
                action: action,
                data: useLastOut ? out.dataset.lastCipher : dataRaw,
                key: $(pfx + "-key").value,
                iv: $(pfx + "-iv").value.trim(),
                mode: $(pfx + "-mode").value,
                input_format: useLastOut ? "hex" : $(pfx + "-fmt").value
            };
            const j = await ucLabsApi("/uc-labs/" + pfx, body, 90000);
            if (action === "encrypt") {
                runPythonBlockCipher._last[pfx] = { plain: dataRaw, cipherHex: j.result || "" };
                out.dataset.lastCipher = j.result || "";
                out.value = j.result || "";
                if (j.iv_hex) $(pfx + "-iv").value = j.iv_hex;
                statusText(pfx + "-status", cfg.label + " " + (j.mode || "").toUpperCase() + " encrypted (" + j.result_bytes + " B, PKCS#7). Key hex: " + j.key_hex + (j.iv_hex ? " · IV hex: " + j.iv_hex : " (ECB uses no IV)") + ".", "ok");
            } else {
                out.value = j.result != null ? j.result : "";
                statusText(pfx + "-status", "Decrypted OK. UTF-8 above; raw hex: " + (j.result_hex || ""), "ok");
            }
            return { ok: true, data: j };
        } catch (err) {
            statusText(pfx + "-status", err.message || String(err), "error");
            return { ok: false, error: err.message };
        }
    }

    async function runArgon2Card(action) {
        try {
            const body = {
                action: action,
                password: $("argon-pass").value,
                salt: $("argon-salt").value.trim(),
                variant: $("argon-variant").value,
                memory_kib: parseInt($("argon-mem").value, 10) || 32768,
                time_cost: parseInt($("argon-time").value, 10) || 3,
                parallelism: parseInt($("argon-par").value, 10) || 1,
                encoded_hash: $("argon-hash-in").value.trim()
            };
            statusText("argon-status", "Running Argon2 (" + body.variant + ", " + body.memory_kib + " KiB) on Python engine…", "info");
            const j = await ucLabsApi("/uc-labs/argon2", body, 90000);
            if (action === "hash") {
                $("argon-hash-in").value = j.hash || "";
                statusText("argon-status", "Argon2 " + j.variant + " hash generated (m=" + j.memory_kib + " KiB, t=" + j.time_cost + ", p=" + j.parallelism + ", salt hex " + j.salt_hex + "). PHC string auto-filled for VERIFY.", "ok");
                return { ok: true, hash: j.hash };
            }
            if (j.valid) {
                statusText("argon-status", "✓ PASSWORD MATCHES — Argon2 verified (" + (j.detected_variant || "") + " parameters read from PHC string).", "ok");
            } else {
                statusText("argon-status", "✗ PASSWORD DOES NOT MATCH this hash.", "error");
            }
            return { ok: true, valid: !!j.valid };
        } catch (err) {
            statusText("argon-status", err.message || String(err), "error");
            return { ok: false, error: err.message };
        }
    }

    /* ─────────────────────────────────────────────
       4d. UC-LABS — cryptanalysis & Python /uc-labs bridge
       ───────────────────────────────────────────── */
    function ucEnglishness(s) {
        const up = String(s || "").toUpperCase();
        let score = 0;
        if (up.indexOf("THE") >= 0) score += 8;
        if (up.indexOf("AND") >= 0) score += 5;
        if (up.indexOf("ATTACK") >= 0) score += 20;
        if (up.indexOf("HELLO") >= 0) score += 15;
        let vowels = 0;
        for (let i = 0; i < up.length; i++) {
            const c = up[i];
            if ("AEIOU".indexOf(c) >= 0) vowels++;
            if ("ETAOINSHRDLCUMWFGYPBVKJXQZ".indexOf(c) >= 0) score++;
        }
        return score + vowels;
    }

    function ucBruteForce(input) {
        const cipher = String(input || "").toUpperCase().replace(/[^A-Z ]/g, "");
        const candidates = [];
        let best = "", bestScore = -1, bestKey = -1;
        if (!cipher.trim()) return { cipher: cipher, candidates: candidates, best: "", bestScore: 0, bestKey: -1 };
        for (let k = 1; k < 26; k++) {
            let out = "";
            for (let i = 0; i < cipher.length; i++) {
                const code = cipher.charCodeAt(i);
                out += code === 32 ? " " : String.fromCharCode(65 + ((code - 65 - k + 26) % 26));
            }
            const score = ucEnglishness(out);
            candidates.push({ key: k, text: out, score: score });
            if (score > bestScore) { bestScore = score; best = out; bestKey = k; }
        }
        return { cipher: cipher, candidates: candidates, best: best, bestScore: bestScore, bestKey: bestKey };
    }

    function runBruteForceCard() {
        const r = ucBruteForce($("uc-bf-input").value);
        runBruteForceCard._last = r;
        if (!r.cipher.trim()) {
            $("uc-bf-out").textContent = "Enter letters to brute-force (only A–Z and spaces are used).";
            return r;
        }
        const lines = r.candidates.map(function (c) {
            const mark = c.key === r.bestKey ? "   ◀ BEST MATCH" : (c.key % 5 === 0 ? " *" : "");
            return "key " + String(c.key).padStart(2, " ") + ": " + c.text.padEnd(24, " ") + " score=" + c.score + mark;
        });
        lines.push("", "✅ BEST CANDIDATE (shift " + r.bestKey + ", score " + r.bestScore + "): " + r.best,
            "Click \"ANALYZE BEST IN HISTOGRAM\" to inspect its letter distribution above.");
        $("uc-bf-out").textContent = lines.join("\n");
        return r;
    }

    async function runRsaWeakAnalyze() {
        const n1 = $("rsaw-n").value.trim();
        const n2 = $("rsaw-n2").value.trim();
        const ns = $("rsaw-ns").value.split(/[\s,;]+/).map(function (s) { return s.trim(); }).filter(Boolean);
        const eVal = parseInt($("rsaw-e").value, 10) || 65537;
        if (!n1 && !ns.length) {
            $("rsaw-out").textContent = "Provide modulus N (or a list of moduli), or click RUN SCENARIO to generate a weak one.";
            return { ok: false };
        }
        $("rsaw-out").textContent = "Analyzing on Python engine… (trial division, small-prime factorization, Fermat close-prime test, GCD shared-factor scan, primality checks)";
        try {
            const j = await ucLabsApi("/uc-labs/rsa-weak", {
                action: "analyze", modulus: n1, modulus2: n2, moduli: ns, e: eVal
            }, 90000);
            const badges = [];
            const lvl = j.security_level || "unknown";
            badges.push({ text: "LEVEL: " + String(lvl).toUpperCase(), cls: (j.broken ? "uc-tag-red" : lvl === "size_ok" ? "" : "uc-tag-amber") });
            badges.push({ text: j.broken ? "BROKEN: TRUE" : "BROKEN: FALSE", cls: j.broken ? "uc-tag-red" : "" });
            badges.push({ text: "BITS: " + j.bits, cls: "uc-tag-blue" });
            if (j.moduli_scanned) badges.push({ text: "MODULI SCANNED: " + j.moduli_scanned, cls: "uc-tag-blue" });
            if (j.shared_factor_pairs && j.shared_factor_pairs.length) badges.push({ text: "SHARED FACTOR PAIRS: " + j.shared_factor_pairs.length, cls: "uc-tag-amber" });
            $("rsaw-badges").innerHTML = badges.map(function (b) {
                return '<span class="uc-tag ' + b.cls + '">' + escapeHtml(b.text) + "</span>";
            }).join("");

            const lines = [];
            lines.push("bit length: " + j.bits + "   e: " + j.e + "   security_level: " + j.security_level + "   broken: " + j.broken);
            if (j.hex_preview) lines.push("hex preview: " + j.hex_preview);
            if (j.factors && (j.factors.p || j.factors.q)) {
                const f = j.factors;
                lines.push("", "RECOVERED FACTORS (" + (f.method || "factorization") + "):");
                if (f.p) lines.push("  p = " + f.p);
                if (f.q) lines.push("  q = " + f.q);
                if (f.d) lines.push("  d (private exponent) = " + f.d);
                if (j.private_key_pem) lines.push("  PEM private key generated (see below).");
            }
            if (j.private_key_pem) lines.push(j.private_key_pem.slice(0, 220) + "...");
            if (j.shared_factor_pairs && j.shared_factor_pairs.length) {
                lines.push("", "SHARED FACTOR PAIRS (batch GCD):");
                j.shared_factor_pairs.forEach(function (p) { lines.push("  " + JSON.stringify(p)); });
            }
            if (j.checks && j.checks.length) {
                lines.push("", "CHECKS PERFORMED:");
                j.checks.forEach(function (c) { lines.push("  • " + c); });
            }
            lines.push("", "RECOMMENDATION: " + (j.recommendation || ""));
            $("rsaw-out").textContent = lines.join("\n");
            return { ok: true, data: j };
        } catch (err) {
            $("rsaw-badges").innerHTML = '<span class="uc-tag uc-tag-red">PYTHON ENGINE ERROR</span>';
            $("rsaw-out").textContent = err.message || String(err);
            return { ok: false, error: err.message };
        }
    }

    async function runRsaWeakDemoAndAnalyze() {
        $("rsaw-out").textContent = "Generating weak RSA scenario on Python engine…";
        $("rsaw-badges").innerHTML = "";
        try {
            const demo = $("rsaw-demo").value || "close_primes";
            const d = await ucLabsApi("/uc-labs/rsa-weak", { action: "demo", demo: demo }, 90000);
            $("rsaw-n").value = d.modulus || "";
            $("rsaw-n2").value = d.modulus2 || "";
            $("rsaw-ns").value = d.moduli ? d.moduli.join(", ") : "";
            if (d.e) $("rsaw-e").value = String(d.e);
            return await runRsaWeakAnalyze();
        } catch (err) {
            $("rsaw-out").textContent = err.message || String(err);
            return { ok: false, error: err.message };
        }
    }

    const poState = { keyHex: "", ivHex: "", ctHex: "", blocks: 0, secret: "", stop: false, running: false, lastResult: null };

    async function runPaddingOracleChallenge() {
        const secret = $("po-secret").value || "UC{L4B_CBC_0R4CLE}";
        $("po-recovered").textContent = "Creating oracle challenge on Python engine…";
        try {
            const j = await ucLabsApi("/uc-labs/padding-oracle", { action: "encrypt", secret: secret }, 60000);
            poState.keyHex = j.key_hex;
            poState.ivHex = j.iv_hex;
            poState.ctHex = j.ciphertext_hex;
            poState.blocks = j.blocks || (j.ciphertext_hex.length / 32);
            poState.secret = secret;
            poState.stop = false;
            toggleHidden($("po-challenge-box"), false);
            $("po-challenge-box").textContent =
                "CHALLENGE CIPHERTEXT (AES-128-CBC, PKCS#7)\n" +
                "IV (C₋₁, 16 B hex):  " + j.iv_hex + "\n" +
                "Ciphertext (" + poState.blocks + " blocks, hex):\n" + j.ciphertext_hex + "\n\n" +
                "Secret is locked inside the oracle. Each oracle call reveals ONLY 1 bit:\n\"Is PKCS#7 padding valid?\" — never the plaintext or key.";
            $("po-prev").value = j.iv_hex;
            $("po-curr").value = (j.ciphertext_hex || "").slice(0, 32);
            $("po-progress-bar").style.width = "0%";
            $("po-recovered").textContent = "Challenge ready (" + poState.blocks + " blocks). Click \"FULL ORACLE ATTACK\" to decrypt it block by block, or run a single manual oracle query below.";
            return j;
        } catch (err) {
            $("po-recovered").textContent = err.message || String(err);
            return null;
        }
    }

    async function runPaddingOracleAttack(opts) {
        const keyHex = opts.keyHex || poState.keyHex;
        const ivHex = opts.ivHex || poState.ivHex;
        const ctHex = opts.ctHex || poState.ctHex;
        if (!keyHex || !ctHex) throw new Error("No active challenge — click CREATE ORACLE CHALLENGE first.");
        const ctBytes = hexToBytesStrict(ctHex, "Ciphertext");
        const ivBytes = hexToBytesStrict(ivHex, "IV");
        if (ctBytes.length % 16 !== 0 || ctBytes.length === 0) throw new Error("Ciphertext must be a non-zero multiple of 16 bytes.");

        const blocks = [];
        const prevs = [ivBytes];
        for (let off = 0; off < ctBytes.length; off += 16) {
            blocks.push(ctBytes.subarray(off, off + 16));
            if (off > 0) prevs.push(ctBytes.subarray(off - 16, off));
        }

        const onProgress = opts.onProgress || function () {};
        const shouldStop = opts.shouldStop || function () { return false; };
        const t0 = performance.now();
        const plainBytes = new Uint8Array(ctBytes.length);
        let httpCalls = 0;
        let queries = 0;
        const totalBytes = blocks.length * 16;
        let doneBytes = 0;

        for (let b = 0; b < blocks.length; b++) {
            const targetHex = bytesToHex(blocks[b]);
            const prevBytes = prevs[b];
            const inter = new Uint8Array(16);
            for (let pad = 1; pad <= 16; pad++) {
                if (shouldStop()) {
                    return { stopped: true, recovered: new TextDecoder().decode(plainBytes.subarray(0, b * 16)), recoveredHex: bytesToHex(plainBytes.subarray(0, b * 16)), queries: queries, httpCalls: httpCalls, verified: false, ms: Math.round(performance.now() - t0) };
                }
                const pos = 16 - pad;
                const crafted = new Uint8Array(16);
                for (let j = pos + 1; j < 16; j++) crafted[j] = inter[j] ^ pad;

                const candidates = [];
                for (let g = 0; g < 256; g++) candidates.push(g);
                let validGs = [];
                const BATCH = 128;
                for (let start = 0; start < candidates.length; start += BATCH) {
                    const slice = candidates.slice(start, start + BATCH);
                    const pairs = slice.map(function (g) {
                        crafted[pos] = g;
                        return { c_prev_hex: bytesToHex(crafted), c_curr_hex: targetHex };
                    });
                    queries += pairs.length;
                    httpCalls++;
                    const res = await ucLabsApi("/uc-labs/padding-oracle", { action: "batch_oracle", key_hex: keyHex, pairs: pairs }, 90000);
                    const arr = res.results || [];
                    for (let k = 0; k < arr.length; k++) if (arr[k]) validGs.push(slice[k]);
                }

                if (validGs.length > 1 && pos > 0) {
                    const checkFlip = new Uint8Array(16);
                    const flipPairs = validGs.map(function (g) {
                        crafted[pos] = g;
                        checkFlip.set(crafted);
                        checkFlip[pos - 1] ^= 0x01;
                        return { c_prev_hex: bytesToHex(checkFlip), c_curr_hex: targetHex };
                    });
                    httpCalls++;
                    queries += flipPairs.length;
                    const fres = await ucLabsApi("/uc-labs/padding-oracle", { action: "batch_oracle", key_hex: keyHex, pairs: flipPairs }, 90000);
                    const still = [];
                    (fres.results || []).forEach(function (ok, idx) { if (ok) still.push(validGs[idx]); });
                    if (still.length) validGs = still;
                }
                if (!validGs.length) {
                    throw new Error("Oracle rejected every candidate at block " + (b + 1) + " pos " + pos + " — ciphertext/key mismatch or custom unpadding.");
                }
                const chosenG = validGs[0];
                inter[pos] = chosenG ^ pad;
                plainBytes[b * 16 + pos] = inter[pos] ^ prevBytes[pos];
                doneBytes++;
                onProgress(Math.round((doneBytes * 100) / totalBytes), {
                    block: b + 1, totalBlocks: blocks.length, pad: pad, pos: pos,
                    partialText: new TextDecoder("utf-8", { fatal: false }).decode(stripPkcs7Preview(plainBytes.subarray(0, doneBytes)))
                });
                await new Promise(function (r) { setTimeout(r, 0); });
            }
        }

        const unpadded = stripPkcs7Strict(plainBytes);
        const recovered = new TextDecoder("utf-8", { fatal: false }).decode(unpadded);
        const vres = await ucLabsApi("/uc-labs/padding-oracle", { action: "decrypt", key_hex: keyHex, iv_hex: ivHex, ciphertext_hex: ctHex }, 60000);
        httpCalls++;
        const groundTruth = vres.plaintext != null ? vres.plaintext : new TextDecoder().decode(b64ToBytes(vres.plaintext_b64 || ""));
        const verified = vres.plaintext_hex ? (vres.plaintext_hex.toLowerCase() === bytesToHex(unpadded)) : (groundTruth === recovered);
        return {
            stopped: false, recovered: recovered, recoveredHex: bytesToHex(unpadded),
            queries: queries, httpCalls: httpCalls, verified: verified, groundTruth: groundTruth,
            ms: Math.round(performance.now() - t0)
        };
    }

    function stripPkcs7Preview(bytes) {
        if (!bytes.length) return bytes;
        const pad = bytes[bytes.length - 1];
        if (pad < 1 || pad > 16) return bytes;
        let allPad = true;
        for (let i = bytes.length - pad; i < bytes.length; i++) if (i >= 0 && bytes[i] !== pad) allPad = false;
        return (allPad && pad <= bytes.length) ? bytes.subarray(0, bytes.length - pad) : bytes;
    }

    function stripPkcs7Strict(bytes) {
        if (!bytes.length) return bytes;
        const pad = bytes[bytes.length - 1];
        if (pad < 1 || pad > 16 || pad > bytes.length) return bytes;
        for (let i = bytes.length - pad; i < bytes.length; i++) if (bytes[i] !== pad) return bytes;
        return bytes.subarray(0, bytes.length - pad);
    }

    async function startPaddingOracleAttackUi() {
        if (poState.running) return;
        if (!poState.ctHex) {
            const ch = await runPaddingOracleChallenge();
            if (!ch) return;
        }
        poState.running = true;
        poState.stop = false;
        $("po-attack-btn").disabled = true;
        $("po-encrypt-btn").disabled = true;
        $("po-stop-btn").disabled = false;
        const t0 = performance.now();
        try {
            const res = await runPaddingOracleAttack({
                onProgress: function (pct, info) {
                    $("po-progress-bar").style.width = pct + "%";
                    $("po-recovered").textContent =
                        "ATTACK IN PROGRESS · " + pct + "%  (block " + info.block + "/" + info.totalBlocks + ", byte pos " + info.pos + ")\n" +
                        "Recovering bytes via YES/NO padding oracle (no key, no decryption oracle used)…\n\n" +
                        "Recovered so far:\n" + info.partialText;
                },
                shouldStop: function () { return poState.stop; }
            });
            poState.lastResult = res;
            $("po-progress-bar").style.width = res.stopped ? $("po-progress-bar").style.width : "100%";
            $("po-recovered").textContent = res.stopped
                ? "⏹ ATTACK STOPPED BY USER.\nPartial recovered text:\n" + res.recovered
                : ("🔓 PLAINTEXT RECOVERED WITHOUT KEY:\n" + res.recovered + "\n\n" +
                    "Ground-truth decrypt matches oracle recovery: " + (res.verified ? "YES ✓ (exact match)" : "MISMATCH") + "\n" +
                    "Oracle block queries sent: " + res.queries.toLocaleString() + " (1-bit yes/no answers each)\n" +
                    "HTTP requests used (batched ≤128 queries/request): " + res.httpCalls + "\n" +
                    "Elapsed: " + res.ms + " ms");
        } catch (err) {
            $("po-recovered").textContent = "Attack error: " + (err.message || String(err));
        } finally {
            poState.running = false;
            $("po-attack-btn").disabled = false;
            $("po-encrypt-btn").disabled = false;
            $("po-stop-btn").disabled = true;
            void t0;
        }
    }

    async function runManualOracleQuery() {
        if (!poState.keyHex) {
            $("po-query-out").textContent = "Create a challenge first so an oracle session key exists.";
            return;
        }
        try {
            const cPrev = hexToBytesStrict($("po-prev").value, "C_prev");
            const cCurr = hexToBytesStrict($("po-curr").value, "C_curr");
            if (cPrev.length !== 16 || cCurr.length !== 16) throw new Error("Both C_prev and C_curr must be exactly 16 bytes (32 hex chars).");
            const j = await ucLabsApi("/uc-labs/padding-oracle", {
                action: "oracle", key_hex: poState.keyHex, c_prev_hex: bytesToHex(cPrev), c_curr_hex: bytesToHex(cCurr)
            }, 60000);
            $("po-query-out").textContent = (j.valid ? "✓ ORACLE SAYS: VALID PADDING (true)" : "✗ ORACLE SAYS: INVALID PADDING (false)") +
                "\nThe oracle revealed nothing else — a single bit. Repeat this ~256 times per byte position to recover the plaintext.";
            return { ok: true, valid: !!j.valid };
        } catch (err) {
            $("po-query-out").textContent = err.message || String(err);
            return { ok: false };
        }
    }

    function parseSboxInput(text) {
        const parts = String(text || "").split(/[\s,;]+/).filter(Boolean).map(function (s) { return Number(s); });
        if (parts.length !== 16 || parts.some(function (n) { return !Number.isInteger(n) || n < 0 || n > 15; })) {
            throw new Error("S-box must contain exactly 16 integers in 0..15 separated by commas.");
        }
        return parts;
    }

    function heatCell(cls, text, bg, extraStyle) {
        const d = document.createElement("div");
        d.className = "uc-heat-cell " + (cls || "");
        d.textContent = text;
        if (bg) d.style.backgroundColor = bg;
        if (extraStyle) d.style.cssText += extraStyle;
        return d;
    }

    async function runDifferentialCard() {
        try {
            const sbox = parseSboxInput($("dt-sbox").value);
            const dx = Math.max(0, Math.min(15, parseInt($("dt-dx").value, 10) || 0));
            $("dt-dx").value = String(dx);
            $("dt-info").textContent = "Computing Difference Distribution Table on Python engine…";
            const j = await ucLabsApi("/uc-labs/differential", { sbox: sbox, input_diff: dx }, 60000);
            const grid = $("dt-table");
            grid.innerHTML = "";
            const m = j.max_differential || {};
            const sel = j.selected || {};
            grid.appendChild(heatCell("uc-heat-hdr", "Δx", "#0b1220"));
            for (let dy = 0; dy < 16; dy++) grid.appendChild(heatCell("uc-heat-hdr", String(dy), "#0b1220"));

            (j.ddt || []).forEach(function (row, r) {
                const isSelRow = r === (sel.input_diff != null ? sel.input_diff : dx);
                grid.appendChild(heatCell("uc-heat-hdr", String(r), isSelRow ? "#1e293b" : "#0b1220", isSelRow ? "color:#38bdf8;font-weight:700;" : ""));
                row.forEach(function (count, c) {
                    const ratio = count / 16;
                    let bg = "rgba(15,23,42,0.85)";
                    if (count > 0) bg = "rgba(16,185,129," + (0.12 + ratio * 1.7).toFixed(3) + ")";
                    const isMaxCell = r === m.input_diff && c === m.output_diff;
                    const outline = isMaxCell ? "outline:2px solid #fbbf24;outline-offset:-2px;" : (isSelRow ? "box-shadow:inset 0 0 0 1px rgba(56,189,248,0.35);" : "");
                    const cell = heatCell("", String(count), bg, outline + (ratio >= 0.375 ? "color:#052e16;font-weight:800;" : "color:#e2e8f0;"));
                    cell.title = "dx=" + r + ", dy=" + c + " → " + count + "/16 (" + (ratio * 100).toFixed(1) + "%)";
                    grid.appendChild(cell);
                });
            });

            $("dt-badges").innerHTML = [
                '<span class="uc-tag ' + (j.is_bijection ? "" : "uc-tag-amber") + '">' + (j.is_bijection ? "BIJECTIVE S-BOX" : "NOT BIJECTIVE") + "</span>",
                '<span class="uc-tag uc-tag-blue">MAX DIFF ' + (m.input_diff != null ? m.input_diff : "—") + " → " + (m.output_diff != null ? m.output_diff : "—") + "</span>",
                '<span class="uc-tag uc-tag-amber">PEAK COUNT ' + (m.count != null ? m.count : "—") + "/16 (" + ((m.probability || 0) * 100).toFixed(2) + "%)</span>"
            ].join("");
            $("dt-info").textContent =
                "Row Δx = " + (sel.input_diff != null ? sel.input_diff : dx) + " · best output difference Δy = " + sel.best_output_diff +
                " (probability " + ((sel.best_probability || 0) * 100).toFixed(2) + "%)\n" +
                "Strongest pair in whole table: Δx=" + m.input_diff + " → Δy=" + m.output_diff + " with probability " + m.probability + " (" + m.count + "/16 inputs).\n\n" +
                (j.explanation || "");
            return { ok: true, maxCount: m.count, probability: m.probability, cells: grid.children.length };
        } catch (err) {
            $("dt-badges").innerHTML = "";
            $("dt-info").textContent = err.message || String(err);
            return { ok: false, error: err.message };
        }
    }

    async function runLinearCard() {
        try {
            const sbox = parseSboxInput($("lt-sbox").value);
            const a = Math.max(0, Math.min(15, parseInt($("lt-a").value, 10) || 0));
            const b = Math.max(0, Math.min(15, parseInt($("lt-b").value, 10) || 0));
            $("lt-a").value = String(a);
            $("lt-b").value = String(b);
            $("lt-info").textContent = "Computing Linear Approximation Table on Python engine…";
            const j = await ucLabsApi("/uc-labs/linear", { sbox: sbox, input_mask: a, output_mask: b }, 60000);
            const grid = $("lt-table");
            grid.innerHTML = "";
            const st = j.strongest || {};
            const sel = j.selected || {};
            grid.appendChild(heatCell("uc-heat-hdr", "α\\β", "#0b1220"));
            for (let col = 0; col < 16; col++) grid.appendChild(heatCell("uc-heat-hdr", String(col), "#0b1220"));

            (j.lat || []).forEach(function (row, r) {
                const isSelRow = r === a;
                grid.appendChild(heatCell("uc-heat-hdr", String(r), isSelRow ? "#1e293b" : "#0b1220", isSelRow ? "color:#38bdf8;font-weight:700;" : ""));
                row.forEach(function (v, c) {
                    const abs = Math.abs(v) / 8;
                    const bg = v > 0
                        ? "rgba(16,185,129," + (0.06 + abs * 1.5).toFixed(3) + ")"
                        : v < 0 ? "rgba(239,68,68," + (0.06 + abs * 1.5).toFixed(3) + ")" : "rgba(15,23,42,0.85)";
                    const isSelected = r === a && c === b;
                    const outline = isSelected ? "outline:2px solid #fbbf24;outline-offset:-2px;" : (isSelRow ? "box-shadow:inset 0 0 0 1px rgba(56,189,248,0.35);" : "");
                    const cell = heatCell("", String(v), bg, outline + "color:" + (abs >= 0.5 ? "#050b14" : "#e2e8f0") + ";font-weight:" + (isSelected || abs >= 0.5 ? "800" : "500") + ";");
                    cell.title = "input mask " + r + ", output mask " + c + " → LAT=" + v + " (bias " + (v / 16).toFixed(3) + ")";
                    grid.appendChild(cell);
                });
            });

            $("lt-badges").innerHTML = [
                '<span class="uc-tag ' + (j.is_bijection ? "" : "uc-tag-amber") + '">' + (j.is_bijection ? "BIJECTIVE S-BOX" : "NOT BIJECTIVE") + "</span>",
                '<span class="uc-tag uc-tag-amber">MAX |BIAS| = ' + (j.max_abs_bias != null ? j.max_abs_bias : "—") + "</span>",
                '<span class="uc-tag uc-tag-blue">STRONGEST α=' + st.input_mask + ", β=" + st.output_mask + " (LAT " + st.lat_value + ")</span>"
            ].join("");
            $("lt-info").textContent =
                "Selected (input mask α=" + a + ", output mask β=" + b + "): LAT = " + sel.lat_value +
                " → matches " + sel.matches_out_of_16 + "/16 inputs, probability " + (sel.probability != null ? sel.probability : "—") +
                ", bias = " + (sel.bias != null ? sel.bias : "—") + "\n" +
                "Linear relation (output bits on left): " + (sel.relation || "—") + "\n\n" +
                "Strongest linear approximation overall: α=" + st.input_mask + " → β=" + st.output_mask + " (|bias| " + st.bias + ", probability " + st.probability + ").\n\n" +
                (j.explanation || "") + (j.cell_meaning ? "\nCell meaning: " + j.cell_meaning : "");
            return { ok: true, maxAbsBias: j.max_abs_bias, relation: sel.relation, cells: grid.children.length };
        } catch (err) {
            $("lt-badges").innerHTML = "";
            $("lt-info").textContent = err.message || String(err);
            return { ok: false, error: err.message };
        }
    }

    function initPart2Wiring() {
        const baseInput = $("uc-py-base-input");
        if (baseInput) {
            baseInput.value = ucLabsPythonBase();
            if ($("uc-py-base-status")) setPlainStatus($("uc-py-base-status"), ucLabsPythonBase() === CORE ? "Using production Render Python API. Paste a local URL (e.g. http://127.0.0.1:8011) to test /uc-labs before deployment." : ("Custom override active: " + ucLabsPythonBase()), "ok");
        }
        if ($("uc-py-base-save")) $("uc-py-base-save").addEventListener("click", function () {
            const v = ($("uc-py-base-input").value || "").trim().replace(/\/+$/, "");
            try {
                if (v) localStorage.setItem(PY_BASE_KEY, v); else localStorage.removeItem(PY_BASE_KEY);
            } catch (e) { /* ignore */ }
            baseInput.value = ucLabsPythonBase();
            setPlainStatus($("uc-py-base-status"), "Saved. All Python-backed UC-LABS cards now call: " + ucLabsPythonBase(), "ok");
        });
        if ($("uc-py-base-reset")) $("uc-py-base-reset").addEventListener("click", function () {
            try { localStorage.removeItem(PY_BASE_KEY); } catch (e) { /* ignore */ }
            if (baseInput) baseInput.value = CORE;
            setPlainStatus($("uc-py-base-status"), "Reset to production Render Python API (" + CORE + ").", "ok");
        });

        document.querySelectorAll(".uc-classical-jump[data-cipher]").forEach(function (btn) {
            btn.addEventListener("click", function () { goCryptoTab("classical", btn.getAttribute("data-cipher")); });
        });
        document.querySelectorAll("[data-uc-goto-lab]").forEach(function (btn) {
            btn.addEventListener("click", function () { goLabTab(btn.getAttribute("data-uc-goto-lab"), btn.getAttribute("data-uc-card")); });
        });
        if ($("uc-cloud-aes-jump")) $("uc-cloud-aes-jump").addEventListener("click", function () { goCryptoTab("aes"); });

        if ($("aesgcm-keygen")) $("aesgcm-keygen").addEventListener("click", function () {
            $("aesgcm-keytype").value = "hex";
            $("aesgcm-key").value = bytesToHex(ucRandBytes(32));
            statusText("aesgcm-status", "Generated fresh random 256-bit AES key (64 hex chars).", "ok");
        });
        if ($("aesgcm-enc")) $("aesgcm-enc").addEventListener("click", function () { runLocalAesGcm("encrypt"); });
        if ($("aesgcm-dec")) $("aesgcm-dec").addEventListener("click", function () { runLocalAesGcm("decrypt"); });
        if ($("aesgcm-copy")) $("aesgcm-copy").addEventListener("click", function () { copyText($("aesgcm-out").value, $("aesgcm-copy")); });

        if ($("rsa-gen-btn")) $("rsa-gen-btn").addEventListener("click", runRsaGenerate);
        if ($("rsa-enc-btn")) $("rsa-enc-btn").addEventListener("click", function () { runRsaCrypt("encrypt"); });
        if ($("rsa-dec-btn")) $("rsa-dec-btn").addEventListener("click", function () { runRsaCrypt("decrypt"); });
        if ($("ecc-keygen-btn")) $("ecc-keygen-btn").addEventListener("click", runEccGenerate);
        if ($("ecc-sign-btn")) $("ecc-sign-btn").addEventListener("click", runEccSign);
        if ($("ecc-verify-btn")) $("ecc-verify-btn").addEventListener("click", runEccVerify);
        if ($("ecdh-demo-btn")) $("ecdh-demo-btn").addEventListener("click", runEcdhDemo);

        ["cc20", "s20"].forEach(function (prefix) {
            if ($(prefix + "-keygen")) $(prefix + "-keygen").addEventListener("click", function () {
                $(prefix + "-key").value = bytesToHex(ucRandBytes(32));
            });
            if ($(prefix + "-noncegen")) $(prefix + "-noncegen").addEventListener("click", function () {
                $(prefix + "-nonce").value = bytesToHex(ucRandBytes(prefix === "cc20" ? 12 : 8));
            });
            $(prefix + "-enc").addEventListener("click", function () { runStreamCipher(prefix, "encrypt"); });
            $(prefix + "-dec").addEventListener("click", function () { runStreamCipher(prefix, "decrypt"); });
        });

        Object.keys(BC_CFG).forEach(function (pfx) {
            const cfg = BC_CFG[pfx];
            $(pfx + "-keyrand").addEventListener("click", function () { $(pfx + "-key").value = bytesToHex(ucRandBytes(cfg.randKey)); });
            $(pfx + "-ivrand").addEventListener("click", function () { $(pfx + "-iv").value = bytesToHex(ucRandBytes(cfg.block)); });
            $(pfx + "-enc").addEventListener("click", function () { runPythonBlockCipher(pfx, "encrypt"); });
            $(pfx + "-dec").addEventListener("click", function () { runPythonBlockCipher(pfx, "decrypt"); });
        });

        if ($("argon-hash-btn")) $("argon-hash-btn").addEventListener("click", function () { runArgon2Card("hash"); });
        if ($("argon-verify-btn")) $("argon-verify-btn").addEventListener("click", function () { runArgon2Card("verify"); });

        if ($("uc-bf-run")) $("uc-bf-run").addEventListener("click", runBruteForceCard);
        if ($("uc-bf-to-freq")) $("uc-bf-to-freq").addEventListener("click", function () {
            const r = runBruteForceCard._last || runBruteForceCard();
            const txt = r.best || $("uc-bf-input").value;
            if (!workspaceActive) setView("workspace");
            switchWsTab("labs");
            switchLabPanel("cryptanalysis-lab");
            $("lab-analysis-input").value = txt;
            $("lab-freq-btn").click();
            $("lab-analysis-input").scrollIntoView({ behavior: "smooth", block: "center" });
        });

        if ($("rsaw-demo-btn")) $("rsaw-demo-btn").addEventListener("click", runRsaWeakDemoAndAnalyze);
        if ($("rsaw-analyze-btn")) $("rsaw-analyze-btn").addEventListener("click", runRsaWeakAnalyze);

        if ($("po-encrypt-btn")) $("po-encrypt-btn").addEventListener("click", runPaddingOracleChallenge);
        if ($("po-attack-btn")) $("po-attack-btn").addEventListener("click", startPaddingOracleAttackUi);
        if ($("po-stop-btn")) $("po-stop-btn").addEventListener("click", function () { poState.stop = true; });
        if ($("po-query-btn")) $("po-query-btn").addEventListener("click", runManualOracleQuery);

        if ($("dt-run-btn")) $("dt-run-btn").addEventListener("click", runDifferentialCard);
        if ($("lt-run-btn")) $("lt-run-btn").addEventListener("click", runLinearCard);
        document.querySelectorAll(".uc-sbox-preset[data-sbox]").forEach(function (btn) {
            btn.addEventListener("click", function () {
                const t = $(btn.getAttribute("data-target"));
                if (t) t.value = btn.getAttribute("data-sbox");
            });
        });
    }

    /* ─────────────────────────────────────────────
       4e. UC-LABS — Binary Lab (hex, magic, PE, ELF, diff)
       ───────────────────────────────────────────── */
    const binState = { bytes: new TextEncoder().encode("Hello UC-Suite!"), name: "sample-text (built-in)", hexPage: 0 };
    const bdFileBytes = { a: null, b: null };
    const HEX_PAGE_SIZE = 1024;

    function concatBytes(chunks) {
        let total = 0;
        chunks.forEach(function (c) { total += c.length; });
        const out = new Uint8Array(total);
        let off = 0;
        chunks.forEach(function (c) { out.set(c, off); off += c.length; });
        return out;
    }

    function shannonEntropyBytes(u8) {
        if (!u8 || !u8.length) return 0;
        const counts = new Uint32Array(256);
        for (let i = 0; i < u8.length; i++) counts[u8[i]]++;
        let e = 0;
        for (let i = 0; i < 256; i++) {
            if (counts[i]) { const p = counts[i] / u8.length; e -= p * Math.log2(p); }
        }
        return e;
    }

    function shannonTextReport(s) {
        const b = new TextEncoder().encode(s || "");
        if (!b.length) return "Empty input — nothing to measure.";
        const e = shannonEntropyBytes(b);
        let distinct = 0;
        const seen = new Uint8Array(256);
        for (let i = 0; i < b.length; i++) if (!seen[b[i]]) { seen[b[i]] = 1; distinct++; }
        const verdict = e < 2 ? "LOW entropy — highly compressible, likely text or structured data."
            : e < 5 ? "MODERATE entropy — mixed content."
            : "HIGH entropy — looks random: ciphertext, compressed or encrypted data.";
        return "Input: " + b.length + " bytes, " + distinct + " distinct byte values\nShannon entropy: " + e.toFixed(4) + " bits/byte (max 8)\n" + verdict;
    }

    function popcount8(x) {
        x = x - ((x >> 1) & 0x55);
        x = (x & 0x33) + ((x >> 2) & 0x33);
        return (x + (x >> 4)) & 0x0f;
    }

    function buildHexDump(bytes, maxLines) {
        const limit = maxLines ? Math.min(bytes.length, maxLines * 16) : bytes.length;
        const lines = [];
        for (let off = 0; off < limit; off += 16) {
            let hexPart = "", asc = "";
            for (let i = 0; i < 16; i++) {
                if (off + i < bytes.length) {
                    hexPart += bytes[off + i].toString(16).padStart(2, "0").toUpperCase() + " ";
                    const c = bytes[off + i];
                    asc += (c >= 32 && c < 127) ? String.fromCharCode(c) : ".";
                } else hexPart += "   ";
                if (i === 7) hexPart += " ";
            }
            lines.push(off.toString(16).padStart(8, "0").toUpperCase() + "  " + hexPart + " |" + asc + (off + 16 <= bytes.length ? "|" : " ".repeat(bytes.length - off) + "|"));
        }
        return lines.join("\n");
    }

    function renderBinHexPage() {
        const b = binState.bytes;
        const pages = Math.max(1, Math.ceil(b.length / HEX_PAGE_SIZE));
        if (binState.hexPage >= pages) binState.hexPage = pages - 1;
        if (binState.hexPage < 0) binState.hexPage = 0;
        const start = binState.hexPage * HEX_PAGE_SIZE;
        const end = Math.min(b.length, start + HEX_PAGE_SIZE);
        const slice = b.subarray(start, end);
        const lines = [];
        for (let off = 0; off < slice.length; off += 16) {
            let hexPart = "", asc = "";
            for (let i = 0; i < 16; i++) {
                if (off + i < slice.length) {
                    hexPart += slice[off + i].toString(16).padStart(2, "0").toUpperCase() + " ";
                    const c = slice[off + i];
                    asc += (c >= 32 && c < 127) ? String.fromCharCode(c) : ".";
                } else hexPart += "   ";
                if (i === 7) hexPart += " ";
            }
            lines.push((start + off).toString(16).padStart(8, "0") + "  " + hexPart + " |" + asc + "|");
        }
        if (!lines.length) lines.push("(empty buffer — load a file or paste hex below)");
        $("hex-out").textContent = lines.join("\n");
        $("hex-page-info").textContent = "Page " + (binState.hexPage + 1) + "/" + pages + " · bytes " + start + "–" + (Math.max(start, end - 1)) + " of " + b.length + " · 0x" + start.toString(16).toUpperCase();
        $("hex-prev-btn").disabled = binState.hexPage === 0;
        $("hex-next-btn").disabled = binState.hexPage >= pages - 1;
    }

    function setBinBuffer(bytes, label) {
        binState.bytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        binState.name = label || "buffer";
        binState.hexPage = 0;
        $("bin-file-info").textContent = "Buffer: " + binState.bytes.length.toLocaleString() + " bytes · source: " + binState.name +
            " · entropy " + shannonEntropyBytes(binState.bytes).toFixed(3) + " bits/byte";
        renderBinHexPage();
        return binState.bytes;
    }

    const MAGIC_TABLE = [
        { bytes: "89504E470D0A1A0A", name: "PNG image", detail: "Portable Network Graphics — lossless raster image." },
        { bytes: "FFD8FF", name: "JPEG image", detail: "JPEG compressed photo (SOI + marker prefix FF D8 FF)." },
        { bytes: "474946383961", name: "GIF image (GIF89a)", detail: "Graphics Interchange Format 89a — supports animation/transparency." },
        { bytes: "474946383761", name: "GIF image (GIF87a)", detail: "Graphics Interchange Format 87a — original GIF spec." },
        { bytes: "504B0304", name: "ZIP archive (also DOCX / APK / JAR / XLSX / ODT)", detail: "PKZIP local file header — many modern formats are ZIP containers inside." },
        { bytes: "7F454C46", name: "ELF executable / shared object (Linux/Unix)", detail: "Executable and Linkable Format — inspect e_ident class & endianness next." },
        { bytes: "4D5A", name: "PE / DOS executable (Windows .exe/.dll/.sys)", detail: "MZ header — read e_lfanew at offset 0x3C to find the PE signature." },
        { bytes: "25504446", name: "PDF document", detail: "Portable Document Format (%PDF-)." },
        { bytes: "1F8B", name: "GZIP compressed stream", detail: "RFC 1952 gzip header (also .tar.gz when decompressed)." },
        { bytes: "424D", name: "BMP bitmap image", detail: "Windows OS/2 bitmap ('BM')." },
        { bytes: "CAFEBABE", name: "Java .class bytecode (or Mach-O universal)", detail: "Java class file magic CAFEBABE (version bytes follow at offset 4)." },
        { bytes: "0061736D", name: "WebAssembly module (.wasm)", detail: "WASM binary magic \\0asm." },
        { bytes: "377ABCAF271C", name: "7-Zip archive (.7z)", detail: "7z container signature." },
        { bytes: "526172211A07", name: "RAR archive (.rar)", detail: "Roshal ARchive signature." },
        { bytes: "D0CF11E0A1B11AE1", name: "OLE2 Compound File (legacy Office .doc/.xls/.ppt, MSI)", detail: "Microsoft Compound File Binary format." },
        { bytes: "53514C69746520666F726D6174203300", name: "SQLite 3 database file", detail: "'SQLite format 3\\0' header string — structured database pages." },
        { bytes: "4F676753", name: "OGG container (audio/video)", detail: "OggS capture pattern." },
        { bytes: "494433", name: "MP3 audio (ID3v2 tagged)", detail: "ID3 metadata tag at start of MP3 file." },
        { bytes: "FFFB", name: "MP3 audio (MPEG-1 Layer III frame sync)", detail: "Raw MPEG audio frame sync (11 bits set)." },
        { bytes: "FFF3", name: "MP3 audio (MPEG-2 Layer III frame sync)", detail: "MPEG-2 audio frame sync." },
        { bytes: "3C3F786D6C", name: "XML document", detail: "'<?xml' declaration — plain-text structured markup." },
        { bytes: "5B7B", name: "Text (JSON array/object-like)", detail: "'[{' or '{[' — ASCII JSON-like text prefix." },
        { bytes: "7B22", name: "Text (JSON object)", detail: "'{\"' — common JSON object prefix." }
    ];

    function detectMagicFromBytes(bytes) {
        const hex = bytesToHex(bytes.slice(0, 64)).toUpperCase();
        const checks = [];
        for (let i = 0; i < MAGIC_TABLE.length; i++) {
            const entry = MAGIC_TABLE[i];
            if (hex.startsWith(entry.bytes)) {
                checks.push({ name: entry.name, detail: entry.detail, matched: true, hex: entry.bytes });
                break;
            }
        }
        if (hex.startsWith("52494646") && hex.length >= 24) {
            const sub = hex.slice(16, 24);
            const map = { "57415645": "WAV audio (RIFF/WAVE)", "57454250": "WebP image (RIFF/WEBP)", "41564920": "AVI video (RIFF/AVI )" };
            checks.push({ name: map[sub] || "RIFF container (unknown form type)", detail: "RIFF size field follows at offset 4; form type '" + bytesToAsciiSafe(bytes.subarray(8, 12)) + "' at offset 8. RIFF covers WAV, WebP and AVI.", matched: true });
        }
        if (hex.length >= 16 && hex.slice(8, 16) === "66747970") {
            const brand = bytesToAsciiSafe(bytes.subarray(8, 12));
            checks.push({ name: "ISO Base Media / MP4 video (.mp4 / .m4a / .mov family)", detail: "Box size at 0–3, box type 'ftyp' at offset 4, major brand '" + brand + "'. MP4, MOV, M4A and HEIC share this container.", matched: true });
        }
        return { matches: checks, hexPreview: hex, entropy: shannonEntropyBytes(bytes) };
    }

    function bytesToAsciiSafe(b) {
        let s = "";
        for (let i = 0; i < b.length; i++) s += b[i] >= 32 && b[i] < 127 ? String.fromCharCode(b[i]) : ".";
        return s;
    }

    function formatMagicReport(bytes, sourceLabel) {
        if (!bytes.length) return "No bytes to inspect.";
        const res = detectMagicFromBytes(bytes);
        const lines = [];
        lines.push("SOURCE: " + (sourceLabel || "shared buffer") + "  (" + bytes.length.toLocaleString() + " bytes)");
        lines.push("FIRST BYTES: " + (res.hexPreview || "(empty)").slice(0, 64) + (bytes.length > 32 ? "…" : ""));
        lines.push("SHANNON ENTROPY: " + res.entropy.toFixed(4) + " bits/byte (0 = constant, ~8 = compressed/encrypted)");
        lines.push("");
        if (res.matches.length) {
            res.matches.forEach(function (m) {
                lines.push("✔ IDENTIFIED: " + m.name);
                lines.push("  Why: " + m.detail);
            });
        } else {
            lines.push("✖ Unknown signature — not in the common magic-byte table. Inspect hex dump, entropy and strings manually.");
            lines.push("  (Plain ASCII text and custom formats usually have no fixed magic prefix.)");
        }
        lines.push("", "SECURITY NOTE: Never trust file extensions — an attacker can rename evil.exe to invoice.pdf. Always verify magic bytes (and PE/ELF headers) first.");
        return lines.join("\n");
    }

    /* ── PE32 / PE32+ parser + synthetic builder ── */
    function asciiAt(u8, off, maxLen) {
        let s = "";
        for (let i = 0; i < maxLen && off + i < u8.length; i++) {
            const c = u8[off + i];
            if (c === 0) break;
            s += c >= 32 && c < 127 ? String.fromCharCode(c) : "";
        }
        return s;
    }

    function parsePe(u8) {
        if (u8.length < 64) throw new Error("Buffer too short (" + u8.length + " B) — an MZ/PE header needs at least 64 bytes.");
        if (u8[0] !== 0x4d || u8[1] !== 0x5a) throw new Error("Not a PE/DOS file: missing 'MZ' magic at offset 0 (got 0x" + bytesToHex(u8.slice(0, 2)).toUpperCase() + ").");
        const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
        const peOff = dv.getUint32(0x3c, true);
        if (peOff + 24 > u8.length) throw new Error("Invalid e_lfanew=0x" + peOff.toString(16) + " — PE header offset outside file.");
        if (u8[peOff] !== 0x50 || u8[peOff + 1] !== 0x45 || u8[peOff + 2] !== 0 || u8[peOff + 3] !== 0) {
            throw new Error("Missing 'PE\\0\\0' signature at e_lfanew=0x" + peOff.toString(16) + " (DOS stub without PE image).");
        }
        const coff = peOff + 4;
        const machine = dv.getUint16(coff, true);
        const numSections = dv.getUint16(coff + 2, true);
        const timestamp = dv.getUint32(coff + 4, true);
        const symPtr = dv.getUint32(coff + 8, true);
        const numSyms = dv.getUint32(coff + 12, true);
        const optSize = dv.getUint16(coff + 16, true);
        const characteristics = dv.getUint16(coff + 18, true);
        const opt = coff + 20;
        if (opt + optSize > u8.length) throw new Error("Optional header extends past end of file (truncated PE).");
        const magic = dv.getUint16(opt, true);
        const isPlus = magic === 0x20b;
        if (!isPlus && magic !== 0x10b) throw new Error("Unknown PE optional header magic 0x" + magic.toString(16) + " (expected 0x10B PE32 or 0x20B PE32+).");

        const entryRva = dv.getUint32(opt + 16, true);
        const imageBase = isPlus ? dv.getBigUint64(opt + 24, true).toString(16) : "0x" + dv.getUint32(opt + 28, true).toString(16).toUpperCase();
        const sectAlign = dv.getUint32(opt + 32, true);
        const fileAlign = dv.getUint32(opt + 36, true);
        const sizeOfImage = dv.getUint32(opt + 56, true);
        const subsystem = dv.getUint16(opt + 68, true);
        const dllChars = dv.getUint16(opt + 70, true);
        const subsystemNames = { 1: "NATIVE (driver/boot)", 2: "WINDOWS_GUI", 3: "WINDOWS_CUI (console)", 5: "OS2_CUI", 7: "POSIX_CUI", 9: "WINDOWS_CE_GUI", 10: "EFI_APPLICATION", 11: "EFI_BOOT_SERVICE_DRIVER", 12: "EFI_RUNTIME_DRIVER", 14: "XBOX", 16: "WINDOWS_BOOT_APPLICATION" };
        const machineNames = { 0x014c: "Intel 386 (x86, 32-bit)", 0x8664: "AMD64 / x86-64 (64-bit)", 0xaa64: "ARM64 (AArch64)", 0x01c0: "ARM", 0x01c4: "ARMv7 Thumb-2", 0x0200: "Intel Itanium (IA-64)", 0x5032: "RISC-V 32", 0x5064: "RISC-V 64" };

        const flags = {
            relocsStripped: !!(characteristics & 0x0001),
            executableImage: !!(characteristics & 0x0002),
            largeAddressAware: !!(characteristics & 0x0020),
            dll: !!(characteristics & 0x2000),
            highEntropyVa: !!(dllChars & 0x0020),
            aslr: !!(dllChars & 0x0100),
            nxCompat: !!(dllChars & 0x0400),
            noSeh: !!(dllChars & 0x0040),
            cfg: !!(dllChars & 0x4000),
            dynamicBaseRaw: dllChars,
            characteristicsRaw: characteristics
        };

        const secTable = opt + optSize;
        if (secTable + numSections * 40 > u8.length) throw new Error("Section table truncated (expected " + numSections + " section headers).");
        const sections = [];
        let maxRawEnd = 0;
        let rwxSections = [];
        for (let i = 0; i < numSections; i++) {
            const sOff = secTable + i * 40;
            const name = asciiAt(u8, sOff, 8) || "(unnamed)";
            const vsize = dv.getUint32(sOff + 8, true);
            const va = dv.getUint32(sOff + 12, true);
            const rawSize = dv.getUint32(sOff + 16, true);
            const rawPtr = dv.getUint32(sOff + 20, true);
            const chars = dv.getUint32(sOff + 36, true);
            const exec = !!(chars & 0x20000000);
            const read = !!(chars & 0x40000000);
            const write = !!(chars & 0x80000000);
            const rwx = exec && write;
            if (rwx) rwxSections.push(name);
            if (rawPtr + rawSize > maxRawEnd) maxRawEnd = rawPtr + rawSize;
            sections.push({ name: name, vsize: vsize, va: va, rawSize: rawSize, rawPtr: rawPtr, chars: chars, exec: exec, read: read, write: write, rwx: rwx });
        }

        function rvaToOffset(rva) {
            for (let i = 0; i < sections.length; i++) {
                const s = sections[i];
                const span = Math.max(s.vsize, s.rawSize);
                if (rva >= s.va && rva < s.va + span) {
                    const off = s.rawPtr + (rva - s.va);
                    return off < u8.length ? off : -1;
                }
            }
            if (rva < secTable) return rva;
            return -1;
        }

        const imports = [];
        const ddBase = isPlus ? 112 : 96;
        if (optSize >= (isPlus ? 128 : 112) && ddBase + 16 <= u8.length) {
            const impRva = dv.getUint32(opt + ddBase + 8, true);
            const impSize = dv.getUint32(opt + ddBase + 12, true);
            if (impRva) {
                const impOff = rvaToOffset(impRva);
                if (impOff >= 0) {
                    for (let d = 0; d < 512 && impOff + d * 20 + 20 <= u8.length; d++) {
                        const dOff = impOff + d * 20;
                        const oft = dv.getUint32(dOff, true);
                        const tds = dv.getUint32(dOff + 4, true);
                        const fc = dv.getUint32(dOff + 8, true);
                        const nameRva = dv.getUint32(dOff + 12, true);
                        const ft = dv.getUint32(dOff + 16, true);
                        if (!oft && !nameRva && !ft) break;
                        const nameOff = rvaToOffset(nameRva);
                        const dllName = nameOff >= 0 ? asciiAt(u8, nameOff, 256) : "(unreadable name RVA 0x" + nameRva.toString(16) + ")";
                        const funcs = [];
                        const thunkRva = oft || ft;
                        const thOff = rvaToOffset(thunkRva);
                        const thSize = isPlus ? 8 : 4;
                        if (thOff >= 0) {
                            for (let t = 0; t < 512 && thOff + t * thSize + thSize <= u8.length; t++) {
                                const val = isPlus ? dv.getBigUint64(thOff + t * thSize, true) : BigInt(dv.getUint32(thOff + t * thSize, true));
                                if (val === 0n) break;
                                const ordMask = isPlus ? 0x8000000000000000n : 0x80000000n;
                                if (val & ordMask) {
                                    funcs.push("ORDINAL#" + (Number(val & 0xffffn)));
                                } else {
                                    const ibnRva = Number(val & 0x7fffffffn);
                                    const ibnOff = rvaToOffset(ibnRva);
                                    if (ibnOff >= 0 && ibnOff + 2 < u8.length) {
                                        const fn = asciiAt(u8, ibnOff + 2, 256);
                                        funcs.push(fn || ("hint#@0x" + ibnRva.toString(16)));
                                    }
                                }
                            }
                        }
                        void tds; void fc; void impSize;
                        imports.push({ dll: dllName, functions: funcs });
                    }
                }
            }
        }

        const overlay = Math.max(0, u8.length - maxRawEnd);
        const timestampIso = timestamp ? new Date(timestamp * 1000).toISOString() : "(zero — stripped or reproducible build)";

        return {
            machine: machine, machineHex: "0x" + machine.toString(16).toUpperCase().padStart(4, "0"), machineName: machineNames[machine] || "unknown architecture",
            numSections: numSections, timestamp: timestamp, timestampIso: timestampIso, symPtr: symPtr, numSyms: numSyms,
            optSize: optSize, optMagic: magic, isPlus: isPlus, format: isPlus ? "PE32+ (64-bit)" : "PE32 (32-bit)",
            entryRva: entryRva, imageBase: imageBase, sectAlign: sectAlign, fileAlign: fileAlign, sizeOfImage: sizeOfImage,
            subsystem: subsystem, subsystemName: subsystemNames[subsystem] || ("subsystem #" + subsystem),
            dllChars: dllChars, characteristics: characteristics, flags: flags, sections: sections,
            rwxSections: rwxSections, imports: imports, overlay: overlay, maxRawEnd: maxRawEnd, rvaToOffset: rvaToOffset
        };
    }

    function buildSyntheticPe(opts) {
        const risky = !!(opts && opts.risky);
        const machine = 0x8664;
        const fileAlign = 0x200;
        const sectAlign = 0x1000;
        const peOff = 0x80;
        const optSize = 0xf0;
        const secTable = peOff + 4 + 20 + optSize;
        const headersSize = Math.ceil((secTable + 3 * 40) / fileAlign) * fileAlign;

        const textBytes = new Uint8Array([0x55, 0x48, 0x89, 0xe5, 0x48, 0x83, 0xec, 0x20, 0xe8, 0x0d, 0x00, 0x00, 0x00, 0x48, 0x83, 0xc4, 0x20, 0x5d, 0xc3, 0x90]);
        const dataBytes = new TextEncoder().encode("UC_PE_SAMPLE_DATA");
        const dataPadded = new Uint8Array(Math.ceil(dataBytes.length / 16) * 16);
        dataPadded.set(dataBytes);

        const rdataRaw = new Uint8Array(0x200);
        const textVa = sectAlign;
        const dataVa = sectAlign * 2;
        const rdataVa = sectAlign * 3;
        const textRaw = headersSize;
        const dataRaw = headersSize + fileAlign;
        const rdataRawPtr = headersSize + fileAlign * 2;
        const totalSize = headersSize + fileAlign * 3;

        const importDescRva = rdataVa;
        const importNameRva = rdataVa + 0x40;
        const oftRva = rdataVa + 0x60;
        const iatRva = rdataVa + 0x80;
        const hintNameRva = rdataVa + 0xA0;

        const dvR = new DataView(rdataRaw.buffer);
        dvR.setUint32(0, oftRva, true);
        dvR.setUint32(12, importNameRva, true);
        dvR.setUint32(16, iatRva, true);
        const dllName = new TextEncoder().encode("KERNEL32.dll\0");
        rdataRaw.set(dllName, 0x40);

        dvR.setBigUint64(0x60, BigInt(hintNameRva), true);
        dvR.setBigUint64(0x68, 0n, true);
        dvR.setBigUint64(0x80, BigInt(hintNameRva), true);
        dvR.setBigUint64(0x88, 0n, true);
        dvR.setUint16(0xA0, 0, true);
        rdataRaw.set(new TextEncoder().encode("ExitProcess\0"), 0xA2);

        const out = new Uint8Array(totalSize);
        const dv = new DataView(out.buffer);
        out[0] = 0x4d; out[1] = 0x5a;
        dv.setUint16(0x02, 0x0090, true);
        dv.setUint16(0x04, 0x0003, true);
        dv.setUint16(0x08, 0x0004, true);
        dv.setUint16(0x0a, 0xffff, true);
        dv.setUint16(0x10, 0x00b8, true);
        dv.setUint32(0x3c, peOff, true);
        out.set(new TextEncoder().encode("This program cannot be run in DOS mode.\r\r\n$\0"), 0x0e);

        out.set([0x50, 0x45, 0, 0], peOff);
        const coff = peOff + 4;
        dv.setUint16(coff, machine, true);
        dv.setUint16(coff + 2, 3, true);
        dv.setUint32(coff + 4, 0x66f00000, true);
        dv.setUint16(coff + 16, optSize, true);
        dv.setUint16(coff + 18, 0x2022, true);

        const opt = coff + 20;
        dv.setUint16(opt, 0x20b, true);
        out[opt + 2] = 14; out[opt + 3] = 0;
        dv.setUint32(opt + 4, fileAlign, true);
        dv.setUint32(opt + 8, dataPadded.length, true);
        dv.setUint32(opt + 16, textVa, true);
        dv.setUint32(opt + 20, textVa, true);
        dv.setBigUint64(opt + 24, 0x180000000n, true);
        dv.setUint32(opt + 32, sectAlign, true);
        dv.setUint32(opt + 36, fileAlign, true);
        dv.setUint16(opt + 40, 6, true);
        dv.setUint16(opt + 48, 6, true);
        dv.setUint32(opt + 56, sectAlign * 4, true);
        dv.setUint32(opt + 60, headersSize, true);
        dv.setUint32(opt + 64, 0, true);
        dv.setUint16(opt + 68, 3, true);
        dv.setUint16(opt + 70, risky ? 0x0000 : (0x0100 | 0x0400 | 0x0020), true);
        dv.setBigUint64(opt + 72, 0x100000n, true);
        dv.setBigUint64(opt + 80, 0x1000n, true);
        dv.setBigUint64(opt + 88, 0x100000n, true);
        dv.setBigUint64(opt + 96, 0x1000n, true);
        dv.setUint32(opt + 104, 0, true);
        dv.setUint32(opt + 108, 16, true);
        dv.setUint32(opt + 112 + 8, importDescRva, true);
        dv.setUint32(opt + 112 + 12, 0x28, true);

        const secs = [
            { name: ".text", vsize: textBytes.length, va: textVa, rawSize: fileAlign, rawPtr: textRaw, chars: risky ? 0xE0000020 : 0x60000020, data: textBytes },
            { name: ".data", vsize: dataPadded.length, va: dataVa, rawSize: fileAlign, rawPtr: dataRaw, chars: 0xC0000040, data: dataPadded },
            { name: ".rdata", vsize: 0xB0, va: rdataVa, rawSize: fileAlign, rawPtr: rdataRawPtr, chars: 0x40000040, data: rdataRaw }
        ];
        secs.forEach(function (s, i) {
            const so = secTable + i * 40;
            out.set(new TextEncoder().encode(s.name), so);
            dv.setUint32(so + 8, s.vsize, true);
            dv.setUint32(so + 12, s.va, true);
            dv.setUint32(so + 16, s.rawSize, true);
            dv.setUint32(so + 20, s.rawPtr, true);
            dv.setUint32(so + 36, s.chars, true);
            out.set(s.data, s.rawPtr);
        });
        return out;
    }

    function renderPeAnalysis(bytes) {
        const info = parsePe(bytes);
        const f = info.flags;
        const tags = [];
        tags.push('<span class="uc-tag uc-tag-blue">' + escapeHtml(info.format) + "</span>");
        tags.push('<span class="uc-tag uc-tag-blue">MACHINE: ' + escapeHtml(info.machineName) + " (" + info.machineHex + ")</span>");
        tags.push('<span class="uc-tag ' + (f.aslr ? "" : "uc-tag-red") + '">' + (f.aslr ? "✔ ASLR ENABLED (DYNAMIC_BASE)" : "✖ NO ASLR (fixed image base)") + "</span>");
        tags.push('<span class="uc-tag ' + (f.nxCompat ? "" : "uc-tag-red") + '">' + (f.nxCompat ? "✔ DEP/NX ENABLED (NX_COMPAT)" : "✖ NO DEP/NX (NX_COMPAT clear — stack executable)") + "</span>");
        tags.push('<span class="uc-tag ' + (f.highEntropyVa ? "uc-tag-blue" : "uc-tag-amber") + '">' + (f.highEntropyVa ? "HIGH-ENTROPY VA (64-bit ASLR entropy)" : "STANDARD ASLR ENTROPY") + "</span>");
        tags.push('<span class="uc-tag ' + (f.cfg ? "" : "uc-tag-amber") + '">' + (f.cfg ? "✔ CONTROL FLOW GUARD (CFG)" : "NO CFG (no CFGuard indirect-call checks)") + "</span>");
        if (info.rwxSections.length) tags.push('<span class="uc-tag uc-tag-red">⚠ RWX SECTION(S): ' + escapeHtml(info.rwxSections.join(", ")) + " — memory both writable & executable!</span>");
        $("pe-badges").innerHTML = tags.join("");

        const summary = [
            "Format: " + info.format + " · Machine: " + info.machineName + " (" + info.machineHex + ") · Sections: " + info.numSections,
            "Characteristics: 0x" + info.characteristics.toString(16).toUpperCase() +
                (info.flags.dll ? " (DLL/shared library)" : " (executable image)") +
                (info.flags.executableImage ? " [IMAGE_FILE_EXECUTABLE_IMAGE]" : ""),
            "Entry point RVA: 0x" + info.entryRva.toString(16).toUpperCase() + " · ImageBase: 0x" + info.imageBase + " · SizeOfImage: " + info.sizeOfImage + " B",
            "Alignment: section 0x" + info.sectAlign.toString(16) + ", file 0x" + info.fileAlign.toString(16) +
                " · Linker version: — · Subsystem: " + info.subsystemName + " (" + info.subsystem + ")",
            "Compile timestamp: " + info.timestampIso,
            "COFF symbol table: " + (info.numSyms ? (info.numSyms + " symbols at 0x" + info.symPtr.toString(16)) : "stripped / none (numSyms=0)") +
                " · Debug directory RVA: 0x" + "0".toString(16),
            "DllCharacteristics: 0x" + info.dllChars.toString(16).toUpperCase().padStart(4, "0") +
                " → ASLR=" + f.aslr + ", NX=" + f.nxCompat + ", HighEntropyVA=" + f.highEntropyVa + ", CFG=" + f.cfg,
            "Overlay (bytes appended after last section raw end): " + info.overlay + " bytes" + (info.overlay > 0 ? " ⚠ (could be appended payload / signature / data)" : " (clean)"),
            "Imported DLLs (" + info.imports.length + "):",
            info.imports.length ? info.imports.map(function (im) {
                return "  • " + im.dll + " (" + im.functions.length + " funcs): " + im.functions.slice(0, 12).join(", ") + (im.functions.length > 12 ? " …" : "");
            }).join("\n") : "  (none — static binary or imports stripped/bound)"
        ].join("\n");
        $("pe-summary").textContent = summary;

        const rows = info.sections.map(function (s) {
            const perm = (s.read ? "R" : "-") + (s.write ? "W" : "-") + (s.exec ? "X" : "-");
            const warn = s.rwx ? ' <span class="text-red-400 font-bold">[RWX ⚠]</span>' : "";
            return '<tr class="border-b border-slate-800/70">' +
                '<td class="py-1.5 pr-3 font-bold text-cyan-300">' + escapeHtml(s.name) + warn + "</td>" +
                '<td class="py-1.5 pr-3">0x' + s.va.toString(16).toUpperCase() + '</td>' +
                '<td class="py-1.5 pr-3">' + s.vsize + '</td>' +
                '<td class="py-1.5 pr-3">0x' + s.rawPtr.toString(16).toUpperCase() + " / " + s.rawSize + '</td>' +
                '<td class="py-1.5 pr-3">' + perm + '</td>' +
                '<td class="py-1.5 pr-3">0x' + s.chars.toString(16).toUpperCase() + '</td></tr>';
        }).join("");
        $("pe-table").innerHTML =
            '<div class="overflow-x-auto"><table class="w-full text-left font-mono text-[11px] text-slate-300">' +
            '<thead class="text-slate-500 border-b border-slate-700"><tr><th class="py-1.5 pr-3">SECTION</th><th class="pr-3">RVA</th><th class="pr-3">V.SIZE</th><th class="pr-3">RAW OFF/SIZE</th><th class="pr-3">PERM</th><th>FLAGS</th></tr></thead><tbody>' +
            rows + "</tbody></table></div>";
        return info;
    }

    /* ── ELF32 / ELF64 parser + synthetic builder ── */
    const ELF_MACHINES = { 0x03: "Intel 80386 (x86 32-bit)", 0x3E: "x86-64 (AMD64)", 0x28: "ARM (32-bit)", 0xB7: "AArch64 (ARM64)", 0xF3: "RISC-V", 0x02: "SPARC", 0x14: "PowerPC", 0x15: "PowerPC64" };
    const ELF_TYPES = { 0: "ET_NONE (no file type)", 1: "ET_REL (relocatable object .o)", 2: "ET_EXEC (executable — non-PIE)", 3: "ET_DYN (shared object / PIE executable)", 4: "ET_CORE (core dump)" };
    const PT_NAMES = { 0: "PT_NULL", 1: "PT_LOAD", 2: "PT_DYNAMIC", 3: "PT_INTERP", 4: "PT_NOTE", 6: "PT_PHDR", 7: "PT_TLS", 0x6474e550: "PT_GNU_EH_FRAME", 0x6474e551: "PT_GNU_STACK", 0x6474e552: "PT_GNU_RELRO", 0x6474e553: "PT_GNU_PROPERTY" };
    const SHT_NAMES = { 0: "SHT_NULL", 1: "SHT_PROGBITS", 2: "SHT_SYMTAB", 3: "SHT_STRTAB", 4: "SHT_RELA", 8: "SHT_NOBITS (.bss)", 9: "SHT_REL", 11: "SHT_DYNSYM", 14: "SHT_INIT_ARRAY", 15: "SHT_FINI_ARRAY", 0x6ffffff6: "SHT_GNU_HASH", 0x6fffffff: "SHT_GNU_versym", 0x6ffffffe: "SHT_GNU_verneed", 0x6ffffffd: "SHT_GNU_verdef", 0x6ffffff0: "SHT_GNU_verdef", 0x70000003: "SHT_ARM_attributes" };

    function containsAscii(u8, needle) {
        const target = new TextEncoder().encode(needle);
        outer: for (let i = 0; i <= u8.length - target.length; i++) {
            for (let j = 0; j < target.length; j++) if (u8[i + j] !== target[j]) continue outer;
            return true;
        }
        return false;
    }

    function parseElf(u8) {
        if (u8.length < 52) throw new Error("Buffer too short (" + u8.length + " B) — ELF header needs at least 52 bytes.");
        if (u8[0] !== 0x7f || u8[1] !== 0x45 || u8[2] !== 0x4c || u8[3] !== 0x46) throw new Error("Not an ELF file: missing \\x7F 'E' 'L' 'F' magic at offset 0.");
        const cls = u8[4];
        const is64 = cls === 2;
        if (cls !== 1 && cls !== 2) throw new Error("Invalid EI_CLASS byte " + cls + " (expected 1 = ELF32 or 2 = ELF64).");
        const enc = u8[5];
        const le = enc === 1;
        if (enc !== 1 && enc !== 2) throw new Error("Invalid EI_DATA endianness byte " + enc + " (expected 1 = little-endian, 2 = big-endian).");
        const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
        const minHdr = is64 ? 64 : 52;
        if (u8.length < minHdr) throw new Error("Truncated ELF" + (is64 ? "64" : "32") + " header.");

        const u16 = function (o) { if (o + 2 > u8.length) throw new Error("Truncated ELF field at 0x" + o.toString(16)); return dv.getUint16(o, le); };
        const u32 = function (o) { if (o + 4 > u8.length) throw new Error("Truncated ELF field at 0x" + o.toString(16)); return dv.getUint32(o, le); };
        const u64 = function (o) {
            if (o + 8 > u8.length) throw new Error("Truncated ELF64 field at 0x" + o.toString(16));
            return dv.getBigUint64(o, le);
        };
        const num = function (v) { return typeof v === "bigint" ? (v > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(v)) : v; };

        const eType = u16(16);
        const eMachine = u16(18);
        const entry = num(is64 ? u64(24) : BigInt(u32(24)));
        const phoff = num(is64 ? u64(32) : BigInt(u32(28)));
        const shoff = num(is64 ? u64(40) : BigInt(u32(32)));
        const flags = is64 ? u32(48) : u32(36);
        const ehsize = u16(is64 ? 52 : 40);
        const phentsize = u16(is64 ? 54 : 42);
        const phnum = u16(is64 ? 56 : 44);
        const shentsize = u16(is64 ? 58 : 46);
        const shnum = u16(is64 ? 60 : 48);
        const shstrndx = u16(is64 ? 62 : 50);

        const segments = [];
        for (let i = 0; i < phnum; i++) {
            const o = phoff + i * (phentsize || (is64 ? 56 : 32));
            if (o < 0 || o + (is64 ? 56 : 32) > u8.length) { segments.push({ error: "phdr #" + i + " outside file bounds (phoff=0x" + phoff.toString(16) + ")" }); break; }
            const pType = u32(o);
            const pFlags = is64 ? u32(o + 4) : u32(o + 24);
            const pOffset = num(is64 ? u64(o + 8) : BigInt(u32(o + 4)));
            const pFilesz = num(is64 ? u64(o + 32) : BigInt(u32(o + 16)));
            const pMemsz = num(is64 ? u64(o + 40) : BigInt(u32(o + 20)));
            const pVaddr = num(is64 ? u64(o + 16) : BigInt(u32(o + 8)));
            let interp = "";
            if (pType === 3) {
                const end = Math.min(u8.length, pOffset + pFilesz);
                if (pOffset >= 0 && pOffset < end) interp = asciiAt(u8, pOffset, Math.min(pFilesz, 256)) || asciiAt(u8, pOffset, 256);
                void end;
            }
            segments.push({
                type: pType, typeName: PT_NAMES[pType] || ("PT_0x" + pType.toString(16)),
                flags: pFlags, perm: ((pFlags & 4) ? "R" : "-") + ((pFlags & 2) ? "W" : "-") + ((pFlags & 1) ? "X" : "-"),
                r: !!(pFlags & 4), w: !!(pFlags & 2), x: !!(pFlags & 1),
                offset: pOffset, vaddr: pVaddr, filesz: pFilesz, memsz: pMemsz, interp: interp
            });
        }

        const rawSections = [];
        for (let i = 0; i < shnum; i++) {
            const o = shoff + i * (shentsize || (is64 ? 64 : 40));
            if (shnum && (o < 0 || o + (is64 ? 64 : 40) > u8.length)) { break; }
            const shName = u32(o);
            const shType = u32(o + 4);
            const shFlags = num(is64 ? u64(o + 8) : BigInt(u32(o + 8)));
            const shAddr = num(is64 ? u64(o + 16) : BigInt(u32(o + 12)));
            const shOffset = num(is64 ? u64(o + 24) : BigInt(u32(o + 16)));
            const shSize = num(is64 ? u64(o + 32) : BigInt(u32(o + 20)));
            rawSections.push({ shName: shName, type: shType, flags: shFlags, addr: shAddr, offset: shOffset, size: shSize });
        }

        let shstrTab = null;
        if (shstrndx > 0 && shstrndx < rawSections.length) {
            const st = rawSections[shstrndx];
            if (st.offset >= 0 && st.size > 0 && st.offset + st.size <= u8.length) shstrTab = u8.subarray(st.offset, st.offset + st.size);
        }
        function sectionName(nameOff) {
            if (!shstrTab || nameOff >= shstrTab.length) return shnum ? "#" + nameOff : "(no shstrtab)";
            let s = "";
            for (let i = nameOff; i < shstrTab.length && shstrTab[i] !== 0; i++) s += String.fromCharCode(shstrTab[i]);
            return s;
        }
        const sections = rawSections.map(function (s, idx) {
            return {
                index: idx, name: idx === 0 && s.shName === 0 ? "" : sectionName(s.shName),
                type: s.type, typeName: SHT_NAMES[s.type] || ("SHT_0x" + s.type.toString(16)),
                flags: s.flags, w: !!(s.flags & 1), a: !!(s.flags & 2), x: !!(s.flags & 4),
                addr: s.addr, offset: s.offset, size: s.size
            };
        });

        const gnuStack = segments.find(function (s) { return s.type === 0x6474e551; });
        const relroSeg = segments.find(function (s) { return s.type === 0x6474e552; });
        const interpSeg = segments.find(function (s) { return s.type === 3; });
        const nxEnabled = gnuStack ? !gnuStack.x : false;
        const security = {
            pie: eType === 3,
            typeLabel: eType === 3 ? "ET_DYN (PIE / position-independent executable — or shared library if no PT_INTERP)" : (ELF_TYPES[eType] || "ET_" + eType),
            dynamicPies: eType === 3 && !!interpSeg,
            nx: nxEnabled,
            nxSource: gnuStack ? ("PT_GNU_STACK flags = " + gnuStack.perm + (gnuStack.x ? " (STACK EXECUTABLE!)" : " (non-executable stack)")) : "PT_GNU_STACK header missing — kernel/linker default applies (modern kernels default to NX)",
            relro: !!relroSeg,
            canaryHint: containsAscii(u8, "__stack_chk_fail"),
            rwxSegments: segments.filter(function (s) { return s.type === 1 && s.w && s.x; }).map(function (s) { return s.perm + " @0x" + s.offset.toString(16); }),
            rwxSections: sections.filter(function (s) { return s.w && s.x && s.size > 0; }).map(function (s) { return s.name || ("#" + s.index); })
        };

        return {
            is64: is64, endian: le ? "Little-endian" : "Big-endian", eType: eType, eTypeName: ELF_TYPES[eType] || ("ET_" + eType),
            machine: eMachine, machineName: ELF_MACHINES[eMachine] || ("machine #" + eMachine),
            entry: entry, phoff: phoff, shoff: shoff, flags: flags, ehsize: ehsize, phnum: phnum, shnum: shnum, shstrndx: shstrndx,
            segments: segments, sections: sections, security: security
        };
    }

    function buildSyntheticElf() {
        const interpStr = new TextEncoder().encode("/lib64/ld-linux-x86-64.so.2\0");
        const textCode = new Uint8Array([0x55, 0x48, 0x89, 0xe5, 0x31, 0xc0, 0x5d, 0xc3, 0x90, 0x90, 0x90, 0x90, 0x90, 0x90, 0x90, 0x90]);
        const rodata = new TextEncoder().encode("UC-Suite ELF64 sample\0__stack_chk_fail\0");
        const dataSec = new TextEncoder().encode("DATA!");

        const phnum = 4;
        const ehdrSize = 64;
        const phTableSize = phnum * 56;
        let cursor = ehdrSize + phTableSize;
        function align(v, a) { return Math.ceil(v / a) * a; }
        const interpOff = cursor; cursor += interpStr.length;
        const textOff = align(cursor, 16); cursor = textOff + textCode.length;
        const rodataOff = cursor; cursor += rodata.length;
        const dataOff = align(cursor, 16); cursor = dataOff + dataSec.length;
        const shstr = new TextEncoder().encode("\0.interp\0.text\0.rodata\0.data\0.shstrtab\0");
        const shstrOff = cursor; cursor += shstr.length;
        const shoff = align(cursor, 8);
        const shnum = 6;
        const total = shoff + shnum * 64;

        const out = new Uint8Array(total);
        const dv = new DataView(out.buffer);
        out.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0], 0);
        dv.setUint16(16, 3, true);
        dv.setUint16(18, 0x3e, true);
        dv.setUint32(20, 1, true);
        dv.setBigUint64(24, 0x401000n, true);
        dv.setBigUint64(32, 64n, true);
        dv.setBigUint64(40, BigInt(shoff), true);
        dv.setUint32(48, 0, true);
        dv.setUint16(52, 64, true);
        dv.setUint16(54, 56, true);
        dv.setUint16(56, phnum, true);
        dv.setUint16(58, 64, true);
        dv.setUint16(60, shnum, true);
        dv.setUint16(62, 5, true);

        out.set(interpStr, interpOff);
        out.set(textCode, textOff);
        out.set(rodata, rodataOff);
        out.set(dataSec, dataOff);
        out.set(shstr, shstrOff);

        function phdr(i, type, flags, off, vaddr, filesz, alignVal) {
            const o = 64 + i * 56;
            dv.setUint32(o, type, true);
            dv.setUint32(o + 4, flags, true);
            dv.setBigUint64(o + 8, BigInt(off), true);
            dv.setBigUint64(o + 16, BigInt(vaddr), true);
            dv.setBigUint64(o + 24, BigInt(vaddr), true);
            dv.setBigUint64(o + 32, BigInt(filesz), true);
            dv.setBigUint64(o + 40, BigInt(filesz), true);
            dv.setBigUint64(o + 48, BigInt(alignVal), true);
        }
        phdr(0, 3, 4, interpOff, 0x400000 + interpOff, interpStr.length, 1);
        phdr(1, 1, 5, 0, 0x400000, rodataOff + rodata.length, 0x1000);
        phdr(2, 0x6474e551, 6, 0, 0, 0, 16);
        phdr(3, 0x6474e552, 4, 0, 0x404000, 0x100, 1);

        function shdr(i, nameOff, type, flags, addr, off, size) {
            const o = shoff + i * 64;
            dv.setUint32(o, nameOff, true);
            dv.setUint32(o + 4, type, true);
            dv.setBigUint64(o + 8, BigInt(flags), true);
            dv.setBigUint64(o + 16, BigInt(addr), true);
            dv.setBigUint64(o + 24, BigInt(off), true);
            dv.setBigUint64(o + 32, BigInt(size), true);
            dv.setUint32(o + 40, 0, true);
            dv.setUint32(o + 44, 0, true);
            dv.setBigUint64(o + 48, BigInt(type === 1 ? 16 : 1), true);
            dv.setBigUint64(o + 56, 0n, true);
        }
        shdr(0, 0, 0, 0, 0, 0, 0);
        shdr(1, 1, 1, 2, 0x400000 + interpOff, interpOff, interpStr.length);
        shdr(2, 9, 1, 6, 0x401000, textOff, textCode.length);
        shdr(3, 15, 1, 2, 0x402000, rodataOff, rodata.length);
        shdr(4, 23, 1, 3, 0x404000, dataOff, dataSec.length);
        shdr(5, 29, 3, 0, 0, shstrOff, shstr.length);
        return out;
    }

    function renderElfAnalysis(bytes) {
        const info = parseElf(bytes);
        const s = info.security;
        const tags = [];
        tags.push('<span class="uc-tag uc-tag-blue">' + (info.is64 ? "ELF64" : "ELF32") + " · " + info.endian + "</span>");
        tags.push('<span class="uc-tag uc-tag-blue">' + escapeHtml(info.machineName) + "</span>");
        tags.push('<span class="uc-tag ' + (info.eType === 3 ? "uc-tag-blue" : "") + '">' + (s.dynamicPies ? "PIE POSITION-INDEPENDENT (ASLR-friendly)" : escapeHtml(info.eTypeName)) + "</span>");
        tags.push('<span class="uc-tag ' + (s.nx ? "" : "uc-tag-red") + '">' + (s.nx ? "✔ NX STACK ENABLED" : "⚠ NX NOT ENFORCED BY PT_GNU_STACK (executable/missing stack flag)") + "</span>");
        tags.push('<span class="uc-tag ' + (s.relro ? "" : "uc-tag-amber") + '">' + (s.relro ? "RELRO SEGMENT PRESENT (PT_GNU_RELRO)" : "NO RELRO SEGMENT") + "</span>");
        tags.push('<span class="uc-tag ' + (s.canaryHint ? "" : "uc-tag-amber") + '">' + (s.canaryHint ? "STACK CANARY STRING FOUND (__stack_chk_fail)" : "NO __stack_chk_fail STRING (heuristic — stripped/static binaries may still differ)") + "</span>");
        if (s.rwxSegments.length || s.rwxSections.length) tags.push('<span class="uc-tag uc-tag-red">⚠ RWX MEMORY: ' + escapeHtml(s.rwxSegments.concat(s.rwxSections).join(", ")) + "</span>");
        $("elf-badges").innerHTML = tags.join("");

        const interpText = s.nxSource ? s.nxSource : "";
        const segmentsDesc = info.segments.map(function (seg) {
            if (seg.error) return "  " + seg.error;
            return "  " + seg.typeName.padEnd(15, " ") + " " + seg.perm + "  off=0x" + seg.offset.toString(16).toUpperCase() +
                "  filesz=" + seg.filesz + (seg.type === 3 ? "  interp=\"" + seg.interp + "\"" : "");
        }).join("\n");
        $("elf-summary").textContent = [
            "Class: ELF" + (info.is64 ? "64" : "32") + " (" + info.endian + ") · Type: " + info.eTypeName,
            "Machine: " + info.machineName + " (" + info.machine + ") · Entry VA: 0x" + info.entry.toString(16).toUpperCase(),
            "Headers: e_ehsize=" + info.ehsize + ", e_phoff=" + info.phoff + " (" + info.phnum + " program headers), e_shoff=" + info.shoff + " (" + info.shnum + " section headers, shstrndx=" + info.shstrndx + ")",
            "Security summary:",
            "  • PIE / ASLR: " + (s.pie ? "ET_DYN — position independent" : "ET_EXEC / non-PIE type " + info.eType),
            "  • NX stack: " + s.nx + " — " + interpText,
            "  • RELRO segment: " + s.relro,
            "  • Stack canary reference (__stack_chk_fail): " + s.canaryHint,
            "",
            "Program headers (segments):",
            segmentsDesc || "  (no program headers — non-loadable object file)"
        ].join("\n");

        const rows = info.sections.map(function (sec) {
            const warn = sec.w && sec.x && sec.size > 0 ? ' <span class="text-red-400 font-bold">[W+X ⚠]</span>' : "";
            return '<tr class="border-b border-slate-800/70">' +
                '<td class="py-1.5 pr-3 font-bold text-cyan-300">' + (escapeHtml(sec.name) || "<i>(null)</i>") + warn + "</td>" +
                '<td class="py-1.5 pr-3">' + escapeHtml(sec.typeName) + '</td>' +
                '<td class="py-1.5 pr-3">0x' + sec.addr.toString(16).toUpperCase() + '</td>' +
                '<td class="py-1.5 pr-3">0x' + sec.offset.toString(16).toUpperCase() + '</td>' +
                '<td class="py-1.5 pr-3">' + sec.size + '</td>' +
                '<td class="py-1.5 pr-3">' + (sec.a ? "A" : "-") + (sec.w ? "W" : "-") + (sec.x ? "X" : "-") + '</td></tr>';
        }).join("");
        $("elf-table").innerHTML =
            '<div class="overflow-x-auto"><table class="w-full text-left font-mono text-[11px] text-slate-300">' +
            '<thead class="text-slate-500 border-b border-slate-700"><tr><th class="py-1.5 pr-3">SECTION</th><th class="pr-3">TYPE</th><th class="pr-3">ADDR</th><th class="pr-3">OFFSET</th><th class="pr-3">SIZE</th><th>FLAGS</th></tr></thead><tbody>' +
            (rows || '<tr><td colspan="6" class="py-2 text-slate-500">No section headers (sectionless / packed binary).</td></tr>') + "</tbody></table></div>";
        return info;
    }

    function computeBinaryDiffBytes(a, b) {
        const n = Math.min(a.length, b.length);
        const maxLen = Math.max(a.length, b.length);
        let byteDiffs = 0, bitDiffs = 0;
        const positions = [];
        const bitPositions = [];
        for (let i = 0; i < maxLen; i++) {
            const x = i < a.length ? a[i] : 0;
            const y = i < b.length ? b[i] : 0;
            if (i >= n || a[i] !== b[i]) {
                byteDiffs++;
                bitDiffs += i < n ? popcount8(a[i] ^ b[i]) : 8;
                if (positions.length < 4096) positions.push(i);
            }
        }
        void bitPositions;
        const ranges = [];
        for (let k = 0; k < positions.length; k++) {
            const p = positions[k];
            if (!ranges.length || p !== ranges[ranges.length - 1][1] + 1) ranges.push([p, p]);
            else ranges[ranges.length - 1][1] = p;
        }
        const rows = [];
        const sample = positions.slice(0, 32);
        for (let k = 0; k < sample.length; k++) {
            const i = sample[k];
            const x = i < a.length ? a[i] : -1;
            const y = i < b.length ? b[i] : -1;
            rows.push("offset " + i + " (0x" + i.toString(16).toUpperCase() + "):  A=" + (x >= 0 ? "0x" + x.toString(16).padStart(2, "0").toUpperCase() + " '" + ((x >= 32 && x < 127) ? String.fromCharCode(x) : ".") + "'" : "(EOF)") +
                "   B=" + (y >= 0 ? "0x" + y.toString(16).padStart(2, "0").toUpperCase() + " '" + ((y >= 32 && y < 127) ? String.fromCharCode(y) : ".") + "'" : "(EOF)") +
                (x >= 0 && y >= 0 ? "   (" + popcount8(x ^ y) + " bit(s) flipped)" : ""));
        }
        const pctDiff = maxLen ? (byteDiffs * 100) / maxLen : 0;
        const text =
            "Length A: " + a.length + " bytes   Length B: " + b.length + " bytes (delta " + (b.length - a.length) + ")\n" +
            "Differing byte positions (incl. length tail): " + byteDiffs + " of " + maxLen + " (" + pctDiff.toFixed(2) + "%)\n" +
            "Total differing bits (Hamming distance over compared bytes): " + bitDiffs + " / " + (maxLen * 8) + " bits\n" +
            "Byte-level similarity: " + (100 - pctDiff).toFixed(2) + "%\n" +
            "Differing ranges (contiguous runs): " + (ranges.length ? ranges.slice(0, 20).map(function (r) { return r[0] === r[1] ? ("[" + r[0] + "]") : ("[" + r[0] + "–" + r[1] + "]"); }).join(", ") + (ranges.length > 20 ? " …" : "") : "none — identical!") +
            "\n\nFirst " + Math.min(32, positions.length) + " differing positions:\n" + (rows.join("\n") || "  (no differences)");
        return { lenA: a.length, lenB: b.length, byteDiffs: byteDiffs, bitDiffs: bitDiffs, similarityPct: 100 - pctDiff, text: text };
    }

    async function runBinaryLabDiff() {
        let a, b;
        if (bdFileBytes.a) a = bdFileBytes.a;
        else a = $("bd-fmt").value === "hex" ? hexToBytesStrict($("bd-in-a").value || "00", "Input A") : new TextEncoder().encode($("bd-in-a").value || "");
        if (bdFileBytes.b) b = bdFileBytes.b;
        else b = $("bd-fmt").value === "hex" ? hexToBytesStrict($("bd-in-b").value || "00", "Input B") : new TextEncoder().encode($("bd-in-b").value || "");
        const r = computeBinaryDiffBytes(a, b);
        $("bd-out").textContent = (bdFileBytes.a || bdFileBytes.b ? "[Using uploaded file bytes for: " + (bdFileBytes.a ? "A (" + bdFileBytes.a.length + " B) " : "") + (bdFileBytes.b ? "B (" + bdFileBytes.b.length + " B)" : "") + "]\n\n" : "") + r.text;
        return r;
    }

    function initPart3Wiring() {
        $("bin-file").addEventListener("change", async function (e) {
            const f = e.target.files && e.target.files[0];
            if (!f) return;
            try { setBinBuffer(new Uint8Array(await f.arrayBuffer()), f.name); } catch (err) { $("bin-file-info").textContent = "File read failed: " + err.message; }
        });
        $("bin-paste-btn").addEventListener("click", function () {
            try {
                const raw = $("bin-paste").value;
                const b = $("bin-paste-fmt").value === "hex" ? hexToBytesStrict(raw, "Pasted hex") : new TextEncoder().encode(raw);
                setBinBuffer(b, $("bin-paste-fmt").value === "hex" ? "pasted hex" : "pasted text");
            } catch (err) { $("bin-file-info").textContent = err.message || String(err); }
        });
        $("bin-elf-sample-btn").addEventListener("click", function () { setBinBuffer(buildSyntheticElf(), "synthetic ELF64 PIE sample"); });
        $("bin-pe-sample-btn").addEventListener("click", function () { setBinBuffer(buildSyntheticPe({ risky: false }), "synthetic PE32+ AMD64 sample"); });
        $("hex-prev-btn").addEventListener("click", function () { binState.hexPage--; renderBinHexPage(); });
        $("hex-next-btn").addEventListener("click", function () { binState.hexPage++; renderBinHexPage(); });
        $("hex-view-btn").addEventListener("click", renderBinHexPage);

        function refreshMagic() {
            let b = binState.bytes;
            const paste = ($("magic-paste").value || "").trim();
            if (paste) {
                try { b = hexToBytesStrict(paste, "Magic hex"); } catch (e) { $("magic-out").textContent = e.message; return; }
            }
            $("magic-out").textContent = formatMagicReport(b, paste ? "hex pasted in magic box" : binState.name);
        }
        $("magic-run-btn").addEventListener("click", refreshMagic);

        $("pe-run-btn").addEventListener("click", function () {
            try { renderPeAnalysis(binState.bytes); }
            catch (err) {
                $("pe-badges").innerHTML = '<span class="uc-tag uc-tag-red">NOT A VALID PE IMAGE</span>';
                $("pe-summary").textContent = err.message || String(err);
                $("pe-table").innerHTML = "";
            }
        });
        $("pe-rwx-btn").addEventListener("click", function () {
            const b = buildSyntheticPe({ risky: true });
            setBinBuffer(b, "risky PE32+ RWX/no-ASLR/no-NX sample");
            renderPeAnalysis(b);
        });

        $("elf-run-btn").addEventListener("click", function () {
            try { renderElfAnalysis(binState.bytes); }
            catch (err) {
                $("elf-badges").innerHTML = '<span class="uc-tag uc-tag-red">NOT A VALID ELF IMAGE</span>';
                $("elf-summary").textContent = err.message || String(err);
                $("elf-table").innerHTML = "";
            }
        });
        if ($("elf-sample-btn")) $("elf-sample-btn").addEventListener("click", function () {
            const b = buildSyntheticElf();
            setBinBuffer(b, "ELF64 PIE sample");
            renderElfAnalysis(b);
        });

        $("bd-file-a").addEventListener("change", async function (e) {
            const f = e.target.files && e.target.files[0];
            bdFileBytes.a = f ? new Uint8Array(await f.arrayBuffer()) : null;
        });
        $("bd-file-b").addEventListener("change", async function (e) {
            const f = e.target.files && e.target.files[0];
            bdFileBytes.b = f ? new Uint8Array(await f.arrayBuffer()) : null;
        });
        $("bd-use-shared-a").addEventListener("click", function () { bdFileBytes.a = binState.bytes; $("bd-in-a").value = bytesToHex(binState.bytes); $("bd-fmt").value = "hex"; });
        $("bd-use-shared-b").addEventListener("click", function () { bdFileBytes.b = binState.bytes; $("bd-in-b").value = bytesToHex(binState.bytes); $("bd-fmt").value = "hex"; });
        $("bd-run-btn").addEventListener("click", function () {
            try { runBinaryLabDiff(); } catch (err) { $("bd-out").textContent = err.message || String(err); }
        });
        renderBinHexPage();
    }

    /* ─────────────────────────────────────────────
       4f. UC-* MODULE HUBS & UC-BLOCKCHAIN
       ───────────────────────────────────────────── */
    const HUB_ORDER = ["labs", "developer", "reverse", "dsa", "os", "network", "blockchain", "cloud", "mobile", "web"];
    const hubState = { key: "labs", lastModuleKey: "labs" };
    const bcState = { wallets: [], blocks: [], contracts: [], lastSig: null };

    function ucData() {
        return (typeof window !== "undefined" && window.UC_HUB_DATA) ? window.UC_HUB_DATA : { modules: [], snippets: {}, toolPrompts: {}, toolParamPrompt: {}, toolSample1: {}, toolSample2: {} };
    }

    function getModuleMeta(key) {
        const all = ucData().modules || [];
        return all.find(function (m) { return m.key === key; }) || null;
    }

    function kindLabel(kind) {
        if (!kind || kind === "concept") return "📖 LEARN";
        if (kind.indexOf("tool") === 0) return "🛠️ OPEN TOOL";
        if (kind.indexOf("play") === 0) return "▶ OPEN SIMULATOR";
        if (kind.indexOf("attack") === 0) return "💥 LAUNCH LAB";
        if (kind.indexOf("snippet") === 0) return "📋 SNIPPETS";
        if (kind.indexOf("method") === 0) return "🔓 OPEN";
        return "▶ OPEN";
    }

    function kindTagCls(kind) {
        if (!kind || kind === "concept") return "";
        if (kind.indexOf("tool") === 0) return "uc-tag-blue";
        if (kind.indexOf("attack") === 0) return "uc-tag-red";
        if (kind.indexOf("snippet") === 0 || kind.indexOf("method") === 0) return "uc-tag-amber";
        return "";
    }

    function openUcHub(key) {
        const view = $("uc-hub-view");
        if (!view) return;
        hubState.key = key;
        if (key !== "blockchain") hubState.lastModuleKey = key;
        renderHubPills();
        if (key === "blockchain") { renderBlockchainHub(); return; }
        const mod = getModuleMeta(key);
        if (!mod) { openUcHub("labs"); return; }
        renderModuleHub(mod);
    }

    function renderHubPills() {
        const nav = $("uc-hub-nav");
        if (!nav) return;
        const data = ucData();
        nav.innerHTML = "";
        HUB_ORDER.forEach(function (k) {
            const m = (data.modules || []).find(function (x) { return x.key === k; });
            const label = k === "blockchain" ? "⛓️ UC-BLOCKCHAIN" : ((m && (m.icon + " " + m.title)) || k.toUpperCase());
            const b = document.createElement("button");
            b.type = "button";
            b.className = "uc-btn-sec uc-hub-pill" + (hubState.key === k ? " uc-btn" : "");
            b.setAttribute("data-hub-key", k);
            b.style.fontSize = "12px";
            b.textContent = label;
            b.addEventListener("click", function () { openUcHub(k); });
            nav.appendChild(b);
        });
    }

    function backToModuleButton(moduleKey, labelOverride) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "uc-btn-ghost uc-back-hub-btn";
        const mod = getModuleMeta(moduleKey);
        b.textContent = labelOverride || ("⬅ BACK TO " + (mod ? mod.title : moduleKey.toUpperCase()));
        b.addEventListener("click", function () { openUcHub(moduleKey); });
        return b;
    }

    function renderModuleHub(mod) {
        const view = $("uc-hub-view");
        view.innerHTML = "";
        const head = document.createElement("div");
        head.className = "uc-card";
        head.innerHTML =
            '<div class="flex items-center justify-between flex-wrap gap-2">' +
            '<h3 class="uc-card-title" style="margin:0">' + escapeHtml(mod.icon + " " + mod.title) + '</h3>' +
            '<span class="uc-tag uc-tag-blue">' + mod.sections.reduce(function (n, s) { return n + s.items.length; }, 0) + ' TOPICS</span></div>' +
            '<p class="text-slate-400 text-sm mt-2">' + escapeHtml(mod.desc || "") + "</p>" +
            '<p class="text-xs text-slate-500 mt-2 font-mono">Click any topic: 📖 LEARN opens theory + security applications + Quick Try; 🛠️ / ▶ / 💥 / 📋 open interactive labs, tools or snippets. Concept items also deep-link to the live labs above.</p>';
        view.appendChild(head);

        mod.sections.forEach(function (sec) {
            const card = document.createElement("div");
            card.className = "uc-card";
            const h = document.createElement("h4");
            h.className = "font-mono text-sm font-bold uppercase tracking-wider text-emerald-300 mb-3";
            h.textContent = sec.title;
            card.appendChild(h);
            const grid = document.createElement("div");
            grid.className = "grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3";
            sec.items.forEach(function (it, idx) {
                const itemBtn = document.createElement("button");
                itemBtn.type = "button";
                itemBtn.className = "uc-hub-item text-left w-full";
                itemBtn.setAttribute("data-item-id", it.id || "");
                itemBtn.setAttribute("data-item-idx", String(idx));
                const isSpecialXss = mod.key === "web" && it.id === "xss";
                const effectiveKind = isSpecialXss ? "concept" : it.kind;
                itemBtn.innerHTML =
                    '<div class="flex items-start justify-between gap-2">' +
                    '<span class="font-bold text-slate-100 text-sm">' + escapeHtml((it.icon || "•") + " " + it.name) + "</span>" +
                    '<span class="uc-tag ' + kindTagCls(effectiveKind) + '" style="font-size:9px;white-space:nowrap">' + escapeHtml(kindLabel(effectiveKind)) + "</span></div>" +
                    '<p class="text-xs text-slate-400 mt-2 leading-relaxed">' + escapeHtml(it.desc || "") + "</p>";
                itemBtn.addEventListener("click", function () { openUcItem(mod.key, it); });
                grid.appendChild(itemBtn);
            });
            card.appendChild(grid);
            view.appendChild(card);
        });
    }

    function openUcItem(moduleKey, it) {
        const kind = it.kind || "concept";
        const specialXss = moduleKey === "web" && it.id === "xss";
        if (!specialXss) {
            if (kind.indexOf("play:") === 0) {
                const target = kind.slice(5);
                if (target === "aesenc") goLabTab("crypto-advanced", "card-aes");
                else if (target === "rsaenc") goLabTab("crypto-advanced", "card-rsa");
                else if (target === "hash") goLabTab("crypto-lab");
                else renderConceptView(moduleKey, it);
                return;
            }
            if (kind.indexOf("attack:") === 0) { renderAttackLabView(moduleKey, kind.split(":"), it); return; }
            if (kind.indexOf("tool:") === 0) { renderMiniToolView(moduleKey, kind.slice(5), it.name); return; }
            if (kind.indexOf("snippet:") === 0) { renderSnippetLibView(moduleKey, kind.slice(8), it.name); return; }
            if (kind === "method:steg") { goLabTab("stego-lab", "card-lsb"); return; }
            if (kind === "method:apikey") { renderApiKeysView(moduleKey); return; }
        }
        renderConceptView(moduleKey, it);
    }

    const LAB_ITEM_TARGETS = {
        ecc: "card-ecc", des: "card-des", blowfish: "card-blowfish", twofish: "card-twofish",
        chacha20: "card-chacha20", salsa20: "card-salsa20", argon2: "card-argon2",
        payload: "card-payload", imgdiff: "card-imgdiff", audiostego: "card-audio",
        metadata: "card-metadata", padoracle: "card-padding-oracle", differential: "card-differential",
        linear: "card-linear", weakkey: "card-rsa-weak",
        peview: "pe-run-btn", elfview: "elf-run-btn"
    };

    function relatedTargetForItem(moduleKey, it) {
        if (moduleKey !== "labs") return null;
        if (it.id === "hmac" || it.id === "pbkdf2" || it.id === "sha") return { tab: "crypto-lab", card: "lab-hash-run-btn" };
        if (LAB_ITEM_TARGETS[it.id]) {
            const tab = it.id === "payload" || it.id === "imgdiff" || it.id === "audiostego" || it.id === "metadata" ? "stego-lab"
                : (it.id === "padoracle" || it.id === "differential" || it.id === "linear" || it.id === "weakkey" ? "cryptanalysis-lab"
                    : (it.id === "peview" || it.id === "elfview" ? "binary-lab" : "crypto-advanced"));
            return { tab: tab, card: LAB_ITEM_TARGETS[it.id] };
        }
        return null;
    }

    function renderConceptView(moduleKey, it) {
        const view = $("uc-hub-view");
        view.innerHTML = "";
        view.appendChild(backToModuleButton(moduleKey));

        const title = document.createElement("h3");
        title.className = "text-xl font-bold text-cyan-300 font-mono mt-3";
        title.textContent = (it.icon || "•") + " " + it.name;
        view.appendChild(title);

        const desc = document.createElement("p");
        desc.className = "text-slate-300 mt-2 leading-relaxed";
        desc.textContent = it.desc || "";
        view.appendChild(desc);

        const kindBadge = document.createElement("div");
        kindBadge.className = "mt-3";
        kindBadge.innerHTML = '<span class="uc-tag ' + kindTagCls(it.kind) + '">' + escapeHtml(kindLabel(it.kind)) + "</span>";
        view.appendChild(kindBadge);

        const howCard = document.createElement("div");
        howCard.className = "uc-card mt-4";
        howCard.innerHTML = '<h4 class="font-mono text-xs font-bold tracking-widest text-emerald-300 mb-3">HOW IT WORKS</h4>';
        const ul = document.createElement("ul");
        ul.className = "space-y-2 text-sm text-slate-300";
        (it.how || []).forEach(function (line) {
            const li = document.createElement("li");
            li.className = "flex gap-2";
            li.innerHTML = '<span class="text-cyan-400">•</span>';
            const sp = document.createElement("span");
            sp.textContent = line;
            li.appendChild(sp);
            ul.appendChild(li);
        });
        if (!(it.how || []).length) {
            const li = document.createElement("li");
            li.textContent = it.desc || "See security applications below.";
            ul.appendChild(li);
        }
        howCard.appendChild(ul);
        view.appendChild(howCard);

        const usesCard = document.createElement("div");
        usesCard.className = "uc-card mt-4";
        usesCard.innerHTML = '<h4 class="font-mono text-xs font-bold tracking-widest text-amber-300 mb-3">SECURITY APPLICATIONS</h4>';
        const uGrid = document.createElement("div");
        uGrid.className = "grid grid-cols-1 sm:grid-cols-2 gap-3";
        const titles = ["CRYPTOGRAPHY", "MALWARE", "NETWORKING", "BLOCKCHAIN"];
        const colors = ["text-cyan-300", "text-red-300", "text-blue-300", "text-amber-300"];
        const uses = it.uses || [];
        for (let i = 0; i < 4; i++) {
            const box = document.createElement("div");
            box.className = "p-3 rounded-lg bg-[#0a0e17] border border-slate-800 uc-use-box";
            const h = document.createElement("p");
            h.className = "font-mono text-xs font-bold " + colors[i];
            h.textContent = titles[i];
            const body = document.createElement("p");
            body.className = "text-xs text-slate-300 mt-1.5 leading-relaxed";
            body.textContent = uses[i] || "";
            box.appendChild(h);
            box.appendChild(body);
            uGrid.appendChild(box);
        }
        usesCard.appendChild(uGrid);
        view.appendChild(usesCard);

        if (moduleKey === "web" && it.id === "xss") renderXssMiniLab(view);

        if (it.kind && it.kind !== "concept" && !(moduleKey === "web" && it.id === "xss")) {
            const runBtn = document.createElement("button");
            runBtn.type = "button";
            runBtn.className = "uc-btn mt-4";
            runBtn.textContent = "▶ RUN RELATED TOOL";
            runBtn.addEventListener("click", function () { openUcItem(moduleKey, it); });
            view.appendChild(runBtn);
        } else {
            const rel = relatedTargetForItem(moduleKey, it);
            if (rel) {
                const runBtn = document.createElement("button");
                runBtn.type = "button";
                runBtn.className = "uc-btn mt-4 uc-run-related-btn";
                runBtn.textContent = "▶ RUN RELATED LIVE LAB";
                runBtn.addEventListener("click", function () { goLabTab(rel.tab, rel.card); });
                view.appendChild(runBtn);
            }
        }

        renderQuickTryWidget(view);
    }

    function renderQuickTryWidget(parent) {
        const card = document.createElement("div");
        card.className = "uc-card mt-4 uc-quick-try";
        card.innerHTML = '<h4 class="font-mono text-xs font-bold tracking-widest text-cyan-300 mb-2">QUICK TRY (100% LOCAL, IN-BROWSER)</h4>' +
            '<input type="text" id="uc-quick-input" class="uc-input mt-1" value="Attack at dawn — UC!" placeholder="Type text to transform…" />' +
            '<div class="flex flex-wrap gap-2 mt-3">' +
            '<button type="button" class="uc-btn-sec" data-qt="rot13">ROT13</button>' +
            '<button type="button" class="uc-btn-sec" data-qt="caesar3">CAESAR +3</button>' +
            '<button type="button" class="uc-btn-sec" data-qt="b64">BASE64</button>' +
            '<button type="button" class="uc-btn-sec" data-qt="xor">XOR 0x55</button>' +
            '<button type="button" class="uc-btn-sec" data-qt="sha">SHA-256</button>' +
            "</div>" +
            '<pre id="uc-quick-out" class="uc-pre mt-3">Pick an operation above to transform the text locally.</pre>';
        parent.appendChild(card);
        card.querySelectorAll("[data-qt]").forEach(function (b) {
            b.addEventListener("click", async function () {
                const s = $("uc-quick-input").value || "";
                const mode = b.getAttribute("data-qt");
                let out = "";
                try {
                    if (mode === "rot13") out = "ROT13 → " + caesarText(s, 13);
                    else if (mode === "caesar3") out = "Caesar +3 → " + caesarText(s, 3);
                    else if (mode === "b64") out = "Base64 → " + bufToB64(new TextEncoder().encode(s));
                    else if (mode === "xor") out = "XOR with 0x55 (hex) → " + bytesToHex(new Uint8Array(Array.from(new TextEncoder().encode(s)).map(function (x) { return x ^ 0x55; })));
                    else if (mode === "sha") out = "SHA-256 → " + (await webHash("SHA-256", s));
                } catch (e) { out = "Error: " + e.message; }
                $("uc-quick-out").textContent = out;
            });
        });
    }

    function renderXssMiniLab(view) {
        const card = document.createElement("div");
        card.className = "uc-card mt-4 uc-xss-lab";
        card.innerHTML =
            '<h4 class="font-mono text-xs font-bold tracking-widest text-red-300 mb-2">🧪 XSS PAYLOAD ENCODING LAB (RENDERED AS SAFE TEXT ONLY)</h4>' +
            '<p class="text-xs text-slate-400 mb-3">The classic payload below is <strong>never</strong> injected into HTML here — outputs are inserted with <code>textContent</code>. See how context-appropriate encoding neutralizes script execution.</p>' +
            '<input type="text" id="uc-xss-input" class="uc-input font-mono" value=\'&lt;script&gt;alert("UC-XSS")&lt;/script&gt;\' />' +
            '<div class="flex flex-wrap gap-2 mt-3">' +
            '<button type="button" class="uc-btn-sec" id="uc-xss-run">ENCODE / DEFUSE PAYLOAD</button></div>' +
            '<pre id="uc-xss-out" class="uc-pre mt-3">Click ENCODE / DEFUSE PAYLOAD.</pre>' +
            '<div id="uc-xss-safe-echo" class="mt-3 p-3 rounded bg-[#0a0e17] border border-slate-800 font-mono text-xs text-emerald-300"></div>';
        view.appendChild(card);
        function runXss() {
            const raw = $("uc-xss-input").value;
            const htmlEsc = raw.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
            const urlEnc = encodeURIComponent(raw);
            let jsUni = "";
            for (let i = 0; i < raw.length; i++) jsUni += "\\u" + raw.charCodeAt(i).toString(16).padStart(4, "0");
            $("uc-xss-out").textContent =
                "1. HTML entity encoding (safe for HTML text nodes):\n   " + htmlEsc + "\n\n" +
                "2. URL / percent encoding (safe for query parameters):\n   " + urlEnc + "\n\n" +
                "3. JavaScript unicode escape (safe for JS string literals):\n   " + jsUni + "\n\n" +
                "CSP defense-in-depth: Content-Security-Policy with script-src 'self' (no 'unsafe-inline'), Trusted Types, and HttpOnly cookies to limit XSS impact.";
            $("uc-xss-safe-echo").textContent = "Safe textContent echo (DOM contains zero injected elements): " + raw;
            return { htmlEsc: htmlEsc, urlEnc: urlEnc, jsUni: jsUni };
        }
        $("uc-xss-run").addEventListener("click", runXss);
        runXss();
    }

    function hexDumpStringBytes(b) {
        return buildHexDump(b);
    }

    function extractStringsBytes(b) {
        const out = [];
        let cur = "";
        for (let i = 0; i < b.length; i++) {
            const c = b[i];
            if (c >= 32 && c < 127) cur += String.fromCharCode(c);
            else { if (cur.length >= 4) out.push(cur); cur = ""; }
        }
        if (cur.length >= 4) out.push(cur);
        return out.length ? out.join("\n") : "(no printable strings of length 4+ found)";
    }

    function detectMagicTextLabel(in1) {
        const clean = String(in1 || "").toUpperCase().replace(/[^0-9A-F]/g, "");
        const map = [
            ["FFD8FF", "JPEG image"], ["89504E470D0A1A0A", "PNG image"],
            ["474946383961", "GIF image"], ["474946383761", "GIF image"],
            ["504B0304", "ZIP archive / DOCX / APK / JAR"], ["7F454C46", "ELF executable (Linux)"],
            ["4D5A", "PE / DOS executable (Windows)"], ["25504446", "PDF document"],
            ["494433", "MP3 audio"], ["FFFB", "MP3 audio"], ["FFF3", "MP3 audio"],
            ["0000001C66747970", "MP4 video"], ["52494646", "RIFF container (WAV audio / WEBP image / AVI)"],
            ["CAFEBABE", "Java class file"], ["1F8B", "GZIP archive"], ["424D", "BMP image"],
            ["4F676753", "OGG audio"], ["D0CF11E0", "OLE2 / old Office document"], ["3C3F786D6C", "XML document"]
        ];
        for (let i = 0; i < map.length; i++) if (clean.startsWith(map[i][0])) return map[i][1];
        const extra = detectMagicFromBytes(hexSliceSafe(clean));
        if (extra.matches.length) return extra.matches[0].name;
        return "Unknown signature — not in the common magic-byte table. First 8 bytes: " + (clean.length >= 16 ? clean.slice(0, 16) : clean + " (too short)");
    }

    function hexSliceSafe(h) {
        const even = h.length % 2 ? h.slice(0, -1) : h;
        const out = new Uint8Array(even.length / 2);
        for (let i = 0; i < out.length; i++) out[i] = parseInt(even.slice(i * 2, i * 2 + 2), 16);
        return out;
    }

    function computeToolJS(toolId, in1, in2) {
        const s1 = in1 == null ? "" : String(in1);
        const s2 = in2 == null ? "" : String(in2);
        switch (toolId) {
            case "hexview":
                return hexDumpStringBytes(new TextEncoder().encode(s1));
            case "magicbytes":
                return detectMagicTextLabel(s1);
            case "entropy":
                return shannonTextReport(s1);
            case "bindiff": {
                const x = new TextEncoder().encode(s1);
                const y = new TextEncoder().encode(s2);
                const n = Math.min(x.length, y.length);
                let diff = 0;
                const lines = ["Lengths: " + x.length + " vs " + y.length];
                for (let i = 0; i < n; i++) {
                    if (x[i] !== y[i]) {
                        diff++;
                        if (diff <= 16) lines.push("byte[" + i + "] 0x" + x[i].toString(16).padStart(2, "0").toUpperCase() + " vs 0x" + y[i].toString(16).padStart(2, "0").toUpperCase());
                    }
                }
                if (x.length !== y.length) diff += Math.abs(x.length - y.length);
                const maxLen = Math.max(x.length, y.length);
                const pct = maxLen === 0 ? 0 : (diff * 100.0 / maxLen);
                lines.push("", diff + " differing byte(s) — similarity " + Math.max(0, 100 - pct).toFixed(1) + "%");
                return lines.join("\n");
            }
            case "strings":
                return extractStringsBytes(new TextEncoder().encode(s1));
            case "bitflip": {
                const b = new TextEncoder().encode(s1);
                if (!b.length) return "Empty input.";
                let bi = 0, bit = 7;
                if (s2) {
                    const parts = s2.split(":");
                    bi = parseInt(parts[0], 10); bit = parseInt(parts[1], 10);
                    if (isNaN(bi)) bi = 0;
                    if (isNaN(bit)) bit = 7;
                }
                bi = Math.min(Math.max(bi, 0), b.length - 1);
                bit = Math.min(Math.max(bit, 0), 7);
                b[bi] = b[bi] ^ (1 << bit);
                return "Flipped bit " + bit + " of byte " + bi + ":\n" + new TextDecoder().decode(b) + "\n\nOriginal: " + s1 + "\n\n(One bit. Whole meaning changes — that is why integrity checks exist.)";
            }
            case "avalanche": {
                if (!s1) return "Empty input.";
                const last = s1.charCodeAt(s1.length - 1);
                const mod = s1.slice(0, -1) + String.fromCharCode(last === 0x7f ? 0x7e : last + 1);
                const h1 = sha256HexSync(s1), h2 = sha256HexSync(mod);
                let diff = 0;
                for (let i = 0; i < h1.length; i += 2) diff += popcount8(parseInt(h1.slice(i, i + 2), 16) ^ parseInt(h2.slice(i, i + 2), 16));
                return 'SHA-256("' + s1 + '")        = ' + h1 + '\nSHA-256("' + mod + '") = ' + h2 + "\n\nDifferent bits: " + diff + " / 256 (" + Math.round(diff * 100.0 / 256) + "%)\n\nThe avalanche effect guarantees ~50% of bits change for a single flipped input bit.";
            }
            case "bigo": {
                const n = s1.toLowerCase();
                if (n.indexOf("binary search") >= 0 || n.indexOf("bst") >= 0 || n.indexOf("balanced tree") >= 0) return "O(log n)";
                if (n.indexOf("bubble") >= 0 || n.indexOf("insertion") >= 0 || n.indexOf("selection") >= 0) return "O(n²) — nested loops over every pair";
                if (n.indexOf("merge") >= 0 || n.indexOf("quick") >= 0 || n.indexOf("heap sort") >= 0) return "O(n log n) — divide and conquer";
                if (n.indexOf("dijkstra") >= 0 || n.indexOf("bellman") >= 0 || n.indexOf("shortest") >= 0) return "O((V+E) log V) — graph shortest paths";
                if (n.indexOf("dfs") >= 0 || n.indexOf("bfs") >= 0 || n.indexOf("traversal") >= 0) return "O(V+E) — visit every vertex and edge once";
                if (n.indexOf("hash table") >= 0 || n.indexOf("hashmap") >= 0 || n.indexOf("lookup") >= 0) return "O(1) average — direct index into buckets";
                if (n.indexOf("dynamic") >= 0 || n.indexOf("dp") >= 0) return "O(n²) typical — subproblem table";
                if (n.indexOf("bloom") >= 0) return "O(k) — k hash functions, constant space";
                if (n.indexOf("merkle") >= 0) return "O(log n) — hash path from leaf to root";
                if (n.indexOf("sort") >= 0) return "O(n log n) for good sorts; O(n²) for naive ones";
                if (n.indexOf("array") >= 0 || n.indexOf("access") >= 0) return "O(1) access, O(n) search";
                if (n.indexOf("linked") >= 0) return "O(1) head insert, O(n) index access";
                return "Unknown algorithm — try: binary search, bubble sort, merge sort, hash table, dijkstra, bfs, bloom filter, merkle tree, dynamic programming, sorting.";
            }
            case "pktview": {
                const h = s1.toUpperCase().replace(/[^0-9A-F]/g, "");
                if (h.length < 48) return "Packet too short — need at least the 14-byte Ethernet header + IPv4 header (48 hex chars).";
                const fmtMac = function (m) { return m.slice(0, 2) + ":" + m.slice(2, 4) + ":" + m.slice(4, 6) + ":" + m.slice(6, 8) + ":" + m.slice(8, 10) + ":" + m.slice(10, 12); };
                const ipv4 = function (x) { return parseInt(x.slice(0, 2), 16) + "." + parseInt(x.slice(2, 4), 16) + "." + parseInt(x.slice(4, 6), 16) + "." + parseInt(x.slice(6, 8), 16); };
                const dst = h.slice(0, 12), src = h.slice(12, 24), type = h.slice(24, 28);
                const out = ["ETHERNET", "  DST MAC: " + fmtMac(dst), "  SRC MAC: " + fmtMac(src), "  TYPE: 0x" + type + (type === "0800" ? " (IPv4)" : type === "86DD" ? " (IPv6)" : " (other)"), ""];
                const ip = 28;
                if (h.length >= ip + 40) {
                    const ver = parseInt(h.slice(ip, ip + 1), 16);
                    const ihl = parseInt(h.slice(ip + 1, ip + 2), 16) * 4;
                    const protoHex = h.slice(ip + 18, ip + 20);
                    const pn = protoHex === "01" ? "ICMP" : protoHex === "06" ? "TCP" : protoHex === "11" ? "UDP" : "unknown";
                    out.push("IPV4", "  VERSION: " + ver + "  IHL: " + ihl + " bytes", "  PROTOCOL: 0x" + protoHex + " (" + pn + ")", "  SRC: " + ipv4(h.slice(ip + 24, ip + 32)) + "  DST: " + ipv4(h.slice(ip + 32, ip + 40)), "");
                    const tp = ip + ihl;
                    if (protoHex === "06" && h.length >= tp + 20) out.push("TCP", "  SPORT: " + parseInt(h.slice(tp, tp + 4), 16) + "  DPORT: " + parseInt(h.slice(tp + 4, tp + 8), 16));
                    else if (protoHex === "11" && h.length >= tp + 8) out.push("UDP", "  SPORT: " + parseInt(h.slice(tp, tp + 4), 16) + "  DPORT: " + parseInt(h.slice(tp + 4, tp + 8), 16));
                }
                return out.join("\n");
            }
            case "jwt": {
                const parts = s1.trim().split(".");
                if (parts.length < 3) return "Not a JWT — expected header.payload.signature (3 dot-separated base64url parts).";
                const out = [];
                let headerObj = null;
                for (let i = 0; i < 2; i++) {
                    try {
                        const txt = new TextDecoder().decode(b64ToBytes(parts[i]));
                        let formatted = txt;
                        try { const obj = JSON.parse(txt); if (i === 0) headerObj = obj; formatted = JSON.stringify(obj, null, 2); } catch (e) { /* raw text ok */ }
                        out.push((i === 0 ? "HEADER:" : "PAYLOAD:") + "\n" + formatted + "\n");
                    } catch (e) { out.push((i === 0 ? "HEADER: <invalid base64url>" : "PAYLOAD: <invalid base64url>") + "\n"); }
                }
                const sig = parts[2].length > 24 ? parts[2].slice(0, 24) + "... (verify server-side with the key, never trust client claims)" : parts[2];
                out.push("SIGNATURE: " + (sig || "(empty — alg=none token)") + "\n");
                if (headerObj && String(headerObj.alg || "").toLowerCase() === "none") out.push("⚠ SECURITY ALERT: alg=\"none\" — unsigned JWT! An attacker can forge roles/claims. Never accept alg=none on a server.");
                else out.push("NOTE: Decoding is NOT verification — anyone can edit payload JSON. Servers must verify the HMAC/RSA/ECDSA signature with a fixed allowed algorithm (prevent alg confusion!).");
                return out.join("\n");
            }
            default:
                return "Unknown tool.";
        }
    }

    const miniFileState = { bytes: null, name: "" };

    function renderMiniToolView(moduleKey, toolId, name) {
        const d = ucData();
        const view = $("uc-hub-view");
        view.innerHTML = "";
        miniFileState.bytes = null;
        miniFileState.name = "";

        view.appendChild(backToModuleButton(moduleKey));
        const card = document.createElement("div");
        card.className = "uc-card mt-3 uc-mini-tool";
        card.innerHTML =
            '<h3 class="text-lg font-bold text-cyan-300 font-mono">🛠️ ' + escapeHtml(name || toolId) + '</h3>' +
            '<p class="text-xs text-slate-400 mt-1">' + escapeHtml((d.toolPrompts && d.toolPrompts[toolId]) || "Enter input and run.") + "</p>" +
            '<label for="mini-in1" class="uc-label mt-3">INPUT</label>' +
            '<textarea id="mini-in1" rows="3" class="uc-input font-mono text-xs"></textarea>' +
            (toolNeedsSecondJs(toolId) ?
                '<label for="mini-in2" class="uc-label mt-3">' + escapeHtml(String((d.toolParamPrompt && d.toolParamPrompt[toolId]) || "param").toUpperCase()) + '</label>' +
                '<input id="mini-in2" type="text" class="uc-input font-mono text-xs" />' : "") +
            '<div class="flex flex-wrap items-center gap-2 mt-3">' +
            '<button type="button" id="mini-run" class="uc-btn">RUN TOOL</button>' +
            '<button type="button" id="mini-sample" class="uc-btn-ghost">LOAD SAMPLE</button>' +
            '<label class="uc-btn-ghost cursor-pointer" style="display:inline-flex;align-items:center">LOAD BINARY FILE INTO TOOL<input type="file" id="mini-file" class="hidden" /></label>' +
            '<span id="mini-file-name" class="font-mono text-xs text-slate-400"></span>' +
            "</div>" +
            '<pre id="mini-out" class="uc-pre mt-3"></pre>';
        view.appendChild(card);

        function fillSamples() {
            $("mini-in1").value = (d.toolSample1 && d.toolSample1[toolId]) || "";
            const second = $("mini-in2");
            if (second) second.value = (d.toolSample2 && d.toolSample2[toolId]) || "";
            miniFileState.bytes = null;
            $("mini-file-name").textContent = "";
        }
        fillSamples();

        function run() {
            try {
                const in1 = $("mini-in1").value;
                const in2 = $("mini-in2") ? $("mini-in2").value : "";
                let out;
                if (miniFileState.bytes) {
                    const u8 = miniFileState.bytes;
                    if (toolId === "hexview") out = buildHexDump(u8) + "\n(" + u8.length + " bytes from file: " + miniFileState.name + ")";
                    else if (toolId === "magicbytes") out = formatMagicReport(u8, miniFileState.name);
                    else if (toolId === "entropy") out = shannonTextReportBytes(u8) + "\nSource file: " + miniFileState.name;
                    else if (toolId === "strings") out = extractStringsBytes(u8);
                    else if (toolId === "bitflip") {
                        if (!u8.length) out = "Empty file.";
                        else {
                            const parts = (in2 || "0:7").split(":");
                            const bi = Math.min(u8.length - 1, Math.max(0, parseInt(parts[0], 10) || 0));
                            const bit = Math.min(7, Math.max(0, parseInt(parts[1], 10) || 0));
                            const mod = new Uint8Array(u8); mod[bi] ^= (1 << bit);
                            out = "Flipped bit " + bit + " of byte " + bi + " in file " + miniFileState.name + ":\nOriginal byte: 0x" + u8[bi].toString(16).padStart(2, "0") + " → New byte: 0x" + mod[bi].toString(16).padStart(2, "0") + "\n\n" + buildHexDump(mod.slice(Math.max(0, bi - 16), bi + 16));
                        }
                    } else if (toolId === "bindiff") out = computeBinaryDiffBytes(u8, new TextEncoder().encode(in2)).text + "\n(Compared file bytes A against INPUT 2 text bytes B — or clear the file to compare two text boxes)";
                    else out = computeToolJS(toolId, in1, in2);
                } else out = computeToolJS(toolId, in1, in2);
                $("mini-out").textContent = out || "(no output)";
                return out;
            } catch (err) {
                $("mini-out").textContent = "Tool error: " + (err.message || String(err));
                return $("mini-out").textContent;
            }
        }
        miniFileState.run = run;
        $("mini-run").addEventListener("click", run);
        $("mini-sample").addEventListener("click", function () { fillSamples(); run(); });
        $("mini-file").addEventListener("change", async function (e) {
            const f = e.target.files && e.target.files[0];
            if (!f) return;
            miniFileState.bytes = new Uint8Array(await f.arrayBuffer());
            miniFileState.name = f.name;
            $("mini-file-name").textContent = f.name + " (" + miniFileState.bytes.length + " B)";
            if (toolId === "hexview" || toolId === "strings" || toolId === "entropy" || toolId === "magicbytes") $("mini-in1").value = "[" + f.name + " binary file loaded — " + miniFileState.bytes.length + " bytes]";
            run();
        });
        run();
    }

    function toolNeedsSecondJs(toolId) {
        return toolId === "bindiff" || toolId === "bitflip";
    }

    function shannonTextReportBytes(u8) {
        if (!u8.length) return "Empty input — nothing to measure.";
        const e = shannonEntropyBytes(u8);
        const seen = new Uint8Array(256);
        let distinct = 0;
        for (let i = 0; i < u8.length; i++) if (!seen[u8[i]]) { seen[u8[i]] = 1; distinct++; }
        const verdict = e < 2 ? "LOW entropy — highly compressible, likely text or structured data."
            : e < 5 ? "MODERATE entropy — mixed content."
            : "HIGH entropy — looks random: ciphertext, compressed or encrypted data.";
        return "Input: " + u8.length + " bytes, " + distinct + " distinct byte values\nShannon entropy: " + e.toFixed(4) + " bits/byte (max 8)\n" + verdict;
    }

    function renderSnippetLibView(moduleKey, libId, name) {
        const d = ucData();
        const view = $("uc-hub-view");
        view.innerHTML = "";
        view.appendChild(backToModuleButton(moduleKey, "⬅ BACK TO UC-DEVELOPER"));
        const h = document.createElement("h3");
        h.className = "text-xl font-bold text-purple-300 font-mono mt-3";
        h.textContent = "📋 " + (name || libId);
        view.appendChild(h);
        const list = (d.snippets && d.snippets[libId]) || [];
        const note = document.createElement("p");
        note.className = "text-xs text-slate-400 mt-2";
        note.textContent = "Python stdlib / JDK local examples plus HTTP client samples from UC-DEVELOPER. Public /encrypt & /decrypt use {data, key} and require no X-API-KEY (an extra header is ignored there); authenticated endpoints require your own valid API/session token via X-API-KEY — never the server's API_SECRET.";
        view.appendChild(note);
        list.forEach(function (pair) {
            const card = document.createElement("div");
            card.className = "uc-card mt-3 uc-snippet-card";
            const h4 = document.createElement("h4");
            h4.className = "font-mono text-xs font-bold text-purple-300 mb-2";
            h4.textContent = pair[0];
            const ta = document.createElement("textarea");
            ta.readOnly = true;
            ta.className = "uc-input font-mono text-xs uc-code";
            ta.rows = Math.min(14, Math.max(4, pair[1].split("\n").length));
            ta.value = pair[1];
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "uc-btn mt-2";
            btn.textContent = "📋 COPY";
            btn.addEventListener("click", function () { copyText(pair[1], btn); });
            card.appendChild(h4);
            card.appendChild(ta);
            card.appendChild(btn);
            view.appendChild(card);
        });
    }

    function renderApiKeysView(moduleKey) {
        const view = $("uc-hub-view");
        view.innerHTML = "";
        view.appendChild(backToModuleButton(moduleKey, "⬅ BACK TO UC-DEVELOPER"));

        const h = document.createElement("h3");
        h.className = "text-xl font-bold text-blue-300 font-mono mt-3";
        h.textContent = "🔑 API KEY MANAGEMENT";
        view.appendChild(h);

        const card = document.createElement("div");
        card.className = "uc-card mt-3 uc-apikey-card";
        card.innerHTML =
            '<h4 class="font-mono text-xs font-bold tracking-widest text-blue-300 mb-3">SESSION CREDENTIALS</h4>' +
            '<p class="text-xs text-slate-400 mb-2">Only <strong>your own logged-in session token</strong> is shown below (masked by default). Server-side <code>API_SECRET</code> keys are never shipped to browser code.</p>' +
            '<div class="p-3 rounded bg-[#0a0e17] border border-slate-800 font-mono text-xs break-all text-slate-200" id="uc-apikey-token">X-API-KEY: ••••••••••••••••••••</div>' +
            '<div class="flex flex-wrap gap-2 mt-3">' +
            '<button type="button" id="uc-apikey-toggle" class="uc-btn-ghost">SHOW TOKEN</button>' +
            '<button type="button" id="uc-apikey-copy" class="uc-btn">📋 COPY TOKEN</button>' +
            "</div>" +
            '<p class="text-xs text-slate-400 mt-3 font-mono">Gateway base (Python): ' + escapeHtml(CORE) + "<br>Node gateway: " + escapeHtml(GATEWAY) + "</p>" +
            '<div class="mt-3 flex flex-wrap items-center gap-2">' +
            '<button type="button" id="uc-apikey-test" class="uc-btn-sec">TEST PUBLIC /ENCRYPT ENDPOINT</button>' +
            "</div>" +
            '<p id="uc-apikey-status" class="mt-2 font-mono text-xs text-slate-400"></p>';
        view.appendChild(card);

        const token = currentToken || "(no active session token — sign in to obtain your X-API-KEY)";
        let shown = false;
        const maskToken = function () { return token.length <= 6 ? "••••••" : token.slice(0, 4) + "•".repeat(Math.min(24, token.length - 4)) + token.slice(-4); };
        function updateTok() {
            $("uc-apikey-token").textContent = "X-API-KEY: " + (shown ? token : (currentToken ? maskToken() : token));
            $("uc-apikey-toggle").textContent = shown ? "HIDE TOKEN" : "SHOW TOKEN";
        }
        updateTok();
        $("uc-apikey-toggle").addEventListener("click", function () { shown = !shown; updateTok(); });
        $("uc-apikey-copy").addEventListener("click", function () { copyText(currentToken || "", $("uc-apikey-copy")); });
        $("uc-apikey-test").addEventListener("click", async function () {
            setPlainStatus($("uc-apikey-status"), "Calling public POST /encrypt on Python backend…", "info");
            const r = await postJson(CORE, "/encrypt", { data: "Hello UC-Suite", key: "secret" }, 60000);
            if (r.ok) {
                const j = parseBody(r.body);
                setPlainStatus($("uc-apikey-status"), "✓ Public /encrypt reachable (HTTP 200, " + r.ms + " ms) — response has \"result\" only, no secret leakage: " + (j && j.result ? String(j.result).slice(0, 48) + "…" : r.body.slice(0, 80)), "ok");
            } else {
                setPlainStatus($("uc-apikey-status"), "Could not reach production API from here (HTTP " + r.status + "). " + (r.status === 0 ? "Network/CORS/timeout." : r.body.slice(0, 160)), "error");
            }
        });

        const tips = document.createElement("div");
        tips.className = "uc-card mt-4";
        tips.innerHTML = '<h4 class="font-mono text-xs font-bold tracking-widest text-amber-300 mb-3">BEST PRACTICES</h4>';
        [
            "Send the key in the X-API-KEY header on every authenticated call.",
            "Rotate keys periodically; never commit them to source control.",
            "Scope keys to the least privilege your integration needs.",
            "Use the Snippets tab for ready-made clients in Python, Java and curl."
        ].forEach(function (t) {
            const p = document.createElement("p");
            p.className = "text-xs text-slate-300 mb-1.5";
            p.textContent = "• " + t;
            tips.appendChild(p);
        });
        view.appendChild(tips);
    }

    function renderAttackLabView(moduleKey, parts, it) {
        const attackId = parts[1] || "freq";
        const view = $("uc-hub-view");
        view.innerHTML = "";
        view.appendChild(backToModuleButton(moduleKey));

        const card = document.createElement("div");
        card.className = "uc-card mt-3 uc-attack-card";
        card.innerHTML =
            '<h3 class="text-xl font-bold text-red-400 font-mono">👹 ' + escapeHtml(it.name || "Attack Lab") + ' — Interactive Attack Lab</h3>' +
            '<pre class="uc-pre mt-3">count[letter] for ciphertext\norder = sort(count, desc)\nmap order[i] -&gt; ETAOINHSRDLU[i]\n// Combined with exhaustive 25-key Caesar search + englishness scoring</pre>' +
            '<label for="uc-freq-lab-input" class="uc-label mt-3">CIPHERTEXT INPUT</label>' +
            '<input type="text" id="uc-freq-lab-input" class="uc-input font-mono" value="WKH HDUWK LV WKH RQOB SODQHW ZLWK FKRFRDWH" />' +
            '<div class="flex flex-wrap gap-2 mt-3">' +
            '<button type="button" id="uc-freq-lab-run" class="uc-btn">🚀 RUN ATTACK</button>' +
            '<button type="button" id="uc-freq-lab-goto" class="uc-btn-ghost">OPEN FULL CRYPTANALYSIS LAB ↗</button>' +
            "</div>" +
            '<div id="uc-freq-lab-bars" class="mt-4 space-y-1"></div>' +
            '<pre id="uc-freq-lab-out" class="uc-pre mt-3">Attack output will appear here.</pre>';
        view.appendChild(card);

        function run() {
            const cipher = $("uc-freq-lab-input").value || "";
            const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
            const counts = {};
            let total = 0;
            letters.split("").forEach(function (l) { counts[l] = 0; });
            for (let i = 0; i < cipher.length; i++) {
                const c = cipher[i].toUpperCase();
                if (c >= "A" && c <= "Z") { counts[c]++; total++; }
            }
            const order = letters.split("").sort(function (a, b) { return counts[b] - counts[a]; });
            const topOrder = order.slice(0, 12).filter(function (l) { return counts[l] > 0; });
            const max = Math.max(1, ...letters.split("").map(function (l) { return counts[l]; }));
            $("uc-freq-lab-bars").innerHTML = letters.split("").map(function (l) {
                const pct = total ? ((counts[l] / total) * 100) : 0;
                return '<div class="flex items-center gap-2 font-mono text-[11px]"><span class="w-4 text-slate-400">' + l + '</span><div class="flex-1 h-2 bg-[#060a12] rounded overflow-hidden"><div class="h-full bg-red-500/70" style="width:' + Math.round(counts[l] / max * 100) + '%"></div></div><span class="w-16 text-right text-slate-400">' + pct.toFixed(1) + '%</span></div>';
            }).join("");
            const bf = ucBruteForce(cipher);
            const top5 = bf.candidates.slice().sort(function (a, b) { return b.score - a.score; }).slice(0, 5);
            $("uc-freq-lab-out").textContent =
                "STEP 1 — LETTER FREQUENCY (English reference order: E T A O I N S H R D L U)\n" +
                "Observed sorted order: " + order.join(" ") + "\n" +
                "Suggested mapping (most frequent ciphertext letters → ETAOINHSRDLU): " +
                topOrder.map(function (l, i) { return l + "→" + ("ETAOINSHRDLU"[i] || "?"); }).join(", ") + "\n" +
                "Total letters: " + total + " · distinct letters: " + new Set(cipher.toUpperCase().match(/[A-Z]/g) || []).size + "\n\n" +
                "STEP 2 — EXHAUSTIVE 25-SHIFT SEARCH (Englishness scoring)\n" +
                top5.map(function (c, i) { return (i + 1) + ". shift " + c.key + " (score " + c.score + "): " + c.text; }).join("\n") +
                "\n\n🎯 BEST GUESS (shift " + bf.bestKey + "): " + bf.best;
            return bf;
        }
        $("uc-freq-lab-run").addEventListener("click", run);
        $("uc-freq-lab-goto").addEventListener("click", function () { goLabTab("cryptanalysis-lab", "card-bruteforce"); });
        run();
    }

    /* ── UC-BLOCKCHAIN interactive simulation ── */
    function randomHexUpper(byteLen) {
        return bytesToHex(ucRandBytes(byteLen)).toUpperCase();
    }

    async function bcCreateWallet(name) {
        const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
        const pubJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
        const id = bcState.wallets.length + 1;
        const wallet = {
            id: id,
            name: (name || ("Wallet #" + id)).trim() || ("Wallet #" + id),
            address: "0x" + randomHexUpper(8),
            balance: 100,
            keyPair: kp,
            pubJwk: pubJwk
        };
        bcState.wallets.push(wallet);
        if (!bcState.blocks.length) await bcAddBlock("Genesis block — UC-BLOCKCHAIN network initialized");
        renderBlockchainHub();
        return wallet;
    }

    async function bcSignData(walletIndex, dataStr) {
        const w = bcState.wallets[walletIndex != null ? walletIndex : bcState.wallets.length - 1];
        if (!w) throw new Error("Create a wallet first — wallets hold ECDSA P-256 keys.");
        const payload = w.address + ":" + String(dataStr == null ? "" : dataStr);
        const sigBuf = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, w.keyPair.privateKey, new TextEncoder().encode(payload));
        const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, w.keyPair.publicKey, sigBuf, new TextEncoder().encode(payload));
        const bad = new Uint8Array(sigBuf);
        bad[0] ^= 1;
        const rejectTamper = !(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, w.keyPair.publicKey, bad, new TextEncoder().encode(payload)));
        const res = { wallet: w.name, address: w.address, payload: payload, sigHex: bytesToHex(sigBuf), verified: ok, tamperedRejected: rejectTamper, pubJwk: w.pubJwk };
        bcState.lastSig = res;
        return res;
    }

    async function bcAddBlock(dataStr) {
        const diffInput = $("bc-difficulty");
        const diff = Math.max(1, Math.min(4, parseInt(diffInput ? diffInput.value : "2", 10) || 2));
        const index = bcState.blocks.length;
        const prevHash = index === 0 ? "0".repeat(64) : bcState.blocks[index - 1].hash;
        const ts = Date.now();
        const payload = (dataStr && dataStr.trim()) ? dataStr : ("Block #" + index + " payload");
        const prefix = "0".repeat(diff);
        const start = performance.now();
        let nonce = 1, hash = "";
        while (nonce < 300000) {
            hash = sha256HexSync(index + "|" + prevHash + "|" + payload + "|" + ts + "|" + nonce);
            if (hash.indexOf(prefix) === 0) break;
            nonce++;
        }
        const block = { index: index, prevHash: prevHash, data: payload, ts: ts, nonce: nonce, hash: hash, difficulty: diff, hashMs: Math.max(0, Math.round(performance.now() - start)) };
        bcState.blocks.push(block);
        return block;
    }

    function bcVerifyChain() {
        let valid = true;
        const reasons = [];
        const diff = bcState.blocks.length ? (bcState.blocks[bcState.blocks.length - 1].difficulty || 2) : 2;
        const prefix = "0".repeat(diff);
        for (let i = 0; i < bcState.blocks.length; i++) {
            const b = bcState.blocks[i];
            const expectedPrev = i === 0 ? "0".repeat(64) : bcState.blocks[i - 1].hash;
            const recomputed = sha256HexSync(b.index + "|" + b.prevHash + "|" + b.data + "|" + b.ts + "|" + b.nonce);
            if (b.prevHash !== expectedPrev) { valid = false; reasons.push("Block #" + b.index + " prevHash link broken"); }
            if (b.hash !== recomputed) { valid = false; reasons.push("Block #" + b.index + " hash mismatch (data modified after mining!)"); }
            if (b.hash.indexOf(prefix) !== 0) { valid = false; reasons.push("Block #" + b.index + " proof-of-work difficulty not met"); }
        }
        return { valid: valid, reasons: reasons };
    }

    function bcComputeMerkle(leavesText) {
        const parts = String(leavesText || "").split(/[\n,]+/).map(function (s) { return s.trim(); }).filter(Boolean);
        if (!parts.length) return { root: "", rounds: 0, leaves: 0, levels: [] };
        let level = parts.map(function (p) { return sha256HexSync(p); });
        const levels = [level.slice()];
        let rounds = 0;
        while (level.length > 1) {
            const next = [];
            for (let i = 0; i < level.length; i += 2) {
                const l = level[i];
                const r = (i + 1 < level.length) ? level[i + 1] : l;
                next.push(sha256HexSync(l + r));
            }
            level = next;
            levels.push(level.slice());
            rounds++;
        }
        return { root: level[0], rounds: rounds, leaves: parts.length, levels: levels };
    }

    function renderBlockchainHub() {
        const view = $("uc-hub-view");
        view.innerHTML = "";
        view.appendChild(backToModuleButton(hubState.lastModuleKey || "labs", "⬅ BACK TO " + ((getModuleMeta(hubState.lastModuleKey || "labs") || {}).title || "UC-LABS")));

        const intro = document.createElement("div");
        intro.className = "uc-card mt-3";
        intro.innerHTML =
            '<h3 class="uc-card-title">⛓️ UC-BLOCKCHAIN — Proof-of-Work, Wallets, Merkle Trees & Smart Contracts</h3>' +
            '<p class="text-sm text-slate-400 mt-1">Runs entirely in your browser. Wallets generate real Web Crypto ECDSA P-256 keypairs, blocks are mined with SHA-256 proof-of-work, chain integrity is recomputed on every action, and contracts track live call counters.</p>' +
            '<p id="bc-action-status" class="mt-2 font-mono text-xs text-cyan-300">Ready — create a wallet or mine a block.</p>';
        view.appendChild(intro);

        const grid = document.createElement("div");
        grid.className = "grid grid-cols-1 lg:grid-cols-2 gap-4";
        view.appendChild(grid);

        const bcVal = bcVerifyChain();

        const keepDiff = bcState.preferredDiff || (bcState.blocks.length ? (bcState.blocks[bcState.blocks.length - 1].difficulty || 2) : 2);
        bcState.preferredDiff = keepDiff;
        const cCons = document.createElement("div");
        cCons.className = "uc-card";
        cCons.innerHTML =
            '<h4 class="font-mono text-sm font-bold text-emerald-300 mb-2">🧠 CONSENSUS</h4>' +
            '<label for="bc-difficulty" class="uc-label">PROOF-OF-WORK DIFFICULTY (leading hex zeros)</label>' +
            '<select id="bc-difficulty" class="uc-input">' +
            '<option value="1">1 — instant (0x0…)</option>' +
            '<option value="2">2 — desktop default (~256 tries)</option>' +
            '<option value="3">3 — medium (~4,096 tries)</option>' +
            '<option value="4">4 — harder (~65,536 tries)</option>' +
            "</select>" +
            '<p class="text-xs text-slate-300 mt-3 font-mono">Chain height: ' + bcState.blocks.length + " blocks<br>Longest valid PoW chain wins · avg block hash ms: " +
            (bcState.blocks.length ? (bcState.blocks.reduce(function (a, b) { return a + (b.hashMs || 0); }, 0) / bcState.blocks.length).toFixed(1) : "0") +
            "<br>Validation rule check: " + (bcVal.valid ? "PASS ✓" : "FAILED ✖") + (bcVal.reasons.length ? " (" + escapeHtml(bcVal.reasons[0]) + ")" : "") + "</p>" +
            '<div id="bc-consensus" class="mt-2 text-xs text-slate-400 font-mono">Consensus target: hash starts with ' + "0".repeat(keepDiff) + "</div>";
        grid.appendChild(cCons);
        cCons.querySelector("#bc-difficulty").value = String(keepDiff);
        cCons.querySelector("#bc-difficulty").addEventListener("change", function () {
            bcState.preferredDiff = parseInt(this.value, 10) || 2;
            renderBlockchainHub();
        });

        const cWal = document.createElement("div");
        cWal.className = "uc-card";
        cWal.innerHTML =
            '<h4 class="font-mono text-sm font-bold text-blue-300 mb-2">👛 WALLETS (ECDSA P-256)</h4>' +
            '<div class="flex flex-wrap gap-2">' +
            '<input id="bc-wallet-name" type="text" class="uc-input flex-1" style="min-width:120px" placeholder="Wallet name (e.g. Alice)" value="Alice" />' +
            '<button type="button" id="bc-wallet-btn" class="uc-btn">CREATE WALLET</button></div>' +
            '<div id="bc-wallets" class="mt-3 space-y-2"></div>' +
            '<label for="bc-sig-in" class="uc-label mt-3">MESSAGE FOR SELECTED/LAST WALLET TO SIGN</label>' +
            '<div class="flex gap-2 flex-wrap mt-1">' +
            '<input id="bc-sig-in" type="text" class="uc-input font-mono flex-1" style="min-width:140px" value="pay 10 UC to Bob" />' +
            '<button type="button" id="bc-sign-btn" class="uc-btn-sec">✍ SIGN &amp; VERIFY</button></div>' +
            '<pre id="bc-sig-out" class="uc-pre mt-2 text-[11px]">' + (bcState.lastSig
                ? (escapeHtml("Wallet: " + bcState.lastSig.wallet + " (" + bcState.lastSig.address + ")\nPayload: " + bcState.lastSig.payload + "\nSignature: " + bcState.lastSig.sigHex + "\nSignature verified: " + bcState.lastSig.verified + " · tampered sig rejected: " + bcState.lastSig.tamperedRejected))
                : "No signature yet — create a wallet then click SIGN &amp; VERIFY.") + "</pre>";
        grid.appendChild(cWal);

        const walBox = cWal.querySelector("#bc-wallets");
        if (!bcState.wallets.length) {
            walBox.innerHTML = '<p class="text-xs text-slate-500 font-mono">No wallets yet — click CREATE WALLET. Each gets an ECDSA P-256 keypair, 0x address and 100 UC starting balance.</p>';
        } else {
            bcState.wallets.forEach(function (w, idx) {
                const d = document.createElement("div");
                d.className = "p-2.5 rounded bg-[#0a0e17] border border-slate-800 text-xs font-mono";
                d.innerHTML = '<span class="text-cyan-300 font-bold">' + escapeHtml(w.name) + '</span> · balance <span class="text-emerald-300">' + w.balance + '</span> UC · <span class="text-slate-300">' + escapeHtml(w.address) + '</span>' +
                    '<div class="text-[10px] text-slate-500 break-all mt-0.5">pub x: ' + escapeHtml(String(w.pubJwk.x || "").slice(0, 24)) + "…</div>";
                const b = document.createElement("button");
                b.type = "button";
                b.className = "uc-btn-ghost mt-1";
                b.style.fontSize = "10px";
                b.textContent = "SIGN WITH " + w.name.toUpperCase();
                b.addEventListener("click", async function () {
                    const r = await bcSignData(idx, $("bc-sig-in").value);
                    renderBlockchainHub();
                    $("bc-action-status").textContent = "Signed & verified with " + r.wallet + " — verified=" + r.verified + ", tampered signature rejected=" + r.tamperedRejected;
                });
                d.appendChild(b);
                walBox.appendChild(d);
            });
        }

        const cChain = document.createElement("div");
        cChain.className = "uc-card lg:col-span-2";
        cChain.innerHTML =
            '<div class="flex items-center justify-between flex-wrap gap-2 mb-2">' +
            '<h4 id="bc-chain-title" class="font-mono text-sm font-bold ' + (bcVal.valid ? "text-emerald-300" : "text-red-400") + '">🔗 HASH CHAIN (valid: ' + bcVal.valid + ')</h4>' +
            '<span class="uc-tag ' + (bcVal.valid ? "" : "uc-tag-red") + '">' + (bcVal.valid ? "CHAIN INTEGRITY: valid: true" : "CHAIN INTEGRITY: valid: false — TAMPERED") + "</span></div>" +
            '<div id="bc-chain" class="space-y-2">' +
            '<p class="font-mono text-xs ' + (bcVal.valid ? "text-emerald-400" : "text-red-400") + '">Chain verification result: valid: ' + bcVal.valid + (bcVal.reasons.length ? " — " + escapeHtml(bcVal.reasons.join("; ")) : "") + "</p>" +
            "</div>" +
            '<label for="bc-data" class="uc-label mt-3">BLOCK DATA</label>' +
            '<input id="bc-data" type="text" class="uc-input font-mono" value="Alice pays Bob 5 UC" />' +
            '<div class="flex flex-wrap gap-2 mt-3">' +
            '<button type="button" id="bc-mine-btn" class="uc-btn">⛏ MINE BLOCK</button>' +
            '<button type="button" id="bc-tamper-btn" class="uc-btn-sec">✂ TAMPER BLOCK 1</button>' +
            '<button type="button" id="bc-reset-btn" class="uc-btn-ghost">RESET CHAIN</button>' +
            "</div>" +
            '<div class="mt-4 pt-3 border-t border-slate-800">' +
            '<h5 class="font-mono text-xs font-bold text-amber-300 mb-2">🌿 MERKLE TREE (pairwise SHA-256, odd leaf duplicated, rounds counted)</h5>' +
            '<input id="bc-leaves" type="text" class="uc-input font-mono" value="tx1,tx2,tx3,tx4,tx5" />' +
            '<button type="button" id="bc-merkle-btn" class="uc-btn-sec mt-2">BUILD MERKLE TREE</button>' +
            '<pre id="bc-merkle-out" class="uc-pre mt-2">Enter comma-separated transactions and click BUILD MERKLE TREE.</pre>' +
            "</div>";
        grid.appendChild(cChain);

        const chainList = cChain.querySelector("#bc-chain");
        bcState.blocks.slice().reverse().forEach(function (b) {
            const recomputed = sha256HexSync(b.index + "|" + b.prevHash + "|" + b.data + "|" + b.ts + "|" + b.nonce);
            const broken = recomputed !== b.hash;
            const div = document.createElement("div");
            div.className = "p-3 rounded-lg border font-mono text-xs " + (broken ? "border-red-500/70 bg-red-950/20" : "border-slate-800 bg-[#0a0e17]");
            div.innerHTML =
                '<div class="font-bold ' + (broken ? "text-red-400" : "text-emerald-300") + '">BLOCK #' + b.index + (broken ? "  ⚠ MODIFIED AFTER MINING" : "  ✓ VALID POW") + ' <span class="text-slate-400 font-normal">nonce=' + b.nonce + " · ts=" + b.ts + "</span></div>" +
                '<div class="text-slate-300 mt-1 break-words">data: ' + escapeHtml(b.data) + "</div>" +
                '<div class="text-slate-500 break-all">prevHash: ' + b.prevHash + "</div>" +
                '<div class="break-all ' + (broken ? "text-red-300" : "text-cyan-300") + '">hash:     ' + b.hash + "</div>";
            chainList.appendChild(div);
        });

        const cCon = document.createElement("div");
        cCon.className = "uc-card lg:col-span-2";
        cCon.innerHTML =
            '<h4 class="font-mono text-sm font-bold text-purple-300 mb-2">📜 SMART CONTRACTS (deterministic simulated state + call counter)</h4>' +
            '<div class="grid grid-cols-1 md:grid-cols-3 gap-2">' +
            '<input id="bc-contract-name" type="text" class="uc-input font-mono" value="VaultToken" placeholder="Contract name" />' +
            '<input id="bc-contract-code" type="text" class="uc-input font-mono md:col-span-2" value="totalSupply += 10; balances[caller] += 10;" placeholder="Contract code / logic description" />' +
            "</div>" +
            '<button type="button" id="bc-contract-btn" class="uc-btn mt-2">DEPLOY CONTRACT</button>' +
            '<div id="bc-contracts" class="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3"></div>';
        grid.appendChild(cCon);
        const conBox = cCon.querySelector("#bc-contracts");
        if (!bcState.contracts.length) conBox.innerHTML = '<p class="text-xs text-slate-500 font-mono">No contracts deployed yet.</p>';
        bcState.contracts.forEach(function (ct, idx) {
            const box = document.createElement("div");
            box.className = "p-3 rounded-lg border border-slate-800 bg-[#0a0e17] font-mono text-xs";
            box.innerHTML = '<div class="text-purple-300 font-bold">' + escapeHtml(ct.name) + " (" + ct.calls + " calls)</div>" +
                '<div class="text-slate-400 mt-1 break-words">code: ' + escapeHtml(ct.code) + "</div>" +
                '<div class="text-emerald-300 mt-1">address: ' + escapeHtml(ct.address) + " · calls: " + ct.calls + "</div>";
            const callBtn = document.createElement("button");
            callBtn.type = "button";
            callBtn.className = "uc-btn-sec mt-2 bc-contract-call";
            callBtn.textContent = "CALL CONTRACT";
            callBtn.addEventListener("click", function () {
                ct.calls += 1;
                renderBlockchainHub();
                $("bc-action-status").textContent = "Executed " + ct.name + "() — call count is now " + ct.calls;
            });
            box.appendChild(callBtn);
            conBox.appendChild(box);
        });

        cWal.querySelector("#bc-wallet-btn").addEventListener("click", async function () {
            const w = await bcCreateWallet($("bc-wallet-name").value);
            $("bc-action-status").textContent = "Created wallet " + w.name + " (" + w.address + ") with 100 UC balance and ECDSA P-256 keypair.";
        });
        cWal.querySelector("#bc-sign-btn").addEventListener("click", async function () {
            if (!bcState.wallets.length) await bcCreateWallet("Alice");
            const r = await bcSignData(bcState.wallets.length - 1, $("bc-sig-in").value);
            renderBlockchainHub();
            $("bc-action-status").textContent = "Signed with " + r.wallet + ": verified=" + r.verified + " · flipped-byte signature rejected=" + r.tamperedRejected;
        });
        cChain.querySelector("#bc-mine-btn").addEventListener("click", async function () {
            if (!bcState.blocks.length) await bcAddBlock("Genesis block — UC-BLOCKCHAIN network initialized");
            const b = await bcAddBlock($("bc-data").value);
            renderBlockchainHub();
            $("bc-action-status").textContent = "Mined block #" + b.index + " hash=" + b.hash.slice(0, 20) + "… nonce=" + b.nonce + " in " + b.hashMs + " ms.";
        });
        cChain.querySelector("#bc-tamper-btn").addEventListener("click", function () {
            if (bcState.blocks.length < 2) {
                $("bc-action-status").textContent = "Mine at least 2 blocks first so tampering breaks a hash link.";
                return;
            }
            bcState.blocks[1].data = bcState.blocks[1].data + " [TAMPERED BY ATTACKER]";
            renderBlockchainHub();
            $("bc-action-status").textContent = "Tampered with block #1 data without re-mining — chain verification now reports valid: false.";
        });
        cChain.querySelector("#bc-reset-btn").addEventListener("click", function () {
            bcState.blocks = [];
            bcVerifyChain();
            renderBlockchainHub();
            $("bc-action-status").textContent = "Chain reset to empty state. Click MINE BLOCK to create the genesis block.";
        });
        cChain.querySelector("#bc-merkle-btn").addEventListener("click", function () {
            const m = bcComputeMerkle($("bc-leaves").value);
            $("bc-merkle-out").textContent =
                "Leaves: " + m.leaves + " · Tree levels (height): " + m.rounds + " round(s)\nMerkle Root (64 hex):\n" + m.root +
                "\n\n" + m.levels.map(function (lvl, i) { return "Level " + i + " (" + lvl.length + " hashes): " + lvl.map(function (h) { return h.slice(0, 12) + "…"; }).join("  "); }).join("\n");
        });
        cCon.querySelector("#bc-contract-btn").addEventListener("click", function () {
            const name = ($("bc-contract-name").value || "Contract").trim();
            const code = ($("bc-contract-code").value || "return 1;").trim();
            bcState.contracts.push({ name: name, code: code, calls: 0, address: "0x" + randomHexUpper(8) });
            renderBlockchainHub();
            $("bc-action-status").textContent = "Deployed smart contract " + name + " (0 gas fees on simulated chain).";
        });
    }

    function initPart4aWiring() {
        document.querySelectorAll(".uc-map-hub-btn[data-hub-key]").forEach(function (btn) {
            btn.addEventListener("click", function () {
                if (!workspaceActive) setView("workspace");
                switchWsTab("labs");
                switchLabPanel("uc-modules");
                openUcHub(btn.getAttribute("data-hub-key"));
            });
        });
        const origSwitch = switchLabPanel;
        void origSwitch;
        document.querySelectorAll('.labs-nav-btn[data-lab="uc-modules"]').forEach(function (btn) {
            btn.addEventListener("click", function () {
                if (!$("uc-hub-view").children.length) openUcHub(hubState.key || "labs");
            });
        });
    }

    /* ─────────────────────────────────────────────
       4g. Steganography Lab — 100% browser-local
       ───────────────────────────────────────────── */
    const lsbState = { cover: null, stego: null, extractOverride: null, lastMessage: null };
    const peState = { bytes: new Uint8Array(0), label: "", downloadBytes: null };
    const idiffState = { a: null, b: null, fileA: null, fileB: null };
    const metaState = { bytes: null, name: "", lastParsed: null };
    const audioState = { cover: null, stego: null, lastExtractExact: false };

    function downloadBlob(data, filename, mime) {
        const blob = data instanceof Blob ? data : new Blob([data], { type: mime || "application/octet-stream" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename || "download.bin";
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { try { document.body.removeChild(a); URL.revokeObjectURL(url); } catch (e) { /* ignore */ } }, 1500);
    }

    function dataUrlToBytes(dataUrl) {
        const idx = dataUrl.indexOf(",");
        return b64ToBytes(dataUrl.slice(idx + 1));
    }

    function putImageDataOnCanvas(canvasId, imgData) {
        const c = $(canvasId);
        c.width = imgData.width;
        c.height = imgData.height;
        const ctx = c.getContext("2d");
        ctx.clearRect(0, 0, c.width, c.height);
        ctx.putImageData(imgData, 0, 0);
    }

    function cloneImageData(img) {
        return new ImageData(new Uint8ClampedArray(img.data), img.width, img.height);
    }

    function makeSampleCoverImageData(width, height) {
        const w = width || 320, h = height || 240;
        const c = document.createElement("canvas");
        c.width = w; c.height = h;
        const ctx = c.getContext("2d");
        const grad = ctx.createLinearGradient(0, 0, w, h);
        grad.addColorStop(0, "#134e4a");
        grad.addColorStop(0.5, "#1d4ed8");
        grad.addColorStop(1, "#6d28d9");
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
        for (let i = 0; i < 14; i++) {
            ctx.fillStyle = "hsla(" + ((i * 37) % 360) + ", 75%, " + (35 + (i % 5) * 8) + "%, 0.75)";
            ctx.beginPath();
            ctx.arc(24 + ((i * 53) % (w - 40)), 20 + ((i * 41) % (h - 40)), 14 + (i % 6) * 6, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.fillStyle = "rgba(255,255,255,0.85)";
        ctx.font = "bold 18px monospace";
        ctx.fillText("UC-LABS CARRIER", 22, 32);
        ctx.font = "12px monospace";
        ctx.fillText("LSB Steganography Cover " + w + "x" + h, 22, h - 20);
        return ctx.getImageData(0, 0, w, h);
    }

    function blobToImageData(blob) {
        return createImageBitmap(blob).then(function (bmp) {
            const c = document.createElement("canvas");
            c.width = bmp.width;
            c.height = bmp.height;
            const ctx = c.getContext("2d");
            ctx.drawImage(bmp, 0, 0);
            const id = ctx.getImageData(0, 0, bmp.width, bmp.height);
            bmp.close();
            return id;
        });
    }

    function imageDataToPngBytes(imgData) {
        const c = document.createElement("canvas");
        c.width = imgData.width;
        c.height = imgData.height;
        c.getContext("2d").putImageData(imgData, 0, 0);
        return dataUrlToBytes(c.toDataURL("image/png"));
    }

    function lsbCapacityBytes(w, h) {
        return Math.max(0, Math.floor((w * h * 3 - 32) / 8));
    }

    function embedLsbInImageData(srcImg, messageBytes) {
        if (messageBytes.length > lsbCapacityBytes(srcImg.width, srcImg.height)) {
            throw new Error("Message too large: " + messageBytes.length + " B exceeds LSB capacity " + lsbCapacityBytes(srcImg.width, srcImg.height) + " B for this image.");
        }
        const out = cloneImageData(srcImg);
        const d = out.data;
        const frame = new Uint8Array(4 + messageBytes.length);
        new DataView(frame.buffer).setUint32(0, messageBytes.length, false);
        frame.set(messageBytes, 4);
        const totalBits = frame.length * 8;
        let bitIdx = 0;
        outer: for (let p = 0; p < srcImg.width * srcImg.height; p++) {
            for (let ch = 0; ch < 3; ch++) {
                if (bitIdx >= totalBits) break outer;
                const idx = p * 4 + ch;
                const byte = frame[bitIdx >>> 3];
                const bit = (byte >>> (7 - (bitIdx & 7))) & 1;
                d[idx] = (d[idx] & 0xfe) | bit;
                bitIdx++;
            }
        }
        return out;
    }

    function extractLsbFromImageData(img) {
        const d = img.data;
        const maxBits = img.width * img.height * 3;
        const cap = lsbCapacityBytes(img.width, img.height);
        function readBits(startBit, count) {
            const bytes = new Uint8Array(count >>> 3);
            for (let b = 0; b < count; b++) {
                const chPos = startBit + b;
                const pixel = Math.floor(chPos / 3);
                const ch = chPos % 3;
                const bit = d[pixel * 4 + ch] & 1;
                if (bit) bytes[b >>> 3] |= (1 << (7 - (b & 7)));
            }
            return bytes;
        }
        if (maxBits < 32) throw new Error("Image too small to hold an LSB header.");
        const header = readBits(0, 32);
        const len = new DataView(header.buffer).getUint32(0, false);
        if (len < 1 || len > cap || 32 + len * 8 > maxBits) {
            throw new Error("No valid UC LSB payload header (decoded length " + len + " B exceeds capacity " + cap + " B). Re-saving PNG as JPEG or taking screenshots destroys LSB bits.");
        }
        const payload = readBits(32, len * 8);
        const text = new TextDecoder("utf-8", { fatal: true }).decode(payload);
        return { message: text, bytes: payload };
    }

    function computeImagePsnr(a, b) {
        const n = Math.min(a.data.length, b.data.length);
        let mseSum = 0, changedChannels = 0, changedPixels = 0;
        for (let p = 0; p < n; p += 4) {
            let pixChanged = false;
            for (let ch = 0; ch < 3; ch++) {
                const diff = a.data[p + ch] - b.data[p + ch];
                mseSum += diff * diff;
                if (diff !== 0) { changedChannels++; pixChanged = true; }
            }
            if (pixChanged) changedPixels++;
        }
        const mse = mseSum / ((n / 4) * 3);
        const psnr = mse === 0 ? Infinity : 10 * Math.log10(255 * 255 / mse);
        return { mse: mse, psnr: psnr, changedPixels: changedPixels, changedChannels: changedChannels };
    }

    function buildBitPlaneImageData(img) {
        const out = new ImageData(img.width, img.height);
        for (let p = 0; p < img.width * img.height; p++) {
            for (let ch = 0; ch < 3; ch++) out.data[p * 4 + ch] = (img.data[p * 4 + ch] & 1) ? 255 : 0;
            out.data[p * 4 + 3] = 255;
        }
        return out;
    }

    function runLsbExtractNow() {
        const src = lsbState.extractOverride || lsbState.stego;
        if (!src) {
            $("lsb-extracted").value = "";
            setPlainStatus($("lsb-status"), "No stego image available yet — click EMBED LSB, upload a stego PNG in STEGO IMAGE, or load sample cover.", "error");
            return { ok: false };
        }
        try {
            const r = extractLsbFromImageData(src);
            lsbState.lastMessage = r.message;
            $("lsb-extracted").value = r.message;
            setPlainStatus($("lsb-status"), "✓ Extracted " + r.bytes.length + " bytes from " + (lsbState.extractOverride ? "uploaded stego file" : "embedded stego canvas") + " via RGB LSB channel.", "ok");
            return { ok: true, message: r.message };
        } catch (err) {
            $("lsb-extracted").value = "";
            setPlainStatus($("lsb-status"), err.message || String(err), "error");
            return { ok: false, error: err.message };
        }
    }

    async function scanPayloadBytes(u8, label) {
        peState.bytes = u8;
        peState.label = label || "buffer";
        let trailer = null;
        let trailerSource = "";
        const iendPat = [0x49, 0x45, 0x4e, 0x44];
        for (let i = u8.length - 4; i >= 4; i--) {
            if (u8[i] === iendPat[0] && u8[i + 1] === iendPat[1] && u8[i + 2] === iendPat[2] && u8[i + 3] === iendPat[3] &&
                u8[i - 4] === 0 && u8[i - 3] === 0 && u8[i - 2] === 0 && u8[i - 1] === 0) {
                const endOff = i + 8;
                if (endOff <= u8.length && u8.length - endOff > 0) { trailer = u8.subarray(endOff); trailerSource = "PNG IEND chunk end (offset " + endOff + ")"; }
                break;
            }
        }
        if (!trailer) {
            for (let i = u8.length - 2; i >= 0; i--) {
                if (u8[i] === 0xff && u8[i + 1] === 0xd9) {
                    if (u8.length - (i + 2) > 0) { trailer = u8.subarray(i + 2); trailerSource = "JPEG EOI marker FF D9 (offset " + (i + 2) + ")"; }
                    break;
                }
            }
        }

        const runs = [];
        let cur = "";
        for (let i = 0; i < u8.length; i++) {
            const c = u8[i];
            if (c >= 32 && c < 127) cur += String.fromCharCode(c);
            else { if (cur.length >= 4) runs.push(cur); cur = ""; }
        }
        if (cur.length >= 4) runs.push(cur);

        let lsbMsg = null, lsbBytes = null;
        const ent = shannonEntropyBytes(u8);
        let isPng = u8.length >= 8 && u8[0] === 0x89 && u8[1] === 0x50;
        let isJpeg = u8.length >= 3 && u8[0] === 0xff && u8[1] === 0xd8;

        if (isPng || isJpeg) {
            try {
                const img = await blobToImageData(new Blob([u8]));
                const c = $("pe-preview-canvas");
                c.width = img.width; c.height = img.height;
                c.getContext("2d").putImageData(img, 0, 0);
                toggleHidden($("pe-preview-box"), false);
                try {
                    const ext = extractLsbFromImageData(img);
                    lsbMsg = ext.message;
                    lsbBytes = ext.bytes;
                } catch (lsbErr) { lsbMsg = null; }
            } catch (e) {
                toggleHidden($("pe-preview-box"), true);
            }
        } else {
            toggleHidden($("pe-preview-box"), true);
        }

        const hexPreview = buildHexDump(u8.slice(0, 128));
        const lines = [
            "FILE: " + peState.label + " · size " + u8.length.toLocaleString() + " bytes",
            "Shannon entropy: " + ent.toFixed(4) + " bits/byte",
            "Magic: " + (detectMagicTextLabel(bytesToHex(u8.slice(0, 32))) || "unknown"),
            ""
        ];
        if (lsbMsg !== null) {
            lines.push("🎯 LSB PAYLOAD FOUND IN IMAGE PIXELS:");
            lines.push("  \"" + lsbMsg + "\" (" + lsbBytes.length + " bytes)");
            lines.push("");
        } else if (isPng || isJpeg) {
            lines.push("LSB scan: no valid UC LSB header found in pixel LSBs (expected for ordinary images).");
            lines.push("");
        }
        if (trailer && trailer.length) {
            const printable = bytesToAsciiSafe(trailer);
            lines.push("⚠ APPENDED TRAILER DATA AFTER IMAGE END MARKER (" + trailerSource + "):");
            lines.push("  Trailer size: " + trailer.length + " bytes · preview: " + printable.slice(0, 300).replace(/\n/g, "\\n"));
            lines.push("  Trailer hex (first 64 B): " + bytesToHex(trailer.subarray(0, 64)));
            lines.push("");
        } else {
            lines.push("No bytes appended after image IEND / EOI end marker (0 trailing bytes).");
            lines.push("");
        }
        lines.push("PRINTABLE ASCII STRINGS (length ≥ 4): " + runs.length + " found" + (runs.length ? " (showing up to 60):" : ""));
        runs.slice(0, 60).forEach(function (s) { lines.push("  • " + (s.length > 140 ? s.slice(0, 140) + "…" : s)); });
        lines.push("", "HEX PREVIEW (first 128 bytes):", hexPreview);
        $("pe-out").textContent = lines.join("\n");

        peState.downloadBytes = lsbBytes || trailer || null;
        $("pe-dl-btn").disabled = !peState.downloadBytes;
        const summary = (lsbMsg !== null ? "LSB secret recovered (" + lsbBytes.length + " B). " : "") + (trailer && trailer.length ? "Appended trailer found (" + trailer.length + " B). " : "") + "Entropy " + ent.toFixed(2) + " bits/B, " + runs.length + " ASCII strings.";
        setPlainStatus($("pe-status"), summary, (lsbMsg !== null || (trailer && trailer.length)) ? "ok" : "info");
        return { lsbMessage: lsbMsg, trailerLength: trailer ? trailer.length : 0, trailerPreview: trailer ? bytesToAsciiSafe(trailer) : "", stringsCount: runs.length, entropy: ent };
    }

    function runImageDiffPair(a, b) {
        if (!a || !b) throw new Error("Load both IMAGE A and IMAGE B (or click SAMPLE PAIR) before diffing.");
        const amp = Math.max(1, parseInt($("idiff-amp").value, 10) || 40);
        const cA = $("idiff-canvas-a"), cB = $("idiff-canvas-b"), cD = $("idiff-canvas-diff");
        putImageDataOnCanvas("idiff-canvas-a", a);
        putImageDataOnCanvas("idiff-canvas-b", b);
        const w = Math.max(a.width, b.width), h = Math.max(a.height, b.height);
        cD.width = w; cD.height = h;
        const ctxD = cD.getContext("2d");
        const out = ctxD.createImageData(w, h);
        let changedPixels = 0, maxDelta = 0, sumSq = 0;
        const overlapW = Math.min(a.width, b.width), overlapH = Math.min(a.height, b.height);
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const o = (y * w + x) * 4;
                let dmax = 0;
                if (x < overlapW && y < overlapH) {
                    const ia = (y * a.width + x) * 4;
                    const ib = (y * b.width + x) * 4;
                    const dr = Math.abs(a.data[ia] - b.data[ib]);
                    const dg = Math.abs(a.data[ia + 1] - b.data[ib + 1]);
                    const db = Math.abs(a.data[ia + 2] - b.data[ib + 2]);
                    dmax = Math.max(dr, dg, db);
                    sumSq += (dr * dr + dg * dg + db * db) / 3;
                } else dmax = 255;
                if (dmax > 0) changedPixels++;
                if (dmax > maxDelta) maxDelta = dmax;
                const s = Math.min(255, dmax * amp);
                out.data[o] = Math.min(255, s * 3);
                out.data[o + 1] = Math.min(255, Math.max(0, s - 30) * 3);
                out.data[o + 2] = s > 10 ? Math.max(0, 120 - s) : 0;
                out.data[o + 3] = 255;
            }
        }
        ctxD.putImageData(out, 0, 0);
        const totalPixels = w * h;
        const mse = sumSq / totalPixels;
        const psnr = mse === 0 ? Infinity : 10 * Math.log10(255 * 255 / mse);
        const pct = (changedPixels * 100) / totalPixels;
        const report =
            "Dimensions: A " + a.width + "×" + a.height + " vs B " + b.width + "×" + b.height + " (diff canvas " + w + "×" + h + ", amplification ×" + amp + ")\n" +
            "Changed pixels: " + changedPixels.toLocaleString() + " / " + totalPixels.toLocaleString() + " (" + pct.toFixed(2) + "%)\n" +
            "Max channel delta: " + maxDelta + " (0–255 scale) · MSE: " + mse.toFixed(3) + " · PSNR: " + (isFinite(psnr) ? psnr.toFixed(2) + " dB" : "∞ dB") + "\n" +
            "Hint: unchanged regions stay black; LSB steganography shows subtle +1/−1 edits in a structured pattern (only visible with amplification).";
        $("idiff-stats").textContent = report;
        setPlainStatus($("idiff-status"), "Diff rendered locally — " + changedPixels + " changed pixels (" + pct.toFixed(2) + "%).", "ok");
        return { changedPixels: changedPixels, pct: pct, maxDelta: maxDelta, width: w, height: h };
    }

    /* ── Metadata parsers (JPEG APPn / EXIF TIFF / PNG chunks) ── */
    const EXIF_TAG_NAMES = {
        0x010e: "ImageDescription", 0x010f: "Make", 0x0110: "Model", 0x0112: "Orientation",
        0x0131: "Software", 0x0132: "DateTime", 0x013b: "Artist", 0x8298: "Copyright",
        0x829a: "ExposureTime", 0x829d: "FNumber", 0x8769: "ExifIFDPointer", 0x8825: "GPSIFDPointer",
        0x8827: "ISOSpeedRatings", 0x9003: "DateTimeOriginal", 0x9004: "DateTimeDigitized",
        0x920a: "FocalLength", 0x927c: "MakerNote", 0xa002: "PixelXDimension", 0xa003: "PixelYDimension",
        0xa434: "LensModel"
    };
    const GPS_TAG_NAMES = {
        0x0000: "GPSVersionID", 0x0001: "GPSLatitudeRef", 0x0002: "GPSLatitude",
        0x0003: "GPSLongitudeRef", 0x0004: "GPSLongitude", 0x0005: "GPSAltitudeRef",
        0x0006: "GPSAltitude", 0x0007: "GPSTimeStamp", 0x001d: "GPSDateStamp"
    };
    const TIFF_TYPE_SIZES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

    function parseTiffExif(u8, tiffStart, fields, gpsValues) {
        const need = function (off, n) {
            if (off < tiffStart || off + n > u8.length) throw new Error("Truncated TIFF structure (offset " + off + ", need " + n + " bytes, file ends at " + u8.length + ").");
        };
        need(tiffStart, 8);
        const order = String.fromCharCode(u8[tiffStart], u8[tiffStart + 1]);
        if (order !== "II" && order !== "MM") throw new Error("Invalid TIFF byte order marker '" + order + "'.");
        const le = order === "II";
        const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
        const magic = dv.getUint16(tiffStart + 2, le);
        if (magic !== 42) throw new Error("Invalid TIFF magic " + magic + " (expected 42).");
        const visited = new Set();

        function readValues(valBytes, type, count) {
            const vdv = new DataView(valBytes.buffer, valBytes.byteOffset, valBytes.byteLength);
            if (type === 2) {
                let s = "";
                for (let i = 0; i < valBytes.length; i++) { const c = valBytes[i]; if (c === 0) break; s += String.fromCharCode(c); }
                return s;
            }
            if (type === 1 || type === 7) return count === 1 ? valBytes[0] : Array.from(valBytes.subarray(0, count));
            const ts = TIFF_TYPE_SIZES[type] || 1;
            const arr = [];
            for (let i = 0; i < count && (i + 1) * ts <= valBytes.length; i++) {
                const o = i * ts;
                if (type === 3) arr.push(vdv.getUint16(o, le));
                else if (type === 4) arr.push(vdv.getUint32(o, le));
                else if (type === 9) arr.push(vdv.getInt32(o, le));
                else if (type === 5 || type === 10) {
                    const n = type === 10 ? vdv.getInt32(o, le) : vdv.getUint32(o, le);
                    const d = type === 10 ? vdv.getInt32(o + 4, le) : vdv.getUint32(o + 4, le);
                    arr.push({ num: n, den: d, val: d ? n / d : 0 });
                }
            }
            return count === 1 && type !== 2 ? (arr[0] !== undefined ? (arr[0] && typeof arr[0] === "object" ? (arr[0].num + "/" + arr[0].den) : arr[0]) : "") : arr.map(function (x) { return x && typeof x === "object" ? x.num + "/" + x.den : x; }).join(", ");
        }

        function readNumbers(valBytes, type, count) {
            const vdv = new DataView(valBytes.buffer, valBytes.byteOffset, valBytes.byteLength);
            const out = [];
            const ts = TIFF_TYPE_SIZES[type] || 1;
            for (let i = 0; i < count && (i + 1) * ts <= valBytes.length; i++) {
                const o = i * ts;
                if (type === 5 || type === 10) {
                    const n = type === 10 ? vdv.getInt32(o, le) : vdv.getUint32(o, le);
                    const d = type === 10 ? vdv.getInt32(o + 4, le) : vdv.getUint32(o + 4, le);
                    out.push(d ? n / d : 0);
                } else if (type === 3) out.push(vdv.getUint16(o, le));
                else if (type === 4) out.push(vdv.getUint32(o, le));
                else out.push(valBytes[o]);
            }
            return out;
        }

        function parseIfd(relOffset, group, depth) {
            if (depth > 3 || visited.has(relOffset)) return;
            visited.add(relOffset);
            need(tiffStart + relOffset, 2);
            const count = dv.getUint16(tiffStart + relOffset, le);
            if (count > 2048) throw new Error("Unreasonable IFD entry count (" + count + ") — malformed TIFF header.");
            need(tiffStart + relOffset + 2, count * 12 + 4);
            const gpsLocal = {};
            for (let i = 0; i < count; i++) {
                const eo = tiffStart + relOffset + 2 + i * 12;
                const tag = dv.getUint16(eo, le);
                const type = dv.getUint16(eo + 2, le);
                const cnt = dv.getUint32(eo + 4, le);
                const ts = TIFF_TYPE_SIZES[type];
                if (!ts || cnt > 1000000) continue;
                const totalBytes = ts * cnt;
                let valBytes;
                if (totalBytes <= 4) {
                    valBytes = u8.subarray(eo + 8, eo + 8 + totalBytes);
                } else {
                    const rel = dv.getUint32(eo + 8, le);
                    const off = tiffStart + rel;
                    need(off, totalBytes);
                    valBytes = u8.subarray(off, off + totalBytes);
                }

                if (tag === 0x8769) {
                    const sub = dv.getUint32(eo + 8, le);
                    parseIfd(sub, "Exif SubIFD", depth + 1);
                    continue;
                }
                if (tag === 0x8825) {
                    const sub = dv.getUint32(eo + 8, le);
                    parseIfd(sub, "GPS IFD", depth + 1);
                    continue;
                }

                if (group === "GPS IFD") {
                    gpsLocal[tag] = readNumbers(valBytes, type, cnt);
                    if (type === 2) gpsLocal[tag + "_str"] = readValues(valBytes, type, cnt);
                }
                const nameMap = group === "GPS IFD" ? GPS_TAG_NAMES : EXIF_TAG_NAMES;
                const name = nameMap[tag] || ("Tag 0x" + tag.toString(16).toUpperCase().padStart(4, "0"));
                const displayVal = (type === 5 || type === 10) ? (function () {
                    const nums = readNumbers(valBytes, type, cnt);
                    if (tag === 0x829a || tag === 0x829d || tag === 0x920a) {
                        const n = valBytes.length >= 8 ? new DataView(valBytes.buffer, valBytes.byteOffset, valBytes.byteLength) : null;
                        if (n) {
                            const num = dvInt(n, 0, le, type === 10), den = dvInt(n, 4, le, type === 10);
                            return tag === 0x829a ? (num + "/" + den + " s") : (num / (den || 1)).toFixed(2) + (tag === 0x920a ? " mm" : " f/");
                        }
                    }
                    return nums.map(function (x) { return Number(x.toFixed ? x.toFixed(4) : x); }).join(", ") + (tag === 0x920a ? " mm" : "");
                })() : String(readValues(valBytes, type, cnt));
                fields.push({ group: group, tag: "0x" + tag.toString(16).toUpperCase().padStart(4, "0"), name: name, value: displayVal });
            }
            const nextRel = dv.getUint32(tiffStart + relOffset + 2 + count * 12, le);
            if (nextRel && group === "IFD0" && depth < 2) parseIfd(nextRel, "IFD0 (next)", depth + 1);

            if (group === "GPS IFD") {
                const latRef = gpsLocal[1 + "_str"] || gpsLocal[0x0001] || "N";
                const lonRef = gpsLocal[3 + "_str"] || gpsLocal[0x0003] || "E";
                const latArr = gpsLocal[0x0002];
                const lonArr = gpsLocal[0x0004];
                function dms(arr) {
                    if (!arr || arr.length < 3) return null;
                    return arr[0] + arr[1] / 60 + arr[2] / 3600;
                }
                const latNum = dms(latArr), lonNum = dms(lonArr);
                if (latNum !== null && lonNum !== null) {
                    const lat = String(latRef).toUpperCase().indexOf("S") === 0 ? -latNum : latNum;
                    const lon = String(lonRef).toUpperCase().indexOf("W") === 0 ? -lonNum : lonNum;
                    gpsValues.lat = lat;
                    gpsValues.lon = lon;
                    gpsValues.dmsText = "Lat " + (latArr.join("°") + "′\" ") + String(latRef) + ", Lon " + (lonArr.join("°") + "′\" ") + String(lonRef);
                }
            }
        }
        const firstIfd = dv.getUint32(tiffStart + 4, le);
        parseIfd(firstIfd, "IFD0", 0);
    }

    function dvInt(vdv, off, le, signed) {
        return signed ? vdv.getInt32(off, le) : vdv.getUint32(off, le);
    }

    function parseImageMetadata(u8) {
        if (!u8 || u8.length < 4) throw new Error("File too short to parse image metadata (< 4 bytes).");
        const fields = [];
        const segments = [];
        const warnings = [];
        const gps = { lat: null, lon: null, dmsText: "" };
        let format = "UNKNOWN", c2pa = false, width = null, height = null;
        const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);

        const isJpeg = u8[0] === 0xff && u8[1] === 0xd8;
        const isPng = u8.length >= 8 && u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4e && u8[3] === 0x47;

        if (isJpeg) {
            format = "JPEG";
            const segNames = { 0xe0: "APP0 (JFIF)", 0xe1: "APP1 (Exif / XMP)", 0xe2: "APP2 (ICC / MPF)", 0xe8: "APP8", 0xeb: "APP11 (JUMBF / C2PA)", 0xed: "APP13 (Photoshop IRB)", 0xfe: "COM (JPEG comment)", 0xdb: "DQT", 0xc0: "SOF0 (Baseline frame)", 0xc2: "SOF2 (Progressive frame)", 0xc4: "DHT", 0xdd: "DRI", 0xda: "SOS (Scan start)" };
            let pos = 2;
            while (pos < u8.length - 1) {
                if (u8[pos] !== 0xff) { pos++; continue; }
                let mPos = pos;
                while (mPos < u8.length && u8[mPos] === 0xff) mPos++;
                if (mPos >= u8.length) break;
                const marker = u8[mPos];
                pos = mPos + 1;
                if (marker === 0x00) continue;
                if (marker === 0xd9) { segments.push("EOI (end of image)"); break; }
                if (marker === 0xda) { segments.push("SOS (entropy-coded scan data follows — JPEG entropy stream skipped for safety)"); break; }
                if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
                if (pos + 2 > u8.length) throw new Error("Truncated JPEG segment header for marker 0xFF" + marker.toString(16).toUpperCase() + ".");
                const segLen = (u8[pos] << 8) | u8[pos + 1];
                if (segLen < 2 || pos + segLen > u8.length) throw new Error("Malformed/truncated JPEG segment 0xFF" + marker.toString(16).toUpperCase() + " (declared length " + segLen + ", available " + (u8.length - pos) + ").");
                const payloadStart = pos + 2;
                const payloadLen = segLen - 2;
                const label = segNames[marker] || ((marker >= 0xe0 && marker <= 0xef) ? ("APP" + (marker - 0xe0)) : ("Marker 0xFF" + marker.toString(16).toUpperCase()));
                segments.push(label + " — " + segLen + " B");

                if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc && payloadLen >= 5) {
                    height = (u8[payloadStart + 1] << 8) | u8[payloadStart + 2];
                    width = (u8[payloadStart + 3] << 8) | u8[payloadStart + 4];
                }
                if (marker === 0xe0 && payloadLen >= 5) {
                    const ident = asciiAt(u8, payloadStart, 5);
                    if (ident === "JFIF") fields.push({ group: "JFIF", tag: "APP0", name: "JFIF Identifier", value: "JFIF " + (u8[payloadStart + 5] || 0) + "." + (u8[payloadStart + 6] || 0) });
                }
                if (marker === 0xe1 && payloadLen >= 6 && u8[payloadStart] === 0x45 && u8[payloadStart + 1] === 0x78 && u8[payloadStart + 2] === 0x69 && u8[payloadStart + 3] === 0x66 && u8[payloadStart + 4] === 0 && u8[payloadStart + 5] === 0) {
                    parseTiffExif(u8, payloadStart + 6, fields, gps);
                }
                if (marker === 0xeb || containsAscii(u8.subarray(payloadStart, payloadStart + Math.min(payloadLen, 512)), "c2pa") || containsAscii(u8.subarray(payloadStart, payloadStart + Math.min(payloadLen, 512)), "jumb")) {
                    if (marker === 0xe1 && asciiAt(u8, payloadStart, 16).indexOf("http://ns.adobe.com") === 0) {
                        fields.push({ group: "XMP", tag: "XMP", name: "XMP Packet", value: asciiAt(u8, payloadStart, Math.min(payloadLen, 200)) + "…" });
                    } else {
                        c2pa = true;
                        warnings.push("C2PA / JUMBF provenance manifest block detected — content credentials signed manifest is embedded.");
                    }
                }
                pos += segLen;
            }
        } else if (isPng) {
            format = "PNG";
            if (u8.length < 8 || u8[4] !== 0x0d || u8[5] !== 0x0a) throw new Error("Invalid PNG signature.");
            let pos = 8, chunkCount = 0;
            const chunkTypes = [];
            while (pos + 8 <= u8.length) {
                const len = dv.getUint32(pos, false);
                if (pos + 12 + len > u8.length) throw new Error("Truncated PNG chunk '" + asciiAt(u8, pos + 4, 4) + "' (declared " + len + " bytes, " + (u8.length - pos - 12) + " available).");
                const type = asciiAt(u8, pos + 4, 4);
                const dataOff = pos + 8;
                chunkCount++;
                chunkTypes.push(type);
                if (type === "IHDR" && len >= 13) {
                    width = dv.getUint32(dataOff, false);
                    height = dv.getUint32(dataOff + 4, false);
                    fields.push({ group: "PNG IHDR", tag: "IHDR", name: "Dimensions / Depth / ColorType", value: width + "×" + height + " px, bitDepth=" + u8[dataOff + 8] + ", colorType=" + u8[dataOff + 9] });
                } else if (type === "tEXt") {
                    let z = 0;
                    while (z < len && u8[dataOff + z] !== 0) z++;
                    const key = asciiAt(u8, dataOff, z);
                    let val = "";
                    for (let i = dataOff + z + 1; i < dataOff + len; i++) val += String.fromCharCode(u8[i]);
                    fields.push({ group: "PNG tEXt", tag: key || "(keyword)", name: key || "tEXt", value: val });
                } else if (type === "iTXt") {
                    let z = 0;
                    while (z < len && u8[dataOff + z] !== 0) z++;
                    const key = asciiAt(u8, dataOff, z);
                    const compFlag = u8[dataOff + z + 1];
                    let p2 = dataOff + z + 3;
                    while (p2 < dataOff + len && u8[p2] !== 0) p2++;
                    p2++;
                    while (p2 < dataOff + len && u8[p2] !== 0) p2++;
                    p2++;
                    let val = "";
                    if (compFlag === 0 && p2 <= dataOff + len) val = new TextDecoder("utf-8").decode(u8.subarray(p2, dataOff + len));
                    else val = "(zlib-compressed iTXt chunk — " + (dataOff + len - p2) + " compressed bytes)";
                    fields.push({ group: "PNG iTXt", tag: key || "(iTXt)", name: key || "iTXt", value: val });
                } else if (type === "eXIf") {
                    parseTiffExif(u8, dataOff, fields, gps);
                }
                segments.push(type + " (" + len + " B)");
                pos += 12 + len;
                if (type === "IEND") break;
            }
            fields.push({ group: "PNG STRUCTURE", tag: "#chunks", name: "Chunk Count", value: String(chunkCount) });
            const summaryChunks = chunkTypes.slice(0, 24).join(", ") + (chunkTypes.length > 24 ? " …" : "");
            fields.push({ group: "PNG STRUCTURE", tag: "types", name: "Chunk Sequence", value: summaryChunks });
            if (containsAscii(u8, "c2pa") || containsAscii(u8, "jumb")) { c2pa = true; warnings.push("C2PA / JUMBF provenance data detected in PNG container."); }
        } else {
            throw new Error("Unsupported format for metadata viewer (not a JPEG or PNG file). Recognized magic: JPEG FF D8 or PNG 89 50 4E 47. Use Payload Extractor / Magic Bytes for arbitrary files.");
        }

        if (gps.lat !== null && gps.lon !== null) warnings.push("⚠ PRIVACY LEAK: Exact GPS location embedded — shared original images can pinpoint home, workplace or travel locations.");
        const makes = fields.filter(function (f) { return f.name === "Make" || f.name === "Model" || f.name === "Software" || f.name === "Artist" || f.name === "DateTime" || f.name === "DateTimeOriginal"; });
        if (makes.length) warnings.push("Device / software / timestamp metadata present (" + makes.length + " identifying fields) — reveals camera model and capture history.");

        const summary = {
            format: format, width: width, height: height, fieldCount: fields.length,
            gps: gps, warnings: warnings, c2pa: c2pa, segmentCount: segments.length
        };
        return { format: format, width: width, height: height, fields: fields, segments: segments, gps: gps, warnings: warnings, c2pa: c2pa, summary: summary };
    }

    function renderMetadataResult(res) {
        metaState.lastParsed = res;
        const tags = [];
        tags.push('<span class="uc-tag uc-tag-blue">' + res.format + (res.width ? " " + res.width + "×" + res.height : "") + "</span>");
        tags.push('<span class="uc-tag ' + (res.fields.length ? "uc-tag-amber" : "") + '">' + res.fields.length + " METADATA FIELDS</span>");
        if (res.gps.lat !== null) tags.push('<span class="uc-tag uc-tag-red">GPS: ' + res.gps.lat.toFixed(6) + ", " + res.gps.lon.toFixed(6) + "</span>");
        if (res.c2pa) tags.push('<span class="uc-tag uc-tag-blue">C2PA PROVENANCE DETECTED</span>');
        if (!res.warnings.length) tags.push('<span class="uc-tag">NO OBVIOUS PRIVACY FLAGS — metadata-clean export</span>');
        $("meta-summary").innerHTML = tags.join("") +
            (res.warnings.length ? '<div class="w-full mt-2 space-y-1">' + res.warnings.map(function (w) { return '<p class="text-xs font-mono text-amber-300">' + escapeHtml(w) + "</p>"; }).join("") + "</div>" : "");

        const lines = ["IMAGE METADATA REPORT — " + metaState.name, "Format: " + res.format + (res.width ? " (" + res.width + "×" + res.height + ")" : "") + " · segments/chunks parsed: " + res.segments.length, ""];
        if (!res.fields.length) lines.push("No EXIF / tEXt metadata fields found (image is metadata-clean — typical of screenshots or social-media stripped exports).");
        res.fields.forEach(function (f) {
            lines.push("[" + f.group + "] " + f.name + " (" + f.tag + "): " + f.value);
        });
        if (res.gps.lat !== null) {
            lines.push("", "DECODED GPS COORDINATES: lat = " + res.gps.lat.toFixed(6) + "°, lon = " + res.gps.lon.toFixed(6) + "°", "DMS components: " + res.gps.dmsText);
        }
        lines.push("", "CONTAINER SEGMENTS / CHUNKS:");
        res.segments.slice(0, 40).forEach(function (s) { lines.push("  • " + s); });
        if (res.segments.length > 40) lines.push("  … +" + (res.segments.length - 40) + " more");
        $("meta-out").textContent = lines.join("\n");
    }

    /* ── Sample EXIF/TIFF & PNG tEXt builders (CRC32 verified) ── */
    const CRC32_TABLE = (function () {
        const t = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
            t[n] = c >>> 0;
        }
        return t;
    })();

    function crc32Bytes(u8) {
        let c = 0xffffffff;
        for (let i = 0; i < u8.length; i++) c = CRC32_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
        return (c ^ 0xffffffff) >>> 0;
    }

    function u32leBytes(v) {
        const b = new Uint8Array(4);
        new DataView(b.buffer).setUint32(0, v >>> 0, true);
        return b;
    }

    function rationalPairsBytes(pairs) {
        const out = new Uint8Array(pairs.length * 8);
        const dv = new DataView(out.buffer);
        pairs.forEach(function (p, i) {
            dv.setUint32(i * 8, p[0] >>> 0, true);
            dv.setUint32(i * 8 + 4, p[1] >>> 0, true);
        });
        return out;
    }

    function asciiNulBytes(str) {
        const b = new TextEncoder().encode(str);
        const out = new Uint8Array(b.length + 1);
        out.set(b, 0);
        out[b.length] = 0;
        return out;
    }

    function buildSampleExifTiff() {
        const ifd0 = [
            { tag: 0x010f, type: 2, bytes: asciiNulBytes("UC-LABS Imaging") },
            { tag: 0x0110, type: 2, bytes: asciiNulBytes("CyberCam Pro X") },
            { tag: 0x0131, type: 2, bytes: asciiNulBytes("UC-Suite Metadata Lab") },
            { tag: 0x0132, type: 2, bytes: asciiNulBytes("2026:12:29 12:00:00") }
        ];
        const exif = [
            { tag: 0x829a, type: 5, bytes: rationalPairsBytes([[1, 125]]) },
            { tag: 0x829d, type: 5, bytes: rationalPairsBytes([[28, 10]]) },
            { tag: 0x9003, type: 2, bytes: asciiNulBytes("2026:12:29 12:00:00") }
        ];
        const gps = [
            { tag: 0x0001, type: 2, bytes: asciiNulBytes("N") },
            { tag: 0x0002, type: 5, bytes: rationalPairsBytes([[40, 1], [30, 1], [0, 1]]) },
            { tag: 0x0003, type: 2, bytes: asciiNulBytes("W") },
            { tag: 0x0004, type: 5, bytes: rationalPairsBytes([[3, 1], [15, 1], [0, 1]]) },
            { tag: 0x0006, type: 5, bytes: rationalPairsBytes([[35, 1]]) }
        ];
        ifd0.sort(function (a, b) { return a.tag - b.tag; });
        exif.sort(function (a, b) { return a.tag - b.tag; });
        gps.sort(function (a, b) { return a.tag - b.tag; });

        const ifd0Off = 8;
        const ifd0Size = 6 + (ifd0.length + 2) * 12;
        const exifOff = ifd0Off + ifd0Size;
        const exifSize = 6 + exif.length * 12;
        const gpsOff = exifOff + exifSize;
        const gpsSize = 6 + gps.length * 12;
        const tablesEnd = gpsOff + gpsSize;

        const fullIfd0 = ifd0.concat([
            { tag: 0x8769, type: 4, bytes: u32leBytes(exifOff) },
            { tag: 0x8825, type: 4, bytes: u32leBytes(gpsOff) }
        ]).sort(function (a, b) { return a.tag - b.tag; });
        void ifd0Size;

        let dataCursor = tablesEnd % 2 ? tablesEnd + 1 : tablesEnd;
        const allIfds = [
            { off: ifd0Off, list: fullIfd0 },
            { off: exifOff, list: exif },
            { off: gpsOff, list: gps }
        ];
        allIfds.forEach(function (ifd) {
            ifd.list.forEach(function (e) {
                if (e.bytes.length > 4) {
                    e.dataRelOffset = dataCursor;
                    dataCursor += e.bytes.length + (e.bytes.length % 2);
                }
            });
        });

        const total = dataCursor;
        const out = new Uint8Array(total);
        const dv = new DataView(out.buffer);
        out[0] = 0x49; out[1] = 0x49;
        dv.setUint16(2, 42, true);
        dv.setUint32(4, ifd0Off, true);

        allIfds.forEach(function (ifd) {
            const n = ifd.list.length;
            dv.setUint16(ifd.off, n, true);
            ifd.list.forEach(function (e, i) {
                const o = ifd.off + 2 + i * 12;
                dv.setUint16(o, e.tag, true);
                dv.setUint16(o + 2, e.type, true);
                const typeSize = TIFF_TYPE_SIZES[e.type] || 1;
                dv.setUint32(o + 4, e.bytes.length / typeSize, true);
                if (e.bytes.length <= 4) {
                    for (let k = 0; k < 4; k++) out[o + 8 + k] = k < e.bytes.length ? e.bytes[k] : 0;
                } else {
                    dv.setUint32(o + 8, e.dataRelOffset, true);
                    out.set(e.bytes, e.dataRelOffset);
                }
            });
            dv.setUint32(ifd.off + 2 + n * 12, 0, true);
        });
        return out;
    }

    function buildSampleExifJpegBytes() {
        const img = makeSampleCoverImageData(200, 120);
        const c = document.createElement("canvas");
        c.width = 200; c.height = 120;
        c.getContext("2d").putImageData(img, 0, 0);
        const baseJpeg = dataUrlToBytes(c.toDataURL("image/jpeg", 0.85));
        const tiff = buildSampleExifTiff();
        const exifHeader = new Uint8Array([0x45, 0x78, 0x69, 0x66, 0x00, 0x00]);
        const payload = concatBytes([exifHeader, tiff]);
        const segLen = payload.length + 2;
        const app1 = new Uint8Array(4 + payload.length);
        app1[0] = 0xff; app1[1] = 0xe1;
        app1[2] = (segLen >>> 8) & 0xff; app1[3] = segLen & 0xff;
        app1.set(payload, 4);
        const jpegWithApp1 = concatBytes([baseJpeg.subarray(0, 2), app1, baseJpeg.subarray(2)]);
        return jpegWithApp1;
    }

    function buildSamplePngWithTextBytes() {
        const img = makeSampleCoverImageData(120, 80);
        const c = document.createElement("canvas");
        c.width = 120; c.height = 80;
        c.getContext("2d").putImageData(img, 0, 0);
        const png = dataUrlToBytes(c.toDataURL("image/png"));
        const keyword = asciiNulBytes("Author").slice(0, -1);
        const textVal = new TextEncoder().encode("UC-Suite Lab");
        const data = concatBytes([keyword, new Uint8Array([0]), textVal]);
        const typeBytes = new Uint8Array([0x74, 0x45, 0x58, 0x74]);
        const chunk = new Uint8Array(12 + data.length);
        const dv = new DataView(chunk.buffer);
        dv.setUint32(0, data.length, false);
        chunk.set(typeBytes, 4);
        chunk.set(data, 8);
        const crcInput = concatBytes([typeBytes, data]);
        dv.setUint32(8 + data.length, crc32Bytes(crcInput), false);

        let pos = 8, insertAt = -1;
        while (pos + 8 <= png.length) {
            const len = new DataView(png.buffer, png.byteOffset, png.byteLength).getUint32(pos, false);
            if (asciiAt(png, pos + 4, 4) === "IEND") { insertAt = pos; break; }
            pos += 12 + len;
        }
        if (insertAt < 0) insertAt = png.length - 12;
        return concatBytes([png.subarray(0, insertAt), chunk, png.subarray(insertAt)]);
    }

    /* ── WAV PCM16 parser / writer + audio LSB ── */
    function parseWavPcm16(u8) {
        if (u8.length < 44) throw new Error("WAV file too short (< 44 bytes).");
        if (asciiAt(u8, 0, 4) !== "RIFF" || asciiAt(u8, 8, 4) !== "WAVE") throw new Error("Not a RIFF/WAVE file (expected 'RIFF' + 'WAVE' headers).");
        const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
        let pos = 12, fmt = null, dataRange = null;
        while (pos + 8 <= u8.length) {
            const id = asciiAt(u8, pos, 4);
            const sz = dv.getUint32(pos + 4, true);
            const dataStart = pos + 8;
            if (id === "fmt " && sz >= 16 && dataStart + 16 <= u8.length) {
                fmt = {
                    audioFormat: dv.getUint16(dataStart, true),
                    channels: dv.getUint16(dataStart + 2, true),
                    sampleRate: dv.getUint32(dataStart + 4, true),
                    bitsPerSample: dv.getUint16(dataStart + 14, true)
                };
            } else if (id === "data") {
                const avail = u8.length - dataStart;
                dataRange = { start: dataStart, size: Math.min(sz, avail) };
            }
            pos = dataStart + sz + (sz & 1);
        }
        if (!fmt || !dataRange) throw new Error("WAV is missing fmt or data chunk.");
        if (fmt.audioFormat !== 1 || fmt.bitsPerSample !== 16) {
            return { pcm16Native: false, fmt: fmt, rawBytes: u8 };
        }
        const count = Math.floor(dataRange.size / 2);
        const pcm = new Int16Array(count);
        for (let i = 0; i < count; i++) pcm[i] = dv.getInt16(dataRange.start + i * 2, true);
        return { pcm16Native: true, pcm: pcm, sampleRate: fmt.sampleRate, channels: fmt.channels };
    }

    function encodeWavPcm16(pcm, sampleRate, channels) {
        const dataSize = pcm.length * 2;
        const out = new Uint8Array(44 + dataSize);
        const dv = new DataView(out.buffer);
        out.set(new TextEncoder().encode("RIFF"), 0);
        dv.setUint32(4, 36 + dataSize, true);
        out.set(new TextEncoder().encode("WAVE"), 8);
        out.set(new TextEncoder().encode("fmt "), 12);
        dv.setUint32(16, 16, true);
        dv.setUint16(20, 1, true);
        dv.setUint16(22, channels || 1, true);
        dv.setUint32(24, sampleRate, true);
        dv.setUint32(28, sampleRate * (channels || 1) * 2, true);
        dv.setUint16(32, (channels || 1) * 2, true);
        dv.setUint16(34, 16, true);
        out.set(new TextEncoder().encode("data"), 36);
        dv.setUint32(40, dataSize, true);
        for (let i = 0; i < pcm.length; i++) dv.setInt16(44 + i * 2, pcm[i], true);
        return out;
    }

    function makeSampleTonePcm() {
        const sampleRate = 22050, channels = 1;
        const n = Math.floor(sampleRate * 1.2);
        const pcm = new Int16Array(n);
        for (let i = 0; i < n; i++) {
            const t = i / sampleRate;
            const env = Math.min(1, i / 400, (n - i) / 400);
            const v = (Math.sin(2 * Math.PI * 330 * t) * 0.45 + Math.sin(2 * Math.PI * 440 * t) * 0.25) * env;
            pcm[i] = Math.max(-32768, Math.min(32767, Math.round(v * 32767)));
        }
        return { pcm: pcm, sampleRate: sampleRate, channels: channels };
    }

    function embedLsbInAudio(cover, message) {
        const bytes = new TextEncoder().encode(message);
        const totalBytes = 4 + bytes.length;
        const totalBits = totalBytes * 8;
        if (totalBits > cover.pcm.length) {
            throw new Error("Message needs " + totalBits + " sample slots (16 bits per byte = 4-byte header + message), but audio only has " + cover.pcm.length + " samples (" + lsbAudioCapacity(cover.pcm) + " B capacity).");
        }
        const pcm = new Int16Array(cover.pcm.length);
        pcm.set(cover.pcm);
        const frame = new Uint8Array(totalBytes);
        new DataView(frame.buffer).setUint32(0, bytes.length, false);
        frame.set(bytes, 4);
        let changed = 0;
        for (let b = 0; b < totalBits; b++) {
            const bit = (frame[b >>> 3] >>> (7 - (b & 7))) & 1;
            const orig = pcm[b];
            pcm[b] = (orig & 0xfffe) | bit;
            if (pcm[b] !== orig) changed++;
        }
        return { pcm: pcm, sampleRate: cover.sampleRate, channels: cover.channels, changedSamples: changed, embeddedBytes: bytes.length };
    }

    function lsbAudioCapacity(pcm) {
        return Math.max(0, Math.floor((pcm.length - 32) / 8));
    }

    function extractLsbFromAudioPcm(pcm) {
        const totalBits = pcm.length;
        if (totalBits < 32) throw new Error("Audio too short to contain LSB header.");
        function readBits(start, count) {
            const out = new Uint8Array(count >>> 3);
            for (let b = 0; b < count; b++) {
                if ((pcm[start + b] & 1) === 1) out[b >>> 3] |= (1 << (7 - (b & 7)));
            }
            return out;
        }
        const hdr = readBits(0, 32);
        const len = new DataView(hdr.buffer).getUint32(0, false);
        if (len < 1 || 32 + len * 8 > totalBits || len > lsbAudioCapacity(pcm)) {
            throw new Error("No valid UC audio LSB length header (decoded " + len + " B exceeds capacity " + lsbAudioCapacity(pcm) + " B). Upload an unmodified WAV produced by this tool.");
        }
        const bytes = readBits(32, len * 8);
        const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        return { message: text, bytes: bytes };
    }

    function drawAudioCanvas(pcm, refPcm, label) {
        const c = $("aud-canvas");
        const ctx = c.getContext("2d");
        const w = c.width, h = c.height;
        ctx.fillStyle = "#060a12";
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = "#1e293b";
        ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
        const step = Math.max(1, Math.floor(pcm.length / w));
        ctx.strokeStyle = "#34d399";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        for (let x = 0; x < w; x++) {
            const idx = Math.min(pcm.length - 1, x * step);
            const y = h / 2 - (pcm[idx] / 32768) * (h / 2 - 8);
            if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
        if (refPcm) {
            ctx.fillStyle = "rgba(248,113,113,0.55)";
            const changedStep = Math.max(1, Math.floor(pcm.length / 1500));
            for (let i = 0; i < Math.min(pcm.length, refPcm.length); i += changedStep) {
                if (pcm[i] !== refPcm[i]) {
                    const x = Math.floor((i / pcm.length) * w);
                    ctx.fillRect(x, h - 16, 1.5, 12);
                }
            }
        }
        ctx.fillStyle = "#94a3b8";
        ctx.font = "11px monospace";
        ctx.fillText(label || ("Samples: " + pcm.length), 8, 14);
    }

    function decodeAudioViaWebAudio(arrayBuffer) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return Promise.reject(new Error("Web Audio API unavailable in this browser."));
        const ctx = new AC();
        return ctx.decodeAudioData(arrayBuffer.slice(0)).then(function (buf) {
            const channels = buf.numberOfChannels;
            const len = buf.length;
            const pcm = new Int16Array(len * channels);
            const chData = [];
            for (let ch = 0; ch < channels; ch++) chData.push(buf.getChannelData(ch));
            for (let i = 0; i < len; i++) {
                for (let ch = 0; ch < channels; ch++) {
                    const v = chData[ch][i];
                    pcm[i * channels + ch] = Math.max(-32768, Math.min(32767, Math.round(v * 32767)));
                }
            }
            return ctx.close().then(function () { return { pcm: pcm, sampleRate: buf.sampleRate, channels: channels, viaWebAudio: true }; });
        }, function (err) {
            return ctx.close().then(function () { throw err; });
        });
    }

    async function loadAudioBytesAsPcm(u8, name) {
        try {
            const p = parseWavPcm16(u8);
            if (p.pcm16Native) return { pcm: p.pcm, sampleRate: p.sampleRate, channels: p.channels };
            return await decodeAudioViaWebAudio(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength));
        } catch (e) {
            try { return await decodeAudioViaWebAudio(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength)); }
            catch (e2) { throw new Error("Could not decode audio file \"" + name + "\": " + (e.message || e) + (e2 && e2.message ? " / " + e2.message : "")); }
        }
    }

    function initStegoWiring() {
        /* LSB card */
        $("lsb-cover-file").addEventListener("change", async function (e) {
            const f = e.target.files && e.target.files[0];
            if (!f) return;
            try {
                lsbState.cover = await blobToImageData(f);
                lsbState.stego = null;
                lsbState.extractOverride = null;
                putImageDataOnCanvas("lsb-cover-canvas", lsbState.cover);
                $("lsb-stats").textContent = "Cover loaded: " + f.name + " (" + lsbState.cover.width + "×" + lsbState.cover.height + ") · LSB payload capacity ≈ " + lsbCapacityBytes(lsbState.cover.width, lsbState.cover.height) + " bytes (incl. 4-byte length header budget). Use lossless PNG for saving — JPEG destroys LSBs!";
                setPlainStatus($("lsb-status"), "Cover image ready — enter a message and click EMBED LSB.", "ok");
            } catch (err) { setPlainStatus($("lsb-status"), "Could not decode cover image: " + (err.message || err), "error"); }
        });
        $("lsb-sample-btn").addEventListener("click", function () {
            lsbState.cover = makeSampleCoverImageData();
            lsbState.stego = null;
            lsbState.extractOverride = null;
            putImageDataOnCanvas("lsb-cover-canvas", lsbState.cover);
            const emptyStego = new ImageData(lsbState.cover.width, lsbState.cover.height);
            putImageDataOnCanvas("lsb-stego-canvas", emptyStego);
            putImageDataOnCanvas("lsb-plane-canvas", emptyStego);
            $("lsb-stats").textContent = "Sample cover generated locally: 320×240 px · LSB capacity ≈ " + lsbCapacityBytes(320, 240) + " bytes · pixel channels used: R, G, B (alpha untouched).";
            setPlainStatus($("lsb-status"), "Sample cover ready. Click EMBED LSB to hide the message.", "ok");
        });
        $("lsb-embed-btn").addEventListener("click", function () {
            try {
                if (!lsbState.cover) lsbState.cover = makeSampleCoverImageData();
                const msg = $("lsb-msg").value || "";
                lsbState.stego = embedLsbInImageData(lsbState.cover, new TextEncoder().encode(msg));
                lsbState.extractOverride = null;
                const psnrInfo = computeImagePsnr(lsbState.cover, lsbState.stego);
                putImageDataOnCanvas("lsb-cover-canvas", lsbState.cover);
                putImageDataOnCanvas("lsb-stego-canvas", lsbState.stego);
                putImageDataOnCanvas("lsb-plane-canvas", buildBitPlaneImageData(lsbState.stego));
                $("lsb-stats").textContent =
                    "EMBED RESULT: message \"" + msg + "\" (" + new TextEncoder().encode(msg).length + " UTF-8 bytes + 4-byte BE length header)\n" +
                    "Image: " + lsbState.cover.width + "×" + lsbState.cover.height + " · capacity " + lsbCapacityBytes(lsbState.cover.width, lsbState.cover.height) + " B · PSNR = " + psnrInfo.psnr.toFixed(2) + " dB (higher = visually closer; >50 dB is invisible to humans)\n" +
                    "Changed channel LSBs: " + psnrInfo.changedChannels + " across " + psnrInfo.changedPixels + " pixels. Bit-0 plane on the right shows LSB distribution (random-looking noise = payload bits blended into pixels).";
                setPlainStatus($("lsb-status"), "✓ Embedded locally into stego image. Click EXTRACT LSB to verify recovery, or DOWNLOAD STEGO PNG for a lossless file.", "ok");
            } catch (err) { setPlainStatus($("lsb-status"), err.message || String(err), "error"); }
        });
        $("lsb-extract-btn").addEventListener("click", runLsbExtractNow);
        $("lsb-stego-file").addEventListener("change", async function (e) {
            const f = e.target.files && e.target.files[0];
            if (!f) return;
            try {
                lsbState.extractOverride = await blobToImageData(f);
                runLsbExtractNow();
            } catch (err) { setPlainStatus($("lsb-status"), "Could not decode stego image: " + (err.message || err), "error"); }
        });
        $("lsb-download-btn").addEventListener("click", function () {
            const c = $("lsb-stego-canvas");
            if (!lsbState.stego) {
                setPlainStatus($("lsb-status"), "Nothing to download yet — click EMBED LSB first so the stego canvas holds your payload.", "error");
                return;
            }
            c.toBlob(function (blob) { if (blob) downloadBlob(blob, "uc-stego-lsb.png", "image/png"); }, "image/png");
        });

        /* Payload Extractor card */
        $("pe-file").addEventListener("change", async function (e) {
            const f = e.target.files && e.target.files[0];
            if (!f) return;
            const u8 = new Uint8Array(await f.arrayBuffer());
            await scanPayloadBytes(u8, f.name);
        });
        $("pe-sample-lsb-btn").addEventListener("click", async function () {
            const cover = makeSampleCoverImageData(220, 160);
            const secretMsg = "UC_SECRET_PAYLOAD_FROM_LSB{st3g_1n_pix3ls}";
            const stego = embedLsbInImageData(cover, new TextEncoder().encode(secretMsg));
            const pngBytes = imageDataToPngBytes(stego);
            setPlainStatus($("pe-status"), "Generated LSB-encoded PNG in browser (" + pngBytes.length + " B) — running extractor…", "info");
            const r = await scanPayloadBytes(pngBytes, "sample-lsb-stego.png (generated on canvas)");
            return r;
        });
        $("pe-sample-append-btn").addEventListener("click", async function () {
            const basePng = imageDataToPngBytes(makeSampleCoverImageData(200, 140));
            const appended = new TextEncoder().encode("\n=== APPENDED PAYLOAD AFTER IEND ===\nUC_APPENDED_SECRET{tr41l3r_4ft3r_I3ND}\n");
            const full = concatBytes([basePng, appended]);
            setPlainStatus($("pe-status"), "Appended " + appended.length + " hidden bytes after PNG IEND — scanning for trailer…", "info");
            return scanPayloadBytes(full, "sample-appended-payload.png (PNG + appended bytes)");
        });
        $("payload-scan-btn").addEventListener("click", function () { scanPayloadBytes(peState.bytes, peState.label || "current buffer"); });
        $("pe-dl-btn").addEventListener("click", function () {
            if (peState.downloadBytes) downloadBlob(peState.downloadBytes, "uc-extracted-payload.bin", "application/octet-stream");
        });

        /* Image Diff card */
        $("idiff-a").addEventListener("change", async function (e) {
            const f = e.target.files && e.target.files[0];
            idiffState.fileA = f ? await blobToImageData(f) : null;
            idiffState.a = idiffState.fileA;
        });
        $("idiff-b").addEventListener("change", async function (e) {
            const f = e.target.files && e.target.files[0];
            idiffState.fileB = f ? await blobToImageData(f) : null;
            idiffState.b = idiffState.fileB;
        });
        $("idiff-sample-btn").addEventListener("click", function () {
            const cover = makeSampleCoverImageData(220, 150);
            const stego = embedLsbInImageData(cover, new TextEncoder().encode("UC image diff sample — LSB tampering leaves traceable ±1 pixel edits"));
            idiffState.a = cover; idiffState.b = stego;
            idiffState.fileA = null; idiffState.fileB = null;
            $("idiff-a").value = ""; $("idiff-b").value = "";
            return runImageDiffPair(cover, stego);
        });
        $("idiff-run-btn").addEventListener("click", function () {
            try {
                if (!idiffState.a || !idiffState.b) {
                    const cover = makeSampleCoverImageData(220, 150);
                    const stego = embedLsbInImageData(cover, new TextEncoder().encode("UC image diff sample — LSB tampering leaves traceable ±1 pixel edits"));
                    idiffState.a = cover; idiffState.b = stego;
                }
                return runImageDiffPair(idiffState.fileA || idiffState.a, idiffState.fileB || idiffState.b);
            } catch (err) { setPlainStatus($("idiff-status"), err.message || String(err), "error"); }
        });

        /* Metadata card */
        $("meta-file").addEventListener("change", async function (e) {
            const f = e.target.files && e.target.files[0];
            if (!f) return;
            try {
                const u8 = new Uint8Array(await f.arrayBuffer());
                metaState.bytes = u8; metaState.name = f.name;
                const r = parseImageMetadata(u8);
                renderMetadataResult(r);
                setPlainStatus($("meta-status"), "Parsed " + f.name + " locally (" + u8.length + " B) — " + r.fields.length + " metadata field(s).", r.warnings.length ? "info" : "ok");
            } catch (err) {
                $("meta-summary").innerHTML = '<span class="uc-tag uc-tag-red">METADATA PARSE ERROR</span>';
                $("meta-out").textContent = err.message || String(err);
                setPlainStatus($("meta-status"), "Could not parse metadata (malformed/truncated header handled safely — no crash).", "error");
            }
        });
        $("meta-sample-exif-btn").addEventListener("click", function () {
            const bytes = buildSampleExifJpegBytes();
            metaState.bytes = bytes;
            metaState.name = "sample-exif-gps-camera.jpg (generated in browser)";
            const r = parseImageMetadata(bytes);
            renderMetadataResult(r);
            setPlainStatus($("meta-status"), "Generated real baseline JPEG with embedded APP1/EXIF TIFF (IFD0 + Exif SubIFD + GPS IFD) and parsed it back: GPS " + r.gps.lat.toFixed(4) + ", " + r.gps.lon.toFixed(4) + ".", "ok");
            return r;
        });
        $("meta-sample-png-btn").addEventListener("click", function () {
            const bytes = buildSamplePngWithTextBytes();
            metaState.bytes = bytes;
            metaState.name = "sample-png-tEXt-metadata.png (generated with CRC32-verified tEXt)";
            const r = parseImageMetadata(bytes);
            renderMetadataResult(r);
            setPlainStatus($("meta-status"), "Generated real PNG with CRC32-valid tEXt chunk inserted before IEND and parsed it back.", "ok");
            return r;
        });

        /* Audio card */
        $("aud-sample-btn").addEventListener("click", function () {
            audioState.cover = makeSampleTonePcm();
            audioState.stego = null;
            drawAudioCanvas(audioState.cover.pcm, null, "SAMPLE TONE WAV · 22050 Hz · 16-bit mono · " + audioState.cover.pcm.length + " samples");
            $("aud-stats").textContent =
                "Sample WAV generated: sampleRate=" + audioState.cover.sampleRate + " Hz, channels=" + audioState.cover.channels + " (mono), samples=" + audioState.cover.pcm.length + "\n" +
                "Audio LSB capacity: " + lsbAudioCapacity(audioState.cover.pcm) + " bytes (uses 1 LSB per 16-bit sample; 4-byte BE length header first).";
            setPlainStatus($("aud-status"), "Sample tone WAV ready — click EMBED AUDIO LSB to hide message.", "ok");
        });
        $("aud-embed-btn").addEventListener("click", function () {
            try {
                if (!audioState.cover) audioState.cover = makeSampleTonePcm();
                const msg = $("aud-msg").value || "";
                const st = embedLsbInAudio(audioState.cover, msg);
                const wavBytes = encodeWavPcm16(st.pcm, st.sampleRate, st.channels);
                const reparsed = parseWavPcm16(wavBytes);
                let identical = reparsed.pcm.length === st.pcm.length;
                if (identical) for (let i = 0; i < st.pcm.length; i++) if (reparsed.pcm[i] !== st.pcm[i]) { identical = false; break; }
                audioState.stego = { pcm: st.pcm, sampleRate: st.sampleRate, channels: st.channels, wavBytes: wavBytes, embedded: msg, wavRoundTripExact: identical };
                drawAudioCanvas(st.pcm, audioState.cover.pcm, "STEGO WAV · green = waveform · red ticks at bottom = modified LSB sample positions");
                const diffDb = (() => {
                    let err = 0;
                    for (let i = 0; i < st.pcm.length; i++) { const d = st.pcm[i] - audioState.cover.pcm[i]; err += d * d; }
                    const mse = err / st.pcm.length;
                    return mse === 0 ? Infinity : 10 * Math.log10(32767 * 32767 / mse);
                })();
                $("aud-stats").textContent =
                    "EMBEDDED: \"" + msg + "\" (" + new TextEncoder().encode(msg).length + " UTF-8 bytes + 4-byte header)\n" +
                    "WAV format: RIFF/WAVE PCM16 · " + st.sampleRate + " Hz · " + st.channels + " ch · file size " + wavBytes.length + " bytes · capacity " + lsbAudioCapacity(st.pcm) + " B\n" +
                    "Samples whose LSB flipped: " + st.changedSamples + " / " + st.pcm.length + " (" + ((st.changedSamples / st.pcm.length) * 100).toFixed(1) + "%) · SNR vs original ≈ " + diffDb.toFixed(1) + " dB\n" +
                    "Serialized WAV re-parse exact match: " + (identical ? "YES ✓ (lossless container)" : "NO") + ". Download and re-upload the WAV to prove extraction from a real file!";
                setPlainStatus($("aud-status"), "✓ Audio stego embedded & WAV re-parsed bit-exactly. Click EXTRACT AUDIO LSB to decode.", "ok");
            } catch (err) { setPlainStatus($("aud-status"), err.message || String(err), "error"); }
        });
        $("aud-extract-btn").addEventListener("click", function () {
            try {
                const useStego = audioState.stego || audioState.cover;
                if (!useStego) {
                    setPlainStatus($("aud-status"), "Load an audio WAV file or click LOAD SAMPLE / EMBED first.", "error");
                    return { ok: false };
                }
                const r = extractLsbFromAudioPcm(useStego.pcm);
                const exact = audioState.stego ? (r.message === audioState.stego.embedded && audioState.stego.wavRoundTripExact) : true;
                audioState.lastExtractExact = exact;
                $("aud-extracted").value = r.message;
                setPlainStatus($("aud-status"), (audioState.stego ? "✓ Extracted from serialized stego WAV (" + (audioState.stego.wavBytes.length) + " B RIFF) — WAV round-trip exact: " + exact : "✓ Extracted from audio buffer") + " (" + r.bytes.length + " bytes).", "ok");
                return { ok: true, message: r.message, exact: exact };
            } catch (err) {
                setPlainStatus($("aud-status"), err.message || String(err), "error");
                return { ok: false, error: err.message };
            }
        });
        $("aud-download-btn").addEventListener("click", function () {
            if (!audioState.stego) {
                setPlainStatus($("aud-status"), "Click EMBED AUDIO LSB first to create a stego WAV to download.", "error");
                return;
            }
            downloadBlob(audioState.stego.wavBytes, "uc-stego-audio.wav", "audio/wav");
        });
        $("aud-file").addEventListener("change", async function (e) {
            const f = e.target.files && e.target.files[0];
            if (!f) return;
            try {
                const u8 = new Uint8Array(await f.arrayBuffer());
                audioState.cover = await loadAudioBytesAsPcm(u8, f.name);
                audioState.stego = null;
                drawAudioCanvas(audioState.cover.pcm, null, f.name + " · " + audioState.cover.sampleRate + " Hz · " + audioState.cover.channels + " ch");
                $("aud-stats").textContent = "Loaded audio file \"" + f.name + "\" · " + audioState.cover.sampleRate + " Hz · " + audioState.cover.channels + " ch · samples=" + audioState.cover.pcm.length + " · LSB capacity " + lsbAudioCapacity(audioState.cover.pcm) + " B.\nClick EMBED to hide data into it, or EXTRACT to read an embedded message from this uploaded file.";
                setPlainStatus($("aud-status"), "Audio loaded locally — click EMBED or EXTRACT.", "ok");
            } catch (err) { setPlainStatus($("aud-status"), err.message || String(err), "error"); }
        });
    }

    function initUcExtended() {
        initPart2Wiring();
        initPart3Wiring();
        initPart4aWiring();
        initStegoWiring();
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
        initUcExtended();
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
    Object.assign(window.__ucsTest, {
        chacha20Crypt: chacha20Crypt,
        salsa20Crypt: salsa20Crypt,
        bytesToHex: bytesToHex,
        hexToBytesStrict: hexToBytesStrict,
        b64ToBytes: b64ToBytes,
        bufToB64: bufToB64,
        ucBruteForce: ucBruteForce,
        ucEnglishness: ucEnglishness,
        computeToolJS: computeToolJS,
        bcComputeMerkle: bcComputeMerkle,
        parsePe: parsePe,
        buildSyntheticPe: buildSyntheticPe,
        parseElf: parseElf,
        buildSyntheticElf: buildSyntheticElf,
        computeBinaryDiffBytes: computeBinaryDiffBytes,
        detectMagicFromBytes: detectMagicFromBytes,
        shannonEntropyBytes: shannonEntropyBytes,
        parseImageMetadata: parseImageMetadata,
        buildSampleExifTiff: buildSampleExifTiff,
        buildSampleExifJpegBytes: buildSampleExifJpegBytes,
        buildSamplePngWithTextBytes: buildSamplePngWithTextBytes,
        crc32Bytes: crc32Bytes,
        parseWavPcm16: parseWavPcm16,
        encodeWavPcm16: encodeWavPcm16,
        embedLsbInAudio: embedLsbInAudio,
        extractLsbFromAudioPcm: extractLsbFromAudioPcm,
        makeSampleTonePcm: makeSampleTonePcm,
        embedLsbInImageData: embedLsbInImageData,
        extractLsbFromImageData: extractLsbFromImageData,
        makeSampleCoverImageData: makeSampleCoverImageData,
        computeImagePsnr: computeImagePsnr,
        runPaddingOracleAttack: runPaddingOracleAttack,
        runLocalAesGcm: runLocalAesGcm,
        runRsaGenerate: runRsaGenerate,
        runRsaCrypt: runRsaCrypt,
        runEccSign: runEccSign,
        runEccVerify: runEccVerify,
        runEcdhDemo: runEcdhDemo,
        runStreamCipher: runStreamCipher,
        runPythonBlockCipher: runPythonBlockCipher,
        runArgon2Card: runArgon2Card,
        runRsaWeakAnalyze: runRsaWeakAnalyze,
        runRsaWeakDemoAndAnalyze: runRsaWeakDemoAndAnalyze,
        runPaddingOracleChallenge: runPaddingOracleChallenge,
        runManualOracleQuery: runManualOracleQuery,
        runDifferentialCard: runDifferentialCard,
        runLinearCard: runLinearCard,
        scanPayloadBytes: scanPayloadBytes,
        runImageDiffPair: runImageDiffPair,
        bcCreateWallet: bcCreateWallet,
        bcSignData: bcSignData,
        bcAddBlock: bcAddBlock,
        bcVerifyChain: bcVerifyChain,
        openUcHub: openUcHub,
        openUcItem: openUcItem,
        renderMiniToolView: renderMiniToolView,
        goLabTab: goLabTab,
        setBinBuffer: setBinBuffer,
        ucLabsApi: ucLabsApi,
        poState: poState,
        bcState: bcState,
        peState: peState,
        audioState: audioState,
        metaState: metaState,
        binState: binState,
        lsbState: lsbState,
        idiffState: idiffState
    });
})();
