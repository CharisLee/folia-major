import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { omni } from '../../../../../services/onlineMusic/omni';
import { useAudioRoutingStore } from '../../../../../stores/useAudioRoutingStore';
import { Group, Row, Select, option, type SettingsGroupDef } from '../../kit';

// Settings half of audio routing; data stays under services/onlineMusic/audioRouting to preserve layer boundaries.
const GROUP: SettingsGroupDef = { id: 'sourceAudioRouting', titleKey: 'audioRouting.title', electronOnly: true };
export const AUDIO_ROUTING_OPTION = option(GROUP, 'preferredAudioSource', 'audioRouting.label');
const subscribe = (listener: () => void) => omni.subscribeProviders(listener);
const version = () => omni.getProviderRegistryVersion();

export const AudioRoutingGroup = () => {
    const { t } = useTranslation();
    useSyncExternalStore(subscribe, version);
    const routes = useAudioRoutingStore(state => state.routes);
    const setRoute = useAudioRoutingStore(state => state.setRoute);
    const sources = omni.audioRoutingSources();
    return (
        <Group def={GROUP} foot={t('audioRouting.hint')}>
            {sources.length === 0 && <Row label={t('audioRouting.empty')} />}
            {sources.map(source => {
                const selected = routes[source.providerId] ?? '';
                const targets = sources.filter(target => target.providerId !== source.providerId);
                const options = [
                    { value: '', label: t('audioRouting.original') },
                    ...targets.map(target => ({ value: target.providerId, label: target.shortNameKey ? t(target.shortNameKey) : target.shortName })),
                ];
                if (selected && !targets.some(target => target.providerId === selected)) {
                    options.push({ value: selected, label: t('audioRouting.unavailable', { source: selected }) });
                }
                return (
                    <Row key={source.providerId} label={source.shortNameKey ? t(source.shortNameKey) : source.shortName}>
                        <Select value={selected} options={options} onChange={target => setRoute(source.providerId, target)} name={t('audioRouting.label')} />
                    </Row>
                );
            })}
        </Group>
    );
};
