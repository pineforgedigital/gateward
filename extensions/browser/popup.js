import {
  createEncryptedTransfer,
  StorageCorsOriginError,
  testConnection,
} from "./api.js";
import { MAX_BUNDLE_FILES, zeroBytes } from "./crypto.js";
import {
  DEFAULT_SERVER_ORIGIN,
  isValidApiKeyFormat,
  loadSettings,
  normalizeServerOrigin,
  saveSettings,
  wipeSettings,
} from "./storage.js";

function getExtApi() {
  return globalThis.browser ?? globalThis.chrome;
}

const state = {
  mode: "secret",
  settings: {
    serverOrigin: DEFAULT_SERVER_ORIGIN,
    apiKey: "",
  },
  selectedFiles: [],
  busy: false,
  lastGeneratedUrl: "",
  pendingCorsRetry: null,
};

const el = {
  statusSubtitle: document.getElementById("status-subtitle"),
  connectionPill: document.getElementById("connection-pill"),
  settingsToggleBtn: document.getElementById("settings-toggle-btn"),
  bannerUnconfigured: document.getElementById("banner-unconfigured"),
  openSettingsInlineBtn: document.getElementById("open-settings-inline-btn"),
  errorBanner: document.getElementById("error-banner"),
  errorMessage: document.getElementById("error-message"),
  dismissErrorBtn: document.getElementById("dismiss-error-btn"),
  encryptView: document.getElementById("encrypt-view"),
  settingsView: document.getElementById("settings-view"),
  tabSecret: document.getElementById("tab-secret"),
  tabFiles: document.getElementById("tab-files"),
  panelSecret: document.getElementById("panel-secret"),
  panelFiles: document.getElementById("panel-files"),
  selectionNotice: document.getElementById("selection-notice"),
  clearSecretBtn: document.getElementById("clear-secret-btn"),
  secretTextarea: document.getElementById("secret-textarea"),
  fileInput: document.getElementById("file-input"),
  fileSummary: document.getElementById("file-summary"),
  clearFilesBtn: document.getElementById("clear-files-btn"),
  fileList: document.getElementById("file-list"),
  ttlSelect: document.getElementById("ttl-select"),
  burnCheckbox: document.getElementById("burn-checkbox"),
  encryptBtn: document.getElementById("encrypt-btn"),
  progressBox: document.getElementById("progress-box"),
  progressLabel: document.getElementById("progress-label"),
  progressPercent: document.getElementById("progress-percent"),
  progressBar: document.getElementById("progress-bar"),
  corsPermissionBox: document.getElementById("cors-permission-box"),
  corsOriginText: document.getElementById("cors-origin-text"),
  grantStorageBtn: document.getElementById("grant-storage-btn"),
  cancelStorageBtn: document.getElementById("cancel-storage-btn"),
  resultBox: document.getElementById("result-box"),
  resultUrlInput: document.getElementById("result-url-input"),
  copyAgainBtn: document.getElementById("copy-again-btn"),
  openLinkBtn: document.getElementById("open-link-btn"),
  resetResultBtn: document.getElementById("reset-result-btn"),
  backToEncryptBtn: document.getElementById("back-to-encrypt-btn"),
  serverOriginInput: document.getElementById("server-origin-input"),
  apiKeyInput: document.getElementById("api-key-input"),
  openDevConsoleBtn: document.getElementById("open-dev-console-btn"),
  saveSettingsBtn: document.getElementById("save-settings-btn"),
  testConnectionBtn: document.getElementById("test-connection-btn"),
  settingsStatus: document.getElementById("settings-status"),
  wipeSettingsBtn: document.getElementById("wipe-settings-btn"),
};

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function showError(message) {
  el.errorMessage.textContent = message;
  el.errorBanner.classList.remove("hidden");
}

function clearError() {
  el.errorMessage.textContent = "";
  el.errorBanner.classList.add("hidden");
}

function setSettingsStatus(message, variant) {
  el.settingsStatus.textContent = message;
  el.settingsStatus.className = "banner";
  if (variant === "success") {
    el.settingsStatus.classList.add("banner-success");
  } else if (variant === "error") {
    el.settingsStatus.classList.add("banner-error");
  } else {
    el.settingsStatus.classList.add("banner-warn");
  }
}

function clearSettingsStatus() {
  el.settingsStatus.textContent = "";
  el.settingsStatus.className = "banner hidden";
}

function clearCorsRetryState() {
  if (state.pendingCorsRetry?.resumeState?.mtk) {
    zeroBytes(state.pendingCorsRetry.resumeState.mtk);
  }
  state.pendingCorsRetry = null;
  el.corsPermissionBox.classList.add("hidden");
  el.corsOriginText.textContent = "";
}

function clearSensitiveResult() {
  state.lastGeneratedUrl = "";
  el.resultUrlInput.value = "";
  el.resultBox.classList.add("hidden");
}

function clearSensitiveInputs() {
  el.secretTextarea.value = "";
  el.selectionNotice.classList.add("hidden");
  state.selectedFiles = [];
  el.fileInput.value = "";
  renderSelectedFiles();
}

function scrubAllEphemeralState() {
  clearSensitiveInputs();
  clearSensitiveResult();
  clearCorsRetryState();
}

function renderHeaderState() {
  const configured = Boolean(state.settings.apiKey);
  el.statusSubtitle.textContent = state.settings.serverOrigin;

  if (configured) {
    el.connectionPill.textContent = "Ready";
    el.connectionPill.className = "pill pill-ready";
    el.bannerUnconfigured.classList.add("hidden");
  } else {
    el.connectionPill.textContent = "Not connected";
    el.connectionPill.className = "pill pill-muted";
    el.bannerUnconfigured.classList.remove("hidden");
  }
}

function switchView(view) {
  const showSettings = view === "settings";
  el.encryptView.classList.toggle("hidden", showSettings);
  el.settingsView.classList.toggle("hidden", !showSettings);
  el.settingsToggleBtn.setAttribute("aria-expanded", String(showSettings));
  el.settingsToggleBtn.textContent = showSettings ? "Encrypt" : "Settings";
  clearError();
  if (showSettings) {
    el.serverOriginInput.value = state.settings.serverOrigin;
    el.apiKeyInput.value = state.settings.apiKey;
    clearSettingsStatus();
  }
}

function switchMode(mode) {
  state.mode = mode;
  const isSecret = mode === "secret";
  el.tabSecret.classList.toggle("seg-btn-active", isSecret);
  el.tabFiles.classList.toggle("seg-btn-active", !isSecret);
  el.tabSecret.setAttribute("aria-selected", String(isSecret));
  el.tabFiles.setAttribute("aria-selected", String(!isSecret));
  el.panelSecret.classList.toggle("hidden", !isSecret);
  el.panelFiles.classList.toggle("hidden", isSecret);
  clearError();
}

function renderSelectedFiles() {
  const files = state.selectedFiles;
  el.fileList.textContent = "";

  if (!files.length) {
    el.fileSummary.textContent = "No files selected";
    el.clearFilesBtn.classList.add("hidden");
    el.fileList.classList.add("hidden");
    return;
  }

  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  el.fileSummary.textContent = `${files.length} file${files.length === 1 ? "" : "s"} (${formatBytes(totalBytes)})`;
  el.clearFilesBtn.classList.remove("hidden");
  el.fileList.classList.remove("hidden");

  for (const file of files) {
    const li = document.createElement("li");
    li.textContent = `${file.name} (${formatBytes(file.size)})`;
    el.fileList.appendChild(li);
  }
}

async function copyToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return true;
  }
  return false;
}

async function ensureOriginPermission(origin) {
  const api = getExtApi();
  if (!api?.permissions?.contains || !api?.permissions?.request) {
    return true;
  }
  const pattern = `${origin}/*`;
  const alreadyGranted = await api.permissions.contains({ origins: [pattern] });
  if (alreadyGranted) {
    return true;
  }
  return api.permissions.request({ origins: [pattern] });
}

function setBusy(busy) {
  state.busy = busy;
  el.encryptBtn.disabled = busy;
  el.saveSettingsBtn.disabled = busy;
  el.testConnectionBtn.disabled = busy;
  el.wipeSettingsBtn.disabled = busy;
}

function updateProgress({ phase, completedChunks, totalChunks, uploadedBytes, totalBytes }) {
  el.progressBox.classList.remove("hidden");
  let pct = 0;
  if (phase === "completing") {
    pct = 100;
    el.progressLabel.textContent = "Finalizing encrypted transfer...";
  } else if (phase === "init") {
    pct = 5;
    el.progressLabel.textContent = "Preparing transfer...";
  } else {
    pct =
      totalBytes > 0
        ? Math.min(98, Math.max(5, Math.round((uploadedBytes / totalBytes) * 95)))
        : Math.round((completedChunks / Math.max(1, totalChunks)) * 95);
    el.progressLabel.textContent = `Encrypting & uploading chunk ${Math.min(completedChunks + 1, totalChunks)} of ${totalChunks}...`;
  }
  el.progressPercent.textContent = `${pct}%`;
  el.progressBar.value = pct;
}

async function runTransfer(resumeOptions = null) {
  clearError();
  clearSensitiveResult();

  if (!state.settings.apiKey) {
    switchView("settings");
    setSettingsStatus(
      "Save a scoped gw_live_... API key before encrypting.",
      "warn",
    );
    return;
  }

  const mode = resumeOptions ? resumeOptions.mode : state.mode;
  const secretText = resumeOptions
    ? resumeOptions.secretText
    : el.secretTextarea.value;
  const files = resumeOptions ? resumeOptions.files : state.selectedFiles;
  const ttlSeconds = resumeOptions
    ? resumeOptions.ttlSeconds
    : Number.parseInt(el.ttlSelect.value, 10);
  const burnAfterView = resumeOptions
    ? resumeOptions.burnAfterView
    : el.burnCheckbox.checked;

  if (mode === "secret" && secretText.length === 0) {
    showError("Enter or paste a secret to encrypt.");
    return;
  }
  if (mode === "files" && files.length === 0) {
    showError("Choose one or more files to encrypt.");
    return;
  }
  if (mode === "files" && files.length > MAX_BUNDLE_FILES) {
    showError(`Bundles support at most ${MAX_BUNDLE_FILES} files.`);
    return;
  }

  const granted = await ensureOriginPermission(state.settings.serverOrigin);
  if (!granted) {
    showError(
      `Host access for ${state.settings.serverOrigin} is required to initialize transfers.`,
    );
    return;
  }

  setBusy(true);
  try {
    const result = await createEncryptedTransfer({
      serverOrigin: state.settings.serverOrigin,
      apiKey: state.settings.apiKey,
      mode,
      secretText,
      files,
      ttlSeconds,
      burnAfterView,
      onProgress: updateProgress,
      resumeState: resumeOptions ? resumeOptions.resumeState : null,
    });

    clearCorsRetryState();
    clearSensitiveInputs();
    el.progressBox.classList.add("hidden");

    state.lastGeneratedUrl = result.url;
    el.resultUrlInput.value = result.url;
    el.resultBox.classList.remove("hidden");

    await copyToClipboard(result.url).catch(() => false);
  } catch (err) {
    el.progressBox.classList.add("hidden");
    if (err instanceof StorageCorsOriginError) {
      state.pendingCorsRetry = {
        storageOrigin: err.storageOrigin,
        mode,
        secretText,
        files,
        ttlSeconds,
        burnAfterView,
        resumeState: err.resumeState ?? null,
      };
      el.corsOriginText.textContent = `Direct chunk upload to ${err.storageOrigin} requires explicit browser permission for that storage origin.`;
      el.corsPermissionBox.classList.remove("hidden");
      return;
    }
    showError(err instanceof Error ? err.message : "Encryption failed.");
  } finally {
    setBusy(false);
  }
}

async function consumePendingSelection() {
  const api = getExtApi();
  if (!api?.runtime?.sendMessage) {
    return;
  }
  try {
    const response = await api.runtime.sendMessage({
      type: "CONSUME_PENDING_SELECTION",
    });
    if (response && typeof response.text === "string" && response.text.length > 0) {
      switchMode("secret");
      el.secretTextarea.value = response.text;
      el.selectionNotice.classList.remove("hidden");
    }
  } catch {
    // Background worker may not have pending selection.
  }
}

async function initPopup() {
  state.settings = await loadSettings();
  renderHeaderState();
  await consumePendingSelection();
}

el.settingsToggleBtn.addEventListener("click", () => {
  const isSettingsOpen = !el.settingsView.classList.contains("hidden");
  switchView(isSettingsOpen ? "encrypt" : "settings");
});

el.openSettingsInlineBtn.addEventListener("click", () => switchView("settings"));
el.backToEncryptBtn.addEventListener("click", () => switchView("encrypt"));
el.dismissErrorBtn.addEventListener("click", clearError);

el.tabSecret.addEventListener("click", () => switchMode("secret"));
el.tabFiles.addEventListener("click", () => switchMode("files"));

el.clearSecretBtn.addEventListener("click", () => {
  el.secretTextarea.value = "";
  el.selectionNotice.classList.add("hidden");
});

el.fileInput.addEventListener("change", () => {
  clearError();
  const picked = Array.from(el.fileInput.files ?? []);
  if (picked.length > MAX_BUNDLE_FILES) {
    showError(`Select at most ${MAX_BUNDLE_FILES} files per bundle.`);
    el.fileInput.value = "";
    state.selectedFiles = [];
  } else {
    state.selectedFiles = picked;
  }
  renderSelectedFiles();
});

el.clearFilesBtn.addEventListener("click", () => {
  state.selectedFiles = [];
  el.fileInput.value = "";
  renderSelectedFiles();
});

el.encryptBtn.addEventListener("click", () => {
  void runTransfer();
});

el.grantStorageBtn.addEventListener("click", () => {
  void (async () => {
    const pending = state.pendingCorsRetry;
    if (!pending) return;
    const granted = await ensureOriginPermission(pending.storageOrigin);
    if (!granted) {
      showError(
        `Permission for ${pending.storageOrigin} was declined. Upload cancelled.`,
      );
      clearCorsRetryState();
      return;
    }
    el.corsPermissionBox.classList.add("hidden");
    await runTransfer(pending);
  })();
});

el.cancelStorageBtn.addEventListener("click", () => {
  clearCorsRetryState();
  el.progressBox.classList.add("hidden");
});

el.copyAgainBtn.addEventListener("click", () => {
  if (!state.lastGeneratedUrl) return;
  void copyToClipboard(state.lastGeneratedUrl).then((ok) => {
    if (ok) {
      el.copyAgainBtn.textContent = "Copied";
      setTimeout(() => {
        el.copyAgainBtn.textContent = "Copy again";
      }, 1500);
    }
  });
});

el.openLinkBtn.addEventListener("click", () => {
  if (!state.lastGeneratedUrl) return;
  const api = getExtApi();
  if (api?.tabs?.create) {
    void api.tabs.create({ url: state.lastGeneratedUrl });
  } else {
    window.open(state.lastGeneratedUrl, "_blank", "noopener,noreferrer");
  }
});

el.resetResultBtn.addEventListener("click", () => {
  scrubAllEphemeralState();
});

el.openDevConsoleBtn.addEventListener("click", () => {
  let targetOrigin = state.settings.serverOrigin;
  try {
    targetOrigin = normalizeServerOrigin(el.serverOriginInput.value);
  } catch {
    targetOrigin = state.settings.serverOrigin;
  }
  const targetUrl = `${targetOrigin}/app/developer`;
  const api = getExtApi();
  if (api?.tabs?.create) {
    void api.tabs.create({ url: targetUrl });
  } else {
    window.open(targetUrl, "_blank", "noopener,noreferrer");
  }
});

el.saveSettingsBtn.addEventListener("click", () => {
  void (async () => {
    clearSettingsStatus();
    try {
      const origin = normalizeServerOrigin(el.serverOriginInput.value);
      const apiKey = el.apiKeyInput.value.trim();
      if (!apiKey || !isValidApiKeyFormat(apiKey)) {
        setSettingsStatus(
          "Enter a valid scoped API key starting with gw_live_.",
          "error",
        );
        return;
      }

      const granted = await ensureOriginPermission(origin);
      if (!granted) {
        setSettingsStatus(
          `Permission for ${origin} is required to save this server.`,
          "error",
        );
        return;
      }

      state.settings = await saveSettings({ serverOrigin: origin, apiKey });
      renderHeaderState();
      setSettingsStatus("Settings saved locally.", "success");
    } catch (err) {
      setSettingsStatus(
        err instanceof Error ? err.message : "Failed to save settings.",
        "error",
      );
    }
  })();
});

el.testConnectionBtn.addEventListener("click", () => {
  void (async () => {
    clearSettingsStatus();
    setBusy(true);
    try {
      const origin = normalizeServerOrigin(el.serverOriginInput.value);
      const apiKey = el.apiKeyInput.value.trim();
      if (!apiKey || !isValidApiKeyFormat(apiKey)) {
        setSettingsStatus(
          "Enter a valid scoped API key starting with gw_live_.",
          "error",
        );
        return;
      }

      const granted = await ensureOriginPermission(origin);
      if (!granted) {
        setSettingsStatus(
          `Host permission for ${origin} was declined.`,
          "error",
        );
        return;
      }

      const check = await testConnection({ serverOrigin: origin, apiKey });
      setSettingsStatus(check.message, check.ok ? "success" : "error");
    } catch (err) {
      setSettingsStatus(
        err instanceof Error ? err.message : "Connection test failed.",
        "error",
      );
    } finally {
      setBusy(false);
    }
  })();
});

el.wipeSettingsBtn.addEventListener("click", () => {
  void (async () => {
    setBusy(true);
    try {
      await wipeSettings();
      state.settings = {
        serverOrigin: DEFAULT_SERVER_ORIGIN,
        apiKey: "",
      };
      el.serverOriginInput.value = DEFAULT_SERVER_ORIGIN;
      el.apiKeyInput.value = "";
      scrubAllEphemeralState();
      renderHeaderState();
      setSettingsStatus(
        "Disconnected and wiped extension settings.",
        "success",
      );
    } finally {
      setBusy(false);
    }
  })();
});

window.addEventListener("pagehide", () => {
  scrubAllEphemeralState();
});

void initPopup();
