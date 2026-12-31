// Copyright (c) 2026 https://github.com/danielgarciabsb
import type { SendQueue } from './queue.ts'

export class Metrics {
  private buckets = new Map([0.01, 0.05, 0.1, 0.25, 0.5, 1, 5, 20, Infinity].map(n => [n, 0]))
  private count = 0
  private sum = 0
  private rejected = 0

  observe(ms: number, status: number) {
    this.count++
    this.sum += ms / 1000
    if (status === 429) this.rejected++
    for (const [upper, count] of this.buckets) {
      if (ms / 1000 <= upper) this.buckets.set(upper, count + 1)
    }
  }

  render(queue: SendQueue) {
    const { pending, capacity, active, oldestSeconds, circuit } = queue.status()
    const lines = [
      '# TYPE whatsapp_http_duration_seconds histogram',
      ...Array.from(this.buckets, ([upper, count]) =>
        `whatsapp_http_duration_seconds_bucket{le="${upper === Infinity ? '+Inf' : upper}"} ${count}`),
      'whatsapp_http_duration_seconds_sum ' + this.sum,
      'whatsapp_http_duration_seconds_count ' + this.count
    ]
    const metric = (name: string, value: number) => {
      lines.push(`# TYPE whatsapp_${name} ${name.endsWith('_total') ? 'counter' : 'gauge'}`, `whatsapp_${name} ${value}`)
    }
    metric('queue_pending', pending)
    metric('queue_capacity', capacity)
    metric('queue_active', active)
    metric('pending_reads', queue.gateway.pendingReads)
    metric('blocked_reads', queue.gateway.blocked.read)
    metric('blocked_submissions', queue.gateway.blocked.send)
    metric('automatic_reconnects_total', queue.reconnects)
    metric('channel_conflicts_total', queue.editConflicts)
    metric('receipt_recoveries_total', queue.receiptRecoveries)
    metric('queue_oldest_seconds', oldestSeconds)
    metric('http_rejected_total', this.rejected)
    metric('submissions_uncertain_total', queue.uncertain)
    metric('storage_failures_total', queue.totalStorageFailures)
    lines.push('# TYPE whatsapp_circuit_transitions_total counter')
    for (const [kind, circuit] of Object.entries(queue.gateway.circuits)) {
      lines.push(`whatsapp_circuit_transitions_total{kind="${kind}"} ${circuit.transitions}`)
    }
    metric('retries_total', queue.gateway.retries)
    metric('circuit_state', circuit === 'open' ? 1 : circuit === 'half_open' ? 2 : 0)
    for (const [key, count] of Object.entries(queue.counts)) metric('sends_' + key + '_total', count)
    return lines.join('\n') + '\n'
  }
}
