import { describe, expect, it } from 'vitest'
import { isImagePath, resultShots } from './result-shots.js'

describe('result shots', () => {
  it('points a delivered png at the image route, and leaves source files out', () => {
    const shots = resultShots({
      project: 'aicc_mvp',
      id: 'run 1',
      shots: ['browser/01-goto.png'],
      uiShots: ['reports/ui/home/latest/02.png'],
      files: [{ path: '.browser-shots/01-login-form.png' }, { path: 'src/app.ts' }, { path: 'note.md' }],
    }, '')
    expect(shots.map((s) => s.label)).toEqual([
      'browser/01-goto.png',
      'reports/ui/home/latest/02.png',
      '.browser-shots/01-login-form.png',
    ])
    expect(shots[2].src).toBe('/api/runs/aicc_mvp/run%201/raw?path=deliverables%2F.browser-shots%2F01-login-form.png')
    expect(shots[1].src).toContain('/api/projects/aicc_mvp/raw?path=')
    expect(isImagePath('steps/01-tester.md')).toBe(false)
    expect(isImagePath('deliverables/.browser-shots/01-login-form.png')).toBe(true)
  })
})
