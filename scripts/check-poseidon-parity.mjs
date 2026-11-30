import { buildPoseidon } from "circomlibjs";

const poseidon = await buildPoseidon();
const F = poseidon.F;

const h2 = F.toObject(poseidon([1n, 2n]));
const h5 = F.toObject(poseidon([10n, 20n, 30n, 40n, 50n]));
const hex32 = (x) => x.toString(16).padStart(64, "0");

console.log(
  JSON.stringify(
    {
      h2_dec: h2.toString(),
      h2_hex: hex32(h2),
      h5_dec: h5.toString(),
      h5_hex: hex32(h5),
    },
    null,
    2
  )
);
