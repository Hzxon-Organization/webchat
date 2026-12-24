import { readlinkSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const within = (file: string, dir: string) => {
  const rel = path.relative(dir, file);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

export function real(file: string, hops = 0): string {
  try {
    // Unlike Node's own, the native call resolves as the kernel does: `..` after a link goes up from
    // the link's target, and on macOS a name in other letter case is the same folder.
    return realpathSync.native(file);
  } catch {
    const parent = path.dirname(file);
    if (parent === file) return file;
    const dir = real(parent, hops);
    const here = path.join(dir, path.basename(file));
    let target: string;
    try {
      target = readlinkSync(here);
    } catch {
      return here;
    }
    return hops < 40 ? real(path.isAbsolute(target) ? target : `${dir}${path.sep}${target}`, hops + 1) : here;
  }
}

export const shellPaths = (command: string, cwd: string) =>
  command
    .split(/\s+/)
    .slice(1)
    .map((word) => word.replace(/^['"]|['"]$/g, ''))
    .filter((word) => /^(\/|~|\.\.)/.test(word) || word.includes('../'))
    .map((word) => path.resolve(cwd, word.startsWith('~') ? os.homedir() + word.slice(1) : word));

export interface Action {
  tool?: string;
  kind: 'read' | 'edit' | 'delete' | 'move' | 'search' | 'execute' | 'think' | 'fetch' | 'switch_mode' | 'other';
  paths: string[];
  urls?: string[];
}

export interface Rules {
  folders: string[];
  secrets: string[];
  tools: string[];
  ports?: number[];
}

export type Verdict = { allow: true } | { allow: false; why: string; ask?: true };

export const BROWSER_TOOLS = ['click', 'click_at', 'drag', 'fill', 'fill_form', 'handle_dialog', 'hover', 'press_key', 'type_text', 'upload_file', 'close_page', 'list_pages', 'navigate_page', 'new_page', 'select_page', 'wait_for', 'emulate', 'resize_page', 'list_network_requests', 'get_network_request', 'list_console_messages', 'get_console_message', 'evaluate_script', 'take_snapshot', 'take_screenshot', 'get_css_styles'];

export function onRunPort(address: string, ports: number[]) {
  if (address === 'about:blank') return true;
  const url = URL.parse(address);
  if (!url) return false;
  const { protocol, hostname, port } = url;
  const loopback = hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '127.0.0.1' || hostname === '[::1]';
  return /^(https?|wss?):$/.test(protocol) && loopback && ports.includes(Number(port));
}

export const toolName = (tool?: string) => (tool ? /^(?:mcp__webchat__|(?:Run )?mcp_webchat_|webchat: )?(\w+)$/.exec(tool)?.[1] : undefined);

export const OUTSIDE = 'That path is outside the working folder.';

export function judge({ tool, kind, paths, urls = [] }: Action, { folders, secrets, tools, ports }: Rules): Verdict {
  const deny = (why: string): Verdict => ({ allow: false, why });
  const ask = (why: string): Verdict => ({ allow: false, why, ask: true });
  const files = paths.map((file) => real(file));
  if (files.some((file) => secrets.some((dir) => within(file, real(dir))))) return deny('That folder holds secrets the WebChat plugin keeps from the model.');
  if (files.some((file) => !folders.some((dir) => within(file, real(dir))))) return deny(OUTSIDE);
  if (kind === 'switch_mode') return deny('A harness does not change its own permission mode.');
  const browser = /^mcp__browser__(.*)$/.exec(tool ?? '')?.[1];
  if (browser !== undefined) {
    if (!ports || !BROWSER_TOOLS.includes(browser)) return deny('WebChat does not let a run use that browser tool.');
    return urls.every((url) => onRunPort(url, ports)) ? { allow: true } : deny('The browser opens only this run’s dev server.');
  }
  // A harness may prefix the name with its server's; Antigravity writes `mcp_webchat_`, whose server name only WebChat's own fits. An ACP agent writes the name itself, so only the whole name of a tool call counts.
  const own = toolName(tool);
  if (own && tools.includes(own) && (kind === 'other' || kind === 'think')) return { allow: true };
  if (kind === 'read' || kind === 'search') return paths.length ? { allow: true } : ask('I cannot tell what it reads.');
  if (kind === 'think' || kind === 'fetch') return { allow: true };
  if (kind === 'edit' || kind === 'delete' || kind === 'move') return paths.length ? { allow: true } : ask('I cannot tell which file it changes.');
  return ask(kind === 'execute' ? 'WebChat cannot check a shell command.' : 'WebChat knows no rule for this.');
}
