/* ═══════════════════════════════════════════════════════
   TikTok Pipeline — Content Script for Claude.ai
   Injecté automatiquement sur claude.ai/*
   ═══════════════════════════════════════════════════════ */

(() => {
  // Guard against double injection
  if (window.__tiktokPipelineLoaded) return;
  window.__tiktokPipelineLoaded = true;

  console.log("[TikTok Pipeline] Content script Claude.ai chargé.");

  // ─── Helpers ──────────────────────────────

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function log(msg, level = "info") {
    console.log(`[Claude CS] ${msg}`);
    try {
      chrome.runtime.sendMessage({ type: "LOG", level, message: `[Claude] ${msg}` });
    } catch (e) {}
  }

  /**
   * Find the chat input element on Claude.ai
   */
  function findChatInput() {
    const selectors = [
      '.ProseMirror[contenteditable="true"]',
      'div[contenteditable="true"][data-placeholder]',
      'div.ProseMirror',
      'fieldset div[contenteditable="true"]',
      'div[contenteditable="true"]',
    ];

    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && el.offsetHeight > 0) {
        return el;
      }
    }
    return null;
  }

  /**
   * Find the send button
   */
  function findSendButton() {
    const selectors = [
      'button[aria-label="Send Message"]',
      'button[aria-label="Envoyer le message"]',
      'button[aria-label*="Send"]',
      'button[aria-label*="Envoyer"]',
    ];

    for (const sel of selectors) {
      const btns = document.querySelectorAll(sel);
      for (const btn of btns) {
        if (btn.offsetHeight > 0 && !btn.disabled) return btn;
      }
    }

    // Fallback: last enabled button in fieldset
    const fieldset = document.querySelector("fieldset");
    if (fieldset) {
      const buttons = fieldset.querySelectorAll("button");
      for (const btn of [...buttons].reverse()) {
        if (!btn.disabled && btn.offsetHeight > 0) return btn;
      }
    }

    return null;
  }

  /**
   * Type text into the chat input using clipboard paste (most reliable)
   */
  async function typeInChat(text) {
    const input = findChatInput();
    if (!input) {
      throw new Error("Zone de saisie Claude introuvable.");
    }

    input.focus();
    await sleep(300);

    // Clear existing content
    input.innerHTML = "";
    await sleep(100);

    // Use execCommand to insert text (works with ProseMirror)
    document.execCommand("insertText", false, text);
    await sleep(300);

    // Trigger events
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await sleep(500);
  }

  /**
   * Send the chat message
   */
  async function sendChat() {
    await sleep(500);

    const btn = findSendButton();
    if (btn) {
      btn.click();
      log("📤 Message envoyé via bouton");
    } else {
      // Fallback: press Enter
      const input = findChatInput();
      if (input) {
        input.focus();
        input.dispatchEvent(new KeyboardEvent("keydown", {
          key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true,
        }));
        log("📤 Message envoyé via Enter");
      } else {
        throw new Error("Impossible d'envoyer le message : bouton et input introuvables");
      }
    }
  }

  /**
   * Check if Claude is still streaming/thinking
   */
  function isStillStreaming() {
    // Method 1: Stop button visible
    const stopSelectors = [
      'button[aria-label="Stop"]',
      'button[aria-label="Arrêter"]',
      'button[aria-label="Stop Response"]',
      'button[aria-label*="stop" i]',
    ];
    for (const sel of stopSelectors) {
      const btn = document.querySelector(sel);
      if (btn && btn.offsetParent !== null) return true;
    }

    // Method 2: Check for streaming attribute
    const streaming = document.querySelector('[data-is-streaming="true"]');
    if (streaming) return true;

    // Method 3: Check for typing indicator / loading
    const loading = document.querySelector('[class*="typing"]') ||
                    document.querySelector('[class*="loading"]') ||
                    document.querySelector('[class*="spinner"]');
    if (loading && loading.offsetParent !== null) return true;

    return false;
  }

  /**
   * Wait until Claude finishes responding
   */
  async function waitForResponse(timeout = 300000) {
    log("⏳ Attente de la réponse de Claude...");

    // Wait for streaming to START (Claude begins responding)
    let streamStarted = false;
    const startDeadline = Date.now() + 30000; // 30s to start
    while (Date.now() < startDeadline) {
      if (isStillStreaming()) {
        streamStarted = true;
        log("💬 Claude est en train de répondre...");
        break;
      }
      await sleep(1000);
    }

    if (!streamStarted) {
      // Maybe response was instant or we missed it, check for new messages
      log("⚠️ Pas de streaming détecté, vérification de la réponse...");
      await sleep(3000);
      return true;
    }

    // Now wait for streaming to STOP
    const endDeadline = Date.now() + timeout;
    let stableCount = 0;

    while (Date.now() < endDeadline) {
      if (!isStillStreaming()) {
        stableCount++;
        if (stableCount >= 3) {
          // Not streaming for 3 consecutive checks (6 seconds) = done
          log("✅ Réponse complète !");
          await sleep(1000);
          return true;
        }
      } else {
        stableCount = 0;
      }
      await sleep(2000);
    }

    log("⚠️ Timeout atteint (5 min)", "warn");
    return true; // Return true anyway so we can try to extract
  }

  /**
   * Get ALL assistant message elements
   */
  function getAssistantMessages() {
    const results = [];

    // Method 1: data-testid
    const testIdEls = document.querySelectorAll('[data-testid="chat-message-content"]');
    if (testIdEls.length > 0) return [...testIdEls];

    // Method 2: font-claude-message class
    const claudeEls = document.querySelectorAll(".font-claude-message");
    if (claudeEls.length > 0) return [...claudeEls];

    // Method 3: Assistant message containers with prose
    const proseEls = document.querySelectorAll('[class*="prose"]');
    if (proseEls.length > 0) return [...proseEls];

    // Method 4: Any message-like divs
    const msgEls = document.querySelectorAll('[class*="message"]');
    for (const el of msgEls) {
      if (el.innerText.length > 50) results.push(el);
    }
    if (results.length > 0) return results;

    return [];
  }

  /**
   * Get the last assistant message text
   */
  function getLastAssistantMessage() {
    const messages = getAssistantMessages();
    if (messages.length > 0) {
      const lastMsg = messages[messages.length - 1];
      return lastMsg.innerText || lastMsg.textContent || "";
    }

    // Ultimate fallback: get text from main content area
    const main = document.querySelector("main") || document.querySelector('[role="main"]');
    if (main) {
      // Get the last big text block
      const allText = main.innerText;
      const parts = allText.split(/\n{3,}/);
      return parts[parts.length - 1] || allText;
    }

    return "";
  }

  /**
   * Extract JSON array from text
   */
  function extractJSON(text) {
    // Try code block first (```json ... ```)
    const codeBlockRegex = /```(?:json)?\s*([\s\S]*?)```/g;
    let match;
    while ((match = codeBlockRegex.exec(text)) !== null) {
      try {
        const data = JSON.parse(match[1].trim());
        if (Array.isArray(data) && data.length > 0) return data;
      } catch (e) {}
    }

    // Try to find a JSON array in the raw text
    // Look for opening [ and find its matching ]
    const startIdx = text.indexOf("[");
    if (startIdx !== -1) {
      let depth = 0;
      for (let i = startIdx; i < text.length; i++) {
        if (text[i] === "[") depth++;
        if (text[i] === "]") depth--;
        if (depth === 0) {
          try {
            const data = JSON.parse(text.substring(startIdx, i + 1));
            if (Array.isArray(data) && data.length > 0) return data;
          } catch (e) {}
          break;
        }
      }
    }

    return null;
  }

  // ─── Message Listener ─────────────────────
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type !== "CLAUDE_SEND_PROMPT") return;

    console.log("[Claude CS] Received command:", msg.action);

    (async () => {
      try {
        // Type and send the prompt
        log("✏️ Saisie du prompt...");
        await typeInChat(msg.prompt);
        await sleep(500);
        await sendChat();

        chrome.runtime.sendMessage({
          type: "CLAUDE_STATUS",
          status: "Message envoyé, attente de la réponse...",
        });

        // Wait for response
        const done = await waitForResponse();

        // Get the response text
        const responseText = getLastAssistantMessage();
        log(`📝 Réponse reçue : ${responseText.length} caractères`);

        if (!responseText || responseText.length < 50) {
          log("⚠️ Réponse trop courte ou vide", "warn");
          sendResponse({ error: "Réponse vide ou trop courte" });
          return;
        }

        if (msg.action === "generate_ideas") {
          chrome.runtime.sendMessage({
            type: "CLAUDE_IDEAS_READY",
            text: responseText,
          });
          log("✅ Idées envoyées au popup !");
        } else if (msg.action === "generate_scenes") {
          const scenes = extractJSON(responseText);
          if (scenes && scenes.length > 0) {
            log(`✅ ${scenes.length} scènes extraites du JSON !`);
            chrome.runtime.sendMessage({
              type: "CLAUDE_SCENES_READY",
              scenes,
            });
          } else {
            log("⚠️ Pas de JSON trouvé, envoi du texte brut...", "warn");
            chrome.runtime.sendMessage({
              type: "CLAUDE_RESPONSE_TEXT",
              text: responseText,
            });
          }
        }

        sendResponse({ ok: true });
      } catch (e) {
        log(`❌ Erreur : ${e.message}`, "error");
        sendResponse({ error: e.message });
      }
    })();

    return true; // Keep the message channel open for async response
  });
})();
