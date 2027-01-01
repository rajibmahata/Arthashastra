import * as DocumentPicker from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";

/** Android: writes the file to the app cache and opens the share sheet, so the person chooses where it goes (Drive, Files, email). */
export async function download(name: string, data: string | Uint8Array, mime: string): Promise<void> {
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  file.create();
  file.write(data);
  try {
    await Sharing.shareAsync(file.uri, { mimeType: mime, dialogTitle: name });
  } finally {
    if (file.exists) file.delete(); // do not leave a copy of financial data in the cache
  }
}

/** Opens the system file picker. Every file can be chosen: Android phones name the type of a bank file in many ways (an .xls
 * can arrive as text/html or octet-stream), so a filter would hide good files. The server tells what a file is. */
export async function pickNamedFile(accept: string): Promise<{ bytes: Uint8Array; name: string } | null> {
  void accept; // the browser uses it, see files.web.ts
  const res = await DocumentPicker.getDocumentAsync({ type: "*/*", copyToCacheDirectory: true, multiple: false });
  const asset = res.canceled ? null : res.assets[0];
  if (!asset) return null;
  const file = new File(asset.uri);
  try {
    return { bytes: await file.bytes(), name: asset.name };
  } finally {
    if (file.exists) file.delete();
  }
}

export async function pickFile(accept: string): Promise<Uint8Array | null> {
  return (await pickNamedFile(accept))?.bytes ?? null;
}

/** Android has one share sheet for every way out (WhatsApp, email, Drive, print), so there is no second button to save. */
export const canShareFiles = (name: string, mime: string): boolean => {
  void name;
  void mime;
  return true;
};
export const savesFiles = false;

const SHARED = "shared";
/** An app that was picked can read the file a little after the share sheet closed, so it is not removed at once. */
const KEEP_SHARED_MS = 5 * 60_000;
let clearing: ReturnType<typeof setTimeout> | undefined;

/** Removes what was shared before. Also called when the app starts, in case it was closed before the timer. */
export function clearShared(): void {
  clearTimeout(clearing);
  const dir = new Directory(Paths.cache, SHARED);
  if (dir.exists) dir.delete();
}

/** Opens the share sheet with a file. The copy stays in the private cache of the app for 5 minutes. */
export async function shareFile(name: string, data: Uint8Array, mime: string): Promise<void> {
  clearShared();
  const dir = new Directory(Paths.cache, SHARED);
  dir.create({ intermediates: true });
  const file = new File(dir, name);
  file.create();
  file.write(data);
  clearing = setTimeout(clearShared, KEEP_SHARED_MS);
  await Sharing.shareAsync(file.uri, { mimeType: mime, dialogTitle: name });
}
