import BrightnessSlider from '@components/ui/BrightnessSlider'
import PowerButton from '@components/ui/PowerButton'
import { useBulbStore } from '@renderer/context/BulbStore'

export default function BulbShortcut() {
  const bulb = useBulbStore((state) => state.bulb)

  if (!bulb) return null

  return (
    <div className="text-white px-4 py-2 bg-secondary rounded-xl animate-steps-modern animate-pulse-fade-in">
      <div className="flex justify-between items-center">
        <p className="overflow-hidden text-ellipsis whitespace-nowrap">{bulb.name}</p>
        <PowerButton bulb={bulb} />
      </div>
      <BrightnessSlider />
    </div>
  )
}
