import type { FoliumSourcePage, FoliumSourceSong } from '@folia/folium';
import type { LxPlatform } from './scripts.ts';

// Playback matching waits only briefly for each catalog; one slow platform must not discard faster answers.
export const matchCatalogs = async (
    platforms: LxPlatform[],
    search: (platform: LxPlatform) => Promise<FoliumSourcePage<FoliumSourceSong>>,
    timeoutMs = 6000,
): Promise<FoliumSourcePage<FoliumSourceSong>> => {
    const pages = await Promise.all(platforms.map(platform => new Promise<FoliumSourceSong[]>(resolve => {
        const timer = setTimeout(() => resolve([]), timeoutMs);
        Promise.resolve().then(() => search(platform)).then(
            page => { clearTimeout(timer); resolve(page.items); },
            () => { clearTimeout(timer); resolve([]); },
        );
    })));
    return { items: pages.flat(), hasMore: false };
};
