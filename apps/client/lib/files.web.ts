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
