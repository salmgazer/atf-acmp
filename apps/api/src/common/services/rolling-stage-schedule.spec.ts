import { rollingSchedule, ScheduleStage } from './rolling-stage-schedule';
const date = (day: number) => new Date(Date.UTC(2030, 0, day));
const stages: ScheduleStage[] = [
  { id: 'team', workflowKey: 'team', previousStageId: null, allowedDays: null },
  { id: 'problem', workflowKey: 'problem', previousStageId: 'team', allowedDays: 7 },
  { id: 'proposal', workflowKey: 'proposal', previousStageId: 'problem', allowedDays: 10 },
  { id: 'warmup', workflowKey: 'warmup', previousStageId: 'proposal', allowedDays: 4 },
];
const run = (events: Array<[string, Date | null]>, old = [] as ReturnType<typeof rollingSchedule>, config = stages, brief = 'brief') => rollingSchedule(config, new Map(events), old, date(10), brief);
describe('rolling stage clocks', () => {
  it('gives an existing team a fresh current allowance without inventing future deadlines', () => {
    const result = run([['team', date(1)]]);
    expect(result[1]).toMatchObject({ startedAt: date(10), dueAt: date(17), allowanceDays: 7 });
    expect(result[2]).toMatchObject({ startedAt: null, dueAt: null });
  });
  it('starts each team from its own completion time and advances early completions immediately', () => {
    expect(run([['team', date(12)]])[1].dueAt).toEqual(date(19));
    const result = run([['team', date(1)], ['problem', date(13)]]);
    expect(result[1]).toMatchObject({ startedAt: date(10), dueAt: date(17) });
    expect(result[2]).toMatchObject({ startedAt: date(13), dueAt: date(23) });
  });
  it('freezes clocks and allowances after staff edit the configuration', () => {
    const events: Array<[string, Date]> = [['team', date(1)]];
    const recorded = run(events);
    expect(run(events, recorded, stages.map(s => ({ ...s, allowedDays: 99 })))[1]).toEqual(recorded[1]);
  });
  it('uses the allowance that applied when a clock started even if the team first loads it after an edit', () => {
    const config = stages.map(s => s.id === 'problem' ? { ...s, allowedDays: 20, allowanceHistory: [{ effectiveAt: date(10).toISOString(), days: 7 }, { effectiveAt: date(14).toISOString(), days: 20 }] } : s);
    expect(run([['team', date(1)]], [], config)[1]).toMatchObject({ dueAt: date(17), allowanceDays: 7 });
    expect(run([['team', date(15)]], [], config)[1]).toMatchObject({ dueAt: date(35), allowanceDays: 20 });
  });
  it('uses the last saved allowance when successive settings have the same effective timestamp', () => {
    const config = stages.map(stage => stage.id === 'problem' ? { ...stage, allowedDays: 20, allowanceHistory: [{ effectiveAt: date(10).toISOString(), days: 7 }, { effectiveAt: date(10).toISOString(), days: 20 }] } : stage);
    expect(run([['team', date(1)]], [], config)[1]).toMatchObject({ dueAt: date(30), allowanceDays: 20 });
  });
  it('does not impose retrospective deadlines on stages completed before the switch', () => {
    const result = run([['team', date(1)], ['problem', date(2)]]);
    expect(result[1].dueAt).toBeNull();
    expect(result[2]).toMatchObject({ startedAt: date(10), dueAt: date(20) });
  });
  it('keeps the original clock when a rejected submission is corrected', () => {
    const old = run([['team', date(1)], ['problem', date(12)], ['proposal', date(14)]]);
    const rejected = run([['team', date(1)], ['problem', date(12)], ['proposal', null]], old);
    expect(rejected[2]).toMatchObject({ completedAt: null, dueAt: date(22) });
    expect(run([['team', date(1)], ['problem', date(12)], ['proposal', date(18)]], rejected)[2].dueAt).toEqual(date(22));
  });
  it('starts a new context for a replacement brief while retaining the original problem-selection clock', () => {
    const old = run([['team', date(1)], ['problem', date(12)]]);
    const replacement = run([['team', date(1)], ['problem', date(20)]], old, stages, 'other-brief');
    expect(replacement[1].dueAt).toEqual(old[1].dueAt);
    expect(replacement[2]).toMatchObject({ contextBriefId: 'other-brief', startedAt: date(20), dueAt: date(30) });
  });
});
