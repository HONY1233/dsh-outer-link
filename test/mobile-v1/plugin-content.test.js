import assert from 'node:assert/strict'
import { mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { readDeliverable, readJobOutput, readPluginContent, stopJob } from '../../lib/mobile-v1/plugin-content.js'

const SESSION = 's1'

function event(seq, type, data) {
  return { seq, type, data }
}

function projections(values) {
  return {
    invoke: async () => ({ values }),
  }
}

function controller(records) {
  return {
    page: async () => ({ records: records.map((item) => ({ event: item })), hasMore: false, cursor: 10 }),
    list: async () => ({
      items: [
        {
          sessionId: 'c1',
          running: true,
          projections: {
            values: {
              title: 'Child session',
              tokenUsage: {
                uncachedInputTokens: 10,
                outputTokens: 20,
                cacheReadTokens: 3,
                cacheWriteTokens: 4,
              },
              subagentTiming: { settledMs: 1000, active: { since: 100, through: 500 } },
            },
          },
        },
      ],
    }),
  }
}

function jobs() {
  const rows = [
    {
      id: 'bash-1',
      kind: 'bash',
      label: 'npm test',
      owner: SESSION,
      status: 'running',
      progress: '3/10',
      startedAt: 100,
      output: { total: 20, earliest: 0 },
    },
    {
      id: 'bash-2',
      kind: 'bash',
      label: 'foreign',
      owner: 'other',
      status: 'running',
      startedAt: 50,
      output: { total: 0, earliest: 0 },
    },
  ]
  return {
    rows,
    killCalls: [],
    list() {
      return rows
    },
    get(id) {
      const row = rows.find((item) => item.id === id)
      if (row === undefined) {
        const error = new Error('job not found')
        error.status = 404
        throw error
      }
      return row
    },
    readAt(_id, from) {
      return {
        chunks: [
          { at: 0, text: 'hello ', channel: 'stdout' },
          { at: 6, text: 'world', channel: 'stdout' },
        ].filter((chunk) => chunk.at >= from),
        next: 11,
        lossy: false,
      }
    },
    kill(id, caller, reason) {
      this.killCalls.push({ id, caller, reason })
      return 'requested'
    },
  }
}

function ctxFor({ values = {}, records = [], jobService = jobs(), list } = {}) {
  const fakeController = controller(records)
  if (list !== undefined) fakeController.list = list
  return {
    get(name) {
      if (name === 'sessionController') return fakeController
      if (name === 'typertGateway') return projections(values)
      if (name === 'jobs') return jobService
      return undefined
    },
    fakeController,
  }
}

test('projects the five sections and hides deleted or foreign work', async () => {
  const values = {
    title: 'Parent',
    subagentCatalog: [{ id: 'c1', name: 'worker', label: 'do work', mode: 'continuable', createdAt: 1 }],
    agentTeam: {
      enabled: true,
      tasks: [
        { id: 't1', subject: 'write', description: 'docs', status: 'pending', ownerName: 'lead', blockedBy: [] },
        { id: 't2', subject: 'gone', description: '', status: 'deleted', blockedBy: [] },
      ],
    },
    demoState: { ok: true, token: 'secret' },
    todos: [
      { content: 'write docs', status: 'in_progress' },
      { content: 'ship', status: 'completed' },
      { content: 'odd', status: 'weird' },
    ],
    plan: { active: true, pending: true },
  }
  const records = [
    event(1, 'deliverables/presented', { turn: 2, callId: 'c', files: [{ path: '/tmp/a.pdf', description: 'report' }] }),
  ]
  const ctx = ctxFor({ values, records })
  const body = await readPluginContent(ctx, SESSION)

  assert.equal(body.ok, true)
  assert.deepEqual(body.sections.deliverables.items.map((row) => row.path), ['/tmp/a.pdf'])
  assert.equal(body.sections.subagents.items[0].status, 'running')
  assert.equal(body.sections.subagents.items[0].tokens, 37)
  assert.equal(body.sections.subagents.items[0].durationMs, 1400)
  assert.equal(body.sections.tasks.count, 1)
  assert.equal(body.sections.tasks.items[0].subject, 'write')
  assert.equal(body.sections.jobs.count, 1)
  assert.equal(body.sections.jobs.items[0].label, 'npm test')
  assert.equal(body.sections.others.items[0].plugin, 'projection')
  assert.equal(body.sections.others.items[0].json.token, '[已隐藏]')
  assert.equal(body.sections.others.items.some((row) => row.title === 'title'), false)
  assert.equal(body.sections.others.items.some((row) => row.title === 'todos'), false)
  assert.equal(body.sections.plan.count, 3)
  assert.deepEqual(body.sections.plan.items.map((row) => row.subject), ['write docs', 'ship', 'odd'])
  assert.deepEqual(body.sections.plan.items.map((row) => row.status), ['in_progress', 'completed', 'pending'])
  assert.equal(body.sections.plan.active, true)
  assert.equal(body.sections.plan.pending, true)
})

test('projects goal, skills and workflow runs into the runtime panel', async () => {
  const skills = { list: async () => ({ result: { ok: true, value: { skills: [
    { name: 'release', description: 'Release helper', modelInvocable: true },
    { name: 'only-user', description: '', modelInvocable: false },
  ] } } }) }
  const records = [
    event(1, 'turn/start', { turn: 1 }),
    event(2, 'tool-workflow/run-start', { runId: 'run-1', name: 'survey' }),
    event(3, 'tool-workflow/agent-start', { runId: 'run-1', seq: 0, label: 'worker', phase: 'scan', childId: 'c1' }),
    event(4, 'tool-workflow/agent-end', { runId: 'run-1', seq: 0, outcome: 'completed' }),
    event(5, 'turn/end', { turn: 1, reason: { kind: 'interrupted' } }),
  ]
  const ctx = ctxFor({
    records,
    values: {
      goal: {
        goal: { id: 'goal-1', revision: 2, objective: 'Ship it', phase: 'active', maxGoalRounds: 6 },
        roundsStarted: 1,
        createdAt: 100,
        updatedAt: 200,
      },
    },
  })
  ctx.get = (name) => {
    if (name === 'apiProxy') return { skills }
    if (name === 'sessionController') return ctx.fakeController
    if (name === 'typertGateway') return projections({ goal: {
      goal: { id: 'goal-1', revision: 2, objective: 'Ship it', phase: 'active', maxGoalRounds: 6 },
      roundsStarted: 1,
      createdAt: 100,
      updatedAt: 200,
    } })
    if (name === 'jobs') return jobs()
    return undefined
  }
  const body = await readPluginContent(ctx, SESSION)
  assert.equal(body.sections.goal.id, 'goal-1')
  assert.equal(body.sections.goal.phase, 'active')
  assert.equal(body.sections.goal.roundsStarted, 1)
  assert.deepEqual(body.sections.skills.items.map((row) => row.name), ['release', 'only-user'])
  assert.equal(body.sections.skills.items[1].modelInvocable, false)
  assert.equal(body.sections.workflows.count, 1)
  const run = body.sections.workflows.items[0]
  assert.equal(run.id, 'workflow-run-1')
  assert.equal(run.status, 'interrupted')
  assert.equal(run.phases[0].phase, 'scan')
  assert.equal(run.phases[0].members[0].status, 'completed')
  assert.equal(body.sections.others.items.some((row) => row.title === 'goal'), false)
})

test('section failures stay inline', async () => {
  const ctx = {
    get(name) {
      if (name === 'sessionController') return { page: async () => ({ records: [], hasMore: false }) }
      if (name === 'typertGateway') return projections({})
      if (name === 'jobs') return { list() { throw new Error('jobs offline') }, get() {}, readAt() {}, kill() {} }
      return undefined
    },
  }
  const body = await readPluginContent(ctx, SESSION)
  assert.equal(body.sections.jobs.error, 'jobs offline')
  assert.deepEqual(body.sections.tasks, { count: 0, items: [] })
  assert.deepEqual(body.sections.deliverables, { count: 0, items: [] })
})

test('plugin records require the explicit switch', async () => {
  const records = [event(3, 'plugin:demo/state', { step: 1, secret: 'x', token: 'y' })]
  const off = await readPluginContent(ctxFor({ records }), SESSION)
  assert.equal(off.sections.others.items.length, 0)
  const on = await readPluginContent(ctxFor({ records }), SESSION, { pluginRecords: true })
  assert.equal(on.sections.others.items[0].plugin, 'demo')
  assert.equal(on.sections.others.items[0].json.secret, '[已隐藏]')
})

test('job output reads without advancing the model cursor and bounds the page', () => {
  const service = jobs()
  service.readAt = () => ({
    chunks: [
      { at: 0, text: 'a'.repeat(20_000) },
      { at: 20_000, text: 'b'.repeat(20_000) },
      { at: 40_000, text: 'c' },
    ],
    next: 40_001,
    lossy: true,
  })
  const ctx = ctxFor({ jobService: service })
  const page = readJobOutput(ctx, SESSION, 'bash-1', 0)
  assert.equal(page.chunks.length, 1)
  assert.equal(page.next, 20_000)
  assert.equal(page.lossy, true)
  assert.equal(page.status, 'running')
})

test('stop verifies job ownership', () => {
  const service = jobs()
  const ctx = ctxFor({ jobService: service })
  const result = stopJob(ctx, SESSION, 'bash-1')
  assert.equal(result.requested, true)
  assert.equal(service.killCalls[0].caller, SESSION)
  assert.throws(() => stopJob(ctx, SESSION, 'bash-2'), (error) => error.status === 403)
})

test('deliverable reads only presented files and rejects symlinks', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-plugin-content-'))
  const textPath = join(dir, 'note.txt')
  writeFileSync(textPath, 'hello deliverable')
  const linkPath = join(dir, 'link.txt')
  symlinkSync(textPath, linkPath)
  const records = [
    event(5, 'deliverables/presented', {
      turn: 1,
      callId: 'c',
      files: [{ path: textPath }, { path: linkPath }],
    }),
  ]
  const ctx = ctxFor({ records })
  const text = await readDeliverable(ctx, SESSION, textPath)
  assert.equal(text.kind, 'text')
  assert.equal(text.text, 'hello deliverable')
  await assert.rejects(() => readDeliverable(ctx, SESSION, linkPath), (error) => error.status === 403)
  await assert.rejects(() => readDeliverable(ctx, SESSION, join(dir, 'other.txt')), (error) => error.status === 404)
})
