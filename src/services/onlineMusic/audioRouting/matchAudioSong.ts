import type { SongResult } from '../../../types';

// Conservative matching for audio substitution: keep version words, require artists and a close duration.
const normalized = (value: string): string => value.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu, '');
const artistsOf = (song: SongResult): string[] => song.artists.map(artist => normalized(artist.name)).filter(Boolean).sort();

/** Returns a duration distance for a safe match, or null for a different/ambiguous recording. */
export const audioMatchDistance = (original: SongResult, candidate: SongResult): number | null => {
    const title = normalized(original.name);
    if (!title || title !== normalized(candidate.name)) return null;
    const artists = artistsOf(original);
    if (!artists.length || JSON.stringify(artists) !== JSON.stringify(artistsOf(candidate))) return null;
    if (!(original.durationMs > 0) || !(candidate.durationMs > 0)) return null;
    const distance = Math.abs(original.durationMs - candidate.durationMs);
    return distance <= Math.min(5000, original.durationMs * 0.025) ? distance : null;
};
