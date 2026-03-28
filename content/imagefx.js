/* ═══════════════════════════════════════════════════════
   TikTok Pipeline — Content Script for Google ImageFX / Flow
   Injecté automatiquement sur labs.google/*
   ═══════════════════════════════════════════════════════ */

(() => {
  if (window.__tiktokImageFXLoaded) return;
  window.__tiktokImageFXLoaded = true;

  console.log("[TikTok Pipeline] Content script ImageFX/Flow chargé.");

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function log(msg, level = "info") {
    console.log(`[ImageFX CS] ${msg}`);
    try {
      chrome.runtime.sendMessage({ type: "LOG", level, message: `[ImageFX] ${msg}` });
    } catch (e) {}
  }

  /**
   * Traverse the active DOM and all ShadowRoots to find matching elements.
   * Required for Google Labs (Lit/Material 3 Web Components).
   */
  function findAll(selector, root = document) {
    const results = Array.from(root.querySelectorAll(selector));
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    while (walker.nextNode()) {
      if (walker.currentNode.shadowRoot) {
        results.push(...findAll(selector, walker.currentNode.shadowRoot));
      }
    }
    return results;
  }

  /**
   * Find the prompt input on ImageFX / Flow by piercing Shadow DOMs
   */
  function findPromptInput() {
    // Dans Flow (qui ressemble à Notion), c'est souvent un contenteditable
    const editables = findAll('[contenteditable="true"]');
    // Prendre le dernier (souvent le nouveau bloc vide en bas)
    if (editables.length > 0) {
      const target = editables[editables.length - 1];
      if (target.offsetWidth > 0 && target.offsetHeight > 0) return target;
    }

    // Sinons textareas classiques (ImageFX normal, caché dans le Shadow DOM)
    const textareas = findAll("textarea");
    textareas.sort((a, b) => (b.offsetWidth * b.offsetHeight) - (a.offsetWidth * a.offsetHeight));
    if (textareas.length > 0 && textareas[0].offsetWidth > 0) {
      return textareas[0];
    }

    return null;
  }

  /**
  /**
   * Inject text directly into the element and force UI frameworks to see it.
   */
  async function injectTextDirectly(element, text) {
    element.focus();
    await sleep(200);

    // Si on a un composant Lit (Google) ou React, la propriété value est la clé
    if (element.tagName === "TEXTAREA" || element.tagName === "INPUT") {
      log("📝 Injection dans un champ TEXTAREA/INPUT natif");
      
      const lastValue = element.value || "";
      
      // Essaie de bypasser le setter de React/Lit
      const setter = Object.getOwnPropertyDescriptor(
        window[element.tagName === "TEXTAREA" ? "HTMLTextAreaElement" : "HTMLInputElement"].prototype,
        "value"
      )?.set;
      
      if (setter) {
        setter.call(element, text);
      } else {
        element.value = text;
      }
      
      // React 16+ hack: _valueTracker
      if (element._valueTracker) {
        element._valueTracker.setValue(lastValue);
      }
    } else {
      log("📝 Injection dans un champ ContentEditable");
      element.innerText = text;
    }

    // Événements indispensables pour réveiller les frameworks (Lit/React)
    element.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    element.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    
    // Fallback: clipboard pure
    try {
      await navigator.clipboard.writeText(text);
      const pasteEvent = new ClipboardEvent("paste", {
        bubbles: true, cancelable: true, composed: true,
        clipboardData: new DataTransfer()
      });
      pasteEvent.clipboardData.setData("text/plain", text);
      element.dispatchEvent(pasteEvent);
    } catch(e) { /* ignore */ }

    await sleep(500);

    const checkVal = element.value || element.innerText || "";
    if (checkVal.length >= Math.min(text.length, 5)) {
      log("✅ Texte correctement injecté !");
      return true;
    }
    log("⚠️ Le texte n'apparaît pas dans la valeur de l'élément.");
    return false;
  }

  /**
   * Find and click the generate/submit button, or press Enter
   */
  async function clickGenerate() {
    await sleep(500);

    // Flow est souvent validé par "Enter" ou "Shift+Enter" sur le bloc contenteditable.
    // Avant de chercher des boutons, on envoie "Enter" à l'élément actif s'il y a pas de bouton évident.
    const input = findPromptInput();

    const btnSelectors = [
      'button[type="submit"]',
      'button[aria-label*="generate" i]',
      'button[aria-label*="créer" i]',
      'button[aria-label*="run" i]',
      '.run-button', // Flow utilise parfois des classes explicites
    ];

    for (const sel of btnSelectors) {
      const btns = findAll(sel);
      for (const btn of btns) {
        if (btn.offsetHeight > 0 && !btn.disabled) {
          btn.click();
          log(`🖱️ Bouton cliqué : ${sel}`);
          return true;
        }
      }
    }

    // Si on est sur Flow (contenteditable), valider avec ENTER (ou CMD+ENTER)
    if (input) {
      log("⌨️ Bouton introuvable, validation avec Enter/Cmd+Enter...");
      
      // Essai 1 : Enter normal
      input.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Enter", code: "Enter", keyCode: 13, bubbles: true, composed: true,
      }));
      
      await sleep(200);
      
      // Essai 2 : Cmd/Ctrl + Enter (souvent utilisé dans les éditeurs de type Notion/Flow pour valider)
      input.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Enter", code: "Enter", keyCode: 13, metaKey: true, ctrlKey: true, bubbles: true, composed: true,
      }));
      
      return true;
    }

    return false;
  }

  /**
   * Submit prompt: type it and click generate
   */
  async function submitPrompt(prompt) {
    const input = findPromptInput();
    if (!input) {
      throw new Error("Zone de saisie introuvable sur la page.");
    }

    log(`🎯 Zone de saisie trouvée : ${input.tagName.toLowerCase()}`);
    
    await injectTextDirectly(input, prompt);
    await sleep(800);

    const clicked = await clickGenerate();
    if (!clicked) {
      log("⚠️ Bouton Generate introuvable", "warn");
    }

    log("📤 Prompt soumis");
  }

  /**
   * Wait for image generation to complete
   */
  async function waitForImage(timeout = 180000) {
    log("⏳ Attente de la génération...");
    const deadline = Date.now() + timeout;

    const initialImages = new Set();
    document.querySelectorAll("img").forEach((img) => {
      if (img.src) initialImages.add(img.src);
    });

    await sleep(5000);

    while (Date.now() < deadline) {
      const images = document.querySelectorAll("img");
      for (const img of images) {
        const src = img.src || "";
        const w = img.naturalWidth || 0;
        // On Flow, images gènérées ont souvent blob:, data: ou URL googleusercontent
        if (w > 200 && !initialImages.has(src) &&
          (src.includes("blob:") || src.includes("lh3.googleusercontent") || src.includes("data:") || src.includes("storage"))) {
          log("✅ Image générée trouvée !");
          return img;
        }
      }

      await sleep(3000);
    }

    log("⚠️ Timeout atteint (3 min)", "warn");
    return null;
  }

  /**
   * Extract image as data URL
   */
  async function extractImageDataUrl(element) {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = element.naturalWidth || element.width;
      canvas.height = element.naturalHeight || element.height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(element, 0, 0);
      return canvas.toDataURL("image/png");
    } catch (e) {
      log(`⚠️ Canvas extraction failed (CORS), fallback URL : ${element.src.substring(0, 50)}...`);
      return element.src;
    }
  }

  // ─── Message Listener ─────────────────────
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type !== "IMAGEFX_SEND_PROMPT") return;

    (async () => {
      try {
        chrome.runtime.sendMessage({
          type: "IMAGEFX_STATUS", status: "Envoi du prompt...", sceneNum: msg.sceneNum,
        });

        await submitPrompt(msg.prompt);

        chrome.runtime.sendMessage({
          type: "IMAGEFX_STATUS", status: "Génération en cours...", sceneNum: msg.sceneNum,
        });

        const imgElement = await waitForImage();

        if (imgElement) {
          await sleep(2000);
          const dataUrl = await extractImageDataUrl(imgElement);

          if (dataUrl) {
            chrome.runtime.sendMessage({
              type: "DOWNLOAD_FILE",
              url: dataUrl.startsWith("data:") ? dataUrl : imgElement.src || dataUrl,
              filename: `tiktok-pipeline/images/scene${msg.sceneNum}.png`,
            });
            chrome.runtime.sendMessage({
              type: "IMAGEFX_IMAGE_READY", sceneNum: msg.sceneNum, dataUrl: (dataUrl || "").substring(0, 50) + "...",
            });
          }
        } else {
          log(`❌ Scène ${msg.sceneNum} : timeout génération`, "error");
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
