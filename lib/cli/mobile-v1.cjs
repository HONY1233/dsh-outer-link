#!/usr/bin/env node
'use strict'

import('../mobile-v1/cli-runner.js')
  .then(async ({ runCli }) => {
    const result = await runCli(process.argv.slice(2))
    if (result.stdout !== '') process.stdout.write(result.stdout)
    if (result.stderr !== '') process.stderr.write(result.stderr)
    process.exitCode = result.exitCode
  })
  .catch(() => {
    process.stderr.write('{"ok":false,"error":{"code":"cli-crash"}}\n')
    process.exitCode = 1
  })
