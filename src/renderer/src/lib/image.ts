/** A picture as a JPEG data URL, shrunk so its long side is at most `side` pixels. */
export async function shrinkImage(file: File, side = 1800, quality = 0.88): Promise<string> {
  const url = URL.createObjectURL(file)
  try {
    return await shrinkUrl(url, file.name, side, quality)
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** The same, for a picture that's already at a URL (a data URL, say). */
export async function shrinkUrl(url: string, name: string, side = 1800, quality = 0.88): Promise<string> {
  const img = await new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image()
    i.onload = () => res(i)
    i.onerror = () => rej(new Error(`${name} couldn’t be opened as a picture.`))
    i.src = url
  })
  const scale = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
  const g = canvas.getContext('2d')!
  // Pictures with see-through parts would go black as a JPEG.
  g.fillStyle = '#fff'
  g.fillRect(0, 0, canvas.width, canvas.height)
  g.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', quality)
}
