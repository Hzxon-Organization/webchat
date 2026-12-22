

import { VERDICTS } from '../shared/types.ts';

const SOURCES = {
  type: 'object',
  description: 'What your check read. Leave a list empty when you read none of it.',
  properties: {
    commit: { type: 'string', description: 'The commit of the code you read, such as bb6e0c3.' },
    files: { type: 'array', items: { type: 'string' }, description: 'The files of the code you read, as paths from the root, without line numbers.' },
    decisions: { type: 'array', items: { type: 'string' }, description: 'The decisions you read, such as D-150.' },
    cards: { type: 'array', items: { type: 'string' }, description: "The cards you read, such as K-12, each on its own; this card's Checked line counts as reading this card." },
    pulls: { type: 'array', items: { type: 'string' }, description: 'The open pull requests you read, such as #545.' },
  },
  required: ['files', 'decisions', 'cards', 'pulls'],
};

export const DRAFTS = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: ['idea', 'issue', 'decision'] },
      title: { type: 'string' },
      body: { type: 'string', description: 'What goes under the title and the status line, in Markdown, shaped like the cards on the board.' },
      replaces: { type: 'string', description: 'The card or decision your draft changes, such as K-12 or D-3. Leave it out for a new one.' },
      sources: SOURCES,
      verdict: { type: 'string', enum: [...VERDICTS], description: 'clear when the draft repeats nothing and goes against nothing but what its Changes: line names; otherwise list each card, decision, pull request or file of the code in related.' },
      after: { type: 'string', description: 'For the second card of a split: the title of the contract card you drafted before it.' },
      related: {
        type: 'array',
        description: 'Each card, decision, open pull request or file of the code that the draft repeats or goes against.',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'A card or decision, such as K-12 or D-3, a pull request, such as #12, or a file on the default branch, such as src/push.ts.' },
            kind: { type: 'string', enum: ['duplicate', 'conflict'] },
            why: { type: 'string', description: 'One sentence.' },
          },
          required: ['id', 'kind', 'why'],
        },
      },
    },
    required: ['kind', 'title', 'body', 'sources', 'verdict'],
  },
};

const READ = {
  read: { type: 'array', items: { type: 'string' }, description: 'Ids from the board index whose full text you need before you answer, such as D-12. When you set it, put placeholders in required fields.' },
  search: { type: 'array', items: { type: 'string' }, description: 'Words to find board items by, when no title in the index says enough.' },
};

export const ANSWER = {
  type: 'object',
  properties: {
    outcome: { type: 'string', enum: ['done', 'failed', 'decision'] },
    note: { type: 'string', description: 'One or two sentences on what you did, on what blocks you, or on the decision you need. When your owner asked something that needs no code, your whole answer to it.' },
    title: { type: 'string', description: 'The draft pull request title, the first time the work is done.' },
    body: { type: 'string', description: 'The draft pull request body: what changed and why.' },
    drafts: { ...DRAFTS, description: 'The decision you need, or the changes to the board the work calls for.' },
    decisions: { type: 'array', items: { type: 'string' }, description: 'The Proposed decisions on the board that your work makes true, such as D-12.' },
  },
  required: ['outcome', 'note'],
};

const OPTIONS = {
  type: 'array',
  items: { type: 'string' },
  description: 'two to four answers your owner can pick, each a short sentence in their words, such as "Split it into two cards first".',
};

export const CHECK = {
  type: 'object',
  properties: {
    outcome: { type: 'string', enum: ['holds', 'ask', 'stale'] },
    note: { type: 'string', description: 'For stale, why the card no longer holds, in one or two sentences. For ask, your one short question to your owner.' },
    status: { type: 'string', enum: ['Done', 'Dropped'], description: 'For stale: Done when the code already does what the card asks, Dropped when a decision or another card rules it out or covers it.' },
    sources: SOURCES,
    plan: { type: 'string', description: 'For holds or ask: how you will do the work, in a few short lines: what you will change, and how you will test it.' },
    touches: { type: 'array', items: { type: 'string' }, description: 'For holds or ask: the files you expect to change, as paths from the root of the repository; a folder ends in /.' },
    options: { ...OPTIONS, description: `For ask: ${OPTIONS.description}` },
    ...READ,
  },
  required: ['outcome', 'note', 'sources'],
};

export const REPLY = {
  type: 'object',
  properties: {
    reply: { type: 'string', description: 'Your answer to your owner, in Markdown.' },
    options: { ...OPTIONS, description: `Only when you cannot go on until your owner picks between concrete choices, never for an open offer such as "What would you like to look at?": ${OPTIONS.description}` },
    drafts: { ...DRAFTS, description: 'Only when your owner asks you to draft a board card or decision, or a change to one: at most a card and the decision it needs, or a contract card and the card after it.' },
    ...READ,
  },
  required: ['reply'],
};

const text = { type: 'string' };

export const BOT = {
  type: 'object',
  properties: {
    reply: { type: 'string', description: 'What you write to your owner, in their chat with you. Leave it empty when nothing is worth telling them.' },
    posts: {
      type: 'array',
      description: 'What you post in a channel, for the whole team to read. Usually none.',
      items: { type: 'object', properties: { channel: { type: 'string', description: 'The name of the channel.' }, text }, required: ['channel', 'text'] },
    },
    ask: {
      type: 'object',
      description: 'A talk you start with another bot, only when you need something from it.',
      properties: { bot: { type: 'string', description: 'Its name.' }, title: { type: 'string', description: 'What the talk is about, as one short question.' }, text: { type: 'string', description: 'Your first message to it.' } },
      required: ['bot', 'title', 'text'],
    },
  },
  required: ['reply'],
};

export const LINE = {
  type: 'object',
  properties: { reply: { type: 'string', description: 'Your next message to the other bot.' }, done: { type: 'boolean', description: 'True when the talk has its answer and this is its last message.' } },
  required: ['reply', 'done'],
};

export const TALK = {
  type: 'object',
  properties: { reply: { type: 'string', description: 'Your answer to the teammate, in Markdown.' } },
  required: ['reply'],
};
