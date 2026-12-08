import { logger } from '../../config/logger.js';

/**
 * External delivery channels (email, SMS) sit behind one small interface:
 *
 *   { name: string, send(notification) => Promise<void> }
 *
 * The in-app notification (the database row) is always created. External
 * channels are extra. Adding a real email provider later means writing one
 * object with a `send` method and adding it to CHANNELS; no other code changes.
 *
 * The default "log" channel only records that an email WOULD be sent, without
 * the message text, so no personal content ends up in logs.
 */
const logEmailChannel = {
  name: 'email:log',
  async send(notification) {
    logger.info({ channel: 'email', userId: notification.userId, type: notification.type }, 'Email delivery simulated (no provider configured)');
  },
};

const CHANNELS = [logEmailChannel];

/** Delivers through every channel. A failing channel is logged and never blocks the others. */
export async function deliverExternally(notification) {
  await Promise.all(
    CHANNELS.map((channel) =>
      channel.send(notification).catch((err) => logger.warn({ channel: channel.name, err: err.message }, 'Notification channel failed')),
    ),
  );
}
