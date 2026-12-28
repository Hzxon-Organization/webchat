import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { claudeHarness, claudeSettings, pathDirs, restrictedSettings, sandboxProblem } from '../agent/claude.ts';
import pkg from '../package.json' with { type: 'json' };
import { AgentClient } from '../agent/client.ts';
import { LocalBench } from '../agent/bench.ts';
import { Plugin } from '../agent/plugin.ts';
import { freeLock } from '../agent/pluginFiles.ts';
import { Quiet } from '../agent/runner.ts';
import { callRoom, Room, type Handlers, type RoomStatus } from '../agent/room.ts';
import { agentSocket, disabledInLoginItems, doctor, linksFrom, ROOM_GONE, setup, status, uninstall } from '../agent/setup.ts';
import { harnessFinder, supported, supportedList } from '../agent/harnesses.ts';
import { versionAtLeast, type Ask, type Reply } from '../agent/harness.ts';
import { newPairingCode } from '../shared/e2ee.ts';
import { FAKE_CLAUDE, FAKE_CODEX } from './fakes.ts';
import { sh, FAKE_GH, withEnv, setEnv, approve, fakeLaptop, waitFor } from './agentHelpers.ts';
import type { World } from './agentHelpers.ts';
import { testLayout } from './fakeRoom.ts';

export default function setupTests(w: World) {
  test('sets an agent up with one command as its owner, with no password and nothing as root: pairs it, installs its login services, replaces them on a second run, and removes them (D-166)', { timeout: 30_000 }, async () => {
    const dir = await fs.mkdtemp(path.join(w.home, 'setup-'));
    const { bin, laptopHome, agentHome, log, restore, program, layout, room, unitFile } = await fakeLaptop(dir);
    const said: string[] = [];
    const print = console.log;
    console.log = (...words: unknown[]) => void said.push(words.join(' '));
    const asked: string[] = [];
    const options = { home: agentHome, program, layout, ask: async (question: string) => (asked.push(question), 'y') };
    const commands = async () => (await fs.readFile(log, 'utf8')).trim().split('\n');
    const agent = new Room({ version: pkg.version });
    const online = { text: 'Taking cards.', paired: true, asleep: false };
    let answer = online;
    const saysWhyOnce = async () => {
      said.length = 0;
      answer = { ...online, text: 'Why it stopped.', paired: false };
      await status(agentHome, layout);
      answer = online;
      assert.equal(said.filter((line) => line.includes('Why it stopped.')).length, 1, said.join('\n'));
    };
    await agent.listen(agentSocket(agentHome), { status: async () => answer, working: async () => [] } as unknown as Handlers);
    const installed = path.join(agentHome, 'bin', 'webchat-agent');
    const updaterFile = process.platform === 'darwin' ? path.join(laptopHome, 'Library/LaunchAgents/webchat-agent-update.plist') : path.join(laptopHome, '.config/systemd/user/webchat-agent-update.timer');
    try {
      await saysWhyOnce();
      const code = newPairingCode();
      process.env.WEBCHAT_PAIRING = `${w.baseUrl}#${code}`;
      const [paired] = await Promise.all([approve(w.alice, code, 'Laptop'), setup(undefined, options)]);
      assert.equal(process.env.WEBCHAT_PAIRING, undefined, 'no harness inherits the code');
      assert.match(asked[0]!, /pair with .* you approve the agent in WebChat[\s\S]*login service[\s\S]*asks for no password and changes no security setting/);
      assert.match(asked[0]!, /\[x\] Claude Code 2\.1\.300, signed in\n {2}\[x\] Codex 0\.58\.0, signed in/, 'both are ticked: found and signed in');
      assert.ok(said.some((line) => /^ {2}ok {2,}GitHub CLI: signed in as alice, which the agent works as$/.test(line)), said.join('\n'));
      assert.ok(said.includes('Paired with Alice.'));
      const saved = JSON.parse(await fs.readFile(path.join(agentHome, 'laptop', 'account.json'), 'utf8')) as { userId: number; owner: number; picked: string[] };
      assert.deepEqual([saved.userId, saved.owner, saved.picked], [paired.id, w.alice.id, ['Claude Code', 'Codex']]);
      assert.equal((await fs.stat(agentHome)).mode & 0o777, 0o700);
      assert.equal(await fs.readFile(installed, 'utf8'), 'the program');
      const unit = await fs.readFile(unitFile, 'utf8');
      assert.ok(unit.includes(installed) && unit.includes(bin) && /\brun\b/.test(unit), unit);
      assert.match(await fs.readFile(updaterFile, 'utf8'), process.platform === 'darwin' ? /<string>update<\/string>[\s\S]*StartInterval/ : /OnCalendar/);
      assert.equal(await fs.readlink(path.join(laptopHome, '.local', 'bin', 'webchat-agent')), installed);
      const first = await commands();
      assert.ok(first.some((line) => (process.platform === 'darwin' ? line.startsWith(`launchctl bootstrap gui/${process.getuid!()} ${unitFile}`) : line === 'systemctl --user restart webchat-agent')), first.join('\n'));
      assert.deepEqual(first.filter((line) => /^sudo|system\/|^systemctl (?!--user)/.test(line)), []);
      assert.deepEqual([room.log.length, existsSync(layout.data), existsSync(layout.programDir)], [0, false, false]);

      said.length = 0;
      await setup(undefined, options);
      assert.equal(asked.length, 2);
      assert.doesNotMatch(asked[1]!, /pair with|to link/);
      assert.ok(!said.includes('Approve the agent in WebChat, in the window that shows the code.'));
      assert.ok((await commands()).length > first.length);
      await saysWhyOnce();
      said.length = 0;
      await status(agentHome, layout);
      assert.deepEqual(said.slice(0, 1).concat(said.slice(-1)), ['Agent: running, and paired', 'Taking cards.']);

      const gone = { layout, root: room.root, read: room.read };
      await assert.rejects(uninstall(agentHome, async () => false, gone), /Nothing was removed/);
      assert.equal(existsSync(unitFile), true);
      const worktrees = path.join(agentHome, 'worktrees');
      await fs.mkdir(worktrees);
      await uninstall(agentHome, async () => true, gone);
      assert.ok(existsSync(worktrees) && said.some((line) => line.includes('worked in stay too') && line.includes('worktrees')), 'it says which work it leaves (K-512)');
      assert.deepEqual([unitFile, updaterFile, installed, path.join(agentHome, 'laptop'), path.join(laptopHome, '.local', 'bin', 'webchat-agent')].map((file) => existsSync(file)), [false, false, false, false, false]);
      assert.deepEqual([room.log.length, (await commands()).filter((line) => line.startsWith('sudo'))], [0, []]);
    } finally {
      agent.close();
      console.log = print;
      restore();
    }
  });

  test('on a laptop with the locked room, setup changes nothing and says to uninstall, status says the same, and uninstall removes the room (D-166)', { timeout: 30_000 }, async () => {
    const dir = await fs.mkdtemp(path.join(w.home, 'room-'));
    const { agentHome, log, restore, program, layout, room } = await fakeLaptop(dir);
    const said: string[] = [];
    const print = console.log;
    console.log = (...words: unknown[]) => void said.push(words.join(' '));
    try {
      await fs.mkdir(layout.programDir, { recursive: true });
      room.system.made = true;
      let asked = 0;
      await assert.rejects(setup(`${w.baseUrl}#${newPairingCode()}`, { home: agentHome, program, layout, ask: async () => (asked++, 'y') }), (error: Error) => error.message === `${ROOM_GONE} Nothing was changed.`);
      assert.deepEqual([asked, existsSync(log), existsSync(agentHome)], [0, false, false]);
      await status(agentHome, layout);
      assert.deepEqual(said, [ROOM_GONE]);
      await uninstall(agentHome, async () => true, { layout, root: room.root, read: room.read });
      assert.ok(room.log.some((cmd) => cmd.argv[0] === 'rm' && cmd.argv.includes(layout.programDir)), 'the room’s own plan ran');
      assert.deepEqual([existsSync(layout.programDir), room.system.made], [false, false]);
    } finally {
      console.log = print;
      restore();
    }
  });

  test('`run` is the whole agent in one process: it takes its account, and serves status, sleep and wake on its socket in the owner’s folder (D-166)', { timeout: 30_000 }, async () => {
    const dir = await fs.mkdtemp(path.join(w.home, 'run-'));
    const agentHome = path.join(dir, '.webchat');
    const code = newPairingCode();
    await Promise.all([approve(w.alice, code, 'Laptop'), AgentClient.pair(path.join(agentHome, 'laptop', 'account.json'), w.baseUrl, code)]);
    const env = { ...process.env, HOME: dir, WEBCHAT_AGENT_HOME: agentHome, PATH: [path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter) };
    const child = spawn(process.execPath, ['--import', 'tsx', 'agent/index.ts', 'run'], { env, stdio: 'ignore' });
    const ended = new Promise((resolve) => child.once('close', resolve));
    const socket = agentSocket(agentHome);
    const said = () => callRoom<RoomStatus>(socket, 'status', {}, pkg.version).catch(() => undefined);
    const command = async (name: string) => (await sh(process.execPath, ['--import', 'tsx', 'agent/index.ts', name], { env })).stdout.trim();
    try {
      await waitFor('it takes its account, with its runner beside it', async () => !!(await said())?.paired);
      assert.equal(socket, path.join(agentHome, 'keyholder.sock'));
      assert.equal((await said())?.runner, true);
      assert.match(await command('sleep'), /goes to sleep/);
      assert.equal((await said())?.asleep, true);
      await command('wake');
      await waitFor('it wakes', async () => (await said())?.asleep === false);
    } finally {
      child.kill();
      await ended;
    }
  });

  test('finds the supported harnesses on the PATH and in the usual folders, and names each row for doctor', { timeout: 30_000 }, async () => {
    const dir = await fs.mkdtemp(path.join(w.home, 'finder-'));
    const [bin, userHome, agentHome] = ['bin', 'home', 'home/.webchat'].map((name) => path.join(dir, name));
    await fs.mkdir(bin);
    await fs.mkdir(path.join(userHome, '.local', 'bin'), { recursive: true });
    const fake = (where: string, name: string, body: string) => fs.writeFile(path.join(where, name), body, { mode: 0o755 });
    await fake(bin, 'claude', FAKE_CLAUDE);
    await fake(bin, 'shell', `#!/bin/sh\nprintf '%s%s%s' __webchat_path__ "$PATH" __webchat_path__\n`);
    await fake(bin, 'id', '#!/bin/sh\necho admin sudo\n');
    await fake(bin, 'gh', FAKE_GH);
    await fs.writeFile(path.join(dir, 'gh.json'), JSON.stringify({ pulls: [] }));
    await fs.mkdir(path.join(dir, 'tools'));
    await fs.symlink(process.execPath, path.join(dir, 'tools', 'node'));
    const restore = setEnv({ HOME: userHome, SHELL: path.join(bin, 'shell'), PATH: ['relative-bin', bin, path.join(dir, 'tools'), '/usr/bin', '/bin'].join(path.delimiter), FAKE_GH_STATE: path.join(dir, 'gh.json') });
    const print = console.log;
    const said: string[] = [];
    try {
      assert.deepEqual(pathDirs().slice(0, 1), [bin], 'a relative PATH entry is no place to look: the model writes the worktree');
      const find = harnessFinder({ dataDir: agentHome });
      const where = async () => Promise.all((await find()).map(async (h) => (await h.found()).path));
      const [claude, codex] = await find();
      assert.deepEqual(await where(), [path.join(bin, 'claude'), undefined, undefined, undefined], 'Codex, Hermes and Antigravity are not found, and still listed');
      assert.equal(await codex!.refusal(), 'I cannot find Codex on this machine.');
      await fake(path.join(userHome, '.local', 'bin'), 'codex', FAKE_CODEX);
      assert.deepEqual(await where(), [path.join(bin, 'claude'), path.join(userHome, '.local', 'bin', 'codex'), undefined, undefined]);
      assert.equal((await find())[0], claude, 'an unchanged program keeps its adapter');
      await fs.utimes(path.join(bin, 'claude'), new Date(), new Date(Date.now() + 5000));
      assert.notEqual((await find())[0], claude, 'an updated one gets a new adapter');
      assert.deepEqual([supported('Claude Code')?.id, supported('CODEX')?.id, supported('hermes')?.id, supported('gemini')], ['claude', 'codex', 'hermes', undefined]);
      assert.equal(supportedList(), 'claude (Claude Code), codex (Codex), hermes (Hermes), antigravity (Antigravity)');
      await assert.rejects(sh(process.execPath, ['--import', 'tsx', 'agent/index.ts', 'link', 'gemini']), (error: { code: number; stderr: string }) => error.code === 1 && /^'gemini' is not a harness WebChat supports\. Supported: claude \(Claude Code\), codex \(Codex\), hermes \(Hermes\), antigravity \(Antigravity\)\./.test(error.stderr));

      assert.equal(await claudeHarness(path.join(bin, 'claude'), agentHome).refusal(), undefined);
      await withEnv({ FAKE_CLAUDE_VERSION: '2.1.258' }, async () => assert.equal(await claudeHarness(path.join(bin, 'claude'), agentHome).refusal(), 'Claude Code 2.1.258 is older than 2.1.259, which I need. Update it.'));
      for (const [found, min, ok] of [['2.1.259', '2.1.259', true], ['2.1.260', '2.1.259', true], ['2.2.0', '2.1.259', true], ['3', '2.1.259', true], ['2.1.258', '2.1.259', false], ['2.0.999', '2.1.259', false], ['2.1.259-beta', '2.1.259', true], ['dev', '2.1.259', true], [undefined, '2.1.259', true]] as const) {
        assert.equal(versionAtLeast(found, min), ok, `${found} against ${min}`);
      }

      console.log = (...words: unknown[]) => void said.push(words.join(' '));
      const noRoom = testLayout(path.join(dir, 'no-room'));
      const doctorSays = async (linked: string[], env: Record<string, string> = {}) => {
        await fs.mkdir(path.join(agentHome, 'laptop', 'laptop'), { recursive: true });
        await fs.writeFile(path.join(agentHome, 'laptop', 'laptop', 'setup.json'), JSON.stringify({ choice: { claudeMd: false, skills: [], noAttribution: false, linked } }));
        said.length = 0;
        await withEnv(env, () => doctor(agentHome, noRoom));
        process.exitCode = 0;
        return said.filter((line) => /^ {2}\w+ {2,}(Claude Code|Codex)/.test(line)).map((line) => line.replace(/^ {2}\w+ {2,}/, ''));
      };
      assert.deepEqual(await doctorSays(['Claude Code', 'Codex']), ['Claude Code 2.1.300, signed in: linked.', 'Codex 0.58.0, signed in: linked.']);
      assert.deepEqual(await doctorSays(['Claude Code']), ['Claude Code 2.1.300, signed in: linked.', 'Codex 0.58.0, signed in: found, not linked.']);
      assert.deepEqual((await doctorSays(['Codex'], { FAKE_CODEX_SIGNED_OUT: '1' }))[1], 'Codex 0.58.0: linked, needs attention.');
      assert.deepEqual((await doctorSays(['Claude Code'], { FAKE_CLAUDE_VERSION: '2.1.0' }))[0], 'Claude Code 2.1.0, signed in: linked, needs attention.');
      await fs.rm(path.join(userHome, '.local', 'bin', 'codex'));
      assert.deepEqual(await doctorSays(['Codex']), ['Claude Code 2.1.300, signed in: found, not linked.', 'Codex: linked, needs attention.']);
      assert.deepEqual(await doctorSays([]), ['Claude Code 2.1.300, signed in: found, not linked.', 'Codex: not installed.']);
      await fs.writeFile(path.join(agentHome, 'laptop', 'account.json'), JSON.stringify({ server: w.baseUrl }));
      said.length = 0;
      await doctor(agentHome, noRoom);
      process.exitCode = 0;
      assert.ok(said.some((line) => line.includes(`Network: ${w.baseUrl} answers`)), said.join('\n'));
    } finally {
      console.log = print;
      restore();
    }
  });

  test('doctor asks each harness for its version and sign-in only: it lists no models and writes no list (D-184, D-199)', { timeout: 30_000 }, async () => {
    const dir = await fs.mkdtemp(path.join(w.home, 'doctor-'));
    const { bin, agentHome, log, restore, layout } = await fakeLaptop(dir);
    const print = console.log;
    const said: string[] = [];
    try {
      const agy = `#!/bin/sh
if [ "$1" = --version ]; then echo 1.6.2; exit; fi
read -r _; echo '{"id":1,"result":{"protocolVersion":1}}'
read -r _; echo '{"id":2,"result":{"sessionId":"s","configOptions":[{"id":"model","category":"model","currentValue":"gemini-4","options":[{"value":"gemini-4"}]}]}}'
read -r _
`;
      for (const [name, body] of [['claude', FAKE_CLAUDE], ['codex', FAKE_CODEX], ['agy', agy]] as const) {
        await fs.writeFile(path.join(dir, name), body, { mode: 0o755 });
        await fs.writeFile(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${log}"\nexec "${path.join(dir, name)}" "$@"\n`, { mode: 0o755 });
      }
      const asked = async () => (await fs.readFile(log, 'utf8')).split('\n').filter((line) => /^(claude|codex|agy) /.test(line)).sort();
      const list = (folder: string) => existsSync(path.join(agentHome, folder, 'acp-antigravity-options.json'));

      console.log = (...words: unknown[]) => void said.push(words.join(' '));
      await doctor(agentHome, layout);
      process.exitCode = 0;
      const calls = ['agy --version', 'claude --version', 'claude auth status', 'codex --version', 'codex login status'];
      assert.deepEqual(await asked(), calls);
      assert.equal(list('laptop'), false);
      const rows = said.filter((line) => /^ {2}\w+ {2,}(Claude Code|Codex|Antigravity)/.test(line)).map((line) => line.trim().replace(/ {2,}/, ' '));
      assert.deepEqual(rows, ['ok Claude Code 2.1.300, signed in: found, not linked.', 'ok Codex 0.58.0, signed in: found, not linked.', 'ok Antigravity 1.6.2: found, not linked.']);

      await fs.writeFile(log, '');
      await Promise.all((await harnessFinder({ dataDir: path.join(agentHome, 'runner') })()).map((h) => h.found()));
      const listings = (await asked()).filter((line) => !calls.includes(line)).map((line) => line.split(' ')[0]);
      assert.deepEqual(listings, ['agy', 'claude', 'codex'], "the agent's own look still lists each one's models");
      assert.equal(list('runner'), true);
    } finally {
      console.log = print;
      restore();
    }
  });

  test('tells a service macOS turned off under Login Items from one stopped by hand, from `sfltool dumpbtm`', () => {
    const item = (plist: string, disposition: string) => `  UUID: 1\n  Name: webchat-agent\n  Disposition: [${disposition}, allowed, not notified] (0x2)\n  URL: ${plist}\n`;
    const dump = item('/Library/LaunchDaemons/com.webchat.keyholder.plist', 'disabled') + item('/Library/LaunchDaemons/com.webchat.updater.plist', 'enabled');
    assert.equal(disabledInLoginItems(dump, '/Library/LaunchDaemons/com.webchat.keyholder.plist'), true);
    assert.equal(disabledInLoginItems(dump, '/Library/LaunchDaemons/com.webchat.updater.plist'), false);
    assert.equal(disabledInLoginItems(dump, '/Library/LaunchDaemons/com.webchat.keyholder'), false, 'only the whole path');
    assert.equal(disabledInLoginItems('', '/Library/LaunchDaemons/com.webchat.keyholder.plist'), false, 'no dump, as on Linux');
  });

  test('reads setup\'s answer: yes takes the ticked harnesses, names take exactly those, and anything else stops it', () => {
    const found = [
      { id: 'claude', name: 'Claude Code', command: 'claude', program: '/bin/claude', signedIn: true },
      { id: 'codex', name: 'Codex', command: 'codex', program: '/bin/codex' },
    ];
    const names = (answer: string) => linksFrom(answer, found)?.map((f) => f.name);
    assert.deepEqual([names('y'), names('Yes'), names('none'), names('codex'), names('claude-code, codex'), names('codex codex')], [['Claude Code'], ['Claude Code'], [], ['Codex'], ['Claude Code', 'Codex'], ['Codex']]);
    assert.deepEqual([names(''), names('n'), names('hermes'), names('claude hermes')], [undefined, undefined, undefined, undefined]);
  });

  test('warns when a managed setting would let the shell read the secrets (R-030)', async () => {
    const dir = await fs.mkdtemp(path.join(w.home, 'sandbox-'));
    const data = path.join(dir, 'data');
    const project = path.join(dir, 'app');
    await fs.mkdir(path.join(project, '.claude'), { recursive: true });
    await fs.mkdir(data);
    await fs.writeFile(path.join(project, '.claude', 'settings.json'), JSON.stringify({ sandbox: { filesystem: { allowRead: [data] } } }));
    const file = path.join(dir, 'claude.json');
    await fs.writeFile(file, JSON.stringify(claudeSettings({ secrets: [data], npmCache: path.join(dir, 'npm'), env: {} })));
    assert.equal(await sandboxProblem(project, [data], restrictedSettings(file)), undefined);
    assert.match((await sandboxProblem(project, [data, path.join(project, 'keys')], restrictedSettings(file))) ?? '', /could read/, 'a folder in the project the file leaves out');
    const off = path.join(dir, 'off.json');
    await fs.writeFile(off, '{}');
    assert.match((await sandboxProblem(project, [data], restrictedSettings(off))) ?? '', /turn its sandbox off/);
    const unsafe = path.join(dir, 'unsafe.json');
    await fs.writeFile(unsafe, JSON.stringify({ sandbox: { failIfUnavailable: false } }));
    assert.match((await sandboxProblem(project, [data], [[unsafe, dir], [file, dir]])) ?? '', /unsandboxed/);
    const managed = path.join(dir, 'managed.json');
    await fs.writeFile(managed, JSON.stringify({ sandbox: { filesystem: { allowRead: [path.join(data, 'keys')] } } }));
    assert.match((await sandboxProblem(project, [path.join(data, 'keys')], [[managed, dir], [file, dir]])) ?? '', /could read/, 'a narrower allow wins');
    for (const sandbox of [{ allowUnsandboxedCommands: true }, { excludedCommands: ['docker'] }]) {
      await fs.writeFile(managed, JSON.stringify({ sandbox }));
      assert.match((await sandboxProblem(project, [data], [[managed, dir], [file, dir]])) ?? '', /outside its sandbox/);
    }
    const env = { GH_TOKEN: 'x', DATABASE_URL: 'postgres://me:pw@db/app', SSH_AUTH_SOCK: '/tmp/agent', MY_VAR: 'ghp_abc', PATH: '/bin', HOME: '/home/me' };
    const denied = claudeSettings({ secrets: [], npmCache: '', env }).sandbox.credentials.envVars.map((v) => v.name);
    assert.deepEqual(denied, ['GH_TOKEN', 'DATABASE_URL', 'SSH_AUTH_SOCK', 'MY_VAR']);
  });

  test('starts with a claude.json that a crash left empty or cut short, and writes it anew (K-153)', async () => {
    const dataDir = path.join(w.home, 'torn');
    const file = path.join(dataDir, 'laptop', 'claude.json');
    const start = (code: string) => new Plugin({ harnesses: [claudeHarness('', dataDir)], cloneRoot: path.join(w.home, 'WebChat'), dataDir, code }).start();
    const code = newPairingCode();
    const [paired] = await Promise.all([start(`${w.baseUrl}#${code}`), approve(w.alice, code, 'Torn')]);
    assert.equal(paired, true);
    const whole = await fs.readFile(file, 'utf8');
    for (const torn of ['', whole.slice(0, 100)]) {
      await fs.writeFile(file, torn);
      freeLock(path.join(dataDir, 'watch.lock'));
      assert.equal(await start(''), true, `it starts with ${torn.length} bytes of it`);
      assert.equal(await fs.readFile(file, 'utf8'), whole);
    }
  });

  test('replaces claude.json whole, and never takes one that does not parse for a sandbox: the owner is asked for each command (K-153)', async () => {
    const dir = await fs.mkdtemp(path.join(w.home, 'broken-'));
    const [program, file, old, managed] = ['claude', 'laptop/claude.json', 'old.json', 'managed.json'].map((name) => path.join(dir, name)) as [string, string, string, string];
    await fs.writeFile(program, FAKE_CLAUDE, { mode: 0o755 });
    const restore = setEnv({ FAKE_CLAUDE_LOG: path.join(dir, 'log'), FAKE_CLAUDE_ASKED: path.join(dir, 'asked'), FAKE_CLAUDE_ASK: JSON.stringify([{ tool_name: 'Bash', input: { command: 'npm test' } }]), FAKE_CLAUDE_COMMIT: '0', FAKE_CLAUDE_ANSWER: '{"reply":"ok"}' });
    const harness = claudeHarness(program, dir);
    const bench = new LocalBench([harness], undefined, dir);
    const setup = { claudeMd: false, skills: [], noAttribution: false };
    const schema = { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] };
    const askedIn = async (session: string) => {
      const asked: Array<[command: string, settings: string]> = [];
      const ask = async ({ detail }: Ask): Promise<Reply> => (asked.push([detail, await fs.readFile(file, 'utf8')]), { allow: true });
      const { answer } = await bench.turn({ harness: harness.name, cwd: dir, session, resume: false, message: 'Go', schema, schemas: [schema], setup }, { signal: new AbortController().signal, permit: () => ({ ask, quiet: new Quiet(), done: () => undefined }) });
      assert.deepEqual(answer, { reply: 'ok' });
      return asked;
    };
    try {
      await bench.apply(setup);
      const whole = await fs.readFile(file, 'utf8');
      await fs.link(file, old);
      await bench.apply({ ...setup, noAttribution: true });
      assert.notEqual(await fs.readFile(file, 'utf8'), whole);
      assert.equal(await fs.readFile(old, 'utf8'), whole, 'a new file takes its place, so a kill during the write leaves one of the two');
      await bench.apply(setup);
      assert.equal(await harness.warning!(), undefined);
      assert.deepEqual(await askedIn('s-whole'), [], 'the sandbox holds the command');

      for (const [i, torn] of ['', whole.slice(0, 100)].entries()) {
        await fs.writeFile(file, torn);
        assert.match((await harness.warning!()) ?? '', /claude\.json is not valid JSON/);
        assert.deepEqual(await askedIn(`s-torn-${i}`), [['npm test', whole]], 'the owner is asked, and Claude Code runs with the whole file');
        await fs.writeFile(managed, torn);
        assert.match((await sandboxProblem(dir, [], [[managed, dir], [file, dir]])) ?? '', /managed\.json is not valid JSON/);
      }
    } finally {
      restore();
      await bench.end();
    }
  });
}
