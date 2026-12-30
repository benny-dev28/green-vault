// What the page gets from claude.ai when it is hosted there.
export const claudeTags = true;
export const account = null;
export const askReview = null, google = null;
export const shares = null; // pages on claude.ai are shared from claude.ai's own menu
export const limits = { file: 32 * 1024 ** 2, target: 27e6, art: 64_000, any: false, note: 'Video, audio, images, PDF and text.' };
export const use = (name) => (globalThis.claude?.use ? claude.use(name).catch(() => null) : Promise.resolve(null));
export const signedOut = 'Sign in to claude.ai to open this vault. If you are signed in, refresh the page.';
export const blobUrl = (id) => `/_blob/${id}`;
export const blobLink = async (id) => blobUrl(id);
export async function saveBlob(id, filename) {
  const r = await fetch(blobUrl(id));
  if (!r.ok) throw new Error("Couldn't fetch that file. Refresh and try again.");
  await saveData(await r.blob(), filename);
}
export async function saveData(data, filename) {
  const d = await use('downloads');
  if (!d) throw new Error("Downloads aren't available in this view.");
  try { await d.save({ filename, data }); } catch (e) { if (!/declin|cancel|denied/i.test(`${e?.code} ${e?.message}`)) throw new Error("The download didn't start. Try again."); }
}
