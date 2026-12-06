const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

describe("PulseVault v2 Smart Contract", function () {
  let pulseVault;
  let owner, beneficiary, guardian1, guardian2, guardian3, stranger;
  const dummyPubKey = "0x0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";
  const dummyPubKey2 = "0x02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5";
  const dummyPubKey3 = "0x02f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9";
  const dummyPubKey4 = "0x03e743a60c004bc377f7fa20324707ee69b777a8fc591eefef0a48d88812239d1b";

  beforeEach(async function () {
    [owner, beneficiary, guardian1, guardian2, guardian3, stranger] = await ethers.getSigners();
    const PulseVaultFactory = await ethers.getContractFactory("PulseVault");
    pulseVault = await PulseVaultFactory.deploy();
    await pulseVault.waitForDeployment();
  });

  describe("Public Key Registry", function () {
    it("should allow accounts to register public keys", async function () {
      await expect(pulseVault.connect(beneficiary).registerPublicKey(dummyPubKey))
        .to.emit(pulseVault, "PublicKeyRegistered")
        .withArgs(beneficiary.address, dummyPubKey);

      expect(await pulseVault.encryptionKeys(beneficiary.address)).to.equal(dummyPubKey);
    });

    it("should revert if public key is empty", async function () {
      await expect(
        pulseVault.connect(beneficiary).registerPublicKey("0x")
      ).to.be.revertedWithCustomError(pulseVault, "PublicKeyRequired");
    });
  });

  describe("Multi-Vault Creation & Key Enforcement", function () {
    it("should reject vault creation if beneficiary has not registered an encryption key", async function () {
      // Register guardians but not beneficiary
      await pulseVault.connect(guardian1).registerPublicKey(dummyPubKey);
      await pulseVault.connect(guardian2).registerPublicKey(dummyPubKey2);

      const shares = [ethers.hexlify(ethers.toUtf8Bytes("share1")), ethers.hexlify(ethers.toUtf8Bytes("share2"))];

      await expect(
        pulseVault.connect(owner).createVault(
          beneficiary.address,
          [guardian1.address, guardian2.address],
          2,
          120,
          60,
          "ipfs://bafytest",
          shares
        )
      ).to.be.revertedWithCustomError(pulseVault, "BeneficiaryKeyNotRegistered")
        .withArgs(beneficiary.address);
    });

    it("should reject vault creation if any guardian has not registered an encryption key", async function () {
      await pulseVault.connect(beneficiary).registerPublicKey(dummyPubKey);
      await pulseVault.connect(guardian1).registerPublicKey(dummyPubKey);
      // guardian2 has not registered

      const shares = [ethers.hexlify(ethers.toUtf8Bytes("share1")), ethers.hexlify(ethers.toUtf8Bytes("share2"))];

      await expect(
        pulseVault.connect(owner).createVault(
          beneficiary.address,
          [guardian1.address, guardian2.address],
          2,
          120,
          60,
          "ipfs://bafytest",
          shares
        )
      ).to.be.revertedWithCustomError(pulseVault, "GuardianKeyNotRegistered")
        .withArgs(guardian2.address);
    });

    it("should reject invalid thresholds (0 or > guardian count)", async function () {
      await pulseVault.connect(beneficiary).registerPublicKey(dummyPubKey);
      await pulseVault.connect(guardian1).registerPublicKey(dummyPubKey);
      await pulseVault.connect(guardian2).registerPublicKey(dummyPubKey2);

      const shares = [ethers.hexlify(ethers.toUtf8Bytes("s1")), ethers.hexlify(ethers.toUtf8Bytes("s2"))];

      await expect(
        pulseVault.connect(owner).createVault(
          beneficiary.address,
          [guardian1.address, guardian2.address],
          0,
          120,
          60,
          "ipfs://bafytest",
          shares
        )
      ).to.be.revertedWithCustomError(pulseVault, "InvalidThreshold");

      await expect(
        pulseVault.connect(owner).createVault(
          beneficiary.address,
          [guardian1.address, guardian2.address],
          3, // > 2
          120,
          60,
          "ipfs://bafytest",
          shares
        )
      ).to.be.revertedWithCustomError(pulseVault, "InvalidThreshold");
    });

    it("should reject interval shorter than 10 seconds", async function () {
      await pulseVault.connect(beneficiary).registerPublicKey(dummyPubKey);
      await pulseVault.connect(guardian1).registerPublicKey(dummyPubKey);
      const shares = [ethers.hexlify(ethers.toUtf8Bytes("s1"))];

      await expect(
        pulseVault.connect(owner).createVault(
          beneficiary.address,
          [guardian1.address],
          1,
          9, // too short (< 10s)
          60,
          "ipfs://bafytest",
          shares
        )
      ).to.be.revertedWithCustomError(pulseVault, "IntervalTooShort");
    });

    it("should allow an owner to create multiple independent vaults", async function () {
      await pulseVault.connect(beneficiary).registerPublicKey(dummyPubKey);
      await pulseVault.connect(guardian1).registerPublicKey(dummyPubKey2);
      await pulseVault.connect(guardian2).registerPublicKey(dummyPubKey3);
      await pulseVault.connect(guardian3).registerPublicKey(dummyPubKey4);

      const sharesA = [ethers.hexlify(ethers.toUtf8Bytes("sA1")), ethers.hexlify(ethers.toUtf8Bytes("sA2"))];
      const sharesB = [
        ethers.hexlify(ethers.toUtf8Bytes("sB1")),
        ethers.hexlify(ethers.toUtf8Bytes("sB2")),
        ethers.hexlify(ethers.toUtf8Bytes("sB3")),
      ];

      // Create Vault 1
      const tx1 = await pulseVault.connect(owner).createVault(
        beneficiary.address,
        [guardian1.address, guardian2.address],
        2,
        300,
        60,
        "ipfs://vault1",
        sharesA
      );
      await expect(tx1).to.emit(pulseVault, "VaultCreated");

      // Create Vault 2 by the SAME owner
      const tx2 = await pulseVault.connect(owner).createVault(
        beneficiary.address,
        [guardian1.address, guardian2.address, guardian3.address],
        1, // threshold = 1
        600,
        120,
        "ipfs://vault2",
        sharesB
      );
      await expect(tx2).to.emit(pulseVault, "VaultCreated");

      const ownerVaults = await pulseVault.getOwnerVaults(owner.address);
      expect(ownerVaults.length).to.equal(2);
      expect(ownerVaults[0]).to.equal(1n);
      expect(ownerVaults[1]).to.equal(2n);

      const beneficiaryVaults = await pulseVault.getBeneficiaryVaults(beneficiary.address);
      expect(beneficiaryVaults.length).to.equal(2);

      const g3Vaults = await pulseVault.getGuardianVaults(guardian3.address);
      expect(g3Vaults.length).to.equal(1);
      expect(g3Vaults[0]).to.equal(2n);
    });
  });

  describe("Lifecycle, Voting & Resets", function () {
    const interval = 100;
    const gracePeriod = 50;
    let vaultId = 1n;

    beforeEach(async function () {
      await pulseVault.connect(beneficiary).registerPublicKey(dummyPubKey);
      await pulseVault.connect(guardian1).registerPublicKey(dummyPubKey2);
      await pulseVault.connect(guardian2).registerPublicKey(dummyPubKey3);

      const shares = [ethers.hexlify(ethers.toUtf8Bytes("shareG1")), ethers.hexlify(ethers.toUtf8Bytes("shareG2"))];

      await pulseVault.connect(owner).createVault(
        beneficiary.address,
        [guardian1.address, guardian2.address],
        2, // threshold = 2
        interval,
        gracePeriod,
        "ipfs://cid-v1",
        shares
      );
    });

    it("should start in Active status and not allow voting", async function () {
      expect(await pulseVault.statusOf(vaultId)).to.equal(1); // 1 = Active

      const rewrappedShare = ethers.hexlify(ethers.toUtf8Bytes("rewrappedForBeneficiary"));
      await expect(
        pulseVault.connect(guardian1).castVote(vaultId, rewrappedShare)
      ).to.be.revertedWithCustomError(pulseVault, "NotInVotingPeriod");
    });

    it("should transition to GracePeriod and not allow voting yet", async function () {
      // Advance time past interval (100s)
      await time.increase(105);
      expect(await pulseVault.statusOf(vaultId)).to.equal(2); // 2 = GracePeriod

      const rewrappedShare = ethers.hexlify(ethers.toUtf8Bytes("rewrappedForBeneficiary"));
      await expect(
        pulseVault.connect(guardian1).castVote(vaultId, rewrappedShare)
      ).to.be.revertedWithCustomError(pulseVault, "NotInVotingPeriod");
    });

    it("should transition to Voting once grace period expires and allow guardians to vote", async function () {
      // Advance time past interval + gracePeriod (100 + 50 = 150s)
      await time.increase(160);
      expect(await pulseVault.statusOf(vaultId)).to.equal(3); // 3 = Voting

      const share1 = ethers.hexlify(ethers.toUtf8Bytes("rewrappedShare1"));
      await expect(pulseVault.connect(guardian1).castVote(vaultId, share1))
        .to.emit(pulseVault, "VoteCast")
        .withArgs(vaultId, guardian1.address, 1, 1, 2);

      // Status is still Voting because threshold is 2
      expect(await pulseVault.statusOf(vaultId)).to.equal(3);

      // Guardian 1 cannot vote twice in the same round
      await expect(
        pulseVault.connect(guardian1).castVote(vaultId, share1)
      ).to.be.revertedWithCustomError(pulseVault, "AlreadyVotedThisRound");

      // Guardian 2 votes -> meets threshold 2 -> triggers release!
      const share2 = ethers.hexlify(ethers.toUtf8Bytes("rewrappedShare2"));
      await expect(pulseVault.connect(guardian2).castVote(vaultId, share2))
        .to.emit(pulseVault, "VaultReleased")
        .withArgs(vaultId, beneficiary.address);

      expect(await pulseVault.statusOf(vaultId)).to.equal(4); // 4 = Released

      // Beneficiary can fetch the released shares
      const releasedShares = await pulseVault.getReleasedShares(vaultId);
      expect(releasedShares.length).to.equal(2);
      expect(releasedShares[0]).to.equal(share1);
      expect(releasedShares[1]).to.equal(share2);
    });

    it("GAS-EFFICIENT HEARTBEAT RESET: checkIn should increment votingRound, wipe previous votes and reset status to Active", async function () {
      // Advance to Voting
      await time.increase(160);
      expect(await pulseVault.statusOf(vaultId)).to.equal(3); // Voting

      // Guardian 1 votes in round 1
      const share1 = ethers.hexlify(ethers.toUtf8Bytes("rewrappedShare1"));
      await pulseVault.connect(guardian1).castVote(vaultId, share1);

      let voteDetails = await pulseVault.getVoteDetails(vaultId);
      expect(voteDetails.currentRound).to.equal(1n);
      expect(voteDetails.votesCount).to.equal(1n);

      // Owner wakes up and checks in!
      const tx = await pulseVault.connect(owner).checkIn(vaultId);
      await expect(tx).to.emit(pulseVault, "CheckedIn");

      // Vault is immediately Active again!
      expect(await pulseVault.statusOf(vaultId)).to.equal(1); // Active

      // Advance into voting window again in the future
      await time.increase(160);
      expect(await pulseVault.statusOf(vaultId)).to.equal(3); // Voting

      voteDetails = await pulseVault.getVoteDetails(vaultId);
      expect(voteDetails.currentRound).to.equal(2n);
      expect(voteDetails.votesCount).to.equal(0n); // Votes cleanly reset without array deletion!

      // Guardian 1 CAN vote again in round 2!
      const share1Round2 = ethers.hexlify(ethers.toUtf8Bytes("rewrappedShare1_Round2"));
      await expect(pulseVault.connect(guardian1).castVote(vaultId, share1Round2))
        .to.emit(pulseVault, "VoteCast")
        .withArgs(vaultId, guardian1.address, 2, 1, 2);

      // Guardian 2 votes in round 2 to release
      const share2Round2 = ethers.hexlify(ethers.toUtf8Bytes("rewrappedShare2_Round2"));
      await pulseVault.connect(guardian2).castVote(vaultId, share2Round2);

      expect(await pulseVault.statusOf(vaultId)).to.equal(4); // Released

      // Check released shares contains only round 2 shares!
      const released = await pulseVault.getReleasedShares(vaultId);
      expect(released.length).to.equal(2);
      expect(released[0]).to.equal(share1Round2);
      expect(released[1]).to.equal(share2Round2);
    });

    it("should prevent stranger from voting or checking in", async function () {
      await time.increase(160);
      await expect(
        pulseVault.connect(stranger).checkIn(vaultId)
      ).to.be.revertedWithCustomError(pulseVault, "NotVaultOwner");

      const share = ethers.hexlify(ethers.toUtf8Bytes("share"));
      await expect(
        pulseVault.connect(stranger).castVote(vaultId, share)
      ).to.be.revertedWithCustomError(pulseVault, "NotGuardian");
    });

    it("should allow owner to rekey before release", async function () {
      const newShares = [ethers.hexlify(ethers.toUtf8Bytes("newG1")), ethers.hexlify(ethers.toUtf8Bytes("newG2"))];
      await pulseVault.connect(owner).rekey(vaultId, "ipfs://cid-v2", newShares);

      const vault = await pulseVault.getVault(vaultId);
      expect(vault.cid).to.equal("ipfs://cid-v2");
      expect(vault.votingRound).to.equal(2n);
    });
  });
});
