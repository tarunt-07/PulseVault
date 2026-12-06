const hre = require("hardhat");
const fs = require("fs");
const path = require("path");

async function main() {
  console.log("Deploying PulseVault v2 to network:", hre.network.name);

  const PulseVault = await hre.ethers.getContractFactory("PulseVault");
  const pulseVault = await PulseVault.deploy();
  await pulseVault.waitForDeployment();

  const address = await pulseVault.getAddress();
  console.log(">>> PulseVault deployed to:", address);

  // Sync address and ABI to frontend lib directory
  const frontendDir = path.join(__dirname, "..", "frontend", "src", "lib");
  if (!fs.existsSync(frontendDir)) {
    fs.mkdirSync(frontendDir, { recursive: true });
  }

  const artifactPath = path.join(__dirname, "..", "artifacts", "contracts", "PulseVault.sol", "PulseVault.json");
  if (fs.existsSync(artifactPath)) {
    const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf8"));
    fs.writeFileSync(
      path.join(frontendDir, "PulseVaultAbi.json"),
      JSON.stringify(artifact.abi, null, 2)
    );
  }

  fs.writeFileSync(
    path.join(frontendDir, "contractAddress.json"),
    JSON.stringify({ address, chainId: hre.network.config.chainId || 31337 }, null, 2)
  );

  console.log(">>> Exported ABI and address to frontend/src/lib/");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
