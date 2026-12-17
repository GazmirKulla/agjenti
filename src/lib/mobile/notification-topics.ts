/**
 * What a member can switch on or off for one business on their phones (mobile_notification_preferences; no row
 * means on). The database keeps the same list in its checks; the app shows its own labels for each.
 */
export const notificationTopics = ["order", "booking", "handoff", "assistant", "notice"] as const;
export type NotificationTopic = (typeof notificationTopics)[number];
export const isNotificationTopic = (value: unknown): value is NotificationTopic =>
  typeof value === "string" && (notificationTopics as readonly string[]).includes(value);
