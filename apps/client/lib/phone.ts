import { Linking } from "react-native";
import ArthashastraSms from "../modules/arthashastra-sms";
import { AUTHENTICATOR_PLAY_URL } from "./links";

/** What the setup steps ask of the phone: copy a key, open the authenticator app, or its page in the store. */
export async function copySensitive(text: string): Promise<boolean> {
  try {
    ArthashastraSms.copySensitive(text);
    return true;
  } catch {
    return false;
  }
}

/** Gives the setup link to the authenticator app. False when no app on the phone takes it. */
export async function linkAuthenticator(uri: string): Promise<boolean> {
  try {
    await Linking.openURL(uri);
    return true;
  } catch {
    return false;
  }
}

/** Whether a code app is on this phone. Null when that cannot be known. */
export function hasAuthenticator(): boolean | null {
  try {
    return ArthashastraSms.hasAuthenticator();
  } catch {
    return null;
  }
}

export const canOpenAuthenticator = true;

export function openAuthenticator(): boolean {
  try {
    return ArthashastraSms.openAuthenticator();
  } catch {
    return false;
  }
}

export const authenticatorStore = (): string => AUTHENTICATOR_PLAY_URL;
