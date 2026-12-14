const DEVELOPER_SETTINGS_URL = "https://gateward.dev/app/developer";

function getExtApi() {
  return globalThis.browser ?? globalThis.chrome;
}

const openKeysBtn = document.getElementById("open-api-keys-btn");

if (openKeysBtn) {
  openKeysBtn.addEventListener("click", () => {
    const api = getExtApi();
    if (api?.tabs?.create) {
      void api.tabs.create({ url: DEVELOPER_SETTINGS_URL });
    } else {
      window.open(DEVELOPER_SETTINGS_URL, "_blank", "noopener,noreferrer");
    }
  });
}
