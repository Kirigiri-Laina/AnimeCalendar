import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { nativeApp } from '../lib/native'
import { coverSrc } from '../lib/api'

const inflight = new Map<string, Promise<string>>()

/** 视口附近的封面才读取磁盘或请求网络。相同图片共用一次在途请求。 */
function load(url: string) {
  const existing = inflight.get(url)
  if (existing) return existing
  const promise = invoke<string>('cover_image', { url }).finally(() => inflight.delete(url))
  inflight.set(url, promise)
  return promise
}

export default function CachedCover({ url, sizes, className, onError }: {
  url: string; sizes: string; className?: string; onError?: () => void
}) {
  const img = useRef<HTMLImageElement>(null)
  const [result, setResult] = useState<{ src: string; value: string }>()
  const source = coverSrc(url, sizes)
  const src = source.src
  const cached = nativeApp && src.startsWith('https://lain.bgm.tv/')
  useEffect(() => {
    const node = img.current
    if (!node || !cached) return
    let active = true
    const read = () => void load(src).catch(() => src).then((value) => {
      if (active) setResult({ src, value })
    })
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect()
        read()
      }
    }, { rootMargin: '240px' })
    observer.observe(node)
    return () => { active = false; observer.disconnect() }
  }, [cached, src])
  const [failed, setFailed] = useState<string>()
  return <img ref={img} className={className} alt="" loading="lazy" hidden={failed === src}
    onError={onError ?? (() => setFailed(src))}
    {...(cached ? { src: result?.src === src ? result.value : undefined } : source)} />
}
