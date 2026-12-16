import { requireNativeModule } from "expo-modules-core";

export interface RawSms {
  sender: string;
  body: string;
  receivedAtMs: number;
}

interface Native {
  hasPermission(): boolean;
  readInbox(sinceMs: number, limit: number): Promise<RawSms[]>;
}

export default requireNativeModule<Native>("ArthashastraSms");
