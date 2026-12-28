const app = document.querySelector("#app");

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...(options.headers ?? {}) },
    ...options
  });
  let body = null;
  try { body = await response.json(); } catch { body = null; }
  if (!response.ok) {
    const error = new Error(body && body.message ? body.message : "请求失败");
    error.status = response.status;
    error.code = body && body.error;
    throw error;
  }
  return body;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}

function formatDate(value) {
  try {
    return new Intl.DateTimeFormat("zh-CN", { timeZone: "UTC", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(value)) + " UTC";
  } catch { return value; }
}

function renderLogin() {
  app.innerHTML = `
    <main id="main" class="shell narrow">
      <section class="card stack">
        <h1>TideTurn 换班集市</h1>
        <p class="muted">TideTurn 海岸艺术节 · 志愿者排班平台</p>
        <form id="login-form" class="stack">
          <div class="field"><label for="username">用户名</label><input id="username" name="username" autocomplete="username" required></div>
          <div class="field"><label for="password">密码</label><input id="password" name="password" type="password" autocomplete="current-password" required></div>
          <button type="submit">登录</button>
          <div id="login-alert" class="alert error hidden" role="alert" aria-live="assertive"></div>
        </form>
        <p class="meta">合成演示账号：rowan、sasha（协调员）；mira、jonas、talia、owen、priya、dante（志愿者）。</p>
      </section>
    </main>`;
  document.querySelector("#login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const alertBox = document.querySelector("#login-alert");
    alertBox.classList.add("hidden");
    try {
      const result = await api("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({
          username: document.querySelector("#username").value.trim(),
          password: document.querySelector("#password").value
        })
      });
      window.location.href = result.user.role === "coordinator" ? "/coordinator" : "/volunteer";
    } catch (error) {
      alertBox.textContent = error.message;
      alertBox.classList.remove("hidden");
    }
  });
}

function renderVolunteer(user, shifts) {
  app.innerHTML = `
    <main id="main" class="shell">
      <nav class="nav" aria-label="主导航">
        <div class="nav-links"><strong>TideTurn</strong><span class="badge">${escapeHtml(user.displayName)}</span></div>
        <div class="nav-links"><button id="logout-btn" class="secondary" type="button">退出</button></div>
      </nav>
      <section class="card stack">
        <h1>我的日程</h1>
        <p class="muted">以下为已经排给你的班次。</p>
        <div id="schedule-list" class="list">
          ${shifts.length ? shifts.map((shift) => `
            <article class="item">
              <h3>${escapeHtml(shift.title)}</h3>
              <p class="meta">岗位：${escapeHtml(shift.roleId)} · ${escapeHtml(formatDate(shift.startAt))} 至 ${escapeHtml(formatDate(shift.endAt))}</p>
            </article>`).join("") : '<p class="muted">当前没有排班。</p>'}
        </div>
      </section>
      <section class="card stack">
        <h2>换班集市</h2>
        <p class="muted">换班发布、申请与审批的新功能模块尚未实现；本工作区保留了登录、日程与协调员基础接口。</p>
      </section>
    </main>`;
  document.querySelector("#logout-btn").addEventListener("click", async () => {
    await api("/api/auth/logout", { method: "POST", body: "{}" });
    window.location.href = "/login";
  });
}

function renderCoordinatorShell(user) {
  app.innerHTML = `
    <main id="main" class="shell">
      <nav class="nav" aria-label="主导航">
        <div class="nav-links"><strong>TideTurn</strong><span class="badge">${escapeHtml(user.displayName)} · 协调员</span></div>
        <div class="nav-links"><button id="logout-btn" class="secondary" type="button">退出</button></div>
      </nav>
      <section class="card stack">
        <h1>协调员看板</h1>
        <p class="muted">协调员换班审批看板的新功能模块尚未实现。现有岗位、班次、入场核验与成员维护接口已保留。</p>
      </section>
    </main>`;
  document.querySelector("#logout-btn").addEventListener("click", async () => {
    await api("/api/auth/logout", { method: "POST", body: "{}" });
    window.location.href = "/login";
  });
}

async function boot() {
  try {
    const me = await api("/api/auth/me");
    const user = me.user;
    if (window.location.pathname === "/" || window.location.pathname === "/login") {
      window.location.href = user.role === "coordinator" ? "/coordinator" : "/volunteer";
      return;
    }
    if (window.location.pathname === "/coordinator") {
      renderCoordinatorShell(user);
      return;
    }
    const data = await api("/api/shifts/mine");
    renderVolunteer(user, data.shifts);
  } catch (error) {
    if (error.status === 401) {
      if (window.location.pathname !== "/login") window.location.href = "/login";
      else renderLogin();
      return;
    }
    app.innerHTML = '<main id="main" class="shell"><div class="alert error" role="alert">加载失败，请刷新重试。</div></main>';
  }
}

boot();