// design-flow · Host-половина: навыки пайплайна, инструменты состояния и
// веб-маршруты для панели. Браузерная половина — lib/client.js (dsh.client).
import { createSkillProvider } from './skills.js'
import { makeTools } from './tools.js'
import { registerRoutes } from './server.js'

export const name = 'design-flow'
export const inject = ['skills', 'tools', 'userQuestions']

export function apply(ctx) {
  ctx.effect(() => ctx.skills.registerProvider(() => createSkillProvider()))
  for (const tool of makeTools(ctx)) ctx.tools.register(tool)
  ctx.inject(['webServer'], (c) => {
    c.effect(() => registerRoutes(c))
  })
}
