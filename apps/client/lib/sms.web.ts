import type { InboxReport } from "@arthashastra/core/src/agents/sms-sync";

/** Reading bank messages is an Android feature. */
export const smsSupported = false;
export const hasSmsPermission = async (): Promise<boolean> => false;
export const requestSmsPermission = async (): Promise<boolean> => false;
export const importSms = async (): Promise<InboxReport | null> => null;
export const requestSmsReceivePermission = async (): Promise<boolean> => false;
export const publishBankHeaders = (): void => undefined;
