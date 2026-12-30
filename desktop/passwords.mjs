import { domain } from "./engine.mjs";
// The installer, MCP and app renderer never need a plaintext password. Entries
// are tied to BOTH profile and verified student ID inside the encrypted payload.
export class Passwords {
  enabled = false;
  records = {};
  constructor(profile, storage, engine) {
    // Only OS-encrypted blobs are persisted or passed to the storage process.
    this.vault = async (value) =>
      domain(engine, "local_state", { root: profile, key: "vault", value });
    this.storage = storage;
  }
  async init() {
    try {
      const saved = await this.vault();
      if (!saved || typeof saved !== "object" || Array.isArray(saved)) return;
      this.records = saved;
      this.enabled =
        process.platform === "win32" &&
        (await this.storage.isAsyncEncryptionAvailable());
    } catch {
      this.enabled = false;
    }
  }
  get ids() {
    return Object.keys(this.records);
  }
  async forget(id) {
    if (!Object.hasOwn(this.records, id)) return;
    const next = { ...this.records };
    delete next[id];
    await this.vault(next);
    this.records = next;
  }
  async restore({ id, number }) {
    if (!this.enabled || !number || !Object.hasOwn(this.records, id)) return "";
    const encrypted = Buffer.from(this.records[id], "base64");
    const { result } = await this.storage.decryptStringAsync(encrypted);
    const data = JSON.parse(result);
    if (
      data.id !== id ||
      data.number !== number ||
      typeof data.password !== "string"
    )
      throw Error("账号不匹配");
    return data.password;
  }
  async seal(id, number, password) {
    if (
      !this.enabled ||
      !password ||
      typeof password !== "string" ||
      password.length > 1024 ||
      !/^\d{6,16}$/.test(number)
    )
      return null;
    const bytes = await this.storage.encryptStringAsync(
      JSON.stringify({ id, number, password }),
    );
    return { id, number, cipher: bytes.toString("base64") };
  }
  async save(profile, entry) {
    if (
      !this.enabled ||
      !entry ||
      profile.id !== entry.id ||
      profile.number !== entry.number
    )
      throw Error("未保存密码，请重新输入。");
    const next = { ...this.records, [entry.id]: entry.cipher };
    await this.vault(next);
    this.records = next;
  }
}
