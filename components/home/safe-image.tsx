'use client'

import Image from 'next/image'
import { useState } from 'react'

export function SafeImage({
  src,
  fallback = '/media/exhibition-gallery.jpeg',
  alt,
  className,
  loading = 'lazy',
  fetchPriority,
  fill = false,
  sizes,
}: {
  src?: string
  fallback?: string
  alt: string
  className?: string
  loading?: 'eager' | 'lazy'
  fetchPriority?: 'high' | 'low' | 'auto'
  fill?: boolean
  sizes?: string
}) {
  const [failed, setFailed] = useState(false)
  const imageSrc = failed || !src ? fallback : src
  const handleError = () => setFailed(true)

  if (fill) {
    return <Image src={imageSrc} alt={alt} className={className} fill sizes={sizes} loading={loading} fetchPriority={fetchPriority} onError={handleError} />
  }

  return <img src={imageSrc} alt={alt} className={className} loading={loading} fetchPriority={fetchPriority} onError={handleError} />
}
