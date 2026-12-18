import { defineEventHandler } from 'h3'
import { handleAuth } from '../../auth'

export default defineEventHandler(handleAuth)
