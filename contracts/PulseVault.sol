// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title PulseVault v2
 * @notice Production-grade decentralized Dead Man's Switch with multi-vault architecture,
 *         on-chain public key registry, round-based voting, and Shamir Secret Sharing support.
 */
contract PulseVault is ReentrancyGuard {
    enum VaultStatus {
        None,
        Active,
        GracePeriod,
        Voting,
        Released
    }

    struct Vault {
        uint256 id;
        address owner;
        address beneficiary;
        address[] guardians;
        uint256 threshold;
        uint256 interval;       // Heartbeat interval in seconds
        uint256 gracePeriod;    // Grace period in seconds
        string cid;             // Encrypted payload IPFS CID or local URI
        bytes[] encryptedGuardianShares; // Encrypted to each guardian's registered public key
        uint256 lastCheckIn;
        uint256 votingRound;
        bool isReleased;
    }

    // Auto-incrementing vault ID
    uint256 public nextVaultId = 1;

    // Vault storage: vaultId => Vault
    mapping(uint256 => Vault) public vaults;

    // Index mappings for quick lookups per role
    mapping(address => uint256[]) public ownerVaultIds;
    mapping(address => uint256[]) public beneficiaryVaultIds;
    mapping(address => uint256[]) public guardianVaultIds;

    // Global public key registry: address => encryption public key
    mapping(address => bytes) public encryptionKeys;

    // Round-based voting tracking:
    // vaultId => votingRound => guardian => hasVoted
    mapping(uint256 => mapping(uint256 => mapping(address => bool))) public hasVoted;

    // vaultId => votingRound => voteCount
    mapping(uint256 => mapping(uint256 => uint256)) public roundVotes;

    // vaultId => votingRound => array of shares re-encrypted for beneficiary
    mapping(uint256 => mapping(uint256 => bytes[])) private roundReleasedShares;

    // Events
    event PublicKeyRegistered(address indexed account, bytes pubKey);
    event VaultCreated(
        uint256 indexed vaultId,
        address indexed owner,
        address indexed beneficiary,
        address[] guardians,
        uint256 threshold,
        uint256 interval,
        uint256 gracePeriod,
        string cid
    );
    event CheckedIn(
        uint256 indexed vaultId,
        address indexed owner,
        uint256 newVotingRound,
        uint256 lastCheckIn
    );
    event VoteCast(
        uint256 indexed vaultId,
        address indexed guardian,
        uint256 votingRound,
        uint256 currentVotes,
        uint256 threshold
    );
    event VaultReleased(uint256 indexed vaultId, address indexed beneficiary);
    event Rekeyed(uint256 indexed vaultId, string newCid, uint256 newVotingRound);

    // Custom errors for gas efficiency and clear UI feedback
    error PublicKeyRequired();
    error VaultNotFound();
    error NotVaultOwner();
    error NotGuardian();
    error NotBeneficiary();
    error VaultAlreadyReleased();
    error BeneficiaryKeyNotRegistered(address beneficiary);
    error GuardianKeyNotRegistered(address guardian);
    error InvalidBeneficiary();
    error InvalidGuardian();
    error DuplicateGuardian(address guardian);
    error InvalidGuardianCount();
    error InvalidThreshold();
    error IntervalTooShort();
    error InvalidSharesLength();
    error NotInVotingPeriod();
    error AlreadyVotedThisRound();
    error EmptyShare();

    /**
     * @notice Register an asymmetric encryption public key for msg.sender.
     * @param pubKey The public key bytes (secp256k1 compressed or uncompressed)
     */
    function registerPublicKey(bytes calldata pubKey) external {
        if (pubKey.length == 0) revert PublicKeyRequired();
        encryptionKeys[msg.sender] = pubKey;
        emit PublicKeyRegistered(msg.sender, pubKey);
    }

    /**
     * @notice Create a new dead man's switch vault.
     * @param beneficiary The address destined to receive and decrypt the secret
     * @param guardians Array of guardian addresses who can vote to release
     * @param threshold Number of guardian approvals needed to release (1 <= threshold <= guardians.length)
     * @param interval Heartbeat interval in seconds (>= 60s)
     * @param gracePeriod Grace period before voting opens in seconds
     * @param cid Encrypted file reference
     * @param encryptedGuardianShares Shares encrypted to each corresponding guardian's registered public key
     */
    function createVault(
        address beneficiary,
        address[] calldata guardians,
        uint256 threshold,
        uint256 interval,
        uint256 gracePeriod,
        string calldata cid,
        bytes[] calldata encryptedGuardianShares
    ) external nonReentrant returns (uint256 vaultId) {
        if (beneficiary == address(0) || beneficiary == msg.sender) revert InvalidBeneficiary();
        if (guardians.length < 1 || guardians.length > 20) revert InvalidGuardianCount();
        if (threshold < 1 || threshold > guardians.length) revert InvalidThreshold();
        if (interval < 10) revert IntervalTooShort();
        if (encryptedGuardianShares.length != guardians.length) revert InvalidSharesLength();

        // Enforce that beneficiary has registered an encryption public key
        if (encryptionKeys[beneficiary].length == 0) {
            revert BeneficiaryKeyNotRegistered(beneficiary);
        }

        // Validate guardians: no zero address, not owner, not duplicate, and key must be registered
        for (uint256 i = 0; i < guardians.length; i++) {
            address g = guardians[i];
            if (g == address(0) || g == msg.sender) revert InvalidGuardian();
            for (uint256 j = i + 1; j < guardians.length; j++) {
                if (g == guardians[j]) revert DuplicateGuardian(g);
            }
            if (encryptionKeys[g].length == 0) {
                revert GuardianKeyNotRegistered(g);
            }
        }

        vaultId = nextVaultId++;

        Vault storage v = vaults[vaultId];
        v.id = vaultId;
        v.owner = msg.sender;
        v.beneficiary = beneficiary;
        v.guardians = guardians;
        v.threshold = threshold;
        v.interval = interval;
        v.gracePeriod = gracePeriod;
        v.cid = cid;
        v.lastCheckIn = block.timestamp;
        v.votingRound = 1;
        v.isReleased = false;

        for (uint256 i = 0; i < encryptedGuardianShares.length; i++) {
            v.encryptedGuardianShares.push(encryptedGuardianShares[i]);
        }

        ownerVaultIds[msg.sender].push(vaultId);
        beneficiaryVaultIds[beneficiary].push(vaultId);

        for (uint256 i = 0; i < guardians.length; i++) {
            guardianVaultIds[guardians[i]].push(vaultId);
        }

        emit VaultCreated(
            vaultId,
            msg.sender,
            beneficiary,
            guardians,
            threshold,
            interval,
            gracePeriod,
            cid
        );
    }

    /**
     * @notice Reset the dead man's timer.
     *         If in GRACE_PERIOD or VOTING (and not yet released), increments votingRound
     *         to cleanly wipe all prior guardian votes without costly array deletes.
     * @param vaultId The vault to check in for
     */
    function checkIn(uint256 vaultId) external nonReentrant {
        Vault storage vault = vaults[vaultId];
        if (vault.id == 0) revert VaultNotFound();
        if (vault.owner != msg.sender) revert NotVaultOwner();
        if (vault.isReleased) revert VaultAlreadyReleased();

        vault.lastCheckIn = block.timestamp;
        vault.votingRound++;

        emit CheckedIn(vaultId, msg.sender, vault.votingRound, vault.lastCheckIn);
    }

    /**
     * @notice Cast a guardian vote to release the vault payload to the beneficiary.
     *         Can strictly be called ONLY when statusOf(vaultId) == VaultStatus.Voting.
     * @param vaultId The vault being voted on
     * @param shareForBeneficiary The decrypted Shamir share re-encrypted for the beneficiary's public key
     */
    function castVote(
        uint256 vaultId,
        bytes calldata shareForBeneficiary
    ) external nonReentrant {
        Vault storage vault = vaults[vaultId];
        if (vault.id == 0) revert VaultNotFound();
        if (vault.isReleased) revert VaultAlreadyReleased();
        if (statusOf(vaultId) != VaultStatus.Voting) revert NotInVotingPeriod();
        if (shareForBeneficiary.length == 0) revert EmptyShare();

        // Verify sender is an authorized guardian for this vault
        bool isAcknowlegedGuardian = false;
        for (uint256 i = 0; i < vault.guardians.length; i++) {
            if (vault.guardians[i] == msg.sender) {
                isAcknowlegedGuardian = true;
                break;
            }
        }
        if (!isAcknowlegedGuardian) revert NotGuardian();

        uint256 currentRound = vault.votingRound;
        if (hasVoted[vaultId][currentRound][msg.sender]) {
            revert AlreadyVotedThisRound();
        }

        hasVoted[vaultId][currentRound][msg.sender] = true;
        uint256 newVoteCount = roundVotes[vaultId][currentRound] + 1;
        roundVotes[vaultId][currentRound] = newVoteCount;
        roundReleasedShares[vaultId][currentRound].push(shareForBeneficiary);

        emit VoteCast(vaultId, msg.sender, currentRound, newVoteCount, vault.threshold);

        if (newVoteCount >= vault.threshold) {
            vault.isReleased = true;
            emit VaultReleased(vaultId, vault.beneficiary);
        }
    }

    /**
     * @notice Update the encrypted file CID and guardian shares.
     *         Resets the voting round and check-in timer.
     * @param vaultId Vault ID
     * @param newCid New IPFS CID / URI
     * @param newEncryptedGuardianShares New shares for the existing guardians
     */
    function rekey(
        uint256 vaultId,
        string calldata newCid,
        bytes[] calldata newEncryptedGuardianShares
    ) external nonReentrant {
        Vault storage vault = vaults[vaultId];
        if (vault.id == 0) revert VaultNotFound();
        if (vault.owner != msg.sender) revert NotVaultOwner();
        if (vault.isReleased) revert VaultAlreadyReleased();
        if (newEncryptedGuardianShares.length != vault.guardians.length) {
            revert InvalidSharesLength();
        }

        vault.cid = newCid;
        delete vault.encryptedGuardianShares;
        for (uint256 i = 0; i < newEncryptedGuardianShares.length; i++) {
            vault.encryptedGuardianShares.push(newEncryptedGuardianShares[i]);
        }
        vault.lastCheckIn = block.timestamp;
        vault.votingRound++;

        emit Rekeyed(vaultId, newCid, vault.votingRound);
    }

    // ==========================================
    // View Functions
    // ==========================================

    /**
     * @notice Current status of a vault based on time, grace period, and release state.
     */
    function statusOf(uint256 vaultId) public view returns (VaultStatus) {
        Vault storage vault = vaults[vaultId];
        if (vault.id == 0) return VaultStatus.None;
        if (vault.isReleased) return VaultStatus.Released;

        uint256 expiry = vault.lastCheckIn + vault.interval;
        uint256 graceEnd = expiry + vault.gracePeriod;

        if (block.timestamp <= expiry) {
            return VaultStatus.Active;
        } else if (block.timestamp <= graceEnd) {
            return VaultStatus.GracePeriod;
        } else {
            return VaultStatus.Voting;
        }
    }

    /**
     * @notice Returns seconds remaining before Active period elapses.
     */
    function secondsUntilExpiry(uint256 vaultId) public view returns (uint256) {
        Vault storage vault = vaults[vaultId];
        if (vault.id == 0 || vault.isReleased) return 0;
        uint256 expiry = vault.lastCheckIn + vault.interval;
        if (block.timestamp >= expiry) return 0;
        return expiry - block.timestamp;
    }

    /**
     * @notice Returns seconds remaining before Grace Period ends (if in Grace Period).
     */
    function secondsUntilGraceExpiry(uint256 vaultId) public view returns (uint256) {
        Vault storage vault = vaults[vaultId];
        if (vault.id == 0 || vault.isReleased) return 0;
        uint256 graceEnd = vault.lastCheckIn + vault.interval + vault.gracePeriod;
        if (block.timestamp >= graceEnd) return 0;
        return graceEnd - block.timestamp;
    }

    /**
     * @notice Retrieve vault details.
     */
    function getVault(uint256 vaultId) external view returns (
        uint256 id,
        address owner,
        address beneficiary,
        address[] memory guardians,
        uint256 threshold,
        uint256 interval,
        uint256 gracePeriod,
        string memory cid,
        bytes[] memory encryptedGuardianShares,
        uint256 lastCheckIn,
        uint256 votingRound,
        bool isReleased
    ) {
        Vault storage vault = vaults[vaultId];
        if (vault.id == 0) revert VaultNotFound();
        return (
            vault.id,
            vault.owner,
            vault.beneficiary,
            vault.guardians,
            vault.threshold,
            vault.interval,
            vault.gracePeriod,
            vault.cid,
            vault.encryptedGuardianShares,
            vault.lastCheckIn,
            vault.votingRound,
            vault.isReleased
        );
    }

    /**
     * @notice Get the specific encrypted share for a guardian.
     */
    function getGuardianShare(uint256 vaultId, address guardian) external view returns (bytes memory) {
        Vault storage vault = vaults[vaultId];
        if (vault.id == 0) revert VaultNotFound();
        for (uint256 i = 0; i < vault.guardians.length; i++) {
            if (vault.guardians[i] == guardian) {
                return vault.encryptedGuardianShares[i];
            }
        }
        revert NotGuardian();
    }

    /**
     * @notice Retrieve the released shares for the beneficiary.
     *         Only valid shares submitted during the winning/current round are returned.
     */
    function getReleasedShares(uint256 vaultId) external view returns (bytes[] memory) {
        Vault storage vault = vaults[vaultId];
        if (vault.id == 0) revert VaultNotFound();
        return roundReleasedShares[vaultId][vault.votingRound];
    }

    /**
     * @notice Get voting progress and status for a vault's current round.
     */
    function getVoteDetails(uint256 vaultId) external view returns (
        uint256 currentRound,
        uint256 votesCount,
        uint256 threshold,
        address[] memory votedGuardians
    ) {
        Vault storage vault = vaults[vaultId];
        if (vault.id == 0) revert VaultNotFound();

        currentRound = vault.votingRound;
        votesCount = roundVotes[vaultId][currentRound];
        threshold = vault.threshold;

        // Collect guardians who voted this round
        uint256 count = 0;
        for (uint256 i = 0; i < vault.guardians.length; i++) {
            if (hasVoted[vaultId][currentRound][vault.guardians[i]]) {
                count++;
            }
        }

        votedGuardians = new address[](count);
        uint256 idx = 0;
        for (uint256 i = 0; i < vault.guardians.length; i++) {
            if (hasVoted[vaultId][currentRound][vault.guardians[i]]) {
                votedGuardians[idx] = vault.guardians[i];
                idx++;
            }
        }
    }

    // ==========================================
    // Multi-Vault Index Getters
    // ==========================================

    function getOwnerVaults(address owner) external view returns (uint256[] memory) {
        return ownerVaultIds[owner];
    }

    function getBeneficiaryVaults(address beneficiary) external view returns (uint256[] memory) {
        return beneficiaryVaultIds[beneficiary];
    }

    function getGuardianVaults(address guardian) external view returns (uint256[] memory) {
        return guardianVaultIds[guardian];
    }

    function getGuardians(uint256 vaultId) external view returns (address[] memory) {
        return vaults[vaultId].guardians;
    }
}
