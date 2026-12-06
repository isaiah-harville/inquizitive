import { type CallToolResult, McpServer, type ToolAnnotations } from '@modelcontextprotocol/server';
import { z } from 'zod';
import packageJson from '@/package.json';
import { ApiError, type CoreApi } from '@/services/api/core';
import {
  cardDraft,
  cardDrafts,
  id,
  ids,
  listSetsOptions,
  searchLimit,
  searchQuery,
  setDraft,
  setPatch,
  shortText,
  tagList,
} from './rpc';

const CARD_TEXT =
  'Card text supports Markdown, LaTeX ($…$ inline, $$…$$ display) and fenced code blocks. ' +
  'acceptedAnswers are extra answers accepted in written questions; explanation is shown after an answer.';
const VISIBILITY =
  'visibility "private" (the default) keeps the set to its owner; "shared" lets everyone on this server ' +
  'find and study it, while only the owner can edit it.';

const READ: ToolAnnotations = { readOnlyHint: true, openWorldHint: false };
const WRITE: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: false,
};
const DESTRUCTIVE: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  openWorldHint: false,
};

interface Tool<S extends z.ZodObject = z.ZodObject> {
  name: string;
  title: string;
  description: string;
  input: S;
  annotations: ToolAnnotations;
  run(api: CoreApi, input: z.output<S>): Promise<unknown>;
}

const tool = <S extends z.ZodObject>(def: Tool<S>): Tool => def;

const TOOLS: Tool[] = [
  tool({
    name: 'whoami',
    title: 'Who am I',
    description: 'The Inquizitive account this connection acts as.',
    input: z.object({}),
    annotations: READ,
    async run(api) {
      const { id, username, displayName, role } = await api.me();
      return { id, username, displayName, role };
    },
  }),
  tool({
    name: 'list_sets',
    title: 'List study sets',
    description:
      'List study sets. scope "mine" (default) is your own sets, "shared" is sets others shared on this ' +
      'server, "studied" is sets you have studied. Archived sets are excluded unless archived says otherwise.',
    input: listSetsOptions,
    annotations: READ,
    run: (api, opts) => api.listSets(opts),
  }),
  tool({
    name: 'get_set',
    title: 'Get a study set',
    description:
      'A study set with all its cards. canEdit is false for sets shared by someone else; those can be read but not changed.',
    input: z.object({ setId: id }),
    annotations: READ,
    async run(api, { setId }) {
      const { set, canEdit, cards } = await api.getSet(setId);
      return {
        set,
        canEdit,
        cards: cards.map(({ id, front, back, explanation, acceptedAnswers }) => ({
          id,
          front,
          back,
          explanation,
          acceptedAnswers,
        })),
      };
    },
  }),
  tool({
    name: 'search',
    title: 'Search',
    description:
      'Search the titles and descriptions of sets, and the text of cards, that you can see. Every word must match the start of a word.',
    input: z.object({ query: searchQuery, limit: searchLimit.optional() }),
    annotations: READ,
    run: (api, { query, limit }) => api.search(query, limit),
  }),
  tool({
    name: 'create_set',
    title: 'Create a study set',
    description: `Create a study set, optionally with its cards, and return its id and the new card ids. ${VISIBILITY} ${CARD_TEXT}`,
    input: setDraft.extend({ cards: cardDrafts.optional() }),
    annotations: WRITE,
    async run(api, { cards, ...draft }) {
      const setId = await api.createSet(draft);
      const cardIds = cards?.length ? await api.insertCards(setId, cards) : [];
      return { setId, cardIds };
    },
  }),
  tool({
    name: 'update_set',
    title: 'Update a study set',
    description: `Change a set's title, description, folder (null removes it from its folder), visibility or tags. tags replaces the whole tag list. Only the owner can update a set. ${VISIBILITY}`,
    input: setPatch.extend({ setId: id, tags: tagList.optional() }),
    annotations: { ...WRITE, idempotentHint: true },
    async run(api, { setId, tags, ...patch }) {
      await api.updateSet(setId, patch);
      if (tags) await api.setTags(setId, tags);
    },
  }),
  tool({
    name: 'add_cards',
    title: 'Add cards',
    description: `Append cards to the end of a set you own and return their ids. ${CARD_TEXT}`,
    input: z.object({ setId: id, cards: cardDrafts }),
    annotations: WRITE,
    run: async (api, { setId, cards }) => ({ cardIds: await api.insertCards(setId, cards) }),
  }),
  tool({
    name: 'update_card',
    title: 'Update a card',
    description: `Change some fields of a card in a set you own; fields left out are kept. ${CARD_TEXT}`,
    input: cardDraft.partial().extend({ cardId: id }),
    annotations: { ...WRITE, idempotentHint: true },
    run: (api, { cardId, ...patch }) => api.updateCard(cardId, patch),
  }),
  tool({
    name: 'delete_cards',
    title: 'Delete cards',
    description:
      'Delete cards, and everyone’s study progress on them, from sets you own. This cannot be undone.',
    input: z.object({ cardIds: ids }),
    annotations: DESTRUCTIVE,
    run: (api, { cardIds }) => api.deleteCards(cardIds),
  }),
  tool({
    name: 'trash_set',
    title: 'Move a set to Trash',
    description:
      'Move a set you own to Trash. It disappears from libraries and search, and can be restored from Trash in the app.',
    input: z.object({ setId: id }),
    annotations: { ...DESTRUCTIVE, idempotentHint: true },
    run: (api, { setId }) => api.trashSet(setId),
  }),
  tool({
    name: 'list_folders',
    title: 'List folders',
    description:
      'Your folders. Pass a folder id as folderId to create_set, update_set or list_sets.',
    input: z.object({}),
    annotations: READ,
    run: (api) => api.listFolders(),
  }),
  tool({
    name: 'create_folder',
    title: 'Create a folder',
    description: 'Create a folder for organizing your sets and return its id.',
    input: z.object({ name: shortText }),
    annotations: WRITE,
    run: async (api, { name }) => ({ folderId: await api.createFolder(name) }),
  }),
];

async function call(t: Tool, api: CoreApi, input: z.output<z.ZodObject>): Promise<CallToolResult> {
  try {
    const result = (await t.run(api, input)) ?? { ok: true };
    return { content: [{ type: 'text', text: JSON.stringify(result) }] };
  } catch (e) {
    if (e instanceof ApiError) throw e;
    console.error(`[inquizitive] MCP tool ${t.name} failed:`, e);
    throw new Error('Something went wrong');
  }
}

/** An MCP server whose tools act as the user `api` was created for. */
export function createMcpServer(api: CoreApi): McpServer {
  const server = new McpServer({ name: 'inquizitive', version: packageJson.version });
  for (const t of TOOLS) {
    server.registerTool(
      t.name,
      {
        title: t.title,
        description: t.description,
        inputSchema: t.input,
        annotations: t.annotations,
      },
      (input) => call(t, api, input),
    );
  }
  return server;
}
