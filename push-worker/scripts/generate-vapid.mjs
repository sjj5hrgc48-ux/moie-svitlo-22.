import { generateKeyPairSync } from 'node:crypto';

const pair = generateKeyPairSync('ec', {
  namedCurve: 'prime256v1',
  publicKeyEncoding: { format: 'jwk' },
  privateKeyEncoding: { format: 'jwk' }
});
const publicKeyBytes = Buffer.concat([
  Buffer.from([0x04]),
  Buffer.from(pair.publicKey.x, 'base64url'),
  Buffer.from(pair.publicKey.y, 'base64url')
]);
const publicKey = publicKeyBytes.toString('base64url');
const privateKey = pair.privateKey.d;

if (publicKeyBytes.length !== 65 || Buffer.from(privateKey, 'base64url').length !== 32) {
  throw new Error('Generated VAPID key pair has an unexpected format.');
}

console.log('Create these two GitHub repository secrets. Do not commit either value.\n');
console.log('VAPID_PUBLIC_KEY=' + publicKey);
console.log('VAPID_PRIVATE_KEY=' + privateKey);
