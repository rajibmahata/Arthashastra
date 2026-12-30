import { requireNativeModule } from "expo-modules-core";

export interface RawSms {
  sender: string;
  body: string;
  receivedAtMs: number;
}

interface Native {
  hasPermission(): boolean;
  /** Only messages from these bank sender codes come back; personal texts never leave the native side. */
  readInbox(sinceMs: number, limit: number, bankHeaders: string[]): Promise<RawSms[]>;
  /** The bank sender codes the text receiver may wake the app for. */
  setBankHeaders(headers: string[]): void;
  /** Copies a key or a code, hidden from the clipboard preview. */
  copySensitive(text: string): void;
  /** True when an app that shows codes is on the phone. */
  hasAuthenticator(): boolean;
  /** False when Google Authenticator is not on the phone. */
  openAuthenticator(): boolean;
}

export default requireNativeModule<Native>("ArthashastraSms");
