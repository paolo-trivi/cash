import { useRef, useState } from 'react';
import { Camera } from 'lucide-react';
import type { Receipt } from '@domain/receipts';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { api } from '@/lib/api';

/** Basta per leggere uno scontrino lungo e pesa meno di un megabyte. */
const LONGEST_SIDE = 2000;

/** La foto rimpicciolita e raddrizzata, senza luogo né dati del telefono. */
async function shrink(file: File): Promise<string> {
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

/** Scatta o sceglie la foto di uno scontrino e ne restituisce i dati. */
export function ReceiptScan({ onRead }: { onRead: (read: Receipt) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string>();
  const scan = async (file: File) => {
    setReading(true);
    setError(undefined);
    try {
      const read = await api<Receipt>('POST', '/receipts/scan', {
        image: await shrink(file),
      });
      if (read.amount === null && !read.merchant)
        throw new Error(
          'Non trovo uno scontrino leggibile. Riprova con più luce e con tutto lo scontrino nella foto.',
        );
      onRead(read);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setReading(false);
    }
  };
  return (
    <div className="grid gap-2">
      <input
        ref={input}
        type="file"
        // Senza `capture` il telefono propone sia la fotocamera sia la galleria.
        accept="image/*"
        className="hidden"
        aria-label="Foto dello scontrino"
        onChange={(event) => {
          const file = event.target.files?.[0];
          // La stessa foto si può scegliere di nuovo.
          event.target.value = '';
          if (file) void scan(file);
        }}
      />
      <Button
        type="button"
        variant="outline"
        className="w-full max-md:h-12"
        disabled={reading}
        onClick={() => input.current?.click()}
      >
        {reading ? <Spinner /> : <Camera aria-hidden="true" />}
        {reading ? 'Leggo lo scontrino…' : 'Fotografa lo scontrino'}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
