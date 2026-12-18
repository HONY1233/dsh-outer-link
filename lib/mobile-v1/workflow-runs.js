/**
 * Fold durable `tool-workflow/*` events into run → phase → member trees for
 * the mobile runtime panel.
 *
 * The shape matches the desktop `workflowRunDefinition` projection: statuses
 * come only from settled `agent-end`/`run-end` evidence, members are keyed by
 * `seq` rather than label, and a missing phase stays distinct from an empty
 * phase string. A window that starts after `run-start` never fabricates a run.
 * @module dsh-mobile-v1/workflow-runs
 */

const MEMBER_RUNNING = 'running'
const MEMBER_INTERRUPTED = 'interrupted'

const RUN_STATUS_FROM_STOP = Object.freeze({
  completed: 'completed',
  error: 'failed',
  cancelled: 'cancelled',
})

const MEMBER_STATUS_FROM_OUTCOME = Object.freeze({
  completed: 'completed',
  failed: 'failed',
  cancelled: 'cancelled',
})

/** Stable key separating an omitted phase from an empty-string phase. */
export function phaseKeyOf(phase) {
  if (phase === undefined) return 'missing'
  return `value:${phase.length}:${phase}`
}

/**
 * Derive workflow runs from durable session events.
 * @param {ReadonlyArray<{event?: object}|object>} entries - event records.
 * @param {{ interrupted?: boolean, abandonedRunIds?: Iterable<string> }} [options] - abandonment evidence.
 * @returns {Array<{ id: string, runId: string, name: string, status: string, seq: number|undefined, phases: Array<{ key: string, phase: string|null, members: Array<{ seq: number, label: string, status: string, childId: string }> }> }>} runs.
 */
export function deriveWorkflowRuns(entries, options) {
  const interrupted = Boolean(options && options.interrupted)
  const byRun = new Map()
  const out = []
  for (const entry of entries || []) {
    const e = entry && entry.event ? entry.event : entry
    if (!e || typeof e.type !== 'string') continue
    if (e.type !== 'tool-workflow/run-start'
      && e.type !== 'tool-workflow/agent-start'
      && e.type !== 'tool-workflow/agent-end'
      && e.type !== 'tool-workflow/run-end') continue
    const data = e.data
    if (!data || typeof data !== 'object') continue
    const runId = data.runId === undefined || data.runId === null ? '' : String(data.runId)
    if (runId === '') continue

    if (e.type === 'tool-workflow/run-start') {
      const run = {
        id: `workflow-${runId}`,
        runId,
        name: typeof data.name === 'string' && data.name !== '' ? data.name.slice(0, 200) : '',
        status: MEMBER_RUNNING,
        seq: Number.isSafeInteger(e.seq) ? e.seq : undefined,
        phases: [],
      }
      const existing = byRun.get(runId)
      if (existing) {
        out[existing.index] = run
      } else {
        byRun.set(runId, { index: out.length, run })
        out.push(run)
      }
      continue
    }

    const holder = byRun.get(runId)
    if (!holder) continue
    const run = holder.run

    if (e.type === 'tool-workflow/agent-start') {
      if (typeof data.seq !== 'number' || !Number.isFinite(data.seq)) continue
      const seq = data.seq
      const rawPhase = data.phase === undefined ? undefined : (typeof data.phase === 'string' ? data.phase : '')
      const key = phaseKeyOf(rawPhase)
      let group = run.phases.find((item) => item.key === key)
      if (!group) {
        group = { key, phase: rawPhase === undefined ? null : rawPhase, members: [] }
        run.phases.push(group)
      }
      const member = {
        seq,
        label: typeof data.label === 'string' ? data.label.slice(0, 200) : '',
        status: MEMBER_RUNNING,
        childId: data.childId === undefined || data.childId === null ? '' : String(data.childId).slice(0, 200),
      }
      const at = group.members.findIndex((item) => item.seq === seq)
      if (at === -1) group.members.push(member)
      else group.members[at] = member
      continue
    }

    if (e.type === 'tool-workflow/agent-end') {
      if (typeof data.seq !== 'number' || !Number.isFinite(data.seq)) continue
      const status = MEMBER_STATUS_FROM_OUTCOME[data.outcome] || MEMBER_RUNNING
      for (const group of run.phases) {
        const member = group.members.find((item) => item.seq === data.seq)
        if (member) {
          member.status = status
          break
        }
      }
      continue
    }

    run.status = RUN_STATUS_FROM_STOP[data.stopReason] || MEMBER_RUNNING
  }

  const abandoned = options && options.abandonedRunIds ? new Set(options.abandonedRunIds) : null
  if (interrupted || (abandoned && abandoned.size > 0)) {
    for (const item of out) {
      const run = item.run ?? item
      if (run.status !== MEMBER_RUNNING) continue
      const dropped = abandoned === null ? interrupted : abandoned.has(run.runId)
      if (!dropped) continue
      run.status = MEMBER_INTERRUPTED
      for (const group of run.phases) {
        for (const member of group.members) {
          if (member.status === MEMBER_RUNNING) member.status = MEMBER_INTERRUPTED
        }
      }
    }
  }
  return out
}

/**
 * Collect run ids whose opening turn ended interrupted or forked.
 * @param {ReadonlyArray<{event?: object}|object>} entries - durable events.
 * @returns {string[]} abandoned run ids.
 */
export function abandonedWorkflowRunIds(entries) {
  const events = []
  const turnBySeq = new Map()
  const starts = []
  for (const entry of entries || []) {
    const e = entry && entry.event ? entry.event : entry
    if (!e || typeof e !== 'object' || !e.data || typeof e.data !== 'object') continue
    events.push(e)
    if (typeof e.data.turn !== 'number') continue
    turnBySeq.set(e.seq, e.data.turn)
    if (e.type === 'turn/start') starts.push([e.seq, e.data.turn])
  }
  starts.sort((a, b) => a[0] - b[0])
  const abandonedTurns = new Set()
  for (const e of events) {
    if (e.type !== 'turn/end' || typeof e.data?.turn !== 'number') continue
    const reason = e.data.reason && e.data.reason.kind
    if (reason === 'interrupted' || reason === 'forked') abandonedTurns.add(e.data.turn)
  }
  if (abandonedTurns.size === 0) return []
  const turnOfSeq = (seq) => {
    const exact = turnBySeq.get(seq)
    if (typeof exact === 'number') return exact
    let lo = 0
    let hi = starts.length - 1
    let found = -1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (starts[mid][0] <= seq) {
        found = mid
        lo = mid + 1
      } else {
        hi = mid - 1
      }
    }
    return found < 0 ? null : starts[found][1]
  }
  const ids = []
  for (const e of events) {
    if (e.type !== 'tool-workflow/run-start' || e.data?.runId === undefined || e.data?.runId === null) continue
    const turn = turnOfSeq(e.seq)
    if (turn !== null && abandonedTurns.has(turn)) ids.push(String(e.data.runId))
  }
  return ids
}
