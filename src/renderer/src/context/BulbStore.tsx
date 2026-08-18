import { MAX_DEFAULT_COLORS } from '@shared/constants'
import { BulbState } from '@shared/types/bulbState'
import { BulbsState } from '@shared/types/bulbsState'
import log from 'electron-log/renderer'
import { create } from 'zustand'

interface BulbStore {
  bulb: BulbState | null
  bulbs: BulbState[]
  selectedBulbIp: string | null
  updateBulbState: (bulb: BulbState | null) => void
  updateBulbsState: (bulbsState: BulbsState) => void
  selectBulb: (ip: string) => Promise<void>
  toggleBulb: (ip?: string) => Promise<void>
  setBrightness: (brightness: number, ip?: string) => Promise<void>
  setBulbName: (name: string, ip?: string) => Promise<void>
  setIp: (ip: string) => Promise<void>
  setScene: (sceneId: number, ip?: string) => Promise<void>
  addCustomColor: (colorName: string, colorHex: string, ip?: string) => Promise<void>
  setCustomColor: (colorId: number, ip?: string) => Promise<void>
  editCustomColor: (colorId: number, colorName: string, colorHex: string, ip?: string) => Promise<void>
  removeCustomColor: (colorId: number, ip?: string) => Promise<void>
  toggleFavoriteColor: (colorId: number, ip?: string) => Promise<void>
  setFavoriteColorsOrder: (favoriteColors: number[], ip?: string) => Promise<void>
  deleteBulb: (ip?: string) => Promise<void>
  deleteProfile: () => Promise<void>
}

const getTargetBulb = (ip?: string) => {
  const state = useBulbStore.getState()
  if (!ip) return state.bulb

  return state.bulbs.find((bulb) => bulb.ip === ip) ?? null
}

export const useBulbStore = create<BulbStore>((set) => ({
  bulb: null,
  bulbs: [],
  selectedBulbIp: null,
  updateBulbState: (bulb: BulbState | null) => set({ bulb, selectedBulbIp: bulb?.ip ?? null }),
  updateBulbsState: ({ bulbs, selectedBulbIp }: BulbsState) => {
    const selectedBulb =
      bulbs.find((bulb) => bulb.ip === selectedBulbIp) ?? bulbs[0] ?? null

    set({
      bulb: selectedBulb,
      bulbs,
      selectedBulbIp: selectedBulb?.ip ?? null
    })
  },
  selectBulb: async (ip: string) => {
    const selectedBulb = getTargetBulb(ip)
    if (!selectedBulb) return

    set({ bulb: selectedBulb, selectedBulbIp: ip })
    await window.api.selectBulb(ip)
  },
  toggleBulb: async (ip?: string) => {
    const targetBulb = getTargetBulb(ip)
    if (!targetBulb) return

    log.debug('[RENDERER] Toggling bulb state')
    await window.api.toggleBulb(targetBulb.ip)
  },
  setBrightness: async (brightness: number, ip?: string) => {
    const targetBulb = getTargetBulb(ip)
    if (!targetBulb) return

    log.debug('[RENDERER] Setting brightness')
    await window.api.setBrightness(brightness, targetBulb.ip)
  },
  setBulbName: async (name: string, ip?: string) => {
    const targetBulb = getTargetBulb(ip)
    if (!targetBulb) return

    log.debug('[RENDERER] Setting bulb name')
    await window.api.setBulbName(name, targetBulb.ip)
  },
  setIp: async (ip: string) => {
    log.debug('[RENDERER] Setting bulb IP')
    await window.api.setIp(ip)
  },
  setScene: async (sceneId: number, ip?: string) => {
    const targetBulb = getTargetBulb(ip)
    if (!targetBulb) return

    if (sceneId >= MAX_DEFAULT_COLORS) {
      log.debug('[RENDERER] Trying to set a custom color')
      return useBulbStore.getState().setCustomColor(sceneId, targetBulb.ip)
    }

    log.debug('[RENDERER] Setting scene')
    await window.api.setScene(sceneId, targetBulb.ip)
  },
  addCustomColor: async (colorName: string, colorHex: string, ip?: string) => {
    const targetBulb = getTargetBulb(ip)
    if (!targetBulb) return

    const colorExists = targetBulb.customColors.some((color) => color.name === colorName)
    if (colorExists) {
      log.debug('[RENDERER] Custom color already exists')
      return
    }

    log.debug('[RENDERER] Adding custom color')
    await window.api.addCustomColor(colorName, colorHex, targetBulb.ip)
  },
  setCustomColor: async (colorId: number, ip?: string) => {
    const targetBulb = getTargetBulb(ip)
    if (!targetBulb) return

    if (colorId < MAX_DEFAULT_COLORS) {
      log.debug('[RENDERER] Trying to set a default color')
      return useBulbStore.getState().setScene(colorId, targetBulb.ip)
    }

    log.debug('[RENDERER] Setting custom color')
    await window.api.setCustomColor(colorId, targetBulb.ip)
  },
  editCustomColor: async (colorId: number, colorName: string, colorHex: string, ip?: string) => {
    const targetBulb = getTargetBulb(ip)
    if (!targetBulb) return

    log.debug('[RENDERER] Editing custom color')
    await window.api.editCustomColor(colorId, colorName, colorHex, targetBulb.ip)
  },
  removeCustomColor: async (colorId: number, ip?: string) => {
    const targetBulb = getTargetBulb(ip)
    if (!targetBulb) return

    log.debug('[RENDERER] Removing custom color')
    await window.api.removeCustomColor(colorId, targetBulb.ip)
  },
  toggleFavoriteColor: async (colorId: number, ip?: string) => {
    const targetBulb = getTargetBulb(ip)
    if (!targetBulb) return

    log.debug('[RENDERER] Toggling favorite color')
    await window.api.toggleFavoriteColor(colorId, targetBulb.ip)
  },
  setFavoriteColorsOrder: async (favoriteColors: number[], ip?: string) => {
    const targetBulb = getTargetBulb(ip)
    if (!targetBulb) return

    log.debug('[RENDERER] Setting favorite colors order')
    await window.api.setFavoriteColorsOrder(favoriteColors, targetBulb.ip)
  },
  deleteBulb: async (ip?: string) => {
    log.debug('[RENDERER] Deleting bulb')
    await window.api.deleteBulb(ip ?? useBulbStore.getState().selectedBulbIp ?? undefined)
  },
  deleteProfile: async () => {
    log.debug('[RENDERER] Deleting profile')
    await window.api.deleteProfile()
  }
}))

window.api.onUpdateBulbs((bulbsState: BulbsState) => {
  useBulbStore.getState().updateBulbsState(bulbsState)
})

window.api.getBulbsWhenReady().then((bulbsState: BulbsState) => {
  useBulbStore.getState().updateBulbsState(bulbsState)
})
