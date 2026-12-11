(() => {
  // 只在 Cloud Shell 页面或二维码页面挂载面板，进入选择框/验证码输入页后完全不干预页面，防止任何误跳转
  const isCloudConsole = location.hostname === "console.cloud.google.com";
  const isQrPage = location.pathname.includes("/challenge/iap/qrcode");
  if (!isCloudConsole && !isQrPage) {
    return;
  }

  const panel = document.createElement("div");
  panel.style.cssText = "position:fixed;bottom:20px;right:20px;z-index:999999;background:#1a73e8;color:#fff;padding:12px 16px;border-radius:10px;box-shadow:0 4px 16px rgba(0,0,0,0.25);font-family:system-ui,sans-serif;font-size:13px;display:flex;flex-direction:column;gap:8px;min-width:240px;max-width:320px;";
  
  const title = document.createElement("div");
  title.style.cssText = "font-weight:600;font-size:14px;display:flex;justify-content:space-between;align-items:center;";
  title.textContent = "⚡ Google 验证降级助手 v1.1";
  panel.appendChild(title);

  const statusEl = document.createElement("div");
  statusEl.style.cssText = "font-size:12px;color:#e8f0fe;word-break:break-word;line-height:1.4;";
  panel.appendChild(statusEl);

  const btn = document.createElement("button");
  btn.style.cssText = "background:#fff;color:#1a73e8;border:none;padding:8px 12px;border-radius:6px;font-weight:600;cursor:pointer;font-size:13px;";
  panel.appendChild(btn);

  document.body.appendChild(panel);

  // ---------- Cloud Console：唤起 Cloud Shell -> Verify ----------
  function visible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function attrText(el) {
    return [
      el.getAttribute && el.getAttribute("aria-label"),
      el.getAttribute && el.getAttribute("mattooltip"),
      el.getAttribute && el.getAttribute("data-tooltip"),
      el.getAttribute && el.getAttribute("title"),
      el.getAttribute && el.getAttribute("id"),
      el.className && String(el.className),
      el.textContent
    ].filter(Boolean).join(" ");
  }

  function findCloudShellButton() {
    const sels = [
      'button[aria-label*="Cloud Shell" i]',
      '[aria-label*="Cloud Shell" i]',
      '[mattooltip*="Cloud Shell" i]',
      '#cloudshell-activator',
      '[id*="cloudshell" i]',
      '[id*="devshell" i]',
      'a[href*="cloudshell" i]',
      '[class*="cloudshell" i]',
      '[class*="devshell" i]',
      'button[aria-label*="终端"]',
      '[aria-label*="终端"]'
    ];
    for (const s of sels) {
      const els = Array.from(document.querySelectorAll(s)).filter(visible);
      if (els.length) return els[0];
    }
    // 兜底：扫描所有可点击元素，按属性/文本模糊匹配
    const cands = Array.from(document.querySelectorAll('button, a, [role="button"], .mat-icon-button, .devshell-activator')).filter(visible);
    return cands.find(el => /cloud\s*shell|终端|terminal/i.test(attrText(el))) || null;
  }

  // Angular/Material 按钮常监听 pointerdown，单靠 .click() 无效
  function clickHard(el) {
    if (!el) return false;
    el.scrollIntoView({ block: "center" });
    const r = el.getBoundingClientRect();
    const opts = { bubbles: true, cancelable: true, composed: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
    try { el.dispatchEvent(new PointerEvent("pointerover", opts)); } catch (e) {}
    try { el.dispatchEvent(new MouseEvent("mouseover", opts)); } catch (e) {}
    try { el.dispatchEvent(new PointerEvent("pointerdown", opts)); } catch (e) {}
    try { el.dispatchEvent(new MouseEvent("mousedown", opts)); } catch (e) {}
    try { el.dispatchEvent(new PointerEvent("pointerup", opts)); } catch (e) {}
    try { el.dispatchEvent(new MouseEvent("mouseup", opts)); } catch (e) {}
    try { el.click(); } catch (e) {}
    return true;
  }

  function findVerifyButton() {
    const cands = Array.from(document.querySelectorAll('button, a, [role="button"]')).filter(visible);
    return cands.find(el => /^(verify|验证|验证身份|确认)$/i.test((el.textContent || "").trim()))
        || cands.find(el => /\bverify\b|验证你的账号|验证身份/i.test(attrText(el)));
  }

  // 轮询等待元素出现
  function waitFor(finder, timeoutMs, onFound, onTimeout) {
    const t0 = Date.now();
    const tick = () => {
      const el = finder();
      if (el) return onFound(el);
      if (Date.now() - t0 > timeoutMs) return onTimeout && onTimeout();
      setTimeout(tick, 600);
    };
    tick();
  }

  if (isCloudConsole) {
    statusEl.textContent = "第一步：点下方按钮唤起 Cloud Shell（或手动点右上角 [>_] 图标）";
    btn.textContent = "1. 自动点击 Cloud Shell 终端图标";

    const diag = document.createElement("div");
    diag.style.cssText = "font-size:11px;color:#c9dcff;line-height:1.35;white-space:pre-wrap;max-height:90px;overflow:auto;";
    panel.appendChild(diag);

    btn.onclick = () => {
      btn.disabled = true;
      diag.textContent = "";
      statusEl.textContent = "正在查找终端图标...";

      const shellBtn = findCloudShellButton();
      if (!shellBtn) {
        const sample = Array.from(document.querySelectorAll('button, a, [role="button"]'))
          .filter(visible)
          .slice(0, 40)
          .map(el => (el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 28))
          .filter(Boolean)
          .slice(0, 12);
        statusEl.textContent = "⚠️ 未找到终端按钮。可能原因：未创建项目 / Cloud Shell 被组织策略禁用 / 页面未加载完。";
        diag.textContent = "页面可见按钮：\n" + sample.map(s => "· " + s).join("\n");
        btn.disabled = false;
        btn.textContent = "重试查找终端图标";
        return;
      }

      clickHard(shellBtn);
      statusEl.textContent = "✅ 已点击终端图标，等待底部弹出 Verify 按钮...";

      waitFor(findVerifyButton, 25000, (verifyBtn) => {
        clickHard(verifyBtn);
        statusEl.textContent = "✅ 已自动点击 Verify！等待二维码页面出现。";
      }, () => {
        statusEl.textContent = "⚠️ 没等到 Verify 按钮，请手动点底部的 Verify（或检查 Cloud Shell 是否报错）。";
        btn.disabled = false;
        btn.textContent = "重新点击终端图标";
      });
    };
  } else if (isQrPage) {
    statusEl.textContent = "已检测到二维码验证页，点击下方按钮一键注入 [3,null,4] 并跳入选择页";
    btn.textContent = "⚡ 一键降级到短信选择框";
    btn.onclick = runDowngrade;
  }

  // 二维码页的调试日志区
  const diagEl = isQrPage ? document.createElement("div") : null;
  if (diagEl) {
    diagEl.style.cssText = "font-size:11px;color:#c9dcff;line-height:1.35;white-space:pre-wrap;max-height:130px;overflow:auto;";
    panel.appendChild(diagEl);
  }

  async function extractQrUrlFromPage() {
    if ("BarcodeDetector" in window) {
      const detector = new BarcodeDetector({ formats: ["qr_code"] });
      const mediaEls = Array.from(document.querySelectorAll("img, canvas"));
      for (const el of mediaEls) {
        try {
          if (el.clientWidth > 80 && el.clientHeight > 80) {
            const c = document.createElement("canvas");
            c.width = el.naturalWidth || el.clientWidth || 300;
            c.height = el.naturalHeight || el.clientHeight || 300;
            const ctx = c.getContext("2d");
            ctx.fillStyle = "#fff";
            ctx.fillRect(0, 0, c.width, c.height);
            ctx.drawImage(el, 0, 0, c.width, c.height);
            const codes = await detector.detect(c);
            if (codes && codes.length > 0 && codes[0].rawValue) {
              return codes[0].rawValue;
            }
          }
        } catch (e) {}
      }
    }
    const bodyText = document.body.innerText || "";
    const shortMatch = bodyText.match(/g\.co\/verify\/[A-Za-z0-9_-]+/);
    if (shortMatch) {
      return "https://" + shortMatch[0];
    }
    const html = document.documentElement.innerHTML;
    const m = html.match(/https:\/\/accounts\.google\.com\/devicephoneverification\/begin\?[^"'\s<>]+/);
    if (m) return m[0].replace(/\\u003d/g, "=").replace(/\\u0026/g, "&");
    throw new Error("未能在当前页面识别到二维码，请确认二维码图片已加载");
  }

  // 先走后路 service worker；若被网络层拦截（Failed to fetch），自动改在页面内同源重试
  async function callDowngrade(qrUrl) {
    let res = null;
    try {
      res = await chrome.runtime.sendMessage({ action: "downgradeQr", qrUrl });
    } catch (e) {
      res = { ok: false, error: String(e && e.message || e), log: [] };
    }
    const failed = !res || (!res.ok && /Failed to fetch|NetworkError|Load failed|network/i.test(String(res.error || "")));
    if (!failed) return res;

    statusEl.textContent = "⚠️ 后台请求被网络层拦截，已自动改在页面内同源重试...";
    diagEl.textContent = (Array.isArray(res.log) ? res.log.join("\n") + "\n----\n" : "") + "切换到页面内同源请求...";
    let res2 = null;
    try {
      res2 = await chrome.runtime.sendMessage({ action: "downgradeInPage", qrUrl });
    } catch (e) {
      res2 = { ok: false, error: "页面内重试通道异常: " + String(e && e.message || e), log: [] };
    }
    if (res2 && res2.ok) return res2;
    return {
      ok: false,
      error: (res2 && res2.error) || (res && res.error) || "两次请求均失败",
      step: "in-page",
      log: [].concat((res && res.log) || [], ["---- 页面内重试 ----"], (res2 && res2.log) || [])
    };
  }

  async function runDowngrade() {
    try {
      btn.disabled = true;
      btn.textContent = "正在识别二维码...";
      const qrUrl = await extractQrUrlFromPage();
      statusEl.textContent = "已提取二维码，正在后台注入 [3,null,4]...";

      diagEl.textContent = "二维码: " + qrUrl.slice(0, 100);
      const res = await callDowngrade(qrUrl);
      if (!res) {
        throw new Error("后台无响应（Service Worker 可能已崩溃，到 chrome://extensions 重新加载扩展）");
      }
      if (Array.isArray(res.log) && res.log.length) {
        diagEl.textContent = res.log.join("\n");
        diagEl.scrollTop = diagEl.scrollHeight;
      }
      if (!res.ok) {
        const err = new Error(res.error || "后台请求失败");
        err.step = res.step;
        throw err;
      }
      if (!res.ydResp.includes("[3,null,4]")) {
        statusEl.textContent = "⚠️ 服务端返回: " + res.ydResp.slice(0, 80);
        btn.disabled = false;
        btn.textContent = "重试一键降级";
        return;
      }

      statusEl.textContent = "✅ [3,null,4] 注入成功！正在跳转短信验证页...";
      const params = new URLSearchParams(location.search);
      let cont = params.get("continue") || "";
      let targetUrl = "";

      if (cont && cont.startsWith("https://accounts.google.com/uplevelingstep/")) {
        cont = cont.replace(/&idv_xdevice=[^&]*/g, "");
        cont = cont.replace(/([?&])authuser(&|$)/, "$1authuser=0$2");
        targetUrl = cont + "&idv_xdevice=1";
      } else {
        // 普通登录入口：去掉 /qrcode，保留并清洗当前参数后追加 &idv_xdevice=1
        targetUrl = location.href.replace("/challenge/iap/qrcode", "/challenge/iap");
        targetUrl = targetUrl.replace(/&idv_xdevice=[^&]*/g, "") + "&idv_xdevice=1";
      }
      location.replace(targetUrl);
    } catch (e) {
      const cause = String(e.message || e);
      statusEl.textContent = "❌ " + (e.step ? "[" + e.step + "] " : "") + cause;
      if (/Failed to fetch|NetworkError|Load failed/i.test(cause)) {
        statusEl.textContent += "\n→ 浏览器/扩展层网络请求被拦截：检查代理或 VPN 是否对扩展生效、广告拦截插件是否误杀、或 accounts.google.com 是否可直达。";
      }
      btn.disabled = false;
      btn.textContent = "重试一键降级";
    }
  }
})();
