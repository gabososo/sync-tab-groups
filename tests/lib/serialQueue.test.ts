import { describe, expect, it } from 'vitest';
import { createSerialQueue } from '../../src/lib/serialQueue';

describe('createSerialQueue', () => {
  it('runs tasks one after another, in order', async () => {
    const enqueue = createSerialQueue();
    const events: string[] = [];

    await Promise.all([
      enqueue(async () => {
        events.push('start-1');
        await new Promise((resolve) => setTimeout(resolve, 5));
        events.push('end-1');
      }),
      enqueue(async () => {
        events.push('start-2');
      }),
    ]);

    expect(events).toEqual(['start-1', 'end-1', 'start-2']);
  });

  it('keeps running after a failed task', async () => {
    const enqueue = createSerialQueue();

    const failed = enqueue(async () => {
      throw new Error('boom');
    });
    const next = enqueue(async () => 'ok');

    await expect(failed).rejects.toThrow('boom');
    await expect(next).resolves.toBe('ok');
  });
});
