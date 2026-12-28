import { useEffect, useMemo, useState } from 'react';
import {
  GROUPS,
  HARNESS_ROW_WORDS,
  HARNESS_WARNING,
  harnessRow,
  setupWords,
  takesAsks,
  type HarnessRow,
  type HarnessState,
  type SetupChoice,
  type UserDTO,
} from '../../../shared/types';
import { blockedBy, ownAgents, useAgentChat, WAKE } from '../agents';
import { askSetup } from '../chat';
import { useAppState } from '../store';
import { Banner } from '../ui/Banner';
import { Dialog } from '../ui/Dialog';
import { CheckItem, List } from '../ui/List';
import { Select } from '../ui/Select';
import { Switch } from '../ui/Switch';
import { AgentAsks } from './AgentAsks';
import { HarnessLogo, modelName } from './HarnessPicker';
import { UsageIcon } from './icons';
import { UsagePane } from './UsagePane';
import styles from './Agents.module.css';

const ANSWER_MS = 60_000;
const USAGE = 'usage';

const sorted = (list: string[] = []) => [...list].sort().join();
const flip = (list: string[], item: string) => (list.includes(item) ? list.filter((i) => i !== item) : [...list, item]);
const hiddenKey = (hidden: SetupChoice['hiddenModels'] = {}) =>
  JSON.stringify(
    Object.entries(hidden)
      .filter(([, list]) => list.length > 0)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, list]) => [name, [...list].sort()]),
  );
function toggleHidden(hidden: SetupChoice['hiddenModels'], harness: string, model: string, models: string[], show: boolean) {
  const current = hidden?.[harness] ?? [];
  const next = show ? current.filter((m) => m !== model) : [...new Set([...current, model])];
  if (!show && models.every((m) => next.includes(m))) return hidden;
  const rest = Object.fromEntries(Object.entries(hidden ?? {}).filter(([name]) => name !== harness));
  const updated = next.length ? { ...rest, [harness]: next } : rest;
  return Object.keys(updated).length ? updated : undefined;
}
const same = (a: SetupChoice, b: SetupChoice) =>
  a.claudeMd === b.claudeMd &&
  a.noAttribution === b.noAttribution &&
  !a.noTalk === !b.noTalk &&
  !a.groupOwn === !b.groupOwn &&
  sorted(a.skills) === sorted(b.skills) &&
  sorted(a.off) === sorted(b.off) &&
  sorted(a.own) === sorted(b.own) &&
  hiddenKey(a.hiddenModels) === hiddenKey(b.hiddenModels) &&
  (a.linked ?? []).join() === (b.linked ?? []).join();

const OLD_PLUGIN: HarnessState = {
  name: 'Claude Code',
  instructions: '~/.claude/CLAUDE.md',
  skills: '~/.claude/skills',
  knobs: ['claudeMd', 'skills', 'noAttribution'],
};

export function AgentSetup({ usage, onClose }: { usage?: boolean; onClose: () => void }) {
  const users = useAppState((s) => s.users);
  const meId = useAppState((s) => s.me?.id);
  const agents = useMemo(() => ownAgents(users, meId), [users, meId]);
  const [picked, setPicked] = useState(agents[0]?.id);
  const agent = agents.find((a) => a.id === picked) ?? agents[0];
  const [sel, setSel] = useState(usage ? USAGE : '');
  return (
    <Dialog title="Agent settings" onClose={onClose} width={900} maxHeight="min(680px, 90dvh)" phoneFullscreen flush>
      {agents.length > 1 && (
        <div className="setup-agent">
          <Select
            label="Agent"
            isLabelHidden
            value={String(agent?.id)}
            onChange={(v) => setPicked(Number(v))}
            options={agents.map((a) => ({ value: String(a.id), label: a.displayName }))}
          />
        </div>
      )}
      {agent && <SetupForm key={agent.id} agent={agent} sel={sel} setSel={setSel} />}
    </Dialog>
  );
}

function SetupForm({ agent, sel, setSel }: { agent: UserDTO; sel: string; setSel: (sel: string) => void }) {
  const chat = useAgentChat(agent);
  const messages = useAppState((s) => (chat ? s.messages[chat.id] : undefined));
  const [asks, setAsks] = useState<string[]>([]);
  const answer =
    messages?.findLast((m) => m.senderId === agent.id && asks.includes(m.setupState?.to ?? ''))?.setupState ??
    undefined;
  const waiting = asks.length > 0 && answer?.to !== asks.at(-1);
  const [saving, setSaving] = useState(false);
  const [edit, setEdit] = useState<SetupChoice>();
  const [late, setLate] = useState(false);
  const blocked = blockedBy(agent, true);

  async function ask(choice?: SetupChoice) {
    setSaving(!!choice);
    const id = await askSetup(agent.id, choice);
    setAsks((ids) => [...ids, id]);
  }
  useEffect(() => {
    if (!blocked && !asks.length) void ask();
  }, [blocked]);
  useEffect(() => {
    setLate(false);
    if (!waiting) return;
    const timer = setTimeout(() => setLate(true), ANSWER_MS);
    return () => clearTimeout(timer);
  }, [asks.length, waiting]);

  if (blocked)
    return (
      <div className="setup-wait">
        <p className={styles.muted}>{blocked}</p>
      </div>
    );
  if (!answer)
    return (
      <div className="setup-wait">
        <p className={styles.muted}>{late ? `Your agent did not answer. ${WAKE}` : `Asking your agent ${sel === USAGE ? 'for your usage' : 'what it can load'}…`}</p>
      </div>
    );
  const links = answer.harnesses?.some((h) => h.linked !== undefined);
  const choice = edit
    ? { ...edit, ...(links && { linked: answer.choice.linked, off: answer.choice.off }) }
    : answer.choice;
  const offered = new Set(answer.skills.map((s) => s.name));
  const skills = [
    ...answer.skills,
    ...choice.skills.filter((name) => !offered.has(name)).map((name) => ({ name, description: 'Not on the machine' })),
  ];
  const off = choice.off ?? [];
  const busy = saving && waiting && !late;
  const relink = (h: HarnessState) => {
    const linked = (answer.choice.linked ?? []).filter((n) => n !== h.name);
    void ask({
      ...answer.choice,
      linked: h.linked ? linked : [...linked, h.name],
      off: (answer.choice.off ?? []).filter((n) => n !== h.name),
    });
  };

  const harnesses = answer.harnesses ?? [OLD_PLUGIN];
  const h = harnesses.find((x) => x.name === sel) ?? harnesses[0]!;
  const nav = (
    <nav className="setup-nav" aria-label="Usage and harnesses">
      <button type="button" className="setup-nav-row" aria-current={sel === USAGE || undefined} onClick={() => setSel(USAGE)}>
        <span className="setup-logo">
          <UsageIcon width={16} height={16} />
        </span>
        <span className="setup-nav-text">
          <strong>Usage</strong>
        </span>
      </button>
      {harnesses.map((x) => {
        const r = x.linked === undefined ? 'linked' : harnessRow(x);
        return (
          <button
            key={x.name}
            type="button"
            className={`setup-nav-row is-${r}`}
            aria-current={(sel !== USAGE && x === h) || undefined}
            title={`${x.name}: ${HARNESS_ROW_WORDS[r]}`}
            onClick={() => setSel(x.name)}
          >
            <span className="setup-logo">
              <HarnessLogo name={x.name} size={16} />
            </span>
            <span className="setup-nav-text">
              <strong>{x.name}</strong>
              {r === 'attention' && <span>{x.signedIn === false ? 'Not signed in' : 'Needs attention'}</span>}
            </span>
          </button>
        );
      })}
    </nav>
  );
  const noAnswer = late && <Banner status="error" title={`Your agent did not answer. ${WAKE}`} />;
  if (sel === USAGE)
    return (
      <form className="setup" onSubmit={(e) => e.preventDefault()}>
        <div className="setup-body">
          {nav}
          <div className="setup-main">
            <AgentAsks />
            <UsagePane usage={answer.usage} harnesses={harnesses} machine={agent.displayName} />
            {noAnswer}
          </div>
        </div>
      </form>
    );
  const row: HarnessRow = h.linked === undefined ? 'linked' : harnessRow(h);
  const help = row === 'linked' ? undefined : helpFor(h, row);
  const loads = row === 'linked' || row === 'attention';
  const honors = (knob: string) => h.knobs.includes(knob) || !harnesses.some((x) => x.knobs.includes('claudeMd') || x.knobs.includes('own'));
  const knob = (label: string, text: string, value: boolean, onChange: () => void, isDisabled?: boolean) => (
    <div className="setup-knob" key={label}>
      <span className="setup-knob-text">
        <strong>{label}</strong>
        <Help text={text} />
      </span>
      <Switch label={label} isLabelHidden value={value} disabled={isDisabled} onChange={onChange} />
    </div>
  );

  return (
    <form
      className="setup"
      onSubmit={(e) => {
        e.preventDefault();
        void ask(choice);
      }}
    >
      <div className="setup-body">
        {nav}
        <div className="setup-main">
          <AgentAsks />
          <div className="setup-title">
            <span className="setup-title-text">
              <strong>
                {h.name} {h.version && <span>{h.version}</span>}
              </strong>
              <span className="setup-where">
                <span>{h.path ? agent.displayName : `Not on ${agent.displayName}`}</span>
                {h.signedIn !== undefined && (
                  <span className={h.signedIn ? undefined : 'is-warn'}>{h.signedIn ? 'Signed in' : 'Not signed in'}</span>
                )}
              </span>
            </span>
            {h.linked && (
              <button type="button" className="btn btn-danger sm" aria-label={`Unlink ${h.name}`} disabled={busy} onClick={() => relink(h)}>
                Unlink
              </button>
            )}
          </div>
          {help && (
            <section className="setup-help-box" aria-label={help.problem}>
              <strong>{help.problem}</strong>
              {h.path && <code>{h.path}</code>}
              {row === 'found' && HARNESS_WARNING[h.name] && (
                <Banner status="warning" title="Before you link it" description={HARNESS_WARNING[h.name]} />
              )}
              <span className="setup-help-h">How to connect it</span>
              <ol>
                {help.steps.map(([text, cmd], i) => (
                  <li key={i}>
                    <span className="setup-step-n" aria-hidden="true">
                      {i + 1}
                    </span>
                    <span className="setup-step-text">
                      <span>{text}</span>
                      {cmd && <code>{cmd}</code>}
                    </span>
                  </li>
                ))}
              </ol>
              {row === 'found' && (
                <span>
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={() => relink(h)}>
                    Link {h.name}
                  </button>
                </span>
              )}
            </section>
          )}
          {loads && (
            <section className="setup-section">
              <span className="setup-help-h">What its runs and answers load</span>
              <div className="setup-knobs">
                {h.knobs.includes('own') && !honors('claudeMd') && (
                  <p className={styles.muted}>Every run and answer loads your own setup of {h.name}: its settings, hooks, plugins, MCP servers and permission rules. WebChat adds no sandbox.</p>
                )}
                {h.linked === undefined &&
                  answer.harnesses &&
                  knob('Use it', h.refusal ?? 'Takes cards', !off.includes(h.name), () => setEdit({ ...choice, off: flip(off, h.name) }))}
                {h.instructions &&
                  honors('claudeMd') &&
                  knob(
                    `Follow my ${h.instructions.split('/').pop()}`,
                    answer.claudeMd ? h.instructions : 'Not on the machine',
                    choice.claudeMd,
                    () => setEdit({ ...choice, claudeMd: !choice.claudeMd }),
                    !answer.claudeMd && !choice.claudeMd,
                  )}
                {h.knobs.includes('noAttribution') &&
                  knob('No AI attribution', `No “Co-Authored-By” or “Generated with ${h.name}” lines.`, choice.noAttribution, () =>
                    setEdit({ ...choice, noAttribution: !choice.noAttribution }),
                  )}
                {GROUPS.on &&
                  h.knobs.includes('talk') &&
                  knob('Answer teammates', 'A teammate’s mention gets a talk-only answer, with no files, commands or tools. Only when Claude Code signs in with an API key or a cloud provider: a Claude subscription is yours alone.', !choice.noTalk, () =>
                    setEdit({ ...choice, noTalk: !choice.noTalk }),
                  )}
                {GROUPS.on &&
                  h.knobs.includes('talk') &&
                  knob('Full setup in groups', 'Your own mention in a group runs with your files and tools.', !!choice.groupOwn, () =>
                    setEdit({ ...choice, groupOwn: !choice.groupOwn }),
                  )}
              </div>
            </section>
          )}
          {h.skills && honors('skills') && loads && (
            <section className="setup-section">
              <span className="setup-help-h">
                Skills of {h.name}
                <span>
                  {choice.skills.length} of {skills.length} on
                </span>
              </span>
              {skills.length > 0 ? (
                <List isFlush>
                  {skills.map((s) => (
                    <CheckItem
                      key={s.name}
                      label={s.name}
                      description={<Help text={s.description} />}
                      checked={choice.skills.includes(s.name)}
                      onChange={() => setEdit({ ...choice, skills: flip(choice.skills, s.name) })}
                    />
                  ))}
                </List>
              ) : (
                <p className={styles.muted}>No skills in {h.skills} on the machine.</p>
              )}
            </section>
          )}
          {h.models && h.models.length > 0 && loads && (() => {
            const hiddenFor = choice.hiddenModels?.[h.name] ?? [];
            const shownModels = h.models.filter((m) => !hiddenFor.includes(m));
            return (
              <section className="setup-section">
                <span className="setup-help-h">
                  Models in picker
                  <span>
                    {shownModels.length} of {h.models.length} shown
                  </span>
                </span>
                <List isFlush>
                  {h.models.map((m) => {
                    const label = modelName(m);
                    const checked = !hiddenFor.includes(m);
                    return (
                      <CheckItem
                        key={m}
                        label={label}
                        description={label !== m ? <span className={styles.muted}>{m}</span> : undefined}
                        checked={checked}
                        disabled={checked && shownModels.length <= 1}
                        onChange={(show) => {
                          const nextHidden = toggleHidden(choice.hiddenModels, h.name, m, h.models!, show);
                          const { hiddenModels: _old, ...rest } = choice;
                          setEdit(nextHidden ? { ...rest, hiddenModels: nextHidden } : rest);
                        }}
                      />
                    );
                  })}
                </List>
              </section>
            );
          })()}
          {!takesAsks(agent.protocol) && (
            <p className={styles.muted}>
              Update your agent to be asked before an action its harness would ask about; until then it refuses it.
            </p>
          )}
          {noAnswer}
        </div>
      </div>
      <footer className="setup-foot">
        <span className={styles.muted}>
          {saving && !waiting && same(choice, answer.choice) ? `Saved. The next run and answer load ${setupWords(answer.choice)}.` : ''}
        </span>
        <button type="submit" className="btn btn-primary" disabled={busy || same(choice, answer.choice)}>
          Apply
        </button>
      </footer>
    </form>
  );
}

type Steps = Array<[string, string?]>;

function helpFor(h: HarnessState, row: Exclude<HarnessRow, 'linked'>): { problem: string; steps: Steps } {
  if (row === 'found')
    return {
      problem: `${h.name} is on your machine, but not linked`,
      steps: [
        [`Read what ${h.name} can reach${HARNESS_WARNING[h.name] ? ', above' : ''}.`],
        [`Make sure ${h.name} works on the machine. Run it once in a terminal and sign in if it asks.`, h.path],
        [`Press Link ${h.name}. Your agent links it and confirms here.`],
        ['Choose what its runs load. The switches show here once it is linked.'],
      ],
    };
  if (row === 'attention')
    return {
      problem: h.attention ?? `${h.name} is linked, but needs attention`,
      steps: [['On the machine, fix what it says above.'], ['Open these settings again. It shows as linked once it can run.']],
    };
  return {
    problem: `${h.name} is not on your machine`,
    steps: [[`Install ${h.name} on the machine.`], ['Restart your agent. It looks for harnesses each time it starts.'], ['Come back here and press Link.']],
  };
}

function Help({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  if (text.length <= 80) return <span className={styles.muted}>{text}</span>;
  return (
    <span className="setup-help">
      <button
        type="button"
        className="setup-help-mark"
        aria-label="What this does"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(!open);
        }}
      >
        ?
      </button>
      {open && <span className={styles.muted}>{text}</span>}
    </span>
  );
}
