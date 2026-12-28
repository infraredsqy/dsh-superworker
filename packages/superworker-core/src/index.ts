/**
 * The package exit of superworker-core. What is exported at runtime is settled by the runtime-exports section
 * of `docs/api.md`, and that list is the only place the names are written down — everything else here is
 * types. Names and signatures are not renamed separately.
 */

export { open } from './open';
export type { Superworker, RecordOpenOptions } from './open';
export { SimulatedExecutor } from './executor';
/* The words layer: the one table, its parser and printer, the verbs that read engine answers into
   lines, and the two entries a caller answers through — `answer(argv, io)` (one line of words in, the
   two streams and the exit code out) and `describe()` (the static index of the words). The transport
   in front of the engine and the agent-facing tool both read this layer; the words about this
   *process* (doctor, version, the merge driver's hand-off) stay with the transport. */
export { answer, describe, topHelp } from './words/router';
export { COMMANDS, GROUPS, specOf } from './words/spec';
export { helpText, parse, usageError } from './words/argparse';
export { LONG_RESULT_LIMIT, longResultPointerOf } from './words/out';
/* "Which project root does this directory mean" is one question with one answer. The words layer asks
   `projectRootOf` before every verb; the host half's record-presence gate asks the same function, so a
   node's linked-worktree session is looked for at the main tree that holds the account there too, rather
   than the host keeping a second mirror of that resolution; and a plugin's command surface reaches it
   through `ctx.projectRootOf` (see `src/plugins/types.ts`), so a plugin folder carries no copy of the
   rule. */
export { projectRootOf } from './words/out';
export type { WordsIndex } from './words/router';
export type { WordsIO } from './words/types';
/* Host discovery (door records, `/health` and `/models`) lives in the host half, apart from the
   engine package, and reaches the words layer only through `WordsIO.hostsProbe`; the engine keeps
   only the seam's contract types, never an implementation. */
export type { DiscoveredHost, HostModel, HostModelsReading, HostsProbe, ProbedHost } from './hosts/types';
/* A plugin's skills are read out of its folder by anyone who installs them: the scan of the plugin
   directory, the folders one plugin ships, and the two ways those folders disagree with the
   declaration. The engine keeps the verdict; the caller owns what happens next. */
export {
  PLUGIN_SKILL_FILE,
  loadPlugins,
  skillFolders,
  skillProblems,
} from './plugins/registry';
export type { PluginScan } from './plugins/registry';
export type {
  DispatchRequest,
  Executor,
  OpenedSession,
  SimulationScript,
} from './executor';

export type {
  MicroTimestamp,
  SecondsTimestamp,
  NodeMode,
  NodeRecord,
  NodeStatus,
  NodeWeight,
  CycleHolding,
  CyclePolicies,
  CyclePathStep,
  CycleRecord,
  NodeResult,
  IssueDecision,
  IssueLedger,
  IssueRecord,
  IssueSeverity,
  IssueSource,
  IssueStatus,
  HandoffRecord,
  SessionHost,
  SessionNoteEntry,
  SessionNoteRecord,
} from './types';

export type {
  AddedNode,
  CycleCloseInput,
  CycleCreateInput,
  CycleHolder,
  CyclePolicySet,
  CyclePolicyValue,
  CycleStanding,
  CycleStandingSignal,
  CycleStandingStep,
  CycleStartInput,
  CyclesNamespace,
  DagAddInput,
  DagAddManyOptions,
  DagAddManyRow,
  DagInfo,
  DagInfoEdge,
  DagInfoOptions,
  DagListFilter,
  DagNamespace,
  DagRemoveOptions,
  DagSearchHit,
  DagSearchOptions,
  DagSplitReading,
  DagUpdateInput,
  DagValidationReport,
  ExcludeReading,
  InitPresetReading,
  InitReport,
  KnownGeneration,
  LedgerInitOptions,
  LedgerMigrateOptions,
  LedgerNamespace,
  LedgerRegisterOptions,
  MergeDriverReading,
  MigrationReport,
  NodeContext,
  NodeContextEntry,
  NodeSummary,
} from './ledger';

/* The one module that still knows the old record directory: the facts a legacy workspace can be
   asked — is one here, can it be recognised, may it move — plus the two fixed sentences the panel
   hands to an agent (the migration consult's, and the unassigned corner's). Nothing else in the
   package spells that directory; a reader that must act on it asks here. */
export {
  CONSULT_PROMPT,
  LEGACY_DIR_NAME,
  UNASSIGNED_PROMPT,
  hasLegacyRecord,
  isRecognizableLegacyRecord,
  legacyRecordDir,
  migrationPreconditions,
} from './legacy';
export type { MigrationRefusal, MigrationReading } from './legacy';

export type { CleanTempEntry, CleanTempOptions, CleanTempReport } from './tempclean';

export type {
  ConfigDefault,
  ConfigLayer,
  ConfigLayerName,
  ConfigNamespace,
  ConfigReading,
  ConfigSource,
  ConfigValue,
  KnobSpec,
} from './config';
/* The knob list and its one merge, exported rather than respelled: the settings a caller hands to a
   reader (the panel's per-row candidates) are read off this declaration, so no caller keeps a second
   copy of a vocabulary the engine already states. The plugin-declared half rides along under its own
   name — the one table doctor reads: a caller that has the plugin folders (the host scans the folder
   it ships) folds them through `knobSpecs(declaredKnobSpecs(folders))` instead of walking a table of
   its own. */
export { acceptedLayers, BUILTIN_KNOBS, knobSpecs } from './config';
export { declaredKnobSpecs } from './plugins/registry';
/* The starter presets and their read-only standing: the two field tables a new workspace is born
   with, the machine knob that names the default one, and the two structured facts a host reads about
   a project — whether its explicit preset fields differ from the global starter preset, and whether
   its config lacks an explicit `code` setting (the shape the migration hint names). */
export {
  DEFAULT_STARTER_PRESET,
  STARTER_PRESET_KNOB,
  STARTER_PRESET_NAMES,
  STARTER_PRESETS,
  effectiveGlobalStarterFields,
  globalStarterPreset,
  starterPresetStanding,
} from './presets';
export type { PresetValue, StarterPresetName, StarterPresetStanding } from './presets';
export type { RouteSessionAnchor, SessionNoteRole, SessionNoteSummary, SessionShow, SessionsNamespace } from './sessions';
export type { PreparedDispatch, PreparedNode } from './prepare';
export type {
  AdvanceFailure,
  AdvanceReceipt,
  ConductorAdvanceInput,
  ConductorDispatchInput,
  ConductorDoctorOptions,
  ConductorHandoffInput,
  ConductorNamespace,
  ConductorNamespaceOptions,
  ConductorPluginCommandInput,
  ConductorTarget,
  DispatchPreview,
  DispatchReceipt,
  DoctorCheck,
  DoctorReport,
  HandoffForm,
  HandoffFormReading,
  NextPlan,
  PluginCommandAnswer,
  SettlePreview,
  SettlePreviewSeam,
} from './conductor';
export type {
  CyclePreflightHostReport,
  CyclePreflightOptions,
  CyclePreflightReport,
  HostPreflightCheck,
  HostPreflightInput,
  HostPreflightProbe,
  PreflightSeverity,
} from './preflight';

export type {
  // plugin contract: the declaration surface, the closed set of timings and actions, the shape of an offer and of the host context
  NormalizedOffer,
  PluginAction,
  PluginCommandCell,
  PluginCommandEntry,
  PluginContext,
  PluginDeclaration,
  PluginFolder,
  PluginGraphSnapshot,
  PluginImplModule,
  PluginInsertTarget,
  PluginKnobCell,
  PluginKnobKind,
  PluginMetricCell,
  PluginOffer,
  PluginReadingCell,
  PluginReadingEntry,
  PluginSkillFolder,
  PluginSourceCell,
  PluginTiming,
} from './plugins/types';

/* The record base a plugin's own layer takes its mechanics from, handed over on the host context
   (`ctx.base`): the byte format, the atomic landing, the reader, the record lock, the timestamps,
   the plugin's own declaration, the two machine-local files a review round stands on, and the
   command-surface mechanics — the engine's one foundation, reached only through the seam. */
export type { HostCapability, PluginBase, RouteSessionReading } from './plugins/base';
export type {
  ParsedVerbArgs,
  UsageError,
  VerbFlagCell,
  VerbFlagKind,
  VerbRunner,
  VerbSpec,
  VerbSurface,
  VerbSurfaceTables,
} from './plugins/verb-surface';
export type { RecordLockOptions } from './ledgerlock';

/* The record directory's own name, exported rather than respelled: the host half builds its
   workspace-relative source paths from this one constant, so a second spelling of the directory
   has nowhere to appear. The tickets' directory name comes out the same way: the panel reads the
   handoff tickets to tell a cell that handed its work in from one that stopped before doing so. */
export {
  RECORD_DIR_NAME,
  SIGNALS_DIR_NAME,
  globalDoorPath,
  globalDoorsDir,
  globalRosterPath,
  legacyDshDoorsDir,
  sidecarDiscoveryPaths,
} from './paths';
export {
  EMPTY_ROSTER,
  ROSTER_FILE_NAME,
  ROSTER_MAX_ENTRIES,
  ROSTER_MAX_WIDTH,
  formatRosterLines,
  readRoster,
  removeRosterEntry,
  rosterDisplayWidth,
  setRosterEntry,
  setRosterPolicy,
} from './roster';
export type { RosterDocument, RosterEntry } from './roster';
export {
  RELAY_FAULT_DETAIL_LIMIT,
  clearRelayFault,
  flattenRelayFaultDetail,
  readRelayFaults,
  recordRelayFault,
} from './relay-faults';
export type { RelayFaultInput, RelayFaultRecord } from './relay-faults';
export { dismissPluginEvent, readPluginEvents, recordPluginEvent } from './plugin-events';
export type { PluginEventInput, PluginEventRecord } from './plugin-events';

export type { RecordLocations, RecordPaths } from './paths';
