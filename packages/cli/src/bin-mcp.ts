import { startStdioServer } from './mcp'

startStdioServer().catch((e: unknown) => {
  process.stderr.write(`opencaptions-mcp: ${e instanceof Error ? e.stack : String(e)}\n`)
  process.exit(1)
})
