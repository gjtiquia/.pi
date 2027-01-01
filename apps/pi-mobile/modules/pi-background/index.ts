import { requireOptionalNativeModule } from 'expo';

export type BackgroundConfig = {
  accountId: string;
  url: string;
  token: string;
  userId: string;
  username: string;
  muted: string[];
  previews: boolean;
};

export type BackgroundStatus = {
  batteryExempt: boolean;
  notifications: boolean;
  running: boolean;
  connected: boolean;
};

type PiBackground = {
  getStatus(): BackgroundStatus;
  openBatterySettings(): void;
  openNotificationSettings(): void;
  start(config: BackgroundConfig): void;
  stop(): void;
  addListener(event: 'connection', callback: (event: { accountId: string; connected: boolean }) => void): { remove(): void };
};

const native = requireOptionalNativeModule<PiBackground>('PiBackground');

export function getStatus(): BackgroundStatus {
  return native?.getStatus() ?? { batteryExempt: false, notifications: false, running: false, connected: false };
}

export function openBatterySettings(): void {
  native?.openBatterySettings();
}

export function openNotificationSettings(): void {
  native?.openNotificationSettings();
}

export function start(config: BackgroundConfig): void {
  native?.start(config);
}

export function onConnection(callback: (event: { accountId: string; connected: boolean }) => void) {
  return native?.addListener('connection', callback);
}

export function stop(): void {
  native?.stop();
}
