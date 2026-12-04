/**
 * 阅读目标 / 成就纯函数复核（B3-T33/T34）。
 * 不建库：目标环、连续天数、100 小时、1000 条标注的边界都在 core 里判定。
 */

import {
  dailyGoalProgress,
  evaluateAchievements,
  sanitizeDailyGoalMinutes
} from '@reader/core'

function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`)
  if (!ok) process.exitCode = 1
}

const partial = dailyGoalProgress(15 * 60, 30)
check('G1 目标环 30 分钟读到 15 分钟 = 50%', partial.percent === 50 && !partial.met)
const done = dailyGoalProgress(31 * 60, 30)
check('G2 超过目标固定 100% 且 remaining=0', done.percent === 100 && done.met && done.remainingSeconds === 0)
check('G3 非法分钟数夹到 1..1440', sanitizeDailyGoalMinutes(-5) === 1 && sanitizeDailyGoalMinutes(99999) === 1440)
check('G4 目标输入四舍五入', sanitizeDailyGoalMinutes(29.6) === 30)

const empty = evaluateAchievements({ finishedBooks: 0, streakDays: 0, totalSeconds: 0, annotationCount: 0 })
check('A1 空数据没有任何成就', empty.every((item) => !item.unlocked && item.progress === 0))
const first = evaluateAchievements({ finishedBooks: 1, streakDays: 0, totalSeconds: 0, annotationCount: 0 })
check('A2 第一本读完解锁', first.find((item) => item.id === 'first-book')?.unlocked === true)
const streak7 = evaluateAchievements({ finishedBooks: 0, streakDays: 7, totalSeconds: 0, annotationCount: 0 })
check('A3 连续 7 天解锁，30 天未解锁', streak7.find((item) => item.id === 'streak-7')?.unlocked === true && streak7.find((item) => item.id === 'streak-30')?.unlocked === false)
const hours = evaluateAchievements({ finishedBooks: 0, streakDays: 0, totalSeconds: 100 * 3600, annotationCount: 0 })
check('A4 100 小时解锁', hours.find((item) => item.id === 'hours-100')?.unlocked === true)
const annotations = evaluateAchievements({ finishedBooks: 0, streakDays: 0, totalSeconds: 0, annotationCount: 1000 })
check('A5 1000 条标注解锁', annotations.find((item) => item.id === 'annotations-1000')?.unlocked === true)
const capped = evaluateAchievements({ finishedBooks: 9, streakDays: 99, totalSeconds: 999999, annotationCount: 2000 })
check('A6 进度封顶到 target，不会显示 900%', capped.every((item) => item.progress <= item.target))
check('A7 成就定义共 5 条', empty.length === 5)

const labels = empty.map((item) => item.id).join(',')
check('A8 成就顺序稳定（界面/移动端共用）', labels === 'first-book,streak-7,streak-30,hours-100,annotations-1000', labels)

console.log('verify-goals done')
