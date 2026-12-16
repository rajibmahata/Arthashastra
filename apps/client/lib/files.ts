import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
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

/** Opens the system file picker. `accept` is a web style list (".pdf,.csv"); on Android it is mapped to types. */
export async function pickNamedFile(accept: string): Promise<{ bytes: Uint8Array; name: string } | null> {
  const types = accept.includes("application/") || accept.includes("*/") ? "*/*" : ["application/pdf", "text/csv", "text/comma-separated-values", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/octet-stream"];
  const res = await DocumentPicker.getDocumentAsync({ type: types, copyToCacheDirectory: true, multiple: false });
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
