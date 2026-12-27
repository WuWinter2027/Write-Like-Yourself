import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { registerCreator } from './skill-store.js'
import { registerAnalysis } from './analysis-service.js'
import { registerAuto } from './auto-service.js'

export const name = 'wly'
export const inject = ['skills']
const locator = new URL('./skills/wly/SKILL.md', import.meta.url)
const readSkill = () => readFileSync(locator, 'utf8')
const base = {
  name, description: readSkill().match(/^description: (.+)$/m)[1].trim(),
  invocation: { modelInvocable: true, userInvocable: true },
  provider: 'dsh-write-like-yourself', source: 'bundled',
  resourceBase: {kind: 'directory', path: fileURLToPath(new URL('.', locator)).replaceAll('\\', '/')}
}

export function apply(ctx) {
  let invalidate
  ctx.skills.registerProvider(control => {
    invalidate = () => control?.invalidate?.()
    return {
      name: base.provider,
      async list() { return [{ ...base, rank: 600, locator }] },
      async get() {
        const content = readSkill().replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim()
        return { ...base, content }
      }
    }
  })
  registerCreator(ctx, () => invalidate?.())
  registerAnalysis(ctx)
  registerAuto(ctx, () => invalidate?.())
}
