# 🛡️ PulseVault v2 — Decentralized Dead Man's Switch & Cryptographic Will

**PulseVault v2** is a production-grade, decentralized dead man's switch and digital inheritance DApp built on Ethereum. It pairs client-side AES-256-GCM file encryption, $(M, N)$ Shamir Secret Sharing over $\text{GF}(256)$, and ECIES asymmetric key wrapping with on-chain round-based guardian consensus.

---

## ⚡ Architectural Fixes & Key Enhancements (v2)

### 1. Multi-Vault Architecture
- **Problem in v1:** The contract mapped an owner directly to a single vault (`mapping(address => Vault)`), preventing users from setting up multiple wills or separate vaults for different heirs.
- **Solution in v2:**
  - Auto-incrementing `uint256 nextVaultId = 1`.
  - Independent storage: `mapping(uint256 => Vault) public vaults;`.
  - Role index mappings: `ownerVaultIds`, `beneficiaryVaultIds`, and `guardianVaultIds`.
  - An owner can deploy unlimited distinct vaults with different beneficiaries, guardians, and parameters.
  - The frontend features a live **Vault Switcher & Card Grid** to inspect and manage all associated vaults.

### 2. On-Chain Public Key Registry & Strict Encryption Enforcement
- **Problem in v1:** If a participant hadn't registered or duplicate/invalid shares were passed, `combine()` crashed with `"division by zero in GF(256)"`.
- **Solution in v2:**
  - Global on-chain registry: `mapping(address => bytes) public encryptionKeys;`.
  - Deterministic keypair derivation using EIP-191 personal sign: `"PulseVault Client Encryption Key Derivation v1"`.
  - Strict contract enforcement in `createVault()`:
    ```solidity
    if (encryptionKeys[beneficiary].length == 0) revert BeneficiaryKeyNotRegistered(beneficiary);
    if (encryptionKeys[guardian].length == 0) revert GuardianKeyNotRegistered(guardian);
    ```
  - **Inline Frontend Pre-Check:** The UI validates on-chain keys before allowing submission, presenting explicit warning badges if any address has not registered.
  - **Shamir Robustness:** Automatic deduplication by $x$-coordinate, input validation, and user-friendly error banners if shares are insufficient.

### 3. Round-Based Voting & Gas-Efficient Heartbeat Resets
- **Problem in v1:** Voting state persisted across heartbeat check-ins, causing stale votes and tie bugs. Clearing arrays was gas-prohibitive.
- **Solution in v2:**
  - Every vault tracks a `uint256 votingRound`.
  - Votes are scoped per round: `hasVoted[vaultId][round][guardian]` and `roundVotes[vaultId][round]`.
  - **State Transitions:**
    - `ACTIVE`: `block.timestamp <= lastCheckIn + interval`
    - `GRACE_PERIOD`: `block.timestamp > lastCheckIn + interval && block.timestamp <= lastCheckIn + interval + gracePeriod`
    - `VOTING`: `block.timestamp > lastCheckIn + interval + gracePeriod && !isReleased`
    - `RELEASED`: Consensus threshold met
  - Guardians can strictly vote only during `VOTING`.
  - **O(1) Heartbeat Reset:** Calling `checkIn(vaultId)` updates `lastCheckIn = block.timestamp` and increments `votingRound++`, instantly wiping prior guardian votes without costly array deletes.

### 4. Threshold & Parameter Validation
- Supports thresholds from $1$ up to total guardian count: `require(threshold >= 1 && threshold <= guardians.length)`.
- Configurable intervals (down to 60s) for rapid testing.

---

## 🏗️ Technology Stack

| Layer | Technologies |
|---|---|
| **Smart Contracts** | Solidity (`^0.8.24`), Hardhat, OpenZeppelin (`ReentrancyGuard`) |
| **Cryptography** | Client-side AES-256-GCM (`SubtleCrypto`), Shamir's Secret Sharing over $\text{GF}(256)$, ECIES (`@noble/curves/secp256k1`, `@noble/hashes`) |
| **Frontend** | React (Vite), ethers.js (v6), Lucide React, Cyberpunk Aurora Dark Theme matching `localhost:5173` |
| **Storage** | IPFS via Pinata with transparent `localStorage` (`local://`) fallback |

---

## 📁 Project Structure

```text
PulseVault v2/
├── contracts/
│   └── PulseVault.sol         # Multi-vault, registry & round-based voting contract
├── frontend/
│   ├── index.html
│   ├── package.json
│   ├── vite.config.js
│   └── src/
│       ├── App.jsx             # Top bar, network switcher & role tabs
│       ├── main.jsx
│       ├── index.css           # Cyberpunk neon dark mode theme
│       ├── components/
│       │   ├── ui.jsx          # Reusable UI primitives, badges & toasts
│       │   ├── OwnerHub.jsx    # Multi-vault management, check-in & deploy wizard
│       │   ├── GuardianPortal.jsx   # Guardian consignment & voting console
│       │   └── BeneficiaryPortal.jsx # Inherited vaults & 1-click decrypt
│       └── lib/
│           ├── contract.js     # ethers.js v6 instance & custom error parser
│           ├── keys.js         # Deterministic secp256k1 key derivation
│           ├── shamir.js       # GF(256) Shamir Secret Sharing
│           ├── crypto.js       # AES-256-GCM & ECIES asymmetric encryption
│           ├── ipfs.js         # IPFS / LocalStorage storage adapter
│           ├── toast.js        # Reactive toast notifications
│           └── PulseVaultAbi.json
├── scripts/
│   ├── deploy.js               # Deployment & auto ABI/address sync
│   └── seed.js                 # Automated local multi-account demo seed
├── test/
│   ├── PulseVault.test.js      # Contract unit & integration tests
│   └── crypto.test.js          # Cryptography & Shamir recovery tests
├── hardhat.config.cjs
└── package.json
```

---

## 🚀 Quick Start & Local Demo Guide

### 1. Install Dependencies
```bash
# Install root (Hardhat) dependencies
npm install

# Install frontend dependencies
npm --prefix frontend install
```

### 2. Run Test Suite
Verify that all 18 smart contract and cryptographic tests pass:
```bash
npm test
```

### 3. Start Local Hardhat Node
In Terminal 1:
```bash
npx hardhat node
```
This runs a local EVM node at `http://127.0.0.1:8545` with chain ID `31337`.

### 4. Deploy Contract & Seed Demo Accounts
In Terminal 2:
```bash
npm run seed:local
```
This command automatically:
1. Deploys `PulseVault.sol`.
2. Syncs the address and ABI to `frontend/src/lib/`.
3. Derives encryption keys for 5 test accounts (Owner, Beneficiary, Guardians 1, 2, 3) and registers them on-chain.
4. Creates 2 active vaults with encrypted demo payloads and Shamir key shares.

### 5. Launch the Frontend
In Terminal 2:
```bash
npm run frontend
```
Open **[http://localhost:5173](http://localhost:5173)** in your browser.

---

## 🔑 Demo Account Profiles (MetaMask)

Import these private keys into MetaMask connected to **Localhost 8545** (Chain ID `31337`):

| Role | Address | Private Key |
|---|---|---|
| **Owner** | `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` | `0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80` |
| **Beneficiary** | `0x70997970C51812dc3A010C7d01b50e0d17dc79C8` | `0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d` |
| **Guardian 1** | `0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC` | `0x5de4111afa1a4b94908f83103eb294414ac282f00d82736cb4dd875a1e50a22a` |
| **Guardian 2** | `0x90F79bf6EB2c4f870365E785982E1f101E93b906` | `0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6` |
| **Guardian 3** | `0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65` | `0x47e179ec197488593b100287e90377c6b1a00640e1d6320a554e70059d129023` |

---

## 🧪 Testing the Complete Dead Man's Switch Flow

1. **Owner Hub:**
   - Connect Account #0.
   - Switch between **Vault #1** and **Vault #2**.
   - Notice the live countdown timer ticking down.
   - Click **Check In (Heartbeat Pulse)** to reset the timer and increment the voting round.
   - Deploy a new 3rd vault using the wizard. Notice the **Verify On-Chain Keys** validation feature.

2. **Triggering Voting Period:**
   - To advance time beyond the interval + grace period on your local node, you can run:
     ```bash
     npx hardhat eval "network.provider.send('evm_increaseTime', [400]); network.provider.send('evm_mine')" --network localhost
     ```
   - Refresh the page: the status badge turns pink (**Voting Open**).

3. **Guardian Portal:**
   - Switch MetaMask to **Guardian 1** (`0x3C44...`).
   - The vault card shows "Voting Open".
   - Click **Confirm Passing & Release Shamir Share**.
   - Guardian 1's share is decrypted client-side and re-wrapped for the beneficiary. Vote count updates to `1 / 2`.
   - Switch MetaMask to **Guardian 2** (`0x90F7...`).
   - Click **Confirm Passing & Release Shamir Share**. Vote count reaches `2 / 2` and vault status becomes **Released**!

4. **Beneficiary Portal:**
   - Switch MetaMask to **Beneficiary** (`0x7099...`).
   - Go to **Beneficiary Portal**.
   - The status badge is green (**Released**).
   - Click **Reconstruct Secret & Download File**.
   - The client fetches the released shares, combines them via Shamir GF(256), recovers the master AES key, decrypts the ciphertext, and triggers an instant browser download of the decrypted plaintext!

---

## 🔒 Security Principles

- **Zero-Knowledge to Nodes & Smart Contracts:** The plaintext and master AES key never leave the browser. The smart contract only stores ECIES-wrapped shares and encrypted ciphertext references.
- **Collusion-Resistant $(M, N)$ Threshold:** Fewer than $M$ guardians have zero mathematical knowledge of the AES key.
- **Self-Healing Heartbeat:** If an owner recovers before consensus is achieved, checking in resets the timer and wipes all votes in $O(1)$ gas.
