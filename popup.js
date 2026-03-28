/* ═══════════════════════════════════════════════════════
   TikTok Pipeline — Popup Controller (v2 – Full Control)
   ═══════════════════════════════════════════════════════ */

const $ = (id) => document.getElementById(id);
const logEl = $("log");

let scenes = [];

// ─── Logging ──────────────────────────────
function log(msg, level = "info") {
  const entry = document.createElement("div");
  entry.className = `entry ${level}`;
  const now = new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  entry.textContent = `[${now}] ${msg}`;
  logEl.appendChild(entry);
  logEl.scrollTop = logEl.scrollHeight;
}

function toast(msg) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 1600);
}

function setStatus(stepNum, status) {
  const badge = $(`step${stepNum}-status`);
  const labels = { running: "En cours…", done: "✅ Terminé", error: "❌ Erreur" };
  badge.textContent = labels[status] || "Prêt";
  badge.className = `status-badge ${status || ""}`;
}

// ─── Accordion toggle ────────────────────
document.querySelectorAll(".step-header").forEach((header) => {
  header.addEventListener("click", () => {
    const bodyId = header.dataset.toggle;
    const body = $(bodyId);
    if (body) {
      body.classList.toggle("hidden");
      header.classList.toggle("collapsed");
    }
  });
});

// ─── Copy / Paste buttons ────────────────
document.querySelectorAll("[data-copy]").forEach((btn) => {
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const target = $(btn.dataset.copy);
    if (target) {
      navigator.clipboard.writeText(target.value || target.textContent);
      toast("📋 Copié !");
    }
  });
});

document.querySelectorAll("[data-paste]").forEach((btn) => {
  btn.addEventListener("click", async (e) => {
    e.stopPropagation();
    const target = $(btn.dataset.paste);
    if (target) {
      try {
        const text = await navigator.clipboard.readText();
        target.value = text;
        toast("📥 Collé !");
      } catch (err) {
        toast("⚠️ Accès presse-papier refusé");
      }
    }
  });
});

// ─── Clear log ───────────────────────────
$("btn-clear-log").addEventListener("click", () => {
  logEl.innerHTML = "";
  toast("🗑️ Journal effacé");
});

// ─── Reset all ───────────────────────────
$("btn-reset").addEventListener("click", () => {
  if (confirm("Réinitialiser tout le pipeline ? Les scènes et idées seront effacées.")) {
    chrome.storage.local.clear();
    scenes = [];
    $("step1-ideas").value = "";
    $("step2-scenes").value = "";
    $("step2-manual").value = "";
    $("step1-result").style.display = "none";
    $("step1-choice-row").style.display = "none";
    $("step2-result").style.display = "none";
    $("step3-scenes-list").innerHTML = '<p class="placeholder-text">Charge d\'abord les scènes (étape 2)</p>';
    $("step4-scenes-list").innerHTML = '<p class="placeholder-text">Charge d\'abord les scènes (étape 2)</p>';
    [1, 2, 3, 4].forEach((n) => setStatus(n, ""));
    logEl.innerHTML = "";
    log("🔄 Pipeline réinitialisé.");
    toast("🔄 Réinitialisé");
  }
});

// ─── Helper: update prompt text from settings
function getStep1Prompt() {
  const n = parseInt($("numStories").value) || 20;
  return `Lance l'étape 1 : génère ${n} idées d'histoires virales.`;
}

function getStep2Prompt(choice) {
  const n = parseInt($("numScenes").value) || 10;
  return `Je choisis l'histoire n°${choice}. Lance l'étape 2 avec ${n} scènes minimum.

IMPORTANT : Réponds UNIQUEMENT avec un bloc de code JSON. Le JSON doit être un tableau d'objets contenant :
- "scene" : numéro
- "scene_name" : nom
- "context_fr" : contexte en français
- "image_prompt" : prompt image détaillé en anglais
- "video_prompt" : prompt vidéo détaillé en anglais`;
}

// Auto-update step 1 prompt when numStories changes
$("numStories").addEventListener("change", () => {
  $("step1-prompt").value = getStep1Prompt();
});

// ═══════════════════════════════════════════
// STEP 1: Claude — Generate Ideas
// ═══════════════════════════════════════════
$("btn-step1").addEventListener("click", () => {
  const prompt = $("step1-prompt").value.trim();
  if (!prompt) { log("⚠️ Prompt vide", "warn"); return; }

  setStatus(1, "running");
  $("btn-step1").disabled = true;
  chrome.storage.local.set({ runningStep: 1 });
  log("🎬 Étape 1 : Envoi du prompt à Claude...");

  chrome.runtime.sendMessage(
    { type: "CLAUDE_SEND_PROMPT", prompt, action: "generate_ideas" },
    (response) => {
      if (response?.error) {
        log(`❌ Erreur : ${response.error}`, "error");
        setStatus(1, "error");
        $("btn-step1").disabled = false;
        chrome.storage.local.remove("runningStep");
      }
    }
  );
});

// ─── Choose story ────────────────────────
$("btn-choose").addEventListener("click", () => {
  const choice = parseInt($("storyChoice").value);
  if (!choice || choice < 1) { log("⚠️ Choisis un numéro valide", "warn"); return; }

  // Update step 2 prompt
  $("step2-prompt").value = getStep2Prompt(choice);
  toast(`✅ Histoire n°${choice} → prompt étape 2 préparé`);
  log(`✅ Histoire n°${choice} choisie. Prompt étape 2 prêt. Clique sur "Lancer Étape 2".`);

  // Open step 2 body
  const body2 = $("step2-body");
  body2.classList.remove("hidden");
});

// ═══════════════════════════════════════════
// STEP 2: Claude — Generate Scenes
// ═══════════════════════════════════════════
$("btn-step2").addEventListener("click", () => {
  const prompt = $("step2-prompt").value.trim();
  if (!prompt) { log("⚠️ Prompt vide", "warn"); return; }

  setStatus(2, "running");
  $("btn-step2").disabled = true;
  chrome.storage.local.set({ runningStep: 2 });
  log("🎬 Étape 2 : Envoi du prompt à Claude pour les scènes...");

  chrome.runtime.sendMessage(
    { type: "CLAUDE_SEND_PROMPT", prompt, action: "generate_scenes" },
    (response) => {
      if (response?.error) {
        log(`❌ Erreur : ${response.error}`, "error");
        setStatus(2, "error");
        $("btn-step2").disabled = false;
        chrome.storage.local.remove("runningStep");
      }
    }
  );
});

// ─── Load JSON manually ──────────────────
$("btn-load-json").addEventListener("click", () => {
  const text = $("step2-manual").value.trim();
  if (!text) { log("⚠️ Colle du JSON dans le champ", "warn"); return; }

  try {
    let data;
    // Try to extract JSON from markdown code blocks
    const codeBlockMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (codeBlockMatch) {
      data = JSON.parse(codeBlockMatch[1].trim());
    } else {
      data = JSON.parse(text);
    }

    if (!Array.isArray(data) || data.length === 0) {
      log("⚠️ Le JSON doit être un tableau non vide", "warn");
      return;
    }

    loadScenes(data);
    toast(`✅ ${data.length} scènes chargées`);
  } catch (e) {
    log(`❌ JSON invalide : ${e.message}`, "error");
  }
});

// ═══════════════════════════════════════════
// Load scenes into steps 3 & 4
// ═══════════════════════════════════════════
function loadScenes(data) {
  scenes = data;
  chrome.storage.local.set({ scenes });

  // Update step 2 result
  $("step2-result").style.display = "block";
  $("step2-scenes").value = JSON.stringify(data, null, 2);

  setStatus(2, "done");
  $("btn-step2").disabled = false;
  chrome.storage.local.remove("runningStep");
  log(`✅ ${data.length} scènes chargées !`, "success");

  // Populate step 3 (images)
  renderSceneCards("step3-scenes-list", "image_prompt", "img");

  // Populate step 4 (videos)
  renderSceneCards("step4-scenes-list", "video_prompt", "vid");
}

function renderSceneCards(containerId, promptField, prefix) {
  const container = $(containerId);
  container.innerHTML = "";

  scenes.forEach((scene, idx) => {
    const card = document.createElement("div");
    card.className = "scene-card";
    card.id = `${prefix}-card-${scene.scene}`;

    const promptText = scene[promptField] || "";
    const sceneName = scene.scene_name || `Scène ${scene.scene}`;

    card.innerHTML = `
      <div class="scene-card-header">
        <span>🎬 ${scene.scene}. ${sceneName}</span>
        <div class="scene-card-actions">
          <button class="btn-sm" data-copy-field="${prefix}-prompt-${scene.scene}" title="Copier">📋</button>
          <button class="btn-sm ${prefix}-run-single" data-scene="${scene.scene}" title="Lancer cette scène seule">▶</button>
        </div>
      </div>
      <textarea id="${prefix}-prompt-${scene.scene}" rows="3">${promptText}</textarea>
      <div class="scene-status" id="${prefix}-status-${scene.scene}"></div>
    `;
    container.appendChild(card);
  });

  // Bind copy buttons
  container.querySelectorAll("[data-copy-field]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const ta = $(btn.dataset.copyField);
      if (ta) { navigator.clipboard.writeText(ta.value); toast("📋 Copié !"); }
    });
  });

  // Bind single run buttons
  if (prefix === "img") {
    container.querySelectorAll(".img-run-single").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sceneNum = parseInt(btn.dataset.scene);
        const prompt = $(`img-prompt-${sceneNum}`).value;
        runSingleImage(sceneNum, prompt);
      });
    });
  } else if (prefix === "vid") {
    container.querySelectorAll(".vid-run-single").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sceneNum = parseInt(btn.dataset.scene);
        const prompt = $(`vid-prompt-${sceneNum}`).value;
        runSingleVideo(sceneNum, prompt);
      });
    });
  }
}

// ═══════════════════════════════════════════
// STEP 3: ImageFX — Generate Images
// ═══════════════════════════════════════════
$("btn-step3").addEventListener("click", async () => {
  if (scenes.length === 0) { log("⚠️ Pas de scènes. Charge d'abord.", "warn"); return; }

  setStatus(3, "running");
  $("btn-step3").disabled = true;
  chrome.storage.local.set({ runningStep: 3 });
  log("🖼️ Étape 3 : Génération de toutes les images...");

  for (const scene of scenes) {
    const prompt = $(`img-prompt-${scene.scene}`)?.value || scene.image_prompt;
    await runSingleImage(scene.scene, prompt);
    await sleep(5000);
  }
});

function runSingleImage(sceneNum, prompt) {
  const statusEl = $(`img-status-${sceneNum}`);
  if (statusEl) { statusEl.textContent = "⏳ En cours..."; statusEl.className = "scene-status"; }
  log(`🖼️ Scène ${sceneNum} : envoi du prompt image...`);

  chrome.runtime.sendMessage({
    type: "IMAGEFX_SEND_PROMPT",
    prompt,
    sceneNum,
    action: "generate_image",
  });
}

// ═══════════════════════════════════════════
// STEP 4: Grok — Generate Videos
// ═══════════════════════════════════════════
$("btn-step4").addEventListener("click", async () => {
  if (scenes.length === 0) { log("⚠️ Pas de scènes chargées.", "warn"); return; }

  setStatus(4, "running");
  $("btn-step4").disabled = true;
  chrome.storage.local.set({ runningStep: 4 });
  log("🎬 Étape 4 : Génération de toutes les vidéos...");

  for (const scene of scenes) {
    const prompt = $(`vid-prompt-${scene.scene}`)?.value || scene.video_prompt;
    await runSingleVideo(scene.scene, prompt);
    await sleep(5000);
  }
});

function runSingleVideo(sceneNum, prompt) {
  const statusEl = $(`vid-status-${sceneNum}`);
  if (statusEl) { statusEl.textContent = "⏳ En cours..."; statusEl.className = "scene-status"; }
  log(`🎬 Scène ${sceneNum} : envoi du prompt vidéo...`);

  chrome.runtime.sendMessage({
    type: "GROK_SEND_PROMPT",
    prompt,
    sceneNum,
    action: "generate_video",
  });
}

// ═══════════════════════════════════════════
// Listen for messages from background
// ═══════════════════════════════════════════
chrome.runtime.onMessage.addListener((msg) => {
  switch (msg.type) {
    case "IDEAS_RECEIVED":
      $("step1-result").style.display = "block";
      $("step1-ideas").value = msg.text;
      $("step1-choice-row").style.display = "flex";
      setStatus(1, "done");
      $("btn-step1").disabled = false;
      chrome.storage.local.set({ ideas: msg.text });
      chrome.storage.local.remove("runningStep");
      log("✅ Idées reçues ! Choisis une histoire, puis clique Valider.", "success");
      break;

    case "SCENES_RECEIVED":
      loadScenes(msg.scenes);
      break;

    case "CLAUDE_STATUS":
      log(`Claude : ${msg.status}`);
      break;

    case "CLAUDE_RESPONSE_TEXT":
      log(`⚠️ Claude a répondu (pas de JSON). ${msg.text.length} caractères.`, "warn");
      $("step2-result").style.display = "block";
      $("step2-scenes").value = msg.text;
      setStatus(2, "error");
      $("btn-step2").disabled = false;
      chrome.storage.local.remove("runningStep");
      break;

    case "IMAGE_PROGRESS": {
      const statusEl = $(`img-status-${msg.sceneNum}`);
      if (statusEl) {
        statusEl.textContent = msg.status === "done" ? "✅ Image générée" : "❌ Erreur";
        statusEl.className = `scene-status ${msg.status}`;
      }
      // Check if all done
      const allImgDone = scenes.every((s) => {
        const se = $(`img-status-${s.scene}`);
        return se && se.classList.contains("done");
      });
      if (allImgDone) {
        setStatus(3, "done");
        $("btn-step3").disabled = false;
        chrome.storage.local.remove("runningStep");
        log("✅ Toutes les images générées !", "success");
      }
      break;
    }

    case "IMAGEFX_STATUS":
      log(`ImageFX scène ${msg.sceneNum} : ${msg.status}`);
      break;

    case "VIDEO_PROGRESS": {
      const statusEl = $(`vid-status-${msg.sceneNum}`);
      if (statusEl) {
        statusEl.textContent = msg.status === "done" ? "✅ Vidéo générée" : "❌ Erreur";
        statusEl.className = `scene-status ${msg.status}`;
      }
      const allVidDone = scenes.every((s) => {
        const se = $(`vid-status-${s.scene}`);
        return se && se.classList.contains("done");
      });
      if (allVidDone) {
        setStatus(4, "done");
        $("btn-step4").disabled = false;
        chrome.storage.local.remove("runningStep");
        log("🎉 Toutes les vidéos générées ! Pipeline terminé.", "success");
      }
      break;
    }

    case "GROK_STATUS":
      log(`Grok scène ${msg.sceneNum} : ${msg.status}`);
      break;

    case "LOG":
      log(msg.message, msg.level || "info");
      break;
  }
});

// ═══════════════════════════════════════════
// Init: Restore state from storage
// ═══════════════════════════════════════════
chrome.storage.local.get(["scenes", "ideas", "runningStep"], (data) => {
  // Restore scenes (includes populating steps 3 & 4)
  if (data.scenes && data.scenes.length) {
    loadScenes(data.scenes);
    setStatus(1, "done");
    log(`📋 ${data.scenes.length} scènes restaurées.`);
  }
  // Restore ideas only
  else if (data.ideas) {
    $("step1-result").style.display = "block";
    $("step1-ideas").value = data.ideas;
    $("step1-choice-row").style.display = "flex";
    setStatus(1, "done");
    log("📋 Idées restaurées. Choisis une histoire.");
  }

  // Restore running indicator
  if (data.runningStep) {
    setStatus(data.runningStep, "running");
  }
});

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

log("🚀 Extension TikTok Pipeline v2 prête.");
