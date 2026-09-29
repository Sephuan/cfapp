// Tiny preload exposing bridges to the renderer (contextIsolation: true).
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("cfapp", {
  logoutCf: () => ipcRenderer.invoke("cfapp:logout-cf"),
  printToPdf: () => ipcRenderer.invoke("cfapp:print-to-pdf"),
  /** Open a generated PDF in Chromium's zoomable PDF preview. */
  previewPdf: (payload) => ipcRenderer.invoke("cfapp:preview-pdf", payload),
  /** Copy a PNG into the native image clipboard without saving a file. */
  copyImage: (payload) => ipcRenderer.invoke("cfapp:copy-image", payload),
  /**
   * Save export with a native Save dialog (path + filename), then open it.
   * payload: { base64, defaultName, filters?: { name, extensions }[] }
   * returns: { ok, path?, canceled?, error? }
   */
  saveExport: (payload) => ipcRenderer.invoke("cfapp:save-export", payload),
  /** Explicitly sync Codeforces cookies from partition to disk */
  syncLogin: () => ipcRenderer.invoke("cfapp:sync-login"),
  /** Listen for live login/cookie updates */
  onLoginChanged: (callback) => {
    const handler = () => { try { callback(); } catch {} };
    ipcRenderer.on("cfapp:login-changed", handler);
    return () => {
      try { ipcRenderer.removeListener("cfapp:login-changed", handler); } catch {}
    };
  },
});
