/* ═══════════════════════════════════════════════════════
   TikTok Pipeline — Content Script for Grok
   Injecté automatiquement sur grok.com/*
   ═══════════════════════════════════════════════════════ */

(() => {
  console.log("[TikTok Pipeline] Content script Grok chargé.");

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function log(msg, level = "info") {
    console.log(`[Grok CS] ${msg}`);
    chrome.runtime.sendMessage({ type: "LOG", level, message: `[Grok] ${msg}` });
  }

  /**
   * Find the chat input on Grok
   */
  function findChatInput() {
    const selectors = [
      "textarea",
      '[contenteditable="true"]',
      '[role="textbox"]',
      'input[type="text"]',
    ];

    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && el.offsetHeight > 0) return el;
    }
    return null;
  }

  /**
   * Type and send a message in Grok
   */
  async function sendMessage(text) {
    const input = findChatInput();
    if (!input) {
      throw new Error("Zone de saisie Grok introuvable");
    }

    input.focus();
    await sleep(200);

    if (input.tagName === "TEXTAREA" || input.tagName === "INPUT") {
      const nativeSet = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value"
      )?.set;
      if (nativeSet) {
        nativeSet.call(input, text);
      } else {
        input.value = text;
      }
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      input.innerText = text;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }

    await sleep(500);

    // Find send button
    const btnSelectors = [
      'button[aria-label*="send" i]',
      'button[aria-label*="Send" i]',
      'button[aria-label*="envoyer" i]',
      'button[type="submit"]',
    ];

    for (const sel of btnSelectors) {
      const btn = document.querySelector(sel);
      if (btn && btn.offsetHeight > 0) {
        btn.click();
        log("📤 Message envoyé");
        return;
      }
    }

    // Fallback: Enter key
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true })
    );
    log("📤 Message envoyé (Enter)");
  }

  /**
   * Upload an image file to Grok's chat
   */
  async function uploadImage(imageUrl, sceneNum) {
    // Look for file input
    let fileInput = document.querySelector('input[type="file"]');

    if (!fileInput) {
      // Try clicking attachment button
      const attachSelectors = [
        'button[aria-label*="attach" i]',
        'button[aria-label*="Attach" i]',
        'button[aria-label*="upload" i]',
        'button[aria-label*="image" i]',
        'button[aria-label*="file" i]',
        '[class*="attach"]',
        '[class*="upload"]',
      ];

      for (const sel of attachSelectors) {
        const btn = document.querySelector(sel);
        if (btn && btn.offsetHeight > 0) {
          btn.click();
          await sleep(1000);
          fileInput = document.querySelector('input[type="file"]');
          if (fileInput) break;
        }
      }
    }

    if (!fileInput) {
      log(`⚠️ Scène ${sceneNum}: pas de mécanisme d'upload trouvé. Upload manuellement.`, "warn");
      return false;
    }

    // If we have a data URL, convert to File and set
    if (imageUrl.startsWith("data:")) {
      const response = await fetch(imageUrl);
      const blob = await response.blob();
      const file = new File([blob], `scene${sceneNum}.png`, { type: "image/png" });

      const dt = new DataTransfer();
      dt.items.add(file);
      fileInput.files = dt.files;
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
      await sleep(2000);
      log(`✅ Image scène ${sceneNum} uploadée`);
      return true;
    }

    log(`⚠️ Image URL format non supporté pour l'upload auto`, "warn");
    return false;
  }

  /**
   * Wait for video generation in Grok
   */
  async function waitForVideo(timeout = 900000) {
    log("⏳ Attente de la génération vidéo (peut durer plusieurs minutes)...");
    const deadline = Date.now() + timeout;
    let lastLog = 0;

    while (Date.now() < deadline) {
      const elapsed = Math.floor((Date.now() - (deadline - timeout)) / 1000);

      // Log progress every 30s
      if (elapsed - lastLog >= 30) {
        lastLog = elapsed;
        const mins = Math.floor(elapsed / 60);
        const secs = elapsed % 60;
        log(`⏳ ${mins}m${String(secs).padStart(2, "0")}s...`);
      }

      // Check for video elements
      const videos = document.querySelectorAll("video");
      for (const video of videos) {
        const src = video.src || "";
        const sources = video.querySelectorAll("source");
        let hasSource = false;

        if (src && (src.includes("blob:") || src.includes("http"))) {
          hasSource = true;
        }

        for (const source of sources) {
          const sSrc = source.src || "";
          if (sSrc) {
            hasSource = true;
            break;
          }
        }

        if (hasSource) {
          log(`✅ Vidéo détectée après ${elapsed}s !`);
          return video;
        }
      }

      // Check for download links
      const dlLink = document.querySelector('a[download], a[href*=".mp4"], button[aria-label*="download" i]');
      if (dlLink && dlLink.offsetParent) {
        log(`✅ Lien de téléchargement trouvé !`);
        return dlLink;
      }

      // Check for errors
      const errorEl = document.querySelector('[class*="error" i], [role="alert"]');
      if (errorEl && errorEl.offsetParent && elapsed > 30) {
        log(`❌ Erreur Grok détectée: ${errorEl.innerText}`, "error");
        return null;
      }

      await sleep(5000);
    }

    log("⚠️ Timeout atteint", "warn");
    return null;
  }

  /**
   * Download the generated video
   */
  async function downloadVideo(element, sceneNum) {
    // If it's a video element
    if (element.tagName === "VIDEO") {
      let src = element.src;

      // Check source children
      if (!src) {
        const source = element.querySelector("source");
        if (source) src = source.src;
      }

      if (src && src.startsWith("http")) {
        chrome.runtime.sendMessage({
          type: "DOWNLOAD_FILE",
          url: src,
          filename: `tiktok-pipeline/videos/scene${sceneNum}.mp4`,
        });
        log(`💾 Vidéo scène ${sceneNum} téléchargée`);
        return true;
      }

      if (src && src.startsWith("blob:")) {
        // Convert blob to downloadable
        try {
          const response = await fetch(src);
          const blob = await response.blob();
          const url = URL.createObjectURL(blob);

          // Create download link
          const a = document.createElement("a");
          a.href = url;
          a.download = `scene${sceneNum}.mp4`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);

          log(`💾 Vidéo scène ${sceneNum} téléchargée (blob)`);
          return true;
        } catch (e) {
          log(`⚠️ Erreur blob: ${e.message}`, "warn");
        }
      }
    }

    // If it's a download link/button
    if (element.tagName === "A") {
      element.click();
      log(`💾 Vidéo scène ${sceneNum} téléchargée via lien`);
      return true;
    }

    if (element.tagName === "BUTTON") {
      element.click();
      log(`💾 Vidéo scène ${sceneNum} téléchargée via bouton`);
      return true;
    }

    return false;
  }

  // ─── Message Listener ─────────────────────
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type !== "GROK_SEND_PROMPT") return;

    (async () => {
      try {
        chrome.runtime.sendMessage({
          type: "GROK_STATUS",
          status: "Envoi du prompt vidéo...",
          sceneNum: msg.sceneNum,
        });

        // TODO: upload image if available
        // For now, just send the text prompt
        await sendMessage(msg.prompt);

        chrome.runtime.sendMessage({
          type: "GROK_STATUS",
          status: "Génération en cours...",
          sceneNum: msg.sceneNum,
        });

        const element = await waitForVideo();

        if (element) {
          await sleep(3000);
          const downloaded = await downloadVideo(element, msg.sceneNum);

          if (downloaded) {
            chrome.runtime.sendMessage({
              type: "GROK_VIDEO_READY",
              sceneNum: msg.sceneNum,
            });
          } else {
            log(`❌ Scène ${msg.sceneNum} : téléchargement échoué`, "error");
          }
        } else {
          log(`❌ Scène ${msg.sceneNum} : pas de vidéo générée`, "error");
        }

        sendResponse({ ok: true });
      } catch (e) {
        log(`❌ Erreur scène ${msg.sceneNum}: ${e.message}`, "error");
        sendResponse({ error: e.message });
      }
    })();

    return true;
  });
})();
