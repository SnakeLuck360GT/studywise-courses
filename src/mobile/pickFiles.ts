// Choosing files on the phone (Android's and iOS's own file chooser).

export interface PickedFile {
  name: string
  data: Uint8Array
}

const extOf = (name: string) => (/\.[a-z0-9]+$/i.exec(name)?.[0] ?? '').toLowerCase()

/**
 * Opens the phone's file chooser; [] when nothing was picked. Any file can be
 * chosen (Android doesn't know the type of many of these, and would grey them
 * out), so the ones that aren't wanted are left out here.
 */
export function choosePhoneFiles(exts: string[], multiple = true): Promise<PickedFile[]> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = multiple
    input.style.display = 'none'
    const done = () => input.remove()
    input.addEventListener('cancel', () => (done(), resolve([])))
    input.addEventListener('change', () => {
      const files = [...(input.files ?? [])]
      done()
      const ok = files.filter((f) => exts.includes(extOf(f.name)))
      if (files.length && !ok.length) return reject(new Error(`That kind of file can’t be used here. It takes ${exts.join(', ')}.`))
      Promise.all(ok.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) }))).then(resolve, reject)
    })
    document.body.append(input)
    input.click()
  })
}
