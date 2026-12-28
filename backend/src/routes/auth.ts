import { Hono } from 'hono'
import { deleteCookie, setCookie } from 'hono/cookie'
import {
  SESSION_COOKIE_NAME,
  createSessionValue,
  isAuthRequired,
  isRequestAuthenticated,
  verifyAccessToken,
} from '../middleware/auth.js'
import { badRequest, success } from '../utils/response.js'

const app = new Hono()

app.get('/status', (c) => {
  return success(c, {
    required: isAuthRequired(),
    authenticated: isRequestAuthenticated(c),
  })
})

app.post('/login', async (c) => {
  if (!isAuthRequired()) {
    return success(c, { required: false, authenticated: true })
  }
  const body = await c.req.json().catch(() => ({}))
  const token = typeof body?.token === 'string' ? body.token : ''
  if (!token.trim()) {
    return badRequest(c, 'Enter the access passphrase')
  }
  if (!verifyAccessToken(token)) {
    return c.json({ code: 401, message: 'Wrong access passphrase' }, 401)
  }

  setCookie(c, SESSION_COOKIE_NAME, createSessionValue(), {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    maxAge: 60 * 60 * 24 * 30, // 30 天免重复输入
  })

  return success(c, { required: true, authenticated: true })
})

app.post('/logout', (c) => {
  deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' })
  return success(c, {
    required: isAuthRequired(),
    authenticated: !isAuthRequired(),
  })
})

export default app
