import { createSchema, createYoga } from 'graphql-yoga';
import { beforeEach, expect, it, vi } from 'vitest';

const { addSnapshot } = vi.hoisted(() => ({ addSnapshot: vi.fn() }));

vi.mock('../services/snapshot-service', () => ({ addSnapshot }));
vi.mock('../services/place-service', () => ({}));

import { resolvers } from './resolvers';
import { typeDefs } from './type-defs';

const yoga = createYoga({
  schema: createSchema({ typeDefs, resolvers }),
  logging: false,
});

// The query the boxes send.
async function send(input) {
  const response = await yoga.fetch('http://localhost/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      query: `
        mutation($input: AddSnapshotMutationInput!) {
          snapshots {
            add(input: $input) {
              success
            }
          }
        }
      `,
      variables: { input },
    }),
  });
  return response.json();
}

const input = { boxId: 'box', image: 'photo', temperature: 4, humidity: 80 };
const success = { data: { snapshots: { add: { success: true } } } };

beforeEach(() => {
  addSnapshot.mockReset();
  addSnapshot.mockResolvedValue({});
});

it('accepts an upload from old box code, with no diagnostics', async () => {
  expect(await send(input)).toEqual(success);
  expect(addSnapshot.mock.calls[0][0]).toEqual(input);
});

it.each([[{ disk: { freeMb: 4200 }, anything: true }], ['text'], [null]])(
  'accepts diagnostics of any form: %j',
  async (diagnostics) => {
    expect(await send({ ...input, diagnostics })).toEqual(success);
    expect(addSnapshot.mock.calls[0][0].diagnostics).toEqual(diagnostics);
  }
);
