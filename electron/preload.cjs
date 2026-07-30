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
  /** @deprecated prefer saveExport — kept as alias */
  openExport: (payload) =>
    ipcRenderer.invoke("cfapp:save-export", {
      base64: payload?.base64,
      defaultName: payload?.filename,
    }),
});
