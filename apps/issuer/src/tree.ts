import {
  MERKLE_DEPTH,
  computeEmptyLeaf,
  computeMerkleNode,
  hex32FromScalar,
} from "../../../sdk/credentials/codec.js";

export interface MerkleProof {
  root: bigint;
  siblings: bigint[];
  pathIndices: (0 | 1)[];
}

/**
 * Sparse fixed-depth-16 Poseidon Merkle tree in O(leaves * DEPTH).
 * Precomputes canonical empty-subtree hashes from EMPTY_LEAF up to depth 16.
 */
export class SparsePoseidonMerkleTree {
  readonly depth: number;
  readonly zeros: bigint[];
  private layers: Map<number, bigint>[] = [];

  private constructor(depth: number, zeros: bigint[]) {
    this.depth = depth;
    this.zeros = zeros;
    for (let i = 0; i <= depth; i++) {
      this.layers.push(new Map());
    }
  }

  static async create(depth = MERKLE_DEPTH): Promise<SparsePoseidonMerkleTree> {
    const zeros: bigint[] = new Array(depth + 1);
    zeros[0] = await computeEmptyLeaf();
    for (let i = 0; i < depth; i++) {
      zeros[i + 1] = await computeMerkleNode(zeros[i], zeros[i]);
    }
    return new SparsePoseidonMerkleTree(depth, zeros);
  }

  static async buildFromLeaves(
    leaves: readonly { index: number; leaf: bigint }[],
    depth = MERKLE_DEPTH
  ): Promise<SparsePoseidonMerkleTree> {
    const tree = await SparsePoseidonMerkleTree.create(depth);
    const seenIndices = new Set<number>();
    const maxCapacity = 1 << depth;

    for (const entry of leaves) {
      if (!Number.isInteger(entry.index) || entry.index < 0 || entry.index >= maxCapacity) {
        throw new Error(`Merkle leaf index out of bounds [0, ${maxCapacity}): ${entry.index}`);
      }
      if (seenIndices.has(entry.index)) {
        throw new Error(`Duplicate Merkle leaf index: ${entry.index}`);
      }
      seenIndices.add(entry.index);
      tree.layers[0].set(entry.index, entry.leaf);
    }

    for (let lvl = 0; lvl < depth; lvl++) {
      const parentIndices = new Set<number>();
      for (const idx of tree.layers[lvl].keys()) {
        parentIndices.add(idx >> 1);
      }
      for (const pIdx of parentIndices) {
        const left = tree.layers[lvl].get(pIdx * 2) ?? tree.zeros[lvl];
        const right = tree.layers[lvl].get(pIdx * 2 + 1) ?? tree.zeros[lvl];
        const parent = await computeMerkleNode(left, right);
        tree.layers[lvl + 1].set(pIdx, parent);
      }
    }

    return tree;
  }

  getRoot(): bigint {
    return this.layers[this.depth].get(0) ?? this.zeros[this.depth];
  }

  getProof(index: number): MerkleProof {
    const maxCapacity = 1 << this.depth;
    if (!Number.isInteger(index) || index < 0 || index >= maxCapacity) {
      throw new Error(`Merkle proof index out of bounds: ${index}`);
    }

    const siblings: bigint[] = [];
    const pathIndices: (0 | 1)[] = [];
    let curIdx = index;

    for (let lvl = 0; lvl < this.depth; lvl++) {
      const isRight = (curIdx & 1) as 0 | 1;
      const siblingIdx = isRight ? curIdx - 1 : curIdx + 1;
      siblings.push(this.layers[lvl].get(siblingIdx) ?? this.zeros[lvl]);
      pathIndices.push(isRight);
      curIdx >>= 1;
    }

    return {
      root: this.getRoot(),
      siblings,
      pathIndices,
    };
  }

  static async verifyProof(leaf: bigint, proof: MerkleProof): Promise<boolean> {
    if (proof.siblings.length !== proof.pathIndices.length) {
      return false;
    }
    let cur = leaf;
    for (let i = 0; i < proof.siblings.length; i++) {
      const dir = proof.pathIndices[i];
      if (dir !== 0 && dir !== 1) return false;
      const left = dir === 0 ? cur : proof.siblings[i];
      const right = dir === 0 ? proof.siblings[i] : cur;
      cur = await computeMerkleNode(left, right);
    }
    return hex32FromScalar(cur) === hex32FromScalar(proof.root);
  }
}
