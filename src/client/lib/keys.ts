/** Un testo in base64 su righe da 64 caratteri, come nei file .pem. */
const pem = (label: string, data: ArrayBuffer) => {
  const text = btoa(
    Array.from(new Uint8Array(data), (byte) => String.fromCharCode(byte)).join(
      '',
    ),
  );
  return [
    `-----BEGIN ${label}-----`,
    ...text.match(/.{1,64}/g)!,
    `-----END ${label}-----`,
  ].join('\n');
};

/**
 * Le chiavi per l'app di Enable Banking, uguali a quelle che creerebbe il loro
 * pannello. Nascono nel browser perché sul Worker costerebbero troppo tempo.
 */
export async function createKeys() {
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 4096,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const [publicKey, privateKey] = await Promise.all([
    crypto.subtle.exportKey('spki', pair.publicKey),
    crypto.subtle.exportKey('pkcs8', pair.privateKey),
  ]);
  return {
    publicKey: pem('PUBLIC KEY', publicKey),
    privateKey: pem('PRIVATE KEY', privateKey),
  };
}

/** Un segreto casuale di 48 caratteri. */
export const randomSecret = () =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(36))));
