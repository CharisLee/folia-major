import { Cable } from 'lucide-react';
import { omni } from '../../../services/onlineMusic/omni';
import { useAudioRoutingStore } from '../../../stores/useAudioRoutingStore';
import { useOnlineProviderAccountStore } from '../../../stores/useOnlineProviderAccountStore';
import { setStatusMessage } from '../../../stores/useStatusMessageStore';
import { defineCommand } from '../commandFactories';

// Direct command for the current source's audio preference. No shortcut: this takes an explicit source name.
export const audioRoutingCommand = defineCommand({
    id: 'playback-audio-source',
    group: 'playback',
    platform: ['electron'],
    title: 'Preferred audio source',
    description: 'Enter a source name or ID; enter original to restore the original source',
    keywords: ['audio routing', 'preferred audio', '播放音源', '优先音源', '取流音源'],
    icon: Cable,
    requiresInput: true,
    execute(input, context) {
        const from = useOnlineProviderAccountStore.getState().activeProviderId;
        const name = input.trim().toLowerCase();
        const original = name === 'original' || name === context.shared.t('audioRouting.original').toLowerCase();
        const sources = omni.audioRoutingSources();
        const target = sources.find(source => [source.providerId, source.displayName, source.shortName,
            source.shortNameKey ? context.shared.t(source.shortNameKey) : ''].some(value => value.toLowerCase() === name));
        if (!sources.some(source => source.providerId === from) || (!original && !target)) {
            setStatusMessage({ type: 'error', text: context.shared.t('audioRouting.invalid') });
            return false;
        }
        useAudioRoutingStore.getState().setRoute(from, original ? '' : target?.providerId ?? '');
        setStatusMessage({ type: 'success', text: context.shared.t('audioRouting.saved') });
        return true;
    },
});
