import { z } from 'zod'
import type { Site } from '../shared/page-model'
export const siteSchema = z.object({
  title: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300),
  home: z.union([z.literal(''), z.url({ protocol: /^https?$/ })]),
})
export const draftSchema = z.object({
  id: z.union([z.uuid(), z.literal('')]).default(''),
  revision: z.number().int().nonnegative().default(0),
  title: z.string().trim().max(200).default(''),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .max(90)
    .regex(/^(?:[a-z0-9]+(?:-[a-z0-9]+)*)?$/)
    .refine((s) => !/^(con|prn|aux|nul|com\d|lpt\d)$/.test(s))
    .default(''),
  description: z.string().max(500).default(''),
  cover: z.union([z.literal(''), z.string().regex(/^\/media\/[a-f0-9-]{36}\.(webp|gif)$/)]).default(''),
  category: z.string().trim().max(40).default(''),
  pinned: z.boolean().default(false),
  visibility: z.enum(['public', 'private', 'password']).default('public'),
  markdown: z.string().max(1000000).default(''),
  tags: z
    .array(z.string().trim().min(1).max(40))
    .max(25)
    .transform((t) => [...new Set(t)])
    .default([]),
})
export const actionSchema = z.object({
  id: z.uuid(), revision: z.number().int().positive(), scheduleId: z.string().min(1).nullable().default(null),
})
export type Draft = z.infer<typeof draftSchema> & {
  updatedAt: string
  trashed: boolean
  locked: boolean
  passwordHash?: string
}
export type Published = Draft & { publishedAt: string }
export interface Snapshot {
  site: Site
  articles: Published[]
}
export const initialSite: Site = { title: 'Notebook', description: '记录技术与生活。', home: '' }

export const imageName = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(?:webp|gif|mp4|webm)$/
