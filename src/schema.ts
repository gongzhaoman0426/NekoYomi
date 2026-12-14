import { z } from 'zod'

const field = z.string().trim().min(1).max(1000)
const reading = z.array(z.tuple([field, field])).min(1)
const readings = { exampleRomaji: reading, quoteRomaji: reading }
export const entry = z.object({
  written: field,
  kana: z
    .string()
    .trim()
    .regex(/^[ぁ-ゖァ-ヺー・]{1,72}$/u),
  pos: field,
  level: z.enum(['N1', 'N2', 'N3', 'N4', 'N5', '非重点']),
  meaning: field,
  usage: field,
  example: field,
  translation: field,
  ...readings,
})

export const translation = z.array(z.object({ id: z.number().int(), text: field }))

export const grammarResponse = z.object({
  cards: z.array(
    z.object({
      pattern: z.string().trim().min(1).max(120),
      patternRomaji: z
        .string()
        .trim()
        .max(480)
        .regex(/[a-z]/i)
        .regex(/^[\p{Script=Latin}\p{P}\p{M}0-9 +~]+$/u)
        .optional()
        .catch(undefined),
      aliases: z
        .array(z.string().trim().min(1).max(120))
        .nullish()
        .transform((a) => a ?? []),
      line: z.number().int().positive(),
      meaning: field,
      formation: field,
      usage: field,
      translation: field,
      level: z.enum(['N1', 'N2', 'N3', 'N4', 'N5', '非重点']).default('非重点'),
      example: field,
      exampleZh: field,
      ...readings,
    }),
  ),
})
