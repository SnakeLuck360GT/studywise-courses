// What the phone says when something needs the computer (reading files, Claude Code).
export class NeedsComputer extends Error {
  constructor() {
    super('That needs your computer. Connect to it in Settings → Sync, or set up Ollama in Settings → AI to run study features on this phone.')
  }
}
