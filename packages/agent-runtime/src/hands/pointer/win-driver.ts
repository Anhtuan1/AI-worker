import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { writeFileSync, mkdtempSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import type { PointerDriver, ShotInfo, WindowInfo } from './driver.js'

/**
 * Windows driver: one long-lived PowerShell process (STA, per-monitor DPI aware) that
 * reads JSON commands on stdin and answers one JSON line each. No native Node modules.
 */
const PS_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class AW {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("shcore.dll")] public static extern int SetProcessDpiAwareness(int v);
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT r, int s);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int dx, int dy, int d, IntPtr e);
  public static List<IntPtr> Windows() {
    var list = new List<IntPtr>();
    EnumWindows((h, l) => { if (IsWindowVisible(h) && GetWindowTextLength(h) > 0) list.Add(h); return true; }, IntPtr.Zero);
    return list;
  }
  public static string Title(IntPtr h) { var sb = new StringBuilder(512); GetWindowText(h, sb, 512); return sb.ToString(); }
  public static RECT Bounds(IntPtr h) { RECT r; if (DwmGetWindowAttribute(h, 9, out r, 16) != 0) GetWindowRect(h, out r); return r; }
}
"@
try { [void][AW]::SetProcessDpiAwareness(2) } catch { [void][AW]::SetProcessDPIAware() }

function Info($h) {
  $r = [AW]::Bounds($h); $pid0 = 0; [void][AW]::GetWindowThreadProcessId($h, [ref]$pid0)
  $pn = ''; try { $pn = (Get-Process -Id $pid0).ProcessName } catch {}
  @{ hwnd = "$([int64]$h)"; title = [AW]::Title($h); process = $pn; x = $r.L; y = $r.T; w = $r.R - $r.L; h = $r.B - $r.T; minimized = [AW]::IsIconic($h) }
}
function Btn($b, $down) { if ($b -eq 'right') { if ($down) { 8 } else { 16 } } else { if ($down) { 2 } else { 4 } } }

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $res = @{ ok = $true }
  try {
    $c = $line | ConvertFrom-Json
    switch ($c.cmd) {
      'windows' { $res.windows = @([AW]::Windows() | ForEach-Object { Info $_ } | Where-Object { $_.w -gt 50 -and $_.h -gt 50 }) }
      'focus' {
        $h = [IntPtr][int64]$c.hwnd
        if ([AW]::IsIconic($h)) { [void][AW]::ShowWindow($h, 9) }
        [void][AW]::SetForegroundWindow($h); Start-Sleep -Milliseconds 250
        $res.window = Info $h
      }
      'shot' {
        $bmp = New-Object System.Drawing.Bitmap ([int]$c.w), ([int]$c.h)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.CopyFromScreen([int]$c.x, [int]$c.y, 0, 0, $bmp.Size); $g.Dispose()
        $scale = 1.0
        if ($c.w -gt $c.maxW) {
          $scale = [double]$c.maxW / [double]$c.w
          $nw = [int]$c.maxW; $nh = [int][Math]::Round($c.h * $scale)
          $small = New-Object System.Drawing.Bitmap $nw, $nh
          $g2 = [System.Drawing.Graphics]::FromImage($small)
          $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
          $g2.DrawImage($bmp, 0, 0, $nw, $nh); $g2.Dispose(); $bmp.Dispose(); $bmp = $small
        }
        $bmp.Save([string]$c.file, [System.Drawing.Imaging.ImageFormat]::Png)
        $res.shot = @{ file = [string]$c.file; scale = $scale; w = $bmp.Width; h = $bmp.Height }; $bmp.Dispose()
      }
      'cursor' { $p = New-Object AW+POINT; [void][AW]::GetCursorPos([ref]$p); $res.pos = @{ x = $p.X; y = $p.Y } }
      'move' { [void][AW]::SetCursorPos([int]$c.x, [int]$c.y) }
      'click' {
        [void][AW]::SetCursorPos([int]$c.x, [int]$c.y); Start-Sleep -Milliseconds 60
        for ($i = 0; $i -lt [int]$c.count; $i++) {
          [AW]::mouse_event((Btn $c.button $true), 0, 0, 0, [IntPtr]::Zero); Start-Sleep -Milliseconds 30
          [AW]::mouse_event((Btn $c.button $false), 0, 0, 0, [IntPtr]::Zero); Start-Sleep -Milliseconds 60
        }
      }
      'drag' {
        [void][AW]::SetCursorPos([int]$c.x, [int]$c.y); Start-Sleep -Milliseconds 80
        [AW]::mouse_event(2, 0, 0, 0, [IntPtr]::Zero)
        for ($i = 1; $i -le 20; $i++) {
          [void][AW]::SetCursorPos([int]($c.x + ($c.x2 - $c.x) * $i / 20), [int]($c.y + ($c.y2 - $c.y) * $i / 20)); Start-Sleep -Milliseconds 15
        }
        [AW]::mouse_event(4, 0, 0, 0, [IntPtr]::Zero)
      }
      'scroll' { [void][AW]::SetCursorPos([int]$c.x, [int]$c.y); [AW]::mouse_event(0x0800, 0, 0, [int]$c.delta, [IntPtr]::Zero) }
      'type' {
        [System.Windows.Forms.Clipboard]::SetText([string]$c.text)
        [System.Windows.Forms.SendKeys]::SendWait('^v'); Start-Sleep -Milliseconds 80
      }
      'key' { [System.Windows.Forms.SendKeys]::SendWait([string]$c.keys); Start-Sleep -Milliseconds 80 }
      default { throw "unknown cmd $($c.cmd)" }
    }
  } catch { $res = @{ ok = $false; error = $_.Exception.Message } }
  [Console]::Out.WriteLine(($res | ConvertTo-Json -Compress -Depth 5))
}
`

/** "ctrl+shift+k" → "^+k"; "enter" → "{ENTER}"; "f5" → "{F5}" (SendKeys syntax). */
export function toSendKeys(keys: string): string {
  const named: Record<string, string> = {
    enter: '{ENTER}', return: '{ENTER}', esc: '{ESC}', escape: '{ESC}', tab: '{TAB}', space: ' ',
    backspace: '{BACKSPACE}', delete: '{DEL}', del: '{DEL}', up: '{UP}', down: '{DOWN}', left: '{LEFT}', right: '{RIGHT}',
    home: '{HOME}', end: '{END}', pageup: '{PGUP}', pagedown: '{PGDN}', insert: '{INS}',
  }
  const mods: Record<string, string> = { ctrl: '^', control: '^', shift: '+', alt: '%' }
  // A trailing "+" is the plus key itself: "+", "ctrl++"
  const parts = keys.toLowerCase().replace(/\+$/, '+plus').split('+').map((s) => s.trim()).filter(Boolean)
    .map((p) => (p === 'plus' ? '+' : p))
  if (!parts.length) throw new Error('empty key combo')
  let prefix = ''
  for (const p of parts.slice(0, -1)) {
    if (!mods[p]) throw new Error(`unknown modifier "${p}" in "${keys}"`)
    prefix += mods[p]
  }
  const k = parts[parts.length - 1]
  let main: string
  if (named[k]) main = named[k]
  else if (/^f([1-9]|1[0-2])$/.test(k)) main = `{${k.toUpperCase()}}`
  else if (k.length === 1) main = /[+^%~(){}[\]]/.test(k) ? `{${k}}` : k
  else throw new Error(`unknown key "${k}" in "${keys}"`)
  return prefix + main
}

export class WindowsDriver implements PointerDriver {
  private ps: ChildProcessWithoutNullStreams
  private buf = ''
  private queue: Array<{ resolve: (v: any) => void; reject: (e: Error) => void }> = []

  constructor() {
    if (process.platform !== 'win32') throw new Error('Screen control is implemented for Windows only')
    const dir = mkdtempSync(join(tmpdir(), 'aiw-pointer-'))
    const script = join(dir, 'driver.ps1')
    writeFileSync(script, '﻿' + PS_SCRIPT, 'utf8')
    this.ps = spawn('powershell.exe', ['-NoProfile', '-NoLogo', '-Sta', '-ExecutionPolicy', 'Bypass', '-File', script], { windowsHide: true })
    this.ps.stdout.setEncoding('utf8')
    this.ps.stdout.on('data', (d: string) => {
      this.buf += d
      let i
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).trim()
        this.buf = this.buf.slice(i + 1)
        if (!line.startsWith('{')) continue
        const waiter = this.queue.shift()
        if (!waiter) continue
        try {
          const j = JSON.parse(line)
          j.ok ? waiter.resolve(j) : waiter.reject(new Error(`pointer driver: ${j.error}`))
        } catch (e) { waiter.reject(e as Error) }
      }
    })
    this.ps.on('exit', () => { for (const w of this.queue.splice(0)) w.reject(new Error('pointer driver exited')) })
  }

  private send<T = any>(cmd: Record<string, unknown>): Promise<T> {
    return new Promise((resolve, reject) => {
      this.queue.push({ resolve, reject })
      this.ps.stdin.write(JSON.stringify(cmd) + '\n')
    })
  }

  async listWindows(): Promise<WindowInfo[]> {
    return ((await this.send({ cmd: 'windows' })).windows ?? []).map(normWin)
  }
  async focus(hwnd: string): Promise<WindowInfo> {
    return normWin((await this.send({ cmd: 'focus', hwnd })).window)
  }
  async screenshot(rect: { x: number; y: number; w: number; h: number }, file: string, maxWidth: number): Promise<ShotInfo> {
    return (await this.send({ cmd: 'shot', ...rect, file, maxW: maxWidth })).shot
  }
  async cursor() { return (await this.send({ cmd: 'cursor' })).pos }
  async move(x: number, y: number) { await this.send({ cmd: 'move', x, y }) }
  async click(x: number, y: number, button: 'left' | 'right', count: 1 | 2) { await this.send({ cmd: 'click', x, y, button, count }) }
  async drag(x: number, y: number, x2: number, y2: number) { await this.send({ cmd: 'drag', x, y, x2, y2 }) }
  async scroll(x: number, y: number, delta: number) { await this.send({ cmd: 'scroll', x, y, delta }) }
  async type(text: string) { await this.send({ cmd: 'type', text }) }
  async key(keys: string) { await this.send({ cmd: 'key', keys: toSendKeys(keys) }) }
  close() { this.ps.stdin.end(); setTimeout(() => this.ps.kill(), 500).unref() }
}

const normWin = (w: any): WindowInfo => ({ ...w, hwnd: String(w.hwnd), minimized: !!w.minimized })
