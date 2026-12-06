import { createApp } from './app.js'

const app = await createApp({ logger: true, startScheduler: true })
try {
  await app.listen({ port: Number(process.env.PORT ?? 3001), host: process.env.HOST ?? '127.0.0.1' })
} catch (error) {
  app.log.error(error)
  await app.close()
  process.exitCode = 1
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => { await app.close() })
