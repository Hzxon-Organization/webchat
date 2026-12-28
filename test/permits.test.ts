import assert from 'node:assert/strict';
import { beforeEach, describe, mock, test } from 'node:test';
import { permitHash, textHash } from '../shared/e2ee.ts';
import { ASK_WAIT_MS, LIMITS, type PermitDTO } from '../shared/types.ts';
import type { AgentClient, OpenedMessage } from '../agent/client.ts';
import type { Ask, Reply } from '../agent/harness.ts';
import { ApiError } from '../agent/api.ts';
import { IMAGE_WAIT_MS, Permits, SHOT } from '../agent/permits.ts';
import { IDLE_MS, Quiet, watchdog } from '../agent/runner.ts';
import { REQUEST_TTL_MS } from '../agent/runs.ts';

type Question = Extract<PermitDTO, { kind: 'question' }>;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('questions to the owner', () => {
  const CHAT = 7;
  const folder = '/work/app';
  const shell = (detail = 'npm test'): Ask => ({ tool: 'Bash', kind: 'execute', paths: [], detail });
  let sent: Array<{ chat: number; text: string; permit: PermitDTO; prompt?: object; run?: object; cid: string }>;
  let seenIds: Set<string>;
  let permits: Permits;
  let ids = 0;

  beforeEach(() => {
    sent = [];
    seenIds = new Set();
    const client = {
      send: async (chat: number, content: { text: string; permit: PermitDTO }) => {
        const cid = `cid-${++ids}`;
        sent.push({ chat, ...content, cid });
        return { clientId: cid };
      },
      remember: (id: string) => !seenIds.has(id) && !!seenIds.add(id),
    } as unknown as AgentClient;
    permits = new Permits(client, (m) => m.senderId === 1 && m.conversationId === CHAT && m.security === 'encrypted');
  });

  const turn = (session = 's-1') => permits.forTurn({ session, chat: CHAT, thread: { to: 'root-1' } });
  const questions = () => sent.filter((m) => m.permit?.kind === 'question');
  const settled = () => sent.filter((m) => m.permit?.kind === 'settled').map((m) => (m.permit as { outcome: string }).outcome);
  const answer = async (to: string, decision: 'once' | 'run' | 'deny', over: Partial<OpenedMessage> & { sentAt?: number; seen?: string; answers?: string[] } = {}) => {
    const question = sent.find((m) => m.cid === to)?.permit as Question | undefined;
    const permit: PermitDTO = { kind: 'answer', to, decision, seen: over.seen ?? (question ? await permitHash(question) : 'x'), sentAt: over.sentAt ?? Date.now(), ...(over.answers && { answers: over.answers }) };
    await permits.answer({ senderId: 1, conversationId: CHAT, security: 'encrypted', clientId: `a-${++ids}`, ...over, content: { text: 'answer', permit } } as OpenedMessage);
  };
  const open = async (_waiting: Promise<Reply>) => {
    const before = questions().length;
    for (let tries = 0; tries < 50 && questions().length === before; tries++) await sleep(5);
    return questions().at(-1)!.cid;
  };
  const last = () => questions().at(-1)!.cid;

  test('asks in the direct chat with what the harness gave, and the answer decides', async () => {
    const t = turn();
    const allowed = t.ask(shell());
    const to = await open(allowed);
    assert.equal(questions().length, 1);
    const question = questions()[0]!;
    assert.equal(question.chat, CHAT);
    assert.deepEqual({ ...question.permit, expires: 0 }, { kind: 'question', to: 'root-1', what: 'run', detail: 'npm test', expires: 0 });
    assert.ok(Math.abs((question.permit as Question).expires - (Date.now() + ASK_WAIT_MS)) < 5_000, 'it waits 7 days');
    assert.match(question.text, /^Your agent asks your permission to run a command:\nnpm test$/);
    await answer(to, 'once');
    assert.deepEqual(await allowed, { allow: true });
    assert.deepEqual(settled(), ['allowed']);
    const again = t.ask(shell());
    await open(again);
    assert.equal(questions().length, 2);
    await answer(last(), 'deny');
    assert.equal((await again).allow, false);
  });

  test('tracks which thread is waiting on the owner and notifies on transitions (R-41)', async () => {
    const changes: boolean[] = [];
    const client = {
      send: async (chat: number, content: { text: string; permit: PermitDTO }) => {
        const cid = `cid-${++ids}`;
        sent.push({ chat, ...content, cid });
        return { clientId: cid };
      },
      remember: (id: string) => !seenIds.has(id) && !!seenIds.add(id),
    } as unknown as AgentClient;
    const tracked = new Permits(client, (m) => m.senderId === 1 && m.conversationId === CHAT && m.security === 'encrypted', () => {
      changes.push(tracked.waiting('chat:root-1'));
    });
    const t1 = tracked.forTurn({ session: 's-1', chat: CHAT, thread: { to: 'root-1' } });
    const t2 = tracked.forTurn({ session: 's-2', chat: CHAT, thread: { request: 99 } });
    assert.equal(tracked.waiting('chat:root-1'), false);
    assert.equal(tracked.waiting('run:99'), false);

    const p1 = t1.ask(shell('echo 1'));
    const cid1 = await open(p1);
    assert.equal(tracked.waiting('chat:root-1'), true);
    assert.equal(tracked.waiting('run:99'), false);

    const p2 = t1.ask(shell('echo 2'));
    const cid2 = await open(p2);
    assert.equal(tracked.waiting('chat:root-1'), true);

    const answerTracked = async (to: string) => {
      const question = sent.find((m) => m.cid === to)?.permit as Question;
      await tracked.answer({
        senderId: 1,
        conversationId: CHAT,
        security: 'encrypted',
        clientId: `a-${++ids}`,
        content: { text: 'ok', permit: { kind: 'answer', to, decision: 'once', seen: await permitHash(question), sentAt: Date.now() } },
      } as OpenedMessage);
    };

    await answerTracked(cid1);
    assert.equal(tracked.waiting('chat:root-1'), true, 'still waiting on the second question');
    await answerTracked(cid2);
    assert.equal(tracked.waiting('chat:root-1'), false, 'no longer waiting once both are answered');
    await Promise.all([p1, p2]);

    const p3 = t2.ask(shell('echo 3'));
    await open(p3);
    assert.equal(tracked.waiting('run:99'), true);
    t2.done();
    assert.equal(tracked.waiting('run:99'), false, 'done clears waiting');
    await p3;
    assert.ok(changes.includes(true) && changes.at(-1) === false);
  });

  test('deny says no in fixed words, and stops that action, not the turn', async () => {
    const t = turn();
    const denied = t.ask(shell());
    const to = await open(denied);
    await answer(to, 'deny');
    assert.deepEqual(await denied, { allow: false, message: 'Your owner said no. Do not try it again: do something else, or stop.' });
    assert.deepEqual(settled(), ['denied']);
  });

  test('allow for this run covers exactly the same action, until the run ends or the agent restarts', async () => {
    const t = turn();
    const first = t.ask(shell('npm test'));
    await answer(await open(first), 'run');
    assert.deepEqual(await first, { allow: true });
    assert.deepEqual(settled(), ['allowedForRun']);
    assert.deepEqual(await t.ask(shell('npm test')), { allow: true }, 'the same action goes on with no message');
    assert.equal(questions().length, 1);
    for (const other of [shell('npm test -- --watch'), { ...shell('npm test'), tool: 'Edit' }, { ...shell('npm test'), kind: 'edit' as const, paths: [folder] }]) {
      const before = questions().length;
      void t.ask(other);
      await sleep(20);
      assert.equal(questions().length, before + 1, JSON.stringify(other));
    }
    const other = turn('s-2');
    void other.ask(shell('npm test'));
    await sleep(20);
    assert.equal(questions().length, 5, 'another run asks');
    permits.drop('s-1');
    void turn().ask(shell('npm test'));
    await sleep(20);
    assert.equal(questions().length, 6, 'a run that ended asks again');
    const grantedAgain = turn('s-3');
    const third = grantedAgain.ask(shell('ls'));
    await answer(await open(third), 'run');
    await third;
    permits.sweep(new Set());
    assert.equal(questions().length, 7);
    void grantedAgain.ask(shell('ls'));
    await sleep(20);
    assert.equal(questions().length, 7, 'a turn that runs keeps its grants');
    grantedAgain.done();
    permits.sweep(new Set());
    void turn('s-3').ask(shell('ls'));
    await sleep(20);
    assert.equal(questions().length, 8, 'a session nobody holds loses them');
  });

  test('an action the card cannot show whole asks each time, also after an allow for this run (K-375)', async () => {
    const t = turn();
    const unseen: Ask = { ...shell('send'), once: true };
    for (let n = 1; n <= 2; n++) {
      const asked = t.ask(unseen);
      await answer(await open(asked), 'run');
      assert.deepEqual(await asked, { allow: true });
      assert.equal(questions().length, n);
    }
    assert.deepEqual(settled(), ['allowed', 'allowed']);
    const whole = t.ask(shell('send'));
    await answer(await open(whole), 'run');
    void t.ask(unseen);
    assert.equal(questions().length, 4, 'nor does an allow for the same words cover it');
  });

  test('a question of the agent carries its choices, and an allow counts only with an answer to each, never as a grant (D-268)', async () => {
    const choices = [{ label: 'Tea', description: 'Hot' }, { label: 'Coffee', description: '' }];
    const drink: Ask = { tool: 'AskUserQuestion', kind: 'other', paths: [], detail: 'Drink: Tea or coffee?', questions: [{ header: 'Drink', question: 'Tea or coffee?', options: choices }, { header: 'With', question: 'With what?', options: choices, multi: true }] };
    const t = turn();
    const ask = async (decision: 'once' | 'run' | 'deny', answers?: string[]) => {
      const waiting = t.ask(drink);
      await answer(await open(waiting), decision, { answers });
      return waiting;
    };
    assert.deepEqual(await ask('once', ['Tea', 'Milk, sugar']), { allow: true, answers: ['Tea', 'Milk, sugar'] });
    assert.deepEqual({ ...questions()[0]!.permit, expires: 0 }, { kind: 'question', to: 'root-1', what: 'other', detail: drink.detail, questions: drink.questions, expires: 0 });
    assert.equal(questions()[0]!.text, 'Your agent asks you:\nDrink: Tea or coffee?');
    const unanswered = { allow: false, message: 'Your owner gave no answer here. Go on without it, or ask in your reply if you need it.' };
    assert.deepEqual(await ask('run'), unanswered, "an older page's Allow for this run");
    assert.deepEqual(await ask('once', ['Tea']), unanswered, 'one answer for two questions');
    assert.deepEqual(await ask('deny'), unanswered, 'a skip');
    assert.deepEqual(settled(), ['allowed', 'denied', 'denied', 'denied']);
    assert.equal(questions().length, 4, 'no grant answers the next one');
    void t.ask({ ...drink, detail: 'x'.repeat(4000) });
    await sleep(20);
    assert.equal(questions().length, 5, 'its choices need more room than a command');
    assert.equal((await t.ask({ ...drink, detail: 'x'.repeat(4001) })).allow, false);
  });

  test('a question WebChat cannot show leaves a line in the thread that says what was asked, waits for nobody, and counts for the run (R-132)', async () => {
    const line = (detail: string): Ask => ({ tool: 'ask_question', kind: 'other', paths: [], detail, unshown: true });
    const card = permits.forTurn({ session: 's-card', chat: CHAT, thread: { request: 9 } });
    const unanswered = { allow: false, message: 'Your owner gave no answer here. Go on without it, or ask in your reply if you need it.' };
    assert.deepEqual(await turn().ask(line('Which planet?\n- Mercury')), unanswered);
    assert.deepEqual(await card.ask(line('Which planet?\n- Mercury')), unanswered);
    const text = 'Your agent asked something WebChat cannot show, so it goes on without your answer:\n\nWhich planet?\n- Mercury';
    assert.deepEqual(sent.map(({ cid: _, ...m }) => m), [{ chat: CHAT, text, prompt: { kind: 'note', to: 'root-1' } }, { chat: CHAT, text, run: { kind: 'note', request: 9 } }]);
    await card.ask(line('x'.repeat(9_000)));
    assert.equal(sent.at(-1)!.text.length, LIMITS.messageLength);
    for (let n = 3; n <= 25; n++) await card.ask(line('Which planet?'));
    assert.equal(sent.length, 26);
    assert.match(((await card.ask(line('Which planet?'))) as { message: string }).message, /too many times/);
    assert.equal(sent.length, 26);
  });

  test('refuses a detail too long to read whole, and posts nothing', async () => {
    const refused = await turn().ask(shell('x'.repeat(1501)));
    assert.deepEqual(refused, { allow: false, message: 'That is too long for your owner to read whole. Do it in smaller steps.' });
    assert.deepEqual(sent, [], 'a refusal posts nothing');
  });

  test('posts a plan whole as notes, then asks a short question that stands for it', async () => {
    const plan = `# Plan\n\n${'- one more step of the plan\n'.repeat(300)}- the last step`;
    const asked: Ask = { tool: 'ExitPlanMode', kind: 'switch_mode', paths: [], detail: '', plan, auto: true };
    const t = turn();
    const denied = t.ask(asked);
    await answer(await open(denied), 'deny');
    assert.deepEqual(await denied, { allow: false, message: 'Your owner did not approve the plan. Do not carry it out: ask them what to change, and stop.' });
    const notes = sent.slice(0, sent.findIndex((m) => m.permit?.kind === 'question'));
    assert.ok(notes.length > 1, 'longer than a message');
    assert.equal(notes.map((m) => m.text).join(''), plan);
    assert.deepEqual(notes.map((m) => m.prompt), notes.map(() => ({ kind: 'note', to: 'root-1' })));
    const question = questions()[0]!.permit as Question;
    assert.equal(question.what, 'other');
    assert.equal(question.detail, `The plan is above. Allow lets your agent carry it out in Auto.\nPlan fingerprint ${(await textHash(plan)).slice(0, 12)}`);
    assert.equal(questions()[0]!.text, 'Your agent asks your permission to carry out its plan:\nThe plan is above. Allow lets your agent carry it out in Auto.', 'with no fingerprint to read');

    const other = t.ask({ ...asked, auto: false });
    await answer(await open(other), 'run');
    assert.match((questions()[1]!.permit as Question).detail, /^The plan is above\. Allow lets your agent carry it out\.\n/);
    assert.deepEqual(await other, { allow: true });
    const changed = t.ask({ ...asked, plan: 'Another plan' });
    await answer(await open(changed), 'once');
    assert.equal(questions().length, 3, 'a grant covers the same plan only');
    const widened = t.ask(asked);
    await answer(await open(widened), 'once');
    assert.equal(questions().length, 4, 'and a grant given with no Auto never covers Auto');

    const stopped = turn('s-stopped');
    const late = stopped.ask(asked);
    stopped.done();
    assert.equal((await late).allow, false);
    assert.equal(questions().length, 4, 'a turn stopped while its plan posts asks nothing');

    sent = [];
    const card = permits.forTurn({ session: 's-card', chat: CHAT, thread: { request: 9 } });
    void card.ask(asked);
    await sleep(20);
    const parts = sent.filter((m) => !m.permit);
    assert.deepEqual(parts.map((m) => m.run), parts.map((_, i) => ({ kind: 'note', request: 9, ...(i < parts.length - 1 && { more: true }) })), 'one note on the card’s thread');
    card.done();
  });

  test('asks at most 3 at once and 25 for a run, then says no', async () => {
    const t = turn();
    const waiting = [1, 2, 3].map((n) => t.ask(shell(`step ${n}`)));
    await sleep(20);
    assert.equal(questions().length, 3);
    assert.deepEqual(await t.ask(shell('step 4')), { allow: false, message: 'Your owner was asked too many times. Do not ask again: do something else, or stop.' });
    assert.equal(questions().length, 3);
    for (const { cid } of questions()) await answer(cid, 'once');
    await Promise.all(waiting);
    for (let n = 4; n <= 25; n++) {
      const next = t.ask(shell(`step ${n}`));
      await answer(await open(next), 'once');
      await next;
    }
    assert.equal(questions().length, 25);
    assert.equal((await t.ask(shell('step 26'))).allow, false, 'the 26th is refused');
    assert.equal(questions().length, 25);
  });

  test('counts a question before it goes, so asks that come at once send at most 3', async () => {
    const t = turn();
    const asks = [1, 2, 3, 4, 5].map((n) => t.ask(shell(`step ${n}`)));
    await sleep(20);
    assert.equal(questions().length, 3);
    for (const { cid } of questions()) await answer(cid, 'once');
    assert.deepEqual((await Promise.all(asks)).map((reply) => reply.allow), [true, true, true, false, false]);
  });

  test('counts an answer once, from the owner, in their chat, within 10 minutes, for the question they saw', async () => {
    const t = turn();
    const pending = t.ask(shell());
    const to = await open(pending);
    await answer(to, 'once', { senderId: 2 });
    await answer(to, 'once', { conversationId: 99 });
    await answer('nobody', 'once');
    await answer(to, 'once', { seen: 'not what the owner saw' });
    await answer(to, 'once', { security: 'plain' as never });
    assert.deepEqual(settled(), []);
    await answer(to, 'once', { sentAt: Date.now() - REQUEST_TTL_MS - 1000 });
    assert.deepEqual(settled(), ['stale']);
    await answer(to, 'once');
    assert.deepEqual(await pending, { allow: true });
    const replay = { senderId: 1, conversationId: CHAT, security: 'encrypted', clientId: 'a-replay', content: { text: 'x', permit: { kind: 'answer', to, decision: 'once', seen: 'x', sentAt: Date.now() } } } as OpenedMessage;
    await permits.answer(replay);
    await permits.answer({ ...replay, id: 1000 } as OpenedMessage);
    assert.deepEqual(settled(), ['stale', 'allowed']);
  });

  test('a question nobody answers fails its turn after 7 days, by the wall clock', async () => {
    const t = turn();
    const pending = t.ask(shell());
    pending.catch(() => undefined);
    await open(pending);
    await permits.expire(Date.now() + ASK_WAIT_MS - 60_000);
    assert.deepEqual(settled(), [], 'not yet');
    await permits.expire(Date.now() + ASK_WAIT_MS + 60_000);
    await assert.rejects(pending, /^Error: No answer came within 7 days\.$/);
    assert.deepEqual(settled(), ['expired']);
    await answer(last(), 'once');
    assert.deepEqual(settled(), ['expired'], 'a late answer changes nothing');
  });

  test('a turn that ends leaves nothing open, and says it stopped', async () => {
    const t = turn();
    const pending = t.ask(shell());
    await open(pending);
    t.done();
    assert.deepEqual(await pending, { allow: false, message: 'Your owner said no. Do not try it again: do something else, or stop.' });
    assert.deepEqual(settled(), ['stopped']);
    await permits.expire(Date.now() + ASK_WAIT_MS + 60_000);
    assert.deepEqual(settled(), ['stopped'], 'a stopped question never expires later');
    await answer(last(), 'once');
    assert.deepEqual(settled(), ['stopped'], 'nothing is left to answer');
  });

  test('a turn that ends while its question is on its way leaves nothing open either (R-132)', async () => {
    const t = turn();
    const late = t.ask(shell());
    t.done();
    assert.equal((await late).allow, false);
    assert.equal(questions().length, 1);
    assert.deepEqual(settled(), ['stopped']);
  });

  test('says how long it waited, with questions that overlap counted once', async () => {
    const quiet = new Quiet();
    assert.equal(quiet.ms, 0);
    const began = performance.now();
    const both = Promise.all([quiet.during(sleep(60)), quiet.during(sleep(120))]);
    await sleep(30);
    assert.ok(quiet.ms > 20, 'one still open counts');
    await both;
    const took = performance.now() - began;
    const waited = quiet.ms;
    assert.ok(waited >= 115 && waited <= took, `${waited} of ${took}`);
    await sleep(30);
    assert.equal(quiet.ms, waited);
  });

  test('a turn outlives a laptop that slept longer than a turn may stay silent (K-528)', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let stalled = 0;
    const dog = watchdog(IDLE_MS, new Quiet(), () => stalled++);
    const awake = (minutes: number) => {
      for (let i = 0; i < minutes; i++) t.mock.timers.tick(60_000);
    };
    awake(60);
    t.mock.timers.tick(9 * 60 * 60_000);
    awake(58);
    assert.equal(stalled, 0, 'nine hours asleep count as one minute');
    awake(1);
    assert.equal(stalled, 1, 'two hours awake and silent end it');
    dog.stop();
  });

  test('holds the turn\'s silence timer while a question waits, and starts it whole again after', async () => {
    const quiet = new Quiet();
    let stalled = 0;
    const dog = watchdog(50, quiet, () => stalled++);
    await sleep(80);
    assert.equal(stalled, 1, 'silence with no question is a stuck agent');
    stalled = 0;
    let release!: () => void;
    dog.arm();
    const waiting = quiet.during(new Promise<void>((resolve) => (release = resolve)));
    await sleep(120);
    assert.equal(stalled, 0, 'a held timer never fires');
    release();
    await waiting;
    await sleep(30);
    assert.equal(stalled, 0, 'it starts again for its whole time');
    await sleep(60);
    assert.equal(stalled, 1, 'and then fires');
    dog.stop();
  });
});

describe('images to the owner (R-046, R-129)', () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const permitsWith = (refuse?: ApiError, { elsewhere, upload }: { elsewhere?: boolean; upload?: Promise<void> } = {}) => {
    const sent: unknown[] = [];
    const client = {
      uploadFile: async () => {
        await upload;
        if (refuse) throw refuse;
        return { id: 'a'.repeat(22), key: 'b'.repeat(43) };
      },
      send: async (_chat: number, content: unknown) => (sent.push(content), { clientId: 'c' }),
    } as unknown as AgentClient;
    const permits = new Permits(client, () => false);
    const next = () => permits.forTurn({ session: 's', chat: 7, thread: { to: 'root-1' }, elsewhere });
    return { sent, permits, next, turn: next() };
  };

  test('sends at most 12 in a turn or a card run, in the question’s thread', async () => {
    const { sent, permits, next, turn } = permitsWith();
    const replies = [];
    for (let i = 0; i < 13; i++) replies.push(await turn.shot(png, `Shot ${i}`));
    assert.deepEqual(replies, [...Array(12).fill(SHOT.sent), SHOT.many]);
    assert.equal(sent.length, 12);
    assert.deepEqual((sent[0] as { prompt: unknown }).prompt, { kind: 'note', to: 'root-1' });
    assert.equal(await next().shot(png, 'A fix round'), SHOT.many);
    permits.drop('s');
    assert.equal(await next().shot(png, 'The next turn of a chat'), SHOT.sent);
  });

  test('answers before Hermes ends the call, and an image that is late still goes once, or its owner reads that it did not (R-129)', async () => {
    for (const refuse of [undefined, new ApiError(500, 'raw failure')]) {
      mock.timers.enable({ apis: ['setTimeout'] });
      let finish!: () => void;
      const { sent, turn } = permitsWith(refuse, { upload: new Promise((resolve) => (finish = resolve)) });
      const reply = turn.shot(png, 'Desktop');
      mock.timers.tick(IMAGE_WAIT_MS);
      assert.equal(await reply, SHOT.slow);
      assert.equal(sent.length, 0);
      mock.timers.reset();
      turn.done();
      finish();
      await sleep(0);
      assert.deepEqual(sent.map((m) => (m as { text: string }).text), [refuse ? 'An image did not reach you: Desktop' : '📷 Desktop']);
    }
    assert.ok(IMAGE_WAIT_MS < 30_000);
  });

  test('sends nothing in a turn that answers outside the owner’s own chat (R-129)', async () => {
    const { sent, turn } = permitsWith(undefined, { elsewhere: true });
    assert.equal(await turn.shot(png, 'Desktop'), SHOT.ended);
    assert.equal(sent.length, 0);
  });

  test('tells the model a fixed sentence for each refusal of the server, and sends nothing', async () => {
    const cases: Array<[ApiError, string]> = [
      [new ApiError(404, 'This server keeps no files.', 'files_off'), SHOT.off],
      ...['own_upload_limit', 'own_storage_full', 'upload_limit', 'storage_full'].map((code): [ApiError, string] => [new ApiError(429, `raw ${code}`, code), SHOT.full]),
      [new ApiError(429, 'Slow down a little.'), SHOT.busy],
      [new ApiError(500, 'raw failure'), SHOT.failed],
    ];
    for (const [error, sentence] of cases) {
      const { sent, turn } = permitsWith(error);
      assert.equal(await turn.shot(png, 'Desktop'), sentence, error.message);
      assert.equal(sent.length, 0);
    }
  });

  test('sends nothing once the turn is done', async () => {
    const { sent, turn } = permitsWith();
    turn.done();
    assert.equal(await turn.shot(png, 'Late'), SHOT.ended);
    assert.equal(sent.length, 0);
  });
});
