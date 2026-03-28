/* ═══════════════════════════════════════════════════════
   TikTok Pipeline — Background Service Worker
   Coordonne le pipeline entre les onglets et le popup.
   ═══════════════════════════════════════════════════════ */

// ─── Tab ↔ Content Script mapping ─────────
const SITE_CONFIG = {
  claude: {
    urlPattern: "https://claude.ai/*",
    startUrl: "https://claude.ai/new",
    scriptFile: "content/claude.js",
  },
  imagefx: {
    urlPattern: "https://labs.google/*",
    startUrl: "https://labs.google/fx/fr/tools/flow",
    scriptFile: "content/imagefx.js",
  },
  grok: {
    urlPattern: "https://grok.com/*",
    startUrl: "https://grok.com/",
    scriptFile: "content/grok.js",
  },
};

// ─── Message Router ───────────────────────
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  console.log("[BG] Message reçu:", msg.type);

  switch (msg.type) {
    // ── Claude ──────────────────────────────
    case "CLAUDE_SEND_PROMPT":
      ensureTabAndSend("claude", msg, sendResponse);
      return true;

    case "CLAUDE_IDEAS_READY":
      chrome.storage.local.set({ ideas: msg.text });
      broadcastToPopup({ type: "IDEAS_RECEIVED", text: msg.text });
      break;

    case "CLAUDE_SCENES_READY":
      chrome.storage.local.set({ scenes: msg.scenes });
      broadcastToPopup({ type: "SCENES_RECEIVED", scenes: msg.scenes });
      break;

    case "CLAUDE_RESPONSE_TEXT":
      broadcastToPopup({ type: "CLAUDE_RESPONSE_TEXT", text: msg.text });
      break;

    case "CLAUDE_STATUS":
      broadcastToPopup({ type: "CLAUDE_STATUS", status: msg.status });
      break;

    // ── ImageFX ─────────────────────────────
    case "IMAGEFX_SEND_PROMPT":
      ensureTabAndSend("imagefx", msg, sendResponse);
      return true;

    case "IMAGEFX_IMAGE_READY":
      broadcastToPopup({
        type: "IMAGE_PROGRESS",
        sceneNum: msg.sceneNum,
        status: "done",
        dataUrl: msg.dataUrl,
      });
      break;

    case "IMAGEFX_STATUS":
      broadcastToPopup({ type: "IMAGEFX_STATUS", status: msg.status, sceneNum: msg.sceneNum });
      break;

    // ── Grok ────────────────────────────────
    case "GROK_SEND_PROMPT":
      ensureTabAndSend("grok", msg, sendResponse);
      return true;

    case "GROK_VIDEO_READY":
      broadcastToPopup({
        type: "VIDEO_PROGRESS",
        sceneNum: msg.sceneNum,
        status: "done",
      });
      break;

    case "GROK_STATUS":
      broadcastToPopup({ type: "GROK_STATUS", status: msg.status, sceneNum: msg.sceneNum });
      break;

    // ── Storage ─────────────────────────────
    case "GET_SCENES":
      chrome.storage.local.get("scenes", (data) => {
        sendResponse({ scenes: data.scenes || [] });
      });
      return true;

    case "SAVE_SCENES":
      chrome.storage.local.set({ scenes: msg.scenes });
      sendResponse({ ok: true });
      return true;

    // ── Download via URL ────────────────────
    case "DOWNLOAD_FILE":
      chrome.downloads.download(
        {
          url: msg.url,
          filename: msg.filename || "download",
          saveAs: false,
        },
        (downloadId) => {
          sendResponse({ downloadId });
        }
      );
      return true;

    case "LOG":
      broadcastToPopup({ type: "LOG", level: msg.level, message: msg.message });
      break;
  }

  sendResponse({ ok: true });
});

// ─── Helpers ──────────────────────────────────

function broadcastToPopup(msg) {
  chrome.runtime.sendMessage(msg).catch(() => {
    // Popup might be closed, that's OK
  });
}

/**
 * Ensure a tab for the given site is open, has content script injected,
 * and then forward the message.
 */
async function ensureTabAndSend(siteName, msg, sendResponse) {
  const config = SITE_CONFIG[siteName];
  if (!config) {
    sendResponse({ error: `Site inconnu: ${siteName}` });
    return;
  }

  try {
    // 1. Find or create tab
    let tabs = await chrome.tabs.query({ url: config.urlPattern });
    let tabId;

    if (tabs.length > 0) {
      tabId = tabs[0].id;
      await chrome.tabs.update(tabId, { active: true });
      console.log(`[BG] Tab ${siteName} existant trouvé: ${tabId}`);
    } else {
      // Create new tab and wait for it to load
      console.log(`[BG] Création d'un nouveau tab pour ${siteName}...`);
      broadcastToPopup({
        type: "LOG",
        level: "info",
        message: `Ouverture de ${config.startUrl}...`,
      });

      const tab = await chrome.tabs.create({ url: config.startUrl, active: true });
      tabId = tab.id;

      // Wait for tab to finish loading
      await waitForTabLoad(tabId);
      console.log(`[BG] Tab ${siteName} chargé: ${tabId}`);
    }

    // 2. Inject the content script (safe to call even if already injected)
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: [config.scriptFile],
      });
      console.log(`[BG] Content script ${config.scriptFile} injecté dans tab ${tabId}`);
    } catch (e) {
      console.warn(`[BG] Injection script warning: ${e.message}`);
      // May fail if script is already injected, that's OK
    }

    // 3. Small delay to ensure script is ready
    await sleep(1500);

    // 4. Send message to the tab
    try {
      const response = await chrome.tabs.sendMessage(tabId, msg);
      sendResponse(response);
    } catch (e) {
      console.error(`[BG] Erreur envoi message: ${e.message}`);
      // Retry once after re-injecting script
      await chrome.scripting.executeScript({
        target: { tabId },
        files: [config.scriptFile],
      });
      await sleep(2000);

      try {
        const response = await chrome.tabs.sendMessage(tabId, msg);
        sendResponse(response);
      } catch (e2) {
        sendResponse({ error: `Impossible de communiquer avec ${siteName}: ${e2.message}` });
      }
    }
  } catch (e) {
    console.error(`[BG] Erreur ensureTabAndSend: ${e.message}`);
    sendResponse({ error: e.message });
  }
}

/**
 * Wait for a tab to finish loading
 */
function waitForTabLoad(tabId, timeout = 30000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error("Timeout loading tab"));
    }, timeout);

    function listener(updatedTabId, changeInfo) {
      if (updatedTabId === tabId && changeInfo.status === "complete") {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }

    chrome.tabs.onUpdated.addListener(listener);

    // Check if already loaded
    chrome.tabs.get(tabId, (tab) => {
      if (tab && tab.status === "complete") {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

console.log("[BG] TikTok Pipeline background service worker ready.");
