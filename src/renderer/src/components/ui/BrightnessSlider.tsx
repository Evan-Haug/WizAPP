import { useBulbStore } from '@renderer/context/BulbStore'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

export default function BrightnessSlider() {
  const { t } = useTranslation()
  const bulb = useBulbStore((state) => state.bulb)
  const setBrightness = useBulbStore((state) => state.setBrightness)

  const [isDragging, setIsDragging] = useState(false)
  const [currentBrightness, setCurrentBrightness] = useState(bulb?.dimming ?? 100)

  useEffect(() => {
    setCurrentBrightness(bulb?.dimming ?? 100)
  }, [bulb?.ip, bulb?.dimming])

  const handleMouseUp = () => {
    if (isDragging && currentBrightness) {
      setBrightness(currentBrightness, bulb?.ip)
      setIsDragging(false)
    }
  }

  const handleMouseDown = () => {
    setIsDragging(true)
  }

  const handleChangeBrightness = (event: React.ChangeEvent<HTMLInputElement>) => {
    setCurrentBrightness(parseInt(event.target.value))
  }

  return (
    <div>
      <label className="text-xs text-neutral-400/75 subpixel-antialiased">
        {t('sidebar.brightness')}: {currentBrightness}%
      </label>
      <input
        aria-label="Brightness control"
        type="range"
        min={10}
        max={100}
        onMouseUp={handleMouseUp}
        onMouseDown={handleMouseDown}
        onChange={handleChangeBrightness}
        value={currentBrightness}
        step={10}
        className="w-full"
        role="slider"
        disabled={!bulb}
      />
    </div>
  )
}
