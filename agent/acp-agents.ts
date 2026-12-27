import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { real } from './rulebook.ts';

const exec = promisify(execFile);

interface BotSetup {
  args: string[];
  env: Record<string, string>;
  /** The tool of its own that searches the web. */
  search: string;
  /** A part of it goes on running in its folder for the next bot, so the folder stays. */
  lasts?: boolean;
  /** The settings it starts with, in a folder of its own, and what else it reads. `gate` is the command that `gateFor` answers. */
  prepare(host: { program: string; gate: string; web?: boolean }): Promise<{ files: Record<string, string>; program?: string; reads?: string[] }>;
  min: string;
  checked: string;
}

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
  attended?: true;
  bot?: BotSetup;
  version?: string[];
  min: string;
  login?: string[];
  checked: string;
}

/** Antigravity's answer to one tool call, for its `PreToolUse` hook. It lets a call through when the hook fails, so anything unclear is a no. */
export function gateFor(input: string, web: boolean) {
  let call: { name?: unknown; args?: { ServerName?: unknown } } | undefined;
  try {
    call = (JSON.parse(input) as { toolCall?: typeof call }).toolCall;
  } catch {}
  const given = (call?.name === 'call_mcp_tool' && call.args?.ServerName === 'webchat') || (web && call?.name === 'search_web');
  return JSON.stringify(given ? { decision: 'allow' } : { decision: 'deny', reason: 'This bot was not given that tool.' });
}

const MODEL_SETTINGS = ['model', 'providers', 'custom_providers', 'fallback_providers'];

/** The owner's model and its keys, and nothing else of their Hermes. A chat app's token would make two gateways fight over it. */
async function prepareHermes({ program, web }: { program: string; web?: boolean }) {
  const home = process.env.HERMES_HOME ?? path.join(os.homedir(), '.hermes');
  const checkout = path.join(home, 'hermes-agent');
  const key = createHash('sha256').update(real(checkout)).digest('hex').slice(0, 16);
  const [env, facts, ...settings] = await Promise.all([
    fs.readFile(path.join(home, '.env'), 'utf8').catch(() => ''),
    fs.readFile(path.join(home, 'installs', key, 'facts.json'), 'utf8').catch(() => '{}'),
    ...MODEL_SETTINGS.map(async (key) => [key, JSON.parse((await exec(program, ['config', 'get', key, '--json', '--raw'], { timeout: 20_000 })).stdout)]),
  ]);
  const { environment } = (JSON.parse(facts) as { packages?: { venv?: { environment?: string } } }).packages?.venv ?? {};
  if (!environment) throw new Error('I can run a bot only on a Hermes that its own installer set up. Pick another coding agent for this bot.');
  return {
    // The `hermes` command would install all its packages, 750 MB, into each new home.
    program: path.join(environment, 'bin', 'hermes'),
    reads: [checkout, path.join(home, 'tools'), path.dirname(environment)],
    files: {
      // JSON is YAML too.
      'config.yaml': JSON.stringify({ ...Object.fromEntries(settings), platform_toolsets: { acp: web ? ['search'] : [] }, agent: { coding_context: 'off' }, memory: { memory_enabled: false, user_profile_enabled: false }, sessions: { auto_prune: true, retention_days: 1 }, mcp_servers: {} }),
      '.env': env.split('\n').filter((line) => /^\s*(export\s+)?\w+_(API_KEY|BASE_URL)\s*=/.test(line)).join('\n'),
    },
  };
}

export const ACP_AGENTS: readonly AcpAgent[] = [
  {
    id: 'hermes',
    name: 'Hermes',
    program: 'hermes',
    args: ['acp'],
    // No isolation: Hermes runs a session started with --safe-mode or --ignore-user-config in a
    // worker that cannot reach the MCP servers a client passes, so submit_answer never loads.
    bot: {
      args: [],
      // A gateway of its own runs the session, so nothing may lead it to the owner's, which no wall holds.
      env: { HERMES_HOME: '{data}', HERMES_INSTALL_STATE_DIR: '{data}/install', HERMES_GATEWAY_LOCK_DIR: '{data}/locks', HERMES_TUI_GATEWAY_URL: '' },
      search: 'web_search',
      lasts: true,
      prepare: prepareHermes,
      min: '1.1.1',
      checked: '2026-12-25: Hermes 1.1.1 with these settings listed list_files, read_file and submit_answer as its tools, or web_search too; two bots at once each read only their own folder',
    },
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
    // Google's forum staff, 2026-12-01: unattended background automation on a personal login is still enforced against.
    attended: true,
    // The line that starts the hook is quoted for sh, which Windows does not read.
    bot: process.platform === 'win32' ? undefined : {
      args: ['--sandbox', '--gemini-dir', '{data}'],
      env: { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
      search: 'search_web',
      prepare: async ({ gate }) => ({ files: {
        'antigravity-cli/settings.json': JSON.stringify({ permissions: { deny: ['command(*)', 'write_file(*)', 'read_file(*)', 'read_url(*)', 'execute_url(*)'], allow: ['mcp(webchat/*)'] } }),
        'config/hooks.json': JSON.stringify({ webchat: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: gate, timeout: 10 }] }] } }),
        'config/mcp_config.json': '{"mcpServers":{}}',
      } }),
      min: '1.6.4',
      checked: '2026-12-25: agy 1.6.4 with these settings tried read_file, run_command, write_file and invoke_subagent, and the hook refused each; with web it searched and could open no page',
    },
    min: '1.5.9',
    checked: '2026-11-14: agy --version printed 1.5.9; a WebChat turn in agy acp --sandbox read sum.js, answered through submit_answer in 28 s and resumed',
  },
];
