const hre = require("hardhat");
const { secp256k1 } = require("@noble/curves/secp256k1");
const { sha256 } = require("@noble/hashes/sha256");
const fs = require("fs");
const path = require("path");

const KEY_DERIVATION_MESSAGE = "PulseVault Client Encryption Key Derivation v1";

function bytesToHex(bytes) {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function deriveKeysForSigner(signer) {
  const signature = await signer.signMessage(KEY_DERIVATION_MESSAGE);
  const seed = Buffer.from(signature);
  let privateKey = sha256(seed);
  while (!secp256k1.utils.isValidPrivateKey(privateKey)) {
    privateKey = sha256(privateKey);
  }
  const publicKey = secp256k1.getPublicKey(privateKey, true);
  return {
    privateKeyHex: "0x" + bytesToHex(privateKey),
    publicKeyHex: "0x" + bytesToHex(publicKey),
  };
}

async function main() {
  console.log("==================================================");
  console.log("PulseVault v2 — Automated Local Seed & Demo Setup");
  console.log("==================================================");

  const signers = await hre.ethers.getSigners();
  const [owner, beneficiary, guardian1, guardian2, guardian3] = signers;

  // 1. Deploy or locate PulseVault contract
  let contractAddress;
  const configPath = path.join(__dirname, "..", "frontend", "src", "lib", "contractAddress.json");
  if (fs.existsSync(configPath)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(configPath, "utf8"));
      contractAddress = cfg.address;
    } catch {}
  }

  let pulseVault;
  if (contractAddress && contractAddress !== "") {
    try {
      pulseVault = await hre.ethers.getContractAt("PulseVault", contractAddress);
      // test call
      await pulseVault.nextVaultId();
      console.log("Found existing contract at:", contractAddress);
    } catch {
      pulseVault = null;
    }
  }

  if (!pulseVault) {
    console.log("Deploying new PulseVault contract...");
    const Factory = await hre.ethers.getContractFactory("PulseVault");
    pulseVault = await Factory.deploy();
    await pulseVault.waitForDeployment();
    contractAddress = await pulseVault.getAddress();
    console.log("Deployed PulseVault at:", contractAddress);

    // Save to frontend config
    fs.writeFileSync(
      configPath,
      JSON.stringify({ address: contractAddress, chainId: 31337 }, null, 2)
    );
  }

  console.log("\n1. Deriving & Registering Public Keys On-Chain...");
  const accounts = [
    { label: "Owner", signer: owner },
    { label: "Beneficiary", signer: beneficiary },
    { label: "Guardian 1", signer: guardian1 },
    { label: "Guardian 2", signer: guardian2 },
    { label: "Guardian 3", signer: guardian3 },
  ];

  const keys = {};
  for (const acc of accounts) {
    const keypair = await deriveKeysForSigner(acc.signer);
    keys[acc.signer.address] = keypair;

    const existingKey = await pulseVault.encryptionKeys(acc.signer.address);
    if (!existingKey || existingKey === "0x") {
      const tx = await pulseVault.connect(acc.signer).registerPublicKey(keypair.publicKeyHex);
      await tx.wait();
      console.log(`  ✓ ${acc.label} (${acc.signer.address.slice(0, 8)}…) registered public key.`);
    } else {
      console.log(`  ✓ ${acc.label} already has registered public key.`);
    }
  }

  console.log("\n2. Creating Demo Multi-Vaults...");

  // Vault #1: Owner -> Beneficiary, Guardians: [G1, G2], threshold: 2, interval: 300s (5m), grace: 60s
  const dummyShares1 = [
    hre.ethers.hexlify(Buffer.from("wrapped_share_1_for_guardian_1_encrypted_blob")),
    hre.ethers.hexlify(Buffer.from("wrapped_share_2_for_guardian_2_encrypted_blob")),
  ];

  const tx1 = await pulseVault.connect(owner).createVault(
    beneficiary.address,
    [guardian1.address, guardian2.address],
    2,
    300,
    60,
    "local://demo-vault-alpha#name=Top-Secret-Legacy-Vault-Alpha.txt",
    dummyShares1
  );
  await tx1.wait();
  console.log("  ✓ Created Vault #1: 'Top-Secret-Legacy-Vault-Alpha.txt' (Threshold: 2 of 2, Interval: 300s)");

  // Vault #2: Owner -> Beneficiary, Guardians: [G1, G2, G3], threshold: 2, interval: 600s (10m), grace: 120s
  const dummyShares2 = [
    hre.ethers.hexlify(Buffer.from("wrapped_share_1_for_vault_2")),
    hre.ethers.hexlify(Buffer.from("wrapped_share_2_for_vault_2")),
    hre.ethers.hexlify(Buffer.from("wrapped_share_3_for_vault_2")),
  ];

  const tx2 = await pulseVault.connect(owner).createVault(
    beneficiary.address,
    [guardian1.address, guardian2.address, guardian3.address],
    2,
    600,
    120,
    "local://demo-vault-beta#name=Master-Crypto-Keys-Backup.txt",
    dummyShares2
  );
  await tx2.wait();
  console.log("  ✓ Created Vault #2: 'Master-Crypto-Keys-Backup.txt' (Threshold: 2 of 3, Interval: 600s)");

  console.log("\n==================================================");
  console.log("DEMO ACCOUNTS (Import these into MetaMask):");
  console.log("==================================================");
  console.log("Network RPC URL:  http://127.0.0.1:8545");
  console.log("Chain ID:        31337");
  console.log("Contract Address:", contractAddress);
  console.log("--------------------------------------------------");
  console.log("Account #0 (Owner):");
  console.log("  Address:    ", owner.address);
  console.log("  Private Key:", "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
  console.log("Account #1 (Beneficiary):");
  console.log("  Address:    ", beneficiary.address);
  console.log("  Private Key:", "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
  console.log("Account #2 (Guardian 1):");
  console.log("  Address:    ", guardian1.address);
  console.log("  Private Key:", "0x5de4111afa1a4b94908f83103eb294414ac282f00d82736cb4dd875a1e50a22a");
  console.log("Account #3 (Guardian 2):");
  console.log("  Address:    ", guardian2.address);
  console.log("  Private Key:", "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6");
  console.log("Account #4 (Guardian 3):");
  console.log("  Address:    ", guardian3.address);
  console.log("  Private Key:", "0x47e179ec197488593b100287e90377c6b1a00640e1d6320a554e70059d129023");
  console.log("==================================================");
}

main().catch((err) => {
  console.error("Seed error:", err);
  process.exit(1);
});
