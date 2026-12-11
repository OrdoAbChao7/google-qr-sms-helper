const IPAD_MINI_UA = "Mozilla/5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1";
const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

function setupRules() {
  chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [1, 2],
    addRules: [
      {
        // 规则 1：覆盖 accounts.google.com 全路径（包括 /uplevelingstep/*、/v3/signin/* 以及提交 6 位验证码的 /_/IdvUplevelingUi/data/batchexecute 接口）
        id: 1,
        priority: 1,
        action: {
          type: "modifyHeaders",
          requestHeaders: [
            { header: "User-Agent", operation: "set", value: IPAD_MINI_UA },
            { header: "Sec-CH-UA", operation: "remove" },
            { header: "Sec-CH-UA-Mobile", operation: "remove" },
            { header: "Sec-CH-UA-Platform", operation: "remove" },
            { header: "Sec-CH-UA-Platform-Version", operation: "remove" },
            { header: "Sec-CH-UA-Model", operation: "remove" },
            { header: "Sec-CH-UA-Full-Version-List", operation: "remove" },
            { header: "Sec-CH-UA-Arch", operation: "remove" },
            { header: "Sec-CH-UA-Bitness", operation: "remove" }
          ]
        },
        condition: {
          urlFilter: "||accounts.google.com/*",
          excludedRequestDomains: [],
          resourceTypes: ["main_frame", "sub_frame", "xmlhttprequest", "other"]
        }
      },
      {
        // 规则 2：更高优先级，仅对后台模拟手机扫二维码的 /devicephoneverification/* 使用 iPhone UA
        id: 2,
        priority: 10,
        action: {
          type: "modifyHeaders",
          requestHeaders: [
            { header: "User-Agent", operation: "set", value: IPHONE_UA },
            { header: "Sec-CH-UA", operation: "remove" },
            { header: "Sec-CH-UA-Mobile", operation: "remove" },
            { header: "Sec-CH-UA-Platform", operation: "remove" },
            { header: "Sec-CH-UA-Platform-Version", operation: "remove" },
            { header: "Sec-CH-UA-Model", operation: "remove" },
            { header: "Sec-CH-UA-Full-Version-List", operation: "remove" }
          ]
        },
        condition: {
          urlFilter: "||accounts.google.com/devicephoneverification/*",
          resourceTypes: ["main_frame", "sub_frame", "xmlhttprequest", "other"]
        }
      }
    ]
  });
}

chrome.runtime.onInstalled.addListener(setupRules);
chrome.runtime.onStartup.addListener(setupRules);
setupRules();

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.action === "downgradeInPage") {
    if (!sender.tab || sender.tab.id == null) {
      sendResponse({ ok: false, error: "拿不到当前标签页 id，无法页面内重试" });
      return;
    }
    chrome.scripting.executeScript({
      target: { tabId: sender.tab.id },
      world: "MAIN",
      func: pageDowngrade,
      args: [msg.qrUrl]
    }).then(res => {
      sendResponse((res && res[0] && res[0].result) || { ok: false, error: "页面内执行无返回" });
    }).catch(err => {
      sendResponse({ ok: false, error: "页面内注入失败: " + (err && err.message || err) });
    });
    return true;
  }
  if (msg.action === "downgradeQr") {
    handleDowngrade(msg.qrUrl).then(sendResponse).catch(err => {
      sendResponse({ ok: false, error: String(err), step: err.step || "", log: err.log || [] });
    });
    return true;
  }
});

// 带重试 + 分步日志的 fetch：失败时能准确告诉用户是哪一步、哪个 URL 挂了
async function fetchText(label, url, opts = {}, log = []) {
  const short = String(url).slice(0, 200);
  log.push(`[${label}] GET ${short}`);
  let lastErr;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const r = await fetch(url, { credentials: "include", redirect: "follow", cache: "no-store", ...opts });
      const text = await r.text();
      log.push(`[${label}] HTTP ${r.status} len=${text.length}${r.redirected ? " redirected->" + String(r.url).slice(0, 120) : ""}`);
      if (!r.ok) {
        const e = new Error(`${label} 返回 HTTP ${r.status}`);
        e.step = label; e.log = log;
        throw e;
      }
      return text;
    } catch (e) {
      lastErr = e;
      if (e.step) throw e; // 已带步骤信息的业务错误，不重试
      log.push(`[${label}] 第 ${attempt} 次失败: ${e && e.message}`);
      if (attempt < 2) await new Promise(res => setTimeout(res, 800));
    }
  }
  const err = new Error(`${label} 请求失败 (${(lastErr && lastErr.message) || "unknown"})`);
  err.step = label;
  err.log = log;
  throw err;
}

async function handleDowngrade(qrUrl) {
  const log = [];
  try {
    if (!qrUrl || !/^https:\/\/(accounts\.google\.com|g\.co)\//.test(qrUrl)) {
      const e = new Error("二维码内容不是可用的 Google 验证地址: " + String(qrUrl).slice(0, 120));
      e.step = "extract"; e.log = log;
      throw e;
    }

    let targetUrl = qrUrl;
    if (targetUrl.includes("g.co/verify/")) {
      const shortHtml = await fetchText("短链解析 g.co", targetUrl, {}, log);
      const m = shortHtml.match(/devicephoneverification\/begin\?[^"'\s<>]+/);
      if (m) {
        targetUrl = "https://accounts.google.com/" + m[0]
          .replace(/\\u003d/g, "=")
          .replace(/\\u0026/g, "&")
          .replace(/&quot;.*$/, "");
      } else {
        log.push("[短链解析 g.co] 未在短链页面中找到 devicephoneverification/begin，继续尝试直接请求短链");
      }
    }

    const html = await fetchText("拉取 initiate 页面", targetUrl, {}, log);

    const atMatch = html.match(/"SNlM0e":"([^"]+)"/);
    const dshMatch = html.match(/"Qzxixc":"([^"]+)"/);
    let tl = "";
    const ds0Match = html.match(/key:\s*['"]ds:0['"][^\}]*data:\["([^"]+)"\]/);
    if (ds0Match) {
      tl = ds0Match[1];
    } else {
      const tlMatch = html.match(/ADG-[A-Za-z0-9_-]+/);
      if (tlMatch) tl = tlMatch[0];
    }
    if (!atMatch || !dshMatch || !tl) {
      const missing = [!atMatch && "SNlM0e", !dshMatch && "Qzxixc", !tl && "TL"].filter(Boolean).join("/");
      const e = new Error(`未能从 initiate 页面提取参数: 缺 ${missing}（页面可能已被重定向到登录页或二维码已过期）`);
      e.step = "parse"; e.log = log;
      throw e;
    }
    const at = atMatch[1];
    const dsh = dshMatch[1];

    async function callRpc(rpcid, payload, sourcePath) {
      const url = `https://accounts.google.com/devicephoneverification/_/DevicePhoneVerificationUi/data/batchexecute?rpcids=${rpcid}&source-path=${sourcePath}&hl=en&tl=${encodeURIComponent(tl)}&rt=c`;
      const body = new URLSearchParams({
        "f.req": JSON.stringify([[[rpcid, JSON.stringify(payload), null, "generic"]]]),
        "at": at
      });
      log.push(`[RPC ${rpcid}] POST`);
      let lastErr;
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const r = await fetch(url, {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
            body: body.toString()
          });
          const text = await r.text();
          log.push(`[RPC ${rpcid}] HTTP ${r.status} len=${text.length}`);
          return text;
        } catch (e) {
          lastErr = e;
          log.push(`[RPC ${rpcid}] 第 ${attempt} 次失败: ${e && e.message}`);
          if (attempt < 2) await new Promise(res => setTimeout(res, 800));
        }
      }
      const e = new Error(`RPC ${rpcid} 请求失败 (${(lastErr && lastErr.message) || "unknown"})`);
      e.step = "rpc:" + rpcid;
      e.log = log;
      throw e;
    }

    await callRpc("MypxBd", [tl, dsh, false, null, null, false, null, null, "browser"], "%2Fdevicephoneverification%2Finitiate");

    const consentUrl = `https://accounts.google.com/devicephoneverification/consent?flow=browser&plt&dsh=${encodeURIComponent(dsh)}&hl=en&tl=${encodeURIComponent(tl)}`;
    const consentHtml = await fetchText("拉取 consent 页面", consentUrl, {}, log);
    const uuidMatch = consentHtml.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
    if (!uuidMatch) {
      const e = new Error("未能从 consent 页面提取到 UUID（验证会话可能已失效，请在二维码页刷新后重试）");
      e.step = "consent-uuid";
      e.log = log;
      throw e;
    }
    const rid = uuidMatch[0];

    const ydResp = await callRpc("YDtwf", [null, rid, dsh, 7, null, tl, false], "%2Fdevicephoneverification%2Fmodacintro");
    log.push("[YDtwf] 响应片段: " + ydResp.replace(/\s+/g, " ").slice(0, 160));
    return { ok: true, rid, ydResp, log };
  } catch (e) {
    e.log = e.log || log;
    throw e;
  }
}


// ===== 页面内同源兜底：在 accounts.google.com 页面上下文里跑同一套流程 =====
// service worker 的 fetch 被网络层拦截（TypeError: Failed to fetch）时用它
function pageDowngrade(qrUrl) {
  return (async () => {
    const log = [];
    const take = async (label, url, opts) => {
      log.push(label + " -> " + String(url).slice(0, 120));
      const r = await fetch(url, { credentials: "include", redirect: "follow", cache: "no-store", ...(opts || {}) });
      const t = await r.text();
      log.push(label + " HTTP " + r.status + " len=" + t.length + (r.redirected ? " redirected" : ""));
      return t;
    };
    try {
      if (!qrUrl || !/^https:\/\/(accounts\.google\.com|g\.co)\//.test(qrUrl)) {
        throw new Error("二维码内容不是 Google 验证地址");
      }
      let targetUrl = qrUrl;
      if (targetUrl.includes("g.co/verify/")) {
        const shortHtml = await take("短链", targetUrl);
        const m = shortHtml.match(/devicephoneverification\/begin\?[^"'\s<>]+/);
        if (m) {
          targetUrl = "https://accounts.google.com/" + m[0]
            .replace(/\\u003d/g, "=")
            .replace(/\\u0026/g, "&")
            .replace(/&quot;.*$/, "");
        }
      }
      const html = await take("initiate", targetUrl);
      const atMatch = html.match(/"SNlM0e":"([^"]+)"/);
      const dshMatch = html.match(/"Qzxixc":"([^"]+)"/);
      let tl = "";
      const ds0Match = html.match(/key:\s*['"]ds:0['"][^\}]*data:\["([^"]+)"\]/);
      if (ds0Match) tl = ds0Match[1];
      else {
        const tlMatch = html.match(/ADG-[A-Za-z0-9_-]+/);
        if (tlMatch) tl = tlMatch[0];
      }
      if (!atMatch || !dshMatch || !tl) {
        throw new Error("initiate 页面缺参数: " + [!atMatch && "SNlM0e", !dshMatch && "Qzxixc", !tl && "TL"].filter(Boolean).join("/"));
      }
      const at = atMatch[1];
      const dsh = dshMatch[1];

      const callRpc = async (rpcid, payload, sourcePath) => {
        const url = "https://accounts.google.com/devicephoneverification/_/DevicePhoneVerificationUi/data/batchexecute?rpcids=" + rpcid +
          "&source-path=" + sourcePath + "&hl=en&tl=" + encodeURIComponent(tl) + "&rt=c";
        const body = new URLSearchParams({
          "f.req": JSON.stringify([[[rpcid, JSON.stringify(payload), null, "generic"]]]),
          "at": at
        });
        log.push("RPC " + rpcid + " POST");
        const r = await fetch(url, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
          body: body.toString()
        });
        const t = await r.text();
        log.push("RPC " + rpcid + " HTTP " + r.status + " len=" + t.length);
        return t;
      };

      await callRpc("MypxBd", [tl, dsh, false, null, null, false, null, null, "browser"], "%2Fdevicephoneverification%2Finitiate");

      const consentUrl = "https://accounts.google.com/devicephoneverification/consent?flow=browser&plt&dsh=" +
        encodeURIComponent(dsh) + "&hl=en&tl=" + encodeURIComponent(tl);
      const consentHtml = await take("consent", consentUrl);
      const uuidMatch = consentHtml.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
      if (!uuidMatch) throw new Error("consent 页面没提取到 UUID");
      const rid = uuidMatch[0];

      const ydResp = await callRpc("YDtwf", [null, rid, dsh, 7, null, tl, false], "%2Fdevicephoneverification%2Fmodacintro");
      log.push("YDtwf 响应: " + ydResp.replace(/\s+/g, " ").slice(0, 160));
      return { ok: true, rid, ydResp, log };
    } catch (e) {
      log.push("失败: " + (e && e.message || e));
      return { ok: false, error: String(e && e.message || e), log };
    }
  })();
}
