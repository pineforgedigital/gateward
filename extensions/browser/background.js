/**
 * Gateward MV3 Background Service Worker
 * Registers the right-click selection context menu and holds pending selected text
 * strictly in ephemeral service-worker RAM (never written to storage/disk).
 */

const CONTEXT_MENU_ID = "gateward-encrypt-selection";
const PENDING_SELECTION_TTL_MS = 60_000;

let pendingSelectionText = null;
let pendingExpiryTimer = null;

function getExtApi() {
  return globalThis.browser ?? globalThis.chrome;
}

function clearPendingSelection() {
  pendingSelectionText = null;
  if (pendingExpiryTimer !== null) {
    clearTimeout(pendingExpiryTimer);
    pendingExpiryTimer = null;
  }
  const api = getExtApi();
  if (api?.action?.setBadgeText) {
    Promise.resolve(api.action.setBadgeText({ text: "" })).catch(() => undefined);
  }
}

function setPendingSelection(text) {
  clearPendingSelection();
  pendingSelectionText = text;
  pendingExpiryTimer = setTimeout(() => {
    clearPendingSelection();
  }, PENDING_SELECTION_TTL_MS);

  const api = getExtApi();
  if (api?.action?.setBadgeBackgroundColor && api?.action?.setBadgeText) {
    Promise.resolve(
      api.action.setBadgeBackgroundColor({ color: "#4F46E5" }),
    ).catch(() => undefined);
    Promise.resolve(api.action.setBadgeText({ text: "1" })).catch(
      () => undefined,
    );
  }
}

function registerContextMenu() {
  const api = getExtApi();
  if (!api?.contextMenus) {
    return;
  }
  try {
    api.contextMenus.removeAll(() => {
      // Ignore lastError during initial registration.
      void api.runtime?.lastError;
      api.contextMenus.create(
        {
          id: CONTEXT_MENU_ID,
          title: "Encrypt selection with Gateward",
          contexts: ["selection"],
        },
        () => {
          void api.runtime?.lastError;
        },
      );
    });
  } catch {
    // Ignore registration races across service worker wakeups.
  }
}

const extApi = getExtApi();

if (extApi?.runtime?.onInstalled) {
  extApi.runtime.onInstalled.addListener((details) => {
    registerContextMenu();
    if (
      details?.reason === "install" &&
      extApi.tabs?.create &&
      extApi.runtime?.getURL
    ) {
      Promise.resolve(
        extApi.tabs.create({ url: extApi.runtime.getURL("welcome.html") }),
      ).catch(() => undefined);
    }
  });
}

if (extApi?.runtime?.onStartup) {
  extApi.runtime.onStartup.addListener(() => {
    registerContextMenu();
  });
}

if (extApi?.contextMenus?.onClicked) {
  extApi.contextMenus.onClicked.addListener((info) => {
    if (info.menuItemId !== CONTEXT_MENU_ID) {
      return;
    }
    const text = typeof info.selectionText === "string" ? info.selectionText : "";
    if (!text) {
      return;
    }

    setPendingSelection(text);

    if (extApi.action?.openPopup) {
      Promise.resolve(extApi.action.openPopup()).catch(() => {
        if (extApi.windows?.create && extApi.runtime?.getURL) {
          extApi.windows.create({
            url: extApi.runtime.getURL("popup.html?source=context"),
            type: "popup",
            width: 420,
            height: 620,
          });
        }
      });
    } else if (extApi.windows?.create && extApi.runtime?.getURL) {
      extApi.windows.create({
        url: extApi.runtime.getURL("popup.html?source=context"),
        type: "popup",
        width: 420,
        height: 620,
      });
    }
  });
}

if (extApi?.runtime?.onMessage) {
  extApi.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender?.id && extApi.runtime?.id && sender.id !== extApi.runtime.id) {
      return false;
    }
    if (message?.type === "CONSUME_PENDING_SELECTION") {
      const text = pendingSelectionText;
      clearPendingSelection();
      sendResponse({ text });
      return false;
    }
    if (message?.type === "CLEAR_PENDING_SELECTION") {
      clearPendingSelection();
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });
}
