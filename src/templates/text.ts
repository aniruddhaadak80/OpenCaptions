import { useT, type MessageKey } from '../i18n'
import type { Template } from './types'

/** Localised name / tagline of a template (built-ins are translated, saved ones keep the user's text). */
export function useTemplateText() {
  const t = useT()
  return {
    name: (tpl: Template) => (tpl.builtin ? t(`tpl.${tpl.id}` as MessageKey) : tpl.name),
    tagline: (tpl: Template) => (tpl.builtin ? t(`tpl.${tpl.id}.d` as MessageKey) : tpl.tagline || t('templates.custom')),
    niche: (n: Template['niche']) => t(`templates.niche.${n}` as MessageKey),
  }
}
