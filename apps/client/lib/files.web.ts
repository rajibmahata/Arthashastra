/** Saves bytes or text as a file in the browser. */
export async function download(name: string, data: string | Uint8Array, mime: string): Promise<void> {
  const blob = new Blob([data as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Lets the person pick one file; resolves with its bytes and name, or null when they cancel. */
export function pickNamedFile(accept: string): Promise<{ bytes: Uint8Array; name: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = async () => {
      const f = input.files?.[0];
      resolve(f ? { bytes: new Uint8Array(await f.arrayBuffer()), name: f.name } : null);
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
}

export async function pickFile(accept: string): Promise<Uint8Array | null> {
  return (await pickNamedFile(accept))?.bytes ?? null;
}

const asFile = (name: string, data: Uint8Array, mime: string): File => new File([data as BlobPart], name, { type: mime });

/** A browser on a phone, and some on a laptop, can hand a file to other apps. The others only save it. */
export function canShareFiles(name: string, mime: string): boolean {
  return typeof navigator.canShare === "function" && navigator.canShare({ files: [asFile(name, new Uint8Array(1), mime)] });
}
export const savesFiles = true;

export function clearShared(): void {
  // Nothing is kept: the browser hands the file over from memory.
}

export async function shareFile(name: string, data: Uint8Array, mime: string): Promise<void> {
  try {
    await navigator.share({ files: [asFile(name, data, mime)], title: name });
  } catch (e) {
    if ((e as Error).name !== "AbortError") throw e; // closing the share sheet is not an error
  }
}
