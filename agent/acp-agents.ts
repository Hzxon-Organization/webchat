export interface AcpAgent {
  id: string;
  name: string;
  program: string;
  args: string[];
  isolation?: { args: string[]; env: Record<string, string>; checked: string };
  listing?: { args: string[]; env: Record<string, string>; checked: string };
  refuseFiles?: string[];
  addDir?: string;
  asks?: string;
  bot?: string;
  version?: string[];
  min: string;
  login?: string[];
  checked: string;
}

export const ACP_AGENTS: readonly AcpAgent[] = [
  {
    id: 'hermes',
    name: 'Hermes',
    program: 'hermes',
    args: ['acp'],
    // No isolation: Hermes runs a session started with --safe-mode or --ignore-user-config in a
    // worker that cannot reach the MCP servers a client passes, so submit_answer never loads.
    // No bot: a session of Hermes 1.1.1 lists no plan mode, and its shell runs what it does not judge dangerous.
    min: '0.23.1',
    checked: '2026-11-14: hermes --version printed Hermes Agent v0.23.1; a WebChat turn in hermes acp read sum.js and answered through submit_answer in 22 s',
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    program: 'agy',
    args: ['acp'],
    isolation: { args: ['--sandbox', '--gemini-dir', '{data}'], env: {}, checked: '2026-11-14: agy acp --gemini-dir <folder> read that folder\'s config/mcp_config.json, not ~/.gemini\'s, and still signed in from the keyring' },
    listing: {
      args: ['--gemini-dir', '{data}'],
      env: { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
      checked: '2026-12-23: agy 1.6.2 acp --gemini-dir <empty folder> listed 8 models and the levels of each in 3 s with no prompt, signed in, and changed no file in ~/.gemini',
    },
    // It loads the working folder's own MCP servers, even ones written mid-session, and runs them outside its sandbox.
    refuseFiles: ['.agents/mcp_config.json'],
    addDir: '--add-dir',
    // agy 1.6.2 sends each call of it as `elicitation/create` to a client that offers forms.
    asks: 'ask_question',
    bot: '2026-12-25: a session of agy 1.6.4 acp listed the modes default, accept-edits, auto and plan',
    min: '1.5.9',
    checked: '2026-11-14: agy --version printed 1.5.9; a WebChat turn in agy acp --sandbox read sum.js, answered through submit_answer in 28 s and resumed',
  },
];
