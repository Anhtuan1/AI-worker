import { describe, expect, it } from 'vitest'
import type { SkillCard } from '@ai-worker/shared'
import { skillBrief, skillsForTask } from './skills-on-demand.js'

const knowledge: SkillCard = {
  id: 'project-knowledge',
  name: 'Project knowledge',
  brief: skillBrief({ id: 'project-knowledge', name: 'Project knowledge' }),
  body: '`aicc-center/backend/src/modules/auth/` does not exist. Use `aicc-center/backend/src/modules/auth/` instead.',
}

const security: SkillCard = {
  id: 'web-security',
  name: 'Web security',
  brief: skillBrief({ id: 'web-security', name: 'Web security', description: 'No customer data exposed; prevent XSS/CSRF/SQLi; check admin permissions' }),
  body: '- Use parameterised queries. Never build SQL from strings.',
}

describe('skills on demand', () => {
  it('keeps a routing line and does not put the body in the brief', () => {
    expect(security.brief).toMatch(/Use when/)
    expect(security.brief).toMatch(/Don't use when/)
    expect(security.brief).not.toMatch(/parameterised/)
    expect(knowledge.brief).toMatch(/Don't use when/)
  })

  it('loads a body when the task names a path or a skill term', () => {
    const hit = skillsForTask([knowledge, security], 'read aicc-center/backend/src/modules/auth')
    expect(hit).toContain('modules/auth/')
    expect(hit).not.toContain('parameterised')
    const xss = skillsForTask([knowledge, security], 'Review the login form for XSS')
    expect(xss).toContain('parameterised')
  })

  it('leaves bodies out when the task does not match', () => {
    expect(skillsForTask([knowledge, security], 'write a haiku about rain')).toBe('')
    expect(skillsForTask([knowledge], 'Ask the author for a title')).not.toContain('modules/auth')
  })

  it('loads project knowledge for a screen or a localhost port', () => {
    const screen = skillsForTask([knowledge], 'Check the member preferences screen')
    expect(screen).toContain('modules/auth/')
    const port = skillsForTask([knowledge], 'Add a member on localhost:8020')
    expect(port).toContain('modules/auth/')
  })

  it('returns at most two bodies', () => {
    const cards = [1, 2, 3].map((n) => ({
      id: `s${n}`,
      name: `Skill ${n}`,
      brief: 'Use when the task needs widgets. Don\'t use when it does not.',
      body: `body ${n} widgets`,
    }))
    const text = skillsForTask(cards, 'widgets for the form')
    expect(text.match(/^## /gm)).toHaveLength(2)
  })
})
