/** Basta per leggere uno scontrino lungo o una pagina e pesa meno di un megabyte. */
const LONGEST_SIDE = 2000;

/** La foto rimpicciolita e raddrizzata, senza luogo né dati del telefono. */
export async function shrink(file: File): Promise<string> {
  let photo: ImageBitmap;
  try {
    photo = await createImageBitmap(file);
  } catch {
    throw new Error('Non riesco ad aprire questa foto. Provane un’altra.');
  }
  const scale = Math.min(1, LONGEST_SIDE / Math.max(photo.width, photo.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(photo.width * scale);
  canvas.height = Math.round(photo.height * scale);
  canvas.getContext('2d')!.drawImage(photo, 0, 0, canvas.width, canvas.height);
  photo.close();
  return canvas.toDataURL('image/jpeg', 0.8);
}
