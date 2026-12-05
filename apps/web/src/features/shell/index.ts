export { ChannelSwitcher, type ChannelSwitcherProps } from './components/ChannelSwitcher';
export {
  CHANNEL_SWITCHER_NAME,
  CHANNEL_SWITCHER_PLACEHOLDER,
  channelHrefFor,
  channelIdOf,
  readStoredChannelChoice,
  resolveCurrentChannelId,
  storeChannelChoice,
} from './model/channelChoice';
export { useCurrentChannel, type CurrentChannelState } from './hooks/useCurrentChannel';
