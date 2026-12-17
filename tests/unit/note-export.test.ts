import { describe, it, expect } from 'vitest'
import { folderExport } from '../../src/shared/noteExport'
import { exportMarkdown } from '../../src/shared/noteFormats'

const note = (id: string, folder_id: string | null, title: string, content = 'Body') => ({ id, folder_id, title, module: '', type: '', week: '', content })

describe('notes as Markdown', () => {
  it('gives a note its title, properties and pictures as plain links', () => {
    const out = exportMarkdown({ title: 'Waves', module: 'Physics', type: 'Lecture', week: '3', content: 'See ![a wave](studywise-file://attachments/w.png)' }, '../')
    expect(out.markdown).toBe('---\nmodule: Physics\ntype: Lecture\nweek: "3"\n---\n\n# Waves\n\nSee ![a wave](../attachments/w.png)\n')
    expect(out.files).toEqual([{ path: 'attachments/w.png', text: null, source: 'studywise-file://attachments/w.png' }])
    // Not twice when the note already starts with its title.
    expect(exportMarkdown({ title: 'Waves', module: '', type: '', week: '', content: '# Waves\n\nText' }).markdown).toBe('# Waves\n\nText\n')
  })

  it('exports a folder with its subfolders, and nothing outside it', () => {
    const folders = [
      { id: 'a', name: 'Physics', parent_id: null },
      { id: 'b', name: 'Week 1', parent_id: 'a' },
      { id: 'c', name: 'Chemistry', parent_id: null }
    ]
    const notes = [note('1', 'a', 'Intro'), note('2', 'b', 'Waves', '![x](studywise-file://attachments/p.png)'), note('3', 'b', 'Waves'), note('4', 'c', 'Atoms'), note('5', null, 'Loose')]
    const { name, files } = folderExport(folders[0], folders, notes)
    expect(name).toBe('Physics')
    expect(files.map((f) => f.path)).toEqual(['Physics/Intro.md', 'Physics/Week 1/Waves.md', 'Physics/attachments/p.png', 'Physics/Week 1/Waves (2).md'])
    expect(files[1].text).toContain('](../attachments/p.png)')
    // Every note, by folder.
    expect(folderExport(null, folders, notes).files.map((f) => f.path)).toEqual(['Notes/Physics/Intro.md', 'Notes/Physics/Week 1/Waves.md', 'Notes/attachments/p.png', 'Notes/Physics/Week 1/Waves (2).md', 'Notes/Chemistry/Atoms.md', 'Notes/Loose.md'])
  })
})
