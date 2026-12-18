import { defineEventHandler, getRouterParam, createError } from 'h3'
import { restricted } from '../../services/restricted'
export default defineEventHandler(async (event) => {
  const slug = getRouterParam(event, 'slug') || ''
  if (!/^[a-z0-9-]+$/.test(slug)) throw createError({ statusCode: 404 })
  const result = await restricted(event, slug)
  if (result === undefined && !event.handled) throw createError({ statusCode: 404 })
  return result
})
