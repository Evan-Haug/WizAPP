import i18n from '@i18n'
import BulbManager from '@main/bulbManager'
import { app, ipcMain, shell } from 'electron'
import { autoUpdater } from 'electron-updater'

const registerIPCEvents = (BulbManager: BulbManager) => {
  ipcMain.on('toggle-bulb-state', async (_, ip?: string) => {
    await BulbManager.toggleBulb(ip)
  })

  ipcMain.on('set-brightness', async (_, brightness, ip?: string) => {
    await BulbManager.setBrightness(brightness, ip)
  })

  ipcMain.on('set-bulb-name', async (_, name, ip?: string) => {
    await BulbManager.setBulbName(name, ip)
  })

  ipcMain.on('set-ip', async (_, ip) => {
    await BulbManager.setIp(ip)
  })

  ipcMain.on('set-scene', async (_, sceneId, ip?: string) => {
    await BulbManager.setScene(sceneId, ip)
  })

  ipcMain.on('add-custom-color', async (_, colorName, colorHex, ip?: string) => {
    await BulbManager.addCustomColor(colorName, colorHex, ip)
  })

  ipcMain.on('set-custom-color', async (_, colorId, ip?: string) => {
    await BulbManager.setCustomColor(colorId, ip)
  })

  ipcMain.on('edit-color', async (_, colorId, colorName, colorHex, ip?: string) => {
    await BulbManager.editCustomColor(colorId, colorName, colorHex, ip)
  })

  ipcMain.on('remove-color', async (_, colorId, ip?: string) => {
    await BulbManager.removeCustomColor(colorId, ip)
  })

  ipcMain.on('toggle-favorite-color', async (_, colorId, ip?: string) => {
    await BulbManager.toggleFavoriteColor(colorId, ip)
  })

  ipcMain.on('set-favorite-colors-order', async (_, favoriteColors, ip?: string) => {
    await BulbManager.setFavoriteColorsOrder(favoriteColors, ip)
  })

  ipcMain.on('open-app-folder', () => {
    shell.openPath(app.getPath('userData'))
  })

  ipcMain.handle('get-bulb', () => {
    return BulbManager.getBulbState()
  })

  ipcMain.handle('get-bulbs', () => {
    return BulbManager.getBulbsState()
  })

  ipcMain.handle('check-for-updates', async () => {
    const result = await autoUpdater.checkForUpdates()

    autoUpdater.on('update-available', () => {
      return true
    })

    autoUpdater.on('update-not-available', () => {
      return false
    })

    return result?.updateInfo && result.versionInfo
      ? result.updateInfo.version !== result.versionInfo.version
      : false
  })

  ipcMain.on('select-bulb', (_, ip: string) => {
    BulbManager.selectBulb(ip)
  })

  ipcMain.on('delete-bulb', (_, ip?: string) => {
    BulbManager.deleteBulb(ip)
  })

  ipcMain.on('delete-profile', () => {
    BulbManager.deleteProfile()
  })

  ipcMain.handle('get-language', () => {
    return i18n.language
  })

  ipcMain.handle('get-version', () => {
    return app.getVersion()
  })
}

export default registerIPCEvents
