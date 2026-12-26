// Links that open a page here: a worksheet's QR code opens it on the website,
// and studywise://worksheet/<id> opens it in the phone app.

import { worksheetFromLink } from '@shared/worksheet'

export async function openLink(url: string): Promise<boolean> {
  const id = worksheetFromLink(url)
  if (!id) return false
  const { useStore } = await import('../renderer/src/lib/store')
  useStore.getState().go({ name: 'worksheet', id })
  return true
}
