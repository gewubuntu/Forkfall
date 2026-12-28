import { recoverAddress, serializeSignature, size, sliceHex, hexToBigInt, hexToNumber, type Address, type Hex } from 'viem';

/** Hex of whole bytes. viem also takes a list of bytes or {r, s, yParity}, but a contract call and the archive can't. */
export const isSignature = (x: unknown): x is Hex => typeof x === 'string' && /^0x([0-9a-fA-F]{2})+$/.test(x);

/** Order of secp256k1. Every signature has a twin with n - s, and OpenZeppelin's ECDSA only takes the lower one. */
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

/**
 * An ordinary wallet's signature, written the way MatchSettlement checks it: s in the lower half, v 27 or 28. viem also
 * verifies the other spellings, and a result kept in one of those counts as signed here but reverts on-chain.
 * Null when `address` didn't sign `hash` as an ordinary wallet; a smart wallet's signature is for the chain to check.
 */
export async function walletSignature(address: Address, hash: Hex, signature: Hex): Promise<Hex | null> {
  if (size(signature) !== 65) return null;
  const signer = await recoverAddress({ hash, signature }).catch(() => null);
  if (signer?.toLowerCase() !== address.toLowerCase()) return null;
  const s = hexToBigInt(sliceHex(signature, 32, 64));
  const v = hexToNumber(sliceHex(signature, 64));
  const parity = v >= 27 ? v - 27 : v; // recoverAddress has refused anything but 0, 1, 27 and 28
  const high = s > N / 2n;
  return serializeSignature({ r: sliceHex(signature, 0, 32), s: `0x${(high ? N - s : s).toString(16).padStart(64, '0')}`, yParity: high ? 1 - parity : parity });
}
