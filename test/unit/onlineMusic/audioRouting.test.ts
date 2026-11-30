import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UnifiedSong } from '@/types';
import type { OnlineMusicProvider, ProviderAudioSource, ProviderCapabilities } from '@/types/onlineMusic';
import { audioMatchDistance } from '@/services/onlineMusic/audioRouting/matchAudioSong';
import { resolvePreferredAudio, type PreferredAudioDeps } from '@/services/onlineMusic/audioRouting/resolvePreferredAudio';
import { omni } from '@/services/onlineMusic/omni';
import { registerOnlineMusicProvider, unregisterOnlineMusicProvider } from '@/services/onlineMusic/providerRegistry';
import { setSourceStates } from '@/services/onlineMusic/sourceStates';
import { readAudioRoutes, useAudioRoutingStore } from '@/stores/useAudioRoutingStore';
import { noteOnlineRequestCooldown, resetOnlineRequestCooldowns } from '@/services/onlineMusic/failure/onlineRequestCooldown';
import { onlineFailureOf } from '@/services/onlineMusic/failure/onlineFailureCase';

// Cross-source playback preserves identity, rejects unsafe matches and stale requests, and never follows route cycles.
const song = (providerId = 'routing-origin', patch: Partial<UnifiedSong> = {}): UnifiedSong => ({
    id: '1', name: 'Song', artists: [{ id: 'a', name: 'Singer' }], album: { id: 'b', name: 'Album' }, durationMs: 200000,
    sourceRef: { kind: 'online', providerId, mediaId: '1', providerData: { cookie: 'private' } }, ...patch,
});
const original = song();
const candidate = song('routing-target');
const audio: ProviderAudioSource = { url: 'https://audio.example/target.mp3', quality: 'high', fetchedAt: 1 };
const deps = (patch: Partial<PreferredAudioDeps> = {}): PreferredAudioDeps => ({
    available: () => true, current: () => true, counterparts: async () => [candidate], search: async () => [],
    audio: vi.fn(async () => audio), ...patch,
});
const capabilities: ProviderCapabilities = {
    search: true, playback: true, lyrics: false, auth: false, userLibrary: false, playlists: false,
    albums: false, artists: false, recommendations: false, mutations: false, wordByWordLyrics: false,
};
const provider = (id: string, getAudioSource: NonNullable<OnlineMusicProvider['playback']>['getAudioSource']): OnlineMusicProvider => ({
    id, displayName: id, capabilities, normalizeSong: () => song(id),
    playback: { getSongDetail: async () => song(id), getAudioSource },
    search: { searchSongs: async () => ({ items: [song(id)], hasMore: false, nextOffset: 1 }) },
});
afterEach(() => {
    vi.useRealTimers();
    resetOnlineRequestCooldowns();
    useAudioRoutingStore.setState({ routes: {}, revision: 0 });
    unregisterOnlineMusicProvider('routing-origin');
    unregisterOnlineMusicProvider('routing-target');
    setSourceStates({});
});

describe('conservative recording matching', () => {
    it('accepts punctuation differences but keeps version words and artists', () => {
        expect(audioMatchDistance(original, song('x', { name: 'Ｓｏｎｇ！', durationMs: 201000 }))).toBe(1000);
        expect(audioMatchDistance(original, song('x', { name: 'Song (Live)' }))).toBeNull();
        expect(audioMatchDistance(original, song('x', { artists: [{ id: '', name: 'Cover artist' }] }))).toBeNull();
        expect(audioMatchDistance(original, song('x', { durationMs: 180000 }))).toBeNull();
        expect(audioMatchDistance(original, song('x', { durationMs: 0 }))).toBeNull();
    });
    it('does not merge source identities just because the numeric IDs match', async () => {
        const d = deps({ counterparts: async () => [song('wrong-source')], search: async () => [song('wrong-source')] });
        expect(await resolvePreferredAudio(original, 'routing-target', 'high', d)).toBeNull();
        expect(d.audio).not.toHaveBeenCalled();
    });
});

describe('preferred audio selection', () => {
    it('takes exact mapping first, without search or leaking original providerData', async () => {
        const d = deps({ search: vi.fn() });
        expect(await resolvePreferredAudio(original, 'routing-target', 'high', d)).toBe(audio);
        expect(d.search).not.toHaveBeenCalled();
        expect(d.audio).toHaveBeenCalledWith(candidate, 'high');
    });
    it('searches after an exact URL fails, skips previews, and tries a safe candidate', async () => {
        const next = song('routing-target', { id: '2', sourceRef: { kind: 'online', providerId: 'routing-target', mediaId: '2' } });
        const d = deps({ search: vi.fn(async () => [song('routing-target', { name: 'Song (Live)' }), next]),
            audio: vi.fn().mockResolvedValueOnce({ ...audio, preview: true }).mockResolvedValueOnce(audio) });
        expect(await resolvePreferredAudio(original, 'routing-target', 'high', d)).toBe(audio);
        expect(d.search).toHaveBeenCalledWith('Song Singer');
        expect(d.audio).toHaveBeenCalledTimes(2);
    });
    it('does not ask unavailable sources and discards late answers after a preference changes', async () => {
        const off = deps({ available: () => false });
        expect(await resolvePreferredAudio(original, 'routing-target', 'high', off)).toBeNull();
        expect(off.audio).not.toHaveBeenCalled();
        let current = true;
        const d = deps({ current: () => current, audio: async () => { current = false; return audio; } });
        expect(await resolvePreferredAudio(original, 'routing-target', 'high', d)).toBeNull();
    });
    it('times out a hanging source without leaving a live timer', async () => {
        vi.useFakeTimers();
        const result = resolvePreferredAudio(original, 'routing-target', 'high', deps({ timeoutMs: 50, counterparts: () => new Promise(() => {}) }));
        await vi.advanceTimersByTimeAsync(51);
        expect(await result).toBeNull();
        expect(vi.getTimerCount()).toBe(0);
    });
});

describe('Omni integration', () => {
    const setup = () => {
        const ownAudio = vi.fn(async () => ({ ...audio, url: 'https://audio.example/original.mp3' }));
        const targetAudio = vi.fn(async () => audio);
        registerOnlineMusicProvider(provider('routing-origin', ownAudio));
        const target = provider('routing-target', targetAudio);
        target.playback!.counterpartSources = ['routing-origin'];
        target.playback!.getCounterparts = async () => [candidate];
        registerOnlineMusicProvider(target);
        useAudioRoutingStore.getState().setRoute('routing-origin', 'routing-target');
        return { ownAudio, targetAudio, target };
    };
    it('uses the preferred source and records actual source without rewriting the song', async () => {
        const { ownAudio, targetAudio } = setup();
        const before = structuredClone(original);
        const result = await omni.getAudioSource(original, 'high');
        expect(result).toEqual(audio);
        expect(ownAudio).not.toHaveBeenCalled();
        expect(targetAudio).toHaveBeenCalledTimes(1);
        expect(omni.audioSourceProvider(original, result!.url)).toBe('routing-target');
        expect(omni.audioSourceRoutingKey(original, result!.url)).toBe(omni.audioRoutingKey(original));
        expect(original).toEqual(before);
    });
    it('falls back if the target is disabled or missing, preserving original playback', async () => {
        const { ownAudio, targetAudio } = setup();
        setSourceStates({ 'routing-target': 'matching' });
        expect((await omni.getAudioSource(original, 'high'))?.url).toContain('original');
        expect(targetAudio).not.toHaveBeenCalled();
        expect(ownAudio).toHaveBeenCalledTimes(1);
        unregisterOnlineMusicProvider('routing-target');
        expect((await omni.getAudioSource(original, 'high'))?.url).toContain('original');
    });
    it('does not recursively follow a route cycle', async () => {
        const { ownAudio, targetAudio } = setup();
        useAudioRoutingStore.getState().setRoute('routing-target', 'routing-origin');
        expect(await omni.getAudioSource(original, 'high')).toEqual(audio);
        expect(ownAudio).not.toHaveBeenCalled();
        expect(targetAudio).toHaveBeenCalledTimes(1);
    });
    it('invalidates prefetch stamps when a preference changes', async () => {
        setup();
        await omni.getAudioSource(original, 'high');
        const stamp = omni.audioSourceRoutingKey(original, audio.url);
        useAudioRoutingStore.getState().setRoute('routing-origin', '');
        expect(omni.audioRoutingKey(original)).toBe('');
        expect(stamp).not.toBe(omni.audioRoutingKey(original));
    });
    it('uses the preferred audio even when the original platform is cooling down', async () => {
        const { ownAudio } = setup();
        noteOnlineRequestCooldown(onlineFailureOf({ operation: 'audio', providerId: 'routing-origin' }, { detail: { case: 'retry-later', retryAfterMs: 60000 } }));
        expect(await omni.getAudioSource(original, 'high')).toEqual(audio);
        expect(ownAudio).not.toHaveBeenCalled();
    });
    it('retires failed substitute media and falls back without reusing its prefetch stamp', async () => {
        const { ownAudio, targetAudio } = setup();
        await omni.getAudioSource(original, 'high');
        const oldStamp = omni.audioSourceRoutingKey(original, audio.url);
        omni.rejectPreferredAudio(original, audio.url);
        expect(omni.audioRoutingKey(original)).not.toBe(oldStamp);
        expect((await omni.getAudioSource(original, 'high'))?.url).toContain('original');
        expect(targetAudio).toHaveBeenCalledTimes(1);
        expect(ownAudio).toHaveBeenCalledTimes(1);
        useAudioRoutingStore.getState().setRoute('routing-origin', 'routing-target');
        expect(await omni.getAudioSource(original, 'high')).toEqual(audio);
        expect(targetAudio).toHaveBeenCalledTimes(2);
    });
    it('respects the original platform cooldown after preferred media fails', async () => {
        const { ownAudio } = setup();
        await omni.getAudioSource(original, 'high');
        omni.rejectPreferredAudio(original, audio.url);
        noteOnlineRequestCooldown(onlineFailureOf({ operation: 'audio', providerId: 'routing-origin' }, { detail: { case: 'retry-later', retryAfterMs: 60000 } }));
        await expect(omni.getAudioSource(original, 'high')).rejects.toMatchObject({ httpStatus: 429 });
        expect(ownAudio).not.toHaveBeenCalled();
    });
    it('ignores a late preferred response if the preference is cleared during loading', async () => {
        const { ownAudio, target } = setup();
        target.playback!.getAudioSource = async () => {
            useAudioRoutingStore.getState().setRoute('routing-origin', '');
            return audio;
        };
        expect((await omni.getAudioSource(original, 'high'))?.url).toContain('original');
        expect(ownAudio).toHaveBeenCalledTimes(1);
    });
});

describe('stored route validation', () => {
    it('rejects malformed data, self routes and prototype-shaped keys', () => {
        expect(readAudioRoutes('{bad')).toEqual({});
        expect(readAudioRoutes('[1,2]')).toEqual({});
        expect(readAudioRoutes('{"a":"a","b":"c","bad":4}')).toEqual({ b: 'c' });
    });
});
