import * as core from '@reader/core'
const ns = core as unknown as Record<string, unknown>
console.log('EXPORT_COUNT:', Object.keys(ns).length)
console.log('KEYS:', Object.keys(ns).join(','))
