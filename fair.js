const bytes = (x) => new TextEncoder().encode(x);
const hex = (b) =>
  Array.from(new Uint8Array(b), (n) => n.toString(16).padStart(2, "0")).join(
    "",
  );
export async function commit(r) {
  const data = [
    "MU1",
    r.id,
    r.kind,
    r.deadline,
    r.target,
    r.price,
    r.stake,
    r.seed,
  ];
  return hex(
    await crypto.subtle.digest("SHA-256", bytes(JSON.stringify(data))),
  );
}
export async function draw(r) {
  const n =
    r.kind === "wheel"
      ? BigInt(r.price)
      : r.players.reduce((s, p) => s + BigInt(p.amount), 0n);
  const limit = 2n ** 256n;
  const key = await crypto.subtle.importKey(
    "raw",
    bytes(r.seed),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  for (let i = 0; ; i++) {
    const msg = JSON.stringify([
      r.commitment,
      r.players.map((p) => [p.amount, p.salt]),
      i,
    ]);
    const x = BigInt(
      "0x" + hex(await crypto.subtle.sign("HMAC", key, bytes(msg))),
    );
    if (x >= limit - (limit % n)) continue;
    const ticket = x % n;
    let sum = 0n;
    const winner = r.players.findIndex(
      (p) => (sum += BigInt(p.amount)) > ticket,
    );
    return { ticket: String(ticket), winner };
  }
}
