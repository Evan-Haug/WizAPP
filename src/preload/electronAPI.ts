import { BulbState } from '@shared/types/bulbState'
import { BulbsState } from '@shared/types/bulbsState'

export interface IElectronAPI {
  onUpdateBulb: (callback: (bulb: BulbState | null) => void) => void
  onUpdateBulbs: (callback: (bulbsState: BulbsState) => void) => void
  getBulbWhenReady: () => Promise<BulbState | null>
  getBulbsWhenReady: () => Promise<BulbsState>
  selectBulb: (ip: string) => void
  toggleBulb: (ip?: string) => void
  setBrightness: (brightness: number, ip?: string) => void
  setBulbName: (name: string, ip?: string) => void
  setIp: (ip: string) => void
  visitAuthor: () => void
  setScene: (sceneId: number, ip?: string) => void
  toggleFavoriteColor: (colorId: number, ip?: string) => void
  addCustomColor: (colorName: string, colorHex: string, ip?: string) => void
  setCustomColor: (colorId: number, ip?: string) => void
  editCustomColor: (colorId: number, colorName: string, colorHex: string, ip?: string) => void
  removeCustomColor: (colorId: number, ip?: string) => void
  setFavoriteColorsOrder: (favoriteColors: number[], ip?: string) => void
  getVersion: () => Promise<string>
  deleteBulb: (ip?: string) => void
  deleteProfile: () => void
}
