/** OS-level screen control. Coordinates are absolute physical screen pixels. */
export interface WindowInfo {
  hwnd: string
  title: string
  process: string
  x: number
  y: number
  w: number
  h: number
  minimized: boolean
}

export interface ShotInfo {
  file: string
  /** screenshot pixels per screen pixel (<= 1 when downscaled) */
  scale: number
  w: number
  h: number
}

export interface PointerDriver {
  listWindows(): Promise<WindowInfo[]>
  focus(hwnd: string): Promise<WindowInfo>
  screenshot(rect: { x: number; y: number; w: number; h: number }, file: string, maxWidth: number): Promise<ShotInfo>
  cursor(): Promise<{ x: number; y: number }>
  click(x: number, y: number, button: 'left' | 'right', count: 1 | 2): Promise<void>
  move(x: number, y: number): Promise<void>
  drag(x: number, y: number, x2: number, y2: number): Promise<void>
  scroll(x: number, y: number, delta: number): Promise<void>
  type(text: string): Promise<void>
  key(keys: string): Promise<void>
  close(): void
}
