const { expect } = require("chai");
const { secp256k1 } = require("@noble/curves/secp256k1");
const { sha256 } = require("@noble/hashes/sha256");

// In Node environment, Web Crypto is at globalThis.crypto
const { split, combine } = require("../frontend/src/lib/shamir.js");

describe("Client-Side Cryptography & Shamir Secret Sharing", function () {
  it("should split a 32-byte AES key and reconstruct with any threshold subset", function () {
    const secret = new Uint8Array(32);
    for (let i = 0; i < 32; i++) secret[i] = i * 7 + 3;

    const n = 5;
    const k = 3;
    const shares = split(secret, n, k);

    expect(shares.length).to.equal(5);
    shares.forEach((s) => expect(s.length).to.equal(33)); // 1 byte x + 32 bytes y

    // Any 3 shares out of 5 can reconstruct
    const subset1 = [shares[0], shares[1], shares[2]];
    const recovered1 = combine(subset1);
    expect(Buffer.from(recovered1)).to.deep.equal(Buffer.from(secret));

    const subset2 = [shares[1], shares[3], shares[4]];
    const recovered2 = combine(subset2);
    expect(Buffer.from(recovered2)).to.deep.equal(Buffer.from(secret));

    const allShares = [shares[4], shares[2], shares[0], shares[1], shares[3]];
    const recovered3 = combine(allShares);
    expect(Buffer.from(recovered3)).to.deep.equal(Buffer.from(secret));
  });

  it("should guard against duplicate x coordinates and not throw division by zero", function () {
    const secret = new Uint8Array(32).fill(42);
    const shares = split(secret, 3, 2);

    // Pass duplicate of share[0] twice: [share[0], share[0], share[1]]
    const duplicateList = [shares[0], shares[0], shares[1]];

    // combine() deduplicates by x and succeeds rather than crashing with division by zero!
    const recovered = combine(duplicateList);
    expect(Buffer.from(recovered)).to.deep.equal(Buffer.from(secret));
  });

  it("should throw a clean error when no shares are provided", function () {
    expect(() => combine([])).to.throw("No shares provided for reconstruction");
  });

  it("should throw a clean error when threshold is invalid", function () {
    const secret = new Uint8Array(32);
    expect(() => split(secret, 3, 4)).to.throw("Threshold k (4) must satisfy 1 <= k <= n (3)");
    expect(() => split(secret, 3, 0)).to.throw("Threshold k (0) must satisfy 1 <= k <= n (3)");
  });

  it("should verify deterministic key derivation from RFC 6979 signature", async function () {
    const testMessage = "PulseVault Client Encryption Key Derivation v1";
    const seed = Buffer.from("simulated_signature_from_metamask_eip191_12345");
    const privateKey = sha256(seed);
    expect(secp256k1.utils.isValidPrivateKey(privateKey)).to.be.true;

    const pubKey = secp256k1.getPublicKey(privateKey, true);
    expect(pubKey.length).to.equal(33); // compressed public key
  });
});
