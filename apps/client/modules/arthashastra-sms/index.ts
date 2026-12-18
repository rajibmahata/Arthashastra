import { requireNativeModule } from "expo-modules-core";

export interface RawSms {
  sender: string;
  body: string;
  receivedAtMs: number;
}

interface Native {
  hasPermission(): boolean;
  readInbox(sinceMs: number, limit: number): Promise<RawSms[]>;
  /** The bank sender codes the text receiver may wake the app for. */
  setBankHeaders(headers: string[]): void;
}

export default requireNativeModule<Native>("ArthashastraSms");
