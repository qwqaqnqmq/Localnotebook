import { createElectronAdapter } from './electronAdapter';
import { createMobileAdapter } from './mobileAdapter';
import { PlatformAPI } from './types';

export type { IndexProgress, PlatformAPI } from './types';

export const platform: PlatformAPI =
  typeof window !== 'undefined' && window.electronAPI
    ? createElectronAdapter()
    : createMobileAdapter();
