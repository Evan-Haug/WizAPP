import { ICON } from '@constants'
import i18n from '@i18n'
import BulbManager from '@main/bulbManager'
import NotificationLight from '@main/notificationLight'
import { BrowserWindow, Menu, Tray } from 'electron'
import log from 'electron-log'

const createTray = (
  mainWindow: BrowserWindow,
  app: Electron.App,
  bulbHelper: BulbManager,
  notificationLight: NotificationLight
) => {
  const tray = new Tray(ICON)
  const contextMenu = Menu.buildFromTemplate([
    {
      label: i18n.t('tray.show'),
      click: () => {
        log.info('Tray show option clicked, restoring window...')
        mainWindow.show()
        log.debug('Window size is:', mainWindow.getSize())
      }
    },
    { type: 'separator' },
    {
      label: i18n.t('tray.toggle'),
      click: () => {
        log.debug('Toggling bulb from tray...')
        bulbHelper.toggleBulb()
      }
    },
    { type: 'separator' },
    {
      label: i18n.t('tray.notificationLight'),
      type: 'checkbox',
      checked: notificationLight.isEnabled(),
      click: async (menuItem) => {
        log.info('Toggling Claude/Codex notification light from tray...', menuItem.checked)
        await notificationLight.setEnabled(menuItem.checked)
      }
    },
    {
      label: i18n.t('tray.testNotificationLight'),
      click: async () => {
        log.info('Testing Claude notification light from tray...')
        await notificationLight.testClaudeLight()
      }
    },
    { type: 'separator' },
    {
      label: i18n.t('tray.quit'),
      click: () => {
        log.info('Quitting app from tray...')
        app.quit()
      }
    }
  ])

  tray.setToolTip('WiZ App')
  tray.setContextMenu(contextMenu)
  tray.on('click', () => {
    log.info('Tray icon clicked, restoring window...')
    mainWindow.show()
  })
}

export default createTray
