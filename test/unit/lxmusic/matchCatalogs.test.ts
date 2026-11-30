import { afterEach, describe, expect, it, vi } from 'vitest';
import { matchCatalogs } from '../../../sources/lxmusic/main/matchCatalogs';

// Matching searches the supported catalogs without waiting indefinitely for a slow public API.
afterEach(() => vi.useRealTimers());
describe('playback matching catalogs', () => {
    it('keeps successful platforms when another rejects', async () => {
        const song = { id: 'kw:1', title: 'Song', artists: [] };
        const result = await matchCatalogs(['kw', 'tx'], async platform => {
            if (platform === 'tx') throw new Error('unavailable');
            return { items: [song], hasMore: false };
        });
        expect(result.items).toEqual([song]);
    });
    it('keeps fast answers at the deadline and ignores late ones', async () => {
        vi.useFakeTimers();
        const work = matchCatalogs(['kw', 'tx'], platform => platform === 'kw'
            ? Promise.resolve({ items: [{ id: 'kw:1', title: 'Song', artists: [] }], hasMore: false })
            : new Promise(() => {}), 50);
        await vi.advanceTimersByTimeAsync(51);
        expect((await work).items.map(song => song.id)).toEqual(['kw:1']);
        expect(vi.getTimerCount()).toBe(0);
    });
});
