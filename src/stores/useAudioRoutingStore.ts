import { create } from 'zustand';
import { readStoredString, setStoredString } from './storagePrimitives';

// Per-source audio preferences. Song identity, accounts and recommendations stay with the original source.
export const AUDIO_ROUTING_KEY = 'folia_audio_routing';

export const readAudioRoutes = (raw: string | null): Record<string, string> => {
    try {
        const value: unknown = JSON.parse(raw ?? '{}');
        if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
        return Object.fromEntries(Object.entries(value).filter(([from, to]) => (
            !['__proto__', 'prototype', 'constructor'].includes(from) && /^[\w-]{1,100}$/.test(from) && typeof to === 'string' && /^[\w-]{1,100}$/.test(to) && from !== to
        )));
    } catch {
        return {};
    }
};

interface AudioRoutingState {
    routes: Record<string, string>;
    revision: number;
    setRoute: (sourceId: string, targetId: string) => void;
}

export const useAudioRoutingStore = create<AudioRoutingState>((set, get) => ({
    revision: 0,
    routes: readAudioRoutes(readStoredString(AUDIO_ROUTING_KEY)),
    setRoute(sourceId, targetId) {
        const routes = Object.fromEntries(Object.entries(get().routes).filter(([id]) => id !== sourceId));
        if (targetId && targetId !== sourceId) routes[sourceId] = targetId;
        const checked = readAudioRoutes(JSON.stringify(routes));
        setStoredString(AUDIO_ROUTING_KEY, JSON.stringify(checked));
        set({ routes: checked, revision: get().revision + 1 });
    },
}));
