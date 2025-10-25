// DAOGovernance.test.ts
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  Cl,
  ClarityType,
  cvToValue,
  uintCV,
  boolCV,
  stringAsciiCV,
  someCV,
  noneCV,
} from "@stacks/transactions";

const ERR_NOT_AUTHORIZED = 100;
const ERR_PROPOSAL_NOT_FOUND = 101;
const ERR_VOTING_NOT_STARTED = 108;
const ERR_VOTING_NOT_ENDED = 109;
const ERR_ALREADY_VOTED = 103;
const ERR_INVALID_AMOUNT = 107;

interface Proposal {
  learner: string;
  amount: bigint;
  credentialId: bigint;
  justification: string;
  votesFor: bigint;
  votesAgainst: bigint;
  status: string;
  submittedAt: bigint;
  votingStart: bigint;
  executed: boolean;
}

interface Vote {
  vote: boolean;
  weight: bigint;
}

class DAOGovernanceMock {
  state = {
    nextProposalId: 0,
    daoAdmin: "ST1ADMIN",
    proposals: new Map<number, Proposal>(),
    votes: new Map<string, Vote>(),
  };
  blockHeight = 1000;
  caller = "ST1ADMIN";
  contractPrincipal = "STDAO.deployer";

  reset() {
    this.state = {
      nextProposalId: 0,
      daoAdmin: "ST1ADMIN",
      proposals: new Map(),
      votes: new Map(),
    };
    this.blockHeight = 1000;
    this.caller = "ST1ADMIN";
  }

  setBlockHeight(height: number) {
    this.blockHeight = height;
  }

  setCaller(caller: string) {
    this.caller = caller;
  }

  submitProposal(
    learner: string,
    amount: bigint,
    credentialId: bigint,
    justification: string
  ): { ok: boolean; value: number | number } {
    if (this.caller !== this.state.daoAdmin)
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (learner === this.caller || learner === this.state.daoAdmin)
      return { ok: false, value: 106 };
    if (amount <= 0n) return { ok: false, value: ERR_INVALID_AMOUNT };
    if (justification.length === 0) return { ok: false, value: 113 };

    const id = this.state.nextProposalId++;
    this.state.proposals.set(id, {
      learner,
      amount,
      credentialId,
      justification,
      votesFor: 0n,
      votesAgainst: 0n,
      status: "voting",
      submittedAt: BigInt(this.blockHeight),
      votingStart: BigInt(this.blockHeight + 1),
      executed: false,
    });
    return { ok: true, value: id };
  }

  castVote(
    proposalId: number,
    support: boolean,
    weight: bigint
  ): { ok: boolean; value: boolean } {
    const proposal = this.state.proposals.get(proposalId);
    if (!proposal) return { ok: false, value: ERR_PROPOSAL_NOT_FOUND };
    if (this.blockHeight < Number(proposal.votingStart))
      return { ok: false, value: ERR_VOTING_NOT_STARTED };
    if (this.blockHeight > Number(proposal.votingStart) + 144)
      return { ok: false, value: ERR_VOTING_NOT_ENDED };
    const voteKey = `${proposalId}-${this.caller}`;
    if (this.state.votes.has(voteKey))
      return { ok: false, value: ERR_ALREADY_VOTED };
    if (weight <= 0n) return { ok: false, value: ERR_INVALID_AMOUNT };

    this.state.votes.set(voteKey, { vote: support, weight });
    const updated = { ...proposal };
    if (support) updated.votesFor += weight;
    else updated.votesAgainst += weight;
    this.state.proposals.set(proposalId, updated);
    return { ok: true, value: true };
  }

  endVoting(proposalId: number): { ok: boolean; value: boolean } {
    const proposal = this.state.proposals.get(proposalId);
    if (!proposal) return { ok: false, value: ERR_PROPOSAL_NOT_FOUND };
    if (this.blockHeight <= Number(proposal.votingStart) + 144)
      return { ok: false, value: ERR_VOTING_NOT_STARTED };
    if (proposal.status !== "voting") return { ok: false, value: 102 };

    const total = proposal.votesFor + proposal.votesAgainst;
    const quorumMet = total * 100n >= 51n * 1000n;
    const passMet = total > 0n && proposal.votesFor * 100n >= 66n * total;
    proposal.status = quorumMet && passMet ? "passed" : "failed";
    return { ok: true, value: true };
  }

  executeProposal(proposalId: number): { ok: boolean; value: boolean } {
    const proposal = this.state.proposals.get(proposalId);
    if (!proposal) return { ok: false, value: ERR_PROPOSAL_NOT_FOUND };
    if (proposal.status !== "passed" || proposal.executed)
      return { ok: false, value: 105 };
    proposal.executed = true;
    return { ok: true, value: true };
  }

  updateAdmin(newAdmin: string): { ok: boolean; value: boolean } {
    if (this.caller !== this.state.daoAdmin)
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    this.state.daoAdmin = newAdmin;
    return { ok: true, value: true };
  }

  getProposal(id: number): Proposal | null {
    return this.state.proposals.get(id) || null;
  }

  getNextProposalId(): number {
    return this.state.nextProposalId;
  }
}

const mockContractCall = vi.fn();
vi.mock("@stacks/transactions", async () => {
  const actual = await vi.importActual("@stacks/transactions");
  return {
    ...actual,
    contractCall: (...args: any[]) => mockContractCall(...args),
  };
});

describe("DAOGovernance", () => {
  let mock: DAOGovernanceMock;

  beforeEach(() => {
    mock = new DAOGovernanceMock();
    mock.reset();
    mockContractCall.mockClear();
  });

  it("submits proposal successfully", () => {
    const result = mock.submitProposal(
      "ST1LEARNER",
      1000n,
      1n,
      "Need scholarship for CS course"
    );
    expect(result.ok).toBe(true);
    expect(result.value).toBe(0);
    const proposal = mock.getProposal(0);
    expect(proposal?.learner).toBe("ST1LEARNER");
    expect(proposal?.amount).toBe(1000n);
    expect(proposal?.status).toBe("voting");
  });

  it("rejects non-admin submission", () => {
    mock.setCaller("ST2HACKER");
    const result = mock.submitProposal("ST1LEARNER", 1000n, 1n, "Invalid");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("casts vote correctly", () => {
    mock.submitProposal("ST1LEARNER", 1000n, 1n, "Valid");
    mock.setBlockHeight(1001);
    const result = mock.castVote(0, true, 50n);
    expect(result.ok).toBe(true);
    const proposal = mock.getProposal(0);
    expect(proposal?.votesFor).toBe(50n);
  });

  it("prevents double voting", () => {
    mock.submitProposal("ST1LEARNER", 1000n, 1n, "Valid");
    mock.setBlockHeight(1001);
    mock.castVote(0, true, 50n);
    const result = mock.castVote(0, true, 30n);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_ALREADY_VOTED);
  });

  it("fails proposal without quorum", () => {
    mock.submitProposal("ST1LEARNER", 1000n, 1n, "Valid");
    mock.setBlockHeight(1001);
    mock.castVote(0, true, 40n);
    mock.setBlockHeight(1200);
    mock.endVoting(0);
    const proposal = mock.getProposal(0);
    expect(proposal?.status).toBe("failed");
  });

  it("updates admin successfully", () => {
    const result = mock.updateAdmin("ST2NEWADMIN");
    expect(result.ok).toBe(true);
    expect(mock.state.daoAdmin).toBe("ST2NEWADMIN");
  });

  it("rejects invalid amount", () => {
    const result = mock.submitProposal("ST1LEARNER", 0n, 1n, "Invalid");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_AMOUNT);
  });

  it("returns next proposal ID", () => {
    mock.submitProposal("ST1LEARNER", 1000n, 1n, "Valid");
    expect(mock.getNextProposalId()).toBe(1);
  });
});
