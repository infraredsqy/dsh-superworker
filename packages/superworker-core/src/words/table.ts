import type { TableTop, WordRow } from './types';
import { STARTER_PRESET_NAMES } from '../presets';

/**
 * The words table: one row per word, and every cell states that word's shape -- the usage line's
 * required / repeated / exclusive shapes, the two section listings, each option's invocation and its
 * help. The parser, the help printer and the router all read this one table, so a word cannot be
 * routable and unprintable at the same time.
 *
 * Frozen: edit a row only together with the surface it describes. This is the one copy: the
 * transport layer in front of the engine reads it from here.
 */
export const TOP = {
  "prog": "superworker",
  "verbs": [
    "init",
    "register",
    "migrate",
    "plan",
    "hold",
    "settle",
    "advance",
    "dispatch",
    "clean-temp",
    "handoff",
    "hosts",
    "merge-ledger"
  ],
  "groups": [
    "cycle",
    "dag",
    "config",
    "roster",
    "session"
  ]
};

const COMMANDS = {
  "init": {
    "word": "init",
    "prog": "init",
    "summary": "put the ledger in place (run once per project)",
    "description": "Write `.superworker/.gitignore`, `.superworker/.gitattributes`, `.superworker/AGENTS.md` and `.superworker/config.json` (the last only when absent), and write one line into the repository's `info/exclude` -- a per-clone file, so no teammate ever sees a line about a directory that does not exist for them -- so the records never enter the project repository. A `config.json` this run lays down carries the workspace's starter preset fields explicitly (`--preset code|general`; default: the machine's `starter_preset` setting, factory `general`), so the project is decoupled from the global starter preset from birth and later switching it never reaches back into this project. `--no-own-repo` leaves `.superworker/` as plain ignored files; otherwise it gets a repository of its own. A record directory the project's git tracks is an error, not a mode: taking records back out of a repository's history is a person's decision, and the error says to consult an agent. Idempotent: re-running it never does anything twice, and an existing `config.json` is never overwritten.",
    "positionals": [],
    "options": [
      { "flags": ["--project"] },
      {
        "flags": [
          "--own-repo"
        ],
        "help": "Give `.superworker/` a repository of its own (the default)",
      },
      {
        "flags": [
          "--no-own-repo"
        ],
        "help": "Leave `.superworker/` as plain ignored files",
      },
      {
        "flags": [
          "--preset"
        ],
        "metavar": "PRESET",
        "choices": [...STARTER_PRESET_NAMES],
        "help": "Which starter preset a fresh config.json carries: the code-engineering starter (`code`) or the general one (`general`). Default: the machine's `starter_preset` setting (factory `general`); an existing config.json is never overwritten",
      }
    ]
  },

  "register": {
    "word": "register",
    "prog": "register",
    "summary": "write the ledger's git merge driver into this project",
    "description": "Set `merge.superworker.name` and `merge.superworker.driver` in the project's git config. `init` already does this as part of its one setup act; the verb is here so a project can be brought forward, or a moved checkout re-pointed, without re-running setup. `register` calls exactly this.",
    "positionals": [],
    "options": [
      { "flags": ["--project"] }
    ]
  },

  "migrate": {
    "word": "migrate",
    "prog": "migrate",
    "summary": "move a 0.1.x workspace's records into `.superworker/`",
    "description": "Move this workspace's records from the old record directory into `.superworker/`, and nothing else: the directory is renamed, the repository's ignore line switches to the new name, the record directory's `.gitattributes` is brought to the current driver, the driver is re-registered in git's config, the machine layer's settings are copied to the new home (never moved; a file already there is kept), and the issue pool's `plan_path` values follow the directory -- handed to the pool's own writer, which repoints them under the pool's lock (the engine reads no byte of the pool; the report says how many were still naming the old directory and how many were repointed). A workspace that cannot be moved is refused with the reason and nothing is written -- the refusals read the same preconditions `doctor` grades its cells by, and each one says to consult an agent rather than edit anything by hand. With no generation named, the known generations are printed and nothing happens; with an unknown one, the call is refused and the known ones listed. Idempotent: a workspace that has already been migrated is empty work.",
    "positionals": [
      {
        "name": "generation",
        "metavar": "GENERATION",
        "required": false,
        "help": "Which generation of records this workspace holds: `0.1.0` labels the records 0.1.x wrote. With none named, the known generations are printed and nothing is done"
      }
    ],
    "options": [
      { "flags": ["--project"] },
      { "flags": ["--json"] }
    ]
  },

  "plan": {
    "word": "plan",
    "prog": "plan",
    "summary": "read what the next step is, and write nothing",
    "description": "Read-only: what the next step is, writing not one byte. The answer is one action -- `dispatch` (a node is claimed: send it out, and it lands the cell's material when the claim left none), `open_node` (the line holds no node: the head of the ranking is what a claim would pick -- `hold` names it), `stop_pipeline` (nothing left, or the line was stopped), `wait` (a ticket is owed or a session is already out: read `note` / `close_with`, never poll), `ask_user`, `no_cycle` -- plus the cells a reader acts on. `--after <node>` asks the closing question instead: that node's ticket is on disk, and settling it, where would the line go. Carrying any of it out is `dispatch` (the single op) or `advance` (claim, material and session in one word).",
    "positionals": [],
    "options": [
      {
        "flags": [
          "-h",
          "--help"
        ],
        "help": "Print `plan`'s help (the tail carries the full set of actions)",
      },
      {
        "flags": [
          "--cycle"
        ],
        "metavar": "CYCLE",
        "help": "Cycle id (default: the single running cycle)",
      },
      { "flags": ["--project"] },
      {
        "flags": [
          "--after"
        ],
        "metavar": "NODE_ID",
        "help": "The closing rehearsal: this node has handed in its ticket, and settling it, where would the line go. Read-only all the same -- the writing half is `settle`",
      },
      { "flags": ["--json"] }
    ],
    "epilog": "the full set of actions `plan` returns (the discriminant is the `action` field):\n  dispatch        a node is claimed -- `dispatch <cycle>` lands its material if the claim left none and opens its session\n  open_node       the line holds no node and the ranking's head is what a claim would pick -- `hold <node>` claims it, then `dispatch <cycle>` opens it\n  stop_pipeline   nothing left to do, the line was stopped, or nothing is left in its picking range -- read `reason`\n  wait            it is not yet time to act -- read `note` / `close_with`, never poll\n  ask_user        the state cannot explain itself -- ask a human\n  no_cycle        there is no line yet -- opening one takes a human's intent\n\nthe standard flow is one word per operation: `plan` reads, `hold` claims, `dispatch` opens; a node's end is `handoff` then `settle`. `advance` is those three moves as one word (claim, material, session) for the host that drives the line by itself.\n\nInvariant: the action is a reading of the records. The words that write are `settle`, `hold`, `dispatch` and `advance`."
  },

  "hold": {
    "word": "hold",
    "prog": "hold",
    "summary": "put the named nodes in this line's hand (the claim)",
    "description": "Put nodes into this line's hand: the claim that makes `dispatch` send them out. One node belongs to one line at a time -- a node another line holds stops the whole call before one byte is written. It writes the line's `holding` and nothing else: no material, no session, no path step. The line is named with `--cycle`; without it the single running line is taken.",
    "positionals": [
      {
        "name": "node",
        "metavar": "node",
        "required": true,
        "nargs": "+"
      }
    ],
    "options": [
      {
        "flags": [
          "-h",
          "--help"
        ],
        "help": "Print `hold`'s help",
      },
      {
        "flags": [
          "--cycle"
        ],
        "metavar": "CYCLE",
        "help": "Cycle id (default: the single running cycle)",
      },
      { "flags": ["--project"] }
    ],
    "epilog": "the claim step of the standard flow: `plan` names the head of the ranking, `hold <node>` puts it in the line's hand, `dispatch <cycle>` lands its material and opens its session. Several ids in one line are one write, all or none. An id already in that hand is not an error (nothing is written twice); an id another line holds is refused with nothing written."
  },

  "settle": {
    "word": "settle",
    "prog": "settle",
    "summary": "record one node's end: the verdict, the graph mark, the close-time seam",
    "description": "Record one node's end: read its handoff ticket, put the verdict into the line's `path`, lay the claim down, mark the graph node `completed` / `shelved`, and run the close-time plugin seam (an offer may put a node into the graph, wired in front of the node this close would have opened next). It claims nothing, lands no prompt, opens no session and stops no line -- the next claim is `hold`'s, the session is `dispatch`'s, and the plan printed underneath says who they touch. A missing ticket, or one still `pending`, is refused with nothing written. `--dry-run` is the same gates and criteria with the effect shaped away: it reports the step, the graph mark and what the seam would insert, and writes not one byte (a plugin that ships no close preview is skipped, with one WARNING line).",
    "positionals": [
      {
        "name": "node",
        "metavar": "NODE",
        "required": true,
        "help": "The node whose ticket is on disk. The line holding it is read off the claim table unless --cycle names one"
      }
    ],
    "options": [
      {
        "flags": [
          "--cycle"
        ],
        "metavar": "CYCLE",
        "help": "Cycle id (default: the line holding the node)",
      },
      { "flags": ["--project"] },
      {
        "flags": [
          "--dry-run"
        ],
        "help": "Rehearse it: the path step, the graph mark and the close-time seam, with not one byte written",
      },
      { "flags": ["--json"] }
    ],
    "epilog": "settle is the write half of a worker's close, and the whole of it: the line's hand does not move. To name the next node: `hold <node> --cycle <cycle>`. To read what happens next without doing it: `plan --after <node>`; to read what this settle itself would write, `--dry-run`."
  },

  "advance": {
    "word": "advance",
    "prog": "advance",
    "summary": "carry the line one step: claim the free slots and open their sessions",
    "description": "The composed word, and nothing new: claim the nodes the line has free slots for (the head of the graph's ranking, as many as `parallel` allows), land each one's prompt and run doc, then open one session per cell in hand. Every move in it is a word of its own (`hold`, `dispatch`), so the same work can always be done one reading at a time. It settles nothing -- a node whose work ended is recorded by `settle` -- and it never moves a node's status.",
    "positionals": [],
    "options": [
      {
        "flags": [
          "--cycle"
        ],
        "metavar": "CYCLE",
        "help": "Cycle id (default: the single running cycle)",
      },
      { "flags": ["--project"] },
      {
        "flags": [
          "--model"
        ],
        "metavar": "ROUTE",
        "help": "The model route these sessions open with (`provider/model`). Default: the line's own `model` policy, then the machine's `DSH_CONDUCT_MODEL`, then the host's default.",
      },
      { "flags": ["--json"] }
    ],
    "epilog": "the composed step: claim (`hold`), material (the dispatch preparation) and session (`dispatch`), in that order, for whatever the plan says. It is never required -- `plan` -> `hold` -> `dispatch` is the same work with a reading between the moves -- and it is what the host runs when it drives a line with nobody in between."
  },

  "dispatch": {
    "word": "dispatch",
    "prog": "dispatch",
    "summary": "start the session for the nodes the cycle holds",
    "description": "Open the sessions of the nodes this cycle holds, and nothing else: land each cell's material when it is not on disk yet (the prompt at .superworker/meta/launch/<cycle>/<node>/prompt.txt, the run doc), hand it to the executor, and stamp the cell `started`. It never claims a node -- that is `hold` -- and it never settles one; that makes \"commit and push first, then open the next session\" expressible as two commands. `--dry-run` is the same gates with the effect shaped away: it reports the cells it would hand over, where each material stands, the model route, and the lines a dispatch-time gate would refuse with -- writing nothing, claiming nothing and opening nothing (so a process without an opener can rehearse too). DSH_CONDUCT_SPAWN_DRY_RUN=1 is the machine-wide drill of the same call: it goes through the executor, which answers it without opening a session.",
    "positionals": [
      {
        "name": "id",
        "metavar": "id",
        "required": true,
        "help": "Cycle id"
      }
    ],
    "options": [
      { "flags": ["--project"] },
      { "flags": ["--json"] },
      {
        "flags": [
          "--dry-run"
        ],
        "help": "Rehearse it: the cells, their material and route, and the lines a dispatch-time gate would refuse with -- nothing written, nothing claimed, no session opened",
      },
      {
        "flags": [
          "--model"
        ],
        "metavar": "ROUTE",
        "help": "The model route this session opens with (`provider/model`). Default: the line's own `model` policy, then the machine's `DSH_CONDUCT_MODEL`, then the host's default.",
      }
    ]
  },

  "clean-temp": {
    "word": "clean-temp",
    "prog": "clean-temp",
    "summary": "list (or remove) every node's temp/ directory",
    "description": null,
    "positionals": [],
    "options": [
      { "flags": ["--project"] },
      {
        "flags": [
          "--node"
        ],
        "metavar": "NODE",
        "help": "Only this node id (prefix is enough)",
      },
      {
        "flags": [
          "--yes"
        ],
        "help": "Actually delete; without it, only list",
      },
      {
        "flags": [
          "--force"
        ],
        "help": "Also clear a node a cycle is holding right now (its session is gone and the claim was never released)",
      }
    ]
  },

  "handoff": {
    "word": "handoff",
    "prog": "handoff",
    "summary": "a worker's own closing call for the line it just ran",
    "description": "Write one node's signal and hand the baton on (one command for a worker).",
    "positionals": [
      {
        "name": "cycle",
        "metavar": "cycle",
        "required": true
      },
      {
        "name": "node",
        "metavar": "node",
        "required": false,
        "help": "The DAG node this session was working on"
      },
      {
        "name": "{completed,failed,stopped}",
        "dest": "status",
        "metavar": "{completed,failed,stopped}",
        "required": false,
        "help": "",
        "choices": [
          "completed",
          "failed",
          "stopped"
        ]
      }
    ],
    "options": [
      {
        "flags": [
          "-s",
          "--summary"
        ],
        "metavar": "SUMMARY",
        "help": "One line: what this run did, in the worker's own words",
      },
      {
        "flags": [
          "-o",
          "--outputs"
        ],
        "metavar": "OUTPUTS",
        "help": "JSON object of key outputs. `@path` reads it from a file and `-` from the caller's own input source: an inline object keeps its quotes only where the shell leaves them alone, and the Windows `.cmd` shim does not",
      },
      {
        "flags": [
          "--form"
        ],
        "help": "Print the ticket shape this line asks for, and stop (writes nothing)",
      },
      { "flags": ["--project"], "help": "Project root (default: cwd)" },
    ]
  },

  "doctor": {
    "word": "doctor",
    "prog": "doctor",
    "description": "Read the health of this tree and this project, cell by cell.",
    "options": [
      {
        "flags": [
          "--fix"
        ],
        "help": "run `init` once afterwards, to fill in the layout files a red cell named",
      }
    ]
  },

  "version": {
    "word": "version",
    "prog": "version",
    "description": "Print which package this is, its version, and the directory it was read from.",
    "options": [
    ]
  },

  "hosts": {
    "word": "hosts",
    "prog": "hosts",
    "summary": "list online local hosts and their model format",
    "description": "Probe live local superworker host doors through /health and report each host's name, model format, current default model, capabilities and explicit-model requirement. --models <host> sends GET /models to that one host only and lists its live model routes (degrading to the /health default and format hint when the host lacks /models). Use this before configuring per-node or per-cycle host and model settings.",
    "positionals": [],
    "options": [
      { "flags": ["--json"] },
      {
        "flags": [
          "--models"
        ],
        "metavar": "HOST",
        "help": "Fetch the live model list of one named host (targeted GET /models)"
      }
    ]
  },

  "merge-ledger": {
    "word": "merge-ledger",
    "prog": "merge-ledger",
    "summary": "the three-way merge driver git calls",
    "description": "Three-way merge of one superworker ledger file (a git merge driver: %O %A %B [%P]).",
    "positionals": [
      {
        "name": "base",
        "metavar": "base",
        "required": true,
        "help": "git's %O -- the common ancestor"
      },
      {
        "name": "ours",
        "metavar": "ours",
        "required": true,
        "help": "git's %A -- the merged result is written HERE"
      },
      {
        "name": "theirs",
        "metavar": "theirs",
        "required": true,
        "help": "git's %B -- the other branch"
      },
      {
        "name": "path",
        "metavar": "path",
        "required": false,
        "help": "git's %P -- the ledger's path in the repo, which is what names it (under git, %O/%A/%B are temp files)"
      }
    ],
    "options": [
      {
        "flags": [
          "--dry-run"
        ],
        "help": "Print the decisions and write nothing",
      }
    ]
  }
};

const GROUPS = {
  "cycle": {
    "word": "cycle",
    "prog": "cycle",
    "summary": "one line of work",
    "description": "A cycle is one line of work over an explicitly colored subgraph: the nodes it owns live in its `nodes` set, it schedules only inside that set by DAG dependency order, and it records each step it walks. This group owns the line itself -- its identity, its policies, and the path it has walked. Which nodes it holds is the `hold` word's business; which nodes it owns is `cycle add` and `dag add --cycle`.",
    "dest": "cycle_command",
    "commands": [
      {
        "word": "create",
        "prog": "cycle create",
        "description": null,
        "positionals": [
          {
            "name": "id",
            "metavar": "id",
            "required": true
          }
        ],
        "options": [
          {
            "flags": [
              "--title"
            ],
            "metavar": "TITLE",
            "help": "Cycle title (auto-generated if omitted)",
          }
        ],
        "group": "cycle",
        "summary": "Create a new cycle (an empty subgraph; color work in with cycle add / dag add --cycle)"
      },
      {
        "word": "start",
        "prog": "cycle start",
        "description": null,
        "positionals": [
          {
            "name": "id",
            "metavar": "id",
            "required": true
          }
        ],
        "options": [
          {
            "flags": [
              "--title"
            ],
            "metavar": "TITLE",
            "help": "The user's words, verbatim",
          },
          {
            "flags": [
              "--nodes"
            ],
            "metavar": "NODES",
            "help": "Comma-separated node ids to color into this line at birth (the line's first subgraph); the ready ones are pinned as the opening cells. Required -- a start pins, and nothing to pin refuses",
          },
          {
            "flags": [
              "--parallel"
            ],
            "metavar": "PARALLEL",
            "help": "How many nodes this line holds and runs at once: pin that many of the ready set right here, and write it down as the line's `parallel` knob (the line layer; `config set parallel <n> --cycle <id>` writes the same slot). A positive integer, or `off` to leave the slot unset -- then the chain answers: the project layer, the machine layer, and the factory 1 underneath",
          }
        ],
        "group": "cycle",
        "summary": "Create a cycle, color its opening nodes in, and pin the ready ones (one command for the launcher). Also writes the default-line pointer"
      },
      {
        "word": "add",
        "prog": "cycle add",
        "description": null,
        "positionals": [
          {
            "name": "id",
            "metavar": "id",
            "required": true,
            "help": "Cycle id"
          },
          {
            "name": "node",
            "metavar": "node",
            "required": true,
            "nargs": "+",
            "help": "Node id(s) to color into this line's subgraph"
          }
        ],
        "options": [],
        "group": "cycle",
        "summary": "Color nodes into a cycle's subgraph (the way an `unassigned` node is taken in; coloring into an archived cycle is the explicit un-archive)"
      },
      {
        "word": "pause",
        "prog": "cycle pause",
        "description": null,
        "positionals": [
          {
            "name": "id",
            "metavar": "id",
            "required": true
          }
        ],
        "options": [],
        "group": "cycle",
        "summary": "Pause a line: it claims and opens nothing new until cycle resume (what it holds keeps settling)"
      },
      {
        "word": "resume",
        "prog": "cycle resume",
        "description": null,
        "positionals": [
          {
            "name": "id",
            "metavar": "id",
            "required": true
          }
        ],
        "options": [],
        "group": "cycle",
        "summary": "Take a paused line off its pause bit"
      },
      {
        "word": "rename",
        "prog": "cycle rename",
        "description": null,
        "positionals": [
          {
            "name": "id",
            "metavar": "id",
            "required": true
          }
        ],
        "options": [
          {
            "flags": [
              "--title"
            ],
            "metavar": "TITLE",
            "required": true,
            "help": "New title",
          }
        ],
        "group": "cycle",
        "summary": "Rename an existing cycle"
      },
      {
        "word": "list",
        "prog": "cycle list",
        "description": null,
        "positionals": [],
        "options": [],
        "group": "cycle",
        "summary": "Show all cycles (state.json)"
      },
      {
        "word": "current",
        "prog": "cycle current",
        "description": null,
        "positionals": [],
        "options": [],
        "group": "cycle",
        "summary": "Show cycles currently running or waiting on a human gate"
      },
      {
        "word": "show",
        "prog": "cycle show",
        "description": null,
        "positionals": [
          {
            "name": "id",
            "metavar": "id",
            "required": true
          },
          {
            "name": "node",
            "metavar": "node",
            "required": true
          }
        ],
        "options": [],
        "group": "cycle",
        "summary": "One node's standing in a cycle: signal + path step"
      },
      {
        "word": "close",
        "prog": "cycle close",
        "description": null,
        "positionals": [
          {
            "name": "id",
            "metavar": "id",
            "required": true
          },
          {
            "name": "node",
            "metavar": "node",
            "required": true
          }
        ],
        "options": [
          {
            "flags": [
              "--result"
            ],
            "metavar": "{completed,failed,stopped}",
            "required": true,
            "choices": [
              "completed",
              "failed",
              "stopped"
            ],
            "help": "completed | failed | stopped (what the worker reported)",
          }
        ],
        "group": "cycle",
        "summary": "Record the step on the cycle's path and let the node go"
      },
      {
        "word": "retry",
        "prog": "cycle retry",
        "description": null,
        "positionals": [
          {
            "name": "id",
            "metavar": "id",
            "required": true
          },
          {
            "name": "node",
            "metavar": "node",
            "required": true
          }
        ],
        "options": [
          {
            "flags": [
              "--summary"
            ],
            "metavar": "SUMMARY",
            "help": "Why the node was restarted",
          },
          {
            "flags": [
              "--drop"
            ],
            "help": "Leave no ticket at all. A `pending` ticket is a red light: `next` waits on it forever, so dropping it is what lets the retry be dispatched",
          }
        ],
        "group": "cycle",
        "summary": "Take a node signal out of the way (retries): rewrite it as pending, or --drop to leave no ticket at all"
      },
      {
        "word": "rm",
        "prog": "cycle rm",
        "description": "Remove one or more unstarted cycles from `state.json` (all-or-nothing batch). Refuses any cycle holding nodes, carrying walked `path` history, or already `archived`. Colored-but-unstarted nodes return to `unassigned`, `current` is cleared if pointed at a removed cycle, and removed ids may be reused.",
        "positionals": [
          {
            "name": "id",
            "metavar": "id",
            "required": true,
            "nargs": "+",
            "help": "Cycle id(s) to remove"
          }
        ],
        "options": [],
        "group": "cycle",
        "summary": "Remove unstarted cycle(s) from state.json"
      },
      {
        "word": "preflight",
        "prog": "cycle preflight",
        "description": "Read-only preflight over all unfinished nodes in a cycle, grouped by effective host. Checks host reachability, workspace registration, execution policy, and obvious config mismatches without starting any session or background probe.",
        "positionals": [
          {
            "name": "id",
            "metavar": "id",
            "required": false,
            "help": "Cycle id (default: the single running cycle)"
          }
        ],
        "options": [
          { "flags": ["--json"] }
        ],
        "group": "cycle",
        "summary": "Read-only preflight over unfinished cycle nodes by effective host"
      }
    ]
  },
  "dag": {
    "word": "dag",
    "prog": "dag",
    "summary": "the graph",
    "description": "Manage a dependency graph (DAG) of project ideas/plugins. Prefer targeted queries (`dag search <regex>`, `dag info <id>`, `dag context <id>`) over full `dag list` when the graph is large.",
    "dest": "dag_command",
    "commands": [
      {
        "word": "add",
        "prog": "dag add",
        "description": null,
        "positionals": [
          {
            "name": "title",
            "metavar": "title",
            "required": false,
            "help": "Node title"
          }
        ],
        "options": [
          {
            "flags": [
              "--depends-on"
            ],
            "metavar": "DEPENDS_ON",
            "help": "Comma-separated dependency UUIDs",
          },
          {
            "flags": [
              "--mode"
            ],
            "metavar": "{manual,auto,checkpoint}",
            "choices": [
              "manual",
              "auto",
              "checkpoint"
            ],
            "help": "Node execution mode: manual/checkpoint/auto (default: auto). manual = a discussion node, no execute-review- fix loop; checkpoint = the loop runs, then stops for your go-ahead; auto = the loop runs and the line carries on by itself",
          },
          {
            "flags": [
              "--weight"
            ],
            "metavar": "{light,standard}",
            "choices": [
              "light",
              "standard"
            ],
            "help": "Node weight: light/standard (default: standard; the key is written only for light). light = the conductor implements it itself and dispatches review alone; standard = it dispatches Execute as usual",
          },
          {
            "flags": [
              "--cycle"
            ],
            "metavar": "CYCLE",
            "help": "Color the fresh node into this cycle's subgraph right at birth (its `nodes` set). With a title: two serial writes, the graph first -- a refused coloring (an unknown cycle id, or the node already belonging to another line) leaves the node on the graph, reading `unassigned`, taken in later with `cycle add`. With `--from-file`: the whole batch, one lock, the graph first, and an unknown cycle id refuses the batch with not one byte written. A node added without the flag stays `unassigned` too: visible in `dag list`, scheduled by nothing",
          },
          {
            "flags": [
              "--from-file"
            ],
            "metavar": "FILE",
            "help": "Register a batch from a JSON file instead of a title: one node per row. A row may carry a `ref` that this batch's own `depends_on` can name, plus an optional `config` object of node-layer settings (e.g. `{\"host\": \"dsh\", \"model\": \"provider/model\", \"node_review_rounds\": 1}`); the whole batch is one graph write, and any bad row, unknown dependency, invalid config key/value or cycle refuses all of it. `--cycle` colors the whole batch into one line's subgraph (the line is the call's, never a row's cell). Store temporary batch files under `.superworker/meta/batch/` and delete them after running",
          }
        ],
        "group": "dag",
        "summary": "Add a new idea node"
      },
      {
        "word": "split",
        "prog": "dag split",
        "description": null,
        "positionals": [
          {
            "name": "uuid",
            "metavar": "uuid",
            "required": true,
            "help": "Node UUID (the node being replaced)"
          }
        ],
        "options": [
          {
            "flags": [
              "--from-file"
            ],
            "metavar": "FILE",
            "help": "The replacement subgraph as a JSON file: one row per node in the same shape `dag add --from-file` takes (a row may carry a `ref` this file's own `depends_on` can name, ids already on the graph for anything else, and an optional `config` object of node-layer settings such as `{\"host\": \"dsh\", \"model\": \"provider/model\", \"node_review_rounds\": 1}`). Only a node that has not started yet can be replaced (todo or shelved, held by no line, walked in no line's path): the rows that wait on no other row of the file inherit the old node's upstreams, the rows nothing in the file waits on take over its downstreams, the rows land with the old node's status, and a line that colored the old node in colors the batch in instead. The node being replaced leaves the graph the way `dag rm` takes a node: its node directory and its `spec.md` (when one was written) are removed with it, and no spec.md is written for the new nodes. One graph write and one line-account write under the one lock; any bad row, unknown dependency, invalid config key/value or cycle refuses the whole call with not one byte written. Store temporary subgraph files under `.superworker/meta/batch/` and delete them after running"
          }
        ],
        "group": "dag",
        "summary": "Replace one not-yet-started node with a subgraph"
      },
      {
        "word": "rm",
        "prog": "dag rm",
        "description": null,
        "positionals": [
          {
            "name": "uuid",
            "metavar": "uuid",
            "required": true,
            "help": "Node UUID"
          }
        ],
        "options": [
          {
            "flags": [
              "--force"
            ],
            "help": "Force removal even if depended on",
          }
        ],
        "group": "dag",
        "summary": "Remove an idea node"
      },
      {
        "word": "update",
        "prog": "dag update",
        "description": null,
        "positionals": [
          {
            "name": "uuid",
            "metavar": "uuid",
            "required": true,
            "help": "Node UUID"
          }
        ],
        "options": [
          {
            "flags": [
              "--title"
            ],
            "metavar": "TITLE",
            "help": "New title",
          },
          {
            "flags": [
              "--mode"
            ],
            "metavar": "{auto,checkpoint,manual}",
            "choices": [
              "auto",
              "checkpoint",
              "manual"
            ],
            "help": "New execution mode: manual/checkpoint/auto",
          },
          {
            "flags": [
              "--weight"
            ],
            "metavar": "{light,standard}",
            "choices": [
              "light",
              "standard"
            ],
            "help": "New weight: light/standard (standard drops the key)",
          }
        ],
        "group": "dag",
        "summary": "Update the title, mode or weight"
      },
      {
        "word": "depend",
        "prog": "dag depend",
        "description": null,
        "positionals": [
          {
            "name": "uuid",
            "metavar": "uuid",
            "required": true,
            "help": "Node UUID that depends on --on"
          }
        ],
        "options": [
          {
            "flags": [
              "--on"
            ],
            "metavar": "ON",
            "required": true,
            "help": "Comma-separated dependency ids: `--on a,b,c` (one batch, one write)",
          }
        ],
        "group": "dag",
        "summary": "Add a dependency edge"
      },
      {
        "word": "undepend",
        "prog": "dag undepend",
        "description": null,
        "positionals": [
          {
            "name": "uuid",
            "metavar": "uuid",
            "required": true,
            "help": "Node UUID"
          },
          {
            "name": "dep",
            "metavar": "dep",
            "required": false,
            "help": "Dependency UUID to remove (positional)"
          }
        ],
        "options": [
          {
            "flags": [
              "--from"
            ],
            "metavar": "FROM_",
            "help": "Dependency UUID to remove (flag, alternative to positional)",
          }
        ],
        "group": "dag",
        "summary": "Remove a dependency edge"
      },
      {
        "word": "status",
        "prog": "dag status",
        "description": null,
        "positionals": [
          {
            "name": "uuid",
            "metavar": "uuid",
            "required": true,
            "help": "Node UUID"
          },
          {
            "name": "{todo,shelved,completed}",
            "dest": "status",
            "metavar": "{todo,shelved,completed}",
            "required": true,
            "help": "New status: todo | shelved | completed. todo = in play, not delivered (a node a cycle is working on is still todo); shelved = out of play, waiting for a human (never ready, never recommended; release with status <uuid> todo); completed = delivered",
            "choices": [
              "todo",
              "shelved",
              "completed"
            ]
          }
        ],
        "options": [],
        "group": "dag",
        "summary": "Set node status"
      },
      {
        "word": "approve",
        "prog": "dag approve",
        "description": null,
        "positionals": [
          {
            "name": "uuid",
            "metavar": "uuid",
            "required": true,
            "help": "Node UUID"
          }
        ],
        "options": [
          {
            "flags": [
              "--at"
            ],
            "metavar": "AT",
            "help": "The moment of the approval (default: now). Written as given, in the record timestamp shape: 2026-10-16T15:13:44.160813Z",
          }
        ],
        "group": "dag",
        "summary": "Record that a human approved one node's delivery"
      },
      {
        "word": "revive",
        "prog": "dag revive",
        "description": null,
        "positionals": [
          {
            "name": "uuid",
            "metavar": "uuid",
            "required": true,
            "help": "Node UUID"
          }
        ],
        "options": [],
        "group": "dag",
        "summary": "Put a shelved node back to todo so it can run again"
      },
      {
        "word": "list",
        "prog": "dag list",
        "description": "What is on the graph, one line per node under a status heading: the id a verb takes, the title, and the marks that change what you would do with it — `unassigned` (no line owns this work), `in flight` (a line holds it and its session is out), `light`, `manual`, `checkpoint`. The default listing is the unfinished graph (`todo` and `shelved`, ranked by urgency × importance inside each heading); `completed` nodes are history and stay out of it unless `--all` asks for them, and an explicit `--status` lists whatever it names (`--status completed` is how an unfamiliar UUID in `deps` is checked before it is treated as a dangling ref). `--verbose` is the other answer: the whole structured row per node, dependencies and dependents included, for a caller that means to compute rather than look.",
        "positionals": [],
        "options": [
          {
            "flags": [
              "--ready"
            ],
            "help": "Only show ready nodes (todo, with every dependency completed)",
          },
          {
            "flags": [
              "--status"
            ],
            "metavar": "{todo,shelved,completed}",
            "nargs": "*",
            "choices": [
              "todo",
              "shelved",
              "completed"
            ],
            "help": "Filter by status(es): --status todo shelved completed",
          },
          {
            "flags": [
              "--all",
              "-a"
            ],
            "help": "Include `completed` nodes; without it the listing is the unfinished graph (`todo`, `shelved`). An explicit `--status` outranks this flag and the default",
          },
          {
            "flags": [
              "--verbose",
              "-v"
            ],
            "help": "The whole structured row per node, dependencies and dependents included, instead of the thin lines",
          },
          {
            "flags": [
              "--limit",
              "-n"
            ],
            "metavar": "LIMIT",
            "help": "Max items to output (0 = unlimited)",
          }
        ],
        "group": "dag",
        "summary": "List the graph as thin lines under status headings"
      },
      {
        "word": "info",
        "prog": "dag info",
        "description": null,
        "positionals": [
          {
            "name": "uuid",
            "metavar": "uuid",
            "required": true,
            "help": "Node UUID"
          }
        ],
        "options": [
          {
            "flags": [
              "--verbose"
            ],
            "help": "Extended fields",
          }
        ],
        "group": "dag",
        "summary": "Show node details"
      },
      {
        "word": "context",
        "prog": "dag context",
        "description": null,
        "positionals": [
          {
            "name": "uuid",
            "metavar": "uuid",
            "required": true,
            "help": "Node UUID"
          }
        ],
        "options": [],
        "group": "dag",
        "summary": "Show full upstream/downstream context of a node"
      },
      {
        "word": "search",
        "prog": "dag search",
        "description": "Two tiers. The default tier matches the title only, in memory: nothing under the node directories is opened, so no spec.md is read. `--verbose` is the deep tier: each candidate's spec.md is read too, every hit says which cell matched (`match: 'title'` / `match: 'spec'`), and a body hit carries a short excerpt around the match — not the whole spec, reading it in full is `dag open`'s business. A candidate whose spec.md is not written yet is skipped in the deep tier, not an error. Both tiers answer in the graph's own order, with the same limit.",
        "positionals": [
          {
            "name": "query",
            "metavar": "query",
            "required": true,
            "help": "Regex pattern (case-insensitive). Always quote: search 'IYL|loading'"
          }
        ],
        "options": [
          {
            "flags": [
              "--limit",
              "-n"
            ],
            "metavar": "LIMIT",
            "help": "Max results (0 = unlimited)",
          },
          {
            "flags": [
              "--verbose"
            ],
            "help": "Deep tier: also read each candidate's spec.md and match its body; hits say where they matched (title / spec) and body hits carry an excerpt. The default tier matches titles only and opens no file under the node directories",
          },
          {
            "flags": [
              "--active-only"
            ],
            "help": "Exclude completed nodes from results",
          }
        ],
        "group": "dag",
        "summary": "Search nodes by regex; titles by default, spec bodies with --verbose"
      },
      {
        "word": "open",
        "prog": "dag open",
        "description": null,
        "positionals": [
          {
            "name": "uuid",
            "metavar": "uuid",
            "required": true,
            "help": "Node UUID"
          }
        ],
        "options": [],
        "group": "dag",
        "summary": "Print absolute spec.md path"
      },
      {
        "word": "validate",
        "prog": "dag validate",
        "description": null,
        "positionals": [],
        "options": [],
        "group": "dag",
        "summary": "Validate graph integrity"
      },
      {
        "word": "help",
        "prog": "dag help",
        "description": null,
        "positionals": [],
        "options": [],
        "group": "dag",
        "summary": "Show the full usage reference"
      }
    ]
  },
  "config": {
    "word": "config",
    "prog": "config",
    "summary": "this machine's and this project's settings",
    "description": "Every setting is a knob with a kind, and one chain: this node -> this line -> this project -> this machine -> factory default. Narrower layers cover wider ones, and the same name may be stated on several layers at once: the resolution is deterministic, and `list` says which layer each value in force came from -- one layer word for a scalar, and one per host for the one host-keyed kind (`model`), because its entries can come from different layers at once; `describe <key>` says the same for one knob, and `get` prints the value alone. The table is the built-in settings plus every knob the installed plugins declare -- `list` prints it as one JSON document, and a name nobody declares is refused. Not every knob takes every layer: `max_agents` takes the two wide layers (`project`, `global`); `starter_preset` takes `global` alone; `when_shelved`, `parallel`, and `worktree_mode` take `cycle`, `project`, `global`; `node_review_rounds` and `on_review_limit` take all four (`node`, `cycle`, `project`, `global`); `model` takes all four (`node`, `cycle`, `project`, `global` -- unset everywhere follows the host's own default); `host` takes only the two narrow layers (`--node <id>`, `--cycle <id>`). A plugin's knob takes all four by default unless its declaration narrows it. The `model` cell is a bound selection per host: the route, with an optional thinking effort beside it (`{\"dsh\": {\"model\": \"provider/model\", \"effort\": \"high\"}}` -- `config set model <route> --host dsh --effort high` writes the same thing, and a bare route string reads as the model at its default effort). The effort is bound to its model: restating a host's model without an effort resets that host to the new model's default effort, and an effort without a model is refused -- switching models never silently carries an old effort across. The two file layers are `~/.superworker/config.json` (global: travels with the person and the machine, never generated for you) and `<project>/.superworker/config.json` (travels with the project; `init` lands the starter preset's fields there); the two narrow ones ride on the cycle record and on one node's own `config.json`. `set` stores a value and `unset` drops that one layer's entry -- a switch is turned off by setting `off`, while dropping its entry is `unset`; for a number / integer / word whose vocabulary excludes `off`, `off` is not a value, and `unset` is the only way off. `set` / `unset` write exactly one layer: the project layer unless --global / --cycle / --node says otherwise.",
    "dest": "config_command",
    "commands": [
      {
        "word": "list",
        "prog": "config list",
        "description": null,
        "positionals": [],
        "options": [
          { "flags": ["--project"] },
          {
            "flags": [
              "--cycle"
            ],
            "metavar": "CYCLE",
            "help": "Read this line's layer too (a cycle id): what that line sees, its own policies included",
          },
          {
            "flags": [
              "--node"
            ],
            "metavar": "NODE",
            "help": "Read this node's layer too (a node id): what that node's run sees",
          },
          {
            "flags": [
              "--global"
            ],
            "help": "Read the machine layer alone (~/.superworker/config.json): the person's own default, before any project states anything",
          }
        ],
        "group": "config",
        "summary": "Every knob's effective value and its source, as one JSON document"
      },
      {
        "word": "get",
        "prog": "config get",
        "description": null,
        "positionals": [
          {
            "name": "key",
            "dest": "key",
            "required": true,
            "help": ""
          }
        ],
        "options": [
          { "flags": ["--project"] },
          {
            "flags": [
              "--cycle"
            ],
            "metavar": "CYCLE",
            "help": "Read this line's layer too (a cycle id)",
          },
          {
            "flags": [
              "--node"
            ],
            "metavar": "NODE",
            "help": "Read this node's layer too (a node id)",
          },
          {
            "flags": [
              "--host"
            ],
            "metavar": "HOST",
            "help": "For a host-keyed knob (`model`), resolve the route this host would open on; without it the whole map prints",
          },
          {
            "flags": [
              "--global"
            ],
            "help": "Read the machine layer alone (~/.superworker/config.json)",
          }
        ],
        "group": "config",
        "summary": "Print one effective value, and nothing else"
      },
      {
        "word": "set",
        "prog": "config set",
        "description": "Write one value into exactly one layer: the project layer by default, or --global / --cycle <id> / --node <id>. The `key` choices shown here reflect that target layer -- narrow-only knobs such as `host` require `--node <id>` or `--cycle <id>`, and global-only knobs such as `starter_preset` require `--global`.",
        "positionals": [
          {
            "name": "key",
            "dest": "key",
            "required": true,
            "help": ""
          },
          {
            "name": "value",
            "metavar": "value",
            "required": true
          }
        ],
        "options": [
          {
            "flags": [
              "--global"
            ],
            "help": "Write the global layer (~/.superworker/config.json) instead of the project one",
          },
          {
            "flags": [
              "--cycle"
            ],
            "metavar": "CYCLE",
            "help": "Write this line's layer instead (a cycle id): the value rides on the cycle record, whose one writer takes it",
          },
          {
            "flags": [
              "--node"
            ],
            "metavar": "NODE",
            "help": "Write this node's layer instead (a node id): `.superworker/nodes/<id>/config.json`",
          },
          {
            "flags": [
              "--host"
            ],
            "metavar": "HOST",
            "help": "For a host-keyed knob (`model`), which host's entry this value states: the other hosts' entries are kept. Default: the harness running this command",
          },
          {
            "flags": [
              "--effort"
            ],
            "metavar": "EFFORT",
            "help": "For a host-keyed knob (`model`), the thinking effort bound to the model just named (a host's own reasoning-level word): it lands beside that model and never without one. Refused on a scalar knob, a whole-map value, and every verb but `set`",
          },
          { "flags": ["--project"] }
        ],
        "exclusive": [
          [
            "--global",
            "--cycle",
            "--node"
          ]
        ],
        "group": "config",
        "summary": "Write one value into exactly one layer (the project layer by default)"
      },
      {
        "word": "describe",
        "prog": "config describe",
        "description": "One scope's knobs in force, and the guides that hold here. With no keys: every knob active in the named scope -- its kind and legal values, factory default, accepted layers, and the value in force with the layer it came from. A knob's one-line meaning is the half a caller asking for a value already has (the skill that sent the read carries it), so the default answer leaves it out and `--verbose` adds it back, with the summaries beside the guides. Dormant knobs stay out of it (a host-disabled plugin's: its knobs are known but dormant, answered by name or listed with --all under the mark, never printed unprompted; a plugin whose `requires` parent is off, so `code = off` hides `test_tier` / `doc_sync`; `on_review_limit` under `node_review_rounds = 0`), while the top switch itself (`code`, `node_review_rounds`, `worktree_mode`) stays listed whatever it reads. Naming keys answers exactly those, and every knob the named scope's chain carries can be named -- `--node` takes all four layers, `--cycle` three, a wide read the two the write verbs reach; an unknown key is refused, and a named key dormant here prints marked `(inactive: ...)` -- a host-disabled plugin's knob answers the same way, the reason naming the disabled plugin. `--all` lists every known knob. The `guides:` block at the end names the absolute paths of the guides in force for the session reading them (a role card declared for a subagent is not among them); none in force, no block.",
        "positionals": [
          {
            "name": "key",
            "dest": "key",
            "required": false,
            "nargs": "*",
            "help": "The knob(s) to describe; unknown names are refused"
          }
        ],
        "options": [
          { "flags": ["--project"] },
          {
            "flags": [
              "--cycle"
            ],
            "metavar": "CYCLE",
            "help": "Read this line's layer too (a cycle id): what that line sees, its own policies included",
          },
          {
            "flags": [
              "--node"
            ],
            "metavar": "NODE",
            "help": "Read this node's layer too (a node id): what that node's run sees",
          },
          {
            "flags": [
              "--global"
            ],
            "help": "Read the machine layer alone (~/.superworker/config.json): the person's own default, before any project states anything",
          },
          {
            "flags": [
              "--all"
            ],
            "help": "List every known knob, the dormant ones marked (inactive: ...)",
          },
          {
            "flags": [
              "--verbose"
            ],
            "help": "Add each knob's one-line meaning, and the summaries beside the guides",
          }
        ],
        "exclusive": [
          [
            "--global",
            "--cycle",
            "--node"
          ]
        ],
        "group": "config",
        "summary": "One scope's knobs in force (type, default, layers, value and source), plus the guides that hold; --verbose adds the meanings"
      },
      {
        "word": "unset",
        "prog": "config unset",
        "description": "Drop one override from exactly one layer: the project layer by default, or --global / --cycle <id> / --node <id>. The `key` choices shown here reflect that target layer -- narrow-only knobs such as `host` require `--node <id>` or `--cycle <id>`, and global-only knobs such as `starter_preset` require `--global`.",
        "positionals": [
          {
            "name": "key",
            "dest": "key",
            "required": true,
            "help": ""
          }
        ],
        "options": [
          {
            "flags": [
              "--global"
            ],
            "help": "Drop it from the global layer instead of the project one",
          },
          {
            "flags": [
              "--cycle"
            ],
            "metavar": "CYCLE",
            "help": "Drop it from this line's layer instead (a cycle id)",
          },
          {
            "flags": [
              "--node"
            ],
            "metavar": "NODE",
            "help": "Drop it from this node's layer instead (a node id)",
          },
          {
            "flags": [
              "--host"
            ],
            "metavar": "HOST",
            "help": "For a host-keyed knob (`model`), drop only this host's entry: the other hosts keep the routes they were given",
          },
          { "flags": ["--project"] }
        ],
        "exclusive": [
          [
            "--global",
            "--cycle",
            "--node"
          ]
        ],
        "group": "config",
        "summary": "Drop one override, letting the next wider layer take over again"
      }
    ]
  },
  "session": {
    "word": "session",
    "prog": "session",
    "summary": "a node's own conversations, which live on this machine",
    "description": "A session id is machine-local -- a conversation lives on the machine that opened it -- so the ids live in `.superworker/meta/sessions/<node id>.json` instead of on the record: guaranteed dead on another machine, and impossible to tell apart from \"that session was deleted here\". `show` reads one node's note, and `list` reads every note this machine holds (keyed by node id, for a panel).",
    "dest": "session_command",
    "commands": [
      {
        "word": "show",
        "prog": "session show",
        "description": null,
        "positionals": [
          {
            "name": "node",
            "metavar": "node",
            "required": true,
            "help": "Node id, or as much of its start as names one node"
          }
        ],
        "options": [
          { "flags": ["--json"] },
          { "flags": ["--project"] }
        ],
        "group": "session",
        "summary": "One node's note: its discussion, and the sessions that ran it"
      },
      {
        "word": "list",
        "prog": "session list",
        "description": null,
        "positionals": [],
        "options": [
          { "flags": ["--json"] },
          { "flags": ["--project"] }
        ],
        "group": "session",
        "summary": "Every note this machine holds, keyed by node id"
      }
    ]
  },
  "roster": {
    "word": "roster",
    "prog": "roster",
    "summary": "global model routing notes",
    "description": "Manage the machine-level model routing roster (`~/.superworker/roster.json`), shared across hosts. Holds an optional one-line policy and up to 20 `(host, model) -> note` entries (each text single-line, display width <= 200 where CJK/fullwidth=2 and ASCII=1). Edit only when the user explicitly asks to save or update a preference, confirm the exact wording first, and replace whole entries instead of appending.",
    "dest": "roster_command",
    "commands": [
      {
        "word": "list",
        "prog": "roster list",
        "description": null,
        "positionals": [],
        "options": [
          { "flags": ["--json"] }
        ],
        "group": "roster",
        "summary": "Print the saved global routing policy and model notes"
      },
      {
        "word": "set",
        "prog": "roster set",
        "description": "Add or replace one `(host, model)` entry whole (never append). Single-line note, display width <= 200 (CJK/fullwidth=2, ASCII=1), max 20 entries. Confirm the exact note with the user before writing.",
        "positionals": [],
        "options": [
          { "flags": ["--host"], "metavar": "HOST", "required": true, "help": "Host id (e.g. from `hosts`)" },
          { "flags": ["--model"], "metavar": "MODEL", "required": true, "help": "Model id (e.g. from `hosts --models <host>`)" },
          { "flags": ["--note"], "metavar": "TEXT", "required": true, "help": "One-line note replacing any existing text for this `(host, model)`" },
          { "flags": ["--json"] }
        ],
        "group": "roster",
        "summary": "Add or replace one `(host, model)` note (whole-entry replace)"
      },
      {
        "word": "rm",
        "prog": "roster rm",
        "description": null,
        "positionals": [],
        "options": [
          { "flags": ["--host"], "metavar": "HOST", "required": true, "help": "Host id" },
          { "flags": ["--model"], "metavar": "MODEL", "required": true, "help": "Model id" },
          { "flags": ["--json"] }
        ],
        "group": "roster",
        "summary": "Remove one `(host, model)` entry from the global roster"
      },
      {
        "word": "policy",
        "prog": "roster policy",
        "description": "Read, replace, or clear the optional one-line global routing policy (single-line, display width <= 200). Confirm the exact wording with the user before writing.",
        "positionals": [],
        "options": [
          { "flags": ["--text"], "metavar": "TEXT", "help": "One-line global routing policy (replaces existing policy)" },
          { "flags": ["--clear"], "help": "Clear the global routing policy" },
          { "flags": ["--json"] }
        ],
        "group": "roster",
        "summary": "Read, replace, or clear the optional one-line global routing policy"
      }
    ]
  }
};

// The rows as the readers type them. `COMMANDS` holds the top-level verbs only: a group's verb lives
// once, in its group row's `commands`, and the flat `"<group> <verb>"` view below is derived from
// those — there is no second copy to drift. The pair stays module-private: the `COMMANDS` /
// `GROUPS` names on the package exit spell the flat view in spec.ts, so these must not share them.
const commandRows = COMMANDS as unknown as Record<string, WordRow>;
const groupRows = GROUPS as unknown as Record<string, WordRow>;
const tableTop = TOP as TableTop;

/** Every leaf row, keyed the way a line spells it: a top-level verb by its word, a group's verb as `"<group> <verb>"`. */
const everyRow: Record<string, WordRow> = {
  ...commandRows,
  ...Object.fromEntries(
    Object.entries(groupRows).flatMap(([group, row]) =>
      (row.commands ?? []).map((command) => [`${group} ${command.word}`, command] as const),
    ),
  ),
};

export { everyRow as COMMAND_ROWS, groupRows as GROUP_ROWS, tableTop as TABLE_TOP };
