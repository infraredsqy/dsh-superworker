/**
 * The model layer's entry: five records + one moment → the reading at that
 * moment.
 *
 * It fetches nothing (the records are handed in by the data bridge), draws no
 * UI, touches no DOM, and holds no global state: the same input always gives
 * the same output.
 */
export type * from './records.ts'
export type * from './contract.ts'
export { readProject } from './project.ts'
export { depthsOf, readDeps, readGraph } from './graph.ts'
export { groupInstructions, readInstructions } from './instructions.ts'
export { bornInSessionOf, readBirthplaces, readRelayFaultsMap, readRunHosts, readSessions, runHostOf, runSessionOf, strandedCycleOf } from './sessions.ts'
export type { RelayFaultReading } from './sessions.ts'
export { cycleHostOf, dispatchTargetOf, readCycleHosts, readDispatchTargets } from './dispatch.ts'
export type { DispatchChainInputs, DispatchTargetReading, NodeHostOverride } from './dispatch.ts'
export { owedSessions, readJudgement, readOverview } from './overview.ts'
export type {
  JudgementInput,
  OverviewCellVerdict,
  OverviewEnding,
  OverviewInput,
  OverviewJudgement,
  OverviewLeg,
  OverviewReading,
  OverviewSessionRow,
  OverviewSnapshot,
  OverviewWindow,
} from './overview.ts'
export type { OverviewEvent, OverviewRow, OverviewRowKind } from './overview-fold.ts'
export { briefRowsOf } from './brief.ts'
export type { BriefCategory, BriefReply, BriefRow, BriefStep } from './brief.ts'
export type { OverviewMainFrom } from './overview-main.ts'
export { readLine, readPool } from './pool.ts'
export { readStage, readLastDone } from './stage.ts'
export type { LastDoneReading, StageEmpty, StageInput, StageReading } from './stage.ts'
export { readReadyCycles } from './project/line.ts'
export type { ReadyCycleReading } from './project/line.ts'
export { byDelivery, readAchievements, readMilestones } from './milestones.ts'
export { behindOf, drawnRowsOf, lensNodesOf, lensRowsOf, RECENT_BUDGET } from './lens.ts'
export type { LensBase } from './lens.ts'
export { deliveryOf } from './delivery.ts'
export type { DeliveryReading } from './delivery.ts'
export { detailGroupsOf } from './detail-groups.ts'
export type { DetailGroup } from './detail-groups.ts'
export { readSparks } from './spark.ts'
export { belongsTo, bucketOf, dispatchCycleOf, everySourceIs, isAdrift, nodesOf, ownersOf, rankOf } from './reading.ts'
export type { DetailGroupKey } from './reading.ts'
export { ageParts, clock, dayParts, elapsedParts } from './format.ts'
export type { AgeParts, DayParts, ElapsedParts } from './format.ts'
export { cutAt, field, happenedAt, secondsBetween, text, toMoment, writtenBy } from './fields.ts'
