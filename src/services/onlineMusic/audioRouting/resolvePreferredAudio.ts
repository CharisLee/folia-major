import type { SongResult, UnifiedSong } from '../../../types';
import type { AudioQualityPreference, ProviderAudioSource } from '../../../types/onlineMusic';
import { getPlaybackSourceRef, getPlaybackSongKey } from '../../../utils/appPlaybackGuards';
import { toSafePlaybackUrl } from '../../../utils/appPlaybackHelpers';
import { audioMatchDistance } from './matchAudioSong';

// Cross-source orchestration, called only by Omni. Every operation is supplied by Omni; no provider internals.
export interface PreferredAudioDeps {
    available(): boolean;
    current(): boolean;
    counterparts(): Promise<(UnifiedSong | null)[]>;
    search(query: string): Promise<UnifiedSong[]>;
    audio(song: SongResult, quality: AudioQualityPreference): Promise<ProviderAudioSource | null>;
    timeoutMs?: number;
}

/** Tries an exact identity, then a conservative title/artist/duration search, within one total deadline. */
export const resolvePreferredAudio = async (
    original: SongResult,
    targetId: string,
    quality: AudioQualityPreference,
    deps: PreferredAudioDeps,
): Promise<ProviderAudioSource | null> => {
    const deadline = Date.now() + (deps.timeoutMs ?? 25_000);
    const alive = () => Date.now() < deadline && deps.current() && deps.available();
    const bounded = <T>(work: () => Promise<T>): Promise<T> => new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Audio routing timed out')), Math.max(1, Math.min(12_000, deadline - Date.now())));
        Promise.resolve().then(work).then(
            value => { clearTimeout(timer); resolve(value); },
            (error: unknown) => { clearTimeout(timer); reject(error instanceof Error ? error : new Error(String(error))); },
        );
    });
    const tried = new Set<string>();
    const trySong = async (song: SongResult | null | undefined) => {
        if (!song || !alive()) return null;
        const ref = getPlaybackSourceRef(song);
        if (ref.kind !== 'online' || ref.providerId !== targetId || !ref.mediaId || ref.variant || song.itemKind) return null;
        const key = getPlaybackSongKey(song);
        if (tried.has(key)) return null;
        tried.add(key);
        try {
            const source = await bounded(() => deps.audio(song, quality));
            return alive() && source?.url && toSafePlaybackUrl(source.url) && !source.preview ? source : null;
        } catch (error) {
            console.warn('[AudioRouting] Preferred audio was not available', error);
            return null;
        }
    };
    if (!alive()) return null;
    try {
        const [exact] = await bounded(() => deps.counterparts());
        const source = await trySong(exact);
        if (source) return source;
    } catch (error) {
        console.warn('[AudioRouting] Exact mapping failed', error);
    }
    if (!alive() || !original.name.trim() || !original.artists.some(artist => artist.name.trim())) return null;
    try {
        const found = await bounded(() => deps.search(`${original.name} ${original.artists.map(artist => artist.name).join(' ')}`));
        const candidates = found.map(song => ({ song, distance: audioMatchDistance(original, song) }))
            .filter((item): item is { song: UnifiedSong; distance: number } => item.distance !== null)
            .sort((a, b) => a.distance - b.distance);
        for (const { song } of candidates.slice(0, 3)) {
            const source = await trySong(song);
            if (source) return source;
        }
    } catch (error) {
        console.warn('[AudioRouting] Search mapping failed', error);
    }
    return null;
};
