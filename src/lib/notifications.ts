export function isPushSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getPushPermission(): NotificationPermission | 'unsupported' {
  if (!isPushSupported()) return 'unsupported';
  return Notification.permission;
}

export async function requestPushPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!isPushSupported()) return 'unsupported';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function sendDesktopNotification(title: string, body: string, tag?: string): void {
  if (!isPushSupported() || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(title, {
      body,
      tag: tag || 'playvoice-alert',
      silent: false,
    });
    n.onclick = () => {
      window.focus();
      n.close();
    };
    window.setTimeout(() => n.close(), 6000);
  } catch {
    // Ignore restricted iframe notification exceptions
  }
}
