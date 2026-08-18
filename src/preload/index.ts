import { electronAPI } from '@electron-toolkit/preload'
import { BulbState } from '@shared/types/bulbState'
import { BulbsState } from '@shared/types/bulbsState'
import { contextBridge, ipcRenderer } from 'electron'

// Custom APIs for renderer
const api = {
  onUpdateBulb: (callback: (bulb: BulbState | null) => void) =>
    ipcRenderer.on('on-update-bulb', (_, bulb: BulbState | null) => callback(bulb)),
  onUpdateBulbs: (callback: (bulbsState: BulbsState) => void) =>
    ipcRenderer.on('on-update-bulbs', (_, bulbsState: BulbsState) => callback(bulbsState)),
  getBulbWhenReady: () => ipcRenderer.invoke('get-bulb'),
  getBulbsWhenReady: () => ipcRenderer.invoke('get-bulbs'),
  selectBulb: (ip: string) => ipcRenderer.send('select-bulb', ip),
  toggleBulb: (ip?: string) => ipcRenderer.send('toggle-bulb-state', ip),
  setBrightness: (brightness: number, ip?: string) => ipcRenderer.send('set-brightness', brightness, ip),
  setBulbName: (name: string, ip?: string) => ipcRenderer.send('set-bulb-name', name, ip),
  setIp: (ip: string) => ipcRenderer.send('set-ip', ip),
  visitAuthor: () => ipcRenderer.send('visit-author'),
  setScene: (sceneId: number, ip?: string) => ipcRenderer.send('set-scene', sceneId, ip),
  toggleFavoriteColor: (colorId: number, ip?: string) =>
    ipcRenderer.send('toggle-favorite-color', colorId, ip),
  addCustomColor: (colorName: string, colorHex: string, ip?: string) =>
    ipcRenderer.send('add-custom-color', colorName, colorHex, ip),
  setCustomColor: (colorId: number, ip?: string) => ipcRenderer.send('set-custom-color', colorId, ip),
  editCustomColor: (colorId: number, colorName: string, colorHex: string, ip?: string) =>
    ipcRenderer.send('edit-color', colorId, colorName, colorHex, ip),
  removeCustomColor: (colorId: number, ip?: string) => ipcRenderer.send('remove-color', colorId, ip),
  setFavoriteColorsOrder: (favoriteColors: number[], ip?: string) =>
    ipcRenderer.send('set-favorite-colors-order', favoriteColors, ip),
  openAppFolder: () => ipcRenderer.send('open-app-folder'),
  getLanguage: () => ipcRenderer.invoke('get-language'),
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  getVersion: () => ipcRenderer.invoke('get-version'),
  deleteBulb: (ip?: string) => ipcRenderer.send('delete-bulb', ip),
  deleteProfile: () => ipcRenderer.send('delete-profile')
}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
}
