/** Per-app knowledge for the screen-control hand: how to find the window, useful shortcuts, what needs a person. */
export interface AppProfile {
  id: string
  name: string
  /** Matches window title or process name */
  match: RegExp
  notes: string
  /** Key combos the agent may never press */
  blockedKeys: string[]
  /** Things that must go through `ask` (human gate) */
  gated: string[]
  /** When set, every `type` action must match (e.g. a command allowlist for terminals) */
  typeAllow?: RegExp
}

export const APPS: AppProfile[] = [
  {
    id: 'figma', name: 'Figma (desktop or browser)', match: /figma/i,
    notes: [
      'Tools: V move, F frame, R rectangle, T text, P pen, K scale. Enter edits a selected group/text, Esc leaves it.',
      'Ctrl+D duplicate, Ctrl+G group, Shift+A auto layout, Ctrl+Alt+K create component, Alt+drag duplicates.',
      'Properties are in the right panel: click a value field, type the number, press Enter.',
      'Work on a duplicated page or a draft frame, never directly on the final page unless the goal says so.',
    ].join('\n'),
    blockedKeys: ['alt+f4', 'ctrl+w', 'ctrl+q', 'ctrl+shift+delete'],
    gated: ['Publish library', 'Share / invite people', 'Delete a page or file', 'Export final assets'],
  },
  {
    id: 'capcut', name: 'CapCut desktop', match: /capcut/i,
    notes: [
      'Space play/pause. Ctrl+B split at playhead. Delete removes the selected clip. Ctrl+Z undo.',
      'Left side: Media / Audio / Text / Stickers / Effects tabs; drag items onto the timeline at the bottom.',
      'Click a clip on the timeline to edit it in the right panel. The playhead is the vertical line on the timeline ruler.',
      'Never overwrite or delete source media files.',
    ].join('\n'),
    blockedKeys: ['alt+f4', 'ctrl+w', 'ctrl+q'],
    gated: ['Export the video', 'Publish / upload to TikTok', 'Delete a project'],
  },
  {
    id: 'canva', name: 'Canva (browser)', match: /canva/i,
    notes: 'Left panel: Templates / Elements / Text / Uploads. T adds text. Ctrl+D duplicate. Right-click for layer order.',
    blockedKeys: ['alt+f4', 'ctrl+w', 'ctrl+q'],
    gated: ['Share / Download / Publish', 'Delete a design'],
  },
  {
    id: 'photoshop', name: 'Photoshop', match: /photoshop/i,
    notes: 'V move, M marquee, T text, Ctrl+J duplicate layer, Ctrl+Z undo. Work on a duplicate layer.',
    blockedKeys: ['alt+f4', 'ctrl+w', 'ctrl+q', 'ctrl+s'],
    gated: ['Save over the original file', 'Export final assets'],
  },
]

/**
 * Terminal: lets an agent run code and tests visibly on the screen. Typing is limited to
 * read-only / build / test commands; anything else is rejected before a key is pressed.
 */
export const TERMINAL_APP: AppProfile = {
  id: 'terminal', name: 'Terminal (cmd, PowerShell, Windows Terminal)',
  match: /cmd\.exe|command prompt|powershell|windows terminal|windowsterminal|ai-worker demo/i,
  notes: [
    'Click inside the window once to focus it. Use type to enter ONE command, then key enter.',
    'Wait (action wait, 2000-5000 ms) until the prompt (e.g. C:\\...>) comes back before the next command.',
    'Read the result from the screen. Scroll up if output is long. When finished, use done and put the result (pass/fail counts, errors) in summary.',
  ].join('\n'),
  blockedKeys: ['alt+f4', 'ctrl+w'],
  gated: ['Deleting files', 'git push / deploy', 'installing software globally', 'changing system settings'],
  // No ; & | > < ` $ — one plain command at a time
  typeAllow: /^(pnpm (test|build|-r build|vitest[^;&|<>`$]*)|npm (test|run (test|build|lint))|npx (vitest|tsc)[^;&|<>`$]*|node [\w.\\/:-]+( [\w.\\/:-]+)*|git (status|diff|log)[^;&|<>`$]*|dir|ls|cls|clear|cd [\w.\\/: -]+)$/i,
}

export const GENERIC_APP: AppProfile = {
  id: 'generic', name: 'Any window', match: /.*/,
  notes: 'Use the app\'s visible menus and buttons. Prefer keyboard shortcuts shown in tooltips or menus.',
  blockedKeys: ['alt+f4', 'ctrl+w', 'ctrl+q'],
  gated: ['Saving over an existing file', 'Sending, publishing, paying or deleting anything'],
}

export function findApp(id: string): AppProfile | undefined {
  return [...APPS, TERMINAL_APP].find((a) => a.id === id)
}
