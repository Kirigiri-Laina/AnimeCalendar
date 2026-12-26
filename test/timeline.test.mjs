import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { at, load } from './helper.mjs'

const { moveDay, periodFor, quarter, quarterDay, quarterCursor, scopeView, startScope } = await load('/src/lib/period.ts')
const { sanitizePersisted, DEFAULT_SETTINGS, emptyTracking } = await load('/src/lib/store.ts')
const { splitLocal } = await load('/src/lib/persistence.ts')
const { buildTimeline, watchingShows } = await load('/src/lib/timeline.ts')
const { quarterIndex, candidates, roster, statusCounts, seasonSlots, finishedWatching } = await load('/src/lib/roster.ts')
const { buildShows, buildUpcoming, withOverride } = await load('/src/lib/merge.ts')
const { addDays, airDay, dayNumber } = await load('/src/lib/time.ts')
const { airings, clashes } = await load('/src/lib/airings.ts')
const { buildWeek } = await load('/src/lib/week.ts')
const { buildIcs } = await load('/src/lib/ics.ts')
const { epTime, airedCount, hasEnded, nextEpisode, occurrencesBetween, evidence, totalEps } = await load('/src/lib/schedule.ts')
const { continuity } = await load('/src/lib/progress.ts')
const { premiereSeason } = await load('/src/lib/lineup.ts')
const { releaseMode } = await load('/src/lib/release.ts')
const { seasonStartOf, parseSeason } = await load('/src/lib/seasons.ts')
const { localLibrary } = await load('/src/lib/localStats.ts')
const settings = { ...DEFAULT_SETTINGS, tzMode: 'jst', weekStart: 1, lateNightCutoff: 2 }
const now = at('2026-12-26T05:00:00Z')
const day = (y, mo, d) => ({ y, mo, d })
const date = (d) => [d.y, d.mo, d.d]
const period = (anchor, view = 'week') => periodFor(anchor, view, settings)
const show = (id, props = {}) => ({ id, nameCn: '条目' + id, nameJp: 'Show ' + id, sites: [], periodDays: 7, fromCalendar: false, ...props })
const ids = (list) => list.map((s) => s.id)
const reading = (path) => JSON.parse(readFileSync(new URL('../public/data/' + path + '.json', import.meta.url)))
const live = reading('live')
const enh = reading('enhance')
const archive = reading('seasons')
const bd = { supplement: live.supplement, t: Date.parse(live.generated_at), byId: new Map(live.items.map((x) => [x.bgmId, x])), calendar: live.calendar, subjects: live.subjects, episodes: live.episodes }
const history = { ...archive, lineup: reading('lineup').entries, packs: Object.fromEntries(archive.seasons.map(k =>
  [k, parseSeason(reading('season-' + k))])), failed: [] }
const snapshot = buildTimeline(history, buildShows(live.calendar, bd, enh, now), buildUpcoming(bd, enh, now), bd, enh, now)
const snapshotIndex = quarterIndex(snapshot.values())

// 休播和预告随每日更新变化。用发布时的六部作品复现当时的排期，另以当前快照检查各视图的一致性。
const fixed = JSON.parse(readFileSync(new URL('./fixtures/timeline.json', import.meta.url)))
const fixedBd = { ...fixed, byId: new Map(fixed.items.map((x) => [x.bgmId, x])), t: Date.parse(fixed.generated_at) }
const fixedEnh = { entries: fixed.entries, regions: {} }
const map = buildTimeline({ timeline: fixed.timeline, packs: {}, seasons: [] },
  buildShows([], fixedBd, fixedEnh, now), null, fixedBd, fixedEnh, now)
const index = quarterIndex(map.values())

test('我的课表补充分组默认折叠，保留本机选择并忽略无效值', () => {
  const read = (settings) => sanitizePersisted({ settings }).settings.expandWatchingGroups
  assert.equal(read({ personalView: 'week' }), false)
  for (const value of [true, false]) {
    assert.equal(read({ expandWatchingGroups: value, rememberFilters: false }), value)
  }
  for (const value of ['true', null, 1, {}]) assert.equal(read({ expandWatchingGroups: value }), false)
})

test('两个默认视图、匿名回退与上次浏览可以独立选择', () => {
  assert.equal(startScope(settings, true), 'mine')
  assert.equal(startScope(settings, false), 'broadcast')
  assert.equal(scopeView('mine', settings), 'week')
  assert.equal(scopeView('broadcast', settings), 'season')
  for (const personalView of ['day','week','month','season']) {
    for (const broadcastView of ['day','week','month','season']) {
      const { settings: prefs } = sanitizePersisted({settings:{personalView,broadcastView,startPage:'last',lastPage:'mine'}})
      assert.equal(scopeView('mine',prefs),personalView)
      assert.equal(scopeView('broadcast',prefs),broadcastView)
      assert.equal(startScope(prefs,true),'mine')
      assert.equal(startScope(prefs,false),'broadcast')
    }
  }
  assert.equal(sanitizePersisted({settings:{defaultView:'month'}}).settings.broadcastView,'month')
  const invalid = sanitizePersisted({settings:{startPage:'other',broadcastView:'test',personalView:null}})
  assert.equal(invalid.settings.broadcastView,'season')
  assert.equal(invalid.settings.personalView,'week')
})

test('关闭记忆时磁盘不保留筛选条件，私人收藏从不进入设备偏好', () => {
  for (const rememberFilters of [false, true]) {
    const tracking = {...emptyTracking(),owner:'example',status:{6:'hold'}, watched:{6:3}, memos:{6:{comment:'私密信息'}}}
    const saved=splitLocal(JSON.stringify({settings:{rememberFilters},filters:{status:'hold',tag:'历史'},tracking}),'example')
    assert.equal(JSON.parse(saved.shared).filters.status,rememberFilters?'hold':'all')
    assert.deepEqual(JSON.parse(saved.shared).filters.tag,rememberFilters?['历史']:[])
    assert.ok(!saved.shared.includes('私密信息'))
    assert.equal(JSON.parse(saved.parts.collections).status[6],'hold')
    assert.equal(JSON.parse(saved.parts.episodes)[6],3)
  }
})

test('日期进位覆盖闰年、月末、跨季、跨年，季度跳转按日本自然季', () => {
  assert.deepEqual(date(moveDay(day(2028,1,31),'month',1)),[2028,2,29])
  assert.deepEqual(date(moveDay(day(2027,1,31),'month',1)),[2027,2,28])
  assert.deepEqual(date(moveDay(day(2027,1,31),'season',1)),[2027,4,30])
  assert.deepEqual(date(moveDay(day(2027,1,1),'day',-1)),[2026,12,31])
  assert.equal(quarter(moveDay(day(2026,9,26),'week',1)),'202610')
  assert.equal(quarterCursor('202610','202610'),null)
  assert.deepEqual(date(quarterCursor('202701','202610')),[2027,1,1])
  const week=period(day(2027,1,1))
  assert.deepEqual(date(week.first),[2026,12,28])
  assert.deepEqual(date(week.after),[2027,1,4])
  assert.deepEqual(date(periodFor(day(2027,1,1),'week',{...settings,weekStart:7}).first),[2026,12,27])
  assert.equal(period(day(2028,1,5),'season').days,91)
  assert.equal(period(day(2027,1,5),'season').days,90)
})

test('同一周跨年时合并相邻季，连播、重复来源按条目去重，收藏数量跟随视图', () => {
  const a=show(1,{dates:['2026-12-28','2026-12-28','2027-01-02']})
  const b=show(2,{dates:['2027-01-01']})
  const c=show(3,{dates:['2027-01-04']})
  const d=show(4,{dates:['2027-01-01']})
  const pool=quarterIndex([a,b,c,d])
  const tracking={...emptyTracking(),status:{1:'wish',2:'watching',3:'hold'}}
  const anchor=day(2027,1,1)
  const visible=(view)=>{
    const p=period(anchor,view)
    return roster([...candidates(pool,p),a],p,settings,now,false).main
  }
  assert.deepEqual(statusCounts(visible('day'),tracking),{all:2,wish:0,watching:1,done:0,hold:0,dropped:0})
  assert.deepEqual(statusCounts(visible('week'),tracking),{all:3,wish:1,watching:1,done:0,hold:0,dropped:0})
  assert.deepEqual(statusCounts(visible('month'),tracking),{all:4,wish:1,watching:1,done:0,hold:1,dropped:0})
  assert.deepEqual(ids(visible('month')),[1,2,3,4])
  assert.deepEqual(ids(visible('season')),[], '孤立日期和仅一次季初收尾不进入季度阵容')
  const events=airings([a],day(2026,12,28),7,settings,now)
  assert.deepEqual(events.map(e=>[e.occ.ep,e.occ.epEnd,e.day.d,e.day.minutes]),[[1,2,28,-1],[3,3,2,-1]])
})

test('日期没有精确时刻时不报撞档，不把内部占位时刻写入日历', () => {
  const shows=[show(1,{dates:['2027-01-03']}),show(2,{dates:['2027-01-03']})]
  assert.equal(evidence(shows[0],1),'unknown')
  assert.deepEqual(clashes(shows,settings,now),[])
  const ics=buildIcs(shows,{...emptyTracking(),status:{1:'watching',2:'hold'}},now)
  assert.match(ics,/DTSTART;VALUE=DATE:20270103/)
  assert.doesNotMatch(ics,/DURATION:|btt-2-/)
  for (const lateNightCutoff of [0,2,5,6]){
    const a=airings(shows,day(2027,1,3),1,{...settings,lateNightCutoff},now)
    assert.deepEqual(a.map(x=>x.day.d),[3,3])
    assert.equal(airings(shows,day(2027,1,4),1,{...settings,lateNightCutoff},now).length,0)
  }
})

test('历史之眼首周连播在深夜截止前后只换日期，下一周为第 3 话', () => {
  const s=map.get(619074)
  const week=airings([s],day(2027,1,4),7,settings,now)
  assert.deepEqual(week.map(x=>[x.day.d,x.day.minutes,x.occ.ep,x.occ.epEnd]),[[8,1523,1,2]])
  assert.equal(airings([s],day(2027,1,9),1,{...settings,lateNightCutoff:0},now)[0].day.minutes,83)
  assert.equal(epTime(s,3),at('2027-01-15T16:23:00Z'))
  assert.ok(!roster([s],period(day(2026,1,1),'season'),settings,now,false).main.length)
  assert.equal(airings([s],day(2027,1,16),1,settings,now).length,0)
})

test('幻想水浒传跨年停播，季表仍在周二，恢复后集号与 ICS 一致', () => {
  const s=map.get(541538)
  const p=period(day(2027,1,1))
  assert.equal(epTime(s,2),at('2026-10-13T14:30:00Z'))
  assert.equal(epTime(s,12),at('2026-12-22T14:30:00Z'))
  assert.equal(epTime(s,13),at('2027-01-05T14:30:00Z'))
  assert.deepEqual(occurrencesBetween(s,p.lo,p.hi),[])
  assert.deepEqual(ids(roster([s],p,settings,now,true).groups.off),[541538])
  assert.equal(nextEpisode(s,now).ep,13)
  for (const key of ['202610','202701']) {
    const season=period(quarterDay(key),'season')
    const shows=roster(candidates(index,season),season,settings,now,false).main
    assert.equal(shows.filter(x=>x.id===s.id).length,1)
    assert.equal(seasonSlots([s],settings,seasonStartOf(key)).get(2)[0].minutes,23*60+30)
  }
  const ics=buildIcs([s],{...emptyTracking(),status:{541538:'watching'}},now)
  assert.match(ics,/DTSTART:20270105T143000Z/)
  assert.doesNotMatch(ics,/DTSTART:202612|DTSTART:20270102/)
})

test('两版钢之炼金术师及名侦探光之美少女按有限篇幅续播，历史长期作品保留长期分类', () => {
  const state = (id, key) => continuity(snapshot.get(id), seasonStartOf(key))
  for (const [id, first, later, tail] of [
    [315, '200310', ['200401', '200404', '200407'], '200410'],
    [1428, '200904', ['200907', '200910', '201001', '201004'], '201007'],
  ]) {
    assert.equal(state(id, first), 'new')
    for (const key of later) assert.equal(state(id, key), 'carry', String(id) + ' ' + key)
    assert.equal(state(id, tail), undefined)
    const last = seasonStartOf(tail)
    assert.equal(occurrencesBetween(snapshot.get(id), last, last + 14 * 86400000).length, 1)
  }
  assert.equal(state(611077, '202610'), 'carry')
  assert.equal(state(611077, '202701'), 'carry')
  assert.equal(state(975, '202510'), 'long')
})

test('首播归属需要主体排期，连续三个季度的零散记录不足以认定长期', () => {
  const start=seasonStartOf('202701')
  assert.equal(continuity(show(1,{begin:at('2026-12-23T15:00:00Z'),periodKnown:true,epsTotal:12}),start),'new')
  assert.equal(continuity(show(2,{begin:at('2026-10-03T12:00:00Z'),periodKnown:true,epsTotal:50}),start),'carry')
  assert.equal(continuity(show(3,{dates:['2026-02-02','2026-08-05','2027-01-09']}),start),undefined)
  assert.equal(continuity(show(4,{dates:['2026-07-02','2026-10-09','2027-01-03']}),start),undefined)
  const s=map.get(899)
  assert.equal(continuity(s,start),'long')
  assert.equal(hasEnded(s,now),false)
  for (const key of ['201401','201807','202404','202610','202701']) {
    const p=period(quarterDay(key),'season')
    const list=roster(candidates(index,p),p,settings,now,false).main
    assert.equal(list.filter(x=>x.id===899).length,1)
    assert.equal(ids(list).length,new Set(ids(list)).size)
  }
  const t={...emptyTracking(),status:{899:'watching'}}
  const stats=localLibrary(null,t,id=>map.get(id))
  assert.equal(stats.items.length,1)
  assert.equal(stats.items[0].date,'1996-01-08')
})

test('全部在看按当前时段互斥分组，未知条目可查，切换非在看立即退出', () => {
  const tracking={...emptyTracking(),status:{899:'watching',975:'watching',541538:'watching',619074:'watching',1:'watching',2:'watching',3:'wish',4:'hold',5:'dropped',6:'done'},watched:{975:1155}}
  const fallback=[{id:1,nameCn:'未收录',date:null}]
  const shows=watchingShows(map,tracking,fallback,{})
  assert.deepEqual(ids(shows),[1,2,899,975,541538,619074])
  assert.equal(shows[0].nameCn,'未收录')
  assert.equal(shows[1].nameCn,'#2')
  const p=period(day(2027,1,1))
  const {main,groups}=roster(shows,p,settings,now,true)
  assert.deepEqual(ids(main),airings([map.get(899)],p.first,p.days,settings,now).length ? [899] : [])
  assert.deepEqual(ids(groups.ended),[975])
  assert.deepEqual(ids(groups.future),[619074])
  assert.deepEqual(ids(groups.unknown),[1,2])
  assert.ok(ids(groups.off).includes(541538))
  assert.ok(finishedWatching(map.get(975),tracking))
  assert.equal(tracking.status[975],'watching')
  for (const v of ['day','week','month','season']) {
    for (const d of [day(2014,1,1),day(2026,10,1),day(2027,1,1),day(2030,7,1)]) {
      const {main,groups}=roster(shows,period(d,v),settings,now,true)
      assert.deepEqual(ids([...main,...Object.values(groups).flat()]).sort((a,b)=>a-b),ids(shows))
    }
  }
  tracking.status[975]='done'
  assert.ok(!ids(watchingShows(map,tracking,fallback,{})).includes(975))
})

test('无具体日期的前瞻只进入季视图，原始星期和未知星期分别归类', () => {
  const shows=[show(1,{lineupSeason:'202701',airWeekdayJst:5}),show(2,{lineupSeason:'202701'})]
  const slots=seasonSlots(shows,settings,seasonStartOf('202701'))
  assert.equal(slots.get(5)[0].minutes,-1)
  assert.equal(slots.get(0)[0].show.id,2)
  for (const view of ['day','week','month','season']) {
    const result=roster(shows,period(day(2027,1,9),view),settings,now,false)
    assert.equal(result.main.length,view==='season'?2:0)
  }
})

test('同日连播、隔周、分割放送和资料不一致不会产生额外场次', () => {
  const s=show(9,{begin:at('2026-10-01T10:00:00Z'),dates:['2026-10-01','2026-10-01','2026-10-15','2027-04-01'],epsTotal:4})
  assert.deepEqual(occurrencesBetween(s,at('2026-10-01'),at('2027-04-10')).map(x=>[x.ep,x.epEnd]),[[1,2],[3,3],[4,4]])
  assert.equal(roster([s],period(day(2027,1,1),'season'),settings,now,false).main.length,0)
  assert.equal(evidence(s,3),'dated')
  const changed=withOverride(s,{anchorEp:3,anchorAt:'2027-02-27T11:00:00Z'})
  assert.equal(epTime(changed,3),at('2027-02-27T11:00:00Z'))
  assert.equal(epTime(changed,4),at('2027-03-06T11:00:00Z'))
  assert.equal(epTime(s,4),at('2027-04-01T10:00:00Z'))
  const conflict={...s,airFix:{epDates:{3:'2026-10-20T10:00:00Z'}}}
  assert.equal(evidence(conflict,3),'review')
  assert.equal(epTime(conflict,3),at('2026-10-20T10:00:00Z'))
})

test('完整快照的日、周、月、季与逐集事件一致，七列无重复', () => {
  const index = snapshotIndex
  assert.ok(snapshot.size > 6000)
  for (const anchor of [day(2016,12,31),day(2026,12,26),day(2027,1,1),day(2027,1,8)]) {
    const p=period(anchor)
    const all=candidates(index,p)
    const week=roster(all,p,settings,now,false).main
    const byDay=new Set()
    for(let i=0;i<7;i++){
      const d=period(addDays(p.first,i),'day')
      for (const s of roster(candidates(index,d),d,settings,now,false).main) byDay.add(s.id)
    }
    assert.deepEqual(new Set(ids(week)),byDay)
    const offset=(dayNumber(p.first)-dayNumber(period(day(2026,12,26)).first))/7
    const model=buildWeek({shows:week,tracking:emptyTracking(),settings,now,weekOffset:offset})
    const cells=model.rows.flatMap(row=>[...row.cells.values()].flat())
    assert.equal(cells.length,airings(week,p.first,7,settings,now).length)
    const month=period(anchor,'month')
    const active=roster(candidates(index,month),month,settings,now,false).main
    assert.deepEqual(new Set(ids(active)),new Set(airings(active,month.first,month.days,settings,now).map(e=>e.show.id)))
    const season=period(anchor,'season')
    const list=roster(candidates(index,season),season,settings,now,false).main
    const slots=seasonSlots(list,settings,seasonStartOf(season.season))
    const results=[...slots.values()].flat().map(slot=>slot.show.id)
    assert.equal(results.length,list.length)
    assert.equal(new Set(results).size,list.length)
  }
})

test('明确的休播、延期从原集号复播；已有新记录时不重复顺延', () => {
  const begin=at('2026-12-16T12:00:00Z')
  const from='2026-12-22T15:00:00Z'
  const resume='2027-01-06T12:00:00Z'
  const pause={from,resume,kind:'delayed',source:'https://example.org/'}
  for (const dates of [undefined,['2026-12-16'],['2026-12-16','2027-01-06']]) {
    const s=show(1,{begin,dates,epsTotal:3,airFix:{interruptions:[pause]}})
    assert.equal(airedCount(s,now),1)
    assert.equal(nextEpisode(s,now).ep,2)
    assert.equal(epTime(s,2),at(resume))
    assert.equal(epTime(s,3),at('2027-01-13T12:00:00Z'))
    assert.deepEqual(occurrencesBetween(s,begin,at('2027-03-15')).map(x=>x.ep),[1,2,3])
    const p=period(day(2027,1,13),'day')
    assert.deepEqual(ids(roster(candidates(quarterIndex([s]),p),p,settings,now,false).main),[1])
  }
  const open=show(2,{begin,airFix:{interruptions:[{...pause,resume:undefined}]}})
  assert.equal(nextEpisode(open,now),null)
  assert.equal(airedCount(open,at('2027-04-01')),1)
  const dated={...open,dates:['2026-12-16','2027-01-07']}
  assert.equal(nextEpisode(dated,now).t,at('2027-01-07T12:00:00Z'))
  const moved=withOverride({...open,end:begin+604800000,epsTotal:3},{anchorEp:2,anchorAt:resume})
  assert.deepEqual(occurrencesBetween(moved,now,at('2027-02-01')).map(o=>o.ep),[2,3])
})

test('电视台公告休播的日期不产生推算事件，仍在个人课表可见', () => {
  const s=map.get(411247)
  for(const date of [day(2026,12,25),day(2027,1,1)]){
    const p=period(date,'day')
    assert.deepEqual(airings([s],date,1,settings,now),[])
    assert.deepEqual(ids(roster([s],p,settings,now,true).groups.off),[s.id])
    assert.deepEqual(roster([s],p,settings,now,false).main,[])
  }
})

test('网络首播与电视档期共用一个条目，电视重播不重复计入进度和首播统计', () => {
  const s=map.get(607929)
  const track={...emptyTracking(),status:{[s.id]:'watching'}}
  const first=airings([s],day(2026,7,3),1,settings,now)
  assert.deepEqual(first.map(x=>[x.day.minutes,x.occ.ep,x.occ.epEnd]),[[-1,1,4]])
  const tv=airings([s],day(2027,1,6),1,settings,now)
  assert.deepEqual(tv.map(x=>[x.day.minutes,x.occ.broadcast]),[[1515,true]])
  assert.equal(airedCount(s,now),25)
  assert.equal(airedCount(s,at('2027-02-01')),25)
  assert.equal(localLibrary(null,track,id=>map.get(id)).items[0].date,'2026-07-03')
  const ics=buildIcs([s],track,at('2026-07-01'))
  assert.match(ics,/UID:btt-607929-1@/)
  assert.match(ics,/DTSTART;VALUE=DATE:20260703/)
  assert.match(ics,/UID:btt-607929-tv-1@/)
  assert.match(ics,/DTSTART:20270106T161500Z/)
  assert.equal(statusCounts([s,s],track).watching,1)
})

test('正片表和放送周期均确认整季上线时，第三方预填的周更不再延伸到下一季', () => {
  const item=show(11,{begin:at('2026-11-26T02:00:00Z'),periodDays:0,epsTotal:3,dates:Array(3).fill('2026-11-26')})
  const data=buildTimeline({seasons:[],packs:{},timeline:{}},[item],null,
    {byId:new Map(),subjects:{}},{entries:{11:{air:{epDates:{3:'2027-01-07T08:00:00Z'},source:'https://bgm.wiki'}}}},now)
  assert.deepEqual(occurrencesBetween(data.get(11),at('2026-11-25'),at('2027-02-01')).map(x=>[x.ep,x.epEnd]),[[1,3]])
  assert.equal(hasEnded(data.get(11),now),true)
})

test('深夜跨年按放送日切换季度，时区和截止时间决定当季定位', () => {
  const t=at('2026-12-31T16:15:00Z')
  const a=airDay(t,settings)
  const b=airDay(t,{...settings,lateNightCutoff:0})
  assert.equal(quarter(a),'202610')
  assert.equal(quarter(b),'202701')
  assert.equal(quarterCursor('202610',period(a,'day').season),null)
  assert.deepEqual(date(quarterCursor('202701',period(a,'day').season)),[2027,1,1])
  assert.equal(quarter(airDay(at('2026-12-31T17:00:00Z'),settings)),'202701')
})

test('所选时段只有真实重叠的场次产生撞档，假期休播和重复编号不计', () => {
  const begin=at('2026-12-16T12:00:00Z')
  const a=show(1,{begin})
  const b=show(2,{begin,airFix:{interruptions:[{from:'2026-12-22T15:00:00Z',resume:'2027-01-06T12:00:00Z'}]}})
  const p=period(day(2026,12,30))
  assert.deepEqual(clashes([a,b],settings,p.lo,p.hi),[])
  const q=period(day(2027,1,6))
  assert.deepEqual(clashes([a,{...a}],settings,q.lo,q.hi),[])
  assert.equal(clashes([a,b],settings,q.lo,q.hi).length,1)
})

test('历史条目缺少完结信息时停止推算，后来的正片记录仍能跨过推算边界', () => {
  const a=show(1,{begin:at('1999-10-01T12:00:00Z')})
  const b=show(2,{begin:a.begin,dates:['1999-10-01','2027-01-02']})
  const data=buildTimeline({seasons:[],packs:{},timeline:{}},[a,b],null,
    {byId:new Map(),subjects:{},t:now},{entries:{}},now)
  const p=period(day(2027,1,2),'day')
  assert.equal(occurrencesBetween(data.get(1),p.lo,p.hi).length,0)
  assert.deepEqual(ids(roster(candidates(quarterIndex(data.values()),p),p,settings,now,false).main),[2])
})

test('非顺序放送按真实日期索引，连续年份误填隔离后只在前后周期一致时推算', () => {
  const item=show(1,{dates:['2027-01-05','2026-09-02','2027-08-07','2027-03-02']})
  const pool=quarterIndex([item])
  for(const date of [day(2026,9,2),day(2027,8,7)]){
    const p=period(date,'day')
    assert.deepEqual(ids(roster(candidates(pool,p),p,settings,now,false).main),[1])
  }
  const a=show(2,{begin:at('2021-12-25T10:00:00Z'),end:at('2022-01-15T10:00:00Z'),
    dates:['2021-12-25','2022-12-01','2022-12-08','2022-01-15'],epsTotal:4})
  const b=show(3,{begin:at('2024-01-02T11:00:00Z'),end:at('2024-01-12T11:00:00Z'),
    dates:['2024-01-02','2023-01-05','2023-01-09','2024-01-12'],epsTotal:4})
  const data=buildTimeline({seasons:[],packs:{},timeline:{}},[a,b],null,
    {byId:new Map(),subjects:{},t:now},{entries:{}},now)
  assert.equal(epTime(data.get(2),2),at('2022-01-01T10:00:00Z'))
  assert.equal(evidence(data.get(2),2),'estimated')
  assert.equal(epTime(data.get(3),2),null)
  assert.equal(a.dates[1],'2022-12-01')
  assert.equal(b.dates[1],'2023-01-05')
})

test('各季度独立检索的放送事件之和等于一段连续查询，不在跨季边界重复', () => {
  const first=quarterDay('201401')
  const after=quarterDay('202704')
  const key=({show,occ,day})=>[show.id,occ.ep,occ.epEnd,occ.t,dayNumber(day),!!occ.broadcast].join('/')
  const all=airings([...snapshot.values()],first,dayNumber(after)-dayNumber(first),settings,now)
  const expected=new Set(all.map(key))
  assert.equal(expected.size,all.length)
  let count=0
  for(let cursor=first;dayNumber(cursor)<dayNumber(after);cursor=moveDay(cursor,'season',1)){
    const p=period(cursor,'season')
    const events=airings(candidates(snapshotIndex,p),cursor,p.days,settings,now)
    for(const event of events){
      assert.ok(expected.delete(key(event)),key(event))
      count++
    }
  }
  assert.equal(count,all.length)
  assert.equal(expected.size,0)
})

test('全量季表中每部只有一个新番季，单次作品不会续播，时区和日界不改变入选范围', () => {
  const seen = new Set()
  const last = moveDay(quarterDay(archive.seasons[0]), 'season', 2)
  for (const s of snapshot.values()) {
    assert.ok(s.nameJp?.trim() && s.nameCn?.trim(), String(s.id))
    const owner = premiereSeason(s)
    if (owner !== undefined) {
      const key = quarter(airDay(owner, { ...settings, tzMode: 'jst', lateNightCutoff: 0 }))
      assert.ok(snapshotIndex.get(key)?.includes(s), s.id + ' missing from ' + key)
    }
  }
  for (let cursor = quarterDay('201401'); dayNumber(cursor) <= dayNumber(last); cursor = moveDay(cursor, 'season', 1)) {
    const p = period(cursor, 'season')
    const all = candidates(snapshotIndex, p)
    const list = roster(all, p, settings, now, false).main
    assert.equal(new Set(ids(list)).size, list.length)
    const watching = all.filter((_, i) => i % 2 === 0)
    const watchingIds = new Set(ids(watching))
    const mine = roster(watching, p, settings, now, true, all)
    assert.deepEqual(ids(mine.main), ids(list).filter(id => watchingIds.has(id)))
    const lineupIds = new Set(ids(list))
    assert.deepEqual(ids(mine.groups.other), ids(watching).filter(id => !lineupIds.has(id)))
    assert.deepEqual(ids([...mine.main, ...Object.values(mine.groups).flat()]).sort((a,b) => a-b),
      ids(watching).sort((a,b) => a-b))
    const alt = { ...settings, tzMode: 'local', lateNightCutoff: 6, weekStart: 7 }
    const shifted = roster(watching, periodFor(cursor, 'season', alt), alt, now, true, all)
    assert.deepEqual(ids(shifted.main), ids(mine.main))
    assert.deepEqual(ids(shifted.groups.other), ids(mine.groups.other))
    assert.deepEqual(ids(roster(all, periodFor(cursor, 'season', alt), alt, now, false).main), ids(list))
    for (const s of list) {
      const type = continuity(s, seasonStartOf(p.season))
      assert.ok(['new', 'carry', 'long'].includes(type))
      if (releaseMode(s) === 'once') assert.equal(type, 'new')
      if (type !== 'new') continue
      assert.ok(!seen.has(s.id), s.id + ' 重复归入新番季 ' + p.season)
      seen.add(s.id)
    }
  }
  assert.ok(seen.size > 3000)
})
