import {
  type CallToolResult,
  Client,
  StreamableHTTPClientTransport,
  type VersionNegotiationMode,
} from '@modelcontextprotocol/client';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { User } from '@/domain/models';
import { createMcpServer } from '@/server/mcp';
import { type CoreApi, createCoreApi } from '@/services/api/core';
import type { ScriptableDriver } from '@/services/db/driver';
import * as users from '@/services/repositories/users';
import { createTestDb } from '../helpers/node-driver';

let db: ScriptableDriver;
let teacherApi: CoreApi;
let teacher: Client;
let student: Client;
const clients: Client[] = [];

async function connect(api: CoreApi, mode: VersionNegotiationMode = 'legacy'): Promise<Client> {
  const handler = createMcpHandler(() => createMcpServer(api));
  const transport = new StreamableHTTPClientTransport(new URL('http://inquizitive.test/api/mcp/'), {
    fetch: (url, init) => handler.fetch(new Request(url, init)),
  });
  const client = new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode } });
  await client.connect(transport);
  clients.push(client);
  return client;
}

async function userApi(username: string): Promise<CoreApi> {
  const id = await users.createUser(db, { username, role: 'member' });
  return createCoreApi(db, (await users.getUser(db, id)) as User);
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  return (await client.callTool({ name, arguments: args })) as CallToolResult;
}

async function callOk<T>(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await call(client, name, args);
  const [first] = result.content;
  if (result.isError || first?.type !== 'text') {
    throw new Error(`${name} failed: ${JSON.stringify(result.content)}`);
  }
  return JSON.parse(first.text) as T;
}

interface SetView {
  set: { title: string; visibility: string; tags: string[] };
  canEdit: boolean;
  cards: { id: string; front: string; back: string; acceptedAnswers: string[] }[];
}

beforeEach(async () => {
  db = await createTestDb();
  teacherApi = await userApi('teacher');
  teacher = await connect(teacherApi);
  student = await connect(await userApi('student'));
});

afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
});

describe('MCP server', () => {
  it('lists the account tools and no admin or study-recording tools', async () => {
    const names = (await teacher.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'whoami',
        'list_sets',
        'get_set',
        'search',
        'create_set',
        'update_set',
        'add_cards',
        'update_card',
        'delete_cards',
        'trash_set',
        'list_folders',
        'create_folder',
      ]),
    );
    for (const hidden of ['listUsers', 'setUserRole', 'recordReview', 'purgeSet', 'emptyTrash']) {
      expect(names.join(' ').toLowerCase()).not.toContain(hidden.toLowerCase());
    }
  });

  it('acts as the connected user', async () => {
    const me = await callOk<Record<string, unknown>>(teacher, 'whoami');
    expect(me).toEqual({
      id: expect.any(String),
      username: 'teacher',
      displayName: 'teacher',
      role: 'member',
    });
  });

  it('creates a set with cards that get_set returns', async () => {
    const { setId, cardIds } = await callOk<{ setId: string; cardIds: string[] }>(
      teacher,
      'create_set',
      {
        title: 'Cells',
        tags: ['biology'],
        cards: [
          { front: 'mitochondria', back: 'powerhouse', acceptedAnswers: ['energy'] },
          { front: '$E = mc^2$', back: 'mass-energy' },
        ],
      },
    );
    expect(cardIds).toHaveLength(2);
    const view = await callOk<SetView>(teacher, 'get_set', { setId });
    expect(view.set.title).toBe('Cells');
    expect(view.set.tags).toEqual(['biology']);
    expect(view.canEdit).toBe(true);
    expect(view.cards).toEqual([
      {
        id: cardIds[0],
        front: 'mitochondria',
        back: 'powerhouse',
        explanation: '',
        acceptedAnswers: ['energy'],
      },
      {
        id: cardIds[1],
        front: '$E = mc^2$',
        back: 'mass-energy',
        explanation: '',
        acceptedAnswers: [],
      },
    ]);
    const mine = await callOk<{ id: string }[]>(teacher, 'list_sets');
    expect(mine.map((s) => s.id)).toEqual([setId]);
  });

  it('adds, updates and deletes cards', async () => {
    const { setId } = await callOk<{ setId: string }>(teacher, 'create_set', { title: 'Verbs' });
    const { cardIds } = await callOk<{ cardIds: string[] }>(teacher, 'add_cards', {
      setId,
      cards: [
        { front: 'ser', back: 'to be' },
        { front: 'ir', back: 'to go' },
      ],
    });
    await callOk(teacher, 'update_card', { cardId: cardIds[0], back: 'to be (permanent)' });
    await callOk(teacher, 'delete_cards', { cardIds: [cardIds[1]] });
    const view = await callOk<SetView>(teacher, 'get_set', { setId });
    expect(view.cards.map((c) => [c.front, c.back])).toEqual([['ser', 'to be (permanent)']]);
  });

  it("returns an error result for another user's private set and leaves it unchanged", async () => {
    const setId = await teacherApi.createSet({ title: 'Private' });
    const [cardId] = await teacherApi.insertCards(setId, [{ front: 'q', back: 'a' }]);

    for (const [name, args] of [
      ['get_set', { setId }],
      ['update_set', { setId, title: 'hacked' }],
      ['add_cards', { setId, cards: [{ front: 'x', back: 'y' }] }],
      ['update_card', { cardId, back: 'hacked' }],
      ['delete_cards', { cardIds: [cardId] }],
      ['trash_set', { setId }],
    ] as const) {
      const result = await call(student, name, args);
      expect(result.isError, name).toBe(true);
    }
    expect((await call(student, 'get_set', { setId })).content).toEqual([
      { type: 'text', text: 'Study set not found' },
    ]);

    const after = await teacherApi.getSet(setId);
    expect(after.set.title).toBe('Private');
    expect(after.set.deletedAt).toBeNull();
    expect(after.cards.map((c) => [c.front, c.back])).toEqual([['q', 'a']]);
  });

  it('lets another user read a shared set but not update it', async () => {
    const { setId } = await callOk<{ setId: string }>(teacher, 'create_set', {
      title: 'Shared',
      visibility: 'shared',
      cards: [{ front: 'cell', back: 'unit of life' }],
    });
    const view = await callOk<SetView>(student, 'get_set', { setId });
    expect(view.canEdit).toBe(false);
    expect(view.cards.map((c) => c.front)).toEqual(['cell']);

    const refused = await call(student, 'update_set', { setId, title: 'hacked', tags: ['x'] });
    expect(refused.isError).toBe(true);
    expect(refused.content).toEqual([{ type: 'text', text: 'Only the owner can change this set' }]);
    const after = await teacherApi.getSet(setId);
    expect(after.set.title).toBe('Shared');
    expect(after.set.tags).toEqual([]);
  });

  it('updates set fields and replaces its tags', async () => {
    const { folderId } = await callOk<{ folderId: string }>(teacher, 'create_folder', {
      name: 'Science',
    });
    const { setId } = await callOk<{ setId: string }>(teacher, 'create_set', {
      title: 'Draft',
      tags: ['old'],
    });
    await callOk(teacher, 'update_set', { setId, title: 'Final', folderId, tags: ['new', 'chem'] });
    const set = (await teacherApi.getSet(setId)).set;
    expect([set.title, set.folderId, [...set.tags].sort()]).toEqual([
      'Final',
      folderId,
      ['chem', 'new'],
    ]);
    const folders = await callOk<{ id: string; name: string }[]>(teacher, 'list_folders');
    expect(folders.map((f) => [f.id, f.name])).toEqual([[folderId, 'Science']]);
  });

  it('finds a created card through search', async () => {
    await callOk(teacher, 'create_set', {
      title: 'Astronomy',
      cards: [{ front: 'nebula', back: 'cloud of gas and dust' }],
    });
    const hits = await callOk<{ cards: { front: string }[] }>(teacher, 'search', { query: 'nebu' });
    expect(hits.cards.map((c) => c.front)).toEqual(['nebula']);
  });

  it('moves a set to Trash so it leaves the library', async () => {
    const { setId } = await callOk<{ setId: string }>(teacher, 'create_set', { title: 'Old' });
    await callOk(teacher, 'trash_set', { setId });
    expect(await callOk<unknown[]>(teacher, 'list_sets')).toEqual([]);
    expect((await teacherApi.listTrash()).map((s) => s.id)).toEqual([setId]);
  });

  it('serves the same tools to clients that negotiate the newest protocol', async () => {
    const modern = await connect(teacherApi, 'auto');
    expect(modern.getProtocolEra()).toBe('modern');
    expect(teacher.getProtocolEra()).toBe('legacy');
    const { setId } = await callOk<{ setId: string }>(modern, 'create_set', { title: 'Modern' });
    expect((await teacherApi.getSet(setId)).set.title).toBe('Modern');
  });
});
